// LiveKit-Agent auf die vorige Produktionsversion zurücksetzen (#843, ADR-0047). Bleibt zu, bis der Owner das eigene Zugangspaar
// LIVEKIT_ROLLBACK_API_KEY/_SECRET hinterlegt. Gelesen wird mit den Lese-Schlüsseln, zurückgesetzt nur mit diesem Paar.
//
// Quellen, gelesen am 2026-12-29:
// - ListAgentVersions, RollbackAgent und ihre Felder: github.com/livekit/protocol, protobufs/livekit_cloud_agent.proto
// - Recht agent.admin für beide: github.com/livekit/server-sdk-go, agent_client.go
// - „current“ ist die Produktionsversion, Status „Available“/„Failed“, nie ausgerollt = Jahr 1: github.com/livekit/livekit-cli,
//   cmd/lk/agent.go (listAgentVersions) und agent_user_auth.go; dort auch die Bau-Zustände (buildingStatuses, awaitBuild)
// - Nur Produktion, laufende Gespräche bis zu 1 Stunde: https://docs.livekit.io/deploy/agents/deployments/
// - Fehlercodes: https://twitchtv.github.io/twirp/docs/spec_v7.html
// Nicht belegt: für welches Deployment eine Version gebaut wurde und ob deployed_at nach einem Zurücksetzen neu gesetzt wird.
// Erkennbare Zweifel ergeben 409 previous_unclear. Nicht erkennbar ist ein Zurücksetzen außerhalb von Voice Control, wenn
// deployed_at dabei gleich bleibt: Danach kann die weggesetzte Version als „vorige“ erscheinen (Restrisiko, ADR-0047).

import { CLIENT_VERSION, CLOUD_AGENT, joined, known, LIST_AGENTS } from './agent-versions.ts';
import { fail, writer, WriteError, type ControlResult } from './control.ts';
import { getJson, livekitToken, type LiveEnv } from './live.ts';
import type { LockStorage, WorkflowEnv, WorkflowLockNamespace } from './workflows.ts';

/** Feste Liste, IDs wie in agent/livekit.toml und agent/livekit.inbound.toml. */
export const ROLLBACK_AGENTS: readonly { id: string; name: string }[] = [
  { id: 'CA_hsZnEzmbGUk9', name: 'stepsales-gptlive' },
  { id: 'CA_ML4PuQ6Ybaw6', name: 'stepsales-inbound' },
];

export interface AgentRollbackEnv extends WorkflowEnv {
  LIVEKIT_ROLLBACK_API_KEY?: string;
  LIVEKIT_ROLLBACK_API_SECRET?: string;
}

export interface AgentRollbackRequest {
  action: 'agent_rollback';
  id: string;
  /** Versionen, die die Rückfrage nannte; passen sie nicht mehr, gilt 409 conflict. */
  seen: { current: string; previous: string };
  /** Zweite Bestätigung: trotz laufender Gespräche, oder obwohl ihre Zahl nicht lesbar ist. */
  confirmCalls?: 'running' | 'unreadable';
}

export interface RollbackPreview {
  ok: true;
  id: string;
  name: string;
  current: string;
  previous: string;
  previousCreatedAt: string;
  /** Git-Stand der vorigen Version, wie ihn `lk agent deploy` vermerkt; leer = unbekannt. */
  previousCommit: string;
  /** Aktive Räume im ganzen Projekt; null = nicht lesbar, nie als 0 zu verstehen. */
  calls: number | null;
}

/** So lange nimmt der Server nach einem Aufruf keinen zweiten von derselben Version aus an. LiveKit prüft neue Instanzen 5 Minuten. */
const REPEAT_BLOCK_MS = 15 * 60_000;
/** Solange einer davon gilt, entsteht eine Version; in ListAgentVersions kann sie noch fehlen. */
const BUILDING = ['Setting Up', 'Building', 'Scheduling'];
const ROLLBACK_TIMEOUT_MS = 25_000;
/** Mit diesen Antworten hat LiveKit sicher nichts geändert (Twirp). 408, 409 und 5xx können nach der Änderung kommen. */
const REJECTED = new Set([400, 401, 403, 404, 412, 429, 501]);

export function parseAgentRollback(body: unknown): AgentRollbackRequest | string {
  if (!body || typeof body !== 'object') return 'bad_body';
  const b = body as Record<string, unknown>;
  if (b.confirm !== true) return 'confirm_missing';
  if (typeof b.id !== 'string') return 'bad_id';
  const seen = b.seen as { current?: unknown; previous?: unknown } | null | undefined;
  const version = (v: unknown): v is string => typeof v === 'string' && /^[\w.-]{1,64}$/.test(v);
  if (!seen || !version(seen.current) || !version(seen.previous)) return 'bad_seen';
  if (b.confirmCalls !== undefined && b.confirmCalls !== 'running' && b.confirmCalls !== 'unreadable') return 'bad_value';
  return { action: 'agent_rollback', id: b.id, seen: { current: seen.current, previous: seen.previous }, ...(b.confirmCalls ? { confirmCalls: b.confirmCalls } : {}) };
}

/** Ohne eigenes Zugangspaar bleibt alles zu; der Lese-Schlüssel gilt ausdrücklich nicht als Schreib-Zugang. */
const configured = (env: AgentRollbackEnv): boolean => !!(env.LIVEKIT_ROLLBACK_API_KEY && env.LIVEKIT_ROLLBACK_API_SECRET
  && env.LIVEKIT_ROLLBACK_API_KEY !== env.LIVEKIT_API_KEY && env.LIVEKIT_ROLLBACK_API_SECRET !== env.LIVEKIT_API_SECRET
  && env.LIVEKIT_URL && env.LIVEKIT_API_KEY && env.LIVEKIT_API_SECRET
  && env.AIRTABLE_WRITE_TOKEN && env.AIRTABLE_BASE_ID && env.AIRTABLE_API_URL && env.WORKFLOW_LOCK);

function allowed(id: string, env: AgentRollbackEnv): { id: string; name: string } | ControlResult {
  const agent = ROLLBACK_AGENTS.find((a) => a.id === id);
  if (!agent) return fail(403, 'agent_not_allowed');
  return configured(env) ? agent : fail(503, 'not_configured');
}

/** Ergänzt die Anzeige um die Agent-ID, wo der Knopf erscheinen darf. Ohne Namen zeigt die Karte die ID. */
export function withRollback<T extends { data: { name: string }[] | null }>(agents: T, env: AgentRollbackEnv): T {
  if (!agents.data || !configured(env)) return agents;
  return { ...agents, data: agents.data.map((a) => ({ ...a, rollback: ROLLBACK_AGENTS.find((one) => one.name === a.name || one.id === a.name)?.id })) };
}

async function cloudHeaders(env: LiveEnv): Promise<Record<string, string>> {
  return { Authorization: `Bearer ${await livekitToken(env, { agent: { admin: true } })}`, 'X-LIVEKIT-CLI-VERSION': CLIENT_VERSION };
}

interface Version { version: string; current: boolean; status: string; created: number; deployed: number; commit: string }

async function readVersions(env: AgentRollbackEnv, doFetch: typeof fetch, id: string): Promise<{ all: Version[]; current: Version }> {
  const body = await getJson(doFetch, `${CLOUD_AGENT}/ListAgentVersions`, await cloudHeaders(env), JSON.stringify({ agent_id: id }));
  if (!Array.isArray(body?.versions)) throw new Error('ListAgentVersions ohne Feld versions');
  const all: Version[] = body.versions.map((v: any) => ({
    version: known(v.version),
    current: v.current === true,
    status: String(v.status ?? '').toLowerCase(),
    created: Date.parse(v.created_at ?? v.createdAt),
    deployed: Date.parse(v.deployed_at ?? v.deployedAt),
    commit: String(v.attributes?.git_commit ?? '').replace(/[^0-9a-f]/gi, '').slice(0, 8),
  }));
  const current = all.filter((v) => v.current);
  if (current.length !== 1 || all.some((v) => !v.version || !Number.isFinite(v.created))) throw new Error('Versionen nicht eindeutig');
  return { all, current: current[0]! };
}

/** Aktive Räume im Projekt. Eine Antwort ohne lesbare Liste ist ein Fehler, nicht 0. */
async function readCalls(env: AgentRollbackEnv, doFetch: typeof fetch): Promise<number | null> {
  try {
    const host = (env.LIVEKIT_URL ?? '').replace(/^wss:/, 'https:').replace(/\/+$/, '');
    const token = await livekitToken(env, { video: { roomList: true } });
    const body = await getJson(doFetch, `${host}/twirp/livekit.RoomService/ListRooms`, { Authorization: `Bearer ${token}` }, '{}');
    // Protobuf-JSON darf eine leere Liste weglassen: {} heißt kein Raum.
    if (body && typeof body === 'object' && !Object.keys(body).length) return 0;
    return Array.isArray(body?.rooms) ? body.rooms.length : null;
  } catch {
    return null;
  }
}

/** Frischer Stand mit den Lese-Schlüsseln: drei Anfragen, keine Änderung. */
export async function previewRollback(id: string, env: AgentRollbackEnv, doFetch: typeof fetch): Promise<RollbackPreview | ControlResult> {
  const agent = allowed(id, env);
  if ('ok' in agent) return agent;
  let info: any;
  let versions: Awaited<ReturnType<typeof readVersions>>;
  let calls: number | null;
  try {
    const list = async () => getJson(doFetch, LIST_AGENTS, await cloudHeaders(env), JSON.stringify({ agent_id: id }));
    const [agents, read, rooms] = await Promise.all([list(), readVersions(env, doFetch, id), readCalls(env, doFetch)]);
    info = agents?.agents?.find((a: any) => (a.agent_id ?? a.agentId) === id);
    if (!info) throw new Error('Agent fehlt');
    [versions, calls] = [read, rooms];
  } catch {
    return fail(502, 'agent_read_failed');
  }
  const name = known(info.agent_name ?? info.agentName);
  if (name && name !== agent.name) return fail(403, 'agent_not_allowed');

  const { all, current } = versions;
  const deployments: any[] = info.agent_deployments ?? info.agentDeployments ?? [];
  const production = deployments.filter((d) => !d.deployment || d.deployment === 'production');
  const usable = all.filter((v) => v.status !== 'failed');
  const newer = usable.filter((v) => v.created > current.created);
  const shown = joined(production.map((d) => d.version));
  if (production.some((d) => BUILDING.includes(d.status)) || (shown && shown !== current.version) || newer.some((v) => !(v.deployed > 0))) {
    return fail(409, 'rollout_running');
  }
  // Produktion steht schon auf einer älteren Version: nie eine zweite zurück, bis wieder ein Deploy gelaufen ist.
  if (newer.length) return fail(409, 'already_rolled_back');
  // LiveKit sagt nicht, für welches Deployment eine Version gebaut wurde: Neben Test-Deployments ist die vorige nicht sicher.
  if (production.length !== deployments.length) return fail(409, 'previous_unclear');
  const older = usable.filter((v) => !v.current && v.deployed > 0);
  if (!older.length) return fail(409, 'no_previous');
  const latest = (key: 'created' | 'deployed') => older.reduce((a, b) => (b[key] > a[key] ? b : a));
  const previous = latest('created');
  // Gleicher Zeitpunkt bei zwei Versionen: Dann entschiede nur die Reihenfolge der Antwort.
  const tied = older.some((v) => v !== previous && (v.created === previous.created || v.deployed === previous.deployed));
  if (tied || previous !== latest('deployed') || previous.created === current.created || previous.status !== 'available') return fail(409, 'previous_unclear');
  return { ok: true, id, name: agent.name, current: current.version, previous: previous.version, previousCreatedAt: new Date(previous.created).toISOString(), previousCommit: previous.commit, calls };
}

export async function runAgentRollback(req: AgentRollbackRequest, env: AgentRollbackEnv, viewer: string, now: Date): Promise<ControlResult> {
  const agent = allowed(req.id, env);
  if ('ok' in agent) return agent;
  try {
    // Eigene Instanz der Klasse WorkflowLock je Agent: dieselbe Reihenfolge und derselbe Speicher, keine neue Migration (ADR-0047).
    const lock = env.WORKFLOW_LOCK as WorkflowLockNamespace;
    const response = await lock.get(lock.idFromName(`livekit-agent:${req.id}`)).fetch('https://workflow-lock/run', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ req, viewer, now: now.toISOString() }),
    });
    const result = await response.json() as ControlResult | null;
    if (typeof result?.ok === 'boolean') return result;
  } catch {
    // Das Objekt kann mitten in der Aktion abgebrochen sein.
  }
  return fail(502, 'change_unclear');
}

/** Der einzige schreibende Aufruf, genau einmal. done: LiveKit hat angenommen; rejected: sicher nichts geändert; sonst unclear. */
async function postRollback(env: AgentRollbackEnv, doFetch: typeof fetch, id: string, version: string): Promise<'done' | 'unclear' | { rejected: string }> {
  try {
    const headers = await cloudHeaders({ LIVEKIT_API_KEY: env.LIVEKIT_ROLLBACK_API_KEY, LIVEKIT_API_SECRET: env.LIVEKIT_ROLLBACK_API_SECRET });
    const response = await doFetch(`${CLOUD_AGENT}/RollbackAgent`, {
      method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(ROLLBACK_TIMEOUT_MS),
      headers: { Accept: 'application/json', 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify({ agent_id: id, version }),
    });
    if (REJECTED.has(response.status)) return { rejected: response.status === 401 || response.status === 403 ? 'livekit_auth' : 'livekit_rejected' };
    if (!response.ok) return 'unclear';
    const success = (await response.json() as { success?: unknown } | null)?.success;
    return success === true ? 'done' : success === false ? { rejected: 'livekit_rejected' } : 'unclear';
  } catch {
    return 'unclear';
  }
}

/** Nur im Durable Object aufrufen. */
export async function runAgentRollbackDirect(
  req: AgentRollbackRequest, env: AgentRollbackEnv, viewer: string, now: Date, storage: LockStorage, doFetch: typeof fetch,
): Promise<ControlResult> {
  const state = await previewRollback(req.id, env, doFetch);
  if (!('current' in state)) return state;
  if (state.current !== req.seen.current || state.previous !== req.seen.previous) return fail(409, 'conflict');
  const mark = await storage.get('rollback') as { from: string; at: string } | undefined;
  if (mark?.from === state.current && now.getTime() - Date.parse(mark.at) < REPEAT_BLOCK_MS) return fail(409, 'already_requested');
  // Von dieser Version wurde hier schon einmal weggesetzt: Sie lief vor der jetzigen nicht mehr und ist kein sicheres Ziel.
  if (mark?.from === state.previous) return fail(409, 'previous_unclear');
  if (state.calls === null && req.confirmCalls !== 'unreadable') return fail(409, 'calls_unreadable');
  if (state.calls && req.confirmCalls !== 'running') return fail(409, 'calls_running');

  const stamp = now.toISOString();
  const change = `LiveKit-Agent „${state.name}“ Version ${state.current} → ${state.previous}`;
  const w = writer(env, doFetch);
  const log = (prefix = '', extra: Record<string, unknown> = {}): Promise<void> => w.log({
    Kurztext: `Voice Control: ${prefix}${change}`.slice(0, 250),
    Zeit: stamp,
    Stufe: 'info',
    Workflow: 'Voice Control (Dashboard)',
    Meldung: JSON.stringify({ wer: viewer, wann: stamp, was: `livekit-agent:${req.id}`, alt: state.current, neu: state.previous, laufende_gespraeche: state.calls ?? 'nicht lesbar', ...extra }),
    Erledigt: true,
    'Erledigt von': 'Voice Control',
  });
  /** Der erste Eintrag nennt eine Änderung, die nicht (sicher) steht: ein zweiter stellt das richtig. */
  const notDone = async (code: string): Promise<ControlResult> => {
    const open = { change_unclear: 'Ausführung unklar: ', rollback_pending: 'angenommen, noch nicht bestätigt: ' }[code];
    try {
      await log(open ?? 'nicht ausgeführt: ', { ausgefuehrt: open ? null : false, grund: code });
    } catch {
      if (!open) return fail(502, 'not_changed_log_stale');
    }
    return fail(502, code);
  };

  // Erst protokollieren, dann ändern. Ohne Eintrag wird nichts geändert.
  try {
    await log();
  } catch (error) {
    // Zeitüberschreitung: Der Eintrag kann trotzdem angekommen sein.
    return error instanceof WriteError && error.status === 0 ? notDone('log_failed_not_changed') : fail(502, 'log_failed_not_changed');
  }
  try {
    await storage.put('rollback', { from: state.current, at: stamp });
  } catch {
    return notDone('lock_failed');
  }
  const answer = await postRollback(env, doFetch, req.id, state.previous);
  if (typeof answer === 'object') {
    // LiveKit hat sicher nichts geändert: den vorigen Vermerk zurück.
    await (mark ? storage.put('rollback', mark) : storage.delete('rollback')).catch(() => undefined);
    return notDone(answer.rejected);
  }
  // Nachlesen, auch nach einer Bestätigung: Gemeldet wird nur ein Stand, der wirklich da ist.
  const after = await readVersions(env, doFetch, req.id).then((read) => read.current.version, () => '');
  if (after === state.previous) return { ok: true, changed: true, action: req.action, old: state.current, new: state.previous, logged: true };
  return notDone(answer === 'done' ? 'rollback_pending' : 'change_unclear');
}
