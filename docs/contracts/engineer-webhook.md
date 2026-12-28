# Vertrag: Webhook bei Störungen (#836)

Voice Control schickt bei einer Störung einen signierten Auftrag an den Ingenieur-Agenten (#844). Quelle: [`dashboard/src/webhooks.ts`](../../dashboard/src/webhooks.ts), eingebunden in den Wächterlauf alle 5 Minuten ([`dashboard/src/watch.ts`](../../dashboard/src/watch.ts)). Der Empfänger ist noch nicht gebaut (#844 ist blockiert); diese Datei ist die verbindliche Schnittstelle. Die Referenzprüfung steht als `verifyWebhookSignature` in `dashboard/src/webhooks.ts`.

## Wann ein Auftrag entsteht

Der Wächter prüft alle 5 Minuten. Ein **Auftrag** (`kind: "fault"`) entsteht je aktiver Störung genau einmal, auch wenn sie über mehrere Läufe anhält:

- Ausfall eines Dienstes: n8n, LiveKit, Stripe oder Apify (Zustand nicht `ok` und nicht `not_configured`);
- Alarm-Workflow steht: nicht aktiv oder letzter Erfolg älter als 25 Minuten;
- abgestürzter Workflow: n8n meldet für einen StepSales-Workflow eine fehlgeschlagene Ausführung (`lastFailed`, keine Läufe von Hand);
- offener Eintrag im `Fehler-Log` der Stufe `error` oder `critical` (nicht `Erledigt`; gelesen werden nur `Stufe`, `Zeit`, `Quelle`).

Verschwindet die Störung (Dienst wieder `ok`, Workflow ohne Absturz, Fehler-Eintrag erledigt oder weg), entsteht genau eine **Entwarnung** (`kind: "recovery"`) mit derselben Kennung des Bereichs. Ist das `Fehler-Log` in einem Lauf nicht lesbar, bleiben bestehende Fehler-Aufträge aktiv; es gibt dann keine falsche Entwarnung.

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

- **Wiederholung:** Jeder Auftrag wird sofort versucht und bei Fehler in den folgenden Wächterläufen (alle 5 Minuten) erneut, höchstens **3 Versuche** insgesamt (erster Versuch + zwei Wiederholungen). Jeder Versuch trägt eine frische Signatur mit aktuellem `t`, aber dieselbe `id` und denselben Inhalt.
- **Nach 3 Fehlversuchen** wird der Auftrag verworfen und **einmal per Telegram** gemeldet (`⚠️ Webhook-Auftrag nicht zugestellt: <system> (<id>)` mit Link). Klappt Telegram nicht, versucht es der nächste Lauf erneut.
- **Obergrenze je Stunde:** höchstens **10 Zustellversuche** je Kalenderstunde in UTC, Wiederholungen zählen mit. Darüber hinaus wartende Aufträge bleiben bis zur nächsten Stunde offen; neue Störungen bleiben aktiv, ohne einen zweiten Auftrag zu erzeugen.
- **Zustand:** KV `WATCH_STATE`, Schlüssel `engineer_webhooks` (`active`, `pending`, `hour`, `attemptsThisHour`, `notices`). Maximal 100 offene Aufträge; darüber wird ein neuer Auftrag nicht eingereiht und nur als Fehlercode geloggt.
- **Ohne Konfiguration** (`ENGINEER_WEBHOOK_URL` und `ENGINEER_WEBHOOK_SECRET` leer) ist die Zustellung aus; es werden weder KV noch Airtable für Webhooks gelesen. Fehlt nur eines, ist das Secret kürzer als 16 Zeichen oder ist die Adresse nicht `https://` (ohne Zugangsdaten in der Adresse), wird nichts gesendet und ein Fehlercode (`config`, `config_url`) geloggt.
- **Airtable:** Ist der Webhook konfiguriert, liest der Wächterlauf zusätzlich offene `error`/`critical`-Einträge im `Fehler-Log` (höchstens 2 Seiten à 100, Felder `Stufe`, `Zeit`, `Quelle`). Secrets, Adresse und Antwortinhalt des Empfängers stehen nie im Log.

## Einrichtung (Owner)

```bash
npx wrangler secret put ENGINEER_WEBHOOK_URL
npx wrangler secret put ENGINEER_WEBHOOK_SECRET
```

Derselbe Secret-Wert steht beim Empfänger. Zum Abschalten beide Secrets löschen; offene Aufträge und der Zustand bleiben liegen.
