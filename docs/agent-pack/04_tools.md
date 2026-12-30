# 04 — Tools

Binding names and inputs: [tools-webhook.md](../contracts/tools-webhook.md) and the table "Agent-Tools" in [PLAN.md](../PLAN.md). The inputs below are the original suggestions, corrected where a later decision replaced them. `lead_id` and `call_id` are added by the code, not by the model.

Tools added later and not listed here: `confirm_email`, `confirm_callback`, `kanaele_empfehlen`, `kanal_suchen`, `save_billing_address`, `update_hormones`, `end_call`, and for inbound `lookup_caller`, `link_inbound_call`, `create_inbound_lead`.

## Tool Set Needed

### 1. `qualify_lead`

Purpose:
- store lead data
- score qualification
- record next step

Suggested inputs:
- company_name
- contact_name
- role
- email
- phone
- active_hiring
- roles_hiring_for
- urgency
- budget_signal
- interest_level
- next_step
- objection_type

### 2. `create_offer`

Purpose:
- generate a formal offer for one to three channels; n8n calculates price and discount limit (#440, #460)

Suggested inputs:
- kanal_ids (1–3; `package_id` is rejected)
- discount_percent
- discount_reason

### 3. `send_followup`

Purpose:
- send recap or material

Suggested inputs:
- email
- followup_type (`offer`, `recap`, `material`)
- offer_id
- summary
- agreed_next_contact
- kanal_ids

### 4. `schedule_second_call`

Purpose:
- book a second sales conversation

Suggested inputs:
- start_iso
- topic
- email

### 5. `send_payment_link`

Purpose:
- create the Stripe invoice after verbal agreement; Stripe e-mails it with PDF and payment link (ADR-0024). The agent announces the invoice by e-mail, not a "Zahlungslink" (#146).

Suggested inputs:
- offer_id
- email
- purchase_confirmed

### 6. `check_payment_status` (not an agent tool)

Replaced by the Stripe webhook and the daily reconciliation in the n8n workflow "Zahlung" ([ADR-0006](../adr/0006-zahlungsstatus-nur-per-stripe-webhook.md)).

Purpose:
- verify whether payment completed

Suggested inputs:
- payment_reference
- lead_id

### 7. `mark_payment_received` (not an agent tool)

The agent never sets `paid`; only the Stripe webhook does ([ADR-0006](../adr/0006-zahlungsstatus-nur-per-stripe-webhook.md)).

Purpose:
- update deal state
- trigger onboarding sequence

Suggested inputs:
- lead_id
- payment_reference
- amount_received
- payment_method

### 8. `send_post_payment_request` (not an agent tool)

The n8n workflow "Nach Zahlung" sends the form link after payment ([ADR-0018](../adr/0018-rechnung-zahlung-und-onboarding.md)).

Purpose:
- request all data needed to publish the job ad

Suggested inputs:
- lead_id
- email
- purchased_package
- required_fields_template

### 9. `log_call_outcome`

Purpose:
- store structured conversation result

Suggested inputs:
- lead_id
- outcome
- summary
- objection_type
- next_step
- callback_date

### 10. `search_jobs` (optional only, not built)

Purpose:
- context enrichment only

Rule:
- never make core sales success depend on this tool

## Tool Guardrails

- never call payment tools before commercial agreement
- never call discount-related logic without explicit close context
- always confirm email before sending offer or follow-up
- always store lead state after meaningful qualification
