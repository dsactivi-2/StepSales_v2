// Webhooks bei Störungen (#836). Alle Dienste, Schlüssel und Antworten sind nachgestellt und fiktiv.
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';

import { TABLES } from '../src/airtable.ts';
import { resetLiveForTests } from '../src/live.ts';
import { runWatch, type WatchEnv } from '../src/watch.ts';
import {
  ENGINEER_WEBHOOK_SIGNATURE_HEADER, ENGINEER_WEBHOOK_STATE_KEY, WEBHOOK_MAX_ATTEMPTS, WEBHOOK_MAX_PER_HOUR,
  engineerWebhookConfig, runEngineerWebhooks, signWebhookBody, verifyWebhookSignature, type WebhookFault,
} from '../src/webhooks.ts';

const START = Date.parse('2026-12-04T10:00:00.000Z');
const SECRET = 'TEST-ENGINEER-SECRET-0123456789';
const HOOK_URL = 'https://hooks.test/engineer';

function memoryStore(stored: Record<string, string>) {
  return {
    get: async (key: string) => stored[key] ?? null,
    put: async (key: string, value: string) => { stored[key] = value; },
    delete: async (key: string) => { delete stored[key]; },
    list: async ({ prefix } = {}) => ({
      keys: Object.keys(stored).filter((key) => !prefix || key.startsWith(prefix)).map((name) => ({ name })),
      list_complete: true,
    }),
  };
}

/** Nachgestellter Empfänger: sammelt Anfragen und prüft die Signatur über den Rohtext. */
function receiver() {
  return {
    requests: [] as { headers: Headers; body: string; status: number; redirect?: RequestRedirect }[],
  };
}

/** Zeitstempel `t` aus einer Signaturzeile. */
function signatureTime(header: string | null): number {
  const match = /(?:^|,)t=(\d+)(?:,|$)/.exec(header ?? '');
  assert.ok(match, `Zeitstempel fehlt in ${header}`);
  return Number(match[1]);
}

/** Nachgestellter Wächter-Lauf mit Webhook-Ziel, Telegram, n8n und Airtable. */
function setup() {
  const world = {
    n8n: 200 as number,
    hookStatus: 200 as number,
    hookThrow: false,
    telegram: 200 as number,
    errors: [] as { id: string; fields: Record<string, unknown> }[],
    errorsTruncated: false,
    errorQueries: [] as Record<string, unknown>[],
    messages: [] as string[],
    failed: [] as { id: string; workflowId: string; status: string; mode: string; startedAt: string }[],
    executions: [] as { id: string; workflowId: string; status: string; mode: string; startedAt: string }[],
    alertActive: true,
    alertAgeMin: 3,
  };
  const stored: Record<string, string> = {};
  const received = receiver();
  let now = START;
  const env: WatchEnv = {
    N8N_API_URL: 'https://n8n.test', N8N_API_KEY: 'x', N8N_NAME_PREFIX: 'StepSales',
    AIRTABLE_API_URL: 'https://airtable.test', AIRTABLE_BASE_ID: 'appTEST', AIRTABLE_WRITE_TOKEN: 'x', AIRTABLE_TOKEN: 'x',
    TELEGRAM_BOT_TOKEN: 'TEST-TELEGRAM-TOKEN', TELEGRAM_CHAT_ID: '-1',
    ENGINEER_WEBHOOK_URL: HOOK_URL, ENGINEER_WEBHOOK_SECRET: SECRET,
    WATCH_STATE: memoryStore(stored),
  };
  const fetchImpl = (async (raw: string, init: RequestInit = {}) => {
    const url = new URL(raw);
    if (url.host === 'hooks.test') {
      const body = String(init.body ?? '');
      received.requests.push({ headers: new Headers(init.headers), body, status: world.hookStatus, redirect: init.redirect });
      if (world.hookThrow) throw new TypeError('fetch failed');
      return new Response('{}', { status: world.hookStatus });
    }
    if (url.host === 'api.telegram.org') {
      if (world.telegram === 200) world.messages.push(JSON.parse(String(init.body)).text);
      return new Response('{}', { status: world.telegram });
    }
    if (url.host === 'airtable.test') {
      if (url.pathname.includes(TABLES.errors)) {
        // Anlegen ins Fehler-Log (Absturz-Log des Wächters) endet direkt auf der Tabellen-ID.
        if (url.pathname.endsWith(TABLES.errors)) return Response.json({ id: 'recERRORLOG000001', fields: {} });
        const body = JSON.parse(String(init.body ?? '{}')) as Record<string, unknown>;
        world.errorQueries.push(body);
        return Response.json({ records: world.errors, ...(world.errorsTruncated ? { offset: 'next' } : {}) });
      }
      return Response.json({ records: [] });
    }
    if (url.host === 'n8n.test') {
      if (world.n8n !== 200) return new Response('nein', { status: world.n8n });
      if (url.pathname.endsWith('/workflows')) {
        return Response.json({ data: [{ id: 'wA', name: 'StepSales – Alert', active: world.alertActive }, { id: 'wI', name: 'StepSales – Inbound', active: true }] });
      }
      if (url.searchParams.get('workflowId') === 'wA') return Response.json({ data: [{ startedAt: new Date(now - world.alertAgeMin * 60_000).toISOString() }] });
      const status = url.searchParams.get('status');
      if (status) return Response.json({ data: world.failed.filter((e) => e.status === status) });
      return Response.json({ data: world.executions });
    }
    throw new Error(`unexpected host ${url.host}`);
  }) as unknown as typeof fetch;
  const run = async () => { try { await runWatch(env, fetchImpl, new Date(now)); } finally { now += 5 * 60_000; } };
  const advance = (ms: number) => { now += ms; };
  return { world, env, stored, received, fetchImpl, run, advance, now: () => now };
}

const payloadOf = (body: string) => JSON.parse(body) as Record<string, unknown>;

beforeEach(() => resetLiveForTests());

test('Webhook-Signatur: eigene Signatur gilt, falsche, alte und fehlende werden abgewiesen', async () => {
  const body = JSON.stringify({ id: 'wh-1', kind: 'fault', level: 'critical', system: 'n8n', time: '2026-12-04T10:00:00.000Z', link: 'https://vc.activi.io/#alerts?entry=w-1' });
  const nowSec = Math.floor(START / 1000);
  const header = await signWebhookBody(SECRET, body, nowSec);
  assert.deepEqual(await verifyWebhookSignature(SECRET, body, header, nowSec), { ok: true });
  // Ein passendes v1 genügt; die Reihenfolge der Einträge und fremde Einträge stören nicht.
  const value = header.split('v1=')[1];
  assert.deepEqual(await verifyWebhookSignature(SECRET, body, `v0=abc,v1=${value},t=${nowSec}`, nowSec), { ok: true });
  assert.deepEqual(await verifyWebhookSignature('TEST-ANDERES-SECRET-0123456789', body, header, nowSec), { ok: false, code: 'invalid' });
  assert.deepEqual(await verifyWebhookSignature(SECRET, `${body} `, header, nowSec), { ok: false, code: 'invalid' });
  assert.deepEqual(await verifyWebhookSignature(SECRET, body, await signWebhookBody(SECRET, body, nowSec - 301), nowSec), { ok: false, code: 'expired' });
  assert.deepEqual(await verifyWebhookSignature(SECRET, body, await signWebhookBody(SECRET, body, nowSec + 301), nowSec), { ok: false, code: 'expired' });
  assert.deepEqual(await verifyWebhookSignature(SECRET, body, null, nowSec), { ok: false, code: 'missing' });
  for (const bad of ['', 't=abc,v1=00', `t=${nowSec}`, `v1=${value}`, `t=${nowSec},v1=zz`, `t=${nowSec},v1=${value},t=${nowSec}`]) {
    assert.deepEqual(await verifyWebhookSignature(SECRET, body, bad, nowSec), { ok: false, code: 'malformed' }, bad);
  }
});

test('Testausfall erzeugt nach Bestätigung genau einen signierten Auftrag; Entwarnung einen zweiten; falsche und alte Signatur werden abgewiesen', async () => {
  const s = setup();
  s.world.n8n = 502;
  await s.run(); // erster Lauf: n8n fällt auf, wie Telegram wartet der Webhook auf den zweiten Lauf
  assert.equal(s.received.requests.length, 0);
  await s.run(); // zweiter Lauf: bestätigt, genau ein Auftrag
  assert.equal(s.received.requests.length, 1);
  const first = s.received.requests[0];
  assert.equal(first.redirect, 'manual'); // Weiterleitungen würden die Signatur an fremde Hosts tragen
  const header = first.headers.get(ENGINEER_WEBHOOK_SIGNATURE_HEADER);
  assert.ok(header && header.startsWith('t='));
  const signedAt = signatureTime(header);
  // Der Empfänger prüft über den Rohtext mit seinem Secret.
  assert.deepEqual(await verifyWebhookSignature(SECRET, first.body, header, signedAt), { ok: true });
  assert.deepEqual(await verifyWebhookSignature('TEST-FALSCHES-SECRET-012345678', first.body, header, signedAt), { ok: false, code: 'invalid' });
  assert.deepEqual(await verifyWebhookSignature(SECRET, first.body, header, signedAt + 301), { ok: false, code: 'expired' });
  const order = payloadOf(first.body);
  assert.deepEqual(Object.keys(order).sort(), ['id', 'kind', 'level', 'link', 'system', 'time']);
  assert.deepEqual([order.kind, order.level, order.system, order.time], ['fault', 'critical', 'n8n', '2026-12-04T10:00:00.000Z']);
  assert.match(String(order.id), /^wh-[a-z0-9]+-[a-z0-9]+-f$/);
  assert.match(String(order.link), /^https:\/\/vc\.activi\.io\/#alerts\?entry=w-/);

  await s.run(); // gleiche Störung: kein zweiter Auftrag
  await s.run();
  assert.equal(s.received.requests.length, 1);

  s.world.n8n = 200;
  await s.run(); // Entwarnung
  assert.equal(s.received.requests.length, 2);
  const recovery = payloadOf(s.received.requests[1].body);
  assert.deepEqual([recovery.kind, recovery.level, recovery.system], ['recovery', 'info', 'n8n']);
  assert.match(String(recovery.id), /-r$/);
  const recoveryHeader = s.received.requests[1].headers.get(ENGINEER_WEBHOOK_SIGNATURE_HEADER);
  assert.deepEqual(await verifyWebhookSignature(SECRET, s.received.requests[1].body, recoveryHeader, signatureTime(recoveryHeader)), { ok: true });
  await s.run();
  assert.equal(s.received.requests.length, 2);
});

test('Fehler-Log error und critical, Entwarnung und kein Fehlertext im Auftrag oder in der Abfrage', async () => {
  const s = setup();
  s.world.errors = [
    { id: 'recERROR00000001', fields: { Stufe: 'error', Zeit: '2026-12-04T09:55:00.000Z', Quelle: 'n8n', Kurztext: 'TEST Kurztext', Meldung: 'TEST geheimer Fehlertext' } },
    { id: 'recERROR00000002', fields: { Stufe: 'critical', Zeit: '2026-12-04T09:56:00.000Z', Quelle: 'stripe', Kurztext: 'TEST Kurztext 2', Meldung: 'TEST noch ein Fehlertext' } },
  ];
  await s.run();
  assert.equal(s.received.requests.length, 2);
  // Die Abfrage verlangt nur Stufe, Zeit, Quelle und Workflow – keinen Fehlertext.
  assert.deepEqual(s.world.errorQueries[0].fields, ['Stufe', 'Zeit', 'Quelle', 'Workflow']);
  assert.match(String(s.world.errorQueries[0].filterByFormula), /Stufe.*error.*critical/);
  const orders = s.received.requests.map((r) => payloadOf(r.body));
  assert.deepEqual(orders.map((o) => [o.kind, o.level, o.system, o.time]), [
    ['fault', 'error', 'Fehler-Log (n8n)', '2026-12-04T09:55:00.000Z'],
    ['fault', 'critical', 'Fehler-Log (stripe)', '2026-12-04T09:56:00.000Z'],
  ]);
  assert.ok(orders.every((o) => String(o.link).startsWith('https://airtable.com/appTEST/tbl4Bi56YZstrhe6i/rec')));
  for (const request of s.received.requests) {
    assert.ok(!request.body.includes('TEST geheimer Fehlertext') && !request.body.includes('TEST Kurztext'), request.body);
  }
  assert.ok(!JSON.stringify(s.world.errorQueries[0]).includes('Kurztext'));

  await s.run();
  assert.equal(s.received.requests.length, 2); // offene Fehler bleiben: genau ein Auftrag je Eintrag
  s.world.errors = [s.world.errors[0]]; // der kritische Eintrag ist erledigt/weg
  await s.run();
  assert.equal(s.received.requests.length, 3);
  const recovery = payloadOf(s.received.requests[2].body);
  assert.deepEqual([recovery.kind, recovery.level, recovery.system], ['recovery', 'info', 'Fehler-Log (stripe)']);
});

test('Abgestürzter Workflow und Alarm-Workflow lösen je einen Auftrag aus; Lesefehler im Fehler-Log erzeugt keine falsche Entwarnung', async () => {
  const s = setup();
  s.world.alertActive = false;
  s.world.failed = [{ id: '7', workflowId: 'wI', status: 'error', mode: 'webhook', startedAt: '2026-12-04T09:00:00.000Z' }];
  s.world.errors = [{ id: 'recERROR00000001', fields: { Stufe: 'error', Zeit: '2026-12-04T09:55:00.000Z', Quelle: 'n8n' } }];
  await s.run(); // Absturz und offener Fehler sofort; Alarm-Workflow braucht den zweiten Lauf
  assert.equal(s.received.requests.length, 2);
  await s.run();
  const orders = s.received.requests.map((r) => payloadOf(r.body));
  assert.equal(orders.length, 3);
  assert.ok(orders.some((o) => o.system === 'Alarm-Workflow' && o.level === 'critical'));
  const crash = orders.find((o) => o.system === 'Workflow: StepSales – Inbound')!;
  assert.deepEqual([crash.level, crash.time, crash.link], ['error', '2026-12-04T09:00:00.000Z', 'https://n8n.test/workflow/wI/executions/7']);
  assert.ok(orders.some((o) => o.system === 'Fehler-Log (n8n)'));
  await s.run();
  assert.equal(s.received.requests.length, 3);

  // Absturz ist behoben, aber Airtable antwortet beim Lesen des Fehler-Logs nicht: der offene Fehler bleibt aktiv,
  // für den Absturz kommt die Entwarnung, für den Fehler-Log-Eintrag keine falsche Entwarnung.
  s.world.failed = [];
  const previousFetch = s.fetchImpl;
  const failing = (async (raw: string, init: RequestInit = {}) => {
    const url = new URL(raw);
    if (url.host === 'airtable.test' && url.pathname.includes(TABLES.errors) && !url.pathname.endsWith(TABLES.errors)) {
      return new Response('nein', { status: 503 });
    }
    return previousFetch(raw, init);
  }) as typeof fetch;
  await runWatch(s.env, failing, new Date(s.now()));
  assert.equal(s.received.requests.length, 4);
  const kinds = s.received.requests.map((r) => payloadOf(r.body));
  assert.ok(kinds.some((o) => o.kind === 'recovery' && o.system === 'Workflow: StepSales – Inbound'));
  assert.ok(!kinds.some((o) => o.kind === 'recovery' && o.system === 'Fehler-Log (n8n)'));
  // Danach antwortet Airtable wieder und der Fehler ist erledigt: jetzt kommt die Entwarnung.
  s.world.errors = [];
  await runWatch(s.env, previousFetch, new Date(s.now() + 5 * 60_000));
  assert.equal(s.received.requests.length, 5);
  assert.deepEqual([payloadOf(s.received.requests[4].body).kind, payloadOf(s.received.requests[4].body).system], ['recovery', 'Fehler-Log (n8n)']);
});

test('Fehlgeschlagene Zustellung wird über Läufe wiederholt und danach genau einmal per Telegram gemeldet', async () => {
  const stored: Record<string, string> = {};
  const env = { WATCH_STATE: memoryStore(stored), ENGINEER_WEBHOOK_URL: HOOK_URL, ENGINEER_WEBHOOK_SECRET: SECRET };
  const requests: string[] = [];
  const notices: string[] = [];
  const status = { code: 500 };
  const fetchImpl = (async (_url: string, init: RequestInit) => {
    requests.push(String(init.body));
    return new Response('{}', { status: status.code });
  }) as unknown as typeof fetch;
  const fault: WebhookFault = { key: 'service:n8n', level: 'critical', system: 'n8n', link: 'https://vc.activi.io/#alerts?entry=w-1' };
  const notify = async (text: string) => { notices.push(text); return true; };
  let now = START;

  for (let attempt = 1; attempt <= WEBHOOK_MAX_ATTEMPTS; attempt += 1) {
    const result = await runEngineerWebhooks(env, fetchImpl, new Date(now), [fault], notify);
    assert.equal(result?.failed, attempt === WEBHOOK_MAX_ATTEMPTS ? 1 : 0);
    assert.equal(requests.length, attempt);
    assert.equal(notices.length, attempt === WEBHOOK_MAX_ATTEMPTS ? 1 : 0);
    now += 5 * 60_000;
  }
  assert.match(notices[0], /Webhook-Auftrag nicht zugestellt: n8n \(wh-/);
  assert.ok(!notices[0].includes(SECRET));
  // Danach ist der Auftrag verworfen: kein weiterer Versuch, keine zweite Meldung.
  await runEngineerWebhooks(env, fetchImpl, new Date(now), [fault], notify);
  assert.equal(requests.length, WEBHOOK_MAX_ATTEMPTS);
  assert.equal(notices.length, 1);
  // Der stabile Schlüssel bleibt aktiv; nach Entwarnung kommt ein eigener Auftrag.
  const storedState = JSON.parse(stored[ENGINEER_WEBHOOK_STATE_KEY]);
  assert.ok(storedState.active['service:n8n']);
});

test('Zustellung klappt im zweiten Versuch: keine Telegram-Meldung, gleiche Kennung in beiden Versuchen', async () => {
  const stored: Record<string, string> = {};
  const env = { WATCH_STATE: memoryStore(stored), ENGINEER_WEBHOOK_URL: HOOK_URL, ENGINEER_WEBHOOK_SECRET: SECRET };
  const bodies: string[] = [];
  const notices: string[] = [];
  let now = START;
  const first = (async (_url: string, init: RequestInit) => { bodies.push(String(init.body)); return new Response('{}', { status: 503 }); }) as unknown as typeof fetch;
  const second = (async (_url: string, init: RequestInit) => { bodies.push(String(init.body)); return new Response('{}', { status: 200 }); }) as unknown as typeof fetch;
  const fault: WebhookFault = { key: 'service:Stripe', level: 'critical', system: 'Stripe', link: 'https://vc.activi.io/#alerts?entry=w-2' };
  const notify = async (text: string) => { notices.push(text); return true; };
  await runEngineerWebhooks(env, first, new Date(now), [fault], notify);
  now += 5 * 60_000;
  const result = await runEngineerWebhooks(env, second, new Date(now), [fault], notify);
  assert.deepEqual(result, { delivered: 1, failed: 0, pending: 0, deferred: 0 });
  assert.equal(bodies.length, 2);
  assert.deepEqual(payloadOf(bodies[0]).id, payloadOf(bodies[1]).id);
  assert.deepEqual(notices, []);
  assert.equal(JSON.parse(stored[ENGINEER_WEBHOOK_STATE_KEY]).pending.length, 0);
});

test('Obergrenze je Stunde: höchstens 10 Zustellversuche, der Rest wartet auf die nächste Stunde', async () => {
  const stored: Record<string, string> = {};
  const env = { WATCH_STATE: memoryStore(stored), ENGINEER_WEBHOOK_URL: HOOK_URL, ENGINEER_WEBHOOK_SECRET: SECRET };
  const requests: string[] = [];
  const fetchImpl = (async (_url: string, init: RequestInit) => { requests.push(String(init.body)); return new Response('{}', { status: 200 }); }) as unknown as typeof fetch;
  const notify = async () => true;
  const faults: WebhookFault[] = Array.from({ length: WEBHOOK_MAX_PER_HOUR + 5 }, (_, i) => ({
    key: `service:system-${i}`, level: 'critical', system: `system-${i}`, link: `https://vc.activi.io/#alerts?entry=w-${i}`,
  }));
  let now = Date.parse('2026-12-04T10:00:00.000Z');
  const first = await runEngineerWebhooks(env, fetchImpl, new Date(now), faults, notify);
  assert.equal(requests.length, WEBHOOK_MAX_PER_HOUR);
  assert.deepEqual(first, { delivered: WEBHOOK_MAX_PER_HOUR, failed: 0, pending: 5, deferred: 5 });
  // Gleiche Stunde, gleiche Störungen: kein weiterer Versuch.
  now += 5 * 60_000;
  const second = await runEngineerWebhooks(env, fetchImpl, new Date(now), faults, notify);
  assert.equal(requests.length, WEBHOOK_MAX_PER_HOUR);
  assert.deepEqual(second, { delivered: 0, failed: 0, pending: 5, deferred: 5 });
  // Nächste Stunde: die fünf wartenden Aufträge gehen raus, keiner doppelt.
  now += 60 * 60_000;
  const third = await runEngineerWebhooks(env, fetchImpl, new Date(now), faults, notify);
  assert.equal(requests.length, WEBHOOK_MAX_PER_HOUR + 5);
  assert.deepEqual(third, { delivered: 5, failed: 0, pending: 0, deferred: 0 });
  const ids = requests.map((body) => payloadOf(body).id);
  assert.equal(new Set(ids).size, WEBHOOK_MAX_PER_HOUR + 5);
});

test('abgeschnittene Fehler-Log-Abfrage gilt als nicht lesbar und erzeugt keine falsche Entwarnung', async () => {
  const s = setup();
  s.world.errors = [{ id: 'recERROR00000001', fields: { Stufe: 'error', Zeit: '2026-12-04T09:55:00.000Z', Quelle: 'n8n' } }];
  await s.run();
  assert.equal(s.received.requests.length, 1);
  s.world.errors = [];
  s.world.errorsTruncated = true;
  await s.run();
  assert.equal(s.received.requests.length, 1, 'abgeschnittene Liste darf keinen Fehler als erledigt behandeln');
  assert.ok(s.world.errorQueries.length >= 3);
  s.world.errorsTruncated = false;
  await s.run();
  assert.equal(s.received.requests.length, 2);
  assert.deepEqual([payloadOf(s.received.requests[1].body).kind, payloadOf(s.received.requests[1].body).system], ['recovery', 'Fehler-Log (n8n)']);
});

test('Absturz älter als 24 Stunden bleibt aktiv, bis ein erfolgreicher Lauf folgt', async () => {
  const s = setup();
  s.world.executions = [{ id: '7', workflowId: 'wI', status: 'error', mode: 'webhook', startedAt: '2026-12-03T09:00:00.000Z' }];
  await s.run();
  assert.equal(s.received.requests.length, 1);
  const crash = payloadOf(s.received.requests[0].body);
  assert.deepEqual([crash.kind, crash.level, crash.system, crash.time, crash.link], [
    'fault', 'error', 'Workflow: StepSales – Inbound', '2026-12-03T09:00:00.000Z', 'https://n8n.test/workflow/wI',
  ]);
  await s.run();
  assert.equal(s.received.requests.length, 1);
  s.world.executions = [{ id: '8', workflowId: 'wI', status: 'success', mode: 'webhook', startedAt: '2026-12-04T10:15:00.000Z' }];
  await s.run();
  assert.equal(s.received.requests.length, 2);
  assert.deepEqual([payloadOf(s.received.requests[1].body).kind, payloadOf(s.received.requests[1].body).system], ['recovery', 'Workflow: StepSales – Inbound']);
});

test('n8n nicht lesbar: aktive Absturz- und Alarm-Störung erhalten keine falsche Entwarnung', async () => {
  const s = setup();
  s.world.failed = [{ id: '7', workflowId: 'wI', status: 'error', mode: 'webhook', startedAt: '2026-12-04T09:00:00.000Z' }];
  await s.run();
  assert.equal(s.received.requests.length, 1); // Absturz
  s.world.failed = [];
  s.world.n8n = 502;
  await s.run(); // n8n erster Ausfall: noch keine Bestätigung; Absturz bleibt aktiv
  await s.run(); // n8n bestätigt: Auftrag für n8n; Absturz bekommt keine Entwarnung
  const kinds = s.received.requests.map((r) => payloadOf(r.body));
  assert.ok(kinds.some((o) => o.kind === 'fault' && o.system === 'n8n'));
  assert.ok(!kinds.some((o) => o.kind === 'recovery' && o.system === 'Workflow: StepSales – Inbound'));
  s.world.n8n = 200;
  await s.run(); // wieder lesbar: jetzt Entwarnungen für n8n und den Absturz
  const after = s.received.requests.map((r) => payloadOf(r.body));
  assert.ok(after.some((o) => o.kind === 'recovery' && o.system === 'Workflow: StepSales – Inbound'));
  assert.ok(after.some((o) => o.kind === 'recovery' && o.system === 'n8n'));
});

test('volle Warteschlange verliert keine neuen Störungen und keine Entwarnung', async () => {
  const stored: Record<string, string> = {};
  const hour = '2026-12-04T10';
  const pending = Array.from({ length: 100 }, (_, i) => ({
    order: { id: `wh-old-${i}`, kind: 'fault', level: 'error', system: `old-${i}`, time: '2026-12-04T09:00:00.000Z', link: 'https://vc.activi.io/#alerts?entry=w-old' }, attempts: 0,
  }));
  stored[ENGINEER_WEBHOOK_STATE_KEY] = JSON.stringify({ active: {}, pending, hour, attemptsThisHour: 0, notices: [] });
  const env = { WATCH_STATE: memoryStore(stored), ENGINEER_WEBHOOK_URL: HOOK_URL, ENGINEER_WEBHOOK_SECRET: SECRET };
  const requests: string[] = [];
  const fetchImpl = (async (_url: string, init: RequestInit) => { requests.push(String(init.body)); return new Response('{}', { status: 200 }); }) as unknown as typeof fetch;
  const fault: WebhookFault = { key: 'service:neu', level: 'critical', system: 'neu', link: 'https://vc.activi.io/#alerts?entry=w-neu' };
  let now = Date.parse('2026-12-04T10:00:00.000Z');
  const first = await runEngineerWebhooks(env, fetchImpl, new Date(now), [fault], async () => true);
  assert.equal(first?.deferred, 91); // neue Störung + 90 wartende Aufträge über der Stundengrenze
  assert.equal(requests.length, 10);
  let state = JSON.parse(stored[ENGINEER_WEBHOOK_STATE_KEY]);
  assert.equal(state.active['service:neu'], undefined, 'nicht eingereihte Störung bleibt unmarkiert und wird erneut versucht');
  assert.equal(state.pending.length, 90);
  now += 5 * 60_000;
  await runEngineerWebhooks(env, fetchImpl, new Date(now), [fault], async () => true);
  state = JSON.parse(stored[ENGINEER_WEBHOOK_STATE_KEY]);
  assert.ok(state.active['service:neu'], 'im nächsten Lauf wird die Störung eingereiht');
  assert.ok(state.pending.some((item: any) => item.order.system === 'neu' && item.order.kind === 'fault'));
  assert.equal(requests.length, 10, 'Stundengrenze gilt auch im nächsten Lauf derselben Stunde');
  assert.equal(state.pending.length, 91);
  now += 60 * 60_000;
  await runEngineerWebhooks(env, fetchImpl, new Date(now), [fault], async () => true);
  assert.equal(requests.length, 20, 'in der nächsten Stunde werden wieder Aufträge zugestellt');
  state = JSON.parse(stored[ENGINEER_WEBHOOK_STATE_KEY]);
  assert.ok(state.pending.some((item: any) => item.order.system === 'neu'), 'die neue Störung bleibt in der Warteschlange, bis sie dran ist');
});

test('gleichzeitige Läufe senden denselben Auftrag nicht doppelt', async () => {
  const stored: Record<string, string> = {};
  const env = { WATCH_STATE: memoryStore(stored), ENGINEER_WEBHOOK_URL: HOOK_URL, ENGINEER_WEBHOOK_SECRET: SECRET };
  const requests: string[] = [];
  const fetchImpl = (async (_url: string, init: RequestInit) => {
    requests.push(String(init.body));
    await new Promise((resolve) => { setTimeout(resolve, 20); });
    return new Response('{}', { status: 200 });
  }) as unknown as typeof fetch;
  const fault: WebhookFault = { key: 'service:n8n', level: 'critical', system: 'n8n', link: 'https://vc.activi.io/#alerts?entry=w-1' };
  const [first, second] = await Promise.all([
    runEngineerWebhooks(env, fetchImpl, new Date(START), [fault], async () => true),
    runEngineerWebhooks(env, fetchImpl, new Date(START), [fault], async () => true),
  ]);
  assert.equal(requests.length, 1);
  assert.deepEqual([first?.delivered, second?.delivered].sort(), [0, 1]);
});

test('Störung ohne eigene Zeit: das Auftragsbuch bekommt in jedem Lauf die Zeit aus dem Auftrag (#844)', async () => {
  const env = { WATCH_STATE: memoryStore({}), ENGINEER_WEBHOOK_URL: HOOK_URL, ENGINEER_WEBHOOK_SECRET: SECRET };
  const sent: string[] = [];
  const fetchImpl = (async (_url: string, init: RequestInit) => { sent.push(JSON.parse(String(init.body)).time); return new Response('{}'); }) as unknown as typeof fetch;
  const times: (string | undefined)[] = [];
  const tracker = { open: async (orders: { time?: string }[]) => { times.push(...orders.map((o) => o.time)); }, delivered: async () => {} };
  const fault: WebhookFault = { key: 'error:recTESTERR1', level: 'error', system: 'n8n', link: 'https://vc.example.com/#alerts' };
  for (const at of [START, START + 5 * 60_000]) await runEngineerWebhooks(env, fetchImpl, new Date(at), [fault], async () => true, [], tracker);
  const start = new Date(START).toISOString();
  assert.deepEqual([sent, times], [[start], [start, start]]);
});

test('Telegram-Hinweise wachsen nicht unbegrenzt', async () => {
  const stored: Record<string, string> = {};
  const notices = Array.from({ length: 30 }, (_, i) => ({ id: `n-${i}`, text: `Hinweis ${i}` }));
  stored[ENGINEER_WEBHOOK_STATE_KEY] = JSON.stringify({
    active: {}, pending: [], hour: '2026-12-04T10', attemptsThisHour: 0, notices,
  });
  const env = { WATCH_STATE: memoryStore(stored), ENGINEER_WEBHOOK_URL: HOOK_URL, ENGINEER_WEBHOOK_SECRET: SECRET };
  const fetchImpl = (async () => { throw new Error('darf nicht aufgerufen werden'); }) as unknown as typeof fetch;
  await runEngineerWebhooks(env, fetchImpl, new Date('2026-12-04T10:00:00.000Z'), [], async () => false);
  const state = JSON.parse(stored[ENGINEER_WEBHOOK_STATE_KEY]);
  assert.equal(state.notices.length, 20);
  assert.equal(state.notices[0].id, 'n-10');
});

test('ohne Konfiguration oder mit ungültiger Konfiguration passiert nichts', async (t) => {
  let reads = 0;
  const store = { get: async () => { reads += 1; return null; }, put: async () => {}, delete: async () => {}, list: async () => ({ keys: [], list_complete: true }) };
  const fetchImpl = (async () => { throw new Error('darf nicht aufgerufen werden'); }) as unknown as typeof fetch;
  assert.equal(await runEngineerWebhooks({ WATCH_STATE: store }, fetchImpl, new Date(START), [], async () => true), null);
  assert.equal(reads, 0);
  assert.equal(engineerWebhookConfig({}), null);
  const errors = t.mock.method(console, 'error', () => {});
  assert.equal(engineerWebhookConfig({ ENGINEER_WEBHOOK_URL: 'http://hooks.test/engineer', ENGINEER_WEBHOOK_SECRET: SECRET }), null);
  assert.equal(engineerWebhookConfig({ ENGINEER_WEBHOOK_URL: HOOK_URL, ENGINEER_WEBHOOK_SECRET: 'kurz' }), null);
  assert.equal(engineerWebhookConfig({ ENGINEER_WEBHOOK_URL: 'https://user:pass@hooks.test/x', ENGINEER_WEBHOOK_SECRET: SECRET }), null);
  assert.ok(errors.mock.calls.length >= 3);
  assert.ok(!JSON.stringify(errors.mock.calls.map((c) => c.arguments)).includes(SECRET));
});
