// Eigene Anmeldung für Personen mit WorkOS AuthKit (#830, ADR-0045). Gilt nur mit LOGIN_PROVIDER = "workos"; ohne
// diese Einstellung bleibt es bei Cloudflare Access (access.ts). Kein SDK: WorkOS per fetch, Tokens mit jose.
//
// Quellen, gelesen am 2026-12-29:
// Adresse, state, PKCE    https://workos.com/docs/reference/authkit/authentication/get-authorization-url
// Code und Erneuerung     https://workos.com/docs/reference/authkit/authentication
// Prüfung des Tokens      https://workos.com/docs/authkit/sessions und /docs/reference/authkit/session-tokens
// Fehler beim Erneuern    https://workos.com/docs/authkit/session-resilience
// Zweiter Faktor          https://workos.com/docs/authkit/mfa und /docs/reference/authkit/mfa
// Abmelden                https://workos.com/docs/reference/authkit/logout

import { base64url, createRemoteJWKSet, decodeJwt, EncryptJWT, jwtDecrypt, jwtVerify } from 'jose';
import type { JWTPayload } from 'jose';

import type { AuthResult } from './access.ts';
import { INFLIGHT_WAIT_MS, shareInflight } from './inflight.ts';

type KeyResolver = ReturnType<typeof createRemoteJWKSet> | Parameters<typeof jwtVerify>[1];

export interface LoginEnv {
  /** Umschalter: fehlt er, gilt Cloudflare Access wie bisher; "workos" schaltet um; alles andere sperrt (503). */
  LOGIN_PROVIDER?: string;
  WORKOS_CLIENT_ID?: string;
  WORKOS_API_KEY?: string;
  /** Aussteller laut OpenID-Konfiguration; er kann vom Muster mit der eigenen Client-ID abweichen. */
  WORKOS_ISSUER?: string;
  /** 32 zufällige Byte, base64url: verschlüsselt die beiden Cookies. */
  WORKOS_COOKIE_KEY?: string;
}

export interface LoginConfig { clientId: string; apiKey: string; issuer: string; cookieKey: Uint8Array; allowed: string[] }
export interface LoginDeps { keys?: KeyResolver; fetchImpl?: typeof fetch }
export interface LoginAnswer { status: number; headers: Record<string, string>; body: string | null; cookies: string[]; reason?: string }

interface Session { access: string; refresh: string; email: string }
interface WorkosAnswer {
  user?: { id?: unknown; email?: unknown; email_verified?: unknown };
  access_token?: unknown; refresh_token?: unknown; authentication_method?: unknown; impersonator?: unknown;
}

const API = 'https://api.workos.com';
export const SESSION_COOKIE = '__Host-vc_session';
export const LOGIN_COOKIE = '__Host-vc_login';
/** ID der abgemeldeten Sitzung: Setzt die späte Antwort einer Erneuerung ihr Cookie danach neu, gilt es trotzdem nicht. */
const LOGOUT_COOKIE = '__Host-vc_logout';
/** So alt darf ein Zugriffstoken höchstens sein, egal was in WorkOS eingestellt ist: Danach muss WorkOS die Sitzung bestätigen. */
export const MAX_TOKEN_AGE_S = 300;
const LOGIN_MAX_AGE_S = 600;
const TIMEOUT_MS = 10_000;
/** Browser verwerfen größere Cookies ohne Meldung; laut WorkOS-Doku entsteht daraus eine Anmeldeschleife. */
const COOKIE_LIMIT = 4096;
/** Nur Anmeldearten, für die WorkOS bei „MFA: Required“ den zweiten Faktor zusagt. SSO, Übernahmen und Impersonation nicht. */
const METHODS = new Set(['Password', 'MagicAuth', 'Passkey']);

/** Alle Werte vollständig und in der richtigen Form, sonst null (der Aufrufer sperrt mit 503). */
export function loginConfig(env: LoginEnv, allowed: string[]): LoginConfig | null {
  const { LOGIN_PROVIDER, WORKOS_CLIENT_ID = '', WORKOS_API_KEY = '', WORKOS_ISSUER = '', WORKOS_COOKIE_KEY = '' } = env;
  if (LOGIN_PROVIDER !== 'workos' || allowed.length === 0) return null;
  if (!/^client_\w+$/.test(WORKOS_CLIENT_ID) || !/^sk_\S+$/.test(WORKOS_API_KEY)) return null;
  if (!/^https:\/\/[^\s?#]+$/.test(WORKOS_ISSUER) || !/^[\w-]{43}$/.test(WORKOS_COOKIE_KEY)) return null;
  return { clientId: WORKOS_CLIENT_ID, apiKey: WORKOS_API_KEY, issuer: WORKOS_ISSUER, cookieKey: base64url.decode(WORKOS_COOKIE_KEY), allowed };
}

// Wie accessKeys in access.ts: jose hält die Schlüssel und lädt nur bei Bedarf neu.
const remoteKeys = new Map<string, KeyResolver>();
function keysOf({ clientId }: LoginConfig): KeyResolver {
  let keys = remoteKeys.get(clientId);
  if (!keys) remoteKeys.set(clientId, keys = createRemoteJWKSet(new URL(`${API}/sso/jwks/${clientId}`)));
  return keys;
}

const setCookie = (name: string, value: string, maxAge?: number): string =>
  // Lax statt Strict: Die Rückkehr von WorkOS ist eine Weiterleitung von einer fremden Seite. Schreibwege prüfen den Origin.
  `${name}=${value}; Path=/; Secure; HttpOnly; SameSite=Lax${maxAge === undefined ? '' : `; Max-Age=${maxAge}`}`;

function readCookie(request: Request, name: string): string {
  const found = (request.headers.get('cookie') ?? '').split(';').map((part) => part.trim()).find((part) => part.startsWith(`${name}=`));
  return found?.slice(name.length + 1) ?? '';
}

/** Verschlüsselt und gegen Änderung geschützt; `use` verhindert, dass ein Cookie als das andere gilt. */
async function seal(config: LoginConfig, use: string, data: object, maxAge?: number): Promise<string> {
  const jwt = new EncryptJWT({ ...data }).setProtectedHeader({ alg: 'dir', enc: 'A256GCM' }).setAudience(use);
  if (maxAge !== undefined) jwt.setExpirationTime(`${maxAge}s`);
  return jwt.encrypt(config.cookieKey);
}

async function unseal<T>(config: LoginConfig, use: string, value: string): Promise<T | null> {
  try {
    const options = { audience: use, keyManagementAlgorithms: ['dir'], contentEncryptionAlgorithms: ['A256GCM'] };
    return (await jwtDecrypt(value, config.cookieKey, options)).payload as T;
  } catch {
    return null;
  }
}

/** Ansprüche des Zugriffstokens oder der Grund, warum es nicht gilt. */
async function verify(config: LoginConfig, deps: LoginDeps, token: string): Promise<JWTPayload | string> {
  try {
    // Ohne `algorithms`: Die Doku nennt das Verfahren der Zugriffstoken nicht; die eigene Bibliothek von WorkOS überlässt
    // es ebenso den veröffentlichten Schlüsseln (workos/authkit-session, TokenManager.ts). `none` und HS* scheitern an jose.
    const { payload } = await jwtVerify(token, (deps.keys ?? keysOf(config)) as Parameters<typeof jwtVerify>[1], {
      issuer: config.issuer, maxTokenAge: MAX_TOKEN_AGE_S, clockTolerance: 10, requiredClaims: ['exp', 'sub', 'sid'],
    });
    // WorkOS setzt kein `aud`; laut Doku bindet client_id das Token an diese Anwendung. `act` steht nur bei Impersonation.
    if (payload.client_id !== config.clientId) return 'login_wrong_client';
    return payload.act === undefined ? payload : 'login_impersonation';
  } catch (error) {
    const code = String((error as { code?: unknown }).code ?? '');
    if (code === 'ERR_JWT_EXPIRED') return 'login_expired';
    // Schlüssel nicht abrufbar: kein Urteil über die Sitzung, also zu, aber nicht abmelden.
    return /^ERR_(JWT|JWS|JOSE_ALG|JOSE_NOT)_|^ERR_JWKS_NO_MATCHING_KEY$/.test(code) ? code : 'login_unavailable';
  }
}

/** Anfrage an WorkOS: ein Objekt oder der Grund. Texte von WorkOS werden weder gezeigt noch geloggt, nur der Status. */
async function callWorkos<T>(config: LoginConfig, { fetchImpl = fetch }: LoginDeps, path: string, body?: Record<string, string>): Promise<T | string> {
  try {
    const response = await fetchImpl(`${API}/user_management/${path}`, {
      signal: AbortSignal.timeout(TIMEOUT_MS),
      ...(body
        ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ client_id: config.clientId, client_secret: config.apiKey, ...body }) }
        : { headers: { Authorization: `Bearer ${config.apiKey}` } }),
    });
    if (response.ok) {
      const data: unknown = await response.json();
      return typeof data === 'object' && data !== null ? data as T : 'login_unavailable';
    }
    const transient = response.status === 408 || response.status === 429 || response.status >= 500;
    return transient ? 'login_unavailable' : `workos_${response.status}`;
  } catch {
    return 'login_unavailable';
  }
}

/** Prüft eine Antwort von WorkOS (nach Anmeldung oder Erneuerung) und macht daraus eine Sitzung. */
async function accept(config: LoginConfig, deps: LoginDeps, answer: WorkosAnswer): Promise<{ session: Session; claims: JWTPayload } | string> {
  const { user, access_token: access, refresh_token: refresh } = answer;
  if (typeof access !== 'string' || typeof refresh !== 'string') return 'login_answer_invalid';
  const claims = await verify(config, deps, access);
  if (typeof claims === 'string') return claims;
  if (answer.impersonator) return 'login_impersonation';
  if (claims.sub !== user?.id) return 'login_wrong_user';
  const email = typeof user?.email === 'string' ? user.email.toLowerCase() : '';
  if (user?.email_verified !== true) return 'email_not_verified';
  return config.allowed.includes(email) ? { session: { access, refresh, email }, claims } : 'email_not_allowed';
}

/** Das Sitzungs-Cookie oder null, wenn der Browser es wegen seiner Größe verwerfen würde. */
async function sessionCookie(config: LoginConfig, session: Session): Promise<string | null> {
  const cookie = setCookie(SESSION_COOKIE, await seal(config, 'session', session));
  return cookie.length > COOKIE_LIMIT ? null : cookie;
}

const denied = (reason: string): AuthResult => ({ ok: false, status: reason === 'login_unavailable' ? 503 : 403, reason });

/** Prüft die Sitzung einer Person; ein abgelaufenes Zugriffstoken wird bei WorkOS erneuert. */
export async function authenticateLogin(request: Request, config: LoginConfig, deps: LoginDeps = {}): Promise<AuthResult> {
  const session = await unseal<Session>(config, 'session', readCookie(request, SESSION_COOKIE));
  if (!session) return denied('login_required');
  if (!config.allowed.includes(session.email)) return denied('email_not_allowed');
  if (decodeJwt(session.access).sid === readCookie(request, LOGOUT_COOKIE)) return denied('login_signed_out');
  const claims = await verify(config, deps, session.access);
  if (typeof claims !== 'string') return { ok: true, email: session.email };
  if (claims !== 'login_expired') return denied(claims);

  // Gleichzeitige Anfragen teilen eine Erneuerung. Auch aus zwei Worker-Instanzen ist sie unkritisch: Mit client_secret
  // gibt WorkOS dasselbe Refresh-Token zurück; der zurückgegebene Wert wird trotzdem immer übernommen.
  const renewed = await shareInflight(`login:${session.refresh}`, INFLIGHT_WAIT_MS, async () => {
    const answer = await callWorkos<WorkosAnswer>(config, deps, 'authenticate', { grant_type: 'refresh_token', refresh_token: session.refresh });
    const next = typeof answer === 'string' ? answer : await accept(config, deps, answer);
    if (typeof next === 'string') return next;
    return next.claims.sub === decodeJwt(session.access).sub ? next.session : 'login_wrong_user';
  });
  const cookie = typeof renewed === 'string' ? null : await sessionCookie(config, renewed);
  if (typeof renewed === 'string' || !cookie) {
    const reason = typeof renewed === 'string' ? renewed : 'login_cookie_too_large';
    // Abgelehnt: Das alte Cookie muss weg, sonst fragt jede weitere Anfrage wieder bei WorkOS an. Bei einer Störung (503) bleibt es.
    return reason === 'login_unavailable' ? denied(reason) : { ok: false, status: 403, reason, cookies: [setCookie(SESSION_COOKIE, '', 0)] };
  }
  return { ok: true, email: renewed.email, cookies: [cookie] };
}

/** WorkOS beendet die Sitzung über den Browser; `return_to` muss dort als Sign-out URI eingetragen sein. */
const logoutUrl = (origin: string, sid: unknown): string =>
  `${API}/user_management/sessions/logout?${new URLSearchParams({ session_id: String(sid), return_to: `${origin}/auth/signed-out` })}`;

/** Kleine Seite ohne Skript; vor der Anmeldung ist die Sprache der Person nicht bekannt. */
function page(status: number, texts: [string, string, string], href: string, cookies: string[] = [], reason?: string): LoginAnswer {
  const lines = texts.map((text, i) => `<p lang="${['de', 'en', 'bs'][i]}">${text}</p>`).join('');
  const body = `<!doctype html><html lang="de"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>StepSales Voice Control</title>`
    + `<h1>StepSales Voice Control</h1>${lines}<p><a href="${href.replaceAll('&', '&amp;')}">Anmelden · Sign in · Prijava</a></p></html>`;
  return { status, headers: { 'Content-Type': 'text/html; charset=utf-8' }, body, cookies, reason };
}

const refuse = (reason: string, href = '/auth/login'): LoginAnswer => {
  const clear = [setCookie(LOGIN_COOKIE, '', 0)];
  return reason === 'login_unavailable'
    ? page(503, ['Die Anmeldung ist gerade nicht erreichbar. Bitte gleich noch einmal versuchen.', 'Sign-in is currently unavailable. Please try again shortly.', 'Prijava trenutno nije dostupna. Pokušajte ponovo za koji trenutak.'], href, clear, reason)
    : page(403, ['Kein Zugriff. Der Zugang geht nur mit Einladung und zweitem Faktor.', 'No access. You need an invitation and a second factor.', 'Nema pristupa. Potrebni su pozivnica i drugi faktor.'], href, clear, reason);
};

async function callback(url: URL, request: Request, config: LoginConfig, deps: LoginDeps): Promise<LoginAnswer> {
  const started = await unseal<{ state: string; verifier: string }>(config, 'login', readCookie(request, LOGIN_COOKIE));
  if (!started || url.searchParams.get('state') !== started.state) return refuse('login_state_invalid');
  const code = url.searchParams.get('code');
  if (!code) return refuse('login_code_missing');
  const answer = await callWorkos<WorkosAnswer>(config, deps, 'authenticate', { grant_type: 'authorization_code', code, code_verifier: started.verifier });
  if (typeof answer === 'string') return refuse(answer);

  const accepted = await accept(config, deps, answer);
  // Sonst meldet AuthKit dieselbe Person beim nächsten Versuch ohne Nachfrage wieder an: Der Link beendet zuerst ihre Sitzung.
  const claims = typeof accepted === 'string' ? await verify(config, deps, String(answer.access_token)) : accepted.claims;
  const retry = typeof claims === 'string' ? undefined : logoutUrl(url.origin, claims.sid);
  if (typeof accepted === 'string') return refuse(accepted, retry);
  if (!METHODS.has(String(answer.authentication_method))) return refuse('login_method_not_allowed', retry);
  // Das Token nennt den zweiten Faktor nicht (WorkOS-Doku). Prüfbar ist, ob die Person einen hat; dass er abgefragt
  // wird, erzwingt die Einstellung „MFA: Required“ in WorkOS (ADR-0045). Ein Passkey erfüllt die Pflicht selbst.
  if (answer.authentication_method !== 'Passkey') {
    const factors = await callWorkos<{ data?: unknown }>(config, deps, `users/${encodeURIComponent(String(accepted.claims.sub))}/auth_factors`);
    if (typeof factors === 'string') return refuse(factors, retry);
    if (!Array.isArray(factors.data)) return refuse('login_unavailable', retry);
    if (!factors.data.some((factor: { type?: unknown } | null) => factor?.type === 'totp')) return refuse('second_factor_missing', retry);
  }
  const cookie = await sessionCookie(config, accepted.session);
  if (!cookie) return refuse('login_cookie_too_large', retry);
  // Festes Ziel: Es gibt keinen Parameter für die Rückkehr und damit keine offene Weiterleitung.
  return { status: 303, headers: { Location: '/' }, body: null, cookies: [cookie, setCookie(LOGIN_COOKIE, '', 0), setCookie(LOGOUT_COOKIE, '', 0)] };
}

/** Adressen unter /auth/. Den Origin von /auth/logout prüft der Aufrufer wie bei allen Schreibwegen. */
export async function handleLogin(request: Request, config: LoginConfig | null, deps: LoginDeps = {}): Promise<LoginAnswer> {
  const url = new URL(request.url);
  const text = { 'Content-Type': 'text/plain; charset=utf-8' };
  if (!config) return { status: 503, headers: text, body: 'Die Anmeldung ist nicht eingerichtet. Das Dashboard bleibt gesperrt.', cookies: [], reason: 'login_settings_missing_or_invalid' };
  if (url.pathname === '/auth/logout') {
    const session = await unseal<Session>(config, 'session', readCookie(request, SESSION_COOKIE));
    const sid = session && String(decodeJwt(session.access).sid);
    const target = sid ? logoutUrl(url.origin, sid) : '/auth/signed-out';
    const cookies = [setCookie(SESSION_COOKIE, '', 0), ...(sid ? [setCookie(LOGOUT_COOKIE, sid)] : [])];
    return { status: 200, headers: { 'Content-Type': 'application/json; charset=utf-8' }, body: JSON.stringify({ url: target }), cookies };
  }
  if (request.method !== 'GET') return { status: 405, headers: { ...text, Allow: 'GET' }, body: 'Nur GET.', cookies: [] };
  if (url.pathname === '/auth/login') {
    const random = (): string => base64url.encode(crypto.getRandomValues(new Uint8Array(32)));
    const [state, verifier] = [random(), random()];
    const challenge = base64url.encode(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))));
    const query = new URLSearchParams({
      response_type: 'code', provider: 'authkit', client_id: config.clientId, redirect_uri: `${url.origin}/auth/callback`,
      state, code_challenge: challenge, code_challenge_method: 'S256',
    });
    const cookie = setCookie(LOGIN_COOKIE, await seal(config, 'login', { state, verifier }, LOGIN_MAX_AGE_S), LOGIN_MAX_AGE_S);
    return { status: 302, headers: { Location: `${API}/user_management/authorize?${query}` }, body: null, cookies: [cookie] };
  }
  if (url.pathname === '/auth/callback') return callback(url, request, config, deps);
  if (url.pathname === '/auth/signed-out') return page(200, ['Du bist abgemeldet.', 'You are signed out.', 'Odjavljeni ste.'], '/auth/login');
  return { status: 404, headers: text, body: 'Nicht gefunden.', cookies: [] };
}
