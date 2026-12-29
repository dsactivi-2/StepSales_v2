// Formular nach dem Kauf (#180, ADR-0049). Das Token steht hinter „#“ und geht nur im Inhalt der Anfrage an den Server.
// Hier geprüft wird nur das Nötigste (Pflicht, Dateigröße); maßgeblich ist die Prüfung in n8n (angaben-formular.ts).
const MB = 1024 * 1024;
const el = (id) => document.getElementById(id);
const token = location.hash.slice(1);
let stand = "";
let felder = [];

// Status aus worker.js und angaben-formular.ts → Überschrift und Text. „true“: Das Formular bleibt stehen.
const TEXTE = {
  gespeichert: ["Vielen Dank!", "Wir haben Ihre Angaben erhalten und melden uns, sobald Ihre Anzeige online ist."],
  vorhanden: ["Ihre Angaben liegen uns bereits vor", "Vielen Dank! Für Änderungen antworten Sie bitte auf unsere E-Mail."],
  ungueltig: ["Dieser Link ist ungültig", "Bitte nutzen Sie den Link aus unserer E-Mail oder antworten Sie direkt auf die Mail."],
  abgelaufen: ["Dieser Link ist abgelaufen", "Bitte antworten Sie auf unsere E-Mail. Wir schalten das Formular dann wieder für Sie frei."],
  aus: ["Das Formular ist gerade nicht verfügbar", "Bitte antworten Sie auf unsere E-Mail."],
  laeuft: ["Ihre Angaben werden gerade gespeichert", "Bitte öffnen Sie den Link aus unserer E-Mail in zwei Minuten noch einmal. Sie sehen dann, ob uns Ihre Angaben vorliegen.", true],
  geaendert: ["", "Die Fragen wurden inzwischen geändert. Bitte sichern Sie längere Texte, laden Sie die Seite neu und füllen Sie das Formular noch einmal aus.", true],
  zu_gross: ["", "Ihre Dateien sind zusammen zu groß. Erlaubt sind höchstens 10 MB.", true],
  zu_oft: ["", "Das waren zu viele Versuche. Bitte warten Sie eine Minute und versuchen Sie es dann erneut.", true],
  stoerung: ["", "Wir konnten nicht bestätigen, dass Ihre Angaben angekommen sind. Bitte versuchen Sie es in zwei Minuten noch einmal oder antworten Sie auf unsere E-Mail.", true],
};

function neu(tag, eigenschaften, ...kinder) {
  const n = Object.assign(document.createElement(tag), eigenschaften);
  n.append(...kinder);
  return n;
}

function zeige(status, geladen) {
  const [titel, text, bleibt] = TEXTE[status] ?? TEXTE.stoerung;
  if (bleibt && geladen) {
    el("meldung").textContent = text;
    return;
  }
  el("formular").hidden = true;
  el("titel").textContent = titel || "Das hat nicht geklappt";
  el("text").textContent = bleibt && status === "stoerung" ? "Das Formular konnte nicht geladen werden. Bitte versuchen Sie es in ein paar Minuten noch einmal oder antworten Sie auf unsere E-Mail." : text;
  if (geladen) el("titel").focus();
}

async function sende(aktion, weitere = {}) {
  const daten = new FormData();
  daten.append("aktion", aktion);
  daten.append("token", token);
  for (const [name, wert] of Object.entries(weitere)) daten.append(name, wert);
  try {
    const res = await fetch("/angaben/api", { method: "POST", body: daten, signal: AbortSignal.timeout(90_000) });
    return await res.json();
  } catch {
    return { status: "stoerung" };
  }
}

function baueFeld(f, nr) {
  const id = `f${nr}`;
  const frage = [f.frage, ...(f.pflicht ? [] : [" ", neu("span", { className: "frei", textContent: "(freiwillig)" })])];
  const format = { datum: "Format: TT.MM.JJJJ", datei: "PDF, PNG, JPG oder WebP" }[f.typ];
  const hilfe = [f.hilfe, format].filter(Boolean).join(" · ");
  const fehler = neu("p", { id: `${id}-fehler`, className: "fehler", hidden: true });
  const gruppe = f.typ === "ja_nein" || f.typ === "bestaetigung";
  const box = neu(gruppe ? "fieldset" : "div", { className: "feld" });
  box.append(neu(gruppe ? "legend" : "label", { className: "frage", ...(gruppe ? {} : { htmlFor: id }) }, ...frage));
  if (hilfe) box.append(neu("p", { id: `${id}-hilfe`, className: "hilfe", textContent: hilfe }));

  let eingaben;
  let dateien = () => [];
  if (gruppe) {
    eingaben = f.optionen.map((o, i) => neu("input", { type: f.typ === "ja_nein" ? "radio" : "checkbox", name: id, id: i ? `${id}-${i}` : id, value: o }));
    box.append(...eingaben.map((e) => neu("label", { className: "wahl" }, e, neu("span", { textContent: e.value }))));
  } else if (f.typ === "datei") {
    const e = neu("input", { type: "file", id, multiple: true, accept: ".pdf,.png,.jpg,.jpeg,.webp" });
    const name = neu("span", { className: "dateiname", role: "status", textContent: "Keine Datei ausgewählt" });
    const weg = neu("button", { type: "button", textContent: "Auswahl entfernen", hidden: true });
    e.addEventListener("change", () => {
      name.textContent = [...e.files].map((d) => d.name).join(", ") || "Keine Datei ausgewählt";
      weg.hidden = !e.files.length;
    });
    weg.addEventListener("click", () => {
      e.value = "";
      e.dispatchEvent(new Event("change"));
      e.focus();
    });
    eingaben = [e];
    dateien = () => [...e.files];
    box.append(neu("div", { className: "datei" }, e, neu("label", { className: "btn-datei", htmlFor: id, textContent: "Datei auswählen" }), name, weg));
  } else if (f.typ === "auswahl") {
    eingaben = [neu("select", { id }, neu("option", { value: "", textContent: "Bitte auswählen" }), ...f.optionen.map((o) => neu("option", { value: o, textContent: o })))];
    box.append(...eingaben);
  } else if (f.typ === "text_lang") {
    eingaben = [neu("textarea", { id, maxLength: 20000 })];
    box.append(...eingaben);
  } else {
    const typ = { email: "email", telefon: "tel", url: "url" }[f.typ] ?? "text";
    eingaben = [neu("input", { id, type: typ, maxLength: 500, inputMode: f.typ === "datum" ? "decimal" : "" })];
    if (f.typ === "url") eingaben[0].placeholder = "https://";
    box.append(...eingaben);
  }
  for (const e of eingaben) {
    if (f.pflicht) e.required = true;
    e.setAttribute("aria-describedby", [hilfe && `${id}-hilfe`, `${id}-fehler`].filter(Boolean).join(" "));
  }
  box.append(fehler);

  const wert = () => (gruppe ? (eingaben.find((e) => e.checked)?.value ?? "") : eingaben[0].value.trim());
  const setzeFehler = (text) => {
    fehler.textContent = text;
    fehler.hidden = !text;
    for (const e of eingaben) text ? e.setAttribute("aria-invalid", "true") : e.removeAttribute("aria-invalid");
  };
  box.addEventListener("input", () => setzeFehler(""));
  return { ...f, elementId: id, box, wert, dateien, setzeFehler };
}

function pruefe(f) {
  if (f.typ === "datei") {
    const d = f.dateien();
    if (f.pflicht && !d.length) return "Bitte wählen Sie eine Datei aus.";
    if (d.length > 5) return "Bitte wählen Sie höchstens fünf Dateien aus.";
    if (d.some((x) => x.size > 5 * MB)) return "Die Datei ist größer als 5 MB.";
    return "";
  }
  if (!f.pflicht || f.wert()) return "";
  if (f.typ === "bestaetigung") return "Bitte setzen Sie das Häkchen.";
  return f.optionen ? "Bitte wählen Sie eine Antwort aus." : "Bitte füllen Sie dieses Feld aus.";
}

function zeigeFehler(fehler) {
  const falsch = felder.filter((f) => fehler[f.id]);
  for (const f of felder) f.setzeFehler(fehler[f.id] ?? "");
  const box = el("uebersicht");
  box.replaceChildren(
    neu("p", { className: "fehler", textContent: falsch.length === 1 ? "Bitte prüfen Sie ein Feld:" : `Bitte prüfen Sie ${falsch.length} Felder:` }),
    neu("ul", {}, ...falsch.map((f) => {
      const a = neu("a", { href: `#${f.elementId}`, textContent: f.frage });
      // Kein Sprung über die Adresse: Dort steht das Token.
      a.addEventListener("click", (ev) => {
        ev.preventDefault();
        el(f.elementId).focus();
      });
      return neu("li", {}, a);
    })),
  );
  box.hidden = !falsch.length;
  if (falsch.length) box.focus();
  return falsch.length;
}

el("formular").addEventListener("submit", async (ev) => {
  ev.preventDefault();
  if (el("senden").disabled) return;
  el("meldung").textContent = "";
  if (zeigeFehler(Object.fromEntries(felder.map((f) => [f.id, pruefe(f)]).filter(([, t]) => t)))) return;
  const alle = felder.flatMap((f) => f.dateien().map((d, i) => [`datei_${f.id}_${i}`, d]));
  if (alle.length > 5) {
    el("meldung").textContent = "Bitte wählen Sie zusammen höchstens fünf Dateien aus.";
    return;
  }
  if (alle.reduce((summe, [, d]) => summe + d.size, 0) > 10 * MB) return zeige("zu_gross", true);
  const werte = Object.fromEntries(felder.filter((f) => f.typ !== "datei").map((f) => [f.id, f.wert()]));
  el("senden").disabled = true;
  el("senden").textContent = "Wird gesendet …";
  const r = await sende("absenden", { antworten: JSON.stringify({ stand, werte }), ...Object.fromEntries(alle) });
  el("senden").disabled = false;
  el("senden").textContent = "Absenden";
  if (r.status === "fehler" && r.fehler && zeigeFehler(r.fehler)) return;
  zeige(r.status, true);
});

// Ein zweiter Link im selben Tab ändert nur den Teil hinter „#“; ohne Neuladen bliebe das alte Token.
addEventListener("hashchange", () => location.reload());
// „Zum Inhalt“ darf das Token hinter „#“ deshalb nicht ersetzen.
document.querySelector(".skip").addEventListener("click", (ev) => {
  ev.preventDefault();
  el("titel").focus();
});

(async () => {
  if (!/^[a-f0-9]{16,64}$/.test(token)) return zeige("ungueltig");
  // Erst hier, nicht im HTML: Ohne JavaScript bliebe der Satz neben dem Hinweis dazu stehen.
  el("text").textContent = "Das Formular wird geladen …";
  const r = await sende("oeffnen");
  if (r.status !== "offen" || !Array.isArray(r.fragen)) return zeige(r.status);
  stand = r.stand;
  felder = r.fragen.map(baueFeld);
  el("felder").replaceChildren(...felder.map((f) => f.box));
  el("text").textContent = "Vielen Dank für Ihre Bestellung bei StepSales. Wir fragen hier die Angaben ab, die wir für die Veröffentlichung brauchen (ca. 5 Minuten).";
  el("formular").hidden = false;
})();
