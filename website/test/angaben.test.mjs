// Formular nach dem Kauf (#180, ADR-0049): Eingang in worker.js, Seite und Kopfzeilen. Kein Netz, fetch ist ersetzt.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, test } from "node:test";
import worker from "../worker.js";

const read = (f) => readFileSync(new URL(f, import.meta.url), "utf8");
const TOKEN = "a".repeat(32);
const echt = { fetch: globalThis.fetch, error: console.error };
let rufe;
let log;
let n8n;

beforeEach(() => {
  rufe = [];
  log = [];
  n8n = () => Response.json({ status: "offen", fragen: [], stand: "[]", intern: "geheim" });
  globalThis.fetch = async (url, init) => {
    rufe.push({ url, init });
    return n8n();
  };
  console.error = (...a) => log.push(a.join(" "));
});
afterEach(() => {
  globalThis.fetch = echt.fetch;
  console.error = echt.error;
});

const env = (mehr = {}) => ({
  ANGABEN_SECRET: "test-secret",
  ANGABEN_LIMIT: { limit: async () => ({ success: true }) },
  ASSETS: { fetch: async () => new Response("asset") },
  ...mehr,
});

async function anfrage({ method = "POST", kopf = {} } = {}) {
  if (method !== "POST") return new Request("https://stepsales.net/angaben/api", { method });
  const daten = new FormData();
  daten.append("aktion", "oeffnen");
  daten.append("token", TOKEN);
  const roh = new Response(daten);
  const body = await roh.arrayBuffer();
  const headers = { "Content-Type": roh.headers.get("Content-Type"), "Content-Length": String(body.byteLength), Cookie: "x=1", ...kopf };
  return new Request("https://stepsales.net/angaben/api", { method, body, headers });
}
const ruf = async (optionen, e = env()) => {
  const res = await worker.fetch(await anfrage(optionen), e);
  return [res.status, await res.json(), res];
};

test("gibt die Anfrage mit Secret an die feste Adresse weiter und nur bekannte Felder zurück", async () => {
  const [code, daten, res] = await ruf();
  assert.equal(code, 200);
  assert.deepEqual(daten, { status: "offen", fragen: [], stand: "[]" });
  assert.equal(res.headers.get("Cache-Control"), "no-store");
  assert.equal(rufe.length, 1);
  assert.equal(rufe[0].url, "https://n8n.activi.io/webhook/stepsales-angaben-eingang");
  assert.deepEqual(Object.keys(rufe[0].init.headers), ["Content-Type", "X-StepSales-Secret"]);
  assert.equal(rufe[0].init.headers["X-StepSales-Secret"], "test-secret");
  assert.equal(rufe[0].init.redirect, "manual");
  assert.ok(Buffer.from(rufe[0].init.body).includes(TOKEN));
});

test("ohne Secret ist das Formular aus und n8n wird nicht gerufen", async () => {
  const [code, daten] = await ruf({}, env({ ANGABEN_SECRET: undefined }));
  assert.deepEqual([code, daten, rufe.length], [503, { status: "aus" }, 0]);
});

test("falsche, zu große und zu häufige Anfragen erreichen n8n nicht", async () => {
  assert.equal((await ruf({ method: "GET" }))[0], 405);
  assert.equal((await ruf({ kopf: { "Content-Type": "application/json" } }))[0], 415);
  assert.equal((await ruf({ kopf: { "Content-Length": "" } }))[0], 411);
  assert.deepEqual((await ruf({ kopf: { "Content-Length": "11010049" } })).slice(0, 2), [413, { status: "zu_gross" }]);
  const voll = env({ ANGABEN_LIMIT: { limit: async () => ({ success: false }) } });
  assert.deepEqual((await ruf({}, voll)).slice(0, 2), [429, { status: "zu_oft" }]);
  assert.equal(rufe.length, 0);
});

test("die Größe zählt auch, wenn Content-Length zu klein angegeben ist", async () => {
  const gross = new Request("https://stepsales.net/angaben/api", {
    method: "POST",
    body: new Uint8Array(11_010_049),
    headers: { "Content-Type": "multipart/form-data; boundary=x", "Content-Length": "10" },
  });
  const res = await worker.fetch(gross, env());
  assert.deepEqual([res.status, rufe.length], [413, 0]);
});

test("Fehler von n8n werden zu „stoerung“, ohne Inhalt und Token im Log", async () => {
  const faelle = [
    () => new Response(`Fehler ${TOKEN}`, { status: 500 }),
    () => new Response(null, { status: 302, headers: { Location: "https://example.com" } }),
    () => new Response(`kein JSON ${TOKEN}`),
    () => Response.json({}),
    () => { throw new TypeError(`Netz ${TOKEN}`); },
  ];
  for (const fall of faelle) {
    n8n = fall;
    assert.deepEqual((await ruf()).slice(0, 2), [502, { status: "stoerung" }]);
  }
  assert.equal(log.length, faelle.length);
  assert.doesNotMatch(log.join("\n"), /aaaa|test-secret/);
  n8n = () => Response.json({ status: "ungueltig" }, { status: 400 });
  assert.deepEqual((await ruf()).slice(0, 2), [200, { status: "ungueltig" }]);
});

test("alle anderen Adressen liefert ASSETS", async () => {
  const res = await worker.fetch(new Request("https://stepsales.net/gibt-es-nicht"), env());
  assert.equal(await res.text(), "asset");
});

test("angaben.js: Text für jeden Status, kein HTML aus Daten, Token nie in der Adresse", () => {
  const js = read("../public/angaben.js");
  const n8nCode = read("../../n8n/workflows/src/angaben-formular.ts");
  const texte = js.slice(js.indexOf("const TEXTE"), js.indexOf("\n};"));
  const alle = [
    ...[...n8nCode.matchAll(/say\('(\w+)'/g)].map((m) => m[1]),
    ...[...n8nCode.matchAll(/\{"status":"(\w+)"\}/g)].map((m) => m[1]),
    ...[...read("../worker.js").matchAll(/status: "(\w+)"/g)].map((m) => m[1]),
  ];
  assert.ok(alle.length > 10);
  for (const s of new Set(alle)) if (!["offen", "fehler"].includes(s)) assert.match(texte, new RegExp(`\\n  ${s}: \\[`), s);
  assert.doesNotMatch(js, /innerHTML|outerHTML|insertAdjacentHTML|document\.write|localStorage|sessionStorage|console\./);
  assert.deepEqual([...js.matchAll(/fetch\(([^,]+),/g)].map((m) => m[1]), ['"/angaben/api"']);
});

test("ohne JavaScript steht nur der Hinweis da, nicht „wird geladen“", () => {
  const html = read("../public/angaben.html");
  assert.match(html, /<noscript>.*JavaScript eingeschaltet/);
  assert.doesNotMatch(html, /wird geladen/);
  assert.match(read("../public/angaben.js"), /wird geladen/);
});

test("styles.css: Der rote Rahmen am fehlerhaften Feld gewinnt gegen den grauen", () => {
  const regeln = [...read("../public/styles.css").matchAll(/^(\.feld [^{]+)\{([^}]*)\}/gm)].map(([, wer, was]) => [wer.split(",").map((s) => s.trim()), was]);
  const grau = regeln.findIndex(([, was]) => was.includes("border: 1px solid #76809a"));
  const rot = regeln.findIndex(([, was]) => was.includes("border-color: #b3261e"));
  // Bei gleichem Gewicht gewinnt Rot, weil es später steht. Gewicht: Klassen und Attribute, dann Elemente.
  assert.ok(grau >= 0 && rot > grau);
  const gewicht = (s) => s.match(/[.[]/g).length * 100 + (/ [a-z]/.test(s) ? 1 : 0);
  for (const g of regeln[grau][0]) {
    const element = g.match(/ ([a-z]+)/)[1];
    const treffer = regeln[rot][0].filter((s) => ['.feld [aria-invalid="true"]', `.feld ${element}[aria-invalid="true"]`].includes(s));
    assert.ok(treffer.some((s) => gewicht(s) >= gewicht(g)), g);
  }
});

test("Kopfzeilen der Seite: eigene CSP, kein Referrer, kein Speichern", () => {
  const regel = read("../public/_headers").split("\n/angaben\n")[1];
  assert.match(regel, /! Content-Security-Policy\n\s+Content-Security-Policy: default-src 'none';.*connect-src 'self';.*form-action 'none'; frame-ancestors 'none'/);
  assert.doesNotMatch(regel, /unsafe|https?:/);
  assert.match(regel, /Referrer-Policy: no-referrer/);
  assert.match(regel, /Cache-Control: no-store/);
});
