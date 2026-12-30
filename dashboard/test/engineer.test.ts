// Ingenieur-Agent OpenCode (#844, ADR-0048). Alle Dienste, Schlüssel und Antworten sind nachgestellt und fiktiv.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, before, beforeEach, mock, test } from 'node:test';

import { TABLES } from '../src/airtable.ts';
import { alertOverdue, applyLedger, diagnosisProblem, EngineerLedger, engineerTracker, ENGINEER_MAX_PER_DAY, handleEngineer, ORDER_ID } from '../src/engineer.ts';
import { handleReceiver } from '../src/engineer-receiver.ts';
import { handle, resetStateForTests } from '../src/index.ts';
import { runWatch } from '../src/watch.ts';
import { signWebhookBody } from '../src/webhooks.ts';
// @ts-expect-error: reines Skript ohne Typen
import { antwort, holen, patchErlaubt, senden } from '../scripts/engineer-run.mjs';
import { makeEnv, makeKeys, mockAirtable, type Keys } from './helpers.ts';

const HOOK_SECRET = 'TEST-HOOK-SECRET-0123456789';
const BACK_SECRET = 'TEST-TEST-TEST-TEST-TEST';
const ORIGIN = 'https://vc.example.com';
const DISPATCH_URL = 'https://api.github.com/repos/dsactivi-2/StepSales_v2/actions/workflows/ingenieur-diagnose.yml/dispatches';
const MIN = 60_000;
const DIAGNOSE = 'Der Knoten „Gate“ prüft das Feld nicht; siehe n8n/workflows/src/dispatcher.ts Zeile 120. Nächster Schritt: Test ergänzen.';
const PATCH = 'diff --git a/n8n/workflows/src/dispatcher.ts b/n8n/workflows/src/dispatcher.ts\n--- a/n8n/workflows/src/dispatcher.ts\n+++ b/n8n/workflows/src/dispatcher.ts\n@@ -1 +1 @@\n-alt\n+neu\n';

let keys: Keys;
let person: string;
let printed: string[];
const folders: string[] = [];
before(async () => {
  keys = await makeKeys();
  person = await keys.sign();
});
beforeEach(() => {
  resetStateForTests();
  printed = [];
  for (const level of ['log', 'error'] as const) mock.method(console, level, (line: string) => { printed.push(line); });
});
afterEach(() => {
  mock.restoreAll();
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true });
});

function ledgerOf(stored = new Map<string, unknown>()) {
  // Speicher mit Wartezeit: Ohne die Warteschlange im Durable Object läsen gleichzeitige Aufrufe denselben alten Stand.
  const wait = () => new Promise((resolve) => { setTimeout(resolve, 1); });
  const storage = { get: async (k: string) => { await wait(); return stored.get(k); }, put: async (k: string, v: unknown) => { await wait(); stored.set(k, v); } };
  let object = new EngineerLedger({ storage });
  const orders = () => JSON.parse((stored.get('orders') as string | undefined) ?? '{}') as Record<string, any>;
  return { orders, restart: () => { object = new EngineerLedger({ storage }); },
    binding: { idFromName: (n: string) => n, get: () => ({ fetch: (i: string, init?: RequestInit) => object.fetch(new Request(i, init)) }) } };
}

/** Wächter, Empfänger, GitHub, Voice Control und Telegram mit Ersatzdiensten; die Uhr beginnt jetzt (Signaturen nutzen die echte Zeit). */
function world(over: Record<string, unknown> = {}) {
  const base = new Date();
  const airtable = mockAirtable(base);
  const book = ledgerOf();
  const kv: Record<string, string> = {};
  const w = { dispatches: [] as any[], telegram: [] as string[], telegramStatus: 200, github: 204, failed: [] as any[], errors: [] as any[], access: [] as (string | null)[] };
  const { env } = makeEnv({
    N8N_API_URL: 'https://n8n.test', N8N_API_KEY: 'x', N8N_NAME_PREFIX: 'StepSales', AIRTABLE_WRITE_TOKEN: 'x',
    TELEGRAM_BOT_TOKEN: 'TEST', TELEGRAM_CHAT_ID: '-1',
    ENGINEER_WEBHOOK_URL: 'https://hooks.test/', ENGINEER_WEBHOOK_SECRET: HOOK_SECRET, ENGINEER_DIAGNOSIS_SECRET: BACK_SECRET, ENGINEER_LEDGER: book.binding,
    AGENT_CLIENT_IDS: 'opencode=ooo111.access, bericht=bbb222.access', MCP_LIMIT: { limit: async () => ({ success: true }) },
    WATCH_STATE: {
      get: async (k: string) => kv[k] ?? null, put: async (k: string, v: string) => { kv[k] = v; }, delete: async (k: string) => { delete kv[k]; },
      list: async ({ prefix = '' } = {}) => ({ keys: Object.keys(kv).filter((k) => k.startsWith(prefix)).map((name) => ({ name })), list_complete: true }),
    },
    ...over,
  });
  let clock = base;
  const fetchImpl = (async (raw: string, init: RequestInit = {}) => {
    const url = new URL(raw);
    if (url.host === 'hooks.test') return handleReceiver(new Request(raw, { ...init, signal: undefined }), { ENGINEER_WEBHOOK_SECRET: HOOK_SECRET, GITHUB_DISPATCH_TOKEN: 'TEST-GITHUB' }, fetchImpl);
    if (url.host === 'api.github.com') {
      w.dispatches.push({ url: raw, body: JSON.parse(String(init.body)) });
      return new Response(null, { status: w.github });
    }
    if (url.host === 'api.telegram.org') {
      if (w.telegramStatus === 200) w.telegram.push(JSON.parse(String(init.body)).text);
      return new Response('{}', { status: w.telegramStatus });
    }
    if (url.host === 'n8n.test') {
      if (url.pathname.endsWith('/workflows')) return Response.json({ data: [{ id: 'wA', name: 'StepSales – Alert', active: true }, { id: 'wI', name: 'StepSales – Inbound', active: true }] });
      if (url.searchParams.get('workflowId') === 'wA') return Response.json({ data: [{ startedAt: clock.toISOString() }] });
      const status = url.searchParams.get('status');
      return Response.json({ data: status ? w.failed.filter((e) => e.status === status) : [] });
    }
    const body = String(init.body ?? '');
    if (url.pathname.includes(TABLES.errors) && (body.includes("OR({Stufe}='error'") || url.pathname.endsWith(TABLES.errors))) {
      return Response.json(url.pathname.endsWith(TABLES.errors) ? { id: 'recNEU', fields: {} } : { records: w.errors });
    }
    return airtable.fetchImpl(raw, init);
  }) as typeof fetch;
  const deps = { now: () => clock, fetchImpl, sleep: async () => {}, keyResolver: keys.resolver };
  /** Voice Control hinter Access: Der Service-Token wird zum Access-JWT, wie bei Cloudflare. */
  const voiceControl = (async (raw: string, init: RequestInit = {}) => {
    const headers = new Headers(init.headers);
    w.access.push(headers.get('CF-Access-Client-Id'));
    headers.set('Cf-Access-Jwt-Assertion', await keys.sign({ type: 'app', common_name: headers.get('CF-Access-Client-Id'), sub: '' }));
    return handle(new Request(raw, { method: init.method, body: init.body, headers }), env, deps);
  }) as typeof fetch;
  const watch = () => runWatch(env, fetchImpl, clock);
  const alerts = async () => (await (await handle(new Request(`${ORIGIN}/api/alerts`, { headers: { 'Cf-Access-Jwt-Assertion': person } }), env, deps)).json()) as any;
  const runner = (id: string, client = 'ooo111.access') => {
    const folder = mkdtempSync(join(tmpdir(), 'engineer-'));
    folders.push(folder);
    writeFileSync(join(folder, 'event.json'), JSON.stringify({ inputs: { auftrag: id } }));
    return { folder, env: { RUNNER_TEMP: folder, GITHUB_EVENT_PATH: join(folder, 'event.json'), GITHUB_RUN_ID: '4711', VOICE_CONTROL_URL: ORIGIN, ACCESS_CLIENT_ID: client, ACCESS_CLIENT_SECRET: 'TEST', ENGINEER_DIAGNOSIS_SECRET: BACK_SECRET } };
  };
  const model = (folder: string, answer: unknown, patch = '') => {
    writeFileSync(join(folder, 'lauf.jsonl'), `${JSON.stringify({ type: 'text', part: { text: 'Zwischenstand' } })}\n${JSON.stringify({ type: 'text', part: { text: typeof answer === 'string' ? answer : JSON.stringify(answer) } })}\n{"type":"te`);
    writeFileSync(join(folder, 'aenderung.patch'), patch);
  };
  const post = async (body: unknown, o: { agent?: string; secret?: string; at?: Date } = {}) => {
    const raw = typeof body === 'string' ? body : JSON.stringify(body);
    const signature = await signWebhookBody(o.secret ?? BACK_SECRET, raw, Math.floor(clock.getTime() / 1000));
    return handleEngineer(new Request(`${ORIGIN}/api/engineer`, { method: 'POST', body: raw, headers: { 'X-StepSales-Signature': signature } }), env, o.agent ?? 'opencode', o.at ?? clock);
  };
  return { w, env, book, watch, alerts, runner, model, post, voiceControl, base, later: (ms: number) => { clock = new Date(base.getTime() + ms); return clock; } };
}
const errorRow = (id: string, time: string, workflow?: string) => ({ id, fields: { Stufe: 'error', Zeit: time, Quelle: 'n8n', ...(workflow && { Workflow: workflow }) } });

test('Testfehler: Webhook, Start nur mit Kennung, Diagnose am Eintrag und Freigabe für den Pull Request', async () => {
  const t = world();
  const time = new Date(t.base.getTime() - 5 * MIN).toISOString();
  t.w.errors = [errorRow('recTESTERR1', time)];
  await t.watch();
  assert.equal(t.w.dispatches.length, 1);
  const { url, body } = t.w.dispatches[0];
  assert.equal(url, DISPATCH_URL);
  assert.deepEqual(Object.keys(body.inputs), ['auftrag']);
  assert.match(body.inputs.auftrag, ORDER_ID);
  assert.equal(body.ref, 'main');
  assert.deepEqual((await t.alerts()).engineer.map((e: any) => [e.entry, e.state]), [['recTESTERR1', 'open']]);

  const run = t.runner(body.inputs.auftrag);
  assert.equal(await holen(run.env, t.voiceControl), true);
  const order = readFileSync(join(run.folder, 'auftrag.md'), 'utf8');
  assert.match(order, /"system": "Fehler-Log \(n8n\)"/);
  assert.match(order, /"offeneFehler": \{/);
  assert.doesNotMatch(order, /recTESTERR1|airtable\.com|TEST Dispatch-Fehler/);
  assert.deepEqual([...new Set(t.w.access)], ['ooo111.access']);

  t.model(run.folder, `Hier:\n${JSON.stringify({ diagnose: DIAGNOSE, codefehler: true })}`, PATCH);
  assert.equal(await senden(run.env, t.voiceControl), true);
  const page = await t.alerts();
  assert.deepEqual(page.engineer, [{ entry: 'recTESTERR1', at: page.engineer[0].at, state: 'done', text: DIAGNOSE, run: '4711' }]);
  assert.ok(page.items.some((e: any) => e.id === 'recTESTERR1'), 'die Diagnose gehört zu einer Zeile der Seite');

  // Genau einmal: weder ein zweiter Lauf noch eine zweite Antwort.
  assert.equal(await holen(run.env, t.voiceControl), false);
  await assert.rejects(senden(run.env, t.voiceControl), /nicht angenommen/);
  t.later(5 * MIN);
  await t.watch();
  assert.equal(t.w.dispatches.length, 1);
  t.later(90 * MIN);
  await t.watch();
  assert.deepEqual(t.w.telegram.filter((m) => m.includes('OpenCode')), []);
  assert.ok(!printed.some((line) => line.includes(DIAGNOSE.slice(0, 20)) || line.includes(BACK_SECRET)));
});

test('#847 ohne Access: derselbe Lauf mit eigenem Schlüssel; der Schlüssel eines anderen Agenten bucht nichts', async () => {
  const [own, other] = ['TEST-a', 'TEST-b'].map((start) => start.padEnd(64, 'x'));
  const hash = (key: string) => createHash('sha256').update(key).digest('hex');
  const t = world({ TEAM_DOMAIN: undefined, POLICY_AUD: undefined, AGENT_CLIENT_IDS: undefined, AGENT_KEYS: `opencode=${hash(own)},bericht=${hash(other)}` });
  t.w.errors = [errorRow('recTESTERR1', new Date(t.base.getTime() - 5 * MIN).toISOString())];
  await t.watch();
  const run = t.runner(t.w.dispatches[0].body.inputs.auftrag);
  const env = { ...run.env, ACCESS_CLIENT_ID: '', ACCESS_CLIENT_SECRET: '' };
  await assert.rejects(holen({ ...env, AGENT_KEY: other }, t.voiceControl), /nicht angenommen/);
  await assert.rejects(holen(env, t.voiceControl), /nicht angenommen/);
  assert.equal(await holen({ ...env, AGENT_KEY: own }, t.voiceControl), true);
  assert.match(readFileSync(join(run.folder, 'auftrag.md'), 'utf8'), /"offeneFehler": \{/);
  assert.deepEqual([...new Set(t.w.access)], [null]);
});

test('kein Codefehler oder ein Patch mit internen Angaben: Diagnose ja, Pull Request nein', async () => {
  const t = world();
  t.w.errors = [errorRow('recTESTERR1', t.base.toISOString())];
  await t.watch();
  const run = t.runner(t.w.dispatches[0].body.inputs.auftrag);
  await holen(run.env, t.voiceControl);
  t.model(run.folder, { diagnose: DIAGNOSE, codefehler: false }, PATCH);
  assert.equal(await senden(run.env, t.voiceControl), false);
  assert.equal((await t.alerts()).engineer[0].run, undefined);

  const order = `# Daten\n{"time": "${t.base.toISOString()}"}`;
  const id = 'wh-abc-def-f';
  assert.equal(patchErlaubt(PATCH, order, id), true);
  const line = (text: string) => PATCH.replace('+neu', `+${text}`);
  for (const bad of ['', line(id), line(t.base.toISOString()), line('kontakt@example.com'), line('+49 30 1234567'), line('recAAAAAAAAAAAAAA'), line('sk-or-TESTTESTTEST'),
    line('++ kontakt@example.com'), line(`++ ${id}`), line('+49 30–1234567'),
    line(`// seit ${t.base.toISOString().slice(11, 16)} Uhr`), line(`// seit ${new Intl.DateTimeFormat('de-DE', { timeZone: 'Europe/Berlin', hour: '2-digit', minute: '2-digit' }).format(t.base)} Uhr`),
    PATCH.replaceAll('n8n/workflows/src/dispatcher.ts', '.github/workflows/ci.yml'), PATCH.replaceAll('n8n/workflows/src/dispatcher.ts', '.claude/x'), `${PATCH}Binary files a/x and b/x differ\n`]) {
    assert.equal(patchErlaubt(bad, order, id), false, bad);
  }
  // „# Daten“ in einem Wert der Daten darf davorstehende Zeiten nicht aus der Prüfung nehmen.
  const tricky = `# Auftrag\n\n# Daten\n\n{"time": "${t.base.toISOString()}", "system": "Test # Daten"}`;
  assert.equal(patchErlaubt(line(t.base.toISOString()), tricky, id), false);
  assert.throws(() => antwort('{"type":"text","part":{"text":"nur Text"}}'), /verwertbare/);
});

test('Uhrzeit der Störung ohne führende Null oder mit Sekunden sperrt den Patch; andere Zeiten und Zeilennummern nicht', () => {
  const order = '# Daten\n{"time": "2026-12-29T08:05:12.000Z"}';
  const allowed = (text: string) => patchErlaubt(PATCH.replace('+neu', `+// ${text}`), order, 'wh-abc-def-f');
  for (const bad of ['seit 9:05 Uhr', 'um 8:05', '09:05:12', '9:05:12 Uhr', '08:05:12.000']) assert.equal(allowed(bad), false, bad);
  for (const good of ['um 9:06', '19:05', '10:09:05', 'watch.ts:9:05', '2026-12-28T09:05:12Z']) assert.equal(allowed(good), true, good);
});

test('Klammern im Text um die Antwort des Modells stören nicht', () => {
  const answer = { diagnose: 'Ursache: {a} fehlt in "x"', codefehler: true };
  const read = (text: string) => antwort(JSON.stringify({ type: 'text', part: { text } }));
  for (const [before, after] of [['', ''], ['Der Block {x} fehlt.\n', ''], ['', '\nSiehe {y}.'], ['Muster {"diagnose": "…", "codefehler": true oder false}\n', '']]) {
    assert.deepEqual(read(`${before}${JSON.stringify(answer)}${after}`), answer, before + after);
  }
});

test('ein Absturz und seine Zeile im Fehler-Log sind eine Störung; die Diagnose steht an der Zeile', async () => {
  const t = world();
  const time = new Date(t.base.getTime() - 5 * MIN).toISOString();
  t.w.failed = [{ id: '7', workflowId: 'wI', status: 'error', mode: 'webhook', startedAt: time }];
  t.w.errors = [errorRow('recTESTERR1', time, 'StepSales – Inbound')];
  await t.watch();
  const ids = t.w.dispatches.map((d) => d.body.inputs.auftrag);
  assert.equal(ids.length, 2);
  const results = await Promise.all(ids.map((id) => t.post({ op: 'claim', id })));
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
  assert.equal(results.find((r) => r.status === 409)!.body.code, 'duplicate');
  const claimed = ids[results.findIndex((r) => r.status === 200)];
  assert.equal((await t.post({ op: 'diagnosis', id: claimed, text: DIAGNOSE })).status, 200);
  assert.deepEqual((await t.alerts()).engineer.map((e: any) => [e.entry, e.text]), [['recTESTERR1', DIAGNOSE]]);
});

test('gleichzeitige Abstürze: jede Zeile zeigt nur die Diagnose ihres Workflows, eine fremde Zeile bleibt eine eigene Störung', async () => {
  const t = world();
  const time = t.base.toISOString();
  const link = 'https://n8n.test/workflow/w';
  const crash = (id: string, name: string) => ({ id: `wh-${id}-1-f`, key: `crash:${id}`, level: 'error' as const, system: `Workflow: ${name}`, workflow: name, link, time });
  const row = (id: string, workflow?: string) => ({ id: `wh-z${id}-1-f`, key: `error:rec${id}`, level: 'error' as const, system: 'Fehler-Log (n8n)', link, time, ...(workflow && { workflow }) });
  await engineerTracker(t.env, t.base)!.open([crash('a', 'A'), crash('b', 'B'), row('a', 'A'), row('b', 'B'), row('c', 'C'), row('d')]);
  const claim = async (id: string) => (await t.post({ op: 'claim', id })).body.code ?? 'ok';
  for (const id of ['a', 'b']) {
    assert.equal(await claim(`wh-${id}-1-f`), 'ok');
    assert.equal((await t.post({ op: 'diagnosis', id: `wh-${id}-1-f`, text: `${DIAGNOSE} ${id.toUpperCase()}` })).status, 200);
  }
  assert.deepEqual([await claim('wh-za-1-f'), await claim('wh-zb-1-f'), await claim('wh-zc-1-f'), await claim('wh-zd-1-f')], ['duplicate', 'duplicate', 'ok', 'limit']);
  const shown = Object.fromEntries((await t.alerts()).engineer.map((e: any) => [e.entry, e.text?.at(-1) ?? e.state]));
  assert.deepEqual(shown, { reca: 'A', recb: 'B', recc: 'open', recd: 'skipped' });
});

test('Auftragsbuch beim Senden nicht erreichbar: Der nächste Lauf trägt die Zustellung nach, Telegram meldet trotzdem einmal', async () => {
  let down = true;
  const book = ledgerOf();
  const t = world({ ENGINEER_LEDGER: { ...book.binding, get: () => { if (down) throw new Error('weg'); return book.binding.get(); } } });
  t.w.errors = [errorRow('recTESTERR1', t.base.toISOString())];
  await t.watch();
  assert.equal(t.w.dispatches.length, 1);
  assert.deepEqual(book.orders(), {});
  down = false;
  for (const minutes of [5, 60, 65]) { t.later(minutes * MIN); await t.watch(); }
  assert.equal(t.w.dispatches.length, 1);
  assert.equal(t.w.telegram.filter((m) => m.includes('OpenCode hat nicht geantwortet')).length, 1);
});

test('viele überfällige Aufträge: je Lauf eine Meldung mit höchstens zehn, jeder Auftrag genau einmal', async () => {
  const t = world();
  const ids = Array.from({ length: 25 }, (_, i) => `wh-n${i}-1-f`);
  const tracker = engineerTracker(t.env, t.base)!;
  await tracker.open(ids.map((id) => ({ id, key: `service:${id}`, level: 'critical', system: 'TEST', link: 'https://vc.example.com/#alerts' })));
  await tracker.delivered(ids);
  const sent: string[] = [];
  for (const ok of [false, true, true, true, true]) await alertOverdue(t.env, t.later(61 * MIN), async (text) => { if (ok) sent.push(text); return ok; });
  assert.deepEqual(sent.map((text) => text.match(/wh-n\d+-1-f/g)!.length), [10, 10, 5]);
  assert.deepEqual(sent.flatMap((text) => text.match(/wh-n\d+-1-f/g)!).sort(), [...ids].sort());
});

test('Tagesgrenze, dieselbe Störung nach kurzer Entwarnung und vorbei: kein weiterer bezahlter Lauf, kein Telegram', async () => {
  const t = world();
  const open = (minutes: number, ...list: string[]) => {
    const now = t.later(minutes * MIN);
    return engineerTracker(t.env, now)!.open(list.map((id, i) => ({ id, key: `service:Dienst${id.split('-')[1]}`, level: 'critical', system: 'TEST', link: `https://vc.example.com/#alerts?entry=w-${i}`, time: now.toISOString() })));
  };
  const claim = async (id: string) => (await t.post({ op: 'claim', id })).body.code ?? 'ok';
  await open(0, 'wh-a-1-f', 'wh-b-1-f');
  // Gleichzeitig gefragt: genau eine Buchung.
  assert.deepEqual((await Promise.all([claim('wh-a-1-f'), claim('wh-a-1-f')])).sort(), ['already_claimed', 'ok']);
  await open(1, 'wh-a-2-f');
  t.book.restart();
  assert.deepEqual([await claim('wh-a-2-f'), await claim('wh-b-1-f'), await claim('wh-x-1-f')], ['duplicate', 'closed', 'unknown_order']);
  const day = Array.from({ length: ENGINEER_MAX_PER_DAY + 1 }, (_, i) => `wh-n${i}-1-f`);
  // Auf denselben UTC-Tag legen, auch wenn der Test um Mitternacht läuft.
  const noon = new Date(`${t.base.toISOString().slice(0, 10)}T12:00:00.000Z`).getTime() + 2 * 24 * 60 * MIN;
  const at = (noon - t.base.getTime()) / MIN;
  await open(at, ...day);
  const codes: unknown[] = [];
  for (const id of day) codes.push(await claim(id));
  assert.deepEqual(codes, [...Array(ENGINEER_MAX_PER_DAY).fill('ok'), 'limit']);
  await open(at + 24 * 60, 'wh-morgen-1-f');
  assert.equal(await claim('wh-morgen-1-f'), 'ok');
  // Der an der Tagesgrenze gescheiterte Auftrag: am nächsten Tag von Hand neu gestartet zählt die neue Grenze.
  await open(at + 24 * 60, day.at(-1)!);
  const refused = t.book.orders();
  assert.equal(refused[day.at(-1)!].skipped, 'limit');
  assert.equal(applyLedger(refused, { op: 'claim', id: day.at(-1)! }, new Date(noon)).body.code, 'limit');
  assert.equal(applyLedger(refused, { op: 'claim', id: day.at(-1)! }, new Date(noon + 24 * 60 * MIN)).status, 200);
  assert.equal(refused[day.at(-1)!].skipped, undefined);
});

test('ohne Antwort meldet Telegram genau einmal, auch wenn Telegram zuerst ausfällt; eine späte Diagnose zählt noch', async () => {
  const t = world();
  t.w.errors = [errorRow('recTESTERR1', t.base.toISOString())];
  await t.watch();
  const overdue = () => t.w.telegram.filter((m) => m.includes('OpenCode hat nicht geantwortet'));
  t.later(55 * MIN);
  await t.watch();
  assert.equal(overdue().length, 0);
  t.w.telegramStatus = 500;
  t.later(60 * MIN);
  await t.watch();
  t.w.telegramStatus = 200;
  for (const minutes of [65, 70, 75]) { t.later(minutes * MIN); await t.watch(); }
  assert.equal(overdue().length, 1);
  assert.match(overdue()[0], /Fehler-Log \(n8n\)/);
  assert.equal((await t.alerts()).engineer[0].state, 'late');
  const id = t.w.dispatches[0].body.inputs.auftrag;
  assert.equal((await t.post({ op: 'claim', id })).status, 200);
  assert.equal((await t.post({ op: 'diagnosis', id, text: DIAGNOSE })).status, 200);
  assert.equal((await t.alerts()).engineer[0].state, 'done');
});

test('scheitern die Webhooks in einem Lauf, meldet Telegram die fehlende Antwort trotzdem', async () => {
  const t = world();
  t.w.errors = [errorRow('recTESTERR1', t.base.toISOString())];
  await t.watch();
  const store = (t.env as any).WATCH_STATE;
  const read = store.get;
  store.get = async (k: string) => { if (k.includes('webhook')) throw new Error('TEST-KV'); return read(k); };
  t.later(65 * MIN);
  await t.watch();
  assert.ok(printed.some((line) => line.includes('TEST-KV')));
  assert.equal(t.w.telegram.filter((m) => m.includes('OpenCode hat nicht geantwortet')).length, 1);
});

test('fehlt der Workflow beim ersten Eintragen, wird er nachgetragen; Absturz und Zeile bleiben eine Störung', async () => {
  const t = world();
  const time = t.base.toISOString();
  const row = { id: 'wh-ra-1-f', key: 'error:recA', level: 'error', system: 'TEST', link: '' };
  const crash = { id: 'wh-cr-1-f', key: 'crash:1', level: 'critical', system: 'TEST', link: '', time, workflow: 'wI' };
  const book = engineerTracker(t.env, t.base)!;
  await book.open([row, crash]);
  await book.open([{ ...row, time, workflow: 'wI' }, crash]);
  assert.equal((await t.post({ op: 'claim', id: crash.id })).status, 200);
  assert.equal((await t.post({ op: 'claim', id: row.id })).body.code, 'duplicate');
});

test('Auftragsbuch beim ersten Lauf und n8n beim zweiten nicht lesbar: Absturz und Zeile bleiben eine Störung', async () => {
  let down = true;
  const book = ledgerOf();
  const t = world({ ENGINEER_LEDGER: { ...book.binding, get: () => { if (down) throw new Error('weg'); return book.binding.get(); } } });
  const time = new Date(t.base.getTime() - 5 * MIN).toISOString();
  t.w.failed = [{ id: '7', workflowId: 'wI', status: 'error', mode: 'webhook', startedAt: time }];
  t.w.errors = [errorRow('recTESTERR1', time, 'StepSales – Inbound')];
  await t.watch();
  down = false;
  (t.env as any).N8N_API_URL = undefined;
  t.later(5 * MIN);
  await t.watch();
  const codes: unknown[] = [];
  for (const { body } of t.w.dispatches) codes.push((await t.post({ op: 'claim', id: body.inputs.auftrag })).body.code ?? 'ok');
  assert.deepEqual(codes.sort(), ['duplicate', 'ok']);
});

test('dieselbe Kennung taucht wieder auf (Zustand nicht gespeichert): wieder buchbar; Buchung und Diagnose bleiben', async () => {
  const t = world();
  const store = (t.env as any).WATCH_STATE;
  const put = store.put;
  let minutes = 0;
  /** Störung weg, aber der Zustand der Webhooks lässt sich nicht speichern; danach ist sie wieder da. */
  const gap = async (during?: () => Promise<void>) => {
    const rows = t.w.errors;
    t.w.errors = [];
    store.put = async (k: string, v: string) => { if (k === 'engineer_webhooks') throw new Error('TEST-KV'); return put(k, v); };
    t.later((minutes += 5) * MIN);
    await t.watch();
    await during?.();
    t.w.errors = rows;
    store.put = put;
    t.later((minutes += 5) * MIN);
    await t.watch();
  };
  t.w.errors = [errorRow('recTESTERR1', t.base.toISOString())];
  await t.watch();
  const id = t.w.dispatches[0].body.inputs.auftrag;
  await gap(async () => { assert.equal((await t.post({ op: 'claim', id })).body.code, 'closed'); });
  assert.equal(t.w.dispatches.length, 1, 'kein neuer Auftrag, also dieselbe Kennung');
  assert.equal((await t.alerts()).engineer[0].state, 'open');
  assert.equal((await t.post({ op: 'claim', id })).status, 200);
  await gap();
  assert.equal((await t.post({ op: 'claim', id })).body.code, 'already_claimed');
  assert.equal((await t.post({ op: 'diagnosis', id, text: DIAGNOSE })).status, 200);
  await gap();
  assert.equal((await t.alerts()).engineer[0].text, DIAGNOSE);
  assert.equal((await t.post({ op: 'claim', id })).body.code, 'already_claimed');
});

test('Rückweg: nur OpenCode, nur gültig signiert, nur Buchung und Diagnose', async () => {
  const t = world();
  t.w.errors = [errorRow('recTESTERR1', t.base.toISOString())];
  await t.watch();
  const id = t.w.dispatches[0].body.inputs.auftrag;
  const before = JSON.stringify(t.book.orders());
  const claim = { op: 'claim', id };
  assert.equal((await t.post(claim, { agent: 'bericht' })).status, 403);
  assert.equal((await t.post(claim, { agent: '' })).status, 403);
  assert.equal((await t.post(claim, { secret: HOOK_SECRET })).status, 401);
  assert.equal((await t.post(claim, { at: new Date(t.base.getTime() + 6 * MIN) })).status, 401);
  assert.equal((await t.post('kein json')).status, 400);
  assert.equal((await t.post('null')).status, 400);
  for (const bad of [{ op: 'sync', orders: [] }, { op: 'claim', id: '__proto__' }, { ...claim, text: DIAGNOSE }, { op: 'diagnosis', id, text: DIAGNOSE, run: 'x' }, { ...claim, level: 'info' }]) assert.equal((await t.post(bad)).status, 400);
  assert.equal((await t.post('x'.repeat(13_000))).status, 413);
  assert.equal((await t.post({ op: 'diagnosis', id, text: DIAGNOSE })).body.code, 'not_claimed');
  assert.equal((await t.post({ op: 'diagnosis', id, text: 'Bitte kontakt@example.com anschreiben, dort liegt es.' })).status, 422);
  assert.equal(JSON.stringify(t.book.orders()), before);

  // Über den ganzen Worker: Personen und andere Agenten kommen nicht durch, der Agent kommt nirgends sonst hin.
  const send = (path: string, token: string) => handle(new Request(`${ORIGIN}${path}`, { method: 'POST', body: '{}', headers: { 'Cf-Access-Jwt-Assertion': token } }), t.env, { keyResolver: keys.resolver });
  const agent = await keys.sign({ type: 'app', common_name: 'ooo111.access', sub: '' });
  assert.equal((await send('/api/engineer', person)).status, 403);
  assert.equal((await send('/api/engineer', agent)).status, 401);
  assert.equal((await send('/api/control', agent)).status, 403);
});

test('abgelehnte Diagnose zählt nicht als Antwort; gleichzeitige und wiederholte Diagnosen: nur die erste gilt', async () => {
  const t = world();
  t.w.errors = [errorRow('recTESTERR1', t.base.toISOString())];
  await t.watch();
  const id = t.w.dispatches[0].body.inputs.auftrag;
  const claims = await Promise.all([1, 2, 3].map(() => t.post({ op: 'claim', id })));
  assert.deepEqual(claims.map((c) => c.status).sort(), [200, 409, 409]);
  assert.equal((await t.post({ op: 'diagnosis', id, text: `${DIAGNOSE} https://example.com` })).body.code, 'link');
  t.later(65 * MIN);
  await t.watch();
  assert.equal(t.w.telegram.filter((m) => m.includes('OpenCode hat nicht geantwortet')).length, 1);

  const texts = [DIAGNOSE, `${DIAGNOSE} Zweite Fassung.`];
  const answers = await Promise.all(texts.map((text) => t.post({ op: 'diagnosis', id, text })));
  // Gleichzeitig gesendet: Welche zuerst ankommt, ist nicht festgelegt. Genau eine gilt, und sie bleibt stehen.
  assert.deepEqual(answers.map((x) => x.body.code ?? 'ok').sort(), ['already_answered', 'ok']);
  const winner = texts[answers.findIndex((x) => !x.body.code)];
  for (const text of texts) assert.equal((await t.post({ op: 'diagnosis', id, text })).body.code, 'already_answered');
  assert.equal((await t.alerts()).engineer[0].text, winner);
});

test('eine Diagnose mehr als 24 Stunden nach der Buchung wird nicht mehr angenommen', async () => {
  const t = world();
  t.w.errors = [errorRow('recTESTERR1', t.base.toISOString())];
  await t.watch();
  const id = t.w.dispatches[0].body.inputs.auftrag;
  await t.post({ op: 'claim', id });
  t.later(24 * 60 * MIN + MIN);
  assert.equal((await t.post({ op: 'diagnosis', id, text: DIAGNOSE })).body.code, 'expired');
});

test('Inhalt der Diagnose: keine Nummern, Mails, Schlüssel, Links; Codeverweise und Zeiten sind erlaubt', () => {
  const pad = (text: string) => `Ursache siehe hier im Text: ${text}`;
  for (const good of ['dashboard/src/watch.ts Zeile 504 bis 533', 'um 2026-12-29T09:00:00.000Z und am 2026-12-28', 'Version 1.19.6, Fassung 2026-07-28', 'actions/checkout@v7 und\nzweite Zeile', 'HTTP 502 nach 8000 ms (Zeilen 12, 340, 1200)',
    'am 29.12.2026 10:05 auf', 'Seit 01.12.2026 fehlt es', '29.12.2026, 10:05:30 Uhr in Zeile 1200', 'watch.ts:320-325 (518-530)', 'Zeilen 100-150 / 200–250', '2026-12-29 10:05 Zeilen 320-325', 'Paket @types/node.js und @app.route(x)', 'Frist 86400000 ms']) {
    assert.equal(diagnosisProblem(pad(good)), null, good);
  }
  const bad: [unknown, string][] = [
    [7, 'bad_text'], ['kurz', 'bad_length'], ['x'.repeat(2001), 'bad_length'], [pad('a\u202eb'), 'bad_text'], [pad('a\u0000b'), 'bad_text'], [pad('030\u20281234567'), 'bad_text'], [pad('a\u2029b'), 'bad_text'],
    [pad('https://example.com'), 'link'], [pad('www.example.com'), 'link'], [pad('test@example.com'), 'email'], [pad('test＠example.com'), 'email'],
    [pad('+49 30 1234567'), 'number'], [pad('030/1234567'), 'number'], [pad('(030) 123-45-67'), 'number'], [pad('４９３０１２３４５６７'), 'number'],
    [pad('030–123–4567'), 'number'], [pad('030·123·4567'), 'number'], [pad('+49-30-1234567'), 'number'], [pad('0176-1234 5678'), 'number'], [pad('176-1234 5678'), 'number'], [pad('29.12.2026 030 1234567'), 'number'],
    [pad('kontakt (at) example.com'), 'email'], [pad('kontakt @ example.com'), 'email'],
    [pad('sk-or-v1-TESTTEST'), 'key'], [pad('ghp_TESTTESTTEST'), 'key'], [pad('Bearer TESTTESTTEST'), 'key'], [pad('0123456789abcdef0123456789abcdef'), 'key'], [pad('Abcdefgh1234Abcdefgh1234X'), 'key'],
  ];
  for (const [text, code] of bad) assert.equal(diagnosisProblem(text), code, String(text));
});

test('Empfänger: falsche Signatur, Entwarnung und Störung bei GitHub', async () => {
  const calls: string[] = [];
  const github = (status: number) => (async (url: string) => { calls.push(url); return new Response(null, { status }); }) as unknown as typeof fetch;
  const env = { ENGINEER_WEBHOOK_SECRET: HOOK_SECRET, GITHUB_DISPATCH_TOKEN: 'TEST-GITHUB' };
  const send = async (body: unknown, o: { secret?: string; status?: number; env?: object } = {}) => {
    const raw = JSON.stringify(body);
    const signature = await signWebhookBody(o.secret ?? HOOK_SECRET, raw, Math.floor(Date.now() / 1000));
    return (await handleReceiver(new Request('https://hooks.test/', { method: 'POST', body: raw, headers: { 'X-StepSales-Signature': signature } }), o.env ?? env, github(o.status ?? 204))).status;
  };
  const fault = { id: 'wh-abc-def-f', kind: 'fault' };
  assert.equal(await send(fault, { secret: BACK_SECRET }), 401);
  assert.equal(await send(fault, { env: {} }), 503);
  assert.equal(await send({ id: 'wh-abc-def-r', kind: 'recovery' }), 202);
  assert.equal(await send({ ...fault, id: 'wh-abc\ndef-f' }), 400);
  assert.equal(await send(null), 400);
  // Zu groß in Bytes, ohne Längenangabe: abgelehnt, bevor alles gelesen ist.
  let pulled = 0;
  const endless = new ReadableStream({ pull(c) { pulled += 1; c.enqueue(new TextEncoder().encode('ä'.repeat(500))); if (pulled > 50) c.close(); } });
  assert.equal((await handleReceiver(new Request('https://hooks.test/', { method: 'POST', body: endless, duplex: 'half' } as RequestInit), env, github(204))).status, 413);
  assert.ok(pulled < 10);
  assert.equal(calls.length, 0);
  assert.deepEqual([await send(fault, { status: 200 }), await send(fault, { status: 403 })], [202, 502]);
  assert.equal(calls.length, 2);
  assert.ok(!printed.some((line) => line.includes('TEST-GITHUB')));
});

test('ausgeschaltet: Webhooks und Seite wie bisher, Rückweg 503', async () => {
  for (const over of [{ ENGINEER_DIAGNOSIS_SECRET: undefined }, { ENGINEER_DIAGNOSIS_SECRET: 'zu-kurz' }, { ENGINEER_LEDGER: undefined }]) {
    resetStateForTests();
    const t = world(over);
    t.w.errors = [errorRow('recTESTERR1', t.base.toISOString())];
    await t.watch();
    assert.equal(t.w.dispatches.length, 1);
    assert.deepEqual(t.book.orders(), {});
    assert.equal((await t.post({ op: 'claim', id: 'wh-a-1-f' })).status, 503);
    const page = await t.alerts();
    assert.equal('engineer' in page, false);
    assert.ok(page.watch);
    t.later(90 * MIN);
    await t.watch();
    assert.ok(!t.w.telegram.some((m) => m.includes('OpenCode')));
  }
  // Ein kaputtes Auftragsbuch hält weder die Zustellung noch die Seite auf.
  const broken = world({ ENGINEER_LEDGER: { idFromName: (n: string) => n, get: () => ({ fetch: async () => { throw new Error('weg'); } }) } });
  resetStateForTests();
  broken.w.errors = [errorRow('recTESTERR1', broken.base.toISOString())];
  await broken.watch();
  assert.equal(broken.w.dispatches.length, 1);
  assert.equal('engineer' in (await broken.alerts()), false);
});

test('Bindung und Migration stehen in wrangler.jsonc; der Empfänger hat keine zweite Adresse', () => {
  const read = (name: string) => readFileSync(new URL(`../${name}`, import.meta.url), 'utf8');
  assert.match(read('wrangler.jsonc'), /"name": "ENGINEER_LEDGER", "class_name": "EngineerLedger"/);
  assert.match(read('wrangler.jsonc'), /"new_sqlite_classes": \["EngineerLedger"\]/);
  assert.match(read('wrangler.engineer.jsonc'), /"workers_dev": false,\n {2}"preview_urls": false/);
});

test('Workers-Laufzeit: Hauptmodule exportieren nur Handler und Klassen, kein Aufruf nutzt redirect "error"', async () => {
  // workerd startet sonst nicht („Incorrect type for map entry“).
  for (const main of [await import('../src/index.ts'), await import('../src/engineer-receiver.ts')]) {
    for (const [name, value] of Object.entries(main)) assert.ok(typeof value === 'function' || typeof (value as { fetch?: unknown }).fetch === 'function', name);
  }
  // Vor compatibility_date 2026-12-22 lehnt workerd „error“ ab, bevor etwas hinausgeht (Cloudflare-Doku, Compatibility flags, geprüft 2026-12-29).
  const src = new URL('../src/', import.meta.url);
  for (const name of readdirSync(src).filter((n) => n.endsWith('.ts'))) assert.doesNotMatch(readFileSync(new URL(name, src), 'utf8'), /redirect: 'error'/, name);
});
