# ADR-0041: Durable Object `TEXT_LOCK` serialisiert Textänderungen in Voice Control

- **Status:** Akzeptiert (Denis, Fragenboard 2026-12-29); Technik in PR #874
- **Datum:** 2026-12-28
- **Issue:** #839
- **Verwandt:** ergänzt [ADR-0029](0029-verwaltung-airtable-interface-und-voice-control.md) nur für Texte; Entscheidung 8 dort (Steuerung: erst protokollieren, dann ändern; keine Sperre im Worker) bleibt für die Schalter unverändert.

## Kontext

Die Seite „Texte“ (#839) ändert `Leitfäden`, `Mail-Vorlagen` und `Marketing-Aussagen` in Airtable. Cloudflare kann denselben Worker in mehreren Instanzen an verschiedenen Standorten starten. Ein Speicher im Workerspeicher oder eine KV (`WATCH_STATE`) bietet kein atomares Compare-and-Swap, und Airtable kennt beim Aktualisieren keinerlei bedingtes Schreiben (kein `If-Match`). Zwei gleichzeitige Speicherungen könnten sonst beide die Versionsprüfung bestehen und sich gegenseitig überschreiben, ohne dass eine den Konflikt bemerkt.

## Entscheidung (Vorschlag)

1. **Eine Durable-Object-Instanz je Textzeile.** Die neue Bindung `TEXT_LOCK` (Klasse `TextLock`, Schlüssel `${art}:${record-id}`) führt Textaktionen nacheinander aus. Cloudflare leitet alle Aufrufe derselben ID an dieselbe Instanz, auch aus verschiedenen Worker-Instanzen. Die Warteschlange im Objekt serialisiert sie; eine gescheiterte Aktion blockiert die nächste nicht.
2. **Ganze Aktion im Objekt.** Das Objekt ruft `runTextActionDirect` mit denselben Bindungen und Secrets des Workers auf (Airtable-Schreib-Token, KV `WATCH_STATE`, `fetch`). Der Worker leitet nur die geprüfte Anfrage (`req`, Person, Zeit) weiter und liefert das Ergebnis zurück. Das Objekt liest den Anfrage-Rumpf vor der Warteschlange und begrenzt jede Airtable-Anfrage per `AbortSignal.timeout` auf 10 Sekunden, damit ein hängender Aufruf die folgenden Aktionen derselben Zeile nicht dauerhaft blockiert. Für jeden Verlaufseintrag vergibt das Objekt eine streng aufsteigende Folgenummer und bewahrt sie in seinem Speicher unter `history_order` auf; der Schlüssel `text_history:<art>:<id>:v1:<folge>:<zufall>` sortiert neue Einträge dadurch auch bei gleicher Millisekunde und scheiternder KV-Liste richtig und hinter älteren Einträgen mit Zeitstempel-Schlüssel. Beim Wiederherstellen wird der ersetzte Stand vor dem Airtable-Patch im Verlauf gesichert; scheitert das, wird nicht wiederhergestellt.
3. **Fail-closed ohne Bindung.** Fehlt `TEXT_LOCK` oder scheitert der Aufruf, antwortet `/api/control` 503 `not_configured` bzw. 502 `lock_failed` und schreibt nichts.
4. **Zusätzliche Absicherung bleibt:** Jeder Eintrag trägt eine `version` (Kurz-Hash der bearbeitbaren Felder), die Oberfläche schickt den gesehenen Stand als `base` und nur geänderte Felder; der Worker prüft vor dem Patch erneut und antwortet bei Abweichung 409 `conflict`. Die Verlaufseinträge im KV haben eigene Schlüssel je Stand, damit sie sich nicht überschreiben; beim Wiederherstellen wird der ersetzte Stand ebenfalls in den Verlauf geschrieben.

## Konsequenzen

- `wrangler.jsonc` bekommt `durable_objects.bindings` (`TEXT_LOCK` → `TextLock`) und die Migration `v1-text-lock` (`new_sqlite_classes: ["TextLock"]`); der nächste Deploy legt die Klasse an. Ein neues Secret ist nicht nötig.
- Die Migration lässt sich nicht rückgängig machen; ein Code-Rollback kann die Bindung ungenutzt lassen, die Migration bleibt in `wrangler.jsonc` stehen.
- Mehrere Textaktionen je Zeile laufen über eine Instanz; verschiedene Zeilen parallel. Die Airtable-Pause und `Takt` gelten weiterhin je Worker-Instanz.
- Keine Änderung an Schaltern, Terminen oder anderen Schreibwegen.
