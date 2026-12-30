# 03 — Offer, Payment, and Follow-up

## Offer Flow

If no immediate close:

1. summarize the need
2. recommend the channels (one to three from the catalog, #440)
3. confirm recipient email
4. send offer
5. confirm when the buyer will review it
6. set a clear follow-up point

## Follow-up Logic

The offer e-mail goes out from the call. The three follow-ups come from the n8n workflow "Follow-up-Sequenz", 2, 4 and 7 days after the offer was sent (`Config.fu_abstand_tage`).

### Follow-up 1

- first step after the offer e-mail (default: day 2)
- recap value
- attach / link offer
- ask for simple confirmation or a short review slot

### Follow-up 2

- if no answer
- short reminder
- reference earlier discussion
- lower friction with direct reply options

### Follow-up 3

- if offer still open
- final concise nudge
- optionally propose brief second conversation

## Payment Flow

If buyer agrees:

1. confirm channels
2. confirm final price
3. mention any approved discount explicitly
4. confirm and save the billing address ([ADR-0025](../adr/0025-rechnungsanschrift-im-gespraech.md))
5. trigger the invoice; Stripe e-mails it with PDF and payment link ([ADR-0024](../adr/0024-rechnungsversand-durch-stripe.md))
6. clarify supported methods (direct debit stays disabled, [ADR-0018](../adr/0018-rechnung-zahlung-und-onboarding.md)):
   - credit card
   - bank transfer
7. confirm expected payment timing

## Post-Payment Flow

After payment, handled by the n8n workflow "Nach Zahlung", not by the agent ([ADR-0018](../adr/0018-rechnung-zahlung-und-onboarding.md)). Only the Stripe webhook sets `paid` ([ADR-0006](../adr/0006-zahlungsstatus-nur-per-stripe-webhook.md)):

1. send confirmation
2. send structured data request for fulfillment
3. request all information needed for job publication
4. confirm who will supply the job ad content

## Data Needed After Payment

- job title
- company name
- location
- employment type
- salary info if available
- job description
- requirements
- benefits
- target portals / channels
- contact details for publication
- branding assets if relevant

## Second Call Use Cases

Use second call when:

- buyer needs approval
- buyer wants internal review
- buyer needs a more formal commercial conversation
- buyer is warm but not ready to decide live
