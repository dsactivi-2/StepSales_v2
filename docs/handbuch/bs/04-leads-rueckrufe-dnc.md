# 04 Leadovi, povratni pozivi i „ne zovite više“

- **Stanje:** 2026-12-10, `main` `e632554`; podaci o Voice Controlu provjereni u izvornom kodu 2026-12-29.
- **Izvori:** [`airtable/schema.md`](../../../airtable/schema.md) (pravila za n8n, vrijednosti statusa), [`docs/contracts/tools-webhook.md`](../../contracts/tools-webhook.md) (`log_call_outcome`), [`n8n/workflows/CHRONIK.md`](../../../n8n/workflows/CHRONIK.md) („Rückruf absichern“, „Grundbestand geladen“), [`kill-switch.md`](../../runbooks/kill-switch.md), [`incident.md`](../../runbooks/incident.md), [`inbound.md`](../../runbooks/inbound.md), [AGENTS.md](../../../AGENTS.md) §5.

Leadovi se mijenjaju u **Airtableu**, tabela `Leads`. Stranica „Leads“ u interfejsu „Kampagnen-Verwaltung“ služi samo za pregled, tamo se može mijenjati samo `Notizen Team` (bilješke tima) ([`kampagnen-verwaltung.md`](../../runbooks/kampagnen-verwaltung.md)). U Voice Controlu se mogu odobriti ili odbiti leadovi na provjeri (odjeljak „Provjera i odobravanje novih leadova“), a od 2026-12-30 i kreirati i uređivati leadovi (#832, [02](02-voice-control.md)).

## Kada se lead zove?

Samo ako je **sve** ispunjeno (`schema.md`, pravila 2 i 3):

- `Wählbar` = uključeno i `DNC` = isključeno;
- `Status` nije `paid`, `onboarding_pending`, `fulfilled`, `closed_lost`, `no_fit` ni `dnc`;
- `Versuche` (pokušaji) ispod `Config.max_attempts`, `Nächster Versuch` (sljedeći pokušaj) prazno ili dostignuto, telefon postoji;
- u testnom radu: `Testdaten` = uključeno;
- Dodatno: Lead ima kampanju i kampanja traje ([01](01-kampagnen.md)).

Uz to pozivanje (kill-switch) i vrijeme poziva.

## Provjera i odobravanje novih leadova

Novi leadovi iz preuzimanja stižu s **`Wählbar` = isključeno** (`n8n/workflows/CHRONIK.md`, „Grundbestand geladen“). Pravila provjere postavljaju `Eligibility Status`:

| Eligibility Status | Značenje |
| --- | --- |
| `eligible` | pravila ispunjena |
| `needs_review` | treba provjeriti čovjek; razlozi stoje u `Eligibility Gründe` |
| `blocked` | blokiran pravilima |

> **Odobravanje i odbijanje (#288, stanje 2026-12-22):** u Voice Controlu na početnoj stranici, kartica „Leadovi na provjeri“ ([02](02-voice-control.md)). Odobriti smiju Denis i Adel; odobrenje ujedno dozvoljava i poziv. Kartica prvo traži potvrdu i odbija blokirane leadove. Odobravanje je provjereno na testnom leadu, odbijanje još nije. Na stranici u Airtable interfejsu „Kampagnen-Verwaltung“ odobrenje djeluje tek kada su uključene tri automatizacije (kreirane, isključene).

U Voice Controlu (stranica „Leadovi“) stanje provjere stoji kao „pravila ispunjena“, „blokiran pravilima“ ili „na provjeri“.

## Provjera blokiranih leadova (lista za provjeru)

**Ko:** Adel, svakog radnog dana do 10:00; zamjena Denis (Denisova odluka, 2026-12-22, [`pilot-ablaeufe.md`](../../runbooks/pilot-ablaeufe.md)).

Leadovi s `Wählbar` = isključeno i napomenom o grešci (`Fehlernotiz`) stoje u Voice Controlu na **listi za provjeru** na početnoj stranici ([02](02-voice-control.md)). Tipične napomene:

| Napomena o grešci (njemački tekst iz izvornog koda) | Uzrok | Šta uraditi |
| --- | --- | --- |
| „<Zeit> Anruf <Call-ID> ohne Ergebnis – bitte prüfen“ ili „… ohne Ergebnis beendet (room_finished) – bitte prüfen“ (poziv bez ishoda – provjerite) | Razgovor je završio bez spremljenog ishoda (Ergebnisabgleich, LiveKit-Ereignisse) | Pogledajte poziv u tabeli `Anrufe` (zabilježite samo ID-ove). Ako je bilo tehničke prirode, ponovo oslobodite lead |
| „<Zeit> Dispatch fehlgeschlagen (<Call-ID>): …“ (pokretanje poziva nije uspjelo) | LiveKit nije prihvatio poziv (dispečer); uz to zaustavljanje zbog greške zaustavlja pozivanje | Razjasnite uzrok ([`kill-switch.md`](../../runbooks/kill-switch.md)), zatim oslobodite |
| „Zweittermin am <Zeit> nicht gewählt – neu vereinbaren“ (drugi termin nije pozvan – dogovorite novi) | Drugi termin nije održan ni 45 minuta nakon početka (npr. kampanja pauzirana) | Dogovorite novi termin, zatim oslobodite |
| „Anrufer wünscht einen Anruf, wird nicht automatisch gewählt (…) – bitte selbst klären“ (pozivalac želi poziv, ne zove se automatski – riješite sami) | Neko nas je nazvao i dogovorio povratni poziv; razlog u zagradi sprječava automatsko pozivanje | Nazovite sami do dogovorenog vremena (`Rückruf am`); kod „Sperrwunsch“ (zahtjev za blokadu) prvo razjasnite je li poziv zaista željen. „ausgeschlossene Firma“ (isključena firma) znači: tamo obično ne prodajemo (npr. agencija za zapošljavanje, prevelika firma); čovjek odlučuje šta će ponuditi telefonom |
| „<Zeit> Person möchte einen Menschen sprechen – Kollege ruft zurück bis Ende <Tag>“ (osoba želi razgovarati s čovjekom – kolega zove do kraja dana <dan>) | želja u razgovoru (Agent-Tools, #637) | ne oslobađajte prije nego što je kolega nazvao; postupak: [`pilot-ablaeufe.md`](../../runbooks/pilot-ablaeufe.md), odjeljak 7 |
| Ishod `wrong_person` ili `failed` kod posljednjeg poziva | Agentica je prijavila pogrešnu osobu ili grešku | Provjerite podatke kod leada. Ako je `Wählbar` još uključeno, smetnja je bila samo na liniji: ne radite ništa, sljedeći pokušaj je planiran (#909, u n8n-u od 2026-12-29) |

Izvori: [`ergebnisabgleich.ts`](../../../n8n/workflows/src/ergebnisabgleich.ts), [`livekit-ereignisse.ts`](../../../n8n/workflows/src/livekit-ereignisse.ts), [`dispatcher.ts`](../../../n8n/workflows/src/dispatcher.ts); `wrong_person` i `failed`: [ugovor o sučelju](../../contracts/tools-webhook.md), `log_call_outcome`.

**Oslobađanje** (samo ispravni leadovi, [`kill-switch.md`](../../runbooks/kill-switch.md), „Wieder freigeben“):

1. Airtable → `Leads` → zapis (s liste za provjeru jednim klikom).
2. `Wählbar` = uključeno.
3. Ispraznite `Fehlernotiz`.

**Nikad ne oslobađajte:** leadove s `DNC` = uključeno ili statusom `dnc`, `no_fit`, `closed_lost`.

## Povratni pozivi

**Ako agentica dogovori povratni poziv** (ishod „Dogovoren povratni poziv“), lead se i dalje može zvati i kao sljedeći pokušaj dobija dogovoreno vrijeme. Ako nedostaje sat, važi 10:00 (`Config.callback_default_time`); ako podatka uopće nema, 7 dana kasnije (`Config.callback_default_days`). Vrijeme se pomjera u vrijeme za pozive. Ove dvije vrijednosti su prijedlog; Denisova potvrda još je otvorena (#60).

U Voice Controlu, kartica **Lista čekanja**:

| Prikaz | Šta uraditi |
| --- | --- |
| Dospjeli povratni pozivi, „od toga kasni više od 60 minuta: N“ | Provjerite da li se zove: pločica „Pozivanje“; je li kampanja pauzirana? |
| **Dogovoren povratni poziv, lead blokiran** | Kupac čeka, ali lead ima `Wählbar` = isključeno. Otvorite lead, razjasnite razlog u `Fehlernotiz`, oslobodite ga ili pitajte Denisa |

Ako povratni poziv kasni više od 30 minuta (`Config.callback_overdue_minutes`), Ergebnisabgleich upisuje unos u dnevnik grešaka (nivo `error`), koji stiže kao alarm. Ergebnisabgleich je u n8n-u danas **neaktivan** (`n8n/workflows/README.md`, pregled).

Dok je kampanja pauzirana, njeni povratni pozivi se **ne** zovu ([01](01-kampagnen.md), korak 5).

**Ako kupac sam nazove nazad**, javlja se inbound agent `stepsales-inbound`, prepoznaje broj i poziva se na posljednji kontakt. Nepoznati pozivaoci kreiraju se kao novi lead (ne može se zvati). Danas samo u web-testu: stvarnih dolaznih poziva bit će tek s brojem i telefonskim priključkom (#9, #18; [`inbound.md`](../../runbooks/inbound.md)).

## „Ne zovite više“ (DNC)

Pravila iz [AGENTS.md](../../../AGENTS.md) §5 (Denisova odluka od 2026-12-17, #503):

- **„Ne zovite više“** (izričit zahtjev za blokadu, i „Nemojte me zvati, radije mi pošaljite mail“) → ljubazno završiti, lead na DNC, nikad više ne zvati.
- **„Nema interesa“** → ljubazno završiti, lead na `closed_lost` i ne može se zvati, ali **bez** DNC. Ako firma kasnije objavi novi oglas, smije se ponovo kontaktirati (#501).

**DNC važi za firmu, ne samo za jedan lead** (#518, preuzeto u n8n; „Leads aus Firmen“ se pokreće ručno): Ako lead ima DNC ili kod firme stoji `DNC` = uključeno, „Leads aus Firmen“ za tu firmu ne kreira novi lead i blokira postojeće. To važi i kada se ista firma pojavi pod drugim imenom ili s drugim brojem, dok se podudaraju zapis, domena web-stranice, neki broj ili ključ firme. Isto ime uz drugi poštanski broj može biti druga firma: lead tada ide na provjeru (razlog `dnc_same_name_other_plz`) i može se zvati tek nakon vašeg odobrenja. Ako u razlozima stoji `phone_of_other_company`, broj već pripada leadu druge firme; uporedite oba. Od #687 (u izvornom kodu) dispečer druge leadove te firme ne zove već od sljedećeg pokretanja, i bez „Leads aus Firmen“. Kod samog leada blokada stoji tek nakon tog pokretanja.

**U razgovoru** to radi sama agentica: ishod „Zahtjev za blokadu poziva“ (`dnc_requested`) postavlja kod leada `DNC` = uključeno i `Wählbar` = isključeno. „Nema interesa“ i „Ne odgovara“ postavljaju `Wählbar` = isključeno ([ugovor o sučelju](../../contracts/tools-webhook.md), `log_call_outcome`). Za lead s DNC alati agentice odbijaju i ponudu, drugi termin, mail i račun (`lead_dnc`).

**Ako prijava agentice nije stigla** (#532, aktivno od 2026-12-25): workflow „LiveKit-Ereignisse“ sam blokira lead ubrzo nakon poziva, a alarm javlja „Sperrwunsch nachgetragen · <Call-ID>“ (zahtjev za blokadu naknadno upisan). Pogledajte poziv. Kod „Sperrwunsch ohne Lead · <Call-ID>“ (zahtjev za blokadu bez leada) pozivalac nije bio povezan ni s jednim leadom: pronađite lead i blokirajte ga ručno. Leadove s istim brojem workflow će ubuduće blokirati sam (napravljeno, još nije uključeno). Ako nema leada, ništa nije blokirano.

**Ručno** (zahtjev je stigao mailom, telefonom ili kao žalba):

1. Airtable → `Leads` → zapis.
2. `DNC` = uključeno.
3. `Wählbar` = isključeno.

**Ako zahtjev za blokadu nije poštovan** (lead je ipak pozvan): to je incident. Prvo [hitno zaustavljanje](03-alerts-und-tagesbericht.md#hitno-zaustavljanje) (kill-switch), zatim blokirajte kako je opisano iznad; Denis odlučuje hoće li se poslati izvinjenje ([`incident.md`](../../runbooks/incident.md), odjeljak 3).

**Nikad:** ne isključujte `DNC` da bi se lead mogao zvati.

DNC blokada važi za sve kampanje. Pri brisanju starih leadova DNC lead zadržava svoj broj telefona, da bi blokada djelovala (`n8n/workflows/README.md`, „Löschfrist Leads“).

## Novi oglas poznate firme (ponovni kontakt)

Denisova odluka od 2026-12-17 (#500, opcija B; #501): Svaki novi oglas za posao poznate firme donosi novi poziv, osim ako je firma ili lead na DNC. **Stanje: preuzeto u n8n, ali „Leads aus Firmen“ je neaktivan i radi samo ručno.** I pri pokretanju se ništa ne dešava dok u `Config` nedostaje ključ `wiederansprache_ab`.

Od #650 (preuzeto u n8n) „Leads aus Firmen“ upisuje samo leadove s `Testdaten`, dok `Config.leads_nur_testdaten` nije `false`. Stvarni leadovi mijenjaju se tek nakon tog prebacivanja.

Šta vidite u Airtableu kada „Leads aus Firmen“ radi:

- **Lead je bio zatvoren** („nema interesa“ = `closed_lost`, `no_fit`, kupac sa završenim nalogom = `fulfilled`, ili potrošeni svi pokušaji poziva, i `inactive`): ponovo stoji kao novi lead. `Status` = `new`, `Wählbar` = isključeno, `Versuche` = 0, stara odluka provjere je ispražnjena. U polju `Anzeige` novi oglas stoji prvi (raniji iza njega), `Anzeigen-Titel` ga navodi. Kampanja se ponovo određuje po prioritetu i može biti drugačija nego prije. **Vi provjeravate i sami uključujete `Wählbar`**, kao kod svakog novog leada (odjeljak „Provjera i odobravanje novih leadova“).
- **Lead je u toku** (otvoren, pokušaji traju, dogovoren povratni poziv ili termin, ponuda, čeka se uplata ili nalog u izradi): ništa se ne vraća na početak. Novi oglas se samo dodaje u polje `Anzeige`.
- **DNC kod leada ili firme:** ništa. Firma se nikad više ne kontaktira.
- **Više novih oglasa odjednom:** jedan novi početak, ne više njih.

Šta ostaje: pozivi u tabeli `Anrufe`, `Letzter Versuch` (posljednji pokušaj), bilješke i kontakt podaci kod leada. Ako je rok za brisanje ispraznio telefon ili kontakt osobu, oni ponovo stižu iz oglasa. S novim početkom rok za brisanje kreće iznova (polje `Neuanlauf am`, #629). Lead čije je kontakt podatke rok za brisanje potpuno ispraznio novi oglas ponovo pokreće i onda kada je prije toga još bio otvoren.

Nema novog početka ako je novi oglas za obuku, praksu ili slično, ako više nije online, ako mu ne odgovara nijedna kampanja koja traje (mjesto pronalaska, starost) ili ako je firma isključena. Ako kasnije neka kampanja odgovara, novi početak dolazi tada.

Firme s mnogo oglasa zbog toga češće dolaze na provjeru. Kočnica ste vi: bez vaše kvačice kod `Wählbar` ne zove se.

## Status leada: Voice Control i Airtable

| Voice Control | Airtable |
| --- | --- |
| Novo | `new` |
| Kontaktiran | `reached` |
| Kvalifikovan | `qualified` |
| Ponuda otvorena | `proposal_pending` |
| Zakazan drugi poziv | `second_call_scheduled` |
| U pregovorima | `negotiating` |
| Usmeno potvrđeno | `verbally_closed` |
| Čeka se uplata | `payment_pending` |
| Plaćeno | `paid` (postavlja samo Stripe webhook) |
| Upitnik otvoren | `onboarding_pending` |
| Ispunjeno | `fulfilled` |
| Izgubljeno | `closed_lost` |
| Ne odgovara | `no_fit` |
| Blokiran (DNC) | `dnc` |
| Neaktivan | `inactive` (nije dobijen nakon tri ciklusa, ADR-0016) |

Izvor: `schema.md`, „Status-Werte“; tekstovi iz [`dashboard/public/i18n.js`](../../../dashboard/public/i18n.js). Šta statusi znače u prodajnom procesu: [`docs/agent-pack/`](../../agent-pack/).
