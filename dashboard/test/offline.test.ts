// Offline-Sperre (#1080): Mit DEV_NO_AUTH=true erreicht der Worker nur den eigenen Rechner. Alle Schlüssel und Adressen sind erfunden.
import assert from 'node:assert/strict';
import { afterEach, beforeEach, mock, test } from 'node:test';

import worker, { resetStateForTests } from '../src/index.ts';
import { lockToLocalhost } from '../src/offline.ts';
import { PriceLock } from '../src/price-lock.ts';
import { TextLock } from '../src/text-lock.ts';
import { WorkflowLock } from '../src/workflow-lock.ts';
import { makeEnv } from './helpers.ts';

const realFetch = globalThis.fetch;
const SECRET = 'erfunden-geheim';
const RECORD = 'recTESTOFFLINE001';
const VERSION = '0123456789abcdef';

let sent: { url: string; init?: RequestInit }[];
let logged: string[];
let original: typeof fetch;

beforeEach(() => {
  resetStateForTests();
  sent = [];
  logged = [];
  original = (async (input: RequestInfo | URL, init?: RequestInit) => {
    sent.push({ url: input instanceof Request ? input.url : String(input), init });
    return Response.json({ records: [] });
  }) as typeof fetch;
  globalThis.fetch = original;
  mock.method(console, 'error', (line: unknown) => { logged.push(String(line)); });
});
afterEach(() => {
  globalThis.fetch = realFetch;
  mock.restoreAll();
});

/** Gesperrte Hosts aus dem Log, ohne doppelte; jede Zeile enthält genau Meldung und Hostname. */
function blockedHosts(): string[] {
  const entries = logged.map((line) => JSON.parse(line)).filter((entry) => entry.message === 'offline_blocked');
  for (const entry of entries) assert.deepEqual(Object.keys(entry), ['message', 'host']);
  assert.ok(!logged.join('\n').includes(SECRET), 'Schlüssel im Log');
  return [...new Set(entries.map((entry) => entry.host as string))].sort();
}

/** Lokale Einstellung mit versehentlich eingetragenen Schlüsseln und fremden Adressen. */
const offlineEnv = (over: Record<string, unknown> = {}) => makeEnv({
  DEV_NO_AUTH: 'true',
  AIRTABLE_API_URL: 'https://airtable.example.invalid', AIRTABLE_TOKEN: SECRET, AIRTABLE_WRITE_TOKEN: SECRET,
  N8N_API_URL: 'https://n8n.example.invalid', N8N_API_KEY: SECRET, N8N_WRITE_API_KEY: SECRET, N8N_NAME_PREFIX: 'StepSales',
  APIFY_TOKEN: SECRET, STRIPE_API_KEY: SECRET,
  LIVEKIT_URL: 'https://livekit.example.invalid', LIVEKIT_API_KEY: SECRET, LIVEKIT_API_SECRET: SECRET,
  WORKFLOW_LOCK: {}, // nur vorhanden, sonst gilt das Schalten als nicht eingerichtet
  ...over,
}).env;

test('ohne DEV_NO_AUTH=true bleibt fetch dasselbe Objekt', () => {
  for (const env of [{}, { DEV_NO_AUTH: undefined }, { DEV_NO_AUTH: 'false' }, { DEV_NO_AUTH: 'TRUE' }]) {
    lockToLocalhost(env);
    assert.equal(globalThis.fetch, original);
  }
});

test('lokale Adressen gehen mit jedem Port durch, ohne Weiterleitungen zu folgen', async () => {
  lockToLocalhost({ DEV_NO_AUTH: 'true' });
  const urls = ['http://localhost:8799/a', 'http://127.0.0.1:9123/b', 'http://[::1]:1/c'];
  await fetch(urls[0], { method: 'POST', body: 'x', redirect: 'follow' });
  await fetch(new URL(urls[1]));
  await fetch(new Request(urls[2]));
  assert.deepEqual(sent.map((call) => call.url), urls);
  assert.deepEqual(sent.map((call) => call.init?.redirect), ['manual', 'manual', 'manual']);
  assert.equal(sent[0].init?.method, 'POST');
  assert.equal(sent[0].init?.body, 'x');
  assert.deepEqual(logged, []);
});

test('fremde und nur lokal aussehende Adressen werden abgelehnt; im Log steht nur der Hostname', async () => {
  lockToLocalhost({ DEV_NO_AUTH: 'true' });
  const hosts = ['api.example.invalid', 'a.localhost', 'localhost.evil.example', 'localhost.example.invalid', '127.0.0.1.example.invalid', '0.0.0.0', '[::2]'];
  for (const host of hosts) {
    const url = `https://${host}/bot${SECRET}/x?key=${SECRET}`;
    for (const input of [url, new URL(url), new Request(url)]) await assert.rejects(fetch(input), { message: 'offline_blocked' });
  }
  await assert.rejects(fetch('http://localhost:1@api.example.invalid/'), { message: 'offline_blocked' });
  assert.deepEqual(sent, []);
  assert.deepEqual(blockedHosts(), [...hosts].sort());
});

test('zweimal aufrufen verpackt nicht doppelt', () => {
  lockToLocalhost({ DEV_NO_AUTH: 'true' });
  const locked = globalThis.fetch;
  assert.notEqual(locked, original);
  lockToLocalhost({ DEV_NO_AUTH: 'true' });
  assert.equal(globalThis.fetch, locked);
});

test('Einstieg fetch: gesperrt mit true, unverändert mit false', async () => {
  const live = () => new Request('http://localhost:8787/api/live');
  const response = await (worker as any).fetch(live(), offlineEnv());
  assert.equal(response.status, 200);
  const body = await response.json() as any;
  for (const source of ['n8n', 'apify', 'stripe', 'livekit']) assert.notEqual(body[source].code, 'ok', source);
  assert.deepEqual(sent, []);
  assert.deepEqual(blockedHosts(), ['agents.livekit.cloud', 'api.apify.com', 'api.stripe.com', 'livekit.example.invalid', 'n8n.example.invalid']);

  globalThis.fetch = original;
  await (worker as any).fetch(live(), offlineEnv({ DEV_NO_AUTH: 'false' }));
  assert.equal(globalThis.fetch, original);
});

test('Einstieg scheduled: Quellen und Telegram sind gesperrt', async () => {
  const store = new Map([['state', JSON.stringify({ down: { n8n: { since: '2026-12-04T09:50:00.000Z', sent: false } }, crashes: [] })]]);
  const env = offlineEnv({
    TELEGRAM_BOT_TOKEN: SECRET, TELEGRAM_CHAT_ID: '-1',
    WATCH_STATE: {
      get: async (key: string) => store.get(key) ?? null,
      put: async (key: string, value: string) => { store.set(key, value); },
      delete: async (key: string) => { store.delete(key); },
      list: async () => ({ keys: [], list_complete: true }),
    },
  });
  await (worker as any).scheduled({}, env);
  assert.deepEqual(sent, []);
  assert.deepEqual(blockedHosts(), ['airtable.example.invalid', 'api.apify.com', 'api.stripe.com', 'api.telegram.org', 'livekit.example.invalid', 'n8n.example.invalid']);
});

// Ein Durable Object kann in einer eigenen Worker-Instanz laufen, in der der Einstieg fetch nie lief: Es sperrt selbst.
const storage = { get: async () => undefined, put: async () => {}, delete: async () => true };
const LOCKS: [string, string, (env: any) => { fetch(request: Request): Promise<Response> }, Record<string, unknown>][] = [
  ['PriceLock', 'airtable.example.invalid', (env) => new PriceLock({}, env),
    { action: 'pricing_update', kind: 'channel', id: RECORD, value: 500, base: VERSION }],
  ['TextLock', 'airtable.example.invalid', (env) => new TextLock({}, env),
    { action: 'text_save', kind: 'mail', id: RECORD, base: VERSION, values: { betreff: 'TEST' } }],
  ['WorkflowLock', 'n8n.example.invalid', (env) => new WorkflowLock({ storage }, env, [{ id: 'wfTEST', name: 'StepSales – TEST', switchable: true }]),
    { action: 'workflow_toggle', id: 'wfTEST', value: true, seen: { active: false, version: 'v1' } }],
];
for (const [name, host, create, req] of LOCKS) {
  test(`Durable Object ${name}: kein Aufruf an eine fremde Adresse`, async () => {
    const response = await create(offlineEnv()).fetch(new Request('https://lock/run', {
      method: 'POST', body: JSON.stringify({ req, viewer: 'TEST', now: '2026-12-04T10:00:00.000Z' }),
    }));
    assert.equal((await response.json() as any).ok, false);
    assert.deepEqual(sent, []);
    assert.deepEqual(blockedHosts(), [host]);
  });
}
