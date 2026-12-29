// Leads auf der Seite „Leads“ suchen, anlegen, bearbeiten und entsperren (#832).
//
// DNC geht vor: Trifft die alte oder neue Nummer, Mail oder Firma einen DNC-Lead oder eine DNC-Firma, wird nichts
// geschrieben. Auch an einem DNC-Lead selbst nicht: Der Dispatcher sperrt über dessen gespeicherte Nummer; eine
// geänderte Nummer gäbe die alte frei. Kein Weg hier setzt `Wählbar`; das kann nur die Freigabe in review.ts.
//
// Reihenfolge: frisch lesen und mit `seen` vergleichen, protokollieren, noch einmal prüfen, schreiben. Alle Aktionen
// laufen nacheinander in einer Durable-Object-Instanz, damit ein doppelter Klick keinen zweiten Datensatz ergibt.

import { AirtableError, BLOCKED_PHONE_PREFIXES, isRecordId, TABLES, takeTurn, textVersion, type Client } from './airtable.ts';
import { errorCode, WriteError, writer, type Rec } from './control.ts';
import type { PricingEnv } from './pricing.ts';
import { COMPANIES_TABLE } from './review.ts';
import blocklist from '../../n8n/workflows/config/sperrliste.json' with { type: 'json' };

export const POSTINGS_TABLE = 'tblEVbozkKuuTfN13';
/** Einzige Felder, deren Wert aus dem Browser kommt. */
export const LEAD_FIELDS = ['Firma', 'Telefon', 'E-Mail', 'Ansprechpartner', 'Rolle'] as const;
export type LeadField = (typeof LEAD_FIELDS)[number];
export const UNLOCK_REASONS = ['mistake', 'new_facts', 'company_request'] as const;
const SPACING_MS = 350;
const TEXT_MAX = 120;
/** So viele Leads einer Firma prüft eine Abfrage; mehr gilt als unklar. */
const COMPANY_LEADS_MAX = 50;
const ORIGIN_MAX = 20;
/** Obergrenze von Config.max_call_seconds (dispatcher.ts, call_context.py): So lange kann ein Anruf nach `Letzter Versuch` laufen. */
const CALL_MAX_MS = 1_800_000;
/** Marker der Prüfung per Hand; bewusst ohne `review_`, damit eine spätere Freigabe sie abdeckt (lead-core). */
const MARK = { create: 'created_by_hand', update: 'changed_by_hand', unlock: 'unlocked_by_hand' } as const;

type Fields = Record<string, unknown>;
type Values = Partial<Record<LeadField, string>>;
export type LeadAction =
  | { action: 'lead_create'; values: Values }
  | { action: 'lead_update'; id: string; seen: string; values: Values }
  | { action: 'lead_unlock'; id: string; seen: string; reason: (typeof UNLOCK_REASONS)[number] };
export type LeadResult =
  | { ok: true; changed: boolean; id: string; eligibility: string }
  | { ok: false; status: number; code: string; leads?: string[] };

// ---- Normalisierung, gleich wie n8n/workflows/src/lib/lead-core.js (test/lead-edit.test.ts vergleicht beide) ----

const UMLAUT: Record<string, string> = { ä: 'ae', ö: 'oe', ü: 'ue', ß: 'ss' };
const LEGAL_FORM_PATTERNS = [
  /gmbh\s*&\s*co\.?\s*kgaa/g, /gmbh\s*&\s*co\.?\s*kg/g, /ug\s*\(haftungsbeschr(?:ae|ä)nkt\)\s*&\s*co\.?\s*kg/g,
  /ug\s*\(haftungsbeschr(?:ae|ä)nkt\)/g, /\be\.\s?k\.(?=\s|$)/g, /\be\.\s?v\.(?=\s|$)/g, /\bpartg\s?mbb\b/g,
];
const LEGAL_WORDS = /\b(gmbh|mbh|ag|kg|kgaa|ohg|ug|gbr|se|ek|ev|partg|co|und|gruppe|group|holding|deutschland|germany)\b/g;

export function cleanText(value: unknown): string {
  let s = '';
  for (const ch of String(value ?? '')) {
    const c = ch.charCodeAt(0);
    s += c < 32 || c === 127 || (c >= 0x200b && c <= 0x200f) || c === 0x2028 || c === 0x2029 ? ' ' : ch;
  }
  return s.replace(/\s+/g, ' ').trim();
}

const foldUmlauts = (value: unknown): string => cleanText(value).toLowerCase().replace(/[äöüß]/g, (c) => UMLAUT[c]);

export function companyKey(name: unknown): string {
  let s = foldUmlauts(name).replace(/\(.*?\)/g, ' ');
  for (const re of LEGAL_FORM_PATTERNS) s = s.replace(re, ' ');
  s = s.replace(/&/g, ' ').replace(/[^a-z0-9]+/g, ' ').replace(LEGAL_WORDS, ' ').replace(/[^a-z0-9]+/g, '');
  return s.length >= 3 ? s : '';
}

/** Firmen, die nie angerufen werden; ein Mensch kann das nicht freigeben. Muster und Reihenfolge wie in lead-core.js. */
export const EXCLUSION_PATTERNS: [string, RegExp][] = [
  ['rechtsnah', /(rechtsanw|anw(?:a|ae)lt|(?<![a-z])kanzlei(?![a-z])|(?:steuer|anwalts|rechts|notar|patent|wirtschafts)kanzlei|(?<![a-z])notar(?:e|in|innen|iat|iate|iats)?(?![a-z])|steuerberat|wirtschaftspruef|sozietaet|\bpartg(?:mbb)?\b|\bpartnerschaftsgesellschaft\b)/],
  ['konzern_verbund', /(sparkasse|volksbank|raiffeisen|\bbank\b|\bbank ag\b|versicherungs?(?:gesellschaft|ag\b)|\bversicherung ag\b|\bkgaa\b)/],
  ['oeffentlich', /(^|\s)(landkreis|gemeinde|bezirksamt|landesamt|bundesamt|ministerium|universitaet|uniklinik|koerperschaft|anstalt des oeffentlichen)|(^|[\s-])(samtgemeinde|zweckverband)/],
  ['oeffentlich', /^stadt\s|^(?:kreisfreie|freie)\sstadt\s|(?:^|\s)(?:magistrat|verwaltung|rat|buergermeister(?:in)?|oberbuergermeister(?:in)?|eigenbetriebe?|klinikum|kliniken|krankenhaus|kindertagesstaetten|kitas?|schulen|feuerwehr|bauhof|jobcenter)\s(?:der\s)?stadt\s|(?<![a-z])(?:landeshaupt|hanse|kreis|universitaets|bundes)stadt(?![a-z])|(?:^|\s)stadt(?:verwaltung|werke|reinigung|entwaesserung|kasse|bibliothek|archiv|betriebe?)(?![a-z])/],
  ['oeffentlich', /^kreis\s|[a-z]-kreis(?![a-z])(?!.*(?<![a-z])(?:gmbh|mbh|ug|ag|kg|ohg|gbr|eg|e\.\s?k\.|e\.\s?v\.)(?![a-z]))|(?:^|\s)kreis(?:verwaltung|ausschuss|klinik|kliniken|klinikum|krankenhaus|volkshochschule)(?![a-z])/],
  ['oeffentlich', /(?<![a-z])(?:landratsamt|finanzamt|jobcenter)(?![a-z])|hochschule(?![a-z])|(?<![a-z])agentur fuer arbeit/],
  ['oeffentlich', /(?<![a-z])(?:ihk|hwk)(?![a-z])|handelskammer|handwerkskammer|(?:aerzte|apotheker|psychotherapeuten|rechtsanwalts|notar|steuerberater|wirtschaftspruefer|architekten|ingenieur|landwirtschafts|pflege|arbeitnehmer)kammer/],
  ['oeffentlich', /krankenkasse|ersatzkasse|(?<![a-z])(?:aok|bkk|ikk)(?![a-z])|(?<![a-z])dak-gesundheit/],
  ['oeffentlich', /kirchengemeinde|kirchgemeinde|pfarrgemeinde|(?<![a-z])pfarr(?:ei|amt)/],
  ['personaldienstleister', /(personaldienst|personalvermittlung|personalservice|zeitarbeit|arbeitnehmerueberlassung|personal ?leasing|\bstaffing\b|recruiting gmbh)/],
];

function blocklistHit(folded: string, terms: string[]): boolean {
  const words = (s: string): string => s.replace(/[^a-z0-9]+/g, ' ');
  return terms.some((term) => {
    const t = words(foldUmlauts(term)).trim();
    return t.length >= 3 && ` ${words(folded)} `.includes(` ${t} `);
  });
}

export function detectExclusions(name: unknown): string[] {
  const folded = foldUmlauts(name);
  return [...new Set([
    ...EXCLUSION_PATTERNS.filter(([, re]) => re.test(folded)).map(([id]) => id),
    ...(['personaldienstleister', 'konzern_verbund'] as const).filter((id) => blocklistHit(folded, blocklist[id])),
  ])];
}

export function normPhone(value: unknown): string {
  let d = String(value ?? '').replace(/\(0\)/g, '').replace(/[^\d+]/g, '');
  if (d.startsWith('0049')) d = `+49${d.slice(4)}`;
  if (d.startsWith('+490')) d = `+49${d.slice(4)}`;
  else if (d.startsWith('00')) d = `+${d.slice(2)}`;
  else if (d.startsWith('0')) d = `+49${d.slice(1)}`;
  return /^\+[1-9]\d{6,14}$/.test(d) ? d : '';
}

export function dialablePhone(value: unknown): string {
  const e = normPhone(value);
  return e.startsWith('+49') && !BLOCKED_PHONE_PREFIXES.some((x) => e.startsWith(x)) ? e : '';
}

// ---- Eingabe ----

function parseValues(input: unknown): Values | string {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return 'bad_request';
  const out: Values = {};
  for (const [name, raw] of Object.entries(input)) {
    if (!(LEAD_FIELDS as readonly string[]).includes(name)) return 'unknown_field';
    if (typeof raw !== 'string') return 'bad_value';
    const field = name as LeadField;
    let value = cleanText(raw);
    if (!value || value.length > TEXT_MAX) return 'bad_value'; // leeren geht hier nicht: Löschen bleibt in Airtable
    if (field === 'Firma' && !companyKey(value)) return 'bad_company';
    if (field === 'Telefon' && !(value = dialablePhone(value))) return 'bad_phone';
    if (field === 'E-Mail' && !/^[^@\s'"\\]+@[a-z0-9.-]+\.[a-z]{2,}$/.test(value = value.toLowerCase())) return 'bad_email';
    out[field] = value;
  }
  return out;
}

export function parseLeadAction(body: unknown): LeadAction | string {
  const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  if (b.confirm !== true) return 'confirm_missing';
  if (b.action === 'lead_create') {
    const values = parseValues(b.values);
    if (typeof values === 'string') return values;
    if (!values.Firma) return 'bad_company';
    return values.Telefon ? { action: 'lead_create', values } : 'bad_phone';
  }
  const { id, seen } = b;
  if (!isRecordId(id)) return 'bad_id';
  if (typeof seen !== 'string' || !/^[0-9a-f]{16}$/.test(seen)) return 'bad_seen';
  if (b.action === 'lead_unlock') {
    const reason = UNLOCK_REASONS.find((r) => r === b.reason);
    return reason ? { action: 'lead_unlock', id, seen, reason } : 'bad_reason';
  }
  if (b.action !== 'lead_update') return 'bad_request';
  const values = parseValues(b.values);
  if (typeof values === 'string') return values;
  return Object.keys(values).length ? { action: 'lead_update', id, seen, values } : 'bad_request';
}

// ---- Lesen ----

const str = (f: Fields, name: string): string => (typeof f[name] === 'string' ? (f[name] as string).trim() : '');
const linksOf = (f: Fields, name: string): string[] => (Array.isArray(f[name]) ? (f[name] as unknown[]).filter(isRecordId) : []);
const linesOf = (f: Fields, name: string): string[] => str(f, name).split('\n').map((r) => r.trim()).filter(Boolean);
const mailOf = (f: Fields): string => str(f, 'E-Mail').toLowerCase();
const keyOf = (f: Fields, name: 'Firma' | 'Name'): string => str(f, 'Firmen-Schlüssel') || companyKey(f[name]);
const isDnc = (f: Fields): boolean => f['DNC'] === true || str(f, 'Status') === 'dnc';

const COMPANY_FIELDS = ['Name', 'Firmen-Schlüssel', 'Telefone', 'DNC', 'Testdaten', 'Leads', 'Stellenanzeigen', 'Ausschlüsse'];
const VERSION_FIELDS = [
  ...LEAD_FIELDS, 'Status', 'DNC', 'Wählbar', 'Firmen-Schlüssel', 'Firma (Datensatz)', 'Anzeige', 'Eligibility Status', 'Eligibility Gründe', 'Geprüft am', 'Prüfung Entscheidung',
];
const MATCH_FIELDS = ['Firma', 'Telefon', 'E-Mail', 'Status', 'DNC', 'Firmen-Schlüssel', 'Firma (Datensatz)'];

/** Fingerabdruck des Leads, damit der Browser keine Kontaktdaten braucht, um seinen Stand zu nennen. */
export const leadVersion = (f: Fields): string => textVersion(Object.fromEntries(VERSION_FIELDS.map((name) => [name, JSON.stringify(f[name] || null)])));

/** Entsperren hebt nur eine Ablehnung auf (schema.md, Regeln 30 und 31); jede andere Sperre bleibt. */
function unlockStop(f: Fields): string | null {
  if (isDnc(f)) return 'lead_dnc';
  if (str(f, 'Prüfung Entscheidung') !== 'abgelehnt') return 'lead_lock_fixed';
  return str(f, 'Eligibility Status') === 'blocked' && !linesOf(f, 'Eligibility Gründe').includes('review_rejected') ? 'lead_lock_fixed' : null;
}

/** Sperren aus den Regeln, die eine Freigabe nie aufheben darf: ausgeschlossene Firma, keine bekannte Anzeige (lead-core). */
function hardReasons(name: string, companies: { fields: Fields }[], hasAd: boolean, test: boolean): string[] {
  const excluded = companies.flatMap(({ fields: c }) => [...(Array.isArray(c['Ausschlüsse']) ? c['Ausschlüsse'].map(String) : []), ...detectExclusions(c['Name'])]);
  return [...new Set([...detectExclusions(name), ...excluded])].map((id) => `excluded_${id}`).concat(hasAd || test ? [] : ['no_posting']);
}

const quoted = (s: string): string => `'${s.replace(/[\\']/g, '\\$&')}'`;
const anyId = (ids: string[]): string[] => ids.map((id) => `RECORD_ID()='${id}'`);
/** Ziffern ohne Landesvorwahl: So findet die Formel jede Schreibweise; genau verglichen wird danach mit normPhone. */
const national = (e164: string): string => (e164.startsWith('+49') ? e164.slice(3) : e164.slice(1));

/** Formel für die Suche nach Nummer oder E-Mail; null = keine Kontaktsuche. Der Begriff steht nur im Anfragekörper. */
export function contactFormula(q: string): string | null {
  if (q.includes('@')) return `FIND(${quoted(q.toLowerCase())}, {E-Mail normalisiert})`;
  if (!/^[\d\s()+/.-]+$/.test(q)) return null;
  const digits = (normPhone(q) ? national(normPhone(q)) : q.replace(/\D/g, '')).replace(/^0+/, '');
  return digits.length >= 5 ? `FIND('${digits}', {Telefon normalisiert})` : null;
}

export async function findByContact(client: Client, formula: string): Promise<{ ids: Set<string>; incomplete: boolean }> {
  const { records, truncated } = await client.list(TABLES.leads, 'Leads', { fields: ['Firma'], filterByFormula: formula, maxPages: 1 });
  return { ids: new Set(records.map((r) => r.id)), incomplete: truncated };
}

/** Bearbeitungsstand und Herkunft eines Leads. Kontaktdaten verlassen den Worker nicht, nur „vorhanden“ (ADR-0019). */
export async function loadLeadEdit(client: Client, id: string): Promise<Record<string, unknown> | null> {
  const lead = (await client.list(TABLES.leads, 'Leads', { fields: [...VERSION_FIELDS, 'Testdaten'], filterByFormula: anyId([id])[0], maxPages: 1 })).records[0];
  if (!lead) return null;
  const f = lead.fields;
  const companyIds = linksOf(f, 'Firma (Datensatz)');
  const companies = companyIds.length
    ? (await client.list(COMPANIES_TABLE, 'Firmen', { fields: ['Name', 'DNC', 'Ausschlüsse', 'Stellenanzeigen'], filterByFormula: `OR(${anyId(companyIds).join(',')})`, maxPages: 1 })).records
    : [];
  const own = linksOf(f, 'Anzeige');
  const ids = own.length ? own : [...new Set(companies.flatMap((c) => linksOf(c.fields, 'Stellenanzeigen')))];
  const postings = ids.length
    ? (await client.list(POSTINGS_TABLE, 'Stellenanzeigen', {
      fields: ['Quelle', 'Titel', 'URL', 'Ort', 'Veröffentlicht am', 'Zuletzt gesehen', 'Online'],
      // Neu verknüpfte Anzeigen stehen hinten: bei mehr als ORIGIN_MAX zählen die letzten.
      filterByFormula: `OR(${anyId(ids.slice(-ORIGIN_MAX)).join(',')})`, sort: [{ field: 'Veröffentlicht am', direction: 'desc' }], maxPages: 1,
    })).records
    : [];
  const dnc = isDnc(f) || companies.some((c) => c.fields['DNC'] === true);
  return {
    page: 'leadedit', id, version: leadVersion(f), firma: str(f, 'Firma'), role: str(f, 'Rolle'), dnc,
    has: { phone: !!str(f, 'Telefon'), mail: !!str(f, 'E-Mail'), contact: !!str(f, 'Ansprechpartner') },
    eligibility: str(f, 'Eligibility Status'), reasons: linesOf(f, 'Eligibility Gründe'), decision: str(f, 'Prüfung Entscheidung'),
    unlockable: !dnc && unlockStop(f) === null && !hardReasons(str(f, 'Firma'), companies, ids.length > 0, f['Testdaten'] === true).length,
    originOf: own.length ? 'lead' : 'company', originTotal: ids.length,
    origin: postings.map(({ id: posting, fields: p }) => ({
      id: posting, source: str(p, 'Quelle'), title: str(p, 'Titel'), url: /^https?:\/\//i.test(str(p, 'URL')) ? str(p, 'URL') : '',
      place: str(p, 'Ort'), published: str(p, 'Veröffentlicht am') || null, lastSeen: str(p, 'Zuletzt gesehen') || null, online: p['Online'] === true,
    })),
  };
}

export const readErrorCode = (error: unknown): { code: string; status: number } => {
  const status = error instanceof AirtableError ? error.status : -1;
  return { code: status === 429 ? 'rate_limit' : status === 401 || status === 403 ? 'auth' : status === 0 ? 'unreachable' : 'error', status: Math.max(0, status) };
};

// ---- Schreiben ----

/** Wonach auf Sperren und doppelte Einträge gesucht wird. */
interface Identity { phone: string; mail: string; key: string }
class Stop extends Error {
  readonly status: number;
  readonly code: string;
  readonly leads: string[];
  constructor(code: string, leads: string[] = [], status = 409) { super(code); this.code = code; this.leads = leads; this.status = status; }
}
/** Was geschrieben wird. `company`: Record-ID, 'new' = Firma erst anlegen, null = Verknüpfung bleibt. */
interface Plan { fields: Fields; before: Fields; company: string | 'new' | null; test: boolean }

/** Fail-closed: Lässt sich eine gespeicherte Nummer nicht normalisieren, zählt schon die Ziffernfolge. */
const samePhone = (stored: unknown, phone: string): boolean => {
  const norm = normPhone(stored);
  return norm ? norm === phone : String(stored ?? '').replace(/\D/g, '').includes(national(phone));
};

/**
 * Datensätze ohne gespeicherten Schlüssel (so legt inbound.ts Leads an): Der Schlüssel entsteht aus dem Namen nur durch
 * Weglassen, seine Zeichen stehen dort also in dieser Reihenfolge. Das ist eine Vorauswahl; genau prüft danach keyOf().
 */
const withoutKey = (field: 'Firma' | 'Name', key: string): string => {
  const folded = Object.entries(UMLAUT).reduce((inner, [from, to]) => `SUBSTITUTE(${inner}, '${from}', '${to}')`, `LOWER({${field}}&'')`);
  return `AND(TRIM({Firmen-Schlüssel}&'')='', REGEX_MATCH(REGEX_REPLACE(${folded}, '[^a-z0-9]', ''), '${[...key.replace(/[^a-z0-9]/g, '')].join('.*')}'))`;
};

async function matches(w: ReturnType<typeof writer>, who: Identity[], companyIds: string[]): Promise<{ companies: Rec[]; leads: Rec[] }> {
  const has = (list: string[]): string[] => [...new Set(list.filter(Boolean))];
  const [phones, mails, keys] = [has(who.map((i) => i.phone)), has(who.map((i) => i.mail)), has(who.map((i) => i.key))];
  const byKey = (field: 'Firma' | 'Name'): string[] => keys.flatMap((k) => [`{Firmen-Schlüssel}=${quoted(k)}`, withoutKey(field, k)]);
  const companies = (await w.list(COMPANIES_TABLE, `OR(${[
    ...byKey('Name'), ...phones.map((p) => `FIND('${national(p)}', REGEX_REPLACE({Telefone}&'', '[^0-9]', ''))`), ...anyId(companyIds),
  ].join(',')})`, COMPANY_FIELDS)).filter(({ id, fields: f }) => companyIds.includes(id) || keys.includes(keyOf(f, 'Name'))
    || str(f, 'Telefone').split(/[\n,;]+/).some((line) => phones.some((p) => samePhone(line, p))));
  const linked = [...new Set(companies.flatMap((c) => linksOf(c.fields, 'Leads')))];
  if (linked.length > COMPANY_LEADS_MAX) throw new Stop('lead_company_unclear');
  const leads = (await w.list(TABLES.leads, `OR(${[
    ...byKey('Firma'), ...phones.map((p) => `FIND('${national(p)}', {Telefon normalisiert})`),
    ...mails.map((m) => `{E-Mail normalisiert}=${quoted(m)}`), ...anyId(linked),
  ].join(',')})`, MATCH_FIELDS)).filter(({ id, fields: f }) => linked.includes(id) || keys.includes(keyOf(f, 'Firma'))
    || mails.includes(mailOf(f)) || phones.some((p) => samePhone(f['Telefon'], p)));
  return { companies, leads };
}

/** Die eine Firma mit diesem Schlüssel; keine = anlegen, mehrere oder eine Test-Firma = nicht raten. */
function companyFor(companies: Rec[], key: string, test: boolean): Rec | null {
  const found = companies.filter((c) => keyOf(c.fields, 'Name') === key);
  if (found.length > 1 || (found[0] && (found[0].fields['Testdaten'] === true) !== test)) throw new Stop('lead_company_unclear');
  return found[0] ?? null;
}

/**
 * Zurück in die Prüfung, nie weiter: Eine Sperre bleibt eine Sperre, und `hard` sperrt wie in lead-core. `review_rejected`
 * steht nur, wenn allein die Ablehnung sperrt; darauf verlassen sich unlockStop() und die Automation (schema.md).
 */
function backToReview(f: Fields, hard: string[], mark: string, stamp: string): Fields {
  const wasBlocked = str(f, 'Eligibility Status') === 'blocked';
  const reasons = linesOf(f, 'Eligibility Gründe').flatMap((line) => (line.startsWith('review_approved:') ? line.slice('review_approved:'.length).split(',').map((r) => r.trim()) : [line]))
    .filter((r) => r && (wasBlocked || (!r.startsWith('review_') && r !== 'inbound_requested')) && !(hard.length && r === 'review_rejected'));
  return {
    'Eligibility Status': wasBlocked || hard.length ? 'blocked' : 'needs_review',
    'Eligibility Gründe': [...new Set([...reasons, ...hard, mark])].join('\n'),
    'Geprüft am': stamp, Rechtsgrundlage: null, Wählbar: false,
  };
}

async function planCreate(w: ReturnType<typeof writer>, values: Values, stamp: string): Promise<Plan> {
  const me: Identity = { phone: values.Telefon!, mail: values['E-Mail'] ?? '', key: companyKey(values.Firma) };
  const found = await matches(w, [me], []);
  if (found.companies.some((c) => isDnc(c.fields)) || found.leads.some((l) => isDnc(l.fields))) throw new Stop('lead_dnc');
  if (found.leads.length) throw new Stop('lead_duplicate', found.leads.map((l) => l.id));
  const company = companyFor(found.companies, me.key, false);
  // Die Nummer steht bei einer anderen Firma: nicht raten, wem sie gehört.
  if (found.companies.some((c) => c.id !== company?.id)) throw new Stop('lead_company_unclear');
  return {
    company: company?.id ?? 'new', test: false, before: {},
    fields: {
      ...values, Status: 'new', 'Firmen-Schlüssel': me.key,
      ...backToReview({}, hardReasons(values.Firma!, company ? [company] : [], !!company && linksOf(company.fields, 'Stellenanzeigen').length > 0, false), MARK.create, stamp),
    },
  };
}

async function planChange(w: ReturnType<typeof writer>, req: Exclude<LeadAction, { action: 'lead_create' }>, viewer: string, now: Date): Promise<Plan | null> {
  const stamp = now.toISOString();
  const { fields: f } = await w.get(TABLES.leads, req.id);
  if (leadVersion(f) !== req.seen) throw new Stop('conflict');
  if (isDnc(f)) throw new Stop('lead_dnc');
  const test = f['Testdaten'] === true;
  const old: Identity = { phone: normPhone(f['Telefon']), mail: mailOf(f), key: keyOf(f, 'Firma') };
  const linked = linksOf(f, 'Firma (Datensatz)');
  const adAt = (companies: Rec[]): boolean => companies.some((c) => linksOf(c.fields, 'Stellenanzeigen').length > 0);

  if (req.action === 'lead_unlock') {
    const stop = unlockStop(f);
    if (stop) throw new Stop(stop);
    const found = await matches(w, [old], linked);
    if (found.companies.some((c) => isDnc(c.fields)) || found.leads.some((l) => isDnc(l.fields))) throw new Stop('lead_dnc');
    const mine = found.companies.filter((c) => linked.includes(c.id));
    if (hardReasons(str(f, 'Firma'), mine, linksOf(f, 'Anzeige').length > 0 || adAt(mine), test).length) throw new Stop('lead_lock_fixed');
    return {
      company: null, test, before: f,
      fields: {
        ...backToReview({ ...f, 'Eligibility Status': 'needs_review' }, [], MARK.unlock, stamp),
        'Prüfung Entscheidung': null, 'Prüfung Gründe': '', 'Prüfung Voice Control': `${stamp}: entsperrt, ${req.reason} (${viewer})`,
      },
    };
  }

  const changed = Object.fromEntries(Object.entries(req.values).filter(([name, value]) =>
    (name === 'Telefon' ? old.phone : name === 'E-Mail' ? old.mail : str(f, name)) !== value)) as Values;
  if (!Object.keys(changed).length) return null;
  const next: Identity = {
    phone: changed.Telefon ?? old.phone, mail: changed['E-Mail'] ?? old.mail,
    key: changed.Firma ? companyKey(changed.Firma) : old.key,
  };
  const newKey = next.key !== old.key;
  // Ein Sperrwunsch im laufenden Anruf setzt DNC an diesem Lead und gilt für die Angaben, mit denen gewählt wurde. Die
  // Reservierung endet schon mit dem ersten gemeldeten Ergebnis, das Gespräch kann weitergehen: deshalb auch `Letzter Versuch`.
  if ((changed.Telefon || changed['E-Mail'] || newKey)
    && (Date.parse(str(f, 'Reserviert bis')) > now.getTime() || Date.parse(str(f, 'Letzter Versuch')) > now.getTime() - CALL_MAX_MS)) throw new Stop('lead_in_call');
  const found = await matches(w, [old, next], linked);
  if (found.companies.some((c) => isDnc(c.fields)) || found.leads.some((l) => isDnc(l.fields))) throw new Stop('lead_dnc');
  const target = newKey ? companyFor(found.companies, next.key, test) : null;
  const twins = found.leads.filter(({ id, fields: l }) => id !== req.id && (
    (!!changed.Telefon && samePhone(l['Telefon'], next.phone)) || (!!changed['E-Mail'] && mailOf(l) === next.mail)
    || (newKey && (keyOf(l, 'Firma') === next.key || (!!target && linksOf(l, 'Firma (Datensatz)').includes(target.id))))));
  if (twins.length) throw new Stop('lead_duplicate', twins.map((l) => l.id));
  const mine = newKey ? [target?.id] : linked;
  if (changed.Telefon && found.companies.some((c) => !mine.includes(c.id) && str(c.fields, 'Telefone').split(/[\n,;]+/).some((line) => samePhone(line, next.phone)))) {
    throw new Stop('lead_company_unclear');
  }
  if (!changed.Telefon && !newKey) return { company: null, test, before: f, fields: changed };

  const companies = found.companies.filter((c) => mine.includes(c.id));
  const hard = hardReasons(changed.Firma ?? str(f, 'Firma'), companies, (!newKey && linksOf(f, 'Anzeige').length > 0) || adAt(companies), test);
  return {
    company: newKey ? target?.id ?? 'new' : null, test, before: f,
    fields: {
      // Die verknüpfte Anzeige gehört zur vorigen Firma; der Dispatcher gäbe sie sonst der Agentin für die neue mit.
      ...changed, ...(newKey ? { 'Firmen-Schlüssel': next.key, Anzeige: [], 'Anzeigen-Titel': '', 'Anzeigen-Datum': null } : {}),
      ...backToReview(f, hard, MARK.update, stamp),
      // Eine frühere Freigabe galt der alten Nummer oder Firma. Eine Ablehnung bleibt stehen.
      ...(str(f, 'Prüfung Entscheidung') === 'freigegeben' ? { 'Prüfung Entscheidung': null } : {}), 'Prüfung Gründe': '',
    },
  };
}

/** Nur im Durable Object (oder in Tests mit gleichwertiger Sperre) aufrufen. */
export async function runLeadActionDirect(
  req: LeadAction, env: PricingEnv, viewer: string, now: Date, doFetch: typeof fetch = fetch,
  sleep: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms)),
): Promise<LeadResult> {
  const w = writer(env, doFetch, () => takeTurn(SPACING_MS, sleep));
  const stamp = now.toISOString();
  const id = req.action === 'lead_create' ? '' : req.id;
  const plan = (): Promise<Plan | null> => (req.action === 'lead_create' ? planCreate(w, req.values, stamp) : planChange(w, req, viewer, now));
  const failure = (error: unknown): LeadResult & { ok: false } => {
    if (error instanceof Stop) return { ok: false, status: error.status, code: error.code, ...(error.leads.length ? { leads: error.leads.slice(0, 5) } : {}) };
    return errorCode(error instanceof WriteError ? error.status : -1) as LeadResult & { ok: false };
  };

  let first: Plan;
  try {
    const p = await plan();
    if (!p) return { ok: true, changed: false, id, eligibility: '' };
    first = p;
  } catch (error) {
    return failure(error);
  }

  // Kontakt- und Firmendaten stehen nie im Fehler-Log (schema.md, Regel 17): dort nur, dass sich das Feld geändert hat.
  const open = Object.keys(first.fields).filter((name) => ![...LEAD_FIELDS, 'Firmen-Schlüssel', 'Anzeigen-Titel', 'Prüfung Voice Control'].includes(name));
  const pick = (f: Fields): Fields => Object.fromEntries(open.map((name) => [name, f[name] ?? null]));
  const what = { lead_create: 'Lead angelegt', lead_update: 'Lead geändert', lead_unlock: 'Lead entsperrt' }[req.action];
  const log = (kurz: string, leadId: string, extra: Fields = {}): Promise<void> => w.log({
    Kurztext: `Voice Control: ${kurz}`.slice(0, 250), Zeit: stamp, Stufe: 'info', Workflow: 'Voice Control (Dashboard)',
    Meldung: JSON.stringify({
      wer: viewer, wann: stamp, was: `Leads (${leadId || 'neu'})`, felder: Object.keys(first.fields), alt: pick(first.before), neu: pick(first.fields),
      ...(first.company ? { firma_alt: linksOf(first.before, 'Firma (Datensatz)'), firma_neu: first.company } : {}),
      ...(req.action === 'lead_unlock' ? { grund_entsperren: req.reason } : {}), ...extra,
    }),
    ...(leadId ? { 'Lead-ID': leadId } : {}), Erledigt: true, 'Erledigt von': 'Voice Control', ...(first.test ? { Testdaten: true } : {}),
  });
  const line = `${what} · ${id || 'neu'} · ${Object.keys(first.fields).join(', ')}`;
  /** Schon angelegte Firma, falls der Lead danach scheitert: Der nächste Versuch findet und verknüpft sie. */
  let newCompany = '';
  /** Zweiter Eintrag: Die protokollierte Änderung steht nicht (sicher) in Airtable. */
  const notDone = async (result: LeadResult & { ok: false }, unclear = false): Promise<LeadResult> => {
    try {
      await log(`${unclear ? 'Ausführung unklar' : 'nicht ausgeführt'}: ${line}`, id, { ausgefuehrt: unclear ? null : false, grund: result.code, ...(newCompany ? { firma_angelegt: newCompany } : {}) });
    } catch {
      return unclear ? result : { ok: false, status: 502, code: 'not_changed_log_stale' };
    }
    return result;
  };
  const unclear: LeadResult & { ok: false } = { ok: false, status: 502, code: 'change_unclear' };

  try {
    await log(line, id);
  } catch (error) {
    const result: LeadResult & { ok: false } = { ok: false, status: 502, code: 'log_failed_not_changed' };
    // Nach einer Zeitüberschreitung kann der Eintrag trotzdem angekommen sein: richtigstellen.
    if (error instanceof WriteError && error.status === 0) await notDone(result);
    return result;
  }

  // Noch einmal alles prüfen, auch DNC. Restfenster: Airtable kennt kein bedingtes Schreiben. Eine DNC, die danach
  // kommt, bleibt stehen, denn hier wird weder `DNC` noch `Wählbar` = an geschrieben.
  let fresh: Plan;
  try {
    const p = await plan();
    if (!p || JSON.stringify([p.fields, p.company]) !== JSON.stringify([first.fields, first.company])) throw new Stop('conflict');
    fresh = p;
  } catch (error) {
    return notDone(failure(error));
  }

  const fields = { ...fresh.fields };
  const eligibility = str(fields, 'Eligibility Status');
  /** Anlegen mit unbekanntem Ausgang: nachsehen, ob der Datensatz angekommen ist, statt es noch einmal zu versuchen. */
  const createOnce = async (table: string, row: Fields, formula: string): Promise<string | null> => {
    try {
      return (await w.create(table, row)).id;
    } catch (error) {
      if (!(error instanceof WriteError) || error.status !== 0) throw error;
      const arrived = await w.list(table, formula, []).catch(() => []);
      return arrived.length === 1 ? arrived[0].id : null;
    }
  };
  try {
    if (fresh.company) {
      const key = quoted(str(fields, 'Firmen-Schlüssel'));
      const company = fresh.company !== 'new' ? fresh.company : await createOnce(COMPANIES_TABLE, {
        Name: fields.Firma, 'Firmen-Schlüssel': fields['Firmen-Schlüssel'], Telefone: fields.Telefon ?? normPhone(fresh.before.Telefon), Abgleich: 'ok',
        'Zuerst gesehen': stamp, 'Zuletzt gesehen': stamp, Testdaten: fresh.test,
      }, `{Firmen-Schlüssel}=${key}`);
      if (!company) return notDone(unclear, true);
      if (fresh.company === 'new') newCompany = company;
      fields['Firma (Datensatz)'] = [company];
    }
    if (!id) {
      const created = await createOnce(TABLES.leads, fields, `{Telefon normalisiert}=${quoted(str(fields, 'Telefon'))}`);
      if (!created) return notDone(unclear, true);
      // Der erste Eintrag kannte die Record-ID noch nicht.
      await log(`Lead angelegt · ${created}`, created).catch(() => undefined);
      return { ok: true, changed: true, id: created, eligibility };
    }
  } catch (error) {
    return notDone(failure(error));
  }
  try {
    await w.patch(TABLES.leads, id, fields);
  } catch (error) {
    if (!(error instanceof WriteError) || error.status !== 0) return notDone(failure(error));
    // Zeitüberschreitung: nachlesen. Airtable lässt leere Felder und Häkchen ohne Haken in der Antwort weg.
    const after = await w.get(TABLES.leads, id).catch(() => null);
    const filled = (value: unknown): string => JSON.stringify(Array.isArray(value) && !value.length ? null : value || null);
    const arrived = !!after && Object.entries(fields).every(([name, want]) => name === 'Geprüft am' || filled(after.fields[name]) === filled(want));
    if (!arrived) return notDone(unclear, true);
  }
  return { ok: true, changed: true, id, eligibility };
}

/** Reicht die Aktion an das Durable Object weiter: dieselbe Klasse wie bei den Preisen (#840), eigene Instanz `leads`. */
export async function runLeadAction(req: LeadAction, env: PricingEnv, viewer: string, now: Date): Promise<LeadResult> {
  if (!env.AIRTABLE_WRITE_TOKEN || !env.AIRTABLE_BASE_ID || !env.AIRTABLE_API_URL || !env.PRICE_LOCK) return { ok: false, status: 503, code: 'not_configured' };
  try {
    const response = await env.PRICE_LOCK.get(env.PRICE_LOCK.idFromName('leads')).fetch('https://price-lock/leads', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ req, viewer, now: now.toISOString() }),
    });
    const result = await response.json() as LeadResult | null;
    if (result && typeof result.ok === 'boolean') return result;
  } catch { /* wie eine unlesbare Antwort */ }
  // Die Aktion kann schon gelaufen sein: nicht „nicht gespeichert“ melden.
  return { ok: false, status: 502, code: 'change_unclear' };
}
