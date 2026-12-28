// Wächter (#696): läuft alle 5 Minuten als Zeitplan, auch ohne offenes Dashboard. Meldet Ausfälle direkt an Telegram,
// weil „StepSales – Alert“ selbst in n8n läuft und aus Airtable liest. Abgestürzte Workflows kommen ins Fehler-Log;
// die meldet „Alert“. Airtable wird im Normalfall nicht gefragt (Monatslimit): Fällt es aus, fehlt „Alert“ der Erfolg.
//
// #829 Alarmzentrale: Jede Meldung des Wächters wird als Eintrag mit Beginn, Ende und Dauer im KV-Speicher geführt
// (gleicher Speicher WATCH_STATE, Schlüssel incidents). Dazu entstehen Tagesberichte (Schlüssel reports), die auch
// ältere Tage nachlesbar halten. Fehler lassen sich in Voice Control erledigen, zuweisen und mit einer Notiz
// versehen; jede Änderung steht mit Person im Protokoll des Eintrags. Telegram meldet weiter und verlinkt auf den
// Eintrag (#alerts?entry=<id>).

import { writer, type ControlEnv } from './control.ts';
import { lastSuccessAt, loadLive, type LiveEnv } from './live.ts';
import type { WatchDailyReport, WatchData, WatchIncident, WatchStore } from './types.ts';

export interface WatchEnv extends LiveEnv, ControlEnv {
  WATCH_STATE: WatchStore;
  TELEGRAM_BOT_TOKEN?: string;
  TELEGRAM_CHAT_ID?: string;
}

interface State {
  /** Laufende Störungen; sent: gemeldet. Gemeldet wird erst, was zwei Läufe hintereinander gestört ist. */
  down: Record<string, { since: string; sent: boolean; problem?: string }>;
  /** Schon ins Fehler-Log geschriebene Abstürze (Kurztext). */
  crashes: string[];
}

const ALERT_WORKFLOW = 'StepSales – Alert';
/** „Alert“ läuft alle 10 Minuten: zwei ausgefallene Läufe plus Reserve. */
const ALERT_MAX_MINUTES = 25;
const LABELS = { n8n: 'n8n', livekit: 'LiveKit', stripe: 'Stripe', apify: 'Apify' } as const;
const REASONS: Record<string, string> = { auth: 'Zugriff abgelehnt', unreachable: 'nicht erreichbar', error: 'antwortet mit Fehler' };
const INCIDENTS_KEY = 'incidents';
const REPORTS_KEY = 'reports';
const MAX_INCIDENTS = 200;
const MAX_REPORTS = 60;
const MAX_HISTORY = 50;
const DASHBOARD_URL = 'https://vc.activi.io';
const ACTION_TEXT_LIMIT = 1000;

const berlin = (iso: string, options: Intl.DateTimeFormatOptions): string => new Date(iso).toLocaleString('de-DE', { timeZone: 'Europe/Berlin', ...options });
const day = (iso: string): string => berlin(iso, { day: '2-digit', month: '2-digit', year: 'numeric' });
const clock = (iso: string): string => berlin(iso, { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });

/** Kalendertag in Europe/Berlin als JJJJ-MM-TT. */
export function berlinDay(date: Date): string {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(date);
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}

function parseList<T>(raw: string | null): T[] {
  if (!raw) return [];
  try {
    const value = JSON.parse(raw);
    return Array.isArray(value) ? (value as T[]) : [];
  } catch {
    return [];
  }
}

function incidentKey(name: string): string {
  let hash = 5381;
  for (const char of name) hash = ((hash << 5) + hash + char.codePointAt(0)!) >>> 0;
  return hash.toString(36);
}

/** Feste Kennung aus Name und Beginn: Wiederholungen desselben Ausfalls zeigen auf denselben Eintrag. */
export function incidentId(name: string, since: string): string {
  return `w-${incidentKey(name)}-${Date.parse(since).toString(36)}`;
}

export function incidentLink(id: string): string {
  return `${DASHBOARD_URL}/#alerts?entry=${encodeURIComponent(id)}`;
}

const newestIncidents = (list: WatchIncident[]): WatchIncident[] =>
  [...list].sort((a, b) => Date.parse(b.start) - Date.parse(a.start) || a.id.localeCompare(b.id));

/** Liest Einträge und Tagesberichte aus dem KV-Speicher; fehlt die Bindung oder ist etwas leer, bleibt die Liste leer. */
export async function loadWatchData(store: WatchStore | undefined): Promise<WatchData> {
  if (!store) return { incidents: [], reports: [] };
  const [rawIncidents, rawReports] = await Promise.all([store.get(INCIDENTS_KEY), store.get(REPORTS_KEY)]);
  return {
    incidents: newestIncidents(parseList<WatchIncident>(rawIncidents)),
    reports: parseList<WatchDailyReport>(rawReports).sort((a, b) => b.date.localeCompare(a.date)),
  };
}

function appendHistory(incident: WatchIncident, entry: WatchIncident['history'][number]): void {
  incident.history = [...incident.history, entry].slice(-MAX_HISTORY);
}

function reportForDay(date: string, incidents: WatchIncident[]): Omit<WatchDailyReport, 'generatedAt'> {
  const relevant = incidents
    .filter((incident) => {
      const startDay = berlinDay(new Date(incident.start));
      const endDay = incident.end ? berlinDay(new Date(incident.end)) : null;
      return startDay <= date && (endDay === null || endDay >= date);
    })
    .sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
  const started = relevant.filter((incident) => berlinDay(new Date(incident.start)) === date).length;
  const ended = relevant.filter((incident) => (incident.end ? berlinDay(new Date(incident.end)) === date : false)).length;
  const open = relevant.filter((incident) => incident.end === null && berlinDay(new Date(incident.start)) <= date).length;
  const lines = relevant.map((incident) => {
    const start = clock(incident.start);
    const end = incident.end ? clock(incident.end) : 'offen';
    const duration = incident.end ? ` (${Math.max(0, Math.round((Date.parse(incident.end) - Date.parse(incident.start)) / 60_000))} Min.)` : '';
    const state = incident.resolvedAt ? ` – erledigt von ${incident.resolvedBy ?? 'unbekannt'}` : '';
    const assigned = incident.assignee ? ` – zugewiesen an ${incident.assignee}` : '';
    const note = incident.note ? ` – Notiz: ${incident.note}` : '';
    return `- ${start}–${end} ${incident.name}: ${incident.problem}${duration}${state}${assigned}${note}`;
  });
  const headline = `Wächter-Bericht ${date}: ${started} begonnen, ${ended} beendet, ${open} offen`;
  return { date, started, ended, open, text: [headline, ...lines].join('\n') };
}

async function sendTelegram(env: WatchEnv, text: string, doFetch: typeof fetch): Promise<boolean> {
  if (!env.TELEGRAM_BOT_TOKEN || !env.TELEGRAM_CHAT_ID) {
    console.error(JSON.stringify({ message: 'watch_telegram', error: 'not_configured' }));
    return false;
  }
  let status = 0;
  try {
    const response = await doFetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: env.TELEGRAM_CHAT_ID, text }),
      signal: AbortSignal.timeout(8000),
    });
    status = response.status;
  } catch {
    // Nur der Status geht ins Log: Die Adresse enthält das Token.
  }
  if (status !== 200) console.error(JSON.stringify({ message: 'watch_telegram', status }));
  return status === 200;
}

function cloneIncidents(raw: string | null): WatchIncident[] {
  return parseList<WatchIncident>(raw).map((incident) => ({ ...incident, history: Array.isArray(incident.history) ? [...incident.history] : [] }));
}

function capIncidents(incidents: WatchIncident[]): WatchIncident[] {
  // Offene Störungen nie wegkürzen, auch wenn der Verlauf lang ist.
  const open = incidents.filter((incident) => incident.end === null);
  const closed = newestIncidents(incidents.filter((incident) => incident.end !== null)).slice(0, Math.max(0, MAX_INCIDENTS - open.length));
  return newestIncidents([...open, ...closed]);
}

/** Schreibt den Tagesbericht nur, wenn er sich inhaltlich geändert hat; liefert, ob geschrieben wurde. */
async function updateReport(store: WatchStore, incidents: WatchIncident[], now: Date, at: string): Promise<boolean> {
  const reports = parseList<WatchDailyReport>(await store.get(REPORTS_KEY));
  const today = berlinDay(now);
  const previous = reports.find((report) => report.date === today);
  const computed = reportForDay(today, incidents);
  if (previous && previous.text === computed.text && previous.started === computed.started && previous.ended === computed.ended && previous.open === computed.open) return false;
  const next = [...reports.filter((report) => report.date !== today), { ...computed, generatedAt: at }]
    .sort((a, b) => b.date.localeCompare(a.date)).slice(0, MAX_REPORTS);
  await store.put(REPORTS_KEY, JSON.stringify(next));
  return true;
}

interface PendingAlert {
  name: string;
  problem: string;
  since: string;
}

/** Serialisiert alle Änderungen an incidents (Wächterlauf und Alarmzentrale) nacheinander. */
class IncidentLock {
  private queue: Promise<unknown> = Promise.resolve();

  /** Führt den Auftrag erst nach dem vorigen aus; ein Fehler blockiert spätere Aufträge nicht, wird aber weitergegeben. */
  run<T>(job: () => Promise<T>): Promise<T> {
    const next = this.queue.then(job, job);
    this.queue = next.catch(() => undefined);
    return next;
  }
}
const incidentLock = new IncidentLock();
// Wächter und Aktionen lesen den incidents-Stand erst innerhalb dieser Sperre; so überschreiben sie sich nicht.
const withIncidentLock = <T>(job: () => Promise<T>): Promise<T> => incidentLock.run(job);

export async function runWatch(env: WatchEnv, doFetch: typeof fetch, now: Date): Promise<void> {
  const at = now.toISOString();
  const before = await env.WATCH_STATE.get('state');
  const state: State = before ? JSON.parse(before) : { down: {}, crashes: [] };
  const live = await loadLive(env, doFetch, now, 0);
  const airtable = writer(env, doFetch);

  // Text = gestört, null = in Ordnung. Was fehlt, ließ sich nicht prüfen und bleibt, wie es war.
  const checks: Record<string, string | null> = {};
  for (const [key, label] of Object.entries(LABELS) as [keyof typeof LABELS, string][]) {
    const { code, status } = live[key];
    if (code !== 'not_configured') checks[label] = code === 'ok' ? null : `${REASONS[code]}${status ? ` (${status})` : ''}`;
  }

  if (live.n8n.data) {
    const alert = live.n8n.data.workflows.find((w) => w.name === ALERT_WORKFLOW);
    try {
      const last = alert?.active ? await lastSuccessAt(env, doFetch, alert.id) : null;
      if (!alert?.active) checks['Alarm-Workflow'] = 'ist in n8n nicht aktiv';
      else if (last && now.getTime() - Date.parse(last) <= ALERT_MAX_MINUTES * 60_000) checks['Alarm-Workflow'] = null;
      else {
        const reachable = await airtable.configRows(['dial_enabled']).then(() => true, () => false);
        checks['Alarm-Workflow'] = `letzter Erfolg ${last ? clock(last) : 'unbekannt'}; Airtable ${reachable ? 'antwortet' : 'antwortet nicht'}`;
      }
    } catch {
      // n8n fiel zwischen zwei Abfragen aus: Der nächste Lauf sieht es.
    }

    const seen: string[] = [];
    for (const w of live.n8n.data.workflows) {
      if (!w.lastFailed) continue;
      // shortcut: ein Eintrag je Workflow und Tag; weitere Abstürze am selben Tag zeigt nur „Systeme live“.
      const title = `Workflow abgestürzt · ${w.name} · ${day(w.lastFailed.at)}`;
      if (!state.crashes.includes(title)) {
        try {
          // Ohne Fehlertext: Der kann Daten aus dem Lauf enthalten. Die Ursache steht hinter dem Link.
          await airtable.log({
            Kurztext: title, Zeit: w.lastFailed.at, Stufe: 'error', Quelle: 'n8n', Workflow: w.name, 'Ausführungs-ID': w.lastFailed.id,
            Meldung: `Ursache in n8n ansehen: ${(env.N8N_API_URL ?? '').replace(/\/+$/, '')}/workflow/${w.id}/executions/${w.lastFailed.id}`,
          });
        } catch {
          console.error(JSON.stringify({ message: 'watch_log', workflow: w.name }));
          continue; // nicht gemerkt: nächster Lauf versucht es erneut
        }
      }
      seen.push(title);
    }
    state.crashes = seen;
  }

  const down = { ...state.down };
  const news: string[] = [];
  const due: PendingAlert[] = [];
  const ongoing: PendingAlert[] = [];
  const recovered: string[] = [];
  const recoveredSent: PendingAlert[] = [];
  for (const [name, problem] of Object.entries(checks)) {
    const known = state.down[name];
    if (problem === null) {
      recovered.push(name);
      if (known?.sent) {
        const link = incidentLink(incidentId(name, known.since));
        news.push(`✅ ${name}: wieder in Ordnung (gestört seit ${clock(known.since)})\n${link}`);
        recoveredSent.push({ name, problem: known.problem ?? 'Störung gemeldet', since: known.since });
      }
      delete down[name];
    } else if (!known) down[name] = { since: at, sent: false, problem };
    else if (!known.sent) {
      due.push({ name, problem, since: known.since });
      news.push(`🔴 ${name}: ${problem} (seit ${clock(known.since)})\n${incidentLink(incidentId(name, known.since))}`);
      down[name] = { ...known, sent: true, problem };
    } else {
      ongoing.push({ name, problem, since: known.since });
      down[name] = { ...known, problem };
    }
  }
  const delivered = !news.length || (await sendTelegram(env, `StepSales Wächter\n\n${news.join('\n')}\n\nDashboard: ${DASHBOARD_URL}`, doFetch));
  // Nicht zugestellt: Bekanntes bleibt, wie es war, und wird erneut gemeldet; neu Entdecktes geht nicht verloren.
  state.down = delivered ? down : { ...down, ...state.down };
  const after = JSON.stringify(state);

  await withIncidentLock(async () => {
    const rawIncidents = await env.WATCH_STATE.get(INCIDENTS_KEY);
    const incidents = cloneIncidents(rawIncidents);
    let incidentsChanged = false;

    const ensureIncident = (alert: PendingAlert, notified: boolean): WatchIncident => {
      const id = incidentId(alert.name, alert.since);
      let incident = incidents.find((item) => item.id === id);
      if (!incident) {
        incident = {
          id, name: alert.name, problem: alert.problem, start: alert.since, end: null, notifiedAt: null, resolvedAt: null, resolvedBy: null,
          assignee: null, note: '', history: [{ at, by: 'Wächter', action: 'created' }], updatedAt: at,
        };
        incidents.push(incident);
        incidentsChanged = true;
      }
      if (incident.problem !== alert.problem) {
        incident.problem = alert.problem;
        incident.updatedAt = at;
        incidentsChanged = true;
      }
      if (notified && !incident.notifiedAt) {
        incident.notifiedAt = at;
        incident.updatedAt = at;
        appendHistory(incident, { at, by: 'Wächter', action: 'notified' });
        incidentsChanged = true;
      }
      return incident;
    };

    // Gemeldet (oder zur Meldung fällig): Eintrag anlegen oder aktualisieren. Bei gescheitertem Telegram bleibt
    // notifiedAt leer, der nächste Lauf versucht die Meldung erneut. Bei known.sent wird ein fehlender Eintrag
    // wiederhergestellt, damit ein früherer Schreibfehler einen Alert nicht dauerhaft unsichtbar macht.
    for (const alert of due) ensureIncident(alert, delivered);
    for (const alert of ongoing) {
      const incident = ensureIncident(alert, true);
      if (incident.end !== null) {
        incident.end = null;
        incident.updatedAt = at;
        incidentsChanged = true;
      }
    }

    // Wieder in Ordnung: jeden offenen Eintrag dieses Namens schließen, auch wenn die rote Meldung nie rausging
    // oder der Eintrag in einem früheren Lauf verloren ging. Grüne Meldungen brauchen einen Eintrag.
    for (const name of recovered) {
      for (const incident of incidents.filter((item) => item.name === name && item.end === null)) {
        incident.end = at;
        incident.updatedAt = at;
        appendHistory(incident, { at, by: 'Wächter', action: 'ended' });
        incidentsChanged = true;
      }
    }
    for (const alert of recoveredSent) {
      const id = incidentId(alert.name, alert.since);
      const existing = incidents.find((item) => item.id === id);
      if (!existing) {
        incidents.push({
          id, name: alert.name, problem: alert.problem, start: alert.since, end: at, notifiedAt: at, resolvedAt: null, resolvedBy: null,
          assignee: null, note: '', history: [
            { at, by: 'Wächter', action: 'created' }, { at, by: 'Wächter', action: 'notified' }, { at, by: 'Wächter', action: 'ended' },
          ], updatedAt: at,
        });
        incidentsChanged = true;
      } else if (existing.end === null) {
        existing.end = at;
        existing.updatedAt = at;
        appendHistory(existing, { at, by: 'Wächter', action: 'ended' });
        incidentsChanged = true;
      }
    }

    const capped = capIncidents(incidents);
    const incidentText = JSON.stringify(capped);
    // Erst die Einträge, dann den Wächterzustand, zuletzt den Tagesbericht: Scheitert der Bericht, wird keine
    // bereits zugestellte Telegram-Meldung wiederholt; scheitert der Zustand, wird der Eintrag beim nächsten
    // Lauf wiedergefunden, statt einen Alert als gesendet zu merken, dessen Eintrag fehlt.
    if ((rawIncidents ?? '[]') !== incidentText) await env.WATCH_STATE.put(INCIDENTS_KEY, incidentText);
    if (after !== before) await env.WATCH_STATE.put('state', after);
    await updateReport(env.WATCH_STATE, capped, now, at);
    console.log(JSON.stringify({ message: 'watch', down: Object.keys(state.down), crashes: state.crashes.length, incidents: incidentsChanged ? capped.length : 0 }));
  });
}

// ---- Alarmzentrale: Fehler erledigen, zuweisen, Notiz (#829) --------------

export interface WatchActionRequest {
  action: 'watch_incident';
  id: string;
  op: 'resolve' | 'reopen' | 'assign' | 'note';
  value?: string;
}

export type WatchActionResult = { ok: true; changed: boolean } | { ok: false; status: number; code: string };

/** Prüft den Rumpf einer Aktion der Alarmzentrale. `confirm: true` wie bei den Schaltern. */
export function parseWatchAction(body: unknown): WatchActionRequest | string {
  if (!body || typeof body !== 'object') return 'bad_body';
  const b = body as Record<string, unknown>;
  if (b.confirm !== true) return 'confirm_missing';
  if (typeof b.id !== 'string' || !/^w-[a-z0-9]+-[a-z0-9]+$/.test(b.id)) return 'bad_id';
  if (b.op !== 'resolve' && b.op !== 'reopen' && b.op !== 'assign' && b.op !== 'note') return 'bad_op';
  if (b.op === 'assign' || b.op === 'note') {
    if (typeof b.value !== 'string') return 'bad_value';
    if (b.value.length > ACTION_TEXT_LIMIT) return 'too_long';
    return { action: 'watch_incident', id: b.id, op: b.op, value: b.value.trim() };
  }
  return { action: 'watch_incident', id: b.id, op: b.op };
}

/** Führt eine Aktion auf einem Wächter-Eintrag aus. Protokolliert zuerst mit Person, dann wird gespeichert. */
export async function runWatchAction(
  req: WatchActionRequest,
  store: WatchStore | undefined,
  viewer: string,
  now: Date,
): Promise<WatchActionResult> {
  if (!store) return { ok: false, status: 503, code: 'not_configured' };
  return withIncidentLock(async () => {
    const incidents = cloneIncidents(await store.get(INCIDENTS_KEY));
    const incident = incidents.find((item) => item.id === req.id);
    if (!incident) return { ok: false, status: 404, code: 'not_found' };
    const at = now.toISOString();
    let changed = false;
    if (req.op === 'resolve') {
      if (!incident.resolvedAt) {
        incident.resolvedAt = at;
        incident.resolvedBy = viewer;
        appendHistory(incident, { at, by: viewer, action: 'resolved' });
        changed = true;
      }
    } else if (req.op === 'reopen') {
      if (incident.resolvedAt) {
        incident.resolvedAt = null;
        incident.resolvedBy = null;
        appendHistory(incident, { at, by: viewer, action: 'reopened' });
        changed = true;
      }
    } else if (req.op === 'assign') {
      const next = req.value ? req.value : null;
      if ((incident.assignee ?? null) !== next) {
        incident.assignee = next;
        appendHistory(incident, { at, by: viewer, action: 'assigned', detail: next ?? '–' });
        changed = true;
      }
    } else if (req.op === 'note') {
      const next = req.value ?? '';
      if (incident.note !== next) {
        incident.note = next;
        appendHistory(incident, { at, by: viewer, action: 'note', detail: next.slice(0, 300) });
        changed = true;
      }
    }
    if (changed) {
      incident.updatedAt = at;
      const capped = capIncidents(incidents);
      await store.put(INCIDENTS_KEY, JSON.stringify(capped));
      // Den heutigen Tagesbericht nachziehen, damit Notiz/Erledigt dort auch steht.
      const reports = parseList<WatchDailyReport>(await store.get(REPORTS_KEY));
      if (reports.some((report) => report.date === berlinDay(now))) await updateReport(store, capped, now, at);
    }
    return { ok: true, changed };
  });
}
