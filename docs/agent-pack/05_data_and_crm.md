# 05 — Data and CRM

Binding table and field names: [airtable/schema.md](../../airtable/schema.md). The names below describe the content, not the Airtable fields.

## Core Lead Fields

- lead_id
- company_name
- contact_name
- role
- phone
- email
- source_portal
- source_ad_date
- source_job_title
- active_hiring
- roles_hiring_for
- urgency
- hiring_volume
- interest_level
- objection_type
- budget_signal
- timeline
- authority_level
- next_step

## Commercial Fields

- recommended_channels (packages were removed, #440)
- channel_price (`Verkaufspreis netto`, #460)
- discount_percent
- discount_reason
- final_price
- offer_status
- offer_sent_at
- offer_valid_until
- invoice_sent_at (Stripe sends the invoice, [ADR-0024](../adr/0024-rechnungsversand-durch-stripe.md))
- payment_method
- payment_status
- payment_reference

## Post-Sale Fields

- fulfillment_status
- onboarding_email_sent_at
- job_ad_data_received
- missing_required_fields

## CRM States

- new
- reached
- qualified
- proposal_pending
- second_call_scheduled
- negotiating
- verbally_closed
- payment_pending
- paid
- onboarding_pending
- fulfilled
- closed_lost
- no_fit
- dnc (do not call, added later)
- inactive (not reached after the full retry period, [ADR-0016](../adr/0016-wiederwahl-bei-nichterreichen.md))

## Required Structured Outcomes

Each call should end with:

- outcome
- confidence level
- next action
- owner/system action
- timestamp
