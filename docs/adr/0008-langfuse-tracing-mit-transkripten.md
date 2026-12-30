# ADR-0008: Langfuse-Tracing inkl. Transkripten

- **Status:** Akzeptiert (Owner, 2026-11-25)
- **Datum:** 2026-11-25
- **Ergänzt durch:** [ADR-0035](0035-transkript-ablage-in-r2.md) (Ablage in R2), [ADR-0037](0037-aufzeichnung-von-gespraechen.md) (Aufzeichnung und Löschfrist)

## Kontext

Qualität und A/B-Vergleich brauchen nachvollziehbare Gespräche.

## Entscheidung

Beide Agents tracen per OpenTelemetry nach Langfuse, inkl. Transkript, Tool-Calls, Modell und Agent-Name.

## Konsequenzen

Volle Auswertbarkeit. DSGVO: personenbezogene Daten → Hinweis im Gespräch, Löschfrist und Zugriffsrechte festlegen (offen).

## Verworfene Alternativen

Nur Metriken ohne Inhalte.
