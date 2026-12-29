// Seite „Verbindungen“ (#845): je System verbunden oder der nächste Schritt. Nur lesend, über die vorhandenen Lesewege.
// Die Antwort enthält je System nur Kennung und Code; Schlüssel, Adressen und Fehlertexte der Anbieter bleiben im Worker.

import { INFLIGHT_WAIT_MS, shareInflight } from './inflight.ts';
import { loadLive, type LiveCode } from './live.ts';
import type { PageDeps, PageSource } from './page-routes.ts';
import { loadConfigSwitches, type StatusEnv } from './status.ts';
import { DEFAULT_TZ } from './summary.ts';
import { readTranscript, type TranscriptStore } from './transcripts.ts';
import type { WatchEnv } from './watch.ts';

/** no_chat: Der Bot erreicht den Zielchat nicht. unverifiable: Der Worker hat zu diesem System gar keinen Zugang. */
export type SetupCode = LiveCode | 'rate_limit' | 'no_chat' | 'unverifiable';

export interface SetupEnv extends StatusEnv, Pick<WatchEnv, 'TELEGRAM_BOT_TOKEN' | 'TELEGRAM_CHAT_ID'> {
  CACHE_TTL_SECONDS?: string;
  TRANSCRIPTS?: TranscriptStore;
}

export interface SetupPage {
  page: 'setup';
  dataAt: string;
  timezone: string;
  truncated: string[];
  systems: { id: string; code: SetupCode }[];
}

const TIMEOUT_MS = 8000;
/** Wie in index.ts: Nach einem 429 sperrt Airtable die Base 30 Sekunden. */
const BACKOFF_429_MS = 35_000;
/** Zu dieser Call-ID gibt es keine Datei; „missing“ belegt, dass die Ablage antwortet. */
const R2_PROBE = 'verbindungspruefung';
const KNOWN: readonly string[] = ['ok', 'not_configured', 'auth', 'rate_limit', 'unreachable', 'error'];
const known = (code: string): SetupCode => (KNOWN.includes(code) ? (code as SetupCode) : 'error');

let held: { page: SetupPage; at: number } | null = null;
export function resetSetupForTests(): void { held = null; }

/** Eine Anfrage an Config, dieselbe wie beim Live-Status; während einer laufenden Pause keine. */
async function checkAirtable(env: SetupEnv, deps: PageDeps, clock: () => number, source: PageSource): Promise<SetupCode> {
  const paused = source.pausedBy(clock());
  if (paused) return known(paused.code);
  const config = await loadConfigSwitches(env, deps.fetchImpl ?? fetch, deps.sleep);
  if (config.ok) return 'ok';
  if (config.code === 'rate_limit') source.pause(clock() + BACKOFF_429_MS, { code: 'rate_limit', status: 429 });
  return known(config.code);
}

/** getChat liest nur (https://core.telegram.org/bots/api#getchat) und prüft Token und Zielchat zugleich; gesendet wird nichts. */
async function checkTelegram(env: SetupEnv, fetchImpl: typeof fetch): Promise<SetupCode> {
  if (!env.TELEGRAM_BOT_TOKEN) return 'not_configured';
  if (!env.TELEGRAM_CHAT_ID) return 'no_chat';
  let status = 0;
  let ok = false;
  try {
    const response = await fetchImpl(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/getChat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: env.TELEGRAM_CHAT_ID }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    status = response.status;
    ok = response.ok && ((await response.json()) as { ok?: unknown } | null)?.ok === true;
  } catch {
    // Nur der Status geht ins Log: Die Adresse enthält das Token.
  }
  if (ok) return 'ok';
  console.error(JSON.stringify({ message: 'setup_telegram', status }));
  if (status === 0) return 'unreachable';
  if (status === 401 || status === 404) return 'auth';
  if (status === 400 || status === 403) return 'no_chat';
  return status === 429 ? 'rate_limit' : 'error';
}

async function checkR2(store: TranscriptStore | undefined): Promise<SetupCode> {
  const { state } = await readTranscript(store, R2_PROBE);
  return state === 'not_configured' || state === 'error' ? state : 'ok';
}

/** Antwort für /api/setup, je Worker-Instanz höchstens einmal je CACHE_TTL_SECONDS neu geprüft. */
export async function loadSetup(env: SetupEnv, deps: PageDeps, source: PageSource): Promise<SetupPage> {
  const clock = (): number => (deps.now ?? (() => new Date()))().getTime();
  const ttlMs = Math.max(15, Number(env.CACHE_TTL_SECONDS) || 60) * 1000;
  const nowMs = clock();
  const fetchImpl = deps.fetchImpl ?? fetch;
  const settled = (): SetupPage | undefined => (held && nowMs - held.at < ttlMs ? held.page : undefined);
  const job = async (): Promise<SetupPage> => {
    // Höchstens 35 Anfragen für live.ts, dazu je eine an Airtable, Telegram und R2: unter den 50 je Aufruf.
    const [airtable, live, telegram, r2] = await Promise.all([
      checkAirtable(env, deps, clock, source),
      loadLive(env, fetchImpl, new Date(nowMs), ttlMs),
      checkTelegram(env, fetchImpl),
      checkR2(env.TRANSCRIPTS),
    ]);
    const page: SetupPage = {
      page: 'setup',
      dataAt: live.n8n.at, // live.ts kann bis zu eine Minute älter sein als diese Prüfung: der ältere Stand zählt
      timezone: DEFAULT_TZ,
      truncated: [],
      systems: [
        { id: 'airtable', code: airtable },
        { id: 'n8n', code: live.n8n.code },
        { id: 'livekit', code: live.livekit.code },
        { id: 'stripe', code: live.stripe.code },
        { id: 'apify', code: live.apify.code },
        { id: 'telegram', code: telegram },
        { id: 'r2', code: r2 },
        // Die Langfuse-Schlüssel liegen nur am Agent, nicht in diesem Worker.
        { id: 'langfuse', code: 'unverifiable' },
      ],
    };
    // Nach einem Hänger läuft neben der alten schon eine neuere Prüfung (inflight.ts): Ihr Stand bleibt stehen.
    if (!held || held.at <= nowMs) held = { page, at: nowMs };
    return page;
  };
  return shareInflight('setup', deps.inflightWaitMs ?? INFLIGHT_WAIT_MS, job, settled);
}
