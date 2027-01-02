// StepSales Kommandozentrale, Stufe 1 (ADR-0019, Issue #63).
// Der Worker läuft vor jeder Datei (run_worker_first): ohne gültiges
// Access-Token gibt es weder Daten noch die Oberfläche.

import { allowedEmails, authenticate, type AccessEnv, type AuthResult } from './access.ts';
import { AirtableError, createClient, INTERFACE_PAGES, loadRaw, TABLES } from './airtable.ts';
import { invalidateAgentVersions, loadAgentVersions, resetAgentVersionsForTests } from './agent-versions.ts';
import { parseAgentRollback, previewRollback, runAgentRollback, withRollback, type AgentRollbackEnv } from './agent-rollback.ts';
import { invalidateLive, loadLive, resetLiveForTests, type LiveEnv } from './live.ts';
import { hardLimitOf, LEAD_RULES_TABLE, parseControl, runControl } from './control.ts';
import { isStaleReview, runReview } from './review.ts';
import { IMPORT_MAX_BYTES, parseImport, runImport, type ImportEnv } from './campaign-import.ts';
import { buildSummary } from './summary.ts';
import { openIncidentIds, parseWatchAction, runWatch, runWatchAction, type WatchEnv } from './watch.ts';
import { buildStatus, type StatusEnv } from './status.ts';
import type { Lang, OpenAlarms, Raw, Scope, WatchData, WatchStore } from './types.ts';
import { handleOpenProposals, handlePage, invalidatePricingCache, invalidateScheduleCache, invalidateSettingsCache, invalidateTextsCache, resetPagesForTests, type PageSource } from './page-routes.ts';
import { parseScheduleAction, runScheduleAction } from './schedule.ts';
import { parseCampaignAction, runCampaignAction } from './campaign-edit.ts';
import { parsePricingAction, runPricingUpdate, type PricingEnv } from './pricing.ts';
import { parseLeadAction, runLeadAction } from './lead-edit.ts';
import { parseTextAction, runTextAction, type TextEnv } from './texts.ts';
import { parseSettingsAction, runSettingsAction, settingsInOrder } from './settings.ts';
import { INFLIGHT_WAIT_MS, shareInflight } from './inflight.ts';
import { handleLogin, loginConfig, type LoginDeps } from './login.ts';
import { lockToLocalhost } from './offline.ts';
import { handleMcp, resetMcpCache, type McpEnv } from './mcp.ts';
import { handleEngineer, type EngineerEnv } from './engineer.ts';
import { loadSetup, resetSetupForTests, type SetupEnv } from './setup.ts';
import { askEvaluation, type AskEnv } from './evaluation-ask.ts';
import { parseWorkflowAction, runWorkflowAction, withWorkflowControls, type ReleasedWorkflow, type WorkflowEnv } from './workflows.ts';

// Durable Objects für die Serialisierung von Text- (#839) und Preisaktionen (#840).
export { PriceLock } from './price-lock.ts';
export { TextLock } from './text-lock.ts';
export { WorkflowLock } from './workflow-lock.ts'; // #842
export { EngineerLedger } from './engineer.ts'; // #844
export { AskBudget } from './ask-budget.ts'; // #841
type KeyResolver = Parameters<typeof authenticate>[2];

export interface Deps {
  now?: () => Date;
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  keyResolver?: KeyResolver;
  /** Nur für Tests: Schlüssel der eigenen Anmeldung (#830). */
  loginKeys?: LoginDeps['keys'];
  /** Nur für Tests: wie lange eine Anfrage höchstens auf den laufenden Abruf einer anderen wartet. */
  inflightWaitMs?: number;
  /** Nur für Tests: andere Liste freigegebener n8n-Workflows (#842). */
  releasedWorkflows?: readonly ReleasedWorkflow[];
}

const SECURITY_HEADERS: Record<string, string> = {
  'Content-Security-Policy':
    "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  // Betriebsdaten: nirgends zwischenspeichern, auch nicht im Browser.
  'Cache-Control': 'no-store',
};

/** Abstand zwischen Airtable-Anfragen: höchstens 3 pro Sekunde, damit dem Dispatcher Luft bleibt. */
const SPACING_MS = 350;
/** Nach einem 429 sperrt Airtable die Base 30 Sekunden; so lange fragt das Dashboard nicht erneut. */
const BACKOFF_429_MS = 35_000;
const BACKOFF_ERROR_MS = 15_000;
/** Älter darf der Grundstand für den Hinweis auf offene Fehler (#895) nicht sein; sonst fehlt `alarms` in der Antwort. */
const ALARMS_MAX_AGE_MS = 10 * 60_000;

// Zwischenspeicher je Worker-Instanz. Enthält nur die bereits reduzierten Daten und ist für
// alle angemeldeten Personen gleich; ohne Anmeldung kommt niemand an diese Stelle.
// at: frisch gelesen um, 0 = beim nächsten Abruf neu lesen; readAt: wirklich zuletzt gelesen, bleibt nach einem Schreiben stehen.
let cache: { raw: Raw; at: number; readAt: number } | null = null;
/** Zahl der Schreibvorgänge dieser Instanz (markStale). */
let writes = 0;
let retryNotBefore = 0;
let lastError: SourceError = { code: '', status: 0 };
/** Eigene Sperre für die Auswahl der Steuerung, damit ein Fehler dort die Übersicht nicht aufhält. */
let optionsNotBefore = 0;
/**
 * Bis wann die Auswahl `auth` meldet: nach 401/403 bleibt ein abgelehnter Lese-Token sichtbar, auch wenn zur selben
 * Zeit eine längere Sperre aus einem anderen Grund läuft (#221).
 */
let optionsAuthUntil = 0;

/** Fehler als Code; die Oberfläche übersetzt ihn (public/i18n.js, Schlüssel source.*). */
type SourceError = { code: '' | 'rate_limit' | 'auth' | 'unreachable' | 'error' | 'not_configured'; status: number };
const NO_ERROR: SourceError = { code: '', status: 0 };
const LANGS: readonly Lang[] = ['de', 'en', 'bs'];

/** Für page-routes.ts (#222): derselbe Grundstand und dieselbe Pause nach einem Fehler wie die Übersicht. */
const pageSource = (env: Env, deps: Deps): PageSource => ({
  raw: (now) => currentRaw(env, deps, now),
  pausedBy: (nowMs) => (nowMs < retryNotBefore ? lastError : null),
  // Der gemeldete Fehler gehört zur längsten laufenden Pause: Eine kürzere oder gleich lange Pause (zwei Abrufe
  // zur selben Zeit, der zweite scheitert milder oder gleich) ändert weder das Ende noch den Fehler.
  pause: (until, error) => pauseBase(until, error as SourceError),
});

/**
 * Gemeinsame Pause nach einem Fehler, für Übersicht, Seiten und die Auswahl der Steuerung. Die längste laufende
 * Pause gilt mit ihrem Grund: Eine kürzere oder gleich lange ändert weder das Ende noch den Fehler (#221).
 */
function pauseBase(until: number, error: SourceError): void {
  if (until <= retryNotBefore) return;
  retryNotBefore = until;
  lastError = error;
}

/** Nach einem Schreiben: den Stand behalten, aber beim nächsten Abruf frisch lesen, auch wenn gerade einer läuft. */
function markStale(): void {
  writes += 1;
  if (cache) cache = { ...cache, at: 0 };
  resetMcpCache();
}

export function resetStateForTests(): void {
  cache = null;
  retryNotBefore = 0;
  optionsNotBefore = 0;
  optionsAuthUntil = 0;
  lastError = NO_ERROR;
  resetLiveForTests();
  resetAgentVersionsForTests();
  resetPagesForTests();
  resetSetupForTests();
  resetMcpCache();
}

function respond(body: BodyInit | null, init: ResponseInit & { headers?: Record<string, string> } = {}): Response {
  return new Response(body, { ...init, headers: { ...SECURITY_HEADERS, ...init.headers } });
}

const json = (data: unknown, status = 200): Response =>
  respond(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json; charset=utf-8' } });

/** #830: Cookies der eigenen Anmeldung; ohne LOGIN_PROVIDER ist die Liste immer leer. */
function withCookies(response: Response, cookies: readonly string[] = []): Response {
  for (const cookie of cookies) response.headers.append('Set-Cookie', cookie);
  return response;
}

const log = (level: 'log' | 'error', data: Record<string, unknown>): void => console[level](JSON.stringify(data));

/** Die Zeit jetzt, in Millisekunden: für Sperren, die ab der Antwort von Airtable zählen. */
const clock = (deps: Deps): number => (deps.now ?? (() => new Date()))().getTime();

async function currentRaw(env: Env, deps: Deps, now: Date): Promise<{ raw: Raw | null; error: SourceError }> {
  type Result = { raw: Raw | null; error: SourceError };
  const ttlMs = Math.max(15, Number(env.CACHE_TTL_SECONDS) || 60) * 1000;
  const nowMs = now.getTime();

  // Vor dem Lesen und nach jedem Warten: Zwischenspeicher und Pause neu ansehen (wie refresh() in page-routes.ts).
  const settled = (): Result | undefined => {
    if (cache && nowMs - cache.at < ttlMs) return { raw: cache.raw, error: NO_ERROR };
    // Die Pause gegen die Uhr von jetzt prüfen, nicht gegen den Beginn der Anfrage: Nach dem Warten auf einen
    // laufenden Abruf kann eine inzwischen gesetzte Pause schon wieder vorbei sein (#222).
    if (clock(deps) < retryNotBefore) return { raw: cache?.raw ?? null, error: lastError };
    return undefined;
  };
  // Der Abruf scheitert nie (Fehler werden zu { raw, error }) und führt Zwischenspeicher, Pause und Log selbst:
  // Wer sich an einen laufenden Abruf hängt, bekommt dasselbe Ergebnis, stempelt den Zwischenspeicher nicht mit
  // der eigenen Zeit und schreibt keine zweite Zeile mit `requests: 0` ins Log (#222).
  const seen = writes;
  const job = async (): Promise<Result> => {
    const client = createClient({
      token: env.AIRTABLE_TOKEN,
      baseId: env.AIRTABLE_BASE_ID,
      apiUrl: env.AIRTABLE_API_URL,
      spacingMs: SPACING_MS,
      fetchImpl: deps.fetchImpl,
      sleep: deps.sleep,
    });
    try {
      const raw = await loadRaw(client, now);
      // Hat inzwischen jemand geschrieben, kann dieser Stand alt sein: nie als frisch merken, Neueres nicht ersetzen.
      if (seen === writes) cache = { raw, at: nowMs, readAt: nowMs };
      else cache ??= { raw, at: 0, readAt: nowMs };
      // Läuft inzwischen eine Pause aus einer anderen Anfrage (zum Beispiel ein 429 der Auswahl), bleibt ihr Grund stehen.
      if (clock(deps) >= retryNotBefore) lastError = NO_ERROR;
      log('log', { message: 'airtable_refresh', ok: true, requests: client.requests, truncated: raw.truncated });
      return { raw, error: NO_ERROR };
    } catch (error) {
      const status = error instanceof AirtableError ? error.status : -1;
      const failure: SourceError = {
        code: status === 429 ? 'rate_limit' : status === 401 || status === 403 ? 'auth' : status === 0 ? 'unreachable' : 'error',
        status: Math.max(0, status),
      };
      // Die Sperre zählt ab der Antwort, nicht ab dem Beginn der Anfrage: Airtable sperrt ab dem 429 (#221).
      // Eine längere Pause, die inzwischen eine andere Anfrage gesetzt hat, bleibt mit ihrem Grund bestehen.
      pauseBase(clock(deps) + (status === 429 ? BACKOFF_429_MS : BACKOFF_ERROR_MS), failure);
      log('error', {
        message: 'airtable_refresh', ok: false, status, requests: client.requests,
        error: error instanceof Error ? error.message : String(error),
      });
      // Gemeldet wird der Grund der laufenden Pause: Sperrt inzwischen ein 429 länger, nennt auch diese Antwort das Limit.
      return { raw: cache?.raw ?? null, error: lastError };
    }
  };
  // Liest gerade eine andere Anfrage den Grundstand, auf deren Ergebnis warten statt selbst zu lesen (inflight.ts).
  return shareInflight(`raw:${seen}`, deps.inflightWaitMs ?? INFLIGHT_WAIT_MS, job, settled);
}

/**
 * Offene wichtige Fehler für den Hinweis auf jeder Seite (#895), unabhängig vom Filter Echtdaten/Testdaten. Liest nie
 * Airtable: Es zählt der schon geladene Grundstand dieser Instanz. Ohne ihn fehlt die Angabe, die Oberfläche behält ihren Stand.
 */
async function openAlarms(env: Env, deps: Deps, watch?: WatchData): Promise<{ alarms?: OpenAlarms }> {
  if (!cache || clock(deps) - cache.readAt >= ALARMS_MAX_AGE_MS) return {};
  const { errors, truncated } = cache.raw;
  const count = (level: string): number => errors.filter((e) => e.level === level).length;
  let watcher: number | null = null;
  try {
    // Die Alarmzentrale hat die Einträge gerade genau gelesen; sonst genügt die kurze Liste des Wächters.
    watcher = watch ? watch.incidents.filter((i) => !i.resolvedAt).length : (await openIncidentIds((env as unknown as { WATCH_STATE?: WatchStore }).WATCH_STATE)).length;
  } catch (error) {
    log('error', { message: 'open_alarms', ok: false, error: error instanceof Error ? error.message : String(error) });
  }
  return { alarms: { critical: count('critical'), error: count('error'), watch: watcher, partial: truncated.includes('Fehler-Log') } };
}

async function summary(request: Request, env: Env, deps: Deps, viewer: string): Promise<Response> {
  if (!env.AIRTABLE_TOKEN || !env.AIRTABLE_BASE_ID) {
    return json({ source: { ok: false, stale: false, code: 'not_configured', status: 0 }, viewer }, 503);
  }
  const requested = new URL(request.url).searchParams.get('scope');
  const scope: Scope = requested === 'real' || requested === 'test' ? requested : 'all';
  const now = (deps.now ?? (() => new Date()))();
  const { raw, error } = await currentRaw(env, deps, now);
  const source = { ok: !error.code, stale: !!error.code && !!raw, code: error.code, status: error.status };
  if (!raw) return json({ source, viewer }, 502);
  return json({
    ...buildSummary(raw, now, scope),
    ...(await openAlarms(env, deps)),
    viewer,
    source,
    airtable: {
      base: `https://airtable.com/${env.AIRTABLE_BASE_ID}`, tables: { leads: TABLES.leads, errors: TABLES.errors },
      // #288: Seite „Leads in Prüfung“ im Airtable-Interface; dort wird freigegeben und abgelehnt.
      pages: { review: INTERFACE_PAGES.review },
      // #288: Knöpfe „Freigeben“ und „Ablehnen“ nur mit Schreib-Token
      canReview: !!(env as unknown as { AIRTABLE_WRITE_TOKEN?: string }).AIRTABLE_WRITE_TOKEN,
    },
  });
}

/** Auswahl für Voice Control: laufende oder pausierte Kampagnen und alle Lead-Regeln. Liest mit dem Lese-Token. */
async function controlOptions(env: Env, deps: Deps): Promise<Response> {
  if (!env.AIRTABLE_TOKEN || !env.AIRTABLE_BASE_ID) return json({ ok: false, code: 'not_configured' }, 503);
  // Dieselbe Sperre wie die Übersicht: nach einem 429 oder Fehler nicht erneut fragen.
  const nowMs = (deps.now ?? (() => new Date()))().getTime();
  if (nowMs < Math.max(retryNotBefore, optionsNotBefore)) {
    // `auth` gilt auch, wenn die Sperre aus der Übersicht stammt und dort der Lese-Token abgelehnt wurde (#221).
    const auth = nowMs < optionsAuthUntil || (nowMs < retryNotBefore && lastError.code === 'auth');
    return json({ ok: false, code: auth ? 'auth' : 'backoff' }, 503);
  }
  const client = createClient({
    token: env.AIRTABLE_TOKEN, baseId: env.AIRTABLE_BASE_ID, apiUrl: env.AIRTABLE_API_URL,
    spacingMs: SPACING_MS, fetchImpl: deps.fetchImpl, sleep: deps.sleep,
  });
  const str = (v: unknown): string => (typeof v === 'string' ? v : '');
  try {
    const config = await client.list(TABLES.config, 'Config', {
      fields: ['Schlüssel', 'Wert'],
      filterByFormula: "OR({Schlüssel}='dial_enabled', {Schlüssel}='max_parallel_calls', {Schlüssel}='max_parallel_hard_limit', {Schlüssel}='hormones_enabled')",
      maxPages: 1,
    });
    // Bei doppeltem Schlüssel gilt die letzte Zeile, wie im Dispatcher („Gate“) und in der Übersicht (#524, G14).
    const cfg = (key: string): string => str(config.records.filter((r) => r.fields['Schlüssel'] === key).at(-1)?.fields['Wert']).trim();
    const campaigns = await client.list(TABLES.campaigns, 'Kampagnen', {
      fields: ['Kampagnen-ID', 'Kampagne', 'Status'], filterByFormula: "OR({Status}='Aktiv', {Status}='Pausiert')", maxPages: 3,
    });
    const rules = await client.list(LEAD_RULES_TABLE, 'Lead-Regeln', { fields: ['Regel', 'Aktiv', 'Scraping aktiv'], maxPages: 3 });
    return json({
      ok: true,
      writable: !!(env as unknown as { AIRTABLE_WRITE_TOKEN?: string }).AIRTABLE_WRITE_TOKEN,
      dialEnabled: cfg('dial_enabled') === 'true',
      lines: Number(cfg('max_parallel_calls')) || 0,
      hardLimit: hardLimitOf(cfg('max_parallel_hard_limit')),
      // #360: Hormon-Modul. Bekannt nur bei genau einer Zeile, wie beim Schreiben (doppelt = 409);
      // sonst zeigt die Karte nur einen Hinweis statt eines Knopfs, der nicht speichern kann.
      hormonesKnown: config.records.filter((r) => r.fields['Schlüssel'] === 'hormones_enabled').length === 1,
      hormones: cfg('hormones_enabled') === 'true',
      truncated: campaigns.truncated || rules.truncated,
      campaigns: campaigns.records.map(({ id, fields: f }) => ({ id, name: str(f['Kampagne']) || str(f['Kampagnen-ID']) || id, status: str(f['Status']) })),
      rules: rules.records.map(({ id, fields: f }) => ({ id, name: str(f['Regel']) || id, active: f['Aktiv'] === true, scraping: f['Scraping aktiv'] === true })),
    });
  } catch (error) {
    const status = error instanceof AirtableError ? error.status : -1;
    // 401/403 heißt wie in der Übersicht `auth` (Lese-Token abgelehnt), nicht allgemein `airtable_error`.
    const code = status === 429 ? 'rate_limit' : status === 401 || status === 403 ? 'auth' : 'airtable_error';
    // Die Sperre zählt ab der Antwort (#221). Die längste Sperre gilt; `auth` hat eine eigene Frist und geht
    // deshalb nicht verloren, wenn eine gleichzeitig scheiternde Anfrage länger sperrt.
    const until = clock(deps) + (status === 429 ? BACKOFF_429_MS : BACKOFF_ERROR_MS);
    optionsNotBefore = Math.max(optionsNotBefore, until);
    if (code === 'auth') optionsAuthUntil = Math.max(optionsAuthUntil, until);
    // Ein 429 sperrt die ganze Base; dann wartet auch die Übersicht und nennt das Limit als Grund,
    // nicht einen älteren Fehler und nicht „alles in Ordnung“.
    if (status === 429) pauseBase(until, { code: 'rate_limit', status: 429 });
    return json({ ok: false, code }, 502);
  }
}

/** JSON-Körper einer schreibenden Anfrage vom eigenen Ursprung, sonst die fertige Fehlerantwort. */
async function ownJson(request: Request, maxLength = Infinity): Promise<unknown> {
  if (request.method !== 'POST') {
    return respond('Nur POST.', { status: 405, headers: { Allow: 'POST', 'Content-Type': 'text/plain; charset=utf-8' } });
  }
  const origin = request.headers.get('origin');
  if (!origin || origin !== new URL(request.url).origin) return json({ ok: false, code: 'bad_origin' }, 403);
  if (!(request.headers.get('content-type') ?? '').toLowerCase().startsWith('application/json')) {
    return json({ ok: false, code: 'bad_content_type' }, 415);
  }
  if (Number(request.headers.get('content-length') ?? 0) > maxLength) return json({ ok: false, code: 'too_large' }, 413);
  try {
    const text = await request.text();
    if (text.length > maxLength) return json({ ok: false, code: 'too_large' }, 413);
    return JSON.parse(text);
  } catch {
    return json({ ok: false, code: 'bad_body' }, 400);
  }
}

/**
 * Voice Control (#221). Nur POST mit JSON vom eigenen Ursprung: der Access-Cookie würde sonst
 * auch bei einer fremden Seite mitgeschickt (CSRF). JSON erzwingt beim fremden Ursprung eine
 * Vorabanfrage, die der Worker nicht beantwortet.
 */
async function control(request: Request, env: Env, deps: Deps, viewer: string): Promise<Response> {
  const body = await ownJson(request);
  if (body instanceof Response) return body;
  const now = (deps.now ?? (() => new Date()))();
  const actionName = body && typeof body === 'object' ? (body as { action?: unknown }).action : undefined;
  // #829: Alarmzentrale, nur KV-Speicher des Wächters; der Schreib-Token von Airtable ist dafür nicht nötig.
  if (actionName === 'watch_incident') {
    const action = parseWatchAction(body);
    if (typeof action === 'string') return json({ ok: false, code: action }, 400);
    const result = await runWatchAction(action, (env as unknown as { WATCH_STATE?: WatchStore }).WATCH_STATE, viewer, now);
    log(result.ok ? 'log' : 'error', { message: 'watch_action', viewer, id: action.id, op: action.op, ...(result.ok ? { changed: result.changed } : { code: result.code }) });
    return json(result, result.ok ? 200 : result.status);
  }
  // #840: Verkaufspreis eines Kanals (`Kanäle.Verkaufspreis netto`) nur mit Rückfrage und Protokoll.
  if (actionName === 'pricing_update') {
    const action = parsePricingAction(body);
    if (typeof action === 'string') return json({ ok: false, code: action }, 400);
    const result = await runPricingUpdate(action, env as unknown as PricingEnv, viewer, now);
    log(result.ok ? 'log' : 'error', { message: 'pricing_update', viewer, kind: action.kind, id: action.id, ...(result.ok ? { changed: result.changed } : { code: result.code }) });
    if (result.ok && result.changed) {
      markStale();
      invalidatePricingCache();
    }
    return json(result, result.ok ? 200 : result.status);
  }
  // #832: Lead anlegen, bearbeiten, entsperren. Ins Log kommen nur Aktion, Record-ID und Feldnamen, nie Werte.
  if (actionName === 'lead_create' || actionName === 'lead_update' || actionName === 'lead_unlock') {
    const action = parseLeadAction(body);
    if (typeof action === 'string') return json({ ok: false, code: action }, 400);
    const result = await runLeadAction(action, env as unknown as PricingEnv, viewer, now);
    log(result.ok ? 'log' : 'error', {
      message: 'lead_edit', viewer, action: action.action, ...('id' in action ? { id: action.id } : {}), ...('values' in action ? { fields: Object.keys(action.values) } : {}),
      ...(result.ok ? { changed: result.changed, id: result.id } : { code: result.code }),
    });
    // Auch nach einem Fehler: Bei conflict oder unklarem Ausgang ist der gemerkte Stand alt.
    markStale();
    return json(result, result.ok ? 200 : result.status);
  }
  // #839: Texte (Leitfäden, Mail-Vorlagen, Marketing-Aussagen); gleicher Schutz und Schreib-Token wie die Schalter.
  if (actionName === 'text_save' || actionName === 'text_restore') {
    const action = parseTextAction(body);
    if (typeof action === 'string') return json({ ok: false, code: action }, 400);
    const result = await runTextAction(action, env as unknown as TextEnv, viewer, now);
    log(result.ok ? 'log' : 'error', { message: 'texts', viewer, action: action.action, kind: action.kind, id: action.id, ...(result.ok ? { changed: result.changed } : { code: result.code }) });
    if (result.ok && result.changed) invalidateTextsCache();
    return json(result, result.ok ? 200 : result.status);
  }
  // #833: Termine und Follow-ups in Airtable; gleicher Schutz und Schreib-Token wie die Schalter.
  if (actionName === 'appointment_create' || actionName === 'appointment_update' || actionName === 'followup_update') {
    const action = parseScheduleAction(body);
    if (typeof action === 'string') return json({ ok: false, code: action }, 400);
    const writeEnv = env as unknown as Parameters<typeof runScheduleAction>[1];
    const result = await runScheduleAction(action, writeEnv, viewer, now, deps.fetchImpl ?? fetch);
    log(result.ok ? 'log' : 'error', { message: 'schedule', viewer, action: action.action, ...(result.ok ? { changed: result.changed } : { code: result.code }) });
    if (result.ok && result.changed) {
      markStale();
      invalidateScheduleCache();
    }
    return json(result, result.ok ? 200 : result.status);
  }
  // #846: Anrufzeiten, Sperrtage und Versuche aus Config; feste Liste in settings.ts, gleicher Schutz wie die Schalter.
  if (actionName === 'settings_save') {
    const action = parseSettingsAction(body);
    if (typeof action === 'string') return json({ ok: false, code: action }, 400);
    const result = await settingsInOrder(deps.inflightWaitMs ?? INFLIGHT_WAIT_MS,
      () => runSettingsAction(action, env as unknown as Parameters<typeof runSettingsAction>[1], viewer, now, deps.fetchImpl ?? fetch));
    log(result.ok ? 'log' : 'error', { message: 'settings', viewer, keys: Object.keys(action.values), ...(result.ok ? { changed: result.changed } : { code: result.code }) });
    // Auch nach einem Fehler: Bei conflict oder unklarem Ausgang ist der gemerkte Stand alt.
    invalidateSettingsCache();
    if (result.ok && result.changed) markStale();
    return json(result, result.ok ? 200 : result.status);
  }
  // #831: Kampagne als Entwurf anlegen oder bearbeiten; feste Liste in campaign-edit.ts, nie mit Status.
  if (actionName === 'campaign_create' || actionName === 'campaign_update') {
    const action = parseCampaignAction(body);
    if (typeof action === 'string') return json({ ok: false, code: action }, 400);
    const result = await runCampaignAction(action, env as unknown as PricingEnv, viewer, now);
    log(result.ok ? 'log' : 'error', { message: 'campaign_edit', viewer, action: action.action, fields: Object.keys(action.values), ...(result.ok ? { changed: result.changed } : { code: result.code }) });
    // Auch nach einem Fehler: Bei conflict oder unklarem Ausgang ist der gemerkte Stand alt.
    markStale();
    return json(result, result.ok ? 200 : result.status);
  }
  // #842: n8n-Workflow schalten oder einen fehlgeschlagenen Lauf wiederholen; feste Liste in workflows.ts.
  if (actionName === 'workflow_toggle' || actionName === 'workflow_retry') {
    const action = parseWorkflowAction(body);
    if (typeof action === 'string') return json({ ok: false, code: action }, 400);
    const result = await runWorkflowAction(action, env as unknown as WorkflowEnv, viewer, now, deps.releasedWorkflows);
    log(result.ok ? 'log' : 'error', { message: 'workflows', viewer, action: action.action, id: action.id, ...(result.ok ? { changed: result.changed } : { code: result.code }) });
    // Auch nach einem Fehler: Bei conflict oder unklarem Ausgang ist der gemerkte Stand alt.
    invalidateLive();
    return json(result, result.ok ? 200 : result.status);
  }
  // #843: LiveKit-Agent auf die vorige Version zurücksetzen; feste Liste und eigenes Zugangspaar in agent-rollback.ts.
  if (actionName === 'agent_rollback') {
    const action = parseAgentRollback(body);
    if (typeof action === 'string') return json({ ok: false, code: action }, 400);
    const result = await runAgentRollback(action, env as unknown as AgentRollbackEnv, viewer, now);
    log(result.ok ? 'log' : 'error', { message: 'agent_rollback', viewer, id: action.id, ...action.seen, ...(result.ok ? { changed: result.changed } : { code: result.code }) });
    // Auch nach einem Fehler: Bei conflict oder unklarem Ausgang ist der gemerkte Stand alt.
    invalidateAgentVersions();
    return json(result, result.ok ? 200 : result.status);
  }
  const parsed = parseControl(body);
  if (typeof parsed === 'string') return json({ ok: false, code: parsed }, 400);
  const writeEnv = env as unknown as Parameters<typeof runControl>[1];
  const doFetch = deps.fetchImpl ?? fetch;
  const result = parsed.action === 'review'
    ? await runReview(parsed, writeEnv, viewer, now, doFetch, deps.sleep)
    : parsed.action === 'max_parallel_calls' && parsed.seen !== undefined // Seite „Anrufzeiten und Leitungen“ (#846)
      ? await settingsInOrder(deps.inflightWaitMs ?? INFLIGHT_WAIT_MS, () => runControl(parsed, writeEnv, viewer, now, doFetch, deps.sleep))
      : await runControl(parsed, writeEnv, viewer, now, doFetch, deps.sleep);
  if (parsed.action === 'max_parallel_calls') invalidateSettingsCache();
  log(result.ok ? 'log' : 'error', { message: 'control', viewer, action: parsed.action, ...(result.ok ? { changed: result.changed, logged: result.logged } : { code: result.code }) });
  if (!result.ok) {
    // #288: Der Lead steht nicht mehr so da, wie die Liste ihn zeigt: beim nächsten Abruf frisch lesen.
    if (parsed.action === 'review' && isStaleReview(result.code)) markStale();
    return json({ ok: false, code: result.code }, result.status);
  }
  // Nach einer Änderung sofort frisch lesen.
  // Alten Stand behalten, aber beim nächsten Aufruf frisch lesen (auch während einer Sperre bleibt so etwas zu zeigen).
  if (result.changed) markStale();
  return json(result);
}

/** Kampagnen-Import (#245): gleicher Schutz wie die Schalter. Ins Log kommt kein Inhalt der Datei. */
async function campaignImport(request: Request, env: Env, deps: Deps, viewer: string): Promise<Response> {
  const body = await ownJson(request, IMPORT_MAX_BYTES);
  if (body instanceof Response) return body;
  const parsed = parseImport(body);
  if (!parsed) return json({ ok: false, code: 'bad_request' }, 400);
  const result = await runImport(parsed, env as unknown as ImportEnv, viewer, deps.fetchImpl ?? fetch);
  const error = result.body.error as { code?: unknown } | undefined;
  log(result.body.ok ? 'log' : 'error', { message: 'campaign_import', viewer, write: parsed.schreiben ?? 'nein', status: result.status, ...(result.body.ok ? {} : { code: result.body.code ?? error?.code }) });
  // Nach jedem Schreibversuch frisch lesen, auch nach einem abgebrochenen: Ein Teil kann schon in Airtable stehen.
  if (parsed.schreiben) markStale();
  return json(result.body, result.status);
}

/**
 * Voreingestellte Sprache je Person: in ALLOWED_EMAILS hinter der Adresse
 * ("a@example.com,b@example.com=bs"). Ohne Angabe Deutsch. Die eigene Wahl im Browser hat Vorrang.
 */
export function defaultLang(env: { ALLOWED_EMAILS?: string }, email: string): Lang {
  for (const entry of (env.ALLOWED_EMAILS ?? '').split(',')) {
    const [address, lang] = entry.split('=').map((part) => part.trim().toLowerCase());
    if (address === email.toLowerCase() && (LANGS as readonly string[]).includes(lang)) return lang as Lang;
  }
  return 'de';
}

export async function handle(request: Request, env: Env, deps: Deps = {}): Promise<Response> {
  const { pathname: path } = new URL(request.url);
  const loginEnv: AccessEnv = env;
  const login: LoginDeps = { keys: deps.loginKeys, fetchImpl: deps.fetchImpl };
  // #830: Anmelden, Rückkehr von WorkOS und Abmelden; ohne LOGIN_PROVIDER gibt es diese Adressen nicht.
  if (loginEnv.LOGIN_PROVIDER && path.startsWith('/auth/')) {
    if (path === '/auth/logout') {
      const body = await ownJson(request, 100);
      if (body instanceof Response) return body;
    }
    const answer = await handleLogin(request, loginConfig(loginEnv, allowedEmails(loginEnv.ALLOWED_EMAILS)), login);
    if (answer.reason) log('error', { message: 'access_denied', reason: answer.reason, path });
    return withCookies(respond(answer.body, { status: answer.status, headers: answer.headers }), answer.cookies);
  }
  // #794: Das Service-Token ohne E-Mail gilt nur für die Status-Adresse; überall sonst bleibt email_missing.
  // #835, #844: Auf /mcp und /api/engineer gelten nur die Service-Tokens der Agenten, und diese nur dort.
  const auth = await authenticate(request, env, deps.keyResolver, { allowService: path === '/api/status', allowAgent: path === '/mcp' || path === '/api/engineer', login });
  if (!auth.ok) {
    // #830: Wer eine Seite öffnet, kommt zur Anmeldung; Abrufe der Oberfläche bekommen 403 („Anmeldung abgelaufen“).
    if (loginEnv.LOGIN_PROVIDER && auth.status === 403 && request.headers.get('sec-fetch-mode') === 'navigate' && !path.startsWith('/api/') && path !== '/mcp') {
      return withCookies(respond(null, { status: 302, headers: { Location: '/auth/login' } }), auth.cookies);
    }
    log('error', { message: 'access_denied', reason: auth.reason, path });
    const text = auth.status === 503
      ? auth.reason === 'login_unavailable' ? 'Die Anmeldung ist gerade nicht erreichbar. Bitte gleich noch einmal versuchen.' : 'Zugangsprüfung ist nicht eingerichtet. Das Dashboard bleibt gesperrt.'
      : loginEnv.LOGIN_PROVIDER ? 'Kein Zugriff. Bitte neu anmelden.' : 'Kein Zugriff. Bitte über Cloudflare Access anmelden.';
    return withCookies(respond(text, { status: auth.status, headers: { 'Content-Type': 'text/plain; charset=utf-8' } }), auth.cookies);
  }
  return withCookies(await route(request, env, deps, path, auth), auth.cookies);
}

/** Alles nach der Zugangsprüfung. */
async function route(request: Request, env: Env, deps: Deps, path: string, auth: Extract<AuthResult, { ok: true }>): Promise<Response> {
  if (path === '/mcp') {
    const answer = await handleMcp(request, env as unknown as McpEnv, deps, auth.agent ?? '', pageSource(env, deps));
    return respond(answer.body && JSON.stringify(answer.body), { status: answer.status, headers: { ...(answer.body && { 'Content-Type': 'application/json' }), ...answer.headers } });
  }
  if (path === '/api/engineer') {
    const answer = await handleEngineer(request, env as unknown as EngineerEnv, auth.agent ?? '', (deps.now ?? (() => new Date()))());
    return json(answer.body, answer.status);
  }
  if (path === '/api/status') {
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      return respond('Nur lesender Zugriff.', { status: 405, headers: { Allow: 'GET, HEAD', 'Content-Type': 'text/plain; charset=utf-8' } });
    }
    const now = (deps.now ?? (() => new Date()))();
    const markdown = await buildStatus(env as unknown as StatusEnv, deps.fetchImpl ?? fetch, now, deps.sleep);
    return respond(request.method === 'HEAD' ? null : markdown, {
      status: 200,
      headers: { 'Content-Type': 'text/markdown; charset=utf-8' },
    });
  }
  if (path === '/api/control') return control(request, env, deps, auth.email);
  // #832: Suche der Seite „Leads“. Der Suchbegriff kann eine Nummer oder E-Mail sein und steht deshalb nie in der Adresse.
  if (path === '/api/leads' && request.method === 'POST') {
    const body = await ownJson(request, 1_000);
    if (body instanceof Response) return body;
    const q = (body as { q?: unknown } | null)?.q;
    if (typeof q !== 'string') return json({ ok: false, code: 'bad_request' }, 400);
    const found = await handlePage(path, request, env, deps, auth.email, pageSource(env, deps), q);
    return found ? json(found.body, found.status) : json({ error: 'not_found' }, 404);
  }
  // #841: Fragen an die Auswertung. Wie bei der Suche steht der Text nie in der Adresse.
  if (path === '/api/evaluation/ask' && request.method === 'POST') {
    const body = await ownJson(request, 2_000);
    if (body instanceof Response) return body;
    const page = new Request(new URL('/api/evaluation', request.url));
    const answer = await askEvaluation(body, env as unknown as AskEnv, auth.email, { now: deps.now ?? (() => new Date()), fetchImpl: deps.fetchImpl ?? fetch },
      (question) => handlePage('/api/evaluation', page, env, deps, auth.email, pageSource(env, deps), question));
    return json(answer.body, answer.status);
  }
  if (path === '/api/campaign-import') return campaignImport(request, env, deps, auth.email);
  if (path === '/api/control/options' && request.method === 'GET') return controlOptions(env, deps);
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return respond('Nur lesender Zugriff.', { status: 405, headers: { Allow: 'GET, HEAD', 'Content-Type': 'text/plain; charset=utf-8' } });
  }

  const { pathname } = new URL(request.url);
  if (pathname === '/api/summary') return summary(request, env, deps, auth.email);
  if (pathname === '/api/live') {
    const ttlMs = Math.max(15, Number(env.CACHE_TTL_SECONDS) || 60) * 1000;
    const now = (deps.now ?? (() => new Date()))();
    const args = [env as unknown as LiveEnv, deps.fetchImpl ?? fetch, now, ttlMs] as const;
    // Versionen der Agents (#843) neben den Quellen, die der Wächter prüft: ein Subrequest mehr, höchstens 36 von 50.
    const [live, agents] = await Promise.all([loadLive(...args), loadAgentVersions(...args)]);
    return json({ ...withWorkflowControls(live, env as unknown as WorkflowEnv, deps.releasedWorkflows), agents: withRollback(agents, env as unknown as AgentRollbackEnv) });
  }
  // #843: frischer Stand für die Rückfrage vor dem Zurücksetzen, nur lesend.
  if (pathname === '/api/agent-rollback') {
    const preview = await previewRollback(new URL(request.url).searchParams.get('id') ?? '', env as unknown as AgentRollbackEnv, deps.fetchImpl ?? fetch);
    return json(preview, preview.ok ? 200 : preview.status);
  }
  // #845: Seite „Verbindungen“; antwortet auch, wenn Airtable fehlt oder ausfällt.
  if (pathname === '/api/setup') return json({ ...(await loadSetup(env as unknown as SetupEnv, deps, pageSource(env, deps))), viewer: auth.email, ...(await openAlarms(env, deps)) });
  if (pathname === '/api/me') return json({ email: auth.email, lang: defaultLang(env, auth.email), ...((env as AccessEnv).LOGIN_PROVIDER ? { logout: true } : {}) });
  // Zahl der offenen Vorschläge zu den Suchbegriffen für die Übersicht (#284): eigene Adresse, höchstens alle 3 Stunden gelesen.
  if (pathname === '/api/jobgroups/open') {
    const open = await handleOpenProposals(env, deps, pageSource(env, deps));
    return json(open.body, open.status);
  }
  // Seiten Kampagnen, Leads, Scraping, Fehler und Alerts (#222): eigene Datei, derselbe Grundstand wie die Übersicht.
  const page = await handlePage(pathname, request, env, deps, auth.email, pageSource(env, deps));
  if (page?.status === 200) return json({ ...(page.body as object), ...(await openAlarms(env, deps, (page.body as { watch?: WatchData }).watch)) });
  if (page) return json(page.body, page.status);
  if (pathname.startsWith('/api/')) return json({ error: 'not_found' }, 404);

  const asset = await env.ASSETS.fetch(request);
  const headers = new Headers(asset.headers);
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) headers.set(name, value);
  return new Response(asset.body, { status: asset.status, statusText: asset.statusText, headers });
}

export default {
  async fetch(request, env): Promise<Response> {
    try {
      lockToLocalhost(env);
      return await handle(request, env);
    } catch (error) {
      log('error', { message: 'unhandled', error: error instanceof Error ? error.message : String(error) });
      return respond('Interner Fehler.', { status: 500, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
    }
  },
  async scheduled(_event, env): Promise<void> {
    lockToLocalhost(env);
    await runWatch(env as unknown as WatchEnv, fetch, new Date());
  },
} satisfies ExportedHandler<Env>;
