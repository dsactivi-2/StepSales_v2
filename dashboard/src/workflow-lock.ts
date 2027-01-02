// Durable Object `WORKFLOW_LOCK` (#842): eine Instanz je n8n-Workflow führt dessen Aktionen nacheinander aus und merkt sich
// dauerhaft, welcher Lauf schon wiederholt wurde. So lösen Doppelklick und zwei Personen keinen zweiten Lauf aus.
// Eigene Instanzen je LiveKit-Agent führen auf dieselbe Weise das Zurücksetzen aus (#843, ADR-0047).

import { RELEASED_WORKFLOWS, runWorkflowActionDirect, type LockStorage, type ReleasedWorkflow, type WorkflowEnv, type WorkflowRequest } from './workflows.ts';
import { fail, type ControlResult } from './control.ts';
import { lockToLocalhost } from './offline.ts';
import { runAgentRollbackDirect, type AgentRollbackRequest } from './agent-rollback.ts';

export class WorkflowLock {
  private queue: Promise<unknown> = Promise.resolve();
  private readonly storage: LockStorage;
  private readonly env: WorkflowEnv;
  private readonly list: readonly ReleasedWorkflow[];

  constructor(state: { storage: LockStorage }, env: WorkflowEnv, list: readonly ReleasedWorkflow[] = RELEASED_WORKFLOWS) {
    lockToLocalhost(env);
    this.storage = state.storage;
    this.env = env;
    // Cloudflare übergibt nur state und env; eine andere Liste gibt es nur im Test.
    this.list = list;
  }

  async fetch(request: Request): Promise<Response> {
    const { req, viewer, now } = await request.json() as { req: WorkflowRequest | AgentRollbackRequest; viewer: string; now: string };
    const doFetch: typeof fetch = (input, init) => globalThis.fetch(input, init);
    const run = this.queue.then(() => (req.action === 'agent_rollback'
      ? runAgentRollbackDirect(req, this.env, viewer, new Date(now), this.storage, doFetch)
      : runWorkflowActionDirect(req, this.env, viewer, new Date(now), this.storage, doFetch, this.list)))
      .catch((): ControlResult => fail(502, 'change_unclear'));
    this.queue = run;
    return Response.json(await run);
  }
}
