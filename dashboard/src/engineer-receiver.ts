// Empfänger der Webhook-Aufträge (#844, ADR-0048): eigener kleiner Worker (wrangler.engineer.jsonc) ohne Speicher.
// Er prüft die Signatur aus #836 und startet auf GitHub genau einen Workflow, nur mit der Auftragskennung. System, Zeit
// und Link gehen nicht weiter, weil Läufe in diesem Repo öffentlich sind. Getrennt vom Dashboard, damit der
// GitHub-Token nie neben den Schlüsseln von Voice Control liegt.
//
// GitHub-Doku, geprüft 2026-12-29: POST /repos/{owner}/{repo}/actions/workflows/{workflow_id}/dispatches mit `ref` und
// `inputs` (docs.github.com/en/rest/actions/workflows), Recht des fine-grained Tokens: Repository „Actions: write“
// (docs.github.com/en/rest/authentication/permissions-required-for-fine-grained-personal-access-tokens).

import { ORDER_ID } from './engineer.ts';
import { ENGINEER_WEBHOOK_SIGNATURE_HEADER, verifyWebhookSignature } from './webhooks.ts';

// Nicht exportieren: workerd startet ein Hauptmodul nur, wenn es bloß Handler, Funktionen und Klassen exportiert.
const DISPATCH_URL = 'https://api.github.com/repos/dsactivi-2/StepSales_v2/actions/workflows/ingenieur-diagnose.yml/dispatches';
const MAX_BODY = 4_000;

/** Liest höchstens MAX_BODY Bytes; null = zu groß. Vor der Signaturprüfung darf niemand den Speicher füllen. */
async function readBody(request: Request): Promise<string | null> {
  const reader = request.body?.getReader();
  const decoder = new TextDecoder();
  let size = 0;
  let text = '';
  for (let part = await reader?.read(); part && !part.done; part = await reader?.read()) {
    size += part.value.byteLength;
    if (size > MAX_BODY) return null;
    text += decoder.decode(part.value, { stream: true });
  }
  return text + decoder.decode();
}

export interface ReceiverEnv { ENGINEER_WEBHOOK_SECRET?: string; GITHUB_DISPATCH_TOKEN?: string }

export async function handleReceiver(request: Request, env: ReceiverEnv, doFetch: typeof fetch = fetch, now: Date = new Date()): Promise<Response> {
  const answer = (status: number, code: string): Response => {
    console[status < 300 ? 'log' : 'error'](JSON.stringify({ message: 'engineer_receiver', status, code }));
    return Response.json({ ok: status < 300, code }, { status });
  };
  const secret = (env.ENGINEER_WEBHOOK_SECRET ?? '').trim();
  const token = (env.GITHUB_DISPATCH_TOKEN ?? '').trim();
  if (secret.length < 16 || !token) return answer(503, 'not_configured');
  if (request.method !== 'POST') return answer(405, 'method');
  const raw = await readBody(request);
  if (raw === null) return answer(413, 'too_large');
  const signed = await verifyWebhookSignature(secret, raw, request.headers.get(ENGINEER_WEBHOOK_SIGNATURE_HEADER), Math.floor(now.getTime() / 1000));
  if (!signed.ok) return answer(401, 'signature');
  let order: { id?: unknown; kind?: unknown } | null;
  try {
    order = JSON.parse(raw);
  } catch {
    return answer(400, 'bad_body');
  }
  // Entwarnungen brauchen keine Diagnose; 2xx, damit der Wächter sie nicht wiederholt.
  if (order?.kind === 'recovery') return answer(202, 'recovery');
  if (order?.kind !== 'fault' || typeof order.id !== 'string' || !ORDER_ID.test(order.id)) return answer(400, 'bad_order');
  try {
    const response = await doFetch(DISPATCH_URL, {
      method: 'POST',
      redirect: 'manual', // nie folgen: Der Token bleibt bei GitHub, 3xx gilt als Fehler
      headers: {
        Accept: 'application/vnd.github+json', Authorization: `Bearer ${token}`, 'Content-Type': 'application/json',
        'User-Agent': 'stepsales-engineer-receiver', 'X-GitHub-Api-Version': '2022-11-28',
      },
      body: JSON.stringify({ ref: 'main', inputs: { auftrag: order.id } }),
      signal: AbortSignal.timeout(6000), // kürzer als die 8 Sekunden des Wächters
    });
    // Ein doppelter Start nach Zeitüberschreitung kostet nichts: Die Buchung in Voice Control gelingt nur einmal.
    return response.ok ? answer(202, 'started') : answer(502, `github_${response.status}`);
  } catch {
    return answer(502, 'github_unreachable');
  }
}

export default { fetch: (request: Request, env: ReceiverEnv): Promise<Response> => handleReceiver(request, env) };
