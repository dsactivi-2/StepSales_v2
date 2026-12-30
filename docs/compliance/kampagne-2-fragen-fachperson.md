# Kampagne 2: Fragen an die Fachperson zur Rechtslage

> **Keine Rechtsberatung und keine Rechtsaussage.** Dieses Blatt beschreibt nur, was wir vorhaben, und stellt Fragen. Beantwortet hat sie noch niemand.

- **Stand:** 2026-12-29, #638, [Discussion #432](https://github.com/dsactivi-2/StepSales_v2/discussions/432)
- **Regel (Denis, 2026-12-24):** Kampagne 2 ruft erst an, wenn eine Fachperson geantwortet hat. Vorbereitet wird sie schon jetzt (Denis, 2026-12-29).
- **Gilt zusätzlich:** die allgemeinen Fragen in [`art14-seite-stepsales-net.md`](art14-seite-stepsales-net.md), Abschnitt „Offene Rechtsfragen für die Fachperson“ (KI-Anruf, Empfänger, Aufzeichnung, Sperrliste).

## Worum es geht

StepSales ist eine Marke der Step2Job GmbH. Wir bieten Firmen in Deutschland an, ihre Stellenanzeigen auf weiteren Kanälen zu veröffentlichen.

| Punkt | Was wir vorhaben |
| --- | --- |
| Wen wir anrufen | Firmen, deren Stellenanzeige 60 bis 180 Tage alt ist. In der Regel gab es vorher keinen Kontakt und keine Einwilligung |
| Wer anruft | Eine KI-Assistentin. Sie sagt das im ersten Satz |
| Was sie fragt | Ob die Stelle besetzt ist, ob die Firma mit der Anzeige zufrieden war und ob sie wieder jemanden sucht. Bei Bedarf bietet sie Kanäle an |
| Unterschied zu Kampagne 1 | Kampagne 1 stützt sich auf eine aktuelle Anzeige ([ADR-0014](../adr/0014-lead-pilot-quellen-und-berufsfilter.md), F1). Bei Kampagne 2 kann die Stelle längst besetzt sein. Ob die Anzeige am Tag des Anrufs noch online ist, prüfen wir nicht sicher |
| Woher die Daten kommen | Telefonnummer und Name stehen im Text der Anzeige, zum Beispiel auf Indeed. Wir bekommen die Anzeige über den Lieferanten TheirStack ([ADR-0030](../adr/0030-theirstack-als-lieferant.md)) |
| Was wir speichern | Firma, Name und Rolle der Kontaktperson, Telefon, E-Mail, Text der Anzeige, der ganze Datensatz des Lieferanten zur Anzeige, Ergebnis der Gespräche |
| Wann wir anrufen | Vorgesehen: bis 30 Tage nach dem Abruf der Anzeige, längstens bis sie 180 Tage alt ist. Wird niemand erreicht: bis zu 12 Versuche in drei Wochen ([ADR-0016](../adr/0016-wiederwahl-bei-nichterreichen.md)) |
| Wie wir informieren | Seite `stepsales.net/datenschutz-kontakte` (Text nicht fachlich geprüft); in Mails ist ein Hinweis geplant. Am Telefon nur auf Nachfrage ([ADR-0027](../adr/0027-information-nach-art-14.md)) |
| Wie lange wir speichern | Kontaktdaten 6 Monate nach dem letzten Kontakt; ohne Kontakt zählt der Tag, an dem der Lead angelegt wurde ([ADR-0026](../adr/0026-loeschfrist-leads-ueber-config.md)). Für den Text der Anzeige samt Kontaktdaten darin und die Telefonnummern der Firma sind ebenfalls 6 Monate entschieden (Denis, 2026-12-29; Käufer und gesperrte Nummern ausgenommen), die Löschung ist noch nicht eingeschaltet (#153) |
| Wenn jemand das nicht möchte | „Nicht mehr anrufen“ sperrt den Kontakt sofort und dauerhaft |

## Fragen

**Anruf (§ 7 UWG)**

1. Dürfen wir eine Firma wegen einer 60 bis 180 Tage alten Anzeige ohne vorherige Einwilligung anrufen? Reicht das für eine mutmaßliche Einwilligung?
2. Gibt es eine Altersgrenze, zum Beispiel 60, 90 oder 180 Tage? Zählt das Alter am Tag des Abrufs oder am Tag des Anrufs?
3. Macht es einen Unterschied, ob die Anzeige noch online ist oder die Stelle schon besetzt ist? Müssen wir das vor dem Anruf prüfen?
4. Darf die Nummer aus der Anzeige dafür benutzt werden, obwohl sie für Bewerbungen angegeben war? Gilt für die direkte Nummer einer Person etwas anderes als für die Zentrale?
5. Ändert sich die Antwort, weil eine KI-Assistentin anruft?
6. Ist die Frage nach der Zufriedenheit mit der Anzeige schon Werbung?
7. Wie viele Versuche sind vertretbar?
8. Was müssen wir je Firma festhalten, um den Grund für den Anruf später zu belegen?

**Information und Daten (Art. 14 DSGVO)**

9. Auf welche Rechtsgrundlage der DSGVO können wir uns bei älteren Anzeigen stützen, und wie sieht die Abwägung aus?
10. Bis wann müssen wir die Kontaktperson informieren? Ab wann läuft die Frist: Abruf der Anzeige, Speichern oder erster Anruf?
11. Reicht die Seite im Internet, oder muss die Agentin den Hinweis im ersten Gespräch von sich aus geben?
12. Was gilt für Personen, die wir speichern, aber nie anrufen oder nie erreichen?
13. Welche Quelle müssen wir nennen: das Portal, TheirStack oder beide? Heute nennt die Agentin am Telefon nur die öffentliche Stellenanzeige.
14. Dürfen wir die Daten schon speichern, während diese Fragen offen sind? Was machen wir mit schon gespeicherten Leads, wenn die Antwort Nein ist?
15. Passen 6 Monate Speicherdauer auch bei Anzeigen, die beim Abruf schon bis zu 180 Tage alt sind? Welche Frist brauchen Anzeigentext und Firmentelefone?

## Was wir als Antwort brauchen

- Je Frage: ja, nein oder „ja, wenn …“ mit den Bedingungen.
- Erlaubtes Alter der Anzeige in Tagen.
- Sätze, die die Agentin sagen muss oder nicht sagen darf.
- Name der Fachperson und Datum. Danach entscheidet Denis und trägt `Kampagnen.Rechtsgrundlage` ein.
