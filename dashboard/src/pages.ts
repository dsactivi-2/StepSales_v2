// Auswertung für die Seiten Kampagnen, Leads, Scraping, Fehler und Alerts (#222).
// Reine Funktionen ohne Netz, wie summary.ts.
//
// Übernommene Regeln (nicht neu festgelegt):
// - "läuft heute": campaignRunsOn aus summary.ts, gleich dem Dispatcher (Node "Select calls", #212).
// - "Abgehoben" und die Quoten: callStats aus summary.ts, gleich der Übersicht.
// - offene Angebote, offene und bezahlte Beträge: wie in der Übersicht.
// - Tageslimit: der Dispatcher zählt alle Anrufe der Kampagne mit Start am heutigen Tag (Config.timezone).
// - Aktion gilt heute: Aktiv und Tag im Zeitraum, wie in dispatcher.ts und agent-tools.ts.
// - Alert steht aus: offen, error oder critical, ohne "Alert gesendet", wie in alert.ts.
// Annahme: Eine Zahlung zählt zu der Kampagne ihres Angebots (Zahlungen.Angebot → Angebote.Kampagne);
// Zahlungen hat kein eigenes Feld für die Kampagne.

import { isRecordId } from './airtable.ts';
import { buildBudget, callCosts, leadCosts, ratesOf } from './costs.ts';
import { transcriptKey } from './transcripts.ts';
import {
  byScope, callStats, campaignRunsOn, countBy, DEFAULT_TZ, formatter, LEAD_STATUS_ORDER, localTime, OFFER_OPEN, stuckAfter, time,
} from './summary.ts';
import type {
  AlertsExtra, AlertsPage, Appointment, CallRow, CallsPage, Campaign, CampaignCall, CampaignExtra, CampaignPhase, CampaignRow, CampaignsPage, ErrorRow, EvaluationAgentRow, EvaluationAppointment, EvaluationCall,
  EvaluationCallDetailPage, EvaluationCallRecord, EvaluationDirection, EvaluationDirectionSummary, EvaluationDrillMetric, EvaluationDrillPage, EvaluationDrillRow, EvaluationExtra, EvaluationFilter, EvaluationMoney, EvaluationMonthGroup, EvaluationMonthSnapshot, EvaluationPage,
  EvaluationPeriodSummary, FollowUp, JobGroupsExtra, JobGroupsPage, Lead,
  LeadDetail, LeadItem, LeadsPage, LeadsQuery, MoneyStats, Offer, PageBase, PageName, Payment, Proposal, ProposalRow, ProposalStatus, QualityCall,
  QualityPage, QualityRole, QualityRow, Raw, RunTotals, ScheduleExtra, SchedulePage, Scope, ScrapingExtra, ScrapingPage, SourceRun,
  TranscriptItem, TranscriptState,
} from './types.ts';

export const LEADS_LIMIT = 100;
export const RUNS_LIMIT = 50;
export const ALERT_ITEMS_LIMIT = 100;
export const RESOLVED_LIMIT = 50;
export const WORKFLOWS_LIMIT = 10;
export const PROPOSALS_LIMIT = 100;
export const PROPOSAL_HISTORY_LIMIT = 50;
export const QUERY_MAX_LENGTH = 80;
/** Höchstzahl der Zeilen auf der Seite „Gespräche“ (#483). */
export const CALLS_LIMIT = 200;
/** Wert des Kampagnen-Filters für Leads ohne Kampagne. */
export const NO_CAMPAIGN = 'none';
/** Name der Abfrage der Quell-Läufe für die Kosten (airtable.ts, COST_RUNS_LABEL; hier ohne Import, pages.ts bleibt netzfrei). */
export const COST_RUNS_LABEL = 'Quell-Läufe (Kosten)';
/** Name der Abfrage aller Anrufe in "truncated" (airtable.ts, loadCampaignExtra). */
export const CALLS_LABEL = 'Anrufe (Kampagnen)';

const sum = (values: number[]): number => Math.round(values.reduce((a, b) => a + b, 0) * 100) / 100;
/** Summe der vorhandenen Werte; null, wenn keiner vorhanden ist (fehlende Daten werden nie zu 0). */
const sumKnown = (values: (number | null)[]): number | null => {
  const known = values.filter((v): v is number => v !== null);
  return known.length ? sum(known) : null;
};
const older = (a: string, b: string): string => (Date.parse(b) < Date.parse(a) ? b : a);

function base(page: PageName, raw: Raw, now: Date, scope: Scope, extra?: { fetchedAt: string; truncated: string[] }): PageBase {
  return {
    page,
    scope,
    generatedAt: now.toISOString(),
    // Der ältere Stand zählt: die Seite ist nur so frisch wie ihr ältester Teil.
    dataAt: extra ? older(raw.fetchedAt, extra.fetchedAt) : raw.fetchedAt,
    timezone: raw.config.timezone || DEFAULT_TZ,
    truncated: [...raw.truncated, ...(extra?.truncated ?? [])],
  };
}

const today = (raw: Raw, now: Date): { fmt: Intl.DateTimeFormat; date: string } => {
  const fmt = formatter(raw.config.timezone || DEFAULT_TZ);
  return { fmt, date: localTime(fmt, now).date };
};

// ---- Kampagnen ----

/**
 * Zustand einer Kampagne für die Anzeige. "running" und "test_running" sind genau die Fälle, in denen
 * campaignRunsOn (Dispatcher-Regel) wahr ist; die übrigen Werte nennen den Grund, warum nicht gewählt wird.
 * Ob die Kampagne einen gültigen Leitfaden hat, prüft nur der Dispatcher.
 */
export function campaignPhase(c: Pick<Campaign, 'status' | 'start' | 'end' | 'legalBasis'>, day: string): CampaignPhase {
  if (campaignRunsOn(c, day, false)) return 'running';
  if (campaignRunsOn(c, day, true)) return 'test_running';
  if (c.status === 'Entwurf') return 'draft';
  if (c.status === 'Pausiert') return 'paused';
  if (c.status === 'Beendet') return 'finished';
  if (c.status !== 'Aktiv' && c.status !== 'Test') return 'unknown';
  if (!c.legalBasis) return 'no_legal_basis';
  if (!c.start) return 'no_start';
  if (c.start.slice(0, 10) > day) return 'not_started';
  return 'ended';
}

function moneyStats(offers: Offer[], payments: Payment[]): MoneyStats {
  const open = offers.filter((o) => OFFER_OPEN.has(o.status));
  const paid = payments.filter((p) => p.status === 'paid');
  const pending = payments.filter((p) => p.status === 'pending');
  return {
    missingAmounts: open.filter((o) => !o.hasPrice).length + paid.filter((p) => !p.hasReceived).length + pending.filter((p) => !p.hasExpected).length,
    offers: { total: offers.length, open: open.length, openValue: sum(open.map((o) => o.finalPrice)) },
    payments: {
      total: payments.length,
      paid: paid.length,
      paidAmount: sum(paid.map((p) => p.received)),
      pending: pending.length,
      pendingAmount: sum(pending.map((p) => p.expected)),
    },
  };
}

function group<T>(rows: T[], key: (row: T) => string | null): Map<string, T[]> {
  const map = new Map<string, T[]>();
  for (const row of rows) {
    const k = key(row) ?? '';
    const list = map.get(k);
    if (list) list.push(row);
    else map.set(k, [row]);
  }
  return map;
}

export function buildCampaigns(raw: Raw, extra: CampaignExtra, now: Date, scope: Scope): CampaignsPage {
  const nowMs = now.getTime();
  const { fmt, date: day } = today(raw, now);
  const stuckAfterMs = stuckAfter(raw.config);
  const known = new Set(raw.campaigns.map((c) => c.id));
  // Eine Verknüpfung auf eine unbekannte Kampagne zählt wie "ohne Kampagne": sonst fehlte der Datensatz in jeder Zeile.
  const campaignOf = (id: string | null): string => (id && known.has(id) ? id : '');

  const isToday = (start: string | null): boolean => {
    const ms = time(start);
    return Number.isFinite(ms) && localTime(fmt, new Date(ms)).date === day;
  };
  const leads = group(byScope(raw.leads, scope), (l) => campaignOf(l.campaign));
  const calls = group(byScope(extra.calls, scope), (c) => campaignOf(c.campaign));
  const callsAll = group(extra.calls, (c) => campaignOf(c.campaign));
  const offers = group(byScope(raw.offers, scope), (o) => campaignOf(o.campaign));
  // Der Filter gilt je Datensatz nach seinem eigenen Kennzeichen, wie in der Übersicht. Zu welcher Kampagne eine
  // Zahlung gehört, ist keine Frage des Filters: nachgeschlagen wird in allen Angeboten. Eine Echt-Zahlung zu
  // einem Test-Angebot zählt deshalb bei „Echtdaten“ zur Kampagne des Angebots, das Angebot selbst nicht.
  const offerCampaign = new Map(raw.offers.map((o) => [o.id, campaignOf(o.campaign)]));
  const payments = group(byScope(raw.payments, scope), (p) => (p.offer ? offerCampaign.get(p.offer) ?? '' : ''));
  const actions = group(extra.actions, (a) => campaignOf(a.campaign));
  // #233: Kosten je Anruf (Dauer × Preise aus Config) und je Lead (Quell-Läufe der Kampagne / ihre Leads).
  const rates = ratesOf(raw.config);
  const runs = group(byScope(extra.runs ?? [], scope), (r) => campaignOf(r.campaign));

  const numbers = (id: string) => {
    const own = calls.get(id) ?? [];
    const leadCount = (leads.get(id) ?? []).length;
    return {
      leads: leadCount,
      calls: callStats(own, nowMs, stuckAfterMs),
      callsToday: own.filter((c) => isToday(c.start)).length,
      ...moneyStats(offers.get(id) ?? [], payments.get(id) ?? []),
      // Quell-Läufe nicht lesbar: keine Lead-Kosten statt scheinbar keiner Läufe.
      costs: { calls: callCosts(own, rates), leads: leadCosts(extra.runs === null ? [] : runs.get(id) ?? [], leadCount) },
    };
  };

  const order = (c: Campaign): number => (c.priority === null ? Number.MAX_SAFE_INTEGER : c.priority);
  const campaigns: CampaignRow[] = [...raw.campaigns]
    // Wie bei der Zuordnung von Leads: kleinste Priorität zuerst, dann Kampagnen-ID.
    .sort((a, b) => order(a) - order(b) || a.key.localeCompare(b.key) || a.id.localeCompare(b.id))
    .map((c) => ({
      id: c.id,
      name: c.name,
      key: c.key,
      status: c.status,
      phase: campaignPhase(c, day),
      start: c.start,
      end: c.end,
      priority: c.priority,
      lineShare: c.lineShare,
      dailyLimit: c.dailyLimit,
      test: c.test,
      ...numbers(c.id),
      callsTodayAll: (callsAll.get(c.id) ?? []).filter((x) => isToday(x.start)).length,
      actions: (actions.get(c.id) ?? [])
        .map(({ campaign: _campaign, ...a }) => ({
          ...a,
          validToday: a.active && (!a.from || a.from.slice(0, 10) <= day) && (!a.to || a.to.slice(0, 10) >= day),
        }))
        .sort((a, b) => Number(b.validToday) - Number(a.validToday) || a.name.localeCompare(b.name)),
    }));

  const head = base('campaigns', raw, now, scope, extra);
  // Das Budget folgt nicht dem Filter: auch Testanrufe und Testläufe kosten Geld.
  const budget = buildBudget({
    config: raw.config, calls: extra.calls, runs: extra.runs, payments: raw.payments, now, timezone: head.timezone,
    partial: extra.truncated.includes(CALLS_LABEL) || extra.truncated.includes(COST_RUNS_LABEL) || raw.truncated.includes('Zahlungen'),
  });
  return { ...head, page: 'campaigns', today: day, campaigns, unassigned: numbers(''), budget, costRunsReadable: extra.runs !== null };
}

// ---- Leads ----

const toItem = (l: Lead): LeadItem => ({
  id: l.id, firma: l.firma, status: l.status, nextStep: l.nextStep, eligibility: l.eligibility, attempts: l.attempts,
  lastAttempt: l.lastAttempt, nextAttempt: l.nextAttempt, callbackAt: l.callbackAt, dialable: l.dialable, dnc: l.dnc,
  hasPhone: l.hasPhone, campaign: l.campaign, note: l.note, test: l.test,
});

/** Eingaben aus der Adresszeile: gekürzt und nur als Vergleichswert benutzt, nie in einer Airtable-Formel. */
export function parseLeadsQuery(params: URLSearchParams): LeadsQuery {
  const clean = (name: string): string => (params.get(name) ?? '').trim().slice(0, QUERY_MAX_LENGTH);
  return { q: clean('q'), status: clean('status'), campaign: clean('campaign') };
}

export function buildLeads(raw: Raw, now: Date, scope: Scope, query: LeadsQuery, found?: Set<string>): LeadsPage {
  const inScope = byScope(raw.leads, scope);
  const needle = query.q.toLocaleLowerCase('de');
  // Wie auf der Seite „Kampagnen“: eine Verknüpfung auf eine unbekannte Kampagne zählt als „ohne Kampagne“.
  const known = new Set(raw.campaigns.map((c) => c.id));
  const unassigned = (l: Lead): boolean => !l.campaign || !known.has(l.campaign);
  const matches = inScope
    .filter((l) => !query.status || l.status === query.status)
    .filter((l) => !query.campaign || (query.campaign === NO_CAMPAIGN ? unassigned(l) : l.campaign === query.campaign))
    // `found`: Treffer der Suche nach Nummer oder E-Mail (#832); sonst zählt der Firmenname.
    .filter((l) => (found ? found.has(l.id) : !needle || l.firma.toLocaleLowerCase('de').includes(needle) || l.id.toLocaleLowerCase('de') === needle))
    // Zuletzt bearbeitete zuerst, Leads ohne Versuch nach Name.
    .sort((a, b) => (time(b.lastAttempt) || 0) - (time(a.lastAttempt) || 0) || a.firma.localeCompare(b.firma, 'de') || a.id.localeCompare(b.id));

  return {
    ...base('leads', raw, now, scope),
    page: 'leads',
    query,
    total: inScope.length,
    matches: matches.length,
    limit: LEADS_LIMIT,
    items: matches.slice(0, LEADS_LIMIT).map(toItem),
    statuses: countBy(inScope, (l) => l.status, LEAD_STATUS_ORDER),
    campaigns: raw.campaigns.map((c) => ({ id: c.id, name: c.name || c.key || c.id })).sort((a, b) => a.name.localeCompare(b.name, 'de')),
  };
}

/**
 * Historie eines Leads: seine Anrufe aus dem Stand der Seite „Kampagnen“, dazu Angebote und Zahlungen.
 * Der Filter Alle, Echtdaten, Testdaten gilt wie überall: Gehört der Lead nicht zum gewählten Filter, gibt es
 * keine Historie (null, der Worker antwortet 404); Anrufe, Angebote und Zahlungen folgen ihrem eigenen Kennzeichen.
 */
export function buildLeadDetail(raw: Raw, extra: CampaignExtra, leadId: string, now: Date, scope: Scope): LeadDetail | null {
  const lead = byScope(raw.leads, scope).find((l) => l.id === leadId);
  if (!lead) return null;
  const names = new Map(raw.campaigns.map((c) => [c.id, c.name || c.key]));
  const nameOf = (id: string | null): string => (id ? names.get(id) ?? '' : '');
  return {
    ...base('lead', raw, now, scope, extra),
    page: 'lead',
    lead: toItem(lead),
    campaignName: nameOf(lead.campaign),
    calls: byScope(extra.calls, scope).filter((c) => c.lead === leadId)
      .sort((a, b) => (time(b.start) || 0) - (time(a.start) || 0))
      .map(({ campaign, lead: _lead, callId: _callId, ...c }) => ({ ...c, campaignName: nameOf(campaign) })),
    callsTruncated: extra.truncated.includes(CALLS_LABEL),
    offers: byScope(raw.offers, scope).filter((o) => o.lead === leadId)
      .map((o) => ({ id: o.id, status: o.status, finalPrice: o.hasPrice ? o.finalPrice : null, validUntil: o.validUntil, test: o.test })),
    payments: byScope(raw.payments, scope).filter((p) => p.lead === leadId)
      .map((p) => ({
        id: p.id, status: p.status, expected: p.hasExpected ? p.expected : null, received: p.hasReceived ? p.received : null, test: p.test,
      })),
  };
}

// ---- Gespräche (#483) ----

/** Zeile der Seite „Gespräche“ aus einem Anruf: Namen statt Record-IDs, die Call-ID selbst bleibt im Worker. */
function callRow(c: CampaignCall, campaignName: string, firma: string): CallRow {
  return {
    id: c.id, start: c.start, type: c.type, outcome: c.outcome, durationSec: c.durationSec, agent: c.agent,
    // Nur eine Call-ID, aus der ein Schlüssel entsteht, bekommt „Lesen“ (Graphify, PR #484).
    campaignName, firma, test: c.test, hasCallId: transcriptKey(c.callId) !== null,
  };
}

/** Sucht Namen der Kampagne und Firma des Leads zu einem Anruf im Grundstand. */
function callNames(raw: Raw): (c: CampaignCall) => { campaignName: string; firma: string } {
  const campaigns = new Map(raw.campaigns.map((c) => [c.id, c.name || c.key]));
  const leads = new Map(raw.leads.map((l) => [l.id, l.firma]));
  return (c) => ({ campaignName: c.campaign ? campaigns.get(c.campaign) ?? '' : '', firma: c.lead ? leads.get(c.lead) ?? '' : '' });
}

/** Seite „Gespräche“: die neuesten Anrufe im gewählten Filter, neueste zuerst. Liest nichts aus der Ablage. */
export function buildCalls(raw: Raw, extra: CampaignExtra, now: Date, scope: Scope, storeConfigured: boolean): CallsPage {
  const names = callNames(raw);
  // Kopie: byScope gibt bei „Alle“ die Liste aus dem Zwischenspeicher selbst zurück.
  const calls = [...byScope(extra.calls, scope)].sort((a, b) => (time(b.start) || 0) - (time(a.start) || 0));
  return {
    ...base('calls', raw, now, scope, extra),
    page: 'calls',
    total: calls.length,
    calls: calls.slice(0, CALLS_LIMIT).map((c) => { const n = names(c); return callRow(c, n.campaignName, n.firma); }),
    callsTruncated: extra.truncated.includes(CALLS_LABEL),
    storeConfigured,
  };
}

/** Der Anruf zu einer Record-ID im gewählten Filter, mit seiner Zeile für die Anzeige; null, wenn er dort nicht steht. */
export function findCall(raw: Raw, extra: CampaignExtra, callRecordId: string, scope: Scope): { call: CampaignCall; row: CallRow } | null {
  const call = byScope(extra.calls, scope).find((c) => c.id === callRecordId);
  if (!call) return null;
  const n = callNames(raw)(call);
  return { call, row: callRow(call, n.campaignName, n.firma) };
}

/** Kopf der Antwort für ein Transkript; Zustand und Einträge setzt page-routes.ts. */
export function transcriptBase(raw: Raw, extra: CampaignExtra, now: Date, scope: Scope): PageBase {
  return base('transcript', raw, now, scope, extra);
}

// ---- Scraping ----

function runTotals(runs: SourceRun[]): RunTotals {
  return {
    runs: runs.length,
    failed: runs.filter((r) => r.status === 'failed').length,
    read: sumKnown(runs.map((r) => r.read)),
    valid: sumKnown(runs.map((r) => r.valid)),
    costUsd: sumKnown(runs.map((r) => r.costUsd)),
    creditsUsed: sumKnown(runs.map((r) => r.creditsUsed)),
  };
}

export function buildScraping(raw: Raw, extra: ScrapingExtra, now: Date, scope: Scope): ScrapingPage {
  const { fmt, date: day } = today(raw, now);
  const month = day.slice(0, 7);
  const names = new Map(raw.campaigns.map((c) => [c.id, c.name || c.key]));
  const nameOf = (id: string | null): string => (id ? names.get(id) ?? '' : '');
  const runs = [...byScope(extra.runs, scope)].sort((a, b) => (time(b.started) || 0) - (time(a.started) || 0));
  const inMonth = runs.filter((r) => {
    const ms = time(r.started);
    return Number.isFinite(ms) && localTime(fmt, new Date(ms)).date.startsWith(month);
  });
  const bySource = [...group(runs, (r) => r.source || '')]
    .map(([source, list]) => ({ source, ...runTotals(list) }))
    .sort((a, b) => b.runs - a.runs || a.source.localeCompare(b.source));

  return {
    ...base('scraping', raw, now, scope, extra),
    page: 'scraping',
    month,
    totals: { month: runTotals(inMonth), loaded: runTotals(runs) },
    bySource,
    runCount: runs.length,
    runs: runs.slice(0, RUNS_LIMIT).map(({ campaign, ...r }) => ({ ...r, campaignName: nameOf(campaign) })),
    rules: [...extra.rules]
      .sort((a, b) => a.name.localeCompare(b.name, 'de'))
      .map(({ campaign, ...r }) => ({ ...r, campaignName: nameOf(campaign) })),
  };
}

// ---- Termine und Follow-ups (#833) ----

const timeValue = (value: string | null): number => (value ? Date.parse(value) || Number.POSITIVE_INFINITY : Number.POSITIVE_INFINITY);

export function buildSchedule(raw: Raw, extra: ScheduleExtra, now: Date, scope: Scope): SchedulePage {
  const leads = new Map(raw.leads.map((lead) => [lead.id, lead]));
  const leadInfo = (id: string | null) => {
    const lead = id ? leads.get(id) : undefined;
    return {
      leadName: lead ? lead.firma || id || '' : id ?? '',
      leadDnc: !!lead?.dnc || lead?.status === 'dnc',
      leadStatus: lead?.status ?? '',
    };
  };
  const appointments = byScope(extra.appointments, scope)
    .map((item: Appointment) => ({ ...item, ...leadInfo(item.lead) }))
    .sort((a, b) => timeValue(a.start) - timeValue(b.start));
  const followups = byScope(extra.followups, scope)
    .map((item: FollowUp) => ({ ...item, ...leadInfo(item.lead) }))
    .sort((a, b) => timeValue(a.scheduledAt) - timeValue(b.scheduledAt));
  return {
    ...base('schedule', raw, now, scope, extra),
    page: 'schedule',
    appointments,
    followups,
    leads: raw.leads.map((lead) => ({ id: lead.id, firma: lead.firma || lead.id, dnc: lead.dnc || lead.status === 'dnc' })),
  };
}

// ---- Fehler und Alerts ----

const withoutTest = ({ test: _test, ...rest }: ErrorRow): Omit<ErrorRow, 'test'> => rest;
const newestFirst = (rows: ErrorRow[]): ErrorRow[] => [...rows].sort((a, b) => (time(b.time) || 0) - (time(a.time) || 0));

export function buildAlerts(raw: Raw, extra: AlertsExtra, now: Date, scope: Scope): AlertsPage {
  const errors = newestFirst(byScope(raw.errors, scope));
  const resolved = newestFirst(byScope(extra.resolved, scope));
  // Nur die vier eigenen Schlüssel zählen ("toString" in open wäre sonst wahr). Ein Eintrag mit leerer oder
  // unbekannter Stufe verschwindet nicht: Er zählt unter "other", steht in openCount und in der Liste.
  const open = { critical: 0, error: 0, warn: 0, info: 0, other: 0 };
  for (const e of errors) open[Object.hasOwn(open, e.level) && e.level !== 'other' ? (e.level as keyof typeof open) : 'other'] += 1;
  const workflows = countBy(errors, (e) => e.workflow, []);
  const byCount = (rows: { status: string; count: number }[]) => rows.sort((a, b) => b.count - a.count || a.status.localeCompare(b.status));

  return {
    ...base('alerts', raw, now, scope, extra),
    page: 'alerts',
    open,
    alertPending: errors.filter((e) => (e.level === 'error' || e.level === 'critical') && !e.alertSent).length,
    alertSent: errors.filter((e) => e.alertSent).length,
    bySource: byCount(countBy(errors, (e) => e.source, [])),
    byWorkflow: byCount(workflows).slice(0, WORKFLOWS_LIMIT),
    workflowCount: workflows.length,
    openCount: errors.length,
    items: errors.slice(0, ALERT_ITEMS_LIMIT).map(withoutTest),
    resolvedCount: resolved.length,
    resolved: resolved.slice(0, RESOLVED_LIMIT).map(withoutTest),
  };
}

// ---- Gesprächsqualität (#313): Kachel der Übersicht, getrennt nach Rolle ----

const QUALITY_ROLES: QualityRole[] = ['outbound', 'inbound'];
const addDays = (date: string, days: number): string => {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
};
const medianOf = (values: number[]): number | null => {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : Math.round((sorted[mid - 1] + sorted[mid]) / 2);
};
const qualityRole = (c: QualityCall): QualityRole => (c.agent === 'stepsales-inbound' || c.type === 'inbound' ? 'inbound' : 'outbound');

/**
 * Kachel „Gesprächsqualität“ (#313): letzte 7 Kalendertage (Config.timezone), getrennt nach ausgehend und
 * eingehend. Fehlende Felder (alte Anrufe oder noch nicht geschriebene Werte) sind null und nie 0; der Median
 * wird aus den Anruf-Medianen gebildet, das Maximum ist das größte Anruf-Maximum, die Messwerte werden summiert.
 * Die Session-ID verlässt die Antwort nicht.
 */
export function buildCallQuality(raw: Raw, extra: { fetchedAt: string; calls: QualityCall[]; truncated: string[]; readable?: boolean }, now: Date, scope: Scope): QualityPage {
  const { fmt, date: day } = today(raw, now);
  const from = addDays(day, -6);
  const calls = byScope(extra.calls, scope).filter((c) => {
    const ms = time(c.start);
    if (!Number.isFinite(ms)) return false;
    const local = localTime(fmt, new Date(ms)).date;
    return local >= from && local <= day;
  });
  const rows: QualityRow[] = QUALITY_ROLES.map((role) => {
    const list = calls.filter((c) => qualityRole(c) === role);
    const data = list.filter((c) =>
      c.hasSessionId
      || [c.responseMedianMs, c.responseMaxMs, c.responseMeasurements, c.assistantMessages, c.overlaps, c.toolErrors, c.toolFailures].some((v) => v !== null));
    const medians = data.map((c) => c.responseMedianMs).filter((v): v is number => v !== null);
    const maxes = data.map((c) => c.responseMaxMs).filter((v): v is number => v !== null);
    const total = (pick: (c: QualityCall) => number | null): number => data.reduce((sum, c) => sum + (pick(c) ?? 0), 0);
    return {
      role,
      calls: list.length,
      callsWithData: data.length,
      responseMedianMs: medianOf(medians),
      responseMaxMs: maxes.length ? Math.max(...maxes) : null,
      measurements: total((c) => c.responseMeasurements),
      assistantMessages: total((c) => c.assistantMessages),
      overlaps: total((c) => c.overlaps),
      toolErrors: total((c) => c.toolErrors),
      toolFailures: total((c) => c.toolFailures),
    };
  });
  return { ...base('quality', raw, now, scope, extra), page: 'quality', today: day, windowFrom: from, readable: extra.readable !== false, rows };
}

// ---- Seite Auswertung (#834): bezahlte Abschlüsse und Agentenvergleich ----

/** Ab so vielen Anrufen je Agent und Richtung gibt es eine Rangliste (Annahme, dokumentiert im README). */
export const EVALUATION_MIN_CALLS = 30;
/** Ein Anrufmonat gilt als „noch offen“, solange er läuft oder sein Ende weniger als 30 Tage her ist (Annahme). */
export const EVALUATION_OPEN_DAYS = 30;
/** Zahl der Anrufmonate im Verlauf, neueste zuerst. */
export const EVALUATION_TREND_MONTHS = 6;

const MONTH_KEY = /^\d{4}-(0[1-9]|1[0-2])$/;

/** `JJJJ-MM` plus/minus Monate. */
function shiftMonth(month: string, delta: number): string {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1 + delta, 1)).toISOString().slice(0, 7);
}

/** Letzter Kalendertag eines Monats als `JJJJ-MM-TT`. */
function monthEnd(month: string): string {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
}

const roundMoney = (value: number): number => Math.round(value * 100) / 100;

/** Kalendertage von `from` nach `to` (beide `JJJJ-MM-TT`). */
function daysAfter(from: string, to: string): number {
  const [ay, am, ad] = from.split('-').map(Number);
  const [by, bm, bd] = to.split('-').map(Number);
  return Math.round((Date.UTC(by, bm - 1, bd) - Date.UTC(ay, am - 1, ad)) / 86_400_000);
}

/** Monat eines Zeitstempels in Config.timezone; null, wenn das Feld leer oder kein Datum ist. */
function monthOf(value: string | null, fmt: Intl.DateTimeFormat): string | null {
  const ms = time(value);
  return Number.isFinite(ms) ? localTime(fmt, new Date(ms)).date.slice(0, 7) : null;
}

/** Wie die Qualitätskachel (#313): eingehend an Agent stepsales-inbound oder Typ inbound, sonst ausgehend. */
const callDirection = (c: Pick<EvaluationCall, 'agent' | 'type'>): EvaluationDirection =>
  (c.agent === 'stepsales-inbound' || c.type === 'inbound' ? 'inbound' : 'outbound');

/**
 * Eingabe `month` aus der Adresse: leer = Vorgabemonat, sonst streng `JJJJ-MM`; ungültig = null (400).
 * Es wird nie eine Airtable-Formel aus der Eingabe gebaut.
 */
export function parseEvaluationMonth(value: string | null, fallback: string): string | null {
  const raw = (value ?? '').trim();
  if (!raw) return fallback;
  return MONTH_KEY.test(raw) ? raw : null;
}

const emptyMoney = (): EvaluationMoney => ({ count: 0, amount: 0, missing: 0 });

function addPayment(target: EvaluationMoney, payment: Payment): void {
  target.count += 1;
  if (payment.hasReceived) target.amount = roundMoney(target.amount + payment.received);
  else target.missing += 1;
}

interface PaymentChain {
  payment: Payment;
  paidMonth: string | null;
  chain: { call: EvaluationCall; callMonth: string | null; agent: string; direction: EvaluationDirection } | null;
}

interface EvaluationContext {
  fmt: Intl.DateTimeFormat;
  today: string;
  currentMonth: string;
  payments: PaymentChain[];
  calls: { call: EvaluationCall; month: string | null; direction: EvaluationDirection }[];
}

function evaluationContext(raw: Raw, extra: EvaluationExtra, now: Date): EvaluationContext {
  const fmt = formatter(raw.config.timezone || DEFAULT_TZ);
  const today = localTime(fmt, now).date;
  // Testdaten bleiben draußen: Zahlungen, Angebote und Anrufe mit Testdaten werden vor der Zuordnung entfernt.
  // Eine Zahlung, deren Angebot oder Anruf fehlt, gelöscht ist oder Testdaten trägt, bleibt ohne Zuordnung.
  const calls = extra.calls.filter((c) => !c.test);
  const callById = new Map(calls.map((c) => [c.id, c]));
  const offers = new Map(raw.offers.filter((o) => !o.test).map((o) => [o.id, o]));
  const payments = raw.payments.filter((p) => !p.test);
  const paymentChains: PaymentChain[] = payments.map((payment) => {
    const offer = payment.offer ? offers.get(payment.offer) : undefined;
    const call = offer?.call ? callById.get(offer.call) : undefined;
    const agent = call ? call.agent.trim() : '';
    return {
      payment,
      paidMonth: monthOf(payment.paidAt, fmt),
      chain: call && agent
        ? { call, callMonth: monthOf(call.start, fmt), agent, direction: callDirection(call) }
        : null,
    };
  });
  return {
    fmt,
    today,
    currentMonth: today.slice(0, 7),
    payments: paymentChains,
    calls: calls.map((call) => ({ call, month: monthOf(call.start, fmt), direction: callDirection(call) })),
  };
}

const isOpenMonth = (month: string, today: string): boolean => {
  const end = monthEnd(month);
  return today <= end || daysAfter(end, today) < EVALUATION_OPEN_DAYS;
};

const moneySum = (items: EvaluationMoney[]): EvaluationMoney => {
  const out = emptyMoney();
  for (const item of items) {
    out.count += item.count;
    out.amount = roundMoney(out.amount + item.amount);
    out.missing += item.missing;
  }
  return out;
};

/**
 * Monatsspeicher (#838): Summen eines Monats je Agent, Richtung und Kampagne. Enthält absichtlich nur Zahlen,
 * System-/Agentnamen, Richtung und Kampagnen-ID – keine Personendaten, keine Anruf-, Lead- oder Zahlungskennungen.
 * Es gelten dieselben Regeln wie in `buildEvaluation` (Testdaten draußen, Status paid, Anrufmonat für closed).
 */
function snapshotFromContext(ctx: EvaluationContext, month: string): EvaluationMonthSnapshot {
  const map = new Map<string, EvaluationMonthGroup>();
  const group = (agent: string, direction: EvaluationDirection, campaign: string): EvaluationMonthGroup => {
    const key = `${direction}\u0000${agent}\u0000${campaign}`;
    let item = map.get(key);
    if (!item) {
      item = { agent, direction, campaign, calls: 0, closed: 0, paid: emptyMoney(), refunded: emptyMoney(), mismatch: emptyMoney() };
      map.set(key, item);
    }
    return item;
  };
  for (const entry of ctx.calls) {
    if (entry.month !== month) continue;
    group(entry.call.agent.trim(), entry.direction, entry.call.campaign ?? '').calls += 1;
  }
  const unassigned = { paid: emptyMoney(), refunded: emptyMoney(), mismatch: emptyMoney() };
  for (const { payment, paidMonth, chain } of ctx.payments) {
    if (payment.status === 'paid') {
      if (chain && chain.callMonth === month) group(chain.agent, chain.direction, chain.call.campaign ?? '').closed += 1;
      if (paidMonth === month) {
        if (chain) addPayment(group(chain.agent, chain.direction, chain.call.campaign ?? '').paid, payment);
        else addPayment(unassigned.paid, payment);
      }
    } else if (payment.status === 'refunded' && paidMonth === month) {
      if (chain) addPayment(group(chain.agent, chain.direction, chain.call.campaign ?? '').refunded, payment);
      else addPayment(unassigned.refunded, payment);
    } else if (payment.status === 'amount_mismatch' && paidMonth === month) {
      if (chain) addPayment(group(chain.agent, chain.direction, chain.call.campaign ?? '').mismatch, payment);
      else addPayment(unassigned.mismatch, payment);
    }
  }
  return {
    month,
    groups: [...map.values()].sort((a, b) => a.direction.localeCompare(b.direction) || a.agent.localeCompare(b.agent) || a.campaign.localeCompare(b.campaign)),
    unassigned,
  };
}

/**
 * Monatsspeicher (#838): Summen eines Monats je Agent, Richtung und Kampagne. Enthält absichtlich nur Zahlen,
 * System-/Agentnamen, Richtung und Kampagnen-ID – keine Personendaten, keine Anruf-, Lead- oder Zahlungskennungen.
 * Es gelten dieselben Regeln wie in `buildEvaluation` (Testdaten draußen, Status paid, Anrufmonat für closed).
 */
export function buildEvaluationMonthSnapshot(raw: Raw, extra: EvaluationExtra, month: string, now: Date): EvaluationMonthSnapshot {
  return snapshotFromContext(evaluationContext(raw, extra, now), month);
}

/** Mehrere Monatssummen mit einem gemeinsamen Kontext (eine Kette je Zahlung, nicht je Monat). */
function snapshotsFromContext(ctx: EvaluationContext, months: string[]): Record<string, EvaluationMonthSnapshot> {
  const out: Record<string, EvaluationMonthSnapshot> = {};
  for (const month of [...new Set(months)]) out[month] = snapshotFromContext(ctx, month);
  return out;
}

export function buildEvaluationMonthSnapshots(raw: Raw, extra: EvaluationExtra, months: string[], now: Date): Record<string, EvaluationMonthSnapshot> {
  return snapshotsFromContext(evaluationContext(raw, extra, now), months);
}

const moneyHas = (money: EvaluationMoney): boolean => money.count !== 0 || money.amount !== 0 || money.missing !== 0;
export const evaluationSnapshotHasActivity = (snapshot: EvaluationMonthSnapshot): boolean =>
  snapshot.groups.some((g) => g.calls > 0 || g.closed > 0 || moneyHas(g.paid) || moneyHas(g.refunded) || moneyHas(g.mismatch))
  || moneyHas(snapshot.unassigned.paid) || moneyHas(snapshot.unassigned.refunded) || moneyHas(snapshot.unassigned.mismatch);

/**
 * Gilt für diesen Monat der gespeicherte Stand? Ja, wenn live nichts mehr da ist (Daten gelöscht) oder die Live-Daten
 * (Anrufe, Angebote oder Zahlungen) gekürzt und damit unvollständig sind.
 */
export const evaluationFromArchive = (raw: Raw, extra: EvaluationExtra, live: EvaluationMonthSnapshot, stored: EvaluationMonthSnapshot | undefined): stored is EvaluationMonthSnapshot =>
  stored !== undefined && (extra.truncated.length > 0 || raw.truncated.some((label) => label === 'Angebote' || label === 'Zahlungen') || !evaluationSnapshotHasActivity(live));

/** Nur eine Richtung, ein Agent oder eine Kampagne (#841). Zahlungen ohne Anruf gehören zu keiner Auswahl. */
function narrowSnapshot(snapshot: EvaluationMonthSnapshot, filter: EvaluationFilter | null): EvaluationMonthSnapshot {
  if (!filter || (!filter.direction && !filter.agent && !filter.campaign)) return snapshot;
  return {
    ...snapshot,
    groups: snapshot.groups.filter((g) => (!filter.direction || g.direction === filter.direction) && (!filter.agent || g.agent === filter.agent) && (!filter.campaign || g.campaign === filter.campaign)),
    unassigned: { paid: emptyMoney(), refunded: emptyMoney(), mismatch: emptyMoney() },
  };
}

const emptyDirection = (): EvaluationDirectionSummary => ({ calls: 0, closed: 0, quota: null, paid: emptyMoney() });

function summaryFromSnapshot(snapshot: EvaluationMonthSnapshot, month: string, today: string): EvaluationPeriodSummary {
  const byDirection: Record<EvaluationDirection, EvaluationDirectionSummary> = { outbound: emptyDirection(), inbound: emptyDirection() };
  let calls = 0;
  let closed = 0;
  for (const group of snapshot.groups) {
    const direction = byDirection[group.direction];
    direction.calls += group.calls;
    direction.closed += group.closed;
    calls += group.calls;
    closed += group.closed;
    direction.paid = moneySum([direction.paid, group.paid]);
  }
  for (const direction of ['outbound', 'inbound'] as const) {
    byDirection[direction].quota = byDirection[direction].calls ? byDirection[direction].closed / byDirection[direction].calls : null;
  }
  const assigned = moneySum(snapshot.groups.map((g) => g.paid));
  const unassigned = { ...snapshot.unassigned.paid };
  return {
    paid: moneySum([assigned, unassigned]),
    assigned,
    unassigned,
    refunded: moneySum([...snapshot.groups.map((g) => g.refunded), snapshot.unassigned.refunded]),
    mismatch: moneySum([...snapshot.groups.map((g) => g.mismatch), snapshot.unassigned.mismatch]),
    calls,
    closed,
    quota: calls ? closed / calls : null,
    open: isOpenMonth(month, today),
    byDirection,
  };
}

interface AgentBucket {
  agent: string;
  direction: EvaluationDirection;
  calls: number;
  closed: number;
  paid: EvaluationMoney;
}

function bucketsFromSnapshot(snapshot: EvaluationMonthSnapshot): Map<string, AgentBucket> {
  const buckets = new Map<string, AgentBucket>();
  for (const group of snapshot.groups) {
    if (!group.agent) continue; // Anruf ohne Agent zählt zur Gesamtzahl, hat aber keine Agentenzeile
    const key = `${group.direction}:${group.agent}`;
    let bucket = buckets.get(key);
    if (!bucket) {
      bucket = { agent: group.agent, direction: group.direction, calls: 0, closed: 0, paid: emptyMoney() };
      buckets.set(key, bucket);
    }
    bucket.calls += group.calls;
    bucket.closed += group.closed;
    bucket.paid = moneySum([bucket.paid, group.paid]);
  }
  return buckets;
}

const metric = (bucket: AgentBucket | undefined): { calls: number; closed: number; quota: number | null; paid: EvaluationMoney } => {
  const calls = bucket?.calls ?? 0;
  return {
    calls,
    closed: bucket?.closed ?? 0,
    quota: calls ? (bucket?.closed ?? 0) / calls : null,
    paid: bucket ? { ...bucket.paid } : emptyMoney(),
  };
};

/**
 * Seite „Auswertung“ (#834): bezahlte Abschlüsse je Monat und Agent, Vergleich zum Vormonat, Abschlussquote nach
 * Anrufmonat. Die Zuordnung folgt Zahlung → Angebot → Anruf → Agent; fehlt ein Glied, steht die Zahlung sichtbar
 * unter „Ohne Zuordnung“ und wird nie über Lead oder andere Felder geraten. Nur Status `paid` zählt als bezahlt;
 * `refunded` und `amount_mismatch` stehen getrennt und werden nicht gegengerechnet. Testdaten bleiben draußen;
 * der Filter Alle/Echtdaten/Testdaten ändert die Seite nicht.
 *
 * `stored` (#838): gespeicherte Monatssummen je Monat. Hat ein Monat live keine Aktivität mehr (Daten gelöscht),
 * gilt der gespeicherte Stand; sonst wird der Monat live gerechnet und berichtigt damit auch späte Zahlungen und
 * Erstattungen.
 */
export function buildEvaluation(
  raw: Raw, extra: EvaluationExtra, month: string, now: Date, stored: Record<string, EvaluationMonthSnapshot> = {}, filter: EvaluationFilter | null = null,
): EvaluationPage {
  const ctx = evaluationContext(raw, extra, now);
  const previousMonth = shiftMonth(month, -1);
  const trendMonths = Array.from({ length: EVALUATION_TREND_MONTHS }, (_, index) => shiftMonth(ctx.currentMonth, -index));
  // Denselben Kontext für alle Monate nutzen (nicht je Monat alle Zahlungen und Anrufe neu scannen).
  const liveSnapshots = snapshotsFromContext(ctx, [month, previousMonth, ...trendMonths]);
  const snapshotOf = (m: string): EvaluationMonthSnapshot => {
    const archived = stored[m];
    return evaluationFromArchive(raw, extra, liveSnapshots[m], archived) ? archived : liveSnapshots[m];
  };
  const summary = (m: string): EvaluationPeriodSummary => summaryFromSnapshot(narrowSnapshot(snapshotOf(m), filter), m, ctx.today);
  const current = summary(month);
  const previous = summary(previousMonth);
  const currentBuckets = bucketsFromSnapshot(narrowSnapshot(snapshotOf(month), filter));
  const previousBuckets = bucketsFromSnapshot(narrowSnapshot(snapshotOf(previousMonth), filter));
  const keys = new Set([...currentBuckets.keys(), ...previousBuckets.keys()]);

  const rows: EvaluationAgentRow[] = [...keys].map((key) => {
    const cur = currentBuckets.get(key);
    const prev = previousBuckets.get(key);
    const head = (cur ?? prev) as AgentBucket;
    const nowMetrics = metric(cur);
    return {
      agent: head.agent,
      direction: head.direction,
      calls: nowMetrics.calls,
      closed: nowMetrics.closed,
      quota: nowMetrics.quota,
      paid: nowMetrics.paid,
      previous: metric(prev),
      rank: null,
    };
  });

  const canRank: Record<EvaluationDirection, boolean> = { outbound: false, inbound: false };
  for (const direction of ['outbound', 'inbound'] as const) {
    const inDirection = rows.filter((r) => r.direction === direction && r.calls > 0);
    // Keine Rangliste bei noch offenem Monat, weniger als zwei Agenten oder zu wenigen Anrufen je Agent.
    canRank[direction] = !current.open && inDirection.length >= 2 && inDirection.every((r) => r.calls >= EVALUATION_MIN_CALLS);
    if (canRank[direction]) {
      [...inDirection]
        .sort((a, b) => b.paid.count - a.paid.count || b.paid.amount - a.paid.amount || b.closed - a.closed || a.agent.localeCompare(b.agent, 'de'))
        .forEach((row, index) => { row.rank = index + 1; });
    }
  }
  const compare = (a: EvaluationAgentRow, b: EvaluationAgentRow): number => {
    if (a.rank !== null && b.rank !== null) return a.rank - b.rank;
    if (a.rank !== null) return -1;
    if (b.rank !== null) return 1;
    return b.paid.count - a.paid.count || b.paid.amount - a.paid.amount || b.closed - a.closed || a.agent.localeCompare(b.agent, 'de');
  };
  const agents = ['outbound', 'inbound'].flatMap((direction) =>
    rows.filter((r) => r.direction === direction).sort(compare));

  const undated = { paid: 0, refunded: 0, mismatch: 0 };
  for (const { payment, paidMonth } of ctx.payments) {
    if (paidMonth) continue;
    if (payment.status === 'paid') undated.paid += 1;
    else if (payment.status === 'refunded') undated.refunded += 1;
    else if (payment.status === 'amount_mismatch') undated.mismatch += 1;
  }

  const trend = trendMonths.map((m) => {
    const s = summary(m);
    return {
      month: m,
      open: s.open,
      outbound: { calls: s.byDirection.outbound.calls, closed: s.byDirection.outbound.closed, quota: s.byDirection.outbound.quota },
      inbound: { calls: s.byDirection.inbound.calls, closed: s.byDirection.inbound.closed, quota: s.byDirection.inbound.quota },
    };
  });

  return {
    ...base('evaluation', raw, now, 'real', extra),
    page: 'evaluation',
    month,
    previousMonth,
    today: ctx.today,
    current,
    previous,
    agents,
    canRank,
    minCalls: EVALUATION_MIN_CALLS,
    openDays: EVALUATION_OPEN_DAYS,
    undated,
    trend,
  };
}

// ---- Seite Auswertung: Anrufdetails und Ursachen (#837) ----

export const EVALUATION_DRILL_METRICS: readonly EvaluationDrillMetric[] = ['calls', 'paid', 'closed', 'unassigned', 'refunded', 'mismatch'];

/** Eingaben der Anrufliste hinter einer Zahl; `null` = ungültig (400). Keine Eingabe wird zu einer Airtable-Formel. */
export function parseEvaluationDrillQuery(params: URLSearchParams): { metric: EvaluationDrillMetric; direction: EvaluationDirection | null; agent: string | null; campaign?: string } | null {
  const metric = (params.get('metric') ?? '').trim();
  if (!(EVALUATION_DRILL_METRICS as readonly string[]).includes(metric)) return null;
  const dir = (params.get('direction') ?? '').trim();
  if (dir && dir !== 'outbound' && dir !== 'inbound') return null;
  const agent = (params.get('agent') ?? '').trim().slice(0, 100);
  const campaign = params.get('campaign');
  if (campaign && !isRecordId(campaign)) return null;
  return { metric: metric as EvaluationDrillMetric, direction: dir ? (dir as EvaluationDirection) : null, agent: agent || null, ...(campaign && { campaign }) };
}

/**
 * Anrufe hinter einer Zahl (#837). Es gelten dieselben Regeln wie in `buildEvaluation`: Testdaten draußen,
 * Bezahlung nur Status `paid` nach `Bezahlt am`, Quote/Abschlüsse nach dem Monat des Anrufs, Zuordnung nur
 * über Zahlung → Angebot → Anruf → Agent. Eine Zeile je Anruf; `payments` nennt, wie viele gezählte Zahlungen
 * dahinterstehen (Summe der `payments` = `transactions`). Zahlungen ohne Anruf stehen in `withoutCall`.
 */
export function buildEvaluationDrill(
  raw: Raw, extra: EvaluationExtra, month: string, query: { metric: EvaluationDrillMetric; direction: EvaluationDirection | null; agent: string | null; campaign?: string }, now: Date,
): EvaluationDrillPage {
  const ctx = evaluationContext(raw, extra, now);
  const offersByCall = new Map<string, number>();
  for (const offer of raw.offers) {
    if (offer.test || !offer.call) continue;
    offersByCall.set(offer.call, (offersByCall.get(offer.call) ?? 0) + 1);
  }
  const rows = new Map<string, EvaluationDrillRow>();
  const matchesFilter = (agent: string, direction: EvaluationDirection, campaign: string | null): boolean =>
    (!query.direction || direction === query.direction) && (!query.agent || agent.trim() === query.agent) && (!query.campaign || campaign === query.campaign);
  const addRow = (call: EvaluationCall, direction: EvaluationDirection, payment?: Payment, counted = true): void => {
    let row = rows.get(call.id);
    if (!row) {
      row = {
        id: call.id,
        start: call.start,
        agent: call.agent.trim(),
        direction,
        type: call.type,
        outcome: call.outcome,
        durationSec: call.durationSec,
        objection: call.objection,
        responseMedianMs: call.responseMedianMs,
        responseMaxMs: call.responseMaxMs,
        responseMeasurements: call.responseMeasurements,
        assistantMessages: call.assistantMessages,
        overlaps: call.overlaps,
        toolErrors: call.toolErrors,
        toolFailures: call.toolFailures,
        promptVersion: call.promptVersion,
        offers: offersByCall.get(call.id) ?? 0,
        payments: 0,
        amount: payment ? 0 : null,
      };
      rows.set(call.id, row);
    }
    if (!counted) return;
    row.payments += 1;
    if (row.amount !== null && payment) row.amount = roundMoney(row.amount + (payment.hasReceived ? payment.received : 0));
  };

  let transactions = 0;
  let withoutCall = 0;
  const globalFilter = !query.direction && !query.agent && !query.campaign;

  if (query.metric === 'calls') {
    for (const entry of ctx.calls) {
      if (entry.month !== month || !matchesFilter(entry.call.agent, entry.direction, entry.call.campaign)) continue;
      addRow(entry.call, entry.direction, undefined, true);
    }
    transactions = [...rows.values()].reduce((sum, row) => sum + row.payments, 0);
  } else if (query.metric === 'unassigned') {
    // Ohne Anruf: diese Zahl lässt sich nicht als Anrufliste zeigen; die Zahl der Zahlungen bleibt sichtbar.
    // Mit Filter 0 wie auf der Seite: Zahlungen ohne Anruf gehören zu keiner Auswahl.
    const count = !globalFilter ? 0 : ctx.payments.filter(({ payment, paidMonth, chain }) => payment.status === 'paid' && paidMonth === month && !chain).length;
    transactions = count;
    withoutCall = count;
  } else {
    for (const { payment, paidMonth, chain } of ctx.payments) {
      if (query.metric === 'closed') {
        if (payment.status !== 'paid' || !chain || chain.callMonth !== month) continue;
        if (!matchesFilter(chain.agent, chain.direction, chain.call.campaign)) continue;
        addRow(chain.call, chain.direction, payment);
      } else if (query.metric === 'paid') {
        if (payment.status !== 'paid' || paidMonth !== month) continue;
        if (!chain) {
          if (globalFilter) withoutCall += 1;
          continue;
        }
        if (!matchesFilter(chain.agent, chain.direction, chain.call.campaign)) continue;
        addRow(chain.call, chain.direction, payment);
      } else {
        const wanted = query.metric === 'mismatch' ? 'amount_mismatch' : query.metric;
        if (payment.status !== wanted || paidMonth !== month) continue;
        if (!chain) {
          if (globalFilter) withoutCall += 1;
          continue;
        }
        if (!matchesFilter(chain.agent, chain.direction, chain.call.campaign)) continue;
        addRow(chain.call, chain.direction, payment);
      }
    }
    transactions = [...rows.values()].reduce((sum, row) => sum + row.payments, 0);
  }

  const ordered = [...rows.values()].sort((a, b) => (time(b.start) || 0) - (time(a.start) || 0) || a.id.localeCompare(b.id));
  return {
    ...base('evaluationdrill', raw, now, 'real', extra),
    page: 'evaluationdrill',
    month,
    metric: query.metric,
    direction: query.direction,
    agent: query.agent,
    campaign: query.campaign ? raw.campaigns.find((c) => c.id === query.campaign)?.name || query.campaign : null,
    rows: ordered,
    transactions,
    withoutCall,
  };
}

/** Nur http(s)-Adressen als Link; alles andere (leer, javascript:, data:) bleibt null. */
function safeHttpUrl(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  try {
    const url = new URL(trimmed);
    return url.protocol === 'https:' || url.protocol === 'http:' ? trimmed : null;
  } catch {
    return null;
  }
}

/**
 * Ein Anruf mit Zusammenfassung, Transkript und Langfuse-Link (#837). Zusammenfassung und Call-ID werden erst
 * hier gelesen (nicht in der Liste); Testdaten sind bereits ausgeschlossen. Fehlende Werte bleiben null und
 * werden in der Oberfläche als „fehlt“ angezeigt, nie als 0.
 */
export function buildEvaluationCallDetail(
  raw: Raw, extra: EvaluationExtra, detail: { call: EvaluationCallRecord; appointments: EvaluationAppointment[]; truncated: string[] },
  transcript: { state: TranscriptState; items: TranscriptItem[]; itemCount: number }, now: Date,
): EvaluationCallDetailPage {
  const call = detail.call;
  const offers = raw.offers
    .filter((offer) => !offer.test && offer.call === call.id)
    .map((offer) => ({ id: offer.id, status: offer.status, finalPrice: offer.hasPrice ? offer.finalPrice : null, validUntil: offer.validUntil }))
    .sort((a, b) => a.id.localeCompare(b.id));
  return {
    ...base('evaluationcall', raw, now, 'real', { fetchedAt: extra.fetchedAt, truncated: [...extra.truncated, ...detail.truncated] }),
    page: 'evaluationcall',
    call: {
      id: call.id,
      start: call.start,
      agent: call.agent.trim(),
      direction: callDirection(call),
      type: call.type,
      outcome: call.outcome,
      durationSec: call.durationSec,
      objection: call.objection,
      responseMedianMs: call.responseMedianMs,
      responseMaxMs: call.responseMaxMs,
      responseMeasurements: call.responseMeasurements,
      assistantMessages: call.assistantMessages,
      overlaps: call.overlaps,
      toolErrors: call.toolErrors,
      toolFailures: call.toolFailures,
      promptVersion: call.promptVersion,
      summary: call.summary.trim() ? call.summary : null,
      langfuseUrl: safeHttpUrl(call.langfuseUrl),
      transcript,
      offers,
      appointments: detail.appointments.map(({ id, start, status, execution }) => ({ id, start, status, execution })),
    },
  };
}

// ---- Seite Berufsgruppen (#284, ADR-0031): nur Anzeige ----

const PROPOSAL_STATUSES: ProposalStatus[] = ['vorgeschlagen', 'angenommen', 'abgelehnt', 'verfallen', 'umgesetzt'];
const isProposalStatus = (value: string): value is ProposalStatus => (PROPOSAL_STATUSES as string[]).includes(value);

/**
 * Letzter Monatsbericht, Vorschläge zu den Suchbegriffen und die Suchbegriffe je Lead-Regel. Die drei Tabellen
 * kennen kein Feld „Testdaten“: Der Filter Echtdaten / Testdaten ändert an dieser Seite nichts.
 * Wirksam ist nur, was in Lead-Regeln.Suchbegriffe steht (airtable/schema.md, Regel 29); die Seite schreibt nichts.
 */
export function buildJobGroups(raw: Raw, extra: JobGroupsExtra, now: Date, scope: Scope): JobGroupsPage {
  const { date: day } = today(raw, now);
  const campaigns = new Map(raw.campaigns.map((c) => [c.id, c.name || c.key]));
  const rules = new Map(extra.rules.map((r) => [r.id, r]));
  const row = ({ rule, ...p }: Proposal): ProposalRow => {
    const found = rule ? rules.get(rule) : undefined;
    return { ...p, ruleName: found?.name ?? '', campaignName: found?.campaign ? campaigns.get(found.campaign) ?? '' : '' };
  };

  const counts: JobGroupsPage['counts'] = { vorgeschlagen: 0, angenommen: 0, abgelehnt: 0, verfallen: 0, umgesetzt: 0, other: 0 };
  for (const p of extra.proposals) counts[isProposalStatus(p.status) ? p.status : 'other'] += 1;

  // Ein Vorschlag mit leerem oder unbekanntem Status verschwindet nicht: Er steht im Verlauf und zählt unter "other".
  const open = extra.proposals.filter((p) => p.status === 'vorgeschlagen')
    .sort((a, b) => (a.expires ?? '9999').localeCompare(b.expires ?? '9999') || a.term.localeCompare(b.term, 'de'));
  // Letzte Änderung: umgesetzt oder entschieden; ein verfallener Vorschlag zählt ab seinem Verfallstag.
  // „Verfällt am“ eines entschiedenen Vorschlags liegt oft in der Zukunft und sagt nichts über die Reihenfolge.
  const lastChange = (p: Proposal): number =>
    Math.max(time(p.implementedAt) || 0, time(p.decidedAt) || 0) || (p.status === 'verfallen' ? time(p.expires) || 0 : 0);
  const history = extra.proposals.filter((p) => p.status !== 'vorgeschlagen')
    .sort((a, b) => lastChange(b) - lastChange(a) || a.term.localeCompare(b.term, 'de'));
  const reports = [...extra.reports].sort((a, b) => (time(b.createdAt) || 0) - (time(a.createdAt) || 0));

  return {
    ...base('jobgroups', raw, now, scope, extra),
    page: 'jobgroups',
    today: day,
    report: reports[0] ?? null,
    reportCount: reports.length,
    counts,
    open: open.slice(0, PROPOSALS_LIMIT).map((p) => ({ ...row(p), expired: !!p.expires && p.expires.slice(0, 10) < day })),
    openCount: open.length,
    history: history.slice(0, PROPOSAL_HISTORY_LIMIT).map(row),
    historyCount: history.length,
    rules: [...extra.rules]
      .sort((a, b) => a.name.localeCompare(b.name, 'de'))
      .map((r) => ({
        id: r.id, name: r.name, campaignName: r.campaign ? campaigns.get(r.campaign) ?? '' : '', terms: r.terms, termCount: r.terms.length,
        fromRepo: r.terms.length === 0,
      })),
  };
}
