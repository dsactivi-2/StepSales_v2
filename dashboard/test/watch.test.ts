// Tests für den Wächter (#696). Alle Antworten sind nachgestellt und fiktiv.
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';

import { TABLES } from '../src/airtable.ts';
import { resetLiveForTests } from '../src/live.ts';
import { loadWatchData, openIncidentIds, parseWatchAction, runWatch, runWatchAction, type WatchEnv } from '../src/watch.ts';

const START = Date.parse('2026-12-04T10:00:00.000Z');
const TOKEN = ['nur', 'fuer', 'tests'].join('-');

/** Nachgestellte Umgebung: n8n, Airtable und Telegram, je Test verstellbar. */
function setup() {
  const world = {
    n8n: 200, airtable: 200, telegram: 200, alertActive: true, alertAgeMin: 3,
    failed: [] as { id: string; workflowId: string; status: string; mode: string; startedAt: string }[],
    open: [] as Record<string, unknown>[], openMore: false,
    messages: [] as string[], logged: [] as Record<string, unknown>[], airtableCalls: 0, puts: 0,
    telegramHook: null as (() => Promise<void>) | null,
    liveHook: null as (() => Promise<void>) | null,
  };
  let now = START;
  const stored: Record<string, string> = {};
  const env: WatchEnv = {
    N8N_API_URL: 'https://n8n.test', N8N_API_KEY: 'x', N8N_NAME_PREFIX: 'StepSales',
    AIRTABLE_API_URL: 'https://airtable.test', AIRTABLE_BASE_ID: 'appTEST', AIRTABLE_WRITE_TOKEN: 'x',
    TELEGRAM_BOT_TOKEN: TOKEN, TELEGRAM_CHAT_ID: '-1',
    WATCH_STATE: {
      get: async (key) => stored[key] ?? null,
      put: async (key, value) => { stored[key] = value; world.puts += 1; },
      delete: async (key) => { delete stored[key]; },
      list: async ({ prefix } = {}) => ({ keys: Object.keys(stored).filter((key) => !prefix || key.startsWith(prefix)).map((name) => ({ name })), list_complete: true }),
    },
  };
  const fetchImpl = (async (raw: string, init: RequestInit = {}) => {
    const url = new URL(raw);
    if (url.host === 'api.telegram.org') {
      if (world.telegramHook) await world.telegramHook();
      if (world.telegram === 200) world.messages.push(JSON.parse(String(init.body)).text);
      return new Response('{}', { status: world.telegram });
    }
    if (url.host === 'airtable.test') {
      world.airtableCalls += 1;
      if (world.airtable !== 200) return new Response('nein', { status: world.airtable });
      if (url.pathname.endsWith(`${TABLES.errors}/listRecords`)) return Response.json({ records: world.open.map((fields, i) => ({ id: `rec${i}`, fields })), ...(world.openMore && { offset: 'mehr' }) });
      if (url.pathname.endsWith(TABLES.errors)) world.logged.push(JSON.parse(String(init.body)).records[0].fields);
      return Response.json({ records: [] });
    }
    if (world.liveHook) await world.liveHook();
    if (world.n8n !== 200) return new Response('nein', { status: world.n8n });
    if (url.pathname.endsWith('/workflows')) {
      return Response.json({ data: [{ id: 'wA', name: 'StepSales – Alert', active: world.alertActive }, { id: 'wI', name: 'StepSales – Inbound', active: true }] });
    }
    if (url.searchParams.get('workflowId') === 'wA') return Response.json({ data: [{ startedAt: new Date(now - world.alertAgeMin * 60_000).toISOString() }] });
    return Response.json({ data: world.failed.filter((e) => e.status === url.searchParams.get('status')) });
  }) as unknown as typeof fetch;
  const run = async () => { try { await runWatch(env, fetchImpl, new Date(now)); } finally { now += 5 * 60_000; } };
  const advance = (ms: number) => { now += ms; };
  const watchData = async () => (await loadWatchData(env.WATCH_STATE, new Date(now))).incidents as any[];
  const reports = async () => JSON.parse((await env.WATCH_STATE.get('reports')) ?? '[]') as any[];
  return { world, env, run, advance, watchData, reports };
}

beforeEach(() => resetLiveForTests());

test('alles in Ordnung: keine Nachricht, Airtable und Speicher nur beim ersten Lauf', async () => {
  const { world, run, reports } = setup();
  for (let i = 0; i < 3; i += 1) await run();
  // Erster Lauf: Zustand, heutiger Tagesbericht und die Prüfung für die Erinnerung (#895, alle 4 Stunden eine Anfrage).
  assert.deepEqual([world.messages, world.airtableCalls, world.puts], [[], 1, 3]);
  assert.equal((await reports()).length, 1);
});

test('n8n fällt aus: Meldung im zweiten Lauf, nur einmal, danach Entwarnung', async () => {
  const { world, run } = setup();
  world.n8n = 502;
  await run();
  assert.equal(world.messages.length, 0);
  await run();
  await run();
  assert.equal(world.messages.length, 1);
  assert.match(world.messages[0], /🔴 n8n: antwortet mit Fehler \(502\) \(seit 04\.12\., 11:00\)/);
  world.n8n = 200;
  await run();
  await run();
  assert.equal(world.messages.length, 2);
  assert.match(world.messages[1], /✅ n8n: wieder in Ordnung/);
});

test('kurzer Aussetzer in nur einem Lauf bleibt still', async () => {
  const { world, run } = setup();
  world.n8n = 502;
  await run();
  world.n8n = 200;
  await run();
  await run();
  assert.deepEqual(world.messages, []);
});

test('Alarm-Workflow ohne Erfolg: nennt, ob Airtable antwortet', async () => {
  const { world, run } = setup();
  world.alertAgeMin = 40;
  world.airtable = 503;
  await run();
  await run();
  assert.match(world.messages[0], /Alarm-Workflow: letzter Erfolg .*Airtable antwortet nicht/);
});

test('Alarm-Workflow ausgeschaltet; fällt danach n8n aus, kommt keine falsche Entwarnung', async () => {
  const { world, run } = setup();
  world.alertActive = false;
  await run();
  await run();
  assert.match(world.messages[0], /Alarm-Workflow: ist in n8n nicht aktiv/);
  world.n8n = 502;
  await run();
  await run();
  assert.equal(world.messages.length, 2);
  assert.ok(!world.messages[1].includes('Alarm-Workflow'));
});

test('Absturz: ein Eintrag je Workflow und Tag, Läufe von Hand zählen nicht, Airtable-Fehler wird nachgeholt', async () => {
  const { world, run } = setup();
  const crash = (id: string, workflowId: string, mode: string, startedAt: string) => ({ id, workflowId, status: 'error', mode, startedAt });
  world.failed = [crash('9', 'wA', 'manual', '2026-12-04T09:50:00.000Z'), crash('7', 'wI', 'webhook', '2026-12-04T09:00:00.000Z')];
  world.airtable = 429;
  await run();
  assert.equal(world.logged.length, 0);
  world.airtable = 200;
  await run();
  world.failed.unshift(crash('11', 'wI', 'webhook', '2026-12-04T10:06:00.000Z'));
  await run();
  assert.equal(world.logged.length, 1);
  assert.equal(world.logged[0].Kurztext, 'Workflow abgestürzt · StepSales – Inbound · 04.12.2026');
  assert.equal(world.logged[0]['Ausführungs-ID'], '7');
  assert.deepEqual(world.messages, []);
});

test('Telegram scheitert oder fehlt: nächster Lauf versucht es erneut, das Token steht nie im Log', async (t) => {
  const { world, env, run } = setup();
  const errors = t.mock.method(console, 'error', () => {});
  world.n8n = 502;
  world.telegram = 500;
  await run();
  await run();
  env.TELEGRAM_CHAT_ID = undefined;
  await run();
  assert.equal(world.messages.length, 0);
  world.telegram = 200;
  env.TELEGRAM_CHAT_ID = '-1';
  await run();
  assert.equal(world.messages.length, 1);
  assert.ok(errors.mock.calls.length > 0 && !JSON.stringify(errors.mock.calls.map((c) => c.arguments)).includes(TOKEN));
});

test('zweite Störung, während Telegram ausfällt: Beginn bleibt, beide werden danach gemeldet', async () => {
  const { world, run } = setup();
  world.alertActive = false;
  await run(); // 11:00 Alarm-Workflow entdeckt
  world.telegram = 500;
  world.n8n = 502;
  await run(); // 11:05 n8n entdeckt
  await run(); // 11:10 Meldung scheitert
  world.telegram = 200;
  await run();
  assert.match(world.messages.join(), /n8n: .*seit 04\.12\., 11:05/);
  world.n8n = 200;
  await run();
  assert.match(world.messages.join(), /Alarm-Workflow: .*seit 04\.12\., 11:00/);
});

test('neue Störung im selben Lauf wie eine gescheiterte Meldung geht nicht verloren', async () => {
  const { world, env, run } = setup();
  world.n8n = 502;
  await run(); // 11:00 n8n entdeckt
  world.telegram = 500;
  env.STRIPE_API_KEY = 'rk_test_x'; // die Nachstellung antwortet Stripe wie n8n: 502
  await run(); // 11:05 Meldung zu n8n scheitert, Stripe neu entdeckt
  world.telegram = 200;
  await run(); // 11:10
  assert.match(world.messages[0], /n8n: .*seit 04\.12\., 11:00/);
  assert.match(world.messages[0], /Stripe: .*seit 04\.12\., 11:05/);
});

test('Alarmzentrale: jede Meldung hat einen Eintrag mit Beginn, Dauer und Ende; Telegram verlinkt darauf', async () => {
  const { world, run, watchData } = setup();
  world.n8n = 502;
  await run(); // 11:00 entdeckt, noch keine Meldung
  await run(); // 11:05 gemeldet
  const [incident] = await watchData();
  assert.equal(incident.name, 'n8n');
  assert.equal(incident.problem, 'antwortet mit Fehler (502)');
  assert.equal(incident.start, '2026-12-04T10:00:00.000Z');
  assert.equal(incident.end, null);
  assert.ok(incident.notifiedAt);
  assert.ok(world.messages[0].includes(`https://vc.activi.io/#alerts?entry=${incident.id}`));
  assert.equal(incident.history.at(-1).action, 'notified');

  world.n8n = 200;
  await run(); // 11:10 wieder in Ordnung
  const [ended] = await watchData();
  assert.equal(ended.id, incident.id);
  assert.equal(ended.end, '2026-12-04T10:10:00.000Z');
  assert.equal(ended.history.at(-1).action, 'ended');
  assert.ok(world.messages[1].includes(`https://vc.activi.io/#alerts?entry=${incident.id}`));
});

test('Alarmzentrale: Tagesberichte bleiben nachlesbar, auch ältere Tage', async () => {
  const { world, run, advance, reports } = setup();
  world.n8n = 502;
  await run();
  await run();
  world.n8n = 200;
  await run();
  let list = await reports();
  assert.equal(list.length, 1);
  assert.equal(list[0].date, '2026-12-04');
  assert.match(list[0].text, /1 begonnen, 1 beendet, 0 offen/);
  assert.match(list[0].text, /n8n: antwortet mit Fehler \(502\)/);

  advance(24 * 60 * 60 * 1000);
  await run();
  list = await reports();
  assert.deepEqual(list.map((report: any) => report.date), ['2026-12-05', '2026-12-04']);
  assert.match(list[0].text, /0 begonnen, 0 beendet, 0 offen/);
});

test('Alarmzentrale: erledigen, zuweisen und Notiz speichern nennt die Person im Protokoll', async () => {
  const { world, run, env, watchData } = setup();
  world.n8n = 502;
  await run();
  await run();
  const [incident] = await watchData();
  const store = env.WATCH_STATE;
  const who = 'denis@example.com';
  const base = START + 10 * 60_000;
  let result = await runWatchAction({ action: 'watch_incident', id: incident.id, op: 'assign', value: 'adel@example.com' }, store, who, new Date(base));
  assert.deepEqual(result, { ok: true, changed: true });
  result = await runWatchAction({ action: 'watch_incident', id: incident.id, op: 'note', value: 'Ursache geprüft, n8n neu gestartet.' }, store, who, new Date(base + 60_000));
  assert.deepEqual(result, { ok: true, changed: true });
  result = await runWatchAction({ action: 'watch_incident', id: incident.id, op: 'resolve' }, store, who, new Date(base + 120_000));
  assert.deepEqual(result, { ok: true, changed: true });
  result = await runWatchAction({ action: 'watch_incident', id: incident.id, op: 'resolve' }, store, who, new Date(base + 180_000));
  assert.deepEqual(result, { ok: true, changed: false });
  const [updated] = await watchData();
  assert.equal(updated.assignee, 'adel@example.com');
  assert.equal(updated.note, 'Ursache geprüft, n8n neu gestartet.');
  assert.equal(updated.resolvedAt, new Date(base + 120_000).toISOString());
  assert.equal(updated.resolvedBy, who);
  const logged = updated.history.slice(-3);
  assert.deepEqual(logged.map((entry: any) => [entry.by, entry.action]), [[who, 'assigned'], [who, 'note'], [who, 'resolved']]);
  assert.equal(logged[0].detail, 'adel@example.com');
  // Rücknahme und unbekannte ID
  assert.deepEqual(await runWatchAction({ action: 'watch_incident', id: incident.id, op: 'reopen' }, store, who, new Date(base + 240_000)), { ok: true, changed: true });
  assert.deepEqual((await watchData())[0].resolvedAt, null);
  assert.deepEqual(await runWatchAction({ action: 'watch_incident', id: 'w-gibtsnicht-1', op: 'resolve' }, store, who, new Date(START)), { ok: false, status: 404, code: 'not_found' });
  assert.deepEqual(await runWatchAction({ action: 'watch_incident', id: incident.id, op: 'resolve' }, undefined, who, new Date(START)), { ok: false, status: 503, code: 'not_configured' });
});

test('Alarmzentrale: gescheiterte rote Meldung bleibt nach Erholung nicht offen', async () => {
  const { world, run, watchData } = setup();
  world.n8n = 502;
  world.telegram = 500;
  await run(); // 11:00 entdeckt
  await run(); // 11:05 Meldung scheitert, Eintrag entsteht ohne notifiedAt
  let [incident] = await watchData();
  assert.ok(incident);
  assert.equal(incident.notifiedAt, null);
  assert.equal(incident.end, null);
  world.n8n = 200;
  await run(); // 11:10 erholt, noch bevor eine rote Meldung rausging
  [incident] = await watchData();
  assert.equal(incident.end, '2026-12-04T10:10:00.000Z');
  assert.equal(incident.history.at(-1).action, 'ended');
  assert.deepEqual(world.messages, []);
});

test('Alarmzentrale: schon gemeldeter Ausfall ohne Eintrag wird wiederhergestellt', async () => {
  const { env, world, run, watchData } = setup();
  world.n8n = 502;
  await env.WATCH_STATE.put('state', JSON.stringify({ down: { n8n: { since: '2026-12-04T09:50:00.000Z', sent: true } }, crashes: [] }));
  await run();
  const [incident] = await watchData();
  assert.equal(incident.start, '2026-12-04T09:50:00.000Z');
  assert.ok(incident.notifiedAt);
  assert.equal(incident.end, null);
});

test('Alarmzentrale: offene Einträge bleiben beim Kürzen auf 30 erhalten', async () => {
  const { env, run, watchData } = setup();
  const closed = Array.from({ length: 200 }, (_, i) => ({
    id: `w-alt-${i}`, name: 'Apify', problem: 'alt', start: new Date(START - (i + 1) * 60_000).toISOString(), end: new Date(START - (i + 1) * 60_000 + 30_000).toISOString(),
    notifiedAt: null, resolvedAt: null, resolvedBy: null, assignee: null, note: '', history: [], updatedAt: new Date(START).toISOString(),
  }));
  const open = { ...closed[0], id: 'w-offen-1', name: 'Stripe', start: '2026-12-01T08:00:00.000Z', end: null };
  await env.WATCH_STATE.put('incidents', JSON.stringify([...closed, open]));
  await run();
  const list = await watchData();
  assert.equal(list.length, 30);
  assert.ok(list.some((item: any) => item.id === 'w-offen-1'));
});

test('Alarmzentrale: Aktion während des Wächterlaufs geht nicht verloren; zwei Aktionen überschreiben sich nicht', async () => {
  const { world, run, env, watchData } = setup();
  world.n8n = 502;
  await run(); // 11:00 entdeckt
  await run(); // 11:05 gemeldet, Eintrag steht
  const [incident] = await watchData();
  assert.ok(incident);
  let release!: () => void;
  let enter!: () => void;
  const entered = new Promise<void>((resolve) => { enter = resolve; });
  let blocked = false;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  world.liveHook = async () => {
    if (blocked) return;
    blocked = true;
    enter();
    await gate;
  };
  const watcher = run(); // 11:10 hängt in der Live-Abfrage, bevor er Einträge liest/schreibt
  try {
    await entered;
    await runWatchAction({ action: 'watch_incident', id: incident.id, op: 'assign', value: 'adel@example.com' }, env.WATCH_STATE, 'denis@example.com', new Date(START + 10 * 60_000));
  } finally {
    release();
    await watcher;
  }
  await Promise.all([
    runWatchAction({ action: 'watch_incident', id: incident.id, op: 'note', value: 'gleichzeitig gespeichert' }, env.WATCH_STATE, 'denis@example.com', new Date(START + 10 * 60_000 + 1000)),
    runWatchAction({ action: 'watch_incident', id: incident.id, op: 'resolve' }, env.WATCH_STATE, 'adel@example.com', new Date(START + 10 * 60_000 + 2000)),
  ]);
  const [saved] = await watchData();
  assert.equal(saved.assignee, 'adel@example.com');
  assert.equal(saved.note, 'gleichzeitig gespeichert');
  assert.ok(saved.resolvedAt);
  assert.deepEqual(saved.history.map((entry: any) => entry.action).slice(1), ['notified', 'assigned', 'note', 'resolved']);
});

test('Alarmzentrale: wiederhergestellter Eintrag trägt die ursprüngliche Störung', async () => {
  const { env, world, run, watchData } = setup();
  await env.WATCH_STATE.put('state', JSON.stringify({ down: { n8n: { since: '2026-12-04T09:50:00.000Z', sent: true, problem: 'antwortet mit Fehler (502)' } }, crashes: [] }));
  world.n8n = 200;
  await run();
  const [incident] = await watchData();
  assert.equal(incident.problem, 'antwortet mit Fehler (502)');
  assert.equal(incident.end, '2026-12-04T10:00:00.000Z');
});

test('Alarmzentrale: Fehler beim Tagesbericht wiederholt keine gesendete Telegram-Meldung', async () => {
  const { world, env, run } = setup();
  const store = env.WATCH_STATE;
  const originalPut = store.put.bind(store);
  let failReports = false;
  store.put = async (key, value) => {
    if (key === 'reports' && failReports) {
      failReports = false;
      throw new Error('Berichtsspeicher nicht erreichbar');
    }
    await originalPut(key, value);
  };
  world.n8n = 502;
  await run(); // 11:00 entdeckt
  failReports = true;
  await assert.rejects(run(), /Berichtsspeicher/); // 11:05 Telegram klappt, Eintrag und Zustand stehen, Bericht scheitert
  assert.equal(world.messages.length, 1);
  await run();
  assert.equal(world.messages.length, 1);
});

test('Alarmzentrale: gescheiterte Aktion hinterlässt keinen Protokolleintrag und wird beim Wiederholen nur einmal protokolliert', async () => {
  const { world, run, env, watchData } = setup();
  world.n8n = 502;
  await run();
  await run();
  const [incident] = await watchData();
  const store = env.WATCH_STATE;
  const originalPut = store.put.bind(store);
  let failNext = true;
  store.put = async (key, value) => {
    if (key.startsWith('ae:') && failNext) {
      failNext = false;
      throw new Error('KV nicht erreichbar');
    }
    await originalPut(key, value);
  };
  assert.deepEqual(
    await runWatchAction({ action: 'watch_incident', id: incident.id, op: 'assign', value: 'adel@example.com' }, store, 'denis@example.com', new Date(START + 10 * 60_000)),
    { ok: false, status: 502, code: 'storage' },
  );
  let [updated] = await watchData();
  assert.equal(updated.assignee, null);
  assert.ok(!updated.history.some((entry) => entry.action === 'assigned'));
  assert.deepEqual(await runWatchAction({ action: 'watch_incident', id: incident.id, op: 'assign', value: 'adel@example.com' }, store, 'denis@example.com', new Date(START + 11 * 60_000)), { ok: true, changed: true });
  [updated] = await watchData();
  assert.equal(updated.assignee, 'adel@example.com');
  assert.equal(updated.history.filter((entry) => entry.action === 'assigned').length, 1);
});

test('Alarmzentrale: zwei gleichzeitige Änderungen an demselben Feld verlieren keinen Protokolleintrag', async () => {
  const { world, run, env, watchData } = setup();
  world.n8n = 502;
  await run();
  await run();
  const [incident] = await watchData();
  const base = START + 10 * 60_000;
  const results = await Promise.all([
    runWatchAction({ action: 'watch_incident', id: incident.id, op: 'assign', value: 'eins@example.com' }, env.WATCH_STATE, 'a@example.com', new Date(base)),
    runWatchAction({ action: 'watch_incident', id: incident.id, op: 'assign', value: 'zwei@example.com' }, env.WATCH_STATE, 'b@example.com', new Date(base + 1000)),
  ]);
  assert.ok(results.every((result) => result.ok));
  const [updated] = await watchData();
  const assigned = updated.history.filter((entry) => entry.action === 'assigned');
  assert.equal(assigned.length, 2);
  assert.deepEqual(assigned.map((entry) => entry.detail).sort(), ['eins@example.com', 'zwei@example.com']);
});

test('Alarmzentrale: gleichzeitige Erledigt-Aktionen erzeugen nur einen Protokolleintrag', async () => {
  const { world, run, env, watchData } = setup();
  world.n8n = 502;
  await run();
  await run();
  const [incident] = await watchData();
  const base = START + 10 * 60_000;
  const results = await Promise.all([
    runWatchAction({ action: 'watch_incident', id: incident.id, op: 'resolve' }, env.WATCH_STATE, 'a@example.com', new Date(base)),
    runWatchAction({ action: 'watch_incident', id: incident.id, op: 'resolve' }, env.WATCH_STATE, 'b@example.com', new Date(base + 1000)),
  ]);
  assert.ok(results.every((result) => result.ok));
  const [updated] = await watchData();
  assert.equal(updated.history.filter((entry) => entry.action === 'resolved').length, 1);
  assert.ok(updated.resolvedAt);
});

test('Alarmzentrale: beim Aufräumen bleibt der letzte Stand je Feld erhalten', async () => {
  const { world, run, env, watchData } = setup();
  world.n8n = 502;
  await run();
  await run();
  const [incident] = await watchData();
  const base = START + 10 * 60_000;
  await runWatchAction({ action: 'watch_incident', id: incident.id, op: 'assign', value: 'chef@example.com' }, env.WATCH_STATE, 'a@example.com', new Date(base));
  for (let i = 1; i <= 25; i += 1) {
    await runWatchAction({ action: 'watch_incident', id: incident.id, op: 'note', value: `Notiz ${i}` }, env.WATCH_STATE, 'a@example.com', new Date(base + i * 1000));
  }
  const [updated] = await watchData();
  assert.equal(updated.assignee, 'chef@example.com');
  assert.equal(updated.note, 'Notiz 25');
  const events = await env.WATCH_STATE.list!({ prefix: `ae:${incident.id}:` });
  assert.ok(events.keys.length <= 20, String(events.keys.length));
});

test('Alarmzentrale: Ereignisse weggekürzter Einträge werden gelöscht', async () => {
  const { world, run, env, watchData } = setup();
  const oldIncident = {
    id: 'w-alt-0', name: 'Apify', problem: 'alt', start: new Date(START - 60_000_000).toISOString(), end: new Date(START - 50_000_000).toISOString(),
    notifiedAt: null, resolvedAt: null, resolvedBy: null, assignee: null, note: '', history: [], updatedAt: new Date(START).toISOString(),
  };
  const others = Array.from({ length: 35 }, (_, i) => ({
    ...oldIncident, id: `w-neu-${i}`, start: new Date(START - (i + 1) * 60_000).toISOString(), end: new Date(START - (i + 1) * 60_000 + 10_000).toISOString(),
  }));
  const keptIncident = others[0];
  await env.WATCH_STATE.put('incidents', JSON.stringify([oldIncident, ...others]));
  await env.WATCH_STATE.put(`ae:${oldIncident.id}:0000000001:note:x`, JSON.stringify({ incidentId: oldIncident.id, at: new Date(START).toISOString(), by: 'a@example.com', op: 'note', value: 'alt' }));
  await env.WATCH_STATE.put(`ae:${keptIncident.id}:0000000002:note:y`, JSON.stringify({ incidentId: keptIncident.id, at: new Date(START).toISOString(), by: 'a@example.com', op: 'note', value: 'neu' }));
  await run();
  const list = await watchData();
  assert.ok(!list.some((item) => item.id === oldIncident.id));
  assert.equal(await env.WATCH_STATE.get(`ae:${oldIncident.id}:0000000001:note:x`), null);
  assert.notEqual(await env.WATCH_STATE.get(`ae:${keptIncident.id}:0000000002:note:y`), null);
});

test('Alarmzentrale: Aktion wird wie die Schalter geprüft', () => {
  assert.equal(parseWatchAction({ action: 'watch_incident', id: 'w-a-1', op: 'resolve' }), 'confirm_missing');
  assert.equal(parseWatchAction({ action: 'watch_incident', id: 'falsch;drop', op: 'resolve', confirm: true }), 'bad_id');
  assert.equal(parseWatchAction({ action: 'watch_incident', id: 'w-a-1', op: 'loeschen', confirm: true }), 'bad_op');
  assert.equal(parseWatchAction({ action: 'watch_incident', id: 'w-a-1', op: 'note', value: 3, confirm: true }), 'bad_value');
  assert.equal(parseWatchAction({ action: 'watch_incident', id: 'w-a-1', op: 'note', value: 'x'.repeat(1001), confirm: true }), 'too_long');
  assert.deepEqual(parseWatchAction({ action: 'watch_incident', id: 'w-a-1', op: 'assign', value: '  denis@example.com  ', confirm: true }), {
    action: 'watch_incident', id: 'w-a-1', op: 'assign', value: 'denis@example.com',
  });
});

// ---- Erinnerung an nicht erledigte Fehler (#895) ----

const HOUR = 3_600_000;
const openError = (over: Record<string, unknown> = {}) => ({ Stufe: 'critical', Zeit: '2026-12-04T07:00:00.000Z', Quelle: 'n8n', Workflow: 'StepSales – Zahlung', ...over });

test('Erinnerung: eine gesammelte Meldung alle 4 Stunden, kritische zuerst, bis nichts mehr offen ist; liest Airtable nur dann', async () => {
  const { world, run, advance } = setup();
  world.open = [openError({ Stufe: 'error', Workflow: 'StepSales – Inbound', Kurztext: 'Max Muster', Meldung: 'kunde@example.com' }), openError()];
  await run(); // 11:00
  assert.equal(world.messages.length, 1);
  assert.match(world.messages[0], /2 wichtige Fehler nicht erledigt/);
  assert.ok(world.messages[0].indexOf('🔴 Fehler-Log (n8n): StepSales – Zahlung (seit 04.12., 08:00)') < world.messages[0].indexOf('🟠 Fehler-Log (n8n): StepSales – Inbound'));
  assert.ok(world.messages[0].includes('https://vc.activi.io/#alerts'));
  assert.ok(!/Muster|example\.com/.test(world.messages[0]));
  await run();
  await run();
  assert.deepEqual([world.messages.length, world.airtableCalls], [1, 1]);
  advance(4 * HOUR); // 15:15
  await run();
  assert.equal(world.messages.length, 2);
  world.open = [];
  advance(4 * HOUR); // 19:20
  await run();
  assert.deepEqual([world.messages.length, world.logged], [2, []]); // nichts mehr offen, nie geschrieben
});

test('Erinnerung: nur von 8 bis 20 Uhr Europe/Berlin', async () => {
  const { world, run, advance } = setup();
  world.open = [openError()];
  advance(9 * HOUR); // 20:00
  await run();
  advance(11 * HOUR + 50 * 60_000); // 07:55
  await run();
  assert.deepEqual([world.messages.length, world.airtableCalls], [0, 0]);
  await run(); // 08:00
  assert.equal(world.messages.length, 1);
});

test('Erinnerung: Telegram-Ausfall verschluckt sie nicht', async () => {
  const { world, run } = setup();
  world.open = [openError()];
  world.telegram = 500;
  await run();
  await run();
  assert.equal(world.messages.length, 0);
  world.telegram = 200;
  await run();
  await run();
  assert.equal(world.messages.length, 1);
});

test('Erinnerung: Wächter-Eintrag zählt auch nach der Erholung, erledigt nicht mehr; Hinweis-Liste folgt sofort', async () => {
  const { world, env, run, advance, watchData } = setup();
  world.n8n = 502;
  await run();
  await run(); // gemeldet
  world.n8n = 200;
  await run(); // wieder in Ordnung
  const [incident] = await watchData();
  assert.deepEqual(await openIncidentIds(env.WATCH_STATE), [incident.id]);
  world.messages.length = 0;
  advance(4 * HOUR);
  await run();
  assert.match(world.messages[0], /1 wichtiger Fehler nicht erledigt[\s\S]*n8n: antwortet mit Fehler \(502\) \(wieder in Ordnung, nicht erledigt\)/);
  await runWatchAction({ action: 'watch_incident', id: incident.id, op: 'resolve' }, env.WATCH_STATE, 'denis@example.com', new Date(START + 5 * HOUR));
  assert.deepEqual(await openIncidentIds(env.WATCH_STATE), []);
  await runWatchAction({ action: 'watch_incident', id: incident.id, op: 'reopen' }, env.WATCH_STATE, 'denis@example.com', new Date(START + 5 * HOUR + 1000));
  assert.deepEqual(await openIncidentIds(env.WATCH_STATE), [incident.id]);
  await runWatchAction({ action: 'watch_incident', id: incident.id, op: 'resolve' }, env.WATCH_STATE, 'denis@example.com', new Date(START + 5 * HOUR + 2000));
  advance(4 * HOUR - 10 * 60_000);
  await run();
  assert.equal(world.messages.length, 1);
});

test('Erinnerung: kurz vor dem Senden erledigt, also keine Meldung mehr', async () => {
  const { world, env, run, advance, watchData } = setup();
  world.n8n = 502;
  await run();
  await run(); // gemeldet, Eintrag offen
  const [incident] = await watchData();
  world.messages.length = 0;
  advance(4 * HOUR);
  const store = env.WATCH_STATE;
  let resolved = false;
  env.WATCH_STATE = {
    ...store,
    get: async (key) => {
      if (key === 'reminder' && !resolved) {
        resolved = true;
        await runWatchAction({ action: 'watch_incident', id: incident.id, op: 'resolve' }, store, 'denis@example.com', new Date(START + 5 * HOUR));
      }
      return store.get(key);
    },
  };
  await run();
  assert.deepEqual([resolved, world.messages], [true, []]);
});

for (const nth of [1, 2]) test(`Erledigen mitten im Wächterlauf, beim ${nth}. Lesen der Liste: der Eintrag kommt nicht zurück (#895)`, async () => {
  const { world, env, run, watchData } = setup();
  world.n8n = 502;
  await run();
  await run(); // gemeldet, Eintrag offen
  const [incident] = await watchData();
  // Der Lauf hat die Aktionen schon gelesen und schaut nun in die Liste: genau jetzt erledigt jemand den Eintrag.
  const store = env.WATCH_STATE;
  let resolved = false;
  let reads = 0;
  env.WATCH_STATE = {
    ...store,
    get: async (key) => {
      if (key === 'open_incidents' && !resolved && ++reads === nth) {
        resolved = true;
        await runWatchAction({ action: 'watch_incident', id: incident.id, op: 'resolve' }, store, 'denis@example.com', new Date(START + 11 * 60_000));
      }
      return store.get(key);
    },
  };
  await run();
  if (nth === 1) assert.equal(resolved, true);
  // Liest der Lauf nur einmal, gibt es das zweite Fenster nicht: Dann bleibt der Eintrag zu Recht offen.
  assert.deepEqual(await openIncidentIds(store), resolved ? [] : [incident.id]);
});

test('Erinnerung: nicht lesbares oder abgeschnittenes Fehler-Log verschluckt sie nicht', async () => {
  const { world, run } = setup();
  world.open = [openError()];
  world.openMore = true;
  world.airtable = 403;
  await run();
  assert.equal(world.messages.length, 0);
  world.airtable = 200;
  await run(); // nächster Lauf fragt erneut
  assert.match(world.messages[0], /mindestens \d+ wichtige Fehler/);
});
