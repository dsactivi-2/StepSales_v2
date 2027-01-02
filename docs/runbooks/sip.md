# Runbook: SIP-Trunk LiveKit ↔ FusionPBX ↔ sipgate (#18)

**Stand 2026-12-30:** Seit dem 2026-12-15 sind sipgate-Trunk, FusionPBX, beide LiveKit-Trunks und die Dispatch-Regel eingerichtet; ausgehend von Hand und eingehend getestet, eine fremde Nummer wurde am 2026-12-17 abgelehnt (Angabe Adel, #18, geschlossen). Offen: Deployments auf Telefonie umstellen (Abschnitt 3; beide Agents laufen im Web-Test) und die Tests mit dem Dispatcher (Abschnitt 5, #905). Die Abschnitte 1 und 2 gelten für einen neuen Aufbau.

Vorbereitet am 2026-12-08. **Freigabe von Denis (Chat, 2026-12-10, 13:33 Uhr, #18):** Adel darf mit der Einrichtung bei sipgate, FusionPBX und LiveKit beginnen; das Ticket liegt bei Adel, der seit dem 2026-12-10 Zugang zu sipgate und FusionPBX hat. Die frühere Reihenfolge („letztes Ticket vor dem Pilot“, 2026-12-05) ist damit überholt. **Nicht Teil dieser Freigabe**, jeweils eigenes „bestätige“ (`AGENTS.md` §4): Deployments auf Telefonie umstellen (Abschnitt 3), Dispatcher veröffentlichen, `dial_enabled = true`, Anrufe an externe Nummern. Keine Zugangsdaten im Repo und nicht im Chat: Benutzer und Passwort gibt die Person, die den Zugang hat, selbst im Terminal ein.

Vorlagen: [`telephony/livekit/`](../../telephony/livekit/). Feldnamen nach LiveKit-Doku (Telephony: inbound trunk, outbound trunk, dispatch rule; gelesen 2026-12-08; Vorlagen und Befehle am 2026-12-14 erneut gegen die CLI-Referenz `docs.livekit.io/reference/developer-tools/livekit-cli/telephony` gelesen: Dateiaufbau, `--auth-user`, `--auth-pass` und die `delete`-Befehle stimmen; am 2026-12-30 alle Felder erneut gegen die [SIP-API](https://docs.livekit.io/reference/telephony/sip-api/) gelesen). Vor dem Anlegen mit `lk sip … create --help` gegen die installierte `lk`-Version prüfen.

## 0. Voraussetzungen (Adel; bis 2026-12-10 bei Denis)

| Was | Wo | Ergebnis |
| --- | --- | --- |
| Berliner Nummer als Absendernummer (CLI) freigeschaltet | sipgate | Nummer in E.164 (`Config.anzeigenummer`) |
| Gateway zu sipgate, Status `REGED` | FusionPBX | – |
| Zugang für LiveKit: Benutzer + Passwort (Digest) **oder** ACL für LiveKit-IPs | FusionPBX | Benutzername (Passwort bleibt bei der Person mit Zugang) |
| Outbound-Route LiveKit → sipgate, Caller-ID = Berliner Nummer | FusionPBX | – |
| Inbound-Route Berliner Nummer → SIP-URI von LiveKit (aus Projekteinstellungen) | FusionPBX | – |
| SIP 5060/5061 und RTP-Ports von außen offen | FusionPBX/Firewall | – |
| Öffentliche IP von FusionPBX | FusionPBX | für `allowed_addresses` |
| Interne Testnummern (E.164) | Denis oder Adel | für Trunk und `STEPSALES_INBOUND_TEST_NUMBERS` |

## 1. Outbound-Trunk (LiveKit)

```powershell
# Platzhalter ersetzen, Datei NICHT committen
(Get-Content telephony/livekit/outbound-trunk.template.json) -replace '<ANZEIGENUMMER_E164>', '+49…' | Set-Content -Encoding utf8 $env:TEMP\outbound-trunk.json
lk sip outbound create $env:TEMP\outbound-trunk.json --auth-user "<benutzer>" --auth-pass "<passwort>"
lk sip outbound list
```

Die Trunk-ID (`ST_…`) notieren. Ohne eigene Nummer der Kampagne sendet der Agent keine `sip_number`; LiveKit nimmt die Nummer aus `numbers` des Trunks. `Config.anzeigenummer` ist im Dispatcher nur eine Sperre. `destination_country` ist laut SIP-API Pflicht: Land der angerufenen Nummer, LiveKit leitet den Anruf danach. Die Vorlage ist neuer als der Trunk vom 2026-12-15; ob er das Feld hat, zeigt `lk sip outbound list --json`.

Verschlüsselung: Die Vorlagen setzen keine. Das alte Feld `media_encryption` ist laut SIP-API veraltet; neu ist `encryption` im Block `media`.

## 2. Inbound-Trunk und Dispatch-Regel

```powershell
(Get-Content telephony/livekit/inbound-trunk.template.json) -replace '<ANZEIGENUMMER_E164>', '+49…' -replace '<FUSIONPBX_IP>', '…' -replace '<TESTNUMMER_1_E164>', '+49…' | Set-Content -Encoding utf8 $env:TEMP\inbound-trunk.json
lk sip inbound create $env:TEMP\inbound-trunk.json
(Get-Content telephony/livekit/dispatch-rule.template.json) -replace '<INBOUND_TRUNK_ID>', 'ST_…' | Set-Content -Encoding utf8 $env:TEMP\dispatch-rule.json
lk sip dispatch create $env:TEMP\dispatch-rule.json
lk sip inbound list; lk sip dispatch list
```

- `allowed_numbers` lässt bis zum Pilot nur Testnummern durch. Zusätzlich lehnt der Agent jede Nummer außerhalb von `STEPSALES_INBOUND_TEST_NUMBERS` ab (`main.py`, `inbound_allowed`). Für den Pilot `allowed_numbers` entfernen.
- Vorher prüfen, ob `allowed_addresses` wirkt: Bei manchen älteren Projekten speichert LiveKit die Liste nur und nimmt Anrufe von jeder Adresse an. Dann steht im LiveKit-Dashboard am Inbound-Trunk eine Warnung unter „Allowed addresses“, und der LiveKit-Support muss die Prüfung einschalten ([Doku](https://docs.livekit.io/telephony/accepting-calls/inbound-trunk/), gelesen 2026-12-30).
- **Reihenfolge beim Öffnen für alle Nummern (Ziel: Denis, 2026-12-30):** erst den Inbound-Agent auf Telefonie umstellen, dann `allowed_numbers` leeren; Schritte, Rückweg und Folgen in Abschnitt 3. Im Web-Test prüft der Agent keine Nummer und simuliert alle Tools: Fremde Anrufer kämen durch, aber Leads, Termine und Sperrwünsche würden nicht gespeichert. Für alle Nummern braucht der Agent außerdem `STEPSALES_TEST_CALLS_ONLY=false`. `allowed_addresses` bleibt gesetzt.
- **Zielland:** `destination_country` = `DE` ist am laufenden Outbound-Trunk seit dem 2026-12-30 gesetzt (Freigabe Denis, danach zurückgelesen; übrige Felder unverändert).
- `agent_name` muss `stepsales-inbound` sein (geprüft in `agent/tests/test_sip_templates.py`).

**Höchstdauer eingehender Anrufe (#911, nicht ausgeführt, nur nach „bestätige“).** Ausgehend gibt der Agent LiveKit bei jedem Anruf eine Grenze mit. Eingehend geht das nur am Trunk: Feld `max_call_duration` ([SIP-API](https://docs.livekit.io/reference/telephony/sip-api/), gelesen am 2026-12-29). Ohne Wert gilt die Obergrenze des SIP-Dienstes. Der eigene Wächter des Agents (`_limit_duration`) bleibt und muss zuerst greifen.

1. Wert: **2070 Sekunden** (entschieden von Denis, 2026-12-29; steht für neue Trunks in der Vorlage). Rechnung: größte erlaubte Gesprächsgrenze + 90 Sekunden Abschluss + 180 Sekunden Reserve. Bei `Config.max_call_seconds` = 600 sind das 870 Sekunden. Wer `Config.max_call_seconds` erhöht, muss den Trunk mitziehen; mit 2070 Sekunden passt jeder erlaubte Wert (höchstens 1800).
2. `lk sip inbound update` (CLI 3.0.2) hat dafür keinen eigenen Schalter, nur den Weg über eine JSON-Datei. Die Datei **ersetzt den ganzen Trunk** und enthält dessen Felder ohne die Hülle `trunk` aus der Vorlage. Deshalb zuerst mit `lk sip inbound list --json` den heutigen Stand sichern und alle Felder übernehmen, auch `allowed_numbers`, sonst fällt die Sperre auf Testnummern weg.
3. In der Datei `"max_call_duration": "2070s"` ergänzen, `lk sip inbound update --id <INBOUND_TRUNK_ID> <Datei>`, danach mit `lk sip inbound list --json` alle Felder vergleichen.
4. Testanruf von einer Testnummer: Das Gespräch endet weiter über die Verabschiedung der Agentin, nicht durch LiveKit.

Rücknahme: die gesicherte Fassung mit demselben Befehl zurückspielen.

## 3. Deployments umstellen (nur nach „bestätige“)

Jeder Schritt braucht ein eigenes „bestätige“. Bis Schritt 5 bleiben `dial_enabled` = `false`, `test_mode` = `true` und die Sperre des Inbound-Trunks auf Testnummern. Befehle aus `agent/`; bei Inbound immer `--config livekit.inbound.toml`, sonst trifft der Befehl den Outbound-Agent.

| Secret (Telefonie) | Outbound `stepsales-gptlive` | Inbound `stepsales-inbound` |
| --- | --- | --- |
| `STEPSALES_WEB_TEST` | `false` | `false` |
| `LIVEKIT_SIP_OUTBOUND_TRUNK_ID` | `ST_…` des Outbound-Trunks | nicht setzen |
| `N8N_TOOLS_WEBHOOK_URL` | Pflicht: `https://…/webhook/stepsales-tools` | Pflicht, gleicher Wert; daraus entsteht die Inbound-Adresse |
| `N8N_TOOLS_WEBHOOK_SECRET` | Pflicht: Wert aus „StepSales Tools Secret“ | Pflicht, gleicher Wert |
| `STEPSALES_INBOUND_TEST_NUMBERS` | – | alle Testnummern, E.164, kommagetrennt |
| `STEPSALES_TEST_CALLS_ONLY` | bleibt `true` | bleibt `true` |

`STEPSALES_WEB_TEST=false` genügt (`config.py`: nur `true` schaltet den Web-Test ein). `lk agent update-secrets` ergänzt und ändert einzelne Secrets; ein einzelnes löschen kann es nicht, und `--overwrite` löscht alle anderen, auch `OPENAI_API_KEY` ([Doku](https://docs.livekit.io/deploy/agents/secrets/), gelesen 2026-12-30). Deshalb hier nie `--overwrite`.

0. **Ergebnisabgleich läuft:** „StepSales – Ergebnisabgleich“ ist in n8n veröffentlicht, und der erste Lauf und die erste Stunde sind geprüft ([`n8n/workflows/README.md`](../../n8n/workflows/README.md), „Aktivierung“, Schritt 7). Im [Live-Status (#806)](https://github.com/dsactivi-2/StepSales_v2/issues/806) steht „✅ n8n: Ergebnisabgleich aktiv“. Vorher keinen Agent umstellen: Er fängt Anrufe ohne Ergebnis auf, und eingehende Anrufe hängen nicht an `dial_enabled`.
1. **Vorher lesen:** `lk agent secrets` für beide Agents (zeigt nur Namen), `lk agent versions` (Version für den Rückweg). `lk sip inbound list --json` außerhalb des Repos sichern. Ist `main` in `agent/` neuer als die laufende Version ([`deploy.md`](deploy.md), „Stand“), zuerst im Web-Test deployen: Neue Secrets ändern den Code nicht.
2. **Inbound:** Die Werte trägt die Person mit Zugang in eine Datei außerhalb des Repos ein, danach `lk agent update-secrets --config livekit.inbound.toml --secrets-file <Datei>` und die Datei löschen. Alle Werte in einem Befehl: Jede Änderung startet den Agent neu, und ohne die beiden Tools-Secrets startet er in der Telefonie nicht.
3. **Prüfen:** `lk agent status` → `Running`; `lk agent logs` → `registered worker` mit `stepsales-inbound`, kein `ConfigError`. Dann Test 4 und 5 aus Abschnitt 5. Wird eine Testnummer mit „Inbound nur für Testnummern“ abgewiesen, kommt sie in anderer Schreibweise an: Der Agent vergleicht genau, ohne umzurechnen. Kommt aus n8n 403, stimmt das Tools-Secret nicht.
4. **Outbound:** ebenso mit `lk agent update-secrets --secrets-file <Datei>`, Web-Test aus und Trunk-ID zusammen: Web-Test und Trunk gleichzeitig ist ein Startfehler. Prüfen wie in Schritt 3 mit `stepsales-gptlive`.
5. **Erster Anruf über den Dispatcher:** #905, Test 1 aus Abschnitt 5.

**Rückweg.** Outbound: `dial_enabled` = `false` genügt, dann wählt niemand. Zurück in den Web-Test nur, wenn `LIVEKIT_SIP_OUTBOUND_TRUNK_ID` vorher entfernt ist (im LiveKit-Dashboard; ob das dort einzeln geht, ist nicht geprüft). Inbound: `STEPSALES_WEB_TEST=true` setzen, aber nur, solange der Trunk auf Testnummern beschränkt ist. Fehler im Code: [`rollback.md`](rollback.md).

### Für alle Nummern öffnen (Ziel: Denis, 2026-12-30)

Erst nach bestandenem Test 4 und 5, jeweils mit eigenem „bestätige“:

1. Inbound: `lk agent update-secrets --config livekit.inbound.toml --secrets STEPSALES_TEST_CALLS_ONLY=false`, Status und Log prüfen.
2. Trunk: gesicherte JSON-Datei nehmen, `allowed_numbers` leeren, `max_call_duration` = `2070s` ergänzen, alles andere lassen (Abschnitt 2). `allowed_addresses` muss gesetzt sein und wirken, sonst nimmt der Trunk Anrufe von jeder Adresse an.
3. Von einer fremden Nummer anrufen: Die Agentin meldet sich, der Anruf steht in `Anrufe`.

**Rückweg, auch im Notfall:** die gesicherte Trunk-Datei mit `allowed_numbers` zurückspielen, dann `STEPSALES_TEST_CALLS_ONLY=true`. `dial_enabled` stoppt eingehende Anrufe nicht.

Was dann gilt (am Code gelesen 2026-12-30, nicht am echten Anruf geprüft):

| Thema | Verhalten |
| --- | --- |
| `test_mode` | Solange es `true` ist, legt `create_inbound_lead` auch echte unbekannte Anrufer mit `Testdaten` = an ab. Für sie gelten Testpreise und Stripe-Testmodus, und Mails an sie sind erlaubt. Mails an bekannte echte Leads sind gesperrt. **Offen für Denis:** vor oder erst mit `test_mode` = `false` öffnen |
| Aufzeichnung | Bei allen Anrufern an (LiveKit 30 Tage, dazu Langfuse). Die Ansage aus [ADR-0037](../adr/0037-aufzeichnung-von-gespraechen.md) ist für den Dialer beschrieben; im Agent gibt es für eingehende Anrufe keine. **Offen für Denis** |
| Transkript in R2 | Wird es eingerichtet: nur Anrufe von `STEPSALES_INBOUND_TEST_NUMBERS`, solange `STEPSALES_TRANSCRIPT_TEST_ONLY` nicht `false` ist |
| Gesperrter Lead | Der Anruf wird angenommen; die Agentin nimmt das Anliegen auf und verkauft nicht |
| Unbekannt oder unterdrückt | Angenommen. Verkaufs-Tools erst nach Zuordnung oder neuem Lead |
| Sperrwunsch ohne Zuordnung | „LiveKit-Ereignisse“ sperrt alle Leads mit der am Anruf gespeicherten Nummer (im Quelltext seit 2026-12-30, noch nicht in n8n). Gibt es keinen, wird nichts gesperrt: „Sperrwunsch ohne Lead“ steht im Fehler-Log. Die Nummer steht nur am Anruf (`Anrufe.Anrufer-Nummer`), bei unterdrückter Nummer die im Gespräch genannte, ohne Nennung fehlt sie; weder „Leads aus Firmen“ noch der Dispatcher prüfen sie dort. Kommt sie später über eine Anzeige herein, kann sie angerufen werden. **Offen für Denis** (#180): was ohne Lead geschieht, und ob eine nur genannte, ungeprüfte Nummer sperren darf (heute im Quelltext: ja) |
| Gleichzeitige Anrufe | `max_parallel_calls` zählt nur ausgehende. Eingehend begrenzen nur sipgate, FusionPBX und der LiveKit-Tarif (Ship: 20 Agent-Sitzungen für beide Agents zusammen, [Preisliste](https://livekit.com/pricing), gelesen 2026-12-30) |
| Kosten | Je Anruf höchstens `Config.max_call_seconds` plus 90 Sekunden Abschluss. Keine Grenze je Anrufer oder Tag, keine Kostenwarnung vor dem Pilot (#233) |

## 4. n8n und Airtable (nach „bestätige“)

- Erledigt seit 2026-12-07 (#173; in #18 am 2026-12-10 aus n8n und Airtable gelesen): Die Credential heißt „StepSales LiveKit“, der Node „Create LiveKit token“ im Dispatcher nutzt sie, und `Config.livekit_api_key` ist gesetzt. Vor dem Test nur prüfen, dass Key und Secret zum selben LiveKit-Projekt gehören wie die Trunks.
- Der Test-Lead braucht eine Kampagne: Im Quelltext wählt der Dispatcher einen Lead ohne `Leads.Kampagne` nicht (#212), und der Agent verlangt `campaign` in den Metadaten ([Dispatch-Vertrag](../contracts/dispatch-metadata.md)). Welche Fassung des Dispatchers in n8n läuft, steht in [`n8n/workflows/README.md`](../../n8n/workflows/README.md).
- Test-Lead mit interner Nummer, `Testdaten` = an, `Wählbar` = an (Stand 2026-12-10 laut #18: Der einzige Test-Lead mit Nummer hat `Wählbar` aus). `test_mode` bleibt `true`, `dial_enabled` nur für den Test.

## 5. Tests

| # | Test | Erwartung |
| --- | --- | --- |
| 1 | Dispatcher wählt Test-Lead | Telefon klingelt, Anzeige = Berliner Nummer, Agent spricht zuerst mit KI-Hinweis |
| 2 | Nicht abnehmen | Ergebnis `no_answer`, Wiederwahl nach ADR-0016 |
| 3 | Mailbox | Ergebnis `voicemail`, aufgelegt |
| 4 | Testnummer ruft Berliner Nummer an | landet bei `stepsales-inbound`, Lead per Nummer erkannt (#69) |
| 5 | Fremde Nummer ruft an | sofort abgelehnt (Trunk) bzw. aufgelegt (Agent) |
| 6 | Zwei Läufe gleichzeitig (#110 Prüfung 4) | höchstens `max_parallel_calls` Anrufe |

Danach `dial_enabled` wieder `false`.

## 6. Eigene Nummer je Kampagne (#243)

Stand 2026-12-29: Schritte 1 bis 3 sind erledigt (Dashboard deployt von `6b82e75d`). Beide Airtable-Felder sind leer, also gilt weiter die gemeinsame Nummer. Offen sind die Schritte ab 4. Jeder Schritt am Live-System braucht ein eigenes „bestätige“.

**Mehrere Nummern über einen Trunk (offizielle Doku, gelesen 2026-12-28):**

- **sipgate:** Ein SIP-Trunk kann mehrere Rufnummern führen; die Nummern werden dem Trunk zugewiesen. Ausgehend muss die Absenderrufnummer eine der Nummern am sipgate-Trunking-Konto sein und im E.164-Format als `P-Preferred-Identity` (alternativ als Displayname des `FROM`-Headers) übergeben werden, und zwar **ohne Plus** (`49…`): Mit `+`, `00` oder Leerzeichen überträgt sipgate die gewünschte Nummer nicht. Eingehend signalisiert sipgate die volle gewählte E.164-Nummer in der Request-URI. Quellen: [Was ist sipgate trunking?](https://help.sipgate.de/trunking), [Absenderrufnummer](https://help.sipgate.de/trunking/wie-setze-ich-bei-sipgate-trunking-die-absenderrufnummer), [Asterisk-Konfiguration](https://help.sipgate.de/trunking/wie-konfiguriere-ich-asterisk-fuer-sipgate-trunking), [FreePBX-Anleitung](https://teamhelp.sipgate.co.uk/integrations-and-connections/hardware-and-software/freepbx-configuration-sipgate-sip-trunking) („More than one phone number can be used with a single SIP Trunk.“).
- **FusionPBX:** Ein Gateway verbindet zu einem Anbieter. Eingehende Rufe werden je Zielrufnummer (DID/DDI/DNIS) über eine eigene Inbound-Route geführt; mehrere Nummern brauchen daher kein eigenes Gateway je Nummer. Ausgehende Rufe gehen über Outbound-Routen an das Gateway; die Doku nennt `effective_caller_id_number` in der Route sowie `Caller ID In From` und `Sip CID Type` (`none`, `pid`, `rpid`) am Gateway. Quellen: [Gateways](https://docs.fusionpbx.com/en/latest/accounts/gateways.html), [Destinations](https://docs.fusionpbx.com/en/latest/dialplan/destinations.html), [Inbound Routes](https://docs.fusionpbx.com/en/latest/dialplan/inbound_routes.html), [Outbound Routes](https://docs.fusionpbx.com/en/latest/dialplan/outbound_routes.html), [Dialplan Details](https://docs.fusionpbx.com/en/latest/dialplan/dialplan_details.html).
- **LiveKit:** Outbound- und Inbound-Trunk führen je eine Liste `numbers`; der Agent setzt ausgehend `sip_number` und liest eingehend `sip.trunkPhoneNumber` (die angerufene Nummer). Ohne `sip_number` nimmt LiveKit eine **zufällige** Nummer aus `numbers` ([Quelltext](https://github.com/livekit/protocol/blob/main/rpc/sip.go), gelesen 2026-12-30). Die angerufene Nummer kommt so an, wie die Anlage sie schickt ([Quelltext](https://github.com/livekit/protocol/blob/main/sip/sip.go)); „Inbound“ versteht `+49…`, `0049…`, `0…` und `49…` (`49…` erst nach der Übernahme des Stands vom 2026-12-30 nach n8n). Vorher muss die Nummer zum Inbound-Trunk passen: LiveKit setzt beim Abgleich nur ein Plus davor, `49…` und `+49…` passen, `0…` nicht (Quelltext, nicht gemessen). Quellen: [SIP outbound trunk](https://docs.livekit.io/telephony/making-calls/outbound-trunk/), [SIP inbound trunk](https://docs.livekit.io/telephony/accepting-calls/inbound-trunk/), [SIP participant attributes](https://docs.livekit.io/reference/telephony/sip-participant/).

Beim Live-Test zu prüfen bleibt, ob die bestehende FusionPBX-Outbound-Route die von LiveKit gesetzte Nummer (`+49…`) tatsächlich als sipgate-taugliche Absenderkennung (`49…`) weiterreicht; die Doku nennt die Einstellmöglichkeiten, nicht die bestehende Konfiguration. Mehrere Kampagnen dürfen dieselbe `SIP-Trunk`-ID tragen, wenn der Trunk mehrere Nummern führt; eingehend entscheidet `Rufnummer`.

Reihenfolge beim ersten Mal (eine spätere Nummer beginnt bei 4):

1. Airtable: in `Kampagnen` die Textfelder `Rufnummer` und `SIP-Trunk` anlegen, echte Feld-IDs in `airtable/schema.json` eintragen. Vorher keinen Schritt danach: Airtable lehnt eine Abfrage mit unbekanntem Feld ab, der Dispatcher und die Kampagnen in Voice Control fielen aus.
2. Beide Agents deployen ([`deploy.md`](deploy.md)). Ein älterer Outbound-Agent würde die eigene Nummer übergehen und mit der gemeinsamen wählen.
3. „Dispatcher“, „Inbound“ und „Tagesbericht“ nach n8n übernehmen, dann das Dashboard deployen.
4. sipgate: die neue Nummer im Konto dem vorhandenen Trunk zuweisen (Trunking → Trunk → Rufnummer zuweisen). FusionPBX: Das Gateway zu sipgate bleibt; für die neue Nummer eine eigene Inbound-Route anlegen (Zielnummer = DID, Ziel = dieselbe SIP-URI von LiveKit). Die Outbound-Route muss die Nummer übernehmen, die LiveKit schickt (`+49…`), und sie **ohne Plus** (`49…`) an sipgate geben, statt fest die Berliner Nummer zu setzen; mit Plus überträgt sipgate sie nicht; dafür `Caller ID In From` und `Sip CID Type` prüfen.
5. LiveKit: einen zweiten Outbound-Trunk mit der neuen Nummer in `numbers` anlegen (Abschnitt 1). Die neue Nummer **nicht** beim gemeinsamen Trunk (`LIVEKIT_SIP_OUTBOUND_TRUNK_ID`) ergänzen, solange eine Kampagne ohne eigene `Rufnummer` läuft: Sie würde mit einer zufälligen der beiden Nummern anrufen. Mehrere eigene Nummern dürfen sich den zweiten Trunk teilen. Die Nummer zusätzlich in `numbers` des Inbound-Trunks aufnehmen: vorher mit `lk sip inbound list --json` sichern, dann `lk sip inbound update --id <INBOUND_TRUNK_ID> --numbers …` mit **allen** Nummern, auch der bisherigen. `--numbers` ersetzt die ganze Liste ([Doku](https://docs.livekit.io/telephony/accepting-calls/inbound-trunk/)). Keine JSON-Datei übergeben: Sie ersetzt den ganzen Trunk samt `allowed_numbers` (Abschnitt 2).
6. Airtable: `Rufnummer` (`+49…`, ohne Leerzeichen) und `SIP-Trunk` (`ST_…`) an der Kampagne eintragen. Nur eines davon: Die Kampagne wählt nicht, und der Tagesbericht meldet „Kampagne ungültig“.

| Test (zwei Testnummern, zwei Kampagnen) | Erwartung |
| --- | --- |
| Je ein Test-Lead pro Kampagne wird gewählt | Das Telefon zeigt die Nummer der jeweiligen Kampagne |
| Rückruf auf jede der beiden Nummern | `Anrufe.Strategie` beginnt mit der ID der richtigen Kampagne |
| `SIP-Trunk` einer Kampagne leeren | Für sie wird nicht gewählt |
| Sperrwunsch im Gespräch über Nummer 1 | Auch über Nummer 2 kein Anruf mehr |

Zurück: beide Felder an der Kampagne leeren, dann gilt wieder die gemeinsame Nummer.

## Rücknahme

`lk sip dispatch delete <id>`, `lk sip inbound delete <id>`, `lk sip outbound delete <id>` (nur mit Freigabe), `dial_enabled=false`; Deployments: Rückweg in Abschnitt 3.
