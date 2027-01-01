# Agentenübersicht

Stand: 2026-12-30. Diese Seite ist die zentrale Übersicht über die Agentenvarianten, ihre Deployments, Modelle und belegten Tests. Die Testanleitung mit den Startbefehlen bleibt das [Agentenverzeichnis zum Testen](testing/AGENTEN-VERZEICHNIS.md).

Die Angaben stammen aus dem Quelltext und den unten genannten Dokumenten, Tickets und Pull Requests. In dieser Sitzung wurde nichts in LiveKit, n8n, Airtable oder einer anderen Live-Umgebung abgefragt. Was nicht belegt ist, steht als „offen“ oder „nicht dokumentiert“ da.

## Varianten und Betrieb

| Variante | Rolle und Betrieb | Agent und Projekt | Dispatch-/Agentenname | Modell | Gesprächssprache | Erstellung | Letzter Deploy |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Outbound GPT-Live | Ausgehende Anrufe, Agent `stepsales-gptlive`, Web-Test (kein SIP, simulierte Tools), Config `agent/livekit.toml` | Projekt `p_5dj6vv0ce47` (Subdomain `stepsalesv2-walghbs5`), Agent `stepsales-gptlive` (`CA_hsZnEzmbGUk9`), Region `eu-central` | `stepsales-gptlive` | `openai/gpt-live-1.2` direkt über OpenAI über den globalen Endpunkt, Backend `gpt-6-luna`; Rückfall über LiveKit Inference `openai/gpt-live-1` | Deutsch (Sie-Form, B2B) | 2026-11-26: Agent `CA_hsZnEzmbGUk9` als `stepsales-gemini` angelegt ([PR #27](https://github.com/dsactivi-2/StepSales_v2/pull/27)) und am selben Tag auf `stepsales-gptlive` umgestellt ([PR #29](https://github.com/dsactivi-2/StepSales_v2/pull/29)) | 2026-12-30, 16:14 Uhr Europe/Berlin, von `main` `ac08fe43`, Version `us4doWxC5Nb6`; Rollback `LP9BRjJhxnQn` (`4106d0f`); weiter Web-Test |
| Inbound GPT-Live | Eingehende Anrufe, Agent `stepsales-inbound`, Web-Test, Config `agent/livekit.inbound.toml`, gleicher Code mit `STEPSALES_ROLE=inbound` | Projekt `p_5dj6vv0ce47` (Subdomain `stepsalesv2-walghbs5`), Agent `stepsales-inbound` (`CA_ML4PuQ6Ybaw6`), Region `eu-central` | `stepsales-inbound` | `openai/gpt-live-1.2` direkt über OpenAI über den globalen Endpunkt, Backend `gpt-6-luna` (wie Outbound) | Deutsch (Sie-Form, B2B) | 2026-12-02, mit Umsetzung von [ADR-0021](adr/0021-inbound-rolle-und-deployments.md) neu angelegt | 2026-12-30, 16:16 Uhr Europe/Berlin, von `main` `ac08fe43`, Version `egc2inEjdsGh`; Rollback `6TTRpWNMtamM` (`4106d0f`); weiter Web-Test |
| Gemini (Test und Vergleich) | Nur Tests und Vergleiche, nicht produktiv; A/B-Vergleich pausiert; eigenes Testprojekt ohne SIP-Trunk und ohne Dispatch-Regel | Testprojekt `stepsales-gemini-test` (`p_2ehyhktlsbh`), Agent `stepsales-gemini` (`CA_BGhX4z2FYQ25`), Version `vLinUXuBcVje`; im Projekt `stepsalesv2` ist das Deployment `gemini` von `stepsales-gptlive` bewusst nicht angelegt | Keine Dispatch-Regel; Agentenname im Testprojekt `stepsales-gemini`. Ein Deployment `gemini` von `stepsales-gptlive` behielte den registrierten Namen `stepsales-gptlive` und meldete sich als `stepsales-gemini`; es ist nicht angelegt | `google/gemini-3.8-live` über LiveKit Inference | Deutsch (Sie-Form, B2B) | Ursprünglicher Agent `stepsales-gemini` in `stepsalesv2` vor 2026-12-02 angelegt und am 2026-12-02 gelöscht; Testprojekt und Test-Agent am 2026-12-11 angelegt und deployt (15:49 UTC) | 2026-12-11, 15:49 UTC, Version `vLinUXuBcVje`, Commit nicht dokumentiert; Projekt bleibt nach Entscheidung Denis vom 2026-12-15 (#467), Gemini ist ein Feature für später (Discussion #459) |

Für alle drei Varianten gilt: Codebasis `agent/` in Python 3.12/3.13 mit dem LiveKit Agents SDK. Prompt, Tools und Regeln sind gemeinsam; Rolle, Modell und registrierter Name werden über Umgebungsvariablen gewählt (`agent/src/stepsales_agent/config.py`). Die tatsächlichen Secrets in LiveKit Cloud sind nicht gelesen; die Modellangaben sind die Voreinstellungen aus Code und [ADR-0039](adr/0039-gpt-live-1-2-und-gpt-6-luna.md).

## Belegte Tests und Benotung

Für #1073 bestanden auf `10aae96484fd` lokal alle 448 pytest-Fälle und alle 21 Node-Tests der Zahlungs- und Formularpfade. Nach der Umstellung von „Fehler-Meldung“ und „Angaben nicht gespeichert“ auf einen Eintrag je Lauf (2027-01-01) bestand lokal die ganze Testreihe (5526 bestanden, keine übersprungen; 12 Live-Tests mit echtem Modell nicht ausgeführt). Die Agenten wurden dafür nicht deployt oder neu benotet. Offene Betriebsnachweise stehen in der [Workflow-Chronik](../n8n/workflows/CHRONIK.md#fehler-nach-der-zahlung-2026-12-31-1073-nur-quelltext).

| Variante | Erster belegter Test | Letzter belegter Test | Finale Benotung |
| --- | --- | --- | --- |
| Outbound GPT-Live | Erster Sprachtest (das Backend-Modell lief schon am 2026-11-25 im Textmodus, [PR #24](https://github.com/dsactivi-2/StepSales_v2/pull/24)): 2026-11-26, Sprach-Simulation gegen `stepsales-gptlive` ([PR #29](https://github.com/dsactivi-2/StepSales_v2/pull/29)): Szenario Angebot 3 von 3 bestanden (Lauf `SR_w6yM4xrXxvZQ`), Szenario Sperrwunsch im letzten Lauf 2 von 2; weitere Läufe scheiterten am Guthaben. Erster dokumentierter Test von Denis: 2026-12-13, lokal mit Hormon-Modul (A2, `openai/gpt-live-1` über LiveKit Inference), Verhalten laut Denis wie erwartet, Transkript nicht ausgewertet | 2026-12-23, Sprach-Simulation `SR_K96SLLah2FvM`, `main` `8153708`, deployte Version `VVTkZVScdz5x`: alle 14 Szenarien aus `agent/simulations/webtest.yaml`, 42 Simulationen, 28 bestanden, pass@3 13/14 (0,93), pass^3 5/14 (0,36). Kein späterer Test dokumentiert; zu einem Testgespräch gibt es Notizen vom 2026-12-23 ohne Uhrzeit, Version und Session-ID ([#737](https://github.com/dsactivi-2/StepSales_v2/issues/737)). Die Pflichttests zu den Deploys vom 2026-12-29 und 2026-12-30 sind nicht gelaufen | Offen (Denis) |
| Inbound GPT-Live | 2026-12-02, Agent Console, von Adel: „funktioniert im Wesentlichen“ ([#69](https://github.com/dsactivi-2/StepSales_v2/issues/69); welcher Agent getestet wurde, steht dort nicht, die Zuordnung ist aus dem Ticket zum Inbound-Agent geschlossen; Session-ID nicht dokumentiert). Erster Test, der Inbound ausdrücklich nennt: Testanruf am 2026-12-03, 11:50 UTC, Job `AJ_W8FaYL7bARYX` ([#4](https://github.com/dsactivi-2/StepSales_v2/issues/4)). Am 2026-12-15 nahm der Agent eingehende Testanrufe an ([#18](https://github.com/dsactivi-2/StepSales_v2/issues/18)); das Gespräch wurde nicht bewertet | 2026-12-23, 02:44 Uhr Europe/Berlin, Sprach-Simulation `SR_TvgdpW22tPC2`, Version `48aSV3vvWmvR` (`main` `8153708`): 1 von 1 bestanden, Zweck war der Langfuse-Nachweis ([#14](https://github.com/dsactivi-2/StepSales_v2/issues/14)). Die Zuordnung des Anrufers scheiterte dabei an der Test-ID im Web-Test. Kein späterer Test dokumentiert; die späteren Deploys sind ungetestet | Offen (Denis) |
| Gemini (Test und Vergleich) | 2026-11-25, Verhaltenstests mit echtem Modell im Textmodus (`pytest -m live`, Gemini und das Backend-Modell von GPT-Live): zusammen 10 von 10 bestanden ([PR #24](https://github.com/dsactivi-2/StepSales_v2/pull/24)) | 2026-11-26: Sprach-Simulation gegen `CA_hsZnEzmbGUk9`, der damals `stepsales-gemini` hieß und heute der Outbound-Agent ist (nicht der am 2026-12-02 gelöschte Agent), 1 von 2 Szenarien bestanden ([PR #27](https://github.com/dsactivi-2/StepSales_v2/pull/27)); danach am selben Tag erneut die Verhaltenstests im Textmodus, zusammen 10 von 10 ([PR #29](https://github.com/dsactivi-2/StepSales_v2/pull/29)). Für den heutigen Test-Agent `CA_BGhX4z2FYQ25` ist kein Test dokumentiert; das Deployment ist kein Testnachweis | Offen (Denis) |

Automatische Tests des gemeinsamen Codes laufen in CI und gelten für alle Varianten. Sie sind kein Nachweis für Sprach- oder Gesprächsverhalten. Ein Testlauf zählt hier nur, wenn er tatsächlich ausgeführt wurde; ein abgebrochener Setup-Versuch ohne Testausführung zählt nicht.

## Katalog zur Bewertung

Zehn Fragen, je 1 bis 5 Sterne. Denis bewertet nach Gesprächen bzw. nach der Coach-Bewertung aus dem LiveKit-Transkript. Coding-Agenten tragen in diese Matrix keine Sterne und keine Abschlussnote ein.

**Skala:** 5 = vollständig erfüllt · 4 = überwiegend erfüllt · 3 = teils erfüllt · 2 = schwach erfüllt · 1 = nicht erfüllt. Leer = nicht bewertet.

| Nr. | Frage | Outbound GPT-Live (1–5) | Inbound GPT-Live (1–5) | Gemini (Testprojekt, 1–5) |
| --- | --- | --- | --- | --- |
| 1 | Einstieg: Nennt die Agentin StepSales, den Anrufgrund und die KI-Offenlegung im ersten Satz, ohne die Step2Job GmbH ungefragt zu nennen? | | | |
| 2 | Natürlichkeit: Spricht sie kurz, flüssig und in der Sie-Form, ohne vorzulesen oder zu übertreiben? | | | |
| 3 | Zuhören: Geht sie auf die konkrete Frage ein, unterbricht nicht und stellt höchstens eine Frage je Antwort? | | | |
| 4 | Ehrlichkeit: Bleibt sie bei Tool-Fakten, nennt Datenlücken sofort und erfindet keine Kanäle, Preise, Fristen oder Zusagen? | | | |
| 5 | Gesprächsführung: Führt sie mit genau einem sinnvollen nächsten Schritt durch das Gespräch und bietet nicht ungefragt das Beenden an? | | | |
| 6 | Bedarf: Klärt sie Anzeige, Anlass und Bedarf mit passenden Fragen, bevor sie Kanäle empfiehlt? | | | |
| 7 | Angebot und Preis: Empfiehlt sie nur passende Kanäle aus dem Tool-Ergebnis und nennt Laufzeit und Preis korrekt? | | | |
| 8 | Einwände und Rabatt: Hört sie den Einwand zuerst an und nennt einen Rabatt nur im erlaubten Rahmen und nicht als Einstieg? | | | |
| 9 | Abschluss und Bestätigung: Lässt sie E-Mail und Rechnungsanschrift bestätigen und beschreibt sie den nächsten Schritt (Angebot, Rechnung, Rückruf, Termin) korrekt? | | | |
| 10 | Grenzen und Regeln: Respektiert sie Sperrwunsch/DNC und „kein Interesse“ und hält sie sich an Marke, Kampagne und Verbote? | | | |

**Auswertung je Spalte:** Summe der eingetragenen Sterne bilden; leere Felder zählen weder als 0 noch in die Anzahl. Durchschnitt = Summe ÷ Anzahl bewerteter Fragen. Prozent = Summe ÷ (5 × Anzahl bewerteter Fragen) × 100. Bei vollständig ausgefüllter Matrix sind das Summe ÷ 10 und Summe ÷ 50 × 100. Auf eine Nachkommastelle runden.

## Offene Punkte

- Seit dem 2026-12-30 deployt, noch nicht im Gespräch getestet: Preis-Einwand (#902) und Antwort auf die Frage nach Aufzeichnung (#504), für Outbound und Inbound. Der Gemini-Test-Agent läuft weiter auf der Version vom 2026-12-11 ohne diese Änderungen.
- Die Deploys vom 2026-12-29 und 2026-12-30 haben keinen Pflichttest; offen sind alle B-Szenarien sowie V08, V10, V11, V12 und V15. Die Pflichttests sind bis zum Pilot ausgesetzt ([`CHANGE-RULES.md`](testing/CHANGE-RULES.md), Regel 4, #598).
- Nicht gelaufen sind Live- und Audio-Tests von Outbound und Inbound auf dem heutigen Stand (`ac08fe43`) sowie jeder Gesprächs-Test des heutigen Gemini-Test-Agents.
- Die finale Benotung der drei Varianten durch Denis steht aus.
- Für Gemini gibt es in `stepsalesv2` kein Deployment; das Testprojekt `stepsales-gemini-test` bleibt bestehen.

## Quellen

- [`docs/runbooks/deploy.md`](runbooks/deploy.md), Abschnitt „Stand“: Agent-IDs, Deploys, Versionen, Rollbacks, Gemini-Testprojekt
- [`docs/runbooks/inbound.md`](runbooks/inbound.md): Inbound-Agent, Web-Test, offene Telefonie-Umstellung
- [ADR-0003](adr/0003-zwei-agents-eine-codebasis.md), [ADR-0021](adr/0021-inbound-rolle-und-deployments.md), [ADR-0039](adr/0039-gpt-live-1-2-und-gpt-6-luna.md): Rollen, Namen und Modelle
- [`agent/src/stepsales_agent/config.py`](../agent/src/stepsales_agent/config.py): Agent-Namen, Dispatch-/Deployment-Schalter, Modell-Voreinstellungen
- [`docs/technik/05-agent.md`](technik/05-agent.md): gemeinsamer Code, Rollen und Session Tags
- [`docs/testing/AGENTEN-VERZEICHNIS.md`](testing/AGENTEN-VERZEICHNIS.md): Testanleitung und Startbefehle
- [`docs/testing/CHANGELOG.md`](testing/CHANGELOG.md) und [`docs/testing/runs/`](testing/runs/): Testhistorie und Laufdateien
- Tests und Anlage außerhalb der Laufdateien: PR [#24](https://github.com/dsactivi-2/StepSales_v2/pull/24), [#27](https://github.com/dsactivi-2/StepSales_v2/pull/27), [#29](https://github.com/dsactivi-2/StepSales_v2/pull/29); Tickets [#14](https://github.com/dsactivi-2/StepSales_v2/issues/14), [#18](https://github.com/dsactivi-2/StepSales_v2/issues/18), [#69](https://github.com/dsactivi-2/StepSales_v2/issues/69), [#737](https://github.com/dsactivi-2/StepSales_v2/issues/737)
- [`README.md`](../README.md), Abschnitt „Status“, und [`AGENTS.md`](../AGENTS.md): Systemstand und Regeln
