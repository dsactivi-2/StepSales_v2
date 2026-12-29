# 06 Change the prices of the channels

- **Status:** 2026-12-22, `main` `5351388`. Prices and checkboxes of the active channels were read in Airtable on that day, nothing changed. The way through Voice Control is from 2026-12-29, checked against the source code.
- **For whom:** Denis. Only he sets prices ([handbook, “Who may do what”](README.md#who-may-do-what)).
- **How long the test prices stay:** until the first real customer (decision by Denis, 2026-12-22, 13:27, #460).

**In short:** You change one number, in Airtable or in Voice Control. Nothing more is needed, no code and no deploy. The agent sells at this number. She only gives a discount if the campaign has one (`Aktionen`) and the channel allows it (`Max Rabatt %`), and never below our purchase price.

## Where the prices are

Airtable → base **StepSales** → table **Kanäle** (channels). Each row is a channel. Filter by `Aktiv` = on, then you only see the channels that count (today 11 of 198).

| Field | What it means | Do you change it? |
| --- | --- | --- |
| `Verkaufspreis netto` (sale price, net) | What the customer pays, without VAT | **Yes, this is your price** |
| `Listenpreis SC` (list price) | Market price: what the channel costs according to the price list | Yes, if the list price changes |
| `Einkauf netto` (purchase price, net) | What we pay ourselves. The agent never learns it | Only if our purchase price changes |
| `Max Rabatt %` (maximum discount) | Highest discount on this channel. 10 means 10%, empty or 0 means no discount. The field has existed since 2026-12-22. The campaign also needs a discount in `Aktionen` (#460, in n8n since 2026-12-24) | Yes, this is the room you give the agent |
| `Aktiv` | Checkbox on: the channel may be offered | Yes, to turn it on and off |
| `Rabatt zum Marktpreis %` (discount on the market price) | Airtable calculates it itself. Display only | No |

## Change a price

1. **Choose the time:** best when no calls are being made. If the price changes in the middle of a call, the agent may first name the old price and then create an offer at the new one.
2. Open the table **Kanäle** and find the row of the channel.
3. Enter the new number in `Verkaufspreis netto`, without VAT.
4. Check: the number is at least as high as `Einkauf netto`. Otherwise the channel is no longer offered.
5. Press Enter. Airtable saves immediately. A typo? Just enter the old number again.

**Or in Voice Control** (since 2026-12-29): **Sales → Prices & workflow**, table “Channels”. There you can only change the sale price of an active channel. Voice Control asks first, writes the change to the error log beforehand, and refuses a price below the purchase price, also if the purchase price is missing. All other fields are changed in Airtable ([02](02-voice-control.md)).

## From when the new price applies

| What | Which price |
| --- | --- |
| Every new recommendation and every new offer | the new one immediately. n8n reads the table fresh every time |
| Offers that already exist | still the old one. The price is fixed in the offer |
| Invoice for an old offer | the price from that offer |

If a customer with an old offer should get the new price, they need a new offer.

The price also affects the selection: if two channels fit equally well, the cheaper one comes first. If the customer names a budget, more expensive channels are left out.

## Allow a discount

- Enter the upper limit per channel in `Max Rabatt %`, for example `10`. Empty means: no discount.
- Enter the discount for the campaign in `Aktionen` (`Prozent`, `Aktiv` on). **The smaller of the two values applies.** If one is missing, there is no discount.
- **Never below the purchase price:** If the discount entered leads below `Einkauf netto`, there is **no discount at all** on this channel. Example: purchase €700, sale €770, entered 10. 10% would be €693, so there is no discount. Then enter a smaller value, here at most 9. The system does not reduce it by itself, so that the agent cannot work out our purchase price.
- **Several channels in one offer:** The smallest value applies. If one channel has no entry, there is no discount on the whole offer.

## When a channel is not offered

It is enough if **one** of these points is true:

- `Aktiv` is off.
- `Einkauf netto` is empty or 0.
- `Listenpreis SC` is empty or 0.
- `Verkaufspreis netto` is empty or 0.
- `Verkaufspreis netto` is lower than `Einkauf netto`.

There is no message per channel about this. Only when **no** channel can be offered any more does the system switch to test mode and only call test leads. Voice Control and the daily report show this.

A sale price above the market price is not an obstacle: it is not blocked (decision by Denis, 2026-12-22, 13:27, #435). `Rabatt zum Marktpreis %` is then negative.

## Replace the test prices before the first real customer

Today all 11 active channels have `Listenpreis SC` = €3,500 and `Verkaufspreis netto` = €3,000. These are test values. **The system does not recognise them as test values and does not block them.** If they stay, a real customer gets an offer for €3,000.

1. **Open the old market prices:** They are saved in [#460, comment of 2026-12-16](https://github.com/dsactivi-2/StepSales_v2/issues/460#issuecomment-7759294861).
2. **Enter the market price per channel** (`Listenpreis SC`). First check with the provider whether the saved value is still right. Write source and date in `Notiz`.
3. **Five channels had no market price:** sekretaerin.de (30 days), indeed.de €600 budget, Kleinanzeigen + Google for Jobs, salesjob.de, LinkedIn Pro (PJAS). Look up the market price for them. Leaving it empty means: the channel is not offered.
4. **Enter the sale price per channel** (`Verkaufspreis netto`). The system does not suggest one.
5. **Channels without a final price:** turn `Aktiv` off until the price is set.

The agent may only mention list price and savings once the real prices are in place (decision by Denis, 2026-12-22, 13:27, #435). Today she does not receive the market price at all.

### Checklist

- [ ] No active channel still has €3,500 and €3,000
- [ ] Every active channel has a purchase price, market price and sale price
- [ ] For every active channel the sale price is at least as high as the purchase price
- [ ] Source and date of the market price are in `Notiz`
- [ ] Channels without a final price are not `Aktiv`
- [ ] In `Angebote` there is no open offer to a real customer with a test price
- [ ] Voice Control does not report “no channel can be offered”

## Check afterwards

1. Read the changed row in **Kanäle** once more: are number and checkbox right? One zero too many shows up in `Rabatt zum Marktpreis %`.
2. Open the start page in Voice Control: the blue notice “Test mode” must not say “no channel can be offered”. Other reasons for test mode have nothing to do with the prices ([02](02-voice-control.md)).
3. With the next new offer, look at the field `Positionen` in the table **Angebote** (offers): it contains the price used per channel.

A test call in the browser (web test) does **not** show your prices: it works with simulated data, not with Airtable.

If a customer has already received a wrong price: [incident runbook](../../runbooks/incident.md).

## Sources

| Statement | Source |
| --- | --- |
| Price = `Verkaufspreis netto`; when a channel cannot be offered | [`agent-tools.ts`](../../../n8n/workflows/src/agent-tools.ts), function `kanalPreis` |
| Maximum discount per channel, never below the purchase price | `agent-tools.ts`, function `kanalMaxRabatt` and node “Offer: calculate” |
| Every call reads Airtable again; order and budget | `agent-tools.ts`, nodes “List active channels”, “Offer: find channels”, “Channels result” |
| An old offer keeps its price, also on the invoice | [`schema.md`](../../../airtable/schema.md), `Angebote.Positionen`; [`zahlung.ts`](../../../n8n/workflows/src/zahlung.ts) (`Endpreis`, `Positionen`) |
| Change the sale price in Voice Control, never below the purchase price | [`pricing.ts`](../../../dashboard/src/pricing.ts), function `runPricingUpdateDirect` |
| No channel can be offered → test mode | [`dispatcher.ts`](../../../n8n/workflows/src/dispatcher.ts), node “Find offerable channels”; `schema.md`, rule 3 |
| Test prices and saved market prices | #460, comments of 2026-12-16 |
| Web test with simulated tools | [`AGENTS.md`](../../../AGENTS.md) §8 |
