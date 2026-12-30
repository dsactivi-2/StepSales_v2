// Datentypen des Dashboards. Die Datensätze sind bereits auf das reduziert,
// was die Auswertung braucht: keine Telefonnummern, keine E-Mail-Adressen.

import type { Budget, CallCosts, LeadCosts } from './costs.ts';

export type Scope = 'all' | 'real' | 'test';
export type Lang = 'de' | 'en' | 'bs';

/** Gründe als Codes; die Oberfläche übersetzt sie (public/i18n.js, Schlüssel reason.* und testonly.*). */
export type ReasonCode = 'dial_enabled_missing' | 'kill_switch' | 'livekit_key' | 'livekit_url' | 'sperrtage_invalid' | 'call_days_invalid' | 'no_call_day' | 'blocked_day' | 'outside_hours' | 'outside_schedule' | 'ready';
export type TestOnlyReason = 'test_mode' | 'no_offerable_channel' | 'no_caller_id';

export interface Lead {
  id: string;
  firma: string;
  status: string;
  nextStep: string;
  callbackAt: string | null;
  dialable: boolean;
  dnc: boolean;
  hasPhone: boolean;
  eligibility: string;
  attempts: number;
  lastAttempt: string | null;
  nextAttempt: string | null;
  reservedUntil: string | null;
  /** Index in Config.retry_slots; null = an kein Zeitfenster gebunden. */
  slot: number | null;
  note: string;
  test: boolean;
  /** Record-ID aus Leads.Kampagne; null = keine Kampagne, wird nicht gewählt (#212). */
  campaign: string | null;
  /** Codes aus Leads.Eligibility Gründe, einer je Zeile (#288). */
  eligibilityReasons: string[];
  /** Leads.Geprüft am: letzter Lauf von „Leads aus Firmen“ für diesen Lead. */
  checkedAt: string | null;
  /** Leads.Prüfung Entscheidung: '' | freigegeben | abgelehnt (#288). */
  reviewDecision: string;
  /**
   * Nummern-Gruppe aus Leads.Telefon (#524, M21): Leads mit derselben normalisierten Nummer tragen dieselbe Zahl.
   * Die Nummer selbst verlässt den Abruf nicht; die Zahl gilt nur innerhalb eines Abrufs. null = keine Nummer.
   */
  phoneGroup: number | null;
  /** Wie phoneGroup, aus Leads.Telefon normalisiert: damit sperrt der Dispatcher eine Nummer, die gerade oder vor Kurzem gewählt wurde. */
  storedPhoneGroup: number | null;
  /** Record-IDs aus Leads.Firma (Datensatz), für die Firmensperre (#787). */
  companies: string[];
  /** Leads.Firmen-Schlüssel, für die Firmensperre (#787); '' = keiner. */
  companyKey: string;
}

/** Kampagne, soweit der Dispatcher sie zum Wählen prüft (#212). */
export interface Campaign {
  id: string;
  status: string;
  start: string | null;
  end: string | null;
  legalBasis: string;
  // Ab hier für die Seite „Kampagnen“ (#222).
  name: string;
  /** Kampagnen-ID, der feste Schlüssel aus Dispatch-Metadaten und Logs. */
  key: string;
  priority: number | null;
  /** Anteil Leitungen %; null = keine eigene Grenze. */
  lineShare: number | null;
  /** Tageslimit Anrufe; null = keine eigene Grenze. */
  dailyLimit: number | null;
  test: boolean;
  /**
   * Pflichtangaben wie im Dispatcher („Select calls“, campaignOk; #524, M21): Kampagnen-ID im festen Format,
   * Name und Produkt gesetzt und nicht zu lang, Ziel nicht zu lang. Ohne sie wählt der Dispatcher die Kampagne nicht.
   */
  complete: boolean;
}

export interface Call {
  id: string;
  start: string | null;
  outcome: string;
  agent: string;
  test: boolean;
  /** Record-ID aus Anrufe.Kampagne, für das Tageslimit je Kampagne (#524, M21); null = keine. */
  campaign: string | null;
}

export interface Offer {
  id: string;
  status: string;
  finalPrice: number;
  validUntil: string | null;
  test: boolean;
  /** Record-ID aus Angebote.Kampagne (von create_offer gesetzt, #213); null = keine. */
  campaign: string | null;
  /** Record-ID aus Angebote.Lead. */
  lead: string | null;
  /** Record-ID aus Angebote.Anruf (#834): der Anruf, aus dem das Angebot entstand. */
  call: string | null;
  /** Endpreis steht in Airtable. Ist das Feld leer, bleibt finalPrice 0 (für Summen); die Historie zeigt dann einen Strich. */
  hasPrice: boolean;
}

export interface Payment {
  id: string;
  status: string;
  expected: number;
  received: number;
  test: boolean;
  /** Record-ID aus Zahlungen.Angebot; darüber kommt die Zahlung zu ihrer Kampagne. */
  offer: string | null;
  /** Record-ID aus Zahlungen.Lead. */
  lead: string | null;
  /** Betrag erwartet bzw. Betrag erhalten steht in Airtable; sonst bleibt der Wert 0 (für Summen). */
  hasExpected: boolean;
  hasReceived: boolean;
  /** Zahlungen.Bezahlt am (#233: Stripe-Gebühr im Monat). */
  paidAt: string | null;
}

export interface ErrorRow {
  id: string;
  time: string | null;
  level: string;
  source: string;
  workflow: string;
  short: string;
  message: string;
  leadId: string;
  callId: string;
  alertSent: boolean;
  test: boolean;
}

/** Einreichungen nach der Zahlung (#840), nur Eckdaten ohne Token, Antworten, Dateien oder Lead-/Zahlungskennungen. */
export interface Submission {
  id: string;
  status: string;
  invitedAt: string | null;
  remindedAt: string | null;
  submittedAt: string | null;
  confirmedAt: string | null;
  test: boolean;
  note: string;
}

export interface Raw {
  fetchedAt: string;
  config: Record<string, string>;
  leads: Lead[];
  calls: Call[];
  offers: Offer[];
  payments: Payment[];
  errors: ErrorRow[];
  /** Einreichungen nach der Zahlung (#840), für „Braucht dich“ und die Seite „Preise und Ablauf“. */
  submissions: Submission[];
  /** Alle Kampagnen, in jedem Status (seit #222; welche läuft, rechnet summary.ts). */
  campaigns: Campaign[];
  /** Kein Kanal ist anbietbar (Aktiv, Einkauf netto > 0, Listenpreis SC > 0, Verkaufspreis netto >= Einkauf netto; #460): sperrt den Echtbetrieb (Schema-Regel 3, #219). */
  noOfferableChannel: boolean;
  /** Tabellen, bei denen die Seitengrenze erreicht wurde: Zahlen sind dann Untergrenzen. */
  truncated: string[];
}

export interface CallStats {
  total: number;
  answered: number;
  notReached: number;
  failed: number;
  running: number;
  stuck: number;
  /** Anteil an den Anrufen mit Ergebnis; null, wenn es noch keinen gibt. */
  answerRate: number | null;
  failRate: number | null;
}

export interface Summary {
  scope: Scope;
  generatedAt: string;
  dataAt: string;
  mode: {
    state: 'stopped' | 'config_error' | 'outside_window' | 'ready' | 'unknown';
    reasonCode: ReasonCode;
    dialEnabled: boolean | null;
    /** Der Dispatcher wählt nur Testdaten-Leads; Gründe in testOnlyReasons. */
    testOnly: boolean;
    testOnlyReasons: TestOnlyReason[];
    timezone: string;
    callDays: number[];
    windowStart: string;
    windowEnd: string;
  };
  /** configured = wirksame Leitungszahl (Wunsch `requested`, gedeckelt durch `hardLimit`). */
  lines: { configured: number; requested: number; hardLimit: number; busy: number; free: number };
  calls: {
    today: CallStats;
    last7: CallStats;
    perDay: { date: string; total: number; answered: number; failed: number }[];
    outcomes: { key: string; count: number }[];
  };
  queue: {
    dialableNow: number;
    waiting: number;
    callbacksDue: number;
    callbacksOverdue: number;
    callbacksScheduled: number;
    callbacksBlocked: number;
    secondCalls: number;
    maxAttempts: number;
  };
  review: {
    count: number;
    items: { id: string; firma: string; status: string; note: string; lastAttempt: string | null; attempts: number; test: boolean }[];
  };
  /** Leads mit Eligibility Status = needs_review: ein Mensch gibt frei oder lehnt ab (#288, ADR-0029). */
  inReview: {
    count: number;
    items: { id: string; firma: string; reasons: string[]; checkedAt: string | null; test: boolean }[];
  };
  pipeline: { status: string; count: number }[];
  offers: {
    byStatus: { status: string; count: number }[];
    openCount: number;
    openValue: number;
    expiringSoon: number;
    overdueOpen: number;
  };
  payments: {
    byStatus: { status: string; count: number }[];
    pendingAmount: number;
    paidAmount: number;
    mismatch: number;
    failed: number;
  };
  onboarding: { paid: number; pending: number; fulfilled: number };
  errors: {
    open: { critical: number; error: number; warn: number; info: number };
    items: Omit<ErrorRow, 'test'>[];
  };
  /** Einreichungen nach der Zahlung im Status „eingereicht“ (warten auf Veröffentlichung, #840). */
  submissions: {
    openCount: number;
    items: { id: string; submittedAt: string | null; test: boolean }[];
  };
  truncated: string[];
}

// ---- Seiten Kampagnen, Leads, Scraping, Fehler und Alerts (#222) ----

/** Jede Antwort einer Seite nennt sich im Feld page; „lead“ ist die Historie eines Leads. */
export type PageName = 'campaigns' | 'leads' | 'lead' | 'leadedit' | 'scraping' | 'alerts' | 'jobgroups' | 'calls' | 'transcript' | 'quality' | 'schedule' | 'evaluation' | 'evaluationdrill' | 'evaluationcall' | 'pricing' | 'texts' | 'settings' | 'campaign';

/**
 * Ein Anruf für die Zahlen je Kampagne und die Historie eines Leads: alle Anrufe bis zur Seitengrenze,
 * nicht nur die letzten 7 Tage. Nur Eckdaten, keine Zusammenfassung, keine Nummer.
 */
export interface CampaignCall {
  id: string;
  start: string | null;
  outcome: string;
  test: boolean;
  /** Record-ID aus Anrufe.Kampagne (vom Dispatcher gesetzt, #212); null = keine. */
  campaign: string | null;
  /** Record-ID aus Anrufe.Lead. */
  lead: string | null;
  durationSec: number | null;
  type: string;
  agent: string;
  /** Anrufe.Call-ID (= Raumname in LiveKit); Schlüssel der Transkript-Ablage (#483). Leer, wenn der Anruf keine hat. */
  callId: string;
}

/** Anruf mit den Kennzahlen zur Gesprächsqualität (#313); die Session-ID bleibt in der Abfrage. */
export interface QualityCall {
  id: string;
  start: string | null;
  agent: string;
  type: string;
  test: boolean;
  hasSessionId: boolean;
  responseMedianMs: number | null;
  responseMaxMs: number | null;
  responseMeasurements: number | null;
  assistantMessages: number | null;
  overlaps: number | null;
  toolErrors: number | null;
  toolFailures: number | null;
}

export interface CallQualityExtra {
  fetchedAt: string;
  calls: QualityCall[];
  truncated: string[];
  /** false = die Qualitätsfelder fehlen in Airtable noch (422); die Kachel bleibt aus. */
  readable: boolean;
}

export type QualityRole = 'outbound' | 'inbound';

/** Kennzahlen einer Rolle in den letzten 7 Tagen (Filter Alle / Echtdaten / Testdaten). */
export interface QualityRow {
  role: QualityRole;
  /** Alle Anrufe der Rolle im Zeitraum. */
  calls: number;
  /** Davon mit mindestens einem geschriebenen Qualitätsfeld. */
  callsWithData: number;
  /** Median der Anruf-Mediane in ms; null ohne Messwert. */
  responseMedianMs: number | null;
  /** Größtes Anruf-Maximum in ms; null ohne Messwert. */
  responseMaxMs: number | null;
  /** Summe der Antwortzeit-Messwerte. */
  measurements: number;
  assistantMessages: number;
  overlaps: number;
  toolErrors: number;
  toolFailures: number;
}

export interface QualityPage extends PageBase {
  page: 'quality';
  today: string;
  windowFrom: string;
  /** false = die Qualitätsfelder fehlen in Airtable noch; die Oberfläche zeigt die Kachel nicht. */
  readable: boolean;
  rows: QualityRow[];
}

/** Aktion (benannter Rabatt mit Zeitraum). Ohne „Info für die Agentin“. */
export interface Action {
  id: string;
  name: string;
  campaign: string | null;
  active: boolean;
  /** Ganze Zahl: 10 = 10 %. */
  percent: number | null;
  kind: string;
  level: string;
  from: string | null;
  to: string | null;
}

export interface CampaignExtra {
  fetchedAt: string;
  calls: CampaignCall[];
  actions: Action[];
  /** Quell-Läufe für Kosten je Lead und Budget (#233); nur die Kostenfelder. null = nicht lesbar (Lesefehler). */
  runs: CostRun[] | null;
  truncated: string[];
}

/** Ein Abruf einer Quelle (Tabelle Quell-Läufe). Fehlende Zahlen bleiben null und werden nie zu 0. */
export interface SourceRun {
  id: string;
  source: string;
  provider: string;
  status: string;
  started: string | null;
  finished: string | null;
  read: number | null;
  valid: number | null;
  available: number | null;
  costUsd: number | null;
  capUsd: number | null;
  creditsPlanned: number | null;
  creditsMoved: number | null;
  creditsUsed: number | null;
  pot: string;
  campaign: string | null;
  error: string;
  test: boolean;
}

/** Quell-Lauf, soweit die Kosten ihn brauchen (#233). */
export type CostRun = Pick<SourceRun, 'id' | 'provider' | 'started' | 'costUsd' | 'creditsUsed' | 'campaign' | 'test'>;

/** Lead-Regel, soweit sie den Abruf steuert (Scraping-Felder). */
export interface LeadRule {
  id: string;
  name: string;
  campaign: string | null;
  active: boolean;
  scraping: boolean;
  /** Leer zählt als apify (airtable/schema.md, Lead-Regeln.Lieferant). */
  supplier: string;
  sources: string[];
  ageFrom: number | null;
  ageTo: number | null;
  limitPerRun: number | null;
  capRunUsd: number | null;
  capMonthUsd: number | null;
  schedule: string;
}

export interface ScrapingExtra {
  fetchedAt: string;
  runs: SourceRun[];
  rules: LeadRule[];
  truncated: string[];
}

export interface AlertsExtra {
  fetchedAt: string;
  /** Erledigte Einträge der letzten 7 Tage. */
  resolved: ErrorRow[];
  truncated: string[];
}

/** Offene wichtige Fehler für den Hinweis auf jeder Seite (#895). */
export interface OpenAlarms {
  critical: number;
  error: number;
  /** Nicht erledigte Wächter-Einträge; null = Speicher nicht lesbar. */
  watch: number | null;
  /** Das Fehler-Log ist abgeschnitten: Es sind mindestens so viele. */
  partial: boolean;
}

/** Minimaler KV-Speicher wie WATCH_STATE (Cloudflare KV); Tests setzen einen eigenen ein. */
export interface WatchStore {
  get(key: string): Promise<string | null>;
  put(key: string, value: string): Promise<void>;
  delete(key: string): Promise<void>;
  /** Wie Cloudflare KV: Schlüssel nach Präfix auflisten (für Aktionsereignisse). */
  list(options?: { prefix?: string; cursor?: string }): Promise<{ keys: Array<{ name: string }>; list_complete?: boolean; cursor?: string }>;
}

export interface WatchHistoryEntry {
  at: string;
  /** Person (E-Mail aus der Anmeldung) oder „Wächter“. */
  by: string;
  action: 'created' | 'notified' | 'ended' | 'resolved' | 'reopened' | 'assigned' | 'note';
  detail?: string;
}

/** Ein Eintrag der Alarmzentrale (#829): Beginn, Ende, Dauer, Zustand und Protokoll einer Wächter-Meldung. */
export interface WatchIncident {
  id: string;
  name: string;
  problem: string;
  start: string;
  end: string | null;
  notifiedAt: string | null;
  resolvedAt: string | null;
  resolvedBy: string | null;
  assignee: string | null;
  note: string;
  history: WatchHistoryEntry[];
  updatedAt: string;
}

/** Tagesbericht des Wächters (#829); ältere Tage bleiben nachlesbar. */
export interface WatchDailyReport {
  date: string;
  generatedAt: string;
  started: number;
  ended: number;
  open: number;
  text: string;
}

export interface WatchData {
  incidents: WatchIncident[];
  reports: WatchDailyReport[];
}

export type CampaignPhase =
  | 'running' | 'test_running' | 'draft' | 'paused' | 'finished' | 'no_legal_basis' | 'no_start' | 'not_started' | 'ended' | 'unknown';

export interface MoneyStats {
  offers: { total: number; open: number; openValue: number };
  payments: { total: number; paid: number; paidAmount: number; pending: number; pendingAmount: number };
  /**
   * Datensätze, deren Betrag in Airtable fehlt und deshalb mit 0 in einer Summe steht: offene Angebote ohne Endpreis,
   * bezahlte Zahlungen ohne „Betrag erhalten“, offene Zahlungen ohne „Betrag erwartet“. Über 0 sind die Summen Untergrenzen.
   */
  missingAmounts: number;
}

export interface CampaignRow extends MoneyStats {
  id: string;
  name: string;
  key: string;
  status: string;
  phase: CampaignPhase;
  start: string | null;
  end: string | null;
  priority: number | null;
  lineShare: number | null;
  dailyLimit: number | null;
  test: boolean;
  leads: number;
  calls: CallStats;
  /** Anrufe heute im gewählten Filter. */
  callsToday: number;
  /** Anrufe heute über alle Daten: so zählt der Dispatcher gegen das Tageslimit. */
  callsTodayAll: number;
  actions: (Omit<Action, 'campaign'> & { validToday: boolean })[];
  /** Kosten je Anruf und je Lead über die ganze Laufzeit, im gewählten Filter (#233). */
  costs: CampaignCosts;
}

export interface CampaignCosts {
  calls: CallCosts;
  leads: LeadCosts;
}

/** Kopf jeder Seiten-Antwort. */
export interface PageBase {
  page: PageName;
  scope: Scope;
  generatedAt: string;
  dataAt: string;
  timezone: string;
  truncated: string[];
}

export interface CampaignsPage extends PageBase {
  page: 'campaigns';
  today: string;
  campaigns: CampaignRow[];
  /** Datensätze ohne Kampagne. */
  unassigned: MoneyStats & { leads: number; calls: CallStats; callsToday: number; costs: CampaignCosts };
  /** Monatsbudget je Anbieter, über alle Daten (#233). */
  budget: Budget;
  /** false = Quell-Läufe für die Kosten nicht lesbar; Lead-Kosten fehlen dann, statt „keine Läufe“ zu zeigen. */
  costRunsReadable: boolean;
}

export interface LeadItem {
  id: string;
  firma: string;
  status: string;
  nextStep: string;
  eligibility: string;
  attempts: number;
  lastAttempt: string | null;
  nextAttempt: string | null;
  callbackAt: string | null;
  dialable: boolean;
  dnc: boolean;
  hasPhone: boolean;
  campaign: string | null;
  note: string;
  test: boolean;
}

export interface LeadsQuery {
  q: string;
  status: string;
  campaign: string;
}

export interface LeadsPage extends PageBase {
  page: 'leads';
  query: LeadsQuery;
  /** Leads im gewählten Filter (Alle / Echtdaten / Testdaten), vor Suche und Status. */
  total: number;
  matches: number;
  /** Suche nach Nummer oder E-Mail (#832): Airtable hatte mehr Treffer, als gelesen wurden. */
  incomplete?: boolean;
  limit: number;
  items: LeadItem[];
  statuses: { status: string; count: number }[];
  campaigns: { id: string; name: string }[];
}

export interface LeadDetail extends PageBase {
  page: 'lead';
  lead: LeadItem;
  campaignName: string;
  calls: (Omit<CampaignCall, 'campaign' | 'lead' | 'callId'> & { campaignName: string })[];
  /** Die Tabelle Anrufe ist größer als die Abfragegrenze: ältere Anrufe können fehlen. */
  callsTruncated: boolean;
  /** Ein Betrag, der in Airtable fehlt, ist null und erscheint als Strich, nie als 0 €. */
  offers: { id: string; status: string; finalPrice: number | null; validUntil: string | null; test: boolean }[];
  payments: { id: string; status: string; expected: number | null; received: number | null; test: boolean }[];
}

/** Eine Zeile der Seite „Gespräche“ (#483): Eckdaten eines Anrufs, ohne Nummer und ohne Zusammenfassung. */
export interface CallRow {
  id: string;
  start: string | null;
  type: string;
  outcome: string;
  durationSec: number | null;
  agent: string;
  campaignName: string;
  /** Firma des Leads aus dem Grundstand; leer, wenn der Lead dort nicht steht. */
  firma: string;
  test: boolean;
  /** false = der Anruf hat keine Call-ID; dann kann es kein Transkript geben. */
  hasCallId: boolean;
}

export interface CallsPage extends PageBase {
  page: 'calls';
  /** Anrufe im gewählten Filter, vor der Kürzung auf die Liste. */
  total: number;
  calls: CallRow[];
  /** Die Tabelle Anrufe ist größer als die Abfragegrenze: ältere Anrufe können fehlen. */
  callsTruncated: boolean;
  /** false = die Ablage (R2) ist an diesem Worker nicht angeschlossen. */
  storeConfigured: boolean;
}

export type TranscriptRole = 'agent' | 'user' | 'tool';

/** Ein Eintrag eines Transkripts, wie ihn die Seite zeigt. */
export interface TranscriptItem {
  role: TranscriptRole;
  text: string;
  /** Zeitpunkt des Eintrags (ISO) oder null. */
  at: string | null;
}

/**
 * ok = Transkript gelesen; missing = zu diesem Anruf liegt keines in der Ablage; invalid = die Datei ist nicht
 * lesbar; not_configured = keine Ablage angeschlossen; no_call_id = der Anruf hat keine Call-ID;
 * error = die Ablage hat nicht geantwortet; forbidden = die Person steht nicht in TRANSKRIPT_PERSONEN (#180).
 */
export type TranscriptState = 'ok' | 'forbidden' | 'missing' | 'invalid' | 'not_configured' | 'no_call_id' | 'error';

export interface TranscriptPage extends PageBase {
  page: 'transcript';
  call: CallRow;
  state: TranscriptState;
  items: TranscriptItem[];
  /** Einträge in der Datei; größer als items.length, wenn die Anzeige gekürzt hat. */
  itemCount: number;
}

export interface RunTotals {
  runs: number;
  failed: number;
  /** null = kein Lauf hat den Wert. */
  read: number | null;
  valid: number | null;
  costUsd: number | null;
  creditsUsed: number | null;
}

export interface ScrapingPage extends PageBase {
  page: 'scraping';
  month: string;
  totals: { month: RunTotals; loaded: RunTotals };
  bySource: ({ source: string } & RunTotals)[];
  runCount: number;
  runs: (Omit<SourceRun, 'campaign'> & { campaignName: string })[];
  rules: (Omit<LeadRule, 'campaign'> & { campaignName: string })[];
}

export interface AlertsPage extends PageBase {
  page: 'alerts';
  /** other = offene Einträge mit leerer oder unbekannter Stufe; sie lösen keinen Alert aus. */
  open: { critical: number; error: number; warn: number; info: number; other: number };
  /** Offene Einträge error/critical ohne „Alert gesendet“: der Workflow „Alert“ meldet sie beim nächsten Lauf. */
  alertPending: number;
  alertSent: number;
  bySource: { status: string; count: number }[];
  /** Die häufigsten Workflows; workflowCount nennt, wie viele es insgesamt sind. */
  byWorkflow: { status: string; count: number }[];
  workflowCount: number;
  openCount: number;
  items: Omit<ErrorRow, 'test'>[];
  resolvedCount: number;
  resolved: Omit<ErrorRow, 'test'>[];
  /** Alarmzentrale (#829): Meldungen des Wächters und Tagesberichte; fehlt ohne KV-Bindung. */
  watch?: WatchData;
  /** KV-Speicher des Wächters nicht lesbar; die Seite zeigt das statt „keine Meldungen“. */
  watchError?: string;
}


// ---- Termine und Follow-ups (#833) ----

export interface Appointment {
  id: string;
  key: string;
  start: string | null;
  durationMin: number | null;
  /** agent | mensch | '' */
  execution: string;
  /** scheduled | done | no_show | rescheduled | cancelled | '' */
  status: string;
  lead: string | null;
  test: boolean;
}

export interface FollowUp {
  id: string;
  key: string;
  /** offer | recap | material | fu1 | fu2 | fu3 | payment_link | payment_confirmation | post_sale_request | appointment_confirmation | '' */
  stage: string;
  /** planned | sent | failed | cancelled | '' */
  status: string;
  scheduledAt: string | null;
  sentAt: string | null;
  lead: string | null;
  test: boolean;
}

export interface ScheduleExtra {
  fetchedAt: string;
  appointments: Appointment[];
  followups: FollowUp[];
  truncated: string[];
}

export interface ScheduleAppointmentRow extends Appointment {
  leadName: string;
  leadDnc: boolean;
  leadStatus: string;
}

export interface ScheduleFollowUpRow extends FollowUp {
  leadName: string;
  leadDnc: boolean;
  leadStatus: string;
}

export interface SchedulePage extends PageBase {
  page: 'schedule';
  appointments: ScheduleAppointmentRow[];
  followups: ScheduleFollowUpRow[];
  /** Alle Leads für die Auswahl beim Anlegen, nur die sicheren Felder. */
  leads: { id: string; firma: string; dnc: boolean }[];
}

// ---- Seite Auswertung (#834): bezahlte Abschlüsse und Agentenvergleich ----

export type EvaluationDirection = 'outbound' | 'inbound';

/** Anruf, soweit die Auswertung ihn braucht: Zuordnung (Agent, Richtung, Kampagne), Quote und erklärende Werte (#837, #838). */
export interface EvaluationCall {
  id: string;
  start: string | null;
  agent: string;
  type: string;
  test: boolean;
  /** Record-ID aus Anrufe.Kampagne; null = keine. Dimension des Monatsspeichers (#838). */
  campaign: string | null;
  outcome: string;
  durationSec: number | null;
  /** Anrufe.Einwand-Typ; leer = fehlt. */
  objection: string;
  responseMedianMs: number | null;
  responseMaxMs: number | null;
  responseMeasurements: number | null;
  assistantMessages: number | null;
  overlaps: number | null;
  toolErrors: number | null;
  toolFailures: number | null;
  promptVersion: string;
}

/** Anruf mit Gesprächsinhalt für die Detailansicht (#837); nur auf ausdrücklichen Klick eines Anrufs gelesen. */
export interface EvaluationCallRecord extends EvaluationCall {
  callId: string;
  summary: string;
  langfuseUrl: string;
}

/** Termin, soweit er als Ursache zu einem Anruf gehört (#837). */
export interface EvaluationAppointment {
  id: string;
  start: string | null;
  status: string;
  execution: string;
  test: boolean;
  call: string | null;
}

export type EvaluationDrillMetric = 'calls' | 'paid' | 'closed' | 'unassigned' | 'refunded' | 'mismatch';

/** Eine Zeile der Anrufliste hinter einer Zahl: ein Anruf, mit den erklärenden Werten. */
export interface EvaluationDrillRow {
  id: string;
  start: string | null;
  agent: string;
  direction: EvaluationDirection;
  type: string;
  outcome: string;
  durationSec: number | null;
  objection: string;
  responseMedianMs: number | null;
  responseMaxMs: number | null;
  responseMeasurements: number | null;
  assistantMessages: number | null;
  overlaps: number | null;
  toolErrors: number | null;
  toolFailures: number | null;
  promptVersion: string;
  /** Zahl der nicht gelöschten Angebote zu diesem Anruf (nur echte Daten). */
  offers: number;
  /** Zahl der hinter dieser Zeile gezählten Zahlungen (bei Zahlungs-Metriken; sonst 1 bei calls). */
  payments: number;
  /** Summe Betrag erhalten der gezählten Zahlungen; null ohne Zahlungs-Metrik. */
  amount: number | null;
}

/** Einschränkung der Auswertung (#841): Kampagne als Record-ID. */
export interface EvaluationFilter { direction: EvaluationDirection | null; agent: string | null; campaign: string | null }

export interface EvaluationDrillPage extends PageBase {
  page: 'evaluationdrill';
  month: string;
  metric: EvaluationDrillMetric;
  direction: EvaluationDirection | null;
  agent: string | null;
  /** Name der Kampagne, wenn die Liste auf eine eingeschränkt ist (#841). */
  campaign: string | null;
  rows: EvaluationDrillRow[];
  /** Gezählte Einheiten: Anrufe bei calls, sonst Zahlungen (kann über rows.length liegen). */
  transactions: number;
  /** Passende Zahlungen ohne Anruf (ohne Zuordnung oder Kette fehlt); nicht in rows. */
  withoutCall: number;
  /** Die Zahl der Seite kommt aus dem Monatsspeicher (#838), oder er war nicht lesbar: Einzelne Anrufe können hier fehlen. */
  archived?: true;
}

export interface EvaluationCallDetailPage extends PageBase {
  page: 'evaluationcall';
  call: {
    id: string;
    start: string | null;
    agent: string;
    direction: EvaluationDirection;
    type: string;
    outcome: string;
    durationSec: number | null;
    objection: string;
    responseMedianMs: number | null;
    responseMaxMs: number | null;
    responseMeasurements: number | null;
    assistantMessages: number | null;
    overlaps: number | null;
    toolErrors: number | null;
    toolFailures: number | null;
    promptVersion: string;
    /** null = leer/fehlt; nie erfunden. */
    summary: string | null;
    /** Nur https/http; sonst null (kein unsicheres Schema). */
    langfuseUrl: string | null;
    transcript: { state: TranscriptState; items: TranscriptItem[]; itemCount: number };
    offers: { id: string; status: string; finalPrice: number | null; validUntil: string | null }[];
    appointments: { id: string; start: string | null; status: string; execution: string }[];
  };
}

export interface EvaluationExtra {
  fetchedAt: string;
  calls: EvaluationCall[];
  truncated: string[];
}

/** Anzahl, Summe „Betrag erhalten“ und wie viele Beträge dafür in Airtable fehlen (zählen als 0, nie still). */
export interface EvaluationMoney {
  count: number;
  amount: number;
  missing: number;
}

export interface EvaluationDirectionSummary {
  calls: number;
  closed: number;
  quota: number | null;
  /** Zugeordnete bezahlte Zahlungen dieses Zeitraums (nach Zahlungsdatum). */
  paid: EvaluationMoney;
}

export interface EvaluationPeriodSummary {
  /** Alle bezahlten Zahlungen (Status `paid`) mit Zahlungsdatum im Monat; assigned + unassigned. */
  paid: EvaluationMoney;
  /** Davon mit Kette Zahlung → Angebot → Anruf → Agent. */
  assigned: EvaluationMoney;
  /** Davon ohne vollständige Kette; stehen sichtbar daneben und werden nie geraten. */
  unassigned: EvaluationMoney;
  /** Status `refunded`, getrennt nach Zahlungsdatum im Monat (nicht gegengerechnet). */
  refunded: EvaluationMoney;
  /** Status `amount_mismatch`, getrennt nach Zahlungsdatum im Monat (nicht gegengerechnet). */
  mismatch: EvaluationMoney;
  /** Anrufe (keine Testdaten) mit Start im Monat; Grundgesamtheit der Abschlussquote. */
  calls: number;
  /** Bezahlte Zahlungen, deren zugeordneter Anruf im Monat liegt (unabhängig vom Zahlungsdatum). */
  closed: number;
  /** closed / calls; null ohne Anrufe im Monat. */
  quota: number | null;
  /** Noch offen: Monat nicht beendet oder Monatsende weniger als 30 Tage her (Zahlungen können nachkommen). */
  open: boolean;
  byDirection: Record<EvaluationDirection, EvaluationDirectionSummary>;
}

export interface EvaluationAgentRow {
  agent: string;
  direction: EvaluationDirection;
  calls: number;
  closed: number;
  quota: number | null;
  paid: EvaluationMoney;
  previous: { calls: number; closed: number; quota: number | null; paid: EvaluationMoney };
  /** Platz innerhalb der Richtung, nur bei geschlossenem Monat und genug Anrufen je Agent; sonst null. */
  rank: number | null;
}

export interface EvaluationTrendMonth {
  month: string;
  open: boolean;
  outbound: { calls: number; closed: number; quota: number | null };
  inbound: { calls: number; closed: number; quota: number | null };
}

/**
 * Monatsspeicher (#838): nur Summen je Monat, Agent, Richtung und Kampagne; keine Personendaten und keine
 * Anruf-, Lead- oder Zahlungskennungen. Ablage im KV `WATCH_STATE` unter `evaluation_month:<JJJJ-MM>`.
 */
export interface EvaluationMonthGroup {
  agent: string;
  direction: EvaluationDirection;
  campaign: string;
  calls: number;
  closed: number;
  paid: EvaluationMoney;
  refunded: EvaluationMoney;
  mismatch: EvaluationMoney;
}

export interface EvaluationMonthSnapshot {
  month: string;
  groups: EvaluationMonthGroup[];
  /** Zahlungen ohne Kette (kein Agent, keine Richtung, keine Kampagne); nur Summen. */
  unassigned: { paid: EvaluationMoney; refunded: EvaluationMoney; mismatch: EvaluationMoney };
}

export interface EvaluationPage extends PageBase {
  page: 'evaluation';
  /** Gewählter Kalendermonat JJJJ-MM in Config.timezone. */
  month: string;
  previousMonth: string;
  today: string;
  current: EvaluationPeriodSummary;
  previous: EvaluationPeriodSummary;
  agents: EvaluationAgentRow[];
  canRank: Record<EvaluationDirection, boolean>;
  minCalls: number;
  openDays: number;
  /** Zahlungen ohne Zahlungsdatum, gesamt und nicht in einem Monat (Status paid/refunded/amount_mismatch). */
  undated: { paid: number; refunded: number; mismatch: number };
  /** Letzte sechs Anrufmonate bis zum laufenden Monat, neueste zuerst. */
  trend: EvaluationTrendMonth[];
}

// ---- Seite Berufsgruppen (#284, ADR-0031): nur Anzeige ----

/** Status eines Vorschlags wie in Airtable (Suchbegriff-Vorschläge.Status). */
export type ProposalStatus = 'vorgeschlagen' | 'angenommen' | 'abgelehnt' | 'verfallen' | 'umgesetzt';

/** Ein Vorschlag zu den Suchbegriffen einer Lead-Regel. Ohne „Entschieden von“ und ohne „Notiz“. */
export interface Proposal {
  id: string;
  term: string;
  /** aufnehmen | streichen; leer, wenn in Airtable nichts gewählt ist. */
  kind: string;
  rule: string | null;
  group: string;
  reason: string;
  metrics: string;
  dataDate: string | null;
  status: string;
  expires: string | null;
  decidedAt: string | null;
  implementedAt: string | null;
}

export interface JobReport {
  id: string;
  name: string;
  createdAt: string | null;
  dataDate: string | null;
  /** Indeed hatte beim Lauf keinen neueren Stand als im Vormonat. */
  stale: boolean;
  summary: string;
  credits: number | null;
}

/** Lead-Regel mit ihren Suchbegriffen (ein Begriff je Zeile; leer = Liste aus dem Quelltext). */
export interface RuleTerms {
  id: string;
  name: string;
  campaign: string | null;
  terms: string[];
}

export interface JobGroupsExtra {
  fetchedAt: string;
  reports: JobReport[];
  proposals: Proposal[];
  rules: RuleTerms[];
  truncated: string[];
}

export interface ProposalRow extends Omit<Proposal, 'rule'> {
  ruleName: string;
  campaignName: string;
}

export interface JobGroupsPage extends PageBase {
  page: 'jobgroups';
  today: string;
  /** Der neueste Bericht; null, solange keiner angelegt ist. */
  report: JobReport | null;
  reportCount: number;
  counts: Record<ProposalStatus, number> & { other: number };
  /** Offene Vorschläge, die am frühesten verfallen, zuerst. expired: „Verfällt am“ liegt vor heute. */
  open: (ProposalRow & { expired: boolean })[];
  openCount: number;
  /** Entschiedene, verfallene und umgesetzte Vorschläge, neueste zuerst. */
  history: ProposalRow[];
  historyCount: number;
  rules: { id: string; name: string; campaignName: string; terms: string[]; termCount: number; fromRepo: boolean }[];
}


// ---- Seite „Preise und Ablauf“ (#840) ----

/** Kanal, den die Agentin verkauft (#896). Nur `Verkaufspreis netto` ist änderbar. */
export interface PricingChannel {
  id: string;
  name: string;
  durationDays: number | null;
  /** Kanäle.Verkaufspreis netto. */
  price: number | null;
  cost: number | null;
  /** Marktpreis: Kanäle.Listenpreis SC. */
  marketPrice: number | null;
  /** Kanäle.Max Rabatt % (10 = 10 %). */
  maxDiscount: number | null;
  /** Wie kanalPreis in „Agent-Tools“: Einkauf > 0, Marktpreis > 0 und Verkaufspreis >= Einkauf. */
  offerable: boolean;
  version: string;
}

/** Altbestand, nur Anzeige: Die Agentin verkauft keine Pakete mehr (#440). */
export interface PricingPackage {
  id: string;
  packageId: string;
  name: string;
  durationDays: number | null;
  /** Pakete.Listenpreis netto. */
  price: number | null;
  /** Einkaufspreis: Pakete.Einkauf netto (Rollup); leer, wenn kein Einkaufspreis verknüpft ist. */
  cost: number | null;
  maxDiscount: number | null;
  margin: number | null;
  active: boolean;
  placeholder: boolean;
  order: number | null;
}

/** Altbestand, nur Anzeige: wirkt nur auf Pakete.Einkauf netto, nicht auf Kanäle. */
export interface PricingPurchase {
  id: string;
  service: string;
  type: string;
  price: number | null;
  durationDays: number | null;
  note: string;
}

export interface PricingQuestion {
  id: string;
  question: string;
  order: number | null;
  type: string;
  required: boolean;
  active: boolean;
  placeholder: boolean;
  help: string;
  options: string[];
}

export type PricingSubmission = Submission;

export interface PricingExtra {
  fetchedAt: string;
  channels: PricingChannel[];
  packages: PricingPackage[];
  purchasePrices: PricingPurchase[];
  questions: PricingQuestion[];
  submissions: PricingSubmission[];
  truncated: string[];
}

export interface PricingPage extends PageBase {
  page: 'pricing';
  channels: PricingChannel[];
  packages: PricingPackage[];
  purchasePrices: PricingPurchase[];
  questions: PricingQuestion[];
  submissions: PricingSubmission[];
  /** Aktive Fragen mit Platzhalter sperren den Fragebogen für echte Kunden (Schema-Regel 15). */
  placeholderBlocked: boolean;
}


// ---- Seite Texte (#839): Leitfäden, Mail-Vorlagen, Marketing-Aussagen ----

export type TextKind = 'leitfaden' | 'mail' | 'statement';

export interface TextEntry {
  id: string;
  kind: TextKind;
  title: string;
  meta: string;
  /** Bearbeitbare Felder mit ASCII-Schlüssel (ziel, einstieg …, betreff, text, aussage). */
  fields: Record<string, string>;
  /** Kurzfassung der bearbeitbaren Felder; save/restore müssen diesen Stand als `base` mitschicken. */
  version: string;
}

export interface TextsExtra {
  fetchedAt: string;
  entries: TextEntry[];
  truncated: string[];
}

export interface TextsPage extends PageBase {
  page: 'texts';
  entries: TextEntry[];
  /** Feste Beispieldaten für die Vorschau der Mail-Platzhalter. */
  examples: Record<string, string>;
  placeholders: string[];
}
