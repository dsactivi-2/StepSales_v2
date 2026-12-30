// Antworten für die Seiten Kampagnen, Leads, Scraping, Fehler und Alerts (#222, ADR-0029).
// Nur lesend. Der Grundstand (Raw) und die Pause nach einem Fehler kommen aus index.ts (wie die Übersicht);
// hier liegen nur die Tabellen, die eine Seite zusätzlich braucht. Sie werden erst gelesen, wenn die Seite offen ist.

import {
  AirtableError, createClient, isRecordId, loadAlertsExtra, loadCallQualityExtra, loadCampaignExtra, loadEvaluationCallDetail, loadEvaluationExtra, loadJobGroupsExtra, loadOpenProposals,
  loadPricingExtra, loadScheduleExtra, loadScrapingExtra, loadTextsExtra, resetPacingForTests, TABLES,
  type Client,
} from './airtable.ts';
import { INFLIGHT_WAIT_MS, resetInflightForTests, shareInflight } from './inflight.ts';
import {
  buildAlerts, buildCallQuality, buildCalls, buildCampaigns, buildEvaluation, buildEvaluationCallDetail, buildEvaluationDrill, buildEvaluationMonthSnapshot, buildJobGroups, buildLeadDetail, buildLeads, buildSchedule, evaluationFromArchive,
  buildScraping, findCall, parseEvaluationDrillQuery, parseEvaluationMonth, parseLeadsQuery, transcriptBase,
} from './pages.ts';
import { loadEvaluationMonths, syncEvaluationMonths } from './evaluation-store.ts';
import { askConfigured, parseEvaluationQuestion, type AskEnv } from './evaluation-ask.ts';
import { DEFAULT_TZ, formatter, localTime } from './summary.ts';
import { mayReadTranscripts, readTranscript, type TranscriptStore } from './transcripts.ts';
import { loadWatchData } from './watch.ts';
import { contactFormula, findByContact, loadLeadEdit, readErrorCode } from './lead-edit.ts';
import { buildPricingPage } from './pricing.ts';
import { buildTextsPage } from './texts.ts';
import { loadCampaignForm, type CampaignForm } from './campaign-edit.ts';
import { loadSettingsExtra, type SettingsExtra } from './settings.ts';
import type { AlertsExtra, CallQualityExtra, CampaignExtra, EvaluationExtra, EvaluationMonthSnapshot, JobGroupsExtra, PageName, PricingExtra, Raw, ScheduleExtra, Scope, ScrapingExtra, TextsExtra, WatchStore } from './types.ts';
import { engineerEntries, type EngineerEnv } from './engineer.ts';

/** Fehler als Code, gleich aufgebaut wie in index.ts; die Oberfläche übersetzt ihn (Schlüssel source.*). */
interface SourceError {
  code: string;
  status: number;
}
const NO_ERROR: SourceError = { code: '', status: 0 };

/** Was index.ts an Einstellungen und Hilfen weitergibt. */
export interface PageEnv extends EngineerEnv {
  AIRTABLE_TOKEN: string;
  AIRTABLE_BASE_ID: string;
  AIRTABLE_API_URL: string;
  CACHE_TTL_SECONDS: string;
  /** Nur, ob er gesetzt ist: Ohne ihn zeigt die Seite „Anrufzeiten und Leitungen“ nur an (#846). */
  AIRTABLE_WRITE_TOKEN?: string;
  /** Transkript-Ablage (R2, #483). Fehlt die Bindung, zeigt die Seite „Gespräche“ das an; die Liste der Anrufe bleibt. */
  TRANSCRIPTS?: TranscriptStore;
  /** Secret, weil Adressen darin stehen: wer Transkripte lesen darf, kommagetrennt (#180). Fehlt es, liest niemand. */
  TRANSKRIPT_PERSONEN?: string;
  /** Alarmzentrale (#829): Meldungen und Tagesberichte des Wächters im vorhandenen KV-Speicher WATCH_STATE. */
  WATCH_STATE?: WatchStore;
}
export interface PageDeps {
  now?: () => Date;
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  /** Nur für Tests: wie lange eine Anfrage höchstens auf den laufenden Abruf einer anderen wartet. */
  inflightWaitMs?: number;
}
/** Was index.ts bereitstellt: derselbe Grundstand und dieselbe Pause nach einem Fehler wie die Übersicht. */
export interface PageSource {
  raw: (now: Date) => Promise<{ raw: Raw | null; error: SourceError }>;
  /** Läuft gerade eine Pause, der Fehler, der sie ausgelöst hat; sonst null. */
  pausedBy: (nowMs: number) => SourceError | null;
  /** Nach einem Fehler hier: bis zu diesem Zeitpunkt fragt auch die Übersicht Airtable nicht. */
  pause: (untilMs: number, error: SourceError) => void;
}

const PAGES = new Map<string, PageName>([
  ['/api/campaigns', 'campaigns'], ['/api/leads', 'leads'], ['/api/lead', 'lead'], ['/api/lead/edit', 'leadedit'], ['/api/scraping', 'scraping'], ['/api/alerts', 'alerts'],
  ['/api/jobgroups', 'jobgroups'], ['/api/calls', 'calls'], ['/api/transcript', 'transcript'], ['/api/quality', 'quality'],
  ['/api/schedule', 'schedule'],
  ['/api/evaluation', 'evaluation'],
  ['/api/evaluation/drill', 'evaluationdrill'],
  ['/api/evaluation/call', 'evaluationcall'],
  ['/api/pricing', 'pricing'],
  ['/api/texts', 'texts'],
  ['/api/settings', 'settings'],
  ['/api/campaign', 'campaign'],
]);

/** Wie in index.ts: höchstens 3 Anfragen pro Sekunde (der Takt selbst gilt für alle Clients, airtable.ts); nach einem 429 sperrt Airtable die Base 30 Sekunden. */
const SPACING_MS = 350;
const BACKOFF_429_MS = 35_000;
const BACKOFF_ERROR_MS = 15_000;

interface Held<T> {
  data: T;
  at: number;
}
/** Zugriff auf einen Platz im Zwischenspeicher: lesen (immer den jetzigen Stand) und schreiben. */
interface Slot<T> {
  get: () => Held<T> | null;
  set: (next: Held<T>) => void;
}
// Zwischenspeicher je Worker-Instanz, wie der Grundstand: bereits reduzierte Daten, für alle Angemeldeten gleich.
const held: {
  campaigns: Held<CampaignExtra> | null; scraping: Held<ScrapingExtra> | null; alerts: Held<AlertsExtra> | null; jobgroups: Held<JobGroupsExtra> | null;
  quality: Held<CallQualityExtra> | null; schedule: Held<ScheduleExtra> | null; evaluation: Held<EvaluationExtra> | null; pricing: Held<PricingExtra> | null; texts: Held<TextsExtra> | null; settings: Held<SettingsExtra> | null;
} = { campaigns: null, scraping: null, alerts: null, jobgroups: null, quality: null, schedule: null, evaluation: null, pricing: null, texts: null, settings: null };

/**
 * Zahl der offenen Vorschläge zu den Suchbegriffen für die Übersicht (#284). Die Vorschläge entstehen einmal im
 * Monat; die Zahl wird deshalb höchstens alle 3 Stunden gelesen (eine Anfrage), auch nach einem Fehler (Entscheidung
 * von Denis, 2026-12-14). Liest
 * jemand die Seite „Berufsgruppen“, kommt die Zahl ohne weitere Anfrage von dort. Gilt je Worker-Instanz.
 */
export const OPEN_PROPOSALS_TTL_MS = 3 * 60 * 60_000;
let heldOpen: { count: number; capped: boolean; at: number } | null = null;
/** Vor diesem Zeitpunkt wird die Zahl nicht neu gelesen (nach einem Fehler). */
let openRetryAt = 0;

export function resetPagesForTests(): void {
  heldOpen = null;
  openRetryAt = 0;
  held.campaigns = null;
  held.scraping = null;
  held.alerts = null;
  held.jobgroups = null;
  held.quality = null;
  held.schedule = null;
  held.evaluation = null;
  held.pricing = null;
  pricingVersion = 0;
  held.texts = null;
  textsVersion = 0;
  invalidateSettingsCache();
  resetInflightForTests();
  resetPacingForTests();
}

/** Nach einer Schreibaktion auf Texte: den Zwischenspeicher der Seite leeren und laufende Abrufe als alt markieren. */
export function invalidateTextsCache(): void {
  textsVersion += 1;
  held.texts = null;
}
let textsVersion = 0;

/** Nach einer Schreibaktion auf Config: den Zwischenspeicher der Seite „Anrufzeiten und Leitungen“ leeren (#846). */
export function invalidateSettingsCache(): void {
  settingsVersion += 1;
  held.settings = null;
}
let settingsVersion = 0;

/** Nach einer Schreibaktion auf Termine/Follow-ups: den Zwischenspeicher der Seite leeren. */
export function invalidateScheduleCache(): void {
  scheduleVersion += 1;
  held.schedule = null;
}
let scheduleVersion = 0;

/** Nach einer Preisänderung: den Zwischenspeicher der Seite „Preise und Ablauf“ leeren. */
export function invalidatePricingCache(): void {
  pricingVersion += 1;
  held.pricing = null;
}
let pricingVersion = 0;

const log = (level: 'log' | 'error', data: Record<string, unknown>): void => console[level](JSON.stringify(data));

/**
 * Liefert die Zusatzdaten einer Seite aus dem Zwischenspeicher oder liest neu. Nach einem Fehler gibt es
 * keinen Wiederholversuch, sondern eine Pause; ein älterer Stand bleibt und wird als veraltet gemeldet.
 * Liest gerade eine andere Anfrage dieselben Tabellen, wartet diese hier auf deren Ergebnis (inflight.ts).
 */
function refresh<T extends { truncated: string[] }>(
  part: string, slot: Slot<T>, env: PageEnv, now: Date, client: Client, source: PageSource, waitMs: number, clock: () => number, load: () => Promise<T>,
): Promise<{ data: T | null; error: SourceError }> {
  type Result = { data: T | null; error: SourceError };
  const ttlMs = Math.max(15, Number(env.CACHE_TTL_SECONDS) || 60) * 1000;
  const nowMs = now.getTime();

  // Vor dem Lesen und nach jedem Warten: Zwischenspeicher und Pause neu ansehen. Während des Wartens kann
  // eine andere Anfrage den Stand geliefert oder eine Pause ausgelöst haben.
  const settled = (): Result | undefined => {
    const current = slot.get();
    if (current && nowMs - current.at < ttlMs) return { data: current.data, error: NO_ERROR };
    // Die Pause gegen die Uhr von jetzt prüfen: Nach dem Warten kann sie schon wieder vorbei sein (wie currentRaw).
    const paused = source.pausedBy(clock());
    return paused ? { data: current?.data ?? null, error: paused } : undefined;
  };
  // Der Abruf scheitert nie (Fehler werden zu { data, error }): Wartende bekommen dasselbe wie der Auslöser.
  const job = async (): Promise<Result> => {
    try {
      const data = await load();
      slot.set({ data, at: nowMs });
      log('log', { message: 'airtable_refresh', part, ok: true, requests: client.requests, truncated: data.truncated });
      return { data, error: NO_ERROR };
    } catch (error) {
      const status = error instanceof AirtableError ? error.status : -1;
      const failure: SourceError = {
        code: status === 429 ? 'rate_limit' : status === 401 || status === 403 ? 'auth' : status === 0 ? 'unreachable' : 'error',
        status: Math.max(0, status),
      };
      // Die Sperre zählt ab der Antwort, nicht ab dem Beginn der Anfrage: Airtable sperrt ab dem 429 (#221).
      source.pause(clock() + (status === 429 ? BACKOFF_429_MS : BACKOFF_ERROR_MS), failure);
      log('error', {
        message: 'airtable_refresh', part, ok: false, status, requests: client.requests,
        error: error instanceof Error ? error.message : String(error),
      });
      return { data: slot.get()?.data ?? null, error: failure };
    }
  };
  return shareInflight(`page:${part}`, waitMs, job, settled);
}

/**
 * Beantwortet /api/jobgroups/open für die Übersicht: `{ ok, open, capped, at, stale }`. Liest nur, schreibt nichts.
 * Ein Fehler hier ändert an der Übersicht nichts; die Karte bleibt dann aus oder zeigt den letzten Stand (`stale`).
 * Anmeldung und Methode (nur GET, HEAD) hat index.ts davor geprüft.
 */
export async function handleOpenProposals(env: PageEnv, deps: PageDeps, source: PageSource): Promise<PageResult> {
  if (!env.AIRTABLE_TOKEN || !env.AIRTABLE_BASE_ID) return { status: 503, body: { ok: false, code: 'not_configured' } };
  const clock = (): number => (deps.now ?? (() => new Date()))().getTime();
  const nowMs = clock();
  const answer = (stale: boolean): PageResult | undefined =>
    (heldOpen ? { status: 200, body: { ok: true, open: heldOpen.count, capped: heldOpen.capped, at: new Date(heldOpen.at).toISOString(), stale } } : undefined);
  // Vor dem Lesen und nach jedem Warten neu ansehen: frischer Stand, eigene Sperre nach einem Fehler, Pause der Base.
  const settled = (): PageResult | undefined => {
    if (heldOpen && nowMs - heldOpen.at < OPEN_PROPOSALS_TTL_MS) return answer(false);
    if (nowMs < openRetryAt || source.pausedBy(clock())) return answer(true) ?? { status: 503, body: { ok: false, code: 'backoff' } };
    return undefined;
  };
  const job = async (): Promise<PageResult> => {
    const client = createClient({
      token: env.AIRTABLE_TOKEN, baseId: env.AIRTABLE_BASE_ID, apiUrl: env.AIRTABLE_API_URL,
      spacingMs: SPACING_MS, fetchImpl: deps.fetchImpl, sleep: deps.sleep,
    });
    try {
      const { count, capped } = await loadOpenProposals(client);
      heldOpen = { count, capped, at: nowMs };
      log('log', { message: 'airtable_refresh', part: 'open_proposals', ok: true, requests: client.requests, truncated: capped });
      return answer(false) as PageResult;
    } catch (error) {
      const status = error instanceof AirtableError ? error.status : -1;
      const code = status === 429 ? 'rate_limit' : status === 401 || status === 403 ? 'auth' : status === 0 ? 'unreachable' : 'error';
      // Auch nach einem Fehler höchstens alle 3 Stunden. Ein 429 sperrt die ganze Base: dann warten auch die Übersicht und die Seiten.
      openRetryAt = nowMs + OPEN_PROPOSALS_TTL_MS;
      // Die Sperre der Base zählt ab der Antwort (#221); die eigene Frist oben ab dem Beginn, sie ist drei Stunden lang.
      if (status === 429) source.pause(clock() + BACKOFF_429_MS, { code, status });
      log('error', {
        message: 'airtable_refresh', part: 'open_proposals', ok: false, status, requests: client.requests,
        error: error instanceof Error ? error.message : String(error),
      });
      return answer(true) ?? { status: 502, body: { ok: false, code } };
    }
  };
  return shareInflight('open-proposals', deps.inflightWaitMs ?? INFLIGHT_WAIT_MS, job, settled);
}

const scopeOf = (url: URL): Scope => {
  const requested = url.searchParams.get('scope');
  return requested === 'real' || requested === 'test' ? requested : 'all';
};
const sourceOf = (error: SourceError, hasData: boolean) => ({ ok: !error.code, stale: !!error.code && hasData, code: error.code, status: error.status });

export interface PageResult {
  status: number;
  body: unknown;
}

/**
 * Beantwortet /api/campaigns, /api/leads, /api/lead, /api/scraping, /api/alerts, /api/jobgroups, /api/calls und /api/transcript;
 * null bei jedem anderen Pfad.
 * Anmeldung und Methode (nur GET, HEAD) hat index.ts davor geprüft.
 */
export async function handlePage(pathname: string, request: Request, env: PageEnv, deps: PageDeps, viewer: string, source: PageSource, search?: string): Promise<PageResult | null> {
  const name = PAGES.get(pathname);
  if (!name) return null;
  if (!env.AIRTABLE_TOKEN || !env.AIRTABLE_BASE_ID) {
    return { status: 503, body: { source: { ok: false, stale: false, code: 'not_configured', status: 0 }, viewer } };
  }
  const url = new URL(request.url);
  const leadId = url.searchParams.get('id');
  if ((name === 'lead' || name === 'leadedit' || name === 'transcript' || name === 'evaluationcall' || name === 'campaign') && !isRecordId(leadId)) return { status: 400, body: { error: 'bad_request' } };
  if (name === 'transcript' && !mayReadTranscripts(env, viewer)) {
    log('log', { message: 'transcript_denied', viewer, call: leadId });
    return { status: 403, body: { error: 'transcript_forbidden' } };
  }
  const monthParam = url.searchParams.get('month');
  if ((name === 'evaluation' || name === 'evaluationdrill') && parseEvaluationMonth(monthParam, '2000-01') === null) return { status: 400, body: { error: 'bad_request' } };
  const drillQuery = name === 'evaluationdrill' ? parseEvaluationDrillQuery(url.searchParams) : null;
  if (name === 'evaluationdrill' && drillQuery === null) return { status: 400, body: { error: 'bad_request' } };

  const now = (deps.now ?? (() => new Date()))();
  if (name === 'settings') return settingsPage(url, env, deps, viewer, source, now);
  if (name === 'leadedit') return leadEditPage(leadId as string, env, deps, viewer, source);
  if (name === 'campaign') return campaignForm(leadId as string, env, deps, viewer, source, now);
  const base = await source.raw(now);
  const raw = base.raw;
  const failed = (error: SourceError): PageResult => ({ status: 502, body: { source: sourceOf(error, false), viewer } });
  if (!raw) return failed(base.error);

  const airtable = {
    base: `https://airtable.com/${env.AIRTABLE_BASE_ID}`,
    tables: {
      leads: TABLES.leads, errors: TABLES.errors, campaigns: TABLES.campaigns, runs: TABLES.runs, rules: TABLES.rules,
      proposals: TABLES.proposals, reports: TABLES.reports,
    },
  };
  const done = (body: object, error: SourceError): PageResult =>
    ({ status: 200, body: { ...body, viewer, source: sourceOf(base.error.code ? base.error : error, true), airtable } });

  const scope = scopeOf(url);
  if (name === 'leads') {
    if (search !== undefined) url.searchParams.set('q', search);
    const query = parseLeadsQuery(url.searchParams);
    const formula = search === undefined ? null : contactFormula(query.q);
    if (!formula) return done(buildLeads(raw, now, scope, query), NO_ERROR);
    const read = await readLeads(env, deps, source, (client) => findByContact(client, formula));
    return read.error ? failed(read.error) : done({ ...buildLeads(raw, now, scope, query, read.data.ids), incomplete: read.data.incomplete }, NO_ERROR);
  }
  // Erst prüfen, dann lesen: für einen Lead, der nicht im Grundstand steht oder nicht zum gewählten Filter
  // (Echtdaten, Testdaten) gehört, wird Airtable nicht gefragt.
  if (name === 'lead' && !raw.leads.some((l) => l.id === leadId && (scope === 'all' || l.test === (scope === 'test')))) {
    return { status: 404, body: { error: 'not_found' } };
  }

  // Eigener Client für die Zusatztabellen. Den Abstand zu allen anderen Airtable-Anfragen dieser Instanz
  // (auch zum Grundstand, der in derselben Anfrage gerade erst gelesen worden sein kann) hält der gemeinsame Takt.
  const client = createClient({
    token: env.AIRTABLE_TOKEN, baseId: env.AIRTABLE_BASE_ID, apiUrl: env.AIRTABLE_API_URL,
    spacingMs: SPACING_MS, fetchImpl: deps.fetchImpl, sleep: deps.sleep,
  });
  const waitMs = deps.inflightWaitMs ?? INFLIGHT_WAIT_MS;
  // Meldet der Grundstand einen Fehler, läuft dort schon eine Pause: dann auch hier nichts Neues lesen.
  const extraOf = async <T extends { truncated: string[] }>(part: string, slot: Slot<T>, load: () => Promise<T>): Promise<{ data: T | null; error: SourceError }> =>
    (base.error.code ? { data: slot.get()?.data ?? null, error: base.error } : refresh(part, slot, env, now, client, source, waitMs, () => (deps.now ?? (() => new Date()))().getTime(), load));

  if (name === 'scraping') {
    const extra = await extraOf('scraping', { get: () => held.scraping, set: (next) => { held.scraping = next; } }, () => loadScrapingExtra(client, now));
    return extra.data ? done(buildScraping(raw, extra.data, now, scope), extra.error) : failed(extra.error);
  }
  if (name === 'alerts') {
    const extra = await extraOf('alerts', { get: () => held.alerts, set: (next) => { held.alerts = next; } }, () => loadAlertsExtra(client, now));
    if (!extra.data) return failed(extra.error);
    const page = buildAlerts(raw, extra.data, now, scope);
    try {
      const watch = await loadWatchData(env.WATCH_STATE, now);
      const engineer = await engineerEntries(env, now); // #844: fehlt, solange der Ingenieur-Agent aus ist
      return done({ ...page, watch, ...(engineer && { engineer }) }, extra.error);
    } catch (error) {
      log('error', { message: 'watch_store_read', ok: false, error: error instanceof Error ? error.message : String(error) });
      return done({ ...page, watchError: 'watch_store' }, extra.error);
    }
  }
  if (name === 'evaluation' || name === 'evaluationdrill') {
    const fallbackMonth = localTime(formatter(raw.config.timezone || DEFAULT_TZ), now).date.slice(0, 7);
    const extra = await extraOf('evaluation', { get: () => held.evaluation, set: (next) => { held.evaluation = next; } }, () => loadEvaluationExtra(client, now));
    if (!extra.data) return failed(extra.error);
    // #841: Mit `search` ist es eine Frage; der Server bildet sie hier auf eine feste Auswahl ab, der Text geht nicht weiter.
    const agents = [...new Set(extra.data.calls.filter((call) => !call.test).map((call) => call.agent.trim()).filter(Boolean))];
    const selection = search === undefined ? null : parseEvaluationQuestion(search, { campaigns: raw.campaigns, agents }, fallbackMonth);
    if (selection && 'code' in selection) return { status: 422, body: { ok: false, code: selection.code } };
    const month = selection?.month ?? parseEvaluationMonth(monthParam, fallbackMonth) as string;
    if (name === 'evaluationdrill') {
      const drill = buildEvaluationDrill(raw, extra.data, month, drillQuery as NonNullable<typeof drillQuery>, now);
      // Kommt die Zahl aus dem Monatsspeicher, kann die Liste kürzer sein; ohne Hinweis widerspräche sie der Zahl (#841).
      // Ist der Speicher nicht lesbar, steht der Hinweis nur, wenn die Zahl von dort käme (live leer oder gekürzt); sonst zählt die Seite selbst live.
      const live = buildEvaluationMonthSnapshot(raw, extra.data, month, now);
      const saved = await loadEvaluationMonths(env.WATCH_STATE, [month]).catch((): Record<string, EvaluationMonthSnapshot> => ({ [month]: live }));
      return done(evaluationFromArchive(raw, extra.data, live, saved[month]) ? { ...drill, archived: true } : drill, extra.error);
    }
    const livePage = buildEvaluation(raw, extra.data, month, now, {}, selection);
    // Eine Frage (#841) braucht nur zwei Monate und schreibt den Speicher nicht fort.
    const months = [month, livePage.previousMonth, ...(selection ? [] : livePage.trend.map((entry) => entry.month))];
    // Monatsspeicher (#838): archivierte Monate, deren Live-Daten fehlen, als Vergleich heranziehen; danach
    // live gerechnete Monate fortschreiben (späte Zahlungen/Erstattungen berichtigen den gespeicherten Monat).
    let stored: Record<string, EvaluationMonthSnapshot> = {};
    let archiveReadable = true;
    try {
      stored = await loadEvaluationMonths(env.WATCH_STATE, months);
    } catch {
      // Eine Antwort (#841) würde sonst „keine Daten“ oder eine 0 behaupten, obwohl nur der Speicher nicht lesbar ist.
      if (selection) return { status: 503, body: { ok: false, code: 'source_unavailable' } };
      archiveReadable = false; // Lesefehler schon geloggt: Seite mit Live-Stand zeigen, Archiv nicht überschreiben.
    }
    const page = Object.keys(stored).length ? buildEvaluation(raw, extra.data, month, now, stored, selection) : livePage;
    // Nur frische, vollständige Daten schreiben: ein gekürzter, veralteter oder nicht lesbarer Stand darf den
    // Archivmonat nicht verkleinern.
    if (!selection && archiveReadable && !base.error.code && !extra.error.code) await syncEvaluationMonths(env.WATCH_STATE, raw, extra.data, months, now);
    return done(selection ? { ...page, selection, campaignName: raw.campaigns.find((c) => c.id === selection.campaign)?.name || selection.campaign } : { ...page, ask: askConfigured(env as unknown as AskEnv) }, extra.error);
  }
  if (name === 'evaluationcall') {
    const id = leadId as string;
    const extra = await extraOf('evaluation', { get: () => held.evaluation, set: (next) => { held.evaluation = next; } }, () => loadEvaluationExtra(client, now));
    if (!extra.data) return failed(extra.error);
    // Nur echte Anrufe aus demselben Bestand wie die Auswertung; Testdaten und unbekannte IDs 404 ohne Detailabfrage.
    if (!extra.data.calls.some((call) => call.id === id && !call.test)) return { status: 404, body: { error: 'not_found' } };
    const detail = await loadEvaluationCallDetail(client, id);
    if (!detail) return { status: 404, body: { error: 'not_found' } };
    const transcript = mayReadTranscripts(env, viewer)
      ? await readTranscript(env.TRANSCRIPTS, detail.call.callId) : { state: 'forbidden' as const, items: [], itemCount: 0 };
    // Wie beim Transkript: nur die Kennung und der Zustand ins Log, nie der Inhalt.
    log('log', { message: 'evaluation_call_read', viewer, call: id, transcript: transcript.state, hasSummary: detail.call.summary.trim() !== '' });
    return done(buildEvaluationCallDetail(raw, extra.data, detail, transcript, now), extra.error);
  }
  if (name === 'pricing') {
    let version = pricingVersion;
    let extra;
    for (;;) {
      const current = version;
      const slot = { get: () => held.pricing, set: (next: Held<PricingExtra>) => { if (current === pricingVersion) held.pricing = next; } };
      extra = await extraOf(`pricing:${current}`, slot, () => loadPricingExtra(client, now));
      if (current === pricingVersion) break;
      version = pricingVersion;
    }
    return extra.data ? done(buildPricingPage(raw, extra.data, now, scope), extra.error) : failed(extra.error);
  }
  if (name === 'texts') {
    let version = textsVersion;
    let extra;
    // Ein Schreibvorgang während eines Abrufs darf keinen älteren Stand in den Zwischenspeicher legen; nach dem
    // Schreiben wird so lange mit der neuen Version frisch geladen, bis kein Schreibvorgang mehr dazwischenkam.
    for (;;) {
      const current = version;
      const slot = { get: () => held.texts, set: (next: Held<TextsExtra>) => { if (current === textsVersion) held.texts = next; } };
      extra = await extraOf(`texts:${current}`, slot, () => loadTextsExtra(client, now));
      if (current === textsVersion) break;
      version = textsVersion;
    }
    return extra.data ? done(buildTextsPage(raw, extra.data, now, scope), extra.error) : failed(extra.error);
  }
  if (name === 'schedule') {
    let version = scheduleVersion;
    let extra;
    // Ein Schreibvorgang während eines Abrufs darf keinen älteren Stand in den Zwischenspeicher legen; nach dem
    // Schreiben wird so lange mit der neuen Version frisch geladen, bis kein Schreibvorgang mehr dazwischenkam.
    for (;;) {
      const current = version;
      const slot = { get: () => held.schedule, set: (next: Held<ScheduleExtra>) => { if (current === scheduleVersion) held.schedule = next; } };
      extra = await extraOf(`schedule:${current}`, slot, () => loadScheduleExtra(client, now));
      if (current === scheduleVersion) break;
      version = scheduleVersion;
    }
    return extra.data ? done(buildSchedule(raw, extra.data, now, scope), extra.error) : failed(extra.error);
  }
  if (name === 'jobgroups') {
    const extra = await extraOf('jobgroups', {
      get: () => held.jobgroups,
      set: (next) => {
        held.jobgroups = next;
        // Die Seite hat die Vorschläge gerade gelesen: Die Zahl für die Übersicht kommt ohne weitere Anfrage von hier.
        heldOpen = {
          count: next.data.proposals.filter((p) => p.status === 'vorgeschlagen').length,
          capped: next.data.truncated.includes('Suchbegriff-Vorschläge'),
          at: next.at,
        };
      },
    }, () => loadJobGroupsExtra(client, now));
    return extra.data ? done(buildJobGroups(raw, extra.data, now, scope), extra.error) : failed(extra.error);
  }
  // Kachel „Gesprächsqualität“ (#313) auf der Übersicht: eigene Abfrage der Anrufe mit Qualitätsfeldern.
  if (name === 'quality') {
    const extra = await extraOf('quality', { get: () => held.quality, set: (next) => { held.quality = next; } }, () => loadCallQualityExtra(client, now));
    return extra.data ? done(buildCallQuality(raw, extra.data, now, scope), extra.error) : failed(extra.error);
  }
  // Seite „Kampagnen“, Seite „Gespräche“, Historie eines Leads und ein Transkript teilen sich die Anrufe.
  const extra = await extraOf('campaigns', { get: () => held.campaigns, set: (next) => { held.campaigns = next; } }, () => loadCampaignExtra(client, now));
  if (!extra.data) return failed(extra.error);
  if (name === 'campaigns') return done({ ...buildCampaigns(raw, extra.data, now, scope), writable: !!env.AIRTABLE_WRITE_TOKEN }, extra.error);
  if (name === 'calls') return done(buildCalls(raw, extra.data, now, scope, !!env.TRANSCRIPTS), extra.error);
  if (name === 'transcript') {
    // Erst der Anruf aus dem eigenen Stand, dann die Ablage: Der Schlüssel entsteht aus Anrufe.Call-ID, nie aus der Anfrage.
    const found = findCall(raw, extra.data, leadId as string, scope);
    if (!found) return { status: 404, body: { error: 'not_found' } };
    const read = await readTranscript(env.TRANSCRIPTS, found.call.callId);
    // Wer welches Gespräch geöffnet hat, steht im Log des Workers; der Inhalt nie.
    log('log', { message: 'transcript_read', viewer, call: found.call.id, state: read.state, items: read.items.length });
    return done({ ...transcriptBase(raw, extra.data, now, scope), page: 'transcript', call: found.row, ...read }, extra.error);
  }
  const detail = buildLeadDetail(raw, extra.data, leadId as string, now, scope);
  return detail ? done(detail, extra.error) : { status: 404, body: { error: 'not_found' } };
}

/** Ein Lesevorgang der Seite „Leads“ (#832) ohne Zwischenspeicher; nach einem Fehler pausiert die ganze Base wie bei refresh(). */
async function readLeads<T>(env: PageEnv, deps: PageDeps, source: PageSource, load: (client: Client) => Promise<T>): Promise<{ data: T; error: null } | { data?: undefined; error: SourceError }> {
  const clock = (): number => (deps.now ?? (() => new Date()))().getTime();
  const paused = source.pausedBy(clock());
  if (paused) return { error: paused };
  try {
    return { data: await load(createClient({
      token: env.AIRTABLE_TOKEN, baseId: env.AIRTABLE_BASE_ID, apiUrl: env.AIRTABLE_API_URL, spacingMs: SPACING_MS, fetchImpl: deps.fetchImpl, sleep: deps.sleep,
    })), error: null };
  } catch (error) {
    const failure = readErrorCode(error);
    source.pause(clock() + (failure.status === 429 ? BACKOFF_429_MS : BACKOFF_ERROR_MS), failure);
    log('error', { message: 'airtable_refresh', part: 'leads_direct', ok: false, status: failure.status });
    return { error: failure };
  }
}

/** Bearbeitungsstand und Herkunft eines Leads (#832): immer frisch, höchstens drei Airtable-Anfragen. */
async function leadEditPage(id: string, env: PageEnv, deps: PageDeps, viewer: string, source: PageSource): Promise<PageResult> {
  const read = await readLeads(env, deps, source, (client) => loadLeadEdit(client, id));
  if (read.error) return { status: 502, body: { source: sourceOf(read.error, false), viewer } };
  return read.data ? { status: 200, body: read.data } : { status: 404, body: { error: 'not_found' } };
}

/**
 * Seite „Anrufzeiten und Leitungen“ (#846): eine einzige Airtable-Anfrage, ohne den Grundstand. Die Antwort enthält
 * keine anderen Config-Werte, auch nicht die Zeitzone, die andere Seiten mitliefern.
 */
async function settingsPage(url: URL, env: PageEnv, deps: PageDeps, viewer: string, source: PageSource, now: Date): Promise<PageResult> {
  const client = createClient({
    token: env.AIRTABLE_TOKEN, baseId: env.AIRTABLE_BASE_ID, apiUrl: env.AIRTABLE_API_URL,
    spacingMs: SPACING_MS, fetchImpl: deps.fetchImpl, sleep: deps.sleep,
  });
  for (;;) {
    const version = settingsVersion;
    const slot: Slot<SettingsExtra> = { get: () => held.settings, set: (next) => { if (version === settingsVersion) held.settings = next; } };
    const { data, error } = await refresh(
      `settings:${version}`, slot, env, now, client, source, deps.inflightWaitMs ?? INFLIGHT_WAIT_MS,
      () => (deps.now ?? (() => new Date()))().getTime(), () => loadSettingsExtra(client, now),
    );
    if (version !== settingsVersion) continue; // Inzwischen wurde geschrieben: frisch lesen.
    if (!data) return { status: 502, body: { source: sourceOf(error, false), viewer } };
    return {
      status: 200,
      body: {
        page: 'settings', scope: scopeOf(url), generatedAt: now.toISOString(), dataAt: data.fetchedAt, truncated: data.truncated,
        writable: !!env.AIRTABLE_WRITE_TOKEN, settings: data.settings, viewer, source: sourceOf(error, true),
      },
    };
  }
}

/** Formular einer Kampagne (#831): immer frisch, ohne Zwischenspeicher, weil der Stand als `seen` zurückkommt. */
async function campaignForm(id: string, env: PageEnv, deps: PageDeps, viewer: string, source: PageSource, now: Date): Promise<PageResult> {
  const client = createClient({
    token: env.AIRTABLE_TOKEN, baseId: env.AIRTABLE_BASE_ID, apiUrl: env.AIRTABLE_API_URL,
    spacingMs: SPACING_MS, fetchImpl: deps.fetchImpl, sleep: deps.sleep,
  });
  let read: Held<CampaignForm> | null = null;
  const { data, error } = await refresh(
    `campaign:${id}`, { get: () => read, set: (next) => { read = next; } }, env, now, client, source, deps.inflightWaitMs ?? INFLIGHT_WAIT_MS,
    () => (deps.now ?? (() => new Date()))().getTime(), () => loadCampaignForm(client, id),
  );
  if (!data) return { status: 502, body: { source: sourceOf(error, false), viewer } };
  return data.form ? { status: 200, body: { page: 'campaign', ...data.form, writable: !!env.AIRTABLE_WRITE_TOKEN, viewer } } : { status: 404, body: { error: 'not_found' } };
}
