// Durable Object `TEXT_LOCK` (#839): eine Instanz je Textzeile führt Textaktionen nacheinander aus.
// Cloudflare leitet alle Anfragen mit derselben ID an dieselbe Instanz, auch aus verschiedenen Worker-Instanzen.
// Die Warteschlange im Objekt serialisiert die Aktionen; scheitert eine, läuft die nächste weiter.

import { runTextActionDirect, type TextActionRequest, type TextActionResult, type TextEnv } from './texts.ts';

interface LockRequest {
  req: TextActionRequest;
  viewer: string;
  now: string;
}

export class TextLock {
  private queue: Promise<unknown> = Promise.resolve();
  private readonly env: TextEnv;

  constructor(_state: unknown, env: TextEnv) {
    this.env = env;
  }

  fetch(request: Request): Promise<Response> {
    const run = this.queue.then(async (): Promise<TextActionResult> => {
      let body: LockRequest;
      try {
        body = await request.json() as LockRequest;
      } catch {
        return { ok: false, status: 400, code: 'bad_lock_request' };
      }
      if (!body || typeof body.viewer !== 'string' || typeof body.now !== 'string' || !body.req || typeof body.req !== 'object') {
        return { ok: false, status: 400, code: 'bad_lock_request' };
      }
      const now = new Date(body.now);
      if (Number.isNaN(now.getTime())) return { ok: false, status: 400, code: 'bad_lock_request' };
      return runTextActionDirect(body.req, this.env, body.viewer, now, globalThis.fetch);
    }).catch((): TextActionResult => ({ ok: false, status: 502, code: 'lock_failed' }));
    this.queue = run.then(() => undefined, () => undefined);
    return run.then((result) => Response.json(result));
  }
}
