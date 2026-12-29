// Webhooks bei Störungen (#836): Voice Control schickt bei Ausfällen, Abstürzen, Fehlern der Stufen error/critical,
// Alarm-Workflow-Ausfall und Entwarnung einen signierten Auftrag an den Ingenieur-Agenten (#844).
//
// Inhalt des Auftrags: nur Kennung, Art, Stufe, System, Zeit und Link. Nie Fehlertext, Antwortinhalt, Personendaten
// oder Secrets. Die Echtheit prüft der Empfänger mit HMAC-SHA256 über `<Zeitstempel>.<Rohtext>` (Header
// X-StepSales-Signature: t=<Sekunden>,v1=<Hex>) und weist fehlende, falsche oder ältere Signaturen ab
// (docs/contracts/engineer-webhook.md). Obergrenze: 10 Zustellversuche je Kalenderstunde (UTC), höchstens 3 je
// Auftrag; scheitert der letzte, wird einmal per Telegram gemeldet. Ohne ENGINEER_WEBHOOK_URL und
// ENGINEER_WEBHOOK_SECRET ist die Zustellung aus und kostet weder KV noch Airtable.

import { createClient, TABLES } from './airtable.ts';
import type { WatchStore } from './types.ts';

export const ENGINEER_WEBHOOK_STATE_KEY = 'engineer_webhooks';
export const ENGINEER_WEBHOOK_SIGNATURE_HEADER = 'X-StepSales-Signature';
/** Höchstens so viele Zustellversuche (auch Wiederholungen) je Kalenderstunde in UTC. */
export const WEBHOOK_MAX_PER_HOUR = 10;
/** Höchstens so viele Versuche je Auftrag (erster Versuch + zwei Wiederholungen). */
export const WEBHOOK_MAX_ATTEMPTS = 3;
/** Zeitfenster der Signatur in Sekunden, in beide Richtungen (wie beim Stripe-Webhook). */
export const WEBHOOK_TOLERANCE_SECONDS = 300;
const REQUEST_TIMEOUT_MS = 8000;
const MAX_PENDING = 100;
const MAX_NOTICES = 20;

export type WebhookKind = 'fault' | 'recovery';
export type WebhookLevel = 'critical' | 'error' | 'warn' | 'info';

/** Signierter Auftrag an den Ingenieur-Agenten. Absichtlich ohne jeden Fehlertext. */
export interface WebhookOrder {
  id: string;
  kind: WebhookKind;
  level: WebhookLevel;
  /** System oder Bereich, zum Beispiel n8n, LiveKit, Alarm-Workflow, Fehler-Log (n8n). */
  system: string;
  /** Zeitpunkt des Ereignisses (ISO 8601). */
  time: string;
  /** Link auf Eintrag, Ausführung oder Fehler-Log-Zeile; nie mit Geheimnis in der Adresse. */
  link: string;
}

/** Aktuell vorliegende Störung, aus Sicht des Wächterlaufs. `key` ist stabil über mehrere Läufe. */
export interface WebhookFault {
  key: string;
  level: WebhookLevel;
  system: string;
  link: string;
  /** Zeitpunkt des Auslösers; fehlt er, zählt der Laufzeitpunkt. */
  time?: string;
  /** Workflow eines Absturzes oder einer Zeile im Fehler-Log; nur für das Auftragsbuch (#844), nie im Auftrag. */
  workflow?: string;
}

/** Aktiver Auftrag für das Auftragsbuch des Ingenieur-Agenten (#844). */
export interface TrackedOrder extends WebhookFault { id: string; deliveredAt?: string }
/** Optionales Auftragsbuch (src/engineer.ts); seine Funktionen werfen nie. */
export interface WebhookTracker {
  /** Alle aktiven Störungen, vor der Zustellung: Der Empfänger kann sofort nach einem Auftrag fragen. */
  open(orders: TrackedOrder[]): Promise<void>;
  delivered(ids: string[]): Promise<void>;
}

export interface WebhookEnv {
  WATCH_STATE?: WatchStore;
  ENGINEER_WEBHOOK_URL?: string;
  ENGINEER_WEBHOOK_SECRET?: string;
  AIRTABLE_TOKEN?: string;
  AIRTABLE_WRITE_TOKEN?: string;
  AIRTABLE_BASE_ID?: string;
  AIRTABLE_API_URL?: string;
}

interface WebhookConfig {
  url: string;
  secret: string;
}

interface ActiveFault {
  orderId: string;
  level: WebhookLevel;
  system: string;
  link: string;
  /** Für das Auftragsbuch, wenn die Quelle später nicht lesbar ist: Ohne beides gälten Absturz und Log-Zeile als zwei Störungen (#844). */
  time?: string;
  workflow?: string;
  /** Zustellung, falls ein Auftragsbuch läuft: Es bekommt sie so auch nach einem eigenen Ausfall noch (#844). */
  deliveredAt?: string;
}

interface PendingDelivery {
  order: WebhookOrder;
  /** Fehlgeschlagene Versuche bisher. */
  attempts: number;
}

interface WebhookState {
  active: Record<string, ActiveFault>;
  pending: PendingDelivery[];
  /** Kalenderstunde in UTC (`JJJJ-MM-TTTHH`) und die darin verbrauchten Zustellversuche. */
  hour: string;
  attemptsThisHour: number;
  /** Meldungen an Telegram, die noch nicht zugestellt wurden. */
  notices: { id: string; text: string }[];
}

export interface WebhookDispatchResult {
  delivered: number;
  failed: number;
  pending: number;
  /** Wegen der Stundenobergrenze in diesem Lauf nicht versucht. */
  deferred: number;
}

function logEvent(level: 'log' | 'error', data: Record<string, unknown>): void {
  console[level](JSON.stringify({ message: 'engineer_webhook', ...data }));
}

function emptyState(hour: string): WebhookState {
  return { active: {}, pending: [], hour, attemptsThisHour: 0, notices: [] };
}

function stateOf(raw: string | null, hour: string): WebhookState {
  if (!raw) return emptyState(hour);
  try {
    const value = JSON.parse(raw) as Partial<WebhookState>;
    const active: Record<string, ActiveFault> = {};
    if (value.active && typeof value.active === 'object' && !Array.isArray(value.active)) {
      for (const [key, item] of Object.entries(value.active)) {
        if (!item || typeof item !== 'object') continue;
        const a = item as Partial<ActiveFault>;
        if (typeof a.orderId !== 'string' || typeof a.system !== 'string' || typeof a.link !== 'string') continue;
        active[key] = { orderId: a.orderId, level: levelOf(a.level), system: a.system, link: a.link };
        for (const field of ['time', 'workflow', 'deliveredAt'] as const) if (typeof a[field] === 'string') active[key][field] = a[field];
      }
    }
    const pending: PendingDelivery[] = [];
    if (Array.isArray(value.pending)) {
      for (const item of value.pending) {
        if (!item || typeof item !== 'object') continue;
        const p = item as Partial<PendingDelivery>;
        if (!validOrder(p.order)) continue;
        pending.push({ order: p.order, attempts: Number.isInteger(p.attempts) && (p.attempts as number) >= 0 ? (p.attempts as number) : 0 });
      }
    }
    const notices = Array.isArray(value.notices)
      ? value.notices.filter((n): n is { id: string; text: string } => !!n && typeof n.id === 'string' && typeof n.text === 'string')
      : [];
    return {
      active,
      pending,
      hour: typeof value.hour === 'string' ? value.hour : hour,
      attemptsThisHour: Number.isInteger(value.attemptsThisHour) ? (value.attemptsThisHour as number) : 0,
      notices,
    };
  } catch {
    return emptyState(hour);
  }
}

/** Aktive Störung aus dem gespeicherten Zustand, wenn ihre Quelle in diesem Lauf nicht lesbar ist. */
const storedFault = (key: string, { level, system, link, time, workflow }: ActiveFault): WebhookFault => ({ key, level, system, link, time, workflow });

function validOrder(value: unknown): value is WebhookOrder {
  if (!value || typeof value !== 'object') return false;
  const o = value as Partial<WebhookOrder>;
  return typeof o.id === 'string' && (o.kind === 'fault' || o.kind === 'recovery') && typeof o.level === 'string'
    && typeof o.system === 'string' && typeof o.time === 'string' && typeof o.link === 'string';
}

function levelOf(value: unknown): WebhookLevel {
  return value === 'critical' || value === 'error' || value === 'warn' || value === 'info' ? value : 'error';
}

/** Liest und prüft die Konfiguration; fehlt nichts, ist der Webhook aus. Ungültige Werte werden nicht geloggt. */
export function engineerWebhookConfig(env: WebhookEnv): WebhookConfig | null {
  const url = (env.ENGINEER_WEBHOOK_URL ?? '').trim();
  const secret = (env.ENGINEER_WEBHOOK_SECRET ?? '').trim();
  if (!url && !secret) return null;
  if (!url || secret.length < 16 || url.length > 500) {
    logEvent('error', { ok: false, code: 'config' });
    return null;
  }
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password) throw new Error('bad_url');
  } catch {
    logEvent('error', { ok: false, code: 'config_url' });
    return null;
  }
  return { url, secret };
}

// ---- Signatur und Prüfung -------------------------------------------------------------------------------------

const encoder = new TextEncoder();

function toHex(bytes: Uint8Array): string {
  return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function hmacHex(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const signature = await crypto.subtle.sign('HMAC', key, encoder.encode(message));
  return toHex(new Uint8Array(signature));
}

/** Vergleich in fester Laufzeit (keine frühe Rückkehr bei abweichender Stelle). */
function sameHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/** Signiert `<t>.<Rohtext>` und liefert den Headerwert `t=<Sekunden>,v1=<Hex>`. */
export async function signWebhookBody(secret: string, body: string, timestampSec: number): Promise<string> {
  const signature = await hmacHex(secret, `${timestampSec}.${body}`);
  return `t=${timestampSec},v1=${signature}`;
}

export type WebhookSignatureCheck = { ok: true } | { ok: false; code: 'missing' | 'malformed' | 'expired' | 'invalid' };

/**
 * Prüft den Header `X-StepSales-Signature` eines Empfängers: genau ein `t`, mindestens ein `v1` (64 Hex-Zeichen),
 * ein passendes `v1` genügt; `t` darf höchstens WEBHOOK_TOLERANCE_SECONDS von `nowSec` abweichen, in beide
 * Richtungen. Der Vergleich läuft über den Rohtext, nie über neu serialisiertes JSON.
 */
export async function verifyWebhookSignature(
  secret: string, body: string, header: string | null, nowSec: number, toleranceSec: number = WEBHOOK_TOLERANCE_SECONDS,
): Promise<WebhookSignatureCheck> {
  if (header === null || header === undefined) return { ok: false, code: 'missing' };
  const entries = header.split(',').map((part) => part.trim());
  const stamps: string[] = [];
  const signatures: string[] = [];
  for (const entry of entries) {
    const index = entry.indexOf('=');
    if (index <= 0) return { ok: false, code: 'malformed' };
    const key = entry.slice(0, index).trim();
    const value = entry.slice(index + 1).trim();
    if (key === 't') stamps.push(value);
    else if (key === 'v1') {
      if (!/^[0-9a-f]{64}$/i.test(value)) return { ok: false, code: 'malformed' };
      signatures.push(value.toLowerCase());
    }
  }
  if (stamps.length !== 1 || !/^\d{1,12}$/.test(stamps[0]) || signatures.length === 0) return { ok: false, code: 'malformed' };
  const timestamp = Number(stamps[0]);
  if (Math.abs(nowSec - timestamp) > toleranceSec) return { ok: false, code: 'expired' };
  const expected = await hmacHex(secret, `${stamps[0]}.${body}`);
  return signatures.some((candidate) => sameHex(candidate, expected)) ? { ok: true } : { ok: false, code: 'invalid' };
}

// ---- Störungen aus dem Fehler-Log -----------------------------------------------------------------------------

/**
 * Offene Fehler-Einträge der Stufen `error` und `critical`, für die Webhooks und die Erinnerung (#895). Gelesen werden nur Stufe, Zeit, Quelle und Workflow;
 * `Kurztext` und `Meldung` (Fehlertext) werden weder angefragt noch weitergegeben. null = nicht lesbar.
 */
export async function readOpenErrors(env: WebhookEnv, doFetch: typeof fetch): Promise<{ faults: WebhookFault[]; truncated: boolean } | null> {
  const token = env.AIRTABLE_TOKEN || env.AIRTABLE_WRITE_TOKEN;
  if (!token || !env.AIRTABLE_BASE_ID || !env.AIRTABLE_API_URL) return null;
  try {
    const client = createClient({
      token, baseId: env.AIRTABLE_BASE_ID, apiUrl: env.AIRTABLE_API_URL, spacingMs: 350, fetchImpl: doFetch,
    });
    const result = await client.list(TABLES.errors, 'Fehler-Log (Webhooks)', {
      fields: ['Stufe', 'Zeit', 'Quelle', 'Workflow'],
      filterByFormula: "AND(NOT({Erledigt}), OR({Stufe}='error', {Stufe}='critical'))",
      maxPages: 2,
    });
    const faults = result.records.flatMap<WebhookFault>(({ id, fields }) => {
      const level = fields.Stufe === 'critical' ? 'critical' : fields.Stufe === 'error' ? 'error' : null;
      if (!level) return [];
      const quelle = typeof fields.Quelle === 'string' && fields.Quelle ? fields.Quelle : '';
      const zeit = typeof fields.Zeit === 'string' && fields.Zeit ? fields.Zeit : undefined;
      return [{
        key: `error:${id}`,
        level,
        system: quelle ? `Fehler-Log (${quelle})` : 'Fehler-Log',
        link: `https://airtable.com/${env.AIRTABLE_BASE_ID}/${TABLES.errors}/${id}`,
        ...(zeit ? { time: zeit } : {}),
        ...(typeof fields.Workflow === 'string' && fields.Workflow ? { workflow: fields.Workflow } : {}),
      }];
    });
    return { faults, truncated: result.truncated };
  } catch (error) {
    const status = typeof (error as { status?: unknown })?.status === 'number' ? (error as { status: number }).status : 0;
    logEvent('error', { ok: false, code: 'errors_unreadable', status });
    return null;
  }
}

/** Offene Fehler als Störungen für die Webhooks; null = nicht vollständig lesbar, dann gibt es keine Entwarnung. */
export async function loadOpenErrorFaults(env: WebhookEnv, doFetch: typeof fetch): Promise<WebhookFault[] | null> {
  const read = await readOpenErrors(env, doFetch);
  if (!read?.truncated) return read && read.faults;
  // Abgeschnittene Liste ist keine vollständige Sicht: wie ein Lesefehler behandeln, damit keine
  // offenen Fehler fälschlich als erledigt und keine falschen Entwarnungen verschickt werden.
  logEvent('error', { ok: false, code: 'errors_truncated' });
  return null;
}

// ---- Zustellung, Wiederholung, Obergrenze, Telegram ---------------------------------------------------------

function hash(text: string): string {
  let h = 5381;
  for (const char of text) h = ((h << 5) + h + char.codePointAt(0)!) >>> 0;
  return h.toString(36);
}

function orderId(key: string, kind: WebhookKind, at: string): string {
  return `wh-${hash(key)}-${Date.parse(at).toString(36)}-${kind === 'fault' ? 'f' : 'r'}`;
}

function hourKey(now: Date): string {
  return now.toISOString().slice(0, 13);
}

let webhookQueue: Promise<unknown> = Promise.resolve();

/**
 * Verarbeitet die aktuell vorliegenden Störungen: neue Störungen erzeugen genau einen Auftrag, verschwundene eine
 * Entwarnung; offene Aufträge werden je Lauf höchstens einmal versucht. Nach WEBHOOK_MAX_ATTEMPTS Fehlversuchen
 * wird der Auftrag verworfen und einmal per Telegram gemeldet. Jeder HTTP-Versuch zählt gegen
 * WEBHOOK_MAX_PER_HOUR der Kalenderstunde in UTC. Ohne Konfiguration passiert nichts (auch kein KV-Zugriff).
 * `preservePrefixes`: Schlüssel, deren Quelle in diesem Lauf nicht lesbar war; aktive Störungen dieser Präfixe
 * bleiben stehen und erhalten keine falsche Entwarnung. Läufe innerhalb eines Isolates werden nacheinander
 * ausgeführt, damit zwei gleichzeitige Läufe nicht denselben Auftrag doppelt senden und ihren Zustand überschreiben.
 */
export function runEngineerWebhooks(
  env: WebhookEnv,
  doFetch: typeof fetch,
  now: Date,
  faults: WebhookFault[],
  notify: (text: string) => Promise<boolean>,
  preservePrefixes: string[] = [],
  tracker?: WebhookTracker,
): Promise<WebhookDispatchResult | null> {
  const job = (): Promise<WebhookDispatchResult | null> => runEngineerWebhooksUnlocked(env, doFetch, now, faults, notify, preservePrefixes, tracker);
  const next = webhookQueue.then(job, job);
  webhookQueue = next.catch(() => undefined);
  return next;
}

async function runEngineerWebhooksUnlocked(
  env: WebhookEnv,
  doFetch: typeof fetch,
  now: Date,
  faults: WebhookFault[],
  notify: (text: string) => Promise<boolean>,
  preservePrefixes: string[],
  tracker?: WebhookTracker,
): Promise<WebhookDispatchResult | null> {
  const config = engineerWebhookConfig(env);
  if (!config) return null;
  const store = env.WATCH_STATE;
  if (!store) {
    logEvent('error', { ok: false, code: 'no_store' });
    return null;
  }
  const at = now.toISOString();
  const hour = hourKey(now);
  const before = await store.get(ENGINEER_WEBHOOK_STATE_KEY);
  const state = stateOf(before, hour);
  if (state.hour !== hour) {
    state.hour = hour;
    state.attemptsThisHour = 0;
  }

  // Lesefehler im Fehler-Log: bestehende Fehler-Störungen behalten, damit keine falsche Entwarnung rausgeht.
  const errorFaults = await loadOpenErrorFaults(env, doFetch);
  const current = new Map<string, WebhookFault>();
  for (const fault of faults) current.set(fault.key, fault);
  if (errorFaults === null) {
    for (const key of Object.keys(state.active)) {
      if (!key.startsWith('error:')) continue;
      current.set(key, storedFault(key, state.active[key]));
    }
  } else {
    for (const fault of errorFaults) current.set(fault.key, fault);
  }
  // Quellen, die in diesem Lauf nicht lesbar waren (n8n weg, Teilabfrage, Fehler-Log-Lesefehler): aktive Störungen
  // dieser Präfixe bleiben aktiv, damit keine falsche Entwarnung hinausgeht.
  for (const key of Object.keys(state.active)) {
    if (current.has(key) || !preservePrefixes.some((prefix) => key.startsWith(prefix))) continue;
    current.set(key, storedFault(key, state.active[key]));
  }

  const result: WebhookDispatchResult = { delivered: 0, failed: 0, pending: 0, deferred: 0 };
  const enqueue = (order: WebhookOrder): boolean => {
    if (state.pending.length >= MAX_PENDING) {
      result.deferred += 1;
      logEvent('error', { ok: false, code: 'queue_full', id: order.id });
      return false;
    }
    state.pending.push({ order, attempts: 0 });
    return true;
  };

  // Neue Störungen: genau ein Auftrag je Störung und Beginn. Ist die Warteschlange voll, bleibt die Störung
  // unmarkiert und wird im nächsten Lauf erneut versucht (nie still verworfen).
  for (const [key, fault] of current) {
    if (state.active[key]) continue;
    const time = fault.time ?? at;
    const order: WebhookOrder = {
      id: orderId(key, 'fault', at),
      kind: 'fault',
      level: levelOf(fault.level),
      system: fault.system,
      time,
      link: fault.link,
    };
    if (!enqueue(order)) continue;
    state.active[key] = { orderId: order.id, level: order.level, system: order.system, link: order.link, time, workflow: fault.workflow };
  }
  // Entwarnung für alles, was nicht mehr vorliegt. Auch sie bleibt bei voller Warteschlange offen und wird im
  // nächsten Lauf erneut versucht; der aktive Eintrag wird erst nach erfolgreichem Einreihen entfernt.
  for (const key of Object.keys(state.active)) {
    if (current.has(key)) continue;
    const active = state.active[key];
    const recovery: WebhookOrder = {
      id: orderId(key, 'recovery', at),
      kind: 'recovery',
      level: 'info',
      system: active.system,
      time: at,
      link: active.link,
    };
    if (!enqueue(recovery)) continue;
    delete state.active[key];
  }

  await tracker?.open([...current.values()].flatMap((fault) => {
    const active = state.active[fault.key];
    return active ? [{ ...fault, time: fault.time ?? active.time, id: active.orderId, deliveredAt: active.deliveredAt }] : [];
  }));
  const deliveredIds: string[] = [];

  // Jeden offenen Auftrag in diesem Lauf höchstens einmal versuchen.
  const remaining: PendingDelivery[] = [];
  const failedNotices: { id: string; text: string }[] = [];
  for (const item of state.pending) {
    if (state.attemptsThisHour >= WEBHOOK_MAX_PER_HOUR) {
      result.deferred += 1;
      remaining.push(item);
      continue;
    }
    state.attemptsThisHour += 1;
    const body = JSON.stringify(item.order);
    let status = 0;
    try {
      // Signaturzeitpunkt beim Senden, nicht am Laufanfang: ein langer Lauf mit vielen Seiten kann sonst
      // Signaturen erzeugen, die beim Empfänger schon als abgelaufen gelten.
      const timestampSec = Math.floor(Date.now() / 1000);
      const signature = await signWebhookBody(config.secret, body, timestampSec);
      const response = await doFetch(config.url, {
        method: 'POST',
        redirect: 'manual', // nie folgen: Die Signatur bleibt beim Ziel, 3xx gilt als nicht zugestellt
        headers: { 'Content-Type': 'application/json', [ENGINEER_WEBHOOK_SIGNATURE_HEADER]: signature },
        body,
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      status = response.status;
      if (status >= 200 && status < 300) {
        result.delivered += 1;
        deliveredIds.push(item.order.id);
        logEvent('log', { ok: true, id: item.order.id, kind: item.order.kind, system: item.order.system, status, attempt: item.attempts + 1 });
        continue;
      }
    } catch {
      status = 0; // Netzfehler; die Antwort oder Adresse wird nie geloggt (Adresse kann Geheimnis enthalten)
    }
    item.attempts += 1;
    if (item.attempts >= WEBHOOK_MAX_ATTEMPTS) {
      result.failed += 1;
      logEvent('error', { ok: false, id: item.order.id, kind: item.order.kind, system: item.order.system, status, attempt: item.attempts, final: true });
      failedNotices.push({
        id: item.order.id,
        text: `⚠️ Webhook-Auftrag nicht zugestellt: ${item.order.system} (${item.order.id})\n${item.order.link}`,
      });
    } else {
      remaining.push(item);
      logEvent('error', { ok: false, id: item.order.id, kind: item.order.kind, system: item.order.system, status, attempt: item.attempts });
    }
  }
  if (tracker && deliveredIds.length) {
    for (const active of Object.values(state.active)) if (deliveredIds.includes(active.orderId)) active.deliveredAt = at;
    await tracker.delivered(deliveredIds);
  }
  state.pending = remaining;
  result.pending = state.pending.length;
  // Hinweise auf gescheiterte Zustellungen bleiben begrenzt (höchstens MAX_NOTICES, älteste fallen weg).
  state.notices = [...state.notices, ...failedNotices].slice(-MAX_NOTICES);

  // Gescheiterte Zustellungen einmal per Telegram melden; klappt Telegram nicht, nächster Lauf erneut.
  const openNotices: { id: string; text: string }[] = [];
  for (const notice of state.notices) {
    if (await notify(notice.text)) continue;
    openNotices.push(notice);
  }
  state.notices = openNotices.slice(-MAX_NOTICES);

  const after = JSON.stringify(state);
  // Nur schreiben, wenn sich etwas geändert hat (ein leerer Erstlauf schreibt den leeren Zustand nicht).
  if (after !== (before ?? JSON.stringify(emptyState(hour))) && (before !== null || state.pending.length || state.notices.length || Object.keys(state.active).length)) {
    await store.put(ENGINEER_WEBHOOK_STATE_KEY, after);
  }
  logEvent('log', { ok: true, delivered: result.delivered, failed: result.failed, pending: result.pending, deferred: result.deferred });
  return result;
}
