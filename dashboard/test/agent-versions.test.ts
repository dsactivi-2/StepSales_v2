// Tests für die Versionen der LiveKit-Agents (#843, nur lesend). Alle Antworten sind nachgestellt und fiktiv.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { beforeEach, test } from 'node:test';
import vm from 'node:vm';

import { decodeJwt } from 'jose';

import { invalidateAgentVersions, loadAgentVersions, resetAgentVersionsForTests } from '../src/agent-versions.ts';
import { handle } from '../src/index.ts';
import { resetLiveForTests } from '../src/live.ts';
import { runWatch, type WatchEnv } from '../src/watch.ts';
import { makeEnv, makeKeys } from './helpers.ts';

const NOW = new Date('2026-12-04T10:00:00.000Z');
// Erfundener Wert, zur Laufzeit gebaut: kein Schlüssel im Quelltext.
const FAKE_SECRET = ['nur', 'fuer', 'tests'].join('-').repeat(3);
const ENV = { LIVEKIT_URL: 'https://lk.test', LIVEKIT_API_KEY: 'APITEST', LIVEKIT_API_SECRET: FAKE_SECRET };
const LIST_AGENTS = 'https://agents.livekit.cloud/twirp/livekit.CloudAgent/ListAgents';

// Felder wie in livekit_cloud_agent.proto (AgentInfo); Schreibweise laut LiveKit-Doku snake_case.
const AGENTS = { agents: [
  {
    agent_id: 'CA_test1', agent_name: 'test-outbound', version: 'v20261203', deployed_at: '2026-12-03T08:15:00.5Z',
    agent_deployments: [
      { region: 'eu', deployment: '', version: 'v20261203', status: 'Running' },
      { region: 'us', deployment: 'production', version: 'v20261203', status: 'Running' },
      { region: 'eu', deployment: 'versuch', version: 'v20261204', status: 'CrashLoop' },
    ],
    secrets: [{ name: 'GEHEIMER_NAME', value: 'Z2VoZWlt' }],
  },
  { agentId: 'CA_test2', version: '', deployedAt: '0001-01-01T00:00:00Z', agentDeployments: [] },
] };
const EXPECTED = [
  { name: 'CA_test2', version: '', status: '', deployedAt: null },
  { name: 'test-outbound', version: 'v20261203', status: 'Running', deployedAt: '2026-12-03T08:15:00.500Z' },
];

/** LiveKit nachgestellt: `agents` ist die Antwort auf ListAgents, eine Zahl ein HTTP-Fehler. */
function mock(agents: unknown | number | 'throw') {
  const seen: { url: string; init: RequestInit }[] = [];
  const fetchImpl = (async (url: string, init: RequestInit = {}) => {
    seen.push({ url: String(url), init });
    if (String(url).includes('RoomService/ListRooms')) return Response.json({ rooms: [] });
    if (agents === 'throw') throw new Error('offline');
    return typeof agents === 'number' ? new Response('nein', { status: agents }) : Response.json(agents);
  }) as unknown as typeof fetch;
  return { fetchImpl, seen };
}

beforeEach(() => { resetLiveForTests(); resetAgentVersionsForTests(); });

test('ein Abruf, der beim Zurücksetzen schon läuft, füllt den Zwischenspeicher nicht mit dem alten Stand', async () => {
  const { fetchImpl, seen } = mock(AGENTS);
  const running = loadAgentVersions(ENV, fetchImpl, NOW, 60_000);
  invalidateAgentVersions();
  await running;
  await loadAgentVersions(ENV, fetchImpl, NOW, 60_000);
  await loadAgentVersions(ENV, fetchImpl, NOW, 60_000);
  assert.equal(seen.length, 2);
});

test('liest Name, Version, Zustand und Zeitpunkt je Agent; Secrets und Unbekanntes bleiben draußen', async () => {
  const { fetchImpl } = mock(AGENTS);
  const result = await loadAgentVersions(ENV, fetchImpl, NOW, 60_000);
  assert.equal(result.code, 'ok');
  assert.deepEqual(result.data, EXPECTED);
  assert.ok(!/GEHEIMER_NAME|Z2VoZWlt/.test(JSON.stringify(result)));
});

test('Platzhalter von LiveKit gelten als unbekannt: agent_id statt Name, keine Version', async () => {
  const placeholder = (id: string, name: string) => ({
    agent_id: id, agent_name: name, version: '---', deployed_at: '0001-01-01T00:00:00Z', agent_deployments: [{ version: '---' }],
  });
  const { fetchImpl } = mock({ agents: [placeholder('CA_1', '<Unavailable>'), placeholder('CA_2', '<Pending>')] });
  assert.deepEqual((await loadAgentVersions(ENV, fetchImpl, NOW, 60_000)).data,
    ['CA_1', 'CA_2'].map((name) => ({ name, version: '', status: '', deployedAt: null })));
});

test('Version kommt wie der Zustand aus den Produktions-Deployments, sonst aus AgentInfo', async () => {
  const cases: [string, unknown[], string][] = [
    ['v2', [{ version: 'v1' }], 'v1'],
    ['', [{ version: 'v1' }], 'v1'],
    ['v2', [{ version: 'v1' }, { version: 'v1' }, { version: 'v2', deployment: 'production' }], 'v1, v2'],
    ['v2', [{ version: '---' }, { version: '' }, {}], 'v2'],
    ['v2', [{ version: 'v3', deployment: 'versuch' }], 'v2'],
  ];
  for (const [version, agent_deployments, expected] of cases) {
    resetAgentVersionsForTests();
    const { fetchImpl } = mock({ agents: [{ agent_id: 'CA_1', version, agent_deployments }] });
    assert.equal((await loadAgentVersions(ENV, fetchImpl, NOW, 60_000)).data?.[0].version, expected);
  }
});

test('genau ein lesender Aufruf an die feste LiveKit-Adresse, Token 60 Sekunden und nur mit dem Agent-Recht', async () => {
  const { fetchImpl, seen } = mock(AGENTS);
  await loadAgentVersions(ENV, fetchImpl, NOW, 60_000);
  assert.deepEqual(seen.map((s) => [s.url, s.init.method, s.init.body]), [[LIST_AGENTS, 'POST', '{}']]);
  const headers = new Headers(seen[0].init.headers);
  assert.match(headers.get('X-LIVEKIT-CLI-VERSION') ?? '', /^\d+\.\d+\.\d+$/);
  const claims = decodeJwt((headers.get('Authorization') ?? '').replace('Bearer ', ''));
  assert.deepEqual([claims.agent, claims.video, claims.iss], [{ admin: true }, undefined, 'APITEST']);
  assert.equal(claims.exp! - claims.nbf!, 60);
});

test('Zwischenspeicher hält auch einen Fehler; ohne Schlüssel kein Aufruf', async () => {
  const { fetchImpl, seen } = mock(403);
  assert.equal((await loadAgentVersions(ENV, fetchImpl, NOW, 60_000)).code, 'auth');
  await loadAgentVersions(ENV, fetchImpl, new Date(NOW.getTime() + 30_000), 60_000);
  assert.equal(seen.length, 1);
  await loadAgentVersions(ENV, fetchImpl, new Date(NOW.getTime() + 61_000), 60_000);
  assert.equal(seen.length, 2);
  resetAgentVersionsForTests();
  assert.equal((await loadAgentVersions({}, fetchImpl, NOW, 60_000)).code, 'not_configured');
  assert.equal(seen.length, 2);
});

test('/api/live: ein Fehler beim Versionsabruf lässt die LiveKit-Anzeige auf OK', async () => {
  const keys = await makeKeys();
  const token = await keys.sign();
  const { env } = makeEnv(ENV);
  for (const [answer, code] of [[AGENTS, 'ok'], [{ agents: [] }, 'ok'], [403, 'auth'], [400, 'error'], ['throw', 'unreachable'], [{ unbekannt: 1 }, 'error']] as const) {
    resetLiveForTests();
    resetAgentVersionsForTests();
    const response = await handle(new Request('https://dashboard.example.com/api/live', { headers: { 'Cf-Access-Jwt-Assertion': token } }), env,
      { now: () => NOW, fetchImpl: mock(answer).fetchImpl, sleep: async () => {}, keyResolver: keys.resolver });
    const body = await response.json() as any;
    assert.deepEqual([body.livekit.code, body.agents.code], ['ok', code]);
  }
});

test('Wächter fragt die Versionen nie ab und meldet deshalb nichts', async () => {
  const { fetchImpl, seen } = mock(403);
  const stored: Record<string, string> = {};
  const env = { ...ENV, WATCH_STATE: {
    get: async (key: string) => stored[key] ?? null, put: async (key: string, value: string) => { stored[key] = value; },
    delete: async (key: string) => { delete stored[key]; }, list: async () => ({ keys: [], list_complete: true }),
  } } as unknown as WatchEnv;
  for (const minutes of [0, 5, 10]) await runWatch(env, fetchImpl, new Date(NOW.getTime() + minutes * 60_000));
  assert.deepEqual([...new Set(seen.map((s) => s.url))], ['https://lk.test/twirp/livekit.RoomService/ListRooms']);
  assert.deepEqual(JSON.parse(stored.state).down, {});
});

test('Oberfläche: Version und Zeitpunkt in drei Sprachen, bei Fehler ein neutraler Hinweis', () => {
  const read = (file: string) => readFileSync(new URL(`../public/${file}`, import.meta.url), 'utf8');
  const source = /function agentVersions\([\s\S]*?\n}\n/.exec(read('app.js'))![0];
  for (const lang of ['de', 'en', 'bs']) {
    const context = vm.createContext({
      el: (_tag: string, props: any, children: any = []) => `${props.text ?? ''}[${props.class ?? ''}]${[children].flat().join('')}`,
      document: { createTextNode: (text: string) => text }, dateTime: (iso: string) => `ZEIT ${iso}`,
    });
    const t = `const t = (key, params = {}) => Object.entries(params).reduce((s, [k, v]) => s.replace('{' + k + '}', v), STEPSALES_I18N['${lang}'][key] ?? key);`;
    vm.runInContext(`${read('i18n.js')}\n${t}\n${source}`, context);
    const show = (src: unknown) => (vm.runInContext(`agentVersions(${JSON.stringify(src)})`, context) as string[]).join('\n');
    const ok = show({ code: 'ok', data: EXPECTED });
    assert.match(ok, /test-outbound[\s\S]*v20261203[\s\S]*ZEIT 2026-12-03T08:15:00\.500Z[\s\S]*Running/);
    assert.ok(!ok.includes('livekit.agent'), 'kein Text fehlt');
    const failed = show({ code: 'auth', data: null });
    assert.ok(failed && !/critical|warn|livekit\.agent/.test(failed));
    assert.equal(show({ code: 'not_configured', data: null }), '');
    assert.equal(show(undefined), '');
  }
});
