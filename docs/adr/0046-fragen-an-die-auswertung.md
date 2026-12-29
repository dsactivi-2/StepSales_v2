# ADR-0046: Fragen an die Auswertung über OpenRouter, Voice Control rechnet, das Modell erklärt nur

- **Status:** Vorgeschlagen (Technik zu #841; Modell, Schlüssel und Deploy durch den Owner)
- **Datum:** 2026-12-29
- **Issue:** #841
- **Verwandt:** ergänzt [ADR-0029](0029-verwaltung-airtable-interface-und-voice-control.md); Kostenkonto nach dem Muster von [ADR-0044](0044-durable-object-sperre-fuer-n8n-workflows.md).

## Kontext

Auf der Seite „Auswertung“ sollen Fragen wie „Wie lief der ausgehende Agent im November?“ möglich sein. Der Owner hat am 2026-12-29 entschieden: OpenRouter, höchstens 10 US-Dollar im Kalendermonat, danach ist die Funktion aus; an das Modell gehen nur Zahlen, keine Personendaten. Ein Sprachmodell erfindet Zahlen, und eine frei getippte Frage kann Namen, Nummern oder Anweisungen enthalten.

## Entscheidung (Vorschlag)

1. **Die Frage geht nie an das Modell.** Der Server bildet sie mit festen Wörtern (Deutsch, Englisch, Bosnisch) auf Monat, Richtung, Agent, Kampagne und Kennzahl ab. Die Karte zeigt, was verstanden wurde. Passt nichts, ist der Zeitraum kein einzelner Monat oder ist ein genannter Agent oder eine Kampagne unbekannt, gibt es einen Hinweis statt einer Antwort.
2. **Keine zweite Berechnung.** Alle Zahlen kommen aus `buildEvaluation()`. Neu ist nur ein Filter nach Richtung, Agent und Kampagne, den auch die Anrufliste hinter der Zahl (#837) kennt.
3. **Das Modell bekommt nur** feste Bezeichner, Zahlen, die Sprache und ob Richtung, Agent oder Kampagne gewählt ist. Keine Namen, keine Kennungen, keine Werkzeuge.
4. **Zahlen setzt der Server ein.** Das Modell schreibt Platzhalter. Ziffern, römische Zahlen, Zahlwörter der drei Sprachen (feste Liste), nicht lateinische Buchstaben, Prozent, Währungen, Monatsnamen und unbekannte Platzhalter führen dazu, dass der ganze Text verworfen wird; die Zahlen des Servers bleiben stehen. Jede Zahl ist ein Knopf in ihre Anrufliste.
5. **Ohne Daten** sagt die Antwort das, ohne Modellaufruf.
6. **Kostenkonto im Durable Object** `ASK_BUDGET` (Klasse `AskBudget`, eine Instanz): vor dem Aufruf wird der höchstmögliche Preis gebucht, danach auf `usage.cost` berichtigt. Ohne gemeldeten Preis bleibt der Höchstpreis stehen. Monat in UTC wie die Obergrenze des Schlüssels bei OpenRouter. Dazu höchstens 10 Anfragen je Minute, 300 Zeichen je Frage, 400 Token je Antwort, 20 Sekunden, kein zweiter Versuch. KV scheidet aus, weil es nicht stark konsistent ist.
7. **Modell `mistralai/mistral-small-2603`** (Mistral Small 4), Variable `OPENROUTER_MODEL`. Vorschlag; der Owner bestätigt ihn mit dem PR.
8. **Fail-closed:** Ohne Schlüssel, Modell oder Bindung 503 `not_configured`, die Karte sagt es, die übrige Seite bleibt gleich.

## Belege zum Anbieter (gelesen am 2026-12-29)

| Aussage | Fundstelle |
| --- | --- |
| 0,15 $ je 1 Mio. Eingabe-, 0,60 $ je 1 Mio. Ausgabe-Token; Anbieter Mistral, Standard-Endpunkt ohne Training und ohne Speicherung der Prompts | <https://openrouter.ai/mistralai/mistral-small-2603> |
| `only`, `allow_fallbacks`, `data_collection: "deny"`, `zdr: true`, `max_price` (Dollar je 1 Mio. Token; passt kein Angebot, wird die Anfrage abgelehnt) | <https://openrouter.ai/docs/guides/routing/provider-selection> |
| `zdr` beschränkt auf Endpunkte ohne Datenspeicherung; flüchtiges Zwischenspeichern im Arbeitsspeicher ist erlaubt; „Safety Retention“-Endpunkte bleiben möglich, solange das Konto nicht auf „ZDR only“ steht | <https://openrouter.ai/docs/guides/features/zdr> |
| `usage.cost` = dem Konto berechneter Betrag | <https://openrouter.ai/docs/cookbook/administration/usage-accounting> |
| Schlüssel mit eigener Obergrenze und monatlichem Zurücksetzen um Mitternacht UTC | <https://openrouter.ai/docs/guides/overview/auth/management-api-keys> |

Nach diesem Preis bucht eine Frage vorab unter 0,1 Cent; das Budget reicht für mehr als 10.000 Fragen.

## Konsequenzen

- `wrangler.jsonc` bekommt Bindung, Variable und die Migration `v1-ask-budget`, die der nächste Deploy anlegt. Danach ist ein `wrangler rollback` auf Versionen davor nicht mehr möglich.
- **Neuer Empfänger:** Monatssummen (Anrufe, Zahlungen, Umsatz) gehen an OpenRouter und Mistral. OpenRouter leitet nicht nachweislich nur innerhalb der EU weiter; das EU-Routing setzt laut Anbieter einen Business- oder Enterprise-Vertrag voraus. **Offen (Owner):** ob das für diese Summen genügt.
- **Restrisiko Text:** Die Prüfung erkennt falsche Zahlen, aber nicht jede falsche Aussage („gestiegen“ statt „gesunken“) keine Umschreibung ohne Zahlwort („ein Anruf“, „no calls“) und kein zerteiltes oder falsch geschriebenes Zahlwort („zw ei“). Die Zahlen neben dem Text stimmen immer.
- **Restrisiko Kosten:** Die Grenze zählt den Verbrauch, nicht die Gebühr von OpenRouter beim Kauf von Guthaben. Dass ein Token nie kürzer als ein Byte ist, ist eine Annahme; der Aufschlag von 500 Token und die Obergrenze am Schlüssel sichern sie ab.
- Ein anderes Modell braucht auch Preis und Anbieter in `src/evaluation-ask.ts`; sonst lehnt OpenRouter ab, und es erscheinen nur die Zahlen.
- **Nicht geprüft:** ein echter Aufruf bei OpenRouter; die Qualität der Texte.

## Verworfen

- **Frage an das Modell geben und Personendaten vorher herausfiltern:** Ein Filter übersieht Namen.
- **Modell mit Werkzeugen oder eigenem Airtable-Zugriff:** Eine Anweisung in Daten oder Frage könnte etwas auslösen, und Zahlen wären nicht mehr prüfbar.
