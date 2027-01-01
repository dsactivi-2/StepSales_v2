# Eigenes Formular nach dem Kauf (`stepsales.net/angaben`, #180)

**Stand 2026-12-30: Die Website mit `/angaben` ist veröffentlicht, das Formular ist aus. Der Workflow ist nicht in n8n, das Secret nicht gesetzt.** Entscheidung: [ADR-0049](../adr/0049-eigenes-formular-nach-dem-kauf.md). Fragen: [`abfrageliste-entwurf.md`](abfrageliste-entwurf.md).

## Weg der Daten

Browser (`website/public/angaben.js`) → Worker (`website/worker.js`, `POST /angaben/api`) → n8n „Angaben-Formular“ (`POST /webhook/stepsales-angaben-eingang`) → Airtable `Einreichungen`, danach Aufgabe per Telegram.

## Vertrag zwischen Worker und n8n

`multipart/form-data`, Header `X-StepSales-Secret`:

| Feld | Inhalt |
| --- | --- |
| `aktion` | `oeffnen` oder `absenden` |
| `token` | Token aus dem Link |
| `antworten` | nur bei `absenden`: JSON `{ "stand": "…", "werte": { "<Frage-ID>": "…" } }`; `stand` kommt unverändert aus der Antwort auf `oeffnen` |
| `datei_<Frage-ID>_<Nummer>` | höchstens 5 Dateien, je 5 MB, zusammen 10 MB; PDF, PNG, JPG, WebP |

Antwort: `{ "status": … }`, bei `offen` dazu `fragen` und `stand`, bei `fehler` dazu `fehler` (Meldung je Frage-ID).

| Status | Bedeutung | Was tun |
| --- | --- | --- |
| `offen` | Fragen werden angezeigt | – |
| `fehler` | Felder ungültig, nichts gespeichert | Kunde korrigiert |
| `gespeichert`, `vorhanden` | Angaben liegen vor | – |
| `ungueltig` | Token unbekannt, Einreichung abgebrochen oder nie eingeladen | Link in der Mail prüfen |
| `abgelaufen` | letzte Mail älter als 30 Tage | verlängern: in `Einreichungen` „Eingeladen am“ auf heute setzen, derselbe Link gilt wieder |
| `laeuft` | andere Absendung speichert gerade | zwei Minuten warten, Link neu öffnen |
| `geaendert` | Fragen wurden geändert, während das Formular offen war | Seite neu laden |
| `aus` | Schalter aus, Secret fehlt, keine Fragen oder noch Platzhalter | Einrichtung prüfen |
| `zu_gross`, `zu_oft` | Grenze des Workers | kleinere Dateien, eine Minute warten |
| `stoerung` | n8n oder Airtable nicht erreichbar | n8n prüfen; im Worker-Log steht nur der HTTP-Status |

## Einrichten (jeder Schritt erst nach „bestätige“)

1. Datenschutzerklärung ändern (Vorschlag unten) und das Pflicht-Häkchen fachlich prüfen lassen.
2. In n8n das Credential „StepSales Formular Secret“ anlegen: Header Auth, Name `X-StepSales-Secret`, neuer Zufallswert.
3. `angaben-formular.ts` und `nach-zahlung.ts` übernehmen, Credentials zuweisen, Zeitzone Europe/Berlin. Bei „Angaben-Formular“ **Ausführungen nicht speichern** einstellen, erfolgreiche wie fehlgeschlagene; sonst stehen Token und Angaben in n8n. Für beide Workflows „Fehler-Meldung“ zuordnen und zurücklesen (#1073, offen; vorher „Alert“ aus #1090, [Reihenfolge](../../n8n/workflows/README.md#stand-in-n8n)). Beim neuen Formular geht HTTP 500 vor dem Versuch heraus, „Formular-Störung“ mit der UTC-Stunde ins Fehler-Log zu schreiben.
4. Prüfen, dass die `namespace_id` 180 der Rate-Begrenzung im Cloudflare-Konto frei ist. Die Website ist seit 2026-12-30 mit `/angaben` veröffentlicht; nur nach Änderungen am Quelltext neu veröffentlichen ([`website/README.md`](../../website/README.md)). Dann denselben Wert als Secret setzen: `npx wrangler secret put ANGABEN_SECRET --config website/wrangler.jsonc`.
5. „Angaben-Formular“ veröffentlichen. Ein Aufruf ohne Secret muss abgelehnt werden.
6. `Config.angaben_formular_neu` = `true` anlegen. Ab jetzt gilt das neue Formular für alle offenen Links; der alte Link zeigt die neue Adresse.
7. Mit einer Test-Einreichung prüfen: öffnen, absenden mit zwei Dateien, zweimal absenden, Dateien in Airtable, Telegram. Dabei nachsehen, ob n8n die Dateien unter dem Feldnamen `datei_…` liefert (so steht es im Quelltext von n8n, die Doku nennt andere Namen). Wenn nicht, lehnt „Anfrage prüfen“ mit 400 ab; es geht nichts still verloren.

**Zurück:** `Config.angaben_formular_neu` auf `false`. Neue Mails führen wieder auf das n8n-Formular. Schon verschickte neue Links zeigen „nicht verfügbar“; diesen Kunden den alten Link schicken: `https://n8n.activi.io/form/stepsales-angaben?token=` und das Token aus `Einreichungen`.

## Vorschlag für die Datenschutzerklärung (nicht freigegeben, keine Rechtsberatung)

Statt „Es gibt kein Formular.“:

> Kunden erhalten nach dem Kauf einen persönlichen Link zu einem Formular. Darin fragen wir die Angaben ab, die wir für die Veröffentlichung der Stellenanzeige brauchen, und nehmen Dateien wie ein Logo entgegen. Wir verarbeiten sie, um den Vertrag zu erfüllen.

Empfänger (Cloudflare, n8n, Airtable, Telegram), Speicherdauer und Rechtsgrundlage muss eine Fachperson ergänzen.

## Prüfen

`node --test website/test/angaben.test.mjs` und `cd agent && uv run -q pytest -q tests/test_n8n_angaben_formular.py`
