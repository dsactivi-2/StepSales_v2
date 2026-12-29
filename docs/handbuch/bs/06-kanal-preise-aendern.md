# 06 Promjena cijena kanala

- **Stanje:** 2026-12-22, `main` `5351388`. Cijene i kvačice aktivnih kanala tog dana pročitane su u Airtableu, ništa nije mijenjano. Put preko Voice Controla je od 2026-12-29, provjeren u izvornom kodu.
- **Za koga:** Denis. Cijene određuje samo on ([priručnik, „Ko šta smije“](README.md#ko-šta-smije)).
- **Koliko ostaju testne cijene:** do prvog stvarnog kupca (Denisova odluka, 2026-12-22, 13:27, #460).

**Ukratko:** Mijenjate jedan broj, u Airtableu ili u Voice Controlu. Više nije potrebno, ni kod ni deploy. Agentica prodaje po tom broju. Popust daje samo ako ga kampanja ima (`Aktionen`) i ako ga kanal dozvoljava (`Max Rabatt %`), i nikad ispod naše nabavne cijene.

## Gdje stoje cijene

Airtable → baza **StepSales** → tabela **Kanäle** (kanali). Svaki red je jedan kanal. Filtrirajte po `Aktiv` = uključeno, tada vidite samo kanale koji se računaju (danas 11 od 198).

| Polje | Šta znači | Mijenjate li ga? |
| --- | --- | --- |
| `Verkaufspreis netto` (prodajna cijena, neto) | Šta kupac plaća, bez PDV-a | **Da, to je vaša cijena** |
| `Listenpreis SC` (listinska cijena) | Tržišna cijena: koliko kanal košta prema cjenovniku | Da, ako se listinska cijena promijeni |
| `Einkauf netto` (nabavna cijena, neto) | Šta mi sami plaćamo. Agentica je nikad ne saznaje | Samo ako se promijeni naša nabavna cijena |
| `Max Rabatt %` (najveći popust) | Najveći popust na ovaj kanal. 10 znači 10 %, prazno ili 0 znači bez popusta. Polje postoji od 2026-12-22. Uz to kampanja mora imati popust u `Aktionen` (#460, u n8n-u od 2026-12-24) | Da, to je prostor koji dajete agentici |
| `Aktiv` | Kvačica uključena: kanal se smije ponuditi | Da, za uključivanje i isključivanje |
| `Rabatt zum Marktpreis %` (popust na tržišnu cijenu) | Airtable računa sam. Samo za prikaz | Ne |

## Promjena cijene

1. **Izaberite trenutak:** najbolje kada se ne zove. Ako se cijena promijeni usred razgovora, agentica može prvo reći staru cijenu, a zatim kreirati ponudu po novoj.
2. Otvorite tabelu **Kanäle** i pronađite red kanala.
3. U `Verkaufspreis netto` unesite novi broj, bez PDV-a.
4. Provjerite: broj je najmanje jednak `Einkauf netto`. Inače se kanal više ne nudi.
5. Pritisnite Enter. Airtable odmah sprema. Pogrešan unos? Jednostavno ponovo unesite stari broj.

**Ili u Voice Controlu** (od 2026-12-29): **Prodaja → Cijene i tok**, tabela „Kanali“. Tamo se može promijeniti samo prodajna cijena aktivnog kanala. Voice Control traži potvrdu, promjenu prvo upisuje u dnevnik grešaka i odbija cijenu ispod nabavne, i kada nabavna cijena nedostaje. Sva druga polja mijenjate u Airtableu ([02](02-voice-control.md)).

## Od kada važi nova cijena

| Šta | Koja cijena |
| --- | --- |
| Svaka nova preporuka i svaka nova ponuda | odmah nova. n8n svaki put iznova čita tabelu |
| Ponude koje su već kreirane | i dalje stara. Cijena je utvrđena u ponudi |
| Račun za staru ponudu | cijena iz te ponude |

Ako kupac sa starom ponudom treba dobiti novu cijenu, potrebna mu je nova ponuda.

Cijena utiče i na izbor: ako dva kanala jednako odgovaraju, prvo dolazi povoljniji. Ako kupac navede budžet, skuplji kanali otpadaju.

## Dozvoljavanje popusta

- Za svaki kanal u `Max Rabatt %` unesite gornju granicu, na primjer `10`. Prazno znači: bez popusta.
- Za kampanju u `Aktionen` unesite popust (`Prozent`, `Aktiv` uključeno). **Važi manja od dvije vrijednosti.** Ako jedna nedostaje, nema popusta.
- **Nikad ispod nabavne cijene:** Ako uneseni popust vodi ispod `Einkauf netto`, na ovaj kanal **uopće nema** popusta. Primjer: nabavna 700 €, prodajna 770 €, uneseno 10. 10 % bi dalo 693 €, dakle nema popusta. Tada unesite manju vrijednost, ovdje najviše 9. Sistem ne smanjuje sam, da agentica ne bi mogla izračunati našu nabavnu cijenu.
- **Više kanala u jednoj ponudi:** Važi najmanja vrijednost. Ako je među njima kanal bez unosa, na cijelu ponudu nema popusta.

## Kada se kanal ne nudi

Dovoljno je da je tačna **jedna** od ovih tačaka:

- `Aktiv` je isključeno.
- `Einkauf netto` je prazno ili 0.
- `Listenpreis SC` je prazno ili 0.
- `Verkaufspreis netto` je prazno ili 0.
- `Verkaufspreis netto` je niže od `Einkauf netto`.

O tome nema poruke za pojedini kanal. Tek kada se **nijedan** kanal više ne može ponuditi, sistem prelazi na testni rad i zove samo testne leadove. To pokazuju Voice Control i dnevni izvještaj.

Prodajna cijena iznad tržišne nije prepreka: to se ne blokira (Denisova odluka, 2026-12-22, 13:27, #435). `Rabatt zum Marktpreis %` je tada negativan.

## Zamjena testnih cijena prije prvog stvarnog kupca

Kod svih 11 aktivnih kanala danas stoji `Listenpreis SC` = 3.500 € i `Verkaufspreis netto` = 3.000 €. To su testne vrijednosti. **Sistem ih ne prepoznaje kao testne i ne blokira ih.** Ako ostanu, stvarni kupac dobija ponudu od 3.000 €.

1. **Otvorite stare tržišne cijene:** Sačuvane su u [#460, komentar od 2026-12-16](https://github.com/dsactivi-2/StepSales_v2/issues/460#issuecomment-7759294861).
2. **Unesite tržišnu cijenu za svaki kanal** (`Listenpreis SC`). Prije toga kod ponuđača provjerite je li sačuvana vrijednost još tačna. Izvor i datum upišite u `Notiz`.
3. **Pet kanala nije imalo tržišnu cijenu:** sekretaerin.de (30 dana), indeed.de budžet 600 €, Kleinanzeigen + Google for Jobs, salesjob.de, LinkedIn Pro (PJAS). Za njih ponovo pronađite tržišnu cijenu. Ostaviti prazno znači: kanal se ne nudi.
4. **Unesite prodajnu cijenu za svaki kanal** (`Verkaufspreis netto`). Sistem ne daje prijedlog.
5. **Kanali bez konačne cijene:** isključite `Aktiv` dok cijena nije određena.

Agentica smije navesti listinsku cijenu i uštedu tek kada su unesene stvarne cijene (Denisova odluka, 2026-12-22, 13:27, #435). Danas tržišnu cijenu uopće ne dobija.

### Kontrolna lista

- [ ] Nijedan aktivan kanal više nema 3.500 € i 3.000 €
- [ ] Svaki aktivan kanal ima nabavnu, tržišnu i prodajnu cijenu
- [ ] Kod svakog aktivnog kanala prodajna cijena je najmanje jednaka nabavnoj
- [ ] Izvor i datum tržišne cijene stoje u `Notiz`
- [ ] Kanali bez konačne cijene nisu `Aktiv`
- [ ] U `Angebote` nema otvorene ponude stvarnom kupcu s testnom cijenom
- [ ] Voice Control ne javlja „nijedan kanal nije moguće ponuditi“

## Provjera nakon toga

1. U tabeli **Kanäle** još jednom pročitajte promijenjeni red: jesu li broj i kvačica tačni? Nula viška primijeti se u `Rabatt zum Marktpreis %`.
2. U Voice Controlu otvorite početnu stranicu: plava napomena „Testni rad“ ne smije navoditi „nijedan kanal nije moguće ponuditi“. Drugi razlozi za testni rad nemaju veze s cijenama ([02](02-voice-control.md)).
3. Kod sljedeće nove ponude u tabeli **Angebote** (ponude) pogledajte polje `Positionen`: tamo stoji korištena cijena po kanalu.

Testni razgovor u pregledniku (web-test) **ne** pokazuje vaše cijene: radi sa simuliranim podacima, ne s Airtableom.

Ako je kupac već dobio pogrešnu cijenu: [runbook za incidente](../../runbooks/incident.md).

## Izvori

| Tvrdnja | Izvor |
| --- | --- |
| Cijena = `Verkaufspreis netto`; kada se kanal ne može ponuditi | [`agent-tools.ts`](../../../n8n/workflows/src/agent-tools.ts), funkcija `kanalPreis` |
| Najveći popust po kanalu, nikad ispod nabavne cijene | `agent-tools.ts`, funkcija `kanalMaxRabatt` i node „Offer: calculate“ |
| Svaki poziv iznova čita Airtable; redoslijed i budžet | `agent-tools.ts`, nodeovi „List active channels“, „Offer: find channels“, „Channels result“ |
| Stara ponuda zadržava svoju cijenu, i na računu | [`schema.md`](../../../airtable/schema.md), `Angebote.Positionen`; [`zahlung.ts`](../../../n8n/workflows/src/zahlung.ts) (`Endpreis`, `Positionen`) |
| Promjena prodajne cijene u Voice Controlu, nikad ispod nabavne | [`pricing.ts`](../../../dashboard/src/pricing.ts), funkcija `runPricingUpdateDirect` |
| Nijedan kanal se ne može ponuditi → testni rad | [`dispatcher.ts`](../../../n8n/workflows/src/dispatcher.ts), node „Find offerable channels“; `schema.md`, pravilo 3 |
| Testne cijene i sačuvane tržišne cijene | #460, komentari od 2026-12-16 |
| Web-test sa simuliranim alatima | [`AGENTS.md`](../../../AGENTS.md) §8 |
