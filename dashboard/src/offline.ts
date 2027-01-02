// Nur lokal (#1080): Mit DEV_NO_AUTH=true erreicht der Worker ausschließlich Adressen auf diesem Rechner, auch wenn echte
// Schlüssel eingetragen sind. Online ist DEV_NO_AUTH "false" (wrangler.jsonc); dann passiert hier nichts.
// Ersetzt das globale fetch, weil die Durable Objects es direkt aufrufen. Jeder Einstieg mit Aufrufen nach außen ruft
// lockToLocalhost zuerst auf: fetch und scheduled (index.ts) und die Konstruktoren der Durable Objects.

import { LOCAL_HOSTS } from './access.ts';

let locked: typeof fetch | undefined;

export function lockToLocalhost(env: object): void {
  if (!('DEV_NO_AUTH' in env) || env.DEV_NO_AUTH !== 'true' || (locked && globalThis.fetch === locked)) return;
  const original = globalThis.fetch;
  locked = async (input: RequestInfo | URL, init?: RequestInit) => {
    const { hostname } = new URL(input instanceof Request ? input.url : String(input));
    if (!LOCAL_HOSTS.has(hostname)) {
      // Nur der Hostname: Pfad und Abfrage können Schlüssel enthalten.
      console.error(JSON.stringify({ message: 'offline_blocked', host: hostname }));
      throw new Error('offline_blocked');
    }
    return original(input, { ...init, redirect: 'manual' }); // keine Weiterleitung nach außen
  };
  globalThis.fetch = locked;
}
