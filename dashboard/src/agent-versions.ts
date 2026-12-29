// Laufende Version und Deploy-Zeitpunkt je LiveKit-Agent (#843), nur lesend. Zurücksetzen steht in agent-rollback.ts.
//
// Quellen, gelesen am 2026-12-29:
// - Methode und Felder (CloudAgent.ListAgents, AgentInfo): github.com/livekit/protocol, protobufs/livekit_cloud_agent.proto
// - Recht: github.com/livekit/server-sdk-go, agent_client.go, ListAgents verlangt withAgentGrant{Admin: true}
// - Platzhalter und Vorrang der Deployment-Version: github.com/livekit/livekit-cli, cmd/lk/agent_user_auth.go, agent.go (getAgentStatus)
// - Adresse, Token und Versions-Header: https://docs.livekit.io/reference/agents/private-links-api/ (derselbe Dienst CloudAgent)
//
// Achtung: LiveKit kennt für diesen Dienst kein reines Leserecht. „agent.admin“ erlaubt auch Deploy, Rollback und
// Löschen. Deshalb eigenes 60-Sekunden-Token, das den Worker nur zu dieser einen festen Adresse verlässt.
//
// Eigene Quelle neben loadLive(): Der Wächter (watch.ts) fragt sie nicht ab. Ein Fehler hier ist keine Störung von
// LiveKit und löst weder Telegram noch Webhook aus.

import { getJson, livekitToken, run, type LiveEnv, type SourceState } from './live.ts';

export interface AgentVersion {
  name: string;
  version: string;
  /** Zustand des Produktions-Deployments, wie LiveKit ihn nennt (Running, Sleeping, CrashLoop …); leer = unbekannt. */
  status: string;
  deployedAt: string | null;
}

export const CLOUD_AGENT = 'https://agents.livekit.cloud/twirp/livekit.CloudAgent';
export const LIST_AGENTS = `${CLOUD_AGENT}/ListAgents`;
// shortcut: fester Stand (server-sdk-go, version.go). LiveKit lehnt zu alte Stände als „malformed“ ab; dann hier anheben.
export const CLIENT_VERSION = '2.20.1';

// So nennt LiveKit unbekannte Angaben, statt sie leer zu lassen.
const PLACEHOLDERS = ['---', '<Pending>', '<Unavailable>'];
export const known = (value: unknown): string => (value && !PLACEHOLDERS.includes(String(value)) ? String(value) : '');
export const joined = (values: unknown[]): string => [...new Set(values.map(known).filter(Boolean))].join(', ');

/** Nur die vier angezeigten Angaben; die Antwort kann auch Secret-Einträge der Agents enthalten. */
async function listAgents(env: LiveEnv, fetchImpl: typeof fetch): Promise<AgentVersion[]> {
  const token = await livekitToken(env, { agent: { admin: true } });
  const body = await getJson(fetchImpl, LIST_AGENTS, { Authorization: `Bearer ${token}`, 'X-LIVEKIT-CLI-VERSION': CLIENT_VERSION }, '{}');
  if (!Array.isArray(body?.agents)) throw new Error('ListAgents ohne Feld agents');
  return body.agents
    .map((a: any) => {
      const production = (a.agent_deployments ?? a.agentDeployments ?? []).filter((d: any) => !d.deployment || d.deployment === 'production');
      const deployed = Date.parse(a.deployed_at ?? a.deployedAt); // nie ausgerollt: fehlt oder Jahr 1
      return {
        name: known(a.agent_name ?? a.agentName) || String(a.agent_id ?? a.agentId ?? ''),
        version: joined(production.map((d: any) => d.version)) || known(a.version),
        status: joined(production.map((d: any) => d.status)),
        deployedAt: deployed > 0 ? new Date(deployed).toISOString() : null,
      };
    })
    .sort((a: AgentVersion, b: AgentVersion) => a.name.localeCompare(b.name));
}

let cache: { state: SourceState<AgentVersion[]>; at: number } | null = null;
let resets = 0;
export function resetAgentVersionsForTests(): void { cache = null; resets += 1; }
/** Nach einem Zurücksetzen: beim nächsten Abruf frisch lesen. */
export const invalidateAgentVersions = resetAgentVersionsForTests;

export async function loadAgentVersions(env: LiveEnv, fetchImpl: typeof fetch, now: Date, ttlMs: number): Promise<SourceState<AgentVersion[]>> {
  if (cache && now.getTime() - cache.at < ttlMs) return cache.state;
  const before = resets;
  const state = await run(!!(env.LIVEKIT_URL && env.LIVEKIT_API_KEY && env.LIVEKIT_API_SECRET), now, () => listAgents(env, fetchImpl));
  // Während des Lesens verworfen (Zurücksetzen): Dieser Stand kann schon veraltet sein, also nicht merken.
  if (before === resets) cache = { state, at: now.getTime() };
  return state;
}
