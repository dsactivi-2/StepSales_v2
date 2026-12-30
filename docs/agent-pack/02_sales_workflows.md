# 02 — Sales Workflows

"Channels" are job board channels from the Airtable catalog; the fixed packages were removed (#136, #440). The invoice comes from Stripe by e-mail with PDF and payment link ([ADR-0024](../adr/0024-rechnungsversand-durch-stripe.md)); before that, the agent confirms the billing address ([ADR-0025](../adr/0025-rechnungsanschrift-im-gespraech.md)).

## Core Funnel

1. identify recent hiring activity
2. cold outreach call
3. establish relevance
4. permission to continue
5. qualify need and urgency
6. position the channels
7. handle objections
8. close now or move to second step
9. send offer or Stripe invoice
10. follow up if needed
11. confirm payment
12. request fulfillment data

## Workflow A — Direct Close on First Call

- opener
- relevance hook
- discovery
- fit confirmation
- channel recommendation
- objection handling
- close
- Stripe invoice
- post-sale request

## Workflow B — Close on Second Call

- opener
- discovery
- qualify
- offer / recap
- book second call
- second call close
- Stripe invoice
- post-sale request

## Workflow C — Offer Then Follow-up

- opener
- discovery
- buyer interested but not ready
- send offer
- reminder 1
- reminder 2
- Stripe invoice if accepted

## Workflow D — Inbound / Callback

- identify interest source
- answer core questions
- qualify
- recommend channels
- close or move to next step

## Decision Points

At each conversation, determine:

- is this the right person?
- is there active hiring need?
- is timing current?
- is buyer open to additional distribution?
- is the barrier price, timing, trust, or authority?
- should we close, schedule, send material, or end politely?

## Minimum Next-Step Outcomes

Every call should end in exactly one of:

- closed
- second appointment booked
- offer promised
- material promised
- callback window agreed
- disqualified / no fit
- no interest / closed-lost

Additional results stored in `Anrufe.Ergebnis`: `dnc_requested`, `wrong_person`, and the technical results `voicemail`, `no_answer`, `failed` ([airtable/schema.md](../../airtable/schema.md)).
