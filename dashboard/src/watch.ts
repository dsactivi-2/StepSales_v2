// Wächter (#696): läuft alle 5 Minuten als Zeitplan, auch ohne offenes Dashboard. Meldet Ausfälle direkt an Telegram,
// weil „StepSales – Alert“ selbst in n8n läuft und aus Airtable liest. Abgestürzte Workflows kommen ins Fehler-Log;
// die meldet „Alert“. Airtable wird im Normalfall nicht gefragt (Monatslimit): Fällt es aus, fehlt „Alert“ der Erfolg.
// Ausnahme: die Erinnerung an nicht erledigte Fehler (#895) liest das Fehler-Log höchstens alle 4 Stunden.
//
// #829 Alarmzentrale: Jede Meldung des Wächters wird als Eintrag mit Beginn, Ende und Dauer im KV-Speicher geführt
// (gleicher Speicher WATCH_STATE, Schlüssel incidents). Dazu entstehen Tagesberichte (Schlüssel reports), die auch
// ältere Tage nachlesbar halten. Fehler lassen sich in Voice Control erledigen, zuweisen und mit einer Notiz
// versehen; jede Änderung steht mit Person im Protokoll des Eintrags. Telegram meldet weiter und verlinkt auf den
// Eintrag (#alerts?entry=<id>).

import { writer, type ControlEnv } from './control.ts';
import { lastSuccessAt, loadLive, type LiveEnv } from './live.ts';
import { readOpenErrors, runEngineerWebhooks, type WebhookEnv, type WebhookFault } from './webhooks.ts';
import { alertOverdue, engineerTracker, type EngineerEnv } from './engineer.ts';
import type { WatchDailyReport, WatchData, WatchIncident, WatchStore } from './types.ts';

export interface WatchEnv extends LiveEnv, ControlEnv {
  WATCH_STATE: WatchStore;
  TELEGRAM_BOT_TOKEN?: string;
  TELEGRAM_CHAT_ID?: string;
  /** Webhooks bei Störungen (#836), optional. Ohne URL und Secret bleibt die Zustellung aus. */
  ENGINEER_WEBHOOK_URL?: string;
  ENGINEER_WEBHOOK_SECRET?: string;
  AIRTABLE_TOKEN?: string;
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
/** Kennungen der nicht erledigten Einträge (#895): für den Hinweis auf jeder Seite reicht damit ein Lesen statt einer Liste. */
const OPEN_KEY = 'open_incidents';
/** Zeit der letzten Erinnerung (#895). */
const REMINDER_KEY = 'reminder';
/** Abstand der Erinnerung an nicht erledigte wichtige Fehler; nur von 8 bis 20 Uhr Europe/Berlin. */
const REMINDER_HOURS = 4;
const REMINDER_FROM = 8;
const REMINDER_UNTIL = 20;
const REMINDER_LINES = 10;
const EVENT_PREFIX = 'ae:';
const ACTION_EVENT_LIMIT = 20;
const MAX_INCIDENTS = 30;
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

/** Listet Schlüssel eines Präfixes über alle Seiten. */
async function listKeys(store: WatchStore, prefix: string, reverse = false): Promise<string[]> {
  const names: string[] = [];
  let cursor: string | undefined;
  do {
    const page = await store.list({ prefix, ...(cursor ? { cursor } : {}) });
    for (const key of page.keys ?? []) names.push(key.name);
    cursor = page.list_complete === false && page.cursor ? page.cursor : undefined;
  } while (cursor);
  names.sort();
  return reverse ? names.reverse() : names;
}

function parseJson<T>(raw: string | null): T | null {
  if (!raw) return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

interface ActionEvent {
  incidentId: string;
  at: string;
  by: string;
  op: 'assign' | 'note' | 'resolve' | 'reopen';
  /** assign: Name oder null; note: Text; resolve/reopen: true/false. */
  value: string | boolean | null;
}

function eventField(op: ActionEvent['op']): string {
  return op === 'reopen' ? 'resolve' : op;
}

function eventKey(incidentId: string, at: string, op: ActionEvent['op']): string {
  // Feste Breite, damit die lexikografische Reihenfolge der Schlüssel der Zeitfolge entspricht.
  const stamp = Date.parse(at).toString(36).padStart(10, '0');
  return `${EVENT_PREFIX}${incidentId}:${stamp}:${eventField(op)}:${crypto.randomUUID()}`;
}

function eventHistory(event: ActionEvent): WatchIncident['history'][number] {
  if (event.op === 'assign') return { at: event.at, by: event.by, action: 'assigned', detail: typeof event.value === 'string' ? event.value : '–' };
  if (event.op === 'note') return { at: event.at, by: event.by, action: 'note', detail: String(event.value ?? '').slice(0, 300) };
  return { at: event.at, by: event.by, action: event.op === 'resolve' ? 'resolved' : 'reopened' };
}

/**
 * Liest die Aktionsereignisse (ae:<id>:…) und faltet sie in die Wächter-Einträge. Jede Aktion ist ein einzelnes
 * put auf einen eindeutigen Schlüssel; dadurch können Wächterlauf und gleichzeitige Aktionen auch in getrennten
 * Worker-Isolates weder sich gegenseitig noch frühere Protokolleinträge überschreiben. Je Eintrag werden höchstens
 * die neuesten ACTION_EVENT_LIMIT Ereignisse gelesen und beim Schreiben ältere Schlüssel aufgeräumt.
 */
async function mergeIncidentActions(store: WatchStore, incidents: WatchIncident[]): Promise<WatchIncident[]> {
  const names = await listKeys(store, EVENT_PREFIX);
  const perIncident = new Map<string, string[]>();
  for (const name of names) {
    const rest = name.slice(EVENT_PREFIX.length);
    const split = rest.indexOf(':');
    if (split <= 0) continue;
    const incidentId = rest.slice(0, split);
    const list = perIncident.get(incidentId) ?? [];
    list.push(name);
    perIncident.set(incidentId, list);
  }
  const selected: string[] = [];
  for (const list of perIncident.values()) selected.push(...list.slice(-ACTION_EVENT_LIMIT));
  // Gebündelt lesen: höchstens 10 Schlüssel gleichzeitig, insgesamt durch MAX_INCIDENTS * ACTION_EVENT_LIMIT begrenzt.
  const pairs: [string, ActionEvent | null][] = [];
  for (let i = 0; i < selected.length; i += 10) {
    const batch = selected.slice(i, i + 10);
    const got = await Promise.all(batch.map(async (name) => [name, parseJson<ActionEvent>(await store.get(name))] as [string, ActionEvent | null]));
    pairs.push(...got);
  }
  const eventsByIncident = new Map<string, { name: string; event: ActionEvent }[]>();
  for (const [name, event] of pairs) {
    if (!event || typeof event.incidentId !== 'string') continue;
    const list = eventsByIncident.get(event.incidentId) ?? [];
    list.push({ name, event });
    eventsByIncident.set(event.incidentId, list);
  }
  return incidents.map((incident) => {
    const events = (eventsByIncident.get(incident.id) ?? []).sort((a, b) => a.name.localeCompare(b.name));
    const copy: WatchIncident = { ...incident, history: Array.isArray(incident.history) ? [...incident.history] : [] };
    // Nur echte Zustandswechsel ins Protokoll: gleichzeitige doppelte Aktionen erzeugen keine Doppeleinträge.
    let assignee = copy.assignee ?? null;
    let note = copy.note ?? '';
    let resolved = Boolean(copy.resolvedAt);
    let resolvedAt = copy.resolvedAt;
    let resolvedBy = copy.resolvedBy;
    for (const { event } of events) {
      if (event.op === 'assign') {
        const next = typeof event.value === 'string' ? event.value : null;
        if (next === assignee) continue;
        assignee = next;
        copy.history.push(eventHistory(event));
      } else if (event.op === 'note') {
        const next = String(event.value ?? '');
        if (next === note) continue;
        note = next;
        copy.history.push(eventHistory(event));
      } else {
        const next = event.op === 'resolve';
        if (next === resolved) continue;
        resolved = next;
        resolvedAt = next ? event.at : null;
        resolvedBy = next ? event.by : null;
        copy.history.push(eventHistory(event));
      }
    }
    copy.assignee = assignee;
    copy.note = note;
    copy.resolvedAt = resolvedAt;
    copy.resolvedBy = resolvedBy;
    copy.history.sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
    copy.history = copy.history.slice(-MAX_HISTORY);
    return copy;
  });
}

function appendHistory(incident: WatchIncident, entry: WatchIncident['history'][number]): void {
  incident.history = [...incident.history, entry].slice(-MAX_HISTORY);
}

/** Liest Einträge und Tagesberichte aus dem KV-Speicher; fehlt die Bindung oder ist etwas leer, bleibt die Liste leer. */
export async function loadWatchData(store: WatchStore | undefined, now: Date = new Date()): Promise<WatchData> {
  if (!store) return { incidents: [], reports: [] };
  const [rawIncidents, rawReports] = await Promise.all([store.get(INCIDENTS_KEY), store.get(REPORTS_KEY)]);
  const incidents = newestIncidents(await mergeIncidentActions(store, parseList<WatchIncident>(rawIncidents)));
  const reports = parseList<WatchDailyReport>(rawReports).sort((a, b) => b.date.localeCompare(a.date));
  // Den heutigen Bericht live aus Eintrag + Aktionen zeigen, damit Notiz/Erledigt sofort darin stehen.
  const today = berlinDay(now);
  const index = reports.findIndex((report) => report.date === today);
  if (index >= 0) reports[index] = { ...reportForDay(today, incidents), generatedAt: reports[index].generatedAt };
  return { incidents, reports };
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
async function updateReport(store: WatchStore, merged: WatchIncident[], now: Date, at: string): Promise<boolean> {
  const reports = parseList<WatchDailyReport>(await store.get(REPORTS_KEY));
  const today = berlinDay(now);
  const previous = reports.find((report) => report.date === today);
  const computed = reportForDay(today, merged);
  if (previous && previous.text === computed.text && previous.started === computed.started && previous.ended === computed.ended && previous.open === computed.open) return false;
  const next = [...reports.filter((report) => report.date !== today), { ...computed, generatedAt: at }]
    .sort((a, b) => b.date.localeCompare(a.date)).slice(0, MAX_REPORTS);
  await store.put(REPORTS_KEY, JSON.stringify(next));
  return true;
}

/** Kennungen der nicht erledigten Wächter-Einträge; Stand des letzten Wächterlaufs oder der letzten Aktion. */
export async function openIncidentIds(store: WatchStore | undefined): Promise<string[]> {
  return store ? parseList<string>(await store.get(OPEN_KEY)) : [];
}

async function saveOpenIds(store: WatchStore, ids: string[]): Promise<void> {
  const next = JSON.stringify(ids);
  if (((await store.get(OPEN_KEY)) ?? '[]') !== next) await store.put(OPEN_KEY, next);
}

/**
 * Erinnert gesammelt an alles, was noch nicht erledigt ist (#895): Wächter-Einträge und offene Fehler der Stufen
 * error und critical aus dem Fehler-Log. Die Zeit wird erst nach der Zustellung gemerkt: Fällt Telegram aus, versucht
 * es der nächste Lauf erneut. Airtable wird nur gelesen, und nur wenn eine Erinnerung fällig ist.
 */
async function remind(env: WatchEnv, doFetch: typeof fetch, now: Date, incidents: WatchIncident[]): Promise<void> {
  if (!env.TELEGRAM_BOT_TOKEN || !env.TELEGRAM_CHAT_ID) return;
  const at = now.toISOString();
  const hour = Number.parseInt(berlin(at, { hour: '2-digit', hourCycle: 'h23' }), 10);
  if (hour < REMINDER_FROM || hour >= REMINDER_UNTIL) return;
  const last = await env.WATCH_STATE.get(REMINDER_KEY);
  if (last && now.getTime() - Date.parse(last) < REMINDER_HOURS * 3_600_000) return;
  const log = await readOpenErrors(env as unknown as WebhookEnv, doFetch);
  const faults = log?.faults ?? [];
  // Webhooks und Abfrage davor dauern: Wer inzwischen einen Eintrag erledigt hat, wird nicht mehr erinnert.
  const open = (await mergeIncidentActions(env.WATCH_STATE, incidents)).filter((i) => !i.resolvedAt);
  // Nicht lesbar und sonst nichts offen: nichts merken, der nächste Lauf fragt erneut.
  if (!log && !open.length) return;
  const total = open.length + faults.length;
  if (total) {
    // Nur System, Workflow und Zeit: Kurztext und Meldung können Personendaten enthalten.
    const items = [
      ...open.map((i) => ({ critical: true, since: i.start, text: `${i.name}: ${i.problem}${i.end ? ' (wieder in Ordnung, nicht erledigt)' : ''}` })),
      ...faults.map((f) => ({ critical: f.level === 'critical', since: f.time ?? '', text: f.workflow ? `${f.system}: ${f.workflow}` : f.system })),
    ].sort((a, b) => Number(b.critical) - Number(a.critical) || a.since.localeCompare(b.since));
    const lines = items.slice(0, REMINDER_LINES).map((i) => `${i.critical ? '🔴' : '🟠'} ${i.text}${i.since ? ` (seit ${clock(i.since)})` : ''}`);
    if (items.length > lines.length) lines.push(`… und ${items.length - lines.length} weitere`);
    if (!log) lines.push('Das Fehler-Log ist gerade nicht lesbar; dort kann mehr offen sein.');
    const count = `${log?.truncated ? 'mindestens ' : ''}${total}`;
    const text = `🔔 StepSales Erinnerung: ${count} ${total === 1 ? 'wichtiger' : 'wichtige'} Fehler nicht erledigt\n\n${lines.join('\n')}\n\nErledigen: ${DASHBOARD_URL}/#alerts`;
    if (!(await sendTelegram(env, text, doFetch))) return;
  }
  await env.WATCH_STATE.put(REMINDER_KEY, at);
  console.log(JSON.stringify({ message: 'watch_reminder', open: total, readable: !!log }));
}

interface PendingAlert {
  name: string;
  problem: string;
  since: string;
}

/** Serialisiert die Schreibvorgänge des Wächterlaufs auf `incidents` innerhalb eines Isolates. */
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
// Aktionen schreiben nie in `incidents`, sondern nur in ihre eigenen Schlüssel act:* und ah:*; über Isolates
// hinweg kann der Wächter deshalb keine Zuweisung, Notiz oder Erledigung überschreiben.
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

  const crashFaults: WebhookFault[] = [];
  let alarmKnown = false;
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
      alarmKnown = true;
    } catch {
      // n8n fiel zwischen zwei Abfragen aus: Der nächste Lauf sieht es. Der aktive Alarm-Fault bleibt so lange stehen.
    }

    const seen: string[] = [];
    const n8nBase = (env.N8N_API_URL ?? '').replace(/\/+$/, '');
    for (const w of live.n8n.data.workflows) {
      // Webhook-Auftrag (#836): nur System, Zeit und Link auf die Ausführung, nie Fehlertext. Ein Absturz bleibt
      // aktiv, solange die letzte Ausführung des Workflows fehlgeschlagen ist – auch wenn sie älter als 24 Stunden
      // ist und nicht mehr in `lastFailed` steht; sonst käme eine falsche Entwarnung, obwohl niemand neu gestartet hat.
      const failedAt = w.lastFailed?.at ?? ((w.lastStatus === 'error' || w.lastStatus === 'crashed') ? w.lastRun ?? at : null);
      if (failedAt) {
        crashFaults.push({
          key: `crash:${w.id}`,
          level: 'error',
          system: `Workflow: ${w.name}`,
          workflow: w.name,
          time: failedAt,
          link: w.lastFailed && n8nBase
            ? `${n8nBase}/workflow/${w.id}/executions/${w.lastFailed.id}`
            : n8nBase ? `${n8nBase}/workflow/${w.id}` : `${DASHBOARD_URL}/#alerts`,
        });
      }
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

  const open = await withIncidentLock(async () => {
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
    const keptIds = new Set(capped.map((item) => item.id));
    for (const name of await listKeys(env.WATCH_STATE, EVENT_PREFIX)) {
      const rest = name.slice(EVENT_PREFIX.length);
      const split = rest.indexOf(':');
      if (split > 0 && !keptIds.has(rest.slice(0, split))) await env.WATCH_STATE.delete(name);
    }
    const incidentText = JSON.stringify(capped);
    // Erst die Einträge, dann den Wächterzustand, zuletzt den Tagesbericht: Scheitert der Bericht, wird keine
    // bereits zugestellte Telegram-Meldung wiederholt; scheitert der Zustand, wird der Eintrag beim nächsten
    // Lauf wiedergefunden, statt einen Alert als gesendet zu merken, dessen Eintrag fehlt.
    if ((rawIncidents ?? '[]') !== incidentText) await env.WATCH_STATE.put(INCIDENTS_KEY, incidentText);
    if (after !== before) await env.WATCH_STATE.put('state', after);
    const openIds = (list: WatchIncident[]): string[] => list.filter((incident) => !incident.resolvedAt).map((incident) => incident.id);
    let merged = await mergeIncidentActions(env.WATCH_STATE, capped);
    // Weicht die Liste ab, kann seit dem Lesen eine Aktion gelaufen sein: Aktionen vor dem Schreiben neu lesen, sonst
    // käme ein gerade erledigter Eintrag zurück. Die Sperre hilft nicht: Aktionen laufen in anderen Isolates.
    // shortcut: trifft eine Aktion nach dem Neulesen genau dieses Schreiben, berichtigt es der nächste Lauf.
    if (JSON.stringify(openIds(merged)) !== ((await env.WATCH_STATE.get(OPEN_KEY)) ?? '[]')) {
      merged = await mergeIncidentActions(env.WATCH_STATE, capped);
      await saveOpenIds(env.WATCH_STATE, openIds(merged));
    }
    await updateReport(env.WATCH_STATE, merged, now, at);
    console.log(JSON.stringify({ message: 'watch', down: Object.keys(state.down), crashes: state.crashes.length, incidents: incidentsChanged ? capped.length : 0 }));
    return merged.filter((incident) => !incident.resolvedAt);
  });

  // Webhooks bei Störungen (#836): nach den Einträgen, damit die Links auf denselben Kennungen beruhen.
  // Ein Fehler hier hält den Wächter und seine Telegram-Meldung nicht auf und wird nur als Code geloggt.
  try {
    const serviceFaults: WebhookFault[] = [];
    for (const [name, problem] of Object.entries(checks)) {
      // Wie Telegram: erst eine im zweiten Lauf bestätigte Störung löst einen Webhook-Auftrag aus.
      if (problem === null || down[name]?.sent !== true) continue;
      const since = down[name]?.since ?? state.down[name]?.since ?? at;
      serviceFaults.push({
        key: `service:${name}`,
        level: 'critical',
        system: name,
        time: since,
        link: incidentLink(incidentId(name, since)),
      });
    }
    // Was in diesem Lauf nicht lesbar war, darf keine Entwarnung für aktive Störungen dieser Quelle auslösen.
    const preservePrefixes: string[] = [];
    if (!live.n8n.data) preservePrefixes.push('crash:', 'service:Alarm-Workflow');
    else {
      if (!alarmKnown) preservePrefixes.push('service:Alarm-Workflow');
      if (live.n8n.data.errorsPartial) preservePrefixes.push('crash:');
    }
    const hooks = await runEngineerWebhooks(
      env as unknown as WebhookEnv, doFetch, now, [...serviceFaults, ...crashFaults], (text) => sendTelegram(env, text, doFetch), preservePrefixes,
      engineerTracker(env as unknown as EngineerEnv, now),
    );
    if (hooks) console.log(JSON.stringify({ message: 'watch_webhooks', ...hooks }));
  } catch (error) {
    console.error(JSON.stringify({ message: 'watch_webhooks', ok: false, error: error instanceof Error ? error.message : String(error) }));
  }
  // #844: OpenCode antwortet nicht in der festen Zeit: einmal melden, auch wenn die Webhooks in diesem Lauf scheitern.
  try {
    await alertOverdue(env as unknown as EngineerEnv, now, (text) => sendTelegram(env, text, doFetch));
  } catch (error) {
    console.error(JSON.stringify({ message: 'watch_overdue', ok: false, error: error instanceof Error ? error.message : String(error) }));
  }
  try {
    await remind(env, doFetch, now, open);
  } catch (error) {
    console.error(JSON.stringify({ message: 'watch_reminder', ok: false, error: error instanceof Error ? error.message : String(error) }));
  }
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

/** Führt eine Aktion auf einem Wächter-Eintrag aus: ein einzelnes, eindeutiges Ereignis in ae:<id>:… */
export async function runWatchAction(
  req: WatchActionRequest,
  store: WatchStore | undefined,
  viewer: string,
  now: Date,
): Promise<WatchActionResult> {
  if (!store) return { ok: false, status: 503, code: 'not_configured' };
  try {
    const incidents = parseList<WatchIncident>(await store.get(INCIDENTS_KEY));
    const incident = incidents.find((item) => item.id === req.id);
    if (!incident) return { ok: false, status: 404, code: 'not_found' };
    const [merged] = await mergeIncidentActions(store, [incident]);
    const at = now.toISOString();
    let event: ActionEvent | null = null;
    if (req.op === 'resolve' || req.op === 'reopen') {
      if (Boolean(merged.resolvedAt) !== (req.op === 'resolve')) event = { incidentId: req.id, at, by: viewer, op: req.op, value: req.op === 'resolve' };
    } else if (req.op === 'assign') {
      const next = req.value ? req.value : null;
      if ((merged.assignee ?? null) !== next) event = { incidentId: req.id, at, by: viewer, op: 'assign', value: next };
    } else if (req.op === 'note') {
      const next = req.value ?? '';
      if ((merged.note ?? '') !== next) event = { incidentId: req.id, at, by: viewer, op: 'note', value: next };
    }
    if (!event) return { ok: true, changed: false };
    const key = eventKey(req.id, at, event.op);
    await store.put(key, JSON.stringify(event));
    if (event.op === 'resolve' || event.op === 'reopen') {
      // Der Hinweis auf jeder Seite soll nicht auf den nächsten Wächterlauf warten; scheitert das, berichtigt ihn der.
      try {
        const others = (await openIncidentIds(store)).filter((id) => id !== req.id);
        await saveOpenIds(store, event.op === 'resolve' ? others : [...others, req.id]);
      } catch (error) {
        console.error(JSON.stringify({ message: 'watch_open_ids', id: req.id, error: error instanceof Error ? error.message : String(error) }));
      }
    }
    // Alte Ereignisse desselben Eintrags aufräumen, aber den letzten Stand je Feld immer behalten.
    // Ein Fehler beim Aufräumen meldet die bereits gespeicherte Aktion nicht als fehlgeschlagen.
    try {
      const names = await listKeys(store, `${EVENT_PREFIX}${req.id}:`);
      if (names.length > ACTION_EVENT_LIMIT) {
        const latestByField = new Map<string, string>();
        for (const name of names) {
          const rest = name.slice(EVENT_PREFIX.length + req.id.length + 1);
          const field = rest.split(':')[1] ?? '';
          latestByField.set(field, name);
        }
        const keep = new Set(latestByField.values());
        let remaining = names.length;
        for (const name of names) {
          if (remaining <= ACTION_EVENT_LIMIT) break;
          if (keep.has(name)) continue;
          await store.delete(name);
          remaining -= 1;
        }
      }
    } catch (error) {
      console.error(JSON.stringify({ message: 'watch_action_prune', id: req.id, error: error instanceof Error ? error.message : String(error) }));
    }
    return { ok: true, changed: true };
  } catch (error) {
    console.error(JSON.stringify({ message: 'watch_action_write', id: req.id, error: error instanceof Error ? error.message : String(error) }));
    return { ok: false, status: 502, code: 'storage' };
  }
}
