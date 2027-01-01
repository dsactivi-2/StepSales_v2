# ADR-0051: Gemeinsame Auftragsplanung für OpenCode

- **Status:** Vorgeschlagen, nicht aktiviert
- **Datum:** 2027-01-01

## Kontext

Der Stufenwechsel, neue Issues und zwei Scanner können unabhängig voneinander Aufträge vergeben. Das erschwert die Begrenzung paralleler Arbeit. Ein grüner GitHub-Status kann bei Graphify noch einen Befund oder einen übersprungenen Review bedeuten. Ein durch den Standardtoken gestarteter Prüflauf erzeugt unter Umständen kein Folgeereignis.

## Entscheidungsvorschlag

Im optionalen Modus `OPENCODE_DAG=live` vergibt nur der bestehende Issue-Scanner automatische Aufträge. Er liest offene Issues, native Abhängigkeiten, Kommentare, Branches bei alten Reservierungen, PR-Dateien und die OpenCode-Läufe. Ein Eintrag je Auftrag im jeweiligen Issue oder PR überbrückt die Zeit bis zum sichtbaren Lauf. Die automatischen Starts beim Wegfall von Stufen und die alte Vergabe ruhen. Die expliziten Befehle der Berechtigten bleiben getrennt. Das [Runbook](../runbooks/opencode-planung.md) beschreibt Voraussetzungen und Rückweg.

Die Alternative mehrerer direkt schreibender Ereignis-Workflows ließe ein Zeitfenster zwischen Auswahl und Start. Die zentrale Vergabe serialisiert nur die Entscheidung. Bis zu vier voneinander unabhängige Worker laufen gleichzeitig. GitHub bleibt die Zustandsquelle. Es gibt keinen zusätzlichen Dienst, kein neues Secret und keinen Runner im Netz eines Betreibers.

## Konsequenzen

Ein grüner Hinweis erfordert eine unabhängige vollständige Graphify-Prüfung und die aktuellen GitHub-Signale. Unklare Fälle bleiben sichtbar. Niemand darf eine eigene Freigabe erteilen. Der Owner mergt von Hand. Der Vorschlag ändert keine fachlichen Freigaben. Aktivierung und Änderungen am Arbeitsvertrag muss der Owner vorab entscheiden.
