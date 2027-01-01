# ADR-0050: Fehler-Meldung für „Zahlung“ statt Fehler-Stopp

- **Status:** Akzeptiert für die Entscheidung von Denis (2026-12-29, #895); Quelltext im Repo (#1009), in n8n umgestellt am 2026-12-30
- **Datum:** 2026-12-29

## Kontext

Bisher setzt der n8n-Error-Workflow „Fehler-Stopp“ bei einem abgebrochenen Workflow `Config.dial_enabled = false` und alarmiert per Mail. Für „Zahlung“ hieße das: Ein einzelner fehlgeschlagener Rechnungsversuch stoppt alle Anrufe. Laut n8n-Quelltext startet auch ein abgebrochener Unterworkflow seinen Error-Workflow; live ist die Frage nicht ausprobiert.

Entscheidung von Denis (2026-12-29, #895): Eine fehlgeschlagene Rechnung stoppt die Anrufe nicht. Sie wird stark gemeldet, im Dashboard sichtbar und mit wiederholter Erinnerung, bis sie erledigt ist. `payment_enabled` bleibt bis zum Wechsel in n8n `false`. Die bisherige Regel steht in [ADR-0012](0012-n8n-workflows-idempotenz-und-fail-closed.md); Alerts und Erinnerungen ergänzen [ADR-0019](0019-monitoring-dashboard-und-alerts.md).

## Entscheidung

1. **Error-Workflow für Zahlungs- und Formularfehler:** `Fehler-Meldung` (`n8n/workflows/src/fehler-meldung.ts`) ersetzt dort „Fehler-Stopp“. Erweiterung vom 2026-12-31 (#1073, Freigabe Denis): Auch „Nach Zahlung“ und „Angaben-Formular“ sollen „Fehler-Meldung“ erhalten. Für diese beiden steht die Zuordnung in n8n aus. Auch sie erhalten einen Eintrag je Lauf. Das weicht von #1073 ab („ein Eintrag je Workflow und Tag“; Entscheidung Denis, Chat, 2027-01-01): Mit einem Tagesschlüssel träfe ein neuer Abbruch die schon erledigte Zeile und bliebe ohne Alarm. Gebündelt wird je Tag in „Alert“ (#1090, Punkt 6). Der Timeout von „Nach Zahlung“ bleibt unverändert, bis die installierte n8n-Version bei 300 Sekunden Timeout nach mehr als fünf Minuten offenem Formular die abgesendeten Testangaben nachweislich speichert.
2. **Ein Eintrag statt Kill-Switch:** Der Error-Trigger schreibt einen Eintrag „Zahlung abgebrochen · Lauf <Ausführungs-ID>“ in den `Fehler-Log`, Stufe `critical`, mit Workflow und Node. Seit #1073 enthält die Meldung zur Diagnose nur die numerische Lauf-ID, ohne Ausführungs-URL und ohne Fehlertext (er kann Kundendaten enthalten). Der Workflow liest und ändert `Config` nicht und kann `dial_enabled` nicht setzen. Scheitert schon der Trigger, fehlt die Ausführungs-ID; dann steht der Berliner Zeitpunkt mit Millisekunden im Kurztext. Drei Schreibversuche, danach endet der Lauf rot.
3. **Sofortiger Alarm:** „Alert“ liest offene `error`/`critical`-Einträge im 10-Minuten-Takt und schickt sie per Mail und Telegram. Ein Abbruch von „Zahlung“ erzeugt zusätzlich die Zeile „Rechnung fehlgeschlagen“ aus „Agent-Tools“; beides sind getrennte Meldungen.
4. **Sichtbar und wiederholend in Voice Control:** Ein roter, bleibender Balken auf jeder Seite zählt offene `critical`/`error`-Einträge und nicht erledigte Wächter-Vorfälle und führt zur Alarmzentrale. Zusätzlich erinnert der Wächter alle 4 Stunden zwischen 8 und 20 Uhr Europe/Berlin per Telegram, bis der Eintrag auf `Erledigt` gesetzt ist; die Zeit wird erst nach erfolgreicher Zustellung gemerkt.
5. **Reihenfolge der Einführung:** „Fehler-Meldung“ wird vor `payment_enabled = true` angelegt, veröffentlicht und bei „Zahlung“ als Error-Workflow eingetragen; erledigt am 2026-12-30, Alarmweg mit einem Wegwerf-Workflow geprüft ([Schritt 9](../../n8n/workflows/README.md#aktivierung-erst-nach-bestätige-stufe-4)). Der neue Stand aus #1073 kommt erst nach n8n, wenn die in #1090 geänderte „Alert“ dort läuft ([Reihenfolge](../../n8n/workflows/README.md#stand-in-n8n)).
6. **Ein Alarm je Tag für „Nach Zahlung“ und „Angaben-Formular“** (2027-01-01, #1090; im Quelltext, nicht in n8n): „Alert“ bündelt deren Abbruchzeilen je Workflow und Berliner Kalendertag. Der erste Abbruch meldet; weitere bleiben ohne Alarm und unmarkiert, solange eine gemeldete Abbruchzeile des Tages offen ist. Danach kommen sie zusammen in einer Meldung. „Zahlung“ meldet weiter je Lauf. Gleichzeitige Vorgänge sichern zwei Eigenschaften ab: eine eigene Zeile je Lauf und das Markieren über die Datensatz-ID. Keine Sperre und kein gemeinsamer Tagesstand. Was nicht garantiert ist, steht in der [Chronik](../../n8n/workflows/CHRONIK.md#alert-bündelt-abbrüche-je-tag-2027-01-01-1090-nur-quelltext).

## Konsequenzen

- Ein Rechnungsfehler sperrt nicht mehr alle Anrufe; der Schaden bleibt auf den betroffenen Vorgang begrenzt. Der Preis ist, dass der Fehler über Alarm und Erinnerungen bemerkt werden muss, statt dass der Kill-Switch sofort bremst.
- Ein kritischer Eintrag bleibt offen, bis ein Mensch ihn erledigt; die Erinnerung hört dann auf. Scheitert Telegram, versucht der nächste Wächterlauf es erneut.
- Der Fehlertext landet nicht in Airtable; die Diagnose bleibt im n8n-Lauf. Zur Diagnose dienen Workflow, Node und Ausführungs-ID. Eine mitgelieferte URL kann vertrauliche Bestandteile enthalten.
- Pro Abbruch können mehrere Zeilen entstehen („Zahlung abgebrochen“, „Rechnung fehlgeschlagen“ aus „Agent-Tools“ und höchstens einmal je Tag „Workflow abgestürzt“ vom Wächter). Sie sind im Fehler-Log einzeln zu erledigen.
- Bis die in #1090 geänderte „Alert“ in n8n läuft, kann ein anhaltender Ausfall von „Nach Zahlung“ alle 10 Minuten einen Alarm auslösen.
- Mit #1090 stehen bei einem langen Ausfall viele Zeilen im Fehler-Log; jede ist einzeln zu erledigen. „Alert“ liest offene Zeilen bei jedem Lauf, je 100 eine weitere Airtable-Anfrage.

## Verworfene Alternativen

- **Eine gemeinsame Zeile je Tag, die ein neuer Abbruch wieder öffnet (#1090):** Eine verspätete Versandbestätigung oder ein verspätetes Häkchen für Lauf A träfe auch Lauf B.
- **„Fehler-Stopp“ behalten:** Ein einzelner Rechnungsfehler würde alle Anrufe stoppen; widerspricht der Entscheidung von Denis.
- **Nur Fehler-Log ohne `critical` und Erinnerung:** Der Fehler würde leicht übersehen und bliebe unbearbeitet.
- **Kein Error-Workflow für „Zahlung“:** Ein Abbruch bliebe unbemerkt; der Wächter erkennt ihn erst als abgestürzten Workflow, ohne den Auslöser zu nennen.
