// Ingenieur-Agent OpenCode (#844, ADR-0048): Auftragsbuch und eng begrenzter Rückweg für Diagnosen.
//
// Der Wächter trägt jeden Webhook-Auftrag (#836) hier ein. Der GitHub-Lauf bucht ihn über POST /api/engineer, bevor
// das bezahlte Modell startet (`claim`), und hängt danach genau eine geprüfte Diagnose an (`diagnosis`). Mehr kann
// dieser Weg nicht: kein Airtable, kein KV, keine Schalter. Das Modell kennt weder den Weg noch sein Geheimnis.
// Ohne ENGINEER_LEDGER und ENGINEER_DIAGNOSIS_SECRET ist alles aus (503, keine Anzeige, kein Telegram).

import { verifyWebhookSignature, ENGINEER_WEBHOOK_SIGNATURE_HEADER, type TrackedOrder, type WebhookTracker } from './webhooks.ts';

/** So viele bezahlte Modellläufe je Kalendertag (UTC). Vorschlag aus ADR-0048, der Owner kann ihn ändern. */
export const ENGINEER_MAX_PER_DAY = 3;
/** Ohne Diagnose so lange nach Zustellung oder Buchung meldet der Wächter einmal per Telegram. */
export const ENGINEER_TIMEOUT_MS = 60 * 60_000;
/** Dieselbe Störung kostet höchstens einmal je 24 Stunden, auch wenn sie dazwischen kurz weg war. */
const SAME_FAULT_MS = 24 * 60 * 60_000;
/** Ein Absturz steht als `crash:` und als Zeile im Fehler-Log (`error:`) in den Aufträgen: gleicher Workflow, fast gleiche Zeit. */
const SAME_EVENT_MS = 60_000;
/** So viele ausbleibende Antworten nennt eine Telegram-Meldung; der Rest folgt im nächsten Lauf. */
const MAX_OVERDUE = 10;
const KEEP_MS = 30 * 24 * 60 * 60_000;
const MAX_TIMES = 20;
export const DIAGNOSIS_MIN = 20;
export const DIAGNOSIS_MAX = 2000;
const MAX_BODY = 12_000;
/** Name des Agenten in AGENT_CLIENT_IDS; andere Agenten dürfen hier nichts. */
export const ENGINEER_AGENT = 'opencode';
export const ORDER_ID = /^wh-[a-z0-9]{1,13}-[a-z0-9]{1,13}-f$/;

interface OrderRecord {
  key: string;
  level: string;
  system: string;
  link: string;
  workflow?: string;
  /** Zeiten des Ereignisses; ein weiter abstürzender Workflow bekommt neue dazu. */
  times: string[];
  openedAt: string;
  closedAt?: string;
  deliveredAt?: string;
  claimedAt?: string;
  skipped?: 'limit' | 'duplicate' | 'closed';
  alertedAt?: string;
  diagnosis?: { at: string; text: string; run?: string };
}
type Orders = Record<string, OrderRecord>;

/** Eintrag für die Seite „Fehler und Alerts“; `entry` ist eine Wächter-Kennung (`w-…`) oder Record-ID im Fehler-Log. */
export interface EngineerEntry {
  entry: string;
  state: 'open' | 'late' | 'done' | 'skipped';
  at: string;
  text?: string;
  run?: string;
}
export interface OverdueOrder { id: string; system: string; link: string }

type LedgerRequest =
  | { op: 'sync'; orders: TrackedOrder[] }
  | { op: 'delivered'; ids: string[] }
  | { op: 'overdue' }
  | { op: 'alerted'; ids: string[] }
  | { op: 'claim'; id: string }
  | { op: 'diagnosis'; id: string; text: string; run?: string }
  | { op: 'view' };

export interface EngineerAnswer { status: number; body: Record<string, unknown> }
interface LedgerNamespace { idFromName(name: string): unknown; get(id: any): { fetch(input: string, init?: RequestInit): Promise<Response> } }
export interface EngineerEnv { ENGINEER_LEDGER?: LedgerNamespace; ENGINEER_DIAGNOSIS_SECRET?: string }

const ms = (iso: string | undefined): number => Date.parse(iso ?? '');
const kindOf = (key: string): string => key.slice(0, key.indexOf(':'));
const logEvent = (level: 'log' | 'error', data: Record<string, unknown>): void => console[level](JSON.stringify({ message: 'engineer', ...data }));

/** Dieselbe Störung: gleicher Schlüssel, oder Absturz und seine Zeile im Fehler-Log. */
function sameFault(a: OrderRecord, b: OrderRecord): boolean {
  if (a.key === b.key) return true;
  if (!a.workflow || a.workflow !== b.workflow || [kindOf(a.key), kindOf(b.key)].sort().join() !== 'crash,error') return false;
  return a.times.some((x) => b.times.some((y) => Math.abs(ms(x) - ms(y)) <= SAME_EVENT_MS));
}

/** Schon gebuchter Auftrag zu derselben Störung in den 24 Stunden davor oder danach. */
const twinOf = (orders: Orders, id: string, at: number): OrderRecord | undefined => Object.entries(orders)
  .find(([other, o]) => other !== id && o.claimedAt !== undefined && Math.abs(at - ms(o.claimedAt)) < SAME_FAULT_MS && sameFault(o, orders[id]))?.[1];

const waitingSince = (o: OrderRecord): string | undefined => (o.diagnosis || o.skipped ? undefined : o.claimedAt ?? o.deliveredAt);
const isLate = (o: OrderRecord, now: Date): boolean => now.getTime() - ms(waitingSince(o)) >= ENGINEER_TIMEOUT_MS;

/** Reine Logik des Auftragsbuchs; ändert `orders` und antwortet mit Status und Inhalt. */
export function applyLedger(orders: Orders, req: LedgerRequest, now: Date): EngineerAnswer {
  const at = now.toISOString();
  const ok = (body: Record<string, unknown> = {}): EngineerAnswer => ({ status: 200, body: { ok: true, ...body } });
  const no = (status: number, code: string): EngineerAnswer => ({ status, body: { ok: false, code } });

  if (req.op === 'sync') {
    for (const { id, key, level, system, link, time, workflow, deliveredAt } of req.orders) {
      const known = Object.hasOwn(orders, id) ? orders[id] : undefined;
      if (!known) orders[id] = { key, level, system, link, workflow, times: [time ?? at], openedAt: at, deliveredAt };
      else if (time && !known.times.includes(time)) known.times = [...known.times, time].slice(-MAX_TIMES);
      if (known) {
        known.deliveredAt ??= deliveredAt;
        known.workflow ??= workflow; // fehlt, wenn das Fehler-Log beim ersten Eintragen nicht lesbar war
        // Wieder da mit derselben Kennung (Entwarnung nicht gespeichert): Es kommt kein neuer Auftrag, also bleiben Buchung und Diagnose.
        delete known.closedAt;
        if (known.skipped === 'closed') delete known.skipped;
      }
    }
    const active = new Set(req.orders.map((o) => o.id));
    for (const [id, o] of Object.entries(orders)) {
      if (!active.has(id)) o.closedAt ??= at;
      if (o.closedAt && now.getTime() - ms(o.openedAt) > KEEP_MS) delete orders[id];
    }
    return ok();
  }
  if (req.op === 'delivered' || req.op === 'alerted') {
    for (const id of req.ids) if (Object.hasOwn(orders, id)) orders[id][req.op === 'delivered' ? 'deliveredAt' : 'alertedAt'] ??= at;
    return ok();
  }
  if (req.op === 'overdue') {
    return ok({ overdue: Object.entries(orders).filter(([, o]) => !o.alertedAt && isLate(o, now)).slice(0, MAX_OVERDUE).map(([id, { system, link }]) => ({ id, system, link })) });
  }
  if (req.op === 'view') {
    const entries: EngineerEntry[] = [];
    for (const [id, o] of Object.entries(orders)) {
      // shortcut: Ein Absturz ohne Zeile im Fehler-Log hat keinen Eintrag auf der Seite; seine Diagnose steht dann nur hier im Speicher.
      const entry = o.key.startsWith('error:') ? o.key.slice(6) : /[?&]entry=(w-[^&]+)/.exec(o.link)?.[1];
      if (!entry) continue;
      const shown = o.skipped === 'duplicate' ? twinOf(orders, id, ms(o.openedAt)) ?? o : o;
      const since = shown.diagnosis?.at ?? waitingSince(shown);
      if (!since && !shown.skipped) continue;
      entries.push({
        entry, at: since ?? shown.openedAt,
        state: shown.diagnosis ? 'done' : shown.skipped ? 'skipped' : isLate(shown, now) ? 'late' : 'open',
        ...(shown.diagnosis && { text: shown.diagnosis.text, ...(shown.diagnosis.run && { run: shown.diagnosis.run }) }),
      });
    }
    return ok({ entries });
  }

  if (!Object.hasOwn(orders, req.id)) return no(404, 'unknown_order');
  const order = orders[req.id];
  if (req.op === 'claim') {
    if (order.claimedAt) return no(409, 'already_claimed');
    // Die Tagesgrenze gilt je Tag: Wer den GitHub-Lauf an einem anderen Tag neu startet, wird neu geprüft.
    if (order.skipped && order.skipped !== 'limit') return no(409, order.skipped);
    const today = Object.values(orders).filter((o) => o.claimedAt?.slice(0, 10) === at.slice(0, 10)).length;
    const skip = order.closedAt ? 'closed' : twinOf(orders, req.id, now.getTime()) ? 'duplicate' : today >= ENGINEER_MAX_PER_DAY ? 'limit' : undefined;
    if (skip) {
      order.skipped = skip;
      return no(409, skip);
    }
    delete order.skipped;
    order.claimedAt = at;
    return ok({ order: { kind: kindOf(order.key), level: order.level, system: order.system, time: order.times.at(-1) } });
  }
  if (!order.claimedAt) return no(409, 'not_claimed');
  if (order.diagnosis) return no(409, 'already_answered');
  // Auch nach der Entwarnung: Der Lauf ist bezahlt und die Ursache bleibt nützlich. Nach einem Tag ist Schluss.
  if (now.getTime() - ms(order.claimedAt) > SAME_FAULT_MS) return no(409, 'expired');
  order.diagnosis = { at, text: req.text, ...(req.run && { run: req.run }) };
  return ok();
}

/** Durable Object `ENGINEER_LEDGER`: eine Instanz, damit Buchung, Tagesgrenze und „genau einmal“ auch bei gleichzeitigen Läufen gelten. */
export class EngineerLedger {
  private queue: Promise<unknown> = Promise.resolve();
  private readonly storage: { get(key: string): Promise<unknown>; put(key: string, value: unknown): Promise<void> };

  constructor(state: { storage: EngineerLedger['storage'] }) {
    this.storage = state.storage;
  }

  async fetch(request: Request): Promise<Response> {
    const { req, now } = await request.json() as { req: LedgerRequest; now: string };
    const run = this.queue.then(async () => {
      const before = await this.storage.get('orders') as string | undefined;
      const orders = JSON.parse(before ?? '{}') as Orders;
      const answer = applyLedger(orders, req, new Date(now));
      const after = JSON.stringify(orders);
      if (after !== (before ?? '{}')) await this.storage.put('orders', after);
      return answer;
    });
    this.queue = run.catch(() => undefined);
    const { status, body } = await run;
    return Response.json(body, { status });
  }
}

const secretOf = (env: EngineerEnv): string => (env.ENGINEER_DIAGNOSIS_SECRET ?? '').trim();
/** Eingeschaltet? Ohne Durable Object oder ohne Secret (mindestens 16 Zeichen) bleibt alles aus. */
export const engineerReady = (env: EngineerEnv): boolean => !!env.ENGINEER_LEDGER && secretOf(env).length >= 16;

async function ledger(env: EngineerEnv, req: LedgerRequest, now: Date): Promise<EngineerAnswer> {
  const space = env.ENGINEER_LEDGER!;
  const response = await space.get(space.idFromName('orders')).fetch('https://ledger/', { method: 'POST', body: JSON.stringify({ req, now: now.toISOString() }) });
  const body = await response.json() as Record<string, unknown>;
  return { status: response.status, body };
}

// ---- Wächter ----

/** Für runEngineerWebhooks: trägt Aufträge ein. Ein Fehler hier hält die Zustellung nie auf. */
export function engineerTracker(env: EngineerEnv, now: Date): WebhookTracker | undefined {
  if (!engineerReady(env)) return undefined;
  const quiet = async (req: LedgerRequest): Promise<void> => {
    try {
      await ledger(env, req, now);
    } catch {
      logEvent('error', { ok: false, op: req.op, code: 'ledger' });
    }
  };
  return { open: (orders) => quiet({ op: 'sync', orders }), delivered: (ids) => quiet({ op: 'delivered', ids }) };
}

/** Meldet jeden Auftrag ohne Diagnose genau einmal; scheitert Telegram, versucht es der nächste Lauf erneut. */
export async function alertOverdue(env: EngineerEnv, now: Date, notify: (text: string) => Promise<boolean>): Promise<void> {
  if (!engineerReady(env)) return;
  const { overdue } = (await ledger(env, { op: 'overdue' }, now)).body as { overdue: OverdueOrder[] };
  // Eine gemeinsame Meldung: höchstens drei Aufrufe je Lauf, auch wenn sich nach einem Telegram-Ausfall viele stauen.
  if (overdue.length && await notify(`⏳ OpenCode hat nicht geantwortet: ${overdue.map(({ id, system, link }) => `${system} (${id})\n${link}`).join('\n\n')}`)) {
    await ledger(env, { op: 'alerted', ids: overdue.map(({ id }) => id) }, now);
  }
}

/** Für /api/alerts; undefined = ausgeschaltet oder nicht lesbar (die Seite bleibt dann, wie sie ist). */
export async function engineerEntries(env: EngineerEnv, now: Date): Promise<EngineerEntry[] | undefined> {
  if (!engineerReady(env)) return undefined;
  try {
    return (await ledger(env, { op: 'view' }, now)).body.entries as EngineerEntry[];
  } catch {
    logEvent('error', { ok: false, op: 'view', code: 'ledger' });
    return undefined;
  }
}

// ---- Rückweg ----

/** Zeilenbereich wie 320-325: aufsteigend, ohne führende Null, höchstens 2000 Zeilen. */
const isLineRange = (part: string): boolean => {
  const [, from, to] = /^([1-9]\d{0,4})-([1-9]\d{0,4})$/.exec(part) ?? [];
  return Number(to) > Number(from) && Number(to) - Number(from) <= 2000;
};

/** Nummern, Mails und Schlüssel; gemeinsam für die Diagnose (Server) und den öffentlichen Patch (scripts/engineer-run.mjs). */
export function sensitiveContent(raw: string): 'email' | 'number' | 'key' | null {
  const text = raw.normalize('NFKC').replace(/\p{Pd}|[·•∙⋅]/gu, '-');
  if (/[^\s@]+@[^\s@]+\.[a-z]{2,}/i.test(text)) return 'email';
  if (/[\w.+-][ \t]*(?:@|[([{][ \t]*at[ \t]*[)\]}])[ \t]*[\w-]+(?:\.[\w-]+)*\.[a-z]{2,}(?![\w/(])/i.test(text)) return 'email';
  if (/\b(?:sk|pk|rk|gh[a-z]|xox[a-z]|whsec|github_pat)[-_][A-Za-z0-9_-]{8,}|\bpat[A-Za-z0-9]{14}\b|\bAKIA[A-Z0-9]{12,}|\bAIza[\w-]{20,}|\beyJ[\w-]{10,}|\bBearer\s+[\w.-]{8,}|-----BEGIN|\b[a-f0-9]{32,}\b/i.test(text)) return 'key';
  if (/\b(?=\w*\d)(?=\w*[a-z])(?=\w*[A-Z])\w{24,}\b/.test(text)) return 'key';
  // Datum und Uhrzeit (ISO und deutsch) werden zum Umbruch, damit sie sich nicht mit Zahlen daneben zu einer Nummer verbinden.
  const withoutDates = text.replace(/\b(?:\d{4}-\d{2}-\d{2}|(?:0?[1-9]|[12]\d|3[01])\.(?:0?[1-9]|1[0-2])\.20\d{2})(?:(?:T|,?[ \t]+)\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?Z?)?(?!\d)/g, '\n');
  for (const [hit] of withoutDates.matchAll(/[+(]{0,2}\d(?:[ \t()/.-]{0,3}\d){6,}/g)) {
    if (hit.split(/[ \t()/]+/).filter(Boolean).every(isLineRange)) continue;
    if (/^[+(]*[0+]/.test(hit) || hit.replace(/\D/g, '').length >= 9) return 'number';
  }
  return null;
}

/** Grund, warum eine Diagnose abgelehnt wird; null = in Ordnung. */
export function diagnosisProblem(text: unknown): 'bad_text' | 'bad_length' | 'link' | 'email' | 'number' | 'key' | null {
  // Steuer- und unsichtbare Zeichen könnten die Prüfung oder die Anzeige täuschen; erlaubt sind Umbruch und Tabulator.
  if (typeof text !== 'string' || /[^\P{C}\n\t]|[\u2028\u2029]/u.test(text)) return 'bad_text';
  if (text.trim().length < DIAGNOSIS_MIN || text.length > DIAGNOSIS_MAX) return 'bad_length';
  if (/[a-z][a-z0-9+.-]*:\/\/|\bwww\./i.test(text.normalize('NFKC'))) return 'link';
  return sensitiveContent(text);
}

/** POST /api/engineer: Service-Token `opencode` (Access) und eigene Signatur über den Rohtext, wie beim Webhook. */
export async function handleEngineer(request: Request, env: EngineerEnv, agent: string, now: Date): Promise<EngineerAnswer> {
  const no = (status: number, code: string): EngineerAnswer => {
    logEvent('error', { ok: false, code });
    return { status, body: { ok: false, code } };
  };
  if (!engineerReady(env)) return no(503, 'not_configured');
  if (agent !== ENGINEER_AGENT) return no(403, 'forbidden');
  if (request.method !== 'POST') return no(405, 'method');
  if (Number(request.headers.get('content-length') ?? 0) > MAX_BODY) return no(413, 'too_large');
  const raw = await request.text();
  if (raw.length > MAX_BODY) return no(413, 'too_large');
  const signed = await verifyWebhookSignature(secretOf(env), raw, request.headers.get(ENGINEER_WEBHOOK_SIGNATURE_HEADER), Math.floor(now.getTime() / 1000));
  if (!signed.ok) return no(401, 'signature');

  let body: Record<string, unknown>;
  try {
    body = JSON.parse(raw) as Record<string, unknown>;
  } catch {
    return no(400, 'bad_body');
  }
  const { op, id, text, run, ...rest } = body ?? {};
  if ((op !== 'claim' && op !== 'diagnosis') || typeof id !== 'string' || !ORDER_ID.test(id) || Object.keys(rest).length) return no(400, 'bad_request');
  if (op === 'claim' ? text !== undefined || run !== undefined : run !== undefined && !(typeof run === 'string' && /^\d{1,20}$/.test(run))) return no(400, 'bad_request');
  if (op === 'diagnosis') {
    const problem = diagnosisProblem(text);
    if (problem) return no(422, problem);
  }
  try {
    const answer = await ledger(env, op === 'claim' ? { op, id } : { op, id, text: (text as string).trim(), ...(run ? { run: run as string } : {}) }, now);
    logEvent(answer.status === 200 ? 'log' : 'error', { ok: answer.status === 200, op, id, ...(answer.body.code ? { code: answer.body.code } : {}) });
    return answer;
  } catch {
    return no(502, 'ledger');
  }
}
