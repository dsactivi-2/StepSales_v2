# Handbook for StepSales users

[Deutsch](../README.md) · [Bosanski](../bs/README.md) · **English**

- **Status:** 2026-12-29, draft for approval by Denis (#180). On 2026-12-25 all passages marked with ⏳ as unchecked were checked; the mark no longer exists.
- **Source:** source code and documentation on `main`, read on 2026-12-23; dashboard last deployed on 2026-12-30, 15:39, from `main` `5116667c` (version `095d6f71`), n8n state with alert and daily report of 2026-12-22 and “Agent-Tools” of 2026-12-23. Every page names its sources.
- **Not checked:** What is in Airtable right now, what runs in n8n and what is deployed on LiveKit was not read for this handbook. Exceptions: whether the workflows are on or off was read in n8n on 2026-12-25, the status of the campaigns and guides in Airtable on the same day. The documented state from the logs applies ([`n8n/workflows/README.md`](../../../n8n/workflows/README.md), [`docs/runbooks/deploy.md`](../../runbooks/deploy.md), [`docs/runbooks/dashboard.md`](../../runbooks/dashboard.md), comments in #221 and #222).
- **Languages:** German, Bosnian and English (decision by Denis, 2026-12-29, #180, #238). Whoever changes a page changes it in all three languages in the same PR; `agent/tests/test_handbuch_sprachen.py` compares files, headings and pictures. If in doubt, the German text applies.

For whom: everybody who uses StepSales, without technical knowledge. What you find here: where to click and what happens afterwards. How it is built technically is in the [technical documentation](../../technik/README.md) (in German); this handbook links to it and does not repeat it.

## Contents

| Page | Answers |
| --- | --- |
| [01 Campaigns](01-kampagnen.md) | How do I create, test, start, pause and finish a campaign? How do I maintain guide, promotion, lead rule and scraping limit? |
| [02 Voice Control](02-voice-control.md) | What does `vc.activi.io` show on which page? What do the five switches do? |
| [03 Alerts and daily report](03-alerts-und-tagesbericht.md) | Which messages come when? What do I do for which alarm? How do I stop everything immediately? |
| [04 Leads, callbacks, “do not call again”](04-leads-rueckrufe-dnc.md) | How do I check and approve leads? What happens with callbacks? What to do if somebody no longer wants to be called? |
| [05 Problems](05-fehlerfaelle.md) | I see a message or something is wrong: what does it mean, what do I do? |
| [06 Change the prices of the channels](06-kanal-preise-aendern.md) | Where do I change the sale price of a channel, from when does it apply, how do I replace the test prices? |

## Read first: what already works today

Many parts are built but not turned on yet. Every page marks this. In short:

| Part | State on 2026-12-30 | Source |
| --- | --- | --- |
| Airtable interface “Kampagnen-Verwaltung” | created and published. Maintaining already works | [`kampagnen-verwaltung.md`](../../runbooks/kampagnen-verwaltung.md) |
| Campaigns when dialing (status, guide, limits) | The dispatcher with the campaign rules has been in n8n since 2026-12-22, 18:48, and active and published since 2026-12-23 (read in n8n). Calls are only made when dialing is on (`Config.dial_enabled`, state in the [live status (#806)](https://github.com/dsactivi-2/StepSales_v2/issues/806)); the agents run in web test | [`kampagnen-betrieb.md`](../../runbooks/kampagnen-betrieb.md), section 0; [`n8n/workflows/CHRONIK.md`](../../../n8n/workflows/CHRONIK.md), “Lebenszeichen des Dispatchers” |
| Assign new leads to a campaign (run “Leads aus Firmen”, by hand) | in n8n since 2026-12-10, on the newer state of `main` since 2026-12-22; only for campaigns with status `Aktiv` or `Test`. During the run on 2026-12-10, 16:37, both campaigns were on `Entwurf`; no lead got a campaign. Read in Airtable on 2026-12-25: campaign 1 is on `Test`, and so are its three guides; campaign 2 is on `Entwurf` | [`n8n/workflows/CHRONIK.md`](../../../n8n/workflows/CHRONIK.md), “Kampagne am Lead” and “Stand in n8n: Leads aus Firmen” |
| Calls to real numbers | none. The agents run in web test mode | [`AGENTS.md`](../../../AGENTS.md) §1, [`deploy.md`](../../runbooks/deploy.md) |
| Voice Control: start page with the card “Controls” | deployed on `vc.activi.io`, last on 2026-12-30, 15:39, from `main` `5116667c` (version `095d6f71-f8ca-466e-801d-0b9d716d13b4`), with “Approve” and “Reject” (#288), watcher (#696), tile “Conversation quality” (#313) and the newly ordered start page (#826). The write token has been set since 2026-12-14, 21:05; the switches are no longer limited to display. According to the runbook it has not been checked whether switching works; approving was checked with a test lead, rejecting and DNC were not | #221, #826; [`dashboard.md`](../../runbooks/dashboard.md), “Deploy-Verlauf” and “Leads in Prüfung freigeben und ablehnen” |
| Voice Control: pages Campaigns, Leads, Calls, Lead search, Errors and alerts, Job groups, Appointments, Evaluation, Texts, Prices & workflow; fifth switch “Agent hormone module” | **deployed**, last with version `095d6f71` of 2026-12-30: with the new navigation (#826), alarm center (#829), appointments (#833), evaluation (#834, #837, #838), webhooks for outages (#836, off without secrets), texts (#839) and prices and workflow (#840, #896). New since 2026-12-30: creating and editing campaigns (#831), creating and editing leads (#832), connections (#845), calling hours and lines (#846), agent versions (#843); in the afternoon the Activi design (#826), separate measured and calculated costs per campaign (#233) and the note about missing calls in the evaluation (#841). In the code, but **not set up or released yet**: resetting an agent (#843), switching n8n workflows (#842), questions to the evaluation (#841), access for agents (#835), our own sign-in (#830). The card “Create a campaign from a file” (#245) is set up and was checked with test data; page “Calls” (#483) since 2026-12-16. Transcript storage is still inactive and the list of readers is not set yet, so the page says “No access”. Write token set (row above) | #222, #284, #360, #483, #826, #829, #833, #834, #836 to #840, #896; [`dashboard.md`](../../runbooks/dashboard.md), “Deploy-Verlauf”; [`transkripte.md`](../../runbooks/transkripte.md) |
| Watcher (#696) | deployed on 2026-12-23 with version `b96c7e06`: checks n8n, LiveKit, Stripe, Apify and the alert workflow and reports failures directly to Telegram. Checked in the worker log and with a trial message; the page after sign-in was not checked | [`dashboard.md`](../../runbooks/dashboard.md), “Wächter” |
| Alert and daily report | active in n8n. Telegram arrives; the mail fails because the Gmail sign-in is missing in n8n. Cost cap (#223) and sign of life of the dispatcher (#536) have been in n8n since 2026-12-22 | [`n8n/workflows/README.md`](../../../n8n/workflows/README.md), overview; [`n8n/workflows/CHRONIK.md`](../../../n8n/workflows/CHRONIK.md), “Kostendeckel im Alert” and “Lebenszeichen des Dispatchers” |
| Daily report per campaign with notes | **in n8n since 2026-12-14** (#223), text version of the campaign since 2026-12-22 (#224) | [`n8n/workflows/CHRONIK.md`](../../../n8n/workflows/CHRONIK.md), “Übernahme Tagesbericht” and “Textversion der Kampagne” |
| Approve leads in review | **works in Voice Control** since 2026-12-22 (#288), approving checked with a test lead. In the Airtable interface an approval only takes effect once the automations are turned on (off) | [`dashboard.md`](../../runbooks/dashboard.md), “Leads in Prüfung freigeben und ablehnen” |
| Import a campaign from a file | **usable since 2026-12-25** (#245), so far only run with test data: Voice Control, page “Campaigns”, card “Create a campaign from a file”. It always creates a draft; a person enters the legal basis | [`n8n/workflows/CHRONIK.md`](../../../n8n/workflows/CHRONIK.md), “Kampagnen-Import” |

If one of these points changes, this table is updated in the same PR.

## Who may do what

| Rule | Source |
| --- | --- |
| Access to Voice Control and to the interface “Kampagnen-Verwaltung”: Denis and Adel | [`dashboard.md`](../../runbooks/dashboard.md), [`kampagnen-verwaltung.md`](../../runbooks/kampagnen-verwaltung.md) |
| Wording of a guide, prices, discounts, legal basis: only Denis | [`kampagnen-betrieb.md`](../../runbooks/kampagnen-betrieb.md), section 2 |
| Activating a campaign, real calls, deploy, activating a workflow: only after “bestätige” from Denis or Adel (since 2026-12-10 Adel's counts equally) | [`AGENTS.md`](../../../AGENTS.md) §4 |
| Whether Adel may create, pause or finish without “bestätige”: **not settled** | [`kampagnen-betrieb.md`](../../runbooks/kampagnen-betrieb.md), section 5, question 1 |

## Terms

| Term | Meaning |
| --- | --- |
| Campaign (Kampagne) | a sales project with its own guide, its own lead rules and its own promotions |
| Guide (Leitfaden) | how the agent proceeds in a campaign: goal, opening, questions, objections, things she must not say |
| Promotion (Aktion) | a named discount with a period |
| Lead rule (Lead-Regel) | which companies come into a campaign and how ads are searched for |
| Lead | a company that may be called (table `Leads`) |
| Dispatcher | the n8n workflow that decides every 2 minutes (Mon to Fri, 8:00 to 18:00) who is called |
| Kill switch | the field `Config.dial_enabled` in Airtable. Calls are only made if it is exactly `true` |
| Voice Control | the dashboard `vc.activi.io`. Not control by voice |
| Test data (Testdaten) | checkbox on almost every record. In test mode only such leads are dialed |
| “bestätige” (I confirm) | the approval word from Denis for every step with an effect outside the system; Adel's counts equally ([`AGENTS.md`](../../../AGENTS.md) §4). It is always said in German |

More terms: [technical documentation, “Begriffe”](../../technik/README.md#begriffe) (in German).

## Screenshots

The pictures in [`bilder/`](../bilder/) show Voice Control with the **invented test data** of the local Airtable substitute (`dashboard/dev/mock-airtable.mjs`), state `main` `d9d82208`, taken on 2026-12-30 with the new look (#826), language German, light mode. For the pictures, a product on the two test campaigns and the switch `hormones_enabled` were added to the substitute; without them the queue shows only zeros and the fifth switch has no button. Company names such as “TEST Muster Gastro 24 AG” are invented. On `vc.activi.io` the figures are different; after later changes the pictures can differ from the interface.

There are no screenshots of the Airtable interface “Kampagnen-Verwaltung” yet: it can only be opened when signed in to Airtable. To be added as soon as somebody with access takes them (open).

## Open for this handbook

1. **Trial:** A person who does not know the system creates a test campaign following [01 Campaigns](01-kampagnen.md). The result goes into ticket #180. Not done yet; creating it in the production base needs approval by Denis.
2. **Languages:** decided (Denis, 2026-12-29, #180, #238): Bosnian and English are included right away. Still open: a person proofreads both translations.
3. **Screenshots from Airtable** are missing (see above).
4. **Approval of the texts** by Denis (#180).
