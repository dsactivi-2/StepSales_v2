# 04 Leads, callbacks and “do not call again”

- **Status:** 2026-12-10, `main` `e632554`; statements about Voice Control checked against the source code on 2026-12-29.
- **Sources:** [`airtable/schema.md`](../../../airtable/schema.md) (rules for n8n, status values), [`docs/contracts/tools-webhook.md`](../../contracts/tools-webhook.md) (`log_call_outcome`), [`n8n/workflows/CHRONIK.md`](../../../n8n/workflows/CHRONIK.md) (“Rückruf absichern”, “Grundbestand geladen”), [`kill-switch.md`](../../runbooks/kill-switch.md), [`incident.md`](../../runbooks/incident.md), [`inbound.md`](../../runbooks/inbound.md), [AGENTS.md](../../../AGENTS.md) §5.

Leads are changed in **Airtable**, table `Leads`. The page “Leads” in the interface “Kampagnen-Verwaltung” is only for viewing; only `Notizen Team` (team notes) can be changed there ([`kampagnen-verwaltung.md`](../../runbooks/kampagnen-verwaltung.md)). In Voice Control you can approve or reject leads in review (section “Check and approve new leads”) and, since 2026-12-30, create and edit leads (#832, [02](02-voice-control.md)).

## When is a lead called?

Only if **everything** is right (`schema.md`, rules 2 and 3):

- `Wählbar` = on and `DNC` = off;
- `Status` is not `paid`, `onboarding_pending`, `fulfilled`, `closed_lost`, `no_fit` or `dnc`;
- `Versuche` (attempts) below `Config.max_attempts`, `Nächster Versuch` (next attempt) empty or reached, phone number present;
- in test mode: `Testdaten` = on;
- In addition: the lead has a campaign, and the campaign is running ([01](01-kampagnen.md)).

Plus dialing (kill switch) and the calling hours.

## Check and approve new leads

New leads from the fetch arrive with **`Wählbar` = off** (`n8n/workflows/CHRONIK.md`, “Grundbestand geladen”). The check rules set `Eligibility Status`:

| Eligibility Status | Meaning |
| --- | --- |
| `eligible` | rules passed |
| `needs_review` | a person should check; the reasons are in `Eligibility Gründe` |
| `blocked` | blocked by the rules |

> **Approve and reject (#288, as of 2026-12-22):** in Voice Control on the start page, card “Leads in review” ([02](02-voice-control.md)). Denis and Adel may approve; an approval also releases the lead for calling. The card asks first and refuses blocked leads. Approving was checked with a test lead, rejecting has not been checked yet. On the page in the Airtable interface “Kampagnen-Verwaltung” an approval only takes effect once the three automations are turned on (created, turned off).

In Voice Control (page “Leads”) the eligibility is shown as “rules passed”, “blocked by the rules” or “in review”.

## Check blocked leads (review list)

**Who:** Adel, every working day by 10:00; substitute Denis (decision by Denis, 2026-12-22, [`pilot-ablaeufe.md`](../../runbooks/pilot-ablaeufe.md)).

Leads with `Wählbar` = off and an error note (`Fehlernotiz`) are in Voice Control in the **review list** on the start page ([02](02-voice-control.md)). Typical error notes:

| Error note (German wording from the source code) | Caused by | What to do |
| --- | --- | --- |
| “<Zeit> Anruf <Call-ID> ohne Ergebnis – bitte prüfen” or “… ohne Ergebnis beendet (room_finished) – bitte prüfen” (call without outcome – please check) | The call ended without a saved outcome (Ergebnisabgleich, LiveKit-Ereignisse) | Look at the call in `Anrufe` (note only IDs). If it was technical, release the lead again |
| “<Zeit> Dispatch fehlgeschlagen (<Call-ID>): …” (dispatch failed) | LiveKit did not accept the call (dispatcher); the error stop also stops dialing | Clarify the cause ([`kill-switch.md`](../../runbooks/kill-switch.md)), then release |
| “Zweittermin am <Zeit> nicht gewählt – neu vereinbaren” (second appointment not dialed – arrange a new one) | The second appointment had not taken place 45 minutes after it was due to begin (e.g. campaign paused) | Arrange a new appointment, then release |
| “Anrufer wünscht einen Anruf, wird nicht automatisch gewählt (…) – bitte selbst klären” (caller wants a call, is not dialed automatically – please handle it yourself) | Somebody called us and agreed a callback; the reason in brackets prevents automatic dialing | Call yourself by the agreed time (`Rückruf am`); with “Sperrwunsch” (do-not-call request) first clarify whether the call is really wanted. “ausgeschlossene Firma” (excluded company) means: we normally do not sell there (e.g. staffing agency, too large); a person decides what to offer on the phone |
| “<Zeit> Person möchte einen Menschen sprechen – Kollege ruft zurück bis Ende <Tag>” (person wants to speak to a human – a colleague calls back by the end of <day>) | request during the call (Agent-Tools, #637) | do not release before the colleague has called; procedure: [`pilot-ablaeufe.md`](../../runbooks/pilot-ablaeufe.md), section 7 |
| Outcome `wrong_person` or `failed` on the last call | The agent reported the wrong person or an error | Check the data on the lead. If `Wählbar` is still on, only the line was disturbed: do nothing, the next attempt is scheduled (#909, in n8n since 2026-12-29) |

Sources: [`ergebnisabgleich.ts`](../../../n8n/workflows/src/ergebnisabgleich.ts), [`livekit-ereignisse.ts`](../../../n8n/workflows/src/livekit-ereignisse.ts), [`dispatcher.ts`](../../../n8n/workflows/src/dispatcher.ts); `wrong_person` and `failed`: [contract](../../contracts/tools-webhook.md), `log_call_outcome`.

**Release** (only correct leads, [`kill-switch.md`](../../runbooks/kill-switch.md), “Wieder freigeben”):

1. Airtable → `Leads` → record (from the review list with one click).
2. `Wählbar` = on.
3. Clear `Fehlernotiz`.

**Never release:** leads with `DNC` = on or status `dnc`, `no_fit`, `closed_lost`.

## Callbacks

**If the agent agrees a callback** (outcome “Callback agreed”), the lead stays dialable and gets the agreed time as its next attempt. If the time of day is missing, 10:00 applies (`Config.callback_default_time`); if nothing was said at all, 7 days later (`Config.callback_default_days`). The time is moved into the calling hours. These two values are a proposal; Denis still has to confirm them (#60).

In Voice Control, card **Queue**:

| Display | What to do |
| --- | --- |
| Callbacks due, “N of them overdue by more than 60 minutes” | Check whether calls are being made: tile “Dialing”; is the campaign paused? |
| **Callback agreed, lead blocked** | The customer is waiting, but the lead has `Wählbar` = off. Open the lead, clarify the reason in `Fehlernotiz`, release it or ask Denis |

If a callback is more than 30 minutes overdue (`Config.callback_overdue_minutes`), the Ergebnisabgleich writes an entry to the error log (level `error`), which comes as an alert. The Ergebnisabgleich is **inactive** in n8n today (`n8n/workflows/README.md`, overview).

While a campaign is paused, its callbacks are **not** dialed ([01](01-kampagnen.md), step 5).

**If the customer calls back**, the inbound agent `stepsales-inbound` answers, recognises the number and refers to the last contact. Unknown callers are created as a new lead (not dialable). Today only in web test mode: real inbound calls will only exist with a phone number and a telephone connection (#9, #18; [`inbound.md`](../../runbooks/inbound.md)).

## “Do not call again” (DNC)

Rules from [AGENTS.md](../../../AGENTS.md) §5 (decision by Denis of 2026-12-17, #503):

- **“Do not call again”** (explicit do-not-call request, also “Don't call me, send me a mail instead”) → end politely, set the lead to DNC, never dial again.
- **“No interest”** → end politely, set the lead to `closed_lost` and not dialable, but **no** DNC. If the company publishes a new ad later, it may be contacted again (#501).

**DNC applies to the company, not only to the one lead** (#518, taken over into n8n; “Leads aus Firmen” is started by hand): if a lead has DNC or the company has `DNC` = on, “Leads aus Firmen” creates no new lead for this company and blocks existing ones. This also applies if the same company appears again under another name or with another number, as long as the record, website domain, a number or the company key match. The same name in another postcode can be a different company: the lead then goes to review (reason `dnc_same_name_other_plz`) and can only be called after you approve it. If the reasons contain `phone_of_other_company`, the number already belongs to a lead of another company; please compare both. Since #687 (in the source code) the dispatcher stops dialing other leads of this company from the next run, even without “Leads aus Firmen”. On the lead itself the block only appears after that run.

**During the call** the agent does this herself: the outcome “Do-not-call requested” (`dnc_requested`) sets `DNC` = on and `Wählbar` = off on the lead. “No interest” and “No fit” set `Wählbar` = off ([contract](../../contracts/tools-webhook.md), `log_call_outcome`). For a lead with DNC the agent's tools also refuse an offer, second appointment, mail and invoice (`lead_dnc`).

**If the agent's report did not arrive** (#532, active since 2026-12-25): the workflow “LiveKit-Ereignisse” blocks the lead itself shortly after the call, and the alert reports “Sperrwunsch nachgetragen · <Call-ID>” (do-not-call request added afterwards). Please look at the call. With “Sperrwunsch ohne Lead · <Call-ID>” (do-not-call request without a lead) the caller was not assigned to any lead: find the lead and block it by hand. In future the workflow blocks leads with the same number itself (built, not switched on yet). If there is no lead, nothing is blocked.

**By hand** (the request came by mail, phone or complaint):

1. Airtable → `Leads` → record.
2. `DNC` = on.
3. `Wählbar` = off.

**If a do-not-call request was not respected** (lead called in spite of the request): this is an incident. First [emergency stop](03-alerts-und-tagesbericht.md#emergency-stop) (kill switch), then block as above; Denis decides whether an apology is sent ([`incident.md`](../../runbooks/incident.md), section 3).

**Never:** turn `DNC` off again so that a lead can be called.

The DNC block applies to all campaigns. When old leads are deleted, a DNC lead keeps its phone number so that the block works (`n8n/workflows/README.md`, “Löschfrist Leads”).

## New ad from a known company (contacting it again)

Decision by Denis of 2026-12-17 (#500, option B; #501): every new job ad of a known company leads to a new call, unless the company or the lead is on DNC. **State: taken over into n8n, but “Leads aus Firmen” is inactive and only runs by hand.** Even during a run nothing happens as long as the key `wiederansprache_ab` is missing in `Config`.

Since #650 (taken over into n8n) “Leads aus Firmen” only writes leads with `Testdaten` as long as `Config.leads_nur_testdaten` is not `false`. Real leads only change after this switch.

What you see in Airtable when “Leads aus Firmen” runs:

- **The lead was closed** (“no interest” = `closed_lost`, `no_fit`, customer with a completed order = `fulfilled`, or all dialing attempts used up, also `inactive`): it is there again like a new lead. `Status` = `new`, `Wählbar` = off, `Versuche` = 0, the old review decision is cleared. In the field `Anzeige` the new ad comes first (the earlier ones after it), `Anzeigen-Titel` names it. The campaign is chosen again by priority and can be a different one than before. **You check and turn `Wählbar` on yourself**, as with every new lead (section “Check and approve new leads”).
- **The lead is in progress** (open, attempts running, callback or appointment agreed, offer, payment pending or order in progress): nothing is reset. The new ad is only added in the field `Anzeige`.
- **DNC on the lead or company:** nothing. The company is never contacted again.
- **Several new ads at once:** one restart, not several.

What stays: the calls in the table `Anrufe`, `Letzter Versuch` (last attempt), notes and the contact details on the lead. If the deletion period has cleared the phone number or contact person, they come from the ads again. The deletion period starts again with the restart (field `Neuanlauf am`, #629). A lead whose contact details were completely cleared by the deletion period is also restarted by a new ad if it was still open before.

No restart if the new ad is for an apprenticeship, internship or similar, if it is no longer online, if no running campaign fits it (where it was found, age) or if the company is excluded. If a campaign fits later, the restart happens then.

Companies with many ads therefore come up for review more often. You are the brake: without your checkbox at `Wählbar` nobody is dialed.

## Status of a lead: Voice Control and Airtable

| Voice Control | Airtable |
| --- | --- |
| New | `new` |
| Reached | `reached` |
| Qualified | `qualified` |
| Proposal pending | `proposal_pending` |
| Second call scheduled | `second_call_scheduled` |
| Negotiating | `negotiating` |
| Verbally closed | `verbally_closed` |
| Payment pending | `payment_pending` |
| Paid | `paid` (only set by the Stripe webhook) |
| Questionnaire pending | `onboarding_pending` |
| Fulfilled | `fulfilled` |
| Lost | `closed_lost` |
| No fit | `no_fit` |
| Blocked (DNC) | `dnc` |
| Inactive | `inactive` (not reached after three cycles, ADR-0016) |

Source: `schema.md`, “Status-Werte”; texts from [`dashboard/public/i18n.js`](../../../dashboard/public/i18n.js). What the statuses mean in the sales process: [`docs/agent-pack/`](../../agent-pack/).
