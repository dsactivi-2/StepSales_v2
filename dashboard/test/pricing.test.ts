// Seite „Preise und Ablauf“ (#840): Preisänderungen mit Rückfrage, Protokoll zuerst, nicht unter Einkaufspreis.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { TABLES, priceVersion } from '../src/airtable.ts';
import {
  buildPricingPage, parsePricingAction, runPricingUpdate, runPricingUpdateDirect, type PricingActionRequest, type PricingActionResult,
  type PricingEnv, type PriceLockNamespace,
} from '../src/pricing.ts';
import { PriceLock } from '../src/price-lock.ts';
import type { PricingExtra } from '../src/types.ts';

const NOW = new Date('2026-12-15T12:00:00.000Z');
const PKG_ID = 'recPAKET000000001';
const BUY_ID = 'recEINKAUF0000001';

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

const packageSeed = [{ table: TABLES.packages, id: PKG_ID, fields: { 'Paket-ID': 'TEST_S', Name: 'TEST Start', 'Listenpreis netto': 490, 'Einkauf netto': 300, Aktiv: true } }];
const purchaseSeed = [{ table: TABLES.purchasePrices, id: BUY_ID, fields: { Leistung: 'TEST Leistung', Art: 'Service', 'Einkaufspreis netto': 120 } }];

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
const req = (kind: 'package' | 'purchase', id: string, value: number, base: string): PricingActionRequest => (
  parsePricingAction({ action: 'pricing_update', kind, id, value, base, confirm: true }) as PricingActionRequest
);

test('parsePricingAction: Rückfrage, Art, Kennung, endlicher Wert ab 0 und Version sind Pflicht', () => {
  const base = priceVersion(490);
  assert.equal(parsePricingAction({ action: 'pricing_update', kind: 'package', id: PKG_ID, value: 500, base }), 'confirm_missing');
  assert.equal(parsePricingAction({ action: 'price_delete', kind: 'package', id: PKG_ID, value: 500, base, confirm: true }), 'bad_action');
  assert.equal(parsePricingAction({ action: 'pricing_update', kind: 'kanal', id: PKG_ID, value: 500, base, confirm: true }), 'bad_kind');
  assert.equal(parsePricingAction({ action: 'pricing_update', kind: 'package', id: 'rec123', value: 500, base, confirm: true }), 'bad_id');
  assert.equal(parsePricingAction({ action: 'pricing_update', kind: 'package', id: PKG_ID, value: 500, confirm: true }), 'base_missing');
  assert.equal(parsePricingAction({ action: 'pricing_update', kind: 'package', id: PKG_ID, value: 500, base: 'alt', confirm: true }), 'bad_base');
  for (const value of [-1, NaN, Infinity, '500', null]) {
    assert.equal(parsePricingAction({ action: 'pricing_update', kind: 'package', id: PKG_ID, value, base, confirm: true }), 'bad_value', String(value));
  }
  assert.deepEqual(parsePricingAction({ action: 'pricing_update', kind: 'package', id: PKG_ID, value: 0, base, confirm: true }), { action: 'pricing_update', kind: 'package', id: PKG_ID, value: 0, base });
});

test('Ein Verkaufspreis unter dem Einkaufspreis wird abgelehnt, bevor etwas protokolliert oder geändert wird', async () => {
  const mock = mockAirtable(packageSeed);
  const env = envWith(mock.fetchImpl);
  const result = await runPricingUpdate(req('package', PKG_ID, 299, priceVersion(490)), env, 'denis@example.com', NOW);
  assert.deepEqual(result, { ok: false, status: 422, code: 'price_below_cost' });
  assert.deepEqual(mock.calls.map((c) => c.method), ['GET']);
  assert.equal((mock.rows.get(`${TABLES.packages}:${PKG_ID}`)!.fields as any)['Listenpreis netto'], 490);
});

test('Gültige Paketpreis-Änderung protokolliert zuerst und patcht nur Listenpreis netto; gleicher Wert ändert nichts', async () => {
  const mock = mockAirtable(packageSeed);
  const env = envWith(mock.fetchImpl);
  const same = await runPricingUpdate(req('package', PKG_ID, 490, priceVersion(490)), env, 'x', NOW);
  assert.deepEqual(same, { ok: true, changed: false, value: 490 });
  assert.deepEqual(mock.calls.map((c) => c.method), ['GET']);
  const result = await runPricingUpdate(req('package', PKG_ID, 550, priceVersion(490)), env, 'denis@example.com', NOW);
  assert.deepEqual(result, { ok: true, changed: true, value: 550 });
  assert.deepEqual(mock.calls.map((c) => `${c.method} ${c.table}`), [
    `GET ${TABLES.packages}`, `GET ${TABLES.packages}`,
    `POST ${TABLES.errors}`, `GET ${TABLES.packages}`, `PATCH ${TABLES.packages}`,
  ]);
  const log = mock.calls[2];
  const fields = log.fields as Record<string, any>;
  assert.match(String(fields.Kurztext), /Preis geändert/);
  const msg = JSON.parse(String(fields.Meldung));
  assert.equal(msg.wer, 'denis@example.com');
  assert.equal(msg.feld, 'Listenpreis netto');
  assert.equal(msg.alt, 490);
  assert.equal(msg.neu, 550);
  assert.deepEqual(mock.calls[4].fields, { 'Listenpreis netto': 550 });
  assert.equal((mock.rows.get(`${TABLES.packages}:${PKG_ID}`)!.fields as any)['Einkauf netto'], 300);
});

test('Einkaufspreis ändern: protokolliert zuerst, patcht nur Einkaufspreis netto; Protokoll- oder Schreibfehler ändern nichts', async () => {
  const mock = mockAirtable(purchaseSeed);
  const env = envWith(mock.fetchImpl);
  const ok = await runPricingUpdate(req('purchase', BUY_ID, 150, priceVersion(120)), env, 'x', NOW);
  assert.deepEqual(ok, { ok: true, changed: true, value: 150 });
  assert.deepEqual(mock.calls.filter((c) => c.method === 'PATCH').map((c) => c.fields), [{ 'Einkaufspreis netto': 150 }]);
  const failLog = mockAirtable(purchaseSeed, { failLog: true });
  assert.deepEqual(await runPricingUpdate(req('purchase', BUY_ID, 160, priceVersion(120)), envWith(failLog.fetchImpl), 'x', NOW), { ok: false, status: 502, code: 'log_failed' });
  assert.ok(!failLog.calls.some((c) => c.method === 'PATCH'));
  const failPatch = mockAirtable(purchaseSeed, { failPatch: true });
  assert.deepEqual(await runPricingUpdate(req('purchase', BUY_ID, 160, priceVersion(120)), envWith(failPatch.fetchImpl), 'x', NOW), { ok: false, status: 502, code: 'write_failed' });
  assert.equal(failPatch.calls.filter((c) => c.method === 'POST').length, 2);
  assert.equal((failPatch.rows.get(`${TABLES.purchasePrices}:${BUY_ID}`)!.fields as any)['Einkaufspreis netto'], 120);
});

test('Veralteter Stand und gleichzeitige Änderung bekommen 409 conflict; die Warteschlange lässt nur eine Änderung durch', async () => {
  const mock = mockAirtable(packageSeed, {
    onLog: () => {
      const row = mock.rows.get(`${TABLES.packages}:${PKG_ID}`)!;
      row.fields = { ...row.fields, 'Listenpreis netto': 600 };
    },
  });
  const env = envWith(mock.fetchImpl);
  const conflict = await runPricingUpdate(req('package', PKG_ID, 550, priceVersion(490)), env, 'x', NOW);
  assert.deepEqual(conflict, { ok: false, status: 409, code: 'conflict' });
  assert.ok(!mock.calls.some((c) => c.method === 'PATCH'));
  assert.equal(mock.calls.filter((c) => c.method === 'POST').length, 2);

  const memory = mockAirtable(packageSeed);
  const env2 = envWith(memory.fetchImpl);
  const envOther = { ...env2 };
  const [a, b] = await Promise.all([
    runPricingUpdate(req('package', PKG_ID, 550, priceVersion(490)), env2, 'a', NOW),
    runPricingUpdate(req('package', PKG_ID, 560, priceVersion(490)), envOther, 'b', NOW),
  ]);
  assert.equal([a, b].filter((r) => r.ok).length, 1);
  assert.deepEqual([a, b].find((r) => !r.ok), { ok: false, status: 409, code: 'conflict' });
  assert.equal(memory.calls.filter((c) => c.method === 'PATCH').length, 1);
  const noLock = await runPricingUpdate(req('package', PKG_ID, 550, priceVersion(490)), envWith(memory.fetchImpl, false), 'x', NOW);
  assert.deepEqual(noLock, { ok: false, status: 503, code: 'not_configured' });
});

test('PriceLock führt Aktionen nacheinander aus und begrenzt hängende Airtable-Aufrufe', async () => {
  const mock = mockAirtable(packageSeed);
  const env = envWith(mock.fetchImpl);
  const original = globalThis.fetch;
  let first = true;
  globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
    const table = new URL(String(input)).pathname.split('/')[3];
    if (first && table === TABLES.packages) {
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
      body: JSON.stringify({ req: req('package', PKG_ID, value, priceVersion(490)), viewer: 'x', now: NOW.toISOString() }),
    });
    const [hung, next] = await Promise.all([lock.fetch(make(550)).then((r) => r.json()), lock.fetch(make(560)).then((r) => r.json())]);
    assert.deepEqual(hung, { ok: false, status: 502, code: 'read_failed' });
    assert.equal(next.ok, true);
    assert.equal((mock.rows.get(`${TABLES.packages}:${PKG_ID}`)!.fields as any)['Listenpreis netto'], 560);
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
    packages: [{ id: PKG_ID, packageId: 'TEST_S', name: 'TEST Start', durationDays: 30, price: 490, cost: 300, maxDiscount: 0.1, margin: 141, active: true, placeholder: false, order: 1, version: priceVersion(490) }],
    purchasePrices: [{ id: BUY_ID, service: 'TEST Leistung', type: 'Service', price: 120, durationDays: 30, note: '', version: priceVersion(120) }],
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
  assert.equal(real.packages[0].version, priceVersion(490));
  assert.equal(real.timezone, 'Europe/Berlin');
});


test('Fehlt der Einkaufspreis (leer oder keine Zahl), wird der Verkaufspreis abgelehnt (fail-closed)', async () => {
  const seed = [{ table: TABLES.packages, id: PKG_ID, fields: { 'Paket-ID': 'TEST_S', Name: 'TEST Start', 'Listenpreis netto': 490, 'Einkauf netto': null, Aktiv: true } }];
  const mock = mockAirtable(seed);
  const result = await runPricingUpdate(req('package', PKG_ID, 400, priceVersion(490)), envWith(mock.fetchImpl), 'x', NOW);
  assert.deepEqual(result, { ok: false, status: 422, code: 'price_below_cost' });
  assert.deepEqual(mock.calls.map((c) => c.method), ['GET']);
});

test('Einkaufspreis-Erhöhung, die ein verknüpftes Paket unter dessen Verkaufspreis bringt, wird abgelehnt', async () => {
  const seed = [
    ...purchaseSeed.map((r) => ({ ...r, fields: { ...r.fields, Pakete: [PKG_ID] } })),
    { ...packageSeed[0], fields: { ...packageSeed[0].fields, 'Einkauf netto': 300, 'Listenpreis netto': 320 } },
  ];
  const mock = mockAirtable(seed);
  const tooHigh = await runPricingUpdate(req('purchase', BUY_ID, 160, priceVersion(120)), envWith(mock.fetchImpl), 'x', NOW);
  assert.deepEqual(tooHigh, { ok: false, status: 422, code: 'price_below_cost' });
  assert.ok(!mock.calls.some((c) => c.method === 'POST' || c.method === 'PATCH'));
  const allowed = await runPricingUpdate(req('purchase', BUY_ID, 140, priceVersion(120)), envWith(mock.fetchImpl), 'x', NOW);
  assert.deepEqual(allowed, { ok: true, changed: true, value: 140 });
});

test('Steigt der Einkaufspreis zwischen Protokoll und Patch, wird das Paket nicht unter Einkauf gespeichert', async () => {
  const mock = mockAirtable(packageSeed, {
    onLog: () => {
      const row = mock.rows.get(`${TABLES.packages}:${PKG_ID}`)!;
      row.fields = { ...row.fields, 'Einkauf netto': 600 };
    },
  });
  const result = await runPricingUpdate(req('package', PKG_ID, 550, priceVersion(490)), envWith(mock.fetchImpl), 'x', NOW);
  assert.deepEqual(result, { ok: false, status: 422, code: 'price_below_cost' });
  assert.ok(!mock.calls.some((c) => c.method === 'PATCH'));
  assert.equal(mock.calls.filter((c) => c.method === 'POST').length, 2);
});

test('Ein Patch, der trotz Antwortfehler ankam, gilt als erfolgreich und wird nicht als „nicht ausgeführt“ protokolliert', async () => {
  const mock = mockAirtable(packageSeed, { applyPatchThenFail: true });
  const result = await runPricingUpdate(req('package', PKG_ID, 550, priceVersion(490)), envWith(mock.fetchImpl), 'x', NOW);
  assert.deepEqual(result, { ok: true, changed: true, value: 550 });
  assert.equal(mock.calls.filter((c) => c.method === 'POST').length, 1); // nur das Protokoll „Preis geändert“
  assert.equal((mock.rows.get(`${TABLES.packages}:${PKG_ID}`)!.fields as any)['Listenpreis netto'], 550);
});

test('PriceLock liefert Fehler mit HTTP-Status und lesbare Ergebnisse auch bei 422/409/400', async () => {
  const mock = mockAirtable(packageSeed);
  const env = envWith(mock.fetchImpl);
  const original = globalThis.fetch;
  globalThis.fetch = mock.fetchImpl;
  try {
    const lock = new PriceLock({}, env);
    const make = (value: number, base = priceVersion(490)) => new Request('https://price-lock/run', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ req: req('package', PKG_ID, value, base), viewer: 'x', now: NOW.toISOString() }),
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


test('Paket- und Einkaufspreisänderungen nutzen dieselbe PRICE_LOCK-Instanz', async () => {
  const mock = mockAirtable(packageSeed);
  const env = envWith(mock.fetchImpl);
  const seen: string[] = [];
  const inner = env.PRICE_LOCK!;
  env.PRICE_LOCK = {
    idFromName: (name: string) => { seen.push(name); return inner.idFromName(name); },
    get: (id: unknown) => inner.get(id),
  };
  await runPricingUpdate(req('package', PKG_ID, 550, priceVersion(490)), env, 'x', NOW);
  await runPricingUpdate(req('purchase', BUY_ID, 150, priceVersion(120)), envWith(mock.fetchImpl).PRICE_LOCK ? { ...env, PRICE_LOCK: { idFromName: (n: string) => { seen.push(n); return inner.idFromName(n); }, get: (id: unknown) => inner.get(id) } } : env, 'x', NOW);
  assert.deepEqual(seen, ['prices', 'prices']);
});
