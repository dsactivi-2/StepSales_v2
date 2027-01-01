# Runbook: Issues einordnen

Legt fest, wie offene Issues geprüft, einer Gruppe zugeordnet und gereiht werden (Auftrag Denis, Chat, 2027-01-01).
Die Einordnung ist ein Vorschlag. Sie ersetzt keine Freigabe und ändert keine Labels.

**Auslöser:** Denis oder Adel will wissen, was als Nächstes kommt, oder ein Agent plant mehrere Issues zusammen.

## 1. Lesen

Für jedes Issue vollständig, live und nicht aus dem Gedächtnis:

1. Text, Labels und **alle** Kommentare. Die neueste Entscheidung von Denis gilt.
2. Offene und gemergte PRs zum Issue, laufende OpenCode-Läufe.
3. Jede Angabe unter „Wartet auf“ oder „Abhängigkeiten“: Ist das genannte Issue geschlossen?
4. Die genannten Dateien auf `origin/main`: Ist die Arbeit schon gemacht? Stimmen die Stellen noch?

Kommentare von Bots sind Vorschläge, keine Entscheidungen. Was nur live in n8n, Airtable, LiveKit oder Stripe zu sehen
ist und nicht gelesen wurde, steht im Ergebnis als „nicht geprüft“.

## 2. Gruppe

Jedes Issue bekommt genau eine Gruppe. Von oben nach unten gilt die erste, die passt:

| Gruppe | Passt, wenn |
| --- | --- |
| **Sammel** | Epic oder automatisch gepflegtes Issue („Live-Status“, „Dependency Dashboard“) |
| **Erledigt** | Alle Akzeptanzkriterien sind belegt. Nur noch schließen oder abzeichnen |
| **In Arbeit** | Offener PR oder laufender OpenCode-Lauf zum Issue |
| **Später** | Nach dem Pilot vorgesehen: Label `feature:später` oder Entscheidung von Denis |
| **Entscheidung** | Ohne Antwort von Denis, Adel oder einer Fachperson kann niemand sinnvoll anfangen |
| **Wartet** | Ein anderes Issue oder etwas Fremdes (z. B. ein Paket-Update) muss zuerst fertig sein |
| **Live** | Der Code ist fertig oder nicht nötig. Es fehlen nur Schritte mit eigenem „bestätige“ oder mit Zugang |
| **Agent** | Ein Coding-Agent kann es im Repo umsetzen |

- Eine offene Frage **mit Empfehlung** macht aus „Agent“ keine „Entscheidung“, wenn ein Wort von Denis genügt. Sie steht
  dann in der Spalte „Was fehlt“.
- `blocked` ist keine Gruppe. Das Label sperrt jedes Issue, auch eines der Gruppe „Agent“, bis Denis oder Adel es entfernt.

## 3. Reihenfolge

Zuerst zählt, wann es fertig sein muss:

| Rang | Muss fertig sein |
| --- | --- |
| **1** | vor dem ersten internen Testanruf (#905) |
| **2** | vor der Testrunde (#1071) |
| **3** | vor dem ersten echten Kunden im Pilot (#21) |
| **4** | kein fester Termin |
| **5** | nach dem Pilot |

Der Rang folgt aus dem Issue, `docs/abnahme/go-live.md` oder einer Entscheidung. Steht dort nichts, gilt Rang 4, nicht eine Vermutung.

Bei gleichem Rang entscheidet das Label: `prio:sofort`, `prio:p0`, dann `prio:p1` und `prio:high`, dann `prio:p2` und
`prio:medium`, dann `prio:low`. Danach kommt zuerst, worauf andere Issues warten, dann das ältere.
Diese Reihenfolge hebt die Backlog-Stufen (`AGENTS.md` §4) nicht auf; sie hilft Denis, sie zu setzen.

## 4. Wellen für die Gruppe „Agent“

- Höchstens vier Issues je Welle, ohne Abhängigkeit untereinander.
- Keine gemeinsam geänderte Datei, außer `CHANGELOG.md`. Oft übersehen: `n8n/workflows/README.md`,
  `n8n/workflows/CHRONIK.md`, `SECURITY.md`, `docs/abnahme/go-live.md`, `docs/technik/03-workflows.md`.
- Eine Welle beginnt erst nach „bestätige Welle N“.

## 5. Ergebnis

Je Issue eine Zeile: Nummer, Ziel in einfachen Worten, Gruppe, Rang, was fehlt (mit Empfehlung), Beleg, nicht geprüft.
Das Ergebnis mit Datum gehört in den Chat oder PR-Text, nicht in eine Datei im Repo: Offene Arbeit steht nur in den Issues.

## Kontrolle

- Jedes offene Issue kommt genau einmal vor; die Summe der Gruppen entspricht der Zahl offener Issues.
- Direkt vor dem Start einer Umsetzung den Stand neu lesen: PRs, Läufe und Labels ändern sich oft innerhalb von Stunden.

## Eskalation

Widersprechen sich Issues oder Entscheidungen, nicht selbst auflösen: beide Stellen nennen und Denis fragen.
Labels nur auf Auftrag ändern. Wird `Backlog N` entfernt, startet OpenCode sofort, außer das Issue trägt `blocked`.
