# ADR-0049: Eigenes deutsches Formular nach dem Kauf

- **Status:** Vorgeschlagen (eigenes Formular und feste Adresse entschieden: Denis, 2026-12-29, #180; bestehende Zufalls-Token je Einreichung bleiben: Denis, 2026-12-30, #1034; Website mit `/angaben` veröffentlicht, Formular aus; n8n-Workflow nicht eingerichtet; Technik und Ablauf nach 30 Tagen sind ein Vorschlag); ergänzt ADR-0018
- **Datum:** 2026-12-29

## Kontext

Nach der Zahlung füllt der Kunde ein Formular aus ([ADR-0018](0018-rechnung-zahlung-und-onboarding.md)). Heute ist es ein n8n-Formular mit teils englischen Hinweisen („This field is required“). Seine Adresse steht in `Config.angaben_form_url`; wer `Config` ändern darf, kann den Link umlenken (`SECURITY.md`, N8). Der Link läuft nicht ab und trägt das Token in der Adresse.

Denis hat am 2026-12-29 entschieden (#180): eigenes, komplett deutsches Formular, Adresse fest im Quelltext. Wie es gebaut wird, ist ein Vorschlag von Claude.

## Entscheidung

- **Seite:** `https://stepsales.net/angaben`, statisch auf der vorhandenen Website, ohne fremde Skripte, mit eigener CSP.
- **Eingang:** ein kleiner Worker derselben Website (`POST /angaben/api`). Er begrenzt Größe und Häufigkeit und reicht die Anfrage mit eigenem Secret im Header `X-StepSales-Secret` an eine feste n8n-Adresse weiter.
- **Prüfen und Speichern:** eigener Workflow „Angaben-Formular“. Er liest die Fragen aus der `Abfrageliste`, prüft jede Antwort und Datei und speichert wie „Nach Zahlung“, mit derselben Vormerkung gegen doppeltes Absenden.
- **Link:** dasselbe Zufalls-Token je Einreichung wie heute (32 Hex-Zeichen), jetzt hinter „#“. Diesen Teil schickt der Browser nicht an den Server, er steht also in keinem Zugriffs-Log. Der Link gilt 30 Tage ab der letzten Mail (Einladung oder Erinnerung). **Entschieden (Denis, 2026-12-30, #1034):** Die bestehenden Token werden behalten; es gibt kein neues signiertes Token.
- **Umschalten:** `Config.angaben_formular_neu` = `true`. Der Schalter wählt nur zwischen zwei festen Adressen. Es ist immer nur ein Formular offen.

## Konsequenzen

- Alles deutsch, mit Fehlern am Feld; Eingaben bleiben bei einem Fehler stehen.
- Das n8n-Formular bleibt lauffähig und ist der Rückweg.
- Die Website hat erstmals Worker-Code und ein Secret. Der Satz „Es gibt kein Formular“ in der Datenschutzerklärung stimmt nach dem Einschalten nicht mehr und muss vorher geändert werden (Freigabe Denis).
- Fällt die Website oder n8n aus, ist das Formular nicht erreichbar; der Kunde wird gebeten, auf die Mail zu antworten.
- Die Speicherlogik steht bis zum Abschalten des alten Formulars in zwei Workflows.
- SVG ist als Upload ausgeschlossen, weil die Datei Skripte enthalten kann.
- Das kleine Restfenster bei gleichzeitigem Absenden desselben Links bleibt wie bisher: Airtable kennt keine Sperre.

## Offen

- Die Website ist seit 2026-12-30 mit `/angaben` veröffentlicht, das Formular ist aus (Stand 2026-12-30). Der n8n-Workflow ist nicht eingerichtet; Technik und Ablauf nach 30 Tagen sind weiter Vorschlag.
- Vor dem Einschalten: Datenschutzerklärung ändern (der Satz „Es gibt kein Formular.“ stimmt dann nicht mehr) und den Vorschlag für den neuen Absatz fachlich prüfen und freigeben lassen; das Pflicht-Häkchen (Frage 100) fachlich prüfen lassen (#487); außerdem stehen alle zehn aktiven Fragen der `Abfrageliste` noch auf `Platzhalter` = an.
- Einrichtung und Einschalten nach [`docs/runbooks/angaben-formular.md`](../runbooks/angaben-formular.md); jeder Schritt braucht „bestätige“.

## Verworfene Alternativen

- **n8n-Formular behalten:** Die englischen Hinweise stehen nicht in unserem Quelltext, und Denis hat ein eigenes Formular entschieden.
- **Browser ruft n8n direkt auf:** Das Secret stünde im Browser, und Größe und Häufigkeit wären nicht begrenzt.
- **Worker schreibt selbst nach Airtable:** ein weiterer Airtable-Schlüssel und eine zweite Stelle mit Geschäftslogik außerhalb von n8n.
- **Formular im Dashboard (`vc.activi.io`):** Es liegt hinter der Anmeldung für das Team.
- **Neues signiertes Token:** Das vorhandene Token ist zufällig und je Einreichung eindeutig; Ablauf und Status prüft der Server ohnehin in Airtable. Die bestehenden Token werden behalten (Entscheidung Denis, 2026-12-30, #1034).
