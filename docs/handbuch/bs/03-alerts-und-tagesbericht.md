# 03 Alarmi, dnevni izvještaj i hitno zaustavljanje

- **Stanje:** 2026-12-23, `main` `719ce9e`; alarmi i hitno zaustavljanje po kampanji ponovo provjereni 2026-12-25 (`main` `73c453f`).
- **Izvori:** [`alert.ts`](../../../n8n/workflows/src/alert.ts), [`tagesbericht.ts`](../../../n8n/workflows/src/tagesbericht.ts), [`fehler-stopp.ts`](../../../n8n/workflows/src/fehler-stopp.ts), [`watch.ts`](../../../dashboard/src/watch.ts), [`n8n/workflows/README.md`](../../../n8n/workflows/README.md) (pregled), [`n8n/workflows/CHRONIK.md`](../../../n8n/workflows/CHRONIK.md) („Berichte und Hinweise je Kampagne“), [`kill-switch.md`](../../runbooks/kill-switch.md), [`incident.md`](../../runbooks/incident.md), [`kampagnen-betrieb.md`](../../runbooks/kampagnen-betrieb.md) odjeljak 4.

Poruke u Telegramu i napomene o greškama su na njemačkom. Ova stranica ih navodi na njemačkom i objašnjava na bosanskom.

## Gdje stižu poruke

| Put | Stanje |
| --- | --- |
| Telegram-grupa „StepSales Telegram“ (bot @Verena_StepSales_bot) | stiže |
| E-mail na `Config.alarm_email` | **danas ne stiže:** u n8n-u nedostaje prijava za Gmail, grana za mail ne uspijeva |
| Voice Control | dnevnik grešaka na početnoj stranici i stranica „Greške i alarmi“ (deployano od 2026-12-14) |

Izvor: [`n8n/workflows/README.md`](../../../n8n/workflows/README.md), redovi „Alert“ i „Tagesbericht“ u pregledu.

## Alarm

n8n workflow „StepSales – Alert“ radi **svakih 10 minuta, danju i noću** (aktivan od 2026-12-03). Po pokretanju šalje **jednu** poruku, i to samo ako ima nešto novo.

**Izgled:**

```
StepSales: 2 Fehler (1 kritisch)

🔴 Kill-Switch ausgelöst · 10.12. 21:02 – AUTO-STOP …
🟠 [TEST] Anruf ohne Ergebnis · <Call-ID> – Agent hat kein Ergebnis gemeldet; Lead zur Prüfung gesperrt.

Dashboard: https://vc.activi.io
```

Na bosanskom: „2 greške (1 kritična)“, „Kill-switch aktiviran“, „Poziv bez ishoda – agent nije prijavio ishod; lead blokiran radi provjere“.

- 🔴 = kritično, 🟠 = greška. `[TEST]` = odnosi se na testne podatke.
- Prijavljuju se otvoreni unosi u dnevniku grešaka s nivoom `error` ili `critical` za koje još nije bilo alarma. Upozorenja (`warn`) i informacije **ne** stižu kao alarm; one stoje u dnevnom izvještaju i u Voice Controlu.
- Uz to alarm sam prepoznaje tri slučaja i upisuje ih u dnevnik grešaka: kill-switch automatski aktiviran, mail nije uspio, poziv bez ishoda. Četvrti je došao uz #536 (u n8n-u od 2026-12-22): „Dispatcher läuft nicht“ (dispečer ne radi); djeluje samo kada je pozivanje uključeno i u vrijeme za pozive. Peti uz #223 (u n8n-u od 2026-12-22): „Kostendeckel erreicht“ (dostignuta gornja granica troškova) pri preuzimanju novih oglasa, jedna poruka po pravilu za leadove i mjesecu; „Lead-Quellen (TheirStack)“ je trenutno neaktivan, pa do tada nema takve poruke. Šesti uz #669 (preuzeto u n8n, „Alert“ je aktivan): „Agentin stumm“ (agentica šuti) kod dolaznog poziva.
- „Fehler der Agentin“ (greška agentice, #697) u dnevnik grešaka upisuje „Agent-Tools“; ta grana je u n8n-u od 2026-12-23, a „Agent-Tools“ je aktivan od istog dana (pročitano u n8n-u); agenti rade u web-testu.
- Najviše 20 redova po poruci (`Config.alert_max_items`), ostatak: „… und N weitere im Fehler-Log.“ (… i još N u dnevniku grešaka).
- Alarm svaki unos prijavljuje **jednom**. Ostaje otvoren dok neko u Airtableu ne postavi `Erledigt`; do tada Voice Control podsjeća svaka 4 sata između 8 i 20 sati jednom zbirnom porukom 🔔 (#895, deployano 2026-12-30).
- Izuzetak (#1090; važi čim oba workflowa u n8n-u budu povezana s „Fehler-Meldung“): ako se „Nach Zahlung“ ili „Angaben-Formular“ istog dana prekine više puta, za to stiže samo **jedan** alarm. Ostali prekidi stoje u dnevniku grešaka s oznakom „Alarm na čekanju“. Tek kada su prijavljeni redovi riješeni, sljedeće pokretanje zajedno prijavljuje preostale („… Läufe im Fehler-Log“, pokretanja u dnevniku grešaka).

### Nadzornik: alarm kada zakaže sam alarm

Deployano 2026-12-23 s verzijom `b96c7e06` (#696). „Alert“ radi u n8n-u i čita iz Airtablea; ako jedno od toga zakaže, on šuti. Zato Voice Control svakih 5 minuta provjerava izvana i sam piše u Telegram-grupu („StepSales Wächter“): 🔴 pri ispadu, ✅ kada opet radi. Provjereno u logu Workera i probnom porukom; stranica nakon prijave nije provjerena. Šta tada uraditi: [`dashboard.md`](../../runbooks/dashboard.md), „Wächter“.

### Šta uraditi kod kojeg alarma

| Alarm (početak reda) | Značenje | Šta uraditi |
| --- | --- | --- |
| 🔴 **Kill-Switch ausgelöst** (kill-switch aktiviran) | Greška u workflowu Dispatcher, Ergebnisabgleich (usklađivanje ishoda) ili Agent-Tools automatski je zaustavila pozivanje (`dial_enabled` = `false`) | Ništa ne uključujte. Uzrok stoji u Airtableu `Config` → red `dial_enabled` → `Beschreibung` (`AUTO-STOP <vrijeme>: <workflow> / <node>: <greška>`). Postupak: [`kill-switch.md`](../../runbooks/kill-switch.md), „Ursache prüfen“ i „Wieder freigeben“ |
| 🔴 **Zahlung abgebrochen** (uplata prekinuta; #895) | Račun ili obrada uplate tehnički nije uspjela. Pozivi se nastavljaju | Otvorite pokretanje u n8n-u (link ili broj pokretanja u poruci); u Stripeu provjerite da li je račun kreiran i poslan; nadoknadite, zatim u Airtableu postavite `Erledigt` |
| 🔴 **Nach Zahlung abgebrochen** (prekid nakon uplate), **Angaben-Formular abgebrochen** (prekid formulara za podatke; #1073; u n8n-u još nije povezano) | Nakon uplate neki korak nije uspio ili podaci kupca nisu obrađeni. Pozivi se nastavljaju | U dnevniku grešaka pogledajte **sve** redove tog dana s ovim početkom, nadoknadite što je ostalo, zatim za svaki postavite `Erledigt` |
| 🟠 **Dispatcher läuft nicht** (dispečer ne radi; #536, u n8n-u od 2026-12-22; djeluje samo kada je pozivanje uključeno) | Pozivanje je uključeno i vrijeme je za pozive, ali se dispečer nije javio više od 10 minuta. Ne zove se. Stiže jednom dnevno | Pogledajte u n8n-u da li je „StepSales – Dispatcher“ aktivan i šta pokazuju posljednja izvršavanja: [`kill-switch.md`](../../runbooks/kill-switch.md), „Dispatcher läuft nicht“ |
| 🟠 **Kostendeckel erreicht** (dostignuta gornja granica troškova; #223, u n8n-u od 2026-12-22) | Pravilo za leadove potrošilo je svoju mjesečnu granicu i do kraja mjeseca ne preuzima nove oglase. Postojeći leadovi se i dalje zovu. Stiže jednom po pravilu i mjesecu, pri prvom pokretanju koje granica spriječi | Ništa, ako je tako željeno: u novom mjesecu nastavlja se samo. Inače Denis odlučuje o višoj granici (Airtable, `Lead-Regeln`, `Kostendeckel USD je Monat`) |
| 🟠 **Kostendeckel zu niedrig** (granica troškova preniska; #223, u n8n-u od 2026-12-22) | Granica troškova po pokretanju nije dovoljna ni za jedan oglas; pravilo ne preuzima ništa | Denis odlučuje o vrijednosti (Airtable, `Lead-Regeln`, `Kostendeckel USD je Lauf`) |
| 🟠 **Anruf ohne Ergebnis** (poziv bez ishoda) | Razgovor je završio, a ishod nije spremljen. Lead je blokiran radi provjere | Pogledajte lead na listi za provjeru ([04](04-leads-rueckrufe-dnc.md)). Ako se ponavlja: prijavite u issueu |
| 🟠 **Agentin stumm** (agentica šuti; #669, u n8n-u od 2026-12-22) | Kod dolaznog poziva agentica nije ništa rekla, a pozivalac je prekinuo najranije 8 sekundi nakon spajanja. Lead i dogovoreni povratni poziv ostaju nepromijenjeni | Sami nazovite i provjerite govori li agentica. Ako se ponavlja: pogledajte logove agenta ([`incident.md`](../../runbooks/incident.md)) i prijavite u issueu |
| 🟠 **Fehler der Agentin** (greška agentice; #697, u n8n-u od 2026-12-23; agenti u web-testu) | Tokom razgovora došlo je do tehničke greške, npr. „the model did not start speaking“ ili „dial failed“. Razgovor je svejedno mogao proći dobro | Jednokratno: pogledajte ishod poziva. Ako se ista poruka ponavlja: pogledajte LiveKit logove za Call-ID ([`incident.md`](../../runbooks/incident.md)) i prijavite u issueu |
| 🟠 **Mail fehlgeschlagen** (mail nije uspio) | Mail kupcu nije poslan | Tabela `Follow-ups`, kolona `Fehler`. Dok u n8n-u nedostaje Gmail, to je očekivano |
| 🟠 **Versand unklar** (slanje nejasno; #891, u n8n-u od 2026-12-29) | Nejasno je da li je mail poslan (istek vremena kod Gmaila ili spremanje nakon toga nije uspjelo). Ne šalje se ponovo sam | Pogledajte u Gmailu pod „Poslano“. Ako je poslan: follow-up postavite na `sent`. Ako nije: postavite na `failed`, tada se smije ponovo poslati |
| 🟠 **Leitfaden fehlt** (nedostaje vodič) | Kampanja koja traje nema važeći aktivan vodič; njeni leadovi se ne zovu | Provjerite vodič ([01](01-kampagnen.md), korak 6) |
| 🟠 **Kampagne ungültig** (kampanja neispravna) | Obavezan podatak kampanje nedostaje ili je neispravan; poruka kaže koji | Ispravite podatak ([01](01-kampagnen.md), korak 2) |
| drugi 🔴 / 🟠 | greška iz nekog workflowa | Pročitajte poruku, pogledajte u Voice Controlu, u nedoumici [hitno zaustavljanje](#hitno-zaustavljanje) i issue |

„Leitfaden fehlt“ i „Kampagne ungültig“ pronalazi dnevni izvještaj (u n8n-u od 2026-12-14), i kada je pozivanje isključeno. Zato ne stižu odmah, nego sa sljedećim izvještajem (radnim danom u 07:30).

### Rješavanje unosa

1. Uzrok je otklonjen.
2. Airtable → tabela `Fehler-Log` → unos → postavite kvačicu **`Erledigt`** (riješeno).

Bez `Erledigt` unos ostaje otvoren u Voice Controlu i broji se u dnevnom izvještaju pod „offen insgesamt“ (ukupno otvoreno). Ako se isti slučaj ponovi dok je stari unos otvoren, kod napomena po kampanji **ne** nastaje novi unos.

## Dnevni izvještaj

n8n workflow „StepSales – Tagesbericht“ stiže **od ponedjeljka do petka u 07:30** (Europe/Berlin), ponedjeljkom za period od petka do nedjelje. On samo čita.

**Izgled danas (u n8n-u):**

```
StepSales – Tagesbericht 09.12.2026

Anrufe: 12 (+1 Test) · davon eingehend 2
Gespräche: 3 · Ø 4:12 min
Ergebnisse: no_answer 5, voicemail 3, offer_promised 1, …
Angebote: 1 · 1.490,00 € netto
Zahlungen: 0
Fehler: 0 kritisch, 1 Fehler, 2 Warnungen · offen insgesamt: 1
```

Redovi znače: pozivi (od toga dolazni), razgovori s prosječnim trajanjem, ishodi, ponude s neto iznosom, uplate, greške (kritično, greške, upozorenja, ukupno otvoreno). Brojevi su primjeri. „(+N Test)“ znači: toliko testnih podataka dodatno, nisu u glavnom broju. „offen insgesamt“ broji otvorene unose nivoa Greška i Kritično bez testnih podataka.

**Otvorena pitanja (#611, u n8n-u od 2026-12-24):** Ako agentica nije mogla odgovoriti na pitanje, ono stoji uz poziv u polju `Offene Fragen`. Dnevni izvještaj navodi nova pitanja iz perioda jednom, najviše 10 (`Offene Fragen (neu im Zeitraum):`), u cijelosti i bez skraćivanja na 300 znakova. Agentica ne treba navoditi imena; kod uklanja linkove (i gole domene) i brojeve. E-mail adrese ostaju čitljive (odluka vlasnika, 2026-12-24). Polje u Airtableu je kreirano. Stvarna pitanja stižu tek u telefonskom radu (provjera: #495). Koncept za priloge mailova u R2 stoji u [ADR-0040](../../adr/0040-mailanhaenge-in-r2.md), bez provedbe.

**Šta uraditi:**

| Red | Na šta paziti |
| --- | --- |
| Anrufe, Gespräche (pozivi, razgovori) | Odjednom 0 radnim danom: je li pozivanje zaustavljeno? Voice Control, pločica „Pozivanje“ |
| Ergebnisse (ishodi) | mnogo `failed`: tehnički problem, otvorite issue. `no_answer` sadrži i osobe koje su prekinule usred razgovora |
| Fehler (greške) | „offen insgesamt“ veće od 0: pogledajte dnevnik grešaka i riješite |

### Dio „Kampagnen“ (kampanje) i „Hinweise“ (napomene)

**U n8n-u od 2026-12-14** (#223, prvi izvještaj 2026-12-15); verzija teksta kampanje od 2026-12-22 (#224). Ispod izvještaja za svaku kampanju koja traje stoji red sa stanjem, leadovima koji se mogu zvati i brojevima, uz napomene:

| Napomena | Šta uraditi |
| --- | --- |
| 🟡 Kampagne endet bald (kampanja uskoro završava, za najviše 7 dana) | Produžite `Ende` ili pripremite završetak ([01](01-kampagnen.md), korak 5) |
| 🟡 Aktion läuft aus (akcija ističe, za najviše 7 dana) | Produžite akciju ili je pustite da istekne. Nakon kraja za njene ponude više nema follow-upova |
| 🟡 Kampagne ohne wählbare Leads (kampanja bez leadova koji se mogu zvati) | Učitajte još leadova ili pauzirajte kampanju |
| 🟡 Aktiv ohne Testlauf (aktivno bez testa, #224) | Za aktivan vodič ne postoji testni poziv s razgovorom. Testirajte prije nego što se nastavi zvati, ili pauzirajte kampanju ([pravila po statusu](../../kampagnen/STATUS-REGELN.md)) |
| 🟡 Kampagnentext, Aktionstext oder Rückruf-Text ohne Testlauf (tekst kampanje, akcije ili povratnog poziva bez testa; #224, u n8n-u od 2026-12-22) | Tekst je promijenjen ili je nov, a s ovom verzijom još nije bilo testnog poziva (kod teksta za povratni poziv: testnog povratnog poziva). Testirajte; kampanja pritom smije nastaviti ([pravila po statusu](../../kampagnen/STATUS-REGELN.md), odjeljak 6) |
| Leitfaden fehlt (nedostaje vodič) | Provjerite vodič; stiže i kao alarm |
| Kampagne ungültig (kampanja neispravna) | Ispravite podatak; stiže i kao alarm |
| „Testbetrieb: gewählt werden nur Test-Leads. Grund: …“ (testni rad: zovu se samo testni leadovi, uz razlog) | nije greška dok je testni rad željen |

Sedam dana i nivoi su prijedlog i **nisu odlučeni** ([`n8n/workflows/CHRONIK.md`](../../../n8n/workflows/CHRONIK.md), „Offen (Denis)“). Detalji: [`kampagnen-betrieb.md`](../../runbooks/kampagnen-betrieb.md), 1.5.

Dnevni izvještaj ne prijavljuje dostignut dnevni limit ni limit za scraping (#217, #233). Dostignutu gornju granicu troškova prijavljuje alarm (#223, u n8n-u od 2026-12-22).

## Hitno zaustavljanje

**U nedoumici: prvo zaustavite, zatim zapišite.** Zabilježite vrijeme.

| Situacija | Gdje | Šta | Zaustavlja | Ne zaustavlja |
| --- | --- | --- | --- | --- |
| **Nejasno ili hitno** | Voice Control → „Upravljanje“ → Biranje → **„Isključi“**. Ako je prekidač zaključan ili spremanje ne uspije (token za pisanje postavljen je od 2026-12-14, ali prema runbooku promjena prekidača još nije provjerena): Airtable → `Config` → red `dial_enabled` → `Wert` = `false` | kill-switch | sve nove pozive svih kampanja, najkasnije nakon 2 minute | razgovore u toku, povratne pozive kupaca, follow-up mailove, popuste u razgovorima u toku |
| Jedna kampanja je pogrešna | Voice Control → „Pauziraj“, ili interfejs → status `Pausiert` | pauzirati kampanju | nove pozive ove kampanje od sljedećeg pokretanja | sve iz reda iznad |
| Pogrešan popust | Interfejs → Aktionen → isključite `Aktiv` | akcija isključena | popust od sljedeće ponude | već kreirane ili poslane ponude |
| Prijete pogrešni računi | Airtable → `Config` → `payment_enabled` → `false` | plaćanja isključena | nove račune | već poslane račune |
| Razgovor mora odmah završiti | LiveKit dashboard → projekt → Rooms → završite sobu `call-…` | – | ovaj razgovor | – |
| Airtable nije dostupan | n8n → deaktivirajte dispečera | – | dispečera u potpunosti | – |

Izvori: [`kampagnen-betrieb.md`](../../runbooks/kampagnen-betrieb.md), 4.1; [`kill-switch.md`](../../runbooks/kill-switch.md); [`incident.md`](../../runbooks/incident.md), odjeljak 1.

**Nakon toga:**

1. Utvrdite stanje i zabilježite samo ID-ove, bez sadržaja razgovora i kontakt podataka ([`incident.md`](../../runbooks/incident.md), odjeljak 2).
2. Obavijestite Denisa. Kod sumnje na povredu podataka odmah ([`SECURITY.md`](../../../SECURITY.md)).
3. Otvorite issue.
4. **Ponovo uključite** nakon što je uzrok otklonjen i uz Denisovo „bestätige“: u Airtableu ili u Voice Controlu s „Uključi“ (od #510). Nakon automatskog zaustavljanja prvo vratite `Beschreibung` u `Config`; Voice Control poništava uključivanje ako se istovremeno isključi: [`kill-switch.md`](../../runbooks/kill-switch.md), „Wieder freigeben“.

Smiju li Adel ili Claude u hitnom slučaju zaustaviti bez pitanja, **nije uređeno** ([`kampagnen-betrieb.md`](../../runbooks/kampagnen-betrieb.md), odjeljak 5, pitanje 1).
