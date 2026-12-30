# Stepsales Agent Pack — Master Brief

## Purpose

Create a German-speaking B2B telesales agent system for selling job ad distribution and multiposting services to companies in Germany that recently posted job ads on selected job platforms.

## Core Sales Goal

- close in the first call where possible
- otherwise move to a tightly managed second conversation
- if not ready, continue with offer, follow-up, payment, and post-sale onboarding

## Target Buyer

- companies in Germany
- HR managers
- recruiters
- talent acquisition
- hiring managers
- SMB to mid-market employers
- companies with active hiring demand

## Trigger Context

The target company posted one or more job ads on relevant job portals. The age window of the ads is set per campaign in Airtable (`Lead-Regeln`, [ADR-0028](../adr/0028-kampagnen-modell.md)).

Source is always a job portal; TheirStack is only the supplier of the data ([ADR-0030](../adr/0030-theirstack-als-lieferant.md)).

## Product Model

- job board channels from the Airtable catalog (`Kanäle`), one to three per offer; the fixed packages were removed (#136, #440)
- fixed net price per channel (`Verkaufspreis netto`, #460)
- agent normally sells at that price
- agent may offer a discount only as a closing incentive; the limit comes from Airtable: the lower of `Aktionen.Prozent` (campaign) and `Kanäle.Max Rabatt %`, never below purchase price; if one is missing, no discount (#460)
- discount is never the default and should be used selectively

## Sales Motion

The agent sells:

- additional job ad placements on other portals
- multiposting across the recommended channels
- reach expansion for active hiring campaigns

## Operational Goal

The end-to-end system should support:

- first contact
- qualification
- objection handling
- closing
- offer follow-up
- second appointment
- follow-up when customer does not reply
- Stripe invoice with payment link, sent by Stripe ([ADR-0024](../adr/0024-rechnungsversand-durch-stripe.md))
- payment status handling
- immediate post-payment information request for ad fulfillment

## Output We Want From the Other Agent

Background from the original briefing: the runtime is LiveKit, not Dograh ([ADR-0002](../adr/0002-livekit-cloud-als-voice-runtime.md)). Dograh templates are no longer a deliverable.

The other agent must produce:

- deep analysis of the full sales process
- recommended agents / roles
- required tools
- data model
- CRM states
- knowledge base structure
- production-ready prompts
- workflow design
- template strategy
- import-ready Dograh templates

## Hard Constraints

- language: German
- market: Germany / DACH B2B
- phone-first sales
- short, voice-friendly utterances
- one question at a time
- clear next-step logic
- no invented facts
- no overreliance on fragile live job data

## Known Product Gaps To Respect

- live job search may be partially mocked or incomplete
- CRM/session persistence may be limited
- some integrations may be heuristic or incomplete

Therefore, the sales design must remain robust even if some live data or integrations are imperfect.

## Packaging Goal

Background from the original briefing, see the note above ([ADR-0002](../adr/0002-livekit-cloud-als-voice-runtime.md)).

The final deliverable should be suitable for:

- ChatGPT Projects
- another agent session
- structured analysis in sequential passes
- later conversion into Dograh templates / SQL seed data
