// Eingang für das Formular nach dem Kauf (/angaben, #180, ADR-0049). Reicht die Anfrage mit eigenem Secret an n8n weiter.
// Token und Angaben stehen nur im Inhalt der Anfrage, nie in der Adresse und nie im Log. Felder und Dateien prüft n8n
// (n8n/workflows/src/angaben-formular.ts), denn nur dort liegen die Fragen.
// Die Zieladresse steht mit Absicht hier und nicht in einer Einstellung.
const ZIEL = "https://n8n.activi.io/webhook/stepsales-angaben-eingang";
// Dateien zusammen höchstens 10 MB, dazu Platz für die Texte. n8n nimmt laut Doku höchstens 16 MB an.
const MAX_BYTES = 10.5 * 1024 * 1024;

const antwort = (code, daten) =>
  Response.json(daten, { status: code, headers: { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" } });

async function weitergeben(request, env) {
  if (request.method !== "POST") return antwort(405, { status: "ungueltig" });
  if (!env.ANGABEN_SECRET) return antwort(503, { status: "aus" });
  // shortcut: Grenze je IP-Adresse, trifft Kunden hinter derselben Adresse gemeinsam; feiner erst, wenn das vorkommt
  const { success } = await env.ANGABEN_LIMIT.limit({ key: request.headers.get("CF-Connecting-IP") ?? "" });
  if (!success) return antwort(429, { status: "zu_oft" });
  const typ = request.headers.get("Content-Type") ?? "";
  if (!typ.startsWith("multipart/form-data;")) return antwort(415, { status: "ungueltig" });
  const laenge = Number(request.headers.get("Content-Length"));
  if (!(laenge > 0)) return antwort(411, { status: "ungueltig" });
  if (laenge > MAX_BYTES) return antwort(413, { status: "zu_gross" });
  const inhalt = await request.arrayBuffer();
  if (inhalt.byteLength > MAX_BYTES) return antwort(413, { status: "zu_gross" });
  try {
    const res = await fetch(ZIEL, {
      method: "POST",
      headers: { "Content-Type": typ, "X-StepSales-Secret": env.ANGABEN_SECRET },
      body: inhalt,
      redirect: "manual",
      signal: AbortSignal.timeout(60_000),
    });
    // 400 ist die fachliche Ablehnung von „Anfrage prüfen“
    if (!res.ok && res.status !== 400) throw new Error(`HTTP ${res.status}`);
    const { status, fragen, stand, fehler } = await res.json();
    if (typeof status !== "string") throw new Error("Antwort ohne status");
    return antwort(200, { status, fragen, stand, fehler });
  } catch (e) {
    console.error("angaben: n8n nicht erreichbar oder Fehler:", e.name, /^HTTP \d+$/.test(e.message) ? e.message : "");
    return antwort(502, { status: "stoerung" });
  }
}

export default {
  fetch(request, env) {
    // Alles andere landet nur hier, wenn es keine Datei dazu gibt: dann liefert ASSETS die Seite 404.html.
    return new URL(request.url).pathname === "/angaben/api" ? weitergeben(request, env) : env.ASSETS.fetch(request);
  },
};
