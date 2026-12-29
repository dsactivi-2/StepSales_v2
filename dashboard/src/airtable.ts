// Lesender Zugriff auf die Airtable-Base "StepSales".
//
// Airtable erlaubt 5 Anfragen pro Sekunde je Base, über alle Tokens zusammen.
// Wer das überschreitet, sperrt die Base 30 Sekunden lang, auch für den
// Dispatcher und die Agent-Tools (https://airtable.com/developers/web/api/rate-limits).
// Deshalb: alle Anfragen nacheinander, mit Mindestabstand, und nie ein
// automatischer Wiederholversuch.

import { COST_CONFIG_KEYS } from './costs.ts';
import type {
  Action, AlertsExtra, Appointment, Call, CallQualityExtra, Campaign, CampaignCall, CampaignExtra, CostRun, ErrorRow, EvaluationAppointment, EvaluationCall, EvaluationCallRecord, EvaluationExtra, FollowUp, JobGroupsExtra, JobReport, Lead, LeadRule, Offer, Payment,
  PricingChannel, PricingExtra, PricingPackage, PricingPurchase, PricingQuestion, PricingSubmission, Proposal, QualityCall, Raw, RuleTerms, ScheduleExtra, ScrapingExtra, SourceRun, Submission, TextEntry, TextsExtra,
} from './types.ts';

/** Kurze, stabile Version der bearbeitbaren Felder eines Textes (für die optimistische Sperre beim Speichern, #839). */
export function textVersion(fields: Record<string, string>): string {
  const canonical = Object.keys(fields).sort().map((key) => `${key}\u0000${fields[key]}\u0001`).join('');
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < canonical.length; i += 1) {
    const c = canonical.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ c, 0x85ebca6b) >>> 0;
  }
  return h1.toString(16).padStart(8, '0') + h2.toString(16).padStart(8, '0');
}

/**
 * Seiten im Airtable-Interface „Kampagnen-Verwaltung“, auf die das Dashboard verlinkt (#288). Wie die Tabellen als
 * feste ID: `review` ist die Seite „Leads in Prüfung“ (docs/runbooks/kampagnen-verwaltung.md), dort wird freigegeben
 * und abgelehnt. Das Dashboard liest die Seite nicht, es nennt nur ihre Adresse.
 */
export const INTERFACE_PAGES = { review: 'pagVSPieuLlSWZBdF' } as const;

/** Tabellen-IDs aus airtable/schema.md. Feldnamen sind Schnittstelle (ADR-0012). */
export const TABLES = {
  config: 'tblF7wK3OESuyDoFJ',
  channels: 'tblRCiOn7gjjChedo',
  leads: 'tblaT64e3mBSfULhx',
  calls: 'tblOX9jhoT5mr49jh',
  offers: 'tblysTSwcnTCjcd9p',
  payments: 'tbltUaSlEoArrQpgW',
  errors: 'tbl4Bi56YZstrhe6i',
  campaigns: 'tbl0U04ayfsMry4mc',
  actions: 'tbltwhCG15ttfQ8aY',
  rules: 'tbl9o4exgU3Wq1DoX',
  runs: 'tbl0K4k27sAczQhtM',
  proposals: 'tblNHhlFqTheKuzhK',
  reports: 'tblaOE1GWoLvJMkhw',
  appointments: 'tbl4lisj3qqeg8fwV',
  followups: 'tblTnWina3R6xUidx',
  // Seite „Preise und Ablauf“ (#840): Pakete, Einkaufspreise, Abfrageliste, Einreichungen.
  packages: 'tblKplkdKcvxC3Lvy',
  purchasePrices: 'tblsKvhXlbRPNCZA3',
  questions: 'tblqlb06TtNLtURqr',
  submissions: 'tblSsyBF6mAQkjGiY',
  // Texte (#839): Leitfäden, Mail-Vorlagen, Marketing-Aussagen.
  leitfaeden: 'tbl7dLbcDiAVM7ync',
  mailTemplates: 'tblLxwddcbRNedW31',
  statements: 'tbldRL9ECYi3fxhWK',
} as const;

/** Nur diese Config-Schlüssel verlassen die Abfrage; der Rest (Absender, Kalender …) wird verworfen. */
const CONFIG_KEYS = new Set([
  'dial_enabled', 'test_mode', 'timezone', 'call_days', 'call_window_start', 'call_window_end', 'sperrtage',
  'max_parallel_calls', 'max_parallel_hard_limit', 'max_attempts', 'max_call_seconds', 'retry_slots', 'anzeigenummer', 'livekit_api_key', 'livekit_http_url',
  // #233: Preise, Budgets und Warnstufen (Zahlen, keine Geheimnisse).
  ...COST_CONFIG_KEYS,
]);

const E164 = /^[+][1-9][0-9]{6,14}$/;
// #515: like the dispatcher (Select calls): only German numbers, no special services.
export const BLOCKED_PHONE_PREFIXES = ['+490', '+49110', '+49112', '+49115', '+49116', '+49118', '+4912', '+49137', '+49138', '+49180', '+49181', '+4919', '+49310', '+49311', '+49700', '+49800', '+49900'];
/** Wie `norm` im Dispatcher („Select calls“). */
export const normalizePhone = (raw: string): string => raw.replace(/\(0\)/g, '').replace(/[^0-9+]/g, '').replace(/^\+490/, '+49');
export const isDialablePhone = (raw: string): boolean => {
  const p = normalizePhone(raw);
  return E164.test(p) && p.startsWith('+49') && !BLOCKED_PHONE_PREFIXES.some((x) => p.startsWith(x));
};

/**
 * Vergibt je normalisierter Nummer eine laufende Zahl (#524, M21). So erkennt die Auswertung doppelte Nummern wie
 * der Dispatcher, ohne dass eine Nummer den Abruf verlässt. Eine leere Nummer bekommt null.
 */
export type PhoneGroups = (raw: string) => number | null;
export function phoneGroups(): PhoneGroups {
  const seen = new Map<string, number>();
  return (raw) => {
    const p = normalizePhone(raw);
    if (!p) return null;
    if (!seen.has(p)) seen.set(p, seen.size + 1);
    return seen.get(p) ?? null;
  };
}
const PAGE_SIZE = 100;
const REQUEST_TIMEOUT_MS = 10_000;

/** Seitengrenzen je Tabelle (je 100 Datensätze). Wird eine erreicht, meldet das Dashboard "gekürzt". */
export const MAX_PAGES = {
  config: 2, leads: 20, calls: 20, offers: 10, payments: 10, errors: 1, campaigns: 3,
  // Seiten (#222): nur gelesen, wenn die jeweilige Seite offen ist.
  campaignCalls: 20, actions: 1, runs: 2, rules: 1, resolved: 1,
  // Seite Berufsgruppen (#284): ein Bericht je Monat, wenige Vorschläge je Monat.
  reports: 1, proposals: 3,
  // Kosten je Lead und Budget (#233), Seite „Kampagnen“.
  costRuns: 5,
  // Kachel „Gesprächsqualität“ (#313): Anrufe der letzten 8 Tage mit Qualitätsfeldern.
  qualityCalls: 20,
  // Seite „Termine“ (#833): Termine und Follow-ups, je höchstens 500 Datensätze.
  appointments: 5, followups: 5,
  // Seite „Auswertung“ (#834): alle Anrufe für Quote und Zuordnung, höchstens 2000 (wie die Seite „Kampagnen“).
  evaluationCalls: 20,
  // Seite „Preise und Ablauf“ (#840): aktive Kanäle höchstens 200; Pakete/Einkaufspreise/Abfrageliste wenige Zeilen; Einreichungen höchstens 300.
  pricingChannels: 2, packages: 1, purchasePrices: 1, questions: 1, submissions: 3,
  // Seite „Texte“ (#839): Leitfäden, Mail-Vorlagen, Marketing-Aussagen, je höchstens 300 Datensätze.
  texts: 3,
} as const;

/** Name der Abfrage der Quell-Läufe für die Kosten in "truncated". */
export const COST_RUNS_LABEL = 'Quell-Läufe (Kosten)';

const RECORD_ID = /^rec[A-Za-z0-9]{14}$/;
export const isRecordId = (value: unknown): value is string => typeof value === 'string' && RECORD_ID.test(value);

export class AirtableError extends Error {
  readonly status: number;
  readonly table: string;

  constructor(status: number, table: string, detail: string) {
    super(`Airtable ${status} (${table}): ${detail}`);
    this.name = 'AirtableError';
    this.status = status;
    this.table = table;
  }
}

type Fields = Record<string, unknown>;
interface AirtableRecord {
  id: string;
  fields: Fields;
}

export interface ClientOptions {
  token: string;
  baseId: string;
  apiUrl: string;
  /** Mindestabstand zwischen zwei Anfragen in Millisekunden; gilt über alle Clients dieser Instanz (takeTurn). */
  spacingMs: number;
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
}

interface ListOptions {
  fields: string[];
  filterByFormula?: string;
  sort?: { field: string; direction: 'asc' | 'desc' }[];
  maxRecords?: number;
  maxPages: number;
}

export interface Client {
  list(table: string, label: string, options: ListOptions): Promise<{ records: AirtableRecord[]; truncated: boolean }>;
  readonly requests: number;
}

// Gemeinsamer Takt für ALLE Airtable-Anfragen dieser Worker-Instanz: Grundstand, Seiten und jeder weitere Client.
// Jede Anfrage reserviert den nächsten freien Zeitpunkt (frühestens spacingMs nach dem Start der vorigen) und
// wartet mit ihrem eigenen Timer bis dahin. Geteilt werden nur Zahlen, keine Promises: Bricht eine Anfrage an den
// Worker ab, hängt keine andere an ihr. Zwei Personen oder zwei Seiten zur selben Zeit bleiben so zusammen unter
// der Grenze von Airtable. Nicht abgedeckt: mehrere Worker-Instanzen (sie teilen keinen Speicher) und alles
// andere, was dieselbe Base fragt (n8n).
let lastStartAt = Number.NEGATIVE_INFINITY;
/** Zeitpunkt, der sicher erreicht ist, auch wenn die Uhr ihn noch nicht zeigt (Date.now() rückt in Workers erst nach I/O vor). */
let reachedAt = Number.NEGATIVE_INFINITY;
let paceClock: () => number = () => Date.now();

/**
 * Nur für Tests: setzt den Takt zurück. Ohne Angabe steht die Uhr still; dann wartet jede Anfrage nach der
 * ersten genau spacingMs, und die Tests können die Wartezeiten vergleichen.
 */
export function resetPacingForTests(clock: () => number = () => 0): void {
  lastStartAt = Number.NEGATIVE_INFINITY;
  reachedAt = Number.NEGATIVE_INFINITY;
  paceClock = clock;
}

export async function takeTurn(spacingMs: number, sleep: (ms: number) => Promise<void>): Promise<void> {
  const now = Math.max(paceClock(), reachedAt);
  const startAt = Math.max(now, lastStartAt + spacingMs);
  lastStartAt = startAt; // reserviert, bevor gewartet wird: die nächste Anfrage rechnet schon damit
  if (startAt > now) {
    await sleep(startAt - now);
    reachedAt = Math.max(reachedAt, startAt);
  }
}

export function createClient(options: ClientOptions): Client {
  const doFetch = options.fetchImpl ?? fetch;
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  let requests = 0;

  return {
    get requests() {
      return requests;
    },
    async list(table, label, { maxPages, ...query }) {
      const records: AirtableRecord[] = [];
      let offset: string | undefined;
      for (let page = 0; page < maxPages; page += 1) {
        await takeTurn(options.spacingMs, sleep);
        requests += 1;
        let response: Response;
        try {
          // POST …/listRecords ist der dokumentierte Weg für lange Formeln und Feldlisten.
          response = await doFetch(`${options.apiUrl}/v0/${options.baseId}/${table}/listRecords`, {
            method: 'POST',
            headers: { Authorization: `Bearer ${options.token}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({ ...query, pageSize: PAGE_SIZE, ...(offset ? { offset } : {}) }),
            signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
          });
        } catch (error) {
          throw new AirtableError(0, label, error instanceof Error ? error.name : 'Netzwerkfehler');
        }
        if (!response.ok) {
          // Der Antworttext kann Feldnamen oder Formeln enthalten, aber kein Token; trotzdem nur den Fehlertyp weitergeben.
          let type = '';
          try {
            const body = (await response.json()) as { error?: { type?: string } | string };
            type = typeof body.error === 'string' ? body.error : body.error?.type ?? '';
          } catch {
            // Antwort war kein JSON: der Status reicht.
          }
          throw new AirtableError(response.status, label, type || response.statusText);
        }
        const body = (await response.json()) as { records?: AirtableRecord[]; offset?: string };
        records.push(...(body.records ?? []));
        offset = body.offset;
        if (!offset) return { records, truncated: false };
      }
      return { records, truncated: true };
    },
  };
}

// Airtable lässt leere Felder weg: ein fehlendes Feld ist "", 0 oder false.
const text = (f: Fields, name: string): string => (typeof f[name] === 'string' ? (f[name] as string) : '');
const num = (f: Fields, name: string): number => (typeof f[name] === 'number' && Number.isFinite(f[name]) ? (f[name] as number) : 0);
const flag = (f: Fields, name: string): boolean => f[name] === true;
const date = (f: Fields, name: string): string | null => (typeof f[name] === 'string' && f[name] ? (f[name] as string) : null);
/** Wie num, aber ein leeres Feld bleibt null: "keine Angabe" ist nicht 0. */
const numOrNull = (f: Fields, name: string): number | null => (typeof f[name] === 'number' && Number.isFinite(f[name]) ? (f[name] as number) : null);
/** Erste Record-ID einer Verknüpfung; n8n schreibt je Link genau einen Datensatz. */
const link = (f: Fields, name: string): string | null => {
  const value = f[name];
  return Array.isArray(value) && typeof value[0] === 'string' ? value[0] : null;
};
const links = (f: Fields, name: string): string[] => (Array.isArray(f[name]) ? (f[name] as unknown[]).filter((x): x is string => typeof x === 'string') : []);

export function toLead({ id, fields: f }: AirtableRecord, groupOf?: PhoneGroups | number): Lead {
  // Auch als `records.map(toLead)` brauchbar: map gibt als zweites Argument den Index mit, keine Gruppierung.
  // Ohne gemeinsame Gruppierung gibt es keine Gruppe (null): eine eigene je Lead gäbe jeder Nummer die 1,
  // und fremde Nummern sähen wie doppelte aus.
  const group: PhoneGroups = typeof groupOf === 'function' ? groupOf : () => null;
  return {
    id,
    firma: text(f, 'Firma'),
    status: text(f, 'Status'),
    nextStep: text(f, 'Nächster Schritt'),
    callbackAt: date(f, 'Rückruf am'),
    dialable: flag(f, 'Wählbar'),
    dnc: flag(f, 'DNC'),
    // Die Nummer selbst wird nicht behalten, nur ob sie wählbar ist (wie im Dispatcher).
    hasPhone: isDialablePhone(text(f, 'Telefon')),
    eligibility: text(f, 'Eligibility Status'),
    attempts: num(f, 'Versuche'),
    lastAttempt: date(f, 'Letzter Versuch'),
    nextAttempt: date(f, 'Nächster Versuch'),
    reservedUntil: date(f, 'Reserviert bis'),
    slot: Number.isInteger(f.Slot) ? (f.Slot as number) : null,
    note: text(f, 'Fehlernotiz'),
    test: flag(f, 'Testdaten'),
    campaign: Array.isArray(f.Kampagne) && typeof f.Kampagne[0] === 'string' ? (f.Kampagne[0] as string) : null,
    eligibilityReasons: text(f, 'Eligibility Gründe').split('\n').map((r) => r.trim()).filter(Boolean),
    checkedAt: date(f, 'Geprüft am'),
    reviewDecision: text(f, 'Prüfung Entscheidung'),
    phoneGroup: group(text(f, 'Telefon')),
    storedPhoneGroup: group(text(f, 'Telefon normalisiert')),
    companies: links(f, 'Firma (Datensatz)'),
    companyKey: text(f, 'Firmen-Schlüssel').trim(),
  };
}

// Pflichtangaben einer Kampagne: dieselben Grenzen wie campaignOk im Dispatcher („Select calls“) und
// agent/src/stepsales_agent/campaign.py. Produkt und Ziel werden nur geprüft, nicht behalten.
const CAMPAIGN_KEY = /^[A-Z0-9_]{3,40}$/;
// #243: eigene Rufnummer nur zusammen mit ihrem Trunk (`lineOk` im Dispatcher).
const lineOk = (number: string, trunk: string): boolean => (!number.trim() && !trunk.trim())
  || (/^[+]49[1-9][0-9]{4,12}$/.test(number.trim()) && /^ST_[A-Za-z0-9]{6,40}$/.test(trunk.trim()));
const okText = (value: string, max: number, required: boolean): boolean => (value.trim() ? value.trim().length <= max : !required);

export const toCampaign = ({ id, fields: f }: AirtableRecord): Campaign => ({
  id, status: text(f, 'Status'), start: date(f, 'Start'), end: date(f, 'Ende'), legalBasis: text(f, 'Rechtsgrundlage'),
  name: text(f, 'Kampagne'), key: text(f, 'Kampagnen-ID'), priority: numOrNull(f, 'Priorität'),
  lineShare: numOrNull(f, 'Anteil Leitungen %'), dailyLimit: numOrNull(f, 'Tageslimit Anrufe'), test: flag(f, 'Testdaten'),
  complete: CAMPAIGN_KEY.test(text(f, 'Kampagnen-ID').trim()) && okText(text(f, 'Kampagne'), 120, true)
    && okText(text(f, 'Produkt'), 600, true) && okText(text(f, 'Ziel'), 600, false)
    && lineOk(text(f, 'Rufnummer'), text(f, 'SIP-Trunk')),
});

export const toCall = ({ id, fields: f }: AirtableRecord): Call => ({
  id, start: date(f, 'Start'), outcome: text(f, 'Ergebnis'), agent: text(f, 'Agent'), test: flag(f, 'Testdaten'), campaign: link(f, 'Kampagne'),
});

export const toOffer = ({ id, fields: f }: AirtableRecord): Offer => ({
  id, status: text(f, 'Status'), finalPrice: num(f, 'Endpreis'), validUntil: date(f, 'Gültig bis'), test: flag(f, 'Testdaten'),
  campaign: link(f, 'Kampagne'), lead: link(f, 'Lead'), call: link(f, 'Anruf'), hasPrice: numOrNull(f, 'Endpreis') !== null,
});

export const toPayment = ({ id, fields: f }: AirtableRecord): Payment => ({
  id, status: text(f, 'Status'), expected: num(f, 'Betrag erwartet'), received: num(f, 'Betrag erhalten'), test: flag(f, 'Testdaten'),
  offer: link(f, 'Angebot'), lead: link(f, 'Lead'),
  hasExpected: numOrNull(f, 'Betrag erwartet') !== null, hasReceived: numOrNull(f, 'Betrag erhalten') !== null,
  paidAt: date(f, 'Bezahlt am'),
});

export const toErrorRow = ({ id, fields: f }: AirtableRecord): ErrorRow => ({
  id,
  time: date(f, 'Zeit'),
  level: text(f, 'Stufe'),
  source: text(f, 'Quelle'),
  workflow: text(f, 'Workflow'),
  short: text(f, 'Kurztext'),
  message: text(f, 'Meldung').slice(0, 500),
  leadId: text(f, 'Lead-ID'),
  callId: text(f, 'Call-ID'),
  alertSent: flag(f, 'Alert gesendet'),
  test: flag(f, 'Testdaten'),
});

const ERROR_FIELDS = ['Kurztext', 'Zeit', 'Stufe', 'Quelle', 'Workflow', 'Meldung', 'Lead-ID', 'Call-ID', 'Alert gesendet', 'Testdaten'];

/** Liest alles, was die Übersicht braucht: im Normalfall neun Anfragen. Die Seiten lesen ihre Tabellen zusätzlich (unten). */
export async function loadRaw(client: Client, now: Date): Promise<Raw> {
  const truncated: string[] = [];
  const all = async (table: string, label: string, options: ListOptions): Promise<AirtableRecord[]> => {
    const result = await client.list(table, label, options);
    if (result.truncated) truncated.push(label);
    return result.records;
  };

  const group = phoneGroups();
  const config: Record<string, string> = {};
  for (const { fields } of await all(TABLES.config, 'Config', { fields: ['Schlüssel', 'Wert'], maxPages: MAX_PAGES.config })) {
    const key = text(fields, 'Schlüssel');
    if (CONFIG_KEYS.has(key)) config[key] = text(fields, 'Wert').trim();
  }

  // #219: wie „Find offerable channels“ im Dispatcher. Höchstens ein Datensatz, nur das Feld Kanal;
  // Einkauf und Listenpreis stehen nur in der Formel.
  const offerable = await client.list(TABLES.channels, 'Kanäle', {
    fields: ['Kanal'], filterByFormula: 'AND({Aktiv}, {Einkauf netto} > 0, {Listenpreis SC} > 0, {Verkaufspreis netto} >= {Einkauf netto})', maxRecords: 1, maxPages: 1,
  });

  const leads = await all(TABLES.leads, 'Leads', {
    fields: [
      'Firma', 'Status', 'Nächster Schritt', 'Rückruf am', 'Wählbar', 'DNC', 'Telefon', 'Telefon normalisiert', 'Eligibility Status', 'Versuche',
      'Letzter Versuch', 'Nächster Versuch', 'Reserviert bis', 'Slot', 'Fehlernotiz', 'Testdaten', 'Kampagne',
      'Eligibility Gründe', 'Geprüft am', 'Prüfung Entscheidung', 'Firma (Datensatz)', 'Firmen-Schlüssel',
    ],
    maxPages: MAX_PAGES.leads,
  });
  const calls = await all(TABLES.calls, 'Anrufe', {
    fields: ['Start', 'Ergebnis', 'Agent', 'Testdaten', 'Kampagne'],
    // Ein Tag Puffer, die genaue Tagesgrenze zieht die Auswertung in der Zeitzone aus Config.
    filterByFormula: "IS_AFTER({Start}, DATEADD(NOW(), -8, 'days'))",
    maxPages: MAX_PAGES.calls,
  });
  const offers = await all(TABLES.offers, 'Angebote', {
    fields: ['Status', 'Endpreis', 'Gültig bis', 'Testdaten', 'Kampagne', 'Lead', 'Anruf'], maxPages: MAX_PAGES.offers,
  });
  const payments = await all(TABLES.payments, 'Zahlungen', {
    fields: ['Status', 'Betrag erwartet', 'Betrag erhalten', 'Testdaten', 'Angebot', 'Lead', 'Bezahlt am'], maxPages: MAX_PAGES.payments,
  });
  const errors = await all(TABLES.errors, 'Fehler-Log', {
    fields: ERROR_FIELDS,
    filterByFormula: 'NOT({Erledigt})',
    sort: [{ field: 'Zeit', direction: 'desc' }],
    maxPages: MAX_PAGES.errors,
  });
  // #840: offene Einreichungen nach der Zahlung für „Braucht dich“; keine Antworten, Dateien, Tokens oder Links.
  const submissions = await all(TABLES.submissions, 'Einreichungen', {
    fields: ['Status', 'Eingeladen am', 'Erinnert am', 'Eingereicht am', 'Bestätigt am', 'Testdaten', 'Notiz Team'],
    maxPages: MAX_PAGES.submissions,
  });

  // Alle Kampagnen, auch Entwurf, Pausiert und Beendet: die Seite „Kampagnen“ zeigt sie (#222).
  // Ob eine Kampagne läuft, rechnet summary.ts aus Status, Zeitraum und Rechtsgrundlage.
  // Feste Reihenfolge, damit eine Kürzung bei jedem Abruf dieselben Kampagnen trifft.
  const campaignQuery = {
    // Produkt und Ziel nur für die Prüfung der Pflichtangaben (#524, M21); sie verlassen toCampaign nicht.
    fields: ['Kampagne', 'Kampagnen-ID', 'Status', 'Start', 'Ende', 'Priorität', 'Anteil Leitungen %', 'Tageslimit Anrufe', 'Rechtsgrundlage', 'Testdaten', 'Produkt', 'Ziel', 'Rufnummer', 'SIP-Trunk'],
    sort: [{ field: 'Kampagnen-ID', direction: 'asc' as const }],
    maxPages: MAX_PAGES.campaigns,
  };
  let campaigns = await all(TABLES.campaigns, 'Kampagnen', campaignQuery);
  if (truncated.includes('Kampagnen')) {
    // Die Seitengrenze darf nie eine Kampagne kosten, die gewählt werden kann: sonst gälten ihre Leads in der
    // Übersicht als nicht wählbar. Deshalb diese Kampagnen eigens lesen (die Abfrage vor #222) und voranstellen.
    // Nur in diesem Fall kostet der Grundstand mehr als eine Anfrage für die Kampagnen.
    const dialable = await client.list(TABLES.campaigns, 'Kampagnen', { ...campaignQuery, filterByFormula: "OR({Status}='Aktiv', {Status}='Test')" });
    // Auch diese Abfrage hat eine Seitengrenze (über 300 wählbare Kampagnen): dann eigens melden (#222).
    if (dialable.truncated) truncated.push('Kampagnen (wählbar)');
    const first = new Set(dialable.records.map((record) => record.id));
    campaigns = [...dialable.records, ...campaigns.filter((record) => !first.has(record.id))];
  }

  return {
    fetchedAt: now.toISOString(),
    config,
    leads: leads.map((record) => toLead(record, group)),
    calls: calls.map(toCall),
    offers: offers.map(toOffer),
    payments: payments.map(toPayment),
    errors: errors.map(toErrorRow),
    submissions: submissions.map(toSubmission),
    campaigns: campaigns.map(toCampaign),
    noOfferableChannel: offerable.records.length === 0,
    truncated,
  };
}


/** Einreichungen für Übersicht und Seite „Preise und Ablauf“ (#840): nur Eckdaten, keine Personendaten. */
export const toSubmission = ({ id, fields: f }: AirtableRecord): Submission => ({
  id,
  status: text(f, 'Status'),
  invitedAt: date(f, 'Eingeladen am'),
  remindedAt: date(f, 'Erinnert am'),
  submittedAt: date(f, 'Eingereicht am'),
  confirmedAt: date(f, 'Bestätigt am'),
  test: flag(f, 'Testdaten'),
  note: text(f, 'Notiz Team').slice(0, 500),
});

export function priceVersion(value: number | null): string {
  const canonical = value === null || !Number.isFinite(value) ? '' : String(value);
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < canonical.length; i += 1) {
    const c = canonical.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ c, 0x85ebca6b) >>> 0;
  }
  return h1.toString(16).padStart(8, '0') + h2.toString(16).padStart(8, '0');
}

export async function loadPricingExtra(client: Client, now: Date): Promise<PricingExtra> {
  const truncated: string[] = [];
  // Nur aktive Kanäle: Der Preis eines inaktiven wirkt auf kein Angebot (#896).
  const channelsRaw = await client.list(TABLES.channels, 'Kanäle', {
    fields: ['Kanal', 'Laufzeit Tage', 'Verkaufspreis netto', 'Einkauf netto', 'Listenpreis SC', 'Max Rabatt %'],
    filterByFormula: '{Aktiv}',
    sort: [{ field: 'Kanal', direction: 'asc' }],
    maxPages: MAX_PAGES.pricingChannels,
  });
  if (channelsRaw.truncated) truncated.push('Kanäle');
  const packagesRaw = await client.list(TABLES.packages, 'Pakete', {
    fields: ['Paket-ID', 'Name', 'Leistungen', 'Laufzeit Tage', 'Listenpreis netto', 'Max Rabatt', 'Einkauf netto', 'Marge bei Max-Rabatt', 'Aktiv', 'Platzhalter', 'Reihenfolge'],
    sort: [{ field: 'Reihenfolge', direction: 'asc' }],
    maxPages: MAX_PAGES.packages,
  });
  if (packagesRaw.truncated) truncated.push('Pakete');
  const purchaseRaw = await client.list(TABLES.purchasePrices, 'Einkaufspreise', {
    fields: ['Leistung', 'Art', 'Einkaufspreis netto', 'Laufzeit Tage', 'Notiz'],
    sort: [{ field: 'Leistung', direction: 'asc' }],
    maxPages: MAX_PAGES.purchasePrices,
  });
  if (purchaseRaw.truncated) truncated.push('Einkaufspreise');
  const questionsRaw = await client.list(TABLES.questions, 'Abfrageliste', {
    fields: ['Frage', 'Reihenfolge', 'Typ', 'Pflicht', 'Aktiv', 'Hilfetext', 'Auswahloptionen', 'Platzhalter'],
    sort: [{ field: 'Reihenfolge', direction: 'asc' }],
    maxPages: MAX_PAGES.questions,
  });
  if (questionsRaw.truncated) truncated.push('Abfrageliste');
  const submissionsRaw = await client.list(TABLES.submissions, 'Einreichungen', {
    fields: ['Status', 'Eingeladen am', 'Erinnert am', 'Eingereicht am', 'Bestätigt am', 'Testdaten', 'Notiz Team'],
    sort: [{ field: 'Eingereicht am', direction: 'desc' }],
    maxPages: MAX_PAGES.submissions,
  });
  if (submissionsRaw.truncated) truncated.push('Einreichungen');
  const channels: PricingChannel[] = channelsRaw.records.map(({ id, fields: f }) => {
    const price = numOrNull(f, 'Verkaufspreis netto');
    const cost = numOrNull(f, 'Einkauf netto');
    const marketPrice = numOrNull(f, 'Listenpreis SC');
    return {
      id, name: text(f, 'Kanal'), durationDays: numOrNull(f, 'Laufzeit Tage'), price, cost, marketPrice, maxDiscount: numOrNull(f, 'Max Rabatt %'),
      offerable: cost !== null && cost > 0 && marketPrice !== null && marketPrice > 0 && price !== null && price >= cost,
      version: priceVersion(price),
    };
  });
  const packages: PricingPackage[] = packagesRaw.records.map(({ id, fields: f }) => ({
    id, packageId: text(f, 'Paket-ID'), name: text(f, 'Name'), durationDays: numOrNull(f, 'Laufzeit Tage'),
    price: numOrNull(f, 'Listenpreis netto'), cost: numOrNull(f, 'Einkauf netto'), maxDiscount: numOrNull(f, 'Max Rabatt'), margin: numOrNull(f, 'Marge bei Max-Rabatt'),
    active: flag(f, 'Aktiv'), placeholder: flag(f, 'Platzhalter'), order: numOrNull(f, 'Reihenfolge'),
  }));
  const purchasePrices: PricingPurchase[] = purchaseRaw.records.map(({ id, fields: f }) => ({
    id, service: text(f, 'Leistung'), type: text(f, 'Art'), price: numOrNull(f, 'Einkaufspreis netto'), durationDays: numOrNull(f, 'Laufzeit Tage'),
    note: text(f, 'Notiz').slice(0, 500),
  }));
  const questions: PricingQuestion[] = questionsRaw.records.map(({ id, fields: f }) => ({
    id, question: text(f, 'Frage'), order: numOrNull(f, 'Reihenfolge'), type: text(f, 'Typ'), required: flag(f, 'Pflicht'),
    active: flag(f, 'Aktiv'), placeholder: flag(f, 'Platzhalter'), help: text(f, 'Hilfetext'),
    options: text(f, 'Auswahloptionen').split(/\r?\n/).map((line) => line.trim()).filter(Boolean),
  }));
  const submissions: PricingSubmission[] = submissionsRaw.records.map(toSubmission);
  return { fetchedAt: now.toISOString(), channels, packages, purchasePrices, questions, submissions, truncated };
}

// ---- Seiten Kampagnen, Scraping, Fehler und Alerts (#222) ----
// Jede Funktion liest nur, wenn die Seite offen ist, und über denselben Client wie loadRaw:
// die Anfragen bleiben nacheinander und mit Abstand.

export const toCampaignCall = ({ id, fields: f }: AirtableRecord): CampaignCall => ({
  id, start: date(f, 'Start'), outcome: text(f, 'Ergebnis'), test: flag(f, 'Testdaten'), campaign: link(f, 'Kampagne'),
  lead: link(f, 'Lead'), durationSec: numOrNull(f, 'Dauer Sek'), type: text(f, 'Typ'), agent: text(f, 'Agent'), callId: text(f, 'Call-ID'),
});

export const toAction = ({ id, fields: f }: AirtableRecord): Action => ({
  id, name: text(f, 'Aktion'), campaign: link(f, 'Kampagne'), active: flag(f, 'Aktiv'), percent: numOrNull(f, 'Prozent'),
  kind: text(f, 'Art'), level: text(f, 'Gilt für'), from: date(f, 'Gültig von'), to: date(f, 'Gültig bis'),
});

export const toRun = ({ id, fields: f }: AirtableRecord): SourceRun => ({
  id,
  source: text(f, 'Quelle'),
  provider: text(f, 'Provider'),
  status: text(f, 'Status'),
  started: date(f, 'Gestartet'),
  finished: date(f, 'Beendet'),
  read: numOrNull(f, 'Anzeigen gelesen'),
  valid: numOrNull(f, 'Anzeigen gültig'),
  available: numOrNull(f, 'Anzeigen vorhanden'),
  costUsd: numOrNull(f, 'Kosten USD'),
  capUsd: numOrNull(f, 'Kostendeckel USD'),
  creditsPlanned: numOrNull(f, 'Credits geplant'),
  creditsMoved: numOrNull(f, 'Credits umgelegt'),
  creditsUsed: numOrNull(f, 'Credits verbraucht'),
  pot: text(f, 'Topf'),
  campaign: link(f, 'Kampagne'),
  error: text(f, 'Fehler').slice(0, 300),
  test: flag(f, 'Testdaten'),
});

export const toCostRun = ({ id, fields: f }: AirtableRecord): CostRun => ({
  id, provider: text(f, 'Provider'), started: date(f, 'Gestartet'), costUsd: numOrNull(f, 'Kosten USD'),
  creditsUsed: numOrNull(f, 'Credits verbraucht'), campaign: link(f, 'Kampagne'), test: flag(f, 'Testdaten'),
});

export const toRule = ({ id, fields: f }: AirtableRecord): LeadRule => ({
  id,
  name: text(f, 'Regel'),
  campaign: link(f, 'Kampagne'),
  active: flag(f, 'Aktiv'),
  scraping: flag(f, 'Scraping aktiv'),
  supplier: text(f, 'Lieferant') || 'apify',
  sources: links(f, 'Quellen'),
  ageFrom: numOrNull(f, 'Anzeige Alter von Tage'),
  ageTo: numOrNull(f, 'Anzeige Alter bis Tage'),
  limitPerRun: numOrNull(f, 'Limit Anzeigen je Lauf'),
  capRunUsd: numOrNull(f, 'Kostendeckel USD je Lauf'),
  capMonthUsd: numOrNull(f, 'Kostendeckel USD je Monat'),
  schedule: text(f, 'Zeitplan'),
});

/**
 * Seite „Kampagnen“ und Historie eines Leads: alle Anrufe (neueste zuerst, bis zur Seitengrenze) und die Aktionen.
 * Die Historie nimmt die Anrufe aus diesem Stand: so entsteht keine Abfrage je Lead und keine Formel aus einer Eingabe.
 */
export async function loadCampaignExtra(client: Client, now: Date): Promise<CampaignExtra> {
  const truncated: string[] = [];
  const calls = await client.list(TABLES.calls, 'Anrufe (Kampagnen)', {
    fields: ['Start', 'Ergebnis', 'Testdaten', 'Kampagne', 'Lead', 'Dauer Sek', 'Typ', 'Agent', 'Call-ID'],
    sort: [{ field: 'Start', direction: 'desc' }],
    maxPages: MAX_PAGES.campaignCalls,
  });
  if (calls.truncated) truncated.push('Anrufe (Kampagnen)');
  const actions = await client.list(TABLES.actions, 'Aktionen', {
    fields: ['Aktion', 'Kampagne', 'Aktiv', 'Prozent', 'Art', 'Gilt für', 'Gültig von', 'Gültig bis'], maxPages: MAX_PAGES.actions,
  });
  if (actions.truncated) truncated.push('Aktionen');
  // #233: Kosten je Lead und Budget. Nur die Kostenfelder, neueste zuerst; gekürzt = Summen sind Untergrenzen.
  // Ein Lesefehler hier hält Kampagnen-Seite und Lead-Historie nicht auf: runs = null, die Kostenzahlen fehlen dann.
  // Es ist die letzte Anfrage dieser Funktion; nach ihr folgt keine weitere, auch nicht nach einem 429.
  let runs: CostRun[] | null = null;
  try {
    const result = await client.list(TABLES.runs, COST_RUNS_LABEL, {
      fields: ['Provider', 'Gestartet', 'Kosten USD', 'Credits verbraucht', 'Kampagne', 'Testdaten'],
      sort: [{ field: 'Gestartet', direction: 'desc' }],
      maxPages: MAX_PAGES.costRuns,
    });
    if (result.truncated) truncated.push(COST_RUNS_LABEL);
    runs = result.records.map(toCostRun);
  } catch (error) {
    // Auch Zeitüberschreitung oder Netzfehler: die Kosten fehlen dann, die Seite lädt.
    console.log(JSON.stringify({
      message: 'airtable_cost_runs', ok: false, status: error instanceof AirtableError ? error.status : 0, error: error instanceof Error ? error.name : 'unknown',
    }));
  }
  return {
    fetchedAt: now.toISOString(),
    calls: calls.records.map(toCampaignCall),
    actions: actions.records.map(toAction),
    runs,
    truncated,
  };
}

/** Name der Abfrage der Anrufe mit Qualitätsfeldern in "truncated" (#313). */
export const QUALITY_CALLS_LABEL = 'Anrufe (Qualität)';

export const toQualityCall = ({ id, fields: f }: AirtableRecord): QualityCall => ({
  id,
  start: date(f, 'Start'),
  agent: text(f, 'Agent'),
  type: text(f, 'Typ'),
  test: flag(f, 'Testdaten'),
  hasSessionId: text(f, 'LiveKit Session-ID') !== '',
  responseMedianMs: numOrNull(f, 'Antwortzeit Median ms'),
  responseMaxMs: numOrNull(f, 'Antwortzeit Max ms'),
  responseMeasurements: numOrNull(f, 'Antwortzeit Messwerte'),
  assistantMessages: numOrNull(f, 'Antworten Agentin'),
  overlaps: numOrNull(f, 'Überlappungen'),
  toolErrors: numOrNull(f, 'Tool-Fehler'),
  toolFailures: numOrNull(f, 'Tool-Ausfälle'),
});

/**
 * Kachel „Gesprächsqualität“ (#313): Anrufe der letzten 8 Tage mit den acht Qualitätsfeldern, nur die
 * Eckdaten und Zahlen (keine Session-ID, keine Zusammenfassung). Eine zusätzliche Airtable-Anfrage je
 * 60-Sekunden-Stand, nur wenn die Übersicht offen ist. Fehlen die Felder in Airtable noch (422), liefert
 * die Abfrage readable: false; die Übersicht bleibt davon unberührt, die Kachel bleibt dann aus.
 */
export async function loadCallQualityExtra(client: Client, now: Date): Promise<CallQualityExtra> {
  try {
    const calls = await client.list(TABLES.calls, QUALITY_CALLS_LABEL, {
      fields: [
        'Start', 'Agent', 'Typ', 'Testdaten', 'LiveKit Session-ID', 'Antwortzeit Median ms', 'Antwortzeit Max ms',
        'Antwortzeit Messwerte', 'Antworten Agentin', 'Überlappungen', 'Tool-Fehler', 'Tool-Ausfälle',
      ],
      filterByFormula: "IS_AFTER({Start}, DATEADD(NOW(), -8, 'days'))",
      maxPages: MAX_PAGES.qualityCalls,
    });
    return {
      fetchedAt: now.toISOString(),
      calls: calls.records.map(toQualityCall),
      truncated: calls.truncated ? [QUALITY_CALLS_LABEL] : [],
      readable: true,
    };
  } catch (error) {
    // Vor dem Anlegen der Felder lehnt Airtable die Feldliste mit 422 ab. Das ist kein Ausfall der Base:
    // nicht sperren, nur die Kachel bleibt aus. Andere Fehler (429, 5xx, Netz) gehen an refresh() wie bisher.
    if (error instanceof AirtableError && error.status === 422) {
      return { fetchedAt: now.toISOString(), calls: [], truncated: [], readable: false };
    }
    throw error;
  }
}

/** Seite „Scraping“: die neuesten Quell-Läufe und die Lead-Regeln mit ihren Grenzen. */
export async function loadScrapingExtra(client: Client, now: Date): Promise<ScrapingExtra> {
  const truncated: string[] = [];
  const runs = await client.list(TABLES.runs, 'Quell-Läufe', {
    fields: [
      'Quelle', 'Provider', 'Status', 'Gestartet', 'Beendet', 'Anzeigen gelesen', 'Anzeigen gültig', 'Anzeigen vorhanden', 'Kosten USD',
      'Kostendeckel USD', 'Credits geplant', 'Credits umgelegt', 'Credits verbraucht', 'Topf', 'Kampagne', 'Fehler', 'Testdaten',
    ],
    sort: [{ field: 'Gestartet', direction: 'desc' }],
    maxPages: MAX_PAGES.runs,
  });
  if (runs.truncated) truncated.push('Quell-Läufe');
  const rules = await client.list(TABLES.rules, 'Lead-Regeln', {
    fields: [
      'Regel', 'Kampagne', 'Aktiv', 'Scraping aktiv', 'Lieferant', 'Quellen', 'Anzeige Alter von Tage', 'Anzeige Alter bis Tage',
      'Limit Anzeigen je Lauf', 'Kostendeckel USD je Lauf', 'Kostendeckel USD je Monat', 'Zeitplan',
    ],
    maxPages: MAX_PAGES.rules,
  });
  if (rules.truncated) truncated.push('Lead-Regeln');
  return { fetchedAt: now.toISOString(), runs: runs.records.map(toRun), rules: rules.records.map(toRule), truncated };
}

const toAppointment = ({ id, fields: f }: AirtableRecord): Appointment => ({
  id, key: text(f, 'Termin-ID'), start: date(f, 'Start'), durationMin: typeof f['Dauer Min'] === 'number' ? f['Dauer Min'] : null,
  execution: text(f, 'Durchführung'), status: text(f, 'Status'), lead: link(f, 'Lead'), test: flag(f, 'Testdaten'),
});

const toFollowUp = ({ id, fields: f }: AirtableRecord): FollowUp => ({
  id, key: text(f, 'FU-ID'), stage: text(f, 'Stufe'), status: text(f, 'Status'), scheduledAt: date(f, 'Geplant für'),
  sentAt: date(f, 'Gesendet am'), lead: link(f, 'Lead'), test: flag(f, 'Testdaten'),
});

/** Seite „Termine“ (#833): Termine und Follow-ups. `Empfänger`, `Fehler` und `Kontext für Agent` werden nicht gelesen. */
export async function loadScheduleExtra(client: Client, now: Date): Promise<ScheduleExtra> {
  const truncated: string[] = [];
  const appointments = await client.list(TABLES.appointments, 'Termine', {
    fields: ['Termin-ID', 'Start', 'Dauer Min', 'Durchführung', 'Status', 'Lead', 'Testdaten'],
    sort: [{ field: 'Start', direction: 'asc' }],
    maxPages: MAX_PAGES.appointments,
  });
  if (appointments.truncated) truncated.push('Termine');
  const followups = await client.list(TABLES.followups, 'Follow-ups', {
    fields: ['FU-ID', 'Stufe', 'Status', 'Geplant für', 'Gesendet am', 'Lead', 'Testdaten'],
    sort: [{ field: 'Geplant für', direction: 'asc' }],
    maxPages: MAX_PAGES.followups,
  });
  if (followups.truncated) truncated.push('Follow-ups');
  return {
    fetchedAt: now.toISOString(), appointments: appointments.records.map(toAppointment), followups: followups.records.map(toFollowUp), truncated,
  };
}

/** Seite „Fehler und Alerts“: erledigte Einträge der letzten 7 Tage (die offenen stehen schon in Raw). */
export async function loadAlertsExtra(client: Client, now: Date): Promise<AlertsExtra> {
  const resolved = await client.list(TABLES.errors, 'Fehler-Log (erledigt)', {
    fields: ERROR_FIELDS,
    filterByFormula: "AND({Erledigt}, IS_AFTER({Zeit}, DATEADD(NOW(), -7, 'days')))",
    sort: [{ field: 'Zeit', direction: 'desc' }],
    maxPages: MAX_PAGES.resolved,
  });
  return { fetchedAt: now.toISOString(), resolved: resolved.records.map(toErrorRow), truncated: resolved.truncated ? ['Fehler-Log (erledigt)'] : [] };
}

// ---- Seite Auswertung (#834) ----

/** Name der Abfrage der Anrufe für die Auswertung in "truncated". */
export const EVALUATION_CALLS_LABEL = 'Anrufe (Auswertung)';

export const toEvaluationCall = ({ id, fields: f }: AirtableRecord): EvaluationCall => ({
  id,
  start: date(f, 'Start'),
  agent: text(f, 'Agent'),
  type: text(f, 'Typ'),
  test: flag(f, 'Testdaten'),
  campaign: link(f, 'Kampagne'),
  outcome: text(f, 'Ergebnis'),
  durationSec: numOrNull(f, 'Dauer Sek'),
  objection: text(f, 'Einwand-Typ'),
  responseMedianMs: numOrNull(f, 'Antwortzeit Median ms'),
  responseMaxMs: numOrNull(f, 'Antwortzeit Max ms'),
  responseMeasurements: numOrNull(f, 'Antwortzeit Messwerte'),
  assistantMessages: numOrNull(f, 'Antworten Agentin'),
  overlaps: numOrNull(f, 'Überlappungen'),
  toolErrors: numOrNull(f, 'Tool-Fehler'),
  toolFailures: numOrNull(f, 'Tool-Ausfälle'),
  promptVersion: text(f, 'Prompt-Version'),
});

/** Dieselben Felder plus Gesprächsinhalt; `Testdaten` bleibt zur Prüfung erhalten, verlässt die Antwort nicht. */
export const toEvaluationCallRecord = (record: AirtableRecord): EvaluationCallRecord => ({
  ...toEvaluationCall(record),
  callId: text(record.fields, 'Call-ID'),
  summary: text(record.fields, 'Zusammenfassung'),
  langfuseUrl: text(record.fields, 'Langfuse Trace'),
});

/**
 * Seite „Auswertung": alle Anrufe (neueste zuerst) mit Eckdaten, Kampagne (#838) und erklärenden Werten (#837).
 * `Zusammenfassung`, `Langfuse Trace` und `Call-ID` werden hier absichtlich nicht gelesen; die kommen erst
 * beim Öffnen eines einzelnen Anrufs (`loadEvaluationCallDetail`). Angebote mit `Anruf`-Verknüpfung und
 * Zahlungen kommen aus dem Grundstand.
 */
export async function loadEvaluationExtra(client: Client, now: Date): Promise<EvaluationExtra> {
  const calls = await client.list(TABLES.calls, EVALUATION_CALLS_LABEL, {
    fields: [
      'Start', 'Agent', 'Typ', 'Testdaten', 'Kampagne', 'Ergebnis', 'Dauer Sek', 'Einwand-Typ', 'Antwortzeit Median ms',
      'Antwortzeit Max ms', 'Antwortzeit Messwerte', 'Antworten Agentin', 'Überlappungen', 'Tool-Fehler', 'Tool-Ausfälle', 'Prompt-Version',
    ],
    sort: [{ field: 'Start', direction: 'desc' }],
    maxPages: MAX_PAGES.evaluationCalls,
  });
  return {
    fetchedAt: now.toISOString(),
    calls: calls.records.map(toEvaluationCall),
    truncated: calls.truncated ? [EVALUATION_CALLS_LABEL] : [],
  };
}

/** Name der Einzelabfrage eines Anrufs in "truncated" (für die Seite „Auswertung“, #837). */
export const EVALUATION_CALL_DETAIL_LABEL = 'Anruf (Auswertung)';

/** Name der Terminabfrage eines Anrufs in "truncated". */
export const EVALUATION_APPOINTMENTS_LABEL = 'Termine (Auswertung)';

/**
 * Ein Anruf mit Zusammenfassung, Langfuse-Link und Call-ID sowie die Termine zu diesem Anruf (#837).
 * Wird erst beim Öffnen eines einzelnen Anrufs gelesen; keine Nummer, kein Lead, kein Gesprächstranskript.
 * Filtert die Antworten zusätzlich in JavaScript auf die gesuchte Kennung, damit ein Ersatzdienst ohne
 * Formelunterstützung keine fremden Daten liefert. null = Anruf nicht gefunden oder Testdaten.
 */
export async function loadEvaluationCallDetail(
  client: Client, callId: string,
): Promise<{ call: EvaluationCallRecord; appointments: EvaluationAppointment[]; truncated: string[] } | null> {
  const truncated: string[] = [];
  const calls = await client.list(TABLES.calls, EVALUATION_CALL_DETAIL_LABEL, {
    fields: [
      'Start', 'Agent', 'Typ', 'Testdaten', 'Ergebnis', 'Dauer Sek', 'Einwand-Typ', 'Antwortzeit Median ms',
      'Antwortzeit Max ms', 'Antwortzeit Messwerte', 'Antworten Agentin', 'Überlappungen', 'Tool-Fehler', 'Tool-Ausfälle',
      'Prompt-Version', 'Call-ID', 'Zusammenfassung', 'Langfuse Trace',
    ],
    filterByFormula: `RECORD_ID()='${callId}'`,
    maxPages: 1,
  });
  if (calls.truncated) truncated.push(EVALUATION_CALL_DETAIL_LABEL);
  const record = calls.records.find((r) => r.id === callId);
  if (!record) return null;
  const call = toEvaluationCallRecord(record);
  if (call.test) return null;
  const appointments = await client.list(TABLES.appointments, EVALUATION_APPOINTMENTS_LABEL, {
    fields: ['Start', 'Status', 'Durchführung', 'Erstgespräch', 'Testdaten'],
    filterByFormula: `FIND('${callId}', ARRAYJOIN({Erstgespräch}))`,
    maxPages: 1,
  });
  if (appointments.truncated) truncated.push(EVALUATION_APPOINTMENTS_LABEL);
  const mapped: EvaluationAppointment[] = appointments.records
    .map(({ id, fields: f }) => ({
      id,
      start: date(f, 'Start'),
      status: text(f, 'Status'),
      execution: text(f, 'Durchführung'),
      test: flag(f, 'Testdaten'),
      call: link(f, 'Erstgespräch'),
    }))
    .filter((a) => !a.test && a.call === callId);
  return { call, appointments: mapped, truncated };
}

// ---- Seite Berufsgruppen (#284, ADR-0031) ----

/** Höchstlängen für freien Text aus Airtable: Die Seite zeigt den Anfang, der ganze Text steht in Airtable. */
export const REPORT_SUMMARY_MAX = 4000;
export const PROPOSAL_TEXT_MAX = 600;
export const TERMS_MAX = 200;
export const TERM_MAX_LENGTH = 80;

export const toReport = ({ id, fields: f }: AirtableRecord): JobReport => ({
  id, name: text(f, 'Bericht'), createdAt: date(f, 'Erstellt am'), dataDate: date(f, 'Datenstand Indeed'), stale: flag(f, 'Indeed veraltet'),
  summary: text(f, 'Kurzfassung').slice(0, REPORT_SUMMARY_MAX), credits: numOrNull(f, 'TheirStack-Credits'),
});

export const toProposal = ({ id, fields: f }: AirtableRecord): Proposal => ({
  id,
  term: text(f, 'Begriff').slice(0, TERM_MAX_LENGTH),
  kind: text(f, 'Art'),
  rule: link(f, 'Lead-Regel'),
  group: text(f, 'Berufsgruppe'),
  reason: text(f, 'Begründung').slice(0, PROPOSAL_TEXT_MAX),
  metrics: text(f, 'Kennzahlen').slice(0, PROPOSAL_TEXT_MAX),
  dataDate: date(f, 'Datenstand'),
  status: text(f, 'Status'),
  expires: date(f, 'Verfällt am'),
  decidedAt: date(f, 'Entschieden am'),
  implementedAt: date(f, 'Umgesetzt am'),
});

/** Ein Begriff je Zeile, wie ihn die Suche liest (airtable/schema.md, Lead-Regeln.Suchbegriffe); leere Zeilen zählen nicht. */
export const toRuleTerms = ({ id, fields: f }: AirtableRecord): RuleTerms => ({
  id,
  name: text(f, 'Regel'),
  campaign: link(f, 'Kampagne'),
  terms: text(f, 'Suchbegriffe').split(/\r?\n/).map((term) => term.trim()).filter(Boolean).slice(0, TERMS_MAX).map((term) => term.slice(0, TERM_MAX_LENGTH)),
});

/** Name der Abfrage der offenen Vorschläge für die Übersicht in Meldungen und im Log. */
export const OPEN_PROPOSALS_LABEL = 'Suchbegriff-Vorschläge (offen)';

/**
 * Zahl der offenen Vorschläge für die Übersicht (#284): eine Anfrage, nur das Feld `Status`, höchstens 100 Zeilen.
 * `capped`: Es gibt mehr als 100 offene Vorschläge; die Zahl ist dann eine Untergrenze. Wie oft gelesen wird,
 * regelt page-routes.ts (höchstens alle 3 Stunden).
 */
export async function loadOpenProposals(client: Client): Promise<{ count: number; capped: boolean }> {
  const open = await client.list(TABLES.proposals, OPEN_PROPOSALS_LABEL, {
    fields: ['Status'], filterByFormula: "{Status}='vorgeschlagen'", maxPages: 1,
  });
  return { count: open.records.length, capped: open.truncated };
}

/**
 * Seite „Berufsgruppen“: Monatsberichte (neueste zuerst), Vorschläge zu den Suchbegriffen und die Suchbegriffe je
 * Lead-Regel. Drei Anfragen, nur wenn die Seite offen ist. „Entschieden von“ und „Notiz“ werden nicht gelesen.
 */
export async function loadJobGroupsExtra(client: Client, now: Date): Promise<JobGroupsExtra> {
  const truncated: string[] = [];
  const reports = await client.list(TABLES.reports, 'Berufsgruppen-Berichte', {
    fields: ['Bericht', 'Erstellt am', 'Datenstand Indeed', 'Indeed veraltet', 'Kurzfassung', 'TheirStack-Credits'],
    sort: [{ field: 'Erstellt am', direction: 'desc' }],
    maxPages: MAX_PAGES.reports,
  });
  if (reports.truncated) truncated.push('Berufsgruppen-Berichte');
  const proposals = await client.list(TABLES.proposals, 'Suchbegriff-Vorschläge', {
    fields: [
      'Begriff', 'Art', 'Lead-Regel', 'Berufsgruppe', 'Begründung', 'Kennzahlen', 'Datenstand', 'Status', 'Verfällt am', 'Entschieden am', 'Umgesetzt am',
    ],
    // Die Tabelle wächst mit jedem Monat. Über der Seitengrenze sollen die neuesten bleiben: Die Tabelle hat kein
    // Anlagedatum, „Verfällt am“ liegt bei neuen Vorschlägen am weitesten in der Zukunft. Die Kürzung wird gemeldet.
    sort: [{ field: 'Verfällt am', direction: 'desc' }],
    maxPages: MAX_PAGES.proposals,
  });
  if (proposals.truncated) truncated.push('Suchbegriff-Vorschläge');
  const rules = await client.list(TABLES.rules, 'Lead-Regeln (Suchbegriffe)', { fields: ['Regel', 'Kampagne', 'Suchbegriffe'], maxPages: MAX_PAGES.rules });
  if (rules.truncated) truncated.push('Lead-Regeln (Suchbegriffe)');
  return {
    fetchedAt: now.toISOString(), reports: reports.records.map(toReport), proposals: proposals.records.map(toProposal),
    rules: rules.records.map(toRuleTerms), truncated,
  };
}


// ---- Seite Texte (#839): Leitfäden, Mail-Vorlagen, Marketing-Aussagen ----

export async function loadTextsExtra(client: Client, now: Date): Promise<TextsExtra> {
  const truncated: string[] = [];
  const leitfaeden = await client.list(TABLES.leitfaeden, 'Leitfäden', {
    fields: ['Leitfaden', 'Einsatz', 'Status', 'Version', 'Ziel', 'Einstieg', 'Fragen', 'Positionierung', 'Einwände', 'Verboten'],
    sort: [{ field: 'Leitfaden', direction: 'asc' }],
    maxPages: MAX_PAGES.texts,
  });
  if (leitfaeden.truncated) truncated.push('Leitfäden');
  const mails = await client.list(TABLES.mailTemplates, 'Mail-Vorlagen', {
    fields: ['Vorlagen-ID', 'Zweck', 'Betreff', 'Text', 'Aktiv'],
    sort: [{ field: 'Vorlagen-ID', direction: 'asc' }],
    maxPages: MAX_PAGES.texts,
  });
  if (mails.truncated) truncated.push('Mail-Vorlagen');
  const statements = await client.list(TABLES.statements, 'Marketing-Aussagen', {
    fields: ['Aussage', 'Art', 'Quelle Name', 'Quelle URL', 'Gültig bis', 'Aktiv'],
    sort: [{ field: 'Aussage', direction: 'asc' }],
    maxPages: MAX_PAGES.texts,
  });
  if (statements.truncated) truncated.push('Marketing-Aussagen');
  const entries: TextEntry[] = [];
  for (const { id, fields: f } of leitfaeden.records) {
    const fields = {
      ziel: text(f, 'Ziel'), einstieg: text(f, 'Einstieg'), fragen: text(f, 'Fragen'),
      positionierung: text(f, 'Positionierung'), einwaende: text(f, 'Einwände'), verboten: text(f, 'Verboten'),
    };
    entries.push({
      id, kind: 'leitfaden', title: text(f, 'Leitfaden') || id,
      meta: [text(f, 'Einsatz'), text(f, 'Status'), text(f, 'Version')].filter(Boolean).join(' · '),
      fields, version: textVersion(fields),
    });
  }
  for (const { id, fields: f } of mails.records) {
    const fields = { betreff: text(f, 'Betreff'), text: text(f, 'Text') };
    entries.push({
      id, kind: 'mail', title: text(f, 'Vorlagen-ID') || id,
      meta: [text(f, 'Zweck'), flag(f, 'Aktiv') ? 'aktiv' : 'inaktiv'].filter(Boolean).join(' · '),
      fields, version: textVersion(fields),
    });
  }
  for (const { id, fields: f } of statements.records) {
    const aussage = text(f, 'Aussage');
    const gueltigBis = date(f, 'Gültig bis');
    const quelleUrl = text(f, 'Quelle URL');
    entries.push({
      id, kind: 'statement', title: (aussage || id).slice(0, 90),
      meta: [text(f, 'Art'), text(f, 'Quelle Name'), quelleUrl, gueltigBis ? `gültig bis ${gueltigBis}` : '', flag(f, 'Aktiv') ? 'aktiv' : 'inaktiv'].filter(Boolean).join(' · '),
      fields: { aussage }, version: textVersion({ aussage }),
    });
  }
  return { fetchedAt: now.toISOString(), entries, truncated };
}
