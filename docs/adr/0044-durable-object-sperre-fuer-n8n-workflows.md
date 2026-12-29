# ADR-0044: Durable Object `WORKFLOW_LOCK` verhindert doppelte Wiederholungen von n8n-Läufen

- **Status:** Akzeptiert (Denis, Fragenboard 2026-12-29); Freigabeliste bleibt im Pilot leer, „Starten“ entfällt; Deploy braucht eine eigene Freigabe
- **Datum:** 2026-12-29
- **Issue:** #842
- **Verwandt:** ergänzt [ADR-0029](0029-verwaltung-airtable-interface-und-voice-control.md); gleiches Muster wie [ADR-0041](0041-durable-object-sperre-fuer-texte.md) und [ADR-0042](0042-durable-object-sperre-fuer-preise.md).

## Kontext

Voice Control soll fehlgeschlagene n8n-Läufe wiederholen. Ein zweiter Lauf kann Anrufe, Mails oder Rechnungen doppelt auslösen. n8n selbst hindert niemanden daran, denselben Lauf mehrfach zu wiederholen; der Header `Idempotency-Key` gilt erst ab n8n 2.45.0 und nur 12 Stunden, und der Stand der Instanz ist nicht geprüft. Eine Sperre im Browser oder in einer Worker-Instanz reicht bei zwei Personen nicht.

## Entscheidung (Vorschlag)

1. **Eine Durable-Object-Instanz je Workflow** (`WORKFLOW_LOCK`, Klasse `WorkflowLock`, Schlüssel: Workflow-ID) führt Schalten und Wiederholen nacheinander aus.
2. **Dauerhafter Vermerk vor dem Aufruf:** `retry:<Lauf>` steht im Speicher, bevor `POST /executions/{id}/retry` hinausgeht. Er wird nur gelöst, wenn n8n sicher abgelehnt hat (400, 401, 403, 404, 409, 415, 422, 429). Bei Zeitüberschreitung oder 5xx bleibt er: lieber keine Wiederholung als zwei.
3. **Eigenes Secret** `N8N_WRITE_API_KEY` nur für die drei schreibenden Aufrufe; `N8N_API_KEY` bleibt lesend.
4. **Feste Liste im Code, leer.** Welche Workflows schaltbar oder wiederholbar sind, entscheidet der Owner (offen).
5. **Fail-closed:** Ohne Bindung, Schlüssel oder Schreib-Token 503 `not_configured`.

## Konsequenzen

- `wrangler.jsonc` bekommt die Bindung und die Migration `v1-workflow-lock`, die der nächste Deploy anlegt. Danach ist ein `wrangler rollback` auf Versionen davor nicht mehr möglich.
- **Restfenster:** Wiederholungen direkt in n8n im selben Augenblick und Schritte, die vor dem Fehler schon gewirkt haben, fängt die Sperre nicht ab (Runbook, „n8n-Workflows schalten und Fehlerläufe wiederholen“).
- Die Vermerke (Laufnummer und Zeit, keine Personendaten) bleiben im Speicher; sie werden nicht aufgeräumt.
