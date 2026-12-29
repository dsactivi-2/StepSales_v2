// Kampagnen anlegen, bearbeiten, pausieren und fortsetzen (#831). Alle Daten sind fiktiv; Airtable ist ein Nachbau im Speicher.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after, before, beforeEach, test } from 'node:test';
import vm from 'node:vm';

import { TABLES } from '../src/airtable.ts';
import { campaignState, FIELDS, parseCampaignAction } from '../src/campaign-edit.ts';
import { handle, resetStateForTests } from '../src/index.ts';
import { PriceLock } from '../src/price-lock.ts';
import { makeEnv, makeKeys, type Keys } from './helpers.ts';

await import('../public/i18n.js');
const I18N = (globalThis as any).STEPSALES_I18N as Record<string, Record<string, string>>;
const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const NOW = new Date('2026-12-29T10:00:00.000Z');
const ORIGIN = 'https://dashboard.example.com';
const ID = 'recTESTKAMPAGNE01';
const ACTIVE = {
  Kampagne: 'TEST Kampagne', 'Kampagnen-ID': 'TEST_K1', Status: 'Aktiv', Produkt: 'TEST Produkt', Ziel: 'TEST Ziel', Verantwortlich: 'TEST Person Alt',
  Start: '2026-12-01', Priorität: 1, 'Tageslimit Anrufe': 20, Rechtsgrundlage: 'uwg7_b2b_presumed_consent_job_ad', Notiz: 'TEST Notiz alt',
};
const NEW = { Kampagne: 'TEST Neu', 'Kampagnen-ID': 'TEST_NEU', Produkt: 'TEST Produkt neu' };

let keys: Keys;
let token: string;
const realFetch = globalThis.fetch;
before(async () => { keys = await makeKeys(); token = await keys.sign(); });
beforeEach(() => resetStateForTests());
after(() => { globalThis.fetch = realFetch; });

interface Options {
  fields?: Record<string, unknown>;
  failLog?: number;
  failPatch?: number;
  /** Zeitüberschreitung beim Schreiben: Änderung angekommen oder verloren. */
  timeout?: 'arrived' | 'lost';
  /** Jemand anderes ändert direkt nach dem ersten Eintrag im Fehler-Log. */
  afterLog?: (rows: Map<string, Record<string, unknown>>) => void;
}

/** Worker mit echter Sperre (PriceLock) vor einem Airtable-Nachbau. */
function world(options: Options = {}) {
  const rows = new Map<string, Record<string, unknown>>([[ID, { ...ACTIVE, ...options.fields }]]);
  const calls: { kind: string; body: any }[] = [];
  const airtable = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = new URL(String(input)).pathname.split('/').slice(3).join('/');
    const method = init?.method ?? 'GET';
    const body = init?.body ? JSON.parse(String(init.body)) : null;
    const push = (kind: string) => calls.push({ kind, body });
    await new Promise((resolve) => setImmediate(resolve)); // gleichzeitige Anfragen verschränken sich
    if (path === TABLES.errors) {
      push('log');
      if (options.failLog) return new Response('{}', { status: options.failLog });
      if (calls.filter((c) => c.kind === 'log').length === 1) options.afterLog?.(rows);
      return Response.json({ records: [{ id: 'recLOG', fields: {} }] });
    }
    if (path === `${TABLES.campaigns}/listRecords`) {
      push('find');
      const wanted = /='([^']+)'$/.exec(body.filterByFormula)![1];
      const found = [...rows].filter(([id, f]) => (body.filterByFormula.startsWith('RECORD_ID') ? id : String(f['Kampagnen-ID'] ?? '').trim().toUpperCase()) === wanted);
      return Response.json({ records: structuredClone(found.map(([id, fields]) => ({ id, fields }))) });
    }
    if (method === 'GET') {
      push('get');
      const id = path.split('/')[1];
      return rows.has(id) ? Response.json({ id, fields: structuredClone(rows.get(id)) }) : new Response('{}', { status: 404 });
    }
    push(method === 'PATCH' ? 'patch' : 'create');
    if (options.timeout === 'lost') throw new Error('timeout');
    if (options.failPatch) return new Response('{}', { status: options.failPatch });
    const record = body.records[0];
    const id = record.id ?? `recNEU${String(rows.size).padStart(11, '0')}`;
    const next = { ...rows.get(id), ...record.fields };
    for (const [name, value] of Object.entries(next)) if (value === null) delete next[name];
    rows.set(id, next);
    if (options.timeout === 'arrived') throw new Error('timeout');
    return Response.json({ records: [{ id, fields: next }] });
  }) as typeof fetch;
  globalThis.fetch = airtable; // die Sperre im Durable Object nutzt das globale fetch
  const lockNames: string[] = [];
  const send = async (path: string, init: RequestInit = {}, envOver: Record<string, unknown> = {}) => {
    const { env } = makeEnv({ AIRTABLE_WRITE_TOKEN: 'write-token-kein-echter', PRICE_LOCK: lockSpace, ...envOver });
    const response = await handle(new Request(`${ORIGIN}${path}`, { ...init, headers: { 'Cf-Access-Jwt-Assertion': token, ...init.headers } }), env, {
      now: () => NOW, fetchImpl: airtable, keyResolver: keys.resolver, sleep: async () => {},
    });
    return { status: response.status, body: JSON.parse(await response.text()) };
  };
  const { env: lockEnv } = makeEnv({ AIRTABLE_WRITE_TOKEN: 'write-token-kein-echter' });
  const locks = new Map<string, PriceLock>();
  const lockSpace = {
    idFromName: (name: string) => name,
    get: (id: unknown) => ({
      fetch: (url: string, init?: RequestInit) => {
        const name = String(id);
        lockNames.push(name);
        if (!locks.has(name)) locks.set(name, new PriceLock({}, lockEnv));
        return locks.get(name)!.fetch(new Request(url, init));
      },
    }),
  };
  return {
    rows, calls, lockNames, get: () => send(`/api/campaign?id=${ID}`),
    post: (body: unknown, headers: Record<string, string> = {}, envOver: Record<string, unknown> = {}) =>
      send('/api/control', { method: 'POST', headers: { Origin: ORIGIN, 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) }, envOver),
    order: () => calls.map((c) => c.kind).join(' '),
    logs: () => calls.filter((c) => c.kind === 'log').map((c) => ({ raw: JSON.stringify(c.body), short: c.body.records[0].fields.Kurztext as string, ...JSON.parse(c.body.records[0].fields.Meldung) })),
  };
}
const create = (values: Record<string, unknown> = {}, more = {}) => ({ action: 'campaign_create', values: { ...NEW, ...values }, confirm: true, ...more });
const update = (values: Record<string, unknown>, fields: Record<string, unknown> = {}, more = {}) =>
  ({ action: 'campaign_update', id: ID, values, seen: campaignState({ ...ACTIVE, ...fields }), confirm: true, ...more });

test('Anlegen: immer Entwurf, erst protokolliert, dann geschrieben', async () => {
  const w = world();
  const result = await w.post(create({ Priorität: '2', Start: '2027-01-04' }, { test: true }));
  assert.deepEqual([result.status, result.body.changed, result.body.logged], [200, true, true]);
  assert.equal(w.order(), 'find log find create');
  assert.deepEqual(w.calls.at(-1)!.body.records[0].fields, { ...NEW, Start: '2027-01-04', Priorität: 2, Status: 'Entwurf', Testdaten: true });
  assert.equal(w.logs()[0].short, 'Voice Control: Kampagne TEST_NEU als Entwurf angelegt');
  assert.deepEqual([w.logs()[0].alt, w.logs()[0].neu.Status, w.logs()[0].wer], [null, 'Entwurf', 'denis@example.com']);
  assert.deepEqual(w.lockNames, ['campaigns'], 'eigene Warteschlange neben den Preisen');
});

test('weder Anlegen noch Bearbeiten kann den Status, die Rechtsgrundlage oder die Rufnummer setzen; jedes unbekannte Feld wird abgelehnt', async () => {
  const w = world();
  for (const name of ['Status', 'status', 'Rechtsgrundlage', 'Rufnummer', 'SIP-Trunk', 'Testdaten', 'Leads', '__proto__', 'toString']) {
    const extra = JSON.parse(`{"${name}":"Aktiv"}`);
    for (const body of [create(), update({ Ziel: 'TEST neu' })]) {
      const values = JSON.parse(`${JSON.stringify(body.values).slice(0, -1)},"${name}":"Aktiv"}`);
      assert.deepEqual([(await w.post({ ...body, values })).body.code], ['unknown_field'], `values.${name}`);
      if (name !== '__proto__') assert.equal((await w.post({ ...body, ...extra })).status, 400, `neben values: ${name}`);
    }
  }
  assert.equal((await w.post(update({ 'Kampagnen-ID': 'TEST_ANDERS' }))).body.code, 'unknown_field', 'die Kampagnen-ID ändert sich nie');
  assert.equal(w.calls.length, 0);
  assert.ok(!('Status' in FIELDS) && !('Rechtsgrundlage' in FIELDS));
  const schema = JSON.parse(read('../../airtable/schema.json')).tables.find((t: any) => t.name === 'Kampagnen').fields as { name: string; type: string }[];
  const types: Record<string, string> = { line: 'singleLineText', text: 'multilineText', date: 'date', number: 'number' };
  for (const [name, field] of Object.entries(FIELDS)) assert.equal(schema.find((f) => f.name === name)?.type, types[field.kind], name);
});

test('mehrfach geklicktes Anlegen ergibt einen Datensatz; eine vergebene Kampagnen-ID wird abgelehnt', async () => {
  const w = world();
  const results = await Promise.all([w.post(create()), w.post(create()), w.post(create())]);
  assert.deepEqual(results.map((r) => `${r.status} ${r.body.changed}`).sort(), ['200 false', '200 false', '200 true']);
  assert.equal(w.rows.size, 2);
  assert.equal(w.logs().length, 1);
  assert.deepEqual((await w.post(create({ Produkt: 'TEST anderes Produkt' }))).body.code, 'campaign_exists');
  assert.deepEqual((await w.post(create({ 'Kampagnen-ID': 'TEST_K1' }))).body.code, 'campaign_exists');
  // Gleiche Werte, aber schon freigegeben: das ist nicht mehr unser Entwurf.
  [...w.rows.values()].at(-1)!.Status = 'Aktiv';
  assert.equal((await w.post(create())).body.code, 'campaign_exists');
  assert.equal(w.rows.size, 2);
});

test('Anlegen nach einer Zeitüberschreitung: angekommen heißt gespeichert, sonst unklar; der nächste Klick legt nichts doppelt an', async () => {
  const arrived = world({ timeout: 'arrived' });
  assert.equal((await arrived.post(create())).body.changed, true);
  assert.equal((await arrived.post(create())).body.changed, false);
  assert.equal(arrived.rows.size, 2);
  const lost = world({ timeout: 'lost' });
  assert.equal((await lost.post(create())).body.code, 'change_unclear');
  assert.match(lost.logs()[1].short, /^Voice Control: Ausführung unklar: /);
});

test('Bearbeiten: lesen, vergleichen, protokollieren, erneut lesen, nur Geändertes in einem Aufruf schreiben', async () => {
  const w = world();
  const result = await w.post(update({ Ziel: 'TEST Ziel neu', 'Tageslimit Anrufe': '', Ende: '2027-02-01', Produkt: 'TEST Produkt' }));
  assert.equal(result.body.changed, true);
  assert.equal(w.order(), 'get log get patch');
  assert.deepEqual(w.calls.at(-1)!.body.records, [{ id: ID, fields: { Ziel: 'TEST Ziel neu', 'Tageslimit Anrufe': null, Ende: '2027-02-01' } }]);
  const [entry] = w.logs();
  assert.equal(entry.short, 'Voice Control: Kampagne TEST_K1 geändert: Ziel, Tageslimit Anrufe, Ende');
  assert.deepEqual([entry.alt, entry.neu], [{ Ziel: 'TEST Ziel', 'Tageslimit Anrufe': '20', Ende: '' }, { Ziel: 'TEST Ziel neu', 'Tageslimit Anrufe': '', Ende: '2027-02-01' }]);
  assert.equal(w.rows.get(ID)!.Status, 'Aktiv');
  const same = world();
  assert.deepEqual([(await same.post(update({ Ziel: ' TEST Ziel ' }))).body.changed, same.order()], [false, 'get']);
});

test('gleichzeitige Änderungen überschreiben sich nicht still: 409 conflict vor und nach dem Eintrag, auch bei neuem Status', async () => {
  const before = world({ fields: { Ziel: 'TEST von jemand anderem' } });
  assert.deepEqual([(await before.post(update({ Ziel: 'TEST neu' }))).status, before.order()], [409, 'get']);
  // Als Entwurf geöffnet, inzwischen aktiv: Die Person hat die Folge für Anrufe nicht gesehen.
  const live = world();
  assert.equal((await live.post(update({ Ende: '2027-02-01' }, { Status: 'Entwurf' }))).body.code, 'conflict');
  const between = world({ afterLog: (rows) => { rows.get(ID)!.Ende = '2027-03-01'; } });
  assert.equal((await between.post(update({ Ziel: 'TEST neu' }))).body.code, 'conflict');
  assert.equal(between.order(), 'get log get log');
  assert.match(between.logs()[1].short, /^Voice Control: nicht ausgeführt: /);
  const both = world();
  const results = await Promise.all([both.post(update({ Ziel: 'TEST A' })), both.post(update({ Ziel: 'TEST B' }))]);
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
  assert.equal(both.rows.get(ID)!.Ziel, results[0].status === 200 ? 'TEST A' : 'TEST B');
  assert.equal(both.calls.filter((c) => c.kind === 'patch').length, 1);
});

test('Personendaten stehen weder im Fehler-Log noch im Log des Workers', async () => {
  const w = world();
  const lines: string[] = [];
  const { log, error } = console;
  console.log = console.error = (...args: unknown[]) => { lines.push(args.join(' ')); };
  try {
    await w.post(update({ Verantwortlich: 'TEST Person Neu', Notiz: 'TEST Notiz neu', Ziel: 'TEST Rückfragen an test@example.com', Produkt: 'TEST +49 30 0000 0001' }));
    await w.post(create({ Verantwortlich: 'TEST Person Neu' }));
  } finally {
    Object.assign(console, { log, error });
  }
  const text = w.logs().map((l) => l.raw).join() + lines.join();
  for (const secret of ['TEST Person', 'TEST Notiz', 'test@example.com', '0000 0001']) assert.ok(!text.includes(secret), secret);
  assert.deepEqual(w.logs()[0].felder.sort(), ['Notiz', 'Produkt', 'Verantwortlich', 'Ziel']);
  assert.equal(w.rows.get(ID)!.Verantwortlich, 'TEST Person Neu');
});

test('Fehler-Log: Texte mit einem Datum bleiben lesbar, alles was eine Telefonnummer sein kann nicht', async () => {
  const hidden = '(nicht protokolliert)';
  for (const text of ['Aktion bis 31.01.2027', 'ab 2027-01-31', '1.1.2027 - 31.1.2027', '01.01. - 31.01.2027, 20 Plätze', '2027-01-01 / 2027-01-31']) {
    const w = world({ fields: { Ziel: text } });
    assert.equal((await w.post(update({ Ziel: 'TEST neu' }, { Ziel: text }))).body.changed, true);
    assert.deepEqual([w.logs()[0].alt.Ziel, w.logs()[0].neu.Ziel], [text, 'TEST neu'], text);
  }
  for (const text of ['+49 30 0000 0001', '0049 (30) 00000001', '030/0000-0001', '030 31.01.2027', '31.01.2027 030 0000001', '030 00.00.00.01', 'bis 31.01.2027, Tel. 0300000001', '0000-0001']) {
    const w = world();
    await w.post(update({ Ziel: text }));
    assert.equal(w.logs()[0].neu.Ziel, hidden, text);
  }
});

test('eine Telefonnummer als Kampagnen-ID: beim Anlegen abgelehnt, aus Airtable nie im Fehler-Log', async () => {
  const w = world();
  for (const id of ['4930000000012', 'TEST_4930000000012', '4930_0000_0012']) assert.equal((await w.post(create({ 'Kampagnen-ID': id }))).body.code, 'id_invalid', id);
  assert.equal(w.calls.length, 0);
  assert.equal((await w.post(create({ 'Kampagnen-ID': 'TEST_2027_01_31' }))).body.changed, true);
  const old = world({ fields: { 'Kampagnen-ID': '4930000000012' } });
  assert.equal((await old.post(update({ Ziel: 'TEST neu' }, { 'Kampagnen-ID': '4930000000012' }))).body.changed, true);
  assert.ok(!old.logs()[0].raw.includes('4930000000012'));
  assert.ok(old.logs()[0].short.includes(ID));
});

const REJECTED: [string, string, string][] = [
  ['Kampagne', '', 'name_invalid'], ['Kampagne', 'x'.repeat(121), 'name_invalid'], ['Produkt', ' ', 'product_invalid'], ['Produkt', 'x'.repeat(601), 'product_invalid'],
  ...['', 'AB', 'test_neu', 'TEST-NEU', "A' OR 1", 'X'.repeat(41)].map((v): [string, string, string] => ['Kampagnen-ID', v, 'id_invalid']),
  ['Ziel', 'x'.repeat(601), 'text_too_long'], ['Notiz', 'x'.repeat(2001), 'text_too_long'], ['Start', '2027-02-30', 'date_invalid'], ['Ende', '01.02.2027', 'date_invalid'],
  ...['0', '100', '1.5', '-1', '1e1'].map((v): [string, string, string] => ['Priorität', v, 'priority_invalid']), ['Anteil Leitungen %', '101', 'share_invalid'],
  ['Tageslimit Anrufe', '-1', 'limit_invalid'], ['Inbound-Hinweise', 'x\n'.repeat(9), 'hints_invalid'], ['Inbound-Hinweise', 'x'.repeat(301), 'hints_invalid'],
];

test('ungültige Werte werden abgelehnt, ohne Airtable zu fragen; jeder Code hat in drei Sprachen einen Text', async () => {
  const w = world();
  for (const [name, value, code] of REJECTED) assert.equal((await w.post(create({ [name]: value }))).body.code, code, `${name}: ${value.slice(0, 12)}`);
  assert.equal((await w.post(create({ Start: '2027-02-01', Ende: '2027-01-01' }))).body.code, 'period_invalid');
  for (const body of [create({ Ziel: 5 }), create({}, { test: 'ja' }), update({ Ziel: 'x' }, {}, { id: 'x' }), update({ Ziel: 'x' }, {}, { seen: { Ziel: 'x' } }), create({}, { confirm: false }), { ...create(), values: [] }]) {
    assert.equal((await w.post(body)).status, 400);
  }
  assert.equal(w.calls.length, 0);
  assert.equal((await w.post(update({ Ende: '2026-11-01' }))).body.code, 'period_invalid', 'Ende gegen den gelesenen Start');
  assert.equal(w.order(), 'get');
  const ui = read('../public/campaign-edit.js');
  const fails = /const CAMPAIGN_FAILS = \[([\s\S]*?)\];/.exec(ui)![1].match(/'([a-z_]+)'/g)!.map((s) => s.slice(1, -1));
  for (const code of [...Object.values(FIELDS).map((f) => f.code), 'period_invalid', 'campaign_exists']) assert.ok(fails.includes(code), code);
  const used = [...fails.map((c) => `campform.fail.${c}`), ...[...ui.matchAll(/^  \['[^']+', '([a-z]+)', '/gm)].map((m) => `campform.f.${m[1]}`), ...[...ui.matchAll(/'((?:campform|control|settings|import)\.[a-zA-Z]+)'/g)].map((m) => m[1])];
  assert.ok(used.length > 45, String(used.length));
  for (const key of used) for (const lang of ['de', 'en', 'bs']) assert.ok(I18N[lang][key], `${lang}:${key}`);
});

test('was der Server annimmt, nimmt auch der Dispatcher an (campaignOk aus dessen Quelltext)', () => {
  const source = read('../../n8n/workflows/src/dispatcher.ts');
  const line = (name: string) => {
    const found = new RegExp(`^const ${name} = .*;$`, 'm').exec(source)?.[0];
    assert.ok(found, name);
    return found.replaceAll('\\\\', '\\');
  };
  const campaignOk = new Function(`${['CID', 'str', 'okText', 'lineOk', 'campaignOk'].map(line).join('\n')}\nreturn campaignOk;`)() as (c: unknown) => boolean;
  const longest = { Kampagne: 'x'.repeat(120), 'Kampagnen-ID': 'X'.repeat(40), Produkt: 'x'.repeat(600), Ziel: 'x'.repeat(600) };
  assert.equal(typeof parseCampaignAction(create(longest)), 'object');
  assert.equal(campaignOk(longest), true);
  for (const [name, value] of Object.entries(longest)) {
    assert.equal(campaignOk({ ...longest, [name]: `${value}X` }), false, name);
    assert.equal(typeof parseCampaignAction(create({ ...longest, [name]: `${value}X` })), 'string', name);
  }
});

test('Schutz: ohne Token, ohne Sperre, mit fremdem Ursprung oder ohne JSON wird nichts geschrieben', async () => {
  const w = world();
  for (const over of [{ AIRTABLE_WRITE_TOKEN: '' }, { PRICE_LOCK: undefined }]) assert.deepEqual([(await w.post(create(), {}, over)).status], [503]);
  assert.equal((await w.post(create(), { Origin: 'https://fremd.example.com' })).status, 403);
  assert.equal((await w.post(create(), { 'Content-Type': 'text/plain' })).status, 415);
  assert.equal(w.calls.length, 0);
  const noLog = world({ failLog: 500 });
  assert.equal((await noLog.post(update({ Ziel: 'TEST neu' }))).body.code, 'log_failed_not_changed');
  assert.equal(noLog.order(), 'get log');
  const denied = world({ failPatch: 403 });
  assert.equal((await denied.post(update({ Ziel: 'TEST neu' }))).body.code, 'auth');
  assert.equal(denied.logs()[1].ausgefuehrt, false);
});

test('Formular: eine Anfrage, frisch gelesen, unbekannte ID 404', async () => {
  const w = world();
  const { status, body } = await w.get();
  assert.deepEqual([status, body.id, body.test, body.writable], [200, ID, false, true]);
  assert.deepEqual(body.state, campaignState(ACTIVE));
  assert.ok(!JSON.stringify(body).includes('uwg7'));
  await w.get();
  assert.equal(w.order(), 'find find');
  w.rows.clear();
  assert.equal((await w.get()).status, 404);
});

test('Fortsetzen überschreibt keinen Status, den jemand inzwischen gesetzt hat', async () => {
  const w = world({ fields: { Status: 'Pausiert' }, afterLog: (rows) => { rows.get(ID)!.Status = 'Beendet'; } });
  const result = await w.post({ action: 'campaign_status', id: ID, value: 'Aktiv', confirm: true });
  assert.deepEqual([result.status, result.body.code, w.rows.get(ID)!.Status, w.order()], [409, 'conflict', 'Beendet', 'get log get log']);
  const ok = world({ fields: { Status: 'Pausiert' } });
  assert.equal((await ok.post({ action: 'campaign_status', id: ID, value: 'Aktiv', confirm: true })).body.changed, true);
  assert.equal(ok.order(), 'get log get patch');
});

// ---- Oberfläche ----

function page(fields: Record<string, unknown> = {}) {
  const nodes = new Map<string, any>();
  const node = (tag = '', props: any = {}, children: any[] = []): any => {
    const n = {
      ...props, tag, value: '', textContent: props.text ?? '', children, listeners: {} as Record<string, () => any>, disabled: false, checked: false, validity: { badInput: false },
      addEventListener(type: string, job: () => any) { this.listeners[type] = job; }, scrollIntoView() {}, focus() {},
    };
    if (props.id) nodes.set(props.id, n);
    return n;
  };
  const byId = (id: string) => { if (!nodes.has(id)) nodes.set(id, node()); return nodes.get(id); };
  const world = { confirm: true, answer: { key: 'control.done' } as any, state: campaignState({ ...ACTIVE, ...fields }), loads: 0 };
  const sent: any[] = [];
  const asked: string[] = [];
  const context = vm.createContext({
    console, state: { lang: 'de' }, $: byId, encodeURIComponent,
    t: (key: string, params: Record<string, unknown> = {}) => { assert.ok(key in I18N.de, key); return I18N.de[key].replace(/\{(\w+)\}/g, (_m, name) => String(params[name])); },
    label: (_group: string, key: string) => key,
    el: (tag: string, props: any = {}, children: any = []) => node(tag, props, [].concat(children)),
    fill: (id: string, list: any[]) => { byId(id).children = list; },
    setText: (id: string, value: string) => { byId(id).textContent = value; },
    document: { createTextNode: (text: string) => ({ textContent: text, children: [] }) },
    window: { confirm: (question: string) => { asked.push(question); return world.confirm; } },
    load: () => { world.loads += 1; },
    postControl: async (body: any) => { sent.push(JSON.parse(JSON.stringify(body))); return world.answer; },
    sendControl: (body: any, question: string) => { sent.push({ ...body }); asked.push(question); },
    fetch: async () => ({ ok: true, status: 200, type: 'basic', json: async () => ({ id: ID, test: false, state: { ...world.state } }) }),
  });
  vm.runInContext(read('../public/campaign-edit.js'), context, { filename: 'campaign-edit.js' });
  context.syncCampaignForm({ writable: true });
  return {
    world, sent, asked, byId, context, status: () => byId('camp-form-status').textContent as string,
    click: (id: string) => byId(id).listeners.click(),
    type: (key: string, value: string) => { byId(`camp-form-${key}`).value = value; byId(`camp-form-${key}`).listeners.input(); },
    buttons: (status: string, writable = true) => context.campaignButtons({ writable }, { id: ID, name: 'TEST Kampagne', status })?.children ?? [],
  };
}

test('Oberfläche: neue Kampagne geht ohne Status an den Worker; ein Doppelklick zählt einmal', async () => {
  const p = page();
  await p.click('camp-form-new');
  p.type('name', NEW.Kampagne); p.type('id', NEW['Kampagnen-ID']); p.type('product', NEW.Produkt);
  await Promise.all([p.click('camp-form-save'), p.click('camp-form-save')]);
  assert.deepEqual(p.sent, [{ action: 'campaign_create', values: NEW, test: false }]);
  assert.equal(typeof parseCampaignAction({ ...p.sent[0], confirm: true }), 'object');
  assert.ok(p.asked[0].includes('ruft niemanden an'));
  assert.equal(p.status(), I18N.de['campform.created']);
});

test('Oberfläche: bei einer Kampagne, die wählt, nennt die Rückfrage die Folge für laufende Anrufe', async () => {
  for (const [status, warns] of [['Aktiv', true], ['Test', true], ['Entwurf', false], ['Pausiert', false]] as const) {
    const p = page({ Status: status });
    await p.context.openCampaignForm(ID);
    p.type('limit', '');
    await p.click('camp-form-save');
    assert.ok(p.asked[0].includes('20 → –'), p.asked[0]);
    assert.equal(p.asked[0].includes('Laufende Anrufe'), warns, status);
    assert.equal(typeof parseCampaignAction({ ...p.sent[0], confirm: true }), 'object');
  }
  const p = page();
  const [, pause] = p.buttons('Aktiv');
  pause.listeners.click();
  assert.deepEqual(p.sent, [{ action: 'campaign_status', id: ID, value: 'Pausiert' }]);
  assert.ok(p.asked[0].includes('Laufende Anrufe gehen normal zu Ende'));
  p.buttons('Pausiert')[1].listeners.click();
  assert.equal(p.sent[1].value, 'Aktiv');
  assert.deepEqual([p.buttons('Entwurf').length, p.buttons('Beendet').length, p.buttons('Aktiv', false).length], [1, 1, 0]);
});

test('Oberfläche: conflict holt den neuen Stand, Getipptes bleibt nur in unberührten Feldern; Abbruch und halbe Eingabe senden nichts', async () => {
  const p = page();
  await p.context.openCampaignForm(ID);
  p.type('goal', 'TEST meins'); p.type('note', 'TEST meine Notiz');
  p.world.confirm = false;
  await p.click('camp-form-save');
  p.world.confirm = true;
  p.byId('camp-form-limit').validity.badInput = true;
  await p.click('camp-form-save');
  assert.equal(p.sent.length, 0);
  assert.ok(p.status().includes('Anrufe je Tag'));
  p.byId('camp-form-limit').validity.badInput = false;
  p.world.state = { ...p.world.state, Ziel: 'TEST fremd' };
  p.world.answer = { key: 'control.failed', params: { code: 'conflict' } };
  await p.click('camp-form-save');
  assert.equal(p.status(), I18N.de['campform.fail.conflict']);
  assert.deepEqual([p.byId('camp-form-goal').value, p.byId('camp-form-note').value], ['TEST fremd', 'TEST meine Notiz']);
  // Der Takt mit gleichem Stand zeichnet das Formular nicht neu.
  const input = p.byId('camp-form-note');
  p.context.syncCampaignForm({ writable: true });
  assert.equal(p.byId('camp-form-note'), input);
});

test('Oberfläche: während des Speicherns sind alle Felder gesperrt, nach einem Fehler wieder frei', async () => {
  const inputs = ['name', 'product', 'goal', 'note', 'limit', 'end'];
  const p = page();
  await p.context.openCampaignForm(ID);
  const locked = () => [...inputs, 'id', 'test'].map((key) => p.byId(`camp-form-${key}`).disabled as boolean);
  const free = [...inputs.map(() => false), true, true]; // Kampagnen-ID und Testdaten gibt es nur beim Anlegen
  assert.deepEqual(locked(), free);
  p.type('goal', 'TEST meins');
  p.world.answer = { key: 'control.failed', params: { code: 'log_failed_not_changed' } };
  const saving = p.click('camp-form-save');
  assert.equal(p.sent.length, 1);
  assert.ok(locked().every(Boolean));
  await saving;
  assert.deepEqual(locked(), free);
  assert.equal(p.byId('camp-form-goal').value, 'TEST meins');
  await p.context.openCampaignForm('new');
  assert.ok(locked().every((value) => !value));
});

test('Oberfläche: der Fokus auf einem Knopf der Karte übersteht das Neuzeichnen, auch nach Pausieren', () => {
  const p = page();
  const doc = p.context.document as any;
  const source = read('../public/pages.js');
  vm.runInContext(source.slice(source.indexOf('function renderCampaigns(d) {'), source.indexOf('// --- Leads ---')), p.context);
  Object.assign(p.context, {
    renderBudget() {}, inBrackets: String, dayOnly: String, period: () => '', phaseOf: () => 'x', PHASE_BADGE: { x: ['', ''] }, badge: () => null, testTag: () => null,
    campaignCells: () => [], emptyRow: () => null, t: (key: string) => key, campaignCard: (d: any, c: any) => p.context.campaignButtons(d, c),
  });
  const draw = (status: string) => {
    p.context.renderCampaigns({ writable: true, campaigns: [{ id: ID, name: 'TEST Kampagne', status }], unassigned: {} });
    return p.byId(`camp-switch-${ID}`);
  };
  const first = draw('Aktiv');
  doc.activeElement = first;
  let focused = 0;
  const real = p.context.el;
  p.context.el = (...args: any[]) => { const n = real(...args); n.focus = () => { focused += 1; doc.activeElement = n; }; return n; };
  const next = draw('Pausiert');
  assert.notEqual(next, first);
  assert.deepEqual([doc.activeElement === next, focused, next.textContent], [true, 1, 'control.resume']);
});

test('campaign-edit.js: vor app.js geladen, kein HTML, eine Leseadresse, geschrieben wird nur über postControl und sendControl', () => {
  const html = read('../public/index.html');
  assert.ok(html.indexOf('src="/campaign-edit.js" defer') > 0 && html.indexOf('src="/campaign-edit.js" defer') < html.indexOf('src="/app.js" defer'));
  const js = read('../public/campaign-edit.js');
  assert.ok(!/innerHTML|outerHTML|insertAdjacentHTML|document\.write|method:/.test(js));
  assert.equal(js.match(/\bfetch\(/g)?.length, 1);
});
