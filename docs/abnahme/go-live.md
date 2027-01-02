# Abnahme vor dem Live-Gang (#238)

Stand: 2026-12-30 (mit Code, Tickets und Live-Status #806 abgeglichen: T1, T2, T3, T6, F3, F4, K4 und R8 berichtigt, T13, P9 und F7 aus #180 ergänzt; R6, R7 und R10 nachgezogen, Übersicht neu gezählt; am 2026-12-29 Entscheidungen von Denis vom selben Tag eingetragen: T12, F4, K3, K4, R7, R8, R10, S6, D3; T11 nachgezogen; am 2026-12-25 Übersicht, T7, T8, P6, K5 und R5; übrige Punkte vom 2026-12-24). Vorbereitet von Claude, **noch nicht abgezeichnet**.

**So wird sie benutzt**

- Je Punkt: geprüft von, Datum, Beleg. „Erledigt“ heißt: Der Beleg ist da. Es ist keine Freigabe durch Denis.
- „Offen“ darf bei der Abzeichnung nicht mehr vorkommen. Entweder erledigt oder Denis schreibt ausdrücklich „nach dem Pilot“ (Akzeptanzkriterium in #238).
- Abgezeichnet wird mit einem Kommentar von Denis in [#238](https://github.com/dsactivi-2/StepSales_v2/issues/238), nicht in dieser Datei.
- Rechtliche Punkte ersetzen keine Prüfung durch eine Fachperson. Claude ist kein Anwalt.

## Übersicht

| Bereich | Erledigt | Nach dem Pilot (entschieden) | Entfällt vor dem Pilot (entschieden) | Offen |
| --- | --- | --- | --- | --- |
| Technik | 7 | 1 | 1 | 4 |
| Tests | 4 | 0 | 3 | 2 |
| Telefonie | 2 | 0 | 1 | 4 |
| Zahlung | 3 | 0 | 0 | 5 |
| Angebot und Kampagne | 2 | 1 | 1 | 1 |
| Datenschutz und Recht | 5 | 1 | 0 | 4 |
| Sicherheit | 1 | 1 | 0 | 6 |
| Doku und Handbuch | 3 | 0 | 0 | 2 |

## Technik

| Nr. | Punkt | Status | Geprüft von, Datum | Beleg |
| --- | --- | --- | --- | --- |
| T1 | Beide Agents laufen auf dem Kampagnen-Stand, Web-Test | erledigt; seit 2026-12-30 `main` `ac08fe43` | LiveKit gelesen, 2026-12-30 | #895, #806, [`deploy.md`](../runbooks/deploy.md) |
| T2 | Workflows in n8n auf dem Stand von `main` | erledigt für die aktiven Workflows, Abgleich mit `4106d0f`; bei „Agent-Tools“ fehlt nur eine ungenutzte Hilfsfunktion. „Lead-Quellen (Apify)“ und „TheirStack-Import“ (inaktiv) sind älter | Claude, 2026-12-29 | #895, `n8n/workflows/README.md` |
| T3 | Airtable-Felder vollständig | erledigt, auch `Kampagnen.Rufnummer` und `SIP-Trunk` | Adel (angelegt), Claude (IDs gelesen), 2026-12-24 und 2026-12-29 | #281, #895, `airtable/schema.json` |
| T4 | Audit-Befunde 1 bis 14 im Quelltext behoben oder verworfen | erledigt | Adel, 2026-12-23 | #639, #640 |
| T5 | „Agent-Tools“ mit beiden Fixes für das Auflegen (Zweittermin bleibt, kein Kaltanruf nach Rechnung) in n8n | erledigt | Adel, 2026-12-24 | #640, `n8n/workflows/README.md` |
| T6 | „Angaben zur Anzeige“ (#499) deployen | erledigt; Dashboard zuletzt am 2026-12-30 deployt (`5116667c`) | Adel (Deploy), 2026-12-24 | PR #771, #895, `docs/runbooks/dashboard.md` |
| T7 | „Leads aus Firmen“: Testlauf, danach `leads_nur_testdaten` = `false` | offen; Testlauf bestanden, Schalter folgt beim Go-Live | n8n-Ausführung `225366`, 2026-12-25, 10:30 Uhr | #651, #180 |
| T8 | Webhook in LiveKit eintragen, „LiveKit-Ereignisse“ veröffentlichen | erledigt; mit Testräumen geprüft, der echte Anruf mit Sperrwunsch folgt in #180, Abschnitt 1 | Claude (Live-Schritte mit „bestätige“ Adel), 2026-12-25 | #532, Ausführungen `226369`, `226373`; `n8n/workflows/CHRONIK.md` |
| T9 | Telegram-Meldung bei „mit einem Menschen sprechen“ im echten Ablauf | entfällt als eigener Test, nie im echten Ablauf geprüft | Denis, 2026-12-24 | #637 |
| T10 | Preise und Budgets für die Kostenwarnung | nach dem Pilot | Denis, 2026-12-22, 13:29 Uhr | #233 |
| T11 | „Ergebnisabgleich“ veröffentlichen, **vor** der Umstellung des Inbound-Agents auf Telefonie und vor `dial_enabled` = `true` (fängt Anrufe ohne Ergebnis, verpasste Zweittermine und überfällige Rückrufe ab) | offen | – | #1070; #180, Kommentar vom 2026-12-24; `n8n/workflows/README.md`, „Aktivierung“, Schritt 7; [`sip.md`](../runbooks/sip.md), Abschnitt 3, Schritt 0 |
| T12 | „Follow-up-Sequenz“ veröffentlichen oder für den Pilot bewusst aus lassen | offen; entschieden: im Pilot einschalten. Veröffentlichen braucht eine eigene Freigabe | Denis, 2026-12-29 (Fragenboard) | #180, Kommentar vom 2026-12-24; `n8n/workflows/README.md` |
| T13 | Schalter zum Pilotstart: `STEPSALES_TEST_CALLS_ONLY` = `false` bei beiden Agents, dann `test_mode` = `false`, zuletzt `dial_enabled` = `true`. Bleibt der erste Schalter am Outbound-Agent an, scheitert jeder echte Anruf, und nach drei in Folge greift der Fehler-Stopp | offen, je Schalter ein eigenes „bestätige“ | – | #180, `agent/src/stepsales_agent/main.py` |

## Tests

| Nr. | Punkt | Status | Geprüft von, Datum | Beleg |
| --- | --- | --- | --- | --- |
| P1 | Automatische Tests Agent und n8n | erledigt | Claude, 2026-12-24 | 4.879 bestanden, 12 Live-Tests ausgelassen (PR #772) |
| P2 | Automatische Tests Dashboard | erledigt | Claude, 2026-12-24 | `npm run check`: 392 bestanden |
| P3 | B04 und B06 nach den Prompt-Änderungen | erledigt | Lauf `SR_K96SLLah2FvM`, 2026-12-23 | je 3 von 3, [Laufdatei](../testing/runs/2026-12-23-0330-basis-simulation-s3.md) |
| P4 | Testlauf auf dem heutigen Stand: B01 bis B06, V08, V12, V15 | entfällt vor dem Pilot, nicht gelaufen (letzter Lauf: B01 1/3, B03 1/3, V08 0/3, V12 1/3) | Denis, 2026-12-24 | #598 |
| P5 | Hormon-Szenarien H01 bis H06 | entfällt vor dem Pilot, nicht gelaufen; `hormones_enabled` ist `true` | Denis, 2026-12-24 | #367 |
| P6 | Eval „Pflichtregeln v1“ am Coach geeicht | entfällt, nicht weiterverfolgt; LiveKit bleibt auf Revision 2 | Denis, 2026-12-24 | #328 |
| P7 | Datei-Upload mit echter Datei durch „Nach Zahlung“ | erledigt | Adel, 2026-12-24 | #639, Ausführung `220908` |
| P8 | Live-Tests aus dem Epic: gleichzeitige Läufe, Abstand zwischen Anrufen, fremder Text | offen | – | #180, Abschnitt 4 |
| P9 | Interne Testanrufe mit eigenen Mitarbeitern (Test-Leads, `test_mode` = `true`, Testpreise, Stripe im Testmodus), Fehler beheben, dann 200 bis 300 Testanrufe | offen; Voraussetzung für den Pilot | Denis (Chat), 2026-12-30 | #180, „Ablauf bis zum Pilot“; #21 |

## Telefonie

| Nr. | Punkt | Status | Geprüft von, Datum | Beleg |
| --- | --- | --- | --- | --- |
| F1 | Trunks und Dispatch-Regel angelegt, Testanruf intern | erledigt | Adel, 2026-12-17 | #18 |
| F2 | Berliner Nummer wird angezeigt | erledigt | Adel, 2026-12-15 | #18 |
| F3 | Beide Agents vom Web-Test auf Telefonie umstellen | offen; Schritte, Prüfung und Rückweg stehen im Runbook | – | #180; [`sip.md`](../runbooks/sip.md), Abschnitt 3 |
| F4 | Beschränkung des eingehenden Trunks auf die Testnummer aufheben | offen; Ziel: Anrufe von allen Nummern, erst nach F3 und `STEPSALES_TEST_CALLS_ONLY` = `false` am Inbound-Agent. Höchstdauer dabei: 2070 Sekunden (entschieden). Zu klären: Öffnen schon bei `test_mode` = `true`, und Hinweis auf die Aufzeichnung | Denis, 2026-12-29 (Fragenboard) und 2026-12-30 (Chat) | #18, letzter Kommentar; [`sip.md`](../runbooks/sip.md), Abschnitt 3 |
| F5 | Agentin wartet auf die Begrüßung; Mailbox wird erkannt | entfällt als eigener Test (im Code, nicht am echten Anruf geprüft) | Denis, 2026-12-24 | #495 |
| F6 | Eingehender Anruf: Zuordnung, Sperrwunsch, unbekannter Anrufer | offen | – | #180 |
| F7 | Ein Testanruf über den Dispatcher auf eine interne Nummer, Ergebnis in Airtable richtig | offen | – | #905, #180 |

## Zahlung

| Nr. | Punkt | Status | Geprüft von, Datum | Beleg |
| --- | --- | --- | --- | --- |
| Z1 | Ablauf im Stripe-Testmodus | erledigt | siehe `docs/PLAN.md`, Stufe 5 | `docs/runbooks/stripe-test.md` |
| Z2 | Signaturprüfung am Webhook in n8n | erledigt | Claude, 2026-12-22 | `SECURITY.md`, M1 |
| Z3 | Live-Schlüssel, Live-Endpunkt (aus) und Credentials angelegt | erledigt | Adel, 2026-12-23 | #122 |
| Z4 | Test-Zustellung von Stripe an den Webhook | offen | – | #180, M1 |
| Z5 | Live-Credentials an den Nodes, Live-Endpunkt einschalten | offen | – | #180, Abschnitt 2 |
| Z6 | Steuersatz für live in `Config.stripe_tax_rate_id` | offen | – | #180, Abschnitt 2 |
| Z7 | Alte Vorlagen `payment_link_v1`, `payment_confirmation_v1` ausschalten | offen | – | #180, Abschnitt 2 |
| Z8 | Erste echte Rechnung an eigene Adresse, bezahlt, Status `paid` | offen | – | #180, Abschnitt 2 |

## Angebot und Kampagne

| Nr. | Punkt | Status | Geprüft von, Datum | Beleg |
| --- | --- | --- | --- | --- |
| K1 | Texte der 11 aktiven Kanäle freigegeben und in Airtable | erledigt | Denis (Freigabe), Claude (gelesen), 2026-12-22 | #438, #434 |
| K2 | Preisregel im Quelltext: fester Verkaufspreis, nie unter Einkauf | erledigt | 2026-12-22 | #460, AGENTS.md §5 |
| K3 | Echte Preise und `Max Rabatt %` je Kanal | nach dem Pilot; Denis trägt je Kanal einen eigenen Preis ein (Voice Control, „Preise und Ablauf“). Im Pilot gelten die Testpreise | Denis, 2026-12-29 und 2026-12-30 (Fragenboard) | #460, #900 |
| K4 | Kampagne 1 auf `Aktiv` | offen; entschieden: direkt freigeben, ohne die acht Testgespräche KA01 bis KA08. Umstellen in Airtable braucht eine eigene Freigabe. Zu klären: #902 nennt als Bedingung die Preise (#900), die seit dem 2026-12-30 nach dem Pilot kommen (K3) | Denis, 2026-12-29 (Fragenboard) | #180, Abschnitt 3; #902 |
| K5 | Kampagne 2: Leitfaden, Kanäle, Rabatt | entfällt als Voraussetzung: Kampagne 1 startet allein, Kampagne 2 ruft erst nach der Rechtsprüfung an | Denis, 2026-12-24, 18:15 Uhr | #638, #21 |

## Datenschutz und Recht

| Nr. | Punkt | Status | Geprüft von, Datum | Beleg |
| --- | --- | --- | --- | --- |
| R1 | Aufzeichnung: Zugriff, Frist, Ansage im Dialer | entschieden (Zugriff, Frist, Ansage vor dem Gespräch). **Offen vor dem ersten echten Anruf:** Beleg, dass die Ansage aus- und eingehend wirklich läuft (Hörprobe). Auf Nachfrage nennt die Agentin seit dem Deploy vom 2026-12-30 auch die Aufnahme (Wortlaut freigegeben, 2026-12-30). Langfuse bleibt unverändert, ohne belegte Löschfrist | Denis, 2026-12-17, 2026-12-21 und 2026-12-30 | #4, #504, #505 |
| R2 | Löschfrist für Leads ohne Kauf: 6 Monate, aktiv | erledigt | Claude (Airtable gelesen), 2026-12-24 | #466, #640 Punkt 9 |
| R3 | Hinweis, dass eine KI spricht, in der Eröffnung | erledigt | Test im Repo | AGENTS.md §5 |
| R4 | „Nicht mehr anrufen“ sperrt den Lead dauerhaft | erledigt im Quelltext | Tests im Repo | #640 Punkt 7, #532 |
| R5 | Fachliche Prüfung (§ 7 UWG, Art. 14 DSGVO) | nach dem Pilot; für Kampagne 2 vor dem ersten Anruf. Das Risiko liegt bis dahin bei der Step2Job GmbH | Denis, 2026-12-22, 13:31 Uhr; Kampagne 2: 2026-12-24, 18:15 Uhr | #155, #638 |
| R6 | Löschfristen je Situation für Anzeigentexte | offen; entschieden: 6 Monate, Käufer und gesperrte Nummern ausgenommen. Im Quelltext gebaut, noch nicht in n8n und nicht eingeschaltet | Denis, 2026-12-29 | #180 (Live-Schritte), #153, [ADR-0026](../adr/0026-loeschfrist-leads-ueber-config.md) Punkt 10 |
| R7 | Datenschutz-Hinweis als Seite auf stepsales.net veröffentlichen | erledigt; online seit 2026-12-25, berichtigte Fassung (Löschfrist, Datenanbieter) seit 2026-12-30. Bekannte Lücken nimmt Denis in Kauf, sie stehen in #903 | Denis (Fragenboard und Chat), 2026-12-30 | #155, #761, #903, [Entwurf](../compliance/art14-seite-stepsales-net.md) |
| R8 | Transkripte in R2: 90 Tage, lesen dürfen nur Denis und Adel | entschieden; der Leserkreis ist im Dashboard seit 2026-12-30 deployt. Offen: Secret `TRANSKRIPT_PERSONEN` (ohne es liest niemand) und Löschregel ([Runbook](../runbooks/transkripte.md)) | Denis, 2026-12-29 | #180, Kommentar zu #483 |
| R9 | TheirStack-Bedingungen: B2B-Vertrieb ist erlaubt (§ 4.3), Telefonakquise nicht ausdrücklich genannt. § 4.5 verlangt eine Quellenangabe, wenn man Kunden die Daten zeigt | offen: Quellenangabe klären | Claude (gelesen), 2026-12-24 | #155 |
| R10 | Vertrag zur Auftragsverarbeitung (AVV) mit OpenAI, **vor** dem ersten echten Anruf | erledigt laut Denis; Verarbeitung bleibt in den USA. Vertrag nicht im Repo, von Claude nicht eingesehen | Denis (Chat), 2026-12-30 | #897 |

## Sicherheit

| Nr. | Punkt | Status | Geprüft von, Datum | Beleg |
| --- | --- | --- | --- | --- |
| S1 | Alle öffentlichen Eingänge prüfen Signatur oder Secret | erledigt | Claude, 2026-12-10, danach Tests | `SECURITY.md` |
| S2 | Cloudflare: Zwei-Faktor erzwingen, Rollen prüfen (hoch) | offen | – | #180, H1 |
| S3 | Schlüssel nach dem Aufbau tauschen | offen, Runbook da | – | #180, M3 |
| S4 | Rechte der Claude-Verbindungen | offen | – | #180, M5 |
| S5 | Apify-Token, LiveKit-Secret, n8n-Credentials trennen | offen | – | #180, M4, M6, N4 |
| S6 | Error-Workflow und Timeout für „Zahlung“, „Nach Zahlung“, „Agent-Tools“ | teilweise offen: „Agent-Tools“ (30 s) und „Zahlung“ (300 s) haben beides, live gelesen; „Nach Zahlung“ (inaktiv) hat keins von beiden. Entschieden (Denis, 2026-12-29): Ein Rechnungsfehler stoppt das Wählen nicht. „Fehler-Meldung“ ist dafür seit 2026-12-30 bei „Zahlung“ eingetragen ([Vertrag](../contracts/zahlung.md)); Alarmweg (Eintrag, Mail, Telegram) am selben Tag mit einem Wegwerf-Workflow geprüft. #1073 (2026-12-31): „Fehler-Meldung“ auch für beide Formular-Workflows freigegeben, Zuordnung und erneute Alarmprüfung offen. Timeout unverändert, Nachweis für die installierte Version mit über fünf Minuten offenem Formular und gespeicherten Testangaben fehlt | Claude (n8n gelesen), 2026-12-30 | #180, #895, #1073, N7 |
| S7 | Lücke in `pillow` (kein Fix verfügbar, bei uns nicht erreichbar) | offen, Ausnahme von Denis freigegeben | Claude (PyPI gelesen), 2026-12-24 | #601 |
| S8 | Eigener Nur-Lese-Zugang für Airtable | nach dem Pilot | Denis, 2026-12-22, 13:30 Uhr | `SECURITY.md`, N7 |

## Doku und Handbuch

| Nr. | Punkt | Status | Geprüft von, Datum | Beleg |
| --- | --- | --- | --- | --- |
| D1 | Technische Doku | erledigt | 2026-12-21 | #236, [`docs/technik/`](../technik/README.md) |
| D2 | Runbooks: Kill-Switch, Rollback, Störung, Backup | erledigt | Adel, 2026-12-23 | #227, [`docs/runbooks/`](../runbooks/README.md) |
| D3 | Handbuch: Texte freigeben | offen; entschieden: Deutsch, Bosnisch und Englisch. Freigabe der Texte fehlt | Denis, 2026-12-29 (Fragenboard) | #180, Kommentar zu #237 |
| D4 | Handbuch: Probe mit einer Person, die das System nicht kennt | offen | – | #180, Kommentar zu #237 |
| D5 | Handbuch: Stellen mit ⏳ nachprüfen, Bilder erneuern | erledigt: Stellen mit ⏳ am 2026-12-25 geprüft und Zeichen entfernt; alle zehn Bilder am 2026-12-30 im neuen Aussehen erneuert | Claude, 2026-12-30 | #180, #237, [Handbuch](../handbuch/README.md) |

## Abzeichnung

Denis, Kommentar in #238: ausstehend.
