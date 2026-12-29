// Seite „Kampagnen“ (#831): Kampagnen als Entwurf anlegen und bestehende bearbeiten.
// Geschrieben wird nur, was in FIELDS steht. `Status` gehört nicht dazu: Anlegen setzt immer „Entwurf“, Pausieren und
// Fortsetzen laufen weiter über den Schalter in control.ts. Ebenfalls nicht änderbar: Rechtsgrundlage (Entscheidung des
// Owners, in Airtable), Rufnummer und SIP-Trunk (#243).
//
// Airtable kennt weder eindeutige Felder noch bedingtes Schreiben. Damit ein doppelter Klick keinen zweiten Datensatz
// anlegt, laufen alle Aktionen nacheinander durch das vorhandene Durable Object `PRICE_LOCK`, mit eigener Instanz
// `campaigns` (keine neue Klasse, keine Migration). Ohne die Bindung wird nichts geschrieben.

import { TABLES, isRecordId, type Client } from './airtable.ts';
import { errorCode, fail, writer, WriteError, type ControlResult, type Rec } from './control.ts';
import { throughLock, type PricingEnv } from './pricing.ts';
import { isIsoDate } from './summary.ts';

type Kind = 'line' | 'text' | 'date' | 'number';
interface Field {
  kind: Kind;
  /** Fehlercode bei einem ungültigen Wert. */
  code: string;
  /** Texte: höchste Länge. Zahlen: größter Wert. */
  max?: number;
  min?: number;
  required?: true;
  /** Die Kampagnen-ID ändert sich nie (airtable/schema.md). */
  createOnly?: true;
  /** Kann den Namen einer Person enthalten: Das Fehler-Log nennt nur, dass sich das Feld geändert hat. */
  personal?: true;
}

/** Feste Liste der Felder. Grenzen wie `campaignOk` im Dispatcher, campaign.py und docs/kampagnen/kampagne.schema.json. */
export const FIELDS: Readonly<Record<string, Field>> = {
  Kampagne: { kind: 'line', max: 120, required: true, code: 'name_invalid' },
  'Kampagnen-ID': { kind: 'line', max: 40, required: true, createOnly: true, code: 'id_invalid' },
  Produkt: { kind: 'text', max: 600, required: true, code: 'product_invalid' },
  Ziel: { kind: 'text', max: 600, code: 'text_too_long' },
  Verantwortlich: { kind: 'line', max: 120, personal: true, code: 'text_too_long' },
  Start: { kind: 'date', code: 'date_invalid' },
  Ende: { kind: 'date', code: 'date_invalid' },
  Priorität: { kind: 'number', min: 1, max: 99, code: 'priority_invalid' },
  'Anteil Leitungen %': { kind: 'number', min: 0, max: 100, code: 'share_invalid' },
  'Tageslimit Anrufe': { kind: 'number', min: 0, max: 100_000, code: 'limit_invalid' },
  'Inbound-Bezug': { kind: 'text', max: 600, code: 'text_too_long' },
  'Inbound-Hinweise': { kind: 'text', max: 8 * 301, code: 'hints_invalid' },
  Notiz: { kind: 'text', max: 2_000, personal: true, code: 'text_too_long' },
};
const NAMES = Object.keys(FIELDS);
const CAMPAIGN_ID = /^[A-Z0-9_]{3,40}$/;
const DRAFT = 'Entwurf';
/** Ab 7 Ziffern, auch mit Trennzeichen: kann eine Telefonnummer sein. */
const DIGITS = /\d(?:[\s()/.-]*\d){6,}/g;
/** 2027-01-31, 31.01.2027 und der Anfang von „01.01. - 31.01.2027“. */
const DATE = /(?<!\d)(?:20\d\d-[01]\d-[0-3]\d|[0-3]?\d\.\s?[01]?\d\.(?:\s?20\d\d|(?=\s*-)))(?!\d)/g;
/** E-Mail-Adresse oder Telefonnummer in einem freien Text. Nur eine Ziffernfolge, die ganz aus Datumsangaben besteht, zählt nicht; im Zweifel ja. */
const hasContact = (text: string): boolean => /\S@\S/.test(text) || (text.match(DIGITS) ?? []).some((run) => /\d/.test(run.replace(DATE, '')));
/** Die Kampagnen-ID steht offen im Fehler-Log und im Betrieb: Sie darf keine Telefonnummer sein. */
const idHasContact = (id: string): boolean => hasContact(id.replaceAll('_', '-'));

type Values = Record<string, string>;
export type CampaignRequest =
  | { action: 'campaign_create'; values: Values; test: boolean }
  /** `seen` ist der ganze Stand des Formulars samt Status; passt er nicht mehr, gilt 409 conflict. */
  | { action: 'campaign_update'; id: string; values: Values; seen: Values };

/** Stand eines Datensatzes, wie ihn das Formular zeigt: alles als Text, leer = ''. */
export function campaignState(fields: Record<string, unknown>): Values {
  return Object.fromEntries([...NAMES, 'Status'].map((name) => {
    const value = fields[name];
    return [name, typeof value === 'string' ? value : typeof value === 'number' ? String(value) : ''];
  }));
}

/** Bringt einen Wert in die gespeicherte Form oder nennt den Fehlercode. */
function checked(name: string, raw: string): { value: string } | string {
  const field = FIELDS[name];
  const value = field.kind === 'line' ? raw.replace(/\s+/g, ' ').trim() : raw.replace(/\r\n?/g, '\n').trim();
  if (!value) return field.required ? field.code : { value };
  if (field.kind === 'date') return isIsoDate(value) ? { value } : field.code;
  if (field.kind === 'number') {
    const n = Number(value);
    return /^\d{1,6}$/.test(value) && n >= (field.min ?? 0) && n <= (field.max ?? 0) ? { value: String(n) } : field.code;
  }
  if (value.length > (field.max ?? 0)) return field.code;
  if (name === 'Kampagnen-ID' && (!CAMPAIGN_ID.test(value) || idHasContact(value))) return field.code;
  if (name === 'Inbound-Hinweise') {
    const lines = value.split('\n').map((line) => line.trim()).filter(Boolean);
    if (lines.length > 8 || lines.some((line) => line.length > 300)) return field.code;
  }
  return { value };
}

const periodOk = (state: Values): boolean => !state.Start || !state.Ende || state.Start <= state.Ende;

const isObject = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const KEYS: Record<string, readonly string[]> = {
  campaign_create: ['action', 'confirm', 'values', 'test'],
  campaign_update: ['action', 'confirm', 'id', 'values', 'seen'],
};

/** Prüft den Rumpf. Ein unbekanntes Feld lehnt die ganze Anfrage ab, auch `Status`. */
export function parseCampaignAction(body: unknown): CampaignRequest | string {
  if (!isObject(body)) return 'bad_body';
  if (body.confirm !== true) return 'confirm_missing';
  const { action } = body;
  if (action !== 'campaign_create' && action !== 'campaign_update') return 'bad_action';
  if (Object.keys(body).some((key) => !KEYS[action].includes(key))) return 'unknown_field';
  if (!isObject(body.values)) return 'bad_value';
  const creating = action === 'campaign_create';
  const values: Values = {};
  for (const [name, raw] of Object.entries(body.values)) {
    if (!Object.hasOwn(FIELDS, name) || (FIELDS[name].createOnly && !creating)) return 'unknown_field';
    if (typeof raw !== 'string') return 'bad_value';
    const result = checked(name, raw);
    if (typeof result === 'string') return result;
    values[name] = result.value;
  }
  if (creating) {
    if (body.test !== undefined && typeof body.test !== 'boolean') return 'bad_value';
    const missing = NAMES.find((name) => FIELDS[name].required && !values[name]);
    if (missing) return FIELDS[missing].code;
    return periodOk(values) ? { action, values, test: body.test === true } : 'period_invalid';
  }
  if (!isRecordId(body.id)) return 'bad_id';
  const { seen } = body;
  const state = [...NAMES, 'Status'];
  if (!isObject(seen) || Object.keys(seen).length !== state.length || !state.every((name) => typeof seen[name] === 'string')) return 'bad_seen';
  return { action, id: body.id, values, seen: seen as Values };
}

const forAirtable = (values: Values): Record<string, unknown> => Object.fromEntries(Object.entries(values)
  .map(([name, value]) => [name, value === '' ? null : FIELDS[name].kind === 'number' ? Number(value) : value]));

/** Werte fürs Fehler-Log ohne Personendaten. */
const forLog = (values: Values): Values => Object.fromEntries(Object.entries(values).map(([name, value]) => {
  const { personal, kind } = FIELDS[name];
  return [name, personal || ((kind === 'line' || kind === 'text') && hasContact(value)) ? '(nicht protokolliert)' : value];
}));

/** Einstieg für /api/control: reiht die Aktion in die gemeinsame Sperre ein. */
export async function runCampaignAction(req: CampaignRequest, env: PricingEnv, viewer: string, now: Date): Promise<ControlResult> {
  if (!env.AIRTABLE_WRITE_TOKEN || !env.AIRTABLE_BASE_ID || !env.AIRTABLE_API_URL || !env.PRICE_LOCK) return fail(503, 'not_configured');
  return throughLock<ControlResult>(env.PRICE_LOCK, 'campaigns', { req, viewer, now: now.toISOString() });
}

/** Nur im Durable Object (oder in Tests mit gleichwertiger Sperre) aufrufen. */
export async function runCampaignActionDirect(req: CampaignRequest, env: PricingEnv, viewer: string, now: Date, doFetch: typeof fetch): Promise<ControlResult> {
  const w = writer(env, doFetch);
  const codeOf = (error: unknown): ControlResult => errorCode(error instanceof WriteError ? error.status : -1);
  const stamp = now.toISOString();
  const seenId = req.action === 'campaign_create' ? '' : req.seen['Kampagnen-ID'];
  // Eine in Airtable gesetzte ID kann wie eine Telefonnummer aussehen: dann nennt das Fehler-Log den Datensatz.
  const key = req.action === 'campaign_create' ? req.values['Kampagnen-ID'] : seenId && !idHasContact(seenId) ? seenId : req.id;

  let change: Values = req.values;
  let old: Values = {};
  /** Prüft den frischen Stand: null = schreiben, sonst die fertige Antwort. */
  let check: () => Promise<ControlResult | null>;
  let write: () => Promise<unknown>;
  /** Steht die Änderung nach einer Zeitüberschreitung in Airtable? null = nicht zu sagen. */
  let arrived: () => Promise<boolean | null>;

  if (req.action === 'campaign_create') {
    const fields = { ...forAirtable(Object.fromEntries(Object.entries(req.values).filter(([, value]) => value))), Status: DRAFT, ...(req.test ? { Testdaten: true } : {}) };
    const existing = (): Promise<Rec | null> => w.find(TABLES.campaigns, `UPPER(TRIM({Kampagnen-ID}&''))='${key}'`);
    const wanted = campaignState(fields);
    /** Genau dieser Entwurf: derselbe Klick kam zweimal an. */
    const isOurs = (rec: Rec): boolean => {
      const state = campaignState(rec.fields);
      return Object.keys(wanted).every((name) => state[name] === wanted[name]) && (rec.fields['Testdaten'] === true) === req.test;
    };
    check = async () => {
      const rec = await existing();
      if (!rec) return null;
      return isOurs(rec) ? { ok: true, changed: false, action: req.action, old: null, new: key, logged: false } : fail(409, 'campaign_exists');
    };
    write = () => w.create(TABLES.campaigns, fields);
    // Fehlt der Datensatz jetzt noch, kann der Aufruf trotzdem später ankommen: das bleibt unklar.
    arrived = async () => {
      const rec = await existing();
      return rec && isOurs(rec) ? true : null;
    };
  } else {
    check = async () => {
      const state = campaignState((await w.get(TABLES.campaigns, req.id)).fields);
      return Object.keys(state).every((name) => state[name] === req.seen[name]) ? null : fail(409, 'conflict');
    };
    change = Object.fromEntries(Object.entries(req.values).filter(([name, value]) => value !== req.seen[name]));
    old = Object.fromEntries(Object.keys(change).map((name) => [name, req.seen[name]]));
    write = () => w.patch(TABLES.campaigns, req.id, forAirtable(change));
    arrived = async () => {
      const state = campaignState((await w.get(TABLES.campaigns, req.id)).fields);
      return Object.keys(change).every((name) => state[name] === change[name]);
    };
  }

  try {
    const settled = await check();
    if (settled) return settled;
  } catch (error) {
    return codeOf(error);
  }
  const names = Object.keys(change).filter((name) => change[name] || old[name]);
  if (req.action === 'campaign_update') {
    if (!names.length) return { ok: true, changed: false, action: req.action, old: key, new: key, logged: false };
    if ((change.Start !== undefined || change.Ende !== undefined) && !periodOk({ ...req.seen, ...change })) return fail(400, 'period_invalid');
  }

  const what = req.action === 'campaign_create' ? `Kampagne ${key} als Entwurf angelegt` : `Kampagne ${key} geändert: ${names.join(', ')}`;
  const log = (prefix = '', extra: Record<string, unknown> = {}): Promise<void> => w.log({
    Kurztext: `Voice Control: ${prefix}${what}`.slice(0, 250),
    Zeit: stamp,
    Stufe: 'info',
    Workflow: 'Voice Control (Dashboard)',
    Meldung: JSON.stringify({
      wer: viewer, wann: stamp, was: `Kampagnen (${key})`, felder: names,
      ...(req.action === 'campaign_create' ? { alt: null, neu: { ...forLog(change), Status: DRAFT } } : { alt: forLog(old), neu: forLog(change) }), ...extra,
    }),
    Erledigt: true,
    'Erledigt von': 'Voice Control',
  });
  /** Der erste Eintrag nennt eine Änderung, die nicht (sicher) steht: ein zweiter stellt das richtig. */
  const notDone = async (failure: ControlResult, unclear = false): Promise<ControlResult> => {
    try {
      await log(unclear ? 'Ausführung unklar: ' : 'nicht ausgeführt: ', { ausgefuehrt: unclear ? null : false, grund: failure.ok ? 'schon_vorhanden' : failure.code });
      return failure;
    } catch {
      return unclear || failure.ok ? failure : fail(502, 'not_changed_log_stale');
    }
  };

  // Erst protokollieren, dann ändern. Ohne Eintrag wird nichts geschrieben.
  try {
    await log();
  } catch (error) {
    const failure = fail(502, 'log_failed_not_changed');
    // Zeitüberschreitung: Der Eintrag kann trotzdem angekommen sein.
    if (error instanceof WriteError && error.status === 0) await notDone(failure);
    return failure;
  }
  // Unmittelbar vor dem Schreiben noch einmal lesen: Hat inzwischen jemand geändert, bleibt dessen Stand stehen.
  try {
    const settled = await check();
    if (settled) return notDone(settled);
  } catch (error) {
    return notDone(codeOf(error));
  }
  try {
    await write();
  } catch (error) {
    if (!(error instanceof WriteError) || error.status !== 0) return notDone(codeOf(error));
    // Zeitüberschreitung: Die Änderung kann angekommen sein. Neu lesen und danach entscheiden.
    const there = await arrived().catch(() => null);
    if (there === null) return notDone(fail(502, 'change_unclear'), true);
    if (!there) return notDone(codeOf(error));
  }
  return { ok: true, changed: true, action: req.action, old: req.action === 'campaign_create' ? null : key, new: key, logged: true };
}

export interface CampaignForm { form: { id: string; test: boolean; state: Values } | null; truncated: string[] }

/** Stand einer Kampagne für das Formular: eine Anfrage, nur beim Öffnen. */
export async function loadCampaignForm(client: Client, id: string): Promise<CampaignForm> {
  const { records } = await client.list(TABLES.campaigns, 'Kampagne (Formular)', {
    fields: [...NAMES, 'Status', 'Testdaten'], filterByFormula: `RECORD_ID()='${id}'`, maxPages: 1,
  });
  const rec = records.find((r) => r.id === id);
  return { form: rec ? { id, test: rec.fields['Testdaten'] === true, state: campaignState(rec.fields) } : null, truncated: [] };
}
