// Seite „Anrufzeiten und Leitungen“ (#846): feste Liste von Werten aus Airtable `Config` lesen und ändern.
// In `Config` liegen auch Zugangswerte: Gelesen und geschrieben wird nur, was in SETTING_KEYS steht. Kill-Switch,
// Testbetrieb, Zahlung, Obergrenze der Leitungen und Zeitzone gehören nicht dazu.
// `max_parallel_calls` wird hier nur gelesen; geschrieben wird es vom vorhandenen Schalter in control.ts.
// `retry_cycles` fehlt mit Absicht: Der Dispatcher liest den Schlüssel nicht (nur Agent-Tools und „Leads aus Firmen“).
//
// Kein Durable Object: Fensterbeginn und -ende gehen immer beide in einem Airtable-Aufruf (ganz oder gar nicht), jeder
// andere Wert ist für sich gültig. Auch zwei gleichzeitige Speicherungen hinterlassen deshalb immer gültige Werte.

import { TABLES, type Client } from './airtable.ts';
import { configRowsOf, configValue, errorCode, fail, writer, WriteError, type ControlEnv, type ControlResult } from './control.ts';
import { waitFor } from './inflight.ts';
import { DISPATCHER_SCHEDULE, isIsoDate } from './summary.ts';

export const SETTING_KEYS = ['call_days', 'call_window_start', 'call_window_end', 'sperrtage', 'max_parallel_calls', 'max_attempts'] as const;
export type SettingKey = (typeof SETTING_KEYS)[number];

/** Was zusammen gespeichert wird; ein halbes Anruffenster gibt es nicht. */
const GROUPS: readonly (readonly SettingKey[])[] = [['call_days'], ['call_window_start', 'call_window_end'], ['sperrtage'], ['max_attempts']];
const VALUE_MAX = 5_000;
/** Der Dispatcher startet den letzten Anruf 15 Minuten vor Fensterende und läuft alle 2 Minuten. */
const WINDOW_MIN_MINUTES = 15 + 2;
/** Höchstens 12 Versuche je Lead (ADR-0016). */
const ATTEMPTS_MAX = 12;

export interface SettingsExtra {
  fetchedAt: string;
  settings: { key: SettingKey; state: 'ok' | 'missing' | 'duplicate'; value: string }[];
  truncated: string[];
}

export async function loadSettingsExtra(client: Client, now: Date): Promise<SettingsExtra> {
  const { records, truncated } = await client.list(TABLES.config, 'Config', {
    fields: ['Schlüssel', 'Wert'], filterByFormula: `OR(${SETTING_KEYS.map((key) => `{Schlüssel}='${key}'`).join(',')})`, maxPages: 1,
  });
  return {
    fetchedAt: now.toISOString(),
    // Nur die Schlüssel der Liste, auch wenn die Antwort mehr Zeilen enthält.
    settings: SETTING_KEYS.map((key) => {
      const row = configValue(records, key);
      return { key, state: row ? 'ok' : configRowsOf(records, key).length ? 'duplicate' : 'missing', value: row?.value ?? '' };
    }),
    truncated: truncated ? ['Config'] : [],
  };
}

export interface SettingsRequest {
  action: 'settings_save';
  /** Neue Werte in der Schreibweise, die der Dispatcher liest. */
  values: Partial<Record<SettingKey, string>>;
  /** Text, den die Person im Formular gesehen hat; passt er nicht mehr, gilt 409 conflict. */
  seen: Partial<Record<SettingKey, string>>;
}

const minutesOf = (value: string): number | null => (/^([01]\d|2[0-3]):[0-5]\d$/.test(value) ? Number(value.slice(0, 2)) * 60 + Number(value.slice(3)) : null);

/** Prüft die Werte einer Gruppe wie das „Gate“ des Dispatchers; gibt bei einem ungültigen Wert den Fehlercode zurück. */
function checked(values: Partial<Record<SettingKey, string>>): Partial<Record<SettingKey, string>> | string {
  if (values.call_days !== undefined) {
    const days = values.call_days.split(',').map((x) => x.trim());
    if (days.some((day) => day === '6' || day === '7')) return 'weekend_blocked';
    if (days.some((day) => !/^[1-5]$/.test(day)) || new Set(days).size !== days.length) return 'call_days_invalid';
    return { call_days: days.sort().join(',') };
  }
  if (values.sperrtage !== undefined) {
    const days = values.sperrtage.split(/[\s,;]+/).filter(Boolean);
    return days.every(isIsoDate) ? { sperrtage: [...new Set(days)].sort().join(',') } : 'blocked_days_invalid';
  }
  if (values.max_attempts !== undefined) {
    const n = values.max_attempts.trim();
    return /^[1-9]\d?$/.test(n) && Number(n) <= ATTEMPTS_MAX ? { max_attempts: n } : 'attempts_invalid';
  }
  const from = minutesOf(values.call_window_start ?? '');
  const to = minutesOf(values.call_window_end ?? '');
  if (from === null || to === null) return 'window_time_invalid';
  if (to - from < WINDOW_MIN_MINUTES) return 'window_order_invalid';
  if (from < DISPATCHER_SCHEDULE.fromHour * 60 || to > (DISPATCHER_SCHEDULE.toHour + 1) * 60) return 'window_outside_schedule';
  return values;
}

/** Prüft den Rumpf: Rückfrage, genau eine Gruppe aus der festen Liste, gesehener Stand, gültige Werte. */
export function parseSettingsAction(body: unknown): SettingsRequest | string {
  if (!body || typeof body !== 'object') return 'bad_body';
  const b = body as Record<string, unknown>;
  if (b.confirm !== true) return 'confirm_missing';
  if (b.action !== 'settings_save') return 'bad_action';
  if (!b.values || typeof b.values !== 'object') return 'bad_setting';
  const given = b.values as Record<string, unknown>;
  const names = Object.keys(given);
  const group = GROUPS.find((keys) => keys.length === names.length && keys.every((key) => Object.hasOwn(given, key)));
  if (!group) return 'bad_setting';
  if (!b.seen || typeof b.seen !== 'object') return 'bad_seen';
  const shown = b.seen as Record<string, unknown>;
  const values: Partial<Record<SettingKey, string>> = {};
  const seen: Partial<Record<SettingKey, string>> = {};
  for (const key of group) {
    const value = given[key];
    const old = Object.hasOwn(shown, key) ? shown[key] : undefined;
    if (typeof value !== 'string' || value.length > VALUE_MAX) return 'bad_value';
    if (typeof old !== 'string') return 'bad_seen';
    values[key] = value;
    seen[key] = old;
  }
  const valid = checked(values);
  return typeof valid === 'string' ? valid : { action: 'settings_save', values: valid, seen };
}

// Nacheinander je Worker-Instanz, auch die Leitungen dieser Seite: Die zweite Speicherung liest den Stand nach der ersten.
// Höchstens `waitMs`: Bricht die vorige Anfrage ab, wird sie nie fertig (siehe inflight.ts).
let queue: Promise<unknown> = Promise.resolve();
export function settingsInOrder(waitMs: number, job: () => Promise<ControlResult>): Promise<ControlResult> {
  const next = waitFor(queue, waitMs).then(job);
  queue = next.catch(() => undefined);
  return next;
}

export async function runSettingsAction(req: SettingsRequest, env: ControlEnv, viewer: string, now: Date, doFetch: typeof fetch): Promise<ControlResult> {
  if (!env.AIRTABLE_WRITE_TOKEN || !env.AIRTABLE_BASE_ID || !env.AIRTABLE_API_URL) return fail(503, 'not_configured');
  const w = writer(env, doFetch);
  const keys = Object.keys(req.values) as SettingKey[];
  /** Jeder Schlüssel muss genau einmal in Config stehen; angelegt wird nichts. */
  const read = async (): Promise<{ key: SettingKey; id: string; value: string }[] | ControlResult> => {
    const rows = await w.configRows(keys);
    const found = [];
    for (const key of keys) {
      const row = configValue(rows, key);
      if (!row) return fail(409, configRowsOf(rows, key).length > 1 ? 'config_key_duplicate' : 'config_key_missing');
      found.push({ key, ...row });
    }
    return found;
  };
  const holds = (rows: { key: SettingKey; value: string }[], want: Partial<Record<SettingKey, string>>): boolean => rows.every((row) => row.value === want[row.key]);
  const codeOf = (error: unknown): ControlResult => errorCode(error instanceof WriteError ? error.status : -1);

  let current;
  try {
    current = await read();
  } catch (error) {
    return codeOf(error);
  }
  if (!Array.isArray(current)) return current;
  if (!holds(current, req.seen)) return fail(409, 'conflict');
  const result = { ok: true as const, action: req.action, old: req.seen, new: req.values };
  if (holds(current, req.values)) return { ...result, changed: false, logged: false };

  const stamp = now.toISOString();
  const change = keys.map((key) => `Config.${key} ${JSON.stringify(req.seen[key])} → ${JSON.stringify(req.values[key])}`).join(', ');
  const log = (prefix = '', extra: Record<string, unknown> = {}): Promise<void> => w.log({
    Kurztext: `Voice Control: ${prefix}${change}`.slice(0, 250),
    Zeit: stamp,
    Stufe: 'info',
    Workflow: 'Voice Control (Dashboard)',
    Meldung: JSON.stringify({ wer: viewer, wann: stamp, was: keys.map((key) => `Config.${key}`).join(', '), alt: req.seen, neu: req.values, ...extra }),
    Erledigt: true,
    'Erledigt von': 'Voice Control',
  });
  /** Der erste Eintrag nennt eine Änderung, die nicht (sicher) steht: ein zweiter stellt das richtig. */
  const notDone = async (failure: ControlResult, unclear = false): Promise<ControlResult> => {
    try {
      await log(unclear ? 'Ausführung unklar: ' : 'nicht ausgeführt: ', { ausgefuehrt: unclear ? null : false, grund: failure.ok ? '' : failure.code });
      return failure;
    } catch {
      return unclear ? failure : fail(502, 'not_changed_log_stale');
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
  // Unmittelbar vor dem Schreiben noch einmal lesen: Hat inzwischen jemand geändert, bleibt dessen Wert stehen.
  let latest;
  try {
    latest = await read();
  } catch (error) {
    return notDone(codeOf(error));
  }
  if (!Array.isArray(latest)) return notDone(latest);
  if (!holds(latest, req.seen)) return notDone(fail(409, 'conflict'));
  try {
    await w.patchMany(TABLES.config, latest.map(({ key, id }) => ({ id, fields: { Wert: req.values[key] } })));
  } catch (error) {
    if (!(error instanceof WriteError) || error.status !== 0) return notDone(codeOf(error));
    // Zeitüberschreitung: Die Änderung kann angekommen sein. Neu lesen und danach entscheiden.
    try {
      const after = await read();
      if (!Array.isArray(after) || !holds(after, req.values)) return notDone(codeOf(error));
    } catch {
      return notDone(fail(502, 'change_unclear'), true);
    }
  }
  return { ...result, changed: true, logged: true };
}
