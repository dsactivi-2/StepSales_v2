# 02 Voice Control (`vc.activi.io`)

- **Stand:** 2026-12-30, `main` `5116667c`.
- **Belege:** [`dashboard/README.md`](../../dashboard/README.md), [`docs/runbooks/dashboard.md`](../runbooks/dashboard.md), [`docs/runbooks/transkripte.md`](../runbooks/transkripte.md), Texte der Oberfläche in [`dashboard/public/i18n.js`](../../dashboard/public/i18n.js), Schalter in [`dashboard/src/control.ts`](../../dashboard/src/control.ts), Wächter in [`dashboard/src/watch.ts`](../../dashboard/src/watch.ts), Kommentare in #221 und #222. Entscheidung: [ADR-0029](../adr/0029-verwaltung-airtable-interface-und-voice-control.md).

„Voice Control“ heißt das Dashboard. Es ist **keine Sprachsteuerung**. Es zeigt, was in Airtable steht, und hat fünf Schalter. Seit dem Deploy vom 2026-12-29 lassen sich hier auch Texte (Leitfäden, Mail-Vorlagen, Marketing-Aussagen), die Verkaufspreise der Kanäle sowie Termine und Follow-ups ändern. Seit dem 2026-12-30 lassen sich auch Kampagnen (immer als Entwurf) und Leads anlegen und bearbeiten sowie die Anrufzeiten ändern. Lead-Regeln, Aktionen, Rechtsgrundlage und das Starten einer Kampagne bleiben im Airtable-Interface ([01 Kampagnen](01-kampagnen.md)).

> **Stand auf `vc.activi.io`** (Deploy-Verlauf im [Runbook](../runbooks/dashboard.md)): Zuletzt deployt am 2026-12-30, 15:39 Uhr, von `main` `5116667c`, Version `095d6f71-f8ca-466e-801d-0b9d716d13b4`. Enthalten sind die Startseite mit neuer Navigation (#826), alle Seiten (darunter „Gespräche“, #483), fünf Schalter, „Freigeben“ und „Ablehnen“ (#288), der Wächter (#696), die Kachel „Gesprächsqualität“ (#313; noch ohne Werte, solange die Agents im Web-Test laufen), die Alarmzentrale (#829), Termine (#833), Auswertung (#834, #837, #838), Webhooks bei Störungen (#836, ohne Secrets aus), Texte (#839) sowie Preise und Ablauf (#840, #896). Die Karte „Kampagne aus Datei anlegen“ (#245) ist eingerichtet und mit Testdaten geprüft. Seit dem 2026-12-30 dazu: Kampagnen anlegen und bearbeiten (#831), Leads anlegen und bearbeiten (#832), Verbindungen (#845), Anrufzeiten und Leitungen (#846) und Agent-Versionen (#843); am Nachmittag das Activi-Design (#826), getrennt gemessene und gerechnete Kosten je Kampagne (#233) und der Hinweis auf fehlende Anrufe in der Auswertung (#841). Im Code dabei, aber **noch nicht eingerichtet oder freigegeben**: Agent zurücksetzen (#843), n8n-Workflows schalten (#842), Fragen an die Auswertung (#841), Zugang für Agenten (#835) und die eigene Anmeldung (#830). Der Schreib-Token `AIRTABLE_WRITE_TOKEN` ist seit dem 2026-12-14, 21:05 Uhr gesetzt; die Schalter sind nicht mehr auf Anzeige beschränkt. Ob ein Schalten klappt, ist laut Runbook nicht geprüft; Freigeben ist an einem Test-Lead geprüft, Ablehnen und DNC nicht. Wächter im Log geprüft und Probe-Nachricht gesendet; alle Seiten sind nach der Anmeldung am 2026-12-30 geöffnet, Schalter dabei nicht bedient. Die Bilder unten zeigen `main` `d9d82208` vom 2026-12-30 mit den noch nicht deployten Tabellen aus #180 und fiktiven Testdaten.

## Anmelden

1. `https://vc.activi.io` öffnen.
2. Cloudflare fragt nach der E-Mail-Adresse und schickt einen Einmal-Code. Zugelassen sind nur die Adressen von Denis und Adel.
3. Code eingeben. Die Anmeldung gilt 24 Stunden.

Kommt kein Code oder steht dort „Kein Zugriff“: [05 Fehlerfälle](05-fehlerfaelle.md).

## Kopfzeile: gilt auf jeder Seite

![Kopfzeile mit Navigation, Filter, Sprache und Design](bilder/01-kopf.png)

| Element | Bedeutung |
| --- | --- |
| Datenstand | Zeitpunkt der Zahlen. Das Dashboard liest Airtable höchstens einmal je Minute |
| Anrufe stoppen | Schaltet den Wählbetrieb sofort aus, auf jeder Seite oben. Derselbe Schalter wie „Ausschalten“ in der Karte „Steuerung“ |
| Navigation | Seit #826 nach Bereichen geordnet: Start, Verkauf (Kampagnen, Leads, Termine, Preise und Ablauf), Gespräche, Auswertung (#834), Technik (Lead-Suche, Fehler und Alerts, Berufsgruppen, Verbindungen (#845, deployt am 2026-12-30); Berufsgruppen nur Anzeige: Monatsbericht, Vorschläge zu den Suchbegriffen, Suchbegriffe je Lead-Regel), Einstellungen (Texte, #839; Anrufzeiten und Leitungen, #846, deployt am 2026-12-30). Am Handy liegt die Navigation unten, mit Unterpunkten für Verkauf, Einstellungen und Technik |
| Alle / Echtdaten / Testdaten | Filter nach dem Häkchen `Testdaten`. Gilt nicht für die Leitungen und nicht auf den Seiten „Auswertung“, „Berufsgruppen“ und „Texte“ |
| Aktualisieren | Zahlen neu holen |
| Sprache | Deutsch, Englisch, Bosnisch. Inhalte aus Airtable (Firmennamen, Fehlernotizen) werden nicht übersetzt |
| Dunkles / Helles Design | Darstellung |
| Hinweis „Testbetrieb.“ mit petrolfarbener Kante | Der Dispatcher wählt nur Test-Leads, mit dem Grund: `test_mode` ist nicht „false“, kein Kanal ist anbietbar (aktiv, mit Einkauf und Listenpreis), oder `anzeigenummer` ist leer |
| Roter Balken „Wichtige Fehler nicht erledigt“ | Offene wichtige Fehler, ein Klick führt zur Alarmzentrale. Siehe „Seite ‚Fehler und Alerts‘“ |
| Roter Hinweis | Airtable war nicht lesbar. Die Zahlen darunter sind älter; der Hinweis nennt, seit wann. Siehe [05 Fehlerfälle](05-fehlerfaelle.md) |

Was Voice Control **nie** zeigt: Telefonnummern, E-Mail-Adressen, Ansprechpartner. Gesprächsinhalte zeigt nur die Seite „Gespräche“, und nur, wenn ein Transkript in der Ablage liegt (Abschnitt „Seite Gespräche“).

## Startseite

Seit #826 ist die Startseite logisch geordnet: oben der Zustand in einem Satz und die Leitungen, darunter die Liste **„Braucht dich“** mit Knöpfen zu Leads in Prüfung, gesperrten Leads, offenen Fehlern und offenen Vorschlägen, dann die Zahlen von heute und die weiteren Tabellen unter „Weitere Zahlen“. Am Handy werden Tabellen zu Karten. Die volle Karte „Steuerung“ steht nur hier auf der Startseite, nicht mehr auf jeder Seite; „Anrufe stoppen“ steht weiter in der Kopfzeile jeder Seite.

### Karte „Steuerung“: die fünf Schalter

![Karte Steuerung](bilder/02-steuerung.png)

Jede Änderung fragt vorher nach und nennt die Folge. Danach steht im Fehler-Log ein Eintrag (Stufe `info`, Workflow „Voice Control (Dashboard)“, schon als erledigt markiert) mit wer, wann, was, alt und neu.

| Schalter | Knopf | Was passiert | Grenzen |
| --- | --- | --- | --- |
| **Wählbetrieb** | „Einschalten“ / „Ausschalten“ (in der Kopfzeile jeder Seite: „Anrufe stoppen“) | „Ausschalten“ steht immer da (seit #524): auch wenn der Wählbetrieb schon aus ist oder die Karte ihren Stand nicht lesen kann („unbekannt“). Ausschalten setzt den Kill-Switch auf `false`: Ab dem nächsten Dispatcher-Lauf startet kein neuer Anruf. Laufende Gespräche enden normal. Einschalten (seit #510) setzt `true`; gewählt wird nur, wenn Anrufzeit, Testbetrieb und Kampagnen es erlauben | Schaltet jemand gleichzeitig aus, nimmt das Dashboard das Einschalten sofort zurück (Meldung „stopped_concurrently“). Nach einem automatischen Stopp erst die Ursache beheben ([`kill-switch.md`](../runbooks/kill-switch.md), „Wieder freigeben“) |
| **Leitungen** (`max_parallel_calls`) | Zahl eingeben, „Setzen“ | so viele Anrufe gleichzeitig | 0 bis zur Obergrenze `max_parallel_hard_limit` (nie über 20). Mehr Leitungen heißt mehr gleichzeitige Anrufe und Kosten |
| **Kampagne …** | „Pausieren“ / „Fortsetzen“ | setzt den Status `Aktiv` ↔ `Pausiert` | Wirkt auf das Wählen erst mit eingeschaltetem Wählbetrieb (#180). Nur zwischen `Aktiv` und `Pausiert`. Bei `Entwurf`, `Test` oder `Beendet` steht zwar „Fortsetzen“ da, gespeichert wird aber nichts (Meldung „Nicht gespeichert (status_transition_not_allowed)“). Diese Status ändert man im Airtable-Interface. Fortsetzen heißt: echte Anrufe, also „bestätige“ von Denis |
| **Scraping: …** (je Lead-Regel) | „Einschalten“ / „Ausschalten“ | setzt `Scraping aktiv` der Regel | Einschalten nur bei aktiver Regel. **Startet keinen Abruf**; der läuft nur von Hand in n8n und kostet Credits |
| **Hormon-Modul der Agentin** (`hormones_enabled`) | „Einschalten“ / „Ausschalten“ | Die Agentin passt sich ab dem nächsten Anruf der Gesprächslage an, zum Beispiel mit Anteilnahme nach einer schlimmen Nachricht ([Anleitung](../technik/08-hormone.md)) | Wirkt nicht auf laufende Gespräche. Fehlt der Schlüssel in Airtable, steht dort nur ein Hinweis. Agent und Workflows kennen den Schalter (#360, am 2026-12-25 geprüft). Einschalten im Betrieb heißt verändertes Gesprächsverhalten, also vorher „bestätige“; die Testläufe H01 bis H06 sind vor dem Pilot keine Pflicht (#367) |

Meldungen nach dem Klick:

| Meldung | Bedeutung |
| --- | --- |
| „Gespeichert und protokolliert.“ | erledigt |
| „Keine Änderung, der Wert war schon so.“ | nichts geschrieben. Ausnahme: „Ausschalten“ des Wählbetriebs wird immer geschrieben |
| „Gespeichert, aber der Eintrag im Fehler-Log fehlt.“ | nur beim Ausschalten des Wählbetriebs möglich: Das Ausschalten bleibt, weil es der sichere Zustand ist |
| „Nicht gespeichert (…)“ | nichts geändert. Der Code in der Klammer sagt warum, siehe [05 Fehlerfälle](05-fehlerfaelle.md) |
| „Nur Anzeige: Schreib-Token ist nicht eingerichtet.“ | Schalter sind gesperrt. War bis zum 2026-12-14, 21:05 Uhr der Stand auf `vc.activi.io`; seitdem ist der Token gesetzt |

Ändern zwei Personen fast gleichzeitig Leitungen, Kampagne oder Scraping, gewinnt die zuletzt gespeicherte Änderung; beide stehen im Fehler-Log.

### Karte „Systeme live“

Zustand von LiveKit (Gespräche jetzt, laufende Version je Agent), n8n (Workflows aktiv, Fehler in 24 h), Apify (Verbrauch) und Stripe (offene Rechnungen). „Nicht eingerichtet“ heißt: Für diese Quelle ist kein Schlüssel hinterlegt; das sagt nichts über ihren Zustand.

### Kacheln

![Kacheln der Startseite](bilder/03-kacheln.png)

Wählbetrieb und Leitungen stehen ganz oben auf der Startseite, die übrigen Kacheln unter „Zahlen von heute“.

| Kachel | Bedeutung |
| --- | --- |
| **Wählbetrieb** | „Wählbereit“: freigegeben und in der Anrufzeit. „Gestoppt“: Kill-Switch ist nicht `true`. „Pause“: außerhalb der Anrufzeit, kein Anruftag oder Sperrtag; seit #524 auch außerhalb des Takts des Dispatchers (Mo–Fr 8–18 Uhr, Europe/Berlin), wenn die Anrufzeit in Config weiter reicht. „Einstellungsfehler“: Die LiveKit-Zugangsdaten fehlen oder sind ungültig, oder Sperrtage oder Anruftage enthalten einen ungültigen Eintrag. „Unbekannt“: `dial_enabled` fehlt in Config. Die Kachel liest nur Airtable; ob der Dispatcher in n8n läuft, zeigt „Systeme live“ |
| **Leitungen** | belegt, frei, eingestellt. „eingestellt X, Obergrenze Y“: Der Wunsch liegt über der Obergrenze, gewählt wird höchstens Y |
| **Anrufe heute** | Anrufversuche heute, davon abgehoben, nicht erreicht, laufend, ohne Ergebnis |
| **Abgehoben heute / Fehlgeschlagen heute** | Anteil an den Anrufen mit Ergebnis. „Abgehoben“ heißt: Ein Mensch hat angenommen |
| **Offene Fehler** | offene Einträge im Fehler-Log nach Stufe |

### Warteliste

![Warteliste](bilder/04-warteliste.png)

| Feld | Bedeutung | Was tun |
| --- | --- | --- |
| Jetzt wählbar | Leads, die der Dispatcher jetzt wählen darf | – |
| Später geplant | nächster Versuch liegt in der Zukunft | – |
| Rückrufe fällig | vereinbarte Rückrufe, deren Zeit erreicht ist; „länger als 60 Minuten überfällig“ zählt extra | Überfällige ansehen: Läuft der Wählbetrieb? Ist die Kampagne pausiert? |
| Rückrufe geplant | Zeitpunkt noch nicht erreicht | – |
| **Rückruf vereinbart, Lead gesperrt** | Der Kunde erwartet einen Anruf, der Lead hat aber `Wählbar` = aus oder die Firma ist über einen anderen Lead gesperrt (DNC) | **Prüfen.** Wird nicht angerufen ([04](04-leads-rueckrufe-dnc.md)) |
| Zweittermine | Leads mit vereinbartem Zweittermin | – |

### Leads in Prüfung

Knöpfe seit dem 2026-12-22 (#288). Freigeben ist mit einem Test-Lead geprüft, Ablehnen noch nicht.

Die Regeln lassen diese Leads nicht allein durch. Die Karte nennt Firma, Grund und Zeitpunkt der Prüfung, dazu zwei Knöpfe:

| Knopf | Was passiert |
| --- | --- |
| **Freigeben** | Der Lead gilt als passend **und** ist zum Anruf freigegeben. Läuft die Kampagne und ist der Wählbetrieb an, kann das einen echten Anruf auslösen. Die Nachfrage sagt das |
| **Ablehnen** | Der Lead wird nicht angerufen |

Leads mit „nicht anrufen“ (DNC, auch an der Firma) und gesperrte Leads lassen sich nicht freigeben. Hat sich der Lead seit der Anzeige geändert, sagt die Karte das und lädt neu. Wer entschieden hat, steht am Lead in `Prüfung Voice Control` und im Fehler-Log; `Prüfung von` zeigt bei diesem Weg nur das Konto des Dashboards. Eine Freigabe zurücknehmen: in Airtable `Prüfung Entscheidung` auf „abgelehnt“ und `Wählbar` ausschalten.

### Prüfliste

![Prüfliste](bilder/05-pruefliste.png)

Gesperrte Leads mit Fehlernotiz. **Hier muss ein Mensch entscheiden.** Ein Klick auf die Firma öffnet den Datensatz in Airtable. Vorgehen: [04 Leads](04-leads-rueckrufe-dnc.md), „Gesperrte Leads prüfen“.

### Angebote, Zahlungen, Nach der Zahlung, Leads nach Status

Auf der Startseite „Weitere Zahlen“ aufklappen. Zahlen je Status, so wie sie in Airtable stehen. Hinweise wie „laufen in 2 Tagen ab“, „mit abgelaufener Frist noch offen“ oder „mit abweichendem Betrag“ sind Anlass, den Datensatz anzusehen. Über Rückerstattungen entscheidet Denis ([`incident.md`](../runbooks/incident.md)).

### Fehler-Log

![Fehler-Log auf der Startseite](bilder/06-fehler-log.png)

Steht ebenfalls unter „Weitere Zahlen“. Offene Einträge, neueste zuerst, mit Stufe, Quelle, Workflow, Meldung und ob ein Alert gesendet wurde. Bedeutung und Vorgehen: [03 Alerts und Tagesbericht](03-alerts-und-tagesbericht.md).

## Seite „Kampagnen“

![Seite Kampagnen](bilder/07-kampagnen.png)

Oben eine Tabelle aller Kampagnen, dann „Neue Kampagne“ und „Kampagne aus Datei anlegen“, darunter je Kampagne eine Karte und ganz unten „Kosten und Budget im Monat“. Die Zeile „Ohne Kampagne“ zeigt Leads, Anrufe, Angebote und Zahlungen ohne Kampagne.

**Zustand** heißt: Darf der Dispatcher jetzt Leads dieser Kampagne wählen?

| Zustand | Bedeutung |
| --- | --- |
| Läuft | ja |
| Läuft im Test | nur Leads mit `Testdaten` |
| Entwurf, Pausiert, Beendet | nein, wegen des Status |
| Rechtsgrundlage fehlt / Start fehlt | nein, das Feld ist leer |
| Noch nicht gestartet | nein, Start liegt in der Zukunft. Auch bei Status `Aktiv` |
| Zeitraum vorbei | nein, Ende ist vorbei. Status bleibt, bis jemand ihn ändert |

**Anlegen und bearbeiten (#831, deployt am 2026-12-30):** „Neue Kampagne“ legt immer einen Entwurf an; er ruft niemanden an. „Bearbeiten“ öffnet die Werte einer Kampagne, auch das Feld „Verantwortlich“. „Pausieren“ und „Fortsetzen“ stehen auch auf der Karte der Kampagne. Jede Änderung fragt nach und steht vorher im Fehler-Log. Wählt die Kampagne gerade, nennt die Rückfrage die Folge: Laufende Anrufe gehen normal weiter, neue Werte gelten ab dem nächsten Lauf des Dispatchers.

Ob die Kampagne einen **gültigen Leitfaden** hat, zeigt die Seite **nicht**; das prüft nur der Dispatcher. Ein „Läuft“ ohne Anrufe kann daran liegen ([05 Fehlerfälle](05-fehlerfaelle.md)).

Die Karte zeigt außerdem: Anrufe heute gegen das Tageslimit („9 von 40 heute“), Anteil Leitungen, offene Angebote und Zahlungen mit Summen, und die **Aktionen** der Kampagne mit „gilt heute“, „nicht im Zeitraum“ oder „aus“. Anrufe, Angebote und Zahlungen zählen über die ganze Laufzeit. Das Tageslimit zählt alle Anrufe des Tages, auch Testdaten.

**Kosten (#233):** Die Karte zeigt Gesprächsminuten, Kosten der Anrufe, Kosten der Leads und Kosten je Lead. In jeder Zeile steht „gemessen“ (steht so in Airtable) oder „gerechnet“ (diese Aufteilung ist seit dem 2026-12-30 deployt). Fehlen Daten, steht das da, zum Beispiel „keine Preise hinterlegt“ oder ein Strich, nie „0“. Solange keine Preise eingetragen sind, gibt es keine Kosten der Anrufe.

## Seite „Leads“

![Seite Leads mit geöffneter Historie](bilder/08-leads.png)

- Suche nach Firma, Auswahl nach Status und Kampagne. Höchstens 100 Zeilen; mehr Treffer: Suche eingrenzen.
- Spalte **Wählen**: „Wählbar an“, „Wählbar aus“ (darunter die Fehlernotiz), „gesperrt (DNC)“ oder „keine wählbare Nummer“.
- Klick auf die Firma öffnet die **Historie**: Anrufe mit Zeit, Art, Ergebnis, Dauer, Agent, Kampagne; dazu Angebote und Zahlungen. Keine Gesprächsinhalte.
- Das Pfeilsymbol neben der Firma öffnet den Datensatz in Airtable.
- Die Historie folgt dem Filter: Steht er auf „Echtdaten“ und der Lead ist ein Test-Lead, kommt „Dieser Lead steht nicht im aktuellen Datenstand oder gehört nicht zum gewählten Filter“.

Seit #832 (deployt am 2026-12-30) lassen sich Leads hier auch nach Nummer oder E-Mail suchen, anlegen und bearbeiten; geöffnet zeigt ein Lead seine Herkunft (Stellenanzeigen). Kontaktdaten erscheinen nur als „vorhanden“. Ein neuer Lead und ein Lead mit neuer Nummer oder Firma ist nicht wählbar und muss erst geprüft werden. „Entsperren“ gibt nur eine Ablehnung zurück in die Prüfung. Bei einer ausgeschlossenen Firma oder ohne Stellenanzeige bleibt der Lead gesperrt. Während eines Anrufs lassen sich Nummer, E-Mail und Firma nicht ändern. Leads mit „nicht anrufen“ (DNC) lassen sich hier weder ändern noch entsperren.

## Seite „Gespräche“

Die Seite listet die neuesten Anrufe (höchstens 200, neueste zuerst) mit Zeit, Firma, Art, Ergebnis, Dauer, Agent und Kampagne. Der Filter Alle / Echtdaten / Testdaten gilt auch hier.

Je Anruf mit Call-ID gibt es „Lesen“. Dort erscheint das gespeicherte Transkript. Solange die Transkript-Ablage nicht aktiv ist (#483), wird nichts abgelegt (Stand: Workflow in n8n inaktiv, [`transkripte.md`](../runbooks/transkripte.md)). Jedes Öffnen steht im Log des Workers (`transcript_read`), ohne Gesprächsinhalt. Lesen dürfen nur Denis und Adel, alle anderen sehen „Kein Zugriff“ (#180, deployt am 2026-12-30). Die Leseliste ist noch nicht gesetzt; bis dahin sehen auch Denis und Adel „Kein Zugriff“. Aufbewahrt werden Transkripte 90 Tage; die Löschregel ist noch nicht eingerichtet. Der Hinweis im Gespräch ist noch offen (#4).

## Seite „Lead-Suche“

Unter **Technik → Lead-Suche**; bis #826 hieß die Seite „Scraping“.

![Seite Lead-Suche](bilder/09-scraping.png)

| Bereich | Bedeutung |
| --- | --- |
| Läufe diesen Monat, Anzeigen gelesen, Anzeigen gültig, Kosten, Credits | aus der Tabelle `Quell-Läufe`, Kalendermonat. Ein Strich heißt: Der Lauf hat den Wert nicht gespeichert, nicht „0“ |
| Nach Quelle | dieselben Zahlen je Portal |
| Regeln und Grenzen | jede Lead-Regel mit Kampagne, Scraping an/aus, Lieferant, Quellen, Alter der Anzeige, Limit je Lauf, Kostendeckeln, Zeitplan. **„Scraping an“ startet nichts von selbst** |
| Läufe | die neuesten Läufe mit Status (läuft, erfolgreich, fehlgeschlagen, teilweise) und Fehler |

Wie weit eine Regel ihren Monatsdeckel ausgeschöpft hat, lässt sich nicht zeigen. Einen erreichten Kostendeckel meldet der Alert (#223, in n8n seit 2026-12-22).

## Seite „Fehler und Alerts“

![Seite Fehler und Alerts](bilder/10-alerts.png)

| Kachel | Bedeutung |
| --- | --- |
| Kritisch, Fehler | offen, lösen einen Alert aus |
| Warnung, Info oder andere Stufe | offen, ohne Alert |
| **Alert steht aus** | Fehler oder Kritisch, noch nicht gemeldet. Der Workflow „Alert“ meldet sie beim nächsten Lauf (alle 10 Minuten); Ausnahme sind mehrere Abbrüche am selben Tag ([03](03-alerts-und-tagesbericht.md#alert)) |
| Alert gesendet | offene Einträge, zu denen schon eine Nachricht kam |
| Erledigt | in den letzten 7 Tagen in Airtable als erledigt markiert |

Darunter: offen nach Quelle und nach Workflow, die Liste der offenen und der erledigten Einträge. **Ein Eintrag im Fehler-Log wird in Airtable erledigt** (Tabelle `Fehler-Log`, Häkchen `Erledigt`), nicht hier.

**Alarmzentrale (#829):** Die Meldungen des Wächters (n8n, LiveKit, Stripe, Apify, Alarm-Workflow) stehen in der Karte „Alarmzentrale“ unter den Kacheln, mit Beginn, Dauer, Ende und Zustand. Ein Klick auf „Erledigt“, „Zuweisen“ oder „Notiz“ speichert die Änderung im Dashboard; das Protokoll nennt die angemeldete Person. Ein Telegram-Link `#alerts?entry=…` springt direkt zum Eintrag. Darunter stehen die Tagesberichte des Wächters, ältere Tage bleiben nachlesbar.

**Roter Balken auf jeder Seite (#895, deployt am 2026-12-30):** Er zeigt, wie viele wichtige Fehler nicht erledigt sind (kritisch und Fehler aus dem Fehler-Log, dazu die Meldungen des Wächters), und führt mit einem Klick zur Alarmzentrale. Er verschwindet erst, wenn alles erledigt ist. Tagsüber erinnert zusätzlich alle 4 Stunden eine Telegram-Nachricht.

## Seite „Termine“ (#833)

Unter **Verkauf → Termine** stehen Termine und Follow-ups an einer Stelle. Termine lassen sich mit Lead, Beginn, Dauer und Durchführung anlegen sowie verschieben, als erledigt markieren oder absagen; Follow-ups lassen sich verschieben, als gesendet markieren oder absagen. Jede Änderung fragt nach und steht im Fehler-Log mit Person und alt/neu. Termine außerhalb der Anrufzeiten und neue Termine für gesperrte Leads (DNC) werden mit verständlicher Meldung abgelehnt. Die Oberfläche zeigt keine Empfänger-E-Mail und keinen Agenten-Kontext.

## Seite „Auswertung“ (#834)

Unter **Auswertung** (`#evaluation`) steht ein Monat zur Wahl (Vorgabe: laufender Monat in der Zeitzone der Daten); verglichen wird mit dem Monat davor. Testdaten bleiben hier immer draußen; der Filter Alle / Echtdaten / Testdaten ändert die Seite nicht.

- **Bezahlte Abschlüsse** zählen nach dem Zahlungsdatum (`Bezahlt am`) und nur bei Status `paid`; dazu der Umsatz aus `Betrag erhalten`. **Ohne Zuordnung** steht sichtbar daneben: Das sind bezahlte Zahlungen, bei denen die Kette Zahlung → Angebot → Anruf → Agent fehlt oder ein Glied Testdaten trägt; sie werden nie über den Lead geraten. **Erstattet** (`refunded`) und **Falscher Betrag** (`amount_mismatch`) stehen getrennt und werden nicht gegengerechnet.
- **Nach Agent und Richtung** (ausgehend und eingehend getrennt): Anrufe im Anrufmonat, bezahlte Abschlüsse und Umsatz nach Zahlungsdatum sowie der Vormonat zum Vergleich. Die **Abschlussquote** zählt nach dem Monat des Anrufs: bezahlte Abschlüsse, deren zugeordneter Anruf in dem Monat liegt (auch wenn die Zahlung später kam), geteilt durch die Anrufe des Monats.
- **Noch offen:** Ein Anrufmonat gilt als noch offen, solange er läuft oder sein Ende weniger als 30 Tage her ist; dann können noch Zahlungen nachkommen. Ein **Rang** erscheint nur bei geschlossenem Monat und mindestens 30 Anrufen je Agent und Richtung, sonst steht dort „–“ mit Hinweis.
- **Verlauf:** die letzten sechs Anrufmonate mit Anrufen, Abschlüssen und Quote je Richtung; neuere Monate sind als „noch offen“ markiert.
- **Monatsspeicher (#838):** Voice Control merkt sich je Monat nur Summen (Anrufe, Abschlüsse, bezahlt/erstattet/falscher Betrag) je Agent, Richtung und Kampagne – keine Namen, Nummern, E-Mails oder Gesprächsinhalte. So bleiben Vergleich und Verlauf auch dann möglich, wenn Kontaktdaten nach der Löschfrist geleert sind. Späte Zahlungen und Erstattungen berichtigen den gespeicherten Monat beim nächsten Öffnen der Auswertung.
- **Anrufe hinter einer Zahl (#837):** Jede Zahl in Kacheln, Agententabelle und Verlauf lässt sich anklicken. Darunter erscheint die genaue Liste der gezählten Anrufe mit Dauer, Einwand, Antwortzeit, Tool-Fehlern, Prompt-Version und Angeboten; fehlende Messwerte stehen als „fehlt", nie als 0. Bei Zahlungszahlen steht daneben, wie viele Zahlungen ohne Anruf sind.
- **Anrufdetails (#837):** „Anruf öffnen" zeigt Zusammenfassung, Transkript, Link zur Auswertung in Langfuse, Angebote und Termine des Anrufs sowie alle Messwerte. Diese Inhalte werden erst beim Öffnen geladen; Summary und Transkript können Gesprächsinhalte und Personendaten enthalten (jedes Öffnen wird protokolliert). Das Transkript sehen auch hier nur Denis und Adel (#180, deployt am 2026-12-30).
- **Frage zur Auswertung (#841):** Die Karte ist da, aber noch nicht eingerichtet; dort steht „Diese Funktion ist noch nicht eingerichtet.“

## Seite „Preise und Ablauf“ (#840)

Unter **Verkauf → Preise und Ablauf** stehen die aktiven Kanäle, die alten Pakete und Einkaufspreise, die Fragen nach der Zahlung und die Einreichungen. Der Filter Alle / Echtdaten / Testdaten wirkt auf die Einreichungen. Ändern lässt sich nur der Verkaufspreis eines Kanals (`Verkaufspreis netto`), also der Preis, zu dem die Agentin verkauft. Pakete und Einkaufspreise sind Altbestand und nur noch Anzeige; den Einkaufspreis eines Kanals pflegst du in Airtable. Jede Änderung fragt nach und wird zuerst im Fehler-Log protokolliert. Ein Verkaufspreis unter dem Einkaufspreis wird abgelehnt. Ist eine aktive Frage noch Platzhalter, steht das auf der Seite: Das Formular nach der Zahlung ist dann für echte Kunden gesperrt. Eingereichte Angaben warten auf die Veröffentlichung und erscheinen auf der Startseite unter „Braucht dich“ mit einem Knopf hierher. Das Team setzt „veröffentlicht“ weiter in Airtable; die Seite schreibt nur Preise.

## Seite „Anrufzeiten und Leitungen“ (#846)

Deployt am 2026-12-30. Unter **Einstellungen → Anrufzeiten und Leitungen** lassen sich Anruftage, Anruffenster, Sperrtage, gleichzeitige Anrufe und Versuche je Lead lesen und ändern. Jede Änderung fragt vorher nach und steht mit altem und neuem Wert im Fehler-Log. Ungültige Werte lehnt die Seite ab, zum Beispiel Samstag und Sonntag oder ein Fensterende vor dem Beginn. Hat jemand den Wert inzwischen geändert, wird dein Speichern abgelehnt und du siehst den neuen Stand. Wählbetrieb, Testbetrieb, Zahlung und die Obergrenze der Leitungen ändert man hier nicht. Erlaubte Werte: [`dashboard/README.md`](../../dashboard/README.md), Abschnitt „Seite ‚Anrufzeiten und Leitungen‘“.

## Seite „Verbindungen“ (#845)

Deployt am 2026-12-30. Unter **Technik → Verbindungen** steht je System „Verbunden“ oder der nächste Schritt. „Verbunden“ heißt nur, dass ein lesender Abruf gerade geklappt hat. Die Seite ändert und sendet nichts.

## Seite „Texte“ (#839)

Unter **Einstellungen → Texte** lassen sich Leitfäden, Mail-Vorlagen und Marketing-Aussagen lesen und mit Vorschau bearbeiten. Die Vorschau der Mail-Vorlagen setzt bekannte Platzhalter mit fiktiven Beispieldaten ein; unbekannte Platzhalter werden genannt und verhindern das Speichern. Jede Änderung wird zuerst im Fehler-Log protokolliert und dann in Airtable geschrieben. **Bei einem aktiven Leitfaden gilt der neue Text ab dem nächsten Anruf für echte Kunden**, und die Version ändert sich dabei nicht; so geht es richtig: [01](01-kampagnen.md), Schritt 6. Den vorigen Stand holt „Vorigen Stand wiederherstellen“ zurück; ein weiterer Klick macht diese Wiederherstellung rückgängig (wechselt also zum vorher ersetzten Text). Hat jemand anderes den Text inzwischen geändert, wird dein Speichern abgelehnt und du lädst die Seite neu. Der Wortlaut bleibt deine Entscheidung; die Seite schreibt nur, was du bestätigst. Filter und Sprache ändern an den Texten nichts.

## Was Voice Control nicht kann

- Kampagnen testen, starten oder beenden, Rechtsgrundlage setzen, Aktionen ändern: im Airtable-Interface. Anlegen und Bearbeiten in Voice Control geht seit #831 (deployt am 2026-12-30).
- Vorschläge zu den Suchbegriffen annehmen oder ablehnen: in Airtable. Die Startseite zeigt die Karte „Vorschläge zu den Suchbegriffen“ mit der Zahl der offenen Vorschläge (#284); die Zahl kann bis zu 3 Stunden alt sein, die Karte nennt ihren Stand und führt zur Seite „Berufsgruppen“.
- Leads außerhalb der Prüfung freigeben oder sperren: in Airtable ([04](04-leads-rueckrufe-dnc.md)). Nur Leads in Prüfung lassen sich hier freigeben oder ablehnen (Abschnitt „Leads in Prüfung“, #288).
- Einen Abruf von Anzeigen starten: nur von Hand in n8n.
- Laufende Gespräche beenden: im LiveKit-Dashboard ([`kill-switch.md`](../runbooks/kill-switch.md)).
