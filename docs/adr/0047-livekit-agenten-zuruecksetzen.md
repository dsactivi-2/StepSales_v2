# ADR-0047: LiveKit-Agents in Voice Control auf die vorige Version zurücksetzen

- **Status:** Vorgeschlagen (Technik zu #843; Schlüssel, Freigabe und Deploy durch den Owner)
- **Datum:** 2026-12-29
- **Issue:** #843
- **Verwandt:** nutzt die Sperre aus [ADR-0044](0044-durable-object-sperre-fuer-n8n-workflows.md) mit.

## Kontext

Der Owner hat am 2026-12-29 entschieden: Zurücksetzen wird gebaut, nur mit Rückfrage, Protokoll und Warnung bei laufenden Gesprächen; der Knopf bleibt aus, bis er den schreibenden Zugang eigens freigibt.

Belegt (gelesen am 2026-12-29):

- `ListAgentVersions` und `RollbackAgent` mit ausdrücklicher Zielversion: [`livekit_cloud_agent.proto`](https://github.com/livekit/protocol/blob/main/protobufs/livekit_cloud_agent.proto). Beide verlangen `agent.admin`, ein reines Leserecht gibt es nicht: [`agent_client.go`](https://github.com/livekit/server-sdk-go/blob/main/agent_client.go).
- `current` ist die Produktionsversion, Status `Available` oder `Failed`; ein Deployment im Bau meldet `Setting Up`, `Building` oder `Scheduling`, die neue Version kann in der Liste noch fehlen: [livekit-cli](https://github.com/livekit/livekit-cli/tree/main/cmd/lk), `agent.go` und `agent_user_auth.go`.
- Nur `production` lässt sich zurücksetzen; laufende Gespräche haben bis zu 1 Stunde: [Deployments](https://docs.livekit.io/deploy/agents/deployments/), [Deployment management](https://docs.livekit.io/deploy/agents/managing-deployments/). Sofortiges Zurücksetzen nur auf bezahlten Tarifen.
- Die neue [LiveKit Cloud API](https://docs.livekit.io/reference/api/) hat Rollen, verlangt aber eine persönliche Sitzung, die im Browser erneuert wird. Für den Worker ungeeignet.

Nicht belegt: für welches Deployment eine Version gebaut wurde, wann `current` nach dem Zurücksetzen umspringt, ob sich `deployed_at` ändert, welche Secrets danach gelten.

## Entscheidung (Vorschlag)

1. **Eigenes Paar** `LIVEKIT_ROLLBACK_API_KEY`/`LIVEKIT_ROLLBACK_API_SECRET`, nur für `RollbackAgent`. Fehlt es oder ist es gleich dem Lese-Schlüssel: 503 und kein Knopf. Das trennt die Freigabe, nicht das technische Recht.
2. **Feste Liste** der beiden Agents im Code. Ziel ist nur die unmittelbar vorige erfolgreiche, schon ausgerollte Version, vom Server frisch ermittelt und mit der angezeigten verglichen. Bei laufendem Deploy und jedem erkennbaren Zweifel 409.
3. **Gespräche:** frisch gelesen. Laufen welche oder ist die Zahl nicht lesbar, verlangt der Server eine zweite, dazu passende Bestätigung.
4. **Reihenfolge:** Fehler-Log, Vermerk, ein Aufruf, nachlesen. Unklares wird gemeldet und nie automatisch wiederholt.
5. **Vorhandene Klasse `WorkflowLock`** mit eigener Instanz je Agent (`livekit-agent:<ID>`), keine neue Klasse und keine Migration. Läuft Produktion schon auf einer älteren Version, ist jedes weitere Zurücksetzen gesperrt, bis ein neuer Deploy gelaufen ist.

## Konsequenzen

- Der Schlüssel könnte mehr, als der Worker nutzt (Deploy, Löschen). Wer ihn hinterlegt, nimmt das in Kauf.
- **Restfenster:** Ein Deploy oder `lk agent rollback` im selben Augenblick wird nicht gesperrt. Weil die Zielversion ausdrücklich genannt wird, geht es dabei nie weiter zurück als angezeigt.
- **Restrisiko, Zurücksetzen außerhalb von Voice Control:** Wird mit `lk agent rollback` von v3 auf v2 zurückgesetzt und danach v4 deployt, lief v2 unmittelbar vor v4. Ein belegtes Merkmal dafür fehlt in `ListAgentVersions`. Bleibt `deployed_at` von v2 unverändert (nicht belegt), bietet der Knopf v3 an. Gesperrt ist nur der Fall, den Voice Control selbst vermerkt hat. Rückfrage und Runbook nennen die Grenze. Ob das genügt, ist offen (Owner).
- **Restrisiko, gelöschtes Deployment:** Die Version eines inzwischen gelöschten Non-Production-Deployments kann als „vorige“ erscheinen; die Rückfrage zeigt deshalb Zeitpunkt und Git-Stand.
- Das Zurücksetzen ändert keine `Config` und löst keinen Anruf aus. Die ältere Version führt danach neue Anrufe, wenn der Wählbetrieb an ist.
