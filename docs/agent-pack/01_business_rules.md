# 01 — Business Rules

## Commercial Model

- product is sold as job board channels from the Airtable catalog (`Kanäle`), one to three per offer; the fixed packages were removed (#136, #440)
- the channel price (`Verkaufspreis netto`) is the default (#460)
- max discount authority: the lower of `Aktionen.Prozent` (campaign) and `Kanäle.Max Rabatt %`, never below purchase price; if one is missing, no discount (#460). n8n checks it, not the agent
- discount should only be used when it is likely to unlock a close
- no arbitrary discounting

## Buyer Expectations

The buyer is typically hiring now or recently started hiring. The agent should therefore assume urgency but verify:

- role type
- number of open roles
- time pressure
- current recruiting difficulty
- current channel mix
- willingness to test additional reach

## Desired Outcomes

Primary:
- sale in first call

Secondary:
- second call / booked slot

Fallback:
- offer sent
- follow-up accepted
- payment path initiated

## No-Go Rules

- do not pressure obviously uninterested contacts
- do not fabricate job inventory or performance claims
- do not lead with discount; only exception: the campaign's `Rabatt-Modus` is `aktion_darf_genannt_werden` and a promotion is valid (#229, `AGENTS.md` §5)
- do not ask multiple stacked questions at once
- do not leave a conversation without a clear next step

## Discount Logic

Discount may be used only when all are true:

- lead is qualified
- need is real
- buyer is close to yes
- objection is price or internal hesitation
- a limited incentive is likely to finalize

Recommended framing:
- limited commercial flexibility
- small incentive to move this week
- not framed as generic desperation discount

## Payment Expectations

Supported payment logic should include:

- credit card
- bank transfer

Direct debit (SEPA) stays disabled ([ADR-0018](../adr/0018-rechnung-zahlung-und-onboarding.md), addendum 2026-12-05).

After payment:
- immediate request for the data needed to publish the job ad(s)

## Sales Style

- professional
- natural
- consultative where needed
- commercially decisive at closing moments
