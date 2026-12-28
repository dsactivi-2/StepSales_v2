// Seite Texte (#839): Vorschau, Platzhalter, Protokoll vor Änderung, Versionsschutz, voriger Stand. Alle Daten fiktiv.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { TABLES, textVersion } from '../src/airtable.ts';
import {
  buildTextsPage, missingPlaceholders, parseTextAction, previewText, renderPlaceholders, runTextAction, runTextActionDirect, TEXT_EXAMPLES,
  textHistoryPrefix, type TextActionResult, type TextActionRequest, type TextEnv, type TextLockNamespace,
} from '../src/texts.ts';
import { TextLock } from '../src/text-lock.ts';
import type { TextsExtra, WatchStore } from '../src/types.ts';

const NOW = new Date('2026-12-15T12:00:00.000Z');
const NOW2 = new Date('2026-12-15T12:01:00.000Z');
const NOW3 = new Date('2026-12-15T12:02:00.000Z');
const MAIL_ID = 'recMAILVORLAGE001';

function memoryStore(): { store: WatchStore; data: Record<string, string>; puts: string[] } {
  const data: Record<string, string> = {};
  const puts: string[] = [];
  const store: WatchStore = {
    get: async (key) => data[key] ?? null,
    put: async (key, value) => { data[key] = value; puts.push(key); },
    delete: async (key) => { delete data[key]; },
    list: async ({ prefix } = {}) => ({
      keys: Object.keys(data).filter((key) => !prefix || key.startsWith(prefix)).map((name) => ({ name })),
      list_complete: true,
    }),
  };
  return { store, data, puts };
}

/** Nachgestelltes Airtable für GET/PATCH einer Textzeile, POST Fehler-Log. */
function mockAirtable(
  seed: { table: string; id: string; fields: Record<string, unknown> }[],
  options: { failPatch?: boolean; failLog?: boolean; failGet?: boolean; onErrorLog?: () => void } = {},
) {
  const rows = new Map(seed.map((r) => [`${r.table}:${r.id}`, { id: r.id, fields: { ...r.fields } }]));
  const calls: { method: string; table: string; id?: string; fields?: Record<string, unknown>; body?: any }[] = [];
  const fetchImpl = (async (url: string, init: RequestInit = {}) => {
    const u = new URL(url);
    const method = (init.method ?? 'GET').toUpperCase();
    const parts = u.pathname.split('/');
    const table = parts[3];
    const body = init.body ? JSON.parse(String(init.body)) : undefined;
    const id = parts[4] ?? body?.records?.[0]?.id;
    calls.push({ method, table, id, fields: body?.records?.[0]?.fields ?? body?.fields, body });
    if (table === TABLES.errors) {
      if (options.failLog) return new Response('{}', { status: 500 });
      options.onErrorLog?.();
      return Response.json({ records: [{ id: 'recLOG0000000001', fields: body?.records?.[0]?.fields ?? {} }] });
    }
    const key = `${table}:${id}`;
    if (method === 'GET') {
      if (options.failGet) return new Response('{}', { status: 500 });
      const row = rows.get(key);
      return row ? Response.json(row) : new Response('{}', { status: 404 });
    }
    if (method === 'PATCH') {
      if (options.failPatch) return new Response('{}', { status: 500 });
      const row = rows.get(key);
      if (!row) return new Response('{}', { status: 404 });
      const patch = body?.records?.[0]?.fields ?? {};
      row.fields = { ...row.fields, ...patch };
      return Response.json({ records: [{ id, fields: row.fields }] });
    }
    return new Response('{}', { status: 400 });
  }) as unknown as typeof fetch;
  return { calls, rows, fetchImpl };
}

const mailSeed = [{ table: TABLES.mailTemplates, id: MAIL_ID, fields: { 'Vorlagen-ID': 'offer_v1', Zweck: 'offer', Betreff: 'Alt {{firma}}', Text: 'Alt {{ansprechpartner}}', Aktiv: true } }];
const OLD_MAIL = { betreff: 'Alt {{firma}}', text: 'Alt {{ansprechpartner}}' };
interface LockBody { req: TextActionRequest; viewer: string; now: string }
/** Nachbau des Durable Objects: eine Warteschlange je Zeile, gemeinsam für alle aufrufenden Worker-Instanzen. */
function makeLock(execute: (body: LockBody, order: number) => Promise<TextActionResult>): TextLockNamespace {
  const queues = new Map<string, Promise<unknown>>();
  const orders = new Map<string, number>();
  return {
    idFromName: (name: string) => name,
    get: (id: unknown) => ({
      fetch: async (_input: string, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body)) as LockBody;
        const key = String(id);
        const run = (queues.get(key) ?? Promise.resolve()).then(() => {
          const order = (orders.get(key) ?? 0) + 1;
          orders.set(key, order);
          return execute(body, order);
        });
        queues.set(key, run.then(() => undefined, () => undefined));
        return Response.json(await run);
      },
    }),
  };
}
function envWith(store: WatchStore | undefined, doFetch: typeof fetch): TextEnv {
  const env: TextEnv = { AIRTABLE_WRITE_TOKEN: 'x', AIRTABLE_BASE_ID: 'appTEST', AIRTABLE_API_URL: 'https://airtable.test', ...(store ? { WATCH_STATE: store } : {}) };
  env.TEXT_LOCK = makeLock((body, order) => runTextActionDirect(body.req, env, body.viewer, new Date(body.now), order, doFetch));
  return env;
}
const mailVersion = (mock: ReturnType<typeof mockAirtable>): string => {
  const f = mock.rows.get(`${TABLES.mailTemplates}:${MAIL_ID}`)!.fields as Record<string, unknown>;
  return textVersion({ betreff: String(f.Betreff ?? ''), text: String(f.Text ?? '') });
};
const saveReq = (base: string, values: Record<string, string>): TextActionRequest => parseTextAction({ action: 'text_save', kind: 'mail', id: MAIL_ID, base, values, confirm: true }) as TextActionRequest;
const restoreReq = (base: string): TextActionRequest => parseTextAction({ action: 'text_restore', kind: 'mail', id: MAIL_ID, base, confirm: true }) as TextActionRequest;

test('Vorschau setzt bekannte Platzhalter mit Beispieldaten ein und nennt unbekannte; Speichern wird bei unbekannten abgelehnt', async () => {
  assert.deepEqual(missingPlaceholders({ betreff: 'Hi {{firma}}', text: '{{aktion_name}} {{unbekannt}} {{foo-bar}}' }), ['foo-bar', 'unbekannt']);
  assert.deepEqual(renderPlaceholders('Hallo {{ ansprechpartner }} bei {{firma}}: {{link}}'), {
    text: `Hallo ${TEXT_EXAMPLES.ansprechpartner} bei ${TEXT_EXAMPLES.firma}: ${TEXT_EXAMPLES.link}`, missing: [],
  });
  assert.deepEqual(renderPlaceholders('Hallo {{unbekannt}}'), { text: 'Hallo {{unbekannt}}', missing: ['unbekannt'] });
  const preview = previewText('mail', { betreff: 'Infos für {{firma}}', text: 'Guten Tag {{ansprechpartner}},\n{{link}}\n{{fehlt}}' });
  assert.deepEqual(preview.parts, { betreff: 'Infos für TEST Musterbau GmbH', text: `Guten Tag ${TEXT_EXAMPLES.ansprechpartner},\n${TEXT_EXAMPLES.link}\n{{fehlt}}` });
  assert.deepEqual(preview.missing, ['fehlt']);
  assert.deepEqual(previewText('statement', { aussage: 'TEST Aussage' }), { parts: { aussage: 'TEST Aussage' }, missing: [] });

  const base = textVersion(OLD_MAIL);
  assert.equal(parseTextAction({ action: 'text_save', kind: 'mail', id: MAIL_ID, base, values: { betreff: 'x' } }), 'confirm_missing');
  assert.equal(parseTextAction({ action: 'text_delete', kind: 'mail', id: MAIL_ID, base, confirm: true }), 'bad_action');
  assert.equal(parseTextAction({ action: 'text_save', kind: 'kanal', id: MAIL_ID, base, values: {}, confirm: true }), 'bad_kind');
  assert.equal(parseTextAction({ action: 'text_save', kind: 'mail', id: 'rec123', base, values: {}, confirm: true }), 'bad_id');
  assert.equal(parseTextAction({ action: 'text_save', kind: 'mail', id: MAIL_ID, values: {}, confirm: true }), 'base_missing');
  assert.equal(parseTextAction({ action: 'text_save', kind: 'mail', id: MAIL_ID, base: 'alt', values: {}, confirm: true }), 'bad_base');
  assert.equal(parseTextAction({ action: 'text_save', kind: 'mail', id: MAIL_ID, base, values: { status: 'x' }, confirm: true }), 'bad_field');
  assert.equal(parseTextAction({ action: 'text_save', kind: 'mail', id: MAIL_ID, base, values: { betreff: 1 }, confirm: true }), 'bad_value');
  assert.equal(parseTextAction({ action: 'text_save', kind: 'mail', id: MAIL_ID, base, values: { betreff: 'x'.repeat(50_001) }, confirm: true }), 'too_long');
  assert.deepEqual(parseTextAction({ action: 'text_save', kind: 'mail', id: MAIL_ID, base, values: { betreff: 'x' }, confirm: true }), { action: 'text_save', kind: 'mail', id: MAIL_ID, base, values: { betreff: 'x' } });
  assert.deepEqual(parseTextAction({ action: 'text_restore', kind: 'leitfaden', id: MAIL_ID, base, confirm: true }), { action: 'text_restore', kind: 'leitfaden', id: MAIL_ID, base });

  const memory = memoryStore();
  const mock = mockAirtable(mailSeed);
  const result = await runTextAction(saveReq(base, { betreff: 'Neu {{firma}}', text: 'Hallo {{unbekannt}}' }), envWith(memory.store, mock.fetchImpl), 'denis@example.com', NOW, mock.fetchImpl);
  assert.deepEqual(result, { ok: false, status: 422, code: 'placeholder_missing', missing: ['unbekannt'] });
  assert.deepEqual(mock.calls.map((c) => c.method), ['GET']); // kein Protokoll, kein Schreiben
});

test('Speichern protokolliert zuerst, prüft vor dem Patch erneut, schreibt nur geänderte Felder und merkt den vorigen Stand', async () => {
  const memory = memoryStore();
  const mock = mockAirtable(mailSeed);
  const base = textVersion(OLD_MAIL);
  const env = envWith(memory.store, mock.fetchImpl);
  const result = await runTextAction(saveReq(base, { betreff: 'Neu {{firma}}' }), env, 'denis@example.com', NOW, mock.fetchImpl);
  assert.deepEqual(result, { ok: true, changed: true, values: { betreff: 'Neu {{firma}}', text: 'Alt {{ansprechpartner}}' }, historySaved: true });
  assert.deepEqual(mock.calls.map((c) => `${c.method} ${c.table}`), [`GET ${TABLES.mailTemplates}`, `POST ${TABLES.errors}`, `GET ${TABLES.mailTemplates}`, `PATCH ${TABLES.mailTemplates}`]);
  const log = mock.calls[1].fields as Record<string, any>;
  assert.match(String(log.Kurztext), /Text geändert/);
  const message = JSON.parse(String(log.Meldung));
  assert.deepEqual(message.alt, OLD_MAIL);
  assert.deepEqual(message.neu, { betreff: 'Neu {{firma}}', text: 'Alt {{ansprechpartner}}' });
  assert.equal(message.wer, 'denis@example.com');
  assert.deepEqual(mock.calls[3].fields, { Betreff: 'Neu {{firma}}' }); // Text unberührt, wird nicht mitgeschickt
  assert.equal((mock.rows.get(`${TABLES.mailTemplates}:${MAIL_ID}`)!.fields as any).Aktiv, true);
  const keys = Object.keys(memory.data).filter((key) => key.startsWith(textHistoryPrefix('mail', MAIL_ID)));
  assert.equal(keys.length, 1);
  const history = JSON.parse(memory.data[keys[0]]);
  assert.deepEqual(history.fields, OLD_MAIL);
  assert.equal(history.by, 'denis@example.com');

  // Unverändert: kein Protokoll, kein Patch, kein neuer Stand.
  const before = mock.calls.length;
  const unchanged = await runTextAction(saveReq(mailVersion(mock), { betreff: 'Neu {{firma}}' }), env, 'denis@example.com', NOW2, mock.fetchImpl);
  assert.deepEqual(unchanged, { ok: true, changed: false, values: { betreff: 'Neu {{firma}}', text: 'Alt {{ansprechpartner}}' } });
  assert.equal(mock.calls.length, before + 1); // nur GET
  assert.equal(Object.keys(memory.data).filter((key) => key.startsWith(textHistoryPrefix('mail', MAIL_ID))).length, 1);
});

test('Veralteter Stand wird mit 409 conflict abgelehnt; gleichzeitige Speicherungen überschreiben sich nicht', async () => {
  const memory = memoryStore();
  let changedInBetween = false;
  const mock = mockAirtable(mailSeed, {
    onErrorLog: () => {
      // Zwischen Protokoll und Patch ändert eine andere Worker-Instanz den Text.
      if (changedInBetween) return;
      changedInBetween = true;
      const row = mock.rows.get(`${TABLES.mailTemplates}:${MAIL_ID}`)!;
      row.fields = { ...row.fields, Betreff: 'Fremd {{firma}}' };
    },
  });
  const env = envWith(memory.store, mock.fetchImpl);
  const base = textVersion(OLD_MAIL);
  const result = await runTextAction(saveReq(base, { betreff: 'Meins {{firma}}' }), env, 'denis@example.com', NOW, mock.fetchImpl);
  assert.deepEqual(result, { ok: false, status: 409, code: 'conflict' });
  assert.ok(!mock.calls.some((c) => c.method === 'PATCH'));
  assert.equal(mock.calls.filter((c) => c.method === 'POST').length, 2); // Protokoll + „nicht ausgeführt“
  assert.equal((mock.rows.get(`${TABLES.mailTemplates}:${MAIL_ID}`)!.fields as any).Betreff, 'Fremd {{firma}}');
  assert.equal(Object.keys(memory.data).length, 0);

  // Zwei gleichzeitige Speicherungen mit demselben Ausgangsstand: genau eine gewinnt, die andere bekommt conflict.
  const memory2 = memoryStore();
  const mock2 = mockAirtable(mailSeed);
  const env2 = envWith(memory2.store, mock2.fetchImpl);
  // Zwei getrennte Worker-Instanzen (verschiedene env-Objekte) mit derselben TEXT_LOCK-Bindung.
  const env2Other = { ...env2 };
  const [a, b] = await Promise.all([
    runTextAction(saveReq(base, { betreff: 'A {{firma}}' }), env2, 'a@example.com', NOW, mock2.fetchImpl),
    runTextAction(saveReq(base, { betreff: 'B {{firma}}' }), env2Other, 'b@example.com', NOW, mock2.fetchImpl),
  ]);
  const outcomes = [a, b];
  assert.equal(outcomes.filter((o) => o.ok).length, 1);
  assert.deepEqual(outcomes.find((o) => !o.ok), { ok: false, status: 409, code: 'conflict' });
  assert.equal(mock2.calls.filter((c) => c.method === 'PATCH').length, 1);
  assert.equal(Object.keys(memory2.data).filter((key) => key.startsWith(textHistoryPrefix('mail', MAIL_ID))).length, 1);
});

test('Der vorige Stand lässt sich wiederherstellen und die Wiederherstellung wieder rückgängig machen', async () => {
  const memory = memoryStore();
  const mock = mockAirtable(mailSeed);
  const env = envWith(memory.store, mock.fetchImpl);
  const save = (betreff: string, text: string, now: Date) => runTextAction(
    saveReq(mailVersion(mock), { betreff, text }), env, 'denis@example.com', now, mock.fetchImpl,
  );
  await save('Stand 1 {{firma}}', 'Text 1 {{ansprechpartner}}', NOW);
  await save('Stand 2 {{firma}}', 'Text 2 {{ansprechpartner}}', NOW2);
  assert.equal(Object.keys(memory.data).filter((key) => key.startsWith(textHistoryPrefix('mail', MAIL_ID))).length, 2);

  const restore = (now: Date) => runTextAction(restoreReq(mailVersion(mock)), env, 'denis@example.com', now, mock.fetchImpl);
  const first = await restore(NOW3);
  assert.deepEqual(first, { ok: true, changed: true, values: { betreff: 'Stand 1 {{firma}}', text: 'Text 1 {{ansprechpartner}}' } });
  assert.deepEqual((mock.rows.get(`${TABLES.mailTemplates}:${MAIL_ID}`)!.fields as any).Betreff, 'Stand 1 {{firma}}');
  assert.ok(mock.calls.some((c) => c.method === 'POST' && String((c.fields as any)?.Kurztext).includes('wiederhergestellt')));
  assert.equal(Object.keys(memory.data).filter((key) => key.startsWith(textHistoryPrefix('mail', MAIL_ID))).length, 2); // alter Stand + ersetzter Stand
  // Der ersetzte Stand (Stand 2) wurde in den Verlauf geschrieben; die Wiederherstellung lässt sich rückgängig machen.
  const second = await restore(NOW3);
  assert.deepEqual(second, { ok: true, changed: true, values: { betreff: 'Stand 2 {{firma}}', text: 'Text 2 {{ansprechpartner}}' } });
  const third = await restore(NOW3);
  assert.deepEqual(third, { ok: true, changed: true, values: { betreff: 'Stand 1 {{firma}}', text: 'Text 1 {{ansprechpartner}}' } });
  assert.equal(Object.keys(memory.data).filter((key) => key.startsWith(textHistoryPrefix('mail', MAIL_ID))).length, 2);

  // Ohne Verlauf: no_history; ohne KV, ohne Schreib-Token oder ohne TEXT_LOCK: not_configured.
  const fresh = mockAirtable(mailSeed);
  const freshEnv = envWith(memoryStore().store, fresh.fetchImpl);
  assert.deepEqual(await runTextAction(restoreReq(mailVersion(fresh)), freshEnv, 'x', NOW, fresh.fetchImpl), { ok: false, status: 409, code: 'no_history' });
  const noKv = await runTextAction(restoreReq(mailVersion(mock)), envWith(undefined, mock.fetchImpl), 'x', NOW, mock.fetchImpl);
  assert.deepEqual(noKv, { ok: false, status: 503, code: 'not_configured' });
  const noToken = await runTextAction(restoreReq(mailVersion(mock)), { ...env, AIRTABLE_WRITE_TOKEN: undefined }, 'x', NOW, mock.fetchImpl);
  assert.deepEqual(noToken, { ok: false, status: 503, code: 'not_configured' });
  const noLock = await runTextAction(restoreReq(mailVersion(mock)), { ...env, TEXT_LOCK: undefined }, 'x', NOW, mock.fetchImpl);
  assert.deepEqual(noLock, { ok: false, status: 503, code: 'not_configured' });
});

test('Scheitert das Aufräumen nach dem Wiederherstellen, warnt die Antwort; der nächste Aufruf macht die Wiederherstellung rückgängig', async () => {
  const inner = memoryStore();
  let failDeletes = 2; // erster Aufruf: beide Versuche scheitern; danach klappt das Löschen
  const store: WatchStore = {
    ...inner.store,
    delete: async (key) => {
      if (failDeletes > 0) { failDeletes -= 1; throw new Error('kv down'); }
      await inner.store.delete(key);
    },
  };
  const mock = mockAirtable(mailSeed);
  const env = envWith(store, mock.fetchImpl);
  await runTextAction(saveReq(mailVersion(mock), { betreff: 'Stand 1 {{firma}}', text: 'Text 1' }), env, 'x', NOW, mock.fetchImpl);
  await runTextAction(saveReq(mailVersion(mock), { betreff: 'Stand 2 {{firma}}', text: 'Text 2' }), env, 'x', NOW2, mock.fetchImpl);
  const first = await runTextAction(restoreReq(mailVersion(mock)), env, 'x', NOW3, mock.fetchImpl);
  assert.deepEqual(first, { ok: true, changed: true, values: { betreff: 'Stand 1 {{firma}}', text: 'Text 1' }, historySaved: true, historyCleanupFailed: true });
  const second = await runTextAction(restoreReq(mailVersion(mock)), env, 'x', NOW3, mock.fetchImpl);
  assert.deepEqual(second, { ok: true, changed: true, values: { betreff: 'Stand 2 {{firma}}', text: 'Text 2' } });
});

test('Fehler: Protokoll scheitert vor der Änderung; Schreibfehler wird nachprotokolliert und ändert keinen Verlauf', async () => {
  const memory = memoryStore();
  const base = textVersion(OLD_MAIL);
  const req = saveReq(base, { betreff: 'Neu', text: 'Text' });
  const failingLog = mockAirtable(mailSeed, { failLog: true });
  const envLog = envWith(memory.store, failingLog.fetchImpl);
  assert.deepEqual(await runTextAction(req, envLog, 'x', NOW, failingLog.fetchImpl), { ok: false, status: 502, code: 'log_failed' });
  assert.ok(!failingLog.calls.some((c) => c.method === 'PATCH'));
  assert.equal(Object.keys(memory.data).length, 0);

  const failingPatch = mockAirtable(mailSeed, { failPatch: true });
  const envPatch = envWith(memory.store, failingPatch.fetchImpl);
  assert.deepEqual(await runTextAction(req, envPatch, 'x', NOW, failingPatch.fetchImpl), { ok: false, status: 502, code: 'write_failed' });
  assert.equal(failingPatch.calls.filter((c) => c.method === 'POST').length, 2); // Protokoll + Fehlerprotokoll
  assert.equal(Object.keys(memory.data).length, 0);
  assert.equal((failingPatch.rows.get(`${TABLES.mailTemplates}:${MAIL_ID}`)!.fields as any).Betreff, 'Alt {{firma}}');
});

test('Seitendaten der Texte enthalten Einträge mit Version, Beispieldaten und Platzhalter, ohne Filterwirkung', () => {
  const fields = { betreff: 'Hi {{firma}}', text: 'Text' };
  const extra: TextsExtra = {
    fetchedAt: NOW.toISOString(),
    entries: [{ id: MAIL_ID, kind: 'mail', title: 'offer_v1', meta: 'offer · aktiv', fields, version: textVersion(fields) }],
    truncated: [],
  };
  const raw = { config: { timezone: 'Europe/Berlin' } } as any;
  const page = buildTextsPage(raw, extra, NOW, 'real');
  assert.equal(page.page, 'texts');
  assert.equal(page.entries.length, 1);
  assert.equal(page.entries[0].version, textVersion(fields));
  assert.equal(page.examples.firma, 'TEST Musterbau GmbH');
  assert.ok(page.placeholders.includes('ansprechpartner'));
  assert.equal(page.timezone, 'Europe/Berlin');
});


test('TextLock (Durable Object) führt zwei gleichzeitige Speicherungen nacheinander aus; die zweite bekommt conflict', async () => {
  const memory = memoryStore();
  const mock = mockAirtable(mailSeed);
  const env = envWith(memory.store, mock.fetchImpl);
  const originalFetch = globalThis.fetch;
  globalThis.fetch = mock.fetchImpl;
  try {
    const lock = new TextLock({}, env);
    const make = (values: Record<string, string>) => new Request('https://text-lock/run', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ req: saveReq(textVersion(OLD_MAIL), values), viewer: 'x', now: NOW.toISOString() }),
    });
    const [ra, rb] = await Promise.all([
      lock.fetch(make({ betreff: 'A {{firma}}' })).then((r) => r.json()),
      lock.fetch(make({ betreff: 'B {{firma}}' })).then((r) => r.json()),
    ]);
    assert.equal([ra, rb].filter((r) => r.ok).length, 1);
    assert.deepEqual([ra, rb].find((r) => !r.ok), { ok: false, status: 409, code: 'conflict' });
    assert.equal(mock.calls.filter((c) => c.method === 'PATCH').length, 1);
    const bad = await lock.fetch(new Request('https://text-lock/run', { method: 'POST', body: 'kein json' })).then((r) => r.json());
    assert.deepEqual(bad, { ok: false, status: 400, code: 'bad_lock_request' });
  } finally {
    globalThis.fetch = originalFetch;
  }
});


test('Zwei Speicherungen in derselben Millisekunde behalten ihre Reihenfolge, auch wenn das Auflisten beim zweiten Mal scheitert', async () => {
  const memory = memoryStore();
  let failList = false;
  const store: WatchStore = {
    ...memory.store,
    list: async (options) => {
      if (failList) throw new Error('kv list down');
      return memory.store.list(options);
    },
  };
  const mock = mockAirtable(mailSeed);
  const env = envWith(store, mock.fetchImpl);
  const originalRandom = Math.random;
  const values = [0.999, 0.999, 0.001, 0.001];
  let call = 0;
  Math.random = () => values[Math.min(call++, values.length - 1)];
  try {
    await runTextAction(saveReq(mailVersion(mock), { betreff: 'Stand 1 {{firma}}', text: 'Text 1' }), env, 'x', NOW, mock.fetchImpl);
    failList = true; // die zweite Speicherung kann den Verlauf nicht auflisten
    const second = await runTextAction(saveReq(mailVersion(mock), { betreff: 'Stand 2 {{firma}}', text: 'Text 2' }), env, 'x', NOW, mock.fetchImpl);
    assert.equal(second.ok, true);
    if (second.ok) assert.equal(second.historySaved, true);
  } finally {
    Math.random = originalRandom;
    failList = false;
  }
  const prefix = textHistoryPrefix('mail', MAIL_ID);
  const orderOf = (key: string) => {
    const parts = key.slice(prefix.length).split(':');
    return Number(parts[0] === 'v1' ? parts[1] : parts[0]);
  };
  const orders = Object.keys(memory.data).filter((key) => key.startsWith(prefix)).map(orderOf).sort((a, b) => a - b);
  assert.equal(orders.length, 2);
  assert.ok(orders[1] > orders[0], `Fortschrittsnummern müssen aufsteigen: ${orders.join(', ')}`);
  const restored = await runTextAction(restoreReq(mailVersion(mock)), env, 'x', NOW, mock.fetchImpl);
  assert.deepEqual(restored, { ok: true, changed: true, values: { betreff: 'Stand 1 {{firma}}', text: 'Text 1' } });
});

test('TextLock: eine hängende Aktion läuft in das Zeitlimit und blockiert die nächste nicht', async () => {
  const memory = memoryStore();
  const mock = mockAirtable(mailSeed);
  const env = envWith(memory.store, mock.fetchImpl);
  const originalFetch = globalThis.fetch;
  let first = true;
  globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
    const table = new URL(String(input)).pathname.split('/')[3];
    if (first && table === TABLES.mailTemplates) {
      first = false;
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
      });
    }
    return mock.fetchImpl(input, init);
  }) as typeof fetch;
  const keepAlive = setTimeout(() => {}, 100);
  try {
    const lock = new TextLock({}, env, 20);
    const make = (betreff: string) => new Request('https://text-lock/run', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ req: saveReq(textVersion(OLD_MAIL), { betreff }), viewer: 'x', now: NOW.toISOString() }),
    });
    const [hung, next] = await Promise.all([
      lock.fetch(make('Hängt {{firma}}')).then((r) => r.json()),
      lock.fetch(make('Danach {{firma}}')).then((r) => r.json()),
    ]);
    assert.deepEqual(hung, { ok: false, status: 502, code: 'read_failed' });
    assert.equal(next.ok, true);
    assert.equal((mock.rows.get(`${TABLES.mailTemplates}:${MAIL_ID}`)!.fields as any).Betreff, 'Danach {{firma}}');
  } finally {
    clearTimeout(keepAlive);
    globalThis.fetch = originalFetch;
  }
});

test('TextLock: ein stockender Anfrage-Rumpf hält die Warteschlange nicht auf', async () => {
  const memory = memoryStore();
  const mock = mockAirtable(mailSeed);
  const env = envWith(memory.store, mock.fetchImpl);
  const originalFetch = globalThis.fetch;
  globalThis.fetch = mock.fetchImpl;
  try {
    const lock = new TextLock({}, env, 1_000);
    let bodyController!: ReadableStreamDefaultController<Uint8Array>;
    const stream = new ReadableStream<Uint8Array>({ start(controller) { bodyController = controller; } });
    const stalled = new Request('https://text-lock/run', { method: 'POST', body: stream, duplex: 'half' } as RequestInit);
    const stalledResponse = lock.fetch(stalled).then((r) => r.json());
    const good = await lock.fetch(new Request('https://text-lock/run', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ req: saveReq(textVersion(OLD_MAIL), { betreff: 'Schnell {{firma}}' }), viewer: 'x', now: NOW.toISOString() }),
    })).then((r) => r.json());
    assert.equal(good.ok, true);
    bodyController.close();
    assert.deepEqual(await stalledResponse, { ok: false, status: 400, code: 'bad_lock_request' });
  } finally {
    globalThis.fetch = originalFetch;
  }
});


test('Scheitert das Auflisten des Verlaufs beim Speichern, wird der vorige Stand trotzdem gesichert und ist wiederherstellbar', async () => {
  const memory = memoryStore();
  let failList = true;
  const store: WatchStore = {
    ...memory.store,
    list: async (options) => {
      if (failList) { failList = false; throw new Error('kv list down'); }
      return memory.store.list(options);
    },
  };
  const mock = mockAirtable(mailSeed);
  const env = envWith(store, mock.fetchImpl);
  const saved = await runTextAction(saveReq(textVersion(OLD_MAIL), { betreff: 'Neu {{firma}}' }), env, 'denis@example.com', NOW, mock.fetchImpl);
  assert.deepEqual(saved, { ok: true, changed: true, values: { betreff: 'Neu {{firma}}', text: 'Alt {{ansprechpartner}}' }, historySaved: true });
  const restored = await runTextAction(restoreReq(mailVersion(mock)), env, 'denis@example.com', NOW3, mock.fetchImpl);
  assert.deepEqual(restored, { ok: true, changed: true, values: OLD_MAIL });
});


test('Scheitert das Sichern des ersetzten Stands beim Wiederherstellen, wird nicht wiederhergestellt', async () => {
  const memory = memoryStore();
  let failPut = false;
  const store: WatchStore = {
    ...memory.store,
    put: async (key, value) => {
      if (failPut) throw new Error('kv put down');
      await memory.store.put(key, value);
    },
  };
  const mock = mockAirtable(mailSeed);
  const env = envWith(store, mock.fetchImpl);
  await runTextAction(saveReq(mailVersion(mock), { betreff: 'Stand 1 {{firma}}', text: 'Text 1' }), env, 'x', NOW, mock.fetchImpl);
  const patches = mock.calls.filter((c) => c.method === 'PATCH').length;
  failPut = true;
  const failed = await runTextAction(restoreReq(mailVersion(mock)), env, 'x', NOW3, mock.fetchImpl);
  assert.deepEqual(failed, { ok: false, status: 502, code: 'history_failed' });
  assert.equal(mock.calls.filter((c) => c.method === 'PATCH').length, patches);
  assert.equal((mock.rows.get(`${TABLES.mailTemplates}:${MAIL_ID}`)!.fields as any).Betreff, 'Stand 1 {{firma}}');
  failPut = false;
  const ok = await runTextAction(restoreReq(mailVersion(mock)), env, 'x', NOW3, mock.fetchImpl);
  assert.deepEqual(ok, { ok: true, changed: true, values: OLD_MAIL });
});

test('Alte Verlaufseinträge mit Zeitstempel-Schlüssel bleiben hinter neuen Folgen-Schlüsseln', async () => {
  const memory = memoryStore();
  const mock = mockAirtable(mailSeed);
  const env = envWith(memory.store, mock.fetchImpl);
  const prefix = textHistoryPrefix('mail', MAIL_ID);
  // Eintrag im alten Schlüsselformat (Zeitstempel zuerst), der bei reiner Textsortierung hinter „v1:…“ läge.
  memory.data[`${prefix}001000000000000:legacy0000000000`] = JSON.stringify({
    at: '2026-01-01T00:00:00.000Z', by: 'Alt', fields: { betreff: 'Uralt {{firma}}', text: 'Uralt {{ansprechpartner}}' },
  });
  await runTextAction(saveReq(mailVersion(mock), { betreff: 'Stand 1 {{firma}}', text: 'Text 1' }), env, 'x', NOW, mock.fetchImpl);
  const restored = await runTextAction(restoreReq(mailVersion(mock)), env, 'x', NOW3, mock.fetchImpl);
  assert.deepEqual(restored, { ok: true, changed: true, values: OLD_MAIL });
});
