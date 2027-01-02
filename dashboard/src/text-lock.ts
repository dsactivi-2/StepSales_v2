// Durable Object `TEXT_LOCK` (#839): eine Instanz je Textzeile führt Textaktionen nacheinander aus.
// Cloudflare leitet alle Anfragen mit derselben ID an dieselbe Instanz, auch aus verschiedenen Worker-Instanzen.
// Die Warteschlange im Objekt serialisiert die Aktionen; scheitert eine oder läuft sie in ein Zeitlimit, läuft
// die nächste weiter. Den Rumpf liest das Objekt vor der Warteschlange, damit ein stockender Client sie nicht hält.

import { lockToLocalhost } from './offline.ts';
import { runTextActionDirect, type TextActionRequest, type TextActionResult, type TextEnv } from './texts.ts';

/** Obergrenze für eine Airtable-Anfrage aus dem Objekt; wie im Schreibweg der Steuerung. */
export const TEXT_LOCK_FETCH_TIMEOUT_MS = 10_000;

interface LockRequest {
  req: TextActionRequest;
  viewer: string;
  now: string;
}

const badRequest = (): Response => Response.json({ ok: false, status: 400, code: 'bad_lock_request' });

interface LockStorage {
  get<T>(key: string): Promise<T | undefined>;
  put(key: string, value: number): Promise<void>;
}
interface LockState { storage?: LockStorage }

export class TextLock {
  private queue: Promise<unknown> = Promise.resolve();
  private readonly env: TextEnv;
  private readonly fetchTimeoutMs: number;
  private readonly state: LockState;
  private nextOrder = 0;

  constructor(state: unknown, env: TextEnv, fetchTimeoutMs = TEXT_LOCK_FETCH_TIMEOUT_MS) {
    lockToLocalhost(env);
    this.env = env;
    this.fetchTimeoutMs = fetchTimeoutMs;
    this.state = (state ?? {}) as LockState;
  }

  /** Dauerhaft streng aufsteigende Nummer je Textzeile; die Warteschlange vergibt sie nacheinander. */
  private async allocateOrder(): Promise<number> {
    const storage = this.state.storage;
    if (storage) {
      const saved = await storage.get<number>('history_order');
      const order = Math.max(this.nextOrder, typeof saved === 'number' && Number.isFinite(saved) ? saved : 0) + 1;
      await storage.put('history_order', order);
      this.nextOrder = order;
      return order;
    }
    this.nextOrder += 1;
    return this.nextOrder;
  }

  /** Begrenzt jede Airtable-Anfrage auf das Zeitlimit; vorhandene Signale bleiben wirksam. */
  private boundedFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
    const timeout = AbortSignal.timeout(this.fetchTimeoutMs);
    const signal = init?.signal ? AbortSignal.any([init.signal, timeout]) : timeout;
    return globalThis.fetch(input, { ...init, signal });
  }

  async fetch(request: Request): Promise<Response> {
    let body: LockRequest;
    try {
      body = await request.json() as LockRequest;
    } catch {
      return badRequest();
    }
    if (!body || typeof body.viewer !== 'string' || typeof body.now !== 'string' || !body.req || typeof body.req !== 'object') {
      return badRequest();
    }
    const now = new Date(body.now);
    if (Number.isNaN(now.getTime())) return badRequest();
    const doFetch = this.boundedFetch.bind(this);
    const run = this.queue.then(async (): Promise<TextActionResult> => {
      const order = await this.allocateOrder();
      return runTextActionDirect(body.req, this.env, body.viewer, now, order, doFetch);
    }).catch((): TextActionResult => ({ ok: false, status: 502, code: 'lock_failed' }));
    this.queue = run.then(() => undefined, () => undefined);
    const result = await run;
    return Response.json(result);
  }
}
