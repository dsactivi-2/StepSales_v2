# 01 Kampanje

- **Stanje:** 2026-12-25, `main` `73c453f`. Tog dana ponovo provjereno: status, test, pokretanje, pauza, vodič i akcija (koraci 3 do 7). Ostatak je od 2026-12-10. Ono što je od deploya 2026-12-29 moguće u Voice Controlu provjereno je u izvornom kodu.
- **Izvori:** [`kampagnen-verwaltung.md`](../../runbooks/kampagnen-verwaltung.md) (gdje se klikne), [`kampagnen-betrieb.md`](../../runbooks/kampagnen-betrieb.md) (šta se zatim dešava), [`airtable/schema.md`](../../../airtable/schema.md) (odjeljak „Kampagnen“), [`dispatcher.ts`](../../../n8n/workflows/src/dispatcher.ts) (provjere prije poziva). Tehnička pozadina: [06 Kampagnen](../../technik/06-kampagnen.md).

> **Važno:** Dispečer s pravilima kampanja aktivan je u n8n-u od 2026-12-23. **Ipak se nikoga ne zove dok je pozivanje isključeno** (`Config.dial_enabled` = `false`, pročitano 2026-12-24); i agenti još rade samo u web-testu. Zato koraci 3 do 7 djeluju na pozive tek kada je pozivanje uključeno. Njihova pravila su 2026-12-25 provjerena u izvornom kodu koji tako radi u n8n-u; sa stvarnim pozivom nisu isprobana (#180).

Radi se u Airtable interfejsu **„Kampagnen-Verwaltung“** (upravljanje kampanjama) baze StepSales. Ima pet stranica: Kampagnen (kampanje), Leitfäden (vodiči), Lead-Regeln (pravila za leadove), Aktionen (akcije), Leads (leadovi) ([`kampagnen-verwaltung.md`](../../runbooks/kampagnen-verwaltung.md), „Seiten“). Interfejs ne sprječava pogrešne unose. Polje `Prüfhinweis` kod kampanja, akcija i pravila za leadove pokazuje šta nedostaje (od 2026-12-24); prazno = u redu.

Tekstovi vodiča se od 2026-12-29 mogu mijenjati i u Voice Controlu: stranica „Tekstovi“ ([02](02-voice-control.md)). Za odobrene vodiče ipak se držite koraka 6. Od 2026-12-30 tamo se mogu i kreirati (uvijek kao nacrt) i uređivati kampanje: stranica „Kampanje“, „Nova kampanja“ (#831). Pravni osnov, test, pokretanje i završetak ostaju u Airtable interfejsu.

## Pregled: životni tok kampanje

```
Entwurf ──► Test ──► Aktiv ◄──► Pausiert
                        │
                        └──► Beendet
```

| Status | Šta se dešava |
| --- | --- |
| `Entwurf` (nacrt) | ništa. Nijedan workflow ne čita kampanju |
| `Test` | zovu se samo leadovi s kvačicom `Testdaten` (testni podaci) |
| `Aktiv` (aktivna) | leadovi kampanje se zovu ako su ispunjeni svi uslovi (korak 4) |
| `Pausiert` (pauzirana), `Beendet` (završena) | nema novih poziva. Za sistem su oba statusa ista; razlika je samo informacija za ljude |

Status se **nikad ne mijenja sam**, ni nakon datuma završetka. Izvor: [`kampagnen-betrieb.md`](../../runbooks/kampagnen-betrieb.md), odjeljak 1.2.

## 1. Priprema kampanje

Prije kreiranja prikupite sve podatke. Za to postoji kontrolna lista [`docs/kampagnen/AUFNAHME.md`](../../kampagnen/AUFNAHME.md) s dvanaest grupa pitanja. Lakše je uz skill **„stepsales-neue-kampagne“** u Claudeu: on pita sve što treba i pravi datoteku s odgovorima i otvorenim tačkama ([`docs/kampagnen/README.md`](../../kampagnen/README.md)).

- Skill ne kreira ništa u Airtableu. Datoteka se učitava u Voice Controlu: stranica „Kampanje“, kartica „Kreiraj kampanju iz datoteke“ (#245, od 2026-12-25): „Provjeri“, pogledati pregled, „Napravi nacrt“. Uvijek neka uvozi samo jedna osoba. Pravni osnov zatim čovjek unosi u Airtable. Ručno je i dalje moguće, kako je opisano ispod.
- Cijene, popusti, pravni osnov i tačan tekst vodiča dolaze samo od Denisa. Ako nešto nedostaje, kampanja ostaje na `Entwurf`.

## 2. Kreiranje kampanje

1. Interfejs „Kampagnen-Verwaltung“ → stranica **Kampagnen**.
2. U koloni **„Entwurf“** kliknite na **„+“**.
3. Popunite:

| Polje | Obavezno | Šta unijeti |
| --- | --- | --- |
| Kampagne (kampanja) | da | naziv, najviše 120 znakova |
| Kampagnen-ID (ID kampanje) | da | samo velika slova, cifre i `_`, 3 do 40 znakova, npr. `K3_FRUEHJAHR`. Kasnije se više nikad ne mijenja |
| Produkt (proizvod) | da | šta se prodaje, dvije rečenice, najviše 600 znakova, **bez cijena** |
| Ziel (cilj) | preporučeno | jedna rečenica, najviše 600 znakova |
| Start (početak) | da | prvi dan kada se smije zvati |
| Ende (kraj) | ne | posljednji dan; prazno = otvoreno. Ne prije početka |
| Rechtsgrundlage (pravni osnov) | da | izbor; bez njega se nikad ne zove. Za novu vrijednost potrebna je Denisova odluka |
| Priorität (prioritet) | preporučeno | 1 = prvo. Odlučuje u koju kampanju ide lead koji odgovara više njih |
| Anteil Leitungen % (udio linija) | ne | 0 do 100. Prazno = bez vlastite granice, `0` = nijedna linija |
| Tageslimit Anrufe (dnevni limit poziva) | ne | najveći broj pokušaja poziva dnevno. Prazno = bez granice, `0` = nijedan poziv |
| Inbound-Bezug, Inbound-Hinweise (kontekst i napomene za dolazne pozive) | ne | na šta se agentica poziva kada kupac nazove nazad |
| Verantwortlich, Notiz (odgovorna osoba, bilješka) | ne | slobodan unos |

4. Zatim na stranicama **Leitfäden** i **Lead-Regeln** kreirajte po jedan zapis i povežite ga s kampanjom (koraci 6 i 8).

**Rezultat:** Kartica stoji u koloni „Entwurf“, polje `Läuft gerade` (trenutno traje) pokazuje „nein“ (ne). Ništa se ne dešava.

**Pažnja:** Pravilo za leadove s uključenim `Aktiv` i `Scraping aktiv` koristi se pri preuzimanju oglasa i za kampanju u statusu `Entwurf`. Pri kreiranju ostavite `Scraping aktiv` isključeno dok preuzimanje zaista ne želite ([`kampagnen-betrieb.md`](../../runbooks/kampagnen-betrieb.md), 3.1).

## 3. Testiranje kampanje

Za test je potrebna stvarna tehnika, a time i odobrenja. Ko šta smije: [`kampagnen-betrieb.md`](../../runbooks/kampagnen-betrieb.md), odjeljak 3.

1. Prevucite karticu u kolonu **„Test“**.
2. Vodič kampanje postavite na `Status` = `Test` ili `Aktiv`.
3. Pripremite testni lead: `Testdaten` = uključeno, `Kampagne` povezana, `Wählbar` (može se zvati) = uključeno, interni testni broj.
4. `Config.test_mode` ostaje `true`. Tada na red dolaze samo testni leadovi.
5. Tehnika (dispečer u n8n-u, agent s telefonom) i uključivanje pozivanja samo nakon Denisovog „bestätige“ (potvrđujem). Poslije toga pozivanje ponovo isključite.

**Rezultat:** U tabeli `Anrufe` (pozivi) stoji novi red s ovom kampanjom i verzijom vodiča u polju `Prompt-Version`. U Voice Controlu uz kampanju stoji „Traje kao test“.

Web-test u pregledniku **ne** koristi vodič iz Airtablea, nego nacrt iz koda ([`deploy.md`](../../runbooks/deploy.md), „Deploy mit Kampagnen“).

## 4. Pokretanje kampanje

**Potrebno je Denisovo „bestätige“:** Nakon toga kreću stvarni pozivi.

Prije toga provjerite ([`kampagnen-betrieb.md`](../../runbooks/kampagnen-betrieb.md), 3.3):

- [ ] Testovi iz koraka 3 su obavljeni i upisani u [`docs/testing/CHANGELOG.md`](../../testing/CHANGELOG.md).
- [ ] Najmanje jedan vodič kampanje ima `Status` = `Aktiv` (vodič u statusu `Test` ne računa se za stvarne leadove).
- [ ] `Start` je dostignut, `Rechtsgrundlage`, `Produkt`, `Kampagnen-ID` su popunjeni.
- [ ] Leadovi imaju kampanju. To radi n8n workflow „Leads aus Firmen“ (leadovi iz firmi); pokreće se ručno i traži posebno „bestätige“.
- [ ] Kill-switch, testni rad i vrijeme poziva namjerno su otvoreni ([`kill-switch.md`](../../runbooks/kill-switch.md)).

Zatim prevucite karticu u kolonu **„Aktiv“**.

**Rezultat:** Nakon sljedećeg pokretanja dispečera u vrijeme za pozive, u tabeli `Anrufe` stoje novi redovi s ovom kampanjom. U Voice Controlu (stranica Kampanje) stoji „Traje“.

**Nema poziva?** Provjerite redom: status, početak i kraj, pravni osnov, važeći aktivan vodič, dnevni limit i udio linija nisu dostignuti, leadovi s kampanjom i `Wählbar` = uključeno, kill-switch. Vodič s neispravnim poljem se **preskače bez poruke**; od 2026-12-14 dnevni izvještaj prijavljuje kampanju koja traje bez važećeg aktivnog vodiča kao „Leitfaden fehlt“ (nedostaje vodič) ([03](03-alerts-und-tagesbericht.md)). Pogledajte [05 Problemi](05-fehlerfaelle.md).

## 5. Pauziranje, nastavak, završetak

| Šta | Gdje | Djelovanje |
| --- | --- | --- |
| Pauziranje | Interfejs: prevucite karticu u „Pausiert“. Ili Voice Control, kartica „Upravljanje“, dugme **„Pauziraj“** (poglavlje [02](02-voice-control.md)) | od sljedećeg pokretanja dispečera nema novih poziva za ovu kampanju |
| Nastavak | prevucite karticu u „Aktiv“, ili dugme **„Nastavi“** | kao pokretanje; potrebno je „bestätige“ |
| Završetak | prevucite karticu u „Beendet“, ili popunite `Ende` | kao pauziranje |

Šta pri pauzi i završetku **i dalje teče** ([`kampagnen-betrieb.md`](../../runbooks/kampagnen-betrieb.md), 1.3):

- razgovori koji su u toku;
- follow-up mailovi za poslane ponude;
- popusti iz akcija kampanje, i kada kupac nazove nazad.

Za pravila kampanje u statusu `Pausiert` ili `Beendet` TheirStack ne preuzima oglase (#217, u n8n-u od 2026-12-24; samo preuzimanje je još isključeno).

Dogovoreni povratni pozivi i drugi termini kampanje tokom pauze se **ne** zovu. Ako je uključen „Ergebnisabgleich“ (usklađivanje ishoda), on drugi termin 45 minuta nakon početka postavlja na `rescheduled` i blokira lead (`Wählbar` = isključeno, napomena o grešci). Danas je isključen, pa propušteni termin jednostavno ostaje kakav jeste (#180). Zato prije pauze pogledajte otvorene povratne pozive i druge termine; nakon nastavka provjerite blokirane leadove ([04](04-leads-rueckrufe-dnc.md)).

Pri **završetku** dodatno ručno uradite sljedeće, jer to ne radi nijedan workflow:

1. `Status` na `Beendet`, i ako je `Ende` već prošao.
2. Akcije kampanje: isključite `Aktiv`.
3. Pravila za leadove te kampanje: isključite `Scraping aktiv`.
4. Riješite otvorene povratne pozive i druge termine.

Šta treba biti s leadovima, ponudama i follow-upovima završene kampanje **nije odlučeno** ([`kampagnen-betrieb.md`](../../runbooks/kampagnen-betrieb.md), odjeljak 5, pitanja 2 do 6).

## 6. Održavanje vodiča

Tačan tekst određuje i odobrava **Denis**. Izmjena vodiča računa se kao izmjena prompta: test prema [`docs/testing/CHANGE-RULES.md`](../../testing/CHANGE-RULES.md) i unos u [`docs/testing/CHANGELOG.md`](../../testing/CHANGELOG.md).

**Kreiranje novog vodiča:** stranica **Leitfäden** → „+“.

| Polje | Pravilo, inače se vodič preskače bez poruke |
| --- | --- |
| Leitfaden (naziv) | obavezno, najviše 120 znakova |
| Kampagne | tačno jedna |
| Einsatz (primjena) | `standard` važi ako nijedan drugi ne odgovara. Bez vodiča za `standard` ne zovu se leadovi za čiju primjenu nema posebnog vodiča |
| Ziel, Einstieg, Positionierung (cilj, uvod, pozicioniranje) | obavezno, svako najviše 600 znakova |
| Fragen, Verboten (pitanja, zabranjeno) | jedan unos po redu, najviše 8 redova, svaki red najviše 300 znakova |
| Einwände (prigovori) | kao pitanja; svaki red `prigovor => odgovor` |
| Rabatt-Modus (način popusta) | prazno ili `nie_als_einstieg` = standard. `aktion_darf_genannt_werden` = agentica smije spomenuti trenutno važeću akciju već u uvodu (#229). Agent i workflowi poznaju drugu vrijednost od 2026-12-22 |
| Version (verzija) | obavezno, samo slova, cifre, `.`, `_`, `-`, npr. `2026-12-10.1` |
| Status | `Entwurf`, `Test`, `Aktiv`, `Archiv`. Samo `Aktiv` ide stvarnim kupcima |
| Freigegeben am, Freigegeben von (odobreno dana, odobrio) | nakon Denisovog odobrenja; `Freigegeben am` je dovoljan dokaz |

Izvori: `dispatcher.ts`, `guideOk` i `pickGuide`; detalji u [06 Kampagnen](../../technik/06-kampagnen.md), odjeljak 3.

**Izmjena vodiča: nikad ne prepisujte aktivni.** Svaka izmjena aktivnog vodiča ide stvarnim kupcima bez testa. Ovako je ispravno ([`kampagnen-betrieb.md`](../../runbooks/kampagnen-betrieb.md), 3.8):

1. Kreirajte novi zapis: ista kampanja, ista primjena, **viša verzija**, status `Test`.
2. Testirajte kao u koraku 3. Testni leadovi dobijaju novu verziju, stvarni i dalje staru.
3. Nakon Denisovog odobrenja: novi vodič na `Aktiv` i popunite polja o odobrenju, stari na `Archiv`.

**Pažnja kod stranice „Tekstovi“ u Voice Controlu:** Ona odmah prepisuje izabrani vodič, i aktivni, i ne povećava verziju. Zato tamo mijenjajte samo vodič u statusu `Entwurf` ili `Test`. Primjena, status i verzija stoje tamo uz izabrani tekst.

**Rezultat:** U tabeli `Anrufe` polje `Prompt-Version` kod novih poziva pokazuje novu verziju (ispred „+“; iza toga stoji oznaka tekstova kampanje, #224). Ako i dalje pokazuje staru, novi vodič je neispravan (provjerite tabelu iznad) ili njegova verzija nije viša: kod više važećih vodiča pobjeđuje najviša verzija.

Razgovor koji je u toku uvijek zadržava vodič s kojim je počeo.

## 7. Održavanje akcije (popust)

> **Koliki je popust dozvoljen stoji samo u Airtableu.** Za svaki kanal važi manja vrijednost od `Prozent` ovdje i `Max Rabatt %` kod kanala; ako jedna nedostaje, nema popusta (#460). Procenat i period određuje Denis.

**Kreiranje:** stranica **Aktionen** (kalendar) → kliknite na dan ili „+“.

| Polje | Šta unijeti |
| --- | --- |
| Aktion (akcija) | naziv, npr. „Weihnachtsaktion“ (božićna akcija) |
| Kampagne | tačno jedna |
| Aktiv | uključeno |
| Prozent (procenat) | cijeli broj, `10` = 10 %. Prazno = nema popusta. Ako je vrijednost veća od `Max Rabatt %` kanala, važi vrijednost kanala |
| Art (vrsta) | `verhandlungsrabatt_bis` ili `fester_aktionsrabatt`. Obje danas djeluju isto: `Prozent` je gornja granica, agentica ništa ne odbija sama (#460) |
| Gültig von, Gültig bis (važi od, važi do) | period; kraj ne smije biti prije početka. Ponuda važi najduže do „Gültig bis“ |
| Gilt für (važi za) | `kampagne`, `portal`, `kanal_art` ili `kanal`; uz to odgovarajuće polje (`Portal`, `Kanal-Art`, `Kanäle`). Ako odgovara više njih, računa se samo najspecifičnija: kanal prije vrste kanala, prije portala, prije kampanje. `angebot` ne birajte, nema djelovanja (#460) |
| Info für die Agentin (informacija za agenticu) | šta agentica smije reći, **bez cijena**, najviše 600 znakova. Do nje stiže samo kod `kampagne` i `portal` |
| Priorität | 1 = prvo, kod više akcija istog nivoa |

Izvori: [`airtable/schema.md`](../../../airtable/schema.md), tabela `Aktionen`; [`kampagnen-betrieb.md`](../../runbooks/kampagnen-betrieb.md), 3.7.

**Rezultat:** Od sljedećeg poziva agentica smije leadovima ove kampanje dati popust do te visine. U Voice Controlu (stranica Kampanje) uz akciju stoji „važi danas“.

**Završetak:** isključite `Aktiv`. Djeluje od sljedeće ponude, i u razgovorima koji su u toku. Već poslane ponude ostaju.

## 8. Postavljanje pravila za leadove i limita za scraping

Pravilo za leadove određuje koje firme ulaze u kampanju i kako se traže oglasi. Stranica **Lead-Regeln** → „+“ ili otvorite postojeće pravilo.

| Polje | Značenje | Djeluje li danas? |
| --- | --- | --- |
| Regel, Kampagne (pravilo, kampanja) | naziv, tačno jedna kampanja | – |
| Aktiv | računaju se samo aktivna pravila | da (preuzimanje s TheirStacka) |
| Lieferant (dobavljač) | `theirstack` ili `apify`; prazno = `apify`. Preuzimanje s TheirStacka uzima samo pravila s `theirstack` | da (preuzimanje s TheirStacka) |
| Quellen (izvori) | `indeed`, `stepstone`, `stellenanzeigen` | da (preuzimanje s TheirStacka) |
| Suchbegriffe (pojmovi pretrage) | jedan pojam po redu | da (preuzimanje s TheirStacka) |
| Anzeige Alter von / bis Tage (starost oglasa od / do dana) | starost oglasa. Ko postavi „von“ (od), postavlja i „bis“ (do) (#216) | da, pri dodjeli novih leadova kampanji (workflow „Leads aus Firmen“, ručno) |
| Firmengröße von / bis, Max Anzeigen je Firma, Zusätzliche Ausschlüsse (veličina firme od / do, najviše oglasa po firmi, dodatna isključenja) | filteri za firme | da, kao red iznad |
| **Scraping aktiv** | isključeno = za ovo pravilo se ništa ne preuzima | da |
| **Limit Anzeigen je Lauf** (limit oglasa po pokretanju) | gornja granica po preuzimanju | da (preuzimanje s TheirStacka) |
| Kostendeckel USD je Lauf / je Monat (gornja granica troškova u USD po pokretanju / mjesečno) | gornja granica troškova | da (preuzimanje s TheirStacka, u n8n-u od 2026-12-24, #217). Dostignutu granicu prijavljuje alarm (#223) |
| Zeitplan (raspored) | `manuell`, `taeglich`, `woechentlich` | **ne**: danas se preuzima samo ručno |

Izvori: [`airtable/schema.md`](../../../airtable/schema.md), tabela `Lead-Regeln`; [`theirstack-core.js`](../../../n8n/workflows/src/lib/theirstack-core.js) čita `Aktiv`, `Scraping aktiv`, `Lieferant`, `Limit Anzeigen je Lauf`, `Kostendeckel USD je Lauf`, `Kostendeckel USD je Monat`, `Suchbegriffe`, `Quellen` i raspored; dostignutu granicu prijavljuje [`alert.ts`](../../../n8n/workflows/src/alert.ts) (#223); [`n8n/workflows/CHRONIK.md`](../../../n8n/workflows/CHRONIK.md), „Töpfe und Budget für den TheirStack-Abruf“; dodjela: na istom mjestu „Kampagne am Lead“, dodatak u 15:37 (u n8n-u od 2026-12-10, samo za kampanje u statusu `Aktiv` ili `Test`). Šta je isto za sve kampanje (lista blokada, DNC, čvrsta isključenja): `schema.md`, uvod u `Lead-Regeln`.

**„Scraping aktiv“ ništa ne pokreće.** Preuzimanje s TheirStacka radi samo ručno u n8n-u, prvo u načinu „nur zählen“ (samo brojanje), i troši kredite. Pokrećite ga samo nakon „bestätige“. Uključiti i isključiti scraping možete i u Voice Controlu (poglavlje [02](02-voice-control.md)).

Prihvatanje novih prijedloga za pojmove pretrage: [`suchbegriffe-vorschlaege.md`](../../runbooks/suchbegriffe-vorschlaege.md) (workflow je kreiran u n8n-u 2026-12-10, neaktivan; stanje 2026-12-14).

## Hitan slučaj

Pogrešan vodič ili pogrešan popust je u upotrebi: [03 Alarmi i dnevni izvještaj](03-alerts-und-tagesbericht.md), „Hitno zaustavljanje“, i [`kampagnen-betrieb.md`](../../runbooks/kampagnen-betrieb.md), odjeljak 4.
