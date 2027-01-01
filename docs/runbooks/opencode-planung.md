# OpenCode von der Einordnung bis zum manuellen Merge

Vorschlag für #1109 zu [ADR-0051](../adr/0051-opencode-auftragsplanung.md). Vor Freigabe die Änderungen an `opencode.yml` und `opencode-autofix.yml` mit dem jeweiligen Stand von PR #1098 abgleichen. Die vorhandene Sperre für `.github` und `.claude` bleibt wirksam. Eine GitHub-App mit passender Identität für #1103 muss der Owner gesondert einrichten. Der zusätzliche Beobachter ersetzt den dafür verlangten Nachweis eines nativen `workflow_run` nicht.

## Inbetriebnahme und Rückweg

1. Vor dem Merge alle bestehenden OpenCode-Aufträge prüfen, laufende Aufträge beenden lassen und die Produktivschalter unverändert lassen. Die Anwendung nutzt GitHub-gehostete Runner. Nie auf einen Runner im internen Netz umstellen.
2. Nach Freigabe `OPENCODE_DAG` als Actions-Variable zunächst auf `observe` setzen. `opencode-auto-issues.yml` auf `main` von Hand starten und die Zusammenfassung prüfen. In diesem Modus schreibt der Planer keine Kommentare und startet keine Worker. Die alten automatischen Vergaben pausieren. Manuelle `/oc`-Befehle und andere schon vorhandene Workflows bleiben eigenständig.
3. Erst mit Zustimmung das Modellbudget, Schreibrechte für PR-Erstellung, Leserechte für Branchregeln und GraphQL sowie die Graphify-Installation bestätigen. `OPENCODE_SLOTS` zwischen 1 und 4 wählen, Standard 4. `OPENCODE_DAG=live` kann kostenpflichtige OpenCode-Läufe auslösen. Einen kontrollierten Auftrag am tatsächlichen GitHub-Ereignis prüfen. Danach insbesondere das Eintreffen aller unabhängigen Prüfergebnisse und genau einer Erwähnung am PR nachweisen.
4. Zum Pausieren `observe` setzen. Bereits laufende Jobs separat beachten. Vor dem Wechsel zurück zum alten Scanner alle Reservierungen und offenen PRs abgleichen. Das Entfernen der Variable reaktiviert die frühere Stufenlogik. Für einen vollständigen Rückbau den Einrichtungs-PR über einen neuen PR rückgängig machen.

## Auswahl

Die vorhandene Triage schlägt dem Owner weiterhin Labels vor. Ohne eindeutige technische Zuständigkeit (`owner:claude` oder `owner:opencode`) vergibt der Planer keinen Auftrag. Die vertrauenswürdigen menschlichen Autoren sind `dsactivi-2` und `adelddev`. Externe Issues, Epics, Entscheidungen, spätere Aufgaben und gesperrte Tickets bleiben stehen. `blocked` gilt auch für eilige Tickets. Keine automatische Labeländerung.

Die Steuerung liest native GitHub-Abhängigkeiten und eindeutige Zeilen in der Beschreibung oder in Kommentaren von Denis und Adel. Beispiel für zwei Voraussetzungen und den erwarteten Schreibumfang:

```text
Wartet auf: #12, #34
Dateien: dashboard/src/example.ts, docs/technik/beispiel.md
```

Ein geschlossener PR zählt nur bei Merge, ein geschlossenes Ticket nur bei `completed`. Fehlende Blocker, freie Prosa ohne eindeutigen Bezug und Zyklen brauchen Klärung. Präzise Freigabetexte und nummerierte Listen ersetzen die maschinenlesbaren Angaben nicht. Die Automatik erkennt keine fachlichen Abhängigkeiten aus dem Quelltext. Eine manuelle Freigabe für Betrieb oder Recht kann sie nie erteilen.

Ordner reservieren auch ihre Unterpfade. Ohne explizite Dateien dienen die bekannten `area:`-Labels als grobe Reservierung. Unbekannter Umfang reserviert alles. `CHANGELOG.md` allein begrenzt die Parallelität nicht. Der Planer berücksichtigt offene PRs, Umbenennungen, laufende Worker und frische Reservierungen. Er sucht bis zu 30.000 Kombinationen und bevorzugt viele unabhängige Jobs. Bei gleicher Belegung zählen `rang:1` bis `rang:5` (sonst 4), Priorität, Zahl direkter Nachfolger und Alter. Backlog-Nummern sperren im neuen Modus nicht. Die Prüfung ist eine Planungsheuristik. Überlappungen außerhalb deklarierter Pfade bleiben möglich.

## Wiederanlauf und Grenzen

Der Scanner arbeitet unter einer gemeinsamen Concurrency-Gruppe. Vor dem Dispatch speichert er einen Bot-Kommentar als Reservierung. Der Worker liest die freigegebene Steuerlogik aus `main`, prüft die Reservierung vor Arbeit und Push und verwendet den bestehenden Branch-/PR-Weg. Pro Issue höchstens drei Vergaben mit mindestens einer Stunde Abstand. Beim Autofix höchstens zweimal je Commit, sechsmal je PR und mindestens 30 Minuten Abstand. Ein API-Abbruch nach der Reservierung verbraucht im Zweifel einen Versuch. Nach Ausschöpfung manuell untersuchen. Reservierungskommentare weder ändern noch löschen.

Ein bestehendes `in-work` wird nie entfernt. Ist der ursprüngliche Auftrag nachweislich von GitHub Actions beendet, gibt der Scanner nur den globalen Platz frei. Dafür prüft er unter anderem das Labelereignis, erfolgreichen Dispatch auf `main`, die zugehörige Laufverknüpfung, aktuelle Aktivitäten, Zuweisungen, PRs und die `opencode/`-Branches. Das Issue bleibt zur manuellen Klärung stehen. Bei fehlenden Belegen Umfang per `Dateien:` benennen oder nach Prüfung die Markierung von Hand korrigieren. Niemals nur wegen des Alters aufräumen.

## Tests, Review und Rückmeldung

Die getrennte Veröffentlichung bleibt beim vorhandenen OpenCode-Worker. Für die automatischen Reservierungen sind Shellbefehle im Modellprozess gesperrt. Tests laufen nach dem Push in CI. Mit dem bestehenden optionalen Push-Token gelten native GitHub-Ereignisse. Ohne diesen Token startet der Worker CI, Security, Dashboard, Verify und Website ausdrücklich auf dem Branch, fordert Graphify an und lässt den Scanner den Commit bis zu 20 Minuten lang alle 20 Sekunden beobachten. Der Zeitplan bleibt ein Rückweg. Wartezeiten bei GitHub oder `action_required` lassen sich damit nicht aufheben.

Die Freigabe prüft die aktuellen Regeln über `rules/branches/main`, die fünf Pflichten mit App-Zuordnung, alle vier pfadunabhängigen Jobs von Verify, die gemeinsame Basis mit `main`, Konflikte, ausstehende oder fehlgeschlagene Checks, Statusmeldungen, Reviews und ungelöste Threads. Graphify dient als unabhängiger Prüfer. Es zählt ausschließlich der aktuelle vollständige Bericht von `graphify-labs` mit dem anerkannten 5/5-Format, passendem Commit und ohne Befunde. Ein grüner Status allein, ein neutraler Fix-Check, ein übersprungener Review oder ein unbekanntes Format genügen nicht. Ein nachgewiesener Bug kann eine Reparatur auslösen. HTML-Kommentare aus dem Bericht werden entfernt. Weitere Checks, etwa unter `dashboard/` und `website/`, können vom Pfad abhängen. Übersprungene optionale Hilfsjobs zählen nicht als unabhängige Tests. Gemeldete Fehler oder ausstehende Ergebnisse sperren die Meldung. Ein zusätzlicher OpenCode-Review ersetzt Graphify nicht.

Auch ohne separates GitHub-Approval darf nach erfolgreicher Vollprüfung lediglich die Meldung „bereit für menschliche Prüfung“ erscheinen. Sie behauptet weder eine Zustimmung des Owners noch einen abgeschlossenen zweiten OpenCode-Review. Eine geänderte Schutzregel, ein unlesbares Ergebnis oder eine geänderte Form des Vollberichts stoppt die Meldung. Eine ältere Ablehnung darf nur ein zeitlich neueres gültiges Review desselben Prüfers ablösen.

Offene Rückfragen blockieren. Der Worker bekommt Hinweise aus vertrauenswürdigen Quellen als Daten. Fremde Kommentare können sperren und werden nicht als Auftrag übernommen. Threads löst ein Mensch in GitHub. Bei allgemeinen Kommentaren oder Reviews ohne Erledigt-Status weist die Zusammenfassung die Bezüge aus. Eine berechtigte Person außer dem PR-Autor kann nach Prüfung für den genauen Kopf separat `/addressed <vollständiger Commit> c123 r456` schreiben (`c` für Kommentar, `r` für Review). Änderungen am Kommentar oder ein neuer Commit machen die Quittung unwirksam. Alte oder abgelehnte förmliche Reviews brauchen ein aktuelles Review. Das gilt auch bei einer späteren grünen CI. Der Bot quittiert nichts selbst.

Unmittelbar vor der Meldung liest der Scanner die Daten erneut. Er erwähnt `@dsactivi-2` einmal je geprüftem Kopf per PR-Kommentar, ohne Approval und ohne Merge. GitHub entscheidet nach den persönlichen Benachrichtigungseinstellungen über die Zustellung. Die Meldung ist eine Momentaufnahme. Ein späterer Kommentar oder ein neues Prüfergebnis widerruft einen bereits verschickten Hinweis nicht. Änderungen nach der letzten Abfrage bleiben ein mögliches Zeitfenster. Vor dem manuellen Merge immer den aktuellen PR prüfen.

## Ereignisse und Nachweis

Die bisherigen Zeitpläne laufen nominell alle 10 bzw. 15 Minuten. Der Live-Modus nutzt außerdem das Schließen von Issues durch Berechtigte, Pushes auf `main` und abgeschlossene CI-, Dashboard- und Security-Läufe aus dem eigenen Repository. Es gibt keinen direkten Start durch fremde Kommentare, geänderte Threads oder das Eintreffen von Graphify. Eine neue Aufgabe oder ein korrigierter Befund wird spätestens beim nächsten erfolgreichen Scan neu bewertet. GitHub kann geplante Läufe um Stunden verschieben. Die Rückmeldung ist daher nicht an eine feste Frist gebunden.

Die Concurrency-Gruppe schützt die automatische Vergabe. Sie ist keine atomare Transaktion über mehrere GitHub-Endpunkte. Manuelle Befehle, API-Verzögerungen und Dateiänderungen nach der letzten Prüfung bleiben mögliche Konfliktquellen. Der Worker kontrolliert vor Start und Veröffentlichung neu hinzugekommene PRs. `blocked`, Zuständigkeiten, unlesbare Abhängigkeiten und fehlende Abschlussbelege bleiben Sperren. Bei gemischten Freitexten die Abhängigkeiten eindeutig formulieren. Die Begrenzung gilt für automatische Vergaben und ist kein Tagesbudget.

Lokal in `agent/` mit `uv run pytest tests/test_automation.py` prüfen. Die Gegenproben simulieren unter anderem neue Ablehnungen trotz kleinerer Review-ID, fehlende oder übersprungene Prüfungen, veraltete Basis, neu hinzugekommene Dateikonflikte, Abbrüche nach Reservierung und Ausfälle der API. Sie lösen weder einen Modelllauf noch eine echte GitHub-Benachrichtigung aus. Vor Aktivierung auf GitHub außerdem die Tokenrechte und Ereignisfolge, den tatsächlichen Graphify-Bericht, Retests am neuen Kopf und die Zustellung prüfen.
