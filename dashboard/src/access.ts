// Zugangsprüfung. Cloudflare Access steht vor dem Worker und meldet die
// Person an; der Worker prüft zusätzlich selbst das Access-Token. So bleibt
// das Dashboard auch dann zu, wenn Access falsch eingerichtet ist oder der
// Worker über eine Adresse ohne Access erreichbar wäre.
// Es gelten drei getrennte Allowlists: ALLOWED_EMAILS für Personen,
// STATUS_CLIENT_ID für genau das eine Service-Token der Status-Adresse (#794) und
// AGENT_CLIENT_IDS für die Service-Tokens der Agenten, nur auf /mcp (#835).
// Für den Betrieb ohne Access (#847) gibt es dazu AGENT_KEYS: eigene Schlüssel für Live-Status und Agenten. Fehlt es, gilt keiner.
//
// Vorgehen nach der Cloudflare-Doku "Validate JWTs":
// https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/authorization-cookie/validating-json/

import { createRemoteJWKSet, jwtVerify } from 'jose';

import { authenticateLogin, loginConfig, type LoginDeps, type LoginEnv } from './login.ts';

type KeyResolver = Parameters<typeof jwtVerify>[1];

export interface AccessEnv extends LoginEnv {
  TEAM_DOMAIN?: string;
  POLICY_AUD?: string;
  ALLOWED_EMAILS?: string;
  /** Client-ID des einen Service-Tokens für den Live-Status (#794); fehlt sie, gilt kein Service-Token. */
  STATUS_CLIENT_ID?: string;
  /** Ein Service-Token je Agent für /mcp (#835): "name=client-id,name2=client-id2". Fehlt sie, bleibt /mcp zu. */
  AGENT_CLIENT_IDS?: string;
  /** Zugang ohne Access (#847): "name=sha256-hex" je Agent; der Name live-status gilt nur auf /api/status. Fehlt es, zählt kein Schlüssel. */
  AGENT_KEYS?: string;
  DEV_NO_AUTH?: string;
}

export type AuthResult =
  | { ok: true; email: string; service?: boolean; agent?: string; /** Erneuerte Sitzung (#830): gehört an die Antwort. */ cookies?: string[] }
  | { ok: false; status: 403 | 503; reason: string; cookies?: string[] };

export interface AuthenticateOptions {
  /** Nur die Status-Adresse (#794) nimmt ein Cloudflare-Access-Service-Token ohne E-Mail an. */
  allowService?: boolean;
  /** Nur /mcp (#835): nimmt ausschließlich Service-Tokens aus AGENT_CLIENT_IDS an, keine Personen. */
  allowAgent?: boolean;
  /** Nur für Tests: Schlüssel und fetch der eigenen Anmeldung (#830). */
  login?: LoginDeps;
}

const TEAM_DOMAIN_PATTERN = /^https:\/\/[a-z0-9-]+\.cloudflareaccess\.com$/;
/** Der eigene Rechner; gilt auch für die Offline-Sperre (offline.ts). */
export const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

/**
 * ALLOWED_EMAILS: kommagetrennte Adressen, je Adresse optional mit voreingestellter
 * Sprache ("a@example.com,b@example.com=bs"). Hier zählt nur die Adresse.
 */
export function allowedEmails(value: string | undefined): string[] {
  return (value ?? '').split(',').map((entry) => entry.split('=')[0].trim().toLowerCase()).filter(Boolean);
}

/**
 * Liste "name=wert,name2=wert2" als Wert → Name. Ein Fehler (Form, doppelter Name, doppelter Wert) macht die ganze
 * Liste ungültig: lieber zu als ein Zugriff unter falschem Namen.
 */
function agentList(value: string | undefined): Map<string, string> | null {
  const agents = new Map<string, string>();
  for (const entry of (value ?? '').split(',')) {
    const [, name, id] = /^\s*([a-z][a-z0-9-]{0,39})\s*=\s*([^\s=,]+)\s*$/.exec(entry) ?? [];
    if (!name || agents.has(id) || [...agents.values()].includes(name)) return null;
    agents.set(id, name);
  }
  return agents;
}

/** AGENT_CLIENT_IDS als Client-ID → Name; die Client-ID des Live-Status darf nicht darin stehen. */
export function agentClientIds(env: AccessEnv): Map<string, string> | null {
  const agents = agentList(env.AGENT_CLIENT_IDS);
  return agents?.has((env.STATUS_CLIENT_ID ?? '').trim()) ? null : agents;
}

/** Name in AGENT_KEYS, der nur die Status-Adresse öffnet; alle anderen Namen öffnen nur die Adressen der Agenten. */
const STATUS_AGENT = 'live-status';

/** Vergleicht zwei gleich lange Hex-Werte ohne vorzeitigen Abbruch. */
function sameHex(a: string, b: string): boolean {
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/**
 * Eigener Schlüssel eines Agenten (#847), `Authorization: Bearer <Schlüssel>`. null heißt: Dieser Weg gilt hier nicht,
 * es geht weiter wie bisher. Mit AGENT_KEYS und Header entscheidet nur der Schlüssel; so lässt er sich hinter Access prüfen.
 */
async function authenticateKey(request: Request, env: AccessEnv, options: AuthenticateOptions): Promise<AuthResult | null> {
  const header = request.headers.get('authorization');
  if (!env.AGENT_KEYS || !header || !(options.allowService || options.allowAgent)) return null;
  const agents = agentList(env.AGENT_KEYS);
  if (!agents || ![...agents.keys()].every((hash) => /^[0-9a-f]{64}$/.test(hash))) return unconfigured('agent_keys_invalid');
  // Mindestlänge: Der Hash ist ohne Salz, sicher ist er nur für lange Zufallswerte.
  const key = /^Bearer ([\w-]{43,128})$/.exec(header)?.[1];
  if (!key) return deny('agent_key_not_allowed');
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(key)));
  const hash = [...digest].map((byte) => byte.toString(16).padStart(2, '0')).join('');
  let agent = '';
  for (const [known, name] of agents) if (sameHex(known, hash)) agent = name;
  if (!agent || (agent === STATUS_AGENT) !== Boolean(options.allowService)) return deny('agent_key_not_allowed');
  return options.allowService ? { ok: true, email: '', service: true } : { ok: true, email: '', agent };
}

// #524 (G14): Der Schlüsselsatz von Cloudflare Access lebt auf Modulebene, je Team-Domain einer. jose hält darin
// die geladenen Zertifikate und lädt nur nach Ablauf oder bei unbekannter Schlüssel-ID neu. Vorher entstand er
// je Anfrage neu, und jede Anfrage holte die Zertifikate.
const remoteKeys = new Map<string, KeyResolver>();

/** Schlüsselsatz für diese Team-Domain; `create` ist nur für Tests austauschbar. */
export function accessKeys(teamDomain: string, create: (url: URL) => KeyResolver = (url) => createRemoteJWKSet(url)): KeyResolver {
  let keys = remoteKeys.get(teamDomain);
  if (!keys) {
    keys = create(new URL(`${teamDomain}/cdn-cgi/access/certs`));
    remoteKeys.set(teamDomain, keys);
  }
  return keys;
}

/** Nur für Tests: vergisst die gemerkten Schlüsselsätze. */
export function resetAccessKeysForTests(): void {
  remoteKeys.clear();
}

const deny = (reason: string): AuthResult => ({ ok: false, status: 403, reason });
const unconfigured = (reason: string): AuthResult => ({ ok: false, status: 503, reason });

export async function authenticate(
  request: Request,
  env: AccessEnv,
  keyResolver?: KeyResolver,
  options: AuthenticateOptions = {},
): Promise<AuthResult> {
  // Nur für die lokale Entwicklung: DEV_NO_AUTH steht in .dev.vars, die nie deployt wird,
  // und gilt zusätzlich nur für localhost.
  if (!options.allowAgent && env.DEV_NO_AUTH === 'true' && LOCAL_HOSTS.has(new URL(request.url).hostname)) {
    return { ok: true, email: 'lokal (ohne Login)' };
  }

  // #830: Eigene Anmeldung für Personen. Fehlt LOGIN_PROVIDER, gilt alles darunter wie bisher; ist die Einstellung
  // gesetzt, aber unvollständig, bleibt alles zu. Live-Status und Agenten weisen sich über Access oder AGENT_KEYS aus.
  const config = env.LOGIN_PROVIDER ? loginConfig(env, allowedEmails(env.ALLOWED_EMAILS)) : undefined;
  if (config === null) return unconfigured('login_settings_missing_or_invalid');
  const byKey = await authenticateKey(request, env, options);
  if (byKey) return byKey;
  if (config) {
    if (options.allowService) {
      const service = await authenticate(request, { ...env, LOGIN_PROVIDER: undefined }, keyResolver, options);
      if (service.ok && service.service) return service;
    }
    if (!options.allowAgent) return authenticateLogin(request, config, options.login);
  }

  const teamDomain = env.TEAM_DOMAIN ?? '';
  const audience = env.POLICY_AUD ?? '';
  const allowed = allowedEmails(env.ALLOWED_EMAILS);
  if (!TEAM_DOMAIN_PATTERN.test(teamDomain)) return unconfigured('team_domain_missing_or_invalid');
  if (!audience) return unconfigured('policy_aud_missing');
  if (allowed.length === 0) return unconfigured('allowed_emails_missing');
  const agents = options.allowAgent ? agentClientIds(env) : null;
  if (options.allowAgent && !agents) return unconfigured('agent_client_ids_missing_or_invalid');

  // Die Doku empfiehlt den Header statt des Cookies CF_Authorization.
  const token = request.headers.get('cf-access-jwt-assertion');
  if (!token) return deny('token_missing');

  let payload: Record<string, unknown>;
  try {
    const keys = keyResolver ?? accessKeys(teamDomain);
    ({ payload } = await jwtVerify(token, keys, { issuer: teamDomain, audience, algorithms: ['RS256'] }));
  } catch (error) {
    // jose-Fehlercodes wie ERR_JWT_EXPIRED; der Token-Inhalt wird nie geloggt.
    const code = (error as { code?: unknown }).code;
    return deny(typeof code === 'string' ? code : 'token_invalid');
  }
  const email = typeof payload.email === 'string' ? payload.email.toLowerCase() : '';
  if (email) {
    // Personen-Token: Es gilt ausschließlich die Allowlist ALLOWED_EMAILS.
    if (!allowed.includes(email)) return deny('email_not_allowed');
    // /mcp verlangt eine Agentenkennung für das Protokoll; Personen haben die Oberfläche.
    if (agents) return deny('agent_required');
    return { ok: true, email };
  }

  // Kein E-Mail-Anspruch: Cloudflare-Access-Service-Token (type app, leeres sub, common_name ist die Client-ID).
  // Auch dafür gilt eine Allowlist: nur die exakte Client-ID aus STATUS_CLIENT_ID, und nur auf der Status-Adresse
  // (allowService). Ohne STATUS_CLIENT_ID oder mit jeder anderen Client-ID bleibt es bei email_missing; so lässt
  // auch eine zu weite Access-Policy kein fremdes Service-Token herein.
  if (agents) {
    const agent = payload.type === 'app' && payload.sub === '' ? agents.get(String(payload.common_name)) : undefined;
    return agent ? { ok: true, email: '', agent } : deny('agent_not_allowed');
  }
  if (options.allowService) {
    const serviceAllowlist = (env.STATUS_CLIENT_ID ?? '').trim();
    const commonName = typeof payload.common_name === 'string' ? payload.common_name : '';
    const serviceClaims = payload.type === 'app' && payload.sub === '';
    if (serviceAllowlist !== '' && serviceClaims && commonName === serviceAllowlist) {
      return { ok: true, email: '', service: true };
    }
  }
  return deny('email_missing');
}
