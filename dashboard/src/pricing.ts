// Seite „Preise und Ablauf“ (#840): Pakete, Einkaufspreise, Abfrageliste und Einreichungen lesen; Preise nur nach
// Rückfrage, mit Protokoll im Fehler-Log zuerst und nie unter dem Einkaufspreis ändern. Die Änderung läuft je Zeile
// durch das Durable Object `PRICE_LOCK`, damit gleichzeitige Speicherungen sich auch über Worker-Instanzen nicht
// überholen. Die Geschäftswerte selbst stehen in Airtable; hier wird nichts erfunden.

import { TABLES, priceVersion, type Client } from './airtable.ts';
import { DEFAULT_TZ } from './summary.ts';
import { writer, type ControlEnv } from './control.ts';
import type { PricingExtra, PricingPage, Raw, Scope } from './types.ts';

export const PRICE_ID = /^rec[A-Za-z0-9]{14}$/;
export const PRICE_VERSION = /^[0-9a-f]{16}$/;
export const PRICE_MAX = 10_000_000;

export type PriceKind = 'package' | 'purchase';
export const PRICE_KINDS: Record<PriceKind, { table: string; field: string; label: string }> = {
  package: { table: TABLES.packages, field: 'Listenpreis netto', label: 'Paket' },
  purchase: { table: TABLES.purchasePrices, field: 'Einkaufspreis netto', label: 'Einkaufspreis' },
};

export interface PriceStub { fetch(input: string, init?: RequestInit): Promise<Response> }
export interface PriceLockNamespace { idFromName(name: string): unknown; get(id: unknown): PriceStub }
export interface PricingEnv extends ControlEnv { PRICE_LOCK?: PriceLockNamespace }

export interface PricingActionRequest {
  action: 'pricing_update';
  kind: PriceKind;
  id: string;
  value: number;
  base: string;
}

export type PricingActionResult =
  | { ok: true; changed: boolean; value?: number }
  | { ok: false; status: number; code: string };

export function parsePricingAction(body: unknown): PricingActionRequest | string {
  if (!body || typeof body !== 'object') return 'bad_body';
  const b = body as Record<string, unknown>;
  if (b.confirm !== true) return 'confirm_missing';
  if (b.action !== 'pricing_update') return 'bad_action';
  if (b.kind !== 'package' && b.kind !== 'purchase') return 'bad_kind';
  if (typeof b.id !== 'string' || !PRICE_ID.test(b.id)) return 'bad_id';
  if (typeof b.base !== 'string' || !b.base) return 'base_missing';
  if (!PRICE_VERSION.test(b.base)) return 'bad_base';
  if (typeof b.value !== 'number' || !Number.isFinite(b.value) || b.value < 0 || b.value > PRICE_MAX) return 'bad_value';
  return { action: 'pricing_update', kind: b.kind, id: b.id, value: b.value, base: b.base };
}

export function buildPricingPage(raw: Raw, extra: PricingExtra, now: Date, scope: Scope): PricingPage {
  const submissions = scope === 'all' ? extra.submissions : extra.submissions.filter((s) => s.test === (scope === 'test'));
  return {
    page: 'pricing',
    scope,
    generatedAt: now.toISOString(),
    dataAt: extra.fetchedAt,
    timezone: raw.config.timezone || DEFAULT_TZ,
    truncated: [...extra.truncated],
    packages: extra.packages,
    purchasePrices: extra.purchasePrices,
    questions: extra.questions,
    submissions,
    placeholderBlocked: extra.questions.some((q) => q.active && q.placeholder),
  };
}

export async function runPricingUpdate(
  req: PricingActionRequest, env: PricingEnv, viewer: string, now: Date,
): Promise<PricingActionResult> {
  if (!env.AIRTABLE_WRITE_TOKEN || !env.AIRTABLE_BASE_ID || !env.AIRTABLE_API_URL) return { ok: false, status: 503, code: 'not_configured' };
  if (!env.PRICE_LOCK) return { ok: false, status: 503, code: 'not_configured' };
  let response: Response;
  try {
    const id = env.PRICE_LOCK.idFromName(`${req.kind}:${req.id}`);
    response = await env.PRICE_LOCK.get(id).fetch('https://price-lock/run', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ req, viewer, now: now.toISOString() }),
    });
  } catch {
    return { ok: false, status: 502, code: 'lock_failed' };
  }
  if (!response.ok) return { ok: false, status: 502, code: 'lock_failed' };
  try {
    const result = await response.json() as PricingActionResult;
    if (!result || typeof result !== 'object' || typeof (result as { ok?: unknown }).ok !== 'boolean') return { ok: false, status: 502, code: 'lock_failed' };
    return result;
  } catch {
    return { ok: false, status: 502, code: 'lock_failed' };
  }
}

function numberValue(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

/** Nur im Durable Object (oder in Tests mit gleichwertiger Sperre) aufrufen. */
export async function runPricingUpdateDirect(
  req: PricingActionRequest, env: PricingEnv, viewer: string, now: Date, doFetch: typeof fetch = fetch,
): Promise<PricingActionResult> {
  const config = PRICE_KINDS[req.kind];
  const w = writer(env, doFetch);
  const at = now.toISOString();
  const protocol = (text: string, details: Record<string, unknown>) => ({
    Kurztext: text.slice(0, 250), Zeit: at, Stufe: 'info', Quelle: 'dashboard', Workflow: 'Voice Control (Dashboard)',
    Meldung: JSON.stringify({ wer: viewer, wann: at, ...details }), Erledigt: true, 'Erledigt von': 'Voice Control',
  });
  const readCurrent = async (): Promise<{ ok: true; fields: Record<string, unknown>; value: number | null } | { ok: false; result: PricingActionResult }> => {
    try {
      const rec = await w.get(config.table, req.id);
      const fields = (rec.fields ?? {}) as Record<string, unknown>;
      return { ok: true, fields, value: numberValue(fields[config.field]) };
    } catch (error) {
      const status = typeof (error as { status?: unknown })?.status === 'number' ? (error as { status: number }).status : 0;
      return { ok: false, result: { ok: false, status: status === 404 ? 404 : 502, code: status === 404 ? 'not_found' : 'read_failed' } };
    }
  };
  const first = await readCurrent();
  if (!first.ok) return first.result;
  if (priceVersion(first.value) !== req.base) return { ok: false, status: 409, code: 'conflict' };
  // Ein Verkaufspreis unter dem Einkaufspreis wird abgelehnt, bevor etwas protokolliert oder geändert wird.
  if (req.kind === 'package') {
    const cost = numberValue(first.fields['Einkauf netto']);
    if (cost !== null && req.value < cost) return { ok: false, status: 422, code: 'price_below_cost' };
  }
  if (first.value !== null && Math.abs(first.value - req.value) < 1e-9) return { ok: true, changed: false, value: first.value };
  try {
    await w.log(protocol(`Voice Control: Preis geändert · ${config.label} · ${req.id}`, {
      was: `${req.kind}:${req.id}`, feld: config.field, alt: first.value, neu: req.value,
    }));
  } catch {
    return { ok: false, status: 502, code: 'log_failed' };
  }
  const recheck = await readCurrent();
  if (!recheck.ok) {
    try { await w.log(protocol(`Voice Control: Preisänderung nicht ausgeführt · ${config.label} · ${req.id}`, {
      was: `${req.kind}:${req.id}`, feld: config.field, alt: first.value, neu: req.value, ausgefuehrt: false,
    })); } catch { /* bleibt Fehler */ }
    return { ok: false, status: 502, code: 'read_failed' };
  }
  if (priceVersion(recheck.value) !== req.base || recheck.value !== first.value) {
    try { await w.log(protocol(`Voice Control: Preisänderung nicht ausgeführt · ${config.label} · ${req.id}`, {
      was: `${req.kind}:${req.id}`, feld: config.field, alt: first.value, neu: req.value, ausgefuehrt: false,
    })); } catch { /* bleibt Fehler */ }
    return { ok: false, status: 409, code: 'conflict' };
  }
  try {
    await w.patch(config.table, req.id, { [config.field]: req.value });
  } catch {
    try { await w.log(protocol(`Voice Control: Preisänderung nicht ausgeführt · ${config.label} · ${req.id}`, {
      was: `${req.kind}:${req.id}`, feld: config.field, alt: first.value, neu: req.value, ausgefuehrt: false,
    })); } catch { /* bleibt Fehler */ }
    return { ok: false, status: 502, code: 'write_failed' };
  }
  return { ok: true, changed: true, value: req.value };
}

export type PricingClient = Client;
