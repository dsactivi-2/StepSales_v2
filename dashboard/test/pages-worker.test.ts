// Seiten Kampagnen, Leads, Scraping, Fehler und Alerts über den Worker (#222). Alle Daten sind fiktiv.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { before, beforeEach, test } from 'node:test';

import { TABLES, priceVersion, textVersion } from '../src/airtable.ts';
import { handle, resetStateForTests } from '../src/index.ts';
import { invalidateTextsCache } from '../src/page-routes.ts';
import { CONTENT_MARKERS, makeEnv, makeKeys, mockAirtable, SECRET_MARKERS, type Keys } from './helpers.ts';

const START = new Date('2026-12-01T09:00:00.000Z');
const PAGE_PATHS = ['/api/campaigns', '/api/leads', '/api/scraping', '/api/alerts', '/api/jobgroups', '/api/calls', '/api/quality', '/api/schedule', '/api/evaluation', '/api/pricing', '/api/texts'];
const LEAD_PATH = '/api/lead?id=recTESTLEAD000001';
// Config, Kanäle, Leads (2 Seiten), Anrufe, Angebote, Zahlungen, Fehler-Log, Kampagnen: der Grundstand der Übersicht.
const BASE = [TABLES.config, TABLES.channels, TABLES.leads, TABLES.leads, TABLES.calls, TABLES.offers, TABLES.payments, TABLES.errors, TABLES.submissions, TABLES.campaigns];

let keys: Keys;
let token: string;
before(async () => {
  keys = await makeKeys();
  token = await keys.sign();
});
beforeEach(() => resetStateForTests());

const pause = (ms: number) => new Promise<void>((resolve) => { setTimeout(resolve, ms); });
/** Wartet, bis die Bedingung gilt (höchstens zwei Sekunden), und lässt den übrigen Anfragen danach kurz Zeit. */
async function until(condition: () => boolean): Promise<void> {
  for (let i = 0; i < 400 && !condition(); i += 1) await pause(5);
  assert.ok(condition(), 'Bedingung nicht erreicht');
  await pause(25);
}

function setup(envOver: Record<string, unknown> = {}, adjust?: Parameters<typeof mockAirtable>[1]) {
  const airtable = mockAirtable(START, adjust);
  const { env } = makeEnv(envOver);
  const sleeps: number[] = [];
  let now = START;
  const deps = { now: () => now, fetchImpl: airtable.fetchImpl, sleep: async (ms: number) => { sleeps.push(ms); }, keyResolver: keys.resolver };
  const use = (fetchImpl: typeof fetch) => { deps.fetchImpl = fetchImpl; };
  const get = (path: string, init: RequestInit = {}, withToken = true) =>
    handle(new Request(`https://dashboard.example.com${path}`, { ...init, headers: withToken ? { 'Cf-Access-Jwt-Assertion': token } : {} }), env, deps);
  const body = async (path: string) => (await (await get(path)).json()) as any;
  return { airtable, sleeps, get, body, use, tables: () => airtable.calls.map((c) => c.table), advance: (seconds: number) => { now = new Date(now.getTime() + seconds * 1000); } };
}

test('ohne Anmeldung gibt es keine Seite, und Airtable wird nicht gefragt', async () => {
  const t = setup();
  for (const path of [...PAGE_PATHS, LEAD_PATH]) {
    const response = await t.get(path, {}, false);
    assert.equal(response.status, 403, path);
    assert.equal(response.headers.get('cache-control'), 'no-store');
  }
  assert.equal(t.airtable.calls.length, 0);
});

test('nur lesend: andere Methoden werden auf jeder Seite abgelehnt', async () => {
  const t = setup();
  for (const path of [...PAGE_PATHS, LEAD_PATH]) {
    // Die Suche der Seite „Leads“ kommt als POST (#832), aber nur als JSON vom eigenen Ursprung: ohne ihn 403.
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) assert.equal((await t.get(path, { method })).status, method === 'POST' && path.startsWith('/api/leads') ? 403 : 405, `${method} ${path}`);
  }
  assert.equal(t.airtable.calls.length, 0);
});

test('Kampagnen: Grundstand, dann alle Anrufe und Aktionen, nacheinander und mit Abstand', async () => {
  const t = setup();
  const response = await t.get('/api/campaigns');
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-security-policy') ?? '', /default-src 'none'/);
  const body = (await response.json()) as any;

  assert.deepEqual(t.tables(), [...BASE, TABLES.calls, TABLES.actions, TABLES.runs]);
  assert.ok(t.airtable.calls.every((c) => c.method === 'POST' && c.authorization === 'Bearer test-token-kein-echter'));
  // Vor jeder Anfrage außer der allerersten liegt die Pause, auch zwischen Grundstand und Zusatztabellen.
  assert.deepEqual(t.sleeps, Array(t.airtable.calls.length - 1).fill(350));
  // Alle Anrufe, nicht nur die letzten Tage: kein Filter, neueste zuerst.
  const allCalls = t.airtable.calls[BASE.length].body;
  assert.equal(allCalls.filterByFormula, undefined);
  assert.deepEqual(allCalls.sort, [{ field: 'Start', direction: 'desc' }]);

  assert.equal(body.page, 'campaigns');
  assert.equal(body.viewer, 'denis@example.com');
  assert.deepEqual(body.source, { ok: true, stale: false, code: '', status: 0 });
  assert.deepEqual(body.campaigns.map((c: any) => [c.key, c.status, c.phase]), [['TEST_K1', 'Aktiv', 'running'], ['TEST_K2', 'Entwurf', 'draft']]);
  const k1 = body.campaigns[0];
  assert.deepEqual([k1.leads, k1.calls.total, k1.calls.answered, k1.offers.total, k1.payments.total, k1.dailyLimit], [1, 1, 1, 1, 1, 20]);
  assert.deepEqual(k1.actions.map((a: any) => [a.name, a.validToday]), [['TEST Aktion', true]]);
  assert.deepEqual([body.unassigned.leads, body.unassigned.calls.total], [2, 1]);
  // #233: Quell-Läufe nur mit Kostenfeldern; Kosten je Lead aus dem TheirStack-Lauf der Kampagne.
  assert.deepEqual(t.airtable.calls.at(-1)?.body.fields, ['Provider', 'Gestartet', 'Kosten USD', 'Credits verbraucht', 'Kampagne', 'Testdaten']);
  assert.deepEqual([k1.costs.leads.theirstackCredits, k1.costs.leads.perLeadCredits, k1.costs.calls.totalUsd], [134, 134, null]);
  assert.equal(body.budget.items.length, 6);
  assert.equal(body.airtable.tables.campaigns, TABLES.campaigns);
});

test('Zwischenspeicher: Seiten und Historie fragen innerhalb von 60 Sekunden nicht erneut', async () => {
  const t = setup();
  await t.get('/api/campaigns');
  const first = t.airtable.calls.length;
  t.advance(30);
  await t.get('/api/campaigns?scope=test');
  await t.get('/api/leads?q=test');
  await t.get(LEAD_PATH); // die Historie nimmt die Anrufe der Seite „Kampagnen“
  await t.get('/api/summary');
  assert.equal(t.airtable.calls.length, first);
  t.advance(31);
  await t.get('/api/campaigns');
  assert.equal(t.airtable.calls.length, first * 2);
});

test('die Übersicht liest die Tabellen der Seiten nicht mit', async () => {
  const t = setup();
  await t.get('/api/summary');
  assert.deepEqual(t.tables(), BASE);
  const campaigns = t.airtable.calls[BASE.length - 1].body;
  assert.equal(campaigns.filterByFormula, undefined); // alle Kampagnen, auch Entwurf: die Seite „Kampagnen“ zeigt sie
});

/** Viele Kampagnen: `others` beendete, dazu die laufende Kampagne der Test-Leads ganz am Ende (Seiten zu je 100). */
const manyCampaigns = (others: number): Parameters<typeof mockAirtable>[1] => (data) => {
  const running = data[TABLES.campaigns][0][0];
  const rows = Array.from({ length: others }, (_, i) => ({
    id: `recTESTALT${String(i).padStart(7, '0')}`,
    fields: { Kampagne: `TEST Alte Kampagne ${i}`, 'Kampagnen-ID': `TEST_ALT_${String(i).padStart(4, '0')}`, Status: 'Beendet' },
  }));
  const all = [...rows, running];
  data[TABLES.campaigns] = Array.from({ length: Math.ceil(all.length / 100) }, (_, page) => all.slice(page * 100, page * 100 + 100));
};

test('Kampagnen über der Seitengrenze: die laufende Kampagne fehlt nie, die Kürzung wird gemeldet', async () => {
  // 350 beendete Kampagnen, die laufende steht auf der vierten Seite; gelesen werden höchstens drei.
  const t = setup({}, manyCampaigns(350));
  const body = await t.body('/api/summary');
  const kampagnen = t.airtable.calls.filter((c) => c.table === TABLES.campaigns);
  assert.deepEqual(kampagnen.map((c) => c.body.filterByFormula ?? ''), ['', '', '', "OR({Status}='Aktiv', {Status}='Test')"]);
  assert.ok(kampagnen.every((c) => JSON.stringify(c.body.sort) === JSON.stringify([{ field: 'Kampagnen-ID', direction: 'asc' }])));
  assert.deepEqual(body.truncated, ['Kampagnen']);
  assert.equal(body.queue.dialableNow, 1); // der Lead der laufenden Kampagne bleibt wählbar

  const page = await t.body('/api/campaigns');
  assert.equal(page.campaigns.length, 301);
  assert.equal(page.campaigns.filter((c: any) => c.key === 'TEST_K1' && c.phase === 'running').length, 1);
  assert.ok(page.truncated.includes('Kampagnen'));
});

test('Kampagnen unter der Seitengrenze: weiter blättern, keine zweite Abfrage, nichts gekürzt', async () => {
  const t = setup({}, manyCampaigns(150));
  const body = await t.body('/api/summary');
  const kampagnen = t.airtable.calls.filter((c) => c.table === TABLES.campaigns);
  assert.deepEqual(kampagnen.map((c) => c.body.filterByFormula ?? ''), ['', '']);
  assert.deepEqual(body.truncated, []);
  assert.equal(body.queue.dialableNow, 1);
  assert.equal((await t.body('/api/campaigns')).campaigns.length, 151);
});

test('zwei Abrufe zur selben Zeit: der gemeldete Fehler gehört zur längsten laufenden Pause', async () => {
  const t = setup();
  await t.get('/api/summary'); // Grundstand liegt vor; danach lesen die Seiten nur ihre Zusatztabellen
  let release = (): void => {};
  let reached = false;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  t.use((async (input: RequestInfo | URL) => {
    const table = new URL(String(input)).pathname.split('/')[3];
    if (table === TABLES.runs) {
      reached = true;
      await gate; // Scraping wartet, bis die Seite „Kampagnen“ gescheitert ist
      return new Response(JSON.stringify({ error: { type: 'SERVER_ERROR' } }), { status: 500 });
    }
    return new Response(JSON.stringify({ error: { type: 'RATE_LIMIT' } }), { status: 429 });
  }) as typeof fetch);

  const scraping = t.get('/api/scraping'); // unterwegs, noch ohne Antwort
  await until(() => reached);
  assert.deepEqual(((await (await t.get('/api/campaigns')).json()) as any).source, { ok: false, stale: false, code: 'rate_limit', status: 429 });
  release();
  assert.equal(((await (await scraping).json()) as any).source.code, 'error'); // der eigene Fehler dieses Abrufs: 15 Sekunden
  t.advance(20); // die Pause nach dem 500 wäre vorbei, die nach dem 429 läuft noch 15 Sekunden
  for (const path of ['/api/campaigns', '/api/scraping']) {
    assert.deepEqual(((await (await t.get(path)).json()) as any).source, { ok: false, stale: false, code: 'rate_limit', status: 429 }, path);
  }
});

test('Historie eines Leads: fehlender Betrag kommt als null an, nicht als 0', async () => {
  const t = setup();
  const body = await t.body('/api/lead?id=recTESTLEAD000002');
  assert.deepEqual(body.offers.map((o: any) => [o.status, o.finalPrice]), [['sent', null]]);
  assert.deepEqual(body.payments.map((p: any) => [p.status, p.expected, p.received]), [['paid', 490, null]]);
  assert.deepEqual([body.page, body.scope, body.truncated], ['lead', 'all', []]);
  // Auf der Seite „Kampagnen“ zählen beide unter „Ohne Kampagne“ als Datensätze ohne Betrag.
  assert.equal((await t.body('/api/campaigns')).unassigned.missingAmounts, 2);
});

/** Antwortet für eine Tabelle erst nach release(), mit dem Status aus `status()`; alle anderen Tabellen wie der Nachbau. */
function gated(t: ReturnType<typeof setup>, table: string, status: () => number) {
  let release = (): void => {};
  const gate = new Promise<void>((resolve) => { release = resolve; });
  let waiting = 0;
  t.use((async (input: RequestInfo | URL, init?: RequestInit) => {
    if (new URL(String(input)).pathname.split('/')[3] !== table) return t.airtable.fetchImpl(input, init);
    waiting += 1;
    await gate;
    return status() === 200 ? t.airtable.fetchImpl(input, init) : new Response(JSON.stringify({ error: { type: 'TEST' } }), { status: status() });
  }) as typeof fetch);
  return { release, waiting: () => waiting };
}
test('gleichzeitige Anfragen an dieselbe Seite: ein Abruf, alle warten auf dasselbe Ergebnis', async () => {
  const t = setup();
  await t.get('/api/summary');
  const before = t.airtable.calls.length;
  const gate = gated(t, TABLES.runs, () => 200);
  const requests = [t.get('/api/scraping'), t.get('/api/scraping?scope=test'), t.get('/api/scraping')];
  await until(() => gate.waiting() >= 1);
  assert.equal(gate.waiting(), 1); // nur die erste Anfrage liest, die anderen warten auf sie
  gate.release();
  const bodies = await Promise.all(requests.map(async (r) => (await r).json() as Promise<any>));
  assert.deepEqual(bodies.map((b) => [b.page, b.source.ok, b.runCount]), [['scraping', true, 2], ['scraping', true, 2], ['scraping', true, 2]]);
  assert.deepEqual(t.tables().slice(before), [TABLES.runs, TABLES.rules]);
});

test('gleichzeitige Anfragen, der Abruf scheitert: alle bekommen den Fehler, danach ist aufgeräumt', async () => {
  const t = setup();
  await t.get('/api/summary');
  const before = t.airtable.calls.length;
  let status = 500;
  const gate = gated(t, TABLES.runs, () => status);
  const requests = [t.get('/api/scraping'), t.get('/api/scraping')];
  await until(() => gate.waiting() >= 1);
  gate.release();
  const responses = await Promise.all(requests);
  assert.deepEqual(responses.map((r) => r.status), [502, 502]);
  for (const r of responses) assert.deepEqual(((await r.json()) as any).source, { ok: false, stale: false, code: 'error', status: 500 });
  assert.equal(gate.waiting(), 1);
  // Nach der Pause liest die nächste Anfrage wieder selbst: kein hängender Eintrag vom gescheiterten Abruf.
  status = 200;
  t.advance(16);
  assert.equal((await t.get('/api/scraping')).status, 200);
  assert.deepEqual(t.tables().slice(before), [TABLES.runs, TABLES.rules]); // der gescheiterte Versuch erreichte den Nachbau nicht
  assert.equal(gate.waiting(), 2);
});

/** Jede Airtable-Antwort braucht einen Moment, wie im Netz: nur so überlappen sich gleichzeitige Anfragen an den Worker wirklich. */
const slowAirtable = (t: ReturnType<typeof setup>): void => t.use((async (input: RequestInfo | URL, init?: RequestInit) => {
  await pause(2);
  return t.airtable.fetchImpl(input, init);
}) as typeof fetch);

test('gleichzeitige Anfragen bei leerem Zwischenspeicher: der Grundstand wird einmal gelesen, auch für die Übersicht', async () => {
  const t = setup();
  slowAirtable(t);
  const responses = await Promise.all([t.get('/api/summary'), t.get('/api/summary?scope=test'), t.get('/api/leads'), t.get('/api/scraping'), t.get('/api/alerts')]);
  assert.deepEqual(responses.map((r) => r.status), [200, 200, 200, 200, 200]);
  const tables = t.tables();
  assert.equal(tables.filter((table) => table === TABLES.config).length, 1);
  assert.equal(tables.filter((table) => table === TABLES.leads).length, 2); // zwei Seiten Leads, einmal gelesen
  // Grundstand einmal, dazu je einmal die Zusatztabellen von Scraping (2) und Fehler und Alerts (1).
  assert.equal(tables.length, BASE.length + 3);
  // Alle Anfragen im gemeinsamen Takt: jede außer der ersten wartet, gleichzeitige warten entsprechend länger (350, 700 …).
  assert.equal(t.sleeps.length, tables.length - 1);
  assert.ok(t.sleeps.every((ms) => ms >= 350 && ms % 350 === 0), JSON.stringify(t.sleeps));
});

test('gleichzeitige Anfragen, der Grundstand scheitert: alle bekommen den Fehler, ein einziger Versuch', async () => {
  const t = setup();
  slowAirtable(t);
  t.airtable.failWith = 429;
  const responses = await Promise.all([t.get('/api/summary'), t.get('/api/campaigns'), t.get('/api/summary')]);
  assert.deepEqual(responses.map((r) => r.status), [502, 502, 502]);
  for (const r of responses) assert.deepEqual(((await r.json()) as any).source, { ok: false, stale: false, code: 'rate_limit', status: 429 });
  assert.equal(t.airtable.calls.length, 1);
  // Kein hängender Eintrag: nach der Pause liest die nächste Anfrage wieder.
  t.airtable.failWith = null;
  t.advance(36);
  assert.equal((await t.get('/api/summary')).status, 200);
  assert.equal(t.airtable.calls.length, 1 + BASE.length);
});

test('hängt der Abruf einer anderen Anfrage, liest die nächste nach der Wartezeit selbst', async () => {
  const airtable = mockAirtable(START);
  const { env } = makeEnv();
  let hang = true;
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    // Die erste Abfrage der Quell-Läufe wird nie fertig: wie eine Anfrage, deren Fenster geschlossen wurde.
    if (hang && new URL(String(input)).pathname.split('/')[3] === TABLES.runs) { hang = false; return new Promise<Response>(() => {}); }
    return airtable.fetchImpl(input, init);
  }) as typeof fetch;
  const deps = { now: () => START, fetchImpl, sleep: async () => {}, keyResolver: keys.resolver, inflightWaitMs: 150 };
  const get = (path: string) => handle(new Request(`https://dashboard.example.com${path}`, { headers: { 'Cf-Access-Jwt-Assertion': token } }), env, deps);
  const runsCalls = () => airtable.calls.filter((c) => c.table === TABLES.runs).length;
  await get('/api/summary');
  void get('/api/scraping'); // bleibt für immer unterwegs
  await until(() => !hang);
  const started = Date.now();
  // Zwei Anfragen warten gleichzeitig auf den hängenden Abruf: nach der Wartezeit liest genau eine, die andere wartet auf sie.
  const responses = await Promise.all([get('/api/scraping'), get('/api/scraping')]);
  assert.deepEqual(responses.map((r) => r.status), [200, 200]);
  assert.equal(((await responses[0].json()) as any).runCount, 2);
  assert.ok(Date.now() - started >= 60, 'hat auf den laufenden Abruf gewartet');
  assert.equal(runsCalls(), 1); // der hängende Abruf erreichte den Nachbau nicht; danach genau ein Abruf
  assert.equal((await get('/api/scraping')).status, 200); // aus dem Zwischenspeicher, ohne Warten
  assert.equal(runsCalls(), 1);
});

test('zwei Fehler mit demselben Pausenende: der erste bleibt der gemeldete', async () => {
  const t = setup();
  await t.get('/api/summary');
  let release = (): void => {};
  let reached = false;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  t.use((async (input: RequestInfo | URL) => {
    const table = new URL(String(input)).pathname.split('/')[3];
    if (table === TABLES.runs) {
      reached = true;
      await gate;
      return new Response(JSON.stringify({ error: { type: 'TEST' } }), { status: 503 });
    }
    return new Response(JSON.stringify({ error: { type: 'TEST' } }), { status: 500 });
  }) as typeof fetch);
  const scraping = t.get('/api/scraping');
  await until(() => reached); // erst wenn Scraping unterwegs ist, scheitert die Seite „Kampagnen“
  assert.equal(((await (await t.get('/api/campaigns')).json()) as any).source.status, 500); // Pause bis +15 s
  release();
  assert.equal(((await (await scraping).json()) as any).source.status, 503); // gleiches Ende: +15 s
  t.advance(5);
  for (const path of ['/api/campaigns', '/api/scraping', '/api/alerts']) {
    assert.deepEqual(((await (await t.get(path)).json()) as any).source, { ok: false, stale: false, code: 'error', status: 500 }, path);
  }
});

test('Leads: Suche, Status und Kampagne aus dem Grundstand, ohne weitere Anfrage und ohne Formel aus der Eingabe', async () => {
  const t = setup();
  const all = await t.body('/api/leads');
  assert.deepEqual(t.tables(), BASE);
  assert.deepEqual([all.page, all.total, all.matches], ['leads', 3, 3]);
  assert.deepEqual(all.campaigns, [{ id: 'recTESTKAMPAGNE1', name: 'TEST Kampagne Eins' }, { id: 'recTESTKAMPAGNE2', name: 'TEST Kampagne Zwei' }]);

  const hit = await t.body("/api/leads?q=gesperrt%27)%2C%7BTelefon%7D");
  assert.equal(hit.matches, 0);
  assert.deepEqual((await t.body('/api/leads?q=GESPERRT')).items.map((l: any) => l.firma), ['TEST Gesperrt KG']);
  assert.deepEqual((await t.body('/api/leads?status=reached')).items.map((l: any) => l.firma), ['TEST Beispiel AG']);
  assert.deepEqual((await t.body('/api/leads?campaign=recTESTKAMPAGNE1')).items.map((l: any) => l.firma), ['TEST Musterbau GmbH']);
  assert.equal((await t.body('/api/leads?campaign=none')).matches, 2);
  assert.equal((await t.body('/api/leads?scope=real')).total, 0);
  assert.deepEqual(t.tables(), BASE); // alles aus dem Zwischenspeicher
  assert.ok(t.airtable.calls.every((c) => !JSON.stringify(c.body).includes('gesperrt')));
});

test('Historie eines Leads: Eckdaten der Anrufe, Angebote und Zahlungen', async () => {
  const t = setup();
  const response = await t.get(LEAD_PATH);
  assert.equal(response.status, 200);
  const body = (await response.json()) as any;
  assert.deepEqual(t.tables(), [...BASE, TABLES.calls, TABLES.actions, TABLES.runs]);
  assert.equal(body.page, 'lead');
  assert.equal(body.lead.firma, 'TEST Musterbau GmbH');
  assert.equal(body.campaignName, 'TEST Kampagne Eins');
  assert.deepEqual(body.calls.map((c: any) => [c.outcome, c.type, c.durationSec, c.agent]), [['offer_promised', 'erstgespraech', 184, 'stepsales-gemini']]);
  assert.deepEqual(body.offers.map((o: any) => [o.status, o.finalPrice]), [['sent', 790]]);
  assert.deepEqual(body.payments.map((p: any) => [p.status, p.expected]), [['pending', 790]]);
});

test('Historie eines Leads folgt dem Filter: Lead außerhalb des Filters 404 ohne Abfrage der Anrufe', async () => {
  const t = setup();
  // Alle Leads des Nachbaus sind Testdaten.
  assert.equal((await t.get(`${LEAD_PATH}&scope=real`)).status, 404);
  assert.deepEqual(t.tables(), BASE);
  const inTest = await t.body(`${LEAD_PATH}&scope=test`);
  assert.deepEqual([inTest.page, inTest.scope, inTest.calls.length, inTest.offers.length, inTest.payments.length], ['lead', 'test', 1, 1, 1]);
  assert.equal((await t.body(`${LEAD_PATH}&scope=unsinn`)).scope, 'all');
});

test('Historie eines Leads: ungültige ID 400, unbekannter Lead 404 ohne Abfrage der Anrufe', async () => {
  const t = setup();
  for (const query of ['', '?id=', '?id=x', "?id=rec'%20OR%201=1", '?id=recTESTLEAD00000', '?id=recTESTLEAD0000011']) {
    assert.equal((await t.get(`/api/lead${query}`)).status, 400, query);
  }
  assert.equal(t.airtable.calls.length, 0);
  assert.equal((await t.get('/api/lead?id=recUNBEKANNT00001')).status, 404);
  assert.deepEqual(t.tables(), BASE);
});

test('Scraping: Quell-Läufe und Lead-Regeln', async () => {
  const t = setup();
  const body = await t.body('/api/scraping');
  assert.deepEqual(t.tables(), [...BASE, TABLES.runs, TABLES.rules]);
  assert.deepEqual(t.airtable.calls[BASE.length].body.sort, [{ field: 'Gestartet', direction: 'desc' }]);
  assert.equal(body.page, 'scraping');
  assert.equal(body.month, '2026-12');
  assert.deepEqual(body.totals.month, { runs: 2, failed: 1, read: 134, valid: 90, costUsd: null, creditsUsed: 134 });
  assert.deepEqual(body.runs.map((r: any) => [r.source, r.provider, r.status, r.campaignName, r.costUsd, r.capUsd]), [
    ['indeed', 'theirstack', 'succeeded', 'TEST Kampagne Eins', null, null],
    ['stepstone', 'apify', 'failed', '', null, 1],
  ]);
  assert.deepEqual(body.rules.map((r: any) => [r.name, r.campaignName, r.supplier, r.limitPerRun, r.scraping]), [['TEST Regel', 'TEST Kampagne Eins', 'theirstack', 134, true]]);
  assert.equal((await t.body('/api/scraping?scope=real')).runCount, 0);
});

test('Berufsgruppen: Berichte, Vorschläge und Suchbegriffe je Regel, drei Anfragen, nur Anzeige', async () => {
  const t = setup();
  const body = await t.body('/api/jobgroups');
  assert.deepEqual(t.tables(), [...BASE, TABLES.reports, TABLES.proposals, TABLES.rules]);
  const [reports, proposals, rules] = t.airtable.calls.slice(BASE.length);
  assert.deepEqual(reports.body.sort, [{ field: 'Erstellt am', direction: 'desc' }]);
  // Über der Seitengrenze bleiben die Vorschläge, die am spätesten verfallen: die neuesten.
  assert.deepEqual(proposals.body.sort, [{ field: 'Verfällt am', direction: 'desc' }]);
  // Wer entschieden hat, die Notiz und die Kennzahlen je Sektor werden nicht einmal gelesen.
  for (const call of [reports, proposals, rules]) {
    for (const field of ['Entschieden von', 'Notiz', 'Kennzahlen je Sektor']) assert.ok(!(call.body.fields as string[]).includes(field), field);
    assert.equal(call.method, 'POST'); // listRecords: lesen
    assert.equal(call.body.filterByFormula, undefined);
  }
  assert.equal(body.page, 'jobgroups');
  assert.deepEqual([body.report.name, body.report.dataDate, body.report.stale, body.report.credits, body.reportCount], ['TEST Bericht 2026-12', '2026-11-28', false, 12, 2]);
  assert.equal(body.report.summary, 'TEST Kurzfassung\nzweite Zeile');
  assert.deepEqual(body.counts, { vorgeschlagen: 2, angenommen: 0, abgelehnt: 1, verfallen: 0, umgesetzt: 1, other: 0 });
  // Offene: der früher verfallende zuerst; am 2026-12-01 ist der vom 15.11. abgelaufen.
  assert.deepEqual(body.open.map((p: any) => [p.term, p.kind, p.ruleName, p.campaignName, p.expires, p.expired]), [
    ['TEST Vorschlag Alt', 'streichen', 'TEST Regel', 'TEST Kampagne Eins', '2026-11-15', true],
    ['TEST Vorschlag Dachdecker', 'aufnehmen', 'TEST Regel', 'TEST Kampagne Eins', '2026-12-31', false],
  ]);
  assert.deepEqual(body.history.map((p: any) => [p.term, p.status, p.ruleName]), [['TEST Vorschlag Abgelehnt', 'abgelehnt', ''], ['TEST Vorschlag Umgesetzt', 'umgesetzt', 'TEST Regel']]);
  assert.deepEqual(body.rules, [{ id: 'recTESTREGEL0001', name: 'TEST Regel', campaignName: 'TEST Kampagne Eins', terms: ['TEST Suchbegriff'], termCount: 1, fromRepo: false }]);
  assert.deepEqual([body.airtable.tables.proposals, body.airtable.tables.reports], [TABLES.proposals, TABLES.reports]);
  // Die Tabellen haben kein Feld „Testdaten“: Der Filter ändert die Seite nicht.
  assert.equal((await t.body('/api/jobgroups?scope=real')).openCount, 2);
  // Zwischenspeicher: innerhalb von 60 Sekunden keine weitere Anfrage.
  assert.equal(t.tables().length, BASE.length + 3);
});

test('Berufsgruppen über der Seitengrenze: höchstens drei Seiten Vorschläge, die Kürzung wird gemeldet', async () => {
  const page = (n: number) => Array.from({ length: 2 }, (_, i) => ({ id: `recTESTVIELE${n}${i}00`, fields: { Begriff: `TEST viele ${n}${i}`, Status: 'vorgeschlagen' } }));
  const t = setup({}, (data) => { data[TABLES.proposals] = [page(1), page(2), page(3), page(4)]; });
  const body = await t.body('/api/jobgroups');
  assert.equal(t.tables().filter((table) => table === TABLES.proposals).length, 3);
  assert.equal(body.openCount, 6);
  assert.ok(body.truncated.includes('Suchbegriff-Vorschläge'), JSON.stringify(body.truncated));
});

test('Berufsgruppen ohne Bericht und ohne Vorschläge: klarer Leerzustand statt Fehler', async () => {
  const t = setup({}, (data) => {
    data[TABLES.reports] = [[]];
    data[TABLES.proposals] = [[]];
    data[TABLES.rules][0][0].fields.Suchbegriffe = '';
  });
  const body = await t.body('/api/jobgroups');
  assert.equal(body.source.ok, true);
  assert.deepEqual([body.report, body.reportCount, body.openCount, body.historyCount, body.open, body.history], [null, 0, 0, 0, [], []]);
  assert.deepEqual(body.rules.map((r: any) => [r.terms, r.termCount, r.fromRepo]), [[[], 0, true]]);
});

test('Fehler und Alerts: offene Einträge aus dem Grundstand, erledigte der letzten 7 Tage eigens gelesen', async () => {
  const t = setup();
  const body = await t.body('/api/alerts');
  assert.deepEqual(t.tables(), [...BASE, TABLES.errors]);
  assert.equal(t.airtable.calls[BASE.length - 3].body.filterByFormula, 'NOT({Erledigt})');
  assert.equal(t.airtable.calls[BASE.length].body.filterByFormula, "AND({Erledigt}, IS_AFTER({Zeit}, DATEADD(NOW(), -7, 'days')))");
  assert.equal(body.page, 'alerts');
  assert.deepEqual(body.open, { critical: 0, error: 1, warn: 0, info: 0, other: 0 });
  assert.deepEqual([body.alertPending, body.alertSent, body.openCount, body.resolvedCount], [1, 0, 1, 1]);
  assert.deepEqual(body.resolved.map((e: any) => [e.short, e.level, e.alertSent]), [['TEST erledigter Fehler', 'critical', true]]);
});

test('keine Seite gibt Telefonnummern, E-Mail-Adressen, Gesprächsinhalte oder Config-Geheimnisse heraus', async () => {
  const t = setup();
  for (const path of [...PAGE_PATHS, LEAD_PATH, '/api/lead?id=recTESTLEAD000002']) {
    const text = await (await t.get(path)).text();
    // Suchbegriffe zeigt nur die Seite „Berufsgruppen“ (#284, Entscheidung von Denis: Stufe 1 mit den aktiven Suchbegriffen je Lead-Regel).
    const allowed = path === '/api/jobgroups' ? ['TEST Suchbegriff'] : [];
    for (const marker of [...SECRET_MARKERS, ...CONTENT_MARKERS]) {
      if (!allowed.includes(marker)) assert.ok(!text.includes(marker), `${path}: ${marker}`);
    }
    assert.ok(!text.includes('test-token-kein-echter'), path);
  }
});

test('Airtable-Ausfall bei den Zusatztabellen: Fehler statt leerer Zahlen, danach Pause für alle Seiten', async () => {
  const t = setup();
  await t.get('/api/summary');
  t.airtable.failWith = 429;
  const response = await t.get('/api/campaigns');
  assert.equal(response.status, 502);
  const body = (await response.json()) as any;
  assert.deepEqual(body.source, { ok: false, stale: false, code: 'rate_limit', status: 429 });
  assert.equal(body.campaigns, undefined);
  const after = t.airtable.calls.length;
  assert.equal(after, BASE.length + 1); // nach dem ersten Fehler abgebrochen, kein Wiederholversuch

  t.advance(30);
  assert.equal((await t.get('/api/scraping')).status, 502);
  assert.equal((await t.get('/api/campaigns')).status, 502);
  assert.equal(t.airtable.calls.length, after); // Airtable sperrt 30 Sekunden: keine Seite fragt
  assert.equal((await t.get('/api/leads')).status, 200); // braucht nur den Grundstand
  t.airtable.failWith = null;
  t.advance(6);
  assert.equal((await t.get('/api/campaigns')).status, 200);
});

test('Pause nach einem Fehler auf einer Seite gilt auch für die Übersicht', async () => {
  const t = setup();
  await t.get('/api/summary');
  t.advance(40);
  t.airtable.failWith = 429;
  assert.equal((await t.get('/api/campaigns')).status, 502);
  const after = t.airtable.calls.length;
  t.airtable.failWith = null;
  t.advance(25); // der Grundstand ist jetzt älter als 60 Sekunden, die Sperre von Airtable läuft noch
  const response = await t.get('/api/summary');
  assert.equal(response.status, 200);
  assert.deepEqual(((await response.json()) as any).source, { ok: false, stale: true, code: 'rate_limit', status: 429 });
  assert.equal(t.airtable.calls.length, after);
  t.advance(11);
  assert.deepEqual(((await (await t.get('/api/summary')).json()) as any).source, { ok: true, stale: false, code: '', status: 0 });
});

test('Airtable-Ausfall mit älteren Daten: alte Daten, klar als veraltet markiert', async () => {
  const t = setup();
  await t.get('/api/scraping');
  const first = t.airtable.calls.length;
  t.airtable.failWith = 500;
  t.advance(61);
  const response = await t.get('/api/scraping');
  assert.equal(response.status, 200);
  const body = (await response.json()) as any;
  assert.deepEqual(body.source, { ok: false, stale: true, code: 'error', status: 500 });
  assert.equal(body.dataAt, START.toISOString());
  assert.equal(body.runCount, 2);
  // Der Grundstand ist gescheitert: die Zusatztabellen werden dann gar nicht erst gefragt.
  assert.equal(t.airtable.calls.length, first + 1);
});

test('Airtable-Ausfall ohne Daten: Fehler, keine Seite', async () => {
  const t = setup();
  t.airtable.failWith = 403;
  for (const path of [...PAGE_PATHS, LEAD_PATH]) {
    const response = await t.get(path);
    assert.equal(response.status, 502, path);
    assert.equal(((await response.json()) as any).source.code, 'auth');
  }
  assert.equal(t.airtable.calls.length, 1);
});

test('fehlendes Airtable-Token: klare Meldung, keine Anfrage', async () => {
  const t = setup({ AIRTABLE_TOKEN: '' });
  for (const path of [...PAGE_PATHS, LEAD_PATH]) {
    const response = await t.get(path);
    assert.equal(response.status, 503, path);
    assert.equal(((await response.json()) as any).source.code, 'not_configured');
  }
  assert.equal(t.airtable.calls.length, 0);
});

test('jedes Feld, das das Dashboard liest oder in einer Formel nennt, steht in airtable/schema.json', async () => {
  const schema = JSON.parse(readFileSync(new URL('../../airtable/schema.json', import.meta.url), 'utf8')) as {
    tables: { id: string; name: string; fields: { name: string }[] }[];
  };
  const fieldsOf = new Map(schema.tables.map((table) => [table.id, new Set(table.fields.map((f) => f.name))]));
  const t = setup();
  for (const path of ['/api/summary', ...PAGE_PATHS, LEAD_PATH]) assert.equal((await t.get(path)).status, 200, path);
  assert.deepEqual([...new Set(t.tables())].sort(), Object.values(TABLES).sort()); // jede Tabelle aus TABLES wurde gelesen

  let checked = 0;
  for (const call of t.airtable.calls) {
    const known = fieldsOf.get(call.table);
    assert.ok(known, `Tabelle ${call.table} fehlt in schema.json`);
    const sort = (call.body.sort as { field: string }[] | undefined) ?? [];
    const inFormula = [...String(call.body.filterByFormula ?? '').matchAll(/\{([^}]+)\}/g)].map((m) => m[1]);
    for (const name of [...(call.body.fields as string[]), ...sort.map((s) => s.field), ...inFormula]) {
      assert.ok(known.has(name), `${call.table}: Feld „${name}“ steht nicht in schema.json`);
      checked += 1;
    }
  }
  assert.ok(checked > 100);
});

test('#233: Quell-Läufe für die Kosten nicht lesbar: Kampagnen-Seite und Lead-Historie laden trotzdem, Kosten ohne Wert', async () => {
  const t = setup();
  const inner = t.airtable.fetchImpl;
  // Nur die Abfrage der Kosten scheitert (sie fragt nach „Provider“, die Seite „Scraping“ nicht).
  t.use((async (input: RequestInfo | URL, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body ?? '{}')) as { fields?: string[] };
    if (String(input).includes(TABLES.runs) && body.fields?.[0] === 'Provider') {
      return new Response(JSON.stringify({ error: { type: 'SERVER_ERROR' } }), { status: 500 });
    }
    return inner(input, init);
  }) as typeof fetch);
  const page = await t.get('/api/campaigns');
  assert.equal(page.status, 200);
  const body = (await page.json()) as any;
  assert.equal(body.campaigns[0].costs.leads.theirstackCredits, null);
  assert.equal(body.costRunsReadable, false);
  const ts = body.budget.items.find((i: any) => i.provider === 'theirstack');
  assert.equal(ts.used, null);
  const lead = await t.get(LEAD_PATH);
  assert.equal(lead.status, 200);
});

test('#233: Netzfehler bei den Kosten-Läufen (kein Airtable-Fehler) hält die Seite nicht auf', async () => {
  const t = setup();
  const inner = t.airtable.fetchImpl;
  t.use((async (input: RequestInfo | URL, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body ?? '{}')) as { fields?: string[] };
    if (String(input).includes(TABLES.runs) && body.fields?.[0] === 'Provider') throw new TypeError('network down');
    return inner(input, init);
  }) as typeof fetch);
  const page = await t.get('/api/campaigns');
  assert.equal(page.status, 200);
  assert.equal(((await page.json()) as any).costRunsReadable, false);
});

// ---- Gesprächsqualität (#313) ----

test('Gesprächsqualität: eigene Abfrage der Anrufe, getrennt nach Rolle, ohne Session-ID in der Antwort', async () => {
  const t = setup({}, (data) => {
    data[TABLES.calls][0].push({
      id: 'recTESTCALL000003',
      fields: {
        Start: START.toISOString(), Agent: 'stepsales-inbound', Typ: 'inbound', Testdaten: true,
        'Antwortzeit Messwerte': 0, 'Antworten Agentin': 2, 'Überlappungen': 0, 'Tool-Fehler': 0, 'Tool-Ausfälle': 0,
      },
    });
  });
  const response = await t.get('/api/quality?scope=all');
  assert.equal(response.status, 200);
  const body = (await response.json()) as any;
  assert.equal(body.page, 'quality');
  assert.equal(body.today, '2026-12-01');
  assert.equal(body.windowFrom, '2026-11-25');
  const out = body.rows.find((r: any) => r.role === 'outbound');
  const inbound = body.rows.find((r: any) => r.role === 'inbound');
  // Anruf 1 hat Kennzahlen, Anruf 2 nicht: beide zählen, nur Anruf 1 geht in die Summen ein.
  assert.deepEqual([out.calls, out.callsWithData, out.responseMedianMs, out.responseMaxMs, out.measurements, out.assistantMessages, out.overlaps], [2, 1, 1200, 1600, 2, 3, 1]);
  assert.deepEqual([inbound.calls, inbound.callsWithData, inbound.responseMedianMs, inbound.responseMaxMs, inbound.measurements, inbound.assistantMessages], [1, 1, null, null, 0, 2]);
  assert.ok(!JSON.stringify(body).includes('RM_TESTQUALITY01'));
  // Die Abfrage fragt die Qualitätsfelder bei Anrufe ab, zusätzlich zum Grundstand.
  const qualityCall = t.airtable.calls.at(-1)!;
  assert.equal(qualityCall.table, TABLES.calls);
  assert.ok((qualityCall.body.fields as string[]).includes('LiveKit Session-ID'));
  assert.equal(qualityCall.body.filterByFormula, "IS_AFTER({Start}, DATEADD(NOW(), -8, 'days'))");
  // Filter und Cache: innerhalb von 60 Sekunden keine weitere Anfrage, scope filtert.
  const before = t.airtable.calls.length;
  const testOnly = await t.body('/api/quality?scope=test');
  assert.equal(t.airtable.calls.length, before);
  assert.deepEqual(testOnly.rows.map((r: any) => [r.role, r.calls]), [['outbound', 2], ['inbound', 1]]);
});

test('Gesprächsqualität: fehlen die Felder in Airtable (422), meldet die Route readable=false und sperrt die Base nicht', async () => {
  const t = setup();
  const inner = t.airtable.fetchImpl;
  t.use((async (input: RequestInfo | URL, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body ?? '{}')) as { fields?: string[] };
    if (String(input).includes(TABLES.calls) && body.fields?.includes('LiveKit Session-ID')) {
      return new Response(JSON.stringify({ error: { type: 'UNKNOWN_FIELD_NAME' } }), { status: 422 });
    }
    return inner(input, init);
  }) as typeof fetch);
  const quality = await t.get('/api/quality');
  assert.equal(quality.status, 200);
  const body = (await quality.json()) as any;
  assert.equal(body.readable, false);
  assert.deepEqual(body.rows.map((r: any) => [r.role, r.calls, r.responseMedianMs]), [['outbound', 0, null], ['inbound', 0, null]]);
  // Keine 15-Sekunden-Sperre: eine Seite mit Zusatzdaten fragt Airtable sofort weiter.
  t.airtable.failWith = 500;
  const failing = await t.get('/api/scraping');
  assert.equal(failing.status, 502);
});

// ---- Zahl der offenen Vorschläge für die Übersicht (#284) ----

const OPEN_PATH = '/api/jobgroups/open';
const openCalls = (t: ReturnType<typeof setup>) => t.airtable.calls.filter((c) => c.table === TABLES.proposals);

test('offene Vorschläge: eine lesende Anfrage, nur das Feld Status, Zahl wie auf der Seite „Berufsgruppen“', async () => {
  const t = setup();
  const response = await t.get(OPEN_PATH);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { ok: true, open: 2, capped: false, at: START.toISOString(), stale: false });
  // Genau eine Anfrage, ohne den Grundstand der Übersicht: Die Adresse hängt nicht an /api/summary.
  assert.deepEqual(t.tables(), [TABLES.proposals]);
  const [call] = t.airtable.calls;
  assert.equal(call.method, 'POST'); // listRecords: lesen
  assert.deepEqual(call.body.fields, ['Status']);
  assert.equal(call.body.filterByFormula, "{Status}='vorgeschlagen'");
  assert.equal(call.authorization, 'Bearer test-token-kein-echter');
  assert.equal((await t.body('/api/jobgroups')).openCount, 2);
});

test('offene Vorschläge: ohne Anmeldung keine Zahl, andere Methoden abgelehnt, ohne Token keine Anfrage', async () => {
  const t = setup();
  assert.equal((await t.get(OPEN_PATH, {}, false)).status, 403);
  assert.equal((await t.get(OPEN_PATH, { method: 'POST' })).status, 405);
  assert.equal(t.airtable.calls.length, 0);
  const none = setup({ AIRTABLE_TOKEN: '' });
  const response = await none.get(OPEN_PATH);
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), { ok: false, code: 'not_configured' });
  assert.equal(none.airtable.calls.length, 0);
});

test('offene Vorschläge: höchstens alle 3 Stunden eine Anfrage, auch wenn die Übersicht jede Minute lädt', async () => {
  const t = setup();
  await t.get(OPEN_PATH);
  for (let minute = 1; minute < 180; minute += 1) {
    t.advance(60);
    await t.get('/api/summary');
    assert.equal(((await t.body(OPEN_PATH)).at), START.toISOString());
  }
  assert.equal(openCalls(t).length, 1);
  t.advance(60); // 3 Stunden nach dem ersten Lesen
  assert.equal((await t.body(OPEN_PATH)).at, new Date(START.getTime() + 3 * 60 * 60_000).toISOString());
  assert.equal(openCalls(t).length, 2);
});

test('offene Vorschläge: ohne Vorschläge 0, über 100 als Untergrenze gemeldet', async () => {
  const empty = setup({}, (data) => { data[TABLES.proposals] = [[]]; });
  assert.deepEqual([(await empty.body(OPEN_PATH)).open, (await empty.body(OPEN_PATH)).capped], [0, false]);
  resetStateForTests(); // der Zwischenspeicher gilt je Worker-Instanz, nicht je Nachbau
  const rows = (n: number) => Array.from({ length: 3 }, (_, i) => ({ id: `recTESTOFFEN${n}${i}00`, fields: { Status: 'vorgeschlagen' } }));
  const many = setup({}, (data) => { data[TABLES.proposals] = [rows(1), rows(2)]; });
  const body = await many.body(OPEN_PATH);
  assert.deepEqual([body.open, body.capped], [3, true]); // nur die erste Seite wird gelesen
  assert.equal(openCalls(many).length, 1);
});

test('offene Vorschläge: die Seite „Berufsgruppen“ liefert die Zahl ohne weitere Anfrage', async () => {
  const t = setup();
  await t.get('/api/jobgroups');
  const before = t.airtable.calls.length;
  assert.deepEqual(await t.body(OPEN_PATH), { ok: true, open: 2, capped: false, at: START.toISOString(), stale: false });
  assert.equal(t.airtable.calls.length, before);
});

test('offene Vorschläge: nach einem Fehler 3 Stunden keine neue Anfrage; ein älterer Stand bleibt und heißt veraltet', async () => {
  const t = setup();
  t.airtable.failWith = 500;
  const failed = await t.get(OPEN_PATH);
  assert.equal(failed.status, 502);
  assert.deepEqual(await failed.json(), { ok: false, code: 'error' });
  t.airtable.failWith = null;
  t.advance(3 * 60 * 60 - 60);
  const waiting = await t.get(OPEN_PATH);
  assert.equal(waiting.status, 503);
  assert.deepEqual(await waiting.json(), { ok: false, code: 'backoff' });
  assert.equal(openCalls(t).length, 1);
  // Der Fehler hier hält die Übersicht nicht auf.
  assert.equal((await t.get('/api/summary')).status, 200);
  t.advance(60);
  assert.equal((await t.body(OPEN_PATH)).open, 2);
  const readAt = new Date(START.getTime() + 3 * 60 * 60_000).toISOString();

  // Mit einem älteren Stand: Ein Fehler beim nächsten Lesen lässt die Zahl stehen und meldet sie als veraltet.
  t.advance(3 * 60 * 60);
  t.airtable.failWith = 403;
  assert.deepEqual(await t.body(OPEN_PATH), { ok: true, open: 2, capped: false, at: readAt, stale: true });
  assert.equal(openCalls(t).length, 3);
  assert.equal((await t.body(OPEN_PATH)).stale, true);
  assert.equal(openCalls(t).length, 3);
});

test('offene Vorschläge: ein 429 sperrt auch die Übersicht 35 Sekunden; während einer Pause wird nicht gelesen', async () => {
  const t = setup();
  await t.get('/api/summary');
  t.advance(61);
  t.airtable.failWith = 429;
  const limited = await t.get(OPEN_PATH);
  assert.equal(limited.status, 502);
  assert.deepEqual(await limited.json(), { ok: false, code: 'rate_limit' });
  const after = t.airtable.calls.length;
  t.airtable.failWith = null;
  const summary = await t.body('/api/summary');
  assert.deepEqual(summary.source, { ok: false, stale: true, code: 'rate_limit', status: 429 });
  assert.equal(t.airtable.calls.length, after);

  // Umgekehrt: Läuft eine Pause der Übersicht, fragt die Zahl Airtable nicht.
  resetStateForTests();
  const other = setup();
  other.airtable.failWith = 429;
  assert.equal((await other.get('/api/summary')).status, 502);
  other.airtable.failWith = null;
  const paused = await other.get(OPEN_PATH);
  assert.equal(paused.status, 503);
  assert.equal(openCalls(other).length, 0);
});

test('offene Vorschläge: die Antwort enthält nur Zahl und Zeit, keine Inhalte der Vorschläge', async () => {
  const t = setup();
  const text = await (await t.get(OPEN_PATH)).text();
  assert.deepEqual(Object.keys(JSON.parse(text)).sort(), ['at', 'capped', 'ok', 'open', 'stale']);
  for (const marker of [...SECRET_MARKERS, ...CONTENT_MARKERS, 'TEST Vorschlag', 'TEST Notiz']) assert.ok(!text.includes(marker), marker);
});

// ---- Offene Punkte der Merge-Notiz zu PR #300 (#222) ----

test('Kampagnen über der Seitengrenze: ist auch die Abfrage der wählbaren Kampagnen gekürzt, wird das gemeldet', async () => {
  const t = setup({}, manyCampaigns(350));
  const inner = t.airtable.fetchImpl;
  // Die Abfrage der wählbaren Kampagnen liefert auf jeder Seite eine Fortsetzung: Sie stößt an ihre Seitengrenze.
  t.use((async (input: RequestInfo | URL, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
    const dialable = new URL(String(input)).pathname.split('/')[3] === TABLES.campaigns && String(body.filterByFormula ?? '').includes("{Status}='Aktiv'");
    return dialable ? new Response(JSON.stringify({ records: [], offset: 'weiter' }), { status: 200 }) : inner(input, init);
  }) as typeof fetch);
  const body = await t.body('/api/summary');
  assert.deepEqual(body.truncated, ['Kampagnen', 'Kampagnen (wählbar)']);
});

test('Grundstand: wer sich an einen laufenden Abruf hängt, verlängert die Frische des Zwischenspeichers nicht', async () => {
  const airtable = mockAirtable(START);
  const { env } = makeEnv();
  let nowMs = START.getTime();
  let release: () => void = () => {};
  let held = false;
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    // Die erste Anfrage des ersten Abrufs wartet, bis der Test sie freigibt.
    if (!held) { held = true; await new Promise<void>((resolve) => { release = resolve; }); }
    return airtable.fetchImpl(input, init);
  }) as typeof fetch;
  const logs: string[] = [];
  const original = console.log;
  console.log = (line: unknown) => { logs.push(String(line)); };
  try {
    const get = () => handle(new Request('https://dashboard.example.com/api/summary', { headers: { 'Cf-Access-Jwt-Assertion': token } }), env,
      { now: () => new Date(nowMs), fetchImpl, sleep: async () => {}, keyResolver: keys.resolver });
    const first = get(); // beginnt um 09:00:00
    await until(() => held);
    nowMs += 15_000;
    const second = get(); // hängt sich um 09:00:15 an
    await pause(25);
    release();
    assert.deepEqual([(await first).status, (await second).status], [200, 200]);
    const reads = airtable.calls.length;
    assert.equal(logs.filter((line) => line.includes('airtable_refresh')).length, 1); // eine Zeile, nicht eine zweite mit requests: 0
    // 61 Sekunden nach dem Beginn des Abrufs ist der Stand alt, auch wenn die zweite Anfrage erst 46 Sekunden her ist.
    nowMs = START.getTime() + 61_000;
    await get();
    assert.ok(airtable.calls.length > reads, 'nach Ablauf der 60 Sekunden wird neu gelesen');
  } finally {
    console.log = original;
  }
});

test('Grundstand: eine Pause, die während des Wartens begann und endete, wird danach nicht mehr gemeldet', async () => {
  const airtable = mockAirtable(START);
  const { env } = makeEnv();
  let nowMs = START.getTime();
  let hang = true;
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    if (hang) { hang = false; return new Promise<Response>(() => {}); } // der erste Abruf des Grundstands hängt
    return airtable.fetchImpl(input, init);
  }) as typeof fetch;
  const deps = { now: () => new Date(nowMs), fetchImpl, sleep: async () => {}, keyResolver: keys.resolver, inflightWaitMs: 150 };
  const get = (path: string) => handle(new Request(`https://dashboard.example.com${path}`, { headers: { 'Cf-Access-Jwt-Assertion': token } }), env, deps);
  void get('/api/summary'); // bleibt für immer unterwegs
  await until(() => !hang);
  const waiting = get('/api/summary'); // wartet auf den hängenden Abruf
  await pause(20);
  // Während des Wartens setzt ein 429 der Auswahl eine Pause ...
  airtable.failWith = 429;
  assert.equal(((await (await get('/api/control/options')).json()) as any).code, 'rate_limit');
  airtable.failWith = null;
  // ... und sie läuft ab, bevor die Wartezeit endet.
  nowMs += 10 * 60_000;
  const body = (await (await waiting).json()) as any;
  assert.equal(body.source.ok, true, JSON.stringify(body.source));
});

// ---- Sperre nach einem Fehler zählt ab der Antwort (#221), auch auf den Seiten ----

/** Eine Tabelle antwortet erst nach 20 Sekunden mit 429; alles andere kommt aus dem Nachbau. */
function slow429(table: string) {
  const airtable = mockAirtable(START);
  const { env } = makeEnv();
  const state = { nowMs: START.getTime(), fail: true };
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    if (state.fail && new URL(String(input)).pathname.split('/')[3] === table) {
      state.nowMs += 20_000;
      return new Response('{}', { status: 429 });
    }
    return airtable.fetchImpl(input, init);
  }) as typeof fetch;
  const deps = { now: () => new Date(state.nowMs), fetchImpl, sleep: async () => {}, keyResolver: keys.resolver };
  const get = (path: string) => handle(new Request(`https://dashboard.example.com${path}`, { headers: { 'Cf-Access-Jwt-Assertion': token } }), env, deps);
  const count = (id: string) => airtable.calls.filter((c) => c.table === id).length;
  return { state, get, count };
}

test('Seite: die Sperre nach einem 429 zählt ab der Antwort, nicht ab dem Beginn der Anfrage', async () => {
  const t = slow429(TABLES.runs);
  assert.equal((await t.get('/api/summary')).status, 200); // Grundstand liegt im Zwischenspeicher
  const first = (await (await t.get('/api/scraping')).json()) as any; // 429 nach 20 Sekunden
  assert.equal(first.source.code, 'rate_limit');
  t.state.fail = false;
  // 30 Sekunden nach der Antwort (50 nach dem Beginn) sperrt Airtable noch: keine neue Anfrage.
  t.state.nowMs = START.getTime() + 20_000 + 30_000;
  assert.equal(((await (await t.get('/api/scraping')).json()) as any).source.code, 'rate_limit');
  assert.equal(t.count(TABLES.runs), 0);
  // 36 Sekunden nach der Antwort ist die Sperre vorbei.
  t.state.nowMs = START.getTime() + 20_000 + 36_000;
  assert.equal(((await (await t.get('/api/scraping')).json()) as any).source.ok, true);
  assert.ok(t.count(TABLES.runs) > 0);
});

test('offene Vorschläge: ein 429 sperrt die Base ab der Antwort, nicht ab dem Beginn der Anfrage', async () => {
  const t = slow429(TABLES.proposals);
  assert.equal((await t.get('/api/summary')).status, 200);
  assert.equal((await t.get('/api/jobgroups/open')).status, 502); // 429 nach 20 Sekunden
  t.state.fail = false;
  // 30 Sekunden nach der Antwort gilt die Sperre der Base noch: Auch die Seite „Scraping“ liest nichts.
  t.state.nowMs = START.getTime() + 20_000 + 30_000;
  assert.equal(((await (await t.get('/api/scraping')).json()) as any).source.code, 'rate_limit');
  assert.equal(t.count(TABLES.runs), 0);
});

test('Grundstand: wird während des Lesens das Wählen ausgeschaltet, zeigt die Übersicht danach nicht mehr den alten Stand', async () => {
  let dial: { fields: Record<string, unknown> } | undefined;
  const airtable = mockAirtable(START, (data) => {
    dial = data[TABLES.config].flat().find((r) => r.fields['Schlüssel'] === 'dial_enabled');
    dial!.fields.Wert = 'true';
  });
  const { env } = makeEnv({ AIRTABLE_WRITE_TOKEN: 'write-token-kein-echter' });
  let release: () => void = () => {};
  let held = false;
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const table = new URL(String(input)).pathname.split('/')[3];
    if (init?.method === 'PATCH') { dial!.fields.Wert = 'false'; return new Response(String(init.body), { status: 200 }); }
    if (table === TABLES.errors && !String(init?.body).includes('filterByFormula')) return new Response(JSON.stringify({ records: [{ id: 'recLOG' }] }));
    // Die Kopie entsteht vor dem Warten: Config ist gelesen, der Rest des Abrufs hängt noch.
    if (!held && table === TABLES.leads) { held = true; await new Promise<void>((resolve) => { release = resolve; }); }
    return airtable.fetchImpl(input, init);
  }) as typeof fetch;
  const deps = { now: () => START, fetchImpl, sleep: async () => {}, keyResolver: keys.resolver };
  const headers = { 'Cf-Access-Jwt-Assertion': token };
  const get = async () => (await (await handle(new Request('https://dashboard.example.com/api/summary', { headers }), env, deps)).json()) as { dialing: { enabled: boolean } };
  const old = get();
  await until(() => held);
  const switched = await handle(new Request('https://dashboard.example.com/api/control', {
    method: 'POST', headers: { ...headers, Origin: 'https://dashboard.example.com', 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'dial_enabled', value: false, confirm: true }),
  }), env, deps);
  assert.equal(switched.status, 200);
  const during = get(); // hängt sich nicht an den alten Abruf
  release();
  assert.equal(JSON.stringify(await during).includes('"dialEnabled":true'), false);
  await old;
  assert.equal(JSON.stringify(await get()).includes('"dialEnabled":true'), false);
});

test('Auswertung: Monat streng geprüft, Anrufe der Auswertung nur bei offener Seite, Testdaten bleiben draußen', async () => {
  const t = setup();
  assert.equal((await t.get('/api/evaluation?month=2026-13')).status, 400);
  assert.equal((await t.get('/api/evaluation?month=2026-10-01')).status, 400);
  assert.equal(t.airtable.calls.length, 0);

  const body = await t.body('/api/evaluation');
  assert.deepEqual(t.tables(), [...BASE, TABLES.calls]);
  const callQuery = t.airtable.calls.at(-1)!;
  assert.deepEqual(callQuery.body.fields, [
    'Start', 'Agent', 'Typ', 'Testdaten', 'Kampagne', 'Ergebnis', 'Dauer Sek', 'Einwand-Typ', 'Antwortzeit Median ms',
    'Antwortzeit Max ms', 'Antwortzeit Messwerte', 'Antworten Agentin', 'Überlappungen', 'Tool-Fehler', 'Tool-Ausfälle', 'Prompt-Version',
  ]);
  assert.deepEqual(callQuery.body.sort, [{ field: 'Start', direction: 'desc' }]);
  assert.equal(body.page, 'evaluation');
  assert.equal(body.month, '2026-12');
  assert.equal(body.previousMonth, '2026-11');
  assert.equal(body.scope, 'real');
  // Alle Fixtures tragen Testdaten: die Auswertung zählt nichts davon.
  assert.equal(body.current.calls, 0);
  assert.deepEqual(body.current.paid, { count: 0, amount: 0, missing: 0 });
  assert.deepEqual(body.current.unassigned, { count: 0, amount: 0, missing: 0 });
  assert.equal(body.trend.length, 6);
  assert.deepEqual(body.canRank, { outbound: false, inbound: false });

  // Anderer Monat im selben Grundstand und denselben Anrufen: keine weitere Airtable-Anfrage.
  const before = t.airtable.calls.length;
  const october = await t.body('/api/evaluation?month=2026-10');
  assert.equal(october.month, '2026-10');
  assert.equal(october.previousMonth, '2026-09');
  assert.equal(t.airtable.calls.length, before);
});

test('Monatsspeicher (#838): die Auswertung legt nur Summen im KV ab, ohne Personendaten oder Datensatzkennungen', async () => {
  const data: Record<string, string> = {};
  const store = {
    get: async (key: string) => data[key] ?? null,
    put: async (key: string, value: string) => { data[key] = value; },
    delete: async (key: string) => { delete data[key]; },
    list: async ({ prefix } = {}) => ({
      keys: Object.keys(data).filter((key) => !prefix || key.startsWith(prefix)).map((name) => ({ name })),
      list_complete: true,
    }),
  };
  const callId = 'recREALCALL000001';
  const offerId = 'recREALOFFER00001';
  const paymentId = 'recREALPAY0000001';
  const t = setup({ WATCH_STATE: store }, (fixtures) => {
    fixtures[TABLES.calls] = [[{
      id: callId,
      fields: {
        Start: '2026-11-15T10:00:00.000Z', Agent: 'stepsales-gptlive', Typ: 'erstgespraech', Ergebnis: 'offer_promised', Testdaten: false,
        Kampagne: ['recTESTKAMPAGNE1'], 'Anrufer-Nummer': '+4930123456789', Zusammenfassung: 'TEST geheimer Gesprächsinhalt',
      },
    }]];
    fixtures[TABLES.offers] = [[{ id: offerId, fields: { Status: 'paid', Endpreis: 1000, Testdaten: false, Anruf: [callId] } }]];
    fixtures[TABLES.payments] = [[{ id: paymentId, fields: { Status: 'paid', 'Betrag erhalten': 1000, 'Betrag erwartet': 1000, 'Bezahlt am': '2026-11-20T10:00:00.000Z', Testdaten: false, Angebot: [offerId] } }]];
  });
  const body = await t.body('/api/evaluation?month=2026-11');
  assert.deepEqual([body.current.calls, body.current.paid.count, body.current.paid.amount], [1, 1, 1000]);
  const saved = data['evaluation_month:2026-11'];
  assert.ok(saved, JSON.stringify(Object.keys(data)));
  const snapshot = JSON.parse(saved);
  assert.deepEqual([snapshot.month, snapshot.groups.length, snapshot.groups[0].calls, snapshot.groups[0].paid.count, snapshot.groups[0].paid.amount, snapshot.groups[0].campaign], [
    '2026-11', 1, 1, 1, 1000, 'recTESTKAMPAGNE1',
  ]);
  assert.ok(!saved.includes('+4930') && !saved.includes('TEST geheimer Gesprächsinhalt'));
  assert.ok(!saved.includes(callId) && !saved.includes(offerId) && !saved.includes(paymentId));
  // Zweiter Abruf im selben Zwischenspeicher legt nicht erneut ab; die Antwort bleibt gleich.
  const keys = t.tables().length;
  const again = await t.body('/api/evaluation?month=2026-11');
  assert.deepEqual([again.current.calls, again.current.paid.count], [1, 1]);
  assert.equal(t.tables().length, keys);
});

test('Monatsspeicher: KV-Lesefehler verhindert jeden Schreibzugriff, die Seite bleibt mit Live-Zahlen lesbar', async () => {
  const puts: string[] = [];
  const brokenStore = {
    get: async () => { throw new Error('KV nicht erreichbar'); },
    put: async (key: string) => { puts.push(key); },
    delete: async () => {},
    list: async () => ({ keys: [], list_complete: true }),
  };
  const callId = 'recREALCALL000001';
  const offerId = 'recREALOFFER00001';
  const paymentId = 'recREALPAY0000001';
  const t = setup({ WATCH_STATE: brokenStore }, (fixtures) => {
    fixtures[TABLES.calls] = [[{ id: callId, fields: { Start: '2026-11-15T10:00:00.000Z', Agent: 'stepsales-gptlive', Typ: 'erstgespraech', Testdaten: false } }]];
    fixtures[TABLES.offers] = [[{ id: offerId, fields: { Status: 'paid', Endpreis: 1000, Testdaten: false, Anruf: [callId] } }]];
    fixtures[TABLES.payments] = [[{ id: paymentId, fields: { Status: 'paid', 'Betrag erhalten': 1000, 'Betrag erwartet': 1000, 'Bezahlt am': '2026-11-20T10:00:00.000Z', Testdaten: false, Angebot: [offerId] } }]];
  });
  const original = console.error;
  console.error = () => {};
  try {
    const body = await t.body('/api/evaluation?month=2026-11');
    assert.deepEqual([body.current.calls, body.current.paid.count, body.source.stale], [1, 1, false]);
    assert.deepEqual(puts, []);
  } finally {
    console.error = original;
  }
});

test('Auswertung-Anrufliste und Anrufdetails: Klick-Zahlen, Zusammenfassung, Transkript, Langfuse (#837)', async () => {
  const realCall = 'recREALCALL000001';
  const realOffer = 'recREALOFFER00001';
  const realPayment = 'recREALPAY0000001';
  const transcriptStore = {
    get: async (key: string) => (key === 'transkripte/v1/call-REAL-1.json'
      ? { size: 100, text: async () => JSON.stringify({ version: 1, call_id: 'call-REAL-1', items: [{ role: 'agent', text: 'TEST Transkript', at: '2026-11-15T10:00:02.000Z' }] }) }
      : null),
  };
  const env: Record<string, unknown> = { TRANSCRIPTS: transcriptStore, TRANSKRIPT_PERSONEN: 'denis@example.com' };
  const adjust: Parameters<typeof mockAirtable>[1] = (data) => {
    data[TABLES.calls] = [[{
      id: realCall,
      fields: {
        Start: '2026-11-15T10:00:00.000Z', Agent: 'stepsales-gptlive', Typ: 'erstgespraech', Ergebnis: 'offer_promised', Testdaten: false,
        'Dauer Sek': 120, 'Einwand-Typ': 'price', 'Antwortzeit Median ms': 1200, 'Antwortzeit Max ms': 1600, 'Antwortzeit Messwerte': 2,
        'Antworten Agentin': 3, 'Überlappungen': 1, 'Tool-Fehler': 0, 'Prompt-Version': 'v1', 'Call-ID': 'call-REAL-1',
        Zusammenfassung: 'TEST Echte Zusammenfassung', 'Langfuse Trace': 'https://cloud.langfuse.com/trace/abc',
        'Anrufer-Nummer': '+4930123456789',
      },
    }]];
    data[TABLES.offers] = [[{ id: realOffer, fields: { Status: 'paid', Endpreis: 1000, Testdaten: false, Anruf: [realCall] } }]];
    data[TABLES.payments] = [[{ id: realPayment, fields: { Status: 'paid', 'Betrag erhalten': 1000, 'Betrag erwartet': 1000, 'Bezahlt am': '2026-11-20T10:00:00.000Z', Testdaten: false, Angebot: [realOffer] } }]];
    data[TABLES.appointments] = [[{ id: 'recREALAPPT000001', fields: { Start: '2026-11-16T10:00:00.000Z', Status: 'scheduled', Durchführung: 'agent', Testdaten: false, Erstgespräch: [realCall] } }]];
  };
  const t = setup(env, adjust);

  // Ungültige Eingaben: 400 vor jeder Airtable-Anfrage.
  for (const path of ['/api/evaluation/drill?month=2026-11&metric=zahlen', '/api/evaluation/drill?month=2026-11&metric=calls&direction=quer', '/api/evaluation/call?id=', '/api/evaluation/call?id=rec123']) {
    assert.equal((await t.get(path)).status, 400, path);
  }
  assert.equal(t.airtable.calls.length, 0);

  const drill = await t.body('/api/evaluation/drill?month=2026-11&metric=paid');
  assert.equal(drill.page, 'evaluationdrill');
  assert.deepEqual([drill.metric, drill.month, drill.transactions, drill.withoutCall], ['paid', '2026-11', 1, 0]);
  assert.equal(drill.rows.length, 1);
  const row = drill.rows[0];
  assert.deepEqual(
    [row.id, row.direction, row.agent, row.durationSec, row.objection, row.responseMedianMs, row.toolErrors, row.toolFailures, row.promptVersion, row.offers, row.payments, row.amount],
    [realCall, 'outbound', 'stepsales-gptlive', 120, 'price', 1200, 0, null, 'v1', 1, 1, 1000],
  );
  // Die Liste enthält keine Zusammenfassung und keine Nummer.
  assert.ok(!JSON.stringify(drill).includes('TEST Echte Zusammenfassung'));
  assert.ok(!JSON.stringify(drill).includes('+4930123456789'));

  const detail = await t.body(`/api/evaluation/call?id=${realCall}`);
  assert.equal(detail.page, 'evaluationcall');
  assert.deepEqual([detail.call.id, detail.call.summary, detail.call.langfuseUrl, detail.call.toolFailures], [
    realCall, 'TEST Echte Zusammenfassung', 'https://cloud.langfuse.com/trace/abc', null,
  ]);
  assert.deepEqual([detail.call.transcript.state, detail.call.transcript.items.length, detail.call.transcript.items[0].text], ['ok', 1, 'TEST Transkript']);
  assert.deepEqual(detail.call.offers.map((o: any) => [o.id, o.status, o.finalPrice]), [[realOffer, 'paid', 1000]]);
  assert.deepEqual(detail.call.appointments.map((a: any) => [a.status, a.execution]), [['scheduled', 'agent']]);
  assert.ok(!JSON.stringify(detail).includes('+4930123456789'));

  // #180: Ohne Leserecht bleibt die Detailkarte, das Transkript nicht.
  const other = await setup({ ...env, TRANSKRIPT_PERSONEN: 'adel@example.com' }, adjust).body(`/api/evaluation/call?id=${realCall}`);
  assert.deepEqual(other.call.transcript, { state: 'forbidden', items: [], itemCount: 0 });
  assert.ok(!JSON.stringify(other).includes('TEST Transkript'));

  // Unbekannter Anruf: 404, ohne Anrufdetail- oder Terminabfrage (Bestand aus dem Zwischenspeicher).
  const before = t.tables().length;
  assert.equal((await t.get('/api/evaluation/call?id=recUNBEKANNT00001')).status, 404);
  assert.equal(t.tables().length, before);
});


test('Preise und Ablauf: Kanäle, Pakete, Einkaufspreise, Abfrageliste und Einreichungen; Filter wirkt auf Einreichungen', async () => {
  const t = setup({}, (fixtures) => {
    fixtures[TABLES.channels] = [[
      { id: 'recKANAL000000001', fields: { Kanal: 'TEST Kanal', 'Laufzeit Tage': 30, 'Verkaufspreis netto': 990, 'Einkauf netto': 700, 'Listenpreis SC': 1200, 'Max Rabatt %': 5 } },
      { id: 'recKANAL000000002', fields: { Kanal: 'TEST ohne Marktpreis', 'Verkaufspreis netto': 990, 'Einkauf netto': 700 } },
    ]];
    fixtures[TABLES.packages] = [[{ id: 'recPAKET000000001', fields: { 'Paket-ID': 'TEST_S', Name: 'TEST Start', 'Laufzeit Tage': 30, 'Listenpreis netto': 490, 'Max Rabatt': 0.1, 'Einkauf netto': 300, 'Marge bei Max-Rabatt': 141, Aktiv: true, Platzhalter: false, Reihenfolge: 1 } }]];
    fixtures[TABLES.purchasePrices] = [[{ id: 'recEINKAUF0000001', fields: { Leistung: 'TEST Leistung', Art: 'Service', 'Einkaufspreis netto': 120, 'Laufzeit Tage': 30, Notiz: 'TEST Notiz' } }]];
    fixtures[TABLES.questions] = [[{ id: 'recFRAGE000000001', fields: { Frage: 'TEST Pflichtfrage', Reihenfolge: 10, Typ: 'text_kurz', Pflicht: true, Aktiv: true, Platzhalter: true } }]];
    fixtures[TABLES.submissions] = [[
      { id: 'recEINR0000000001', fields: { Status: 'eingereicht', 'Eingeladen am': '2026-12-01T09:00:00.000Z', 'Eingereicht am': '2026-12-02T10:00:00.000Z', Testdaten: true, 'Notiz Team': 'TEST Testnotiz' } },
      { id: 'recEINR0000000002', fields: { Status: 'eingereicht', 'Eingereicht am': '2026-12-03T10:00:00.000Z', Testdaten: false } },
      { id: 'recEINR0000000003', fields: { Status: 'veröffentlicht', 'Eingereicht am': '2026-12-04T10:00:00.000Z', Testdaten: false } },
    ]];
  });
  const all = await t.body('/api/pricing');
  assert.equal(all.page, 'pricing');
  assert.equal(all.placeholderBlocked, true);
  assert.deepEqual(all.packages.map((p: any) => [p.id, p.packageId, p.price, p.cost, p.maxDiscount, p.active]), [['recPAKET000000001', 'TEST_S', 490, 300, 0.1, true]]);
  assert.deepEqual(all.channels.map((c: any) => [c.id, c.name, c.price, c.cost, c.marketPrice, c.maxDiscount, c.offerable]), [
    ['recKANAL000000001', 'TEST Kanal', 990, 700, 1200, 5, true],
    ['recKANAL000000002', 'TEST ohne Marktpreis', 990, 700, null, null, false],
  ]);
  assert.equal(all.channels[0].version, priceVersion(990));
  assert.deepEqual(all.purchasePrices.map((p: any) => [p.id, p.service, p.price]), [['recEINKAUF0000001', 'TEST Leistung', 120]]);
  assert.deepEqual(all.questions.map((q: any) => [q.id, q.question, q.required, q.active, q.placeholder]), [['recFRAGE000000001', 'TEST Pflichtfrage', true, true, true]]);
  assert.deepEqual(all.submissions.map((s: any) => s.id).sort(), ['recEINR0000000001', 'recEINR0000000002', 'recEINR0000000003']);
  // Kein Token, keine Antworten, keine Dateien in der Antwort.
  assert.ok(!JSON.stringify(all).includes('TEST Antwort'));
  assert.deepEqual((await t.body('/api/pricing?scope=real')).submissions.map((s: any) => s.id), ['recEINR0000000002', 'recEINR0000000003']);
  assert.deepEqual((await t.body('/api/pricing?scope=test')).submissions.map((s: any) => s.id), ['recEINR0000000001']);
  // Offene Einreichungen (eingereicht) erscheinen in der Übersicht; veröffentlichte nicht.
  const summaryAll = await t.body('/api/summary');
  assert.equal(summaryAll.submissions.openCount, 2);
  const summaryReal = await t.body('/api/summary?scope=real');
  assert.equal(summaryReal.submissions.openCount, 1);
  assert.deepEqual(summaryReal.submissions.items.map((s: any) => [s.id, s.test]), [['recEINR0000000002', false]]);
});


test('Texte: Leitfäden, Mail-Vorlagen und Marketing-Aussagen mit Beispieldaten; Filter ändert nichts', async () => {
  const t = setup({}, (fixtures) => {
    fixtures[TABLES.leitfaeden] = [[{ id: 'recLEITFADEN0001', fields: { Leitfaden: 'TEST Leitfaden', Einsatz: 'standard', Status: 'Aktiv', Version: 'v1', Ziel: 'TEST Ziel', Einstieg: 'TEST Einstieg', Fragen: 'TEST Fragen', Positionierung: 'TEST Positionierung', Einwände: 'TEST Einwand', Verboten: 'TEST Verbot' } }]];
    fixtures[TABLES.mailTemplates] = [[{ id: 'recMAILVORLAGE001', fields: { 'Vorlagen-ID': 'TEST_v1', Zweck: 'offer', Betreff: 'TEST Betreff {{firma}}', Text: 'TEST Text {{ansprechpartner}}', Aktiv: true } }]];
    fixtures[TABLES.statements] = [[{ id: 'recAUSSAGE000001', fields: { Aussage: 'TEST Aussage', Art: 'eigene_aussage', 'Quelle Name': 'TEST Quelle', Aktiv: true } }]];
  });
  const body = await t.body('/api/texts');
  assert.equal(body.page, 'texts');
  assert.equal(body.entries.length, 3);
  const guide = body.entries.find((e: any) => e.id === 'recLEITFADEN0001');
  const guideFields = { ziel: 'TEST Ziel', einstieg: 'TEST Einstieg', fragen: 'TEST Fragen', positionierung: 'TEST Positionierung', einwaende: 'TEST Einwand', verboten: 'TEST Verbot' };
  assert.deepEqual(guide, {
    id: 'recLEITFADEN0001', kind: 'leitfaden', title: 'TEST Leitfaden', meta: 'standard · Aktiv · v1',
    fields: guideFields, version: textVersion(guideFields),
  });
  const mail = body.entries.find((e: any) => e.kind === 'mail');
  assert.deepEqual(mail.fields, { betreff: 'TEST Betreff {{firma}}', text: 'TEST Text {{ansprechpartner}}' });
  assert.equal(mail.version, textVersion(mail.fields));
  assert.deepEqual(body.entries.find((e: any) => e.kind === 'statement').fields, { aussage: 'TEST Aussage' });
  assert.equal(body.examples.firma, 'TEST Musterbau GmbH');
  assert.ok(body.placeholders.includes('aktion_name'));
  // Filter Alle / Echtdaten / Testdaten wirkt nicht (Tabellen ohne Testdaten).
  assert.deepEqual((await t.body('/api/texts?scope=real')).entries, body.entries);
  assert.deepEqual((await t.body('/api/texts?scope=test')).entries, body.entries);
});


test('Texte: ein Abruf, der während einer Änderung fertig wird, legt keinen alten Stand in den Zwischenspeicher', async () => {
  const t = setup({}, (fixtures) => {
    fixtures[TABLES.leitfaeden] = [[{ id: 'recLEITFADEN0001', fields: { Leitfaden: 'TEST Leitfaden', Ziel: 'TEST Ziel' } }]];
  });
  const original = t.airtable.fetchImpl;
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  let blocked = false;
  t.use((async (input: RequestInfo | URL, init?: RequestInit) => {
    const table = new URL(String(input)).pathname.split('/')[3];
    if (table === TABLES.leitfaeden && !blocked) {
      blocked = true;
      await gate;
    }
    return original(input, init);
  }) as typeof fetch);
  const pending = t.get('/api/texts');
  await until(() => blocked);
  // Eine Textänderung schließt ab, während der Abruf noch auf Airtable wartet.
  invalidateTextsCache();
  release();
  const response = await pending;
  assert.equal(response.status, 200);
  assert.equal(t.airtable.calls.filter((c) => c.table === TABLES.leitfaeden).length, 2); // alter Abruf verworfen, frisch geladen
  // Der frische Stand liegt im Zwischenspeicher; die nächste Anfrage liest nicht noch einmal.
  await t.get('/api/texts');
  assert.equal(t.airtable.calls.filter((c) => c.table === TABLES.leitfaeden).length, 2);
});
