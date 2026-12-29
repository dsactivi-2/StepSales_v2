// n8n-Workflows schalten und Fehlerläufe wiederholen (#842). Alle Daten sind fiktiv; die Freigabeliste kommt nur hier aus dem Test.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { before, beforeEach, test } from 'node:test';
import vm from 'node:vm';

import { TABLES } from '../src/airtable.ts';
import { handle, resetStateForTests } from '../src/index.ts';
import { WorkflowLock } from '../src/workflow-lock.ts';
import { LOCKED_IDS, parseWorkflowAction, RELEASED_WORKFLOWS, type ReleasedWorkflow } from '../src/workflows.ts';
import { makeEnv, makeKeys, type Keys } from './helpers.ts';

await import('../public/i18n.js');
const I18N = (globalThis as any).STEPSALES_I18N as Record<string, Record<string, string>>;

const NOW = new Date('2026-12-10T10:00:00.000Z');
const ORIGIN = 'https://dashboard.example.com';
const LIST: ReleasedWorkflow[] = [
  { id: 'wfBOTH', name: 'StepSales – TEST Beides', switchable: true, retryable: true },
  { id: 'wfSWITCH', name: 'StepSales – TEST Nur schalten', switchable: true },
  { id: 'wfOTHER', name: 'Fremd – TEST', switchable: true, retryable: true },
];

let keys: Keys;
let token: string;
before(async () => {
  keys = await makeKeys();
  token = await keys.sign();
});
beforeEach(() => resetStateForTests());

interface Options {
  list?: ReleasedWorkflow[];
  env?: Record<string, unknown>;
  failLog?: number;
  /** Antwort von n8n auf POST; 'lost': Netzfehler ohne Wirkung, 'arrived': Netzfehler, aber ausgeführt. */
  post?: number | 'lost' | 'arrived';
  /** Nach dem ersten POST sind die Listen nicht mehr lesbar. */
  blindAfterPost?: boolean;
  failPut?: boolean;
}

/** n8n und Airtable als Ersatz, dazu das echte Durable Object mit einem Speicher, der einen Neustart übersteht. */
function world(options: Options = {}) {
  const run = (id: string, over: Record<string, unknown> = {}) =>
    ({ id, workflowId: 'wfBOTH', status: 'error', mode: 'trigger', retryOf: null, retrySuccessId: null, startedAt: '2026-12-10T09:00:00.000Z', stoppedAt: '2026-12-10T09:00:05.000Z', ...over });
  const workflows = [
    { id: 'wfBOTH', name: 'StepSales – TEST Beides', active: true, versionId: 'v1' },
    { id: 'wfSWITCH', name: 'StepSales – TEST Nur schalten', active: false, versionId: 'v7' },
    { id: 'wfFREE', name: 'StepSales – TEST Nicht in der Liste', active: true, versionId: 'v1' },
    { id: 'wfOTHER', name: 'Fremd – TEST', active: true, versionId: 'v1' },
    { id: LOCKED_IDS[0]!, name: 'StepSales – Fehler-Stopp', active: true, versionId: 'v1' },
    { id: 'wfPAYNEW', name: 'StepSales – Zahlung', active: true, versionId: 'v1' },
    { id: 'wfDELNEW', name: 'StepSales – Löschfrist Leads', active: true, versionId: 'v1' },
  ];
  const runs: any[] = [run('100')];
  const calls: { kind: 'read' | 'log' | 'post'; path: string; key: string | null; body: any }[] = [];
  const posts = () => calls.filter((c) => c.kind === 'post');
  const logs = () => calls.filter((c) => c.kind === 'log').map((c) => (c.body.records?.[0]?.fields ?? c.body.fields) as Record<string, any>);
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    await new Promise((resolve) => { setTimeout(resolve, 2); });
    const url = new URL(String(input));
    const key = new Headers(init?.headers).get('X-N8N-API-KEY');
    const body = init?.body ? JSON.parse(String(init.body)) : null;
    if (url.origin === 'https://airtable.test') {
      assert.ok(url.pathname.endsWith(`/${TABLES.errors}`), 'nur das Fehler-Log');
      calls.push({ kind: 'log', path: url.pathname, key, body });
      return options.failLog ? new Response('{}', { status: options.failLog }) : Response.json({ records: [{ id: 'recLOG' }] });
    }
    const path = url.pathname.replace('/api/v1/', '');
    if (init?.method !== 'POST') {
      calls.push({ kind: 'read', path, key, body });
      if (options.blindAfterPost && posts().length) return new Response('{}', { status: 500 });
      if (path === 'workflows') return Response.json({ data: structuredClone(workflows) });
      assert.equal(path, 'executions');
      const status = url.searchParams.get('status');
      const id = url.searchParams.get('workflowId');
      return Response.json({ data: runs.filter((e) => (status ? e.status === status : e.status !== 'running') && (!id || e.workflowId === id)) });
    }
    calls.push({ kind: 'post', path, key, body });
    if (options.post === 'lost') throw new Error('timeout');
    if (typeof options.post === 'number') return new Response('{}', { status: options.post });
    const [, kind, id, action] = /^(workflows|executions)\/([^/]+)\/(activate|deactivate|retry)$/.exec(path) ?? [];
    assert.ok(kind, path);
    if (action === 'retry') runs.unshift(run(String(200 + runs.length), { mode: 'retry', retryOf: id, status: options.post === 'arrived' ? 'running' : 'success' }));
    else workflows.find((w) => w.id === id)!.active = action === 'activate';
    if (options.post === 'arrived') throw new Error('timeout');
    return Response.json({ id });
  }) as typeof fetch;

  const store = new Map<string, unknown>();
  const storage = {
    get: async (key: string) => store.get(key),
    put: async (key: string, value: unknown) => { if (options.failPut) throw new Error('storage'); store.set(key, value); },
    delete: async (key: string) => store.delete(key),
  };
  let objects = new Map<string, WorkflowLock>();
  const list = options.list ?? LIST;
  const { env } = makeEnv({
    N8N_API_URL: 'https://n8n.test', N8N_API_KEY: 'test-lesen', N8N_WRITE_API_KEY: 'test-schreiben', N8N_NAME_PREFIX: 'StepSales', AIRTABLE_WRITE_TOKEN: 'test-write-kein-echter',
    WORKFLOW_LOCK: {
      idFromName: (name: string) => name,
      get: (id: unknown) => ({
        fetch: async (input: string, init?: RequestInit) => {
          const name = String(id);
          if (!objects.has(name)) objects.set(name, new WorkflowLock({ storage }, env, list));
          return objects.get(name)!.fetch(new Request(input, init));
        },
      }),
    },
    ...options.env,
  });
  const deps = { now: () => NOW, fetchImpl, sleep: async () => {}, keyResolver: keys.resolver, releasedWorkflows: list };
  /** Das Durable Object nutzt das globale fetch, wie bei Cloudflare. */
  const withFetch = async <T>(job: () => Promise<T>): Promise<T> => {
    const original = globalThis.fetch;
    globalThis.fetch = fetchImpl;
    try { return await job(); } finally { globalThis.fetch = original; }
  };
  const request = (path: string, init: RequestInit = {}) => handle(new Request(`${ORIGIN}${path}`, {
    ...init, headers: { 'Cf-Access-Jwt-Assertion': token, Origin: ORIGIN, 'Content-Type': 'application/json', ...(init.headers as Record<string, string>) },
  }), env, deps);
  const send = async (body: unknown, headers: Record<string, string> = {}) => {
    const response = await request('/api/control', { method: 'POST', body: JSON.stringify(body), headers });
    return { status: response.status, body: await response.json() as any };
  };
  return {
    calls, posts, logs, workflows, runs, run, request, withFetch,
    order: () => calls.map((c) => c.kind).join(','),
    post: (body: unknown, headers?: Record<string, string>) => withFetch(() => send(body, headers)),
    postAll: (bodies: unknown[]) => withFetch(() => Promise.all(bodies.map((body) => send(body)))),
    live: async () => (await (await request('/api/live')).json() as any).n8n.data,
    restart: () => { objects = new Map(); },
  };
}

const toggle = (id: string, value: boolean, seen: { active: boolean; version: string }) => ({ action: 'workflow_toggle', id, value, seen, confirm: true });
const retry = (run = '100', id = 'wfBOTH') => ({ action: 'workflow_retry', id, run, confirm: true });
const OFF = toggle('wfBOTH', false, { active: true, version: 'v1' });
const ON = toggle('wfSWITCH', true, { active: false, version: 'v7' });

test('die Liste im Code ist leer: alles abgelehnt, kein einziger Aufruf nach außen', async () => {
  assert.deepEqual(RELEASED_WORKFLOWS, []);
  const w = world({ list: [...RELEASED_WORKFLOWS] });
  for (const body of [OFF, ON, retry()]) {
    const result = await w.post(body);
    assert.deepEqual([result.status, result.body.code], [403, 'workflow_not_allowed']);
  }
  assert.equal(w.calls.length, 0);
});

test('außerhalb der Liste, nicht schaltbar oder nicht wiederholbar: 403 ohne Eintrag und ohne Änderung', async () => {
  const w = world({ list: [...LIST, { id: 'wfFREE', name: 'StepSales – TEST Nicht in der Liste' }] });
  for (const body of [toggle('wfUNKNOWN', false, { active: true, version: 'v1' }), toggle('wfFREE', false, { active: true, version: 'v1' }), retry('100', 'wfSWITCH')]) {
    assert.deepEqual([(await w.post(body)).status, w.calls.length], [403, 0]);
  }
  // Steht in der Liste, heißt aber nicht StepSales…: erst nach dem Lesen erkennbar, dann ebenfalls abgelehnt.
  assert.deepEqual((await w.post(toggle('wfOTHER', false, { active: true, version: 'v1' }))).body.code, 'workflow_not_allowed');
  assert.deepEqual([w.posts().length, w.logs().length], [0, 0]);
});

test('Fehler-Stopp, Zahlung und Löschfrist Leads bleiben gesperrt, auch wenn sie in der Liste stehen', async () => {
  const seen = { active: true, version: 'v1' };
  const all = { switchable: true, retryable: true };
  const w = world({ list: [
    ...LOCKED_IDS.map((id) => ({ id, name: 'StepSales – TEST anderer Name', ...all })),
    { id: 'wfPAYNEW', name: 'StepSales – Zahlung', ...all },
    { id: 'wfDELNEW', name: 'StepSales – Lo\u0308schfrist Leads', ...all }, // ö als zwei Zeichen
  ] });
  for (const id of [...LOCKED_IDS, 'wfPAYNEW', 'wfDELNEW']) for (const body of [toggle(id, false, seen), retry('100', id)]) {
    assert.deepEqual([(await w.post(body)).body.code, w.calls.length], ['workflow_locked', 0], id);
  }
  // Unter falschem Namen eingetragen: Dann zählt der Name in n8n.
  const wrong = world({ list: [{ id: 'wfPAYNEW', name: 'StepSales – TEST harmlos', ...all }] });
  assert.equal((await wrong.post(toggle('wfPAYNEW', false, seen))).body.code, 'workflow_locked');
  assert.equal(wrong.posts().length, 0);
  assert.ok((await w.live()).workflows.every((one: any) => !one.switchable && !one.retryable));
});

test('Eingaben: Rückfrage, Kennungen und gesehener Stand sind Pflicht', async () => {
  assert.equal(parseWorkflowAction({ ...OFF, confirm: undefined }), 'confirm_missing');
  assert.equal(parseWorkflowAction({ ...OFF, id: '../x' }), 'bad_id');
  assert.equal(parseWorkflowAction({ ...OFF, value: 'false' }), 'bad_value');
  assert.equal(parseWorkflowAction({ ...OFF, seen: { active: true } }), 'bad_seen');
  for (const run of [100, '1/2', '', '0', undefined]) assert.equal(parseWorkflowAction({ ...retry(), run }), 'bad_run');
  const w = world();
  assert.equal((await w.post({ ...OFF, confirm: false })).status, 400);
  assert.equal((await w.post(OFF, { Origin: 'https://fremd.example.com' })).status, 403);
  assert.equal(w.calls.length, 0);
});

test('ohne eigenen Schreib-Schlüssel, Schreib-Token, Lese-Schlüssel, Präfix oder Sperre: 503, nichts passiert', async () => {
  for (const name of ['N8N_WRITE_API_KEY', 'AIRTABLE_WRITE_TOKEN', 'N8N_API_KEY', 'N8N_NAME_PREFIX', 'WORKFLOW_LOCK']) {
    const w = world({ env: { [name]: undefined } });
    for (const body of [OFF, retry()]) assert.deepEqual([(await w.post(body)).status, w.calls.length], [503, 0], name);
  }
});

test('Ausschalten und Einschalten: erst lesen, dann Eintrag, dann Änderung, dann nachlesen', async () => {
  const w = world();
  const off = await w.post(OFF);
  assert.deepEqual([off.status, off.body.changed, off.body.logged, w.order()], [200, true, true, 'read,log,post,read']);
  assert.equal(w.posts()[0]!.path, 'workflows/wfBOTH/deactivate');
  const meldung = JSON.parse(w.logs()[0]!.Meldung);
  assert.deepEqual([meldung.was, meldung.alt, meldung.neu], ['n8n:wfBOTH', true, false]);
  assert.ok(meldung.wer.includes('@'));
  assert.equal((await w.post(ON)).status, 200);
  // Eingeschaltet wird genau die Fassung, die die Person gesehen hat.
  assert.deepEqual([w.posts()[1]!.path, w.posts()[1]!.body], ['workflows/wfSWITCH/activate', { versionId: 'v7' }]);
  // Der Lese-Schlüssel schreibt nie, der Schreib-Schlüssel liest nie.
  for (const call of w.calls) assert.equal(call.key, { read: 'test-lesen', post: 'test-schreiben', log: null }[call.kind]);
});

test('veralteter Stand, neue Fassung oder anderer Name: 409 ohne Eintrag; schon erreicht: unverändert', async () => {
  const w = world();
  assert.deepEqual((await w.post(toggle('wfBOTH', true, { active: false, version: 'v1' }))).body.code, 'conflict');
  assert.deepEqual((await w.post(toggle('wfBOTH', false, { active: true, version: 'v0' }))).body.code, 'conflict');
  assert.equal((await w.post(toggle('wfBOTH', true, { active: true, version: 'v1' }))).body.changed, false);
  w.workflows[0]!.name = 'StepSales – TEST umbenannt';
  const renamed = await w.post(OFF);
  assert.deepEqual([renamed.status, renamed.body.code], [409, 'workflow_renamed']);
  assert.deepEqual([w.posts().length, w.logs().length], [0, 0]);
});

test('zwei Personen schalten gleichzeitig: eine Änderung, die andere bekommt conflict', async () => {
  const w = world();
  const results = await w.postAll([OFF, OFF]);
  assert.deepEqual([results.map((r) => r.status).sort(), w.posts().length], [[200, 409], 1]);
});

test('Protokoll scheitert: nichts wird geändert', async () => {
  for (const body of [OFF, retry()]) {
    const w = world({ failLog: 500 });
    const result = await w.post(body);
    assert.deepEqual([result.status, result.body.code, w.posts().length], [502, 'log_failed_not_changed', 0]);
  }
});

test('n8n lehnt ab: zweiter Eintrag „nicht ausgeführt“ und klarer Code', async () => {
  for (const [status, code] of [[401, 'n8n_auth'], [403, 'n8n_auth'], [404, 'n8n_rejected'], [409, 'n8n_rejected'], [429, 'n8n_rate_limit']] as const) {
    for (const body of [OFF, retry()]) {
      const w = world({ post: status });
      assert.equal((await w.post(body)).body.code, code);
      assert.match(w.logs()[1]!.Kurztext, /nicht ausgeführt/);
    }
  }
});

test('Schalten mit unklarem Ausgang: nachlesen entscheidet, sonst change_unclear', async () => {
  // Antwort verloren, Änderung angekommen: Der gelesene Stand belegt sie.
  assert.equal((await world({ post: 'arrived' }).post(ON)).status, 200);
  for (const options of [{ post: 'lost' }, { post: 500 }, { post: 302 }, { post: 'arrived', blindAfterPost: true }, { blindAfterPost: true }] as Options[]) {
    const w = world(options);
    const result = await w.post(ON);
    assert.deepEqual([result.status, result.body.code], [502, 'change_unclear'], JSON.stringify(options));
    assert.match(w.logs()[1]!.Kurztext, /Ausführung unklar/);
    assert.equal(JSON.parse(w.logs()[1]!.Meldung).ausgefuehrt, null);
  }
});

test('Wiederholen: Eintrag vor dem Aufruf, genau ein Lauf, danach dauerhaft gesperrt', async () => {
  const w = world();
  const first = await w.post(retry());
  assert.deepEqual([first.status, first.body.changed, w.posts().length, w.posts()[0]!.path], [200, true, 1, 'executions/100/retry']);
  assert.ok(w.calls.findIndex((c) => c.kind === 'log') < w.calls.findIndex((c) => c.kind === 'post'));
  w.restart();
  w.runs.splice(0, 1); // n8n hat die Wiederholung schon aufgeräumt: Der Vermerk gilt trotzdem.
  assert.deepEqual([(await w.post(retry())).body.code, w.posts().length], ['already_retried', 1]);
});

test('Doppelklick und zwei Personen gleichzeitig: ein Lauf, die anderen bekommen 409', async () => {
  const w = world();
  const results = await w.postAll([retry(), retry(), retry()]);
  assert.deepEqual([results.map((r) => r.status).sort(), w.posts().length, w.logs().length], [[200, 409, 409], 1, 1]);
});

test('Antwort beim Wiederholen verloren: nie ein zweiter Aufruf, auch nicht nach einem Neustart', async () => {
  for (const [options, status] of [[{ post: 'arrived' }, 200], [{ post: 'lost' }, 502], [{ post: 504 }, 502], [{ post: 'arrived', blindAfterPost: true }, 502]] as [Options, number][]) {
    const w = world(options);
    const result = await w.post(retry());
    assert.equal(result.status, status);
    if (status === 502) assert.equal(result.body.code, 'change_unclear');
    w.restart();
    options.blindAfterPost = false;
    assert.deepEqual([(await w.post(retry())).body.code, w.posts().length], ['already_retried', 1], JSON.stringify(options));
  }
});

test('n8n lehnt die Wiederholung sicher ab: Der Vermerk wird gelöst, ein neuer Versuch ist möglich', async () => {
  const options: Options = { post: 403 };
  const w = world(options);
  assert.equal((await w.post(retry())).body.code, 'n8n_auth');
  options.post = undefined;
  assert.equal((await w.post(retry())).status, 200);
});

test('kann der Vermerk nicht gespeichert werden, wird nicht wiederholt', async () => {
  const w = world({ failPut: true });
  assert.deepEqual([(await w.post(retry())).body.code, w.posts().length], ['lock_failed', 0]);
});

test('nur ein fehlgeschlagener, frischer, ursprünglicher Lauf genau dieses Workflows', async () => {
  for (const over of [
    { status: 'crashed' }, { status: 'success' }, { status: 'running' }, { status: 'waiting' }, { status: 'canceled' }, { mode: 'manual' }, { mode: 'retry' }, { retryOf: '90' },
    { startedAt: '2026-12-09T09:00:00.000Z' }, { startedAt: null, stoppedAt: null }, { workflowId: 'wfFREE' },
  ]) {
    const w = world();
    w.runs[0] = w.run('100', over);
    assert.deepEqual([(await w.post(retry())).body.code, w.posts().length, w.logs().length], ['run_not_retryable', 0, 0], JSON.stringify(over));
  }
  // Schon in n8n selbst wiederholt: erfolgreich, gescheitert oder gerade laufend.
  for (const change of [(w: any) => { w.runs[0].retrySuccessId = '101'; }, ...['error', 'running'].map((status) => (w: any) => w.runs.unshift(w.run('101', { mode: 'retry', retryOf: '100', status })))]) {
    const w = world();
    change(w);
    assert.deepEqual([(await w.post(retry())).body.code, w.posts().length], ['already_retried', 0]);
  }
  assert.equal((await world().post(retry('999'))).body.code, 'run_not_retryable');
});

test('seitdem wieder gelaufen: 409 newer_run ohne Eintrag; ältere Läufe stören nicht', async () => {
  for (const status of ['success', 'error', 'crashed', 'waiting', 'running']) {
    const w = world();
    w.runs.unshift(w.run('110', { status, startedAt: '2026-12-10T09:10:00.000Z' }));
    assert.deepEqual([(await w.post(retry())).body.code, w.posts().length, w.logs().length], ['newer_run', 0, 0], status);
  }
  const w = world();
  w.runs.push(w.run('90', { status: 'success', startedAt: '2026-12-10T08:50:00.000Z' }));
  assert.equal((await w.post(retry())).status, 200);
});

test('/api/live bietet weder einen Absturz noch einen Fehlerlauf vor einem späteren Lauf an', async () => {
  const offered = async (change: (w: ReturnType<typeof world>) => void) => {
    resetStateForTests();
    const w = world();
    change(w);
    return (await w.live()).workflows.find((one: any) => one.id === 'wfBOTH').retryRun;
  };
  assert.equal(await offered(() => {}), '100');
  assert.equal(await offered((w) => { w.runs[0].status = 'crashed'; }), null);
  assert.equal(await offered((w) => { w.runs.unshift(w.run('110', { status: 'success', startedAt: '2026-12-10T09:10:00.000Z' })); }), null);
});

test('/api/live nennt nur Freigegebenes als schaltbar und wiederholbar; Aufrufe bleiben unter 50', async () => {
  const w = world();
  const data = await w.live();
  const flags = Object.fromEntries(data.workflows.map((one: any) => [one.id, [one.switchable, one.retryable, one.retryRun]]));
  assert.deepEqual([flags.wfBOTH, flags.wfSWITCH, flags.wfFREE], [[true, true, '100'], [true, false, null], [false, false, null]]);
  assert.deepEqual(data.control, { released: 2, writable: true });
  assert.ok(!('wfOTHER' in flags));
  // Nach einer Aktion ist der Zwischenspeicher leer, und der wiederholte Lauf wird nicht noch einmal angeboten.
  await w.post(retry());
  assert.equal((await w.live()).workflows.find((one: any) => one.id === 'wfBOTH').retryRun, null);
  assert.ok(w.calls.length < 50);
  resetStateForTests();
  assert.deepEqual((await world({ list: [], env: { N8N_WRITE_API_KEY: undefined } }).live()).control, { released: 0, writable: false });
});

// --- Oberfläche -------------------------------------------------------------

/** Führt nur die Teile von app.js aus, die die n8n-Karte braucht; `data` ist die echte Antwort von /api/live. */
function card(data: any) {
  const js = readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
  const part = js.slice(js.indexOf('// --- Systeme live (Stufe 2)'), js.indexOf('async function loadLive() {'));
  let drawn: any[] = [];
  const all = (nodes: any[]): any[] => nodes.filter(Boolean).flatMap((n) => [n, ...all(n.children ?? [])]);
  const sent: any[] = [];
  const asked: string[] = [];
  const context: any = vm.createContext({
    state: {} as any, sent, answer: { key: 'control.done' }, agree: true, loadLive: async () => { context.draw(context.state.live); }, $: (id: string) => all(drawn).find((n) => n.id === id) ?? null,
    fill: (_id: string, nodes: any[]) => { drawn = nodes; }, badge: () => null, int: new Intl.NumberFormat('de'), dateTime: String, document: { createTextNode: (text: string) => ({ text }) },
    t: (key: string, params: Record<string, string> = {}) => { assert.ok(key in I18N.de!, key); return I18N.de![key]!.replace(/\{(\w+)\}/g, (_, name) => String(params[name])); },
    el: (tag: string, props: any, children: any = []) => ({
      tag, ...props, children: [children].flat(), append(...more: any[]) { this.children.push(...more); }, focus() { context.focused = this; },
      addEventListener(_type: string, job: () => unknown) { this.click = job; },
    }),
    window: { confirm: (question: string) => { asked.push(question); return context.agree; } },
    postControl: async (body: unknown) => { sent.push(JSON.parse(JSON.stringify(body))); return context.answer; },
  });
  vm.runInContext(`${part}\nthis.buttons = workflowButtons; this.notes = workflowNotes; this.draw = renderLive;`, context);
  const buttons = () => data.workflows.flatMap((w: any) => [...context.buttons(w, data.control)]) as any[];
  return { context, sent, asked, buttons, notes: () => [...context.notes(data.control)].map((n: any) => n.text).join(' ') };
}

test('Oberfläche: leere Liste zeigt keinen Knopf und sagt, dass noch nichts freigegeben ist', async () => {
  const empty = card(await world({ list: [] }).live());
  assert.deepEqual([empty.buttons().length, empty.notes().includes('Noch ist kein Workflow')], [0, true]);
  resetStateForTests();
  const locked = card(await world({ env: { N8N_WRITE_API_KEY: undefined } }).live());
  assert.deepEqual([locked.buttons().length, locked.notes().includes('nicht eingerichtet')], [0, true]);
});

test('Oberfläche: Knöpfe nur für Freigegebenes, mit Rückfrage, ohne Doppelklick; Antwort passt zum Worker', async () => {
  const w = world();
  const ui = card(await w.live());
  const [off, again, on] = ui.buttons();
  assert.deepEqual(ui.buttons().map((b) => b.text), [I18N.de!['control.turnOff'], I18N.de!['n8n.retry'], I18N.de!['control.turnOn']]);
  ui.context.agree = false;
  await again.click();
  assert.deepEqual([ui.sent.length, ui.asked.length], [0, 1]);
  ui.context.agree = true;
  await Promise.all([again.click(), again.click()]);
  assert.equal(ui.sent.length, 1);
  assert.match(ui.notes(), /wiederholt und protokolliert/);
  await off.click();
  await on.click();
  for (const body of ui.sent) assert.equal((await w.post({ ...body, confirm: true })).status, 200, body.action);
  // Verlorene Antwort: ehrlich unklar statt „fehlgeschlagen“.
  ui.context.answer = { key: 'control.failed', params: { code: 'network' } };
  await off.click();
  assert.match(ui.notes(), /Ausgang unklar/);
});

test('Oberfläche: Die Meldung steht auch da und bekommt den Fokus, wenn n8n danach nicht lesbar ist', async () => {
  const live = { n8n: { code: 'ok', status: 200, data: await world().live() } };
  for (const after of [live, { n8n: { code: 'unreachable', status: 0, data: null } }, null]) {
    const ui = card(live.n8n.data);
    ui.context.state.live = live;
    ui.context.answer = { key: 'control.failed', params: { code: 'change_unclear' } };
    ui.context.postControl = async () => { ui.context.state.live = after; return ui.context.answer; };
    await ui.buttons()[0].click();
    assert.equal(ui.context.focused?.id, 'n8n-status');
    assert.match(ui.context.focused.text, /Ausgang unklar/);
  }
});

test('Rückfragen nennen in jeder Sprache den veröffentlichten Entwurf und die alten Daten', () => {
  for (const [lang, draft, old] of [['de', /Entwurf/, /Daten von damals/], ['en', /draft/, /data from back then/], ['bs', /nacrt/, /tadašnji podaci/]] as const) {
    assert.match(I18N[lang]!['n8n.confirmOn']!, draft);
    assert.match(I18N[lang]!['n8n.confirmRetry']!, old);
  }
});

test('jeder eigene Fehlertext der Karte existiert in allen Sprachen; Bindung und Migration stehen in wrangler.jsonc', () => {
  const js = readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
  const codes = /const WORKFLOW_FAILS = \[([^\]]+)\]/.exec(js)![1]!.match(/[a-z0-9_]+/g)!;
  for (const code of codes) for (const lang of ['de', 'en', 'bs']) assert.ok(`n8n.fail.${code}` in I18N[lang]!, `${lang}:${code}`);
  const config = readFileSync(new URL('../wrangler.jsonc', import.meta.url), 'utf8');
  assert.match(config, /"name": "WORKFLOW_LOCK", "class_name": "WorkflowLock"/);
  assert.match(config, /"new_sqlite_classes": \["WorkflowLock"\]/);
});
