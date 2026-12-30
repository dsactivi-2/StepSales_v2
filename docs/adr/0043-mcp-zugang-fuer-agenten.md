# ADR-0043: MCP-Zugang für Agenten in Voice Control, nur lesend

- **Status:** Akzeptiert (Denis, Fragenboard 2026-12-29); Zugang nur für OpenCode und Claude, ohne Kampagnennamen und Beträge; Stufe „Lesen (Start)“ umgesetzt, Steuern jetzt nur beschrieben und erst nach dem Pilot zu bauen; Einrichtung und Deploy brauchen eine eigene Freigabe
- **Datum:** 2026-12-29
- **Issue:** #835, Stufe „Lesen (Start)“; spätere Steuerstufe in diesem ADR beschrieben, nicht gebaut
- **Verwandt:** nutzt die Service-Tokens wie der Live-Status (#794); ergänzt [ADR-0019](0019-monitoring-dashboard-und-alerts.md) und [ADR-0029](0029-verwaltung-airtable-interface-und-voice-control.md), ändert dort nichts. Zugang ohne Cloudflare Access: vorgeschlagen im Nachtrag zu [ADR-0045](0045-eigener-login-mit-workos.md) (#847).

## Kontext

Agenten (zum Beispiel ein Backup-Agent) sollen Status, offene Fehler, Kennzahlen und Kampagnen lesen, ohne Airtable-Schlüssel und ohne Personendaten. Jeder Agent braucht eine eigene Kennung, muss einzeln sperrbar sein und im Protokoll stehen. Die Rollen aus #830 gibt es noch nicht.

Geprüft am 2026-12-29: Die aktuelle MCP-Fassung ist [2026-07-28](https://modelcontextprotocol.io/specification/2026-07-28). Sie ist zustandslos: kein `initialize`, keine Sitzung, eine JSON-RPC-Nachricht je `POST`. Fassung und Methode stehen in jeder Anfrage (`_meta` und Header). Ein Server muss `server/discover` anbieten, den `Origin` prüfen, Anfragen begrenzen und unbekannte Fassungen mit den unterstützten beantworten.

## Entscheidung (Vorschlag)

1. **Kleine eigene Umsetzung statt SDK.** `dashboard/src/mcp.ts` beantwortet unter `/mcp` nur `server/discover`, `tools/list` und `tools/call`. Das offizielle Paket `@modelcontextprotocol/server` 2.6.0 brächte `zod` und `@opentelemetry/api` mit (entpackt rund 8,6 MB) für Sitzungen, Streams und Schemata, die vier Werkzeuge ohne Parameter nicht brauchen. Keine neue Abhängigkeit.
2. **Nur die Fassung 2026-07-28.** Ältere Clients bekommen auf `initialize` einen Fehler, der die verlangte Fassung nennt. Beide Fassungen zu bedienen ist erlaubt, wäre aber zusätzlicher Code ohne belegten Bedarf.
3. **Genau vier Werkzeuge ohne Parameter:** `status`, `open_errors`, `metrics`, `campaigns`. Sie rufen `buildSummary` und die Seite „Kampagnen“ auf, es gibt keine zweite Berechnung. Ein schreibendes Werkzeug gibt es nicht, auch nicht vorbereitet.
4. **Anmeldung über Cloudflare Access**, ein Service-Token je Agent. `AGENT_CLIENT_IDS` ordnet jeder Client-ID einen Namen zu (`name=client-id,…`). Fehlt die Liste oder ist ein Eintrag falsch oder doppelt, ist `/mcp` für alle zu (503). Sperren heißt: Eintrag entfernen. Agent-Tokens gelten nur auf `/mcp`; Personen und das Token des Live-Status gelten dort nicht.
5. **Feste Feldliste.** Jede Antwort nennt nur ausgewählte Felder. Freitext (Firma, Personen, Kampagnenname, Kampagnen-ID, Workflow, Kurztext, Meldung) fehlt, Auswahlwerte außerhalb der bekannten Liste zählen als `other`, Zeiten und Kennungen müssen ihrem Format entsprechen. Geldbeträge fehlen.
6. **Protokoll in den Workers-Logs** (`mcp_access` mit Agent, Methode, Werkzeug), geschrieben vor dem Lesen, wie `transcript_read`. Ein Eintrag im `Fehler-Log` kostete je Zugriff eine Airtable-Anfrage und bräuchte den Schreib-Token; KV hat keine Anhänge-Funktion und verlöre gleichzeitige Einträge.
7. **Grenzen:** 16 KB je Anfrage, 60 Anfragen je Agent und Minute (Cloudflare-Bindung `MCP_LIMIT`; fehlt sie, 503), 50 Fehler, 100 Kampagnen. Der Stand gilt 15 Minuten ab der Zeit der Daten, für alle Werkzeuge gemeinsam, damit ein Agent im Dauertakt das Airtable-Kontingent nicht verbraucht. Zeitabhängige Zustände in `status` und `metrics` werden für die Zeit der Daten berechnet, nicht für die der Anfrage.

## Verworfene Alternativen

- **Offizielles SDK:** siehe Punkt 1. Wird es doch nötig (Streams, Parameter, ältere Clients), ersetzt es nur `mcp.ts`.
- **Eigene Schlüssel je Agent im Worker:** zweites Anmeldeverfahren neben Access, mit eigener Ausgabe und Rotation.
- **Auf #830 warten:** für die Lesestufe nicht nötig; Rollen können die Namensliste später ersetzen.

## Konsequenzen

- Neu in `wrangler.jsonc`: `ratelimits` (`MCP_LIMIT`). Neues optionales Secret: `AGENT_CLIENT_IDS`. Ohne das Secret bleibt `/mcp` zu, alles andere läuft wie bisher.
- Das offizielle TypeScript-SDK spricht die neue Fassung nur mit `versionNegotiation` (`auto` oder fest); mit der Voreinstellung verbindet es sich nicht.
- Workers-Logs bleiben höchstens 7 Tage. Ein längeres Protokoll braucht einen anderen Speicher.
- Die Protokollzeile nennt nie eine Client-ID. Cloudflare selbst schreibt zu jedem Aufruf die Header mit und schwärzt nach eigener Doku nur Namen wie `secret` oder `jwt`; ob die Client-ID (kein Geheimnis) dort steht, ist nicht geprüft.
- Der Begrenzer zählt je Cloudflare-Standort und ungefähr, der Zwischenspeicher gilt je Worker-Instanz.
- Agenten erkennen eine Kampagne nur an der Record-ID. Die Kampagnen-ID vergibt ein Mensch; ob sie einen Firmen- oder Personennamen enthält, kann der Worker nicht erkennen, deshalb fehlt sie.

## Spätere Stufe: Steuern (beschrieben, nicht gebaut)

Denis hat am 2026-12-29 entschieden: Die Steuerstufe wird jetzt beschrieben und erst nach dem Pilot gebaut. Dieser Abschnitt hält den Umfang fest; dazu gibt es keinen Code und keine Werkzeuge. Die Technik ist ein Vorschlag und braucht vor jeder Umsetzung ein eigenes „bestätige“ und eine Ergänzung dieses ADR. Grundlage ist die Stufentabelle aus #835:

| Stufe | Agent darf |
| --- | --- |
| Lesen (Start) | Status, offene Fehler, Kennzahlen, Kampagnen. Umgesetzt, die vier Werkzeuge oben. |
| Später | Fehler kommentieren, Vorschläge anlegen, Wählen **aus**schalten. |
| Nur mit Ja eines Menschen | Wählen einschalten, Zahlung, Kampagne aktivieren, Workflows und Agenten schalten. |
| Nie | Schlüssel lesen, Daten löschen, eigene Rechte ändern. |

### Regeln für alle Steueraktionen

- **Ein Weg, nicht zwei:** Der MCP-Server bleibt im Cloudflare Worker. Schreibende Werkzeuge rufen dieselben Funktionen und Prüfungen auf wie Voice Control; es gibt keinen zweiten Weg an den Sperren vorbei (DNC, `blocked`, Kampagnenstatus, Anrufzeiten, fehlender Schreib-Token, `dial_enabled` und so weiter).
- **Erst protokollieren, dann ändern:** Wie bei Menschen (ADR-0029, Entscheidung 8) steht jede Änderung zuerst im Protokoll, mit Agentenkennung. Scheitert der Eintrag, wird nichts geändert. Einzige Ausnahme: Wählen **aus**schalten wirkt sofort und schreibt zuerst den Wert.
- **Sperren (DNC) gehen immer vor:** Der Worker prüft Sperren frisch und fail-closed wie bei der Freigabe von Leads; keine Aktion hebt DNC, `blocked` oder eine Firmensperre auf. Was nicht eindeutig geprüft werden kann, wird nicht geschrieben.
- **Nur mit Ja eines Menschen:** Ein Agent kann diese Aktionen nur als Auftrag einbringen; ausgeführt werden sie erst nach ausdrücklicher Bestätigung durch einen Menschen. Ohne Ja, nach Ablauf oder bei Ablehnung passiert nichts.
- **Nie:** Ein Agent liest keine Schlüssel oder Tokens, löscht keine Daten und ändert keine eigenen Rechte oder die Liste der zugelassenen Agenten. Zugang und Sperren bleiben bei einem Menschen; gesperrt wird ein Agent, indem sein Eintrag aus `AGENT_CLIENT_IDS` entfernt wird (Entscheidung 4 oben). Ohne Cloudflare Access gälte dasselbe für `AGENT_KEYS` (Vorschlag im Nachtrag zu [ADR-0045](0045-eigener-login-mit-workos.md)).
- **Keine Personendaten:** Für schreibende Werkzeuge gilt dieselbe feste Feldliste. Telefonnummern, Namen, Transkripte und Texte mit Personendaten erscheinen nicht in Antworten oder Protokoll. Ein gesperrter Agent wird abgewiesen; jeder Zugriff steht mit Agentenkennung im Protokoll, nie die Client-ID.
- **Grenzen bleiben:** Größe je Anfrage, Begrenzer und kurzer Zwischenspeicher gelten weiter. Schreibende Werkzeuge verwerfen den gemerkten Stand wie jede Änderung in Voice Control.

### Fragen an Denis (offen)

- Welche Agenten bekommen welche Stufe und welche eigenen Service-Tokens?
- Was gehört zu „Später“ außer den drei genannten Aktionen? Insbesondere: Sind Pausieren einer Kampagne, Leitungen, Scraping, Hormon-Modul, Leads in Prüfung und die Pflege von Kampagnen und Leads in Voice Control für Agenten „später“ oder „nur mit Ja eines Menschen“?
- Wie wird das „Ja eines Menschen“ gegeben und festgehalten? Reicht eine Bestätigung in Voice Control, wer darf bestätigen, gilt sie für einen einzelnen Aufruf oder einen Auftrag, wie lange, und was erfährt der Agent über Ablehnung oder Ablauf?
- Wie sehen „Fehler kommentieren“ und „Vorschläge anlegen“ aus: Wo landen sie (Fehler-Log, neue Tabelle, KV), welche Felder haben sie, welche Freitextgrenze gilt (Personendaten, Länge, Sichtbarkeit), und lösen sie Alerts oder Telegram aus?
- Was heißt „Kampagne aktivieren“: nur eine pausierte Kampagne fortsetzen oder auch das erste Aktivieren? Voice Control schaltet heute nur zwischen `Aktiv` und `Pausiert`; aus `Entwurf` oder `Test` wird eine Kampagne nur in Airtable aktiviert. Für das erste Aktivieren bräuchte es eine neue Funktion mit denselben Prüfungen.
- Was heißt „Zahlung“ genau: welche Aktion in Stripe oder Airtable, und darf ein Agent sie nur vorbereiten oder mit Ja auslösen? Das ist eine Geschäftsregel und braucht Denis.
- Was heißt „Workflows und Agenten schalten“: n8n-Workflows aktivieren und deaktivieren, LiveKit-Agents deployen, zurücksetzen oder pausieren, oder auch vorhandene Schalter? Welche Aktionen sind „später“, welche brauchen ein Ja?
- Wer darf das Ja zum Einschalten des Wählbetriebs geben, und gelten die Prüfungen beim Einschalten (Fehler-Stopp, Fehler-Log) genauso wie für Menschen?
- Wie lange soll das Protokoll der Agentenzugriffe bleiben? Die Workers-Logs halten höchstens 7 Tage; ein Eintrag im Fehler-Log kostete je Zugriff eine Airtable-Anfrage und braucht den Schreib-Token.
- Welche Grenzen gelten für schreibende Werkzeuge (eigener Begrenzer je Agent, Tagesgrenze, Größe)?

## Offen (Owner)

- **Entschieden (Denis, 2026-12-29):** Zugang für OpenCode und Claude, ohne Namen und Beträge. Schreiben wird jetzt nur beschrieben und nach dem Pilot gebaut; Umfang und Fragen stehen im Abschnitt „Spätere Stufe: Steuern“.
- Wann `/mcp` live geht.
- Ob Kampagnen-IDs oder Workflow-Namen gezeigt werden dürfen.
- Ob das Protokoll länger als 7 Tage bleiben muss.
- Ob 15 Minuten und 60 Anfragen je Minute passen.
