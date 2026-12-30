# Priručnik za korisnike StepSalesa

[Deutsch](../README.md) · **Bosanski** · [English](../en/README.md)

- **Stanje:** 2026-12-29, nacrt za Denisovo odobrenje (#180). Dana 2026-12-25 provjerena su sva mjesta koja su bila označena znakom ⏳ kao neprovjerena; taj znak više ne postoji.
- **Izvor:** izvorni kod i dokumentacija na `main`, pročitano 2026-12-23; posljednji deploy dashboarda 2026-12-30 u 15:39, s grane `main` `5116667c` (verzija `095d6f71`), stanje n8n-a s alarmom i dnevnim izvještajem od 2026-12-22 i „Agent-Tools“ od 2026-12-23. Svaka stranica navodi svoje izvore.
- **Nije provjereno:** Šta trenutno stoji u Airtableu, šta radi u n8n-u i šta je deployano na LiveKit, za ovaj priručnik nije posebno čitano. Izuzeci: da li su workflowi uključeni, pročitano je u n8n-u 2026-12-25, a status kampanja i vodiča istog dana u Airtableu. Važi dokumentovano stanje iz zapisnika ([`n8n/workflows/README.md`](../../../n8n/workflows/README.md), [`docs/runbooks/deploy.md`](../../runbooks/deploy.md), [`docs/runbooks/dashboard.md`](../../runbooks/dashboard.md), komentari u #221 i #222).
- **Jezici:** njemački, bosanski i engleski (Denisova odluka, 2026-12-29, #180, #238). Ko mijenja stranicu, mijenja je na sva tri jezika u istom PR-u; `agent/tests/test_handbuch_sprachen.py` poredi datoteke, naslove i slike. U nedoumici važi njemački tekst.

Za koga: za sve koji koriste StepSales, bez tehničkog znanja. Šta ovdje stoji: gdje se klikne i šta se zatim dešava. Kako je tehnički napravljeno, stoji u [tehničkoj dokumentaciji](../../technik/README.md) (na njemačkom); ovaj priručnik upućuje na nju i ne ponavlja je.

## Sadržaj

| Stranica | Odgovara na |
| --- | --- |
| [01 Kampanje](01-kampagnen.md) | Kako kreiram, testiram, pokrećem, pauziram i završavam kampanju? Kako održavam vodič, akciju, pravilo za leadove i limit za scraping? |
| [02 Voice Control](02-voice-control.md) | Šta `vc.activi.io` prikazuje na kojoj stranici? Šta radi pet prekidača? |
| [03 Alarmi i dnevni izvještaj](03-alerts-und-tagesbericht.md) | Koje poruke stižu i kada? Šta radim kod kojeg alarma? Kako odmah zaustavljam sve? |
| [04 Leadovi, povratni pozivi, „ne zovite više“](04-leads-rueckrufe-dnc.md) | Kako provjeravam i odobravam leadove? Šta se dešava s povratnim pozivima? Šta uraditi kada neko ne želi više pozive? |
| [05 Problemi](05-fehlerfaelle.md) | Vidim poruku ili nešto nije u redu: šta to znači, šta radim? |
| [06 Promjena cijena kanala](06-kanal-preise-aendern.md) | Gdje mijenjam prodajnu cijenu kanala, od kada važi, kako zamjenjujem testne cijene? |

## Prvo pročitajte: šta danas već djeluje

Mnogi dijelovi su napravljeni, ali još nisu uključeni. Svaka stranica to označava. Ukratko:

| Dio | Stanje 2026-12-30 | Izvor |
| --- | --- | --- |
| Airtable interfejs „Kampagnen-Verwaltung“ | kreiran i objavljen. Održavanje već radi | [`kampagnen-verwaltung.md`](../../runbooks/kampagnen-verwaltung.md) |
| Kampanje pri pozivanju (status, vodič, granice) | Dispečer s pravilima kampanja je u n8n-u od 2026-12-22 u 18:48, a od 2026-12-23 aktivan i objavljen (pročitano u n8n-u). Zove se samo kada je pozivanje uključeno (`Config.dial_enabled`, stanje u [live statusu (#806)](https://github.com/dsactivi-2/StepSales_v2/issues/806)); agenti rade u web-testu | [`kampagnen-betrieb.md`](../../runbooks/kampagnen-betrieb.md), odjeljak 0; [`n8n/workflows/CHRONIK.md`](../../../n8n/workflows/CHRONIK.md), „Lebenszeichen des Dispatchers“ |
| Dodjela novih leadova kampanji (workflow „Leads aus Firmen“, ručno) | u n8n-u od 2026-12-10, od 2026-12-22 na novijem stanju grane `main`; samo za kampanje u statusu `Aktiv` ili `Test`. Pri pokretanju 2026-12-10 u 16:37 obje kampanje bile su na `Entwurf`; nijedan lead nije dobio kampanju. Pročitano u Airtableu 2026-12-25: kampanja 1 je na `Test`, njena tri vodiča također; kampanja 2 je na `Entwurf` | [`n8n/workflows/CHRONIK.md`](../../../n8n/workflows/CHRONIK.md), „Kampagne am Lead“ i „Stand in n8n: Leads aus Firmen“ |
| Pozivi na stvarne brojeve | nema ih. Agenti rade u web-testu | [`AGENTS.md`](../../../AGENTS.md) §1, [`deploy.md`](../../runbooks/deploy.md) |
| Voice Control: početna stranica s karticom „Upravljanje“ | deployano na `vc.activi.io`, posljednji put 2026-12-30 u 15:39, s grane `main` `5116667c` (verzija `095d6f71-f8ca-466e-801d-0b9d716d13b4`), s „Odobri“ i „Odbij“ (#288), nadzornikom (#696), pločicom „Kvalitet razgovora“ (#313) i novim redoslijedom početne stranice (#826). Token za pisanje postavljen je od 2026-12-14 u 21:05; prekidači više nisu ograničeni na prikaz. Prema runbooku nije provjereno da li promjena prekidača uspijeva; odobravanje je provjereno na testnom leadu, odbijanje i DNC nisu | #221, #826; [`dashboard.md`](../../runbooks/dashboard.md), „Deploy-Verlauf“ i „Leads in Prüfung freigeben und ablehnen“ |
| Voice Control: stranice Kampanje, Leadovi, Razgovori, Pretraga leadova, Greške i alarmi, Grupe zanimanja, Termini, Analiza, Tekstovi, Cijene i tok; peti prekidač „Hormonski modul agentice“ | **deployano**, posljednji put s verzijom `095d6f71` od 2026-12-30: s novom navigacijom (#826), alarmnim centrom (#829), terminima (#833), analizom (#834, #837, #838), webhookovima kod smetnji (#836, isključeni bez secreta), tekstovima (#839) te cijenama i tokom (#840, #896). Od 2026-12-30 dodatno: kreiranje i uređivanje kampanja (#831), kreiranje i uređivanje leadova (#832), veze (#845), vrijeme poziva i linije (#846), verzije agenta (#843); poslijepodne Activi dizajn (#826), odvojeni izmjereni i izračunati troškovi po kampanji (#233) i napomena o pozivima koji nedostaju u analizi (#841). U kodu su, ali **još nisu podešeni ili odobreni**: vraćanje agenta na prethodnu verziju (#843), uključivanje n8n workflowa (#842), pitanja o analizi (#841), pristup za agente (#835), vlastita prijava (#830). Kartica „Kreiraj kampanju iz datoteke“ (#245) je podešena i provjerena s testnim podacima; stranica „Razgovori“ (#483) od 2026-12-16. Spremanje transkripata još je neaktivno i lista čitalaca još nije postavljena, zato tamo piše „Nema pristupa“. Token za pisanje postavljen (red iznad) | #222, #284, #360, #483, #826, #829, #833, #834, #836 do #840, #896; [`dashboard.md`](../../runbooks/dashboard.md), „Deploy-Verlauf“; [`transkripte.md`](../../runbooks/transkripte.md) |
| Nadzornik (#696) | deployano 2026-12-23 s verzijom `b96c7e06`: provjerava n8n, LiveKit, Stripe, Apify i alarmni workflow i prijavljuje ispade direktno u Telegram. Provjereno u logu Workera i probnom porukom; stranica nakon prijave nije provjerena | [`dashboard.md`](../../runbooks/dashboard.md), „Wächter“ |
| Alarm i dnevni izvještaj | aktivni u n8n-u. Telegram stiže; mail ne uspijeva jer u n8n-u nedostaje prijava za Gmail. Gornja granica troškova (#223) i znak života dispečera (#536) su u n8n-u od 2026-12-22 | [`n8n/workflows/README.md`](../../../n8n/workflows/README.md), pregled; [`n8n/workflows/CHRONIK.md`](../../../n8n/workflows/CHRONIK.md), „Kostendeckel im Alert“ i „Lebenszeichen des Dispatchers“ |
| Dnevni izvještaj po kampanji s napomenama | **u n8n-u od 2026-12-14** (#223), verzija teksta kampanje od 2026-12-22 (#224) | [`n8n/workflows/CHRONIK.md`](../../../n8n/workflows/CHRONIK.md), „Übernahme Tagesbericht“ i „Textversion der Kampagne“ |
| Odobravanje leadova na provjeri | **djeluje u Voice Controlu** od 2026-12-22 (#288), odobravanje provjereno na testnom leadu. U Airtable interfejsu odobrenje djeluje tek kada su automatizacije uključene (isključene su) | [`dashboard.md`](../../runbooks/dashboard.md), „Leads in Prüfung freigeben und ablehnen“ |
| Uvoz kampanje iz datoteke | **može se koristiti od 2026-12-25** (#245), do sada pokrenuto samo s testnim podacima: Voice Control, stranica „Kampanje“, kartica „Kreiraj kampanju iz datoteke“. Uvijek nastaje nacrt; pravni osnov unosi čovjek | [`n8n/workflows/CHRONIK.md`](../../../n8n/workflows/CHRONIK.md), „Kampagnen-Import“ |

Ako se neka od ovih tačaka promijeni, ova tabela se ažurira u istom PR-u.

## Ko šta smije

| Pravilo | Izvor |
| --- | --- |
| Pristup Voice Controlu i interfejsu „Kampagnen-Verwaltung“: Denis i Adel | [`dashboard.md`](../../runbooks/dashboard.md), [`kampagnen-verwaltung.md`](../../runbooks/kampagnen-verwaltung.md) |
| Tačan tekst vodiča, cijene, popusti, pravni osnov: samo Denis | [`kampagnen-betrieb.md`](../../runbooks/kampagnen-betrieb.md), odjeljak 2 |
| Aktiviranje kampanje, stvarni pozivi, deploy, aktiviranje workflowa: tek nakon „bestätige“ od Denisa ili Adela (od 2026-12-10 Adelovo važi jednako) | [`AGENTS.md`](../../../AGENTS.md) §4 |
| Smije li Adel bez „bestätige“ kreirati, pauzirati ili završiti: **nije uređeno** | [`kampagnen-betrieb.md`](../../runbooks/kampagnen-betrieb.md), odjeljak 5, pitanje 1 |

## Pojmovi

| Pojam | Značenje |
| --- | --- |
| Kampanja (Kampagne) | prodajni projekt s vlastitim vodičem, vlastitim pravilima za leadove i vlastitim akcijama |
| Vodič (Leitfaden) | kako agentica postupa u kampanji: cilj, uvod, pitanja, prigovori, zabrane |
| Akcija (Aktion) | imenovani popust s periodom |
| Pravilo za leadove (Lead-Regel) | koje firme ulaze u kampanju i kako se traže oglasi |
| Lead | firma koja se smije zvati (tabela `Leads`) |
| Dispečer (Dispatcher) | n8n workflow koji svake 2 minute (pon–pet, 8 do 18 sati) odlučuje ko se zove |
| Kill-switch | polje `Config.dial_enabled` u Airtableu. Zove se samo ako je tačno `true` |
| Voice Control | dashboard `vc.activi.io`. Nije upravljanje glasom |
| Testni podaci (Testdaten) | kvačica na gotovo svakom zapisu. U testnom radu zovu se samo takvi leadovi |
| „bestätige“ (potvrđujem) | Denisova riječ odobrenja za svaki korak koji djeluje prema van; Adelova važi jednako ([`AGENTS.md`](../../../AGENTS.md) §4). Uvijek se kaže na njemačkom |

Ostali pojmovi: [tehnička dokumentacija, „Begriffe“](../../technik/README.md#begriffe) (na njemačkom).

## Snimci ekrana

Slike u [`bilder/`](../bilder/) prikazuju Voice Control s **izmišljenim testnim podacima** lokalne zamjene za Airtable (`dashboard/dev/mock-airtable.mjs`), stanje `main` `d9d82208`, snimljeno 2026-12-30 u novom izgledu (#826), jezik njemački, svijetli prikaz. Za snimanje su u zamjeni dodatno uneseni proizvod za obje testne kampanje i prekidač `hormones_enabled`; bez njih lista čekanja pokazuje samo nule, a peti prekidač nema dugme. Nazivi firmi kao „TEST Muster Gastro 24 AG“ su izmišljeni. Na `vc.activi.io` stoje drugi brojevi; nakon kasnijih izmjena slike mogu odstupati od izgleda dashboarda.

Za Airtable interfejs „Kampagnen-Verwaltung“ još nema snimaka ekrana: može se otvoriti samo uz prijavu u Airtable. Dodat će se čim ih napravi neko s pristupom (otvoreno).

## Otvoreno za ovaj priručnik

1. **Proba:** Osoba koja ne poznaje sistem kreira testnu kampanju prema stranici [01 Kampanje](01-kampagnen.md). Rezultat ide u tiket #180. Još nije urađeno; za kreiranje u produkcijskoj bazi potrebno je Denisovo odobrenje.
2. **Jezici:** odlučeno (Denis, 2026-12-29, #180, #238): bosanski i engleski su odmah uključeni. Otvoreno je da čovjek pročita i provjeri oba prijevoda.
3. **Snimci ekrana iz Airtablea** nedostaju (vidi iznad).
4. **Odobrenje tekstova** od Denisa (#180).
