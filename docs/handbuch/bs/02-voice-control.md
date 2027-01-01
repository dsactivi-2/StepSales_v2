# 02 Voice Control (`vc.activi.io`)

- **Stanje:** 2026-12-30, `main` `5116667c`.
- **Izvori:** [`dashboard/README.md`](../../../dashboard/README.md), [`docs/runbooks/dashboard.md`](../../runbooks/dashboard.md), [`docs/runbooks/transkripte.md`](../../runbooks/transkripte.md), tekstovi interfejsa u [`dashboard/public/i18n.js`](../../../dashboard/public/i18n.js), prekidači u [`dashboard/src/control.ts`](../../../dashboard/src/control.ts), nadzornik u [`dashboard/src/watch.ts`](../../../dashboard/src/watch.ts), komentari u #221 i #222. Odluka: [ADR-0029](../../adr/0029-verwaltung-airtable-interface-und-voice-control.md).

„Voice Control“ je naziv dashboarda. To **nije upravljanje glasom**. Prikazuje ono što stoji u Airtableu i ima pet prekidača. Od deploya 2026-12-29 ovdje se mogu mijenjati i tekstovi (vodiči, mail šabloni, marketinške izjave), prodajne cijene kanala te termini i follow-upovi. Od 2026-12-30 mogu se kreirati i uređivati i kampanje (uvijek kao nacrt) i leadovi te mijenjati vrijeme poziva. Pravila za leadove, akcije, pravni osnov i pokretanje kampanje ostaju u Airtable interfejsu ([01 Kampanje](01-kampagnen.md)).

> **Stanje na `vc.activi.io`** (historija deploya u [runbooku](../../runbooks/dashboard.md)): posljednji deploy 2026-12-30 u 15:39, s grane `main` `5116667c`, verzija `095d6f71-f8ca-466e-801d-0b9d716d13b4`. Sadrži početnu stranicu s novom navigacijom (#826), sve stranice (među njima „Razgovori“, #483), pet prekidača, „Odobri“ i „Odbij“ (#288), nadzornika (#696), pločicu „Kvalitet razgovora“ (#313; još bez vrijednosti dok agenti rade u web-testu), alarmni centar (#829), termine (#833), analizu (#834, #837, #838), webhookove kod smetnji (#836, isključeni bez secreta), tekstove (#839) te cijene i tok (#840, #896). Kartica „Kreiraj kampanju iz datoteke“ (#245) je podešena i provjerena s testnim podacima. Od 2026-12-30 dodatno: kreiranje i uređivanje kampanja (#831), kreiranje i uređivanje leadova (#832), veze (#845), vrijeme poziva i linije (#846) i verzije agenta (#843); poslijepodne Activi dizajn (#826), odvojeni izmjereni i izračunati troškovi po kampanji (#233) i napomena o pozivima koji nedostaju u analizi (#841). U kodu su, ali **još nisu podešeni ili odobreni**: vraćanje agenta na prethodnu verziju (#843), uključivanje n8n workflowa (#842), pitanja o analizi (#841), pristup za agente (#835) i vlastita prijava (#830). Token za pisanje `AIRTABLE_WRITE_TOKEN` postavljen je od 2026-12-14 u 21:05; prekidači više nisu ograničeni na prikaz. Prema runbooku nije provjereno da li promjena prekidača uspijeva; odobravanje je provjereno na testnom leadu, odbijanje i DNC nisu. Nadzornik je provjeren u logu i poslana je probna poruka; sve stranice su nakon prijave otvorene 2026-12-30, prekidači pritom nisu korišteni. Slike ispod prikazuju `main` `d9d82208` od 2026-12-30 s još nedeployanim tabelama iz #180 i izmišljenim testnim podacima; natpisi na njima su na njemačkom.

## Prijava

1. Otvorite `https://vc.activi.io`.
2. Cloudflare traži e-mail adresu i šalje jednokratni kod. Dozvoljene su samo adrese Denisa i Adela.
3. Unesite kod. Prijava važi 24 sata.

Ako kod ne stigne ili piše „Kein Zugriff“ (nema pristupa; ovaj tekst postoji samo na njemačkom): [05 Problemi](05-fehlerfaelle.md).

## Zaglavlje: važi na svakoj stranici

![Zaglavlje s navigacijom, filterom, jezikom i dizajnom](../bilder/01-kopf.png)

| Element | Značenje |
| --- | --- |
| Stanje podataka | vrijeme kada su brojevi očitani. Dashboard čita Airtable najviše jednom u minuti |
| Zaustavi pozive | Odmah isključuje pozivanje, na vrhu svake stranice. Isti prekidač kao „Isključi“ u kartici „Upravljanje“ |
| Navigacija | Od #826 poredana po oblastima: Start, Prodaja (Kampanje, Leadovi, Termini, Cijene i tok), Razgovori, Analiza (#834), Tehnika (Pretraga leadova, Greške i alarmi, Grupe zanimanja, Veze (#845, deployano 2026-12-30); Grupe zanimanja su samo prikaz: mjesečni izvještaj, prijedlozi za pojmove pretrage, pojmovi pretrage po pravilu za leadove), Postavke (Tekstovi, #839; Vrijeme poziva i linije, #846, deployano 2026-12-30). Na mobitelu je navigacija dolje, s podstavkama za Prodaju, Postavke i Tehniku |
| Sve / Stvarni podaci / Testni podaci | Filter prema kvačici `Testdaten`. Ne važi za linije, a ni na stranicama „Analiza“, „Grupe zanimanja“ i „Tekstovi“ |
| Osvježi | ponovo učitaj brojeve |
| Jezik | njemački, engleski, bosanski. Sadržaji iz Airtablea (nazivi firmi, napomene o greškama) ne prevode se |
| Tamni prikaz / Svijetli prikaz | izgled |
| Napomena „Testni rad.“ s petrol rubom | Dispečer zove samo testne leadove, uz razlog: `test_mode` nije „false“, nijedan kanal nije moguće ponuditi (aktivan, s nabavnom i listinskom cijenom), ili je `anzeigenummer` (broj za pozive) prazan |
| Crvena traka „Važne greške nisu riješene“ | Otvorene važne greške, jedan klik vodi u alarmni centar. Pogledajte „Stranica ‚Greške i alarmi‘“ |
| Crvena napomena | Airtable se nije mogao čitati. Brojevi ispod su stariji; napomena kaže od kada. Pogledajte [05 Problemi](05-fehlerfaelle.md) |

Šta Voice Control **nikad** ne prikazuje: brojeve telefona, e-mail adrese, kontakt osobe. Sadržaj razgovora prikazuje samo stranica „Razgovori“, i to samo ako je transkript spremljen (odjeljak „Stranica ‚Razgovori‘“).

## Početna stranica

Od #826 početna stranica ima logičan redoslijed: gore stanje u jednoj rečenici i linije, ispod toga lista **„Treba te“** s dugmadima za leadove na provjeri, blokirane leadove, otvorene greške i otvorene prijedloge, zatim današnji brojevi i ostale tabele pod „Ostali brojevi“. Na mobitelu tabele postaju kartice. Cijela kartica „Upravljanje“ nalazi se samo ovdje na početnoj stranici, a ne više na svakoj; „Zaustavi pozive“ i dalje stoji u zaglavlju svake stranice.

### Kartica „Upravljanje“: pet prekidača

![Kartica Upravljanje](../bilder/02-steuerung.png)

Svaka promjena prvo traži potvrdu i navodi posljedicu. Nakon toga u dnevniku grešaka stoji unos (nivo `info`, workflow „Voice Control (Dashboard)“, već označen kao riješen) s podacima ko, kada, šta, staro i novo.

| Prekidač | Dugme | Šta se dešava | Granice |
| --- | --- | --- | --- |
| **Biranje** | „Uključi“ / „Isključi“ (u zaglavlju svake stranice: „Zaustavi pozive“) | „Isključi“ je uvijek tu (od #524): i kada je pozivanje već isključeno ili kartica ne može pročitati stanje („nepoznato“). Isključivanje postavlja kill-switch na `false`: od sljedećeg pokretanja dispečera ne kreće nijedan novi poziv. Razgovori koji su u toku završavaju se normalno. Uključivanje (od #510) postavlja `true`; zove se samo ako to dozvoljavaju vrijeme poziva, testni rad i kampanje | Ako neko istovremeno isključi, dashboard odmah poništava uključivanje (poruka „stopped_concurrently“). Nakon automatskog zaustavljanja prvo otklonite uzrok ([`kill-switch.md`](../../runbooks/kill-switch.md), „Wieder freigeben“) |
| **Linije** (`max_parallel_calls`) | unesite broj, „Postavi“ | toliko poziva istovremeno | 0 do gornje granice `max_parallel_hard_limit` (nikad iznad 20). Više linija znači više istovremenih poziva i veće troškove |
| **Kampanja …** | „Pauziraj“ / „Nastavi“ | postavlja status `Aktiv` ↔ `Pausiert` | Na pozive djeluje tek kada je pozivanje uključeno (#180). Samo između `Aktiv` i `Pausiert`. Kod `Entwurf`, `Test` ili `Beendet` dugme „Nastavi“ postoji, ali se ništa ne sprema (poruka „Nije sačuvano (status_transition_not_allowed)“). Te statuse mijenjate u Airtable interfejsu. Nastavak znači stvarne pozive, dakle potrebno je Denisovo „bestätige“ (potvrđujem) |
| **Scraping: …** (po pravilu za leadove) | „Uključi“ / „Isključi“ | postavlja `Scraping aktiv` pravila | Uključivanje samo kod aktivnog pravila. **Ne pokreće preuzimanje**; ono radi samo ručno u n8n-u i troši kredite |
| **Hormonski modul agentice** (`hormones_enabled`) | „Uključi“ / „Isključi“ | Agentica se od sljedećeg poziva prilagođava raspoloženju razgovora, na primjer saosjećanjem nakon loše vijesti ([uputstvo](../../technik/08-hormone.md)) | Ne djeluje na razgovore u toku. Ako ključ nedostaje u Airtableu, stoji samo napomena. Agent i workflowi poznaju prekidač (#360, provjereno 2026-12-25). Uključivanje u radu znači promijenjeno ponašanje u razgovoru, zato prvo „bestätige“; testovi H01 do H06 nisu obavezni prije pilota (#367) |

Poruke nakon klika:

| Poruka | Značenje |
| --- | --- |
| „Sačuvano i zapisano.“ | gotovo |
| „Nema promjene, vrijednost je već bila takva.“ | ništa nije zapisano. Izuzetak: „Isključi“ za pozivanje uvijek se zapisuje |
| „Sačuvano, ali unos u dnevnik grešaka nedostaje.“ | moguće samo pri isključivanju pozivanja: ono ostaje isključeno jer je to sigurno stanje |
| „Nije sačuvano (…).“ | ništa nije promijenjeno. Kod u zagradi kaže zašto, pogledajte [05 Problemi](05-fehlerfaelle.md) |
| „Samo prikaz: token za pisanje nije podešen.“ | Prekidači su zaključani. Takvo je bilo stanje na `vc.activi.io` do 2026-12-14 u 21:05; od tada je token postavljen |

Ako dvije osobe gotovo istovremeno mijenjaju linije, kampanju ili scraping, važi promjena koja je posljednja spremljena; obje stoje u dnevniku grešaka.

### Kartica „Sistemi uživo“

Stanje sistema LiveKit (razgovori sada, aktivna verzija po agentu), n8n (aktivni workflowi, greške u 24 h), Apify (potrošnja) i Stripe (otvoreni računi). „Nije podešeno“ znači: za ovaj izvor nije unesen ključ; to ne govori ništa o njegovom stanju.

### Pločice

![Pločice na početnoj stranici](../bilder/03-kacheln.png)

Pozivanje i linije stoje na samom vrhu početne stranice, ostale pločice pod „Brojevi za danas“.

| Pločica | Značenje |
| --- | --- |
| **Pozivanje** | „Spremno za pozive“: odobreno i u vremenu za pozive. „Zaustavljeno“: kill-switch nije `true`. „Pauza“: izvan vremena za pozive, nije dan za pozive ili je blokiran dan; od #524 i izvan rasporeda dispečera (pon–pet 8–18 sati, Europe/Berlin) ako je vrijeme poziva u Configu duže. „Greška u postavkama“: pristupni podaci za LiveKit nedostaju ili su neispravni, ili blokirani dani ili dani za pozive sadrže neispravan unos. „Nepoznato“: `dial_enabled` nedostaje u Configu. Pločica čita samo Airtable; da li dispečer u n8n-u radi, pokazuje „Sistemi uživo“ |
| **Linije** | zauzete, slobodne, podešene. „podešeno X, gornja granica Y“: želja je iznad gornje granice, zove se najviše Y |
| **Pozivi danas** | današnji pokušaji poziva, od toga odgovoreno, nedostupno, u toku, bez ishoda |
| **Odgovoreno danas / Neuspjelo danas** | udio u pozivima s ishodom. „Odgovoreno“ znači: javio se čovjek |
| **Otvorene greške** | otvoreni unosi u dnevniku grešaka po nivou |

### Lista čekanja

![Lista čekanja](../bilder/04-warteliste.png)

| Polje | Značenje | Šta uraditi |
| --- | --- | --- |
| Sada za poziv | leadovi koje dispečer sada smije zvati | – |
| Planirano kasnije | sljedeći pokušaj je u budućnosti | – |
| Dospjeli povratni pozivi | dogovoreni povratni pozivi čije je vrijeme došlo; „kasni više od 60 minuta“ broji se posebno | Pogledajte one koji kasne: Je li pozivanje uključeno? Je li kampanja pauzirana? |
| Planirani povratni pozivi | vrijeme još nije došlo | – |
| **Dogovoren povratni poziv, lead blokiran** | Kupac očekuje poziv, ali lead ima `Wählbar` = isključeno ili je firma blokirana preko drugog leada (DNC) | **Provjerite.** Neće biti pozvan ([04](04-leads-rueckrufe-dnc.md)) |
| Drugi termini | leadovi s dogovorenim drugim terminom | – |

### Leadovi na provjeri

Dugmad od 2026-12-22 (#288). Odobravanje je provjereno na testnom leadu, odbijanje još nije.

Pravila ne propuštaju ove leadove sama. Kartica navodi firmu, razlog i vrijeme provjere, uz dva dugmeta:

| Dugme | Šta se dešava |
| --- | --- |
| **Odobri** | Lead se računa kao odgovarajući **i** odobren je za poziv. Ako kampanja traje i pozivanje je uključeno, to može pokrenuti stvarni poziv. Pitanje za potvrdu to kaže |
| **Odbij** | Lead se ne zove |

Leadovi s oznakom „ne zvati“ (DNC, i kod firme) i blokirani leadovi ne mogu se odobriti. Ako se lead promijenio otkako je prikazan, kartica to kaže i ponovo se učitava. Ko je odlučio, stoji kod leada u polju `Prüfung Voice Control` i u dnevniku grešaka; `Prüfung von` na ovom putu pokazuje samo račun dashboarda. Povlačenje odobrenja: u Airtableu `Prüfung Entscheidung` postavite na „abgelehnt“ (odbijeno) i isključite `Wählbar`.

### Lista za provjeru

![Lista za provjeru](../bilder/05-pruefliste.png)

Blokirani leadovi s napomenom o grešci. **Ovdje mora odlučiti čovjek.** Klik na firmu otvara zapis u Airtableu. Postupak: [04 Leadovi](04-leads-rueckrufe-dnc.md), „Provjera blokiranih leadova“.

### Ponude, Uplate, Nakon uplate, Leadovi po statusu

Na početnoj stranici otvorite „Ostali brojevi“. Brojevi po statusu, onako kako stoje u Airtableu. Napomene kao „ističe za 2 dana“, „sa isteklim rokom još otvoreno“ ili „sa odstupanjem iznosa“ razlog su da pogledate zapis. O povratu novca odlučuje Denis ([`incident.md`](../../runbooks/incident.md)).

### Dnevnik grešaka

![Dnevnik grešaka na početnoj stranici](../bilder/06-fehler-log.png)

Nalazi se također pod „Ostali brojevi“. Otvoreni unosi, najnoviji prvo, s nivoom, izvorom, workflowom, porukom i podatkom da li je poslan alarm. Značenje i postupak: [03 Alarmi i dnevni izvještaj](03-alerts-und-tagesbericht.md).

## Stranica „Kampanje“

![Stranica Kampanje](../bilder/07-kampagnen.png)

Gore je tabela svih kampanja, zatim „Nova kampanja“ i „Kreiraj kampanju iz datoteke“, ispod po jedna kartica za svaku kampanju, a na samom dnu „Troškovi i budžet u mjesecu“. Red „Bez kampanje“ pokazuje leadove, pozive, ponude i uplate bez kampanje.

**Stanje** znači: Smije li dispečer sada zvati leadove ove kampanje?

| Stanje | Značenje |
| --- | --- |
| Traje | da |
| Traje kao test | samo leadovi s `Testdaten` |
| Nacrt, Pauzirana, Završena | ne, zbog statusa |
| Nedostaje pravni osnov / Nedostaje početak | ne, polje je prazno |
| Još nije počela | ne, početak je u budućnosti. I kod statusa `Aktiv` |
| Period je istekao | ne, kraj je prošao. Status ostaje dok ga neko ne promijeni |

**Kreiranje i uređivanje (#831, deployano 2026-12-30):** „Nova kampanja“ uvijek pravi nacrt; on nikoga ne zove. „Uredi“ otvara vrijednosti kampanje, i polje „Odgovorna osoba“. „Pauziraj“ i „Nastavi“ stoje i na kartici kampanje. Svaka promjena traži potvrdu i prije toga se upisuje u dnevnik grešaka. Ako kampanja upravo zove, pitanje navodi posljedicu: razgovori u toku se normalno nastavljaju, nove vrijednosti važe od sljedećeg pokretanja dispečera.

Da li kampanja ima **važeći vodič**, stranica **ne** pokazuje; to provjerava samo dispečer. „Traje“ bez poziva može biti zbog toga ([05 Problemi](05-fehlerfaelle.md)).

Kartica pokazuje i: današnje pozive prema dnevnom limitu („9 od 40 danas“), udio linija, otvorene ponude i uplate sa zbirovima te **akcije** kampanje uz „važi danas“, „van perioda“ ili „isključena“. Pozivi, ponude i uplate broje se za cijelo trajanje. Dnevni limit broji sve pozive tog dana, i testne podatke.

**Troškovi (#233):** Kartica pokazuje minute razgovora, troškove poziva, troškove leadova i troškove po leadu. U svakom redu stoji „mjereno“ (stoji tako u Airtableu) ili „izračunato“ (ova podjela je deployana 2026-12-30). Ako podaci nedostaju, to je navedeno, na primjer „nema postavljenih cijena“ ili crtica, nikad „0“. Dok cijene nisu unesene, nema troškova poziva.

## Stranica „Leadovi“

![Stranica Leadovi s otvorenom historijom](../bilder/08-leads.png)

- Pretraga po firmi, izbor po statusu i kampanji. Najviše 100 redova; ako ima više pogodaka, suzite pretragu.
- Kolona **Biranje**: „biranje uključeno“, „biranje isključeno“ (ispod je napomena o grešci), „blokiran (DNC)“ ili „nema broja za biranje“.
- Klik na firmu otvara **Historiju**: pozivi s vremenom, vrstom, ishodom, trajanjem, agentom, kampanjom; uz to ponude i uplate. Bez sadržaja razgovora.
- Strelica pored firme otvara zapis u Airtableu.
- Historija prati filter: ako je na „Stvarni podaci“, a lead je testni, pojavljuje se „Ovaj lead nije u trenutnim podacima ili ne pripada odabranom filteru“.

Uz #832 (deployano 2026-12-30) leadovi se ovdje mogu tražiti i po broju ili e-mailu, kreirati i uređivati; otvoren lead pokazuje svoje porijeklo (oglasi za posao). Kontakt podaci prikazuju se samo kao „postoji“. Novi lead i lead s novim brojem ili firmom ne može se zvati i prvo se mora provjeriti. „Otključaj“ vraća samo odbijeni lead nazad na provjeru. Kod isključene firme ili bez oglasa lead ostaje blokiran. Tokom poziva broj, e-mail i firma ne mogu se mijenjati. Leadovi s oznakom „ne zvati“ (DNC) ovdje se ne mogu ni mijenjati ni otključati.

## Stranica „Razgovori“

Stranica navodi najnovije pozive (najviše 200, najnoviji prvo) s vremenom, firmom, vrstom, ishodom, trajanjem, agentom i kampanjom. Filter Sve / Stvarni podaci / Testni podaci važi i ovdje.

Uz svaki poziv s Call-ID-om stoji „Čitaj“. Tamo se pojavljuje spremljeni transkript. Dok spremanje transkripata nije aktivno (#483), ništa se ne sprema (stanje: workflow u n8n-u neaktivan, [`transkripte.md`](../../runbooks/transkripte.md)). Svako otvaranje bilježi se u logu Workera (`transcript_read`), bez sadržaja razgovora. Čitati smiju samo Denis i Adel, svi ostali vide „Nema pristupa“ (#180, deployano 2026-12-30). Lista čitalaca još nije postavljena; do tada i Denis i Adel vide „Nema pristupa“. Transkripti se čuvaju 90 dana; pravilo za brisanje još nije podešeno. Obavještenje u razgovoru još je otvoreno (#4).

## Stranica „Pretraga leadova“

Pod **Tehnika → Pretraga leadova**; do #826 stranica se zvala „Scraping“.

![Stranica Pretraga leadova](../bilder/09-scraping.png)

| Dio | Značenje |
| --- | --- |
| Pokretanja ovog mjeseca, Pročitani oglasi, Važeći oglasi, Troškovi, Potrošeni krediti | iz tabele `Quell-Läufe`, kalendarski mjesec. Crtica znači: pokretanje nije spremilo vrijednost, a ne „0“ |
| Po izvoru | isti brojevi po portalu |
| Pravila i granice | svako pravilo za leadove s kampanjom, scraping uključen/isključen, dobavljač, izvori, starost oglasa, limit po pokretanju, gornje granice troškova, raspored. **„Scraping uključen“ ništa ne pokreće sam od sebe** |
| Pokretanja | najnovija pokretanja sa statusom (u toku, uspjelo, neuspjelo, djelimično) i greškama |

Koliko je pravilo potrošilo od svoje mjesečne granice, ne može se prikazati. Dostignutu gornju granicu troškova prijavljuje alarm (#223, u n8n-u od 2026-12-22).

## Stranica „Greške i alarmi“

![Stranica Greške i alarmi](../bilder/10-alerts.png)

| Pločica | Značenje |
| --- | --- |
| Kritično, Greška | otvoreno, pokreće alarm |
| Upozorenje, Info ili drugi nivo | otvoreno, bez alarma |
| **Alarm na čekanju** | Greška ili Kritično, još nije prijavljeno. Workflow „Alert“ ih prijavljuje pri sljedećem pokretanju (svakih 10 minuta); izuzetak je više prekida istog dana ([03](03-alerts-und-tagesbericht.md#alarm)) |
| Alarm poslan | otvoreni unosi za koje je poruka već stigla |
| Riješeno | u posljednjih 7 dana u Airtableu označeno kao riješeno |

Ispod: otvoreno po izvoru i po workflowu, lista otvorenih i riješenih unosa. **Unos u dnevniku grešaka rješava se u Airtableu** (tabela `Fehler-Log`, kvačica `Erledigt`), ne ovdje.

**Alarmni centar (#829):** Poruke nadzornika (n8n, LiveKit, Stripe, Apify, alarmni workflow) stoje u kartici „Alarmni centar“ ispod pločica, s početkom, trajanjem, krajem i stanjem. Klik na „Riješi“, „Dodijeli“ ili „Napomena“ sprema promjenu u dashboardu; zapisnik navodi prijavljenu osobu. Telegram-link `#alerts?entry=…` vodi direktno na unos. Ispod su dnevni izvještaji nadzornika; stariji dani se i dalje mogu čitati.

**Crvena traka na svakoj stranici (#895, deployano 2026-12-30):** Pokazuje koliko važnih grešaka nije riješeno (kritične i greške iz dnevnika grešaka te poruke nadzornika) i jednim klikom vodi u alarmni centar. Nestaje tek kada je sve riješeno. Tokom dana dodatno podsjeća poruka u Telegramu svaka 4 sata.

## Stranica „Termini“ (#833)

Pod **Prodaja → Termini** termini i follow-upovi stoje na jednom mjestu. Termini se mogu kreirati s leadom, početkom, trajanjem i načinom provedbe te pomjeriti, označiti kao završeni ili otkazati; follow-upovi se mogu pomjeriti, označiti kao poslani ili otkazati. Svaka promjena traži potvrdu i stoji u dnevniku grešaka s osobom i starom/novom vrijednošću. Termini izvan vremena za pozive i novi termini za blokirane leadove (DNC) odbijaju se uz razumljivu poruku. Stranica ne prikazuje e-mail primaoca ni kontekst agenta.

## Stranica „Analiza“ (#834)

Pod **Analiza** (`#evaluation`) bira se mjesec (zadano: tekući mjesec u vremenskoj zoni podataka); poredi se s prethodnim mjesecom. Testni podaci ovdje uvijek ostaju izvan prikaza; filter Sve / Stvarni podaci / Testni podaci ne mijenja stranicu.

- **Plaćeni zaključci** broje se po datumu uplate (`Bezahlt am`) i samo uz status `paid`; uz to prihod iz `Betrag erhalten`. **Bez dodjele** vidljivo stoji pored: to su plaćene uplate kod kojih lanac uplata → ponuda → poziv → agent nedostaje ili je jedna karika testni podatak; nikad se ne nagađaju preko leada. **Vraćeno** (`refunded`) i **Pogrešan iznos** (`amount_mismatch`) stoje odvojeno i ne oduzimaju se.
- **Po agentu i smjeru** (odlazni i dolazni odvojeno): pozivi u mjesecu poziva, plaćeni zaključci i prihod po datumu uplate te prethodni mjesec za poređenje. **Stopa zaključenja** računa se po mjesecu poziva: plaćeni zaključci čiji je dodijeljeni poziv u tom mjesecu (i ako je uplata stigla kasnije), podijeljeni s pozivima tog mjeseca.
- **Još otvoreno:** Mjesec poziva računa se kao još otvoren dok traje ili ako je završio prije manje od 30 dana; tada još mogu stići uplate. **Mjesto** na rang-listi pojavljuje se samo kod zatvorenog mjeseca i najmanje 30 poziva po agentu i smjeru, inače stoji „–“ uz napomenu.
- **Tok:** posljednjih šest mjeseci poziva s pozivima, zaključcima i stopom po smjeru; noviji mjeseci označeni su kao „još otvoreno“.
- **Mjesečna memorija (#838):** Voice Control za svaki mjesec pamti samo zbirove (pozivi, zaključci, plaćeno/vraćeno/pogrešan iznos) po agentu, smjeru i kampanji – bez imena, brojeva, e-mailova i sadržaja razgovora. Tako su poređenje i tok mogući i kada se kontakt podaci isprazne nakon roka za brisanje. Kasne uplate i povrati ispravljaju spremljeni mjesec pri sljedećem otvaranju analize.
- **Pozivi iza broja (#837):** Na svaki broj u pločicama, tabeli agenata i toku može se kliknuti. Ispod se pojavljuje tačna lista ubrojanih poziva s trajanjem, prigovorom, vremenom odgovora, greškama alata, verzijom prompta i ponudama; mjerenja kojih nema stoje kao „nedostaje“, nikad kao 0. Kod brojeva uplata pored stoji koliko je uplata bez poziva.
- **Detalji poziva (#837):** „Otvori poziv“ pokazuje sažetak, transkript, link na analizu u Langfuseu, ponude i termine poziva te sva mjerenja. Ti sadržaji učitavaju se tek pri otvaranju; sažetak i transkript mogu sadržavati sadržaj razgovora i lične podatke (svako otvaranje se bilježi). Transkript i ovdje vide samo Denis i Adel (#180, deployano 2026-12-30).
- **Pitanje o analizi (#841):** Kartica postoji, ali još nije podešena; tamo piše „Ova funkcija još nije podešena.“

## Stranica „Cijene i tok“ (#840)

Pod **Prodaja → Cijene i tok** stoje aktivni kanali, stari paketi i nabavne cijene, pitanja nakon uplate i predaje (podaci koje su kupci poslali). Filter Sve / Stvarni podaci / Testni podaci djeluje na predaje. Mijenjati se može samo prodajna cijena kanala (`Verkaufspreis netto`), dakle cijena po kojoj agentica prodaje. Paketi i nabavne cijene su stari podaci i samo prikaz; nabavnu cijenu kanala održavate u Airtableu. Svaka promjena traži potvrdu i prvo se bilježi u dnevniku grešaka. Prodajna cijena ispod nabavne se odbija. Ako je aktivno pitanje još čuvar mjesta (privremeni tekst), to stoji na stranici: formular nakon uplate tada je zaključan za stvarne kupce. Poslani podaci čekaju objavu i pojavljuju se na početnoj stranici pod „Treba te“ s dugmetom koje vodi ovamo. „veröffentlicht“ (objavljeno) tim i dalje postavlja u Airtableu; stranica upisuje samo cijene.

## Stranica „Vrijeme poziva i linije“ (#846)

Deployano 2026-12-30. Pod **Postavke → Vrijeme poziva i linije** mogu se čitati i mijenjati dani za pozive, vremenski okvir, blokirani dani, istovremeni pozivi i pokušaji po leadu. Svaka promjena prvo traži potvrdu i stoji u dnevniku grešaka sa starom i novom vrijednošću. Stranica odbija neispravne vrijednosti, na primjer subotu i nedjelju ili kraj vremenskog okvira prije početka. Ako je neko u međuvremenu promijenio vrijednost, vaše spremanje se odbija i vidite novo stanje. Pozivanje, testni rad, plaćanje i gornja granica linija ovdje se ne mijenjaju. Dozvoljene vrijednosti: [`dashboard/README.md`](../../../dashboard/README.md), odjeljak „Seite ‚Anrufzeiten und Leitungen‘“.

## Stranica „Veze“ (#845)

Deployano 2026-12-30. Pod **Tehnika → Veze** za svaki sistem stoji „Povezano“ ili sljedeći korak. „Povezano“ znači samo da je čitanje upravo uspjelo. Stranica ništa ne mijenja i ne šalje.

## Stranica „Tekstovi“ (#839)

Pod **Postavke → Tekstovi** mogu se čitati i uz pregled uređivati vodiči, mail šabloni i marketinške izjave. Pregled mail šablona popunjava poznate oznake (placeholdere) izmišljenim primjerima; nepoznate oznake se navode i sprječavaju spremanje. Svaka promjena prvo se bilježi u dnevniku grešaka, a zatim upisuje u Airtable. **Kod aktivnog vodiča novi tekst važi za stvarne kupce od sljedećeg poziva**, a verzija se pritom ne mijenja; ovako je ispravno: [01](01-kampagnen.md), korak 6. Prethodno stanje vraća „Vrati prethodno stanje“; još jedan klik poništava to vraćanje (dakle prelazi na tekst koji je prije toga zamijenjen). Ako je neko drugi u međuvremenu promijenio tekst, vaše spremanje se odbija i ponovo učitavate stranicu. Tačan tekst ostaje vaša odluka; stranica upisuje samo ono što potvrdite. Filter i jezik ništa ne mijenjaju u tekstovima.

## Šta Voice Control ne može

- Testirati, pokrenuti ili završiti kampanje, postaviti pravni osnov, mijenjati akcije: u Airtable interfejsu. Kreiranje i uređivanje u Voice Controlu moguće je od #831 (deployano 2026-12-30).
- Prihvatiti ili odbiti prijedloge za pojmove pretrage: u Airtableu. Početna stranica pokazuje karticu „Prijedlozi za pojmove pretrage“ s brojem otvorenih prijedloga (#284); broj može biti star do 3 sata, kartica navodi svoje stanje i vodi na stranicu „Grupe zanimanja“.
- Odobriti ili blokirati leadove koji nisu na provjeri: u Airtableu ([04](04-leads-rueckrufe-dnc.md)). Ovdje se mogu odobriti ili odbiti samo leadovi na provjeri (odjeljak „Leadovi na provjeri“, #288).
- Pokrenuti preuzimanje oglasa: samo ručno u n8n-u.
- Prekinuti razgovore u toku: u LiveKit dashboardu ([`kill-switch.md`](../../runbooks/kill-switch.md)).
