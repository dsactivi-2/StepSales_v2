// Seite Texte (#839): Vorschau, Platzhalter, Protokoll vor Änderung, voriger Stand. Alle Daten fiktiv.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { TABLES } from '../src/airtable.ts';
import {
  buildTextsPage, missingPlaceholders, parseTextAction, previewText, renderPlaceholders, runTextAction, TEXT_EXAMPLES,
  TEXT_HISTORY_PREFIX, type TextEnv,
} from '../src/texts.ts';
import type { TextsExtra, WatchStore } from '../src/types.ts';

const NOW = new Date('2026-12-15T12:00:00.000Z');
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
function mockAirtable(seed: { table: string; id: string; fields: Record<string, unknown> }[], options: { failPatch?: boolean; failLog?: boolean; failGet?: boolean } = {}) {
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

  assert.equal(parseTextAction({ action: 'text_save', kind: 'mail', id: MAIL_ID, values: { betreff: 'x' } }), 'confirm_missing');
  assert.equal(parseTextAction({ action: 'text_delete', kind: 'mail', id: MAIL_ID, confirm: true }), 'bad_action');
  assert.equal(parseTextAction({ action: 'text_save', kind: 'kanal', id: MAIL_ID, values: {}, confirm: true }), 'bad_kind');
  assert.equal(parseTextAction({ action: 'text_save', kind: 'mail', id: 'rec123', values: {}, confirm: true }), 'bad_id');
  assert.equal(parseTextAction({ action: 'text_save', kind: 'mail', id: MAIL_ID, values: { status: 'x' }, confirm: true }), 'bad_field');
  assert.equal(parseTextAction({ action: 'text_save', kind: 'mail', id: MAIL_ID, values: { betreff: 1 }, confirm: true }), 'bad_value');
  assert.equal(parseTextAction({ action: 'text_save', kind: 'mail', id: MAIL_ID, values: { betreff: 'x'.repeat(50_001) }, confirm: true }), 'too_long');
  assert.deepEqual(parseTextAction({ action: 'text_save', kind: 'mail', id: MAIL_ID, values: { betreff: 'x' }, confirm: true }), { action: 'text_save', kind: 'mail', id: MAIL_ID, values: { betreff: 'x' } });
  assert.deepEqual(parseTextAction({ action: 'text_restore', kind: 'leitfaden', id: MAIL_ID, confirm: true }), { action: 'text_restore', kind: 'leitfaden', id: MAIL_ID });

  const memory = memoryStore();
  const mock = mockAirtable(mailSeed);
  const env: TextEnv = { AIRTABLE_WRITE_TOKEN: 'x', AIRTABLE_BASE_ID: 'appTEST', AIRTABLE_API_URL: 'https://airtable.test', WATCH_STATE: memory.store };
  const req = parseTextAction({ action: 'text_save', kind: 'mail', id: MAIL_ID, values: { betreff: 'Neu {{firma}}', text: 'Hallo {{unbekannt}}' }, confirm: true });
  assert.ok(typeof req === 'object');
  const result = await runTextAction(req, env, 'denis@example.com', NOW, mock.fetchImpl);
  assert.deepEqual(result, { ok: false, status: 422, code: 'placeholder_missing', missing: ['unbekannt'] });
  assert.deepEqual(mock.calls.map((c) => c.method), ['GET']); // kein Protokoll, kein Schreiben
});

test('Speichern protokolliert zuerst, schreibt nur bearbeitbare Felder und merkt den vorigen Stand', async () => {
  const memory = memoryStore();
  const mock = mockAirtable(mailSeed);
  const env: TextEnv = { AIRTABLE_WRITE_TOKEN: 'x', AIRTABLE_BASE_ID: 'appTEST', AIRTABLE_API_URL: 'https://airtable.test', WATCH_STATE: memory.store };
  const req = parseTextAction({ action: 'text_save', kind: 'mail', id: MAIL_ID, values: { betreff: 'Neu {{firma}}', text: 'Hallo {{ansprechpartner}}' }, confirm: true });
  assert.ok(typeof req === 'object');
  const result = await runTextAction(req, env, 'denis@example.com', NOW, mock.fetchImpl);
  assert.deepEqual(result, { ok: true, changed: true, values: { betreff: 'Neu {{firma}}', text: 'Hallo {{ansprechpartner}}' }, historySaved: true });
  assert.deepEqual(mock.calls.map((c) => `${c.method} ${c.table}`), [`GET ${TABLES.mailTemplates}`, `POST ${TABLES.errors}`, `PATCH ${TABLES.mailTemplates}`]);
  const log = mock.calls[1].fields as Record<string, any>;
  assert.match(String(log.Kurztext), /Text geändert/);
  const message = JSON.parse(String(log.Meldung));
  assert.deepEqual(message.alt, { betreff: 'Alt {{firma}}', text: 'Alt {{ansprechpartner}}' });
  assert.deepEqual(message.neu, { betreff: 'Neu {{firma}}', text: 'Hallo {{ansprechpartner}}' });
  assert.equal(message.wer, 'denis@example.com');
  assert.deepEqual(mock.calls[2].fields, { Betreff: 'Neu {{firma}}', Text: 'Hallo {{ansprechpartner}}' });
  assert.equal((mock.rows.get(`${TABLES.mailTemplates}:${MAIL_ID}`)!.fields as any).Aktiv, true);
  const histKey = `${TEXT_HISTORY_PREFIX}mail:${MAIL_ID}`;
  const history = JSON.parse(memory.data[histKey]);
  assert.equal(history.length, 1);
  assert.deepEqual(history[0].fields, { betreff: 'Alt {{firma}}', text: 'Alt {{ansprechpartner}}' });
  assert.equal(history[0].by, 'denis@example.com');

  // Unverändert: kein Protokoll, kein Patch, kein neuer Stand.
  const before = mock.calls.length;
  const unchanged = await runTextAction(parseTextAction({ action: 'text_save', kind: 'mail', id: MAIL_ID, values: { betreff: 'Neu {{firma}}', text: 'Hallo {{ansprechpartner}}' }, confirm: true }) as any, env, 'denis@example.com', NOW, mock.fetchImpl);
  assert.deepEqual(unchanged, { ok: true, changed: false, values: { betreff: 'Neu {{firma}}', text: 'Hallo {{ansprechpartner}}' } });
  assert.equal(mock.calls.length, before + 1); // nur GET
  assert.equal(JSON.parse(memory.data[histKey]).length, 1);
});

test('Der vorige Stand lässt sich schrittweise wiederherstellen; ohne Verlauf oder ohne KV gibt es eine klare Meldung', async () => {
  const memory = memoryStore();
  const mock = mockAirtable(mailSeed);
  const env: TextEnv = { AIRTABLE_WRITE_TOKEN: 'x', AIRTABLE_BASE_ID: 'appTEST', AIRTABLE_API_URL: 'https://airtable.test', WATCH_STATE: memory.store };
  const save = (betreff: string, text: string) => runTextAction(
    parseTextAction({ action: 'text_save', kind: 'mail', id: MAIL_ID, values: { betreff, text }, confirm: true }) as any, env, 'denis@example.com', NOW, mock.fetchImpl,
  );
  await save('Stand 1 {{firma}}', 'Text 1 {{ansprechpartner}}');
  await save('Stand 2 {{firma}}', 'Text 2 {{ansprechpartner}}');
  assert.equal(JSON.parse(memory.data[`${TEXT_HISTORY_PREFIX}mail:${MAIL_ID}`]).length, 2);

  const restore = () => runTextAction({ action: 'text_restore', kind: 'mail', id: MAIL_ID }, env, 'denis@example.com', NOW, mock.fetchImpl);
  const first = await restore();
  assert.deepEqual(first, { ok: true, changed: true, values: { betreff: 'Stand 1 {{firma}}', text: 'Text 1 {{ansprechpartner}}' } });
  assert.deepEqual((mock.rows.get(`${TABLES.mailTemplates}:${MAIL_ID}`)!.fields as any).Betreff, 'Stand 1 {{firma}}');
  assert.ok(mock.calls.some((c) => c.method === 'POST' && String((c.fields as any)?.Kurztext).includes('wiederhergestellt')));
  assert.equal(JSON.parse(memory.data[`${TEXT_HISTORY_PREFIX}mail:${MAIL_ID}`]).length, 1);
  const second = await restore();
  assert.deepEqual(second, { ok: true, changed: true, values: { betreff: 'Alt {{firma}}', text: 'Alt {{ansprechpartner}}' } });
  assert.deepEqual(JSON.parse(memory.data[`${TEXT_HISTORY_PREFIX}mail:${MAIL_ID}`]), []);
  assert.deepEqual(await restore(), { ok: false, status: 409, code: 'no_history' });

  // Ohne KV: Speichern geht, Wiederherstellen meldet not_configured; ohne Schreib-Token: not_configured.
  const noKv = await runTextAction({ action: 'text_restore', kind: 'mail', id: MAIL_ID }, { ...env, WATCH_STATE: undefined }, 'x', NOW, mock.fetchImpl);
  assert.deepEqual(noKv, { ok: false, status: 503, code: 'not_configured' });
  const noToken = await runTextAction({ action: 'text_restore', kind: 'mail', id: MAIL_ID }, { ...env, AIRTABLE_WRITE_TOKEN: undefined }, 'x', NOW, mock.fetchImpl);
  assert.deepEqual(noToken, { ok: false, status: 503, code: 'not_configured' });
});

test('Fehler: Protokoll scheitert vor der Änderung; Schreibfehler wird nachprotokolliert und ändert keinen Verlauf', async () => {
  const memory = memoryStore();
  const failingLog = mockAirtable(mailSeed, { failLog: true });
  const env: TextEnv = { AIRTABLE_WRITE_TOKEN: 'x', AIRTABLE_BASE_ID: 'appTEST', AIRTABLE_API_URL: 'https://airtable.test', WATCH_STATE: memory.store };
  const req = parseTextAction({ action: 'text_save', kind: 'mail', id: MAIL_ID, values: { betreff: 'Neu', text: 'Text' }, confirm: true }) as any;
  assert.deepEqual(await runTextAction(req, env, 'x', NOW, failingLog.fetchImpl), { ok: false, status: 502, code: 'log_failed' });
  assert.ok(!failingLog.calls.some((c) => c.method === 'PATCH'));
  assert.equal(Object.keys(memory.data).length, 0);

  const failingPatch = mockAirtable(mailSeed, { failPatch: true });
  assert.deepEqual(await runTextAction(req, env, 'x', NOW, failingPatch.fetchImpl), { ok: false, status: 502, code: 'write_failed' });
  assert.equal(failingPatch.calls.filter((c) => c.method === 'POST').length, 2); // Protokoll + Fehlerprotokoll
  assert.equal(Object.keys(memory.data).length, 0);
  assert.equal((failingPatch.rows.get(`${TABLES.mailTemplates}:${MAIL_ID}`)!.fields as any).Betreff, 'Alt {{firma}}');
});

test('Seitendaten der Texte enthalten Einträge, Beispieldaten und Platzhalter, ohne Filterwirkung', () => {
  const extra: TextsExtra = {
    fetchedAt: NOW.toISOString(),
    entries: [{ id: MAIL_ID, kind: 'mail', title: 'offer_v1', meta: 'offer · aktiv', fields: { betreff: 'Hi {{firma}}', text: 'Text' } }],
    truncated: [],
  };
  const raw = { config: { timezone: 'Europe/Berlin' } } as any;
  const page = buildTextsPage(raw, extra, NOW, 'real');
  assert.equal(page.page, 'texts');
  assert.equal(page.entries.length, 1);
  assert.equal(page.examples.firma, 'TEST Musterbau GmbH');
  assert.ok(page.placeholders.includes('ansprechpartner'));
  assert.equal(page.timezone, 'Europe/Berlin');
});
