// Eigene Anmeldung mit WorkOS (#830). WorkOS ist hier ein kleiner Ersatz mit selbst erzeugten Schlüsseln; keine Verbindung nach außen.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { before, beforeEach, test } from 'node:test';
import vm from 'node:vm';

import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT, UnsecuredJWT } from 'jose';

import { handle, resetStateForTests } from '../src/index.ts';
import { LOGIN_COOKIE, MAX_TOKEN_AGE_S, SESSION_COOKIE } from '../src/login.ts';
import { makeEnv, makeKeys, mockAirtable, type Keys } from './helpers.ts';

const ORIGIN = 'https://dashboard.example.com';
const CLIENT = 'client_TEST';
const API_KEY = 'sk_test_kein,echter';
const ISSUER = `https://api.workos.com/user_management/${CLIENT}`;
const USER = 'user_TEST';
const STATUS_CLIENT_ID = 'status-test.access';
const LOGIN_ENV = {
  LOGIN_PROVIDER: 'workos', WORKOS_CLIENT_ID: CLIENT, WORKOS_API_KEY: API_KEY, WORKOS_ISSUER: ISSUER, WORKOS_COOKIE_KEY: 'A'.repeat(43),
};
const KEY = 'TEST-kein-echter-Schluessel-'.padEnd(64, 'x');
const KEY_HASH = createHash('sha256').update(KEY).digest('hex');
const NOW = () => Math.floor(Date.now() / 1000);

type Pair = Awaited<ReturnType<typeof generateKeyPair>>;
let access: Keys;
let own: Pair;
let foreign: Pair;
let loginKeys: ReturnType<typeof createLocalJWKSet>;
before(async () => {
  access = await makeKeys();
  own = await generateKeyPair('RS256');
  foreign = await generateKeyPair('RS256');
  loginKeys = createLocalJWKSet({ keys: [{ ...(await exportJWK(own.publicKey)), kid: 'k1', alg: 'RS256', use: 'sig' }] });
});
beforeEach(() => resetStateForTests());

/** Zugriffstoken wie von WorkOS; `ageS` verschiebt den Ausstellungszeitpunkt in die Vergangenheit. */
function accessToken(claims: Record<string, unknown> = {}, { ageS = 0, livesS = 3600, issuer = ISSUER, key = own.privateKey } = {}): Promise<string> {
  const iat = NOW() - ageS;
  return new SignJWT({ sub: USER, sid: 'session_TEST', client_id: CLIENT, ...claims })
    .setProtectedHeader({ alg: 'RS256', kid: 'k1' }).setIssuer(issuer).setIssuedAt(iat).setExpirationTime(iat + livesS).sign(key);
}

interface World { token: string; user: Record<string, unknown>; method?: string; factors: unknown[]; extra: Record<string, unknown>; /** Rohe Antwort je Adresse (letzter Teil des Pfads). */ raw: Record<string, unknown>; refresh: () => Promise<Response> }

function setup(envOver: Record<string, unknown> = {}, over: Partial<World> = {}) {
  const airtable = mockAirtable(new Date());
  const calls: { url: string; body: Record<string, string>; auth: string | null }[] = [];
  const world: World = {
    token: '', user: { id: USER, email: 'Denis@example.com', email_verified: true }, method: 'Password', factors: [{ type: 'totp' }], extra: {}, raw: {},
    refresh: async () => answer(await accessToken()), ...over,
  };
  const answer = (token: string): Response =>
    Response.json({ user: world.user, access_token: token, refresh_token: 'refresh-TEST', authentication_method: world.method, ...world.extra });
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    if (!url.startsWith('https://api.workos.com/')) return airtable.fetchImpl(input as never, init);
    const body = init?.body ? JSON.parse(String(init.body)) as Record<string, string> : {};
    calls.push({ url, body, auth: new Headers(init?.headers).get('authorization') });
    const last = url.split('/').pop()!;
    if (last in world.raw) return Response.json(world.raw[last]);
    if (url.endsWith('/auth_factors')) return Response.json({ data: world.factors });
    return body.grant_type === 'refresh_token' ? world.refresh() : answer(world.token || await accessToken());
  }) as typeof fetch;
  const { env, assetRequests } = makeEnv({ ...LOGIN_ENV, STATUS_CLIENT_ID, ...envOver });
  const jar = new Map<string, string>();
  const keep = (response: Response): Response => {
    for (const line of response.headers.getSetCookie()) {
      const [, name, value] = /^([^=]+)=([^;]*)/.exec(line)!;
      if (/Max-Age=0/.test(line)) jar.delete(name); else jar.set(name, value);
    }
    return response;
  };
  const send = async (path: string, init: RequestInit = {}): Promise<Response> => handle(
    new Request(ORIGIN + path, { redirect: 'manual', ...init, headers: { cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; '), ...(init.headers as Record<string, string>) } }),
    env, { fetchImpl, keyResolver: access.resolver, loginKeys, sleep: async () => {} },
  );
  const get = async (path: string, init?: RequestInit): Promise<Response> => keep(await send(path, init));
  /** Der ganze Weg: Anmelden, zurück von WorkOS. */
  const login = async (): Promise<Response> => {
    const target = new URL((await get('/auth/login')).headers.get('location')!);
    return get(`/auth/callback?code=CODE-TEST&state=${target.searchParams.get('state')}`);
  };
  return { world, calls, jar, get, send, login, answer, assetRequests, env };
}

/** Führt etwas aus und liefert, was dabei ins Log ging. */
async function logged(run: () => Promise<unknown>): Promise<string> {
  const lines: string[] = [];
  const { log, error } = console;
  console.log = console.error = (...args: unknown[]) => { lines.push(args.join(' ')); };
  try { await run(); } finally { Object.assign(console, { log, error }); }
  return lines.join('\n');
}

test('Anmeldung: state und PKCE, sichere Cookies, kein Token in Adresse, Antwort oder Log', async () => {
  const w = setup();
  let start!: Response;
  let done!: Response;
  const lines = await logged(async () => { start = await w.get('/auth/login'); });
  assert.equal(start.status, 302);
  const target = new URL(start.headers.get('location')!);
  assert.equal(target.origin + target.pathname, 'https://api.workos.com/user_management/authorize');
  const query = Object.fromEntries(target.searchParams);
  assert.deepEqual({ ...query, state: '', code_challenge: '' }, {
    response_type: 'code', provider: 'authkit', client_id: CLIENT, redirect_uri: `${ORIGIN}/auth/callback`, state: '', code_challenge: '', code_challenge_method: 'S256',
  });
  assert.match(start.headers.getSetCookie()[0], /^__Host-vc_login=[^;]+; Path=\/; Secure; HttpOnly; SameSite=Lax; Max-Age=600$/);

  const lines2 = await logged(async () => { done = await w.get(`/auth/callback?code=CODE-TEST&state=${query.state}`); });
  assert.equal(done.status, 303);
  assert.equal(done.headers.get('location'), '/');
  assert.match(done.headers.getSetCookie()[0], /^__Host-vc_session=[^;]+; Path=\/; Secure; HttpOnly; SameSite=Lax$/);
  assert.equal(w.jar.has(LOGIN_COOKIE), false);
  const { code_verifier: verifier, ...exchange } = w.calls[0].body;
  assert.deepEqual(exchange, { client_id: CLIENT, client_secret: API_KEY, grant_type: 'authorization_code', code: 'CODE-TEST' });
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  assert.equal(Buffer.from(digest).toString('base64url'), query.code_challenge);

  const me = await w.get('/api/me');
  assert.deepEqual(await me.json(), { email: 'denis@example.com', lang: 'de', logout: true });
  const visible = lines + lines2 + [...w.jar.values()].join() + target.href;
  for (const secret of ['refresh-TEST', 'eyJhbGciOiJSUzI1NiI', API_KEY, verifier]) assert.ok(!visible.includes(secret), secret);
});

test('ohne Sitzung: Seite führt zur Anmeldung, Abrufe bekommen 403, nichts wird gelesen', async () => {
  const w = setup();
  const nav = { headers: { 'Sec-Fetch-Mode': 'navigate' } };
  const page = await w.get('/', nav);
  assert.deepEqual([page.status, page.headers.get('location')], [302, '/auth/login']);
  for (const path of ['/', '/app.js', '/api/summary']) assert.equal((await w.get(path)).status, 403, path);
  assert.equal((await w.get('/api/summary', nav)).status, 403);
  // Das Access-Token einer Person öffnet nichts mehr, auch nicht die Status-Adresse.
  const person = { headers: { 'Cf-Access-Jwt-Assertion': await access.sign() } };
  for (const path of ['/api/me', '/api/status']) assert.equal((await w.get(path, person)).status, 403, path);
  assert.equal(w.assetRequests.length + w.calls.length, 0);
});

test('falscher, fehlender oder fremder state: kein Austausch mit WorkOS', async () => {
  const w = setup();
  const target = new URL((await w.get('/auth/login')).headers.get('location')!);
  const good = target.searchParams.get('state');
  const kept = w.jar.get(LOGIN_COOKIE)!;
  for (const [query, cookie] of [['code=C&state=falsch', kept], ['code=C', kept], [`code=C&state=${good}`, ''], [`code=C&state=${good}`, `${kept.slice(0, -2)}xx`], [`error=access_denied&state=${good}`, kept]]) {
    w.jar.set(LOGIN_COOKIE, cookie);
    const response = await w.get(`/auth/callback?${query}`);
    assert.equal(response.status, 403, query);
    assert.equal(w.jar.has(SESSION_COOKIE), false);
  }
  assert.equal(w.calls.length, 0);
});

test('keine offene Weiterleitung: Das Ziel nach der Anmeldung steht fest', async () => {
  const w = setup();
  const start = await w.get('/auth/login?next=https://fremd.example.com&return_to=//fremd.example.com');
  assert.ok(!start.headers.get('location')!.includes('fremd'));
  const state = new URL(start.headers.get('location')!).searchParams.get('state');
  const done = await w.get(`/auth/callback?code=C&state=${state}&next=https://fremd.example.com&return_to=//fremd.example.com`);
  assert.equal(done.headers.get('location'), '/');
});

test('wer nicht hineindarf, bekommt keine Sitzung', async () => {
  const user = { id: USER, email: 'denis@example.com', email_verified: true };
  const cases: [string, Partial<World>][] = [
    ['email_not_allowed', { user: { ...user, email: 'fremd@example.com' } }],
    ['email_not_verified', { user: { ...user, email_verified: false } }],
    ['login_wrong_user', { user: { ...user, id: 'user_ANDERE' } }],
    ['second_factor_missing', { factors: [] }],
    ['login_method_not_allowed', { method: 'SSO' }],
    ['login_method_not_allowed', { method: 'MigratedSession' }],
    ['login_method_not_allowed', { method: undefined }],
    ['login_impersonation', { extra: { impersonator: { email: 'team@example.com' } } }],
    ['login_impersonation', { token: await accessToken({ act: { sub: 'team@example.com' } }) }],
    ['login_wrong_client', { token: await accessToken({ client_id: 'client_ANDERE' }) }],
    ['ERR_JWT_CLAIM_VALIDATION_FAILED', { token: await accessToken({}, { issuer: 'https://fremd.example.com' }) }],
    ['ERR_JWS_SIGNATURE_VERIFICATION_FAILED', { token: await accessToken({}, { key: foreign.privateKey }) }],
    ['login_expired', { token: await accessToken({}, { ageS: 7200 }) }],
    ['ERR_JOSE_NOT_SUPPORTED', { token: await new SignJWT({ sub: USER, sid: 's', client_id: CLIENT }).setProtectedHeader({ alg: 'HS256', kid: 'k1' }).setIssuer(ISSUER).setIssuedAt().setExpirationTime('5m').sign(new Uint8Array(32)) }],
    ['ERR_JOSE_NOT_SUPPORTED', { token: new UnsecuredJWT({ sub: USER, sid: 's', client_id: CLIENT }).setIssuer(ISSUER).setIssuedAt().setExpirationTime('5m').encode() }],
    ['login_cookie_too_large', { token: await accessToken({ roles: 'x'.repeat(2500) }) }],
  ];
  for (const [reason, over] of cases) {
    const w = setup({}, over);
    let response!: Response;
    const lines = await logged(async () => { response = await w.login(); });
    assert.equal(response.status, 403, reason);
    assert.ok(lines.includes(`"reason":"${reason}"`), `${reason}: ${lines}`);
    assert.ok(!lines.includes('fremd@example.com'));
    assert.equal(w.jar.has(SESSION_COOKIE), false, reason);
  }
  // Ein Passkey erfüllt die Pflicht selbst; der Link auf der Absage beendet die Sitzung bei WorkOS.
  assert.equal((await setup({}, { method: 'Passkey', factors: [] }).login()).status, 303);
  const text = await (await setup({}, { factors: [] }).login()).text();
  assert.match(text, /href="https:\/\/api\.workos\.com\/user_management\/sessions\/logout\?session_id=session_TEST&amp;return_to=/);
});

test('gefälschte, vertauschte und mit fremdem Schlüssel erzeugte Cookies gelten nicht', async () => {
  const w = setup();
  const loginCookie = (await w.get('/auth/login'), w.jar.get(LOGIN_COOKIE)!);
  await w.login();
  const good = w.jar.get(SESSION_COOKIE)!;
  const other = setup({ WORKOS_COOKIE_KEY: 'B'.repeat(43) });
  await other.login();
  for (const bad of ['', 'x', loginCookie, `${good.slice(0, -4)}AAAA`, await accessToken(), other.jar.get(SESSION_COOKIE)!]) {
    w.jar.set(SESSION_COOKIE, bad);
    assert.equal((await w.get('/api/me')).status, 403);
  }
  w.jar.set(SESSION_COOKIE, good);
  assert.equal((await w.get('/api/me')).status, 200);
});

/** Sitzung, deren Zugriffstoken gerade zu alt geworden ist: Beim Anmelden war es noch gültig. */
async function agedSession(over: Partial<World> = {}) {
  const w = setup({}, { token: await accessToken({}, { ageS: MAX_TOKEN_AGE_S - 1 }), ...over });
  assert.equal((await w.login()).status, 303);
  const realNow = Date.now;
  return { ...w, later: async <T>(run: () => Promise<T>): Promise<T> => {
    // jose liest die Uhr über `new Date()`, nur diese wird verstellt.
    const RealDate = Date;
    const shift = 60_000;
    globalThis.Date = class extends RealDate {
      constructor(...args: unknown[]) { super(...(args.length ? args : [realNow() + shift]) as [number]); }
      static now() { return realNow() + shift; }
    } as DateConstructor;
    try { return await run(); } finally { globalThis.Date = RealDate; }
  } };
}

test('Erneuerung: zwei gleichzeitige Anfragen, ein Austausch, beide kommen durch; auch getrennt bleibt die Sitzung bestehen', async () => {
  const w = await agedSession();
  await w.later(async () => {
    const before = w.jar.get(SESSION_COOKIE)!;
    const [a, b] = await Promise.all([w.send('/api/me'), w.send('/api/me')]);
    assert.deepEqual([a.status, b.status], [200, 200]);
    assert.equal(w.calls.filter((c) => c.body.grant_type === 'refresh_token').length, 1);
    for (const response of [a, b]) assert.match(response.headers.getSetCookie()[0], /^__Host-vc_session=[^;]+; Path=\/; Secure; HttpOnly; SameSite=Lax$/);
    // Zweite Worker-Instanz mit demselben alten Cookie: eigener Austausch, gleiches Ergebnis.
    const c = await w.get('/api/me');
    assert.equal(c.status, 200);
    assert.notEqual(w.jar.get(SESSION_COOKIE), before);
    // Mit dem neuen Cookie ist kein weiterer Austausch nötig.
    const count = w.calls.length;
    const d = await w.get('/api/me');
    assert.equal(d.status, 200);
    assert.deepEqual([w.calls.length, d.headers.getSetCookie()], [count, []]);
  });
});

test('gesperrte Person: ALLOWED_EMAILS wirkt sofort, der Widerruf bei WorkOS nach höchstens fünf Minuten', async () => {
  const w = await agedSession({ refresh: async () => Response.json({ error: 'invalid_grant' }, { status: 400 }) });
  assert.equal((await w.get('/api/me')).status, 200); // Token noch keine fünf Minuten alt
  await w.later(async () => assert.equal((await w.get('/api/me')).status, 403));
  w.env.ALLOWED_EMAILS = 'adel@example.com';
  const calls = w.calls.length;
  assert.equal((await w.get('/api/me')).status, 403);
  assert.equal(w.calls.length, calls);
});

test('Erneuerung liefert andere Person, fremde Adresse oder Impersonation: abgewiesen', async () => {
  const mail = { id: USER, email: 'fremd@example.com', email_verified: true };
  const bodies = [
    { user: { ...mail, id: 'user_ANDERE', email: 'adel@example.com' }, access_token: await accessToken({ sub: 'user_ANDERE' }) },
    { user: mail, access_token: await accessToken() },
    { user: { ...mail, email: 'denis@example.com' }, access_token: await accessToken({ act: { sub: 'x' } }) },
  ];
  for (const body of bodies) {
    const w = await agedSession({ refresh: async () => Response.json({ ...body, refresh_token: 'r' }) });
    const response = await w.later(() => w.get('/api/me'));
    assert.deepEqual([response.status, response.headers.getSetCookie()], [403, [`${SESSION_COOKIE}=; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=0`]]);
    assert.equal(w.jar.has(SESSION_COOKIE), false);
  }
});

test('WorkOS nicht erreichbar: zu (503), aber nicht abgemeldet', async () => {
  for (const refresh of [async () => new Response('', { status: 500 }), async () => new Response('', { status: 429 }), async () => { throw new TypeError('Netz'); }]) {
    const w = await agedSession({ refresh });
    const response = await w.later(() => w.get('/', { headers: { 'Sec-Fetch-Mode': 'navigate' } }));
    assert.deepEqual([response.status, response.headers.getSetCookie()], [503, []]);
    assert.equal(w.jar.has(SESSION_COOKIE), true);
  }
});

test('Abmelden: nur vom eigenen Ursprung, löscht das Cookie und beendet die WorkOS-Sitzung', async () => {
  const w = setup();
  await w.login();
  const post = (headers: Record<string, string>) => w.get('/auth/logout', { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: '{}' });
  for (const headers of [{}, { Origin: 'https://fremd.example.com' }]) assert.equal((await post(headers as Record<string, string>)).status, 403);
  assert.equal((await w.get('/auth/logout')).status, 405);
  assert.equal(w.jar.has(SESSION_COOKIE), true);
  const response = await post({ Origin: ORIGIN });
  assert.deepEqual(await response.json(), {
    url: `https://api.workos.com/user_management/sessions/logout?session_id=session_TEST&return_to=${encodeURIComponent(`${ORIGIN}/auth/signed-out`)}`,
  });
  assert.equal(w.jar.has(SESSION_COOKIE), false);
  assert.equal((await w.get('/api/me')).status, 403);
  assert.equal((await w.get('/auth/signed-out')).status, 200); // keine Weiterleitung, sonst wäre man gleich wieder drin
});

test('Abmelden während einer Erneuerung hält: Die späte Antwort öffnet die Sitzung nicht wieder, eine neue Anmeldung schon', async () => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const w = await agedSession({ refresh: async () => { await gate; return w.answer(await accessToken()); } });
  await w.later(async () => {
    const late = w.get('/api/me');
    while (!w.calls.some((c) => c.body.grant_type === 'refresh_token')) await new Promise((resolve) => setTimeout(resolve, 1));
    const out = await w.get('/auth/logout', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: ORIGIN }, body: '{}' });
    assert.equal(out.status, 200);
    release();
    await late;
    assert.equal(w.jar.has(SESSION_COOKIE), true); // das Cookie der späten Antwort liegt im Browser
    const count = w.calls.length;
    for (const path of ['/api/me', '/api/summary']) assert.equal((await w.get(path)).status, 403, path);
    assert.equal(w.calls.length, count);
    // Auch wenn WorkOS dieselbe Sitzung noch kennt (Browser vor der Abmeldeseite geschlossen), geht eine neue Anmeldung.
    w.world.token = await accessToken();
    assert.equal((await w.login()).status, 303);
    assert.equal((await w.get('/api/me')).status, 200);
  });
});

test('Erneuerung mit zu großem Token: abgewiesen und gemeldet, keine Dauerschleife bei WorkOS', async () => {
  const w = await agedSession({ refresh: async () => w.answer(await accessToken({ roles: 'x'.repeat(2500) })) });
  await w.later(async () => {
    let first!: Response;
    const lines = await logged(async () => { first = await w.get('/api/me'); });
    assert.equal(first.status, 403);
    assert.ok(lines.includes('"reason":"login_cookie_too_large"'), lines);
    const count = w.calls.length;
    assert.equal((await w.get('/api/me')).status, 403);
    assert.equal(w.calls.length, count);
  });
});

test('unerwartete Antworten von WorkOS mit Status 200: zu (503), nichts daraus im Log', async () => {
  const text = 'koeder@example.com';
  const check = async (run: () => Promise<Response>, name: string): Promise<Response> => {
    let response!: Response;
    const lines = await logged(async () => { response = await run(); });
    assert.equal(response.status, 503, name);
    assert.ok(lines.includes('"reason":"login_unavailable"') && !lines.includes(text), `${name}: ${lines}`);
    return response;
  };
  const factors = [null, text, [], {}, { data: text }, { data: {} }].map((value) => ({ auth_factors: value }));
  for (const raw of [{ authenticate: null }, { authenticate: text }, { authenticate: 7 }, ...factors]) {
    const w = setup({}, { raw });
    const response = await check(() => w.login(), JSON.stringify(raw));
    assert.match(await response.text(), /sessions\/logout|href="\/auth\/login"/);
    assert.equal(w.jar.size, 0);
  }
  assert.equal((await setup({}, { factors: [null] }).login()).status, 403);
  for (const value of [null, text]) {
    const w = await agedSession({ refresh: async () => Response.json(value) });
    await w.later(() => check(() => w.get('/api/me'), `Erneuerung ${value}`));
    assert.equal(w.jar.has(SESSION_COOKIE), true);
  }
});

test('Schreibwege bleiben mit gültiger Sitzung gegen fremde Seiten geschützt', async () => {
  const w = setup();
  await w.login();
  for (const path of ['/api/control', '/api/leads', '/api/campaign-import', '/api/evaluation/ask']) {
    for (const origin of [undefined, 'https://fremd.example.com', 'null']) {
      const response = await w.get(path, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(origin && { Origin: origin }) }, body: '{}' });
      assert.deepEqual([response.status, (await response.json() as { code: string }).code], [403, 'bad_origin'], path);
    }
  }
});

test('eingeschaltet, aber unvollständig oder falsch: alles zu (503)', async () => {
  const service = await access.sign({ type: 'app', sub: '', common_name: STATUS_CLIENT_ID });
  const broken = [
    ...['WORKOS_CLIENT_ID', 'WORKOS_API_KEY', 'WORKOS_ISSUER', 'WORKOS_COOKIE_KEY', 'ALLOWED_EMAILS'].map((name) => ({ [name]: undefined })),
    { LOGIN_PROVIDER: 'WorkOS' }, { LOGIN_PROVIDER: 'aus' }, { WORKOS_COOKIE_KEY: 'zu-kurz' }, { WORKOS_ISSUER: 'http://api.workos.com' },
  ];
  for (const over of broken) {
    const w = setup({ AGENT_KEYS: `live-status=${KEY_HASH}`, ...over });
    for (const path of ['/', '/api/me', '/api/status', '/mcp', '/auth/login', '/auth/callback']) {
      const response = await w.get(path, { headers: { Authorization: `Bearer ${KEY}`, 'Cf-Access-Jwt-Assertion': service, 'Sec-Fetch-Mode': 'navigate' } });
      assert.equal(response.status, 503, `${JSON.stringify(over)} ${path}`);
    }
  }
});

test('Live-Status und Agenten kommen weiter mit ihrem Access-Service-Token herein, sonst nirgends', async () => {
  const w = setup({ AGENT_CLIENT_IDS: 'backup=agent-test.access', MCP_LIMIT: { limit: async () => ({ success: true }) } });
  const as = async (common_name: string) => ({ 'Cf-Access-Jwt-Assertion': await access.sign({ type: 'app', sub: '', common_name }) });
  const status = await as(STATUS_CLIENT_ID);
  assert.equal((await w.get('/api/status', { headers: status })).status, 200);
  assert.equal((await w.get('/api/summary', { headers: status })).status, 403);
  assert.equal((await w.get('/api/status', { headers: await as('fremd.access') })).status, 403);
  assert.notEqual((await w.get('/mcp', { method: 'POST', headers: await as('agent-test.access'), body: '{}' })).status, 403);
  assert.equal((await w.get('/mcp', { method: 'POST', headers: status, body: '{}' })).status, 403);
  // Eine angemeldete Person darf den Status lesen, /mcp nicht.
  await w.login();
  assert.equal((await w.get('/api/status')).status, 200);
  assert.equal((await w.get('/mcp', { method: 'POST', body: '{}' })).status, 403);
});

test('#847 Betrieb ohne Access: Personen über WorkOS, Live-Status mit eigenem Schlüssel, alles andere zu', async () => {
  const w = setup({ TEAM_DOMAIN: undefined, POLICY_AUD: undefined, STATUS_CLIENT_ID: undefined, AGENT_KEYS: `live-status=${KEY_HASH}` });
  const key = { headers: { Authorization: `Bearer ${KEY}` } };
  assert.equal((await w.get('/api/status', key)).status, 200);
  for (const path of ['/', '/api/me', '/api/summary', '/mcp']) assert.equal((await w.get(path, key)).status, 403, path);
  assert.equal((await w.get('/api/status')).status, 403);
  assert.equal((await w.login()).status, 303);
  assert.equal((await w.get('/api/me')).status, 200);
  // Eine Sitzung rettet keinen falschen Schlüssel.
  assert.equal((await w.get('/api/status', { headers: { Authorization: `Bearer ${'z'.repeat(64)}` } })).status, 403);
  // Rückweg in falscher Reihenfolge (LOGIN_PROVIDER gelöscht, Access noch aus): zu, nicht offen.
  const open = setup({ LOGIN_PROVIDER: undefined });
  for (const path of ['/', '/api/me', '/api/summary', '/api/status', '/mcp']) assert.notEqual((await open.get(path)).status, 200, path);
});

test('ohne LOGIN_PROVIDER: unverändert Cloudflare Access, die neuen Adressen gibt es nicht', async () => {
  const on = setup();
  await on.login();
  const w = setup({ LOGIN_PROVIDER: undefined });
  const headers = { 'Cf-Access-Jwt-Assertion': await access.sign() };
  assert.deepEqual(await (await w.get('/api/me', { headers })).json(), { email: 'denis@example.com', lang: 'de' });
  // Eine WorkOS-Sitzung zählt hier nicht, und niemand wird umgeleitet.
  w.jar.set(SESSION_COOKIE, on.jar.get(SESSION_COOKIE)!);
  const page = await w.get('/', { headers: { 'Sec-Fetch-Mode': 'navigate' } });
  assert.equal(page.status, 403);
  assert.equal(await page.text(), 'Kein Zugriff. Bitte über Cloudflare Access anmelden.');
  assert.equal((await w.get('/auth/login')).status, 403);
  await w.get('/auth/login', { headers });
  assert.deepEqual(w.assetRequests, ['/auth/login']); // wie jede unbekannte Adresse bisher
  assert.equal(w.calls.length, 0);
});

test('Knopf „Abmelden“: nur mit eigener Anmeldung sichtbar, folgt der Adresse des Servers', async () => {
  const js = readFileSync(new URL('../public/logout.js', import.meta.url), 'utf8');
  const run = async (me: object, logout: Response) => {
    let click = async () => {};
    const button = { hidden: true, disabled: false, textContent: '', dataset: {} as Record<string, string>, addEventListener: (_: string, f: () => Promise<void>) => { click = f; } };
    const went: string[] = [];
    vm.runInNewContext(js, {
      document: { getElementById: () => button }, location: { assign: (url: string) => went.push(url) }, t: (key: string) => key,
      fetch: async (url: string) => (url === '/api/me' ? Response.json(me) : logout),
    });
    await new Promise((resolve) => setTimeout(resolve, 5));
    if (!button.hidden) await click();
    return { button, went };
  };
  assert.equal((await run({ email: 'a@example.com' }, new Response())).button.hidden, true);
  assert.deepEqual((await run({ logout: true }, Response.json({ url: '/ziel' }))).went, ['/ziel']);
  const failed = await run({ logout: true }, new Response('', { status: 500 }));
  assert.deepEqual([failed.went, failed.button.disabled, failed.button.textContent], [[], false, 'app.logoutFailed']);
});
