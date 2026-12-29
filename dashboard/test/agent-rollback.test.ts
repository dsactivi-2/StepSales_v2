// LiveKit-Agent auf die vorige Version zurücksetzen (#843, ADR-0047). Alle Antworten sind nachgestellt und fiktiv.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { before, beforeEach, test } from 'node:test';
import vm from 'node:vm';

import { decodeJwt } from 'jose';

import { parseAgentRollback, ROLLBACK_AGENTS } from '../src/agent-rollback.ts';
import { TABLES } from '../src/airtable.ts';
import { handle, resetStateForTests } from '../src/index.ts';
import { WorkflowLock } from '../src/workflow-lock.ts';
import { makeEnv, makeKeys, type Keys } from './helpers.ts';

await import('../public/i18n.js');
const I18N = (globalThis as any).STEPSALES_I18N as Record<string, Record<string, string>>;

const NOW = new Date('2026-12-10T10:00:00.000Z');
const ORIGIN = 'https://dashboard.example.com';
const { id: ID, name: NAME } = ROLLBACK_AGENTS[0]!;
// Erfundene Werte, zur Laufzeit gebaut: kein Schlüssel im Quelltext.
const fake = (name: string) => [name, 'nur', 'fuer', 'tests'].join('-').repeat(3);
const NEVER = '0001-01-01T00:00:00Z';

let keys: Keys;
let token: string;
before(async () => { keys = await makeKeys(); token = await keys.sign(); });
beforeEach(() => resetStateForTests());

const version = (v: string, day: number, over: Record<string, unknown> = {}) => ({
  version: v, current: false, status: 'Available', created_at: `2026-12-0${day}T08:00:00Z`, deployed_at: `2026-12-0${day}T08:05:00Z`, attributes: { git_commit: `${day}abcdef0123456789` }, ...over,
});

interface Options {
  env?: Record<string, unknown>;
  versions?: any[];
  deployments?: any[];
  agentName?: string;
  /** Antwort auf ListRooms; eine Zahl ist ein HTTP-Fehler. */
  rooms?: unknown;
  readFails?: boolean;
  failLog?: number | 'timeout';
  failPut?: boolean;
  /** 'lost': Netzfehler ohne Wirkung, 'arrived': Netzfehler, aber ausgeführt, 'slow': angenommen, current springt noch nicht um. */
  rollback?: number | 'lost' | 'arrived' | 'refused' | 'slow';
}

/** LiveKit und Airtable als Ersatz, dazu das echte Durable Object mit einem Speicher, der einen Neustart übersteht. */
function world(options: Options = {}) {
  const versions: any[] = options.versions ?? [version('v1', 1), version('v3', 3, { current: true }), version('v2', 2)];
  const calls: { kind: 'read' | 'log' | 'rollback'; url: string; issuer: unknown; body: any; redirect?: string }[] = [];
  const current = () => versions.find((v) => v.current)?.version;
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    await new Promise((resolve) => { setTimeout(resolve, 2); });
    const url = String(input);
    const body = init?.body ? JSON.parse(String(init.body)) : null;
    if (url.startsWith('https://airtable.test/')) {
      assert.ok(url.endsWith(`/${TABLES.errors}`), 'nur das Fehler-Log');
      calls.push({ kind: 'log', url, issuer: null, body });
      if (options.failLog === 'timeout') throw new Error('timeout');
      return options.failLog ? new Response('{}', { status: options.failLog }) : Response.json({ records: [{ id: 'recLOG' }] });
    }
    const issuer = decodeJwt(new Headers(init?.headers).get('Authorization')!.replace('Bearer ', '')).iss;
    const method = url.split('/').pop();
    calls.push({ kind: method === 'RollbackAgent' ? 'rollback' : 'read', url, issuer, body, redirect: init?.redirect });
    if (method === 'ListRooms') return typeof options.rooms === 'number' ? new Response('{}', { status: options.rooms }) : Response.json(options.rooms ?? {});
    assert.ok(url.startsWith('https://agents.livekit.cloud/twirp/livekit.CloudAgent/'), url);
    if (method === 'RollbackAgent') {
      if (typeof options.rollback === 'number') return new Response('{}', { status: options.rollback });
      if (options.rollback === 'lost') throw new Error('timeout');
      if (options.rollback === 'refused') return Response.json({ success: false, message: 'TEST' });
      if (options.rollback !== 'slow') for (const v of versions) v.current = v.version === body.version;
      if (options.rollback === 'arrived') throw new Error('timeout');
      return Response.json({ success: true });
    }
    if (options.readFails) return new Response('{}', { status: 500 });
    if (method === 'ListAgentVersions') return Response.json({ versions: structuredClone(versions) });
    assert.equal(method, 'ListAgents');
    return Response.json({ agents: [{
      agent_id: ID, agent_name: options.agentName ?? NAME, version: current(), deployed_at: '2026-12-03T08:05:00Z',
      agent_deployments: options.deployments ?? [{ deployment: 'production', version: current(), status: 'Running' }],
    }] });
  }) as typeof fetch;

  const store = new Map<string, unknown>();
  const storage = {
    get: async (key: string) => store.get(key),
    put: async (key: string, value: unknown) => { if (options.failPut) throw new Error('storage'); store.set(key, value); },
    delete: async (key: string) => store.delete(key),
  };
  let objects = new Map<string, WorkflowLock>();
  const clock = { now: NOW };
  const { env } = makeEnv({
    LIVEKIT_URL: 'wss://lk.test', LIVEKIT_API_KEY: 'APILESEN', LIVEKIT_API_SECRET: fake('lesen'),
    LIVEKIT_ROLLBACK_API_KEY: 'APISCHREIBEN', LIVEKIT_ROLLBACK_API_SECRET: fake('schreiben'), AIRTABLE_WRITE_TOKEN: 'test-write-kein-echter',
    WORKFLOW_LOCK: {
      idFromName: (name: string) => name,
      get: (id: unknown) => ({
        fetch: async (input: string, init?: RequestInit) => {
          const name = String(id);
          if (!objects.has(name)) objects.set(name, new WorkflowLock({ storage }, env));
          return objects.get(name)!.fetch(new Request(input, init));
        },
      }),
    },
    ...options.env,
  });
  /** Das Durable Object nutzt das globale fetch, wie bei Cloudflare. */
  const withFetch = async <T>(job: () => Promise<T>): Promise<T> => {
    const original = globalThis.fetch;
    globalThis.fetch = fetchImpl;
    try { return await job(); } finally { globalThis.fetch = original; }
  };
  const request = async (path: string, init: RequestInit = {}) => {
    const response = await handle(new Request(`${ORIGIN}${path}`, {
      ...init, headers: { 'Cf-Access-Jwt-Assertion': token, Origin: ORIGIN, 'Content-Type': 'application/json', ...(init.headers as Record<string, string>) },
    }), env, { now: () => clock.now, fetchImpl, sleep: async () => {}, keyResolver: keys.resolver });
    return { status: response.status, body: await response.json() as any };
  };
  const send = (body: unknown, headers: Record<string, string> = {}) => request('/api/control', { method: 'POST', body: JSON.stringify(body), headers });
  return {
    calls, current, clock, versions, request,
    kinds: () => calls.map((c) => c.kind),
    rollbacks: () => calls.filter((c) => c.kind === 'rollback'),
    logs: () => calls.filter((c) => c.kind === 'log').map((c) => (c.body.records?.[0]?.fields ?? c.body.fields) as Record<string, any>),
    preview: (id = ID) => request(`/api/agent-rollback?id=${id}`),
    post: (body: unknown, headers?: Record<string, string>) => withFetch(() => send(body, headers)),
    postAll: (bodies: unknown[]) => withFetch(() => Promise.all(bodies.map((body) => send(body)))),
    restart: () => { objects = new Map(); },
  };
}

const back = (over: Record<string, unknown> = {}) => ({ action: 'agent_rollback', id: ID, seen: { current: 'v3', previous: 'v2' }, confirm: true, ...over });
const result = async (answer: Promise<{ status: number; body: any }>) => { const { status, body } = await answer; return [status, body.code ?? 'ok']; };

test('die feste Liste entspricht den Agent-IDs in agent/livekit*.toml', () => {
  const ids = [readFileSync(new URL('../../agent/livekit.toml', import.meta.url), 'utf8'), readFileSync(new URL('../../agent/livekit.inbound.toml', import.meta.url), 'utf8')]
    .map((toml) => /^\s*id\s*=\s*"([^"]+)"/m.exec(toml)![1]);
  assert.deepEqual(ROLLBACK_AGENTS.map((a) => a.id), ids);
});

test('ohne eigenes Zugangspaar, mit den Lese-Schlüsseln als Paar oder ohne Protokoll/Sperre: 503, kein Aufruf, kein Knopf', async () => {
  for (const env of [
    { LIVEKIT_ROLLBACK_API_KEY: undefined }, { LIVEKIT_ROLLBACK_API_SECRET: undefined },
    { LIVEKIT_ROLLBACK_API_KEY: 'APILESEN' }, { LIVEKIT_ROLLBACK_API_SECRET: fake('lesen') },
    { AIRTABLE_WRITE_TOKEN: undefined }, { WORKFLOW_LOCK: undefined }, { LIVEKIT_API_KEY: undefined },
  ]) {
    resetStateForTests();
    const w = world({ env });
    assert.deepEqual(await result(w.preview()), [503, 'not_configured']);
    assert.deepEqual(await result(w.post(back())), [503, 'not_configured']);
    assert.equal(w.calls.length, 0);
    const agents = (await w.request('/api/live')).body.agents;
    assert.ok(!JSON.stringify(agents).includes('"rollback"'), JSON.stringify(env));
  }
  resetStateForTests();
  const [shown] = (await world().request('/api/live')).body.agents.data;
  assert.deepEqual([shown.version, shown.deployedAt, shown.rollback], ['v3', '2026-12-03T08:05:00.000Z', ID]);
});

test('Eingaben: Rückfrage, Kennung und gesehene Versionen sind Pflicht; fremde Agents 403; anderer Ursprung abgelehnt', async () => {
  assert.equal(parseAgentRollback(null), 'bad_body');
  assert.equal(parseAgentRollback(back({ confirm: undefined })), 'confirm_missing');
  assert.equal(parseAgentRollback(back({ id: 1 })), 'bad_id');
  assert.equal(parseAgentRollback(back({ seen: { current: 'v3' } })), 'bad_seen');
  assert.equal(parseAgentRollback(back({ seen: { current: 'v3', previous: 'v2 "' } })), 'bad_seen');
  assert.equal(parseAgentRollback(back({ confirmCalls: true })), 'bad_value');
  const w = world();
  assert.deepEqual(await result(w.post(back({ confirm: false }))), [400, 'confirm_missing']);
  assert.deepEqual(await result(w.post(back({ id: 'CA_fremd' }))), [403, 'agent_not_allowed']);
  assert.deepEqual(await result(w.preview('CA_fremd')), [403, 'agent_not_allowed']);
  assert.equal((await w.post(back(), { Origin: 'https://boese.example.com' })).status, 403);
  assert.equal(w.calls.length, 0);
  assert.deepEqual(await result(world({ agentName: 'anderer-agent' }).post(back())), [403, 'agent_not_allowed']);
});

test('Vorprüfung: nur lesend, nennt Ziel und Gespräche; nicht lesbar ist null und nie 0', async () => {
  const w = world();
  assert.deepEqual((await w.preview()).body, { ok: true, id: ID, name: NAME, current: 'v3', previous: 'v2', previousCreatedAt: '2026-12-02T08:00:00.000Z', previousCommit: '2abcdef0', calls: 0 });
  assert.deepEqual(w.kinds(), ['read', 'read', 'read']);
  assert.ok(w.calls.every((c) => c.issuer === 'APILESEN'));
  assert.equal((await world({ rooms: { rooms: [{}, {}] } }).preview()).body.calls, 2);
  for (const rooms of [500, { rooms: 'x' }, { etwas: 1 }]) assert.equal((await world({ rooms }).preview()).body.calls, null);
  assert.deepEqual(await result(world({ readFails: true }).preview()), [502, 'agent_read_failed']);
});

test('Zurücksetzen: erst lesen, dann Eintrag, dann genau eine Änderung, dann nachlesen; nur diese Adressen', async () => {
  const w = world();
  const { status, body } = await w.post(back());
  assert.deepEqual([status, body], [200, { ok: true, changed: true, action: 'agent_rollback', old: 'v3', new: 'v2', logged: true }]);
  assert.deepEqual(w.kinds(), ['read', 'read', 'read', 'log', 'rollback', 'read']);
  // Kein Anruf, keine Config, kein n8n: weder Dispatch noch dial_enabled.
  assert.deepEqual([...new Set(w.calls.map((c) => c.url.split('/').pop()))].sort(), [TABLES.errors, 'ListAgentVersions', 'ListAgents', 'ListRooms', 'RollbackAgent'].sort());
  const [call] = w.rollbacks();
  assert.deepEqual([call!.issuer, call!.body], ['APISCHREIBEN', { agent_id: ID, version: 'v2' }]);
  assert.equal(call!.redirect, 'manual', 'der schreibende Aufruf folgt keiner Umleitung');
  assert.ok(w.calls.filter((c) => c.kind === 'read').every((c) => c.issuer === 'APILESEN'));
  const [entry] = w.logs();
  assert.equal(entry!.Kurztext, `Voice Control: LiveKit-Agent „${NAME}“ Version v3 → v2`);
  assert.deepEqual([entry!.Stufe, entry!.Erledigt], ['info', true]);
  assert.deepEqual(JSON.parse(entry!.Meldung), { wer: 'denis@example.com', wann: NOW.toISOString(), was: `livekit-agent:${ID}`, alt: 'v3', neu: 'v2', laufende_gespraeche: 0 });
  assert.ok(!JSON.stringify(w.logs()).includes(fake('schreiben')));
});

test('nach dem Zurücksetzen zeigt die Karte sofort die neue Version, nicht den gemerkten Stand', async () => {
  const w = world();
  const shown = async () => (await w.request('/api/live')).body.agents.data[0].version;
  assert.equal(await shown(), 'v3');
  assert.equal((await w.post(back())).status, 200);
  assert.equal(await shown(), 'v2');
});

test('laufende oder nicht lesbare Gespräche: ohne die passende zweite Bestätigung 409, nichts geschrieben', async () => {
  const running = world({ rooms: { rooms: [{}, {}] } });
  assert.deepEqual(await result(running.post(back())), [409, 'calls_running']);
  assert.deepEqual(await result(running.post(back({ confirmCalls: 'unreadable' }))), [409, 'calls_running']);
  assert.ok(running.kinds().every((k) => k === 'read'));
  assert.equal((await running.post(back({ confirmCalls: 'running' }))).status, 200);
  assert.equal(JSON.parse(running.logs()[0]!.Meldung).laufende_gespraeche, 2);
  const blind = world({ rooms: 500 });
  assert.deepEqual(await result(blind.post(back({ confirmCalls: 'running' }))), [409, 'calls_unreadable']);
  assert.ok(blind.kinds().every((k) => k === 'read'));
  assert.equal((await blind.post(back({ confirmCalls: 'unreadable' }))).status, 200);
  assert.equal(JSON.parse(blind.logs()[0]!.Meldung).laufende_gespraeche, 'nicht lesbar');
});

test('Ziel ist nur die unmittelbar vorige erfolgreiche Produktionsversion; Zweifel sind 409', async () => {
  const cur = version('v3', 3, { current: true });
  const production = { deployment: 'production', version: 'v3', status: 'Running' };
  const cases: [string, Options][] = [
    ['no_previous', { versions: [cur] }],
    ['no_previous', { versions: [cur, version('v2', 2, { status: 'Failed' })] }],
    ['no_previous', { versions: [cur, version('v2', 2, { deployed_at: NEVER })] }],
    ['previous_unclear', { versions: [cur, version('v2', 2, { status: 'Building' })] }],
    ['previous_unclear', { versions: [cur, version('v2', 2), version('v1', 1, { deployed_at: '2026-12-02T20:00:00Z' })] }],
    // Zwei Versionen mit demselben Zeitpunkt: Die Reihenfolge der Antwort darf nicht entscheiden.
    ['previous_unclear', { versions: [cur, version('v2', 2), version('v1', 2)] }],
    ['previous_unclear', { versions: [cur, version('v2', 2), version('v1', 1, { deployed_at: '2026-12-02T08:05:00Z' })] }],
    ['previous_unclear', { deployments: [production, { deployment: 'versuch', version: 'v2', status: 'Running' }] }],
    // Alle drei Bau-Zustände aus livekit-cli; die neue Version kann dabei noch in der Liste fehlen.
    ...['Setting Up', 'Building', 'Scheduling'].flatMap((status): [string, Options][] => ['v3', '---'].map((v) => ['rollout_running', { deployments: [{ ...production, status, version: v }] }])),
    ['rollout_running', { deployments: [{ ...production, version: 'v2' }] }],
    ['rollout_running', { versions: [cur, version('v2', 2), version('v4', 4, { deployed_at: NEVER })] }],
    ['already_rolled_back', { versions: [version('v3', 3), version('v2', 2, { current: true }), version('v1', 1)] }],
  ];
  for (const [code, options] of cases) {
    const w = world(options);
    assert.deepEqual(await result(w.post(back())), [409, code], JSON.stringify(options));
    assert.ok(w.kinds().every((k) => k === 'read'), code);
  }
  // Ein gescheiterter Build dazwischen oder danach zählt nicht.
  const failed = world({ versions: [cur, version('v2', 2, { status: 'Failed' }), version('v1', 1), version('v4', 4, { status: 'Failed', deployed_at: NEVER })] });
  assert.equal((await failed.preview()).body.previous, 'v1');
  assert.deepEqual(await result(failed.post(back())), [409, 'conflict']);
  for (const versions of [[version('v2', 2)], [cur, version('v2', 2, { current: true })], [cur, version('v2', 2, { created_at: 'x' })], 'x' as any]) {
    assert.deepEqual(await result(world({ versions: Array.isArray(versions) ? versions : [] }).preview()), [502, 'agent_read_failed']);
  }
});

test('Doppelklick und zwei Personen gleichzeitig: eine Änderung, nie zwei Versionen zurück, auch nach einem Neustart', async () => {
  const w = world();
  const answers = await w.postAll([back(), back(), back()]);
  assert.deepEqual(answers.map((a) => a.body.code ?? 'ok').sort(), ['already_rolled_back', 'already_rolled_back', 'ok']);
  w.restart();
  assert.deepEqual(await result(w.post(back({ seen: { current: 'v2', previous: 'v1' } }))), [409, 'already_rolled_back']);
  assert.deepEqual([w.rollbacks().length, w.current()], [1, 'v2']);
});

test('nach einem neuen Deploy ist die weggesetzte Version kein Ziel', async () => {
  const w = world();
  await w.post(back());
  for (const v of w.versions) v.current = false;
  w.versions.push(version('v4', 4, { current: true }));
  assert.deepEqual(await result(w.post(back({ seen: { current: 'v4', previous: 'v3' } }))), [409, 'previous_unclear']);
  assert.equal(w.rollbacks().length, 1);
});

test('Protokoll oder Vermerk scheitert: nichts wird geändert', async () => {
  const refused = world({ failLog: 422 });
  assert.deepEqual(await result(refused.post(back())), [502, 'log_failed_not_changed']);
  const timeout = world({ failLog: 'timeout' });
  assert.equal((await timeout.post(back())).status, 502);
  const noMark = world({ failPut: true });
  assert.deepEqual(await result(noMark.post(back())), [502, 'lock_failed']);
  assert.match(noMark.logs()[1]!.Kurztext, /nicht ausgeführt/);
  for (const w of [refused, timeout, noMark]) assert.deepEqual([w.rollbacks().length, w.current()], [0, 'v3']);
});

test('LiveKit lehnt sicher ab: zweiter Eintrag „nicht ausgeführt“, ein neuer Versuch ist möglich', async () => {
  for (const [rollback, code] of [[403, 'livekit_auth'], [412, 'livekit_rejected'], ['refused', 'livekit_rejected']] as const) {
    const options: Options = { rollback };
    const w = world(options);
    assert.deepEqual(await result(w.post(back())), [502, code]);
    assert.match(w.logs()[1]!.Kurztext, /nicht ausgeführt/);
    assert.deepEqual([JSON.parse(w.logs()[1]!.Meldung).ausgefuehrt, w.rollbacks().length], [false, 1]);
    options.rollback = undefined;
    assert.equal((await w.post(back())).status, 200);
  }
});

test('unklarer Ausgang: nachlesen entscheidet, nie automatisch wiederholt, 15 Minuten gesperrt', async () => {
  assert.equal((await world({ rollback: 'arrived' }).post(back())).status, 200);
  for (const [rollback, code, text] of [['lost', 'change_unclear', /Ausführung unklar/], [503, 'change_unclear', /Ausführung unklar/], [409, 'change_unclear', /Ausführung unklar/], [302, 'change_unclear', /Ausführung unklar/], ['slow', 'rollback_pending', /noch nicht bestätigt/]] as const) {
    const w = world({ rollback });
    assert.deepEqual(await result(w.post(back())), [502, code]);
    assert.match(w.logs()[1]!.Kurztext, text);
    assert.equal(JSON.parse(w.logs()[1]!.Meldung).ausgefuehrt, null);
    w.restart();
    assert.deepEqual(await result(w.post(back())), [409, 'already_requested']);
    assert.equal(w.rollbacks().length, 1);
    w.clock.now = new Date(NOW.getTime() + 16 * 60_000);
    token = await keys.sign();
    await w.post(back());
    assert.equal(w.rollbacks().length, 2, 'danach darf ein Mensch es erneut versuchen, immer mit demselben Ziel');
    assert.ok(w.rollbacks().every((c) => c.body.version === 'v2'));
  }
});

// --- Oberfläche -------------------------------------------------------------

/** Führt die Live-Karten aus app.js aus; Vorprüfung und Antwort kommen aus dem Worker oder dem Test. */
function card(live: any, preview: unknown) {
  const js = readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
  const part = js.slice(js.indexOf('// --- Systeme live (Stufe 2)'), js.indexOf('async function loadLive() {'));
  let drawn: any[] = [];
  const all = (nodes: any[]): any[] => nodes.filter(Boolean).flatMap((n) => [n, ...all(n.children ?? [])]);
  const sent: any[] = [];
  const asked: string[] = [];
  const context: any = vm.createContext({
    state: { live } as any, answer: { key: 'control.done' }, agree: [] as boolean[], after: live,
    loadLive: async () => { context.state.live = context.after; context.draw(context.after); },
    $: (id: string) => all(drawn).find((n) => n.id === id) ?? null, fill: (_id: string, nodes: any[]) => { drawn = nodes; },
    badge: () => null, int: new Intl.NumberFormat('de'), dateTime: String, clock: String, encodeURIComponent, document: { createTextNode: (text: string) => ({ text }) },
    t: (key: string, params: Record<string, string> = {}) => { assert.ok(key in I18N.de!, key); return I18N.de![key]!.replace(/\{(\w+)\}/g, (_, name) => String(params[name])); },
    el: (tag: string, props: any, children: any = []) => ({
      tag, ...props, children: [children].flat(), append(...more: any[]) { this.children.push(...more); }, focus() { context.focused = this; },
      addEventListener(_type: string, job: () => unknown) { this.click = job; },
    }),
    fetch: async (url: string) => { assert.equal(url, `/api/agent-rollback?id=${ID}`); if (!preview) throw new Error('timeout'); return { json: async () => preview }; },
    window: { confirm: (question: string) => { asked.push(question); return context.agree.shift() ?? true; } },
    postControl: async (body: unknown) => { sent.push(JSON.parse(JSON.stringify(body))); return context.answer; },
  });
  vm.runInContext(`${part}\nthis.draw = renderLive;`, context);
  context.draw(live);
  const buttons = () => all(drawn).filter((n) => n.tag === 'button' && n.text === I18N.de!['livekit.rollback']);
  return { context, sent, asked, buttons, note: () => context.$('livekit-status')?.text };
}

test('Oberfläche: Knopf nur mit Freigabe; Rückfrage nennt Version und Zeitpunkt, Gespräche brauchen eine zweite', async () => {
  const w = world({ rooms: { rooms: [{}, {}] } });
  const live = (await w.request('/api/live')).body;
  resetStateForTests();
  assert.equal(card((await world({ env: { LIVEKIT_ROLLBACK_API_KEY: undefined } }).request('/api/live')).body, null).buttons().length, 0);

  const ui = card(live, (await w.preview()).body);
  assert.equal(ui.buttons().length, 1);
  assert.match(ui.buttons()[0]['aria-label'], new RegExp(NAME));
  ui.context.agree = [false];
  await ui.buttons()[0].click();
  ui.context.agree = [true, false];
  await ui.buttons()[0].click();
  assert.deepEqual([ui.sent.length, ui.asked.length], [0, 3]);
  assert.match(ui.asked[0]!, /von Version v3 auf die vorige Version v2.*2026-12-02T08:00:00.000Z.*2abcdef0[\s\S]*Ob sie unmittelbar vorher in Produktion lief, meldet LiveKit nicht[\s\S]*laufende Gespräche: 2 .*höchstens eine Stunde/);
  assert.match(ui.asked[2]!, /Gespräche: 2 [\s\S]*Trotzdem/);
  const button = ui.buttons()[0];
  await Promise.all([button.click(), button.click()]);
  assert.equal(ui.sent.length, 1);
  assert.match(ui.note(), /Zurückgesetzt und protokolliert/);
  assert.equal(ui.context.focused.id, 'livekit-status');
  assert.equal((await w.post({ ...ui.sent[0], confirm: true })).status, 200);
});

test('Oberfläche: ohne Gespräche eine Rückfrage, nicht lesbar wird gesagt; ohne Vorprüfung wird nichts geschickt', async () => {
  const live = (await world().request('/api/live')).body;
  const quiet = card(live, (await world().preview()).body);
  await quiet.buttons()[0].click();
  assert.deepEqual([quiet.asked.length, quiet.sent[0].confirmCalls], [1, undefined]);
  const blind = card(live, (await world({ rooms: 500 }).preview()).body);
  await blind.buttons()[0].click();
  assert.deepEqual([blind.asked.length, blind.sent[0].confirmCalls], [2, 'unreadable']);
  assert.match(blind.asked[0]!, /nicht lesbar/);
  assert.ok(!/kein Gespräch|0 Gespräche/.test(blind.asked.join()));
  for (const preview of [null, { ok: false, code: 'agent_read_failed' }, { ok: false, code: 'previous_unclear' }]) {
    const none = card(live, preview);
    await none.buttons()[0].click();
    assert.deepEqual([none.asked.length, none.sent.length], [0, 0]);
    assert.match(none.note(), /^Nicht ausgeführt/);
  }
});

test('Oberfläche: verlorene Antwort heißt „Ausgang unklar“, auch wenn danach nichts lesbar ist', async () => {
  const live = (await world().request('/api/live')).body;
  for (const after of [live, { ...live, livekit: { code: 'unreachable', status: 0, data: null } }, null]) {
    const ui = card(live, (await world().preview()).body);
    ui.context.answer = { key: 'control.failed', params: { code: 'network' } };
    ui.context.after = after;
    await ui.buttons()[0].click();
    assert.match(ui.note(), /Ausgang unklar/);
  }
});

test('jeder eigene Fehlertext existiert in allen Sprachen, und jeder Text nennt dieselben Platzhalter', () => {
  const js = readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
  const codes = /const ROLLBACK_FAILS = \[([^\]]+)\]/.exec(js)![1]!.match(/[a-z0-9_]+/g)!;
  // Maßgeblich ist, was der Worker liefert, nicht die Liste der Oberfläche.
  const worker = readFileSync(new URL('../src/agent-rollback.ts', import.meta.url), 'utf8').split('\n')
    .filter((line) => /fail\(|notDone\(|rejected: /.test(line)).flatMap((line) => line.match(/(?<=')(?:[a-z]+_[a-z_]+|conflict)(?=')/g) ?? []);
  assert.deepEqual([...codes].sort(), [...new Set(worker)].sort());
  for (const lang of ['de', 'en', 'bs']) {
    for (const code of codes) assert.ok(`livekit.fail.${code}` in I18N[lang]!, `${lang}:${code}`);
    assert.deepEqual(I18N[lang]!['livekit.confirmRollback']!.match(/\{\w+\}/g)!.sort(), ['{commit}', '{current}', '{name}', '{previous}', '{time}']);
    assert.match(I18N[lang]!['livekit.callsRunning']!, /\{n\}/);
  }
});
