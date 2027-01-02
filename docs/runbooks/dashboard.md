# Runbook: Dashboard „Kommandozentrale“ (Voice Control, Stufen 1 bis 3)

- **Stand:** 2026-12-01, 23:00 CET. Das Dashboard läuft auf `https://vc.activi.io` (erster Deploy durch den Owner am 2026-12-01, 22:51 CET, Version `15526c77`). Dieses Runbook wurde dabei einmal ausgeführt; Abweichungen sind eingearbeitet.
- **Adresse:** `https://vc.activi.io` (Entscheidung des Owners im Chat, 2026-12-01, 22:38 CET).
- **Freigabe:** Deploy nur nach „bestätige“ des Owners oder von Adel (AGENTS.md §4). Für den ersten Deploy auf `vc.activi.io` liegt sie vor (Chat, 2026-12-01, 22:38 CET).
- **Code und Hintergründe:** [`dashboard/README.md`](../../dashboard/README.md), [ADR-0019](../adr/0019-monitoring-dashboard-und-alerts.md).
- **Spätere Stände:** Karte „Systeme live“ (Stufe 2, #67) und Karte „Steuerung“ (Stufe 3, #221) haben eigene Abschnitte unten. Zuletzt eingetragener Deploy: **2026-12-30, 15:39 Uhr (Europe/Sarajevo), von `main` `5116667c`, Version `095d6f71-f8ca-466e-801d-0b9d716d13b4`** (`wrangler deploy` 4.177.0 von Claude in der Sitzung von Adel; Freigabe Adel im Chat; #826, #233, #841; Rücknahme-Version `98b96080-5054-4057-a9e2-f84c5b61a181`; siehe „Deploy-Verlauf“). Davor: **2026-12-30, 02:43 Uhr (Europe/Sarajevo), von `main` `6ec30480`, Version `98b96080-5054-4057-a9e2-f84c5b61a181`** (Freigabe Denis im Chat; #794; siehe „Deploy-Verlauf“). Davor: **2026-12-30, 01:28 Uhr (Europe/Sarajevo), von `main` `93189e9f`, Version `e94069fe-64ee-405c-a52d-88c3d51cc5b9`** (`wrangler deploy` 4.177.0 von Claude; Freigabe Denis im Chat; #895; siehe „Deploy-Verlauf“). Davor: **2026-12-29, 16:01 Uhr (Europe/Sarajevo), von `main` `6b82e75d`, Version `83732e19-3415-49f3-9f77-bb10f257f40f`** (`wrangler deploy` 4.177.0 von Claude in der Sitzung von Adel; Freigabe Adel im Chat; #895; `wrangler rollback` auf ältere Versionen geht nicht mehr, siehe „Rollback“; siehe „Deploy-Verlauf“). Davor: **2026-12-25, 13:14 Uhr (Europe/Sarajevo), von `main` `140282b`, Version `b6733d6d-c88d-4226-ba16-0b7ca4fa4d62`** (`wrangler deploy` 4.173.1 von Claude in der Sitzung von Adel; Freigabe Adel im Chat; enthält #794 Live-Status; Rücknahme-Version `8c1cc60c-86ca-4330-b145-728e0fd7a9ae`; Wächter im Log geprüft; siehe „Deploy-Verlauf“). Davor: **2026-12-25, 11:03 Uhr (Europe/Sarajevo), von `main` `cbf32f7`, Version `3cdf265e-44dc-409b-9158-d9d60dfb18cb`** (`wrangler deploy` 4.173.1 von Claude in der Sitzung von Adel; Freigabe Adel im Chat; enthält #788 „Kampagne aus Datei anlegen“ (Secrets danach gesetzt) und #789; Rücknahme-Version `e56d1e79-1ea3-4158-87d6-d9824f17337b`; Wächter im Log geprüft; Seite nach der Anmeldung nicht geprüft; siehe „Deploy-Verlauf“). Davor: **2026-12-24, 12:07 Uhr (Europe/Sarajevo), von `main` `a9d44f0`, Version `e56d1e79-1ea3-4158-87d6-d9824f17337b`** (`wrangler deploy` 4.173.1 von Claude in der Sitzung von Adel; Freigabe Adel im Chat; enthält die Kachel „Gesprächsqualität“ #313; Rücknahme-Version `b96c7e06-dd17-4bd1-abcc-0915d088e05b`; Wächter im Log geprüft; Seite nach der Anmeldung nicht geprüft; siehe „Deploy-Verlauf“). Davor: **2026-12-23, 15:10 Uhr (Europe/Sarajevo), von `main` `719ce9e`, Version `b96c7e06-dd17-4bd1-abcc-0915d088e05b`** (`wrangler deploy` 4.173.1 von Claude in der Sitzung von Adel; Freigabe Adel im Chat; enthält den Wächter #696; Rücknahme-Version `182ccb7f-e3e3-42d2-aee4-f24e9ad6e164`; Wächter im Log geprüft und Probe-Nachricht gesendet; Seite nach der Anmeldung nicht geprüft; siehe „Deploy-Verlauf“). Davor: **2026-12-22, 16:21 Uhr (Europe/Sarajevo), von `main` `1e114a0`, Version `182ccb7f-e3e3-42d2-aee4-f24e9ad6e164`** (`wrangler deploy` 4.173.1 von Denis am Mac; enthält #524 und #608; Rücknahme-Version `809aee12-385b-4f74-ac7d-71292fdb8d12`; in Cloudflare gelesen: 100 %; nach der Anmeldung nicht geprüft; siehe „Deploy-Verlauf“). Davor: **2026-12-19, 03:16 Uhr (Europe/Sarajevo), von `main` `324b5dd`, Version `809aee12-385b-4f74-ac7d-71292fdb8d12`** (`wrangler deploy` 4.173.1 von Denis am Mac; Freigabe Denis, Chat, 2026-12-19, 00:45 Uhr, #508; enthält #508 Sperrtage und Wochenende sowie #529 `call_days_invalid`; Rücknahme-Version `32bc8980-c99e-4936-a455-a6eab71063ca`; vor dem Deploy `npm run check` 271 pass / 0 fail; nach der Anmeldung nicht geprüft; siehe „Deploy-Verlauf“). Davor: 2026-12-16, 14:10 Uhr, von `main` `40d0dea`, Version `32bc8980-c99e-4936-a455-a6eab71063ca` (`wrangler deploy` von Claude in der Sitzung von Adel; Freigabe Adel im Chat; enthält #483, Seite „Gespräche“; Rücknahme-Version `eced0dce-5329-4529-a5cb-e336c9724d5d`; nach der Anmeldung geprüft: Seite lädt, sechs Test-Anrufe, „Lesen“ meldet „kein Transkript“; siehe „Deploy-Verlauf“). Davor: 2026-12-15, 16:20 Uhr, von `main` `d1689e8`, Version `eced0dce-5329-4529-a5cb-e336c9724d5d` (`wrangler deploy` von Claude in der Sitzung von Adel; Freigabe Adel im Chat; enthält #458; Rücknahme-Version `107f0141-cccf-409c-8b36-8e67b9d50136`; nach der Anmeldung nicht geprüft; siehe „Deploy-Verlauf“). Davor am selben Tag: 15:31 Uhr, von `main` `7196384`, Version `107f0141-cccf-409c-8b36-8e67b9d50136` (ebenso von Claude, Freigabe Adel im Chat; enthält #455; Rücknahme-Version `f66836c5-9f83-4aa1-a7b5-ac4722cd1cfa`), und 14:19 Uhr, von `main` `c7422c3`, Version `f66836c5-9f83-4aa1-a7b5-ac4722cd1cfa` (ebenso von Claude, Freigabe Adel im Chat; enthält #452; Rücknahme-Version `9e99c31b-7a01-4ab1-9d36-38a9a2908537`). Davor: 2026-12-14, 23:40 Uhr (Europe/Sarajevo), von `main` `eb0b0b5`, Version `9e99c31b-7a01-4ab1-9d36-38a9a2908537` (`wrangler deploy` 4.173.1 von Denis am Mac; Freigabe Denis, Chat, 22:21 Uhr für #401 und #402, 23:17 Uhr mit #403). Enthält #401, #402, #403 und #416 (`observability.issues`). Rücknahme-Version: `52ef4d6b-aa87-443c-8052-3bd13de48e1a`. In Cloudflare gelesen um 23:41 Uhr: 100 %, 10 Secrets inklusive `AIRTABLE_WRITE_TOKEN`, 7 Variablen, `ASSETS`, Observability mit Logs, Traces und Issues an. Einzelheiten unter „Deploy-Verlauf“.

## Auslöser

- Erster Deploy nach Freigabe.
- Neue Version des Dashboards (PR auf `main` gemergt).
- Zugang ändern (Person dazu oder weg).
- Störung: Dashboard zeigt einen roten Hinweis oder ist nicht erreichbar.

## Was eingerichtet ist (2026-12-01, von Claude über die Cloudflare-API, im Konto des Owners)

| Was | Stand |
| --- | --- |
| Worker `stepsales-dashboard` | zuerst als Platzhalter (immer 503) angelegt, seit 22:51 CET der echte Stand |
| Adresse `vc.activi.io` | als eigene Domain am Worker, mit Zertifikat; `workers.dev` und Vorschau-Adressen aus |
| Access-Anwendung „StepSales Kommandozentrale (vc.activi.io)“ | Self-hosted, Anmeldung nur per Einmal-Code, Sitzung 24 Stunden |
| Access-Regel „StepSales Dashboard – Zugang“ | wiederverwendbare Regel, lässt genau zwei Adressen zu (Denis, Adel); die Adressen stehen nur in Cloudflare |
| Secrets `TEAM_DOMAIN`, `POLICY_AUD`, `ALLOWED_EMAILS` | gesetzt |
| Secret `AIRTABLE_TOKEN` | vom Owner hinterlegt (eigener Token nur mit Leserecht) |

Geprüft nach dem ersten Deploy (2026-12-01, 22:53 CET):

| Prüfung | Ergebnis |
| --- | --- |
| `/`, `/app.js`, `/styles.css`, `/api/summary` ohne Anmeldung, auch mit gefälschtem Token-Header und per POST | Weiterleitung zur Access-Anmeldeseite |
| `workers.dev`-Adresse | 404 |
| Anmeldung des Owners mit Einmal-Code | Dashboard mit Datenstand und eigener Adresse |
| Zahlen gegen Airtable | 6 Leads im Status „new“, keiner wählbar; `dial_enabled` false → „Gestoppt“; 1 Leitung; `max_attempts` 5; kein Anruf in 7 Tagen; Fehler-Log leer: stimmt überein |
| Workers-Logs | `airtable_refresh` mit `ok: true`, 7 Anfragen; kein `access_denied` |

Bekannte Kleinigkeit: `/favicon.ico` antwortet 404 (kein Symbol hinterlegt).

Die Sitzungsdauer von 24 Stunden ist eine Annahme von Claude und in der Access-Anwendung änderbar.

## Erster Deploy

### 1. Airtable-Token anlegen und hinterlegen (Owner)

Anlegen ([Airtable-Anleitung](https://support.airtable.com/articles/9934989703-creating-personal-access-tokens)):

1. <https://airtable.com/create/tokens> öffnen, „Create token“.
2. Name: z. B. „StepSales Dashboard (nur lesen)“.
3. „Add a scope“: nur `data.records:read`.
4. „Add a base“: nur die Base „StepSales“.
5. Token erstellen und sofort kopieren. Airtable zeigt ihn nur einmal.

Nicht den Token von n8n wiederverwenden: Der darf schreiben.

Hinterlegen ([Cloudflare-Anleitung](https://developers.cloudflare.com/workers/configuration/secrets/)):

1. Cloudflare-Dashboard → Workers & Pages → `stepsales-dashboard` → Settings.
2. Unter „Variables and Secrets“ auf „Add“.
3. Type „Secret“, Variable name `AIRTABLE_TOKEN`, Value: der Token.
4. Im selben Fenster auf „Deploy“. Dieser Knopf speichert nur das Secret; er ist nicht der Deploy aus Schritt 2.

Der Token gehört nur an diese Stelle: nicht in den Chat, nicht ins Repo, nicht in ein Issue.

Reihenfolge beachten: erst den Token hinterlegen, dann Schritt 2. `wrangler deploy` bricht ab, solange ein Pflicht-Secret fehlt.

### 2. Worker deployen

```
cd dashboard
npm ci --ignore-scripts
npm run check
npx wrangler deploy
```

Wrangler meldet, wenn die Einstellungen am Worker von `wrangler.jsonc` abweichen (beim ersten Deploy wegen des Platzhalters, später nach jeder Änderung im Cloudflare-Dashboard), und fragt „Would you like to continue?“. Mit Ja bestätigen: Der Stand aus dem Repo gilt, die Secrets bleiben. Ist Wrangler nicht angemeldet, öffnet es den Browser zur Anmeldung im Cloudflare-Konto.

Auf einem frischen Konto ohne die Einrichtung oben antwortet der Worker nach diesem Schritt auf alles mit **503**, bis Schritt 3 und 4 erledigt sind. Das ist gewollt.

### 3. Cloudflare Access einrichten (für `vc.activi.io` erledigt)

Einmalig: Zero Trust → Integrations → Identity providers → „One-time PIN“ hinzufügen ([Doku](https://developers.cloudflare.com/cloudflare-one/integrations/identity-providers/one-time-pin/)).

Dann je nach Adresse ([Doku](https://developers.cloudflare.com/workers/configuration/cloudflare-access/)):

- **`workers.dev`:** Workers & Pages → `stepsales-dashboard` → Tab „Access“ → „Protect this Worker behind Access“ → „All traffic“ → Regel anlegen, die nur die zwei E-Mail-Adressen zulässt.
- **Eigene Domain:** Zero Trust → Access → Applications → Self-hosted-Anwendung mit dem Hostnamen, Regel wie oben.

Danach in der Access-Anwendung unter „Additional settings“ den **Application Audience (AUD) Tag** kopieren. Die Team-Domain hat die Form `https://<team-name>.cloudflareaccess.com`.

### 4. Secrets setzen (für `vc.activi.io` bis auf `AIRTABLE_TOKEN` erledigt)

Jeder Befehl fragt den Wert ab; nichts davon in die Shell-Historie oder ins Repo schreiben.

```
npx wrangler secret put TEAM_DOMAIN
npx wrangler secret put POLICY_AUD
npx wrangler secret put ALLOWED_EMAILS     # kommagetrennt
npx wrangler secret put AIRTABLE_TOKEN
```

### 5. Kontrolle danach

| Prüfung | Erwartet |
| --- | --- |
| Adresse in einem privaten Browserfenster öffnen | Access-Anmeldeseite, nicht das Dashboard |
| Mit zugelassener Adresse anmelden | Dashboard mit Datenstand und der eigenen Adresse oben rechts |
| Mit nicht zugelassener Adresse versuchen | kein Code kommt an, kein Zugang |
| `curl -i https://<adresse>/api/summary` ohne Anmeldung | Weiterleitung zu Access oder 403, nie Daten |
| Zahlen stichprobenartig mit Airtable vergleichen | Leitungen, offene Fehler, Prüfliste und „Leads in Prüfung“ (Leads mit `Eligibility Status` = `needs_review`, #288) stimmen |
| Workers-Logs: `airtable_refresh` | `ok: true`, im Testbetrieb 7 Anfragen |

Bleibt es nach der Anmeldung bei „Kein Zugriff“: in den Workers-Logs den Eintrag `access_denied` ansehen. `ERR_JWT_CLAIM_VALIDATION_FAILED` heißt falscher AUD-Tag oder falsche Team-Domain, `email_not_allowed` heißt die Adresse fehlt in `ALLOWED_EMAILS`.

## Neue Version

```
cd dashboard && npm ci --ignore-scripts && npm run check && npx wrangler deploy
```

Secrets bleiben erhalten. Kontrolle wie oben, mindestens Anmeldung und Datenstand.

## Zugang ändern

Immer an **beiden** Stellen: Access-Regel und `ALLOWED_EMAILS` (`npx wrangler secret put ALLOWED_EMAILS`). Format: kommagetrennt, je Adresse optional die voreingestellte Sprache, z. B. `a@example.com,b@example.com=bs` (`de`, `en`, `bs`; ohne Angabe Deutsch).

Reihenfolge bei einer neuen Sprachangabe: erst die Version deployen, die das Format kennt (ab Issue #86), dann das Secret ändern. Eine ältere Version liest `adresse=bs` als Adresse und sperrt die Person aus. Eine Person entfernen heißt zusätzlich: in Zero Trust ihre aktive Sitzung widerrufen.

## Seiten je Bereich (Issue #222)

Stand 2026-12-14: deployt mit Version `96a0e429` (siehe „Deploy-Verlauf“). Die Kontrolle unten nach der Anmeldung steht noch aus.

Seit #222 hat das Dashboard die Seiten Übersicht, Kampagnen, Leads, Scraping, Fehler und Alerts; seit #284 dazu „Berufsgruppen“, seit #833 „Termine“, seit #834 „Auswertung“, seit #836 Webhooks bei Störungen, seit #839 „Texte“, mit #846 „Anrufzeiten und Leitungen“ (deployt am 2026-12-30) (eigene Abschnitte unten) ([`dashboard/README.md`](../../dashboard/README.md), Abschnitt „Seiten“). Die meisten lesen nur; ändern lassen sich Werte auf „Texte“ (#839), „Preise und Ablauf“ (#840) und „Anrufzeiten und Leitungen“ (#846), jeweils mit dem Schreib-Token `AIRTABLE_WRITE_TOKEN`. Zum Lesen braucht es **kein neues Secret**: Der vorhandene Lese-Token (`data.records:read` auf die Base „StepSales“) reicht auch für `Kampagnen`, `Aktionen`, `Lead-Regeln`, `Quell-Läufe`, `Termine`, `Follow-ups` und `Anrufe` der Auswertung.

Kontrolle nach dem Deploy, zusätzlich zu „Kontrolle danach“:

| Prüfung | Erwartet |
| --- | --- |
| Jede Seite über die Navigation öffnen | Inhalt erscheint, kein roter Hinweis; die Adresse endet auf `#campaigns`, `#leads`, `#scraping`, `#alerts` |
| Seite „Kampagnen“ gegen Airtable, Tabelle `Kampagnen` | Je Kampagne: Zahl der verknüpften `Leads`, `Anrufe`, `Angebote` stimmt mit den Spalten Leads, Anrufe, Angebote überein (Filter „Alle“). Zahlungen: über `Angebote` → `Zahlungen` nachzählen |
| Zeile „Ohne Kampagne“ | Leads, Anrufe, Angebote, Zahlungen ohne Kampagne; mit den Zeilen darüber ergibt sich die Gesamtzahl der Tabelle |
| Seite „Kampagnen“, Kosten und Budget (#233) | Ohne `kosten_*`/`budget_*` in `Config`: Strich, „keine Preise hinterlegt“ bzw. „kein Budget hinterlegt“, kein Fehler. Mit Werten: Stichprobe nach [`kosten-und-budget.md`](kosten-und-budget.md), „Kontrolle danach“ |
| Seite „Scraping“ gegen `Quell-Läufe` | Zahl der Läufe, „Anzeigen gelesen“ und „Anzeigen gültig“ des Monats stimmen |
| Seite „Leads“: eine Firma suchen, Historie öffnen | Zahl der Anrufe stimmt mit dem Feld `Anrufe` am Lead überein |
| `curl -i https://<adresse>/api/campaigns` ohne Anmeldung | Weiterleitung zu Access oder 403, nie Daten |
| Workers-Logs: `airtable_refresh` | je Abruf ein Eintrag mit `ok: true`; für die Seiten zusätzlich einer mit `part` = `campaigns`, `scraping` oder `alerts` |

### Seite „Berufsgruppen“ (Issue #284)

Seit 2026-12-14 deployt, zuerst mit Version `96a0e429` (siehe „Deploy-Verlauf“). Stichprobe nach der Anmeldung am 2026-12-29, 17:34 Uhr: Kacheln, Leerzustände und die Zahl der Suchbegriffe je Lead-Regel (dreimal 46) stimmen mit Airtable überein. Berichte und Vorschläge waren leer; Zahlen und Link eines echten Vorschlags sind deshalb noch nicht geprüft, das geht erst nach dem ersten Monatslauf (nach dem Pilot). Workers-Logs nicht geprüft. Sechste Seite, Adresse endet auf `#jobgroups`, Daten von `/api/jobgroups`. Sie liest `Berufsgruppen-Berichte`, `Suchbegriff-Vorschläge` und `Lead-Regeln` (drei Anfragen, nur wenn die Seite offen ist) mit dem vorhandenen Lese-Token; kein neues Secret. Sie schreibt nichts und hat keinen Knopf: Angenommen und abgelehnt wird in Airtable, der Begriff führt zur Zeile.

Kontrolle nach dem Deploy:

| Prüfung | Erwartet |
| --- | --- |
| Seite über die Navigation öffnen | Inhalt erscheint, kein roter Hinweis. Ohne Bericht und ohne Vorschläge stehen dort „Noch kein Monatsbericht angelegt.“ und „Keine offenen Vorschläge.“ |
| Kacheln gegen `Suchbegriff-Vorschläge`, gruppiert nach `Status` | Zahlen für vorgeschlagen, angenommen, umgesetzt, abgelehnt und verfallen stimmen |
| „Aktive Suchbegriffe je Lead-Regel“ gegen `Lead-Regeln.Suchbegriffe` | Anzahl je Regel stimmt (ein Begriff je Zeile); leeres Feld zeigt „Liste aus dem Quelltext“ |
| Begriff eines Vorschlags anklicken | Airtable öffnet die Zeile in `Suchbegriff-Vorschläge` |
| Workers-Logs: `airtable_refresh` | zusätzlich ein Eintrag mit `part` = `jobgroups` |

**Zahl auf der Übersicht (deployt seit 2026-12-14, 23:40 Uhr, Version `9e99c31b`; am 2026-12-29 geprüft: Die Karte zeigt „(0)“ wie Airtable).** Die Übersicht zeigt die Karte „Vorschläge zu den Suchbegriffen“ mit der Zahl der offenen Vorschläge, ihrem Stand und einem Link zur Seite. Daten von `/api/jobgroups/open`: eine Anfrage an `Suchbegriff-Vorschläge`, höchstens alle 3 Stunden je Worker-Instanz, auch nach einem Fehler (`dashboard/README.md`, „Schutz der Airtable-Base“; Entscheidung von Denis am 2026-12-14). Die Zahl kann bis zu 3 Stunden alt sein. Die Karte schreibt nichts und hat keinen Knopf.

| Prüfung nach dem Deploy | Erwartet |
| --- | --- |
| Übersicht öffnen | Karte „Vorschläge zu den Suchbegriffen“ mit Zahl und „Stand …“. Ohne offene Vorschläge: „(0)“ und „Kein Vorschlag wartet auf eine Entscheidung.“ |
| Zahl gegen `Suchbegriff-Vorschläge`, gefiltert auf `Status` = `vorgeschlagen` | gleich; nach einer Änderung in Airtable spätestens nach 3 Stunden oder nach dem Öffnen der Seite „Berufsgruppen“ |
| Link in der Karte | öffnet die Seite „Berufsgruppen“; die Zahl dort („Offene Vorschläge“) ist dieselbe |
| Workers-Logs: `airtable_refresh` mit `part` = `open_proposals` | höchstens ein Eintrag je 3 Stunden und Instanz, `requests` = 1 |
| Karte fehlt | Die Zahl konnte nicht gelesen werden (Log-Eintrag mit `ok: false`). Die Übersicht läuft weiter; nächster Versuch nach 3 Stunden |

**Kachel „Gesprächsqualität“ (#313, deployt am 2026-12-24; Felder in Airtable am selben Tag angelegt).** Eigene Adresse `/api/quality?scope=…`; die Kachel liest die acht Qualitätsfelder an `Anrufe` der letzten 7 Tage (eine zusätzliche Airtable-Anfrage je 60-Sekunden-Stand, nur bei offener Übersicht) und zeigt je Rolle Ausgehend/Eingehend Anrufe (mit Daten), Median der Anruf-Mediane, Maximum, Messwerte, Antworten, Überlappungen, Tool-Fehler, Tool-Ausfälle. Die Session-ID verlässt die Antwort nicht. Fehlen die Felder in Airtable noch, antwortet `/api/quality` mit 200 und `readable: false` (kein Fehler-Log, keine Basis-Sperre), die Kachel bleibt aus; die Übersicht (`/api/summary`, weiter acht Anfragen) bleibt unberührt. Bei 429/5xx gilt die gemeinsame Pause wie bei den Seiten. Scheitert ein Abruf, bleiben frühere Zahlen stehen und die Kachel zeigt den Hinweis „Die Zahlen sind zuletzt nicht aktualisiert worden (Stand: …) und können veraltet sein.“ mit der Uhrzeit des letzten gültigen Stands; ein Filterwechsel setzt den Hinweis zurück und verwirft noch laufende Abrufe des vorigen Filters. Prüfung nach dem Deploy und Anlegen der Felder: ein Testanruf mit Kennzahlen erscheint unter „Ausgehend“, die Zahlen stimmen mit dem Anruf in Airtable und dem Agent-Insights-Bericht derselben Session-ID überein; ohne Messwert steht „–“, nie 0. Keine Session-ID in der Oberfläche.

Der Filter Alle / Echtdaten / Testdaten wirkt auf dieser Seite nicht (die Tabellen haben kein Feld `Testdaten`).

Verhalten, das bei der Kontrolle auffallen kann:

- **Historie und Filter.** Die Historie eines Leads folgt dem Filter Alle, Echtdaten, Testdaten. Steht der Filter auf „Echtdaten“ und der Lead hat `Testdaten` = an (oder umgekehrt), zeigt die Seite „Dieser Lead steht nicht im aktuellen Datenstand oder gehört nicht zum gewählten Filter“; `/api/lead` antwortet dann mit 404 und fragt Airtable nicht. Anrufe, Angebote und Zahlungen erscheinen nur, wenn ihr eigenes Kennzeichen `Testdaten` zum Filter passt. Nach einem Filterwechsel lädt die offene Historie neu.
- **Mehr als 300 Kampagnen.** Der Hinweis „Abfragegrenze erreicht“ nennt dann „Kampagnen“. Kampagnen im Status `Aktiv` und `Test` werden in diesem Fall eigens gelesen und fehlen nie; „jetzt wählbar“ bleibt richtig. Auf den Seiten fehlen nur Kampagnen in anderen Zuständen.
- **Zwei Personen gleichzeitig.** Alle Airtable-Anfragen einer Worker-Instanz laufen in einem gemeinsamen Takt (350 ms Abstand), und gleichzeitige Anfragen an dieselbe Seite teilen sich einen Abruf. Eine Seite kann deshalb einige Sekunden länger laden, wenn gerade jemand anderes lädt. Das gilt je Instanz: Startet Cloudflare mehrere Instanzen des Workers, teilen sie weder Takt noch Zwischenspeicher. Tritt „Airtable-Ratenlimit erreicht (429)“ auf, obwohl nur das Dashboard offen ist, ist das der erste Verdacht; in den Workers-Logs zeigen dann mehrere `airtable_refresh`-Einträge zur selben Sekunde darauf.
- **Betrag fehlt.** Ein Strich in der Historie heißt: Das Feld ist in Airtable leer. Auf einer Kampagnen-Karte nennt die Zeile „Ohne Betrag in Airtable“, wie viele Datensätze mit 0 in den Summen stehen.
- **Unbekannte Stufe im Fehler-Log.** Ein Eintrag mit leerer oder unbekannter `Stufe` steht in der Liste und zählt in der Kachel „Info oder andere Stufe“, nicht bei Kritisch, Fehler oder Warnung.

Stichprobe vom 2026-12-10, 15:42 Uhr (Europe/Sarajevo), ohne laufendes Dashboard: Die Werte unten wurden über den Airtable-Zugang von Claude gelesen (nur Zahlen, Status und Kennzeichen) und durch die Auswertung aus `dashboard/src/pages.ts` geschickt. Das prüft die Rechnung, nicht den Abruf des Workers mit seinem Token.

| Was | Airtable | Auswertung |
| --- | --- | --- |
| Kampagnen | 2, beide `Entwurf`, ohne verknüpfte Leads, Anrufe, Angebote, Quell-Läufe | 2 Zeilen, Zustand „Entwurf“, alle Zahlen 0 |
| Leads ohne Kampagne | 59, davon 4 mit `Testdaten` | 59 (Alle), 55 (Echtdaten), 4 (Testdaten) |
| Anrufe ohne Kampagne | 6, alle `Testdaten`, einer mit Ergebnis `no_answer` | 6, abgehoben 0, nicht erreicht 1 |
| Angebote ohne Kampagne | 6, davon 2 `payment_pending` mit zusammen 1.141,70 € | 6, offen 2 · 1.141,70 € |
| Zahlungen ohne Kampagne | 6: 4 `paid` mit zusammen 4.117,40 €, 2 `pending` mit zusammen 1.358,62 € | bezahlt 4 · 4.117,40 €, offen 2 · 1.358,62 € |
| Quell-Läufe | 12, alle über Apify, 5 `failed`; im Dezember 8 Läufe mit 257 gelesenen und 235 gültigen Anzeigen; `Kosten USD` überall leer | 12 geladen, 5 fehlgeschlagen; Dezember: 8 Läufe, 257 gelesen, 235 gültig, Kosten „–“ |

Keine Kampagne hat bisher Leads oder Anrufe. Ob die Zahlen je Kampagne stimmen, sobald welche zugeordnet sind, zeigt erst die Kontrolle oben am laufenden Dashboard.

### Seite „Gespräche“ und Transkript-Ablage (Issue #483)

Der Bucket besteht seit 2026-12-16 ([transkripte.md](transkripte.md), Schritt 1). Auf einem anderen Konto muss er **vor dem Deploy** angelegt werden, sonst bricht `wrangler deploy` ab (`wrangler.jsonc` nennt die Bindung `TRANSCRIPTS`):

```
npx wrangler r2 bucket create stepsales-transkripte --jurisdiction eu
```

- Bucket privat lassen: keine öffentliche Adresse (`r2.dev` aus), keine eigene Domain.
- Löschregel (Lifecycle, 90 Tage, #180): noch nicht eingerichtet, Befehle in [transkripte.md](transkripte.md), „Frist einrichten“.
- Lesen dürfen nur Adressen aus dem Secret `TRANSKRIPT_PERSONEN` (#180). Vor dem Deploy setzen, sonst sehen auch Denis und Adel „Kein Zugriff“: [transkripte.md](transkripte.md), „Leserkreis einrichten“.
- Kontrolle nach dem Deploy: Reiter „Gespräche“ zeigt die Anrufe; ein Anruf mit Call-ID zeigt „kein Transkript in der Ablage“, solange nichts abgelegt wird. Steht dort „nicht angeschlossen“, fehlt die Bindung.
- Wer ein Transkript geöffnet hat: Logs des Workers, Meldung `transcript_read`; abgewiesene Versuche: `transcript_denied`.

## Stufe 2: Systeme live (Issue #67)

Karte „Systeme live“ oben im Dashboard, Quelle `/api/live` (60 s zwischengespeichert). Jede Quelle hat ihren eigenen Zustand: OK, „Nicht eingerichtet“ (Schlüssel fehlt) oder Ausfall (Zugriff abgelehnt / nicht erreichbar / Fehler). Ein Ausfall wird nie als OK gezeigt. Alle drei Schlüssel sind optional; der Deploy klappt auch ohne sie.

| Secret | Woher (Owner legt an, nur lesend) | Zeigt |
| --- | --- | --- |
| `N8N_API_KEY` | n8n.activi.io → Settings → n8n API → Create an API key (Scopes, falls angeboten: nur `workflow:list`, `execution:list`) | Workflows aktiv/inaktiv, letzter Lauf, Fehler in 24 h |
| `APIFY_TOKEN` | console.apify.com → Settings → API & Integrations → Personal API token | Verbrauch diesen Monat gegen Limit |
| `STRIPE_API_KEY` | dashboard.stripe.com → Developers → API keys → Create restricted key, nur **Invoices: Read** | offene, überfällige, diesen Monat bezahlte Rechnungen |
| `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET` | cloud.livekit.io → Projekt stepsalesv2 → Settings → API Keys → eigener Schlüssel `stepsales-dashboard` (LiveKit kennt keine Nur-Lese-Schlüssel; der Worker signiert nur 60-s-Tokens: `roomList` für die Räume, ab #843 ein zweites mit `agent.admin` für die Versionen, siehe unten) | Gespräche jetzt (aktive Räume, Teilnehmer, seit wann) |

Setzen (oder in Cloudflare: Workers & Pages → `stepsales-dashboard` → Settings → Variables and Secrets → Add → Typ **Secret**):

```
npx wrangler secret put N8N_API_KEY
npx wrangler secret put APIFY_TOKEN
npx wrangler secret put STRIPE_API_KEY
```

Die n8n-Karte zeigt nur Workflows, deren Name mit `N8N_NAME_PREFIX` beginnt (Variable in `wrangler.jsonc`, Standard `StepSales`). Der Worker erreicht n8n nur über HTTPS: Configuration Rule „n8n HTTPS server“ (Hostname `n8n.activi.io` → SSL Strict) ist dafür nötig; ohne sie meldet die Karte 404.

Ein Secret wirkt sofort, ohne neuen Deploy. Zustand und Version der Agents zeigen `lk agent status`, die LiveKit-Konsole und seit #843 (deployt am 2026-12-30) Voice Control. Kosten je Anruf (D7, #73) folgen später.

### Versionen der LiveKit-Agents (#843, deployt am 2026-12-30)

In der LiveKit-Karte steht je Agent die laufende Version, der Deploy-Zeitpunkt und der Zustand der Produktion. Zurücksetzen: nächster Abschnitt; ohne dessen Freigabe gilt nur [rollback.md](rollback.md).

- **Aufruf:** `POST https://agents.livekit.cloud/twirp/livekit.CloudAgent/ListAgents` mit leerem Objekt. Er liest nur. Namen von Secrets, die LiveKit mitliefern kann, verwirft der Worker.
- **Recht:** Token mit `agent: { "admin": true }`, 60 Sekunden gültig, signiert mit dem vorhandenen Schlüssel. Ein reines Leserecht gibt es für diesen Dienst nicht: Dasselbe Recht erlaubt auch Deploy, Rollback und Löschen. Der Worker schickt das Token nur an diese eine Adresse; es erreicht nie den Browser und steht in keinem Log.
- **Quellen (gelesen am 2026-12-29):** Methode und Felder in [`livekit_cloud_agent.proto`](https://github.com/livekit/protocol/blob/main/protobufs/livekit_cloud_agent.proto), Recht in [`agent_client.go`](https://github.com/livekit/server-sdk-go/blob/main/agent_client.go) (`ListAgents`), Adresse, Token und Header `X-LIVEKIT-CLI-VERSION` in der [LiveKit-Doku zum selben Dienst](https://docs.livekit.io/reference/agents/private-links-api/).
- **Anzeige:** Version und Zustand kommen aus den Produktions-Deployments; melden Regionen verschiedene Versionen, stehen alle da. Fehlt die Version dort, gilt die des Agents. Platzhalter von LiveKit (`---`, `<Pending>`, `<Unavailable>`) zählen als unbekannt: Dann steht „Version unbekannt“ und statt des Namens die Agent-ID (Quelle: [livekit-cli](https://github.com/livekit/livekit-cli/tree/main/cmd/lk), `agent.go` und `agent_user_auth.go`).
- **Nicht geprüft:** ob LiveKit den Schlüssel `stepsales-dashboard` dafür annimmt. Hier stand bis #843, das gehe nur mit persönlicher Anmeldung; SDK und Doku sagen, der API-Schlüssel reicht.
- **Kontrolle nach dem Deploy:** Karte „Systeme live“ mit `lk agent status` (Version je Region) und `lk agent list` („Deployed At“) vergleichen.
- **„Versionen der Agents gerade nicht lesbar“:** kein Ausfall und kein Alarm. Die Logs des Workers nennen unter `live_http` den Status für `ListAgents`. Bei `malformed` verlangt LiveKit einen neueren Stand: `CLIENT_VERSION` in `dashboard/src/agent-versions.ts` anheben.

### LiveKit-Agent auf die vorige Version zurücksetzen (#843, deployt am 2026-12-30, noch nicht freigegeben)

Knopf „Auf vorige Version zurücksetzen“ je Agent in der LiveKit-Karte ([ADR-0047](../adr/0047-livekit-agenten-zuruecksetzen.md)). Er bleibt aus, bis der Owner diese Schritte macht:

1. In cloud.livekit.io, Projekt stepsalesv2 → Settings → API Keys, einen **eigenen** Schlüssel anlegen, zum Beispiel `stepsales-dashboard-rollback`. LiveKit kennt dafür kein engeres Recht: Der Schlüssel könnte auch deployen und Agents löschen. Der Worker nutzt ihn nur für `RollbackAgent`.
2. Hinterlegen (im Ordner `dashboard/`): `npx wrangler secret put LIVEKIT_ROLLBACK_API_KEY`, dann `npx wrangler secret put LIVEKIT_ROLLBACK_API_SECRET`. Nicht die Werte des Lese-Schlüssels nehmen, sonst bleibt der Knopf aus. `AIRTABLE_WRITE_TOKEN` muss gesetzt sein (Protokoll).
3. Deployen. Eine eigene Migration gibt es nicht; genutzt wird `WORKFLOW_LOCK` aus #842.
4. Erster Versuch nur ohne laufende Gespräche und mit „Wählen aus“. Danach `lk agent status` und `lk agent versions` mit der Karte vergleichen und einen Testanruf machen.

Abschalten: `npx wrangler secret delete LIVEKIT_ROLLBACK_API_KEY`; der Knopf verschwindet, `/api/control` antwortet dafür 503. Den Schlüssel danach auch in LiveKit löschen.

- **Laufende Gespräche:** Laut [LiveKit-Doku](https://docs.livekit.io/deploy/agents/deployments/) (gelesen am 2026-12-29) laufen sie auf der alten Instanz weiter, höchstens 1 Stunde. Die Zahl in der Rückfrage zählt alle Räume des Projekts, nicht nur die dieses Agents.
- **Wählbetrieb:** Das Zurücksetzen löst keinen Anruf aus und schaltet nichts um. Ist der Wählbetrieb an, führt danach die ältere Version die nächsten Anrufe. Bei einem Fehler im Gespräch deshalb zuerst „Ausschalten“, dann zurücksetzen. Ältere Versionen kennen neuere Regeln und Felder nicht; vorher im Changelog nachsehen, was dazwischen lag.
- **Ausgang unklar / noch nicht bestätigt:** nicht noch einmal drücken. `lk agent versions` zeigt, welche Version läuft („Production“). Der Server sperrt eine Wiederholung 15 Minuten.
- **„Welche Version vorher lief, ist nicht eindeutig“:** LiveKit sagt nicht, für welches Deployment eine Version gebaut wurde. Mit einem Non-Production-Deployment oder nach einem früheren Zurücksetzen in Voice Control entscheidet deshalb ein Mensch nach [rollback.md](rollback.md). **Restrisiko 1:** Ein Zurücksetzen mit `lk agent rollback` oder in der LiveKit-Konsole kennt Voice Control nicht. Nach dem nächsten Deploy kann der Knopf dann genau die fehlerhafte Version, von der weggesetzt wurde, als „vorige“ anbieten. In dem Fall den Knopf nicht nutzen, sondern die Version mit `lk agent versions` selbst wählen. **Restrisiko 2:** Wurde ein Non-Production-Deployment wieder gelöscht, kann seine Version als „vorige“ erscheinen; Git-Stand und Zeitpunkt in der Rückfrage prüfen.
- **Wieder vor:** nur mit einem neuen Deploy oder `lk agent rollback --version …`.
- **Nicht geprüft** (kein Aufruf gegen LiveKit): ob LiveKit den Schlüssel annimmt, wann „current“ nach dem Zurücksetzen umspringt, ob sich `deployed_at` dabei ändert und ob der Tarif sofortiges Zurücksetzen enthält. Nicht ausdrücklich belegt ist, ob die heutigen Secrets des Agents gelten; die Doku nennt sie je Agent, nicht je Version.

### n8n-Workflows schalten und Fehlerläufe wiederholen (#842, deployt am 2026-12-30)

Stand 2026-12-30: deployt, nur mit Ersatzdiensten geprüft, nie gegen die echte n8n-Instanz. **Kein Workflow ist freigegeben.** Die Karte zeigt alle StepSales-Workflows nur an.

**Entschieden (Denis, 2026-12-29, #842):** Im Pilot bleibt die Liste leer, „Starten“ entfällt. Einrichten erst, wenn der Owner Workflows freigibt:

1. Eintrag in `RELEASED_WORKFLOWS` (`dashboard/src/workflows.ts`) per PR: `{ id, name, switchable: true, retryable: true }`. `name` genau wie in n8n; nach einer Umbenennung gilt die Freigabe nicht mehr (409 `workflow_renamed`). `retryable` nur, wenn ein zweiter Lauf ab dem gescheiterten Schritt nichts doppelt auslöst und davor keine Prüfung steht, die inzwischen anders ausgehen kann (siehe Restrisiken). Workflows, die Anrufe starten, scheiden damit aus. „Fehler-Stopp“, „Zahlung“ und „Löschfrist Leads“ bleiben immer gesperrt.
2. In n8n unter Settings → n8n API einen **eigenen** Schlüssel anlegen, nur mit `workflow:activate`, `workflow:deactivate` und `execution:retry`. `N8N_API_KEY` bleibt nur lesend. Fehlt `workflow:deactivate` in der Auswahl, genügt laut Doku-Tabelle `workflow:activate`; die Schnittstellenbeschreibung nennt beide. Bietet n8n keine Scopes an, darf der Schlüssel alles: dann nicht einrichten, sondern erst n8n aktualisieren.
3. Hinterlegen: `npx wrangler secret put N8N_WRITE_API_KEY` (im Ordner `dashboard/`). Dann deployen. Dieser Deploy legt das Durable Object `WORKFLOW_LOCK` an (Migration `v1-workflow-lock`, nicht rücknehmbar, siehe „Rollback“).

Abschalten: `npx wrangler secret delete N8N_WRITE_API_KEY`; die Knöpfe verschwinden, `/api/control` antwortet dafür 503.

| Aktion | Adresse in n8n | Recht |
| --- | --- | --- |
| Einschalten | `POST /api/v1/workflows/{id}/activate` mit der `versionId` des zuletzt gespeicherten Stands | `workflow:activate` |
| Ausschalten | `POST /api/v1/workflows/{id}/deactivate` | `workflow:deactivate` |
| Wiederholen | `POST /api/v1/executions/{id}/retry` | `execution:retry` |

Quellen (gelesen am 2026-12-29): [n8n-Doku, Schnittstelle](https://docs.n8n.io/connect/n8n-api/api-reference), [Rechte](https://docs.n8n.io/connect/n8n-api/authentication), Quelltext [`n8n-io/n8n`](https://github.com/n8n-io/n8n) unter `packages/cli/src/public-api/v1`. `activate` und `deactivate` gelten dort seit 2026-07-23 als veraltet (Nachfolger `publish`, `unpublish`), sind aber noch vorhanden; fallen sie weg, meldet die Karte `n8n_rejected`. **Starten** ist nicht gebaut: Die Doku nennt keine Adresse dafür. Im Quelltext gibt es nur eine versteckte, veraltete und an die Lizenz gebundene.

**Einschalten veröffentlicht den zuletzt gespeicherten Stand** (`versionId`), nicht unbedingt den zuletzt aktiven (`activeVersionId`). Liegt in n8n ein ungeprüfter Entwurf, geht er durch Aus- und wieder Einschalten live. Die Rückfrage sagt das; vor dem Einschalten im Editor nachsehen oder die gewünschte Fassung in n8n selbst veröffentlichen.

**Wiederholbar ist nur** ein Lauf mit Status `error`, nach dem der Workflow nicht wieder gelaufen ist (sonst 409 `newer_run`). Abgestürzte Läufe (`crashed`) lehnt der Worker ab: n8n speichert ohne Ausführungsfortschritt nur den Start und begänne wieder beim Trigger (Quelltext `execution-recovery.service.ts`, `execution.service.ts`, gelesen am 2026-12-29).

**Restrisiken beim Wiederholen:**

- n8n führt den gescheiterten Schritt noch einmal aus. Hat er vor dem Fehler schon gewirkt (Mail verschickt, Antwort kam zu spät), geschieht das doppelt. Das kann das Dashboard nicht erkennen; deshalb ist `retryable` ohne Angabe nein.
- n8n nimmt die Daten von damals. Prüfungen vor dem gescheiterten Schritt (DNC, `dial_enabled`, „schon erledigt“) laufen nicht noch einmal. DNC geht immer vor: Ein Workflow, der nach so einer Prüfung anruft oder schreibt, darf nicht `retryable` sein.
- Spätere Läufe erkennt der Worker nur, wenn n8n sie speichert. Speichert ein Workflow erfolgreiche Läufe nicht (Workflow-Einstellungen), darf er nicht `retryable` sein.
- Wiederholt jemand denselben Lauf im selben Augenblick direkt in n8n, greift die Sperre nicht. Frühere und laufende Wiederholungen aus n8n erkennt der Worker.
- Bei `change_unclear` bleibt der Lauf im Dashboard gesperrt. In n8n unter Executions nachsehen; ist dort keine Wiederholung zu sehen, nur dort von Hand wiederholen.

Kontrolle nach dem Deploy:

| Prüfung | Erwartet |
| --- | --- |
| Karte „Systeme live“, n8n, mit leerer Liste | alle Workflows, kein Knopf, Hinweis „Nur Anzeige: Noch ist kein Workflow … freigegeben“ |
| Nach einer Freigabe: ausschalten, wieder einschalten | je eine Rückfrage und ein Eintrag „Voice Control: n8n „…“ aktiv …“ im Fehler-Log; Zustand in n8n stimmt |
| Zwei Tabs, im zweiten mit altem Stand klicken | 409 `conflict`, keine Änderung |
| Fehlerlauf wiederholen, danach noch einmal versuchen | in n8n genau eine Wiederholung; danach kein Knopf mehr, sonst 409 `already_retried` |

## Stufe 3: Steuerung (Voice Control, Issue #221)

Karte „Steuerung“ unten auf der Startseite; „Anrufe stoppen“ steht seit #826 in der Kopfzeile jeder Seite (derselbe Schalter `dial_enabled = false`). Fünf Schalter (der fünfte, Hormon-Modul, seit #360):

Stand 2026-12-14, 16:03 Uhr: deployt mit Version `96a0e429`, fünf Schalter inklusive Hormon-Modul (#360, #367) und Reihenfolge aus #364. Ohne `AIRTABLE_WRITE_TOKEN` antwortet `/api/control` weiter mit 503 (`not_configured`); die Karte zeigt nur an.

Stand 2026-12-14, 21:05 Uhr: `AIRTABLE_WRITE_TOKEN` ist gesetzt (Version `52ef4d6b`), die Schalter schreiben. Seit 23:40 Uhr (Version `9e99c31b`) ist #401 deployt: Die Karte meldet Erfolg erst nach Bestätigung des Workers, 401/403 heißt Anmeldung. Nicht geprüft: ob der Token die Rechte aus dem Abschnitt „Schreib-Token“ hat und ob ein Schalten klappt.

| Schalter | Schreibt | Grenzen |
| --- | --- | --- |
| Wählbetrieb | `Config.dial_enabled` = `true` / `false` | Seit #524 (deployt am 2026-12-22): „Ausschalten“ steht immer in der Karte, auch ohne lesbare Auswahl; steht `dial_enabled` doppelt in Config, setzt Ausschalten jede Zeile auf `false` (ein Aufruf, Eintrag im Fehler-Log nennt die Zahl der Zeilen), Einschalten antwortet `config_key_duplicate`. **Ein und aus** seit #510 (Entscheidung Denis, 2026-12-17; vorher nur aus, Entscheidung Adel 2026-12-10). Ausschalten schreibt sofort, ohne auf das Protokoll zu warten. Einschalten: erst Eintrag im Fehler-Log, dann `true`, danach Prüfung: Steht der Wert nicht auf `true`, hat der Fehler-Stopp die `Beschreibung` geändert oder steht seit einer Minute vor dem Klick ein Ausschalten im Fehler-Log, setzt das Dashboard sofort wieder `false` (Code `stopped_concurrently`; scheitert das Zurücksetzen: `dial_on_revert_failed`, sofort in Airtable ausschalten). Die Prüfung läuft 3 Sekunden nach dem Schreiben; die `Beschreibung` stammt aus demselben Lesen wie der Wert. **Restrisiko** (Airtable kennt kein bedingtes Schreiben): Ein Ausschalten **direkt in Airtable**, das in denselben ein bis zwei Sekunden vor dem Schreiben des Einschaltens landet, wird überschrieben und nicht erkannt; ein Ausschalten über Voice Control oder den Fehler-Stopp wird erkannt. Deshalb ausschalten möglichst über Voice Control und nach jedem Einschalten den angezeigten Zustand ansehen. Ein Ausschalten in der Minute vor dem Klick blockiert das Einschalten (gewollt). Nach einem Fehler-Stopp erst die Ursache beheben und die `Beschreibung` zurücksetzen (`docs/runbooks/kill-switch.md`), dann einschalten. |
| Leitungen | `Config.max_parallel_calls` | 0 bis `max_parallel_hard_limit` (nie über 20). Fehlt die Grenze, steht sie doppelt oder ist sie keine Zahl, wird nichts geschrieben |
| Kampagne | `Kampagnen.Status` | nur `Aktiv` ↔ `Pausiert`; Entwurf, Test und Beendet bleiben in Airtable |
| Scraping | `Lead-Regeln.Scraping aktiv` | Einschalten nur bei aktiver Regel. Startet heute keinen Lauf: den Abruf steuert der TheirStack-Workflow (#217, #254) |
| Hormon-Modul | `Config.hormones_enabled` = `true`/`false` | Seit #360. Wirkt ab dem nächsten Anruf, nicht auf laufende Gespräche. Der Schlüssel muss in Airtable genau einmal stehen; fehlt er, zeigt die Karte nur einen Hinweis und schreibt nichts. Was das Modul tut: [`docs/technik/08-hormone.md`](../technik/08-hormone.md) |

Jede Änderung fragt im Browser nach und nennt die Folge. Im Fehler-Log steht dazu ein Eintrag (Stufe `info`, Workflow „Voice Control (Dashboard)“, schon als erledigt markiert) mit wer, wann, was, alt und neu. Gleicher Wert: nichts wird geschrieben (Ausschalten wird immer geschrieben). Doppelter oder fehlender Config-Schlüssel: nichts wird geschrieben.

**Reihenfolge seit #364 (Lösung 4, Entscheidung Denis 2026-12-14, 14:27 Uhr; ADR-0029, Entscheidung 8):** Der Worker schreibt zuerst den Eintrag ins Fehler-Log und danach den Wert. Eine Rücknahme gibt es nicht mehr. Das gilt für Leitungen, Kampagne, Scraping und Hormon-Modul; das Ausschalten des Wählbetriebs bleibt, wie es war.

| Fall | Was in Airtable steht | Antwort |
| --- | --- | --- |
| Eintrag klappt, Änderung klappt | neuer Wert, ein Eintrag | gespeichert und protokolliert |
| Eintrag klappt nicht | alter Wert, kein Eintrag; es wird nichts geschrieben. Lief der Eintrag in eine Zeitüberschreitung, kann er trotzdem angekommen sein; dann folgt ein zweiter Eintrag „nicht ausgeführt“ | `log_failed_not_changed` |
| „Wählbetrieb aus“ (Ausnahme: erst der Wert, dann der Eintrag, damit der Kill-Switch nie auf das Fehler-Log wartet) | `dial_enabled` = `false`; scheitert der Eintrag, bleibt der Wert stehen. Scheitert das Schreiben, sagt ein Eintrag „nicht ausgeführt“ bzw. „Ausführung unklar“ | gespeichert und protokolliert, sonst „gespeichert, Eintrag fehlt“; bei Schreibfehler dessen Code |
| Eintrag klappt, Änderung scheitert | alter Wert, dazu ein zweiter Eintrag „Voice Control: nicht ausgeführt: …“ (`ausgefuehrt: false`, `grund`) | Code des Schreibfehlers (`auth`, `rate_limit`, `airtable_error`, `record_not_found`) |
| Eintrag klappt, Änderung scheitert, zweiter Eintrag auch | alter Wert; im Fehler-Log steht nur der erste Eintrag und nennt eine Änderung, die es nicht gibt | `not_changed_log_stale` |
| Zeitüberschreitung beim Schreiben, erneutes Lesen scheitert | unbekannt; zweiter Eintrag „Voice Control: Ausführung unklar: …“, wenn er noch geschrieben werden kann | `change_unclear` |

Ein Eintrag ohne zweiten Eintrag heißt also in aller Regel: ausgeführt. Nach `not_changed_log_stale` oder `change_unclear` den Wert in Airtable ansehen und den Eintrag im Fehler-Log von Hand ergänzen.

Warum: Vorher schrieb der Worker erst den Wert und nahm ihn zurück, wenn der Eintrag scheiterte. Schalteten zwei Personen fast gleichzeitig auf denselben Wert und scheiterte bei einer der Eintrag, setzte deren Rücknahme die protokollierte Änderung der anderen zurück (#364). Airtable hat am Datensatz keine Versionsnummer, daran ließ sich der eigene Schreibvorgang nicht erkennen.

Grenze: Airtable kennt kein bedingtes Schreiben. Ändern zwei Personen Leitungen, Kampagne oder Scraping fast gleichzeitig, gewinnt die zuletzt gespeicherte Änderung; beide stehen im Fehler-Log. Die Reihenfolge der Einträge muss dabei nicht die Reihenfolge des Schreibens sein. Für den Wählbetrieb gilt die eigene Prüfung in der Tabelle oben (seit #510 ein und aus). Bei der Kampagne liest der Worker seit #831 (deployt am 2026-12-30) nach dem Eintrag noch einmal und bricht bei einem inzwischen geänderten Status mit 409 `conflict` ab.

Schutz: nur angemeldet (Access und `ALLOWED_EMAILS`), nur `POST` mit JSON vom eigenen Ursprung (gegen Anfragen fremder Seiten mit dem Access-Cookie).

**Schreib-Token (eigener Token, getrennt vom Lese-Token):** airtable.com/create/tokens → Name „StepSales Dashboard (Steuerung)“ → Scopes `data.records:read`, `data.records:write` → Access nur Base StepSales. Dann:

```
npx wrangler secret put AIRTABLE_WRITE_TOKEN
```

Ohne `AIRTABLE_WRITE_TOKEN` zeigt die Karte nur an („Nur Anzeige“) und `/api/control` antwortet 503. Zurücknehmen: Secret löschen (`npx wrangler secret delete AIRTABLE_WRITE_TOKEN`) oder den Token in Airtable widerrufen.

### Leads in Prüfung freigeben und ablehnen (Issue #288, Schritt 2)

Deployt am 2026-12-22, 16:21 Uhr (Europe/Sarajevo); Kontrolle in Voice Control am 2026-12-22: Freigeben bei einem Test-Lead geprüft (17:33 Uhr; Felder, `Prüfung Voice Control` und Fehler-Log stimmen, kein anderer Lead geändert). **Live noch nicht geprüft:** Ablehnen und die Verweigerung bei `DNC` (dafür gibt es automatische Tests); beides steht in #180 vor dem Einschalten des Wählbetriebs. Karte „Leads in Prüfung“ auf der Startseite, zwei Knöpfe je Lead. Gleiche Adresse (`/api/control`), gleicher Schutz und gleicher Schreib-Token wie die Schalter; ohne Token sind die Knöpfe gesperrt.

| Knopf | Schreibt an `Leads` | Bedingung |
| --- | --- | --- |
| Freigeben | `Prüfung Entscheidung` = `freigegeben`, `Eligibility Status` = `eligible`, `Wählbar` = an, `Prüfung Voice Control` | `needs_review`; kein DNC am Lead oder an der Firma; nicht `blocked` oder abgeschlossen; Gründe und `Geprüft am` wie angezeigt |
| Ablehnen | `Prüfung Entscheidung` = `abgelehnt`, `Wählbar` = aus, `Prüfung Voice Control`; `blocked` setzt `lead-core` beim nächsten Lauf | `needs_review` |

**Eine Freigabe kann einen echten Anruf auslösen**, sobald Kampagne, Wählbetrieb und Anrufzeit es erlauben. Die Nachfrage nennt das.

Wer und wann: `Prüfung am` stimmt. `Prüfung von` zeigt das Airtable-Konto, dem der Schreib-Token gehört, nicht die Person. Die Person steht in `Prüfung Voice Control` („Zeit in UTC: freigegeben (Adresse)“, jede Entscheidung ersetzt den Wert) und im Fehler-Log (`Lead-ID`, Meldung `wer`).

Ablauf einer Freigabe: Lead und Firma prüfen, Eintrag im Fehler-Log, beide noch einmal prüfen, schreiben, Antwort und Firma prüfen. Beim Ablehnen entfällt die Firma. Steht noch eine Freigabe von vor dem letzten Prüflauf am Lead, wird nicht freigegeben (`review_old_approval`). Eine Freigabe braucht sieben Airtable-Anfragen, eine Ablehnung vier, eine Rücknahme drei mehr, im gemeinsamen Takt von 350 ms.

| Code | Bedeutung | Vorgehen |
| --- | --- | --- |
| `review_dnc`, `review_blocked`, `review_settled` | gesperrt oder abgeschlossen; nichts geändert | keins, das ist gewollt |
| `review_not_open`, `review_decided`, `review_changed` | inzwischen entschieden oder neu geprüft; nichts geändert | Liste ansehen, bei Bedarf neu entscheiden |
| `review_old_approval` | Am Lead steht noch eine Freigabe von vor dem letzten Prüflauf; ein neuer Klick gälte für `lead-core` als alt. Nichts geändert | den nächsten Lauf abwarten (`lead-core` leert sie), dann neu entscheiden; oder in Airtable `Prüfung Entscheidung` leeren. Ablehnen geht sofort |
| `review_company_unclear` | `Firma (Datensatz)` fehlt oder ist nicht lesbar, DNC an der Firma nicht prüfbar | Verknüpfung in Airtable prüfen |
| `review_taken_back` | Lead oder Firma änderte sich im Moment des Schreibens, oder die Firma war danach nicht lesbar; Freigabe zurückgenommen. Den genauen Grund nennt `grund` im Fehler-Log mit den Codes dieser Tabelle (`review_dnc` = DNC am Lead oder an der Firma). Der Lead steht auf `needs_review` oder, bei neuen Gründen oder einer Sperre, auf `blocked`, bis „Leads aus Firmen“ neu rechnet | steht er wieder in der Liste: neu entscheiden; sonst den nächsten Lauf abwarten |
| `review_revert_failed` | Freigabe nicht mehr gültig oder ihr Ausgang unbekannt, und die Rücknahme scheiterte | **sofort** in Airtable `Wählbar` am Lead ausschalten |
| `change_unclear` | Zeitüberschreitung, Ausgang unbekannt; bei einer Freigabe wurde `Wählbar` ausgeschaltet, die erste Änderung kann aber noch verspätet ankommen. Oder: Die Freigabe musste zurück, der Lead war dabei aber nicht lesbar; dann ist nur `Wählbar` aus, `freigegeben` und `eligible` können noch dastehen und der Lead fehlt in der Liste | Lead in Airtable ansehen, vor allem `Wählbar`. Steht dort noch `freigegeben`: `Prüfung Entscheidung` leeren und `Eligibility Status` auf `blocked` setzen, bis „Leads aus Firmen“ neu rechnet; nicht von Hand auf `needs_review`, die Freigabe kann eine Sperre überschrieben haben |

Die übrigen Codes (`log_failed_not_changed`, `not_changed_log_stale`, `auth`, `rate_limit`, `airtable_error`) bedeuten dasselbe wie bei den Schaltern.

Kontrolle nach dem Deploy (jeder Schritt schreibt in Airtable und braucht ein „bestätige“):

1. Rechte des Schreib-Tokens: `data.records:read` und `data.records:write` auf der Base „StepSales“. Gebraucht werden die Tabellen `Leads`, `Firmen` (nur lesen) und `Fehler-Log`.
2. Wählbetrieb aus. Einen Test-Lead (`Testdaten` = an, ohne Telefonnummer, mit verknüpfter Test-Firma) auf `needs_review` setzen, freigeben, Felder und Fehler-Log vergleichen, danach `Wählbar` ausschalten.
3. Dasselbe mit „Ablehnen“ und mit `DNC` = an (erwartet: `review_dnc`, keine Änderung).

Zurücknehmen: vorige Version des Workers ausrollen oder den Schreib-Token entfernen (sperrt auch die Schalter).

### Kampagne aus Datei anlegen (Issue #245)

Stand 2026-12-25: eingerichtet. Karte deployt (Version `3cdf265e`), beide Secrets gesetzt (dadurch neue Worker-Version `8c1cc60c-86ca-4330-b145-728e0fd7a9ae`, gleicher Code), Workflow in n8n aktiv. Testlauf mit `TEST_IMPORT_245` bestanden, Testdatensätze gelöscht. Was die Karte tut: [`dashboard/README.md`](../../dashboard/README.md), „Kampagne aus Datei anlegen“.

**Einrichten (Owner oder Adel; Deploy und Aktivieren je mit „bestätige“):**

1. Secrets setzen; die Werte tippt der Mensch ein. Das erste ist der Wert der n8n-Credential „StepSales Kampagnen-Import Secret“, das zweite hat die Form `a@example.com=Adel,b@example.com=Denis` mit den Adressen der Anmeldung.

```
npx wrangler secret put KAMPAGNEN_IMPORT_SECRET
npx wrangler secret put KAMPAGNEN_IMPORT_PERSONEN
```

2. Dashboard deployen, dann „StepSales – Kampagnen-Import“ in n8n aktivieren.
3. Kontrolle mit einer TEST-Datei und „Als Testdaten kennzeichnen“: prüfen, anlegen, Datensätze in Airtable und Eintrag im Fehler-Log ansehen, Testdatensätze löschen. Dazu einmal die Webhook-Adresse ohne Secret aufrufen: erwartet 403.

**Regel:** Immer nur eine Person importiert. Zwei gleichzeitige Läufe können doppelte Datensätze anlegen.

| Meldung | Vorgehen |
| --- | --- |
| „noch nicht eingerichtet“ | `KAMPAGNEN_IMPORT_SECRET` fehlt am Worker |
| „kein Name für das Protokoll“ | Adresse in `KAMPAGNEN_IMPORT_PERSONEN` ergänzen; der Name ist genau `Denis` oder `Adel` |
| „n8n lehnt das Secret ab“ | Worker und n8n haben verschiedene Werte: Secret am Worker neu setzen |
| „in n8n nicht aktiv“ | Workflow in n8n aktivieren |
| „Ausgang unbekannt“ | Zwei Minuten warten, in Airtable `Kampagnen` und `Fehler-Log` ansehen, danach neu prüfen |

Zurücknehmen: `npx wrangler secret delete KAMPAGNEN_IMPORT_SECRET` oder den Workflow in n8n abschalten.

### Termine und Follow-ups schreiben (#833)

Die Seite **Termine** (`#schedule`) nutzt `/api/control` mit den Aktionen `appointment_create`, `appointment_update` und `followup_update` und schreibt mit `AIRTABLE_WRITE_TOKEN` in die Tabellen `Termine` und `Follow-ups`. Jede Änderung wird zuerst im `Fehler-Log` protokolliert (Stufe `info`, Workflow „Voice Control (Dashboard)“, Person in `Meldung`), danach nach Airtable geschrieben. `appointment_create` und das Verschieben eines Termins prüfen dieselben Zeitregeln wie die Agentin (#914): mindestens 30 Minuten in der Zukunft (422 `start_too_soon`), höchstens 60 Tage voraus (422 `start_too_far`), kein Tag aus `Config.sperrtage` (422 `day_blocked`), innerhalb der Anrufzeiten aus `Config` (`timezone`, `call_days`, `call_window_start`, `call_window_end`), nie am Wochenende und Beginn spätestens 15 Minuten vor Ende (422 `outside_call_hours`); DNC-Leads bekommen keinen neuen Termin (409 `lead_dnc`). Neue Termine sind immer `scheduled` und übernehmen `Testdaten` des Leads. Gelesen werden keine `Empfänger`-E-Mails, kein `Kontext für Agent` und kein `Fehler`-Text. Ohne Schreib-Token bleibt die Seite lesbar, Schreibaktionen antworten 503.

### Seite „Auswertung“ (#834)

Die Seite **Auswertung** (`#evaluation`) liest Airtable nur, ohne neues Secret und ohne Airtable-Schreib-Token. Außer dem vorhandenen Grundstand (dort liest `Angebote` zusätzlich `Anruf`) liest sie `Anrufe` mit `Start`, `Agent`, `Typ`, `Testdaten`, `Kampagne` und den erklärenden Werten (`Ergebnis`, `Dauer Sek`, `Einwand-Typ`, Antwortzeit-/Antwort-/Überlappungsfelder, `Tool-Fehler`, `Tool-Ausfälle`, `Prompt-Version`; eine Anfrage, höchstens 20 Seiten, 60 Sekunden zwischengespeichert; Log `part` = `evaluation`). Der Monat kommt aus `?month=JJJJ-MM`; ungültige Eingaben antworten 400, ohne Airtable zu fragen. Regeln und Annahmen: [`dashboard/README.md`](../../dashboard/README.md), „Seite Auswertung" (Zuordnung Zahlung → Angebot → Anruf → Agent, Testdaten immer draußen, 30 Tage offene Monate, 30 Anrufe je Agent für die Rangliste).

**Monatsspeicher (#838):** Im KV `WATCH_STATE` schreibt die Seite je Monat den Schlüssel `evaluation_month:<JJJJ-MM>` (Summen je Monat, Agent, Richtung und Kampagne; keine Personendaten, keine Anruf-/Lead-/Angebots-/Zahlungskennungen; Kampagne als Record-ID). Er wird beim Öffnen der Auswertung für den gewählten Monat, den Vormonat und die sechs Verlaufsmonate live gerechnet und bei Änderung überschrieben (späte Zahlungen und Erstattungen berichtigen den Monat; Abschlussquote nach Anrufmonat). Ohne KV-Bindung oder bei Lesefehlern bleibt die Seite lesbar. Zum Zurücksetzen einzelne `evaluation_month:*`-Schlüssel in `WATCH_STATE` löschen; kein Deploy-Schritt nötig.

**Anrufliste und Details (#837):** Jede Zahl öffnet `/api/evaluation/drill?month=…&metric=…` (Anrufe bzw. Zahlungen hinter der Zahl; `calls`/`paid`/`closed`/`unassigned`/`refunded`/`mismatch`, optional `direction` und `agent`); dieselben Regeln, Testdaten draußen. „Anruf öffnen" ruft `/api/evaluation/call?id=rec…` und liest erst dann `Zusammenfassung`, `Langfuse Trace`, `Call-ID` am Anruf und die verknüpften `Termine` (jeweils eine weitere Airtable-Anfrage; Log `evaluation_call_read` ohne Inhalt). Fehlende Messwerte stehen als „fehlt", nie als 0. Testdaten/unbekannte IDs: 404 vor der Detailabfrage. Beide Adressen sind nur lesend (GET/HEAD) und verlangen Anmeldung wie die übrigen Seiten.

Kontrolle nach dem Deploy:

| Prüfung | Erwartet |
| --- | --- |
| Seite über die Navigation öffnen | Inhalt erscheint, kein roter Hinweis; Monat ist der laufende Monat in `Config.timezone`; die Adresse endet auf `#evaluation` |
| Gegen Airtable nachzählen: `Zahlungen` mit Status `paid` und `Bezahlt am` im Monat | Kachel „Bezahlte Abschlüsse“ nennt dieselbe Zahl und Summe von `Betrag erhalten`; Zahlungen ohne volle Kette Zahlung → `Angebot` → `Anruf` → `Agent` stehen unter „Ohne Zuordnung“ und in keiner Agentenzeile |
| Erstattung / falscher Betrag | `refunded` und `amount_mismatch` stehen in ihren eigenen Kacheln getrennt und sind in bezahlten Abschlüssen und Umsatz nicht enthalten |
| Monat wechseln, zum Beispiel auf den Vormonat | Neue Zahlen laden; „Vormonat“ vergleicht mit dem Monat davor; Abschlussquote je Agent zählt nach dem Monat der zugehörigen Anrufe, nicht nach dem Zahlungsdatum |
| Testdaten | `Testdaten`-Zahlungen, -Angebote und -Anrufe ändern keine Zahl; Filter Alle / Echtdaten / Testdaten ändert die Seite nicht |
| Workers-Logs: `airtable_refresh` | zusätzlich ein Eintrag mit `part` = `evaluation`, `requests` = 1 (je 100 Anrufe bis 20 Seiten) |
| KV `WATCH_STATE` → `evaluation_month:<Monat>` (#838) | Summen je Monat, Agent, Richtung und Kampagne; keine Namen, Nummern, E-Mails, Zusammenfassungen oder Datensatz-IDs von Anruf/Lead/Angebot/Zahlung. Ein späterer Abruf desselben Monats mit neuer Zahlung/Erstattung überschreibt den Schlüssel; ein leerer Live-Lauf lässt ihn stehen |
| Monatsvergleich nach Datenlöschung (#838) | Nach dem Entfernen der Live-Daten eines Monats (Anrufe/Zahlungen) zeigt die Seite für diesen Monat weiter die gespeicherten Summen; fehlt der KV-Schlüssel, bleibt die Seite mit live gerechneten Werten lesbar |
| Klick auf eine Zahl (#837) | Die Anrufliste erscheint; ihre Zahl stimmt mit der angeklickten Zahl überein (bei Zahlungs-Metriken ggf. mit Hinweis auf Zahlungen ohne Anruf/`transactions`). Jede Zeile nennt Dauer, Einwand, Antwortzeit, Tool-Fehler, Prompt-Version, Angebote; fehlende Werte stehen als „fehlt", nie als 0 |
| „Anruf öffnen" (#837) | Detailkarte zeigt Zusammenfassung (oder „Zusammenfassung fehlt."), Transkript (aus der R2-Ablage, nur für Personen aus `TRANSKRIPT_PERSONEN`; sonst Zustand wie bei „Gespräche"), Langfuse-Link (nur http/https) oder „Langfuse-Link fehlt.", Angebote und Termine. Log `evaluation_call_read` mit `call`, `transcript`, `hasSummary`, ohne Inhalt |
| Testdaten in Drill/Detail | Testanrufe und Testzahlungen erscheinen nie; `id` eines Testanrufs beantwortet `/api/evaluation/call` mit 404 vor jeder Detailabfrage |

### Fragen an die Auswertung (#841)

Deployt am 2026-12-30, nur mit Ersatzdiensten geprüft; ein echter Aufruf bei OpenRouter steht aus. Technik: [`dashboard/README.md`](../../dashboard/README.md), „Seite Auswertung“; Entscheidung: [ADR-0046](../adr/0046-fragen-an-die-auswertung.md). Ohne die folgenden Schritte zeigt die Karte „nicht eingerichtet“, alles andere bleibt gleich.

Einrichten (nur der Owner):

1. Modell `mistralai/mistral-small-2603` bestätigen (0,15 $ / 0,60 $ je 1 Mio. Token, gelesen am 2026-12-29) und den [aktuellen Preis](https://openrouter.ai/mistralai/mistral-small-2603) prüfen. Ist er gestiegen, lehnt OpenRouter die Anfragen ab, bis der Preis in `src/evaluation-ask.ts` angepasst ist.
2. Bei OpenRouter einen **eigenen** Schlüssel nur für Voice Control anlegen, nicht den von OpenCode. Eigene Obergrenze **10 $**, Zurücksetzen **monatlich**. Das ist die zweite Sperre neben dem Konto im Worker.
3. In den Datenschutz-Einstellungen des Kontos nur Anbieter ohne Training und ohne Datenspeicherung („ZDR only“) zulassen. Das gilt für das ganze Konto: vorher prüfen, ob OpenCode dann noch sein Modell bekommt.
4. Hinterlegen: `npx wrangler secret put OPENROUTER_API_KEY` (im Ordner `dashboard/`). Dann deployen. Dieser Deploy legt das Durable Object `ASK_BUDGET` an (Migration `v1-ask-budget`, nicht rücknehmbar, siehe „Rollback“).

Kontrolle nach dem Deploy:

| Prüfung | Erwartet |
| --- | --- |
| „Wie lief der ausgehende Agent im November?“ | „Verstanden als: November … · Ausgehend · alle Agenten · alle Kampagnen“, kurzer Text, Tabelle mit Vormonat |
| Klick auf eine Zahl | Anrufliste mit derselben Zahl; bei einem Monat aus dem Monatsspeicher (Anrufe gelöscht) der Hinweis, dass die Liste kürzer sein kann |
| Monat ohne Anrufe und Zahlungen | „Für diese Auswahl gibt es keine Daten“; bei OpenRouter kein neuer Eintrag |
| „Wie ist das Wetter?“, „Umsatz seit August“, „Wie lief Agent Beispiel im November?“ | je ein Hinweis, keine Antwort |
| Workers-Logs `evaluation_ask` | `result`, `reservedMicroUsd`, `costMicroUsd` (Millionstel Dollar); weder Frage noch Antwort |
| Aktivität bei OpenRouter | Anbieter Mistral, Preis wie `costMicroUsd` |

Störungen: `budget_used` = Monatsgrenze erreicht, geht am Monatsersten (UTC) weiter. `result` = `unavailable` mit `status` 401, 402 oder 403 = Schlüssel ungültig oder seine Obergrenze erreicht; 404 = kein Angebot passt zu Preis und Datenschutz (Statuscode dafür nicht belegt). Viele `rejected` = das Modell hält sich nicht an die Platzhalter, die Zahlen stimmen trotzdem.

**Abschalten:** `npx wrangler secret delete OPENROUTER_API_KEY` und den Schlüssel bei OpenRouter löschen. Die Karte zeigt dann wieder „nicht eingerichtet“.

### Seite „Preise und Ablauf“ (#840)

Unter **Verkauf → Preise und Ablauf** (`#pricing`, `/api/pricing`) zeigt Voice Control die aktiven `Kanäle` mit änderbarem `Verkaufspreis netto` (#896), als Altbestand nur zur Anzeige `Pakete` (inkl. `Einkauf netto` als Rollup) und `Einkaufspreise`, dazu `Abfrageliste` und `Einreichungen` (nur `Status`, Daten, `Testdaten`, `Notiz Team`; nie Token, Antworten, Dateien oder Verknüpfungen). Die Abfrageliste zeigt, ob eine aktive Frage noch `Platzhalter` ist (`placeholderBlocked`). Der Filter Alle / Echtdaten / Testdaten wirkt auf die Einreichungen.

- **Preise ändern:** Nur `POST /api/control` mit `action: 'pricing_update'`, `confirm: true`, `kind: 'channel'`, Record-ID, neuem Wert und `base` (Version aus der Seite). Erlaubt ist nur `Kanäle.Verkaufspreis netto`, der Preis, zu dem die Agentin verkauft (#460); `Pakete` und `Einkaufspreise` liest kein Workflow, sie sind nicht änderbar (400 `bad_kind`). Ein Verkaufspreis unter `Kanäle.Einkauf netto` oder ohne Einkaufspreis antwortet 422 `price_below_cost` ohne Protokoll oder Schreiben; vor dem Patch wird auch der Einkaufspreis erneut geprüft; ungültige oder negative Werte 400 `bad_value`; veralteter Stand 409 `conflict`.
- **Rückfrage, Protokoll zuerst, Nachprüfung:** Die Oberfläche fragt per `window.confirm`; der Worker schreibt zuerst ins `Fehler-Log` (Stufe `info`, Workflow „Voice Control (Dashboard)“, Person, Zeit, Art, Feld, alt/neu), liest unmittelbar vor dem Patch erneut und prüft die Version; Änderungen dazwischen werden mit zweitem Eintrag „nicht ausgeführt“ und 409 abgelehnt. Scheitert das Protokoll, wird nicht geschrieben (`log_failed`, 502); scheitert der Patch, folgt ein Fehlereintrag und `write_failed` (502). Nach der Änderung wird der Seitenspeicher mit Versionsschutz geleert.
- **Durable Object `PRICE_LOCK`:** Bindung in `wrangler.jsonc`, Klasse `PriceLock` in `src/price-lock.ts`, eine gemeinsame Instanz für alle Preisänderungen. Der Anfrage-Rumpf wird vor der Warteschlange gelesen; Airtable-Aufrufe sind auf 10 Sekunden begrenzt. Ohne Bindung antwortet `/api/control` 503 `not_configured` bzw. 502 `lock_failed` und schreibt nichts. Deploy legt Bindung und Migration `v1-price-lock` (`new_sqlite_classes: ["PriceLock"]`) an; die Migration ist nicht rücknehmbar (ADR-0042).
- **„Braucht dich“:** Der Grundstand liest `Einreichungen` (Eckdaten, eine zusätzliche Anfrage; die Übersicht hat jetzt neun Anfragen). Einreichungen mit Status `eingereicht` erscheinen unter „Braucht dich“ mit Anzahl und Link `#pricing`; veröffentlichte und abgebrochene nicht.

Kontrolle nach dem Deploy:

| Prüfung | Erwartet |
| --- | --- |
| Seite über Verkauf → Preise und Ablauf öffnen | Aktive Kanäle, Pakete und Einkaufspreise (ohne Eingabefeld), Abfrageliste und Einreichungen erscheinen; Filter Alle/Echtdaten/Testdaten ändert nur die Einreichungen |
| Kanalpreis unter `Einkauf netto` speichern | Oberfläche und Worker lehnen ab (`price_below_cost`); kein neuer Fehler-Log-Eintrag, `Verkaufspreis netto` unverändert |
| Kanalpreis gültig ändern | Rückfrage; Fehler-Log-Eintrag „Voice Control: Preis geändert …“ mit alt/neu steht vor dem Airtable-Patch; nur `Kanäle.Verkaufspreis netto` geändert; das nächste Angebot der Agentin nennt den neuen Preis |
| Zwei Tabs mit altem Stand | Der zweite bekommt 409 `conflict`, Airtable behält die erste Änderung |
| Ohne Bindung `PRICE_LOCK` | 503 `not_configured`, Airtable unverändert |
| Einreichung auf `eingereicht` | Erscheint in „Braucht dich“ mit Anzahl und Link auf `#pricing`; `veröffentlicht`/`abgebrochen` nicht |

### Webhooks bei Störungen (#836)

Der Wächterlauf (alle 5 Minuten) schickt bei Dienstausfällen, Abstürzen, `Fehler-Log`-Einträgen der Stufen `error`/`critical`, Alarm-Workflow-Ausfall und Entwarnung signierte Aufträge an den Ingenieur-Agenten (#844). Vertrag und Inhalt: [`docs/contracts/engineer-webhook.md`](../../docs/contracts/engineer-webhook.md). Ohne die beiden Secrets ist die Zustellung aus (kein KV-, kein Airtable-Zugriff). Sind beide gesetzt, liest der Wächterlauf zusätzlich offene `error`/`critical`-Einträge im `Fehler-Log` (nur `Stufe`, `Zeit`, `Quelle`, `Workflow`, höchstens 2 Seiten à 100) und legt den Zustand im KV `WATCH_STATE` unter `engineer_webhooks` ab.

Einrichten (Owner, einmalig; derselbe Secret-Wert steht beim Empfänger):

```bash
npx wrangler secret put ENGINEER_WEBHOOK_URL
npx wrangler secret put ENGINEER_WEBHOOK_SECRET
```

`ENGINEER_WEBHOOK_URL` ist `https://…` ohne Zugangsdaten; `ENGINEER_WEBHOOK_SECRET` mindestens 16 Zeichen. Abschalten: beide Secrets löschen (`npx wrangler secret delete …`); offene Aufträge und `active` bleiben im KV liegen.

Kontrolle nach dem Deploy und Einrichten:

| Prüfung | Erwartet |
| --- | --- |
| Workers-Logs: `{"message":"watch_webhooks",…}` | je Lauf mit `delivered`, `failed`, `pending`, `deferred`; ohne Konfiguration fehlt die Zeile |
| Testausfall (Dienst kurz stören) | im ersten fehlgeschlagenen Lauf noch kein Auftrag; im zweiten Lauf genau **ein** `POST` an die konfigurierte Adresse mit `X-StepSales-Signature: t=…,v1=…`, `kind: fault`, `system`, `level`, `time` (= Beginn), `link`; kein Fehlertext. Weitere Läufe während der Störung senden keinen zweiten Auftrag. `time` bleibt der Beginn, auch wenn der Dienst schon vor dem Einschalten des Webhooks ausfiel |
| Entwarnung (Dienst wieder `ok`) | genau ein weiterer Auftrag mit `kind: recovery`, `level: info`, gleicher Bereich |
| Signatur am Empfänger mit falschem Secret oder 301 Sekunden alter Zeit | abgewiesen (`invalid` bzw. `expired`); Referenzprüfung: `dashboard/src/webhooks.ts`, `verifyWebhookSignature` |
| Empfänger antwortet 500 | derselbe Auftrag (gleiche `id`) in den nächsten Läufen erneut, höchstens 3 Versuche; danach eine Telegram-Meldung „Webhook-Auftrag nicht zugestellt“ und keine weiteren Versuche |
| Mehr als 10 neue Störungen in einer Stunde | höchstens 10 Zustellversuche in dieser Kalenderstunde (UTC); der Rest `pending`/`deferred`, in der nächsten Stunde |
| KV `WATCH_STATE` → `engineer_webhooks` | `active`, `pending`, `hour`, `attemptsThisHour`, `notices` (höchstens 20); zum Zurücksetzen Schlüssel löschen |
| Secret `ENGINEER_WEBHOOK_SECRET` | steht nie in Logs, Aufträgen oder Fehlermeldungen |

### Ingenieur-Agent OpenCode (#844)

Deployt am 2026-12-30, **nicht eingerichtet**. Ablauf und Restrisiken: [ADR-0048](../adr/0048-ingenieur-agent-opencode.md).

**Einrichten (macht nur der Owner, nach „bestätige“; Reihenfolge einhalten):**

1. **Vorbereiten:** „Webhooks bei Störungen“ noch nicht einschalten. Vorher muss der MCP-Zugang (#835) deployt und eingerichtet sein. Erledigte Zeilen im `Fehler-Log` abhaken, sonst verbrauchen alte Fehler die ersten Tage.
2. **Service-Token** in Zero Trust anlegen (Weg wie unter „MCP-Zugang für Agenten“, Schritt 1 und 2) und in `AGENT_CLIENT_IDS` mit genau dem Namen `opencode` eintragen.
3. **Dashboard deployen** wie unter „Neue Version“. Der Deploy legt `ENGINEER_LEDGER` an (Migration `v1-engineer-ledger`, nicht rücknehmbar).
4. **Zwei eigene Zufallswerte** erzeugen (je mindestens 16 Zeichen, nicht denselben): einen für den Webhook, einen für den Rückweg. `npx wrangler secret put ENGINEER_DIAGNOSIS_SECRET`.
5. **GitHub-Secrets** des Repos: `VC_ACCESS_CLIENT_ID`, `VC_ACCESS_CLIENT_SECRET` (aus Schritt 2), `ENGINEER_DIAGNOSIS_SECRET` (aus Schritt 4). `OPEN_ROUTER_API_KEY` gibt es schon.
6. **GitHub-Token** (fine-grained, nur dieses Repo, nur „Actions: Read and write“, mit Ablaufdatum) im Konto `dsactivi-2` oder `adelddev`; andere Konten startet der Workflow nicht.
7. **Empfänger deployen**, Domain wählen (offen, eigene Subdomain **ohne** Access davor; der Wächter meldet sich dort nur mit der Signatur an):

   ```bash
   npx wrangler deploy -c wrangler.engineer.jsonc --domain <DOMAIN>
   npx wrangler secret put ENGINEER_WEBHOOK_SECRET -c wrangler.engineer.jsonc
   npx wrangler secret put GITHUB_DISPATCH_TOKEN -c wrangler.engineer.jsonc
   ```

   Verlangt Wrangler die beiden Pflicht-Secrets schon beim ersten Deploy, sie mit `--secrets-file` aus einer Datei außerhalb des Repos mitgeben und die Datei danach löschen. Der Ablauf ist hier nicht ausprobiert.
8. **Webhook einschalten** (Abschnitt oben): `ENGINEER_WEBHOOK_URL` = `https://<DOMAIN>/`, `ENGINEER_WEBHOOK_SECRET` = derselbe Wert wie in Schritt 7.

| Prüfung | Erwartet |
| --- | --- |
| Testzeile im `Fehler-Log` (Stufe `error`, `Testdaten`) | nach höchstens 5 Minuten ein Lauf „Ingenieur-Agent“ auf GitHub; an der Zeile steht „OpenCode sucht die Ursache“, danach die Diagnose |
| Protokoll des Laufs | keine Kennung, kein System, keine Diagnose, kein Ablehnungsgrund; kein Artefakt außer `vorschlag` |
| Codefehler gefunden | Entwurfs-PR vom Branch `diagnose/<Lauf>-<Versuch>` mit festem Text; gemergt wird von Hand |
| Vierte Störung am selben UTC-Tag | Lauf endet vor dem Modell; an der Zeile steht „Keine Diagnose“ |
| Lauf abgebrochen | 60 Minuten später eine Telegram-Meldung „OpenCode hat nicht geantwortet“ |

| Beobachtung | Vorgehen |
| --- | --- |
| Telegram „Webhook-Auftrag nicht zugestellt“ | Workers-Logs des Empfängers, `engineer_receiver`: `signature` = Secrets verschieden, `github_401`/`github_403` = Token abgelaufen oder ohne Recht, `github_404` = Workflow nicht auf `main` |
| Lauf rot, „Buchung nicht angenommen“ oder „Diagnose nicht angenommen“ | Workers-Logs des Dashboards, `engineer`: `code` nennt den Grund (zum Beispiel `forbidden`, `signature`, `number`) |
| Lauf grün, aber „nicht eingerichtet“ | ein GitHub-Secret aus Schritt 5 fehlt |
| Link am Eintrag findet keinen PR | Job „vorschlagen“ im Lauf ansehen: noch nicht fertig, `OPENCODE_PUSH_TOKEN` abgelaufen oder „Keine erlaubte Änderung“ |
| Job „vorschlagen“ endet rot | Scheitert `gh pr create`, wartet der Job 15 s und prüft, ob GitHub doch einen PR zum Branch kennt. Nur bei 0 gefundenen PRs löscht er den Branch wieder (der Patch bleibt bis zu 3 Tage als Artefakt); kennt GitHub genau einen PR, läuft er weiter. Ohne genau einen PR endet der Lauf rot, der Link am Eintrag bleibt leer. |
| Modelllauf gescheitert | Guthaben und Limit bei OpenRouter prüfen; der Grund steht absichtlich nicht im Protokoll |

**Abschalten:** `npx wrangler secret delete ENGINEER_DIAGNOSIS_SECRET` (keine Buchung, also kein Modelllauf mehr) und die beiden Webhook-Secrets löschen. Für ganz aus auch GitHub-Token und Service-Token widerrufen. Die Bindung `ENGINEER_LEDGER` bleibt.

### Seite „Texte“ (#839)

Unter **Einstellungen → Texte** (`#texts`, `/api/texts`) liest Voice Control `Leitfäden` (Feldtexte), `Mail-Vorlagen` (`Betreff`, `Text`) und `Marketing-Aussagen` (`Aussage`, mit Quelle und Gültigkeit) mit dem Lese-Token; kein neues Secret. Schreiben geht über `/api/control` (`action: 'text_save'` oder `'text_restore'`, `confirm: true`, gleicher Origin-/JSON-/Token-Schutz wie die Schalter) mit `AIRTABLE_WRITE_TOKEN` nur in die drei Texttabellen und nur in die bearbeitbaren Felder. Jeder Eintrag trägt eine `version`; die Aktion muss den gesehenen Stand als `base` mitschicken. Passt er nicht, antwortet der Worker 409 `conflict`; zwischen Protokoll und Patch liest er erneut und prüft die Version, damit fremde Änderungen nicht überschrieben werden. Geschrieben werden nur geänderte Felder; die Oberfläche merkt sich beim Aufbau des Formulars Vergleichsstand und Version, schickt nur geänderte Felder und zeigt bei Konflikt einen Hinweis statt eines rohen Codes. Jede Textaktion läuft durch das Durable Object `TEXT_LOCK` (Bindung in `wrangler.jsonc`, Klasse `TextLock`, eine Instanz je Textzeile), damit gleichzeitige Speicherungen auch aus verschiedenen Worker-Instanzen nacheinander laufen; der Anfrage-Rumpf wird vor der Warteschlange gelesen, Airtable-Aufrufe im Objekt sind auf 10 Sekunden begrenzt, die Folgenummer des Verlaufs wird dauerhaft im Durable Object vergeben und steigt auch bei gleicher Millisekunde und scheiterndem Auflisten streng an. Ohne Bindung antwortet `/api/control` 503 `not_configured` bzw. 502 `lock_failed` und schreibt nichts. Jede Änderung wird zuerst im `Fehler-Log` protokolliert (Stufe `info`, Workflow „Voice Control (Dashboard)“, `Meldung` mit Person, Zeit, Art/Kennung, alt/neu), dann nach Airtable geschrieben; scheitert das Protokoll, wird nichts geschrieben. Unbekannte Platzhalter in Mail-Vorlagen (`{{…}}`, bekannt sind die 20 aus `src/texts.ts` mit fiktiven Beispieldaten) lehnen das Speichern mit 422 `placeholder_missing` ab. Der vorige Stand liegt im KV `WATCH_STATE` unter `text_history:<art>:<record-id>:v1:<folge>:<zufall>` (eigener Schlüssel je Stand, höchstens 20 je Text); „Vorigen Stand wiederherstellen“ nimmt den jüngsten vom aktuellen abweichenden Stand, schreibt ihn erneut protokolliert zurück und entfernt den Schlüssel. Den ersetzten Stand sichert es vor dem Airtable-Patch im Verlauf (scheitert das, bleibt der Text unverändert und die Antwort ist 502 `history_failed`), sodass sich die Wiederherstellung wieder rückgängig machen lässt; gleiche Stände werden übersprungen. Scheitert das Speichern oder Löschen nach einem zweiten Versuch, warnt die Oberfläche (`historyCleanupFailed`), der nächste Aufruf räumt auf. Nach jeder Änderung erhöht `invalidateTextsCache` eine Version, sodass ein laufender Abruf keinen alten Stand in den Seitenspeicher legt und die Seite frisch lädt; abgelaufene Anmeldung zeigt den Sitzungshinweis. Deploy: Die neue Bindung `TEXT_LOCK` und Migration `v1-text-lock` (`new_sqlite_classes: ["TextLock"]`) legt `npx wrangler deploy` an; die Migration ist nicht rücknehmbar, ein Code-Rollback kann die Bindung ungenutzt lassen (ADR-0041).

Kontrolle nach dem Deploy:

| Prüfung | Erwartet |
| --- | --- |
| Seite über Einstellungen → Texte öffnen | Leitfäden, Mail-Vorlagen und Marketing-Aussagen stehen zur Auswahl; Vorschau zeigt Mail-Vorlagen mit Beispieldaten (z. B. `TEST Musterbau GmbH`), Filter Alle/Echtdaten/Testdaten ändert nichts |
| Mail-Vorlage mit `{{unbekannt}}` speichern | Oberfläche sperrt Speichern und nennt den fehlenden Platzhalter; `POST /api/control` antwortet 422 `placeholder_missing`, kein Airtable-Schreibzugriff, kein Fehler-Log-Eintrag |
| Text ändern und speichern | Fehler-Log-Eintrag „Voice Control: Text geändert …“ steht vor dem Airtable-Patch; zwischen Protokoll und Patch liest der Worker die Zeile erneut; Airtable enthält nur die geänderten bearbeitbaren Felder; Oberfläche zeigt neuen Text nach dem Neuladen |
| Zwei Tabs mit demselben Text | Der zweite speichert mit altem `base` und bekommt 409 `conflict`; Airtable behält die erste Änderung, die Oberfläche zeigt „inzwischen geändert“ |
| „Vorigen Stand wiederherstellen“ | Fehler-Log-Eintrag „Voice Control: Text wiederhergestellt …“; Airtable hat den vorigen Text; erneutes Wiederherstellen macht die Wiederherstellung rückgängig (wechselt zum ersetzten Stand); ohne Verlauf 409 `no_history` |
| Ohne Bindung `TEXT_LOCK` | Speichern/Wiederherstellen antwortet 503 `not_configured`, Airtable unverändert |
| Abgelaufene Anmeldung beim Speichern | Hinweis zur Anmeldung statt Code „0“ |
| Ohne Schreib-Token | Lesen bleibt möglich; Speichern/Wiederherstellen antwortet 503 `not_configured` |
| KV `WATCH_STATE` → `text_history:<art>:<id>:*` | je Stand ein eigener Schlüssel, höchstens 20 je Text, mit Person und Zeit; keine Tokens; beim Wiederherstellen kommt der ersetzte Stand hinzu |
| Durable Object `TEXT_LOCK` | Bindung vorhanden; zwei gleichzeitige Speicherungen derselben Zeile aus verschiedenen Tabs: eine klappt, die andere bekommt 409 `conflict` |
| Abruf überlappt eine Änderung | Der alte Abruf landet nicht im Seitenspeicher; die Seite liest frisch und zeigt den neuen Text |

### Seite „Anrufzeiten und Leitungen“ (#846)

Deployt am 2026-12-30, nur mit lokalen Ersatzdiensten geprüft. Kein neues Secret, keine Migration, kein neues Durable Object. Unter **Einstellungen → Anrufzeiten und Leitungen** (`#settings`, `/api/settings`) stehen `call_days`, `call_window_start`, `call_window_end`, `sperrtage`, `max_parallel_calls` und `max_attempts` aus `Config`; andere Schlüssel sind weder les- noch änderbar. Erlaubte Werte und Ablauf: [`dashboard/README.md`](../../dashboard/README.md), Abschnitt „Seite ‚Anrufzeiten und Leitungen‘“.

Kontrolle nach dem Deploy:

| Prüfung | Erwartet |
| --- | --- |
| Seite öffnen | sechs Werte wie in Airtable; fehlt eine Zeile oder steht sie doppelt, nennt die Seite den Schlüssel und legt nichts an |
| Antwort von `/api/settings` | nur die sechs Schlüssel, keine Zeitzone, keine Obergrenze, keine Zugangswerte |
| Ende des Fensters vor den Beginn legen und speichern | verständliche Meldung, kein Eintrag im Fehler-Log, Airtable unverändert |
| Einen Sperrtag weit in der Zukunft eintragen, speichern, wieder entfernen | je Änderung ein Eintrag „Voice Control: Config.sperrtage …“ mit altem und neuem Wert, Person in `Meldung` |
| Zwei Tabs mit demselben Stand, beide speichern | der zweite bekommt „inzwischen geändert“ (409 `conflict`) und zeigt den neuen Stand |
| Mehr Leitungen als die Obergrenze | abgelehnt (`over_hard_limit`), Airtable unverändert |

**Zurück zum alten Wert:** Er steht im Fehler-Log unter `Meldung` → `alt`; auf der Seite oder direkt in Airtable eintragen.

### Leads suchen, anlegen, bearbeiten (#832)

Deployt am 2026-12-30, nur mit lokalen Ersatzdiensten geprüft. Kein neues Secret, keine Migration; genutzt wird die vorhandene Bindung `PRICE_LOCK` mit eigener Instanz `leads`. Regeln und Ablauf: [`dashboard/README.md`](../../dashboard/README.md), Abschnitt „Leads suchen, anlegen, bearbeiten“.

Kontrolle nach dem Deploy, nur mit eigenen Testangaben:

| Prüfung | Erwartet |
| --- | --- |
| Nach einer ganzen Nummer suchen | der passende Lead; in der Adresse und im Worker-Log steht die Nummer nicht |
| Lead öffnen | „Herkunft“ zeigt Quelle, Titel, Ort und Daten der Anzeige; Kontaktdaten nur als „vorhanden“ |
| Lead mit neuer Firma und eigener Testnummer anlegen, zweimal schnell klicken | ein Lead, eine Firma; `Wählbar` aus, `Eligibility Status` = `blocked` (`no_posting`); zwei Einträge im Fehler-Log ohne Firma und Nummer |
| Dieselbe Nummer noch einmal anlegen | „Es gibt schon einen Lead“ mit Knopf zum vorhandenen, nichts geschrieben |
| Lead mit DNC öffnen | Felder und Speichern gesperrt |
| Nummer eines freigegebenen Testleads ändern | `Wählbar` aus, Freigabe leer, Lead steht in „Leads in Prüfung“ |

| Anzeige | Vorgehen |
| --- | --- |
| „Unklar, ob die Änderung angekommen ist“ | Lead neu suchen und öffnen; erst dann erneut speichern. Der zweite Eintrag im Fehler-Log sagt „Ausführung unklar“ |
| Firma angelegt, Lead nicht | `firma_angelegt` im zweiten Eintrag nennt die Record-ID; ein neuer Versuch verknüpft diese Firma |
| „Der Lead wird gerade angerufen“ | Ende des Gesprächs abwarten, spätestens 30 Minuten nach `Letzter Versuch`; steht `Reserviert bis` länger, siehe Reservierung in Airtable |
| „Diese Sperre kommt aus den Regeln“ | nicht umgehen; welche Sperren ein Mensch aufheben darf, ist offen (Denis) |

**Zurück:** Status und Gründe stehen im Fehler-Log unter `Meldung`. Die alte Nummer, E-Mail oder Firma und der alte Anzeigentitel stehen dort absichtlich nicht, nur im Versionsverlauf des Datensatzes in Airtable.

### Kampagnen anlegen und bearbeiten (#831)

Deployt am 2026-12-30, nur mit lokalen Ersatzdiensten geprüft. Kein neues Secret, keine Migration; genutzt wird die vorhandene Bindung `PRICE_LOCK` (eigene Instanz `campaigns`). Der Schreib-Token braucht Lese- und Schreibrecht für `Kampagnen` und `Fehler-Log`, wie für die Schalter. Felder, Grenzen und Ablauf: [`dashboard/README.md`](../../dashboard/README.md), Abschnitt „Kampagnen anlegen und bearbeiten“. Der Wortlaut in [ADR-0029](../adr/0029-verwaltung-airtable-interface-und-voice-control.md) wartet noch auf die Bestätigung durch den Owner.

Kontrolle nach dem Deploy (mit Häkchen „Als Testdaten kennzeichnen“):

| Prüfung | Erwartet |
| --- | --- |
| Neue Kampagne mit Name, Kampagnen-ID `TEST_…` und Produkt anlegen | ein Datensatz mit `Status` = `Entwurf`, `Rechtsgrundlage` leer; vorher ein Eintrag „Voice Control: Kampagne TEST_… als Entwurf angelegt“ |
| Dieselbe Eingabe noch einmal | „Diesen Entwurf gibt es schon“, kein zweiter Datensatz |
| Ziel ändern | Eintrag mit altem und neuem Wert, danach die Änderung |
| `Verantwortlich` ändern | im Eintrag nur der Feldname, kein Wert |
| Zwei Tabs mit demselben Stand, beide speichern | der zweite bekommt „inzwischen geändert“ (409 `conflict`) und den neuen Stand im Formular |
| Kampagne im Status `Aktiv` oder `Test` bearbeiten (Rückfrage ansehen, abbrechen) | die Rückfrage nennt die Folge für laufende Anrufe |

| Meldung | Vorgehen |
| --- | --- |
| „Unklar, ob gespeichert wurde“ (`change_unclear`) | in Airtable `Kampagnen` nach der Kampagnen-ID ansehen; erneutes Anlegen mit denselben Werten legt nichts doppelt an, wenn der Entwurf schon steht |
| `lock_failed` | Durable Object hat nicht geantwortet; Fehler-Log und Kampagne ansehen, dann erneut versuchen |

**Zurück zum alten Wert:** Er steht im Fehler-Log unter `Meldung` → `alt` (außer bei `Verantwortlich`, `Notiz` und Texten mit E-Mail-Adresse oder einer Folge ab 7 Ziffern, die kein Datum ist, zum Beispiel `1500-2000`: dort steht „(nicht protokolliert)“, und es hilft nur der Verlauf des Datensatzes in Airtable). Gelöscht wird eine falsch angelegte Kampagne in Airtable.

### Seite „Verbindungen“ (#845)

Deployt am 2026-12-30. Unter **Technik → Verbindungen** (`#setup`, `/api/setup`) steht je System „Verbunden“ oder der nächste Schritt. Kein neues Secret, keine neue Bindung. Die Prüfung liest nur; an Telegram geht `getChat`, keine Nachricht.

Kontrolle nach dem Deploy:

| Prüfung | Erwartet |
| --- | --- |
| Seite öffnen | acht Zeilen; Airtable, n8n, LiveKit, Stripe, Apify, Telegram und R2 „Verbunden“, sofern die Secrets gesetzt sind; Langfuse immer „Hier nicht prüfbar“ |
| Gruppe „StepSales Telegram“ | keine neue Nachricht durch das Öffnen der Seite |
| Antwort von `/api/setup` im Browser ansehen | je System nur `id` und `code`, kein Schlüssel und keine Adresse |

| Anzeige | Vorgehen |
| --- | --- |
| „Nicht eingerichtet“, „Zugang abgelehnt“ | Secret aus der Zeile neu setzen: Abschnitt „Stufe 2“, für Telegram „Wächter“, für Airtable „Erster Deploy“, Schritt 1 |
| „Zielchat nicht erreichbar“ (Telegram) | Bot in die Gruppe aufnehmen, `TELEGRAM_CHAT_ID` mit `Config.telegram_chat_id` vergleichen |
| „Fehler“ | Workers-Logs: `live_http` (n8n, LiveKit, Stripe, Apify) oder `setup_telegram` mit Status. Bei n8n mit 404 die Configuration Rule aus „Stufe 2“ prüfen. Airtable: `airtable_config` (während einer Pause der letzte `airtable_refresh`) mit Status (404: `AIRTABLE_BASE_ID` prüfen, 422: Feldnamen in `Config`). R2: `transcript_store_read` mit der [R2-Nummer](https://developers.cloudflare.com/r2/api/error-codes/) (10006: Bucket `stepsales-transkripte` fehlt, 0: R2 nannte keine) |
| R2 „Nicht eingerichtet“ | Bindung `TRANSCRIPTS` fehlt am Worker: „Seite ‚Gespräche‘ und Transkript-Ablage“ |
| Langfuse | in Langfuse nachsehen, ob der letzte Anruf einen Trace hat; fehlt er, `LANGFUSE_*` am Agent prüfen ([deploy.md](deploy.md)) |

## Wächter (Issue #696)

Was er prüft: [`dashboard/README.md`](../../dashboard/README.md), Abschnitt „Wächter“. Stand 2026-12-23: deployt mit Version `b96c7e06` (siehe „Deploy-Verlauf“), beide Secrets gesetzt, Probe der Nachricht bestanden.

**Einrichten (Owner, einmalig, vor dem Deploy):** dieselben Werte wie für „Alert“ in n8n, also Bot @Verena_StepSales_bot und die Gruppe „StepSales Telegram“. Das Token gibt @BotFather mit `/token` aus (nicht `/revoke`, sonst verliert n8n den Zugang). Die Chat-ID steht in Airtable, `Config`, Schlüssel `telegram_chat_id`. Jeder Befehl fragt nach dem Wert:

```
npx wrangler secret put TELEGRAM_BOT_TOKEN
npx wrangler secret put TELEGRAM_CHAT_ID
```

Den KV-Speicher `WATCH_STATE` legt `npx wrangler deploy` beim ersten Mal selbst an. Trägt Wrangler dabei die `id` in `wrangler.jsonc` ein, diese Zeile per PR übernehmen (kein Geheimnis). Wer über die Cloudflare-API deployt, legt Speicher und Zeitplan von Hand an. Seit #829 liegen dort zusätzlich `incidents` (Wächter-Meldungen mit Beginn, Ende, Zustand und Systemprotokoll; höchstens 30, offene nie gekürzt), `reports` (Tagesberichte, höchstens 60 Tage), `ae:<id>:…` (je menschlicher Änderung ein eindeutiges Ereignis; die neuesten 20 je Eintrag werden gebündelt gelesen, ältere räumt die Aktion auf). Sie sind bei „Fehler und Alerts“ unter „Alarmzentrale“ sichtbar und über `/api/control` (`watch_incident`) zu erledigen, zuzuweisen und zu kommentieren; Telegram-Links auf `/#alerts?entry=<id>` springen dorthin. Aktionen schreiben nie in `incidents`, `state` oder `reports`; so überschreiben sie sich auch über Worker-Isolates nicht. Seit #895 (deployt am 2026-12-30) kommen `open_incidents` (Kennungen der nicht erledigten Einträge) und `reminder` (Zeit der letzten Erinnerung) dazu. Ohne KV-Bindung bleibt die Seite lesbar und zeigt keine Einträge; ein nicht lesbarer Speicher wird gemeldet. Neue KV-Schlüssel brauchen keinen Deploy-Schritt außer dem normalen `npx wrangler deploy`.

**Kontrolle nach dem Deploy:**

1. Cloudflare → Workers & Pages → `stepsales-dashboard` → Logs: alle 5 Minuten `{"message":"watch","down":[],…}`.
2. Probe der Nachricht, mit „bestätige“: In n8n „StepSales – Alert“ kurz abschalten. Nach 5 bis 10 Minuten kommt „🔴 Alarm-Workflow: ist in n8n nicht aktiv“. Wieder einschalten, danach kommt „✅“.

| Nachricht | Vorgehen |
| --- | --- |
| 🔴 n8n | `https://n8n.activi.io` öffnen. Lädt es nicht: Server prüfen. Es wird nicht gewählt, solange n8n steht |
| 🔴 Alarm-Workflow … Airtable antwortet nicht | [status.airtable.com](https://status.airtable.com) und Token in n8n prüfen |
| 🔴 Alarm-Workflow, Airtable antwortet | Letzte Ausführungen von „StepSales – Alert“ in n8n ansehen |
| 🔴 LiveKit, Stripe oder Apify „Zugriff abgelehnt“ | Schlüssel am Worker abgelaufen oder widerrufen, Abschnitt „Stufe 2“ |
| 🔔 Erinnerung (#895, deployt am 2026-12-30; alle 4 Stunden, 8 bis 20 Uhr) | `#alerts` öffnen und jeden Punkt abarbeiten: Wächter-Einträge dort auf „Erledigt“, Einträge im Fehler-Log in Airtable (`Erledigt`). Danach verschwindet der rote Balken und die Erinnerung hört auf |
| 🔴 Zahlung abgebrochen (kommt über „Alert“, #895) | Lauf in n8n öffnen (Link oder Lauf-Nummer in der Meldung), in Stripe prüfen, ob die Rechnung angelegt und verschickt ist, nachholen, `Erledigt` setzen. Die Anrufe laufen weiter |
| 🟠 Workflow abgestürzt (kommt über „Alert“) | Link in der Meldung öffnen, Ursache beheben, im Fehler-Log `Erledigt` setzen |

**Abschalten:** `"crons": []` in `wrangler.jsonc` und neu deployen.

## Live-Status (Issue #794)

Stand 2026-12-25: aktiv, Issue [#806](https://github.com/dsactivi-2/StepSales_v2/issues/806); seit 2026-12-28 alle 8 Stunden (00:00, 08:00, 16:00 UTC), vorher täglich 06:00 UTC. Service-Token und Policy `StepSales Live-Status` sind angelegt (Dauer 1 Jahr, läuft also im Dezember 2027 ab), alle drei Secrets gesetzt. Zwei Läufe hintereinander: der erste legte das Issue an, der zweite änderte dasselbe, ohne Kommentar. `/api/status` liefert den kurzen Stand als Markdown; `live-status.yml` schreibt ihn in das feste Issue **„Live-Status“**. Der Workflow legt das Issue beim ersten Lauf selbst mit dem `GITHUB_TOKEN` an: dadurch startet OpenCode nicht, es trägt kein `Backlog`-Label und hält keine Backlog-Stufe auf. Spätere Läufe ändern nur den Text desselben Issues, keine Kommentare.

Inhalt aus Voice Control: Zeitstempel, n8n-Workflows aktiv/inaktiv mit Version, laufende LiveKit-Agents, Stripe-Modus (Test oder echt, nie Beträge) und sieben feste `Config`-Schalter (`dial_enabled`, `payment_enabled`, `test_mode`, `scraping_enabled`, `scraping_schreiben`, `hormones_enabled`, `leads_nur_testdaten`). Die GitHub Action ergänzt `main`-Commit und offene Issues je `Backlog N` (nur Zahlen, ohne das Live-Status-Issue selbst). Jede Quelle wird frisch gelesen; ein Ausfall steht als `nicht gelesen (Code)` im Text, nie ein alter Wert. Ausgabe ohne Secrets, Firmen, Umsätze, Telefonnummern und Gesprächsdaten.

**Prüfung (`dashboard/scripts/live_pruefung.py`):** Läuft bei jedem Live-Status mit und steht im Issue unter „Prüfung“. Sie ist nur lesend. Ein ❌ macht den Lauf rot.

| System | Geprüft |
| --- | --- |
| n8n | lesbar, mindestens ein Workflow aktiv, „Ergebnisabgleich“ steht unter „Aktiv“ (#1070); Versionen vergleicht `n8n-drift-check.yml` täglich |
| Airtable | lesbar, `test_mode` = `true`, `payment_enabled` = `false`; Felder vergleicht `airtable-schema-drift.yml` wöchentlich |
| LiveKit | beide Agents laufen mit der Version aus „Zuletzt deployt“ in [`deploy.md`](deploy.md) |
| Stripe | lesbar, Schlüssel im Testmodus |

Zum Pilot mit echten Kunden die Soll-Werte im Skript bewusst ändern. LiveKit und Stripe brauchen einen Dashboard-Deploy mit diesem Stand; bis dahin steht dort „Abschnitt fehlt“.

**Einrichten (nur nach „bestätige“ von Denis oder Adel):**

1. **Service-Token in Cloudflare Access:** Zero Trust → Access controls → Service credentials → Service Tokens → Create Service Token, Name `StepSales Live-Status`, Dauer z. B. 1 Jahr. Client ID und Secret werden nur einmal angezeigt; Werte geheim halten und in Schritt 2 direkt in GitHub eintragen.
2. **Policy:** In der bestehenden Access-Anwendung für `vc.activi.io` eine Policy mit Aktion **Service Auth** und Include **Service Token** `StepSales Live-Status` anlegen (die bestehende E-Mail-Policy bleibt für Menschen unverändert). Cloudflare lässt das Service-Token damit an der Anwendung durch; der Worker akzeptiert nur das Token mit der Client-ID aus `STATUS_CLIENT_ID` (Schritt 4) und nur auf `/api/status`. Auf allen anderen Pfaden antwortet er mit 403 (`email_missing`), auch für Oberfläche, `/api/summary`, `/api/live` und `/api/me`. Es gelten weiter dieselben `TEAM_DOMAIN`- und `POLICY_AUD`-Werte; die Prüfung im Worker bleibt Pflicht (Access davor ist kein Ersatz).
3. **GitHub-Secrets:** Repository → Settings → Secrets and variables → Actions → New repository secret: `CF_ACCESS_CLIENT_ID` und `CF_ACCESS_CLIENT_SECRET` (beide Werte des Service-Tokens, nichts in den Code oder Chat).
4. **Dashboard deployen** (nach „bestätige“): `cd dashboard && npm ci --ignore-scripts && npm run check`, dann `npx wrangler deploy`. Danach die Client-ID aus Schritt 1 als Worker-Secret setzen: `npx wrangler secret put STATUS_CLIENT_ID`. Ohne sie lehnt der Worker jedes Service-Token ab.
5. **Kontrolle:** Zuerst ohne Service-Token `/api/status` aufrufen → ohne Anmeldung lehnt Cloudflare Access ab (302) bzw. der Worker ohne Token mit 403. Dann Actions → **Live-Status** → Run workflow oder `gh workflow run live-status.yml`. Erwartet: Lauf grün, festes Issue „Live-Status“ angelegt/aktualisiert, Text beginnt `# Live-Status` und `Stand: …`, enthält Abschnitte `## n8n`, `## Config`, `## GitHub`, `## Offene Issues`. Ein zweiter Lauf ändert dasselbe Issue (gleiche Nummer), legt kein zweites an und schreibt keinen Kommentar.
6. **Danach (eigener Doku-PR; erledigt am 2026-12-25):** Live-Werte aus `README.md`, `docs/PLAN.md` und der Übersicht in `n8n/workflows/README.md` entfernen und auf das Issue „Live-Status“ verlinken.

**Bei Störungen:**

| Beobachtung | Vorgehen |
| --- | --- |
| Workflow rot, `curl` scheitert | Service-Token abgelaufen/gesperrt oder Policy fehlt; Access-Log prüfen, Token erneuern und GitHub-Secrets aktualisieren. Das Issue bleibt auf dem letzten gültigen Stand, der Lauf überschreibt es nicht |
| `/api/status` antwortet 403 `email_missing` | `STATUS_CLIENT_ID` fehlt im Worker oder passt nicht zur Client-ID des Service-Tokens; auch nach dem Erneuern des Tokens neu setzen |
| Im Issue steht `nicht gelesen (auth)` | Der Worker-Schlüssel für die Quelle (n8n, Airtable) ist abgelehnt; Secrets in Cloudflare prüfen. |
| `nicht gelesen (not_configured)` | Zugehöriges Worker-Secret fehlt (n8n oder Airtable-Lese-Token) |
| `main: nicht gelesen` | GitHub hat den Commit nicht geliefert; nächster Lauf genügt meist |
| Workflow rot bei der Issue-Liste | GitHub-API gestört; das Issue behält seinen letzten Stand, Lauf wiederholen |
| Issue fehlt nach erstem Lauf | Workflow-Log ansehen; das Anlegen braucht `issues: write`, das der Workflow nur für diesen Job hat |

**Rücknahme:** GitHub-Secrets `CF_ACCESS_CLIENT_ID`/`CF_ACCESS_CLIENT_SECRET` löschen und/oder Service-Token in Cloudflare deaktivieren; Workflow `live-status.yml` deaktivieren. Für ganz zurück: vorige Worker-Version ausrollen. Das Issue „Live-Status“ bleibt als Text stehen, bis es jemand schließt/löscht.

## Eigene Anmeldung mit WorkOS (Issue #830)

Deployt am 2026-12-30, **nicht eingerichtet**. Ohne `LOGIN_PROVIDER` ändert ein Deploy nichts an der Anmeldung. Begründung, Quellen und offene Punkte: [ADR-0045](../adr/0045-eigener-login-mit-workos.md); Verhalten: `dashboard/README.md`, „Eigene Anmeldung mit WorkOS“.

**Vor dem Einschalten:** WorkOS speichert Kundendaten nach eigener Angabe in den USA (AWS us-east-1, Sicherungen us-west-2; [Sicherheitsangaben](https://workos.com/blog/workos-security-review), gelesen am 2026-12-29); eine EU-Region ist nicht belegt. Dass Name, Mail, IP-Adresse und Anmeldezeiten dort liegen, ist in Ordnung (Denis, 2026-12-30). Der Vertrag zur Auftragsverarbeitung fehlt noch; bis dahin keine echte Person in WorkOS anlegen.

**Einrichten (macht nur der Owner, nach „bestätige“):** Zuerst alles in der Staging-Umgebung von WorkOS mit einer Testperson durchspielen, dann in Produktion.

1. **WorkOS-Umgebung** nur für Voice Control. Der API-Schlüssel gilt für die ganze Umgebung.
2. **Authentication:** „Sign up“ aus. „Multi-factor auth“ auf **Required**. Nur Passwort, Mail-Code (Magic Auth) oder Passkey einschalten; SSO und fremde Konten (Google usw.) aus, der Worker lehnt sie ab.
3. **Applications → Redirects:** Redirect URI `https://vc.activi.io/auth/callback`, Initiate login URI `https://vc.activi.io/auth/login`, Sign-out URI `https://vc.activi.io/auth/signed-out` als Standard.
4. **Applications → Sessions:** „Access token duration“ kurz lassen, höchstens 5 Minuten. „Maximum session length“ und „Inactivity timeout“ legt der Owner fest (offen).
5. **Einladen:** Users → Invites, je Person eine Einladung. Dieselbe Adresse muss in `ALLOWED_EMAILS` und in der Access-Regel stehen.
6. **Aussteller lesen:** `https://api.workos.com/user_management/<Client-ID>/.well-known/openid-configuration` öffnen, den Wert `issuer` genau übernehmen. Hat die Umgebung einen abweichenden Aussteller eingestellt, gilt dieser (WorkOS-Support fragen).
7. **Deploy** wie unter „Neue Version“, noch ohne `LOGIN_PROVIDER`. Kontrolle: Anmeldung über Access wie bisher.
8. **Secrets setzen**, `LOGIN_PROVIDER` zuletzt (Werte nur in die Eingabe von Wrangler, nie in Chat oder Issue):

   ```
   npx wrangler secret put WORKOS_CLIENT_ID
   npx wrangler secret put WORKOS_API_KEY
   npx wrangler secret put WORKOS_ISSUER
   openssl rand -base64 32 | tr '+/' '-_' | tr -d '=\n' | npx wrangler secret put WORKOS_COOKIE_KEY
   npx wrangler secret put LOGIN_PROVIDER      # Wert: workos
   ```

9. **Kontrolle:** Privates Fenster: Access, dann AuthKit mit zweitem Faktor, dann die Übersicht. „Abmelden“ führt auf „Du bist abgemeldet“; „Anmelden“ fragt danach wieder nach Passwort und Code. Eine Person ohne Einladung und eine eingeladene Person außerhalb von `ALLOWED_EMAILS` kommen nicht hinein. Danach Workflow **Live-Status** starten: Er muss grün bleiben. In WorkOS bei der Testperson die Sitzung beenden: spätestens nach rund fünf Minuten „Anmeldung abgelaufen“.

**Eine Person sperren:** 1. Adresse aus `ALLOWED_EMAILS` nehmen (`npx wrangler secret put ALLOWED_EMAILS`), das wirkt mit der nächsten Anfrage. 2. In WorkOS ihre Sitzungen beenden (Users → Person → Sessions; belegt ist der Weg über die API, `POST /user_management/sessions/revoke`, der Knopf im Dashboard ist nicht geprüft), dann die Person löschen und eine offene Einladung zurückziehen. 3. Access-Regel wie unter „Zugang ändern“. **Zweiten Faktor zurücksetzen:** in WorkOS bei der Person, danach auch ihre Sitzungen beenden.

**Alle abmelden** (Verdacht auf kopierte Cookies): neuen `WORKOS_COOKIE_KEY` setzen und in WorkOS die Sitzungen beenden.

| Beobachtung | Vorgehen |
| --- | --- |
| 503, im Log `login_settings_missing_or_invalid` | `LOGIN_PROVIDER` ist gesetzt, aber ein Wert fehlt oder hat die falsche Form |
| 503, im Log `login_unavailable` | WorkOS nicht erreichbar, antwortet unerwartet oder begrenzt die Anfragen; `status.workos.com` ansehen, notfalls Rücknahme |
| 403 `ERR_JWT_CLAIM_VALIDATION_FAILED` | `WORKOS_ISSUER` passt nicht zum Aussteller der Umgebung (Schritt 6) |
| 403 `login_state_invalid` | Anmeldung älter als 10 Minuten, in zwei Tabs begonnen oder Cookies gesperrt: neu anmelden |
| 403 `second_factor_missing` | Person hat keinen Code-Generator eingerichtet; Schritt 2 prüfen |
| 403 `login_method_not_allowed` | Anmeldung über SSO, fremdes Konto oder Impersonation |
| 403 `email_not_allowed` | Adresse fehlt in `ALLOWED_EMAILS`. Der Link auf der Seite beendet die Sitzung in WorkOS, danach mit der richtigen Adresse anmelden |
| 403 `login_signed_out` | Nach dem Abmelden traf noch eine laufende Erneuerung ein und wurde abgewiesen: kein Fehler, neu anmelden |
| 403 `login_cookie_too_large` | Zugriffstoken zu groß, bei der Anmeldung oder später bei einer Erneuerung (dann ist die Person abgemeldet): Rollen, Rechte oder eigene Angaben (JWT template) in WorkOS verkleinern |
| 403 `workos_400`, `workos_401` | Code oder Sitzung ungültig bzw. API-Schlüssel falsch |

**Rücknahme:** `npx wrangler secret delete LOGIN_PROVIDER`; sofort gilt wieder nur Cloudflare Access, solange Access noch davor steht.

## MCP-Zugang für Agenten (Issue #835)

Deployt am 2026-12-30, **nicht eingerichtet**. Unter `/mcp` lesen Agenten Status, offene Fehler, Kennzahlen und Kampagnen ohne Personendaten ([ADR-0043](../adr/0043-mcp-zugang-fuer-agenten.md); Inhalt und Grenzen: `dashboard/README.md`, „MCP-Zugang für Agenten“). Zugang bekommen OpenCode und Claude (Denis, 2026-12-29).

**Einrichten (macht nur der Owner, nach „bestätige“):**

1. **Service-Token je Agent:** Zero Trust → Access controls → Service credentials → Service Tokens → Create Service Token, Name zum Beispiel `StepSales MCP backup`. Nie ein Token für zwei Agenten und nie das Token `StepSales Live-Status`. Client ID und Secret werden nur einmal angezeigt; sie gehören nur in den Schlüsselspeicher des Agenten, nicht in Chat, Issue oder Code.
2. **Policy:** In der bestehenden Access-Anwendung für `vc.activi.io` eine Policy mit Aktion **Service Auth** und Include **Service Token** mit genau diesen Tokens. Die E-Mail-Policy bleibt unverändert.
3. **Deploy** wie unter „Neue Version“. Er legt die Bindung `MCP_LIMIT` an; die Nummer `835` in `wrangler.jsonc` (`namespace_id`) darf im Cloudflare-Konto nicht schon für einen anderen Begrenzer benutzt sein.
4. **Liste setzen:** `npx wrangler secret put AGENT_CLIENT_IDS`, Wert `name=client-id,name2=client-id2` ohne Komma am Ende. Der Name steht im Protokoll: Kleinbuchstaben, Ziffern, Bindestrich, keine Personennamen.
5. **Agent verbinden:** Adresse `https://vc.activi.io/mcp`, Transport „Streamable HTTP“, Header `CF-Access-Client-Id` und `CF-Access-Client-Secret`. Der Client muss MCP 2026-07-28 sprechen; das offizielle TypeScript-SDK braucht dafür `versionNegotiation`.
6. **Kontrolle:** Der Agent sieht genau vier Werkzeuge und liest `status` und `open_errors`. In den Workers-Logs steht je Zugriff `mcp_access` mit seinem Namen. Mit demselben Token antwortet `/api/summary` mit 403.

**Einen Agenten sperren:** `npx wrangler secret put AGENT_CLIENT_IDS` mit der Liste ohne seinen Eintrag; beim letzten Agenten `npx wrangler secret delete AGENT_CLIENT_IDS`. Er bekommt danach 403, die anderen laufen weiter. Zusätzlich das Service-Token in Zero Trust löschen. Dasselbe gilt, wenn ein Secret bekannt geworden ist.

**Protokoll ansehen:** Cloudflare → Workers → `stepsales-dashboard` → Logs, nach `mcp_access` filtern. Aufbewahrung höchstens 7 Tage; ob das reicht, ist offen.

| Beobachtung | Vorgehen |
| --- | --- |
| 503, im Log `agent_client_ids_missing_or_invalid` | Liste fehlt oder ist fehlerhaft: Form, Komma am Ende, doppelter Name, doppelte Client-ID oder die Client-ID des Live-Status |
| 503 „Begrenzung der Anfragen ist nicht eingerichtet“ | Bindung `MCP_LIMIT` fehlt; Deploy prüfen |
| 403, im Log `agent_not_allowed` | Client-ID steht nicht in der Liste (gesperrt oder Token erneuert) |
| 403, im Log `agent_required` | Eine Person hat `/mcp` geöffnet; dort gelten nur Agenten |
| 400 mit Code `-32022` | Der Client spricht eine ältere MCP-Fassung |
| 429 | Mehr als 60 Anfragen in einer Minute; der Agent soll seltener fragen, die Daten ändern sich höchstens alle 15 Minuten |
| Antwort mit `error`, zum Beispiel `rate_limit` oder `auth` | Airtable nicht lesbar; „Störungen“ |

**Rücknahme:** `npx wrangler secret delete AGENT_CLIENT_IDS`; der Weg über Access ist sofort zu. Sind eigene Schlüssel gesetzt (#847), auch deren Einträge aus `AGENT_KEYS` nehmen.

## Cloudflare Access ablösen (Issue #847)

**Nichts davon ist ausgeführt.** Der Zugang mit eigenen Schlüsseln ist vorgeschlagen ([ADR-0045](../adr/0045-eigener-login-mit-workos.md), Nachtrag); der Code ist seit dem 2026-12-30 deployt, aber aus, weil `AGENT_KEYS` nicht gesetzt ist. Jeder Schritt am echten System macht nur der Owner oder braucht sein eigenes „bestätige“.

**Vorher erledigt sein muss:** Nachtrag zu ADR-0045 entschieden; Vertrag zur Auftragsverarbeitung mit WorkOS; „Eigene Anmeldung mit WorkOS“ in Produktion eingerichtet und hinter Access kontrolliert; #831, #832, #834 und #845 abgenommen. Kein Umschalten, während gewählt wird: `dial_enabled` steht auf `false`.

### Reihenfolge

Bis einschließlich Schritt 5 steht Access davor. Jeder Schritt ist einzeln rücknehmbar.

1. **Deploy** wie unter „Neue Version“, ohne neue Secrets. Kontrolle: Anmeldung und Workflow **Live-Status** wie bisher. Die Versionsnummer für den Rückweg notieren.
2. **Schlüssel anlegen**, je Agent einen (`live-status`, `opencode`, `claude`). Der Schlüssel geht direkt an sein Ziel, der Hash in die Liste:

   ```bash
   key="$(openssl rand -hex 32)"
   printf %s "$key" | gh secret set VC_STATUS_KEY -R dsactivi-2/StepSales_v2   # für opencode: VC_AGENT_KEY
   printf %s "$key" | shasum -a 256 | cut -d' ' -f1                           # Hash für die Liste
   unset key
   ```

   Den Schlüssel für `claude` statt an GitHub in den Schlüsselspeicher dieses Agenten geben. Danach die ganze Liste setzen: `npx wrangler secret put AGENT_KEYS`, Wert `live-status=<Hash>,opencode=<Hash>,claude=<Hash>` ohne Komma am Ende. Cloudflare zeigt den Wert später nicht mehr an; die Liste (Namen und Hashes) im Passwortspeicher aufheben, sonst braucht das Sperren eines Agenten neue Schlüssel für alle.
3. **Schlüssel hinter Access prüfen.** Die Clients senden jetzt beides: Service-Token für Access und Schlüssel für den Worker. Der Worker entscheidet dann nur nach dem Schlüssel; ein grüner Lauf belegt also den neuen Weg. Prüfung je System: Zeilen „Live-Status“, „MCP“ und „Ingenieur-Agent“ unten.
4. **Anmeldung hinter Access prüfen:** Zeilen „Personen“, „Person sperren“ und „Schreibwege“ unten. Beide Personen haben sich mindestens einmal ganz neu angemeldet (Passwort oder Passkey, zweiter Faktor).
5. **Rückweg üben, solange Access davor steht:** `npx wrangler secret delete LOGIN_PROVIDER`, Anmeldung nur über Access klappt; dann wieder setzen und Schritt 4 kurz wiederholen.
6. **Access öffnen, nicht löschen:** Zero Trust → Access controls → Applications → Anwendung für `vc.activi.io` → neue Policy mit Aktion **Bypass**, Include **Everyone**. Cloudflare wertet Bypass vor den Allow-Regeln aus ([Doku](https://developers.cloudflare.com/cloudflare-one/access-controls/policies/), gelesen am 2026-12-30). Die übrigen Policies und die Anwendung bleiben, damit der Rückweg ein einziger Schritt ist und `POLICY_AUD` gültig bleibt.
7. **Sofort danach alle Zeilen unten prüfen**, zuerst „Ohne Anmeldung“. Stimmt eine nicht: Rückweg.
8. **Rückweg einmal echt üben:** Bypass-Policy entfernen, im privaten Fenster erscheint wieder die Access-Anmeldung, **Live-Status** bleibt grün. Danach Schritt 6 und 7 wiederholen.
9. **Aufräumen, erst nach einer Beobachtungszeit, die der Owner festlegt:** Access-Anwendung löschen, denn Cloudflare rät von Bypass als Dauerlösung ab. Dann die Service-Tokens, die GitHub-Secrets `CF_ACCESS_CLIENT_ID`, `CF_ACCESS_CLIENT_SECRET`, `VC_ACCESS_CLIENT_ID`, `VC_ACCESS_CLIENT_SECRET` und die Worker-Secrets `STATUS_CLIENT_ID` und `AGENT_CLIENT_IDS` löschen. `TEAM_DOMAIN` und `POLICY_AUD` bleiben: `wrangler.jsonc` verlangt sie beim Deploy. Ab hier ist der Rückweg länger (unten).

### Prüfung je System

| System | Prüfung | Erwartet |
| --- | --- | --- |
| Ohne Anmeldung (nach Schritt 6) | `curl -s -o /dev/null -w '%{http_code}\n'` auf `https://vc.activi.io/`, `/app.js`, `/api/summary`, `/api/status`, `/mcp` | überall 403; in den Workers-Logs `access_denied`. Eine 200 ist ein Abbruchgrund |
| Personen | privates Fenster, `https://vc.activi.io` | AuthKit mit zweitem Faktor, dann die Übersicht; „Abmelden“ führt auf „Du bist abgemeldet“, „Anmelden“ fragt wieder nach dem zweiten Faktor |
| Person sperren | Testperson aus `ALLOWED_EMAILS` nehmen; danach getrennt: ihre Sitzung in WorkOS beenden | 403 mit der nächsten Anfrage; bei WorkOS nach spätestens rund fünf Minuten |
| Schreibwege | angemeldet eine harmlose Änderung in Voice Control; danach `POST` auf `/api/control` mit fremdem `Origin` | Änderung klappt und steht im Fehler-Log; fremder Ursprung: 403 `bad_origin` |
| Live-Status | `gh workflow run live-status.yml` | Lauf grün, neuer Stand im Issue „Live-Status“ |
| MCP | je Agent Werkzeug `status` aufrufen; danach einen Eintrag aus `AGENT_KEYS` nehmen | Antwort ohne Namen und Nummern, `mcp_access` mit dem Namen des Agenten; der entfernte bekommt 403 `agent_key_not_allowed`, die anderen laufen weiter. Danach die volle Liste wieder setzen |
| Ingenieur-Agent (nur wenn eingerichtet) | Testzeile im `Fehler-Log` wie im Abschnitt „Ingenieur-Agent OpenCode“ | Lauf bucht den Auftrag, Diagnose steht an der Zeile |
| Wächter | Workers-Logs, Zeitplan alle 5 Minuten | läuft weiter; er geht nicht über Access |

### Rückweg

| Lage | Schritt |
| --- | --- |
| Schritte 1 bis 5 | betroffenes Secret löschen (`AGENT_KEYS` oder `LOGIN_PROVIDER`). Bei `AGENT_KEYS` auch die GitHub-Secrets `VC_STATUS_KEY` und `VC_AGENT_KEY` |
| Schritte 6 bis 8, Anwendung noch da | **1.** Bypass-Policy entfernen, Access steht sofort wieder davor. **2.** Nur wenn die eigene Anmeldung das Problem ist: `npx wrangler secret delete LOGIN_PROVIDER`. Umgekehrt bliebe das Dashboard bis Schritt 1 für alle zu, offen wäre es nie |
| Nach Schritt 9 | Access-Anwendung, E-Mail-Policy und Service-Tokens neu anlegen („Cloudflare Access einrichten“). Die neue Anwendung hat ein neues AUD-Tag: `POLICY_AUD` neu setzen, ebenso `STATUS_CLIENT_ID`, `AGENT_CLIENT_IDS` und die GitHub-Secrets. Erst dann `LOGIN_PROVIDER` löschen |
| Schlüssel bekannt geworden | Eintrag aus `AGENT_KEYS` entfernen (wirkt, sobald das Secret gesetzt ist), neuen Schlüssel nach Schritt 2 anlegen |
| Fehler im neuen Code | `npx wrangler rollback <Version vor Schritt 1>`, Grenzen unter „Rollback“. Vorher Access wieder davor: Der alte Stand kennt `AGENT_KEYS` nicht |

Ist das Dashboard zu, laufen Anrufe, n8n und Airtable weiter; Wählen ausschalten geht dann direkt in Airtable (`Config`, `dial_enabled`).

| Beobachtung | Vorgehen |
| --- | --- |
| 503, im Log `agent_keys_invalid` | Liste fehlerhaft: Hash nicht 64 kleine Hex-Zeichen, Komma am Ende, doppelter Name oder doppelter Hash |
| 403, im Log `agent_key_not_allowed` | Schlüssel nicht in der Liste (gesperrt, vertauscht, zu kurz) oder falsche Adresse: `live-status` gilt nur auf `/api/status`, die anderen nur auf `/mcp` |
| Schlüssel gesendet, im Log aber `token_missing`, `email_missing` oder `login_required` | `AGENT_KEYS` ist nicht gesetzt |

## Störungen

| Anzeige | Bedeutung | Vorgehen |
| --- | --- | --- |
| „Airtable-Ratenlimit erreicht (429)“ | Die Base ist 30 Sekunden gesperrt, auch für Dispatcher und Agent-Tools | Nicht neu laden. Prüfen, wer gerade viele Anfragen stellt (n8n-Ausführungen). Tritt es wiederholt auf: Dashboard-Fenster schließen und im Issue melden. |
| „Airtable lehnt den Zugriff ab (401/403)“ | Token abgelaufen, widerrufen oder ohne Zugriff auf die Base | Neuen Token anlegen (Schritt 1), `wrangler secret put AIRTABLE_TOKEN` |
| „Abfragegrenze erreicht“ | Eine Tabelle ist größer als die Seitengrenze | Zahlen sind Untergrenzen. Issue anlegen, Abfrage umbauen (README, „Schutz der Airtable-Base“) |
| 503 „Zugangsprüfung ist nicht eingerichtet“ | Ein Secret fehlt oder `TEAM_DOMAIN` hat die falsche Form | Schritt 4 |
| Zahlen passen nicht zu dem, was gewählt wird | Dispatcher-Regeln wurden geändert, `summary.ts` nicht | Issue anlegen, beide angleichen |
| „Seite nicht geladen. Der Server antwortet mit einem Fehler (…)“ | Der Worker hat geantwortet, aber weder die Seite noch eine Airtable-Meldung geliefert. In der Klammer stehen der Status und, falls vorhanden, der Fehlercode (zum Beispiel `404, not_found`: Oberfläche und Worker sind kurz nach einem Deploy nicht auf demselben Stand; `500`: Fehler im Worker) | Seite neu laden. Bleibt es dabei: Workers-Logs ansehen (Eintrag `unhandled`), im Issue melden |
| „Seite nicht vollständig dargestellt“ | Die Daten kamen an, das Zeichnen im Browser ist gescheitert. Kein Netzfehler | Konsole des Browsers öffnen, den Eintrag `renderPage` mit Seite und Fehler ins Issue kopieren (ohne Firmennamen) |
| Navigation fehlt, nur die Übersicht ist da | `pages.js` wurde nicht geladen oder passt nicht zur `index.html` (in der Konsole steht `initPages`). Die Übersicht mit der Karte „Steuerung“ läuft trotzdem | Seite neu laden; bleibt es dabei, Deploy prüfen |

## Deploy-Verlauf

| Datum (Europe/Sarajevo) | `main` | Version | Weg | Inhalt | Freigabe |
| --- | --- | --- | --- | --- | --- |
| 2026-12-10, 17:23 | `9a4c3a7` | `5f24a680-abe9-4344-be87-86327535f91c` | `wrangler deploy` (Adel) | Steuerung mit vier Schaltern (#221) | Kommentar in #221 |
| 2026-12-14, 15:57 | `28e22bf` | `50b857ba-1e61-409a-891a-0a631a0f9090` | Cloudflare-API (Claude, zweite Sitzung, parallel) | wie Zeile darunter; nach 6 Minuten von `96a0e429` abgelöst, gleicher Code-Stand | Denis, Chat, 14:33 Uhr |
| 2026-12-14, 16:03 | `28e22bf` | `96a0e429-1549-4e4f-b7b1-9a4412725451` | Cloudflare-API über den Konnektor (Claude), siehe unten | #222 Seiten, #233 Kosten und Budget, #284 Berufsgruppen, #360 Hormon-Modul, #232 Sicherheitskorrekturen, #364 erst protokollieren, dann ändern | Denis, Chat, 14:33 Uhr („bestätige“) |
| 2026-12-14, 21:05 | `28e22bf` | `52ef4d6b-aa87-443c-8052-3bd13de48e1a` | Cloudflare-Dashboard, Konto des Owners | nur Secret `AIRTABLE_WRITE_TOKEN` dazu, Code unverändert (`96a0e429`) | nicht im Repo vermerkt |
| 2026-12-14, 23:40 | `eb0b0b5` | `9e99c31b-7a01-4ab1-9d36-38a9a2908537` | `wrangler deploy` 4.173.1 (Denis, Mac) | #401 Rückmeldung und Sperre der Schalter, #402 Link ins Airtable-Interface, #403 Zahl der offenen Vorschläge, #416 `observability.issues` in `wrangler.jsonc` | Denis, Chat, 22:21 Uhr und 23:17 Uhr |
| 2026-12-15, 14:19 | `c7422c3` | `f66836c5-9f83-4aa1-a7b5-ac4722cd1cfa` | `wrangler deploy` 4.173.1 (Claude, Sitzung Adel, PC von Adel) | #452 Randfälle der Karte „Steuerung“ (#221): Meldung folgt der Sprache, Knöpfe bis zum Nachladen gesperrt, gemeinsame Pause mit Grund, Sperre ab der Antwort; dazu der Dashboard-Teil von `d247b5b` (#219) | Adel, Chat, 2026-12-15 („Deployaj, imaš dozvolu“) |
| 2026-12-15, 15:31 | `7196384` | `107f0141-cccf-409c-8b36-8e67b9d50136` | `wrangler deploy` 4.173.1 (Claude, Sitzung Adel, PC von Adel) | #455 offene Punkte der Seiten (#222): Übersicht meldet Fehlerantwort und Zeichenfehler wie die Seiten, Hinweis bei gekürzter Abfrage der wählbaren Kampagnen, geteilter Abruf stempelt den Zwischenspeicher nicht neu, erneute Prüfung von Zwischenspeicher und Pause nach dem Warten, Leerzeichen in der Lead-Suche bleiben |
| 2026-12-15, 16:20 | `d1689e8` | `eced0dce-5329-4529-a5cb-e336c9724d5d` | `wrangler deploy` 4.173.1 (Claude, Sitzung Adel, PC von Adel) | #458 Rest aus #221: Sperre nach einem Fehler von Airtable zählt auch auf den Seiten und bei den offenen Vorschlägen ab der Antwort |
| 2026-12-16, 14:10 | `40d0dea` | `32bc8980-c99e-4936-a455-a6eab71063ca` | `wrangler deploy` 4.168.0 (Claude, Sitzung Adel, PC von Adel) | #483 Seite „Gespräche“ mit Transkript (PR 484, PR 485), Bindung `TRANSCRIPTS` an den Bucket `stepsales-transkripte` (EU) |
| 2026-12-22, 16:21 | `1e114a0` | `182ccb7f-e3e3-42d2-aee4-f24e9ad6e164` | `wrangler deploy` 4.173.1 (Denis, Mac, eigener Worktree) | #524 „Ausschalten“ immer sichtbar, „Wählbereit“ wie der Dispatcher, Schlüsselsatz von Access gemerkt; #288 Freigeben und Ablehnen (PR 608); drei Assets neu (`index.html`, `app.js`, `i18n.js`); `npm run check` 369 pass / 0 fail. In Cloudflare gelesen am selben Tag: 100 %, zehn Secrets, `workers.dev` und Vorschau aus; ohne Anmeldung Umleitung zu Access. Nicht geprüft: Karten nach der Anmeldung, Freigabe an einem Test-Lead | Denis, Chat, 2026-12-22 (Befehl selbst ausgeführt) |
| 2026-12-19, 03:16 | `324b5dd` | `809aee12-385b-4f74-ac7d-71292fdb8d12` | `wrangler deploy` 4.173.1 (Denis, Mac) | #508 ungültige Sperrtage stoppen, Samstag und Sonntag fest gesperrt; #529 ungültige `call_days` (`call_days_invalid`); hochgeladen nur `i18n.js` neu, übrige Assets unverändert | Denis, Chat, 2026-12-19, 00:45 Uhr |
| 2026-12-17, 21:07 | `3350d97` | `3f8184cb-45ec-4d54-ba30-a2dd5bb685f9` | `wrangler deploy` 4.173.1 (Denis, Mac, eigener Worktree von `origin/main`) | #510 Start-Knopf für den Wählbetrieb (PR 511) | Denis, Chat, 20:57 Uhr („ja“ auf die Frage nach genau diesem Deploy) |
| 2026-12-30, 15:39 | `5116667c` | `095d6f71-f8ca-466e-801d-0b9d716d13b4` | `wrangler deploy` 4.177.0 (Claude, Sitzung Adel, PC von Adel, eigener Worktree von `origin/main`) | #826 Activi-Design (PR 1052; ohne eigene Wahl gilt jetzt immer das helle Design), #233 gemessene und gerechnete Kosten getrennt (PR 1047), #841 Hinweis bei fehlenden Anrufen und nicht lesbarem Monatsspeicher (PR 1049), Zugang mit eigenen Schlüsseln (PR 1046, aus, `AGENT_KEYS` nicht gesetzt). Keine neue Bindung oder Migration. `npm run check` 805 pass / 0 fail; vorher lokal mit fiktiven Daten alle 13 Seiten geöffnet. In Cloudflare gelesen: 100 %, 15 Secrets wie vorher. Ohne Anmeldung leiten neun geprüfte Adressen, auch `/mcp`, zu Cloudflare Access um. Live-Status danach grün (Lauf 52772267888). Nach der Anmeldung (Browser von Adel, Bosnisch, dunkel): alle 13 Seiten laden mit echten Daten, Kostenzeilen getrennt, Liste hinter einer Zahl der Auswertung öffnet. Rücknahme-Version `98b96080`. Nicht geprüft: Schalter und andere Änderungen; Deutsch und helles Design mit echten Daten | Adel, Chat, 2026-12-30 („bestätige“) |
| 2026-12-30, 02:43 | `6ec30480` | `98b96080-5054-4057-a9e2-f84c5b61a181` | `wrangler deploy` 4.177.0 (Claude, Mac von Denis, eigener Worktree von `origin/main`) | #794: Live-Status liest auch LiveKit und Stripe. `npm run check` 794 pass / 0 fail. In Cloudflare gelesen: 100 %, 15 Secrets wie vorher. Ohne Anmeldung leiten neun geprüfte Adressen, auch `/mcp`, zu Cloudflare Access um. Live-Status danach grün, alle zwölf Punkte der „Prüfung“ (Lauf 52656920002). Nicht geprüft: Seiten nach der Anmeldung; keine Schalter bedient |
| 2026-12-30, 01:28 | `93189e9f` | `e94069fe-64ee-405c-a52d-88c3d51cc5b9` | `wrangler deploy` 4.177.0 (Claude, Mac von Denis, eigener Worktree von `origin/main`) | #895: alles seit `6b82e75d`, darunter Kampagnen (#831) und Leads (#832) bearbeiten, Verbindungen (#845), Anrufzeiten und Leitungen (#846), Agent-Versionen (#843), n8n-Schalter (#842, Liste leer), Fragen an die Auswertung (#841, ohne Schlüssel aus), `/mcp` (#835), eigene Anmeldung (#830, nicht eingerichtet). Neu gebunden: Durable Objects `WORKFLOW_LOCK`, `ASK_BUDGET`, `ENGINEER_LEDGER`. `npm run check` 793 pass / 0 fail. In Cloudflare gelesen: 100 %, 15 Secrets wie vorher. Ohne Anmeldung leiten neun geprüfte Adressen, auch `/mcp`, zu Cloudflare Access um. Live-Status danach erfolgreich. Nicht geprüft: Seiten nach der Anmeldung; keine Schalter bedient |
| 2026-12-29, 16:01 | `6b82e75d` | `83732e19-3415-49f3-9f77-bb10f257f40f` | `wrangler deploy` 4.177.0 (Claude, Sitzung Adel, PC von Adel, eigener Worktree von `origin/main`) | #895: alles seit `140282b`, darunter neue Navigation (#826), Alarmzentrale (#829), Termine (#833), Auswertung (#834, #837, #838), Webhooks (#836, ohne Secrets aus), Texte (#839), Preise und Ablauf (#840, #896). Neu gebunden: Durable Objects `TEXT_LOCK` und `PRICE_LOCK` (Migrationen `v1-text-lock`, `v1-price-lock`). `npm run check` 555 pass / 0 fail. In Cloudflare gelesen: 100 %, 15 Secrets wie vorher. Ohne Anmeldung leiten `/`, `/api/summary`, `/api/pricing`, `/api/texts`, `/api/status` und `/generated/schema-forms.js` zu Cloudflare Access um. Im Worker-Log 16:05 Uhr mit dieser Version: `{"message":"watch","down":[],"crashes":0,"incidents":0}`, keine Ausnahmen. Nicht geprüft: Seiten nach der Anmeldung; keine Schreibaktion ausgeführt | Adel, Chat, 2026-12-29 |
| 2026-12-25, 13:14 | `140282b` | `b6733d6d-c88d-4226-ba16-0b7ca4fa4d62` | `wrangler deploy` 4.173.1 (Claude, Sitzung Adel, PC von Adel, eigener Worktree von `origin/main`) | #794 Live-Status, Adresse `/api/status` (PR 801); `wrangler.jsonc` und Assets unverändert; `npm run check` 423 pass / 0 fail. In Cloudflare gelesen: 100 %. Ohne Anmeldung leiten `/`, `/api/status` und `/api/summary` zu Cloudflare Access um. Im Worker-Log danach zwei Läufe `{"message":"watch","down":[],"crashes":0}`. Danach Secret `STATUS_CLIENT_ID` gesetzt (dadurch Version `78f954e8-a207-4896-9bfe-f02d5a788807`, gleicher Code). Nicht geprüft: Service-Token auf anderen Adressen gegen das Live-System (nur im Test) | Adel, Chat, 2026-12-25 („bestätige deploy“) |
| 2026-12-25, 11:03 | `cbf32f7` | `3cdf265e-44dc-409b-9158-d9d60dfb18cb` | `wrangler deploy` 4.173.1 (Claude, Sitzung Adel, PC von Adel, eigener Worktree von `origin/main`) | #245 Karte „Kampagne aus Datei anlegen“ (PR 788), Secrets erst danach gesetzt; #787 Firmensperre des Dispatchers bei „jetzt wählbar“ (PR 789); fünf Assets neu (`index.html`, `app.js`, `i18n.js`, `import.js`, `styles.css`), `wrangler.jsonc` unverändert; `npm run check` 413 pass / 0 fail. In Cloudflare gelesen: 100 %. Ohne Anmeldung leiten `/`, `/api/summary` und `/api/campaign-import` zu Cloudflare Access um. Im Worker-Log 11:05 Uhr `{"message":"watch","down":[],"crashes":0}`. Nicht geprüft: Seite nach der Anmeldung | Adel, Chat, 2026-12-25 („bestätige deploy“) |
| 2026-12-24, 12:07 | `a9d44f0` | `e56d1e79-1ea3-4158-87d6-d9824f17337b` | `wrangler deploy` 4.173.1 (Claude, Sitzung Adel, PC von Adel, eigener Worktree von `origin/main`) | #313 Kachel „Gesprächsqualität“ auf der Übersicht (PR 730), sonst nichts Neues seit `719ce9e`; drei Assets neu (`index.html`, `app.js`, `i18n.js`), `wrangler.jsonc` unverändert, KV-Speicher übernommen (`inherited`); `npm run check` 392 pass / 0 fail. In Cloudflare gelesen: 100 %. Ohne Anmeldung leiten `/`, `/app.js`, `/api/summary` und `/api/quality` zu Cloudflare Access um. Im Worker-Log 12:15 Uhr `{"message":"watch","down":[],"crashes":0}`. Nicht geprüft: Seite nach der Anmeldung; Kachel mit echten Kennzahlen (die Agents laufen im Web-Test und senden keine) | Adel, Chat, 2026-12-24 („bestätige“) |
| 2026-12-23, 15:10 | `719ce9e` | `b96c7e06-dd17-4bd1-abcc-0915d088e05b` | `wrangler deploy` 4.173.1 (Claude, Sitzung Adel, PC von Adel, eigener Worktree von `origin/main`) | #696 Wächter: Zeitplan `*/5 * * * *`, KV-Speicher `stepsales-dashboard-watch-state` von Wrangler angelegt (`wrangler.jsonc` unverändert), Secrets `TELEGRAM_BOT_TOKEN` und `TELEGRAM_CHAT_ID` vorher gesetzt; dazu alles, was seit `1e114a0` auf `main` kam; zwei Assets neu (`app.js`, `i18n.js`); `npm run check` 384 pass / 0 fail. Im Worker-Log gelesen: 15:20 Uhr `{"message":"watch","down":[],"crashes":0}`. Probe: „StepSales – Alert“ gegen 15:47 Uhr aus, 15:50 Uhr `down: ["Alarm-Workflow"]`, 15:55 Uhr 🔴 gesendet (kein `watch_telegram` im Log), 15:56 Uhr wieder ein (gleiche Version `b7a749e2`), 16:00 Uhr ✅ gesendet, `down: []`. Nicht geprüft: Seite nach der Anmeldung; Nachricht in der Telegram-Gruppe nicht selbst gesehen (Telegram antwortete mit 200) | Adel, Chat, 2026-12-23 („bestätige“ für Deploy und Probe) |

Deploy vom 2026-12-17 (21:07 Uhr, Freigabe Denis im Chat), Ablauf und Prüfung:

- Vorher in `dashboard/` auf `3350d97`: `npm ci --ignore-scripts && npm run check` grün (269 von 269 Tests), Ausgabe von Denis in den Chat kopiert.
- `npx wrangler deploy`: zwei Dateien neu (`app.js`, `i18n.js`), sieben Variablen, `ASSETS` und `TRANSCRIPTS` wie vorher. Version `3f8184cb…`, eigene Domain `vc.activi.io`.
- Ohne Anmeldung (21:07 Uhr): `/`, `/app.js`, `/api/summary`, `/api/control` (GET und POST) leiten zur Access-Anmeldung um (302), keine Daten.
- **Nicht geprüft:** die Karte „Steuerung“ nach der Anmeldung; der Knopf „Einschalten“ wurde nicht betätigt, `Config.dial_enabled` bleibt `false`.
- Rücknahme: `npx wrangler rollback` auf die vorige Version oder im Cloudflare-Dashboard unter Deployments.

Deploy vom 2026-12-14, Ablauf und Prüfung:

- Vorher in `dashboard/` auf `28e22bf`: `npm ci --ignore-scripts && npm run check` grün (190 von 190 Tests). `dashboard/` ist bis `main` `bf3f475` unverändert (`git diff --stat 28e22bf bf3f475 -- dashboard/` leer).
- Ohne Cloudflare-Token in der Sitzung lief der Deploy nicht über `wrangler deploy`, sondern über die Cloudflare-API (Konnektor), mit denselben Daten: Bundle aus `npx wrangler deploy --dry-run --outdir` (`index.js`, SHA-256 `e4feda8b…0a80ea`), Assets aus `public/` mit dem Manifest-Hash von Wrangler (5 von 6 Dateien neu, `boot.js` unverändert), jede Datei vor dem Hochladen per SHA-256 gegen den Stand im Repo geprüft. Metadaten wie `wrangler.jsonc`: `compatibility_date` 2026-11-20, `nodejs_compat`, sieben Variablen, `ASSETS` mit `run_worker_first`, Observability wie vorher, Secrets behalten (`keep_bindings: secret_text`).
- Danach in Cloudflare gelesen: Deployment `e5174fec-7770-4dbc-9329-52761f1289be`, Version `96a0e429…` zu 100 %; Bindings gleich wie bei `5f24a680` (9 Secrets, 7 Variablen, `ASSETS`); eigene Domain `vc.activi.io` unverändert.
- Ohne Anmeldung (16:06 Uhr): `/`, `/app.js`, `/api/summary`, `/api/control` (GET und POST) leiten zur Access-Anmeldung um, keine Daten.
- **Nicht geprüft:** die Seiten nach der Anmeldung (Chrome-Erweiterung und eingebauter Browser waren nicht erreichbar; Anmeldung nur per Einmal-Code an Denis oder Adel). Kontrolle wie unter „Kontrolle danach“ und „Seiten je Bereich“ steht aus.
- Rücknahme: `npx wrangler rollback 5f24a680-abe9-4344-be87-86327535f91c` oder im Cloudflare-Dashboard unter Deployments.

Deploy vom 2026-12-15, Ablauf und Prüfung:

- Vorher in `dashboard/` auf `c7422c3`: `npm ci --ignore-scripts && npm run check` grün (225 von 225 Tests). In Cloudflare gelesen: live war `9e99c31b`, zehn Secrets, darunter `AIRTABLE_WRITE_TOKEN`.
- `npx wrangler deploy`: zwei Dateien neu (`app.js`, `i18n.js`), sieben Variablen und `ASSETS` wie vorher. Danach gelesen: Version `f66836c5…` zu 100 %, weiter zehn Secrets, eigene Domain `vc.activi.io`.
- Ohne Anmeldung (14:20 Uhr): `/`, `/app.js`, `/api/summary`, `/api/control/options` und `POST /api/control` leiten zur Access-Anmeldung um (302), keine Daten.
- **Nicht geprüft:** die Seiten und die Karte „Steuerung“ nach der Anmeldung; kein Schalter betätigt.
- Rücknahme: `npx wrangler rollback 9e99c31b-7a01-4ab1-9d36-38a9a2908537` oder im Cloudflare-Dashboard unter Deployments.

Zweiter Deploy vom 2026-12-15 (15:31 Uhr, Freigabe Adel im Chat), Ablauf und Prüfung:

- Vorher in `dashboard/` auf `7196384`: `npm ci --ignore-scripts && npm run check` grün (236 von 236 Tests). In Cloudflare gelesen: live war `f66836c5`, zehn Secrets.
- `npx wrangler deploy`: zwei Dateien neu (`app.js`, `pages.js`), sieben Variablen und `ASSETS` wie vorher. Danach gelesen: Version `107f0141…` zu 100 %, weiter zehn Secrets, eigene Domain `vc.activi.io`.
- Ohne Anmeldung (15:32 Uhr): `/`, `/app.js`, `/pages.js`, `/api/summary`, `/api/leads`, `/api/control/options` und `POST /api/control` leiten zur Access-Anmeldung um (302), keine Daten.
- **Nicht geprüft:** die Seiten und die Übersicht nach der Anmeldung; kein Schalter betätigt.
- Rücknahme: `npx wrangler rollback f66836c5-9f83-4aa1-a7b5-ac4722cd1cfa` oder im Cloudflare-Dashboard unter Deployments.

Dritter Deploy vom 2026-12-15 (16:20 Uhr, Freigabe Adel im Chat), Ablauf und Prüfung:

- Vorher in `dashboard/` auf `d1689e8`: `npm ci --ignore-scripts && npm run check` grün (238 von 238 Tests). In Cloudflare gelesen: live war `107f0141`, zehn Secrets.
- `npx wrangler deploy`: keine Datei unter `public/` neu (nur der Worker), Variablen und `ASSETS` wie vorher. Danach gelesen: Version `eced0dce…` zu 100 %, weiter zehn Secrets, eigene Domain `vc.activi.io`.
- Ohne Anmeldung (16:21 Uhr): `/`, `/app.js`, `/pages.js`, `/api/summary`, `/api/scraping`, `/api/jobgroups/open`, `/api/control/options` und `POST /api/control` leiten zur Access-Anmeldung um (302), keine Daten.
- **Nicht geprüft:** die Seiten und die Übersicht nach der Anmeldung; kein Schalter betätigt.
- Rücknahme: `npx wrangler rollback 107f0141-cccf-409c-8b36-8e67b9d50136` oder im Cloudflare-Dashboard unter Deployments.

## Rollback

```
npx wrangler rollback            # vorherige Version wieder aktiv
```

**Nicht auf Versionen vor dem 2026-12-30 (`e94069fe`).** Dieser Deploy hat die Durable Objects `WorkflowLock`, `AskBudget` und `EngineerLedger` angelegt. Zurück geht nur ein neuer Deploy nach dem Muster unten, der alle fünf Klassen behält.

**Nicht auf Versionen vor dem 2026-12-29 (`83732e19`).** Dieser Deploy hat die Durable Objects `TextLock` und `PriceLock` angelegt. Cloudflare lehnt eine Rücknahme über eine solche Änderung hinweg ab ([Doku „Rollbacks“, Abschnitt „Limits“](https://developers.cloudflare.com/workers/configuration/versions-and-deployments/rollbacks/), gelesen 2026-12-29). Zwischen späteren Versionen ohne neue Migration geht `wrangler rollback` weiter.

Zurück auf den alten Code geht nur mit einem neuen Deploy (mit „bestätige“), der beide Klassen behält:

1. Eigener Worktree vom alten Stand: `git worktree add --detach <ordner> 140282b`.
2. In `dashboard/wrangler.jsonc` die Blöcke `durable_objects` und `migrations` unverändert aus `main` übernehmen. Nie weglassen und keine Klasse löschen.
3. An `dashboard/src/index.ts` anhängen:

   ```ts
   class ParkedLock {
     fetch(): Response {
       return Response.json({ ok: false, status: 503, code: 'not_configured' }, { status: 503 });
     }
   }
   export class TextLock extends ParkedLock {}
   export class PriceLock extends ParkedLock {}
   ```

4. `npm ci --ignore-scripts && npm run check && npx wrangler deploy`.

Am 2026-12-29 vorbereitet: Typprüfung, Tests, `wrangler deploy --dry-run` und lokaler Start bestanden. Auf Cloudflare nicht ausprobiert.

Geschrieben wird nur über die Karte „Steuerung“ und nur mit `AIRTABLE_WRITE_TOKEN` (Stufe 3). Ein Ausfall oder Rollback des Dashboards ändert an Anrufen, n8n und Airtable nichts; was über die Schalter schon geschrieben ist, bleibt in Airtable stehen und steht im Fehler-Log. Rollback auf eine Version vor #221 entfernt die Schalter. Ganz abschalten: Worker im Cloudflare-Dashboard deaktivieren und beide Airtable-Tokens widerrufen (Lese-Token und `AIRTABLE_WRITE_TOKEN`).

## Eskalation

Verdacht, dass jemand Unbefugtes Zugriff hatte: Airtable-Token sofort widerrufen, Access-Sitzungen widerrufen, im Issue vermerken (`SECURITY.md`).
