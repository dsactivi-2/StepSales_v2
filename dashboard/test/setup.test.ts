// Seite „Verbindungen“ (#845). Alle Antworten sind nachgestellt, alle Schlüssel sind Köder und zur Laufzeit gebaut.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { before, beforeEach, test } from 'node:test';
import vm from 'node:vm';

import { handle, resetStateForTests } from '../src/index.ts';
import { loadSetup, type SetupEnv } from '../src/setup.ts';
import { makeEnv, makeKeys, type Keys } from './helpers.ts';

const NOW = new Date('2026-12-29T10:00:00.000Z');
const IDS = ['airtable', 'n8n', 'livekit', 'stripe', 'apify', 'telegram', 'r2', 'langfuse'];
/** Köder je System; „Teilstück“ ist jede Folge von 8 Zeichen daraus. */
const bait = (name: string) => ['koeder', name, 'q7Zx9Lm2'].join('-');
const BAITS = Object.fromEntries(['AIRTABLE_TOKEN', 'N8N_API_KEY', 'LIVEKIT_API_KEY', 'LIVEKIT_API_SECRET', 'STRIPE_API_KEY', 'APIFY_TOKEN', 'TELEGRAM_BOT_TOKEN', 'TELEGRAM_CHAT_ID',
  // Was der Worker nicht nutzt, darf auch dann nicht erscheinen, wenn es versehentlich an ihm hinge.
  'LANGFUSE_SECRET_KEY', 'LANGFUSE_PUBLIC_KEY', 'R2_SECRET_ACCESS_KEY', 'AIRTABLE_WRITE_TOKEN'].map((name) => [name, bait(name)]));
const OK: Record<string, unknown> = {
  'airtable.test': { records: [] }, 'n8n.test': { data: [] }, 'lk.test': { rooms: [] }, 'api.stripe.com': { data: [] }, 'api.apify.com': { data: {} },
  'api.telegram.org': { ok: true, result: { id: 1, title: 'TEST Gruppe' } },
};

let keys: Keys;
let token: string;
before(async () => { keys = await makeKeys(); token = await keys.sign(); });
beforeEach(() => resetStateForTests());

type Answer = (host: string, url: string) => Response;
const answerOk: Answer = (host) => Response.json(OK[host]);

function setup(answer: Answer = answerOk, over: Record<string, unknown> = {}) {
  const calls: { host: string; path: string; method: string; body: string }[] = [];
  const r2: string[] = [];
  const { env } = makeEnv({
    N8N_API_URL: 'https://n8n.test', LIVEKIT_URL: 'wss://lk.test', ...BAITS,
    // Nur get(): Jeder andere Zugriff auf die Ablage scheitert.
    TRANSCRIPTS: { get: async (key: string) => { r2.push(key); return null; } },
    ...over,
  });
  const clock = { now: NOW };
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    calls.push({ host: url.host, path: url.pathname, method: init?.method ?? 'GET', body: String(init?.body ?? '') });
    return answer(url.host, String(input));
  }) as typeof fetch;
  const get = (path = '/api/setup', init: RequestInit = {}, jwt: string | null = token) => handle(
    new Request(`https://dashboard.example.com${path}`, { ...init, headers: jwt ? { 'Cf-Access-Jwt-Assertion': jwt } : {} }), env,
    { now: () => clock.now, fetchImpl, sleep: async () => {}, keyResolver: keys.resolver },
  );
  const codes = async () => Object.fromEntries(((await (await get()).json()) as any).systems.map((s: any) => [s.id, s.code]));
  return { get, codes, calls, r2, clock };
}

/** Führt job aus und gibt alles zurück, was dabei auf console landet. */
async function logged(job: () => Promise<unknown>): Promise<string> {
  const { log, error } = console;
  const lines: string[] = [];
  console.log = console.error = (...args: unknown[]) => { lines.push(args.map(String).join(' ')); };
  try { await job(); } finally { Object.assign(console, { log, error }); }
  return lines.join('\n');
}

test('alles erreichbar: verbunden, Langfuse ehrlich „hier nicht prüfbar“; die Antwort hat genau diese Felder', async () => {
  const t = setup();
  const response = await t.get();
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    page: 'setup', dataAt: NOW.toISOString(), timezone: 'Europe/Berlin', truncated: [], viewer: 'denis@example.com',
    systems: IDS.map((id) => ({ id, code: id === 'langfuse' ? 'unverifiable' : 'ok' })),
  });
});

test('die Prüfung liest nur: feste Leseadressen, bei Telegram nur getChat, bei Airtable genau eine Anfrage', async () => {
  const t = setup();
  await t.get();
  for (const call of t.calls) {
    const readsByPost = /\/listRecords$|\/ListRooms$|\/getChat$/.test(call.path);
    assert.equal(call.method, readsByPost ? 'POST' : 'GET', `${call.host}${call.path}`);
  }
  assert.deepEqual(t.calls.filter((c) => c.host === 'api.telegram.org').map((c) => [c.path.split('/').at(-1), Object.keys(JSON.parse(c.body))]), [['getChat', ['chat_id']]]);
  assert.equal(t.calls.filter((c) => c.host === 'airtable.test').length, 1);
  assert.deepEqual(t.r2, ['transkripte/v1/verbindungspruefung.json']);
});

test('kein Schlüssel und kein Teilstück in der Antwort, auch wenn Anbieter ihn in Fehlern zurückgeben', async () => {
  const echo = Object.values(BAITS).join(' ');
  const answers: Answer[] = [
    answerOk,
    ...[200, 400, 401, 403, 404, 429, 500].map((status): Answer => (_host, url) => Response.json({ ok: false, description: echo, error: { message: `${url} ${echo}` } }, { status })),
    (_host, url) => { throw new Error(`fetch failed ${url} ${echo}`); },
  ];
  for (const answer of answers) {
    for (const store of [{ get: async () => null }, { get: async () => { throw new Error(echo); } }]) {
      resetStateForTests();
      const t = setup(answer, { TRANSCRIPTS: store });
      let text = '';
      const console_ = await logged(async () => { const r = await t.get(); text = (await r.text()) + JSON.stringify([...r.headers]); });
      assert.match(text, /"page":"setup"/);
      for (const [name, value] of Object.entries(BAITS)) {
        for (let i = 0; i + 8 <= value.length; i += 1) assert.ok(!text.includes(value.slice(i, i + 8)), `${name}: ${value.slice(i, i + 8)}`);
      }
      assert.ok(!text.includes('api.telegram.org') && !text.includes('fetch failed'));
      // Die Telegram-Adresse enthält das Token: Sie darf auch im Log dieser Prüfung nicht stehen.
      for (const line of console_.split('\n').filter((l) => l.includes('telegram') && !l.includes('live_http'))) assert.ok(!line.includes(BAITS.TELEGRAM_BOT_TOKEN), line);
    }
  }
});

test('ohne Zugänge: jedes System nennt den fehlenden Schritt, nichts wird abgefragt', async () => {
  const t = setup(answerOk, { ...Object.fromEntries(Object.keys(BAITS).map((name) => [name, undefined])), TRANSCRIPTS: undefined });
  assert.deepEqual(await t.codes(), Object.fromEntries(IDS.map((id) => [id, id === 'langfuse' ? 'unverifiable' : 'not_configured'])));
  assert.equal(t.calls.length, 0);
});

test('Fehler je System: abgelehnt, nicht erreichbar, Ablage defekt; die anderen bleiben verbunden', async () => {
  const denied = await setup(() => new Response('nein', { status: 401 })).codes();
  assert.deepEqual(denied, { airtable: 'auth', n8n: 'auth', livekit: 'auth', stripe: 'auth', apify: 'auth', telegram: 'auth', r2: 'ok', langfuse: 'unverifiable' });
  resetStateForTests();
  const offline = await setup(() => { throw new Error('offline'); }, { TRANSCRIPTS: { get: async () => { throw new Error('kaputt'); } } }).codes();
  assert.deepEqual(offline, { airtable: 'unreachable', n8n: 'unreachable', livekit: 'unreachable', stripe: 'unreachable', apify: 'unreachable', telegram: 'unreachable', r2: 'error', langfuse: 'unverifiable' });
  resetStateForTests();
  const one = await setup((host, url) => (host === 'api.stripe.com' ? new Response('nein', { status: 500 }) : answerOk(host, url))).codes();
  assert.deepEqual([one.stripe, one.airtable, one.telegram], ['error', 'ok', 'ok']);
});

test('Fehler bei Airtable und R2 stehen mit Status bzw. R2-Nummer im Log, ohne Fehlertext (Schritt „Logs ansehen“)', async () => {
  const run = async (status: number, message: string) => {
    resetStateForTests();
    const t = setup((host, url) => (host === 'airtable.test' ? Response.json({ error: { message: BAITS.AIRTABLE_TOKEN } }, { status }) : answerOk(host, url)),
      { TRANSCRIPTS: { get: async () => { throw new Error(message); } } });
    let codes: Record<string, string> = {};
    const lines = (await logged(async () => { codes = await t.codes(); })).split('\n').filter((l) => /airtable_config|transcript_store_read/.test(l));
    assert.deepEqual([codes.airtable, codes.r2], ['error', 'error']);
    return lines.map((l) => JSON.parse(l)).sort((a, b) => a.message.localeCompare(b.message));
  };
  assert.deepEqual(await run(404, `get: ${BAITS.R2_SECRET_ACCESS_KEY} (10006)`), [{ message: 'airtable_config', status: 404 }, { message: 'transcript_store_read', code: 10006 }]);
  assert.deepEqual(await run(422, BAITS.R2_SECRET_ACCESS_KEY), [{ message: 'airtable_config', status: 422 }, { message: 'transcript_store_read', code: 0 }]);
});

test('Telegram: Zielchat fehlt oder ist nicht erreichbar, Ratenlimit, 200 ohne ok ist nicht verbunden', async () => {
  const telegram = async (answer: () => Response, over = {}) => {
    resetStateForTests();
    return (await setup((host, url) => (host === 'api.telegram.org' ? answer() : answerOk(host, url)), over).codes()).telegram;
  };
  assert.equal(await telegram(() => assert.fail('kein Aufruf ohne Zielchat'), { TELEGRAM_CHAT_ID: undefined }), 'no_chat');
  for (const [status, code] of [[400, 'no_chat'], [403, 'no_chat'], [404, 'auth'], [429, 'rate_limit'], [500, 'error']] as const) {
    assert.equal(await telegram(() => Response.json({ ok: false }, { status })), code, String(status));
  }
  assert.equal(await telegram(() => Response.json({ ok: false })), 'error');
  assert.equal(await telegram(() => new Response('<html>')), 'error');
});

test('Airtable 429: gemeinsame Pause, die Seite fragt währenddessen nicht erneut', async () => {
  const t = setup((host, url) => (host === 'airtable.test' ? new Response('{}', { status: 429 }) : answerOk(host, url)), { CACHE_TTL_SECONDS: '15' });
  const airtableCalls = () => t.calls.filter((c) => c.host === 'airtable.test').length;
  assert.equal((await t.codes()).airtable, 'rate_limit');
  const first = airtableCalls();
  t.clock.now = new Date(NOW.getTime() + 20_000); // Zwischenspeicher abgelaufen, Pause läuft noch
  assert.equal((await t.codes()).airtable, 'rate_limit');
  assert.equal((await t.get('/api/summary')).status, 502);
  assert.equal(airtableCalls(), first);
});

test('Zwischenspeicher: gleichzeitige und schnelle Aufrufe prüfen nur einmal', async () => {
  const t = setup();
  await Promise.all([t.get(), t.get()]);
  const once = t.calls.length;
  await t.get();
  assert.equal(t.calls.length, once);
  t.clock.now = new Date(NOW.getTime() + 61_000);
  await t.get();
  assert.equal(t.calls.length, 2 * once);
});

test('höchstens 50 Subrequests, auch wenn n8n und Stripe endlos blättern', async () => {
  const t = setup((host, url) => {
    if (host === 'n8n.test') return Response.json({ data: [{ id: 'e1', status: 'error', startedAt: NOW.toISOString() }], nextCursor: 'weiter' });
    if (host === 'api.stripe.com') return Response.json({ data: [{ id: 'in_1' }], has_more: true });
    return answerOk(host, url);
  });
  await t.get();
  assert.ok(t.calls.length > 30 && t.calls.length + t.r2.length <= 50, String(t.calls.length));
});

test('Zugang wie bei den anderen Seiten: ohne Anmeldung und mit Service-Token gesperrt, nur GET und HEAD', async () => {
  const t = setup(answerOk, { STATUS_CLIENT_ID: 'abc123.access' });
  assert.equal((await t.get('/api/setup', {}, null)).status, 403);
  assert.equal((await t.get('/api/setup', {}, await keys.sign({ email: 'fremd@example.com' }))).status, 403);
  assert.equal((await t.get('/api/setup', {}, await keys.sign({ type: 'app', common_name: 'abc123.access', sub: '' }))).status, 403);
  assert.equal((await t.get('/api/setup', { method: 'POST' })).status, 405);
  assert.equal(t.calls.length, 0);
});

test('Oberfläche: je System und Zustand ein Zustand und ein nächster Schritt in allen drei Sprachen', async () => {
  await import('../public/i18n.js');
  const I18N = (globalThis as any).STEPSALES_I18N as Record<string, Record<string, string>>;
  const special: Record<string, string[]> = { telegram: ['no_chat'], langfuse: ['unverifiable'] };
  const general = ['ok', 'not_configured', 'auth', 'rate_limit', 'unreachable', 'error'];
  // Die Ablage kennt nur diese drei Zustände, Langfuse nur den einen (src/setup.ts).
  const codes = (id: string) => (id === 'langfuse' ? special.langfuse : id === 'r2' ? ['ok', 'not_configured', 'error'] : [...general, ...(special[id] ?? [])]);
  for (const lang of ['de', 'en', 'bs']) {
    let rows: string[][] = [];
    const el = (_tag: string, attrs: any, kids: any = []) => ({ text: attrs.text ?? [kids].flat().map((k: any) => k.text).join('') , kids: [kids].flat() });
    const context = vm.createContext({
      el, badge: (_kind: string, icon: string, text: string) => ({ text: `${icon} ${text}` }),
      fill: (id: string, nodes: any[]) => { assert.equal(id, 'setup-rows'); rows = nodes.map((row) => row.kids.map((cell: any) => cell.text)); },
      t: (key: string, params: Record<string, string> = {}) => {
        assert.ok(key in I18N[lang], `${lang}:${key}`);
        return I18N[lang][key].replace(/\{(\w+)\}/g, (_m, name) => params[name]);
      },
    });
    vm.runInContext(readFileSync(new URL('../public/pages.js', import.meta.url), 'utf8'), context);
    const systems = IDS.flatMap((id) => codes(id).map((code) => ({ id, code })));
    vm.runInContext(`renderSetup(${JSON.stringify({ systems })})`, context);
    assert.equal(rows.length, systems.length);
    rows.forEach(([name, state, step], i) => {
      assert.ok(name && step && !step.includes('undefined'), `${lang}: ${JSON.stringify(systems[i])}`);
      // Nur ein geglückter Abruf heißt „verbunden“.
      assert.equal(state === `✓ ${I18N[lang]['setup.state.ok']}`, systems[i].code === 'ok');
    });
  }
});

test('eine ältere, langsame Prüfung überschreibt die neuere im Zwischenspeicher nicht', async () => {
  const { env } = makeEnv({ N8N_API_URL: 'https://n8n.test', LIVEKIT_URL: 'wss://lk.test', ...BAITS });
  const source = { pausedBy: () => null, pause: () => {} } as unknown as Parameters<typeof loadSetup>[2];
  let release = (_: null): void => {};
  const slow = new Promise<null>((resolve) => { release = resolve; });
  const load = (ms: number, get: () => Promise<null>) => loadSetup({ ...env, TRANSCRIPTS: { get } } as unknown as SetupEnv, {
    now: () => new Date(NOW.getTime() + ms), sleep: async () => {}, inflightWaitMs: 10,
    fetchImpl: (async (input: RequestInfo | URL) => Response.json(OK[new URL(String(input)).host])) as typeof fetch,
  } as Parameters<typeof loadSetup>[1], source);
  const old = load(0, () => slow);
  const newer = await load(65_000, async () => { throw new Error('Ablage gestört'); });
  release(null);
  await old;
  // Innerhalb der Frist kommt der neuere Stand aus dem Zwischenspeicher, nicht der später fertig gewordene alte.
  assert.deepEqual(await load(66_000, async () => null), newer);
  assert.equal(newer.systems.find((s) => s.id === 'r2')?.code, 'error');
});
