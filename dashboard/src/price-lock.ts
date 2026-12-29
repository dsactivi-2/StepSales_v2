// Durable Object `PRICE_LOCK` (#840): eine gemeinsame Instanz führt Preisänderungen nacheinander aus.
// Die Instanz `leads` tut dasselbe für Leads (#832); so braucht sie keine neue Klasse und keine Migration.
// Der Anfrage-Rumpf wird vor der Warteschlange gelesen; Airtable-Aufrufe sind auf 10 Sekunden begrenzt.

import { runLeadActionDirect, type LeadAction, type LeadResult } from './lead-edit.ts';
import { runPricingUpdateDirect, type PricingActionRequest, type PricingActionResult, type PricingEnv } from './pricing.ts';

export const PRICE_LOCK_FETCH_TIMEOUT_MS = 10_000;
interface LockRequest { req: PricingActionRequest | LeadAction; viewer: string; now: string }
const badRequest = (): Response => Response.json({ ok: false, status: 400, code: 'bad_lock_request' }, { status: 400 });

export class PriceLock {
  private queue: Promise<unknown> = Promise.resolve();
  private readonly env: PricingEnv;
  private readonly fetchTimeoutMs: number;

  constructor(_state: unknown, env: PricingEnv, fetchTimeoutMs = PRICE_LOCK_FETCH_TIMEOUT_MS) {
    this.env = env;
    this.fetchTimeoutMs = fetchTimeoutMs;
  }

  private boundedFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
    const timeout = AbortSignal.timeout(this.fetchTimeoutMs);
    const signal = init?.signal ? AbortSignal.any([init.signal, timeout]) : timeout;
    return globalThis.fetch(input, { ...init, signal });
  }

  async fetch(request: Request): Promise<Response> {
    let body: LockRequest;
    try { body = await request.json() as LockRequest; } catch { return badRequest(); }
    if (!body || typeof body.viewer !== 'string' || typeof body.now !== 'string' || !body.req || typeof body.req !== 'object') return badRequest();
    const now = new Date(body.now);
    if (Number.isNaN(now.getTime())) return badRequest();
    const doFetch = this.boundedFetch.bind(this);
    const leads = new URL(request.url).pathname === '/leads';
    const run = this.queue.then((): Promise<PricingActionResult | LeadResult> => (leads
      ? runLeadActionDirect(body.req as LeadAction, this.env, body.viewer, now, doFetch)
      : runPricingUpdateDirect(body.req as PricingActionRequest, this.env, body.viewer, now, doFetch)))
      .catch((): PricingActionResult => ({ ok: false, status: 502, code: leads ? 'change_unclear' : 'lock_failed' }));
    this.queue = run.then(() => undefined, () => undefined);
    const result = await run;
    return Response.json(result, { status: result.ok ? 200 : result.status });
  }
}
