# Vertrag: Webhook bei Störungen (#836)

Voice Control schickt bei einer Störung einen signierten Auftrag an den Ingenieur-Agenten (#844). Quelle: [`dashboard/src/webhooks.ts`](../../dashboard/src/webhooks.ts), eingebunden in den Wächterlauf alle 5 Minuten ([`dashboard/src/watch.ts`](../../dashboard/src/watch.ts)). Der Empfänger ist gebaut, aber nicht deployt ([`dashboard/src/engineer-receiver.ts`](../../dashboard/src/engineer-receiver.ts), #844); diese Datei ist die verbindliche Schnittstelle. Die Referenzprüfung steht als `verifyWebhookSignature` in `dashboard/src/webhooks.ts`.

## Wann ein Auftrag entsteht

Der Wächter prüft alle 5 Minuten. Ein **Auftrag** (`kind: "fault"`) entsteht je aktiver Störung genau einmal, auch wenn sie über mehrere Läufe anhält:

- Ausfall eines Dienstes: n8n, LiveKit, Stripe oder Apify (Zustand nicht `ok` und nicht `not_configured`). Wie bei Telegram zählt er erst nach zwei fehlgeschlagenen Läufen in Folge als bestätigt; `time` ist der Beginn (`since`), nicht der Lauf der Bestätigung;
- Alarm-Workflow steht: nicht aktiv oder letzter Erfolg älter als 25 Minuten (ebenfalls nach zwei Läufen bestätigt);
- abgestürzter Workflow: n8n meldet für einen StepSales-Workflow eine fehlgeschlagene Ausführung (`lastFailed`, keine Läufe von Hand) oder die letzte Ausführung steht noch als `error`/`crashed` – auch älter als 24 Stunden, bis wieder ein erfolgreicher Lauf folgt;
- offener Eintrag im `Fehler-Log` der Stufe `error` oder `critical` (nicht `Erledigt`; gelesen werden nur `Stufe`, `Zeit`, `Quelle` und `Workflow`; der Workflow steht nicht im Auftrag).

Verschwindet die Störung (Dienst wieder `ok`, Workflow ohne Absturz, Fehler-Eintrag erledigt oder weg), entsteht genau eine **Entwarnung** (`kind: "recovery"`) mit derselben Kennung des Bereichs. Ist das `Fehler-Log` in einem Lauf nicht lesbar oder die Abfrage abgeschnitten (über 2 Seiten), bleiben bestehende Fehler-Aufträge aktiv. Ist n8n nicht lesbar oder die Ausführungsliste unvollständig (`errorsPartial`), bleiben aktive Absturz- und Alarm-Workflow-Aufträge aktiv; es gibt dann keine falsche Entwarnung.

## Auftrag (JSON-Körper)

```json
{
  "id": "wh-1qfy6hx-mx8tbgg0-f",
  "kind": "fault",
  "level": "critical",
  "system": "n8n",
  "time": "2026-12-04T10:00:00.000Z",
  "link": "https://vc.activi.io/#alerts?entry=w-1abc-xyz"
}
```

| Feld | Bedeutung |
| --- | --- |
| `id` | Kennung des Auftrags; bei Wiederholung dieselbe. Entwarnung endet auf `-r`, Störung auf `-f`. Empfänger soll nach `id` entdoppeln |
| `kind` | `fault` oder `recovery` |
| `level` | `critical` (Dienstausfall, Alarm-Workflow), `error` (Absturz, Fehler-Eintrag `error`), `critical` (Fehler-Eintrag `critical`), `info` (Entwarnung) |
| `system` | Bereich, zum Beispiel `n8n`, `LiveKit`, `Stripe`, `Apify`, `Alarm-Workflow`, `Workflow: <Name>`, `Fehler-Log (<Quelle>)` |
| `time` | Zeitpunkt des Auslösers (ISO 8601), bei Entwarnung der Laufzeitpunkt |
| `link` | Dashboard-Eintrag, n8n-Ausführung oder Airtable-Fehler-Log-Zeile |

**Nicht im Auftrag:** Fehlertext, Kurztext, Meldung, Ausführungsdaten, Gesprächsinhalt, Namen, E-Mail-Adressen, Telefonnummern, Tokens oder Secrets. Der Empfänger holt Details bei Bedarf über die MCP-Schnittstelle (#835).

## Kopfzeilen und Signatur

```
Content-Type: application/json
X-StepSales-Signature: t=<Sekunden seit 1970>,v1=<Hex>
```

- Signatur: HMAC-SHA256 mit dem gemeinsamen Secret `ENGINEER_WEBHOOK_SECRET` über den Rohtext **`<t>.<JSON-Körper>`**, ausgegeben als Hex (64 Zeichen). Der Empfänger prüft über den empfangenen Rohtext, nie über neu serialisiertes JSON.
- `t` sind ganze Unix-Sekunden. Der Empfänger weist Signaturen ab, deren `t` mehr als **300 Sekunden** von seiner Uhr abweicht (in beide Richtungen), außerdem fehlende, unvollständige (`t` oder `v1` fehlt, `v1` nicht 64 Hex-Zeichen) und falsche Signaturen.
- Wie beim Stripe-Webhook gilt: genau ein `t`, mindestens ein `v1`; ein passendes `v1` genügt. Vergleich in fester Laufzeit. Andere Einträge werden ignoriert.
- Empfohlene Antwort bei ungültiger Signatur: `401` oder `400`, ohne den Auftrag zu verarbeiten oder zu speichern. Antwortet der Empfänger mit `2xx`, gilt der Auftrag als zugestellt; jeder andere Status oder Netzfehler ist ein Fehlversuch.

Referenz: `verifyWebhookSignature(secret, rawBody, header, nowSec)` in `dashboard/src/webhooks.ts` liefert `{ ok: true }` oder `{ ok: false, code: 'missing' | 'malformed' | 'expired' | 'invalid' }` und wird in `dashboard/test/webhooks.test.ts` geprüft.

## Wiederholung, Obergrenze und Meldung

- **Wiederholung:** Jeder Auftrag wird sofort versucht und bei Fehler in den folgenden Wächterläufen (alle 5 Minuten) erneut, höchstens **3 Versuche** insgesamt (erster Versuch + zwei Wiederholungen). Jeder Versuch trägt eine frische Signatur mit dem Zeitpunkt des Sendens, aber dieselbe `id` und denselben Inhalt. Weiterleitungen folgen nicht (`redirect: "manual"`, 3xx zählt als Fehler; `"error"` lehnt die Workers-Laufzeit vor `compatibility_date` 2026-12-22 ohne eigenes Flag ab, [Cloudflare](https://developers.cloudflare.com/workers/configuration/compatibility-flags/#reject-redirects-in-fetch), geprüft 2026-12-29), damit die Signatur nie an einen anderen Host geht; nur `2xx` gilt als zugestellt.
- **Nach 3 Fehlversuchen** wird der Auftrag verworfen und **einmal per Telegram** gemeldet (`⚠️ Webhook-Auftrag nicht zugestellt: <system> (<id>)` mit Link). Klappt Telegram nicht, versucht es der nächste Lauf erneut; höchstens 20 solche Hinweise werden behalten (älteste fallen weg).
- **Obergrenze je Stunde:** höchstens **10 Zustellversuche** je Kalenderstunde in UTC, Wiederholungen zählen mit. Darüber hinaus wartende Aufträge bleiben bis zur nächsten Stunde offen; neue Störungen bleiben aktiv, ohne einen zweiten Auftrag zu erzeugen.
- **Zustand:** KV `WATCH_STATE`, Schlüssel `engineer_webhooks` (`active`, `pending`, `hour`, `attemptsThisHour`, `notices`). Maximal 100 offene Aufträge. Ist die Warteschlange voll, wird eine neue Störung nicht als aktiv markiert und eine Entwarnung nicht als erledigt entfernt; beide werden im nächsten Lauf erneut eingereiht, nie still verworfen. `active` enthält auch Zeit und Workflow der Störung, nur für das Auftragsbuch (#844), nie im Auftrag. Taucht eine Störung mit derselben Kennung wieder auf, ist ihr Auftrag wieder buchbar; eine frühere Buchung oder Diagnose bleibt. Gleichzeitige Läufe innerhalb eines Worker-Isolates laufen nacheinander, damit kein Auftrag doppelt gesendet und kein Zustand überschrieben wird.
- **Ohne Konfiguration** (`ENGINEER_WEBHOOK_URL` und `ENGINEER_WEBHOOK_SECRET` leer) ist die Zustellung aus; es werden weder KV noch Airtable für Webhooks gelesen. Fehlt nur eines, ist das Secret kürzer als 16 Zeichen oder ist die Adresse nicht `https://` (ohne Zugangsdaten in der Adresse), wird nichts gesendet und ein Fehlercode (`config`, `config_url`) geloggt.
- **Airtable:** Ist der Webhook konfiguriert, liest der Wächterlauf zusätzlich offene `error`/`critical`-Einträge im `Fehler-Log` (höchstens 2 Seiten à 100, Felder `Stufe`, `Zeit`, `Quelle`, `Workflow`). Eine abgeschnittene Abfrage gilt als nicht lesbar. Secrets, Adresse und Antwortinhalt des Empfängers stehen nie im Log.

## Rückweg der Diagnose (#844)

`POST https://vc.activi.io/api/engineer` ([ADR-0048](../adr/0048-ingenieur-agent-opencode.md), Quelle [`dashboard/src/engineer.ts`](../../dashboard/src/engineer.ts)). Aufrufer ist nur das Skript [`dashboard/scripts/engineer-run.mjs`](../../dashboard/scripts/engineer-run.mjs), nie das Modell. Nötig sind das Access-Service-Token des Agenten `opencode` und dieselbe Signaturform wie oben, aber mit dem eigenen Secret `ENGINEER_DIAGNOSIS_SECRET`.

| Körper | Antwort |
| --- | --- |
| `{"op":"claim","id":"wh-…-f"}` | 200 mit `order` (`kind`, `level`, `system`, `time`); 409 `already_claimed`, `closed`, `duplicate`, `limit`; 404 `unknown_order` |
| `{"op":"diagnosis","id":"wh-…-f","text":"…","run":"<Lauf>"}` (`run` nur mit Vorschlag) | 200; 409 `not_claimed`, `already_answered`, `expired`; 422 `bad_text`, `bad_length`, `link`, `email`, `number`, `key` |

Sonst: 400 (Form, unbekanntes Feld), 401 (Signatur), 403 (anderer Agent oder Person), 413 (über 12.000 Zeichen), 503 `not_configured`.

## Einrichtung (Owner)

```bash
npx wrangler secret put ENGINEER_WEBHOOK_URL
npx wrangler secret put ENGINEER_WEBHOOK_SECRET
```

Derselbe Secret-Wert steht beim Empfänger. Zum Abschalten beide Secrets löschen; offene Aufträge und der Zustand bleiben liegen.
