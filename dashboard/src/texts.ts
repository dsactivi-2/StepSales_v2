// Texte verwalten (#839): Leitfäden, Mail-Vorlagen und Marketing-Aussagen lesen, mit Beispieldaten eine Vorschau
// zeigen, Änderungen erst protokollieren und dann nach Airtable schreiben; Platzhalter müssen bekannt sein.
// Der vorige Stand liegt (ohne Personendaten außer der anmeldenden Person im Protokoll) im KV `WATCH_STATE` unter
// `text_history:<art>:<record-id>:<zeit>:<zufall>` und lässt sich wiederherstellen. Die Texte selbst bleiben
// Entscheidung des Owners; die Seite schreibt nur, was der Owner bestätigt. Filter Alle / Echtdaten / Testdaten
// wirken nicht (die Tabellen haben kein Feld `Testdaten`).

import { TABLES, textVersion, type Client } from './airtable.ts';
import { DEFAULT_TZ } from './summary.ts';
import { writer, type ControlEnv } from './control.ts';
import type { Raw, Scope, TextEntry, TextKind, TextsExtra, TextsPage, WatchStore } from './types.ts';

export const TEXT_HISTORY_PREFIX = 'text_history:';
export const TEXT_HISTORY_LIMIT = 20;
export const TEXT_VALUE_MAX = 50_000;
export const TEXT_ID = /^rec[A-Za-z0-9]{14}$/;
export const TEXT_VERSION = /^[0-9a-f]{16}$/;

export interface TextFieldSpec { key: string; field: string; }
export interface TextKindConfig {
  table: string;
  fields: TextFieldSpec[];
}

export const TEXT_KINDS: Record<TextKind, TextKindConfig> = {
  leitfaden: {
    table: TABLES.leitfaeden,
    fields: [
      { key: 'ziel', field: 'Ziel' },
      { key: 'einstieg', field: 'Einstieg' },
      { key: 'fragen', field: 'Fragen' },
      { key: 'positionierung', field: 'Positionierung' },
      { key: 'einwaende', field: 'Einwände' },
      { key: 'verboten', field: 'Verboten' },
    ],
  },
  mail: {
    table: TABLES.mailTemplates,
    fields: [
      { key: 'betreff', field: 'Betreff' },
      { key: 'text', field: 'Text' },
    ],
  },
  statement: {
    table: TABLES.statements,
    fields: [{ key: 'aussage', field: 'Aussage' }],
  },
};

/** Fiktive Beispieldaten für die Vorschau; niemals echte Leads oder Nummern. */
export const TEXT_EXAMPLES: Record<string, string> = {
  absender_name: 'TEST Absenderin',
  aktion_gueltig_bis: '31.01.2027',
  aktion_name: 'TEST Winteraktion',
  aktion_prozent: '8 %',
  ansprechpartner: 'TEST Ansprechpartner',
  betrag: '1.000 €',
  endpreis: '1.000 €',
  firma: 'TEST Musterbau GmbH',
  gueltig_bis: '31.12.2026',
  kanaluebersicht: '- TEST-Portal, 30 Tage: TEST Leistung',
  leistungen: 'TEST Leistung',
  link: 'https://example.test/angebot',
  naechster_schritt: 'Rückruf',
  paket: 'TEST Paket',
  rabatt: '8 %',
  rueckruf: '15.12.2026, 10:00',
  signatur: 'TEST Signatur',
  telefon: 'TEST Telefon',
  termin: '16.12.2026, 14:00',
  zusammenfassung: 'TEST Zusammenfassung',
};
export const TEXT_PLACEHOLDERS = Object.keys(TEXT_EXAMPLES);
const PLACEHOLDER = /\{\{\s*([^{}]*?)\s*\}\}/g;

/** Platzhalter im Text, die keine bekannten Werte haben; leere Liste = alle bekannt. */
export function missingPlaceholders(values: Record<string, string>): string[] {
  const missing = new Set<string>();
  for (const value of Object.values(values)) {
    for (const match of value.matchAll(PLACEHOLDER)) {
      const name = match[1];
      if (!/^[a-z0-9_]+$/.test(name) || !Object.hasOwn(TEXT_EXAMPLES, name)) missing.add(name || '(leer)');
    }
  }
  return [...missing].sort();
}

/** Setzt bekannte Platzhalter mit den Beispieldaten ein; unbekannte bleiben stehen und stehen in `missing`. */
export function renderPlaceholders(value: string, examples: Record<string, string> = TEXT_EXAMPLES): { text: string; missing: string[] } {
  const missing = new Set<string>();
  const text = value.replace(PLACEHOLDER, (whole, name: string) => {
    if (/^[a-z0-9_]+$/.test(name) && Object.hasOwn(examples, name)) return examples[name];
    missing.add(name || '(leer)');
    return whole;
  });
  return { text, missing: [...missing].sort() };
}

/** Vorschau eines Textes mit Beispieldaten: bei Mails Betreff und Text, sonst die bearbeitbaren Felder. */
export function previewText(kind: TextKind, fields: Record<string, string>, examples: Record<string, string> = TEXT_EXAMPLES): { parts: Record<string, string>; missing: string[] } {
  const parts: Record<string, string> = {};
  const missing = new Set<string>();
  for (const field of TEXT_KINDS[kind].fields) {
    const raw = fields[field.key] ?? '';
    if (kind === 'mail') {
      const rendered = renderPlaceholders(raw, examples);
      parts[field.key] = rendered.text;
      for (const item of rendered.missing) missing.add(item);
    } else {
      parts[field.key] = raw;
    }
  }
  return { parts, missing: [...missing].sort() };
}

export function buildTextsPage(raw: Raw, extra: TextsExtra, now: Date, scope: Scope): TextsPage {
  return {
    page: 'texts',
    scope,
    generatedAt: now.toISOString(),
    dataAt: extra.fetchedAt,
    timezone: raw.config.timezone || DEFAULT_TZ,
    truncated: [...extra.truncated],
    entries: extra.entries,
    examples: TEXT_EXAMPLES,
    placeholders: TEXT_PLACEHOLDERS,
  };
}

// ---- Schreiben und Wiederherstellen ---------------------------------------------------------------

export interface TextActionRequest {
  action: 'text_save' | 'text_restore';
  kind: TextKind;
  id: string;
  /** Version des Stands, den die Person im Formular gesehen hat (optimistische Sperre). */
  base: string;
  values?: Record<string, string>;
}

export type TextActionResult =
  | { ok: true; changed: boolean; values?: Record<string, string>; historySaved?: boolean; historyCleanupFailed?: boolean }
  | { ok: false; status: number; code: string; missing?: string[] };

export interface TextLockStub {
  fetch(input: string, init?: RequestInit): Promise<Response>;
}
/** Durable-Object-Bindung `TEXT_LOCK`: serialisiert Textaktionen je Zeile über alle Worker-Instanzen. */
export interface TextLockNamespace {
  idFromName(name: string): unknown;
  get(id: unknown): TextLockStub;
}

export interface TextEnv extends ControlEnv {
  WATCH_STATE?: WatchStore;
  TEXT_LOCK?: TextLockNamespace;
}

/** Prüft den Rumpf einer Textaktion. `confirm: true` wie bei den Schaltern; nur erlaubte Felder und Längen. */
export function parseTextAction(body: unknown): TextActionRequest | string {
  if (!body || typeof body !== 'object') return 'bad_body';
  const b = body as Record<string, unknown>;
  if (b.confirm !== true) return 'confirm_missing';
  if (b.action !== 'text_save' && b.action !== 'text_restore') return 'bad_action';
  if (b.kind !== 'leitfaden' && b.kind !== 'mail' && b.kind !== 'statement') return 'bad_kind';
  if (typeof b.id !== 'string' || !TEXT_ID.test(b.id)) return 'bad_id';
  if (typeof b.base !== 'string' || !b.base) return 'base_missing';
  if (!TEXT_VERSION.test(b.base)) return 'bad_base';
  if (b.action === 'text_restore') return { action: 'text_restore', kind: b.kind, id: b.id, base: b.base };
  if (!b.values || typeof b.values !== 'object' || Array.isArray(b.values)) return 'bad_values';
  const allowed = new Set(TEXT_KINDS[b.kind].fields.map((f) => f.key));
  const values: Record<string, string> = {};
  for (const [key, value] of Object.entries(b.values as Record<string, unknown>)) {
    if (!allowed.has(key)) return 'bad_field';
    if (typeof value !== 'string') return 'bad_value';
    if (value.length > TEXT_VALUE_MAX) return 'too_long';
    values[key] = value;
  }
  return { action: 'text_save', kind: b.kind, id: b.id, base: b.base, values };
}

interface HistoryEntry { at: string; by: string; fields: Record<string, string> }

/** Schlüsselpräfix des Verlaufs einer Zeile; jeder Stand hat einen eigenen Schlüssel, damit gleichzeitige Speicherungen sich nicht überschreiben. */
export const textHistoryPrefix = (kind: TextKind, id: string): string => `${TEXT_HISTORY_PREFIX}${kind}:${id}:`;
const nonce = (): string => `${Math.random().toString(36).slice(2)}${Math.random().toString(36).slice(2)}`.replace(/[^a-z0-9]/gi, '').slice(0, 16).padEnd(16, '0');
const historyKey = (kind: TextKind, id: string, timeMs: number): string => `${textHistoryPrefix(kind, id)}${String(timeMs).padStart(15, '0')}:${nonce()}`;
const historyTimeOf = (prefix: string, key: string): number => {
  const first = key.slice(prefix.length).split(':')[0];
  const value = Number(first);
  return Number.isFinite(value) ? value : 0;
};

function normalizeFields(kind: TextKind, values: unknown): Record<string, string> {
  const source = values && typeof values === 'object' ? values as Record<string, unknown> : {};
  const out: Record<string, string> = {};
  for (const spec of TEXT_KINDS[kind].fields) out[spec.key] = typeof source[spec.key] === 'string' ? source[spec.key] as string : '';
  return out;
}

function parseHistoryEntry(raw: string | null): HistoryEntry | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw);
    if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
    if (typeof value.at !== 'string' || typeof value.by !== 'string' || !value.fields || typeof value.fields !== 'object') return null;
    const fields = Object.fromEntries(Object.entries(value.fields as Record<string, unknown>).filter((entry): entry is [string, string] => typeof entry[1] === 'string'));
    return { at: value.at, by: value.by, fields };
  } catch {
    return null;
  }
}

async function listHistoryKeys(store: WatchStore, prefix: string): Promise<string[]> {
  const keys: string[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < 50; page += 1) {
    const result = cursor ? await store.list({ prefix, cursor }) : await store.list({ prefix });
    for (const item of result.keys) keys.push(item.name);
    if (result.list_complete !== false || !result.cursor) break;
    cursor = result.cursor;
  }
  return keys.sort(); // aufsteigend: ältester Stand zuerst (Zeitstempel im Schlüssel)
}

async function deleteHistoryKeys(store: WatchStore, keys: string[]): Promise<boolean> {
  let all = true;
  for (const key of keys) {
    let done = false;
    for (let attempt = 0; attempt < 2 && !done; attempt += 1) {
      try { await store.delete(key); done = true; } catch { /* nächstes Mal */ }
    }
    if (!done) all = false;
  }
  return all;
}

async function pruneHistory(store: WatchStore, kind: TextKind, id: string): Promise<void> {
  const keys = await listHistoryKeys(store, textHistoryPrefix(kind, id));
  const excess = keys.length - TEXT_HISTORY_LIMIT;
  if (excess > 0) await deleteHistoryKeys(store, keys.slice(0, excess));
}

function fieldsOf(kind: TextKind, record: Record<string, unknown>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const spec of TEXT_KINDS[kind].fields) out[spec.key] = typeof record[spec.field] === 'string' ? (record[spec.field] as string) : '';
  return out;
}

function changedFields(kind: TextKind, before: Record<string, string>, after: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const spec of TEXT_KINDS[kind].fields) {
    if ((before[spec.key] ?? '') !== (after[spec.key] ?? '')) out[spec.field] = after[spec.key] ?? '';
  }
  return out;
}

function sameValues(kind: TextKind, a: Record<string, string>, b: Record<string, string>): boolean {
  return TEXT_KINDS[kind].fields.every((spec) => (a[spec.key] ?? '') === (b[spec.key] ?? ''));
}

/**
 * Öffentlicher Einstieg: schickt die Aktion an das Durable Object `TEXT_LOCK` (eine Instanz je Zeile). Das DO führt
 * die Aktion nacheinander aus, auch wenn mehrere Worker-Instanzen gleichzeitig speichern. Ohne Bindung wird nicht
 * geschrieben (fail-closed), damit kein ungeschützter Nebenweg entsteht.
 */
export async function runTextAction(
  req: TextActionRequest, env: TextEnv, viewer: string, now: Date,
): Promise<TextActionResult> {
  if (!env.AIRTABLE_WRITE_TOKEN || !env.AIRTABLE_BASE_ID || !env.AIRTABLE_API_URL) return { ok: false, status: 503, code: 'not_configured' };
  if (req.action === 'text_restore' && !env.WATCH_STATE) return { ok: false, status: 503, code: 'not_configured' };
  if (!env.TEXT_LOCK) return { ok: false, status: 503, code: 'not_configured' };
  let response: Response;
  try {
    const id = env.TEXT_LOCK.idFromName(`${req.kind}:${req.id}`);
    response = await env.TEXT_LOCK.get(id).fetch('https://text-lock/run', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ req, viewer, now: now.toISOString() }),
    });
  } catch {
    return { ok: false, status: 502, code: 'lock_failed' };
  }
  if (!response.ok) return { ok: false, status: 502, code: 'lock_failed' };
  try {
    const result = await response.json() as TextActionResult;
    if (!result || typeof result !== 'object' || typeof (result as { ok?: unknown }).ok !== 'boolean') return { ok: false, status: 502, code: 'lock_failed' };
    return result;
  } catch {
    return { ok: false, status: 502, code: 'lock_failed' };
  }
}

/** Nur im Durable Object (oder in Tests mit gleichwertiger Sperre) aufrufen; schreibt ohne eigene Quersperre. */
export async function runTextActionDirect(
  req: TextActionRequest, env: TextEnv, viewer: string, now: Date, doFetch: typeof fetch = fetch,
): Promise<TextActionResult> {
  if (!env.AIRTABLE_WRITE_TOKEN || !env.AIRTABLE_BASE_ID || !env.AIRTABLE_API_URL) return { ok: false, status: 503, code: 'not_configured' };
  if (req.action === 'text_restore' && !env.WATCH_STATE) return { ok: false, status: 503, code: 'not_configured' };
  const config = TEXT_KINDS[req.kind];
  const w = writer(env, doFetch);
  const at = now.toISOString();
  const protocol = (text: string, details: Record<string, unknown>) => ({
    Kurztext: text.slice(0, 250), Zeit: at, Stufe: 'info', Quelle: 'dashboard', Workflow: 'Voice Control (Dashboard)',
    Meldung: JSON.stringify({ wer: viewer, wann: at, ...details }), Erledigt: true, 'Erledigt von': 'Voice Control',
  });
  const readCurrent = async (): Promise<{ ok: true; fields: Record<string, string> } | { ok: false; result: TextActionResult }> => {
    try {
      const rec = await w.get(config.table, req.id);
      return { ok: true, fields: fieldsOf(req.kind, rec.fields ?? {}) };
    } catch (error) {
      const status = typeof (error as { status?: unknown })?.status === 'number' ? (error as { status: number }).status : 0;
      return { ok: false, result: { ok: false, status: status === 404 ? 404 : 502, code: status === 404 ? 'not_found' : 'read_failed' } };
    }
  };

  const first = await readCurrent();
    if (!first.ok) return first.result;
    const current = first.fields;
    if (textVersion(current) !== req.base) return { ok: false, status: 409, code: 'conflict' };

    if (req.action === 'text_save') {
      const values = req.values ?? {};
      const merged: Record<string, string> = { ...current, ...values };
      const missing = req.kind === 'mail' ? missingPlaceholders(merged) : [];
      if (missing.length) return { ok: false, status: 422, code: 'placeholder_missing', missing };
      const patch = changedFields(req.kind, current, merged);
      if (Object.keys(patch).length === 0) return { ok: true, changed: false, values: current };
      // Erst protokollieren, dann ändern.
      try {
        await w.log(protocol(`Voice Control: Text geändert · ${req.kind} · ${req.id}`, { was: `${req.kind}:${req.id}`, alt: current, neu: merged }));
      } catch {
        return { ok: false, status: 502, code: 'log_failed' };
      }
      // Zwischen Lesen und Schreiben kann ein anderer Aufruf (auch aus einer anderen Worker-Instanz) geändert haben:
      // unmittelbar vor dem Schreiben erneut lesen und die Version prüfen.
      const recheck = await readCurrent();
      if (!recheck.ok) {
        try { await w.log(protocol(`Voice Control: Textänderung nicht ausgeführt · ${req.kind} · ${req.id}`, { was: `${req.kind}:${req.id}`, alt: current, neu: merged, ausgefuehrt: false })); } catch { /* bleibt Fehler */ }
        return { ok: false, status: 502, code: 'read_failed' };
      }
      if (!sameValues(req.kind, recheck.fields, current) || textVersion(recheck.fields) !== req.base) {
        try { await w.log(protocol(`Voice Control: Textänderung nicht ausgeführt · ${req.kind} · ${req.id}`, { was: `${req.kind}:${req.id}`, alt: current, neu: merged, ausgefuehrt: false })); } catch { /* bleibt Fehler */ }
        return { ok: false, status: 409, code: 'conflict' };
      }
      try {
        await w.patch(config.table, req.id, patch);
      } catch {
        try { await w.log(protocol(`Voice Control: Textänderung nicht ausgeführt · ${req.kind} · ${req.id}`, { was: `${req.kind}:${req.id}`, alt: current, neu: merged, ausgefuehrt: false })); } catch { /* bleibt Fehler */ }
        return { ok: false, status: 502, code: 'write_failed' };
      }
      let historySaved = false;
      if (env.WATCH_STATE) {
        try {
          // Streng aufsteigender Zeitstempel: auch zwei Speicherungen in derselben Millisekunde bekommen eine
          // eindeutige Reihenfolge, damit „Wiederherstellen“ den unmittelbar vorherigen Stand nimmt. Scheitert
          // nur das Auflisten, wird der Eintrag trotzdem mit dem jetzigen Zeitstempel geschrieben.
          const prefix = textHistoryPrefix(req.kind, req.id);
          let keyTime = now.getTime();
          try {
            const existing = await listHistoryKeys(env.WATCH_STATE, prefix);
            const latestTime = existing.reduce((max, key) => Math.max(max, historyTimeOf(prefix, key)), 0);
            keyTime = Math.max(keyTime, latestTime + 1);
          } catch { /* Bestand nicht lesbar: Eintrag trotzdem sichern */ }
          await env.WATCH_STATE.put(historyKey(req.kind, req.id, keyTime), JSON.stringify({ at, by: viewer, fields: current }));
          historySaved = true;
          try { await pruneHistory(env.WATCH_STATE, req.kind, req.id); } catch { /* alte Stände bleiben dann länger liegen */ }
        } catch (error) {
          console.error(JSON.stringify({ message: 'text_history_write', ok: false, error: error instanceof Error ? error.name : 'unknown' }));
        }
      }
      return { ok: true, changed: true, values: merged, historySaved };
    }

    // Wiederherstellen: jüngsten Stand nehmen, der sich vom jetzigen unterscheidet. Gleiche Stände (etwa nach einem
    // früheren, nur teilweise gelöschten Eintrag) werden dabei übersprungen und aufgeräumt, nicht erneut angewandt.
    const store = env.WATCH_STATE as WatchStore;
    const prefix = textHistoryPrefix(req.kind, req.id);
    let keys: string[];
    try {
      keys = await listHistoryKeys(store, prefix);
    } catch {
      return { ok: false, status: 502, code: 'history_failed' };
    }
    if (keys.length === 0) return { ok: false, status: 409, code: 'no_history' };
    const staleKeys: string[] = [];
    let previousKey = '';
    let previous: HistoryEntry | null = null;
    let sawValid = false;
    for (const key of [...keys].reverse()) {
      let raw: string | null;
      try {
        raw = await store.get(key);
      } catch {
        return { ok: false, status: 502, code: 'history_failed' };
      }
      const entry = parseHistoryEntry(raw);
      if (!entry) {
        if (raw !== null) staleKeys.push(key);
        continue;
      }
      sawValid = true;
      const restoredCandidate = normalizeFields(req.kind, entry.fields);
      if (sameValues(req.kind, current, restoredCandidate)) {
        staleKeys.push(key);
        continue;
      }
      previousKey = key;
      previous = { ...entry, fields: restoredCandidate };
      break;
    }
    if (!previous) {
      await deleteHistoryKeys(store, staleKeys);
      return sawValid ? { ok: true, changed: false, values: current } : { ok: false, status: 409, code: 'no_history' };
    }
    const restored = previous.fields;
    if (req.kind === 'mail') {
      const missing = missingPlaceholders(restored);
      if (missing.length) return { ok: false, status: 422, code: 'placeholder_missing', missing };
    }
    const patch = changedFields(req.kind, current, restored);
    try {
      await w.log(protocol(`Voice Control: Text wiederhergestellt · ${req.kind} · ${req.id}`, { was: `${req.kind}:${req.id}`, alt: current, neu: restored, wiederhergestellt: true }));
    } catch {
      return { ok: false, status: 502, code: 'log_failed' };
    }
    const recheck = await readCurrent();
    if (!recheck.ok) {
      try { await w.log(protocol(`Voice Control: Wiederherstellen nicht ausgeführt · ${req.kind} · ${req.id}`, { was: `${req.kind}:${req.id}`, alt: current, neu: restored, ausgefuehrt: false })); } catch { /* bleibt Fehler */ }
      return { ok: false, status: 502, code: 'read_failed' };
    }
    if (!sameValues(req.kind, recheck.fields, current) || textVersion(recheck.fields) !== req.base) {
      try { await w.log(protocol(`Voice Control: Wiederherstellen nicht ausgeführt · ${req.kind} · ${req.id}`, { was: `${req.kind}:${req.id}`, alt: current, neu: restored, ausgefuehrt: false })); } catch { /* bleibt Fehler */ }
      return { ok: false, status: 409, code: 'conflict' };
    }
    try {
      await w.patch(config.table, req.id, patch);
    } catch {
      try { await w.log(protocol(`Voice Control: Wiederherstellen nicht ausgeführt · ${req.kind} · ${req.id}`, { was: `${req.kind}:${req.id}`, alt: current, neu: restored, ausgefuehrt: false })); } catch { /* bleibt Fehler */ }
      return { ok: false, status: 502, code: 'write_failed' };
    }
    // Den ersetzten Stand sichern, damit sich auch die Wiederherstellung wieder rückgängig machen lässt.
    let savedCurrent = false;
    try {
      const latestTime = keys.reduce((max, key) => Math.max(max, historyTimeOf(prefix, key)), 0);
      const putAt = Math.max(now.getTime(), latestTime + 1);
      await store.put(historyKey(req.kind, req.id, putAt), JSON.stringify({ at, by: viewer, fields: current }));
      savedCurrent = true;
      try { await pruneHistory(store, req.kind, req.id); } catch { /* alte Stände bleiben dann länger liegen */ }
    } catch (error) {
      console.error(JSON.stringify({ message: 'text_history_write', ok: false, error: error instanceof Error ? error.name : 'unknown' }));
    }
    // Verbrauchten Stand und übersprungene gleiche Stände entfernen; scheitert das, überspringt der nächste Aufruf
    // den gleichen Stand ohnehin (siehe oben) und räumt ihn dann auf.
    const cleaned = await deleteHistoryKeys(store, [previousKey, ...staleKeys]);
    if (savedCurrent && cleaned) return { ok: true, changed: true, values: restored };
    return { ok: true, changed: true, values: restored, historySaved: savedCurrent, historyCleanupFailed: true };
}

// Kleine Hilfe für Tests und Aufrufer: Einträge einer Art nach Titel sortiert, ohne Personendaten.
export const sortTextEntries = (entries: TextEntry[]): TextEntry[] =>
  [...entries].sort((a, b) => a.kind.localeCompare(b.kind) || a.title.localeCompare(b.title, 'de') || a.id.localeCompare(b.id));

// Hinweis: `Client` wird hier nur für den Typimport genutzt; die eigentliche Abfrage liegt in airtable.ts.
export type TextClient = Client;
