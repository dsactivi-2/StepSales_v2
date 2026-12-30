// Tests für den MCP-Zugang der Agenten (#835, ADR-0043): Zugang, Sperren, Protokoll, Grenzen und keine Personendaten.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { afterEach, before, beforeEach, mock, test } from 'node:test';

import { agentClientIds } from '../src/access.ts';
import { TABLES } from '../src/airtable.ts';
import { handle, resetStateForTests } from '../src/index.ts';
import { MCP_MAX_BYTES, MCP_TTL_MS, resetMcpCache } from '../src/mcp.ts';
import { CONTENT_MARKERS, makeEnv, makeKeys, mockAirtable, SECRET_MARKERS, type Keys } from './helpers.ts';

const NOW = new Date('2026-12-29T09:00:00.000Z');
const V = '2026-07-28';
const AGENTS = 'backup=aaa111.access, bericht=bbb222.access';
const TOOLS = ['status', 'open_errors', 'metrics', 'campaigns'];
let keys: Keys;
let lines: string[];

before(async () => {
  keys = await makeKeys();
});
beforeEach(() => {
  resetStateForTests();
  lines = [];
  for (const level of ['log', 'error'] as const) mock.method(console, level, (line: string) => { lines.push(line); });
});
afterEach(() => mock.restoreAll());

const service = (id: string) => keys.sign({ type: 'app', common_name: id, sub: '' });
const accessLog = () => lines.map((l) => JSON.parse(l)).filter((l) => l.message === 'mcp_access');

function setup(over: Record<string, unknown> = {}, adjust?: Parameters<typeof mockAirtable>[1]) {
  const airtable = mockAirtable(NOW, adjust);
  const limited: string[] = [];
  const { env, assetRequests } = makeEnv({
    AGENT_CLIENT_IDS: AGENTS, STATUS_CLIENT_ID: 'status.access',
    MCP_LIMIT: { limit: async ({ key }: { key: string }) => { limited.push(key); return { success: true }; } },
    ...over,
  });
  let now = NOW;
  const send = (path: string, token: string | null, init: RequestInit = {}, host = 'https://dashboard.example.com') =>
    handle(new Request(host + path, { ...init, headers: { ...(token && { 'Cf-Access-Jwt-Assertion': token }), ...(init.headers as Record<string, string>) } }), env, {
      now: () => now, fetchImpl: airtable.fetchImpl, sleep: async () => {}, keyResolver: keys.resolver,
    });
  /** Eine gültige Anfrage nach Fassung 2026-07-28; `headers` und `body` überschreiben einzelne Teile. */
  const rpc = async (method: string, params: Record<string, unknown> = {}, o: { token?: string | null; headers?: Record<string, string | undefined>; body?: unknown } = {}) => {
    const headers = Object.fromEntries(Object.entries({
      'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', 'MCP-Protocol-Version': V, 'Mcp-Method': method,
      ...(typeof params.name === 'string' && { 'Mcp-Name': params.name }), ...o.headers,
    }).filter(([, value]) => value !== undefined)) as Record<string, string>;
    const _meta = { 'io.modelcontextprotocol/protocolVersion': V, 'io.modelcontextprotocol/clientCapabilities': {} };
    const body = o.body ?? { jsonrpc: '2.0', id: 1, method, params: { _meta, ...params } };
    const response = await send('/mcp', o.token === undefined ? await service('aaa111.access') : o.token, { method: 'POST', headers, body: typeof body === 'string' ? body : JSON.stringify(body) });
    const text = await response.text();
    return { status: response.status, headers: response.headers, text, json: text.startsWith('{') ? JSON.parse(text) : null };
  };
  const call = async (name: string, o: Parameters<typeof rpc>[2] = {}) => rpc('tools/call', { name }, o);
  return { airtable, assetRequests, limited, send, rpc, call, later: (ms: number) => { now = new Date(NOW.getTime() + ms); } };
}

test('Agent liest Status, Fehler, Kennzahlen und Kampagnen; genau vier Werkzeuge, alle nur lesend', async () => {
  const t = setup();
  const discover = await t.rpc('server/discover');
  assert.deepEqual(discover.json.result.supportedVersions, [V]);
  assert.deepEqual(discover.json.result.capabilities, { tools: {} });
  const list = await t.rpc('tools/list');
  assert.deepEqual(list.json.result.tools.map((x: { name: string }) => x.name), TOOLS);
  for (const tool of list.json.result.tools) {
    assert.equal(tool.annotations.readOnlyHint, true);
    assert.deepEqual(tool.inputSchema, { type: 'object', additionalProperties: false });
  }

  const data: Record<string, any> = {};
  for (const name of TOOLS) {
    const { status, headers, json } = await t.call(name);
    assert.equal(status, 200);
    assert.equal(headers.get('content-type'), 'application/json');
    assert.equal(headers.get('cache-control'), 'no-store');
    assert.equal(json.id, 1);
    assert.equal(json.result.resultType, 'complete');
    assert.equal(json.result.isError, false);
    data[name] = json.result.structuredContent;
    assert.deepEqual(JSON.parse(json.result.content[0].text), data[name]);
    assert.equal(data[name].scope, 'all');
    assert.equal(data[name].stale, false);
  }
  assert.deepEqual([data.status.dialing.state, data.status.dialing.reasonCode, data.status.dialing.timezone], ['stopped', 'kill_switch', 'Europe/Berlin']);
  assert.equal(data.status.lines.configured, 2);
  assert.deepEqual(data.open_errors.open, { critical: 0, error: 1, warn: 0, info: 0 });
  assert.deepEqual(data.open_errors.items, [{ id: 'recTESTERR1', time: '2026-12-29T08:55:00.000Z', level: 'error', source: 'n8n', alertSent: false }]);
  assert.equal(data.metrics.calls.today.total, 2);
  assert.deepEqual(data.metrics.payments.byStatus, { pending: 1, paid: 1 });
  assert.deepEqual(data.campaigns.campaigns.map((c: any) => [c.status, c.phase]), [['Aktiv', 'running'], ['Entwurf', 'draft']]);
  // Dieselbe Rechnung wie die Oberfläche.
  const summary: any = await (await t.send('/api/summary', await keys.sign())).json();
  assert.deepEqual(data.metrics.calls.today, summary.calls.today);
  // Airtable wird nur gelesen: Listen-Abfragen, kein Schreiben.
  assert.ok(t.airtable.calls.every((c) => c.method === 'POST' && !('records' in c.body)));
});

test('Jeder Agent hat eine eigene Kennung; ein gesperrter und ein unbekannter Agent werden abgewiesen', async () => {
  const both = setup();
  assert.equal((await both.call('status', { token: await service('bbb222.access') })).status, 200);
  assert.deepEqual(both.limited, ['bericht']);
  // „bericht“ gesperrt: Eintrag entfernt. „backup“ läuft weiter.
  const t = setup({ AGENT_CLIENT_IDS: 'backup=aaa111.access' });
  assert.equal((await t.call('status')).status, 200);
  const reads = t.airtable.calls.length;
  for (const id of ['bbb222.access', 'fremd.access', 'status.access', 'backup', '']) {
    const denied = await t.call('status', { token: await service(id) });
    assert.equal(denied.status, 403, id);
    assert.equal(denied.json, null);
  }
  assert.equal((await t.call('status', { token: null })).status, 403);
  assert.equal((await t.call('status', { token: await keys.sign({ type: 'org', common_name: 'aaa111.access', sub: '' }) })).status, 403);
  assert.equal((await t.call('status', { token: await keys.sign({ type: 'app', common_name: 'aaa111.access', sub: 'user-1' }) })).status, 403);
  assert.equal(t.airtable.calls.length, reads);
  assert.ok(lines.some((l) => JSON.parse(l).reason === 'agent_not_allowed'));
});

test('Ohne gültige Liste der Agenten bleibt /mcp zu, der Rest des Dashboards läuft', async () => {
  for (const AGENT_CLIENT_IDS of [
    undefined, '', ' ', 'aaa111.access', '=aaa111.access', 'backup=', 'backup=aaa111.access,', 'a@example.com=aaa111.access', 'Backup=aaa111.access',
    'backup=aaa111.access,backup=bbb222.access', 'backup=aaa111.access,zwei=aaa111.access', 'backup=aaa111.access,live=status.access',
  ]) {
    assert.equal(agentClientIds({ AGENT_CLIENT_IDS, STATUS_CLIENT_ID: 'status.access' }), null, String(AGENT_CLIENT_IDS));
    const t = setup({ AGENT_CLIENT_IDS });
    assert.equal((await t.call('status')).status, 503);
    assert.equal(t.airtable.calls.length, 0);
    assert.equal((await t.send('/api/me', await keys.sign())).status, 200);
  }
});

test('Agent-Token gilt auf keiner anderen Adresse, Personen und Live-Status bleiben wie bisher', async () => {
  const t = setup();
  const agent = await service('aaa111.access');
  for (const path of ['/', '/mcp/', '/MCP', '/index.html', '/api/me', '/api/summary', '/api/status', '/api/live', '/api/control/options', '/api/campaigns', '/api/leads', '/api/calls', '/api/setup', '/api/mcp']) {
    assert.equal((await t.send(path, agent)).status, 403, path);
  }
  const write = { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'https://dashboard.example.com' }, body: JSON.stringify({ action: 'dial_off' }) };
  for (const path of ['/api/control', '/api/campaign-import']) assert.equal((await t.send(path, agent, write)).status, 403, path);
  assert.equal(t.airtable.calls.length + t.assetRequests.length, 0);

  const person = await keys.sign();
  assert.equal((await t.send('/api/me', person)).status, 200);
  assert.equal((await t.send('/', person)).status, 200);
  // Auf /mcp braucht jeder Zugriff eine Agentenkennung: keine Personen, auch nicht lokal ohne Login.
  assert.equal((await t.call('status', { token: person })).status, 403);
  const local = setup({ DEV_NO_AUTH: 'true' });
  assert.equal((await local.send('/mcp', null, { method: 'POST' }, 'http://localhost')).status, 403);
});

test('#847 eigener Schlüssel statt Access: je Agent, einzeln sperrbar, im Protokoll, nur auf seinen Adressen', async () => {
  const [backup, bericht, live] = ['TEST-a', 'TEST-b', 'TEST-c'].map((start) => start.padEnd(64, 'x'));
  const hash = (key: string) => createHash('sha256').update(key).digest('hex');
  const all = `backup=${hash(backup)}, bericht=${hash(bericht)}, live-status=${hash(live)}`;
  const bearer = (key: string) => ({ Authorization: `Bearer ${key}` });
  // Ohne jede Access-Einstellung, so wie nach dem Abschalten.
  const off = { TEAM_DOMAIN: undefined, POLICY_AUD: undefined, AGENT_CLIENT_IDS: undefined, STATUS_CLIENT_ID: undefined };
  const t = setup({ ...off, AGENT_KEYS: all });
  const status = async (w: typeof t, key: string, token: string | null = null) => (await w.call('status', { token, headers: bearer(key) })).status;
  assert.deepEqual([await status(t, backup), await status(t, bericht)], [200, 200]);
  assert.deepEqual(t.limited, ['backup', 'bericht']);
  assert.deepEqual(accessLog().map((l) => l.agent), ['backup', 'bericht']);
  assert.equal((await t.send('/api/status', null, { headers: bearer(live) })).status, 200);

  // Falsch, zu kurz, der Hash selbst, der Schlüssel des Live-Status und andere Schreibweisen gelten nicht.
  const reads = t.airtable.calls.length;
  for (const key of ['z'.repeat(64), 'kurz', hash(backup), live, '', `${backup} `.repeat(2)]) assert.equal(await status(t, key), 403, key);
  assert.equal((await t.call('status', { token: null, headers: { Authorization: `Basic ${backup}` } })).status, 403);
  assert.equal((await t.send('/api/status', null, { headers: bearer(backup) })).status, 403);
  for (const path of ['/', '/api/me', '/api/summary', '/api/leads', '/api/control/options']) {
    for (const key of [backup, live]) assert.notEqual((await t.send(path, null, { headers: bearer(key) })).status, 200, path);
  }
  assert.notEqual((await t.send(`/api/status?key=${live}`, null)).status, 200);
  assert.equal(t.airtable.calls.length + t.assetRequests.length, reads);

  // „bericht“ gesperrt, „backup“ läuft weiter.
  const locked = setup({ ...off, AGENT_KEYS: `backup=${hash(backup)}` });
  assert.deepEqual([await status(locked, backup), await status(locked, bericht)], [200, 403]);

  // Mit Access davor entscheidet trotzdem der Schlüssel; ohne Schlüssel bleibt der Weg über Access wie bisher.
  const both = setup({ AGENT_KEYS: all });
  const token = await service('aaa111.access');
  assert.deepEqual([await status(both, 'z'.repeat(64), token), (await both.call('status')).status], [403, 200]);

  // Kein AGENT_KEYS: Der Header zählt nicht. Fehlerhaft: zu, auch für richtige Schlüssel.
  const none = setup();
  assert.deepEqual([await status(none, backup), await status(none, 'kurz', token)], [403, 200]);
  for (const AGENT_KEYS of [' ', `backup=${backup}`, `${all},`, `backup=${hash(backup)},zwei=${hash(backup)}`, `backup=${hash(backup)},backup=${hash(bericht)}`, `backup=${hash(backup).toUpperCase()}`]) {
    const w = setup({ AGENT_KEYS });
    assert.equal(await status(w, backup), 503, AGENT_KEYS);
    assert.equal(w.airtable.calls.length, 0);
    assert.equal((await w.call('status')).status, 200, 'Access-Weg unberührt');
  }
  for (const secret of [backup, bericht, live, hash(backup)]) assert.ok(!lines.join().includes(secret));
});

test('Köder in jeder Quelle: keine Nummer, kein Name, keine Mail, kein Transkript, kein Freitext in Antwort oder Protokoll', async () => {
  const BAIT = ['+4930123456789', '4930123456789', 'Erika', 'ERIKA', 'Musterfrau', 'KOEDER', 'koeder@example.com'];
  const poison = 'KOEDER Erika Musterfrau +4930123456789 koeder@example.com';
  const t = setup({}, (data) => {
    // Jedes Textfeld jeder Tabelle wird zum Köder, auch Auswahlfelder und Zeitangaben; Verknüpfungen, Zahlen und Haken bleiben.
    for (const [table, pages] of Object.entries(data)) {
      for (const record of pages.flat()) {
        if (table === TABLES.config) {
          if (!['dial_enabled', 'test_mode', 'max_parallel_calls'].includes(String(record.fields['Schlüssel']))) record.fields['Wert'] = poison;
          continue;
        }
        for (const [field, value] of Object.entries(record.fields)) if (typeof value === 'string') record.fields[field] = poison;
      }
    }
    const config = data[TABLES.config][0];
    for (const key of ['call_window_start', 'call_window_end', 'call_days', 'sperrtage']) config.push({ id: `recCFG${key}`, fields: { Schlüssel: key, Wert: poison } });
    // Gültige Zeiten, sonst zählt der Anruf nicht; der Rest bleibt Köder.
    for (const record of data[TABLES.calls][0]) record.fields.Start = NOW.toISOString();
    // Gültige Kampagnen-ID mit Personennamen: Der Worker kann sie nicht erkennen, also darf sie nie erscheinen.
    data[TABLES.campaigns][0][0].fields['Kampagnen-ID'] = 'ERIKA_MUSTERFRAU';
    data[TABLES.errors][0].push({ id: 'recTESTERR3', fields: { Kurztext: poison, Meldung: poison, Workflow: poison, 'Lead-ID': poison, 'Call-ID': poison, Stufe: 'error', Quelle: 'n8n', Zeit: NOW.toISOString() } });
  });
  let all = '';
  for (const name of TOOLS) {
    const { json, text } = await t.call(name);
    assert.equal(json.result.isError, false, name);
    all += text;
  }
  // Auch in Angaben des Agenten selbst: nichts davon kommt zurück oder ins Protokoll.
  all += (await t.rpc('tools/call', { name: poison }, { headers: { 'Mcp-Name': poison } })).text;
  all += (await t.rpc('tools/call', { name: 'status', arguments: { q: poison } })).text;
  all += (await t.rpc(poison)).text;
  const everything = all + lines.join('\n');
  for (const marker of [...BAIT, ...SECRET_MARKERS, ...CONTENT_MARKERS]) assert.ok(!everything.includes(marker), marker);
  // Die Köder waren wirklich in den Daten: unbekannte Werte zählen als „other“.
  assert.match(all, /"outcomes":\{[^}]*"other":2/);
  assert.match(all, /"id":"recTESTERR3"/);
});

test('Auch mit unveränderten Testdaten: keine Firma, kein Kampagnenname, kein Workflow und kein Kurztext', async () => {
  const t = setup();
  let all = '';
  for (const name of TOOLS) all += (await t.call(name)).text;
  for (const marker of [...SECRET_MARKERS, ...CONTENT_MARKERS, 'Musterbau', 'Beispiel AG', 'Gesperrt KG', 'TEST Kampagne', 'TEST_K1', 'TEST Dispatch-Fehler', 'Dispatcher', 'TEST Aktion', 'recTESTLEAD', 'recTESTCALL']) {
    assert.ok(!all.includes(marker), marker);
  }
});

test('Jeder Zugriff steht mit Agent und Werkzeug im Protokoll, ohne Client-ID und ohne eigenen Airtable-Aufruf', async () => {
  const t = setup();
  await t.rpc('tools/list');
  await t.call('open_errors', { token: await service('bbb222.access') });
  await t.rpc('tools/call', { name: 'loeschen' });
  await t.rpc('tools/list', {}, { headers: { 'Mcp-Method': 'tools/call' } });
  assert.deepEqual(accessLog(), [
    { message: 'mcp_access', agent: 'backup', method: 'tools/list' },
    { message: 'mcp_access', agent: 'bericht', method: 'tools/call', tool: 'open_errors' },
    { message: 'mcp_access', agent: 'backup', refused: -32602 },
    { message: 'mcp_access', agent: 'backup', refused: -32020 },
  ]);
  // Protokolliert wird vor dem Lesen.
  assert.ok(lines.findIndex((l) => l.includes('open_errors')) < lines.findIndex((l) => l.includes('airtable_refresh')));
  assert.ok(!lines.join().includes('.access'));
  assert.ok(t.airtable.calls.every((c) => c.table !== TABLES.errors || c.body.filterByFormula === 'NOT({Erledigt})'));
});

test('Transport: nur POST, eigener Ursprung, eine JSON-RPC-Nachricht, Größe begrenzt', async () => {
  const t = setup();
  const agent = await service('aaa111.access');
  for (const method of ['GET', 'DELETE', 'PUT', 'HEAD']) {
    const response = await t.send('/mcp', agent, { method });
    assert.equal(response.status, 405, method);
    assert.equal(response.headers.get('allow'), 'POST');
  }
  assert.equal((await t.rpc('tools/list', {}, { headers: { Origin: 'https://evil.example.com' } })).status, 403);
  assert.equal((await t.rpc('tools/list', {}, { headers: { Origin: 'null' } })).status, 403);
  assert.equal((await t.rpc('tools/list', {}, { headers: { Origin: 'https://dashboard.example.com' } })).status, 200);
  assert.equal((await t.rpc('tools/list', {}, { headers: { 'Content-Type': 'text/plain' } })).status, 415);
  assert.equal((await t.rpc('tools/list', {}, { body: ' '.repeat(MCP_MAX_BYTES + 1) })).status, 413);
  assert.equal((await t.rpc('tools/list', {}, { headers: { 'Content-Length': String(MCP_MAX_BYTES + 1) } })).status, 413);

  const bad = async (body: unknown, code: number) => {
    const r = await t.rpc('tools/list', {}, { body });
    assert.deepEqual([r.status, r.json.error.code, 'id' in r.json], [400, code, false], JSON.stringify(body));
  };
  await bad('{', -32700);
  await bad([], -32600);
  await bad('null', -32600);
  await bad({ jsonrpc: '1.0', id: 1, method: 'tools/list' }, -32600);
  await bad({ jsonrpc: '2.0', id: 1, result: {} }, -32600);
  await bad({ jsonrpc: '2.0', id: null, method: 'tools/list' }, -32600);
  await bad({ jsonrpc: '2.0', id: 1.5, method: 'tools/list' }, -32600);

  const notification = await t.rpc('notifications/x', {}, { body: { jsonrpc: '2.0', method: 'notifications/x' } });
  assert.deepEqual([notification.status, notification.text], [202, '']);
  assert.equal(notification.headers.get('mcp-session-id'), null);
});

test('Fassung und Header nach MCP 2026-07-28', async () => {
  const t = setup();
  const fails = async (r: Awaited<ReturnType<typeof t.rpc>>, status: number, code: number) => {
    assert.deepEqual([r.status, r.json.error.code, r.json.id], [status, code, 1]);
    return r.json.error;
  };
  await fails(await t.rpc('tools/list', {}, { headers: { 'MCP-Protocol-Version': undefined } }), 400, -32020);
  await fails(await t.rpc('tools/list', {}, { headers: { 'MCP-Protocol-Version': '2025-11-25' } }), 400, -32020);
  await fails(await t.rpc('tools/list', {}, { headers: { 'Mcp-Method': undefined } }), 400, -32020);
  await fails(await t.rpc('tools/call', { name: 'status' }, { headers: { 'Mcp-Name': 'metrics' } }), 400, -32020);
  await fails(await t.rpc('tools/call', { name: 'status' }, { headers: { 'Mcp-Name': '=?base64?%%?=' } }), 400, -32020);
  await fails(await t.rpc('tools/list', { _meta: {} }), 400, -32602);
  await fails(await t.rpc('prompts/list'), 404, -32601);
  await fails(await t.rpc('tools/call', { name: 'control' }), 400, -32602);
  const _meta = { 'io.modelcontextprotocol/protocolVersion': '2099-01-01', 'io.modelcontextprotocol/clientCapabilities': {} };
  const future = await fails(await t.rpc('tools/list', { _meta }, { headers: { 'MCP-Protocol-Version': '2099-01-01' } }), 400, -32022);
  assert.deepEqual(future.data, { supported: [V], requested: '2099-01-01' });
  // Älterer Client: erfährt aus der Antwort auf initialize, welche Fassung gilt.
  const old = await fails(await t.rpc('', {}, { headers: { 'MCP-Protocol-Version': undefined, 'Mcp-Method': undefined }, body: { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25' } } }), 400, -32022);
  assert.deepEqual(old.data, { supported: [V], requested: '2025-11-25' });
  assert.match(old.message, /2026-07-28/);

  assert.equal((await t.rpc('tools/call', { name: 'status' }, { headers: { 'Mcp-Name': `=?base64?${btoa('status')}?=` } })).json.result.isError, false);
  const args = await t.rpc('tools/call', { name: 'status', arguments: { scope: 'real' } });
  assert.deepEqual([args.status, args.json.result.isError, args.json.result.structuredContent], [200, true, { error: 'no_arguments_allowed' }]);
  assert.equal((await t.rpc('tools/call', { name: 'status', arguments: {} })).json.result.isError, false);
});

test('Zahl der Anfragen begrenzt: je Agent, ohne Begrenzer zu', async () => {
  const full = setup({ MCP_LIMIT: { limit: async ({ key }: { key: string }) => ({ success: key !== 'backup' }) } });
  const denied = await full.call('status');
  assert.deepEqual([denied.status, denied.headers.get('retry-after'), denied.json.error.code], [429, '60', 429]);
  assert.equal(full.airtable.calls.length, 0);
  assert.equal((await full.call('status', { token: await service('bbb222.access') })).status, 200);
  assert.equal((await setup({ MCP_LIMIT: undefined }).call('status')).status, 503);
  assert.equal((await setup({ MCP_LIMIT: { limit: async () => { throw new Error('KOEDER'); } } }).call('status')).status, 503);
});

test('Airtable wird geschont: alle Werkzeuge teilen einen Stand, 15 Minuten lang', async () => {
  const t = setup();
  for (const name of TOOLS) await t.call(name);
  const once = t.airtable.calls.length;
  t.later(MCP_TTL_MS - 1);
  for (const name of TOOLS) await t.call(name);
  assert.equal(t.airtable.calls.length, once);
  t.later(MCP_TTL_MS);
  await t.call('status');
  assert.ok(t.airtable.calls.length > once);
  assert.ok(once <= 48, String(once));
});

test('Auch mit Abstand zwischen den Aufrufen: Grundstand nur einmal gelesen, kein Stand älter als 15 Minuten', async () => {
  const t = setup();
  const leadReads = () => t.airtable.calls.filter((c) => c.table === TABLES.leads).length;
  // Der Stand kommt aus der Oberfläche und ist beim ersten Agenten schon 50 Sekunden alt.
  await t.send('/api/summary', await keys.sign());
  const once = leadReads();
  t.later(50_000);
  await t.call('status');
  t.later(2 * 60_000);
  await t.call('campaigns');
  assert.equal(leadReads(), once);
  t.later(MCP_TTL_MS - 1);
  const reads = t.airtable.calls.length;
  for (const name of TOOLS) assert.equal((await t.call(name)).json.result.structuredContent.dataAt, NOW.toISOString(), name);
  assert.equal(t.airtable.calls.length, reads);
  t.later(MCP_TTL_MS);
  for (const name of TOOLS) assert.equal((await t.call(name)).json.result.structuredContent.dataAt, new Date(NOW.getTime() + MCP_TTL_MS).toISOString(), name);
  assert.equal(leadReads(), 2 * once);
});

test('Zeitabhängige Zahlen gelten für die Zeit der Daten: ein gemerkter Stand kippt nicht von selbst', async () => {
  const at = (ms: number) => new Date(NOW.getTime() + ms).toISOString();
  const t = setup({}, (data) => {
    data[TABLES.calls][0].push({ id: 'recTESTCALL9', fields: { Start: at(-60_000), Testdaten: true } });
    data[TABLES.leads][0][0].fields['Reserviert bis'] = at(5 * 60_000);
  });
  const read = async () => {
    const { calls } = (await t.call('metrics')).json.result.structuredContent;
    const { lines: l } = (await t.call('status')).json.result.structuredContent;
    return [calls.today.running, calls.today.stuck, l.busy];
  };
  const first = await read();
  assert.ok(first[0] > 0 && first[2] > 0, String(first));
  t.later(MCP_TTL_MS - 1);
  assert.deepEqual(await read(), first);
});

test('Schreiben während des Lesens: der alte Stand wird nicht gemerkt', async () => {
  for (const name of ['status', 'campaigns']) {
    resetStateForTests();
    const t = setup();
    const original = t.airtable.fetchImpl;
    // Während der letzten Abfragen schreibt jemand in Voice Control (markStale ruft resetMcpCache).
    t.airtable.fetchImpl = (async (...args: Parameters<typeof fetch>) => {
      const response = await original(...args);
      resetMcpCache();
      return response;
    }) as typeof fetch;
    await t.call(name);
    t.airtable.fetchImpl = original;
    t.later(2 * 60_000);
    assert.equal((await t.call(name)).json.result.structuredContent.dataAt, new Date(NOW.getTime() + 2 * 60_000).toISOString(), name);
  }
});

test('Ausfall der Quelle: nur ein Code; ein älterer Stand ist als alt gekennzeichnet', async () => {
  const t = setup();
  t.airtable.failWith = 429;
  for (const name of TOOLS) {
    const { status, json } = await t.call(name);
    assert.deepEqual([status, json.result.isError, json.result.structuredContent], [200, true, { error: 'rate_limit' }], name);
  }
  resetStateForTests();
  t.airtable.failWith = null;
  await t.call('status');
  t.airtable.failWith = 500;
  t.later(MCP_TTL_MS);
  const old = (await t.call('status')).json.result;
  assert.deepEqual([old.isError, old.structuredContent.stale, old.structuredContent.dataAt], [false, true, NOW.toISOString()]);
  resetStateForTests();
  assert.deepEqual((await setup({ AIRTABLE_TOKEN: '' }).call('campaigns')).json.result.structuredContent, { error: 'not_configured' });
});

test('Mehr als 100 Kampagnen: die Liste ist als gekürzt gekennzeichnet; aus dem Zwischenspeicher stimmt generatedAt', async () => {
  const t = setup({}, (data) => {
    const [first] = data[TABLES.campaigns][0];
    data[TABLES.campaigns] = [0, 1].map((page) => Array.from({ length: page ? 1 : 100 }, (_, i) => ({ ...first, id: `recK${page}${String(i).padStart(12, '0')}` })));
  });
  const read = async () => (await t.call('campaigns')).json.result.structuredContent;
  const first = await read();
  assert.deepEqual([first.total, first.campaigns.length, first.truncated], [101, 100, true]);
  t.later(60_000);
  const second = await read();
  assert.equal(second.dataAt, first.dataAt);
  assert.equal(second.generatedAt, new Date(NOW.getTime() + 60_000).toISOString());
});
