# Voice Control: Auftrag für das UX- und Oberflächen-Design

- **Stand:** 2026-12-29, `main` `52d7882e`, im Browser mit Testdaten angesehen (1440 px dunkel, 375 px hell).
- **Zweck:** Diese Datei ist ein fertiger Auftrag für einen Design- oder Coding-Agenten. Sie sagt, was Voice Control kann, welche Daten es hat, was heute stört und wie das Ergebnis geprüft wird.
- **Status:** Auftrag, keine Entscheidung. Den Entwurf wählt der Owner (Denis), bevor Code entsteht.

## So benutzt du die Datei

1. Dem Agenten Zugriff auf das Repo geben (nur Branch und Pull Request, kein Deploy).
2. Diesen Satz schicken: **„Lies `docs/design/voice-control-ux.md` und führe Phase 1 aus. Halte danach an.“**
3. Bericht und Entwürfe ansehen, eine Richtung wählen, dann Phase 3 freigeben.

Hat der Agent keinen Zugriff auf die Repos, reichen diese Datei, das Bild `bilder/farbrichtung.png` und Bilder der Seiten mit Testdaten für Phase 1 und 2. Nie Bilder mit echten Kundendaten weitergeben.

---

## Auftrag

Du bist Produktdesigner und Frontend-Entwickler. Überarbeite die Oberfläche von **Voice Control**, damit eine Person ohne Technikwissen in 10 Sekunden erkennt, ob alles läuft, was sie entscheiden muss und wo sie klickt. Jede Funktion bleibt erhalten. Ändere nur die Oberfläche, nicht die Regeln dahinter.

Voice Control ist das Dashboard für einen KI-Telefonverkauf: Eine Sprach-Agentin ruft Firmen mit offenen Stellen an und verkauft Stellenanzeigen. „Voice Control“ ist der Name, keine Sprachsteuerung.

### Wer benutzt es

| Person | Braucht vor allem | Gerät |
| --- | --- | --- |
| Owner, kein Techniker | Läuft es? Was muss ich entscheiden? Wie viel wurde verkauft? | Handy und Rechner |
| Betreuer der Technik | Was ist kaputt, seit wann, wo behebe ich es? | Rechner |

### Die wichtigsten Aufgaben, nach Häufigkeit geordnet

1. Prüfen, ob angerufen wird, und wenn nicht, warum.
2. Offene Entscheidungen abarbeiten.
3. Im Notfall alle Anrufe stoppen: auf jeder Seite, auch am Handy, ohne zu scrollen.
4. Ergebnis sehen: Anrufe, Angebote, Zahlungen, je Kampagne und je Monat.
5. Kampagne anlegen, ändern, pausieren.
6. Firma suchen, Verlauf lesen, anlegen, ändern.
7. Ein Gespräch nachlesen und verstehen, warum es gut oder schlecht lief.
8. Preise, Texte, Anrufzeiten und Leitungen ändern.
9. Störung finden und verstehen.

## Was es heute kann

Alle Seiten, die Daten und die Aktionen. Quelle: [`dashboard/README.md`](../../dashboard/README.md) und der Code. Prüfe die Liste in Phase 1 gegen den aktuellen Stand und ergänze sie.

| Bereich → Seite | Adresse | Zeigt | Kann ändern |
| --- | --- | --- | --- |
| Start | `#overview` | Zustand in einem Satz, Leitungen, „Braucht dich“, Zahlen von heute, Leads in Prüfung, gesperrte Leads, Vorschläge, Systeme live, Anrufe je Tag, Ergebnisse, Warteliste, Angebote, Zahlungen, Leads nach Status, Gesprächsqualität, Fehler-Log | Wählbetrieb, Leitungen, Kampagne pausieren/fortsetzen, Scraping je Regel, Hormon-Modul, Lead freigeben/ablehnen |
| Verkauf → Kampagnen | `#campaigns` | je Kampagne Zustand, Zeitraum, Leads, Anrufe, Quote, Angebote, Zahlungen, Limits, Kosten, Aktionen; Kosten und Budget im Monat | anlegen (immer Entwurf), bearbeiten, pausieren/fortsetzen, aus Datei anlegen |
| Verkauf → Leads | `#leads` | Suche, Filter, Status, Kampagne, Verlauf, Herkunft (Stellenanzeigen) | anlegen, bearbeiten, zurück in die Prüfung |
| Verkauf → Termine | `#schedule` | Termine und Follow-ups | anlegen, verschieben, erledigen, absagen |
| Verkauf → Preise und Ablauf | `#pricing` | Kanäle, alte Pakete, Fragen an den Kunden, Einreichungen | Verkaufspreis je Kanal |
| Gespräche | `#calls` | die neuesten Anrufe mit Ergebnis, Dauer, Agent; Transkript, wenn vorhanden | nichts |
| Auswertung | `#evaluation` | bezahlte Abschlüsse, Umsatz, Vergleich der Agenten, Quote, Verlauf über sechs Monate; hinter jeder Zahl die Anrufe | Monat wählen |
| Einstellungen → Texte | `#texts` | Leitfäden, Mail-Vorlagen, Werbeaussagen, Vorschau | speichern, vorigen Stand zurückholen |
| Einstellungen → Anrufzeiten und Leitungen | `#settings` | Tage, Uhrzeiten, Sperrtage, gleichzeitige Anrufe, Versuche | dieselben Werte |
| Technik → Lead-Suche | `#scraping` | Abrufe, Kosten, Regeln und Grenzen | nichts (Schalter steht auf Start) |
| Technik → Fehler und Alerts | `#alerts` | offene und erledigte Einträge, Alarmzentrale, Tagesberichte | nichts |
| Technik → Berufsgruppen | `#jobgroups` | Monatsbericht, Vorschläge, Suchbegriffe | nichts |
| Technik → Verbindungen | `#setup` | je System „Verbunden“ oder nächster Schritt | nichts |

**Auf jeder Seite:** „Anrufe stoppen“, Datenstand, angemeldete Person, Filter Alle/Echtdaten/Testdaten, Aktualisieren, Sprache (Deutsch, Englisch, Bosnisch), hell/dunkel, Hinweis „Testbetrieb“.

**In Arbeit, Platz einplanen, nichts erfinden:** eigener Login (#830), Fragen an die Zahlen (#841), n8n-Workflows schalten (#842), Zurücksetzen auf eine ältere Version (#843), Diagnose durch einen Agenten (#844). Lies den aktuellen Code dazu. Nachtrag 2026-12-30: Der Dashboard-Teil aller fünf ist deployt, aber noch nicht eingerichtet oder freigegeben.

### Woher die Daten kommen

| Quelle | Inhalt | Wie frisch |
| --- | --- | --- |
| Airtable | Leads, Firmen, Kampagnen, Anrufe, Angebote, Zahlungen, Preise, Texte, Fehler-Log | höchstens einmal je Minute gelesen |
| LiveKit, n8n, Stripe, Apify | Zustand der Dienste | live, mit Zwischenspeicher |
| Cloudflare KV und R2 | Verlauf der Störungen, Monatssummen, Transkripte | beim Öffnen |

Zeige immer, von wann die Daten sind. Fehlt ein Wert, steht „fehlt“ oder ein Strich, nie 0.

## Regeln, die bleiben

1. **„Anrufe stoppen“** steht auf jeder Seite, wirkt sofort und wartet auf nichts.
2. Jede andere Änderung fragt nach, nennt die Folge und steht vorher im Protokoll.
3. Aktionen, die echte Anrufe auslösen oder Geld kosten, sagen das deutlich.
4. **Nicht anrufen (DNC) geht immer vor.** Die Oberfläche bietet nie einen Weg daran vorbei.
5. Telefonnummer, E-Mail und Ansprechpartner gehen nicht an die Oberfläche, nur „vorhanden“ oder „fehlt“. Schlüssel und Fehlertexte der Anbieter auch nicht.
6. Testdaten bleiben überall als „Test“ erkennbar.
7. Hat jemand anderes inzwischen geändert, wird nichts überschrieben. Der Konflikt wird erklärt, die Eingabe bleibt stehen.
8. Schnittstellen (`/api/…`), Prüfungen im Server und Airtable-Felder bleiben unverändert. Einzige Ausnahme: die Erlaubnis für eigene Schriften (Abschnitt „Aussehen“). Braucht ein Entwurf neue Daten, ist das ein eigener Vorschlag.
9. Kein Framework und keine neue Abhängigkeit. Heute sind es HTML, CSS und JavaScript ohne Build-Schritt; das genügt.
10. Jeder Text steht in drei Sprachen in `dashboard/public/i18n.js`.

## Was heute stört

Selbst gesehen oder gemessen am Stand oben, mit Testdaten. Die Handy-Höhen gelten für 375 × 812 px.

### Zuerst beheben

| Befund | Beleg | Richtung |
| --- | --- | --- |
| **Falscher Hinweis auf jeder Seite.** Unten steht, die Ansicht ändere nichts und der Live-Stand von n8n und LiveKit komme mit „Stufe 2“. Beides gibt es längst | Text `foot.scope` | Satz entfernen oder berichtigen |
| **Knopf, der nur einen Fehler bringt.** Die Karte „Steuerung“ zeigt „Fortsetzen“ auch bei Kampagnen im Zustand Test oder Entwurf. Der Server lehnt das ab | `status_transition_not_allowed` in `control.ts` | Knopf nur zeigen, wenn er wirkt; sonst sagen, was stattdessen zu tun ist |
| **Dringendes fehlt in „Braucht dich“.** Vier Kunden warten auf einen Rückruf, ihr Lead ist aber gesperrt. Das steht nur weit unten in der Warteliste | Startseite, Karte „Warteliste“ | nach oben, mit Weg zur Lösung |
| **Zahl passt nicht zum Inhalt.** „5 Punkte warten“, gemeint sind fünf Arten mit zusammen 13 Einträgen | Startseite | Einträge zählen, nicht Arten |
| **Tabelle abgeschnitten.** In der „Prüfliste“ fehlt bei 1440 px der rechte Rand, „Erreicht“ bricht mitten im Wort um | Startseite | weniger Spalten oder ganze Breite |

### Danach verbessern

| Befund | Beleg | Richtung |
| --- | --- | --- |
| Startseite zu voll und doppelt: 24 Überschriften, „Leads in Prüfung“, „Prüfliste“ und „Vorschläge“ stehen als Hinweis und noch einmal als Karte | 2.801 px hoch am Rechner, etwa 7 Bildschirme am Handy | Start zeigt nur Zustand, Entscheidungen, Tageszahlen. Der Rest zieht auf seine Fachseite |
| Schalter liegen am falschen Ort: Kampagnen und Scraping werden ganz unten auf Start geschaltet statt auf ihrer Seite | Karte „Steuerung“ | Schalter dorthin, wo man das Ergebnis sieht |
| Kampagnen: Zahlen stehen in der Tabelle und noch einmal in hohen Karten, viele Zeilen sind 0 oder „keine eigene Grenze“ | 2.645 px, am Handy 7,6 Bildschirme | eine Liste, Einzelheiten erst nach Klick |
| Gespräche: eine lange Liste ohne Suche oder Filter | 76 Anrufe, am Handy fast 22 Bildschirme | filtern nach Ergebnis, Kampagne und Zeitraum; seitenweise |
| Leads: 54 Zeilen am Stück, das Formular zum Anlegen steht darunter | 3.442 px hoch | seitenweise; Anlegen über einen Knopf oben |
| Fachwörter ohne Erklärung: „Dispatcher“, „SIP 408“, „Quell-Lauf“, „Eligibility“, „Schlüssel fehlt im Worker“ | mehrere Seiten | Alltagssprache zuerst, Technik zum Aufklappen |
| Kleine Schrift: am häufigsten 13 und 12,5 px, teils 11 px | `styles.css` | Text mindestens 14 px, am Handy 16 px in Eingabefeldern |
| Bedienelemente am Handy zu niedrig: auf Kampagnen und Auswertung sind alle unter 44 px hoch | gemessen, 12 und 46 Elemente | Ziel 44 px |
| Handy-Navigation bricht im Wort um: „Gespräch-e“, „Auswertu-ng“ | Leiste unten | kürzere Namen oder fünf statt sechs Punkte |
| Kopf am Handy: Titel, Stopp-Knopf, Stand, Filter, Sprache und Design füllen etwa ein Drittel des Bildschirms | Startseite | Sprache und Design in ein Menü |
| Rückfragen sind einfache Browser-Fenster | `window.confirm` | eigener Dialog mit Folge, altem und neuem Wert |
| Die Navigation mischt Aufgaben und Technik; „Lead-Suche“ gehört zum Verkauf, steht aber unter Technik | Seitenleiste | nach Aufgaben ordnen |

**Gut, behalten:** Zustand in einem Satz, „Braucht dich“ als Idee, Zahlen mit Bezug („6 von 12 mit Ergebnis“), Zustände mit Symbol und Text statt nur Farbe, Tabelle hinter dem Diagramm, Karten statt Tabellen am Handy, hell und dunkel.

## Zielbild

Ein Vorschlag als Startpunkt. Du darfst ihn mit Begründung verbessern.

| Bereich | Beantwortet | Enthält |
| --- | --- | --- |
| **Heute** | Läuft es? Was muss ich tun? | Zustand mit Grund, Entscheidungen nach Dringlichkeit, höchstens vier Tageszahlen mit Vergleich |
| **Verkauf** | Wen rufen wir an, womit? | Kampagnen, Leads, Termine, Lead-Suche |
| **Gespräche** | Was wurde gesagt? | Liste mit Filter, Transkript, Qualität |
| **Ergebnisse** | Was hat es gebracht und gekostet? | Abschlüsse, Umsatz, Kosten, Vergleich |
| **Einstellungen** | Wie soll es arbeiten? | Preise, Texte, Anrufzeiten, Berufsgruppen |
| **Technik** | Was ist kaputt? | Störungen, Systeme, Verbindungen, Workflows |

Grundsätze:

- **Eine Aufgabe je Ansicht.** Übersicht zuerst, Einzelheiten auf Klick.
- **Entscheidungen immer gleich aufgebaut:** Was ist los? Warum? Was passiert, wenn ich klicke? Dann die Knöpfe.
- **Eine Hauptaktion je Ansicht.** Rot nur für Stopp und Gefahr. Farbe nie als einziges Zeichen.
- **Zahlen mit Zeitraum, Einheit und Vergleich.** Balken beginnen bei null. Zahlen in Tabellen rechtsbündig.
- **Sprache:** kurze Sätze, du-Form, ein Wort je Sache. „Anrufe laufen“ statt „Dispatcher aktiv“.
- **Aussehen:** wie im Abschnitt „Aussehen“ beschrieben.
- **Zustände für jede Ansicht:** lädt, leer (mit nächstem Schritt), Fehler (mit Ausweg), veraltet, keine Berechtigung, gespeichert, Konflikt.
- **Barrierefrei nach WCAG 2.2 AA:** Kontrast, sichtbarer Fokus, alles per Tastatur, richtige Überschriften und Beschriftungen, weniger Bewegung auf Wunsch.

## Aussehen

Vorgabe des Owners (2026-12-29): Richtung [`dsactivi-2/CI-Desings`](https://github.com/dsactivi-2/CI-Desings), aber **etwas dunkler als dort, nicht ganz dunkel**.

![Farbrichtung: abgedunkelte Vorlage aus CI-Desings, Beispieldaten](bilder/farbrichtung.png)

Das Bild zeigt die Vorlage „Analytics“ mit den Farben unten. Es zeigt Farbe und Ruhe, nicht den Inhalt von Voice Control.

**Zuerst lesen** (dort `main`, geprüft am Stand `c92eb27`):

- `AGENTS.md` und `brands/activi/activi-ai/products-ux/UX-GUIDE.md`: Für Produktoberflächen gilt die Variante Helltürkis, nicht das dunkelblaue Markenpaket.
- Vorbilder unter `products-ux/`: `agent-builder/dashboard.html` (Tabelle, Navigation), `agent-builder/analytics.html` (Zahlen, Diagramm), `activi-voice/call-history.html` und `transcript.html` (Gespräche).
- Farben: `approved/tokens/design-tokens.css`. `concepts/` ist keine Freigabe.

Übernehmen: Seitenleiste mit Linien-Icons und Text, aktive Zeile mit schmaler Kante, eine gemeinsame Zahlenleiste statt Einzelkacheln, dünne Trennlinien, eine Hauptaktion je Ansicht. Outfit 570 für Titel, Inter für Text, JetBrains Mono für Uhrzeiten und Kennungen. Schriften samt Lizenz als eigene Dateien einbinden, nicht von fremden Servern laden. Der Server erlaubt heute keine Schriftdateien: In `dashboard/src/index.ts` braucht die `Content-Security-Policy` dafür `font-src 'self'`, sonst nichts. Eingebettete Styles und Skripte bleiben gesperrt.

### Farben für die Standardansicht

Gemischt aus den vorhandenen Markenfarben, keine neue Grundfarbe:

| Rolle | Wert | Ergibt |
| --- | --- | --- |
| Umgebung | `color-mix(in srgb, #167898 26%, white)` | `#C2DCE4` |
| Karten und Seitenleiste | `color-mix(in srgb, #167898 7%, white)` | `#EFF6F8` |
| Aktive Zeile, Marken | `color-mix(in srgb, #167898 17%, white)` | `#D7E8ED` |
| Linien | `color-mix(in srgb, #167898 38%, white)` | `#A6CCD8` |
| Text | Graphit | `#404041` |
| Begleittext | `color-mix(in srgb, #404041 90%, white)` | `#535354` |
| Links, Fokus, aktive Icons | Petrol dunkel | `#006E7A` |
| Hauptaktion | Cyan mit dunkler Schrift | `#22DAE8` mit `#07182C` |

Gerechneter Kontrast: Text 7,2:1 auf der Umgebung und 9,5:1 auf Karten, Begleittext 5,4:1 und 7,0:1, Hauptaktion 10,4:1.

Dabei beachten:

- **Cyan nie allein als Zeichen.** Auf Karten hat es nur 1,6:1. Diagramme, Balken und Fokusrahmen bekommen Petrol (`#167898` auf Karten 4,6:1, sonst `#006E7A`). Das weicht bewusst von der Vorlage ab.
- **Farbige Schrift** (Links, Fehler) nur auf Karten; auf der Umgebung liegt sie teils unter 4,5:1.
- **Dunkelansicht** bleibt wählbar: Graphit statt Dunkelblau, Karten etwas heller als der Grund. Ohne Wahl startet die Standardansicht.
- **Rot** bleibt „Anrufe stoppen“ und Gefahr vorbehalten.
- **Logo offen:** „Voice Control“ steht nicht in der Produktliste von CI-Desings. Den Namen als Text setzen und den Owner fragen, ob das Activi-Zeichen dazukommt. Kein eigenes Logo erfinden.

**Stand 2026-12-30:** Farben, Schriften, Icons der Seitenleiste, aktive Zeile und gemeinsame Zahlenleiste sind auf Wunsch des Owners schon im Quelltext umgesetzt (`dashboard/public/styles.css`). Offen bleibt der Umbau der Seiten selbst (Phasen 1 bis 3).

![Voice Control im neuen Aussehen, Startseite mit Testdaten](bilder/voice-control-start.png)

In Phase 2 den Startentwurf in zwei Helligkeiten zeigen: mit diesen Werten und eine Stufe dunkler.

## Ablauf

### Phase 1: Prüfen, nichts ändern

1. Lies `AGENTS.md`, `dashboard/README.md`, `docs/handbuch/02-voice-control.md`, ADR-0019, ADR-0029 und die Vorgaben im Abschnitt „Aussehen“.
2. Starte das Dashboard mit Testdaten (im Ordner `dashboard/`):
   ```bash
   npm ci && cp .dev.vars.example .dev.vars
   npm run mock                                              # Terminal 1
   npm run dev -- --var AIRTABLE_WRITE_TOKEN:lokal           # Terminal 2, http://localhost:8787
   ```
3. Öffne jede Seite bei 1440, 768 und 375 px, hell und dunkel, nur mit Tastatur, dazu leer und mit Fehler (`MOCK_FAIL`, siehe README).
4. Gehe die neun Aufgaben oben durch und zähle Klicks und Bildschirme.
5. Liefere: geprüfte Funktionsliste, Befunde nach Schwere mit Bild und Fundstelle, Abweichungen von dieser Datei.

**Anhalten und auf den Owner warten.**

### Phase 2: Entwerfen, noch kein Produktcode

1. Seitenplan: Welche Funktion liegt künftig wo? Eine Tabelle alt → neu, in der jede Zeile der Funktionsliste vorkommt.
2. Zwei unterscheidbare Richtungen für „Heute“, je am Rechner und am Handy, als anklickbare HTML-Seite mit Testdaten.
3. Für die gewählte Richtung: Kampagnen, Leads, Gespräche, ein Änderungsdialog und die Zustände leer, Fehler, Konflikt.
4. Bausteine festlegen: Schriftgrößen, Abstände, Farben, Knöpfe, Karten, Tabellen, Dialog, Hinweise.
5. Zu jeder Entscheidung ein Satz Begründung. Eine Empfehlung nennen.

**Anhalten. Der Owner wählt.**

### Phase 3: Bauen, in kleinen Pull Requests

1. Falsche Texte und Knöpfe berichtigen (Tabelle „Zuerst beheben“).
2. Bausteine und Navigation.
3. „Heute“.
4. Danach je Pull Request eine Seite, in der Reihenfolge der Aufgaben.

Jeder Pull Request folgt `AGENTS.md`, enthält Bilder vorher/nachher (nur Testdaten) und lässt alte Adressen wie `#campaigns` weiter funktionieren. Texte im Handbuch und die Bilder dort werden mitgeführt. Kein Deploy: Das ist eine eigene Freigabe.

## Fertig ist es, wenn

- [ ] jede Funktion aus der Liste noch da und erreichbar ist
- [ ] „Anrufe stoppen“ auf jeder Seite bei 375 px ohne Scrollen erreichbar ist
- [ ] „Heute“ am Rechner (1440 × 900) Zustand, Entscheidungen und Tageszahlen ohne Scrollen zeigt
- [ ] jede offene Entscheidung von „Heute“ mit höchstens zwei Klicks erreichbar ist
- [ ] keine Seite seitlich scrollt oder Text abschneidet (375, 768, 1440 px)
- [ ] kein sichtbarer Knopf nur zu einer Ablehnung führt
- [ ] eine Person ohne Vorwissen die Aufgaben 1 bis 5 ohne Hilfe löst
- [ ] Farben, Schriften und Aufbau zu CI-Desings passen, etwas dunkler wie oben festgelegt
- [ ] Kontrast und Tastatur auf jeder Seite geprüft sind
- [ ] alle Texte in drei Sprachen vorhanden sind
- [ ] `npm run check` grün ist; Tests, die das alte Aussehen festhalten (`test/design.test.ts`), werden bewusst angepasst, Tests zu Sicherheit und Datenschutz nicht
- [ ] die Browser-Konsole ohne Fehler bleibt

## Wo der Code liegt

| Datei | Inhalt |
| --- | --- |
| `dashboard/public/index.html` | Aufbau aller Seiten |
| `dashboard/public/styles.css` | Farben und Gestaltung |
| `dashboard/public/app.js` | Startseite, Steuerung, gemeinsame Funktionen |
| `dashboard/public/pages.js` | übrige Seiten und Navigation |
| `dashboard/public/campaign-edit.js`, `lead-edit.js`, `import.js` | Formulare |
| `dashboard/public/i18n.js` | alle Texte |
| `dashboard/test/` | Tests, auch für die Oberfläche |

## Nicht geprüft

768 px, Tastatur, Kontrast, Vorlesesoftware, leere Seiten und Fehlerzustände. Die Befunde stammen aus einem Durchgang mit Testdaten, nicht aus einem Test mit Nutzern. Das gehört in Phase 1.
