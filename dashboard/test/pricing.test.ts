// Seite „Preise und Ablauf“ (#840): Preisänderungen mit Rückfrage, Protokoll zuerst, nicht unter Einkaufspreis.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { TABLES, priceVersion } from '../src/airtable.ts';
import {
  buildPricingPage, parsePricingAction, runPricingUpdate, runPricingUpdateDirect, type PricingActionRequest, type PricingActionResult,
  type PricingEnv, type PriceLockNamespace,
} from '../src/pricing.ts';
import { PriceLock } from '../src/price-lock.ts';
import type { PricingExtra } from '../src/types.ts';

const NOW = new Date('2026-12-15T12:00:00.000Z');
const CHANNEL_ID = 'recKANAL000000001';

function mockAirtable(rowsSeed: { table: string; id: string; fields: Record<string, unknown> }[], options: { failPatch?: boolean; applyPatchThenFail?: boolean; failLog?: boolean; onLog?: () => void } = {}) {
  const rows = new Map(rowsSeed.map((r) => [`${r.table}:${r.id}`, { id: r.id, fields: { ...r.fields } }]));
  const calls: { method: string; table: string; id?: string; fields?: Record<string, unknown> }[] = [];
  const fetchImpl = (async (url: string, init: RequestInit = {}) => {
    const u = new URL(url);
    const method = (init.method ?? 'GET').toUpperCase();
    const parts = u.pathname.split('/');
    const table = parts[3];
    const body = init.body ? JSON.parse(String(init.body)) : undefined;
    const id = parts[4] ?? body?.records?.[0]?.id;
    calls.push({ method, table, id, fields: body?.records?.[0]?.fields ?? body?.fields });
    if (table === TABLES.errors) {
      if (options.failLog) return new Response('{}', { status: 500 });
      options.onLog?.();
      return Response.json({ records: [{ id: 'recLOG0000000001', fields: body?.records?.[0]?.fields ?? {} }] });
    }
    const key = `${table}:${id}`;
    const row = rows.get(key);
    if (method === 'GET') return row ? Response.json(row) : new Response('{}', { status: 404 });
    if (method === 'PATCH') {
      if (options.failPatch) return new Response('{}', { status: 500 });
      if (!row) return new Response('{}', { status: 404 });
      const patch = body?.records?.[0]?.fields ?? {};
      row.fields = { ...row.fields, ...patch };
      if (options.applyPatchThenFail) return new Response('{}', { status: 500 });
      return Response.json({ records: [{ id, fields: row.fields }] });
    }
    return new Response('{}', { status: 400 });
  }) as unknown as typeof fetch;
  return { calls, rows, fetchImpl };
}

const channelSeed = [{ table: TABLES.channels, id: CHANNEL_ID, fields: { Kanal: 'TEST Kanal', 'Verkaufspreis netto': 490, 'Einkauf netto': 300, 'Listenpreis SC': 600, Aktiv: true } }];

function fakeLock(execute: (body: { req: PricingActionRequest; viewer: string; now: string }) => Promise<PricingActionResult>): PriceLockNamespace {
  const queues = new Map<string, Promise<unknown>>();
  return {
    idFromName: (name: string) => name,
    get: (id: unknown) => ({
      fetch: async (_input: string, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body));
        const key = String(id);
        const run = (queues.get(key) ?? Promise.resolve()).then(() => execute(body));
        queues.set(key, run.then(() => undefined, () => undefined));
        return Response.json(await run);
      },
    }),
  };
}
function envWith(doFetch: typeof fetch, withLock = true): PricingEnv {
  const env: PricingEnv = { AIRTABLE_WRITE_TOKEN: 'x', AIRTABLE_BASE_ID: 'appTEST', AIRTABLE_API_URL: 'https://airtable.test' };
  if (withLock) env.PRICE_LOCK = fakeLock((body) => runPricingUpdateDirect(body.req, env, body.viewer, new Date(body.now), doFetch));
  return env;
}
const req = (id: string, value: number, base: string): PricingActionRequest => (
  parsePricingAction({ action: 'pricing_update', kind: 'channel', id, value, base, confirm: true }) as PricingActionRequest
);

test('parsePricingAction: Rückfrage, Art, Kennung, endlicher Wert ab 0 und Version sind Pflicht', () => {
  const base = priceVersion(490);
  assert.equal(parsePricingAction({ action: 'pricing_update', kind: 'channel', id: CHANNEL_ID, value: 500, base }), 'confirm_missing');
  assert.equal(parsePricingAction({ action: 'price_delete', kind: 'channel', id: CHANNEL_ID, value: 500, base, confirm: true }), 'bad_action');
  assert.equal(parsePricingAction({ action: 'pricing_update', kind: 'config', id: CHANNEL_ID, value: 500, base, confirm: true }), 'bad_kind');
  assert.equal(parsePricingAction({ action: 'pricing_update', kind: 'channel', id: 'rec123', value: 500, base, confirm: true }), 'bad_id');
  assert.equal(parsePricingAction({ action: 'pricing_update', kind: 'channel', id: CHANNEL_ID, value: 500, confirm: true }), 'base_missing');
  assert.equal(parsePricingAction({ action: 'pricing_update', kind: 'channel', id: CHANNEL_ID, value: 500, base: 'alt', confirm: true }), 'bad_base');
  for (const value of [-1, NaN, Infinity, '500', null]) {
    assert.equal(parsePricingAction({ action: 'pricing_update', kind: 'channel', id: CHANNEL_ID, value, base, confirm: true }), 'bad_value', String(value));
  }
  assert.deepEqual(parsePricingAction({ action: 'pricing_update', kind: 'channel', id: CHANNEL_ID, value: 0, base, confirm: true }), { action: 'pricing_update', kind: 'channel', id: CHANNEL_ID, value: 0, base });
});

test('Ein Verkaufspreis unter dem Einkaufspreis wird abgelehnt, bevor etwas protokolliert oder geändert wird', async () => {
  const mock = mockAirtable(channelSeed);
  const env = envWith(mock.fetchImpl);
  const result = await runPricingUpdate(req(CHANNEL_ID, 299, priceVersion(490)), env, 'denis@example.com', NOW);
  assert.deepEqual(result, { ok: false, status: 422, code: 'price_below_cost' });
  assert.deepEqual(mock.calls.map((c) => c.method), ['GET']);
  assert.equal((mock.rows.get(`${TABLES.channels}:${CHANNEL_ID}`)!.fields as any)['Verkaufspreis netto'], 490);
});

test('Gültige Preisänderung protokolliert zuerst und patcht nur Verkaufspreis netto; gleicher Wert ändert nichts', async () => {
  const mock = mockAirtable(channelSeed);
  const env = envWith(mock.fetchImpl);
  const same = await runPricingUpdate(req(CHANNEL_ID, 490, priceVersion(490)), env, 'x', NOW);
  assert.deepEqual(same, { ok: true, changed: false, value: 490 });
  assert.deepEqual(mock.calls.map((c) => c.method), ['GET']);
  const result = await runPricingUpdate(req(CHANNEL_ID, 550, priceVersion(490)), env, 'denis@example.com', NOW);
  assert.deepEqual(result, { ok: true, changed: true, value: 550 });
  assert.deepEqual(mock.calls.map((c) => `${c.method} ${c.table}`), [
    `GET ${TABLES.channels}`, `GET ${TABLES.channels}`,
    `POST ${TABLES.errors}`, `GET ${TABLES.channels}`, `PATCH ${TABLES.channels}`,
  ]);
  const log = mock.calls[2];
  const fields = log.fields as Record<string, any>;
  assert.match(String(fields.Kurztext), /Preis geändert/);
  const msg = JSON.parse(String(fields.Meldung));
  assert.equal(msg.wer, 'denis@example.com');
  assert.equal(msg.feld, 'Verkaufspreis netto');
  assert.equal(msg.alt, 490);
  assert.equal(msg.neu, 550);
  assert.deepEqual(mock.calls[4].fields, { 'Verkaufspreis netto': 550 });
  assert.equal((mock.rows.get(`${TABLES.channels}:${CHANNEL_ID}`)!.fields as any)['Einkauf netto'], 300);
});

test('Protokoll- oder Schreibfehler ändern nichts', async () => {
  const failLog = mockAirtable(channelSeed, { failLog: true });
  assert.deepEqual(await runPricingUpdate(req(CHANNEL_ID, 500, priceVersion(490)), envWith(failLog.fetchImpl), 'x', NOW), { ok: false, status: 502, code: 'log_failed' });
  assert.ok(!failLog.calls.some((c) => c.method === 'PATCH'));
  const failPatch = mockAirtable(channelSeed, { failPatch: true });
  assert.deepEqual(await runPricingUpdate(req(CHANNEL_ID, 500, priceVersion(490)), envWith(failPatch.fetchImpl), 'x', NOW), { ok: false, status: 502, code: 'write_failed' });
  assert.equal(failPatch.calls.filter((c) => c.method === 'POST').length, 2);
  assert.equal((failPatch.rows.get(`${TABLES.channels}:${CHANNEL_ID}`)!.fields as any)['Verkaufspreis netto'], 490);
});

test('Veralteter Stand und gleichzeitige Änderung bekommen 409 conflict; die Warteschlange lässt nur eine Änderung durch', async () => {
  const mock = mockAirtable(channelSeed, {
    onLog: () => {
      const row = mock.rows.get(`${TABLES.channels}:${CHANNEL_ID}`)!;
      row.fields = { ...row.fields, 'Verkaufspreis netto': 600 };
    },
  });
  const env = envWith(mock.fetchImpl);
  const conflict = await runPricingUpdate(req(CHANNEL_ID, 550, priceVersion(490)), env, 'x', NOW);
  assert.deepEqual(conflict, { ok: false, status: 409, code: 'conflict' });
  assert.ok(!mock.calls.some((c) => c.method === 'PATCH'));
  assert.equal(mock.calls.filter((c) => c.method === 'POST').length, 2);

  const memory = mockAirtable(channelSeed);
  const env2 = envWith(memory.fetchImpl);
  const envOther = { ...env2 };
  const [a, b] = await Promise.all([
    runPricingUpdate(req(CHANNEL_ID, 550, priceVersion(490)), env2, 'a', NOW),
    runPricingUpdate(req(CHANNEL_ID, 560, priceVersion(490)), envOther, 'b', NOW),
  ]);
  assert.equal([a, b].filter((r) => r.ok).length, 1);
  assert.deepEqual([a, b].find((r) => !r.ok), { ok: false, status: 409, code: 'conflict' });
  assert.equal(memory.calls.filter((c) => c.method === 'PATCH').length, 1);
  const noLock = await runPricingUpdate(req(CHANNEL_ID, 550, priceVersion(490)), envWith(memory.fetchImpl, false), 'x', NOW);
  assert.deepEqual(noLock, { ok: false, status: 503, code: 'not_configured' });
});

test('PriceLock führt Aktionen nacheinander aus und begrenzt hängende Airtable-Aufrufe', async () => {
  const mock = mockAirtable(channelSeed);
  const env = envWith(mock.fetchImpl);
  const original = globalThis.fetch;
  let first = true;
  globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
    const table = new URL(String(input)).pathname.split('/')[3];
    if (first && table === TABLES.channels) {
      first = false;
      return new Promise<Response>((_resolve, reject) => init?.signal?.addEventListener('abort', () => reject(new Error('aborted'))));
    }
    return mock.fetchImpl(input, init);
  }) as typeof fetch;
  const keep = setTimeout(() => {}, 120);
  try {
    const lock = new PriceLock({}, env, 20);
    const make = (value: number) => new Request('https://price-lock/run', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ req: req(CHANNEL_ID, value, priceVersion(490)), viewer: 'x', now: NOW.toISOString() }),
    });
    const [hung, next] = await Promise.all([lock.fetch(make(550)).then((r) => r.json()), lock.fetch(make(560)).then((r) => r.json())]);
    assert.deepEqual(hung, { ok: false, status: 502, code: 'read_failed' });
    assert.equal(next.ok, true);
    assert.equal((mock.rows.get(`${TABLES.channels}:${CHANNEL_ID}`)!.fields as any)['Verkaufspreis netto'], 560);
    const bad = await lock.fetch(new Request('https://price-lock/run', { method: 'POST', body: 'kein json' })).then((r) => r.json());
    assert.deepEqual(bad, { ok: false, status: 400, code: 'bad_lock_request' });
  } finally {
    clearTimeout(keep);
    globalThis.fetch = original;
  }
});

test('baue Seite: Filter wirkt auf Einreichungen, aktive Platzhalter-Frage sperrt das Formular', () => {
  const extra: PricingExtra = {
    fetchedAt: NOW.toISOString(),
    channels: [{ id: CHANNEL_ID, name: 'TEST Kanal', durationDays: 30, price: 490, cost: 300, marketPrice: 600, maxDiscount: 5, offerable: true, version: priceVersion(490) }],
    packages: [{ id: 'recPAKET000000001', packageId: 'TEST_S', name: 'TEST Start', durationDays: 30, price: 490, cost: 300, maxDiscount: 0.1, margin: 141, active: true, placeholder: false, order: 1 }],
    purchasePrices: [{ id: 'recEINKAUF0000001', service: 'TEST Leistung', type: 'Service', price: 120, durationDays: 30, note: '' }],
    questions: [
      { id: 'recFRAGE000000001', question: 'TEST Pflichtfrage', order: 10, type: 'text_kurz', required: true, active: true, placeholder: true, help: '', options: [] },
      { id: 'recFRAGE000000002', question: 'TEST alte Frage', order: 20, type: 'text_kurz', required: false, active: false, placeholder: false, help: '', options: [] },
    ],
    submissions: [
      { id: 'recEINR0000000001', status: 'eingereicht', invitedAt: NOW.toISOString(), remindedAt: null, submittedAt: NOW.toISOString(), confirmedAt: null, test: true, note: 'TEST' },
      { id: 'recEINR0000000002', status: 'veröffentlicht', invitedAt: NOW.toISOString(), remindedAt: null, submittedAt: NOW.toISOString(), confirmedAt: null, test: false, note: '' },
    ],
    truncated: [],
  };
  const raw = { config: { timezone: 'Europe/Berlin' } } as any;
  const real = buildPricingPage(raw, extra, NOW, 'real');
  assert.equal(real.page, 'pricing');
  assert.equal(real.placeholderBlocked, true);
  assert.deepEqual(real.submissions.map((s) => s.id), ['recEINR0000000002']);
  assert.deepEqual(buildPricingPage(raw, extra, NOW, 'test').submissions.map((s) => s.id), ['recEINR0000000001']);
  assert.equal(buildPricingPage(raw, extra, NOW, 'all').questions.length, 2);
  assert.equal(real.channels[0].version, priceVersion(490));
  assert.equal(real.timezone, 'Europe/Berlin');
});


test('Fehlt der Einkaufspreis (leer oder 0), wird der Verkaufspreis abgelehnt (fail-closed)', async () => {
  for (const cost of [null, 0]) {
    const mock = mockAirtable([{ ...channelSeed[0], fields: { ...channelSeed[0].fields, 'Einkauf netto': cost } }]);
    const result = await runPricingUpdate(req(CHANNEL_ID, 400, priceVersion(490)), envWith(mock.fetchImpl), 'x', NOW);
    assert.deepEqual(result, { ok: false, status: 422, code: 'price_below_cost' });
    assert.deepEqual(mock.calls.map((c) => c.method), ['GET']);
  }
});

test('Pakete und Einkaufspreise sind nicht änderbar: Sie wirken nicht auf Angebote der Agentin (#896)', () => {
  for (const kind of ['package', 'purchase']) {
    assert.equal(parsePricingAction({ action: 'pricing_update', kind, id: CHANNEL_ID, value: 500, base: priceVersion(490), confirm: true }), 'bad_kind', kind);
  }
});

test('Eine Preisänderung auf der Seite ändert den Preis, den die Agentin nutzt (#896)', async () => {
  // kanalPreis aus dem Quelltext von „Agent-Tools“, damit eine Änderung dort diesen Test bricht.
  const source = readFileSync(new URL('../../n8n/workflows/src/agent-tools.ts', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
  const code = /const kanalPreis = (\(r\) => \{\n[\s\S]*?\n\});/.exec(source)?.[1];
  assert.ok(code, 'kanalPreis fehlt in agent-tools.ts');
  const kanalPreis = new Function(`return ${code};`)() as (row: Record<string, unknown>) => number | null;
  const mock = mockAirtable(channelSeed);
  const row = () => mock.rows.get(`${TABLES.channels}:${CHANNEL_ID}`)!.fields;
  assert.equal(kanalPreis(row()), 490);
  assert.deepEqual(await runPricingUpdate(req(CHANNEL_ID, 550, priceVersion(490)), envWith(mock.fetchImpl), 'x', NOW), { ok: true, changed: true, value: 550 });
  assert.equal(kanalPreis(row()), 550);
});

test('Steigt der Einkaufspreis zwischen Protokoll und Patch, wird der Preis nicht unter Einkauf gespeichert', async () => {
  const mock = mockAirtable(channelSeed, {
    onLog: () => {
      const row = mock.rows.get(`${TABLES.channels}:${CHANNEL_ID}`)!;
      row.fields = { ...row.fields, 'Einkauf netto': 600 };
    },
  });
  const result = await runPricingUpdate(req(CHANNEL_ID, 550, priceVersion(490)), envWith(mock.fetchImpl), 'x', NOW);
  assert.deepEqual(result, { ok: false, status: 422, code: 'price_below_cost' });
  assert.ok(!mock.calls.some((c) => c.method === 'PATCH'));
  assert.equal(mock.calls.filter((c) => c.method === 'POST').length, 2);
});

test('Ein Patch, der trotz Antwortfehler ankam, gilt als erfolgreich und wird nicht als „nicht ausgeführt“ protokolliert', async () => {
  const mock = mockAirtable(channelSeed, { applyPatchThenFail: true });
  const result = await runPricingUpdate(req(CHANNEL_ID, 550, priceVersion(490)), envWith(mock.fetchImpl), 'x', NOW);
  assert.deepEqual(result, { ok: true, changed: true, value: 550 });
  assert.equal(mock.calls.filter((c) => c.method === 'POST').length, 1); // nur das Protokoll „Preis geändert“
  assert.equal((mock.rows.get(`${TABLES.channels}:${CHANNEL_ID}`)!.fields as any)['Verkaufspreis netto'], 550);
});

test('PriceLock liefert Fehler mit HTTP-Status und lesbare Ergebnisse auch bei 422/409/400', async () => {
  const mock = mockAirtable(channelSeed);
  const env = envWith(mock.fetchImpl);
  const original = globalThis.fetch;
  globalThis.fetch = mock.fetchImpl;
  try {
    const lock = new PriceLock({}, env);
    const make = (value: number, base = priceVersion(490)) => new Request('https://price-lock/run', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ req: req(CHANNEL_ID, value, base), viewer: 'x', now: NOW.toISOString() }),
    });
    const below = await lock.fetch(make(200));
    assert.equal(below.status, 422);
    assert.deepEqual(await below.json(), { ok: false, status: 422, code: 'price_below_cost' });
    const conflict = await lock.fetch(make(550, '0123456789abcdef'));
    assert.equal(conflict.status, 409);
    assert.deepEqual(await conflict.json(), { ok: false, status: 409, code: 'conflict' });
    const bad = await lock.fetch(new Request('https://price-lock/run', { method: 'POST', body: 'kein json' }));
    assert.equal(bad.status, 400);
    assert.deepEqual(await bad.json(), { ok: false, status: 400, code: 'bad_lock_request' });
  } finally {
    globalThis.fetch = original;
  }
});


test('Alle Preisänderungen nutzen dieselbe PRICE_LOCK-Instanz', async () => {
  const other = 'recKANAL000000002';
  const mock = mockAirtable([...channelSeed, { ...channelSeed[0], id: other }]);
  const env = envWith(mock.fetchImpl);
  const seen: string[] = [];
  const inner = env.PRICE_LOCK!;
  env.PRICE_LOCK = {
    idFromName: (name: string) => { seen.push(name); return inner.idFromName(name); },
    get: (id: unknown) => inner.get(id),
  };
  assert.equal((await runPricingUpdate(req(CHANNEL_ID, 550, priceVersion(490)), env, 'x', NOW)).ok, true);
  assert.equal((await runPricingUpdate(req(other, 560, priceVersion(490)), env, 'x', NOW)).ok, true);
  assert.deepEqual(seen, ['prices', 'prices']);
});
