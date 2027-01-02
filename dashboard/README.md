# Dashboard „Kommandozentrale“ (Voice Control)

Gemeinsame Sicht für Denis und Adel auf den Betrieb, mit fünf Schaltern. „Voice Control“ ist der Name des Dashboards, keine Sprachsteuerung ([ADR-0029](../docs/adr/0029-verwaltung-airtable-interface-und-voice-control.md)). Gebaut in drei Stufen ([ADR-0019](../docs/adr/0019-monitoring-dashboard-und-alerts.md)):

| Stufe | Inhalt | Quelltext | Issue |
| --- | --- | --- | --- |
| 1 | Auswertung aus Airtable, nur lesend (Abschnitt „Was es zeigt“) | `src/summary.ts`, `src/airtable.ts` | #63 |
| 2 | Karte „Systeme live“: Live-Zustand aus LiveKit, n8n, Apify und Stripe, nur lesend | `src/live.ts`, Adresse `/api/live` | #67 |
| 3 | Karte „Steuerung“: fünf Schalter, die in Airtable schreiben, mit eigenem Schreib-Token | `src/control.ts`, Adressen `/api/control`, `/api/control/options` | #221 |

Dazu kommen die Seiten je Bereich (#222, Abschnitt „Seiten“). Betrieb, Secrets und Kontrolle aller Stufen stehen im Runbook [`docs/runbooks/dashboard.md`](../docs/runbooks/dashboard.md); dieses README beschreibt den Quelltext.


## Seite „Termine“ (#833)

Die Seite **Termine** (`#schedule`, Verkauf) zeigt Termine und Follow-ups an einer Stelle. Gelesen werden nur die sicheren Felder: `Termine` (Termin-ID, Start, Dauer Min, Durchführung, Status, Lead, Testdaten), `Follow-ups` (FU-ID, Stufe, Status, Geplant für, Gesendet am, Lead, Testdaten). `Kontext für Agent`, `Empfänger` und `Fehler` gehen nie an die Oberfläche.

Schreiben geht über `/api/control` (gleicher Origin-, JSON-, Bestätigungs- und Token-Schutz wie die Schalter):

- `appointment_create` (Lead, Start, Dauer 5–480 Min., Durchführung): prüft zuerst dieselben Zeitregeln wie die Agentin (#914, Node „Appointment: check slot“) und, dass der Lead nicht `DNC`/Status `dnc` ist (409 `lead_dnc`). Neue Termine sind immer `scheduled`, übernehmen `Testdaten` des Leads und bekommen eine neue `Termin-ID`.
- **Zeitregeln** (Ablehnung 422, je Code ein eigener Fehlertext): mindestens 30 Minuten in der Zukunft (`start_too_soon`), höchstens 60 Tage voraus (`start_too_far`), kein Sperrtag aus `Config.sperrtage` (`day_blocked`), innerhalb der Anrufzeiten aus `Config` (`timezone`, `call_days`, `call_window_start`, `call_window_end`), nie am Wochenende (#508) und Beginn spätestens 15 Minuten vor Ende (`outside_call_hours`). Beim Verschieben gelten dieselben Regeln. Wird nur die Dauer geändert, entfallen die 30-Minuten- und die 60-Tage-Grenze. Die Regeln gelten unabhängig von der Durchführung (`agent` oder `mensch`), wie bei der Agentin.
- `appointment_update` (Start, Dauer, Durchführung oder Status) und `followup_update` (Geplant für, Status; bei `sent` wird `Gesendet am` gesetzt).
- Jede Änderung schreibt **zuerst** einen Eintrag ins `Fehler-Log` (Stufe `info`, Workflow `Voice Control (Dashboard)`, JSON mit Person, Zeit, Tabelle, alt/neu) und erst danach nach Airtable; scheitert Airtable, folgt ein Fehlereintrag. Tests: `test/schedule.test.ts`, Seite: `test/client-errors.test.ts`.

## Webhooks bei Störungen (#836)

Ist `ENGINEER_WEBHOOK_URL` und `ENGINEER_WEBHOOK_SECRET` gesetzt (beide optional, Secret mindestens 16 Zeichen, URL `https://`), schickt der Wächterlauf alle 5 Minuten signierte Aufträge an den Ingenieur-Agenten (#844), Quelle `src/webhooks.ts`. Vertrag mit Signatur, Inhalt und Empfängerregeln: [`docs/contracts/engineer-webhook.md`](../docs/contracts/engineer-webhook.md).

- **Auslöser:** Ausfall von n8n, LiveKit, Stripe oder Apify (wie Telegram erst nach zwei fehlgeschlagenen Läufen bestätigt; `time` = Beginn); Alarm-Workflow nicht aktiv oder ohne Erfolg seit 25 Minuten; abgestürzter StepSales-Workflow (auch wenn die letzte Ausführung älter als 24 Stunden als Fehler steht, bis ein Erfolg folgt); offener `Fehler-Log`-Eintrag der Stufe `error` oder `critical`; Entwarnung, sobald die Störung nicht mehr vorliegt. Je aktiver Störung genau ein Auftrag (`kind: fault`), bei Entwarnung einer (`kind: recovery`), Wiederholungen mit derselben Kennung.
- **Inhalt:** nur `id`, `kind`, `level`, `system`, `time`, `link`. Kein Fehlertext, kein Kurztext, keine Meldung, keine Personendaten, keine Secrets. Für Abstürze Link auf die n8n-Ausführung, für Fehler-Einträge auf die Airtable-Zeile, für Dienste auf den Wächter-Eintrag.
- **Signatur:** `X-StepSales-Signature: t=<Unix-Sekunden>,v1=<Hex>`, HMAC-SHA256 über `<t>.<Rohtext>` mit dem Secret; `t` wird beim Senden gesetzt, nicht am Laufanfang. Der Empfänger prüft über den Rohtext; `t` höchstens 300 Sekunden alt/zukunftsfern, ein passendes `v1` genügt, Vergleich in fester Laufzeit (`verifyWebhookSignature`). Fehlende, unvollständige, falsche und alte Signaturen werden abgewiesen. Weiterleitungen folgen nicht (`redirect: "manual"`).
- **Wiederholung:** sofortiger Versuch, dann in den nächsten Wächterläufen bis insgesamt 3 Versuche je Auftrag; jeder Versuch mit frischer Signatur, gleicher Kennung. Nach dem dritten Fehlversuch wird der Auftrag verworfen und einmal per Telegram gemeldet (`⚠️ Webhook-Auftrag nicht zugestellt: …`); scheitert Telegram, nächster Lauf erneut, höchstens 20 offene Hinweise.
- **Obergrenze:** höchstens 10 Zustellversuche je Kalenderstunde in UTC (Wiederholungen zählen mit). Darüber wartende Aufträge bleiben bis zur nächsten Stunde; höchstens 100 offene Aufträge. Ist die Warteschlange voll, bleiben neue Störungen unmarkiert und Entwarnungen aktiv, bis sie im nächsten Lauf eingereiht sind; nichts wird still verworfen. Gleichzeitige Läufe im selben Isolate laufen nacheinander. Zustand im KV `WATCH_STATE`, Schlüssel `engineer_webhooks`.
- **Ohne Konfiguration:** es passiert nichts, kein KV-Zugriff und keine zusätzliche Airtable-Anfrage. Ist der Webhook konfiguriert, liest der Wächterlauf zusätzlich offene `error`/`critical`-Einträge im `Fehler-Log` (nur `Stufe`, `Zeit`, `Quelle`, `Workflow`, höchstens 2 Seiten). Ein Lesefehler oder eine abgeschnittene Liste dort gilt als nicht lesbar; ebenso bleiben aktive Absturz-/Alarm-Störungen stehen, solange n8n nicht lesbar oder die Ausführungsliste unvollständig ist. Es gibt dann keine falsche Entwarnung; Fehler hier halten Wächter und Telegram nicht auf. Tests: `test/webhooks.test.ts`.

## Ingenieur-Agent OpenCode (#844)

Dashboard-Teil deployt am 2026-12-30, aber nicht eingerichtet: Die Secrets fehlen und der Empfänger (eigener Worker) ist nicht angelegt. Bei einer Störung untersucht OpenCode den Quelltext, hängt eine Diagnose an den Eintrag auf „Fehler und Alerts“ und schlägt bei einem Codefehler einen PR als Entwurf vor. Ablauf, Schutz und Restrisiken: [ADR-0048](../docs/adr/0048-ingenieur-agent-opencode.md); Einrichten: Runbook, „Ingenieur-Agent OpenCode“.

- **Aus ohne `ENGINEER_DIAGNOSIS_SECRET`** (mindestens 16 Zeichen): `/api/engineer` antwortet 503, `/api/alerts` enthält kein `engineer`, Webhook und Wächter laufen wie bisher.
- **Weg:** Wächter trägt aktive Störungen ins Durable Object `ENGINEER_LEDGER` ein und sendet den Webhook → `src/engineer-receiver.ts` (eigener Worker) startet `.github/workflows/ingenieur-diagnose.yml` nur mit der Kennung → `scripts/engineer-run.mjs` bucht, liest `status` und `open_errors` über `/mcp` und schickt nach dem Modelllauf die geprüfte Diagnose signiert zurück.
- **Grenzen:** 3 Modellläufe je UTC-Tag (`ENGINEER_MAX_PER_DAY`), dieselbe Störung einmal je 24 Stunden, ein Absturz und seine Fehler-Log-Zeile (gleicher `Workflow`, höchstens 60 Sekunden auseinander) zählen als eine Störung. Aufträge bleiben 30 Tage im Speicher.
- **Keine Antwort nach 60 Minuten** (`ENGINEER_TIMEOUT_MS`): eine Telegram-Meldung `⏳ OpenCode hat nicht geantwortet: …`, bei mehreren Aufträgen gemeinsam, höchstens 10 je Lauf; scheitert Telegram, versucht es der nächste Lauf. War das Auftragsbuch beim Zustellen nicht erreichbar, trägt der nächste Lauf die Zustellung nach.
- **Anzeige:** Stand oder Diagnose am Wächter-Eintrag bzw. an der Zeile im Fehler-Log, immer als Text („nicht geprüft“), mit Link zur Suche nach dem Vorschlag; der PR entsteht erst nach der Diagnose und kann noch scheitern. Kein Airtable-Zugriff.
- **Tests:** `test/engineer.test.ts` (ganzer Weg mit Ersatzdiensten), `test/client-errors.test.ts` (Anzeige), `agent/tests/test_ingenieur_workflow.py` (Rechte, Protokoll, PR-Schritt).

## Seite „Auswertung“ (#834)

Die Seite **Auswertung** (`#evaluation`, Bereich „Auswertung") zeigt bezahlte Abschlüsse und einen Agentenvergleich je Kalendermonat. Der Zeitraum ist ein Monat `JJJJ-MM` in `Config.timezone` (Vorgabe: laufender Monat); verglichen wird mit dem Monat davor. Die Monatsgrenzen gelten für `Zahlungen.Bezahlt am` und `Anrufe.Start` in `Config.timezone`. Daten von `/api/evaluation?month=JJJJ-MM&scope=…`; ein ungültiger Monat antwortet 400, ohne Airtable zu fragen. Außer dem Grundstand (dort liest `Angebote` zusätzlich das Feld `Anruf`) wird `Anrufe` mit `Start`, `Agent`, `Typ`, `Testdaten`, `Kampagne` und den erklärenden Werten `Ergebnis`, `Dauer Sek`, `Einwand-Typ`, den Antwortzeit-/Antwort-/Überlappungsfeldern, `Tool-Fehler`, `Tool-Ausfälle` und `Prompt-Version` gelesen (eine Anfrage, höchstens 20 Seiten, 60 Sekunden zwischengespeichert; Test: `test/evaluation.test.ts`, Worker: `test/pages-worker.test.ts`). Kein neues Secret; die Seite schreibt nichts in Airtable.

**Monatsspeicher (#838):** Im KV `WATCH_STATE` liegt je Monat `evaluation_month:<JJJJ-MM>` nur Summen je Monat, Agent, Richtung und Kampagne (`EvaluationMonthSnapshot`: `calls`, `closed`, `paid`/`refunded`/`mismatch` als Anzahl, Summe und fehlende Beträge; ohne Personendaten, ohne Anruf-, Lead-, Angebots- oder Zahlungskennung; Kampagne nur als Record-ID). Beim Öffnen der Auswertung werden der gewählte Monat, der Vormonat und die sechs Verlaufsmonate live gerechnet und fortgeschrieben (`src/evaluation-store.ts`; Tests `test/evaluation-store.test.ts`). Hat ein Monat live gar keine Aktivität mehr, gilt der gespeicherte Stand – so bleiben Vergleich und Verlauf nach dem Löschen von Kontaktdaten oder Zeilen möglich; ein leerer Live-Lauf überschreibt einen archivierten Monat nicht mit Nullen. Hat ein Monat live Aktivität, gilt der Live-Stand und überschreibt den Speicher, damit späte Zahlungen und Erstattungen den Monat berichtigen; die Abschlussquote folgt weiter dem Anrufmonat. Gespeicherte Einträge werden beim Lesen auf die erlaubten Summenfelder reduziert (`parseEvaluationMonthSnapshot`), fremde Felder gelangen nie in Antwort oder Anzeige. Fehlen KV oder einzelne Schlüssel, bleibt die Seite lesbar; ein KV-Fehler wird nur als Code geloggt.

**Anrufliste hinter jeder Zahl (#837):** Jede Zahl in Kacheln, Agententabelle und Verlauf ist ein Knopf. `/api/evaluation/drill?month=JJJJ-MM&metric=calls|paid|closed|unassigned|refunded|mismatch&direction=…&agent=…` liefert genau die gezählten Anrufe (eine Zeile je Anruf, `payments` nennt die gezählten Zahlungen dahinter; `transactions` ist die Summe, `withoutCall` zählt passende Zahlungen ohne Anruf). Es gelten dieselben Regeln wie oben (Testdaten draußen, `paid` nach Zahldatum, `closed`/Quote nach Anrufmonat, Zuordnung nur über die Kette); eine Eingabe wird nie zur Airtable-Formel. Ungültige Metrik, Richtung oder Monat: 400 ohne Airtable. Jede Zeile zeigt Dauer, Einwand, Antwortzeit-Median, Tool-Fehler/-Ausfälle, Prompt-Version und Zahl der Angebote; fehlende Messwerte bleiben `null` und erscheinen als **„fehlt"**, nie als 0 (0 nur, wenn 0 in Airtable steht). Kommt die Zahl aus dem Monatsspeicher (#838), steht `archived: true` in der Antwort und ein Hinweis unter der Liste, weil einzelne Anrufe fehlen können (#841). Die Liste liest keine Zusammenfassung, keine Nummer und keine Call-ID.

**Anrufdetails (#837):** Ein Klick auf „Anruf öffnen" ruft `/api/evaluation/call?id=rec…&scope=real`. Erst dann werden Zusammenfassung, `Langfuse Trace` und `Call-ID` am Anruf sowie die verknüpften `Termine` (`Erstgespräch`, ohne Testdaten) gelesen; die Vorschau liest diese Felder nie. Die Antwort zeigt Zusammenfassung, Transkript aus der R2-Ablage (wie bei „Gespräche"), Langfuse-Link (nur `https`/`http`, sonst „fehlt"), Angebote des Anrufs (ohne Testdaten), Termine und alle erklärenden Werte; fehlende Zusammenfassung, fehlende Antworten oder ein fehlender Link stehen als „fehlt"/„… fehlt." Jeder Aufruf protokolliert `evaluation_call_read` mit Person, Anruf-ID, Transkript-Zustand und ob eine Zusammenfassung da ist – nie den Inhalt. Testdaten und unbekannte IDs antworten 404 vor der Detailabfrage.

**Fragen in normaler Sprache (#841, deployt am 2026-12-30).** Karte „Frage zur Auswertung“ (`public/evaluation-ask.js`, `src/evaluation-ask.ts`), Rahmen: [ADR-0046](../docs/adr/0046-fragen-an-die-auswertung.md).

- **Abbildung statt Freitext:** `POST /api/evaluation/ask` mit `{ question, lang }` (nur eigener Ursprung, höchstens 300 Zeichen). Der Server sucht in der Frage einen Monat (ohne Jahr der letzte solche, ohne Angabe der laufende), Richtung, Agent, Kampagne (Name oder Kampagnen-ID) und Kennzahl. Die Karte zeigt „Verstanden als …“; nicht Erkanntes steht dort als „alle“. Mit 422 und Hinweis lehnt er ab: andere Zeiträume (Tage, Wochen, Quartale, Jahre, „seit“, „Anfang“, mehrere Monate), eine unbekannte Kampagne und einen genannten Agenten, der in den geladenen Anrufen nicht vorkommt. Erkannt wird der Agent am Wort „Agent“ oder an `stepsales-…`; ein bloßer unbekannter Name („Wie lief Sari?“) wählt nichts aus. „Inbound“ und „outbound“ meinen immer die Richtung. Steht der Vormonat nur als Vergleich da („im Vergleich zum Vormonat“), gilt der laufende oder genannte Monat. Der Text der Frage geht weder an das Modell noch ins Log.
- **Zahlen:** aus `buildEvaluation()` mit Filter; `/api/evaluation/drill` kennt dafür zusätzlich `campaign=rec…`. Das Modell schreibt nur Platzhalter wie `{{calls}}`; der Server setzt die Zahl ein. Text mit Ziffer, Zahlwort, Monatsname oder unbekanntem Platzhalter wird verworfen, dann stehen nur die Zahlen da.
- **An das Modell gehen** Summen, Vormonat, feste Bezeichner und die Sprache. Keine Namen, keine Kennungen, keine Werkzeuge.
- **Kosten:** `src/ask-budget.ts` (Durable Object `ASK_BUDGET`, eine Instanz) bucht vor dem Aufruf den Höchstpreis und danach den gemeldeten Preis; ohne Meldung bleibt der Höchstpreis. Bei 10 US-Dollar im Kalendermonat (UTC) ist Schluss (503 `budget_used`), dazu höchstens 10 Fragen je Minute. Ohne Daten oder ohne erkannte Auswahl wird das Modell nicht gerufen. Ist der Monatsspeicher nicht lesbar, antwortet er 503 `source_unavailable` statt „keine Daten“.
- **Aufwand:** dieselben Airtable-Abrufe wie die Seite (60 Sekunden zwischengespeichert), höchstens zwei KV-Lesezugriffe und drei weitere Subrequests.
- **Log:** `evaluation_ask` mit Person, Auswahl, Ergebnis und Kosten, ohne Frage und Antwort.

- **Zuordnung:** eine Zahlung zählt nur mit der Kette Zahlung → `Zahlungen.Angebot` → `Angebote.Anruf` → `Anrufe.Agent`. Fehlt ein Glied, fehlt der Datensatz oder trägt er Testdaten, steht die Zahlung sichtbar unter **„Ohne Zuordnung“** und wird nie über Lead oder andere Felder geraten.
- **Bezahlt:** nur `Zahlungen.Status` = `paid`; Anzahl und Umsatz (`Betrag erhalten`) zählen nach `Bezahlt am` im gewählten Monat. Fehlt `Betrag erhalten`, zählt der Betrag als 0 und wird als fehlend genannt. `refunded` (Erstattungen) und `amount_mismatch` (falscher Betrag) stehen getrennt und werden nicht gegengerechnet; Zahlungen ohne `Bezahlt am` stehen gesondert unter „Ohne Zahlungsdatum“.
- **Abschlussquote:** zählt nach dem Monat des Anrufs, nicht nach dem Zahlungsdatum: bezahlte Abschlüsse, deren zugeordneter Anruf im Monat liegt (auch wenn die Zahlung später kam) ÷ Anrufe (keine Testdaten) im Monat. Eingehend (Agent `stepsales-inbound` oder Typ `inbound`) und ausgehend werden getrennt verglichen.
- **Testdaten:** bleiben immer draußen; der Filter Alle / Echtdaten / Testdaten ändert die Seite nicht.
- **Annahmen:** Ein Anrufmonat ist **„noch offen“**, solange er läuft oder sein Ende weniger als 30 Tage her ist (`EVALUATION_OPEN_DAYS`), weil Zahlungen nachkommen können; der Verlauf zeigt die letzten sechs Anrufmonate. Eine **Rangliste** gibt es je Richtung nur bei geschlossenem Monat, mindestens zwei Agenten mit Anrufen im Monat und mindestens 30 Anrufen je Agent (`EVALUATION_MIN_CALLS`); sortiert wird nach bezahlten Abschlüssen (Zahlungsdatum), dann Umsatz, dann Abschlüsse mit Anruf im Monat. Ohne Rangliste steht „–“ und ein Hinweis.

## Seite „Preise und Ablauf“ (#840)

Unter **Verkauf → Preise und Ablauf** (`#pricing`, Daten von `/api/pricing`) stehen die aktiven **Kanäle** (`Kanal`, `Laufzeit Tage`, `Einkauf netto`, `Listenpreis SC` als Marktpreis, `Verkaufspreis netto`, `Max Rabatt %`), als Altbestand nur zur Anzeige **Pakete** (`Paket-ID`, `Name`, `Laufzeit Tage`, `Listenpreis netto`, `Einkauf netto` als Rollup, `Max Rabatt`, `Marge bei Max-Rabatt`, `Aktiv`, `Platzhalter`), **Einkaufspreise** (`Leistung`, `Art`, `Einkaufspreis netto`, `Laufzeit Tage`, `Notiz`), die **Abfrageliste** (`Frage`, `Reihenfolge`, `Typ`, `Pflicht`, `Aktiv`, `Hilfetext`, `Auswahloptionen`, `Platzhalter`) und **Einreichungen** (`Status`, `Eingeladen/Erinnert/Eingereicht/Bestätigt am`, `Testdaten`, `Notiz Team`; nie Token, Antworten, Dateien oder Lead-/Zahlungsverknüpfungen). Der Filter Alle / Echtdaten / Testdaten wirkt auf die Einreichungen; die übrigen Tabellen haben kein `Testdaten`. Eine aktive Frage mit `Platzhalter` sperrt das Formular für echte Kunden und wird auf der Seite genannt.

- **Preise ändern:** Nur `POST /api/control` mit `action: 'pricing_update'`, `confirm: true`, `kind: 'channel'`, Record-ID, neuem Wert und `base` (Version aus der Seite). Jeder Kanal trägt eine `version` (Kurz-Hash des Verkaufspreises). Geändert wird nur `Kanäle.Verkaufspreis netto`, der Preis, zu dem die Agentin verkauft (#460, #896). Pakete und Einkaufspreise lassen sich nicht mehr ändern (400 `bad_kind`): Kein Workflow liest sie, eine Änderung wirkte auf kein Angebot. Ein Verkaufspreis unter `Kanäle.Einkauf netto` oder ohne Einkaufspreis (leer oder 0) antwortet 422 `price_below_cost`, ohne zu protokollieren oder zu schreiben; ungültige oder negative Werte 400 `bad_value`. Vor dem Patch wird auch der Einkaufspreis erneut gelesen; kam ein Patch trotz Antwortfehler an, wird nachgelesen und nicht fälschlich „nicht ausgeführt“ protokolliert. Bei Fehlern lädt die Oberfläche nicht neu und lässt andere ungespeicherte Eingaben stehen.
- **Anbietbar:** Die Spalte „Status“ prüft wie `kanalPreis` in „Agent-Tools“: Einkauf > 0, Marktpreis > 0 und Verkaufspreis ≥ Einkauf. Ein nicht anbietbarer Kanal kommt in kein Angebot, auch nicht mit neuem Preis.
- **Rückfrage und Reihenfolge:** Die Oberfläche fragt vor jedem Speichern per `window.confirm` nach. Der Worker protokolliert zuerst im `Fehler-Log` (Stufe `info`, Workflow „Voice Control (Dashboard)“, Person, Zeit, Art, Feld, alt/neu). Scheitert das Protokoll, wird nichts geschrieben (`log_failed`, 502); unmittelbar vor dem Patch liest er erneut und prüft die Version; hat jemand anderes geändert, folgt ein zweiter Eintrag „nicht ausgeführt“ und 409 `conflict`. Scheitert das Schreiben, folgt ein Fehlereintrag und `write_failed` (502). Unveränderte Werte ergeben `changed: false` ohne Eintrag. Nach jeder Änderung wird `invalidatePricingCache` gerufen (Seitenspeicher mit Versionsschutz geleert).
- **Durable Object `PRICE_LOCK`:** Alle Preisänderungen laufen über eine gemeinsame Instanz (`src/price-lock.ts`, Bindung in `wrangler.jsonc`, Migration `v1-price-lock`), die Aktionen nacheinander ausführt, den Anfrage-Rumpf vor der Warteschlange liest und Airtable-Aufrufe auf 10 Sekunden begrenzt. Ohne Bindung antwortet der Worker 503 `not_configured` bzw. 502 `lock_failed` und schreibt nichts. Architektur: [ADR-0042](../docs/adr/0042-durable-object-sperre-fuer-preise.md). Tests: `test/pricing.test.ts`, `pages-worker.test.ts`, `client-errors.test.ts`.
- **„Braucht dich“:** Der Grundstand liest `Einreichungen` (nur Eckdaten, eine zusätzliche Airtable-Anfrage im Testbetrieb). Einreichungen im Status `eingereicht` erscheinen auf der Startseite unter „Braucht dich“ mit Anzahl und Verweis `#pricing`; veröffentlichte und abgebrochene nicht. Die Übersicht braucht damit neun Anfragen (Config, Kanäle, Leads, Anrufe, Angebote, Zahlungen, Fehler-Log, Einreichungen, Kampagnen).

## Seite „Texte“ (#839)

Unter **Einstellungen → Texte** (`#texts`, Daten von `/api/texts`) lassen sich **Leitfäden** (`Ziel`, `Einstieg`, `Fragen`, `Positionierung`, `Einwände`, `Verboten`), **Mail-Vorlagen** (`Betreff`, `Text`) und **Marketing-Aussagen** (`Aussage`) lesen und ändern. Die Texte selbst bleiben Entscheidung des Owners; die Seite zeigt sie nur und schreibt, was bestätigt wird. Filter Alle / Echtdaten / Testdaten ändern nichts (keine Tabelle hat `Testdaten`).

- **Vorschau:** Mail-Vorlagen werden mit festen, fiktiven Beispieldaten (`TEXT_EXAMPLES` in `src/texts.ts`, 20 bekannte Platzhalter `{{…}}`) eingesetzt; Leitfäden und Marketing-Aussagen erscheinen als Text. Unbekannte Platzhalter bleiben stehen und werden genannt.
- **Platzhalter:** Beim Speichern einer Mail-Vorlage prüft der Worker Betreff und Text auf Platzhalter ohne bekannten Wert (`missingPlaceholders`); unbekannte oder kaputte Platzhalter antworten 422 `placeholder_missing` mit Namen, ohne zu protokollieren oder zu schreiben. Die Oberfläche sperrt „Speichern“ zusätzlich, solange die Vorschau fehlende nennt.
- **Schreiben:** Nur `POST /api/control` mit `action: 'text_save'` oder `'text_restore'`, `confirm: true`, gleichem Origin-, JSON- und Token-Schutz wie die Schalter; nötig ist `AIRTABLE_WRITE_TOKEN` (sonst 503 `not_configured`), kein neues Secret. Erlaubte Felder und Längen (höchstens 50.000 Zeichen je Feld) prüft `parseTextAction`; Schreiben geht nur in die drei Texttabellen und nur in diese Felder. Jeder Eintrag trägt eine `version` (Kurz-Hash der bearbeitbaren Felder); `text_save` und `text_restore` müssen den gesehenen Stand als `base` mitschicken (`base_missing`/`bad_base`). Passt er nicht zum aktuellen Stand, antwortet der Worker 409 `conflict` statt fremde Änderungen zu überschreiben. Die Oberfläche schickt nur geänderte Felder; der Worker patcht nur die tatsächlich geänderten Felder.
- **Nacheinander über alle Instanzen:** `runTextAction` schickt jede Aktion an das Durable Object `TEXT_LOCK` (Bindung in `wrangler.jsonc`, Klasse `TextLock` in `src/text-lock.ts`, eine Instanz je `${art}:${record-id}`). Das Objekt liest den Anfrage-Rumpf vor der Warteschlange und führt die Aktionen nacheinander aus; jede Airtable-Anfrage im Objekt ist auf 10 Sekunden begrenzt (`TEXT_LOCK_FETCH_TIMEOUT_MS`), damit eine hängende Aktion die nächste nicht dauerhaft blockiert. Ohne Bindung antwortet der Worker 503 `not_configured` bzw. 502 `lock_failed` und schreibt nichts (fail-closed). Damit können sich zwei gleichzeitige Speicherungen auch aus verschiedenen Worker-Instanzen nicht überholen. Innerhalb der Aktion: erst protokollieren, dann unmittelbar vor dem Patch erneut lesen und Version/Felder prüfen; hat jemand anderes geändert, wird nicht geschrieben (`conflict`, 409, mit zweitem Protokolleintrag „nicht ausgeführt“). Jede Änderung schreibt zuerst einen Eintrag ins `Fehler-Log` (Stufe `info`, Quelle `dashboard`, Workflow „Voice Control (Dashboard)“, `Erledigt` an, `Meldung` mit Person, Zeit, Art/Kennung, alt/neu) und patcht danach Airtable. Scheitert das Protokoll, wird nicht geändert (`log_failed`, 502); scheitert das Schreiben, folgt ein Fehlereintrag und `write_failed` (502). Unveränderte Werte ergeben `changed: false` ohne Eintrag.
- **Voriger Stand:** Nach erfolgreichem Schreiben kommt der alte Stand in den KV `WATCH_STATE`, Schlüssel `text_history:<art>:<record-id>:v1:<folge>:<zufall>` (eigener Schlüssel je Stand; die streng aufsteigende Folgenummer vergibt das Durable Object je Zeile und bewahrt sie dauerhaft in seinem Speicher unter `history_order` auf, unabhängig von Millisekunde und Verlaufsliste; das Segment `v1:` hält neue Schlüssel auch nach einem Upgrade hinter älteren Zeitstempel-Schlüsseln; höchstens 20 Stände je Text, Person + Zeit + alte Feldwerte; ältere werden aufgeräumt). `text_restore` nimmt den jüngsten Stand, der sich vom jetzigen unterscheidet, schreibt ihn erneut protokolliert zurück und löscht den Schlüssel. Den dabei ersetzten Stand sichert es vor dem Airtable-Patch im Verlauf; scheitert das, wird nicht wiederhergestellt (`history_failed`, 502). So lässt sich auch die Wiederherstellung wieder rückgängig machen (erneutes Wiederherstellen wechselt zwischen dem ersetzten und dem wiederhergestellten Stand). Gleiche Stände (etwa nach fehlgeschlagenem Löschen) werden übersprungen und aufgeräumt, nicht erneut angewandt; schlägt das Speichern oder Löschen auch nach einem zweiten Versuch fehl, lautet die Antwort `historyCleanupFailed: true` und die Oberfläche warnt, der nächste Aufruf räumt auf. Ohne Verlauf 409 `no_history`; ohne KV, Schreib-Token oder `TEXT_LOCK` 503 `not_configured`. Lesen der Texte braucht kein KV; nach jeder Änderung erhöht `invalidateTextsCache` eine Version und leert den 60-Sekunden-Zwischenspeicher, sodass ein noch laufender Abruf keinen alten Stand zurückschreiben kann und die Seite frisch nachlädt. Abgelaufene Anmeldung (`opaqueredirect`/401/403 ohne Code) zeigt den Sitzungshinweis. Tests: `test/texts.test.ts`, `pages-worker.test.ts`, `client-errors.test.ts`. Architektur: [ADR-0041](../docs/adr/0041-durable-object-sperre-fuer-texte.md).

## Seite „Anrufzeiten und Leitungen“ (#846)

Deployt am 2026-12-30. Unter **Einstellungen → Anrufzeiten und Leitungen** (`#settings`, Daten von `/api/settings`) lassen sich sechs Werte aus Airtable `Config` lesen und ändern. Welche das sind, entscheidet nur die Liste `SETTING_KEYS` in `src/settings.ts`; in `Config` liegen auch Zugangswerte. `dial_enabled`, `test_mode`, `payment_enabled`, `max_parallel_hard_limit`, `timezone` und alle Zugangswerte sind hier weder les- noch änderbar (Test mit Köder-Zeilen).

| Schlüssel | Angenommen wird | Grund |
| --- | --- | --- |
| `call_days` | mindestens ein Tag aus 1 bis 5, jeder einmal | 6 und 7 sind im Dispatcher fest gesperrt (#508); andere Einträge stoppen das Wählen |
| `call_window_start`, `call_window_end` | `HH:MM`, zusammen, zwischen 08:00 und 18:00 Uhr, Ende mindestens 17 Minuten nach Beginn | Takt des Dispatchers (`DISPATCHER_SCHEDULE`); letzter Anruf 15 Minuten vor Ende, Lauf alle 2 Minuten |
| `sperrtage` | leer oder echte Kalendertage `JJJJ-MM-TT`, getrennt durch Komma, Semikolon oder Leerraum; gespeichert sortiert mit Komma | ein ungültiger Eintrag stoppt das Wählen |
| `max_parallel_calls` | ganze Zahl von 0 bis zur wirksamen Obergrenze | vorhandener Schalter aus `src/control.ts` |
| `max_attempts` | ganze Zahl von 1 bis 12 | [ADR-0016](../docs/adr/0016-wiederwahl-bei-nichterreichen.md) |

- **`retry_cycles` fehlt mit Absicht:** Der Dispatcher liest den Schlüssel nicht, nur Agent-Tools und „Leads aus Firmen“. Ein Test hält das fest.
- **Lesen:** eine Airtable-Anfrage, ohne den Grundstand, 60 Sekunden Zwischenspeicher je Worker-Instanz. Fehlt eine Zeile oder steht sie doppelt, nennt die Seite das; angelegt wird nichts.
- **Schreiben:** nur `POST /api/control` mit `confirm: true` und dem Origin-, JSON- und Token-Schutz der Schalter; nötig ist `AIRTABLE_WRITE_TOKEN`. `action: 'settings_save'` nimmt genau eine Gruppe (`values`) und den gesehenen Stand (`seen`). Reihenfolge: lesen, Stand prüfen, Eintrag im Fehler-Log mit altem und neuem Wert, erneut lesen, ändern. Passt der Stand nicht, folgt 409 `conflict`. Bleibt die Änderung nach dem Eintrag aus, stellt ein zweiter Eintrag das richtig.
- **Leitungen** gehen an die vorhandene Aktion `max_parallel_calls`; neu ist dort nur das freiwillige Feld `seen` (409 `conflict`). Die Karte „Steuerung“ schickt es nicht und verhält sich wie bisher.
- **Kein Durable Object:** Beginn und Ende des Fensters gehen immer beide in einem Airtable-Aufruf (ganz oder gar nicht), jeder andere Wert ist für sich gültig. Kein Zwischenstand kann das Wählen stoppen. Innerhalb einer Worker-Instanz laufen die Änderungen dieser Seite nacheinander, auch die der Leitungen; auf eine hängende oder abgebrochene Speicherung wartet die nächste höchstens 20 Sekunden (`INFLIGHT_WAIT_MS`). Das zweite Lesen vor dem Schreiben gibt es nur bei `settings_save`, nicht bei den Leitungen. Grenze: Speichern zwei Personen über verschiedene Instanzen im selben Augenblick, gilt der letzte Wert; er ist gültig, und beide Einträge stehen im Fehler-Log. Eine Sperre im Worker würde Änderungen direkt in Airtable ohnehin nicht abhalten.
- Tests: `test/settings.test.ts` (führt auch das „Gate“ aus dem Quelltext des Dispatchers mit den angenommenen Werten aus), Oberfläche in `test/client-errors.test.ts`.

## Leads suchen, anlegen, bearbeiten (#832)

Deployt am 2026-12-30. Auf der Seite „Leads“ (`src/lead-edit.ts`, `public/lead-edit.js`), ohne Airtable zu öffnen. Rahmen: [ADR-0029](../docs/adr/0029-verwaltung-airtable-interface-und-voice-control.md); Airtable bleibt die Datenbank.

- **Suche:** Firma, Nummer (ab fünf Ziffern) oder E-Mail. Mit Suchbegriff fragt die Seite per `POST /api/leads` (JSON `{q}`, nur vom eigenen Ursprung); der Begriff steht nie in Adresse oder Log. Nummer und E-Mail sucht Airtable selbst, je Suche eine Anfrage; die Antwort enthält nur die Leads, nicht die Kontaktdaten. Gelesen werden höchstens 100 Treffer; gibt es mehr, steht `incomplete` in der Antwort und ein Hinweis auf der Seite.
- **Herkunft:** `GET /api/lead/edit?id=…` liest Lead, Firma und die Stellenanzeigen frisch (höchstens drei Anfragen, höchstens 20 Anzeigen). Gezeigt wird `Leads.Anzeige`, sonst die Anzeigen der Firma. Telefon, E-Mail und Ansprechpartner kommen nur als „vorhanden“ oder „fehlt“.
- **Schreiben:** nur `POST /api/control` mit `confirm: true` und `lead_create`, `lead_update` oder `lead_unlock`. Änderbar sind nur `Firma`, `Telefon`, `E-Mail`, `Ansprechpartner` und `Rolle`; jedes andere Feld antwortet 400 `unknown_field`. Leere Felder heißen „unverändert“, leeren lässt sich ein Feld hier nicht. Ohne `AIRTABLE_WRITE_TOKEN` oder `PRICE_LOCK`: 503 `not_configured`.
- **Reihenfolge:** frisch lesen, Stand mit `seen` vergleichen (409 `conflict`), DNC und Doppelte prüfen, Eintrag im `Fehler-Log`, alles erneut prüfen, in einem Aufruf schreiben. Im Protokoll stehen Person, Record-ID, Feldnamen sowie Status und Gründe alt/neu, aber keine Firma, Nummer, E-Mail oder Person. Scheitert das Protokoll, wird nichts geschrieben. Bei einer Zeitüberschreitung wird nachgelesen und nie ein zweites Mal geschrieben; bleibt es offen, heißt es `change_unclear`.
- **DNC geht vor:** Geprüft werden der Lead (`DNC`, Status `dnc`), seine Firma, deren andere Leads und jeder Lead und jede Firma mit der alten oder neuen Nummer, E-Mail oder Firma. Ein Treffer lehnt alles ab (409 `lead_dnc`). Leads und Firmen ohne gespeicherten `Firmen-Schlüssel` (so legt „Inbound“ sie an) findet dieselbe Abfrage über den Namen. `Wählbar` wird auf diesem Weg nie eingeschaltet und `DNC` nie geschrieben.
- **Neue Nummer oder Firma:** `Wählbar` aus, `Rechtsgrundlage` leer, eine Freigabe verfällt, der Lead geht nach `needs_review` (Grund `changed_by_hand`). Eine Sperre bleibt Sperre, eine Ablehnung bleibt Ablehnung. Ohne bekannte Anzeige gilt wie in `lead-core.js` `blocked` mit `no_posting`, bei einer ausgeschlossenen Firma (`Firmen.Ausschlüsse`, Namensmuster und `sperrliste.json`) `blocked` mit `excluded_…`; beides gibt die Prüfung nicht frei. Bei einer neuen Firma werden `Anzeige`, `Anzeigen-Titel` und `Anzeigen-Datum` geleert, weil sie zur alten gehören. Alter der Anzeige, Größe und Lead-Regel rechnet erst der nächste Lauf von „Leads aus Firmen“. Eine andere Schreibweise derselben Firma (gleicher Schlüssel) ändert nur den Namen.
- **Laufender Anruf:** Solange `Reserviert bis` in der Zukunft oder `Letzter Versuch` keine 30 Minuten zurückliegt (längster erlaubter Anruf), bleiben Nummer, E-Mail und Firma gesperrt (409 `lead_in_call`), sonst träfe ein Sperrwunsch die neue Nummer.
- **Anlegen:** Firma und wählbare Nummer sind Pflicht. Gibt es schon einen Lead mit Nummer, E-Mail oder Firma, auch einen gesperrten: 409 `lead_duplicate` mit dessen ID. Eine bekannte Firma ohne Lead wird verknüpft, eine unbekannte angelegt; passt es zu mehreren Firmen oder die Nummer zu einer anderen: 409 `lead_company_unclear`. Normalisierung wie `lead-core.js` (Test vergleicht beide).
- **Entsperren:** nur eine Ablehnung aus der Prüfung (`review_rejected`), mit einem von drei Gründen, und nur zurück nach `needs_review`; nicht bei ausgeschlossener Firma oder ohne Anzeige. Alle anderen Sperren kommen aus den Regeln: 409 `lead_lock_fixed`. **Offen (Denis):** ob ein Mensch weitere Sperren aufheben darf und welche.
- **Nacheinander:** Alle Lead-Aktionen laufen über eine eigene Instanz (`leads`) der vorhandenen Klasse `PriceLock` ([ADR-0042](../docs/adr/0042-durable-object-sperre-fuer-preise.md)); keine neue Bindung, keine Migration. Ohne sie könnte ein Doppelklick zwei Leads ergeben.

Grenzen: Ein Import in n8n oder eine Handänderung in Airtable im selben Augenblick läuft nicht durch diese Sperre. Bei einem Firmenwechsel wird die Verknüpfung zur bisherigen Anzeige gelöst; ihre IDs stehen im Fehler-Log. **Offen (Denis):** ob ein Lead ohne Stellenanzeige überhaupt freigegeben werden darf; heute bleibt er gesperrt. Tests: `test/lead-edit.test.ts`, `client-errors.test.ts`.

## Kampagnen anlegen und bearbeiten (#831)

Deployt am 2026-12-30. Karte „Kampagne anlegen oder bearbeiten“ und Knöpfe je Kampagnenkarte auf der Seite **Verkauf → Kampagnen** (`public/campaign-edit.js`, `src/campaign-edit.ts`). Leitfäden (#839) und Preise (#840) haben eigene Seiten; das Formular verlinkt dorthin.

| Vorgang | Weg |
| --- | --- |
| Anlegen | `campaign_create`: `Status` ist immer `Entwurf`. Kampagnen-ID und das Häkchen `Testdaten` gibt es nur hier |
| Bearbeiten | `campaign_update`: nur geänderte Felder, dazu der gesehene Stand (`seen`, alle Felder und `Status`) |
| Pausieren, Fortsetzen | der vorhandene Schalter `campaign_status` aus `src/control.ts`, nur `Aktiv` ↔ `Pausiert` |

- **Feste Liste** (`FIELDS`): `Kampagne`, `Kampagnen-ID`, `Produkt`, `Ziel`, `Verantwortlich`, `Start`, `Ende`, `Priorität`, `Anteil Leitungen %`, `Tageslimit Anrufe`, `Inbound-Bezug`, `Inbound-Hinweise`, `Notiz`. Jedes andere Feld lehnt der Server mit 400 `unknown_field` ab, auch `Status`. Test, Start, Beenden und `Rechtsgrundlage` bleiben in Airtable, eigene Rufnummern sind #243. Eine hier angelegte Kampagne ruft deshalb niemanden an, bis jemand sie in Airtable freigibt.
- **Grenzen** wie `campaignOk` im Dispatcher und `agent/src/stepsales_agent/campaign.py`: Name 120, Produkt, Ziel und Inbound-Bezug je 600 Zeichen, höchstens 8 Inbound-Hinweise mit je 300; Priorität 1 bis 99, Anteil 0 bis 100, Tageslimit ganze Zahl ab 0; Ende nicht vor Start. Pflicht sind Name, Kampagnen-ID und Produkt.
- **Reihenfolge:** frisch lesen, Stand vergleichen (409 `conflict`), Eintrag im Fehler-Log, erneut lesen, in einem Aufruf schreiben. Bleibt die Änderung danach aus, stellt ein zweiter Eintrag das richtig. Der Schalter `campaign_status` liest seit #831 ebenfalls vor dem Schreiben noch einmal: „Fortsetzen“ überschreibt kein inzwischen gesetztes „Beendet“.
- **Personendaten:** Zu `Verantwortlich` und `Notiz` steht im Fehler-Log nur, dass sich das Feld geändert hat, ebenso bei jedem Text, der wie eine E-Mail-Adresse oder Telefonnummer aussieht. Als Telefonnummer gilt jede Folge ab 7 Ziffern, auch mit Trennzeichen (also auch eine Spanne wie `1500-2000`); reine Datumsangaben (`31.01.2027`, `2027-01-31`) bleiben lesbar. Eine Kampagnen-ID mit so einer Folge lehnt der Server mit `id_invalid` ab; steht sie schon in Airtable, nennt das Fehler-Log die Record-ID. Einen Namen in einem anderen Freitext erkennt der Worker nicht. Das Workers-Log nennt nur Feldnamen.
- **Kein doppelter Datensatz:** Airtable kennt keine eindeutigen Felder. Alle Aktionen laufen darum nacheinander durch das vorhandene Durable Object `PRICE_LOCK`, in der eigenen Instanz `campaigns`: keine neue Klasse, keine Migration. Derselbe Entwurf noch einmal ergibt „gibt es schon“, eine vergebene Kampagnen-ID 409 `campaign_exists`. Ohne Bindung oder `AIRTABLE_WRITE_TOKEN` 503 `not_configured`.
- **Formular:** Beim Speichern sind die Felder gesperrt; danach getippte Werte gingen sonst verloren. Der Fokus auf einem Knopf der Kampagnenkarten übersteht das Neuzeichnen.
- **Restfenster:** Eine Änderung direkt in Airtable oder durch den Kampagnen-Import genau zwischen dem zweiten Lesen und dem Schreiben sieht der Worker nicht.
- **Aufwand:** `GET /api/campaign?id=…` liest beim Öffnen des Formulars einen Datensatz (eine Anfrage, kein Zwischenspeicher). Speichern braucht 4 Anfragen, im Fehlerfall höchstens 6.
- Tests: `test/campaign-edit.test.ts`.

## Seite „Verbindungen“ (#845)

Deployt am 2026-12-30. Unter **Technik → Verbindungen** (`#setup`, Daten von `/api/setup`, `src/setup.ts`) steht je System „Verbunden“ oder der nächste Schritt in einfachen Worten. „Verbunden“ heißt nur: Ein lesender Abruf hat gerade geklappt. Schreiben, Anrufe und Zahlungen prüft die Seite nicht.

| System | Prüfung (nur lesend) |
| --- | --- |
| n8n, LiveKit, Stripe, Apify | Ergebnis der Karte „Systeme live“ (`src/live.ts`), samt ihrem Zwischenspeicher |
| Airtable | eine Anfrage an `Config`, dieselbe wie beim Live-Status (`src/status.ts`); während einer Pause nach einem Fehler keine. Geprüft wird nur `AIRTABLE_TOKEN`, nicht `AIRTABLE_WRITE_TOKEN` |
| Telegram | [`getChat`](https://core.telegram.org/bots/api#getchat) für den Zielchat; prüft Token und Chat zugleich und sendet nichts |
| R2 | ein Lesezugriff auf eine Datei, die es nicht gibt (`src/transcripts.ts`); „fehlt“ belegt, dass die Ablage antwortet |
| Langfuse | immer „Hier nicht prüfbar“: Die Schlüssel liegen nur am Agent, nicht im Worker |

- **Antwort:** je System nur `id` und `code` (`ok`, `not_configured`, `auth`, `no_chat`, `rate_limit`, `unreachable`, `error`, `unverifiable`), nie Schlüssel, Adressen oder Fehlertexte der Anbieter. Der Test dazu (`test/setup.test.ts`) legt je System Köder-Schlüssel an und lässt die Anbieter sie in Fehlern zurückgeben. Bei „Fehler“ stehen Status bzw. R2-Nummer ohne Fehlertext im Workers-Log (`airtable_config`, `transcript_store_read`, `setup_telegram`).
- **Aufwand:** höchstens 38 Subrequests je Prüfung, davon eine an Airtable; je Worker-Instanz höchstens eine Prüfung je `CACHE_TTL_SECONDS`. Die Seite antwortet auch, wenn Airtable fehlt oder ausfällt.
- **Zugang:** wie alle Seiten; das Service-Token für `/api/status` gilt hier nicht. Kein neues Secret.

## Generator: Typen, Feldlisten und einfache Formulare (#828)

`scripts/generate-schema.mjs` liest [`airtable/schema.json`](../airtable/schema.json) und erzeugt zwei Dateien, die nicht von Hand geändert werden:

- `src/generated/airtable-schema.ts`: Feldlisten (`SCHEMA_FIELDS`) und ein TypeScript-Interface je Tabelle (`SchemaRecord<'Leads'>` …).
- `public/generated/schema-forms.js`: `STEPSALES_SCHEMA_FORMS` mit einfachen Formularfeldern (Name, Eingabeart, Auswahlwerte) je harmloser Tabelle.

Ablauf im Ordner `dashboard`:

```bash
npm run generate:schema   # nach einer Schemaänderung neu schreiben
npm run check:schema      # prüft nur; CI wird rot, wenn die Dateien nicht zum Schema passen
```

`npm run check` führt `check:schema` mit aus; `test/schema-generator.test.ts` prüft zusätzlich eine geänderte Schema-Kopie, die Freigaben und die Formulargrenzen.

**Personen-, Schlüssel- und Gesprächsfelder** (E-Mail, Telefon, Ansprechpartner, Empfänger, Rechnungsanschrift, Tokens, Schlüssel, Session-IDs, Zusammenfassungen, Anrufhistorie und Ähnliches; Muster in `SENSITIVE_PATTERNS`) kommen ohne ausdrückliche Freigabe weder in die Typen noch in die Feldlisten oder Formulare. Freigegeben wird nur in [`schema-generator.json`](schema-generator.json) mit einem Eintrag `{ "table", "field", "approvedBy", "date", "reason" }` in `approvedSensitiveFields`; der Generator prüft Pflichtfelder, Datum (`JJJJ-MM-TT`), Begründung (mindestens 10 Zeichen), unbekannte Felder und Doppeleinträge.

**Einfache Formulare** entstehen nur für Tabellen in `SIMPLE_FORM_TABLES` (`Abfrageliste`, `Berufsgruppen-Berichte`, `Firmen`, `Fehler-Log`, `Mail-Vorlagen`, `Marketing-Aussagen`, `Suchbegriff-Vorschläge`, `Termine`). Alles, was Anrufe auslöst, Geld kostet oder Live-Systeme ändert (u. a. Config, Kanäle, Kampagnen, Leitfäden, Lead-Regeln, Aktionen, Anrufe, Angebote, Zahlungen, Quell-Läufe, Leads), bleibt Handarbeit. Berechnete Felder (Formel, Rollup, Lookup, `createdTime`, `lastModified*`) und Verknüpfungen/Anhänge stehen nicht im einfachen Formular.

## Oberfläche und Navigation (#826)

Die Oberfläche ist nach Bereichen geordnet: **Start** (`#overview`), **Verkauf** (Kampagnen, Leads, Termine, Preise und Ablauf), **Gespräche** (`#calls`), **Auswertung** (`#evaluation`, seit #834), **Einstellungen** (`#texts`, Texte seit #839; `#settings`, Anrufzeiten und Leitungen seit #846) und **Technik** (Lead-Suche, Fehler und Alerts, Berufsgruppen, Verbindungen). Am Rechner steht die Navigation in der Seitenleiste; bis 900 px liegt sie fest unten, mit Unterpunkten für Verkauf, Einstellungen und Technik.

**„Anrufe stoppen“** steht in der Kopfzeile auf jeder Seite und schickt denselben Schalter `dial_enabled = false` wie „Ausschalten“. Die volle Karte **„Steuerung“** mit den fünf Schaltern steht nur auf der Startseite. Die Startseite zeigt zuerst den Zustand in einem Satz, die Leitungen, die Liste **„Braucht dich“** (Leads in Prüfung, gesperrte Leads, offene Fehler, offene Vorschläge) und die Zahlen von heute; weitere Tabellen stehen unter **„Weitere Zahlen“**. Die Beschriftungen nennen keine Config-Schlüssel. Bis 900 px werden Tabellen mit Kopfzeile zu Karten: `labelTables()` in `public/app.js` setzt die Spaltenbeschriftung, `styles.css` formatiert. Hell/Dunkel, Sprache, Filter und native Bestätigungsdialoge bleiben wie bisher; alle Texte stehen in `public/i18n.js` in Deutsch, Englisch und Bosnisch. Test: `test/design.test.ts`.

- **Neuester Deploy:** 2026-12-30, 15:39 Uhr, von `main` `5116667c`, Version `095d6f71-f8ca-466e-801d-0b9d716d13b4` (Runbook, „Deploy-Verlauf“).
- **Früherer Stand (2026-12-17, 09:43 Uhr, in Cloudflare gelesen mit `wrangler deployments status`):** Läuft auf `https://vc.activi.io` hinter Cloudflare Access (erster Deploy 2026-12-01, 22:51 CET, Runbook). Aktiv ist zu 100 % Version `32bc8980-c99e-4936-a455-a6eab71063ca`, deployt am 2026-12-16, 14:10 Uhr, von `main` `40d0dea`: Stufen 1 bis 3, die Seiten je Bereich (#222, #284) und die Seite „Gespräche“ (#483), fünf Schalter (#360), Rückmeldung und Sperre der Schalter (#401, #452, #458), Link der Karte „Leads in Prüfung“ zum Airtable-Interface (#402). `AIRTABLE_WRITE_TOKEN` ist seit dem 2026-12-14, 21:05 Uhr gesetzt (Name am 2026-12-17 mit `wrangler secret list` gelesen); die Karte „Steuerung“ ist damit nicht mehr auf Anzeige beschränkt. Laut Runbook nicht geprüft: die Rechte des Tokens und ob ein Schalten klappt. Verlauf und Rücknahme: [`docs/runbooks/dashboard.md`](../docs/runbooks/dashboard.md), „Deploy-Verlauf“.
- **Laufzeit:** Cloudflare Worker mit statischen Dateien. Der Worker läuft vor jeder Datei (`run_worker_first`).
- **Zugang:** Cloudflare Access (Einmal-Code per E-Mail) davor; der Worker prüft das Access-Token zusätzlich selbst und lässt nur Adressen aus `ALLOWED_EMAILS` durch.

## Was es zeigt

| Bereich | Inhalt | Quelle in Airtable |
| --- | --- | --- |
| Wählbetrieb laut Config | Kill-Switch, Anrufzeit, Sperrtag, Takt des Dispatchers (Mo–Fr 8–18 Uhr, Europe/Berlin; #524), Testbetrieb mit Gründen | `Config`, `Kanäle` (anbietbarer Kanal, #219) |
| Leitungen | wirksame Zahl, belegt, frei; Hinweis, wenn der Wunsch über der Obergrenze liegt | `Config.max_parallel_calls`, `Config.max_parallel_hard_limit`, `Leads.Reserviert bis` |
| Anrufe | heute und letzte 7 Tage, Ergebnisse, Quote „abgehoben“, Quote „fehlgeschlagen“, Anrufe ohne Ergebnis | `Anrufe` |
| Warteliste | jetzt wählbar, später geplant, Rückrufe fällig, überfällig, geplant, Rückruf bei gesperrtem Lead, Zweittermine. „Jetzt wählbar“ zählt seit #524 wie der Dispatcher auch Tageslimit, Pflichtangaben der Kampagne und doppelte Nummern, seit #787 auch die Firmensperre aus gesperrten Leads (siehe „Spiegel des Dispatchers“) | `Leads`, `Kampagnen`, `Anrufe` |
| Leads in Prüfung (#288) | Leads mit `Eligibility Status` = `needs_review`: Zahl, Firma, Grund in Klartext, `Geprüft am`, mit Link zum Datensatz. Knöpfe „Freigeben“ und „Ablehnen“ (Abschnitt „Leads in Prüfung entscheiden“); die Karte verlinkt außerdem auf das Airtable-Interface, Seite „Leads in Prüfung“ (`INTERFACE_PAGES.review` in `src/airtable.ts`) | `Leads` |
| Vorschläge zu den Suchbegriffen (#284) | Zahl der offenen Vorschläge (`Status` = `vorgeschlagen`) mit dem Stand der Zahl und einem Link zur Seite „Berufsgruppen“. Nur Anzeige, kein Knopf; die Karte bleibt aus, solange keine Zahl gelesen werden konnte. Eigene Adresse `/api/jobgroups/open` | `Suchbegriff-Vorschläge` |
| Prüfliste | gesperrte Leads mit Fehlernotiz, mit Link zum Datensatz | `Leads` |
| Angebote, Zahlungen, nach der Zahlung | Anzahl je Status, offene Summen, Fristen, Abweichungen | `Angebote`, `Zahlungen`, `Leads.Status` |
| Leads nach Status | Verteilung | `Leads` |
| Fehler-Log | offene Einträge | `Fehler-Log` |
| Gesprächsqualität (#313, deployt am 2026-12-24) | Kachel „Gesprächsqualität“: letzte 7 Tage, getrennt nach ausgehend (alles außer `stepsales-inbound`) und eingehend, je Rolle Anzahl Anrufe (mit Daten), Median der Anruf-Mediane und größtes Anruf-Maximum der Antwortzeit in ms, Summe der Messwerte, Antworten der Agentin, Überlappungen, Tool-Fehler, Tool-Ausfälle. Ohne Messwert steht „–“, nie 0. Die Session-ID wird gelesen, aber nie ausgeliefert. Quelle `/api/quality` (eigene Abfrage von `Anrufe` mit den acht Qualitätsfeldern, eine zusätzliche Airtable-Anfrage je 60-Sekunden-Stand, nur wenn die Übersicht offen ist); fehlen die Felder in Airtable oder scheitert die Abfrage ohne früheren Stand, bleibt die Kachel aus, die Übersicht bleibt unberührt; ein früherer Stand bleibt mit Veraltet-Hinweis und Zeitangabe sichtbar. Median aus Anruf-Medianen, Maximum aus Anruf-Maxima; die Messwerte werden summiert | `Anrufe`: `LiveKit Session-ID`, `Antwortzeit Median ms`, `Antwortzeit Max ms`, `Antwortzeit Messwerte`, `Antworten Agentin`, `Überlappungen`, `Tool-Fehler`, `Tool-Ausfälle` (Vorschlag, in Airtable noch nicht angelegt) |

Der Filter „Alle / Echtdaten / Testdaten“ gilt für alles außer den Leitungen (gemeinsame Ressource) und der Seite „Auswertung“ (Testdaten bleiben dort immer draußen).

## Seiten (Issue #222, ADR-0029)

Erstmals deployt mit Version `32bc8980` vom 2026-12-16; neuester Deploy: oben. Nach der Anmeldung geprüft ist laut Runbook die Seite „Gespräche“ (2026-12-16); für die übrigen Seiten ist dort keine Kontrolle nach der Anmeldung eingetragen.

Die Navigation (am Rechner links, am Handy unten; seit #826 nach Bereichen geordnet) wechselt zwischen den Seiten (`PAGES` in `public/pages.js`; „Berufsgruppen“ kam mit #284, „Auswertung“ mit #834, „Verbindungen“ mit #845 dazu). Die Adresse merkt sich die Seite (`#campaigns`, `#leads`, `#schedule`, `#calls`, `#evaluation`, `#scraping`, `#alerts`, `#jobgroups`, `#setup`, `#texts`, `#pricing`, `#settings`; ohne Angabe die Startseite). Ändern lassen sich Werte auf „Kampagnen“ (#831), „Leads“ (#832), „Termine“ (#833), „Texte“ (#839), „Preise und Ablauf“ (#840) und „Anrufzeiten und Leitungen“ (#846), immer mit Rückfrage und Eintrag im Fehler-Log. Filter, Sprache und Design gelten auf jeder Seite (Filter nicht auf „Auswertung“).

| Seite | Inhalt | Quelle in Airtable | Adresse im Worker |
| --- | --- | --- | --- |
| Übersicht | wie bisher (Tabelle oben) | wie bisher | `/api/summary`, `/api/live` |
| Kampagnen | je Kampagne: Zustand, Zeitraum, Leads, Anrufe, Abgehoben, Angebote, Zahlungen; dazu Anrufe heute gegen das Tageslimit, Anteil Leitungen, offene Angebote und Zahlungen mit Summen, Aktionen, Gesprächsminuten und Kosten, je Zeile „gemessen“ oder „gerechnet“ ([Quelle jeder Zahl](../docs/runbooks/kosten-und-budget.md)). Eine Zeile „Ohne Kampagne“ zeigt den Rest, ohne Kosten. Dazu Kosten und Budget im Monat je Anbieter (#233) | `Kampagnen`, `Leads`, `Anrufe`, `Angebote`, `Zahlungen`, `Aktionen`, `Quell-Läufe`, `Config` | `/api/campaigns` |
| Leads (Suche nach Nummer, Anlegen, Bearbeiten, Herkunft: #832) | Suche nach Firma, Nummer oder E-Mail, Auswahl nach Status und Kampagne, höchstens 100 Zeilen. Ein Klick auf die Firma öffnet die Historie: Anrufe (Zeit, Art, Ergebnis, Dauer, Agent, Kampagne), Angebote, Zahlungen | `Leads`, `Anrufe`, `Angebote`, `Zahlungen`, `Kampagnen`, `Firmen`, `Stellenanzeigen` | `/api/leads`, `/api/lead?id=…`, `/api/lead/edit?id=…` |
| Lead-Suche (bis #826 „Scraping“) | Läufe des Monats, Anzeigen gelesen und gültig, Kosten in US-Dollar bzw. Credits, je Quelle; Lead-Regeln mit Limit je Lauf und Kostendeckeln; die neuesten 50 Läufe | `Quell-Läufe`, `Lead-Regeln`, `Kampagnen` | `/api/scraping` |
| Fehler und Alerts | offene Einträge nach Stufe, Quelle und Workflow; „Alert steht aus“ und „Alert gesendet“; erledigte Einträge der letzten 7 Tage | `Fehler-Log` | `/api/alerts` |
| Termine (#833) | Termine und Follow-ups mit Beginn, Dauer, Durchführung, Status und Lead; Anlegen, Verschieben, Erledigt/Absagen und Follow-up-Status mit Rückfrage und Protokoll im Fehler-Log. Termine in der Vergangenheit, an Sperrtagen oder außerhalb der Anrufzeiten und neue Termine für DNC-Leads werden abgelehnt. Liest keine `Empfänger`-E-Mail, keinen `Fehler`-Text und keinen `Kontext für Agent` | `Termine`, `Follow-ups`, `Leads`, `Config` | `/api/schedule` |
| Auswertung (#834) | je Kalendermonat (Config-Zeitzone) bezahlte Abschlüsse (Status `paid`, nach Zahlungsdatum), Umsatz, sichtbar getrennte Zahlungen ohne Zuordnung, Erstattungen und falsche Beträge; Agentenvergleich getrennt nach ausgehend/eingehend mit Vergleich zum Vormonat, Abschlussquote nach Anrufmonat, Rangliste nur bei genug Anrufen; Verlauf der letzten sechs Anrufmonate mit „noch offen“. Testdaten bleiben draußen | `Zahlungen`, `Angebote` (mit `Anruf`), `Anrufe` (Start, Agent, Typ, Testdaten), `Config.timezone` | `/api/evaluation?month=JJJJ-MM` |
| Preise und Ablauf (#840, Verkauf) | Aktive Kanäle (`Verkaufspreis netto` bearbeitbar, #896), Pakete und Einkaufspreise (Altbestand, nur Anzeige), Abfrageliste, Einreichungen (nur Eckdaten) | `Kanäle`, `Pakete`, `Einkaufspreise`, `Abfrageliste`, `Einreichungen`, `Fehler-Log` | `/api/pricing` |
| Texte (#839, Einstellungen) | Leitfäden (`Ziel`, `Einstieg`, `Fragen`, `Positionierung`, `Einwände`, `Verboten`), Mail-Vorlagen (`Betreff`, `Text`; Vorschau mit Beispieldaten, unbekannte Platzhalter blockieren Speichern), Marketing-Aussagen (`Aussage`). Ändern über `/api/control` (`text_save`, `text_restore`) mit Protokoll im Fehler-Log zuerst; voriger Stand im KV `WATCH_STATE` (`text_history:*`) | `Leitfäden`, `Mail-Vorlagen`, `Marketing-Aussagen`, `Fehler-Log`; KV `WATCH_STATE` | `/api/texts` |
| Anrufzeiten und Leitungen (#846, Einstellungen) | Anruftage, Anruffenster, Sperrtage, gleichzeitige Anrufe, Versuche je Lead; feste Liste, ändern über `/api/control` (`settings_save`, `max_parallel_calls`) mit Protokoll im Fehler-Log zuerst | `Config` (nur die sechs Schlüssel), `Fehler-Log` | `/api/settings` |
| Berufsgruppen (#284, nur Anzeige) | letzter Monatsbericht (Datenstand, Kurzfassung, Hinweis bei veralteten Daten), offene Vorschläge zu den Suchbegriffen mit Regel, Kampagne, Kennzahlen, Begründung und Verfallsdatum, Verlauf (angenommen, abgelehnt, verfallen, umgesetzt), aktive Suchbegriffe je Lead-Regel. Der Begriff führt zur Zeile in Airtable; angenommen und abgelehnt wird dort | `Berufsgruppen-Berichte`, `Suchbegriff-Vorschläge`, `Lead-Regeln`, `Kampagnen` | `/api/jobgroups` |

Nicht auf diesen Seiten: die Liste „Leads in Prüfung“ mit Freigabe (#288), die Schalter (#221); beide stehen auf der Startseite.

**Seite „Berufsgruppen“ (#284).** Drei Airtable-Anfragen, nur wenn die Seite offen ist, mit demselben Zwischenspeicher wie die anderen Seiten. Die drei Tabellen haben kein Feld `Testdaten`; der Filter Alle / Echtdaten / Testdaten ändert die Seite nicht. Lange Texte sind gekürzt (Kurzfassung 4.000 Zeichen, Begründung und Kennzahlen je 600, höchstens 200 Suchbegriffe je Regel). Die Seite schreibt nichts und hat keinen Knopf (ADR-0029: „Alles andere bleibt Anzeige“; Entscheidung von Denis vom 2026-12-10, 14:04 Uhr). Die Zahl der offenen Vorschläge steht auch auf der Übersicht (unten, „Zahl der offenen Vorschläge auf der Übersicht“).

Ein Lead, dessen Kampagne es nicht mehr gibt, zählt auf der Seite „Kampagnen“ und in der Auswahl „Ohne Kampagne“ der Seite „Leads“ gleich: als ohne Kampagne.

**Zustand einer Kampagne.** „Läuft“ und „Läuft im Test“ sind genau die Fälle, in denen der Dispatcher Leads der Kampagne wählen darf (`campaignRunsOn` in `src/summary.ts`, gleich dem Node „Select calls“ in `n8n/workflows/src/dispatcher.ts`): Status `Aktiv` (bei `Test` nur Testdaten-Leads), Start erreicht, Ende nicht vorbei, Rechtsgrundlage gesetzt. Jeder andere Zustand nennt den Grund, warum nicht gewählt wird. Ob die Kampagne einen gültigen Leitfaden hat, prüft nur der Dispatcher.

**Was die Seiten nicht zeigen.** Telefonnummern, E-Mail-Adressen, Ansprechpartner, Gesprächsinhalte (`Anrufe.Zusammenfassung`, `Leads.Anrufhistorie`), Suchbegriffe der Lead-Regeln, „Info für die Agentin“ der Aktionen und `Fehler-Log.Erledigt von`. Diese Felder werden nicht gelesen; Ausnahme seit #832: Nummer, E-Mail und Ansprechpartner eines geöffneten Leads, nur für „vorhanden“ und die Prüfung auf Doppelte und DNC; seit #837 `Zusammenfassung` und Transkript eines geöffneten Anrufs (Abschnitt „Anrufdetails“).

**Übernommene Regeln** (nicht neu festgelegt): „Abgehoben“ und die Quote wie in der Übersicht; offene Angebote und offene bzw. bezahlte Beträge wie in der Übersicht; das Tageslimit zählt wie der Dispatcher alle Anrufe der Kampagne mit Start am heutigen Tag (`Config.timezone`), auch Testdaten; eine Aktion gilt heute, wenn sie aktiv ist und der Tag im Zeitraum liegt (wie `dispatcher.ts` und `agent-tools.ts`); ein Alert steht aus bei offenen Einträgen der Stufen `error` und `critical` ohne „Alert gesendet“ (wie `alert.ts`); Reihenfolge der Kampagnen nach Priorität, dann Kampagnen-ID (wie die Zuordnung in `lead-core`).

Annahmen von Claude zu den Seiten, nicht vom Owner entschieden:

| Annahme | Wo |
| --- | --- |
| Eine Zahlung zählt zur Kampagne ihres Angebots (`Zahlungen.Angebot` → `Angebote.Kampagne`); `Zahlungen` hat kein eigenes Feld dafür. Der Filter gilt dabei wie in der Übersicht je Datensatz nach seinem eigenen Kennzeichen: Eine Zahlung ohne `Testdaten` zu einem Angebot mit `Testdaten` steht bei „Echtdaten“ unter der Kampagne des Angebots, das Angebot selbst nicht. **Offene Frage an den Owner** | `src/pages.ts`, `buildCampaigns` |
| Fehlt ein Betrag in Airtable, zeigt die Historie einen Strich, nie „0 €“. In den Summen je Kampagne zählt ein fehlender Betrag wie in der Übersicht als 0; die Karte nennt dann unter „Ohne Betrag in Airtable“, wie viele Datensätze das betrifft (offene Angebote ohne `Endpreis`, bezahlte Zahlungen ohne `Betrag erhalten`, offene Zahlungen ohne `Betrag erwartet`) | `src/pages.ts`, `moneyStats`, `buildLeadDetail` |
| Anrufe, Angebote und Zahlungen je Kampagne zählen über die ganze Laufzeit, nicht nur über 7 Tage | `src/pages.ts`, `buildCampaigns` |
| Eine Verknüpfung auf eine Kampagne, die es nicht mehr gibt, zählt unter „Ohne Kampagne“ | `src/pages.ts`, `buildCampaigns` |
| Die Summen der Seite „Scraping“ gelten für den Kalendermonat in `Config.timezone`; ein leeres Feld (zum Beispiel `Kosten USD` bei den bisherigen Apify-Läufen) erscheint als Strich, nie als 0 | `src/pages.ts`, `buildScraping` |
| Welche Lead-Regel ihren Monatsdeckel wie weit ausgeschöpft hat, wird nicht gezeigt: `Quell-Läufe` ist mit der Kampagne verknüpft, nicht mit der Regel | – |
| Alle Kampagnen stehen in jedem Filter (Alle, Echtdaten, Testdaten); der Filter gilt für die gezählten Leads, Anrufe, Angebote und Zahlungen. Eine Kampagne mit `Testdaten` trägt das Kennzeichen „Test“ | `src/pages.ts`, `buildCampaigns` |
| Ein Eintrag im Fehler-Log mit leerer oder unbekannter Stufe zählt unter „Info oder andere Stufe“, steht in der Liste mit seinem Wert aus Airtable und löst keinen Alert aus (`alert.ts` kennt nur `error` und `critical`) | `src/pages.ts`, `buildAlerts` |
| Die Historie folgt dem Filter: Gehört der Lead nicht zum gewählten Filter, gibt es keine Historie (der Worker antwortet 404, die Seite sagt es); Anrufe, Angebote und Zahlungen folgen ihrem eigenen Kennzeichen `Testdaten` | `src/pages.ts`, `buildLeadDetail` |
| Die Historie zeigt nur Eckdaten der Anrufe. `Leads.Anrufhistorie` wird nicht benutzt, weil der Inhalt der Formel `Anrufe.Log-Zeile` nicht in `schema.json` steht | `src/pages.ts`, `buildLeadDetail` |

### Seite „Gespräche“ (Issue #483, ADR-0035)

Reiter mit den neuesten Anrufen (höchstens 200, neueste zuerst): Zeit, Firma, Art, Ergebnis, Dauer, Agent, Kampagne. Die Anrufe kommen aus demselben Abruf wie für die Seite „Kampagnen“ (`/api/calls`, keine zusätzliche Airtable-Anfrage); neu gelesen wird nur das Feld `Call-ID`.

Je Anruf mit Call-ID gibt es „Lesen“: `/api/transcript?id=<Record-ID des Anrufs>` holt die Datei `transkripte/v1/<Call-ID>.json` aus dem R2-Bucket `stepsales-transkripte` (Bindung `TRANSCRIPTS`, EU). Format: [`docs/contracts/transkript-ablage.md`](../docs/contracts/transkript-ablage.md).

- **Stand 2026-12-30:** Die Leseseite ist seit dem 2026-12-16 deployt. Es legt noch niemand Transkripte ab: Der Workflow „Transkript ablegen“ ist in n8n inaktiv. `TRANSKRIPT_PERSONEN` ist nicht gesetzt, deshalb zeigt „Lesen“ jeder Person „Kein Zugriff“.
- Der Worker schreibt nie in den Bucket. Der Schlüssel entsteht aus `Anrufe.Call-ID`, nie aus der Anfrage; die Call-ID selbst geht nicht an die Oberfläche.
- Der Filter Alle, Echtdaten, Testdaten gilt auch hier: Ein Testgespräch ist unter „Echtdaten“ nicht lesbar.
- Jedes Öffnen steht im Log des Workers (`transcript_read`: E-Mail der Person, Record-ID des Anrufs, Zustand, Zahl der Einträge), ohne Inhalt.
- Fehlt die Bindung, bleibt die Liste und sagt „Transkript-Ablage ist nicht angeschlossen“.
- **Leserkreis (#180):** nur Adressen aus `TRANSKRIPT_PERSONEN` (Denis und Adel); alle anderen bekommen 403 `transcript_forbidden` und sehen „Kein Zugriff“, auch in der Auswertung unter „Anruf öffnen“. Abgewiesene Versuche stehen als `transcript_denied` im Log. Fehlt das Secret, liest niemand.
- Frist 90 Tage (#180): Löschregel am Bucket, noch nicht eingerichtet ([Runbook](../docs/runbooks/transkripte.md)). Offen (Denis, #4): Hinweis im Gespräch.

## Design und Sprache (Issue #86)

- **Aussehen:** Activi-Design aus [`dsactivi-2/CI-Desings`](https://github.com/dsactivi-2/CI-Desings) (Stand `c92eb27`), Variante Helltürkis, eine Stufe dunkler; Werte und Regeln in [`docs/design/voice-control-ux.md`](../docs/design/voice-control-ux.md). Schriften (Outfit, Inter, JetBrains Mono) und Lizenzen, auch die der Lucide-Icons, liegen in `public/fonts/`. Den Schriften fehlen č, ć, đ, š und ž, deshalb nutzt Bosnisch die Systemschrift.
- **Hell/Dunkel:** Knopf oben rechts. Ohne eigene Wahl startet die Standardansicht, auch auf einem dunkel eingestellten Gerät.
- **Sprache:** Deutsch, Englisch, Bosnisch, wählbar oben rechts. Alle Texte der Oberfläche stehen in `public/i18n.js`; ein Test prüft, dass kein Schlüssel fehlt und die Platzhalter übereinstimmen.
- **Voreinstellung je Person:** in `ALLOWED_EMAILS` hinter der Adresse, z. B. `a@example.com,b@example.com=bs`. Ohne Angabe Deutsch. Die eigene Wahl im Browser hat Vorrang und bleibt dort gespeichert (`localStorage`), ebenso das Design.
- **Nicht übersetzt:** Inhalte aus Airtable (Firmennamen, Fehlernotizen, Meldungen im Fehler-Log) und die Textantworten vor der Anmeldung (403/503).
- **Zahlen und Datum auf Bosnisch:** Chrome hat dafür keine eigenen Formatdaten und schreibt sonst englisch („Mon“, „€ 9,540“). Die Oberfläche prüft das Ergebnis und nimmt dann die kroatische Formatierung, die gleich aussieht („pon“, „9.540 €“).
- Der Server liefert Gründe und Fehler als Codes (`mode.reasonCode`, `mode.testOnlyReasons`, `source.code`); übersetzt wird in der Oberfläche. Ein neuer Code braucht einen Text in allen drei Sprachen.

## Systeme live (Stufe 2, #67)

Karte „Systeme live“, Quelle `/api/live` (`src/live.ts`), zwischengespeichert wie die Übersicht (`CACHE_TTL_SECONDS`, mindestens 15 Sekunden). Jede Quelle hat ihren eigenen Zustand: OK, „Nicht eingerichtet“ (Schlüssel fehlt), Zugriff abgelehnt, nicht erreichbar oder Fehler. Ein Ausfall wird nie als OK gezeigt.

| Quelle | Zeigt | Nötig |
| --- | --- | --- |
| LiveKit | aktive Räume, Teilnehmer, seit wann | `LIVEKIT_URL` (Variable), `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET` |
| LiveKit-Agents (#843, deployt am 2026-12-30) | je Agent laufende Version, Deploy-Zeitpunkt und Zustand der Produktion, in der LiveKit-Karte | dieselben drei Werte |
| n8n | Workflows mit Namen ab `N8N_NAME_PREFIX`: aktiv oder inaktiv, letzter Lauf, Fehler in 24 Stunden (`status=error` und `crashed`, geblättert) | `N8N_API_URL` (Variable), `N8N_API_KEY` |
| Apify | Verbrauch des Monats gegen das Limit | `APIFY_TOKEN` |
| Stripe | offene, überfällige und diesen Monat (nach Zahlungsdatum) bezahlte Rechnungen; Testmodus erkennbar | `STRIPE_API_KEY` |

Geblättert wird höchstens über 10 Seiten je Liste (2.500 Ausführungen, 1.000 bezahlte Rechnungen). Gibt es mehr, steht „mindestens“ vor der Zahl (#640).

**n8n-Workflows schalten und wiederholen (#842, deployt am 2026-12-30).** Die n8n-Karte zeigt „Einschalten“/„Ausschalten“ und „Fehlerlauf wiederholen“ nur bei Workflows aus `RELEASED_WORKFLOWS` (`src/workflows.ts`: ID, genauer Name, `switchable`, `retryable`; ohne Angabe nein). **Die Liste ist leer, die Auswahl ist eine offene Entscheidung des Owners;** bis dahin zeigt die Karte alle Workflows nur an und sagt das. „Fehler-Stopp“, „Zahlung“, „Löschfrist Leads“ und alles außerhalb von `N8N_NAME_PREFIX` lehnt der Server auch dann ab, wenn sie in der Liste stünden.

- **Weg:** `POST /api/control` mit `workflow_toggle` (`id`, `value`, `seen`: gesehener Zustand und Fassung) oder `workflow_retry` (`id`, `run`), immer mit `confirm: true`. Gelesen wird mit `N8N_API_KEY`, geschrieben nur mit dem eigenen `N8N_WRITE_API_KEY`; fehlt er, 503. Reihenfolge: frisch lesen (Abweichung: 409 `conflict`), Eintrag im Fehler-Log, Änderung, beim Schalten nachlesen. Einschalten veröffentlicht den zuletzt gespeicherten Stand, auch einen Entwurf. Ist das Ergebnis nicht belegt, heißt es `change_unclear`; die Karte zeigt das auch, wenn n8n gerade nicht lesbar ist.
- **Wiederholen:** nur ein fehlgeschlagener Lauf der letzten 24 Stunden genau dieses Workflows, kein Absturz (n8n begänne wieder beim Trigger), kein Handstart, keine Wiederholung und nur, solange der Workflow seitdem nicht wieder gelaufen ist (409 `newer_run`). Das Durable Object `WORKFLOW_LOCK` (`src/workflow-lock.ts`, eine Instanz je Workflow) merkt sich den Lauf dauerhaft vor dem Aufruf: Doppelklick, zwei Personen und eine verlorene Antwort lösen keinen zweiten Aufruf aus ([ADR-0044](../docs/adr/0044-durable-object-sperre-fuer-n8n-workflows.md)). Restrisiken: Runbook, „n8n-Workflows schalten“.
- **„Starten“ fehlt bewusst:** Die Doku der n8n-Schnittstelle nennt dafür keine Adresse.
- **Aufwand:** je Aktion höchstens 35 Subrequests im Durable Object, davon zwei an Airtable (nur das Fehler-Log).

**Versionen der Agents (#843, deployt am 2026-12-30).** `src/agent-versions.ts` ruft genau eine lesende Methode auf, `CloudAgent.ListAgents`, und liefert sie in `/api/live` als `agents`: ein Subrequest mehr (höchstens 36), keine Airtable-Anfrage. Es ist eine eigene Quelle neben denen des Wächters: Fehlt das Recht oder scheitert der Abruf, bleibt die LiveKit-Karte auf OK und zeigt nur „nicht lesbar“; Telegram, Alarmzentrale und Webhooks erfahren davon nichts. Die Version stammt aus den Produktions-Deployments, sonst vom Agent; Platzhalter von LiveKit gelten als unbekannt. Nicht am Live-Projekt geprüft. Recht, Quellen und Kontrolle: Runbook, „Stufe 2“.

**Agent auf die vorige Version zurücksetzen (#843, deployt am 2026-12-30, noch nicht freigegeben).** `src/agent-rollback.ts`, [ADR-0047](../docs/adr/0047-livekit-agenten-zuruecksetzen.md). Der Knopf erscheint erst, wenn der Owner das eigene Paar `LIVEKIT_ROLLBACK_API_KEY`/`LIVEKIT_ROLLBACK_API_SECRET` hinterlegt. Fehlt es oder ist es gleich dem Lese-Schlüssel: kein Knopf, 503 `not_configured`.

- **Weg:** `GET /api/agent-rollback?id=…` liest frisch laufende Version, Ziel und Gespräche; die Rückfrage nennt alles drei. Dann `POST /api/control` mit `agent_rollback` (`id`, `seen`: beide Versionen, `confirm: true`). Laufen Gespräche oder ist ihre Zahl nicht lesbar, fragt die Karte ein zweites Mal, und der Server verlangt `confirmCalls` (`running` oder `unreadable`), sonst 409. Die Zahl gilt für das ganze Projekt, nicht je Agent.
- **Ziel:** nur die beiden Agents der festen Liste, nur die unmittelbar vorige erfolgreiche, schon ausgerollte Version. 409 bei veraltetem Stand (`conflict`), laufendem Deploy (`rollout_running`: Zustand `Setting Up`, `Building` oder `Scheduling`, oder eine neuere, noch nicht ausgerollte Version), schon älterer Version (`already_rolled_back`) und jedem erkennbaren Zweifel (`previous_unclear`, auch bei Non-Production-Deployments). Ein früheres Zurücksetzen außerhalb von Voice Control ist nicht sicher erkennbar (ADR-0047, Restrisiko); die Rückfrage sagt das.
- **Reihenfolge:** Eintrag im Fehler-Log, Vermerk im Speicher, genau ein `RollbackAgent`, nachlesen. Unklar heißt `change_unclear` oder `rollback_pending` und wird nie automatisch wiederholt. Eigene Instanzen von `WORKFLOW_LOCK` je Agent verhindern zwei Schritte zurück; keine neue Migration.
- **Wirkung:** Schreibt keine `Config`, ruft weder n8n noch einen Dispatch auf und löst keinen Anruf aus. „Wählen aus“ bleibt, wie es ist. Höchstens 7 Subrequests im Durable Object, davon zwei an Airtable.

Fehlt ein Schlüssel, steht die Quelle auf „Nicht eingerichtet“. Woher die Schlüssel kommen und mit welchen Rechten: Runbook, „Stufe 2: Systeme live“.

## Live-Status (#794)

Aktiv seit 2026-12-25, Issue [#806](https://github.com/dsactivi-2/StepSales_v2/issues/806). Adresse `/api/status` (`src/status.ts`), nur `GET`/`HEAD`, Antwort `text/markdown; charset=utf-8` mit `Cache-Control: no-store`. Der Worker nimmt dort zusätzlich zu normalen angemeldeten Personen genau ein Cloudflare-Access-**Service-Token** ohne E-Mail an, das mit der Client-ID aus `STATUS_CLIENT_ID` (`authenticate(..., { allowService: true })` in `src/access.ts`; ohne diesen Wert keines); auf allen anderen Adressen bleibt es bei `email_missing`/403. Das Token wird nicht geloggt.

Inhalt (fest): Zeitstempel, n8n-Workflows aktiv/inaktiv mit Version und sieben feste `Config`-Schalter. `main`-Commit und offene GitHub-Issues je `Backlog N` (nur Zahlen) hängt die GitHub Action mit ihrem `GITHUB_TOKEN` an; der Worker fragt GitHub nicht. Es erscheinen keine Secrets, Firmen, Umsätze, Telefonnummern oder Gesprächsinhalte. Jede Quelle wird frisch gelesen; fällt eine aus, steht dort `nicht gelesen (Code)`, nie ein alter Wert.

GitHub Actions `live-status.yml` (Knopf, `gh workflow run live-status.yml`, alle 8 Stunden: 00:00, 08:00 und 16:00 UTC) ruft die Adresse mit dem Service-Token auf und schreibt den Text in das feste Issue „Live-Status“ (`dashboard/scripts/live-status.sh`). Beim ersten Lauf legt der Workflow es mit dem `GITHUB_TOKEN` an; dadurch startet kein OpenCode-Lauf, es hat kein `Backlog`-Label und hält keine Backlog-Stufe auf. Danach wird nur der Text desselben Issues überschrieben, nie ein Kommentar geschrieben. Einrichten und Rücknahme: [`docs/runbooks/dashboard.md`](../docs/runbooks/dashboard.md), „Live-Status“.

## Eigene Anmeldung mit WorkOS (#830)

Deployt am 2026-12-30, nicht eingerichtet. `src/login.ts`, aufgerufen von `authenticate` in `src/access.ts` ([ADR-0045](../docs/adr/0045-eigener-login-mit-workos.md)). Einrichten, Personen sperren, Störungen: Runbook, „Eigene Anmeldung mit WorkOS“.

- **Umschalter `LOGIN_PROVIDER`:** fehlt er, gilt Cloudflare Access wie bisher. `workos` schaltet um. Jeder andere Wert oder eine fehlende bzw. falsche `WORKOS_…`-Einstellung sperrt alles (503). Cloudflare Access bleibt vorerst davor (Abschalten: #847).
- **Ablauf:** `/auth/login` → AuthKit (Autorisierungscode, `state`, PKCE) → `/auth/callback` → immer `/`. Einen Parameter für ein anderes Ziel gibt es nicht. Nach der Anmeldung öffnet sich deshalb die Übersicht, nicht die zuletzt gewählte Seite.
- **Wer hineinkommt:** bestätigte Adresse in `ALLOWED_EMAILS`, Anmeldung mit Passwort, Mail-Code oder Passkey, zweiter Faktor eingerichtet (bei einem Passkey nicht nötig). Unternehmens-SSO, Google-, Microsoft- und andere fremde Konten sowie „Impersonation“ aus dem WorkOS-Dashboard werden abgelehnt.
- **Sitzung:** Cookie `__Host-vc_session` (`HttpOnly`, `Secure`, `SameSite=Lax`, verschlüsselt mit `WORKOS_COOKIE_KEY`). Jede Anfrage prüft Signatur, Aussteller, Anwendung (`client_id`), Ablauf und Alter des Zugriffstokens. Älter als fünf Minuten (`MAX_TOKEN_AGE_S`): WorkOS muss die Sitzung bestätigen. Ist WorkOS dann nicht erreichbar: 503, die Sitzung bleibt erhalten.
- **Sperren:** Adresse aus `ALLOWED_EMAILS` entfernen wirkt mit der nächsten Anfrage, sobald das Secret gesetzt ist. Eine in WorkOS beendete Sitzung wirkt nach höchstens rund fünf Minuten.
- **Abmelden:** Knopf oben (`public/logout.js`, nur mit eigener Anmeldung sichtbar), `POST /auth/logout` nur vom eigenen Ursprung; löscht das Cookie und beendet die Sitzung bei WorkOS. `__Host-vc_logout` merkt sich die ID der beendeten Sitzung, damit eine gerade laufende Erneuerung sie nicht wieder öffnet. Wurde das Cookie vorher kopiert, gilt es noch bis zu rund fünf Minuten.
- **Unverändert über Access-Service-Tokens:** `/api/status` (`STATUS_CLIENT_ID`) und `/mcp` (`AGENT_CLIENT_IDS`); dafür bleiben `TEAM_DOMAIN` und `POLICY_AUD` nötig.
- **Ohne Access (#847, vorgeschlagen; deployt, aber nicht eingerichtet):** eigene Schlüssel in `AGENT_KEYS`, Header `Authorization: Bearer …`. Der Name `live-status` gilt nur auf `/api/status`, jeder andere nur auf `/mcp` (`opencode` auch auf `/api/engineer`). Ohne `AGENT_KEYS` zählt der Header nicht. Kommt ein Schlüssel mit, entscheidet nur er, auch hinter Access. Umschalten: Runbook, „Cloudflare Access ablösen“.

## MCP-Zugang für Agenten (#835)

Deployt am 2026-12-30. Adresse `/mcp` (`src/mcp.ts`), nur lesend, nach MCP 2026-07-28 ohne SDK ([ADR-0043](../docs/adr/0043-mcp-zugang-fuer-agenten.md)). Einrichten, sperren, Störungen: Runbook, „MCP-Zugang für Agenten“.

| Werkzeug | Inhalt |
| --- | --- |
| `status` | Wählbetrieb laut `Config` (Zustand, Grund, Testbetrieb, Anrufzeiten) und Leitungen |
| `open_errors` | Offene Einträge im `Fehler-Log`: Zahl je Stufe, die neuesten 50 mit Record-ID, Zeit, Stufe, Quelle |
| `metrics` | Anrufe (heute, 7 Tage), Warteschlange, Leads, Angebote, Zahlungen und Onboarding als Zahlen, ohne Geldbeträge |
| `campaigns` | Record-ID, Status, Laufzeit, Grenzen und Anrufzahlen, höchstens 100 |

- **Zugang:** ein Service-Token je Agent, Name und Client-ID in `AGENT_CLIENT_IDS`. Fehlt die Liste oder ist sie fehlerhaft, ist `/mcp` zu (503). Agent-Tokens gelten nur auf `/mcp` (das des Agenten `opencode` auch auf `/api/engineer`, #844), Personen und das Token des Live-Status dort nicht.
- **Keine Personendaten:** Jede Antwort entsteht aus einer festen Feldliste. Firmen, Personen, Nummern, Mails, Transkripte, Kampagnennamen, Kampagnen-IDs (frei vergeben, könnten einen Namen enthalten) und Workflow-Namen sowie Texte aus dem Fehler-Log fehlen; unbekannte Auswahlwerte zählen als `other`.
- **Zahlen wie in der Oberfläche:** dieselben Funktionen, immer Echt- und Testdaten zusammen (`scope: all`).
- **Airtable:** Der Stand gilt für Agenten 15 Minuten je Worker-Instanz (`MCP_TTL_MS`), der Grundstand für alle vier Werkzeuge gemeinsam. Nach einer Änderung in Voice Control wird er in derselben Instanz verworfen, auch wenn gerade gelesen wird. `dataAt` nennt die Zeit der Daten; Zustände wie „läuft“, „hängen geblieben“ oder „Leitung belegt“ gelten für diese Zeit, nicht für den Moment der Anfrage; `stale: true` heißt, dass das letzte Lesen gescheitert ist, `truncated: true`, dass eine Abfragegrenze erreicht ist.
- **Grenzen:** 16 KB je Anfrage, 60 Anfragen je Agent und Minute (`MCP_LIMIT`), ungefähr und je Cloudflare-Standort.
- **Protokoll:** Workers-Logs, `mcp_access` mit Agent, Methode und Werkzeug, bei Ablehnung mit Code; höchstens 7 Tage. Nie Client-ID oder Inhalt.

## Wächter (#696)

`src/watch.ts`, Zeitplan alle 5 Minuten (`triggers` in `wrangler.jsonc`), unabhängig davon, ob das Dashboard offen ist.

| Prüft | Meldet | Wohin |
| --- | --- | --- |
| n8n, LiveKit, Stripe, Apify (dieselben Abfragen wie „Systeme live“; ohne Schlüssel keine Prüfung) | gestört in zwei Läufen hintereinander, danach „wieder in Ordnung“ | direkt an Telegram |
| „StepSales – Alert“: aktiv und letzter Erfolg höchstens 25 Minuten alt | wie oben, mit der Angabe, ob Airtable antwortet | direkt an Telegram |
| abgestürzte Workflows (`error`, `crashed`), ohne Läufe von Hand im Editor | ein Eintrag je Workflow und Tag, mit Ausführungs-ID und Link, ohne Fehlertext | `Fehler-Log`; „Alert“ schickt ihn weiter |

- Airtable fragt der Wächter nur, wenn „Alert“ keinen Erfolg hatte, etwas zu schreiben ist oder eine Erinnerung fällig ist (#895). Ein Ausfall von Airtable fällt deshalb erst nach rund 30 Minuten auf.
- Was gemeldet ist, steht im KV-Speicher `WATCH_STATE`. Scheitert Telegram oder Airtable, versucht es der nächste Lauf erneut.
- Nicht erkannt: ein Ausfall von Cloudflare oder Telegram, eine abgestürzte Agentin (der Wächter fragt den Zustand der Agents nicht ab).

### Alarmzentrale (#829)

Jede gemeldete Störung steht im selben KV-Speicher unter `incidents` als Eintrag mit Beginn, Ende (leer, solange andauernd), Zustand und Systemprotokoll; höchstens 30 Einträge, offene werden nie weggekürzt. Die Kennung ist aus Name und Beginn abgeleitet, damit Telegram-Links und Wiederholungen auf denselben Eintrag zeigen. Scheitert die rote Meldung, wird sie beim nächsten Lauf erneut versucht. Der Wächter schreibt `incidents`, `state`, `reports`, `reminder` und `open_incidents`; Aktionen ändern davon nur `open_incidents`.

- Die Seite „Fehler und Alerts“ zeigt die Einträge unter **Alarmzentrale** mit Dauer (aus Ende − Beginn, andauernd bis jetzt), Zustand und Protokoll.
- **Erledigt / Wieder öffnen**, **Zuweisen** und **Notiz** schreiben über `/api/control` (`action: 'watch_incident'`, mit `confirm: true`, Origin- und Inhaltsprüfung wie bei den Schaltern) je Änderung ein einzelnes Ereignis in einen eindeutigen KV-Schlüssel `ae:<id>:<zeit>:<uuid>`; beim Lesen werden die neuesten 20 Ereignisse je Eintrag gefaltet (gebündelt gelesen), ältere Schlüssel räumt die Aktion auf; Ereignisse weggekürzter Einträge löscht der Wächterlauf. Aktionen schreiben `ae:*` und ziehen bei Erledigt/Wieder öffnen `open_incidents` nach, nie `incidents`, `state` oder `reports`; so überschreiben sich Wächterlauf und gleichzeitige Aktionen auch in verschiedenen Worker-Isolates nicht, und ein Schreibfehler hinterlässt keinen halben Stand. Jede Änderung nennt die angemeldete Person; ein Airtable-Schreib-Token ist dafür nicht nötig. Ohne `WATCH_STATE`-Bindung antwortet die Aktion 503, die Seite bleibt lesbar. Ist der Speicher nicht lesbar, meldet die Seite `watchError` statt „keine Meldungen“.
- Telegram meldet weiter wie bisher und hängt an jede rote und grüne Meldung den Link `https://vc.activi.io/#alerts?entry=<id>`. Die Seite blendet die Seite zuerst ein, hebt den Eintrag aus `?entry=` hervor und scrollt beim Ankommen einmal dorthin.
- **Tagesberichte** (`reports`) entstehen beim Wächterlauf für den Berliner Kalendertag (begonnen, beendet, offen, Zeilen je Störung) und werden nur bei inhaltlicher Änderung neu geschrieben; höchstens 60 Tage bleiben unter „Tagesberichte“ nachlesbar, neueste zuerst. Die Tests stehen in `test/watch.test.ts` und `test/watch-center.test.ts`.

### Offene wichtige Fehler: Hinweis auf jeder Seite und Erinnerung (#895, deployt am 2026-12-30)

„Wichtig“ sind offene Einträge im Fehler-Log mit Stufe `critical` oder `error` (dieselbe Schwelle wie bei „Alert“) und nicht erledigte Wächter-Einträge, auch wenn die Störung vorbei ist.

- **Hinweis:** roter Balken über jeder Seite, bleibt beim Scrollen stehen, mit Anzahl und Link auf `#alerts`. Er verschwindet erst, wenn alles erledigt ist; bei einem Ausfall bleibt der letzte Stand stehen. Unabhängig vom Filter Echtdaten/Testdaten.
- **Daten:** `alarms` (`critical`, `error`, `watch`, `partial`) in jeder Seitenantwort, gezählt aus dem schon geladenen Grundstand und dem KV-Schlüssel `open_incidents`; dafür fällt keine Airtable-Anfrage an. Liegt in der Instanz kein höchstens 10 Minuten alter Grundstand, fehlt `alarms`; dann ruft die Oberfläche höchstens alle 10 Minuten `/api/summary` ab (nur auf Seiten ohne Grundstand, zum Beispiel „Anrufzeiten“ direkt geöffnet).
- **Erinnerung:** eine gesammelte Telegram-Nachricht alle 4 Stunden (`REMINDER_HOURS` in `src/watch.ts`), nur von 8 bis 20 Uhr Europe/Berlin, höchstens 10 Zeilen, nur System, Workflow und Zeit. Gelesen wird das Fehler-Log nur, wenn sie fällig ist: höchstens 3 Prüfungen am Tag mit je 1 bis 2 Anfragen. Die Zeit steht im KV-Schlüssel `reminder` und wird erst nach der Zustellung gemerkt; scheitert Telegram, versucht es der nächste Lauf (dann mit erneutem Lesen alle 5 Minuten). In Airtable wird nichts geschrieben.
- **Grenze:** Vom Wächter bleiben höchstens 30 Einträge; ältere beendete fallen weg, auch wenn sie nie erledigt wurden.

## Spiegel des Dispatchers (#524, M21)

`src/summary.ts` rechnet „Wählbereit“ und „jetzt wählbar“ nach den Regeln des Dispatchers (`n8n/workflows/src/dispatcher.ts`, Trigger, „Gate“ und „Select calls“). Seit #524 gehören dazu:

- **Takt:** Der Dispatcher läuft Mo–Fr von 8:00 bis 17:58 Uhr (Europe/Berlin). Reicht die Anrufzeit in Config weiter, zeigt die Kachel außerhalb davon „Pause“ mit dem Grund `outside_schedule`.
- **Tageslimit je Kampagne** (`Tageslimit Anrufe`, Anrufe von heute in `Config.timezone`): Ist es erreicht, zählen die Leads als „später geplant“; sind noch n Anrufe frei, sind höchstens n Leads „jetzt wählbar“.
- **Pflichtangaben der Kampagne** (`Kampagnen-ID`, `Kampagne`, `Produkt`, `Ziel`, wie `campaignOk`) und `Anteil Leitungen %` = 0: Leads der Kampagne sind nicht wählbar.
- **Doppelte Nummern:** Eine Nummer, auf der ein Gespräch läuft oder die ein anderer Lead in den letzten 20 Stunden gewählt hat, zählt als „später geplant“; zwei fällige Leads mit derselben Nummer zählen einmal. Dafür vergibt der Abruf je normalisierter Nummer eine laufende Zahl (`phoneGroups` in `src/airtable.ts`); die Nummer selbst verlässt den Abruf weiter nicht.
- **Firmensperre (#687, seit #787):** Ein Lead mit demselben Firmen-Datensatz, derselben Nummer oder demselben `Firmen-Schlüssel` wie ein gesperrter Lead (`DNC` oder Status `dnc`) ist nicht wählbar. Der Schlüssel zählt nicht, wenn `Prüfung Entscheidung` = `freigegeben`. Ein vereinbarter Rückruf eines solchen Leads zählt als „Rückruf bei gesperrtem Lead“.

`test/dispatcher-compare.test.ts` führt den Code der Nodes „Gate“, „Lead filter“ und „Select calls“ aus dem Dispatcher-Quelltext mit luxon aus und vergleicht je Szenario die Zahl der gewählten Leads mit dem Dashboard. Der Cron des Triggers und die Airtable-Formeln der Lead-Abfragen lassen sich nicht ausführen; der Test stellt sie nach und prüft, dass sie im Quelltext unverändert stehen. Ändert jemand den Dispatcher, schlägt dieser Test fehl, bis `summary.ts` nachgezogen ist.

**Nicht gespiegelt:** eine Firma, die nur in der Tabelle `Firmen` auf DNC steht, ohne gesperrten Lead (ebenfalls eine Airtable-Anfrage mehr je Abruf, Entscheidung Adel, 2026-12-24, #787; der Test hält die Abweichung fest; die Zahl ist zu hoch, bis „Leads aus Firmen“ die Sperre auf die Leads überträgt), ob die Kampagne einen gültigen Leitfaden hat (eigene Tabelle `Leitfäden`, eine Airtable-Anfrage mehr je Abruf; der Test hält die Abweichung fest), die Aufteilung der Leitungen bei `Anteil Leitungen %` über 0, der Stopp nach drei Fehlschlägen in Folge und die Reservierung. Fehlt der Leitfaden, zeigt das Dashboard einen Lead als „jetzt wählbar“, den der Dispatcher nicht wählt.

## Steuerung (Stufe 3, #221)

Karte „Steuerung“ (`src/control.ts`). Fünf Schalter: Wählbetrieb (`Config.dial_enabled`, ein und aus seit #510; ein gleichzeitiges Ausschalten gewinnt), Leitungen (`Config.max_parallel_calls`, 0 bis zur wirksamen Obergrenze), Kampagne (`Kampagnen.Status`, nur `Aktiv` ↔ `Pausiert`), Scraping (`Lead-Regeln.Scraping aktiv`), Hormon-Modul (`Config.hormones_enabled`, an und aus, nur wenn der Schlüssel genau einmal in Airtable steht; sonst zeigt die Karte nur einen Hinweis; #360; deployt am 2026-12-14). Jede Änderung fragt im Browser nach und steht danach im Fehler-Log (Stufe `info`, schon als erledigt markiert). Was nicht eindeutig geprüft werden kann, wird nicht geschrieben.

**Kill-Switch immer erreichbar (#524, M20).** „Ausschalten“ steht in der Zeile „Wählbetrieb“ immer da: bei „an“, bei „aus“ (neben „Einschalten“) und auch, wenn die Auswahl der Karte (`/api/control/options`) nicht lesbar ist. Dann zeigt die Karte nur diese Zeile mit dem Stand „unbekannt“. Die Karte lädt beim Start, nach jedem Klick, über „Aktualisieren“ und wenn der Tab wieder sichtbar wird. Im 60-Sekunden-Takt lädt sie nur, wenn die Übersicht eine Änderung an Wählbetrieb oder Leitungen zeigt oder der letzte Abruf der Auswahl gescheitert ist (`watchControl` in `public/app.js`): Ein fremder Kill-Switch steht so nach spätestens einem Takt in der Karte, ohne dass jeder Takt drei weitere Airtable-Anfragen kostet. Eine fremde Änderung an Kampagne, Scraping oder Hormon-Modul erscheint erst bei Tab-Rückkehr oder „Aktualisieren“. Steht `dial_enabled` doppelt in Config, setzt „Ausschalten“ jede Zeile auf `false` (vorher 409, G14); „Einschalten“ bleibt dann gesperrt (`config_key_duplicate`). Bei doppeltem Schlüssel liest der Worker nach dem Schreiben neu und schreibt, was dann noch nicht aus ist, ein zweites Mal (auch eine Zeile, die inzwischen dazukam). Erfolg meldet er nur, wenn jede Zeile auf `false` steht; sonst steht im Fehler-Log „nur zum Teil ausgeführt“, „nicht ausgeführt“ oder, nach einer Zeitüberschreitung, „Ausführung unklar“. Beim Teilstand antwortet der Worker mit `change_partial`, und die Karte fordert auf, „Ausschalten“ noch einmal zu drücken und Config zu prüfen.

Geschrieben wird nur mit dem eigenen Secret `AIRTABLE_WRITE_TOKEN`, getrennt vom Lese-Token `AIRTABLE_TOKEN`. Ohne ihn zeigt die Karte nur an, und `/api/control` antwortet 503. Grenzen und Reihenfolge der Schalter (erst der Eintrag im Fehler-Log, dann die Änderung; #364) stehen im Runbook, „Stufe 3: Steuerung“. `POST` nehmen außer `/api/control` und `/api/campaign-import` nur `/api/leads` (Suche), `/api/evaluation/ask`, `/mcp`, `/api/engineer` und mit eigener Anmeldung `/auth/logout` an, sonst gibt es nur `GET` und `HEAD`.

## Kampagne aus Datei anlegen (#245)

Karte deployt und eingerichtet am 2026-12-25 (Secrets gesetzt, Workflow in n8n aktiv). Karte auf der Seite „Kampagnen“ (`public/import.js`), Adresse `/api/campaign-import` (`src/campaign-import.ts`), mit demselben Schutz wie die Schalter. Ablauf: Datei wählen, „Prüfen“ (schreibt nichts), Vorschau, Rückfrage, dann „Entwurf anlegen“ oder, wenn es die Kampagne schon als Entwurf gibt, „Fehlendes ergänzen“. Überschreiben gibt es nicht.

Der Worker reicht die Datei an den n8n-Webhook „Kampagnen-Import“ weiter ([Vertrag](../docs/contracts/kampagnen-import.md)); geprüft und geschrieben wird dort. Wer auslöst, kommt aus der Anmeldung (`KAMPAGNEN_IMPORT_PERSONEN`), nie aus der Anfrage. Kommt auf einen Schreiblauf keine lesbare Antwort, heißt es „Ausgang unbekannt“, und vor dem nächsten Schreiben ist eine neue Prüfung nötig. Grenze: Der Knopf ist nur im eigenen Browser gesperrt; zwei Personen dürfen nicht gleichzeitig importieren. Einrichten: Runbook, „Kampagne aus Datei anlegen“.

## Leads in Prüfung entscheiden (#288, Schritt 2)

Deployt am 2026-12-22. `src/review.ts`, Adresse `/api/control` mit `action: 'review'`, also mit demselben Schutz und demselben `AIRTABLE_WRITE_TOKEN` wie die Schalter. Der Browser schickt mit, welche Gründe und welches `Geprüft am` er gezeigt hat (`seen`); passt das nicht mehr zum frisch gelesenen Lead, gibt der Worker nicht frei. Felder, Ablauf, Codes und Restlücken: Runbook, „Leads in Prüfung freigeben und ablehnen“, und ADR-0029.

Die Karte hat eine eigene Sperre (`state.reviewBusy`): Während eine Entscheidung läuft, bleibt „Ausschalten“ des Wählbetriebs bedienbar.

## Was es nicht zeigt

- Ältere Versionen der Agents und Non-Production-Deployments in LiveKit; dafür bleiben `lk agent status` und die LiveKit-Konsole (Runbook, „Stufe 2“). Laufende Version und Zustand stehen seit #843 in der LiveKit-Karte.
- Ob der Dispatcher gerade wählt. Die Kachel „Wählbetrieb laut Config“ zeigt, was `Config` und die Regeln des Dispatchers erlauben; ob der Workflow „Dispatcher“ aktiv ist, zeigt die n8n-Zeile der Karte „Systeme live“, sofern `N8N_API_KEY` gesetzt ist.
- Zahlungen aus Stripe in der Übersicht. Dort erscheinen sie so, wie sie in Airtable stehen; die Rechnungen aus Stripe zeigt nur die Karte „Systeme live“.
- Telefonnummern, E-Mail-Adressen, Gesprächsinhalte. Der Worker liest `Telefon` nur, um „Nummer vorhanden“ zu bestimmen, und verwirft den Wert.
- Zweittermine aus der Tabelle `Termine` (nur die Zahl der Leads im Status `second_call_scheduled`).

Angezeigt wird die wirksame Leitungszahl wie im Dispatcher-Quelltext: höchstens `max_parallel_hard_limit` (Standard 3, nie über 20, ADR-0020). Einstellen lässt sie sich in Airtable oder mit dem Schalter „Leitungen“ (Stufe 3).

## Regeln, die der Auswertung zugrunde liegen

„Jetzt wählbar“ und „Wählbetrieb“ spiegeln den Dispatcher (`n8n/workflows/src/dispatcher.ts`, Nodes „Gate“ und „Select calls“) und `airtable/schema.md`, Regeln 2, 3 und 10. **Ändert sich der Dispatcher, muss `src/summary.ts` mitgezogen werden**, sonst zeigt das Dashboard andere Zahlen, als gewählt wird.

Annahmen von Claude, nicht vom Owner entschieden:

| Annahme | Wert | Wo |
| --- | --- | --- |
| „Abgehoben“ = ein Mensch hat angenommen (alles außer `voicemail`, `no_answer`, `failed`) | – | `summary.ts`, `ANSWERED` |
| Quoten beziehen sich auf Anrufe mit Ergebnis | – | `callStats` |
| Rückruf gilt als überfällig nach | 60 Minuten | `CALLBACK_OVERDUE_MINUTES` |
| Angebot „läuft bald ab“ | Frist endet in höchstens 2 Tagen | `OFFER_EXPIRING_DAYS` |
| Anruf ohne Ergebnis gilt als hängen geblieben nach | `max_call_seconds` + 5 Minuten; Regel wie im Dispatcher: 60 bis 1800, leer, `0` oder keine Zahl → 600 (#640) | `stuckAfter` |

## Schutz der Airtable-Base

Airtable erlaubt [5 Anfragen pro Sekunde je Base](https://airtable.com/developers/web/api/rate-limits), über alle Tokens zusammen. Bei Überschreitung sperrt Airtable die Base 30 Sekunden, auch für den Dispatcher und die Agent-Tools während eines laufenden Gesprächs. Deshalb:

- alle Anfragen nacheinander, mindestens 350 ms Abstand (höchstens 3 pro Sekunde),
- Ergebnis 60 Sekunden zwischengespeichert, je Worker-Instanz,
- kein automatischer Wiederholversuch; nach einem 429 fragt das Dashboard 35 Sekunden nicht,
- Seitengrenzen je Tabelle (`MAX_PAGES` in `src/airtable.ts`, z. B. 2 000 Leads). Wird eine erreicht, zeigt das Dashboard „Abfragegrenze erreicht“ und die Zahlen sind Untergrenzen.

Im Testbetrieb sind das neun Anfragen je Abruf (seit #212 auch `Kampagnen`, um „jetzt wählbar“ wie der Dispatcher zu zählen; #524 liest dafür nur weitere Felder in denselben Anfragen). Mit vielen tausend Leads reicht dieser Ansatz nicht mehr; das ist vor dem Hochsetzen der Leitungen zu messen (Risiko in ADR-0019).

Die Seiten (#222) lesen ihre Tabellen nur, wenn die Seite offen ist, und halten sie ebenfalls 60 Sekunden. Die Übersicht bleibt bei neun Anfragen, solange es höchstens 100 Kampagnen gibt (heute 2).

Seit #222 liest der Grundstand **alle** Kampagnen, nicht nur `Aktiv` und `Test`, in fester Reihenfolge (nach `Kampagnen-ID`), je 100 eine Anfrage, höchstens 300. Bei 101 bis 200 Kampagnen sind es also zehn Anfragen, bei 201 bis 300 elf. Über 300 meldet das Dashboard „Abfragegrenze erreicht“ (Kampagnen) und liest die Kampagnen im Status `Aktiv` und `Test` zusätzlich eigens (eine bis drei Anfragen): Eine Kampagne, die gewählt werden kann, fehlt deshalb nie, und „jetzt wählbar“ bleibt richtig. Es fehlen dann nur Kampagnen in anderen Zuständen auf den Seiten. Erst über 300 Kampagnen im Status `Aktiv` oder `Test` könnte eine laufende fehlen; auch das steht dann unter „Abfragegrenze erreicht“.

Je Abruf einer Seite kommen dazu:

| Seite | zusätzliche Anfragen | Seitengrenze |
| --- | --- | --- |
| Kampagnen, Historie eines Leads | alle Anrufe (je 100 eine Anfrage) und `Aktionen` (1) | 2 000 Anrufe, neueste zuerst |
| Leads | keine | – |
| Scraping | `Quell-Läufe` (1 bis 2) und `Lead-Regeln` (1) | 200 Läufe, neueste zuerst |
| Fehler und Alerts | erledigte Einträge der letzten 7 Tage (1) | 100 Einträge |

**Kachel „Gesprächsqualität“ (#313, deployt am 2026-12-24).** Eigene Adresse `/api/quality?scope=…`, gebaut in `src/pages.ts` (`buildCallQuality`), gelesen in `src/airtable.ts` (`loadCallQualityExtra`). Sie fragt `Anrufe` der letzten 8 Tage mit den acht Qualitätsfeldern ab (eine Anfrage, je 100 Datensätze eine, höchstens 20 Seiten) und hält das Ergebnis wie die Seiten 60 Sekunden je Worker-Instanz. Die Übersicht (`/api/summary`) bleibt bei neun Anfragen (seit #840 mit Einreichungen); die Kachel wird beim Laden der Übersicht, beim Filterwechsel und mit „Aktualisieren“ geladen und kostet je 60 Sekunden eine zusätzliche Airtable-Anfrage. Die Felder sind in Airtable seit dem 2026-12-24 angelegt. Fehlt eines, lehnt Airtable die Abfrage mit 422 ab; `/api/quality` antwortet dann 200 mit `readable: false`, die Kachel bleibt verborgen, und die gemeinsame Pause der Base wird dabei nicht ausgelöst (kein Einfluss auf `/api/summary`). Die Antwort enthält nie die Session-ID, nur Zahlen und die Rollen `outbound`/`inbound`.

**Zahl der offenen Vorschläge auf der Übersicht (#284).** Eine Anfrage an `Suchbegriff-Vorschläge` (nur das Feld `Status`, Formel `{Status}='vorgeschlagen'`, höchstens 100 Zeilen; darüber steht „100+“), über die eigene Adresse `/api/jobgroups/open` und **höchstens alle 3 Stunden** je Worker-Instanz (`OPEN_PROPOSALS_TTL_MS` in `src/page-routes.ts`), auch nach einem Fehler (Entscheidung von Denis am 2026-12-14, 22:30 Uhr: alle 3 Stunden statt der vorgeschlagenen 15 Minuten). Die Vorschläge entstehen einmal im Monat; die Zahl kann deshalb bis zu 3 Stunden alt sein, auch nachdem in Airtable ein Vorschlag angenommen oder abgelehnt wurde. Die Karte nennt ihren Stand. Liest jemand die Seite „Berufsgruppen“, kommt die Zahl ohne weitere Anfrage von dort. Die Übersicht selbst (`/api/summary`) bleibt bei neun Anfragen. Bei einer Stunde Dashboard je Arbeitstag sind das rund 22 Anfragen im Monat (22 × 1), bei ganztägig offenem Dashboard (8 Stunden) rund 66 (22 × 3). Ein Fehler hier hält die Übersicht nicht auf; nur ein 429 löst die gemeinsame Pause aus. Die Oberfläche fragt ebenfalls höchstens alle 3 Stunden, außer über „Aktualisieren“.

**Ein Takt für alle Anfragen einer Worker-Instanz.** Der Abstand von 350 ms gilt seit #222 nicht mehr je Anfrage an den Worker, sondern für alle Airtable-Anfragen der Instanz zusammen: Grundstand, Seiten und jeder weitere Client aus `createClient` (`takeTurn` in `src/airtable.ts`). Zwei Personen oder zwei Seiten zur selben Zeit bleiben so zusammen bei höchstens drei Anfragen pro Sekunde; ihre Abrufe dauern dann entsprechend länger. Geteilt werden dabei nur Zeitpunkte, keine wartenden Aufgaben: Bricht eine Anfrage ab, hängt keine andere an ihr.

**Ein Abruf je Stand.** Liest eine Anfrage gerade den Grundstand oder die Zusatztabellen einer Seite, warten gleichzeitige Anfragen auf ihr Ergebnis, statt dieselben Tabellen noch einmal zu lesen (`src/inflight.ts`; benutzt von `currentRaw` in `src/index.ts` und `refresh` in `src/page-routes.ts`). Scheitert der Abruf, bekommen alle Wartenden denselben Fehler. Wird der laufende Abruf nicht fertig, zum Beispiel weil das Fenster geschlossen wurde, liest nach höchstens 20 Sekunden eine der wartenden Anfragen selbst.

Die Pause nach einem Fehler gilt gemeinsam: Scheitert eine Seite mit 429, fragt auch die Übersicht 35 Sekunden nicht; gemeldet wird der Fehler der längsten laufenden Pause. Die Oberfläche startet nie zwei Abrufe gleichzeitig; ein Seitenwechsel wartet auf den laufenden Abruf.

Was das **nicht** abdeckt:

- **Mehrere Worker-Instanzen.** Cloudflare kann denselben Worker in mehreren Instanzen und an mehreren Standorten starten. Sie teilen keinen Speicher: Takt, Zwischenspeicher, laufende Abrufe und Pause gelten je Instanz. Zwei Instanzen können zusammen über drei Anfragen pro Sekunde kommen.
- **Alles andere an derselben Base.** Die Grenze von Airtable (5 Anfragen pro Sekunde je Base, bei Überschreitung 30 Sekunden Sperre) teilt sich das Dashboard mit den n8n-Workflows, auch mit dem Dispatcher. Der Takt hält nur den Anteil des Dashboards klein.
- **Die Wartezeit bei einem langen Abruf.** Dauert ein Abruf länger als 20 Sekunden (sehr viele Leads oder Anrufe, langsames Airtable), liest eine wartende Anfrage zusätzlich selbst. Das kostet Anfragen, überschreitet durch den Takt aber nicht die Grenze je Sekunde.

Wer die Grenze sicher über alle Instanzen einhalten will, braucht einen gemeinsamen Zustand außerhalb des Workers (zum Beispiel ein Durable Object); das ist für den Takt nicht gebaut und wäre eine Architekturentscheidung. Seit #839 gibt es ein Durable Object `TEXT_LOCK` nur für die Serialisierung von Textaktionen (ADR-0041); es teilt den Takt nicht und ändert nichts an den Airtable-Aufrufen.

Zu beachten vor dem Echtbetrieb: Der Team-Tarif erlaubt 100.000 API-Aufrufe je Workspace und Monat (`airtable/schema.md`). Ein dauerhaft sichtbares Fenster auf der Übersicht verbraucht etwa 480 Anfragen je Stunde, auf der Seite „Kampagnen“ mit 2 000 Anrufen etwa 1 700. Das ist eine Rechnung, keine Messung. Wächst die Tabelle `Anrufe`, sollten Zählfelder an `Kampagnen` in Airtable die Abfrage aller Anrufe ersetzen; das wäre eine Schemaänderung und braucht ein „bestätige“.

Antwortet der Worker auf einer der Seiten mit einem Fehler ohne Airtable-Meldung, steht dort „Seite nicht geladen“ mit dem Status; scheitert das Zeichnen im Browser, steht dort „Seite nicht vollständig dargestellt“, und der Fehler geht in die Konsole. Fehlt `pages.js`, startet die Übersicht ohne Navigation (Runbook, „Störungen“).

Fällt Airtable aus, zeigt das Dashboard einen roten Hinweis. Gibt es ältere Daten, bleiben sie mit ihrem Zeitstempel stehen; gibt es keine, bleibt die Seite leer. Es erscheinen nie Nullen anstelle fehlender Daten.

## Aufbau

```
src/index.ts      Einstieg: Zugangsprüfung, /api/summary, /api/live, /api/me, /api/control, Sicherheits-Header, Zwischenspeicher
src/access.ts     Prüfung des Access-Tokens (jose), Adressliste, fail-closed; Schlüsselsatz von Access je Team-Domain auf Modulebene (#524)
src/login.ts      Eigene Anmeldung mit WorkOS: /auth/…, Cookies, Prüfung und Erneuerung der Sitzung; nur mit LOGIN_PROVIDER (#830)
src/airtable.ts   Lesender Airtable-Zugriff, Tabellen-IDs, Feldnamen, Seitengrenzen
src/summary.ts    Auswertung als reine Funktionen
src/live.ts       Karte „Systeme live“: LiveKit, n8n, Apify, Stripe, je Quelle mit eigenem Zustand (#67)
src/setup.ts      Seite „Verbindungen“: je System verbunden oder der nächste Schritt (#845)
src/agent-versions.ts  Version und Deploy-Zeitpunkt je LiveKit-Agent, nur lesend, außerhalb des Wächters (#843)
src/agent-rollback.ts  LiveKit-Agent auf die vorige Version zurücksetzen: feste Liste, eigenes Zugangspaar, Protokoll vor Änderung (#843)
src/watch.ts      Wächter im Zeitplan: Ausfälle an Telegram, abgestürzte Workflows ins Fehler-Log (#696), Webhook-Auslöser (#836)
src/webhooks.ts   Signierte Webhook-Aufträge bei Störungen, Wiederholung, Stundenobergrenze, Telegram-Hinweis (#836)
src/engineer.ts   Ingenieur-Agent: Durable Object ENGINEER_LEDGER (Auftragsbuch), Tagesgrenze, Rückweg der Diagnose /api/engineer (#844)
src/engineer-receiver.ts  Eigener Worker (wrangler.engineer.jsonc): prüft den Webhook, startet den GitHub-Lauf nur mit der Kennung (#844)
scripts/engineer-run.mjs  Schritte ohne Modell im GitHub-Lauf: buchen, lesen, prüfen, senden (#844)
src/pricing.ts    Preise und Ablauf: Kanäle, alte Pakete und Einkaufspreise, Abfrageliste, Einreichungen; Preisprotokoll und Prüfung (#840, #896)
src/evaluation-ask.ts  Fragen an die Auswertung: Abbildung auf eine feste Auswahl, Modellaufruf, Prüfung des Textes (#841)
src/ask-budget.ts Durable Object ASK_BUDGET: Monatskonto der Fragen, Höchstpreis vor dem Aufruf (#841)
src/price-lock.ts Durable Object PRICE_LOCK: führt Preisänderungen (#840) und in eigenen Instanzen Lead- (#832) und Kampagnenänderungen (#831) nacheinander aus
src/campaign-edit.ts  Kampagnen als Entwurf anlegen und bearbeiten: feste Feldliste ohne Status, Protokoll vor Änderung, Sperre über PRICE_LOCK (#831)
src/texts.ts      Texte verwalten: Vorschau, Platzhalterprüfung, Versionsschutz, Protokoll vor Änderung, Verlauf im KV (#839)
src/text-lock.ts  Durable Object TEXT_LOCK: führt Textaktionen je Zeile nacheinander aus (#839)
src/settings.ts   Anrufzeiten, Sperrtage, Versuche aus Config: feste Liste, Prüfung wie im Dispatcher, Protokoll vor Änderung (#846)
src/lead-edit.ts  Leads anlegen, bearbeiten, entsperren und Herkunft: DNC, Doppelte, Protokoll vor Änderung (#832)
src/workflows.ts  n8n-Workflows schalten, Fehlerläufe wiederholen: feste Liste (leer), Prüfung, Protokoll vor Änderung (#842)
src/workflow-lock.ts  Durable Object WORKFLOW_LOCK: je Workflow nacheinander, merkt sich wiederholte Läufe (#842)
src/control.ts    Karte „Steuerung“: fünf Schalter, Prüfung, Schreiben mit AIRTABLE_WRITE_TOKEN, Protokoll im Fehler-Log (#221)
src/review.ts     Leads in Prüfung freigeben und ablehnen: Prüfung an frischen Daten, Protokoll, Schreiben, Rücknahme (#288)
src/campaign-import.ts  Kampagnen-Import: reicht die Aufnahme-Datei an den n8n-Webhook weiter (#245)
src/pages.ts      Auswertung der Seiten Kampagnen, Leads, Scraping, Fehler und Alerts (#222), Auswertung (#834) und übrigen Seiten als reine Funktionen
src/page-routes.ts  Antworten der Seiten: /api/campaigns, /api/leads, /api/lead, /api/scraping, /api/alerts, /api/evaluation und weitere; Zwischenspeicher der Zusatztabellen
src/mcp.ts        MCP-Zugang für Agenten unter /mcp: vier lesende Werkzeuge, feste Feldliste, Protokoll (#835)
src/inflight.ts   Laufende Abrufe teilen: gleichzeitige Anfragen lesen dieselben Tabellen nur einmal
src/offline.ts    Nur lokal mit DEV_NO_AUTH=true: sperrt jeden Aufruf, der nicht an den eigenen Rechner geht (#1080)
public/           Oberfläche ohne Framework und ohne Build-Schritt (i18n.js: Texte, boot.js: Design und Sprache vor dem ersten Zeichnen,
                  app.js: Übersicht, pages.js: Navigation und die übrigen Seiten)
test/             Tests mit fiktiven Daten (node --test)
dev/              Lokaler Airtable-Ersatz mit fiktiven Daten
```

## Befehle (im Ordner `dashboard/`, Node ≥ 22.18, geprüft mit 22.23)

| Zweck | Befehl |
| --- | --- |
| Setup | `npm ci --ignore-scripts` |
| Tests | `npm test` |
| Typen erzeugen und prüfen | `npm run typecheck` |
| Beides | `npm run check` |
| Build ohne Deploy | `npx wrangler deploy --dry-run` |

Lokal ansehen, ohne echte Daten und ohne Anmeldung:

```
cp .dev.vars.example .dev.vars
npm run mock        # Terminal 1: Airtable-Ersatz mit fiktiven Daten
npm run dev         # Terminal 2: http://localhost:8787
```

Der lokale Airtable-Ersatz (`dev/mock-airtable.mjs`) kennt zwei Umgebungsvariablen (nicht in Worker-Secrets): `MOCK_PORT` wählt den Port (Standard `8799`), `MOCK_FAIL` lässt jede Anfrage mit diesem HTTP-Status antworten (Standard `0` = aus, zum Beispiel `MOCK_FAIL=429`).

`.dev.vars` ist git-ignoriert und wird nie deployt. `DEV_NO_AUTH=true` wirkt nur auf `localhost`. `npm run dev` startet deshalb mit `--local-upstream localhost`: Ohne das meldet Wrangler dem Worker die Adresse aus `routes`, und die lokale Ausnahme greift nicht. Mit `DEV_NO_AUTH=true` erreicht der Worker nur Adressen auf dem eigenen Rechner (`src/offline.ts`). Jeder andere Aufruf wird gesperrt und im Terminal als `offline_blocked` mit dem Hostnamen gemeldet, auch wenn ein echter Schlüssel eingetragen ist.

Schalter und Knöpfe lokal ausprobieren: `npm run dev -- --var AIRTABLE_WRITE_TOKEN:lokal`. In `.dev.vars` wirkt der Name nicht, weil Wrangler von dort nur die Pflicht-Secrets aus `wrangler.jsonc` lädt. Der Ersatz ändert nur seinen Speicher und kennt die Knöpfe der Karte „Leads in Prüfung“, nicht alle Schalter.

## Einstellungen

| Name | Art | Bedeutung |
| --- | --- | --- |
| `AIRTABLE_TOKEN` | Secret | Personal Access Token, nur Scope `data.records:read`, nur Base „StepSales“ |
| `TEAM_DOMAIN` | Secret | `https://<team>.cloudflareaccess.com` |
| `POLICY_AUD` | Secret | AUD-Tag der Access-Anwendung |
| `LOGIN_PROVIDER` | Secret, optional | `workos` schaltet die eigene Anmeldung ein (#830). Fehlt es: Cloudflare Access wie bisher. Jeder andere Wert: alles zu |
| `WORKOS_CLIENT_ID`, `WORKOS_API_KEY`, `WORKOS_ISSUER`, `WORKOS_COOKIE_KEY` | Secret, nur mit `LOGIN_PROVIDER` | Client-ID, API-Schlüssel, Aussteller laut OpenID-Konfiguration, eigener Zufallswert für die Cookies (32 Byte, base64url). Fehlt eines: alles zu |
| `STATUS_CLIENT_ID` | Secret, optional | Client-ID des Service-Tokens für `/api/status` (#794); fehlt sie, gilt dort kein Service-Token |
| `AGENT_CLIENT_IDS` | Secret, optional | Agenten für `/mcp` (#835): `name=client-id`, kommagetrennt. Name: Kleinbuchstaben, Ziffern, Bindestrich, keine Personennamen. Fehlt es oder ist ein Eintrag falsch oder doppelt: `/mcp` ist zu |
| `AGENT_KEYS` | Secret, optional | Eigene Schlüssel ohne Access (#847): `name=<SHA-256 des Schlüssels, hex>`, kommagetrennt, Namen wie bei `AGENT_CLIENT_IDS`; `live-status` ist der Live-Status. Fehlt es: kein Schlüssel gilt. Ein Eintrag falsch oder doppelt: 503 für alle, die mit Schlüssel kommen |
| `ALLOWED_EMAILS` | Secret | Kommagetrennte Adressen, die zugreifen dürfen; je Adresse optional die voreingestellte Sprache (`adresse=bs`, `=en`, `=de`) |
| `TRANSKRIPT_PERSONEN` | Secret, optional | Kommagetrennte Adressen, die Transkripte lesen dürfen (#180), zusätzlich zu `ALLOWED_EMAILS`. Fehlt es: niemand |
| `AIRTABLE_WRITE_TOKEN` | Secret, optional | Eigener Token mit `data.records:read` und `data.records:write`, nur Base „StepSales“; für alles, was Voice Control in Airtable ändert (Schalter, Leads in Prüfung und die Seiten mit Bearbeiten). Fehlt er: nur Anzeige |
| `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET`, `N8N_API_KEY`, `APIFY_TOKEN`, `STRIPE_API_KEY` | Secret, optional | Karte „Systeme live“ (Stufe 2). Fehlt einer: diese Quelle „Nicht eingerichtet“ |
| `N8N_WRITE_API_KEY` | Secret, optional | Eigener n8n-Schlüssel nur zum Schalten und Wiederholen (#842). Fehlt er: nur Anzeige, `/api/control` antwortet dafür 503 |
| `LIVEKIT_ROLLBACK_API_KEY`, `LIVEKIT_ROLLBACK_API_SECRET` | Secret, optional | Eigenes LiveKit-Paar nur zum Zurücksetzen der Agents (#843), nie der Lese-Schlüssel. Fehlt es: kein Knopf, `/api/control` antwortet dafür 503 |
| `OPENROUTER_API_KEY` | Secret, optional | Eigener OpenRouter-Schlüssel nur für Fragen an die Auswertung (#841). Fehlt er: Karte „nicht eingerichtet“, `/api/evaluation/ask` antwortet 503 |
| `OPENROUTER_MODEL` | Variable in `wrangler.jsonc` | Feste Modellkennung (#841), kein Geheimnis |
| `KAMPAGNEN_IMPORT_SECRET` | Secret, optional | Wert der n8n-Credential „StepSales Kampagnen-Import Secret“ (#245). Fehlt er: „noch nicht eingerichtet“ |
| `KAMPAGNEN_IMPORT_PERSONEN` | Secret, optional | Name für das Protokoll je Adresse, genau `Denis` oder `Adel`: `a@example.com=Adel,b@example.com=Denis` (#245). Fehlt die Adresse: nur prüfen |
| `ENGINEER_WEBHOOK_URL`, `ENGINEER_WEBHOOK_SECRET`, `ENGINEER_DIAGNOSIS_SECRET` | Secret, optional | Webhooks bei Störungen (#836) und Rückweg der Diagnose (#844). Fehlen sie: aus |
| `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID` | Secret, optional | Wächter (#696). Ohne sie schreibt er abgestürzte Workflows weiter ins Fehler-Log, meldet Ausfälle aber nur im Worker-Log |
| `AIRTABLE_BASE_ID`, `AIRTABLE_API_URL`, `CACHE_TTL_SECONDS`, `N8N_API_URL`, `N8N_NAME_PREFIX`, `LIVEKIT_URL` | Variable in `wrangler.jsonc` | keine Geheimnisse |
| `DEV_NO_AUTH` | Variable, immer `false` | nur `.dev.vars` setzt sie lokal auf `true` |

Pflicht sind nur `AIRTABLE_TOKEN`, `TEAM_DOMAIN`, `POLICY_AUD` und `ALLOWED_EMAILS` (`secrets.required` in `wrangler.jsonc`). Fehlt `TEAM_DOMAIN`, `POLICY_AUD` oder `ALLOWED_EMAILS`, antwortet der Worker auf alles mit 503 und liefert auch keine Oberfläche aus.

## Bekannte Grenzen

- Der Zwischenspeicher gilt je Worker-Instanz. Bei mehreren Instanzen kann es mehr als einen Abruf pro Minute geben. Mit zwei Nutzern unkritisch.
- Die Tests laufen in Node, nicht in der Workers-Laufzeit. Zusätzlich wurde der Worker lokal mit `wrangler dev` und nach dem ersten Deploy auf `vc.activi.io` geprüft (Runbook).
- Die Oberfläche hat keinen automatischen Browser-Test; sie wurde von Hand angesehen.
- Seiten (#222): Mit dem lokalen Airtable-Ersatz wurden alle fünf Seiten am 2026-12-10 in Chrome geöffnet (hell und dunkel, Deutsch, Englisch, Bosnisch, Suche, Historie, Filter, Seitenwechsel), ohne Fehler in der Konsole. Gegen das echte Airtable liefen die neuen Abfragen noch nicht; das geht erst mit dem Lese-Token nach dem Deploy (Runbook, „Seiten je Bereich“).
- Die Historie eines Leads nimmt die Anrufe aus der Abfrage aller Anrufe (höchstens 2 000, neueste zuerst). Darüber fehlen ältere Anrufe; die Historie sagt das dann.
- Die Seite „Leads“ sucht im geladenen Grundstand (höchstens 2 000 Leads). Darüber meldet das Dashboard „Abfragegrenze erreicht“, und die Suche findet nicht jeden Lead.
- `test/pages-worker.test.ts` prüft, dass jedes gelesene Feld in `airtable/schema.json` steht. Ob das Feld in Airtable noch so heißt, zeigt erst der Abruf.
- `package.json` legt `ws` per `overrides` auf 8.23.0 fest: Wrangler bringt über miniflare 8.21.0 mit, dafür meldet `npm audit` eine Lücke (GHSA-37g9-w4hg-h9qr). Betrifft nur die lokale Entwicklung. Kann entfallen, sobald Wrangler eine behobene Version mitbringt.
