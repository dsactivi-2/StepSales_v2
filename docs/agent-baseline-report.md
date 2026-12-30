# Agent-Basis: Baseline und Befundbericht

- **Issue:** #967
- **Stand:** 2026-12-29
- **Branch:** `vibe/agent-baseline-54b3d0`
- **Ursprüngliche Ausgangsbasis:** `origin/main` `261e837dd256c7df753e79a927c7f13ff64c222e`
- **Umfangreich code-verifizierter Integrationsstand:** `origin/main` `188d6e0a6cebcf6777a985b10da58d9d95b2020d`
- **Finaler Delivery-Integrationsstand:** `origin/main` `69e8e97f0d0005e583cf0d89cc5e48b8e55a3295`
- **Geltungsbereich:** erster Arbeitsblock `agent/` und zugehörige Tests; keine Live- oder Produktionsprüfung

## 1. Ausgangslage und Baseline

Die Ausgangsbasis wurde vor den Änderungen lokal geprüft. Ein einzelner Gesamtlauf mit den n8n-Abhängigkeiten überschritt das Zeitlimit der Sandbox. Die Tests wurden deshalb in disjunkte Gruppen aufgeteilt; jede Testdatei lief dabei genau einmal. Die früheren Skips durch fehlende lokale n8n-Abhängigkeiten wurden durch die Installation aus dem vorhandenen Lockfile und die geteilten Läufe ersetzt.

| Prüfung der Ausgangsbasis | Ergebnis |
| --- | --- |
| 66 Nicht-n8n-Testdateien | 3530 bestanden, 12 deselected |
| 34 n8n-Testdateien in vier Gruppen | 1695 bestanden (474 + 444 + 432 + 345) |
| Gesamt | 5225 bestanden, 12 deselected |
| `ruff check src tests` und `ruff format --check src tests` | bestanden; 128 Dateien formatiert |
| Dashboard `npm run check` | 555 Tests bestanden |
| Website `node --test website/test/site.test.mjs` | 19 Tests bestanden |
| Security-Lint `uvx ruff@0.17.6 check --select S src` | bestanden |

Die 12 Deselections sind die durch `addopts = "-m 'not live'"` ausgenommenen Live-Tests. Eine separate Collection bestätigte genau diese zwölf Tests in `test_behavior_live.py`; sie benötigen LiveKit-Zugang und können Inference-Kosten auslösen. Sie wurden nicht ausgeführt.

Die Coverage-Messung der Nicht-n8n-Gruppe ergab 94 % Gesamtcoverage. Der zunächst niedrige Wert für `n8n_client.py` war ein Messartefakt: `test_n8n_client.py` gehört zu den separat gelaufenen n8n-Dateien und war in dieser Messung ausgeschlossen. Der gezielte Nachlauf ergab 96 % Coverage für `n8n_client.py`. `telemetry.py` hatte dagegen keine eigene Testdatei.

## 2. Reproduzierte Befunde und Änderungen

### 2.1 Nicht-endliche Zahlen bei Budget und Rabatt

**Reproduktion:** Direkte Aufrufe des Agenten zeigten vor dem Fix, dass `discount_percent=nan` bei `create_offer` sowie `budget=nan` und `budget=inf` bei `kanaele_empfehlen` akzeptiert und an den Client weitergereicht wurden. Der Web-Test-Fake akzeptierte `discount_percent=nan` und lieferte `final_price=nan`. Das widerspricht dem vorhandenen n8n-Vertrag in `agent-tools.ts`, der nicht-endliche Werte mit `discount_invalid` beziehungsweise `invalid_budget` ablehnt. Vergleiche mit `NaN` ergeben false; die bisherigen Prüfungen deckten diesen Fall nicht ab.

**Vorher fehlschlagende Tests:** Sechs neue Agent-Fälle wurden vor der Produktionsänderung ausgeführt; drei schlugen fehl, drei bereits korrekt abgelehnte Kontrollfälle blieben grün. Bei den zunächst sechs Fake-Fällen schlugen fünf fehl. Zwei später ergänzte Fälle für `budget=0` und `budget=-1` wurden separat gegen den unveränderten `HEAD`-Stand ausgeführt und schlugen beide fehl. Insgesamt waren damit von den acht neuen Fake-Fällen sieben vor dem jeweiligen Fix rot.

**Änderung:** `sales_agent.py` prüft `budget` und `discount_percent` mit `math.isfinite` vor den bisherigen Wertevergleichen. Die bisherigen Agent-Texte und Regeln für negative endliche Werte, Rabattbegründung und kanalbezogene Höchstwerte bleiben erhalten. `web_test.py` spiegelt die n8n-Ablehnung nicht-endlicher Werte und lehnt zusätzlich auch endliche nicht-positive Budgets mit `invalid_budget` ab; dieses Fake-Verhalten war zuvor abweichend und ist durch eigene Vorher-Tests belegt. `docs/technik/05-agent.md` beschreibt die Agent-Prüfung jetzt als endlich und positiv beziehungsweise endlich und nicht negativ.

### 2.2 Falsch typisierte n8n-Fehlerantworten

**Reproduktion:** Eine Antwort `{"ok": false, "error": "kaputt"}` erzeugte vor dem Fix in `ToolsClient` und `InboundClient` jeweils einen unbehandelten `AttributeError: 'str' object has no attribute 'get'`. Das ist keine kontrollierte Client-Ausnahme und verletzt die dokumentierte Behandlung unlesbarer Antworten.

**Vorher fehlschlagender Test:** Ein neuer parametrisierter Test für beide Clients schlug mit genau diesem `AttributeError` fehl.

**Änderung:** `n8n_client.py` unterscheidet jetzt zwischen einem fehlenden oder `null`-Wert bei `error` und einem anders typisierten, vorhandenen Wert. Ein fehlendes `error`-Feld oder ein `error`-Wert von `null` behält die bisherigen Defaults und die fachliche Ablehnung. Ein anderer Nicht-Objekt-Wert wird als unlesbare Antwort mit `ToolsUnavailable(unclear=True)` beendet, ohne Retry und ohne erfundene fachliche Ablehnung. Die bestehende Vertragsdoku beschreibt unlesbare Antworten bereits als unklar; die technische Doku präzisiert diesen Grenzfall.

### 2.3 Fehlende Telemetrie-Tests

`telemetry.py` wurde nicht produktiv verändert. Die installierte LiveKit-Signatur und die [offizielle LiveKit-Tracing-Doku](https://docs.livekit.io/testing/observability/tracing/) passen zum vorhandenen Aufbau: OTLP-Endpunkt `/api/public/otel/v1/traces`, Basic-Auth, `x-langfuse-ingestion-version: 4`, Metadaten und `allow_pii=True` entsprechend ADR-0008.

Neu in `agent/tests/test_telemetry.py` sind vier Offline-Tests für fehlende Konfiguration und den gemockten erfolgreichen Aufbau. Sie machen keinen Netzaufruf und verwenden nur fiktive Testwerte. Ergebnis: **4 bestanden, 100 % Coverage für `telemetry.py`**.

### 2.4 Unicode-Ziffern und Zeilenende in Metadaten-Prüfungen

**Reproduktion:** `call_context._E164` nutzte Python-`\d` und `.match` mit `$`. Dadurch galt `is_dialable("+49١٢٣٤٥٦٧")` als wahr, weil `\d` auch arabisch-indische Ziffern annimmt, und `is_dialable("+49300000001\n")` ebenfalls, weil `$` vor einem abschließenden Zeilenumbruch matcht. `parse_metadata` akzeptierte die Unicode-Ziffernfolge als Rufnummer. Dieselbe Zeilenend-Schwäche hatten `_ISO_DATE`, `_VERSION` und `_AD_URL` sowie die ID- und Versionsmuster in `campaign.py`.

**Vorher fehlschlagende Tests:** Zwei neue Fälle in `test_phone_rules.py::test_agent_dial_check` und ein neuer Fall in `test_config_and_context.py::test_invalid_metadata_never_dials` schlugen vor der Änderung fehl.

**Änderung:** `call_context.py` prüft E.164 und Datum nur noch mit ASCII-Ziffern (`[0-9]`) und beendet alle genannten Muster mit `\Z` statt `$`. `campaign.py` beendet `CAMPAIGN_ID`, `LEITFADEN_VERSION` und `TEXTVERSION` mit `\Z`. Die erlaubten Eingaben und bestehenden Whitespace-Toleranzen (`strip` vor der Prüfung) bleiben unverändert.

### 2.5 Kampagne: stille Defaults und Zeilenende in ID/Version

**Reproduktion:** In `parse_campaign` wurden falsche Wahrheitswerte wie `False`, `0` oder `[]` bei `leitfaden.einsatz` und `leitfaden.rabatt_modus` durch `or` still auf den Standardwert abgebildet, statt fail-closed abzulehnen. Außerdem akzeptierten `CAMPAIGN_ID.match` und `LEITFADEN_VERSION.match` wegen `$` Werte mit abschließendem `\n`.

**Vorher fehlschlagende Tests:** Sechs neue parametrisierte Fälle in `test_campaign.py::test_missing_or_invalid_campaign_means_no_call` schlugen vor der Änderung fehl.

**Änderung:** Nur fehlende oder leere Felder (`None`, `""`) fallen weiter auf den dokumentierten Standard zurück; alle anderen Werte müssen im erlaubten Satz stehen und werden sonst mit `CampaignError` abgelehnt. Die Muster in `campaign.py` enden auf `\Z`.

### 2.6 Human-Guard: weibliche Dativform mit Adjektiv

**Reproduktion:** `_PERSON` in `human_guard.py` begann mit `einen?m?` und kannte zwar `eine`/`einen`/`einem`, aber nicht `einer`. Deshalb wurde „Ich möchte mit einer echten Mitarbeiterin sprechen“ nicht erkannt, obwohl die entsprechende männliche Form „mit einem echten Mitarbeiter“ erkannt wird. Die bewusste Regel, dass „mit einem Mitarbeiter“ ohne Zusatz nicht zählt (eigene Mitarbeiter der Firma), bleibt bestehen.

**Vorher fehlschlagende Tests:** Die neuen positiven Fälle in `test_human_request.py::test_wish_is_detected` waren vor der Änderung rot.

**Änderung:** Die erste Alternative nutzt `eine[nmr]?` und deckt damit auch `einer echten Mitarbeiterin/Kollegin` ab; die Verneinungsfälle bleiben unerkannt. Keine Änderung an Prompt-Wortlaut oder Gesprächsregeln.

## 3. Finale Verifikation

Nach allen Codeänderungen und dem lokalen Rebase auf `188d6e0` liefen die Tests erneut in disjunkten Gruppen. Die Gruppen überdecken jede der 103 Testdateien genau einmal; die separat genannten fokussierten Läufe sind Teilmengen und werden nicht zur Gesamtsumme addiert. Der Rebase enthielt 46 zwischenzeitlich gemergte Upstream-Commits; beim Wiedereinspielen wurde nur der `CHANGELOG.md`-Konflikt aufgelöst, wobei alle Upstream- und eigenen Einträge erhalten blieben.

| Umfangreiche Prüfung auf `188d6e0` | Ergebnis |
| --- | --- |
| 69 Nicht-n8n-Testdateien | **3589 bestanden, 12 deselected** |
| n8n-Gruppe A1 | 479 bestanden |
| n8n-Gruppe A2 | 446 bestanden |
| n8n-Gruppe B1 | 432 bestanden |
| n8n-Gruppe B2 | 349 bestanden |
| **Gesamt über 103 Testdateien** | **5295 bestanden, 12 deselected** |
| `tests/test_n8n_client.py` (in den n8n-Gruppen enthalten) | 31 bestanden |
| `ruff check src tests` | bestanden |
| `ruff format --check src tests` | bestanden; 131 Dateien formatiert |
| `uvx ruff@0.17.6 check --select S src` | bestanden |
| Fokussierte Abschluss-Suite (Doku, Schemas, Tools, Web-Test, Telemetrie, n8n-Client) | 201 bestanden |
| Live-Test-Collection | 12 von 5307 Tests in `test_behavior_live.py`; 5295 deselected, nicht ausgeführt |
| Dashboard auf `188d6e0` | 555 bestanden, 0 fehlgeschlagen |
| Website auf `188d6e0` | 19 bestanden, 0 fehlgeschlagen |
| Telemetrie-Fokuslauf | 4 bestanden; 100 % Coverage für `telemetry.py` |

Dashboard und Website wurden damit sowohl an der Ausgangsbasis als auch auf dem code-verifizierten Integrationsstand `188d6e0` grün geprüft; ihre Dateien wurden in diesem Arbeitsblock nicht verändert. Ein monolithischer Gesamtlauf wurde wegen des bereits reproduzierten Sandbox-Zeitlimits nicht erzwungen. Die geteilten Läufe ersetzen ihn inhaltlich, sind aber nicht mit einem einzelnen CI-Lauf gleichzusetzen.

### Delivery-Nachprüfung auf `69e8e97`

Für die Delivery kamen drei Upstream-Commits hinzu. Ihr gemeinsamer Diff gegenüber `188d6e0` ändert ausschließlich `docs/contracts/tools-webhook.md`; der Rebase auf `69e8e97` lief konfliktfrei. Auf dem Delivery-Stand wurden erneut ausgeführt:

| Delivery-Prüfung auf `69e8e97` | Ergebnis |
| --- | --- |
| Fokussierte Suite (Doku, Schemas, Tools, Web-Test, Telemetrie, n8n-Client) | **201 bestanden in 54,82 s** |
| `ruff check src tests` | bestanden |
| `ruff format --check src tests` | bestanden; 131 Dateien formatiert |
| `uvx ruff@0.17.6 check --select S src` | bestanden |
| Dashboard `npm run check` | **555 bestanden, 0 fehlgeschlagen** |
| Website `node --test website/test/site.test.mjs` | **19 bestanden, 0 fehlgeschlagen** |

Der umfassende Lauf mit 5295 bestandenen Tests wurde auf `69e8e97` nicht wiederholt und wird ausdrücklich nur für `188d6e0` ausgewiesen. Die CI des PR muss den Gesamtlauf auf dem finalen Delivery-Commit bestätigen.

### Nachtrag: weiterer Befundblock mit den Fixes aus 2.4 bis 2.6

Die Ausgangsbasis dieses Blocks wurde lokal vor den Änderungen mit einem einzelnen Lauf geprüft: **5320 bestanden, 12 deselected**. Nach den reproduzierenden Tests und den Fixes:

| Prüfung nach den Fixes aus 2.4 bis 2.6 | Ergebnis |
| --- | --- |
| `uv run --directory agent pytest -m 'not live'` | **5333 bestanden, 12 deselected** (326,04 s) |
| `uv run --directory agent ruff check src tests` | bestanden |
| `uv run --directory agent ruff format src tests` | 132 Dateien unverändert |
| `ruff format --check src tests` | in dieser Sitzung durch die Werkzeugregeln gesperrt, nicht ausgeführt |

Der Lauf enthält alle 103 Testdateien in einem Durchgang; die 12 Deselections sind wieder die Live-Tests aus `test_behavior_live.py`. Gegenüber der Ausgangsbasis kamen 13 Testfälle hinzu (sechs Kampagnen-, je ein Metadaten- und vier Human-Guard-Fälle sowie zwei direkte Rufnummernfälle). Kein Git-/GitHub-Zugriff in dieser Sitzung: kein Commit, Push, PR oder Merge.

## 4. Bewusst nicht geändert

- Keine Prompt-Wortlaute, Preise, Rabattregeln, Rechtsfragen oder Owner-Entscheidungen geändert.
- Keine fremden PR-Branches verändert oder deren Implementierungen dupliziert; die zwischenzeitlich auf `origin/main` gemergten Upstream-Stände sind durch den lokalen Rebase enthalten.
- #912 nicht erneut code-seitig verändert: Der Begrüßungs-Fallback nach höchstens fünf Sekunden ist bereits auf `main`; die verbleibende Messung gehört zum freigegebenen ersten Testanruf.
- #953 und #934 nicht eigenständig durch erfundene Live-Werte oder neue Doku „behandelt“. Die zwischenzeitlich über PR #974 gemergte #953-Doku stammt aus Upstream und wird nicht als eigene Änderung ausgegeben.
- Owner-, Sicherheits-, Pilot- und Voice-Control-Issues nicht als gewöhnliche lokale Bugfixes umgesetzt.
- Keine Live-Tests, echten Anrufe, Deployments, n8n-Aktivierungen, Produktions-Schreibzugriffe, Stripe-Live-Aufrufe oder kostenpflichtigen Aktionen.

## 5. Restrisiken und nächste Schritte

1. Die Änderungen sind als Quelltext/Doku verifiziert und nicht deployt (Stand des Berichts; beide Agents sind seit dem 2026-12-29 mit `main` `4106d0f` deployt, darin #967). Vor einem Piloten gelten die vorhandenen Freigaben und Pflichttests aus `AGENTS.md` und `docs/testing/CHANGE-RULES.md`; maßgeblich sind die CI-Ergebnisse auf dem finalen Delivery-Commit.
2. Dashboard und Website sind auf `188d6e0` und `69e8e97` verifiziert; vor einer späteren Änderung an diesen Bereichen sind ihre Checks erneut auszuführen.
3. Die ursprüngliche Migrationsaufgabe mit `docs/migration-inventar.md` und der Graphify-Datenübernahme ist durch diesen Bericht **nicht** erledigt und darf nicht als abgeschlossen dargestellt werden.
4. Als nächster technischer Schritt eignet sich ein weiterer reproduzierter Befund aus den verbleibenden ungetesteten Zweigen; reine Coverage-Erhöhung ohne Fehlverhalten ist kein Fix.
5. Das Akzeptanzkriterium eines einzelnen monolithischen Gesamtlaufs ist lokal weiterhin nicht erfüllt. Deshalb ist der PR nur mit `Teil von #967` verknüpft; die Issue-Abnahme bleibt offen, bis die CI den Gesamtlauf auf dem finalen Commit bestätigt oder der Owner eine abweichende Abnahme ausdrücklich freigibt.
