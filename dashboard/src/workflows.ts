// n8n-Workflows schalten und fehlgeschlagene Läufe wiederholen (#842). Was geht, steht nur in RELEASED_WORKFLOWS.
// Gelesen wird mit N8N_API_KEY (nur lesend), geschrieben mit dem eigenen N8N_WRITE_API_KEY. Jede Aktion läuft durch das
// Durable Object WORKFLOW_LOCK (eine Instanz je Workflow): Ein Lauf wird höchstens einmal wiederholt.
//
// n8n-API (gelesen am 2026-12-29): POST /workflows/{id}/activate und /deactivate, POST /executions/{id}/retry. Seit n8n
// 2026-07 heißen die ersten beiden publish/unpublish; die alten Adressen gelten weiter und passen auch zu älteren Ständen.
// „Starten“ gibt es nicht: Die öffentliche Doku kennt dafür keine Adresse.

import { fail, writer, WriteError, type ControlEnv, type ControlResult } from './control.ts';
import { getJson, getPages, loadN8nWorkflowList, N8N_KEY_HEADER, type Live, type LiveEnv, type N8nWorkflowVersion } from './live.ts';

export interface ReleasedWorkflow {
  id: string;
  /** Genauer Name in n8n; nach einer Umbenennung gilt die Freigabe nicht mehr. */
  name: string;
  switchable?: boolean;
  /**
   * Nur, wenn ein zweiter Lauf ab dem Fehler keinen Anruf, keine Mail und keine Rechnung doppelt auslöst und davor keine Prüfung
   * steht, die inzwischen anders ausgehen kann (DNC, dial_enabled, „schon erledigt“): n8n prüft sie nicht noch einmal.
   */
  retryable?: boolean;
}

/** Bewusst leer: Welche Workflows freigegeben sind, entscheidet der Owner (#842, offen). */
export const RELEASED_WORKFLOWS: readonly ReleasedWorkflow[] = [];

/** Immer nur Anzeige, auch wenn sie in der Liste stünden: Fehler-Stopp, Zahlung, Löschfrist Leads (IDs: n8n/workflows/README.md). */
export const LOCKED_IDS: readonly string[] = ['uXKc4PcGND3EImxI', 'w3giwJuK4l2xNV4D', 'uacEgAhxJw4RBGwt'];
export const LOCKED_NAMES: readonly string[] = ['fehler-stopp', 'zahlung', 'löschfrist leads'];
const isLocked = (id: string, name: string): boolean =>
  LOCKED_IDS.includes(id) || LOCKED_NAMES.includes(name.normalize('NFC').toLowerCase().replace(/^stepsales\s*[–—-]\s*/, '').trim());

export type WorkflowRequest =
  /** `seen`: Stand, den die Person beim Klick sah; passt er nicht mehr, gilt 409 conflict. */
  | { action: 'workflow_toggle'; id: string; value: boolean; seen: { active: boolean; version: string } }
  | { action: 'workflow_retry'; id: string; run: string };

export interface WorkflowLockNamespace {
  idFromName(name: string): unknown;
  get(id: unknown): { fetch(input: string, init?: RequestInit): Promise<Response> };
}
/** Dauerhafter Speicher des Durable Object. */
export interface LockStorage {
  get(key: string): Promise<unknown>;
  put(key: string, value: unknown): Promise<void>;
  delete(key: string): Promise<unknown>;
}
export interface WorkflowEnv extends ControlEnv, LiveEnv {
  N8N_WRITE_API_KEY?: string;
  WORKFLOW_LOCK?: WorkflowLockNamespace;
}

const RUN_MAX_AGE_MS = 24 * 3600_000;
const SWITCH_TIMEOUT_MS = 10_000;
/** n8n antwortet auf retry erst, wenn der neue Lauf fertig ist. */
const RETRY_TIMEOUT_MS = 25_000;
/** Mit diesen Antworten hat n8n sicher nichts ausgeführt; alles andere (Zeitüberschreitung, 5xx, Weiterleitung) ist unklar. */
const REJECTED = new Set([400, 401, 403, 404, 409, 415, 422, 429]);

export function parseWorkflowAction(body: unknown): WorkflowRequest | string {
  if (!body || typeof body !== 'object') return 'bad_body';
  const b = body as Record<string, unknown>;
  if (b.confirm !== true) return 'confirm_missing';
  if (typeof b.id !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(b.id)) return 'bad_id';
  if (b.action === 'workflow_retry') {
    return typeof b.run === 'string' && /^[1-9]\d{0,18}$/.test(b.run) ? { action: b.action, id: b.id, run: b.run } : 'bad_run';
  }
  if (b.action !== 'workflow_toggle') return 'bad_action';
  if (typeof b.value !== 'boolean') return 'bad_value';
  const seen = b.seen as { active?: unknown; version?: unknown } | null | undefined;
  if (!seen || typeof seen.active !== 'boolean' || typeof seen.version !== 'string') return 'bad_seen';
  return { action: b.action, id: b.id, value: b.value, seen: { active: seen.active, version: seen.version } };
}

/** Freigabe und Einrichtung prüfen, bevor irgendetwas gelesen oder geschrieben wird. */
function released(req: WorkflowRequest, env: WorkflowEnv, list: readonly ReleasedWorkflow[]): ReleasedWorkflow | ControlResult {
  const entry = list.find((w) => w.id === req.id);
  if (isLocked(req.id, entry?.name ?? '')) return fail(403, 'workflow_locked');
  if (!entry || !(req.action === 'workflow_retry' ? entry.retryable : entry.switchable)) return fail(403, 'workflow_not_allowed');
  return configured(env) ? entry : fail(503, 'not_configured');
}

const configured = (env: WorkflowEnv): boolean => !!(env.N8N_API_URL && env.N8N_API_KEY && env.N8N_WRITE_API_KEY && env.N8N_NAME_PREFIX
  && env.AIRTABLE_WRITE_TOKEN && env.AIRTABLE_BASE_ID && env.AIRTABLE_API_URL && env.WORKFLOW_LOCK);

/** Ergänzt die Live-Antwort um das, was die Karte anbieten darf. Ohne Freigabe steht überall false. */
export function withWorkflowControls(live: Live, env: WorkflowEnv, list: readonly ReleasedWorkflow[] = RELEASED_WORKFLOWS) {
  if (!live.n8n.data) return live;
  const workflows = live.n8n.data.workflows.map((w) => {
    const entry = isLocked(w.id, w.name) ? undefined : list.find((one) => one.id === w.id && one.name === w.name);
    return { ...w, switchable: !!entry?.switchable, retryable: !!entry?.retryable };
  });
  const control = { released: workflows.filter((w) => w.switchable || w.retryable).length, writable: configured(env) };
  return { ...live, n8n: { ...live.n8n, data: { ...live.n8n.data, workflows, control } } };
}

export async function runWorkflowAction(
  req: WorkflowRequest, env: WorkflowEnv, viewer: string, now: Date, list: readonly ReleasedWorkflow[] = RELEASED_WORKFLOWS,
): Promise<ControlResult> {
  const entry = released(req, env, list);
  if ('ok' in entry) return entry;
  try {
    const lock = env.WORKFLOW_LOCK as WorkflowLockNamespace;
    const response = await lock.get(lock.idFromName(req.id)).fetch('https://workflow-lock/run', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ req, viewer, now: now.toISOString() }),
    });
    const result = await response.json() as ControlResult | null;
    if (typeof result?.ok === 'boolean') return result;
  } catch {
    // Das Objekt kann mitten in der Aktion abgebrochen sein.
  }
  return fail(502, 'change_unclear');
}

const baseOf = (env: WorkflowEnv): string => `${(env.N8N_API_URL ?? '').replace(/\/+$/, '')}/api/v1`;

/** POST mit dem Schreib-Schlüssel. done: n8n hat bestätigt; sonst ein Code, wenn n8n sicher abgelehnt hat; sonst unclear. */
async function n8nPost(env: WorkflowEnv, doFetch: typeof fetch, path: string, body: unknown, timeoutMs: number): Promise<'done' | 'unclear' | { rejected: string }> {
  try {
    const response = await doFetch(`${baseOf(env)}/${path}`, {
      method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(timeoutMs),
      headers: { Accept: 'application/json', 'Content-Type': 'application/json', [N8N_KEY_HEADER]: env.N8N_WRITE_API_KEY ?? '' },
      body: JSON.stringify(body),
    });
    if (REJECTED.has(response.status)) {
      return { rejected: response.status === 401 || response.status === 403 ? 'n8n_auth' : response.status === 429 ? 'n8n_rate_limit' : 'n8n_rejected' };
    }
    if (!response.ok) return 'unclear';
    const answer = await response.json();
    return answer && typeof answer === 'object' ? 'done' : 'unclear';
  } catch {
    return 'unclear';
  }
}

const startOf = (run: any): number => Date.parse(run.startedAt ?? run.stoppedAt);

/** Läufe dieses Workflows, neueste zuerst, bis zum gesuchten Lauf, dazu die gerade laufenden (die n8n sonst weglässt). */
async function readRuns(env: WorkflowEnv, doFetch: typeof fetch, id: string, run: string): Promise<any[]> {
  const headers = { [N8N_KEY_HEADER]: env.N8N_API_KEY ?? '' };
  const first = `${baseOf(env)}/executions?limit=250&includeData=false&workflowId=${encodeURIComponent(id)}`;
  const [past, running] = await Promise.all([
    getPages(doFetch, first, headers, (body, rows) =>
      (body.nextCursor && !rows.some((e) => String(e.id) === run) ? `${first}&cursor=${encodeURIComponent(body.nextCursor)}` : null)),
    getJson(doFetch, `${first}&status=running`, headers),
  ]);
  if (!Array.isArray(running?.data)) throw new Error('runs');
  return [...running.data, ...past.rows];
}

/** Nur im Durable Object (oder in Tests mit gleichwertiger Sperre) aufrufen. */
export async function runWorkflowActionDirect(
  req: WorkflowRequest, env: WorkflowEnv, viewer: string, now: Date, storage: LockStorage, doFetch: typeof fetch, list: readonly ReleasedWorkflow[] = RELEASED_WORKFLOWS,
): Promise<ControlResult> {
  const entry = released(req, env, list);
  if ('ok' in entry) return entry;
  const readWorkflow = async (): Promise<N8nWorkflowVersion | undefined> => (await loadN8nWorkflowList(env, doFetch)).find((w) => w.id === req.id);
  const markKey = req.action === 'workflow_retry' ? `retry:${req.run}` : '';
  const wasRetried = (runs: any[], run: string): boolean => runs.some((e) => String(e.retryOf ?? '') === run);

  let live: N8nWorkflowVersion | undefined;
  try {
    live = await readWorkflow();
    // loadN8nWorkflowList liefert nur Workflows mit N8N_NAME_PREFIX, die nicht archiviert sind.
    if (!live) return fail(403, 'workflow_not_allowed');
    if (isLocked(live.id, live.name)) return fail(403, 'workflow_locked');
    if (live.name !== entry.name) return fail(409, 'workflow_renamed');
    if (req.action === 'workflow_toggle') {
      if (live.active !== req.seen.active || live.version !== req.seen.version) return fail(409, 'conflict');
      if (live.active === req.value) return { ok: true, changed: false, action: req.action, old: live.active, new: req.value, logged: false };
    } else {
      if (await storage.get(markKey)) return fail(409, 'already_retried');
      const runs = await readRuns(env, doFetch, req.id, req.run);
      const run = runs.find((e) => String(e.id) === req.run && String(e.workflowId) === req.id);
      if (run?.retrySuccessId || wasRetried(runs, req.run)) return fail(409, 'already_retried');
      const age = run ? now.getTime() - startOf(run) : NaN;
      // Nur der ursprüngliche Lauf: Die Wiederholung einer Wiederholung wäre derselbe Vorgang zum dritten Mal.
      // Nicht 'crashed': Nach einem Absturz beginnt n8n wieder beim Trigger, nicht beim gescheiterten Schritt.
      const fits = run && run.status === 'error' && run.mode !== 'manual' && run.mode !== 'retry' && !run.retryOf && age <= RUN_MAX_AGE_MS;
      if (!fits) return fail(409, 'run_not_retryable');
      // Ein späterer Lauf kann denselben Datensatz schon erledigt haben; die Wiederholung nähme die alten Daten.
      if (runs.some((e) => String(e.id) !== req.run && !(startOf(e) < startOf(run)))) return fail(409, 'newer_run');
    }
  } catch {
    return fail(502, 'n8n_read_failed');
  }

  const old = req.action === 'workflow_toggle' ? live.active : req.run;
  const wanted = req.action === 'workflow_toggle' ? req.value : 'wiederholt';
  const change = req.action === 'workflow_toggle' ? `n8n „${live.name}“ aktiv ${old} → ${wanted}` : `n8n „${live.name}“ Lauf ${req.run} wiederholen`;
  const stamp = now.toISOString();
  const w = writer(env, doFetch);
  const log = (prefix = '', extra: Record<string, unknown> = {}): Promise<void> => w.log({
    Kurztext: `Voice Control: ${prefix}${change}`.slice(0, 250),
    Zeit: stamp,
    Stufe: 'info',
    Workflow: 'Voice Control (Dashboard)',
    Meldung: JSON.stringify({ wer: viewer, wann: stamp, was: `n8n:${req.id}`, alt: old, neu: wanted, ...extra }),
    Erledigt: true,
    'Erledigt von': 'Voice Control',
  });
  /** Der erste Eintrag nennt eine Änderung, die nicht (sicher) steht: ein zweiter stellt das richtig. */
  const notDone = async (status: number, code: string): Promise<ControlResult> => {
    const unclear = code === 'change_unclear';
    try {
      await log(unclear ? 'Ausführung unklar: ' : 'nicht ausgeführt: ', { ausgefuehrt: unclear ? null : false, grund: code });
    } catch {
      if (!unclear) return fail(502, 'not_changed_log_stale');
    }
    return fail(status, code);
  };

  // Erst protokollieren, dann ändern. Ohne Eintrag wird nichts geändert.
  try {
    await log();
  } catch (error) {
    // Zeitüberschreitung: Der Eintrag kann trotzdem angekommen sein.
    if (error instanceof WriteError && error.status === 0) await notDone(502, 'log_failed_not_changed');
    return fail(502, 'log_failed_not_changed');
  }
  const done: ControlResult = { ok: true, changed: true, action: req.action, old, new: wanted, logged: true };

  if (req.action === 'workflow_toggle') {
    // versionId: genau die Fassung einschalten, die eben gelesen wurde, nicht eine inzwischen gespeicherte. Es ist der neueste
    // gespeicherte Stand, nicht unbedingt der zuletzt aktive; das sagt die Rückfrage.
    const answer = await n8nPost(env, doFetch, `workflows/${req.id}/${req.value ? 'activate' : 'deactivate'}`,
      req.value && live.version ? { versionId: live.version } : {}, SWITCH_TIMEOUT_MS);
    if (typeof answer === 'object') return notDone(502, answer.rejected);
    // Nachlesen, auch nach einer Bestätigung: Gemeldet wird nur ein Stand, der wirklich da ist.
    const after = await readWorkflow().catch(() => undefined);
    return after?.active === req.value ? done : notDone(502, 'change_unclear');
  }

  // Der Vermerk steht vor dem Aufruf und bleibt bei unklarem Ausgang: lieber keine Wiederholung als zwei.
  try {
    await storage.put(markKey, stamp);
  } catch {
    return notDone(502, 'lock_failed');
  }
  const answer = await n8nPost(env, doFetch, `executions/${req.run}/retry`, {}, RETRY_TIMEOUT_MS);
  if (answer === 'done') return done;
  if (typeof answer === 'object') {
    await storage.delete(markKey).catch(() => undefined); // n8n hat sicher nichts gestartet
    return notDone(502, answer.rejected);
  }
  const started = await readRuns(env, doFetch, req.id, req.run).then((runs) => wasRetried(runs, req.run), () => false);
  return started ? done : notDone(502, 'change_unclear');
}
