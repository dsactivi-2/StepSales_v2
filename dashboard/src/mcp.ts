// MCP-Zugang für Agenten unter /mcp (#835, ADR-0043), nur lesend: vier Werkzeuge ohne Parameter.
//
// Kleine eigene Umsetzung der MCP-Spezifikation 2026-07-28 über Streamable HTTP: zustandslos, eine JSON-RPC-Nachricht
// je POST, Antwort als ein JSON-Objekt, keine Sitzung, kein Stream.
// https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/streamable-http
//
// Datenschutz: Jede Antwort entsteht aus einer festen Feldliste. Freitext aus Airtable (Namen, Kurztext, Meldung,
// Workflow, Kampagnenname, Kampagnen-ID) wird nie übernommen; Auswahlwerte nur, wenn sie zur festen Liste gehören.

import { handlePage, type PageDeps, type PageEnv, type PageSource } from './page-routes.ts';
import { buildSummary, isIsoDate, LEAD_STATUS_ORDER, OFFER_STATUS_ORDER, OUTCOME_ORDER, PAYMENT_STATUS_ORDER } from './summary.ts';
import type { CallStats, CampaignsPage, Raw, Summary } from './types.ts';

export const MCP_VERSION = '2026-07-28';
export const MCP_MAX_BYTES = 16_384;
/**
 * Agenten fragen oft im Takt. Mit den 60 Sekunden der Oberfläche läse ein Agent rund um die Uhr das Airtable-Kontingent
 * leer; 15 Minuten sind höchstens 96 Abrufe des Grundstands am Tag.
 * shortcut: gilt je Worker-Instanz, gemeinsamer Speicher erst, wenn viele Agenten das Kontingent messbar belasten.
 */
export const MCP_TTL_MS = 15 * 60_000;
const MAX_CAMPAIGNS = 100;

export type McpEnv = PageEnv & { MCP_LIMIT?: { limit(options: { key: string }): Promise<{ success: boolean }> } };
export interface McpAnswer {
  status: number;
  body: Record<string, unknown> | null;
  headers?: Record<string, string>;
}
type Data = Record<string, unknown>;

/** Fehler der Datenquelle: nur ein Code, nie ein Text aus der Quelle. */
class SourceFailure extends Error {}

let heldRaw: Raw | null = null;
let heldCampaigns: { data: Data; dataAt: string } | null = null;
/** Zahl der Schreibvorgänge: Ein Abruf, der davor begann, wird nicht gemerkt (wie `writes` in index.ts). */
let writes = 0;
const isFresh = (dataAt: string, now: Date): boolean => now.getTime() - Date.parse(dataAt) < MCP_TTL_MS;
/** Nach einem Schreiben in Voice Control und in Tests. */
export function resetMcpCache(): void {
  writes += 1;
  heldRaw = null;
  heldCampaigns = null;
}

// ---- Feste Feldlisten ----

const LEVELS = ['critical', 'error', 'warn', 'info'];
const SOURCES = ['n8n', 'agent', 'stripe', 'dashboard', 'sonstige'];
const CAMPAIGN_STATUS = ['Entwurf', 'Test', 'Aktiv', 'Pausiert', 'Beendet'];
const known = (value: string, list: readonly string[]): string => (list.includes(value) ? value : 'other');
const recordId = (id: string): string | null => (/^rec[A-Za-z0-9]{5,20}$/.test(id) ? id : null);
const iso = (value: string | null): string | null => {
  const ms = Date.parse(value ?? '');
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
};
const day = (value: string | null): string | null => (value && isIsoDate(value) ? value : null);
const clockTime = (value: string): string | null => (/^\d{1,2}:\d{2}$/.test(value) ? value : null);

const callStats = (s: CallStats): Data => ({
  total: s.total, answered: s.answered, notReached: s.notReached, failed: s.failed, running: s.running, stuck: s.stuck,
  answerRate: s.answerRate, failRate: s.failRate,
});
/** Zahlen je Auswahlwert; unbekannte Werte zählen zusammen als „other“. */
function counts(rows: { key: string; count: number }[], list: readonly string[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const { key, count } of rows) out[known(key, list)] = (out[known(key, list)] ?? 0) + count;
  return out;
}
const byStatus = (rows: { status: string; count: number }[], list: readonly string[]) => counts(rows.map((r) => ({ key: r.status, count: r.count })), list);

const statusFields = ({ mode, lines }: Summary): Data => ({
  dialing: {
    state: mode.state, reasonCode: mode.reasonCode, dialEnabled: mode.dialEnabled, testOnly: mode.testOnly, testOnlyReasons: mode.testOnlyReasons,
    timezone: Intl.supportedValuesOf('timeZone').includes(mode.timezone) ? mode.timezone : null,
    callDays: mode.callDays, windowStart: clockTime(mode.windowStart), windowEnd: clockTime(mode.windowEnd),
  },
  lines: { configured: lines.configured, requested: lines.requested, hardLimit: lines.hardLimit, busy: lines.busy, free: lines.free },
});

const errorFields = ({ errors: { open, items } }: Summary): Data => ({
  open: { critical: open.critical, error: open.error, warn: open.warn, info: open.info },
  items: items.map((e) => ({ id: recordId(e.id), time: iso(e.time), level: known(e.level, LEVELS), source: known(e.source, SOURCES), alertSent: e.alertSent })),
});

const metricFields = ({ calls, queue, review, inReview, pipeline, offers, payments, onboarding, submissions }: Summary): Data => ({
  calls: {
    today: callStats(calls.today),
    last7Days: callStats(calls.last7),
    perDay: calls.perDay.map((d) => ({ date: d.date, total: d.total, answered: d.answered, failed: d.failed })),
    outcomes: counts(calls.outcomes, OUTCOME_ORDER),
  },
  queue: {
    dialableNow: queue.dialableNow, waiting: queue.waiting, callbacksDue: queue.callbacksDue, callbacksOverdue: queue.callbacksOverdue,
    callbacksScheduled: queue.callbacksScheduled, callbacksBlocked: queue.callbacksBlocked, secondCalls: queue.secondCalls,
  },
  needsHuman: { failedDispatch: review.count, leadReview: inReview.count, submissions: submissions.openCount },
  pipeline: byStatus(pipeline, LEAD_STATUS_ORDER),
  offers: { byStatus: byStatus(offers.byStatus, OFFER_STATUS_ORDER), open: offers.openCount, expiringSoon: offers.expiringSoon, overdueOpen: offers.overdueOpen },
  payments: { byStatus: byStatus(payments.byStatus, PAYMENT_STATUS_ORDER), mismatch: payments.mismatch, failed: payments.failed },
  onboarding: { paid: onboarding.paid, pending: onboarding.pending, fulfilled: onboarding.fulfilled },
});

const campaignFields = (page: CampaignsPage): Data => ({
  total: page.campaigns.length,
  campaigns: page.campaigns.slice(0, MAX_CAMPAIGNS).map((c) => ({
    id: recordId(c.id), status: known(c.status, CAMPAIGN_STATUS), phase: c.phase, start: day(c.start), end: day(c.end),
    priority: c.priority, lineShare: c.lineShare, dailyLimit: c.dailyLimit, test: c.test, leads: c.leads,
    calls: callStats(c.calls), callsToday: c.callsToday,
  })),
});

// ---- Lesen über die vorhandenen Funktionen, immer alle Daten (Echt- und Testdaten) wie die Übersicht ----

interface Context { env: McpEnv; deps: PageDeps; source: PageSource; origin: string; now: Date }
const envelope = (now: Date, dataAt: string, stale: boolean, truncated: string[]): Data =>
  ({ scope: 'all', generatedAt: now.toISOString(), dataAt, stale, truncated: truncated.length > 0 });

/** Der Grundstand für alle Werkzeuge. Gemerkt wird mit der Zeit der Daten und nur, wenn inzwischen niemand geschrieben hat. */
async function baseRaw(source: PageSource, now: Date): Promise<Awaited<ReturnType<PageSource['raw']>>> {
  if (heldRaw && isFresh(heldRaw.fetchedAt, now)) return { raw: heldRaw, error: { code: '', status: 0 } };
  const seen = writes;
  const fresh = await source.raw(now);
  if (fresh.raw && !fresh.error.code && seen === writes) heldRaw = fresh.raw;
  return fresh;
}

const fromSummary = (fields: (summary: Summary) => Data) => async ({ env, source, now }: Context): Promise<Data> => {
  if (!env.AIRTABLE_TOKEN || !env.AIRTABLE_BASE_ID) throw new SourceFailure('not_configured');
  const { raw, error } = await baseRaw(source, now);
  if (!raw) throw new SourceFailure(error.code || 'error');
  // Mit der Zeit der Daten rechnen: Sonst gälte ein Anruf im gemerkten Stand allein durch Warten als hängen geblieben.
  return { ...envelope(now, raw.fetchedAt, error.code !== '', raw.truncated), ...fields(buildSummary(raw, new Date(raw.fetchedAt), 'all')) };
};

async function readCampaigns({ env, deps, source, origin, now }: Context): Promise<Data> {
  if (heldCampaigns && isFresh(heldCampaigns.dataAt, now)) return { ...heldCampaigns.data, generatedAt: now.toISOString() };
  const seen = writes;
  const result = await handlePage('/api/campaigns', new Request(`${origin}/api/campaigns`), env, deps, '', { ...source, raw: (at) => baseRaw(source, at) });
  const page = result?.body as CampaignsPage & { source: { stale: boolean; code: string } };
  if (result?.status !== 200) throw new SourceFailure(page?.source?.code || 'error');
  const data: Data = { ...envelope(now, page.dataAt, page.source.stale, page.truncated), ...campaignFields(page) };
  // Auch die eigene Obergrenze kürzt die Liste; `total` nennt weiter alle.
  if (page.campaigns.length > MAX_CAMPAIGNS) data.truncated = true;
  if (!page.source.stale && seen === writes) heldCampaigns = { data, dataAt: page.dataAt };
  return data;
}

const TOOLS: { name: string; title: string; description: string; run: (context: Context) => Promise<Data> }[] = [
  { name: 'status', title: 'Status', description: 'Wählbetrieb laut Config (Zustand, Grund, Testbetrieb, Anrufzeiten) und Leitungen.', run: fromSummary(statusFields) },
  { name: 'open_errors', title: 'Offene Fehler', description: 'Offene Einträge im Fehler-Log: Zahl je Stufe und die neuesten 50 mit Kennung, Zeit, Stufe und Quelle. Ohne Texte.', run: fromSummary(errorFields) },
  { name: 'metrics', title: 'Kennzahlen', description: 'Zahlen zu Anrufen (heute, 7 Tage), Warteschlange, Leads, Angeboten und Zahlungen je Status. Ohne Geldbeträge.', run: fromSummary(metricFields) },
  { name: 'campaigns', title: 'Kampagnen', description: 'Kampagnen mit Record-ID, Status, Laufzeit, Grenzen und Anrufzahlen. Ohne Namen und Kampagnen-ID.', run: readCampaigns },
];
const TOOL_LIST = TOOLS.map(({ name, title, description }) => ({
  name, title, description: `${description} Stand (dataAt) höchstens 15 Minuten alt, sonst stale = true.`,
  inputSchema: { type: 'object', additionalProperties: false },
  annotations: { readOnlyHint: true, openWorldHint: false },
}));

// ---- Protokoll ----

const META = 'io.modelcontextprotocol/';
const SERVER = { [`${META}serverInfo`]: { name: 'stepsales-voice-control', version: '1.0.0' } };
const CACHE = { ttlMs: 3_600_000, cacheScope: 'private' };
const METHODS = ['server/discover', 'tools/list', 'tools/call'];
const isObject = (value: unknown): value is Data => typeof value === 'object' && value !== null && !Array.isArray(value);

/** Nicht darstellbare Namen kommen als =?base64?…?= (Spezifikation, „Value Encoding“). */
function headerValue(value: string | null): string | null {
  const encoded = /^=\?base64\?(.*)\?=$/.exec(value ?? '')?.[1];
  if (encoded === undefined) return value;
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(atob(encoded), (c) => c.charCodeAt(0)));
  } catch {
    return null;
  }
}

export async function handleMcp(request: Request, env: McpEnv, deps: PageDeps, agent: string, source: PageSource): Promise<McpAnswer> {
  // Protokoll in den Workers-Logs wie beim Lesen eines Transkripts: Agent, Methode und Werkzeug nur aus festen Listen,
  // nie Client-ID, Parameter oder Inhalt.
  const log = (data: Data): void => console.log(JSON.stringify({ message: 'mcp_access', agent, ...data }));
  /** Eigene Fehler tragen den HTTP-Status als Code: außerhalb des für JSON-RPC und MCP reservierten Bereichs. */
  const refuse = (status: number, message: string, code = status, extra: { id?: unknown; data?: unknown; headers?: Record<string, string> } = {}): McpAnswer => {
    log({ refused: code });
    const { id, data, headers } = extra;
    return { status, headers, body: { jsonrpc: '2.0', ...(id !== undefined && { id }), error: { code, message, ...(data !== undefined && { data }) } } };
  };

  if (request.method !== 'POST') return refuse(405, 'Nur POST.', 405, { headers: { Allow: 'POST' } });
  const { origin } = new URL(request.url);
  const from = request.headers.get('origin');
  if (from !== null && from !== origin) return refuse(403, 'Fremder Ursprung.');
  // Ohne Begrenzer bleibt der Zugang zu.
  const allowed = await env.MCP_LIMIT?.limit({ key: agent }).catch(() => undefined);
  if (!allowed) return refuse(503, 'Begrenzung der Anfragen ist nicht eingerichtet.');
  if (!allowed.success) return refuse(429, 'Zu viele Anfragen.', 429, { headers: { 'Retry-After': '60' } });
  if (!/^application\/json\s*(;|$)/i.test(request.headers.get('content-type') ?? '')) return refuse(415, 'Nur application/json.');
  if (Number(request.headers.get('content-length') ?? 0) > MCP_MAX_BYTES) return refuse(413, 'Anfrage zu groß.');
  const bytes = await request.arrayBuffer();
  if (bytes.byteLength > MCP_MAX_BYTES) return refuse(413, 'Anfrage zu groß.');

  let message: unknown;
  try {
    message = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return refuse(400, 'Kein gültiges JSON.', -32700);
  }
  if (!isObject(message) || message.jsonrpc !== '2.0' || typeof message.method !== 'string') return refuse(400, 'Keine JSON-RPC-Anfrage.', -32600);
  const { id, method } = message;
  // Benachrichtigungen kennt diese Fassung vom Client nicht; angenommen und ohne Wirkung.
  if (!('id' in message)) {
    log({ method: 'notification' });
    return { status: 202, body: null };
  }
  if (typeof id !== 'string' && !Number.isInteger(id)) return refuse(400, 'Ungültige id.', -32600);
  const params = isObject(message.params) ? message.params : {};
  const meta = isObject(params._meta) ? params._meta : {};
  const version = meta[`${META}protocolVersion`];
  const unsupported = (requested: unknown): McpAnswer =>
    refuse(400, `Nur MCP ${MCP_VERSION}.`, -32022, { id, data: { supported: [MCP_VERSION], requested: String(requested ?? '').slice(0, 40) } });
  // Ältere Clients beginnen mit initialize und ohne die neuen Header: Sie sollen die verlangte Fassung erfahren.
  if (method === 'initialize') return unsupported(params.protocolVersion);
  if (request.headers.get('mcp-method') !== method) return refuse(400, 'Header Mcp-Method fehlt oder weicht ab.', -32020, { id });
  const headerVersion = request.headers.get('mcp-protocol-version');
  if (!headerVersion) return refuse(400, 'Header MCP-Protocol-Version fehlt.', -32020, { id });
  if (typeof version !== 'string' || !isObject(meta[`${META}clientCapabilities`])) return refuse(400, 'Pflichtangaben in _meta fehlen.', -32602, { id });
  if (headerVersion !== version) return refuse(400, 'Header MCP-Protocol-Version weicht ab.', -32020, { id });
  if (version !== MCP_VERSION) return unsupported(version);
  if (!METHODS.includes(method)) return refuse(404, 'Unbekannte Methode.', -32601, { id });

  const done = (result: Data): McpAnswer => ({ status: 200, body: { jsonrpc: '2.0', id, result: { resultType: 'complete', _meta: SERVER, ...result } } });
  if (method === 'server/discover') {
    log({ method });
    return done({ supportedVersions: [MCP_VERSION], capabilities: { tools: {} }, ...CACHE });
  }
  if (method === 'tools/list') {
    log({ method });
    return done({ tools: TOOL_LIST, ...CACHE });
  }

  if (typeof params.name !== 'string' || headerValue(request.headers.get('mcp-name')) !== params.name) return refuse(400, 'Header Mcp-Name fehlt oder weicht ab.', -32020, { id });
  const tool = TOOLS.find(({ name }) => name === params.name);
  if (!tool) return refuse(400, 'Unbekanntes Werkzeug.', -32602, { id });
  // Vor dem Lesen protokollieren, damit auch ein abgebrochener Zugriff im Protokoll steht.
  log({ method, tool: tool.name });
  const answer = (data: Data, isError: boolean): McpAnswer => done({ content: [{ type: 'text', text: JSON.stringify(data) }], structuredContent: data, isError });
  if (params.arguments !== undefined && !(isObject(params.arguments) && Object.keys(params.arguments).length === 0)) return answer({ error: 'no_arguments_allowed' }, true);
  try {
    return answer(await tool.run({ env, deps, source, origin, now: (deps.now ?? (() => new Date()))() }), false);
  } catch (error) {
    const code = error instanceof SourceFailure ? error.message : 'internal';
    console.error(JSON.stringify({ message: 'mcp_error', agent, tool: tool.name, code }));
    return answer({ error: code }, true);
  }
}
