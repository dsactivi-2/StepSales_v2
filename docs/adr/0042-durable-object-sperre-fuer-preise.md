# ADR-0042: Durable Object `PRICE_LOCK` serialisiert Preisänderungen in Voice Control

- **Status:** Akzeptiert (Denis, Fragenboard 2026-12-29); Technik im PR zu #840
- **Datum:** 2026-12-29
- **Issue:** #840
- **Verwandt:** ergänzt [ADR-0029](0029-verwaltung-airtable-interface-und-voice-control.md) nur für Preise; nutzt dasselbe Muster wie ADR-0041 für Texte, berührt die Schalter nicht.

> Seit #896 ändert die Seite nur noch `Kanäle.Verkaufspreis netto`; Pakete und Einkaufspreise sind reine Anzeige. Sperre, Protokoll und Konfliktprüfung gelten unverändert.

## Kontext

Die Seite „Preise und Ablauf“ ändert `Pakete.Listenpreis netto` und `Einkaufspreise.Einkaufspreis netto`. Cloudflare kann denselben Worker in mehreren Instanzen starten; KV hat kein Compare-and-Swap, Airtable kein bedingtes Schreiben. Zwei gleichzeitige Preisänderungen dürfen sich nicht still überschreiben; außerdem muss ein Verkaufspreis unter `Einkauf netto` abgelehnt werden, bevor etwas protokolliert oder geschrieben wird.

## Entscheidung (Vorschlag)

1. **Eine gemeinsame Durable-Object-Instanz** (`PRICE_LOCK`, Klasse `PriceLock`, Schlüssel `prices`) führt alle Preisaktionen nacheinander aus, auch aus verschiedenen Worker-Instanzen. So können sich Paket- und verknüpfte Einkaufspreis-Änderungen nicht überholen. Der Anfrage-Rumpf wird vor der Warteschlange gelesen; Airtable-Aufrufe sind per `AbortSignal.timeout` auf 10 Sekunden begrenzt, damit eine hängende Aktion die nächste nicht hält.
2. **Optimistische Sperre und Nachprüfung bleiben:** Jeder Eintrag trägt eine `version` (Kurz-Hash des bearbeitbaren Preises); die Aktion schickt den gesehenen Stand als `base`. Zwischen Protokoll und Patch liest der Worker erneut und antwortet bei Abweichung 409 `conflict` mit zweitem Protokolleintrag „nicht ausgeführt“.
3. **Fail-closed:** Ohne `PRICE_LOCK` antwortet `/api/control` 503 `not_configured` bzw. 502 `lock_failed` und schreibt nichts.
4. **Erst protokollieren, dann ändern**, wie in ADR-0029 Entscheidung 8: Eintrag im `Fehler-Log` zuerst, dann Patch nur des erlaubten Feldes. `Listenpreis netto` unter `Einkauf netto` wird mit 422 `price_below_cost` abgelehnt, bevor protokolliert oder geschrieben wird.

## Konsequenzen

- `wrangler.jsonc` bekommt `durable_objects.bindings` (`PRICE_LOCK` → `PriceLock`) und die Migration `v1-price-lock` (`new_sqlite_classes: ["PriceLock"]`), die der nächste Deploy anlegt. Kein neues Secret.
- Die Migration ist nicht rücknehmbar; ein Code-Rollback kann die Bindung ungenutzt lassen.
- Der Grundstand liest zusätzlich `Einreichungen` (nur Eckdaten) für „Braucht dich“; eine Anfrage mehr je Übersicht (neun statt acht).
- **Restfenster:** Die Sperre gilt nur für Änderungen aus Voice Control. Ändert jemand den Preis direkt in Airtable zwischen dem letzten Lesen und dem Patch, wird diese Änderung überschrieben. Airtable bietet dafür keinen Schutz.
- Keine Änderung an Schaltern, Terminen oder Texten.
