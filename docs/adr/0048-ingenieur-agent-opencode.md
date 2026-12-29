# ADR-0048: Ingenieur-Agent OpenCode – Diagnose bei Störungen und Vorschlag als Pull Request

- **Status:** Vorgeschlagen (Technik zu #844; Einrichtung und Deploy durch den Owner)
- **Datum:** 2026-12-29

## Kontext

Der Owner hat am 2026-12-29 in #844 entschieden: OpenCode übernimmt die Diagnose, nur mit Lesezugang; es ändert live nichts und merged nicht selbst; interne Diagnosen bleiben in Voice Control. Vorhanden sind der signierte Webhook (#836, [Vertrag](../contracts/engineer-webhook.md)), der lesende MCP-Zugang (#835, [ADR-0043](0043-mcp-zugang-fuer-agenten.md)) und OpenCode in GitHub Actions (`opencode.yml`, #711).

Das Repo ist öffentlich. Protokolle, Artefakte, Zusammenfassungen, Tickets und PR-Texte kann jeder mit GitHub-Konto lesen. Fehlerdaten aus Live-Systemen dürfen dort nicht erscheinen und können außerdem fremde Anweisungen enthalten.

Geprüft am 2026-12-29:

| Tatsache | Fundstelle |
| --- | --- |
| Workflow starten: `POST …/actions/workflows/{id}/dispatches` mit `ref` und `inputs`; fine-grained Token braucht „Actions: write“ | [GitHub, Workflows](https://docs.github.com/en/rest/actions/workflows), [Rechte](https://docs.github.com/en/rest/authentication/permissions-required-for-fine-grained-personal-access-tokens) |
| Protokolle eines öffentlichen Repos sieht jeder angemeldete GitHub-Nutzer | [GitHub, Workflow run logs](https://docs.github.com/en/actions/how-tos/monitor-workflows/use-workflow-run-logs) |
| Die aktuelle OpenCode-Doku nennt für entfernte MCP-Server eigene Header und `protocol` mit `2026-07-28` | [OpenCode, MCP servers](https://opencode.ai/docs/mcp-servers/) |
| Die hier festgelegte Version 1.19.6 kennt `headers`, aber keine Einstellung `protocol`; sie nutzt `@modelcontextprotocol/sdk` 1.29.0 | Quelltext [`anomalyco/opencode`, Tag `v1.19.6`](https://github.com/anomalyco/opencode/tree/v1.19.6), `packages/core/src/v1/config/mcp.ts`, `packages/opencode/package.json` |
| Ein Worker erreicht einen anderen Worker derselben Zone nur über eine Custom Domain | [Cloudflare, Custom Domains](https://developers.cloudflare.com/workers/configuration/routing/custom-domains/) |
| Durable Object mit SQLite: Schlüssel und Wert zusammen höchstens 8 MB | [Cloudflare, Limits](https://developers.cloudflare.com/durable-objects/platform/limits/) |

## Entscheidung

```text
Wächter ──signierter Webhook──▶ Empfänger ──nur Kennung──▶ GitHub-Lauf „diagnose“
   │                                                        1 buchen, lesen   (ohne Modell)
   ▼                                                        2 OpenCode        (Modell, ohne Schreibrechte)
Auftragsbuch in Voice Control ◀──signierte Diagnose──────── 3 prüfen, senden  (ohne Modell)
   │                                                        └─ geprüfter Patch ─▶ „vorschlagen“: Entwurfs-PR
   └─ Seite „Fehler und Alerts“, Telegram bei ausbleibender Antwort
```

1. **Empfänger:** ein eigener kleiner Worker (`dashboard/src/engineer-receiver.ts`, `wrangler.engineer.jsonc`) ohne Speicher. Er prüft die Signatur, ignoriert Entwarnungen und startet `ingenieur-diagnose.yml` nur mit der Auftragskennung. Der GitHub-Token liegt nur dort, nicht neben den Schlüsseln des Dashboards. Scheitert GitHub, antwortet er 502 und die vorhandene Wiederholung greift.
2. **Auftragsbuch:** Durable Object `ENGINEER_LEDGER` (`dashboard/src/engineer.ts`). Der Wächter trägt alle aktiven Störungen vor der Zustellung ein. Ein Durable Object statt KV, weil „genau einmal“ und die Tagesgrenze auch bei gleichzeitigen Läufen gelten müssen.
3. **Lesen ohne Modell:** Ein Skript bucht den Auftrag und liest über `/mcp` nur `status` und `open_errors`. OpenCode bekommt das Ergebnis als Daten. Das Modell hält damit kein Service-Token, und die Lösung hängt nicht daran, ob die festgelegte OpenCode-Version MCP 2026-07-28 spricht (dafür fand sich kein Beleg).
4. **Rückweg ohne Modell:** `POST /api/engineer` kennt nur `claim` (buchen) und `diagnosis` (anhängen). Nötig sind das Service-Token `opencode` **und** eine Signatur mit dem eigenen Secret `ENGINEER_DIAGNOSIS_SECRET`. Angenommen wird nur eine Diagnose zu einem gebuchten, unbeantworteten Auftrag, einmal, bis 24 Stunden nach der Buchung, 20 bis 2000 Zeichen, ohne Nummern, Mails, Schlüssel und Links. Alles andere wird abgelehnt, ohne zu schreiben. Eine inzwischen beendete Störung verhindert die Antwort nicht: Der Lauf ist dann bezahlt.
5. **Getrennte Jobs:** `diagnose` hat das Modell, aber nur `contents: read` und keine Shell für das Modell. `vorschlagen` hat Schreibrechte, aber kein Modell und keines der Geheimnisse; es läuft nichts aus der Änderung. `.github/**` und `.claude/**` sind für das Modell gesperrt, führen zur Ablehnung des Patches und werden beim Anwenden zusätzlich ausgeschlossen. Das Senden liegt bewusst im selben Job wie das Modell: Zwischen Jobs wandern Daten nur über öffentliche Artefakte oder Ausgaben. Die Geheimnisse stehen nur in den Schritten vor und nach dem Modell; das Skript läuft aus einer Kopie, die vor dem Modell entstand.
6. **Öffentlich wird höchstens ein geprüfter Patch**, und nur wenn OpenCode einen Codefehler meldet. Der Patch wird bei Kennungen, Zeiten der Störung (auch als bloße Uhrzeit in UTC oder Berliner Zeit), Record-IDs, Nummern, Mails oder Schlüsseln abgelehnt; dann bleibt es bei der Diagnose. Titel und Text des PR sind fest. Der PR ist ein Entwurf vom Branch `diagnose/<Lauf>`: Die bezahlten Prüf-Workflows überspringen Entwürfe, und `opencode-autofix.yml` (Branch `opencode/…`) startet dafür keine weiteren Läufe.
7. **Kosten:** höchstens **3 Modellläufe je Tag (UTC)**, gebucht vor dem Start des Modells. Ein wegen der Tagesgrenze abgelehnter Auftrag startet nicht von selbst neu; wer den GitHub-Lauf an einem anderen Tag neu startet, wird neu geprüft. Die Obergrenze des Webhooks (10 je Stunde) bleibt. Dieselbe Störung kostet höchstens einmal je 24 Stunden. Ein Absturz und seine Zeile im `Fehler-Log` (gleicher Workflow, Zeiten höchstens 60 Sekunden auseinander) gelten als eine Störung; der Wächter liest dafür zusätzlich das Feld `Workflow`, der Auftrag enthält es nicht.
8. **Keine Antwort:** Fehlt 60 Minuten nach Zustellung oder Buchung die Diagnose, meldet der Wächter das einmal per Telegram, höchstens 10 Aufträge je Lauf in einer Meldung. Abgelehnte Aufträge (Tagesgrenze, doppelt, vorbei) melden nichts.
9. **Aus ohne Einrichtung:** Ohne `ENGINEER_DIAGNOSIS_SECRET` antwortet der Rückweg 503, die Seite zeigt nichts, Webhook und Wächter laufen wie bisher. Ohne die GitHub-Secrets endet der Lauf vor dem Modell.

Die Werte 3 je Tag, 60 Minuten und 24 Stunden sind ein Vorschlag; der Owner kann sie ändern.

## Konsequenzen

- Störungen bekommen eine erste Einschätzung am Eintrag, ohne dass ein Modell Zugriff auf Live-Systeme hat.
- **Die Diagnose ist begrenzt:** Der MCP-Zugang liefert keine Fehlertexte. OpenCode sieht nur Art, Stufe, System, Zeit und den Betriebszustand und sucht im Quelltext. Ob das für brauchbare Diagnosen reicht, zeigt erst der Betrieb; Fehlertexte freizugeben wäre eine eigene Entscheidung.
- Der Vorschlag ist ungetestet, weil das Modell keine Shell hat; die Prüfungen laufen erst am PR.
- Neu sind ein Worker, ein Durable Object (Migration, nicht rücknehmbar), ein GitHub-Token und ein Service-Token. Keine neue Abhängigkeit.

**Restrisiken:**

- Öffentlich sichtbar bleibt, dass und wann ein Lauf stattfand. Die Kennung ist im Protokoll maskiert; sie enthält kein Geheimnis, aber einen Kurzwert der Störung und die Zeit.
- Muster finden nicht jede interne Angabe im Patch, zum Beispiel nicht den Namen eines Workflows oder eine 7- bis 8-stellige Nummer ohne führende 0 oder +; solche Zahlen sind im Code meist Millisekunden, und eine Ablehnung verwirft den bezahlten Lauf. Was OpenCode öffentlich schreiben könnte, kennt es nur aus Punkt 3.
- „Actions: write“ erlaubt dem GitHub-Token auch, andere Workflows zu starten. GitHub bietet dafür laut Rechteliste nichts Engeres.
- Die Angaben aus Punkt 3 gehen an OpenRouter und den Modellanbieter.
- Beim ersten Einschalten können alte offene Einträge im `Fehler-Log` die Tagesgrenze verbrauchen; vorher aufräumen.
- Der Link am Eintrag sucht den PR nur: Er entsteht nach der Diagnose. Scheitert der Job „vorschlagen“, bleibt die Suche leer (lässt sich nur der PR nicht anlegen, löscht der Job seinen Branch wieder); Voice Control erfährt das nicht.
- Ein Absturz ohne Zeile im `Fehler-Log` hat auf der Seite keinen Eintrag; seine Diagnose ist dann nicht sichtbar.

**Offen (Owner):** Domain des Empfängers, Werte aus Punkt 7 und 8, Einrichtung und Deploy ([Runbook](../runbooks/dashboard.md#ingenieur-agent-opencode-844)).

## Verworfene Alternativen

- **Empfänger im Dashboard:** Der GitHub-Token läge neben allen Schlüsseln von Voice Control.
- **Wächter startet GitHub direkt:** kein Empfänger nötig, aber derselbe Nachteil, und der Vertrag aus #836 liefe leer.
- **OpenCode verbindet sich selbst mit `/mcp`:** Das Modell hielte das Service-Token; für 1.19.6 nicht belegt.
- **Diagnose als Artefakt, Ausgabe oder Kommentar:** wäre öffentlich.
- **Modell schickt die Diagnose selbst:** bräuchte Geheimnis und Schreibzugang im Modellschritt.
- **`opencode.yml` erweitern:** schreibt den Fehlergrund absichtlich ins Protokoll und antwortet in Tickets.
