// Termine und Follow-ups in Voice Control (#833): anlegen, verschieben, Status ändern.
// Jede Änderung wird zuerst im Fehler-Log protokolliert (wer, wann, was, alt, neu) und danach in Airtable geschrieben.
// Termine folgen denselben Zeitregeln wie bei der Agentin (#914, Node „Appointment: check slot“ in Agent-Tools); gesperrte Leads (DNC) bekommen keinen neuen Termin.

import { TABLES } from './airtable.ts';
import { writer, WriteError, type ControlEnv } from './control.ts';

const RECORD_ID = /^rec[A-Za-z0-9]{14}$/;
const EXECUTIONS = new Set(['agent', 'mensch']);
const APPOINTMENT_STATUS = new Set(['scheduled', 'done', 'no_show', 'rescheduled', 'cancelled']);
const FOLLOWUP_STATUS = new Set(['planned', 'sent', 'failed', 'cancelled']);
const DEFAULT_TZ = 'Europe/Berlin';
const WEEKDAYS: Record<string, number> = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 };

export type ScheduleRequest =
  | { action: 'appointment_create'; leadId: string; start: string; durationMin: number; execution: string }
  | { action: 'appointment_update'; id: string; start?: string; durationMin?: number; execution?: string; status?: string }
  | { action: 'followup_update'; id: string; scheduledAt?: string; status?: string };

export type ScheduleResult =
  | { ok: true; changed: boolean; action: string; newId?: string }
  | { ok: false; status: number; code: string };

const fail = (status: number, code: string): ScheduleResult => ({ ok: false, status, code });

const ISO_ZONED = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/;

function isoDate(value: unknown): string | null {
  if (typeof value !== 'string' || !ISO_ZONED.test(value)) return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

/** Prüft den Rumpf; alle schreibenden Aktionen brauchen confirm: true. */
export function parseScheduleAction(body: unknown): ScheduleRequest | string {
  if (!body || typeof body !== 'object') return 'bad_body';
  const b = body as Record<string, unknown>;
  if (b.confirm !== true) return 'confirm_missing';
  if (b.action === 'appointment_create') {
    if (typeof b.leadId !== 'string' || !RECORD_ID.test(b.leadId)) return 'bad_id';
    const start = isoDate(b.start);
    if (!start) return 'bad_start';
    if (!Number.isInteger(b.durationMin) || (b.durationMin as number) < 5 || (b.durationMin as number) > 480) return 'bad_duration';
    if (typeof b.execution !== 'string' || !EXECUTIONS.has(b.execution)) return 'bad_execution';
    return { action: 'appointment_create', leadId: b.leadId, start, durationMin: b.durationMin as number, execution: b.execution };
  }
  if (b.action === 'appointment_update') {
    if (typeof b.id !== 'string' || !RECORD_ID.test(b.id)) return 'bad_id';
    const result: ScheduleRequest = { action: 'appointment_update', id: b.id };
    if (b.start !== undefined) {
      const start = isoDate(b.start);
      if (!start) return 'bad_start';
      result.start = start;
    }
    if (b.durationMin !== undefined) {
      if (!Number.isInteger(b.durationMin) || (b.durationMin as number) < 5 || (b.durationMin as number) > 480) return 'bad_duration';
      result.durationMin = b.durationMin as number;
    }
    if (b.execution !== undefined) {
      if (typeof b.execution !== 'string' || !EXECUTIONS.has(b.execution)) return 'bad_execution';
      result.execution = b.execution;
    }
    if (b.status !== undefined) {
      if (typeof b.status !== 'string' || !APPOINTMENT_STATUS.has(b.status)) return 'bad_status';
      result.status = b.status;
    }
    if (result.start === undefined && result.durationMin === undefined && result.execution === undefined && result.status === undefined) return 'no_change';
    return result;
  }
  if (b.action === 'followup_update') {
    if (typeof b.id !== 'string' || !RECORD_ID.test(b.id)) return 'bad_id';
    const result: ScheduleRequest = { action: 'followup_update', id: b.id };
    if (b.scheduledAt !== undefined) {
      const scheduledAt = isoDate(b.scheduledAt);
      if (!scheduledAt) return 'bad_start';
      result.scheduledAt = scheduledAt;
    }
    if (b.status !== undefined) {
      if (typeof b.status !== 'string' || !FOLLOWUP_STATUS.has(b.status)) return 'bad_status';
      result.status = b.status;
    }
    if (result.scheduledAt === undefined && result.status === undefined) return 'no_change';
    return result;
  }
  return 'bad_action';
}

function localParts(iso: string, timezone: string): { date: string; day: number; minutes: number } | null {
  try {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: timezone, weekday: 'short', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    }).formatToParts(new Date(iso));
    const get = (type: string) => parts.find((part) => part.type === type)?.value ?? '';
    const day = WEEKDAYS[get('weekday')];
    const hours = Number(get('hour'));
    const minutes = Number(get('minute'));
    if (!day || !Number.isFinite(hours) || !Number.isFinite(minutes)) return null;
    return { date: `${get('year')}-${get('month')}-${get('day')}`, day, minutes: hours * 60 + minutes };
  } catch {
    return null;
  }
}

function hm(value: string, fallback: number): number {
  const match = /^(\d{1,2}):(\d{2})$/.exec(value.trim());
  if (!match) return fallback;
  return Number(match[1]) * 60 + Number(match[2]);
}

/** Prüft, ob Start (und Ende mit Dauer) in den Anrufzeiten aus Config liegen und der Start mindestens 15 Minuten vor deren Ende. */
export function withinCallWindow(startIso: string, durationMin: number, cfg: Record<string, string>): boolean {
  const timezone = cfg.timezone || DEFAULT_TZ;
  // #508: Wochenende fest gesperrt, auch wenn call_days 6 oder 7 enthält.
  const days = (cfg.call_days || '1,2,3,4,5').split(',').map((part) => Number(part.trim())).filter((day) => day >= 1 && day <= 5);
  const local = localParts(startIso, timezone);
  if (!local) return false;
  const from = hm(cfg.call_window_start || '09:00', 9 * 60);
  const to = hm(cfg.call_window_end || '17:00', 17 * 60);
  return days.includes(local.day) && local.minutes >= from && local.minutes + durationMin <= to && local.minutes <= to - 15;
}

/** Grund, warum ein Termin nicht geht, oder null. `newStart`: Abstand zu jetzt nur prüfen, wenn der Beginn neu gesetzt wird. */
function slotError(startIso: string, durationMin: number, cfg: Record<string, string>, now: Date, newStart: boolean): string | null {
  const timezone = cfg.timezone || DEFAULT_TZ;
  const local = localParts(startIso, timezone);
  const today = localParts(now.toISOString(), timezone);
  if (!local || !today) return 'outside_call_hours';
  if (newStart) {
    if (Date.parse(startIso) < now.getTime() + 30 * 60_000) return 'start_too_soon';
    // 60 Kalendertage in Ortszeit wie luxon in n8n, damit die Zeitumstellung die Grenze nicht verschiebt.
    const lastDate = new Date(Date.parse(today.date) + 60 * 86_400_000).toISOString().slice(0, 10);
    if (local.date > lastDate || (local.date === lastDate && local.minutes > today.minutes)) return 'start_too_far';
  }
  if ((cfg.sperrtage || '').split(/[\s,;]+/).includes(local.date)) return 'day_blocked';
  return withinCallWindow(startIso, durationMin, cfg) ? null : 'outside_call_hours';
}

function configValue(rows: { fields: Record<string, unknown> }[], key: string): string {
  const row = rows.filter((item) => item.fields['Schlüssel'] === key).at(-1);
  const value = row?.fields['Wert'];
  return typeof value === 'string' ? value.trim() : '';
}

const SLOT_KEYS = ['timezone', 'call_days', 'call_window_start', 'call_window_end', 'sperrtage'];
async function slotConfig(w: ReturnType<typeof writer>): Promise<Record<string, string>> {
  const rows = await w.configRows(SLOT_KEYS);
  return Object.fromEntries(SLOT_KEYS.map((key) => [key, configValue(rows, key)]));
}

function protocol(short: string, details: Record<string, unknown>, level = 'info'): Record<string, unknown> {
  return {
    Kurztext: short.slice(0, 250),
    Zeit: details.wann,
    Stufe: level,
    Workflow: 'Voice Control (Dashboard)',
    Meldung: JSON.stringify(details),
    Erledigt: level === 'info',
    'Erledigt von': 'Voice Control',
  };
}

function failureCode(error: unknown): string {
  const status = error instanceof WriteError ? error.status : -1;
  return status === 404 ? 'record_not_found' : status === 401 || status === 403 ? 'auth' : status === 429 ? 'rate_limit' : 'airtable_error';
}

function failure(error: unknown): ScheduleResult {
  return fail(error instanceof WriteError && error.status === 404 ? 404 : 502, failureCode(error));
}

// Serialisiert Schreibvorgänge innerhalb eines Isolates, damit Doppelklicks oder gleichzeitige Anfragen
// nicht beide dieselbe deterministische Termin-ID anlegen. Zusätzlich verhindert die Vorabprüfung der
// Termin-ID Wiederholungen nach einem früheren erfolgreichen Anlegen.
let scheduleQueue: Promise<unknown> = Promise.resolve();
export function runScheduleAction(req: ScheduleRequest, env: ControlEnv, viewer: string, now: Date, doFetch: typeof fetch): Promise<ScheduleResult> {
  const job = () => runScheduleActionNow(req, env, viewer, now, doFetch);
  const next = scheduleQueue.then(job, job);
  scheduleQueue = next.catch(() => undefined);
  return next;
}

async function runScheduleActionNow(
  req: ScheduleRequest,
  env: ControlEnv,
  viewer: string,
  now: Date,
  doFetch: typeof fetch,
): Promise<ScheduleResult> {
  if (!env.AIRTABLE_WRITE_TOKEN || !env.AIRTABLE_BASE_ID || !env.AIRTABLE_API_URL) return fail(503, 'not_configured');
  const w = writer(env, doFetch);
  const stamp = now.toISOString();
  try {
    if (req.action === 'appointment_create') {
      const slot = slotError(req.start, req.durationMin, await slotConfig(w), now, true);
      if (slot) return fail(422, slot);
      const lead = await w.get(TABLES.leads, req.leadId);
      if (lead.fields['DNC'] === true || lead.fields['Status'] === 'dnc') return fail(409, 'lead_dnc');
      const key = `T-${stamp.slice(0, 10).replace(/-/g, '')}-${req.leadId}-${Date.parse(req.start).toString(36)}`;
      const existing = await w.find(TABLES.appointments, `{Termin-ID}='${key}'`);
      if (existing) return { ok: true, changed: false, action: req.action, newId: existing.id };
      const fields = {
        'Termin-ID': key, Start: req.start, 'Dauer Min': req.durationMin, Durchführung: req.execution,
        Status: 'scheduled', Lead: [req.leadId], Testdaten: lead.fields['Testdaten'] === true,
      };
      await w.log(protocol(`Termin anlegen: ${key} (${viewer})`, {
        wer: viewer, wann: stamp, was: 'Termin angelegt', tabelle: 'Termine', termin: key, lead: req.leadId, neu: fields,
      }));
      try {
        const created = await w.create(TABLES.appointments, fields);
        return { ok: true, changed: true, action: req.action, newId: created.id };
      } catch (error) {
        await w.log(protocol(`Termin anlegen fehlgeschlagen: ${key}`, {
          wer: viewer, wann: stamp, was: 'Termin anlegen fehlgeschlagen', tabelle: 'Termine', termin: key, fehler: failureCode(error),
        }, 'error')).catch(() => undefined);
        return failure(error);
      }
    }
    if (req.action === 'appointment_update') {
      const rec = await w.get(TABLES.appointments, req.id);
      const patch: Record<string, unknown> = {};
      const old: Record<string, unknown> = {};
      if (req.start !== undefined && req.start !== rec.fields['Start']) {
        const leadLinks = Array.isArray(rec.fields['Lead']) ? rec.fields['Lead'] : [];
        if (typeof leadLinks[0] === 'string' && RECORD_ID.test(leadLinks[0])) {
          const lead = await w.get(TABLES.leads, leadLinks[0]);
          if (lead.fields['DNC'] === true || lead.fields['Status'] === 'dnc') return fail(409, 'lead_dnc');
        }
        old.Start = rec.fields['Start']; patch.Start = req.start;
      }
      if (req.durationMin !== undefined && req.durationMin !== rec.fields['Dauer Min']) {
        old['Dauer Min'] = rec.fields['Dauer Min']; patch['Dauer Min'] = req.durationMin;
      }
      if (req.start !== undefined || req.durationMin !== undefined) {
        const nextStart = typeof (patch.Start ?? rec.fields['Start']) === 'string' ? String(patch.Start ?? rec.fields['Start']) : '';
        const nextDuration = typeof (patch['Dauer Min'] ?? rec.fields['Dauer Min']) === 'number' ? Number(patch['Dauer Min'] ?? rec.fields['Dauer Min']) : 15;
        const normalizedStart = isoDate(nextStart);
        const slot = normalizedStart ? slotError(normalizedStart, nextDuration, await slotConfig(w), now, patch.Start !== undefined) : 'outside_call_hours';
        if (slot) return fail(422, slot);
      }
      if (req.execution !== undefined && req.execution !== rec.fields['Durchführung']) {
        old['Durchführung'] = rec.fields['Durchführung']; patch['Durchführung'] = req.execution;
      }
      if (req.status !== undefined && req.status !== rec.fields['Status']) {
        old.Status = rec.fields['Status']; patch.Status = req.status;
      }
      if (!Object.keys(patch).length) return { ok: true, changed: false, action: req.action };
      await w.log(protocol(`Termin ändern: ${String(rec.fields['Termin-ID'] ?? req.id)} (${viewer})`, {
        wer: viewer, wann: stamp, was: 'Termin geändert', tabelle: 'Termine', id: req.id, alt: old, neu: patch,
      }));
      try {
        await w.patch(TABLES.appointments, req.id, patch);
        return { ok: true, changed: true, action: req.action };
      } catch (error) {
        await w.log(protocol(`Termin ändern fehlgeschlagen: ${req.id}`, {
          wer: viewer, wann: stamp, was: 'Termin ändern fehlgeschlagen', tabelle: 'Termine', id: req.id, fehler: failureCode(error),
        }, 'error')).catch(() => undefined);
        return failure(error);
      }
    }
    // followup_update
    const rec = await w.get(TABLES.followups, req.id);
    const patch: Record<string, unknown> = {};
    const old: Record<string, unknown> = {};
    if (req.scheduledAt !== undefined && req.scheduledAt !== rec.fields['Geplant für']) {
      old['Geplant für'] = rec.fields['Geplant für']; patch['Geplant für'] = req.scheduledAt;
    }
    if (req.status !== undefined && req.status !== rec.fields['Status']) {
      old.Status = rec.fields['Status']; patch.Status = req.status;
      if (req.status === 'sent') patch['Gesendet am'] = stamp;
    }
    if (!Object.keys(patch).length) return { ok: true, changed: false, action: req.action };
    await w.log(protocol(`Follow-up ändern: ${String(rec.fields['FU-ID'] ?? req.id)} (${viewer})`, {
      wer: viewer, wann: stamp, was: 'Follow-up geändert', tabelle: 'Follow-ups', id: req.id, alt: old, neu: patch,
    }));
    try {
      await w.patch(TABLES.followups, req.id, patch);
      return { ok: true, changed: true, action: req.action };
    } catch (error) {
      await w.log(protocol(`Follow-up ändern fehlgeschlagen: ${req.id}`, {
        wer: viewer, wann: stamp, was: 'Follow-up ändern fehlgeschlagen', tabelle: 'Follow-ups', id: req.id, fehler: failureCode(error),
      }, 'error')).catch(() => undefined);
      return failure(error);
    }
  } catch (error) {
    if (error instanceof WriteError) {
      if (error.status === 404) return fail(404, 'record_not_found');
      return fail(502, failureCode(error));
    }
    return fail(502, 'airtable_error');
  }
}
