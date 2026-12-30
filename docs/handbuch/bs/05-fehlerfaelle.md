# 05 Problemi: šta vidim, šta radim?

- **Stanje:** 2026-12-10, `main` `e632554`.
- **Izvori:** link uz svaki red. Smetnje u Voice Controlu: [`dashboard.md`](../../runbooks/dashboard.md), „Störungen“; prekidači: [`control.ts`](../../../dashboard/src/control.ts); kampanje: [`kampagnen-betrieb.md`](../../runbooks/kampagnen-betrieb.md); incidenti: [`incident.md`](../../runbooks/incident.md).

Osnovno pravilo: **U nedoumici zaustavite** ([hitno zaustavljanje](03-alerts-und-tagesbericht.md#hitno-zaustavljanje)), zatim obavijestite Denisa i otvorite issue. U issue idu samo ID-ovi, bez naziva firmi, brojeva telefona, e-mail adresa i sadržaja razgovora.

## Prijava i prikaz u Voice Controlu

| Šta vidim | Značenje | Šta uraditi |
| --- | --- | --- |
| Jednokratni kod ne stiže | Adresa nije dozvoljena | Pitajte Denisa. Pristup mijenja vlasnik na dva mjesta ([`dashboard.md`](../../runbooks/dashboard.md), „Zugang ändern“) |
| „Kein Zugriff“ (nema pristupa) nakon prijave | Adresa nedostaje na listi dashboarda | kao iznad |
| 503 „Zugangsprüfung ist nicht eingerichtet“ (provjera pristupa nije podešena) | U dashboardu nedostaje postavka | javite tehnici (Adel, Claude) |
| „Prijava je istekla …“ | Prošla su 24 sata | ponovo učitajte stranicu, ponovo se prijavite |
| „Nema veze sa dashboardom.“ | Mreža ili server nisu dostupni | učitajte ponovo kasnije |
| „Dostignut Airtable limit zahtjeva (429)“ | Airtable blokira bazu 30 sekundi, **i za dispečera i agenticu** | **Ne učitavajte ponovo.** Zatvorite drugi prozor dashboarda. Ako se ponavlja: issue |
| „Airtable odbija pristup (401/403)“ | Token za čitanje je istekao ili je opozvan | javite tehnici ([`dashboard.md`](../../runbooks/dashboard.md), korak 1) |
| „Dostignuta granica upita.“ | Tabela je veća nego što dashboard čita | Brojevi su donje granice. Otvorite issue |
| „Brojevi ispod su od … i mogu biti zastarjeli.“ | Airtable se pri posljednjem pokušaju nije mogao čitati; brojevi su stariji | sačekajte; sljedeći pokušaj za jednu minutu |
| „Stranica nije učitana. Server odgovara greškom (…)“ | Greška dashboarda, često ubrzo nakon deploya | učitajte ponovo; ako ostane: issue sa sadržajem zagrade |
| „Stranica nije potpuno prikazana.“ | Greška pri iscrtavanju u pregledniku | Otvorite konzolu preglednika, unos `renderPage` kopirajte u issue (bez naziva firmi) |
| Samo početna stranica, navigacija nedostaje ili ne reaguje | `pages.js` nije učitan (stranice su deployane od 2026-12-14) | učitajte ponovo; inače runbook `dashboard.md`, traženje grešaka |
| Brojevi ne odgovaraju onome što se zove | Pravila u dispečeru i u dashboardu se razilaze | otvorite issue |

## Prekidači u Voice Controlu

Poruka „Nije sačuvano (*kod*)“. **Ništa** nije promijenjeno.

| Kod | Značenje | Šta uraditi |
| --- | --- | --- |
| `status_transition_not_allowed` | Kampanja nije na `Aktiv` ni `Pausiert` | Promijenite status u Airtable interfejsu ([01](01-kampagnen.md)) |
| `rule_inactive` | Scraping se može uključiti samo za aktivno pravilo za leadove | Pravilo u interfejsu na `Aktiv` |
| `config_key_missing` | Ključ nedostaje u `Config` ili postoji dvaput | javite tehnici |
| `hard_limit_unclear` | `max_parallel_hard_limit` nedostaje, postoji dvaput ili nije broj | javite tehnici |
| `over_hard_limit` | Više linija od gornje granice | manji broj; gornju granicu mijenja samo vlasnik |
| `stopped_concurrently` | Pri uključivanju je neko ili zaustavljanje zbog greške istovremeno isključilo; dashboard je ponovo isključio | Pogledajte uzrok u dnevniku grešaka, zatim ponovo uključite |
| `dial_on_revert_failed` | Uključivanje se moralo poništiti, a vraćanje nije uspjelo | **odmah** postavite `Config.dial_enabled` u Airtableu na `false` ([`kill-switch.md`](../../runbooks/kill-switch.md)) |
| `not_configured` | Nedostaje token za pisanje (tako do 2026-12-14 u 21:05; od tada je postavljen, pročitano u Cloudflareu 2026-12-17) | Postavlja ga vlasnik ([`dashboard.md`](../../runbooks/dashboard.md), nivo 3). Do tada mijenjajte u Airtableu |
| `bad_response` ili samo broj (na primjer `403`, `502`) | Dashboard nije potvrdio klik: odgovor je stigao bez potvrde Workera, na primjer jer je prijava istekla (od naknadne ispravke uz #221, deployano 2026-12-14; prije toga je u tom slučaju pisalo „Nema promjene“) | Ponovo učitajte stranicu i prijavite se. Kartica zatim pokazuje vrijednost koja stoji u Airtableu; tek tada ponovo kliknite |
| `record_not_found` | Zapis više ne postoji | ponovo učitajte stranicu |
| `auth` | Token za pisanje odbijen | javite tehnici |
| `rate_limit` | Airtable limit zahtjeva | sačekajte minutu |
| `airtable_error`, `network` | Airtable ili mreža nisu dostupni | ponovo kasnije; u hitnom slučaju direktno u Airtableu |
| `log_failed_not_changed` | Unos u dnevnik grešaka nije uspio; ništa nije promijenjeno (od #364, deployano 2026-12-14) | ponovo kasnije |
| `not_changed_log_stale` | Ništa nije promijenjeno, ali u dnevniku grešaka stoji unos o promjeni, a ispravni unos nije uspio | javite tehnici; unos u dnevniku grešaka dopunite ručno |
| `change_unclear` | Istek vremena pri pisanju; otvoreno je da li je vrijednost upisana | **Pogledajte u Airtableu** koja vrijednost stoji; javite tehnici |
| `log_failed_reverted`, `log_failed_not_reverted`, `log_failed_newer_value` | Samo do deploya #364: unos nije uspio, promjena je poništena odnosno nije poništena | Pogledajte u Airtableu koja vrijednost stoji |

## Kampanje

| Šta vidim | Vjerovatan uzrok | Šta uraditi |
| --- | --- | --- |
| Kampanja `Aktiv`, ali nema poziva | Pozivanje je isključeno (`Config.dial_enabled` = `false`, stanje 2026-12-24); niko se ne zove | sačekajte: uključuje se tek za pilot (#180) |
| Kampanja „Traje“, ali nema poziva | neispravan ili nepostojeći aktivan vodič (preskače se bez poruke); nema leadova s kampanjom; dnevni limit ili udio linija `0` ili dostignut; kill-switch; testni rad | provjerite redom, [01](01-kampagnen.md), korak 4 |
| Voice Control pokazuje „Još nije počela“, „Nedostaje početak“ ili „Nedostaje pravni osnov“ | polje u kampanji | dopunite polje (pravni osnov samo od Denisa) |
| Voice Control pokazuje „Period je istekao“, status je još `Aktiv` | Status se ne mijenja sam | završite kampanju ([01](01-kampagnen.md), korak 5) |
| `Prompt-Version` nakon izmjene pokazuje staru verziju | novi vodič je neispravan ili njegova verzija nije viša | provjerite pravila za vodič ([01](01-kampagnen.md), korak 6) |
| Popust iz akcije se ne nudi | akcija isključena ili van perioda; `Prozent` prazno; `Max Rabatt %` kod kanala prazno ili toliko visoko da bi cijena pala ispod nabavne; pogrešan nivo u „Gilt für“; specifičnija akcija bez `Prozent` ima prednost | [01](01-kampagnen.md), korak 7 |
| **Pogrešan vodič ili pogrešan popust je u upotrebi** | – | [hitno zaustavljanje](03-alerts-und-tagesbericht.md#hitno-zaustavljanje), zatim [`kampagnen-betrieb.md`](../../runbooks/kampagnen-betrieb.md), odjeljak 4 |
| Lead dolazi u pogrešnu kampanju | prioritet kampanja, pravila za leadove | Provjerite prioritet. Pri sljedećem pokretanju „Leads aus Firmen“ (ručno, traži „bestätige“) lead sam prelazi u kampanju koja pobjeđuje po prioritetu (#215) |

Redovi o kampanjama provjereni su 2026-12-25 u izvornom kodu koji tako radi u n8n-u; sa stvarnim pozivima još ne (#180).

## Pozivi, leadovi, uplate

| Šta vidim | Šta uraditi |
| --- | --- |
| Alarm „Kill-Switch ausgelöst“ (kill-switch aktiviran) | [03](03-alerts-und-tagesbericht.md), „Šta uraditi kod kojeg alarma“ |
| Leadovi na listi za provjeru | [04](04-leads-rueckrufe-dnc.md), „Provjera blokiranih leadova“ |
| „Dogovoren povratni poziv, lead blokiran“ veće od 0 | [04](04-leads-rueckrufe-dnc.md), „Povratni pozivi“ |
| Neko je pozvan uprkos zahtjevu za blokadu, pogrešan poziv, žalba | Kill-switch, lead na DNC, obavijestite Denisa ([`incident.md`](../../runbooks/incident.md)) |
| Agentica govori nešto pogrešno (cijena, usluga, izostala napomena da govori AI) | Kill-switch, obavijestite Denisa ([`incident.md`](../../runbooks/incident.md)); ocjenjuje se samo prema transkriptu |
| Uplata s „Iznos odstupa“, dvostruka ili pogrešna uplata | `Config.payment_enabled` = `false`; u Stripeu ništa ne brišite. O povratu novca odlučuje Denis ([`incident.md`](../../runbooks/incident.md)) |
| Podaci poslani pogrešnoj osobi, pristupni podaci negdje vidljivi | odmah obavijestite Denisa; [`SECURITY.md`](../../../SECURITY.md) |
| Mail kupcima se ne šalje | Očekivano dok u n8n-u nedostaje Gmail. Tabela `Follow-ups`, kolona `Fehler` |

## Formular nakon uplate

Formular „Angaben für Ihre Stellenanzeige“ (podaci za vaš oglas; `/form/stepsales-angaben?token=…`) je link iz maila nakon uplate. Odgovori stoje u tabeli `Einreichungen` u koloni `Antworten`, datoteke pored; tim dobija zadatak u Telegramu.

| Šta vidim | Vjerovatan uzrok | Šta uraditi |
| --- | --- | --- |
| Kupac je poslao, ali je `Antworten` prazno ili još stoji `Wird gespeichert · …` (sprema se) | Spremanje je prekinuto ili drugi tab nakratko blokira; rezervacija ističe nakon dvije minute | sačekajte dvije minute i pročitajte ponovo; inače zamolite kupca da ponovo otvori link i pošalje jednom |
| Kupac vidi „Diese Eingabe wurde nicht gespeichert …“ (ovaj unos nije sačuvan) | Formular je već bio završen ili je u istom trenutku spremljen na drugom mjestu | Provjerite u `Einreichungen`; ako stoji `eingereicht` (predano), sve je tu. Inače neka ponovo otvori link |
| Kupac vidi „Ihre Angaben konnten gerade nicht gespeichert werden …“ (vaši podaci trenutno nisu mogli biti sačuvani) | Spremanje konačno nije uspjelo; rezervacija je oslobođena | Zamolite kupca da ponovo otvori link i pošalje jednom. Ako opet ne uspije: obavijestite tehniku i provjerite pokretanje u n8n-u |
| Odgovori djeluju nepotpuno ili izmiješano, ili je zadatak u Telegramu stigao dvaput odnosno s drugim stanjem | Vrlo rijetko: dva istovremena slanja istog kupca (npr. dva taba) su se preklopila. Airtable nema uslovno pisanje; preostali razmak između provjere i spremanja svjesno je prihvaćen ([tehnika](../../technik/03-workflows.md), „Nach Zahlung“) | U `Einreichungen` i Telegramu razjasnite koja verzija važi; zamolite kupca za potvrdu; dvostruki zadatak ne objavljujte dvaput. Prije ponovnog spremanja razjasnite koji odgovori trebaju važiti. Obavijestite tehniku i zabilježite u issueu |

Ako je uključen vlastiti formular `stepsales.net/angaben` (#180, danas isključen), važe poruke i koraci u [runbooku](../../runbooks/angaben-formular.md), na primjer za „Dieser Link ist abgelaufen“ (ovaj link je istekao).

Različiti kupci imaju različite linkove za formular i ne smetaju jedni drugima; preostali rizik odnosi se samo na isti link.

## Ko pomaže

| Tema | Ko |
| --- | --- |
| Odluke, sadržaji, odobrenja („bestätige“), povreda podataka | Denis |
| Tehnika: dashboard, n8n, agent, deploy | Adel; Claude po nalogu |
