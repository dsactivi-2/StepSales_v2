// Durable Object `PRICE_LOCK` (#840): eine gemeinsame Instanz führt Preisänderungen nacheinander aus.
// Die Instanz `campaigns` reiht genauso das Anlegen und Bearbeiten von Kampagnen ein (#831).
// Der Anfrage-Rumpf wird vor der Warteschlange gelesen; Airtable-Aufrufe sind auf 10 Sekunden begrenzt.

import { runCampaignActionDirect, type CampaignRequest } from './campaign-edit.ts';
import type { ControlResult } from './control.ts';
import { runPricingUpdateDirect, type PricingActionRequest, type PricingActionResult, type PricingEnv } from './pricing.ts';

export const PRICE_LOCK_FETCH_TIMEOUT_MS = 10_000;
type LockResult = PricingActionResult | ControlResult;
interface LockRequest { req: PricingActionRequest | CampaignRequest; viewer: string; now: string }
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
    const run = this.queue.then((): Promise<LockResult> => (body.req.action === 'campaign_create' || body.req.action === 'campaign_update'
      ? runCampaignActionDirect(body.req, this.env, body.viewer, now, doFetch)
      : runPricingUpdateDirect(body.req, this.env, body.viewer, now, doFetch)))
      .catch((): LockResult => ({ ok: false, status: 502, code: 'lock_failed' }));
    this.queue = run.then(() => undefined, () => undefined);
    const result = await run;
    return Response.json(result, { status: result.ok ? 200 : result.status });
  }
}
