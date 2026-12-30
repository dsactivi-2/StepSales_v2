# 05 Problems: what do I see, what do I do?

- **Status:** 2026-12-10, `main` `e632554`.
- **Sources:** linked per row. Problems with Voice Control: [`dashboard.md`](../../runbooks/dashboard.md), “Störungen”; switches: [`control.ts`](../../../dashboard/src/control.ts); campaigns: [`kampagnen-betrieb.md`](../../runbooks/kampagnen-betrieb.md); incidents: [`incident.md`](../../runbooks/incident.md).

Basic rule: **If in doubt, stop** ([emergency stop](03-alerts-und-tagesbericht.md#emergency-stop)), then inform Denis and open an issue. In issues only IDs, no company names, phone numbers, email addresses or content of conversations.

## Sign-in and display in Voice Control

| What I see | Meaning | What to do |
| --- | --- | --- |
| No one-time code arrives | The address is not allowed | Ask Denis. The owner changes access in two places ([`dashboard.md`](../../runbooks/dashboard.md), “Zugang ändern”) |
| „Kein Zugriff“ (no access) after sign-in | The address is missing in the list of the dashboard | as above |
| 503 „Zugangsprüfung ist nicht eingerichtet“ (access check is not set up) | A setting is missing in the dashboard | report to the technical team (Adel, Claude) |
| “Your sign-in has expired …” | 24 hours are over | reload the page, sign in again |
| “No connection to the dashboard.” | Network or server is down | reload later |
| “Airtable rate limit reached (429)” | Airtable blocks the base for 30 seconds, **also for the dispatcher and the agent** | **Do not reload.** Close a second dashboard window. If it happens again: issue |
| “Airtable denies access (401/403)” | The read token has expired or was revoked | report to the technical team ([`dashboard.md`](../../runbooks/dashboard.md), step 1) |
| “Query limit reached.” | A table is larger than what the dashboard reads | The figures are lower bounds. Open an issue |
| “The numbers below are from … and may be outdated.” | Airtable could not be read at the last attempt; the figures are older | wait; next attempt after one minute |
| “Page not loaded. The server answers with an error (…)” | Dashboard error, often shortly after a deploy | reload; if it stays: issue with the content of the brackets |
| “Page not shown completely.” | Error while drawing in the browser | Open the browser console, copy the entry `renderPage` into the issue (without company names) |
| Only the start page, the navigation is missing or does not react | `pages.js` not loaded (the pages have been deployed since 2026-12-14) | reload; otherwise runbook `dashboard.md`, troubleshooting |
| Figures do not match what is being dialed | The rules in the dispatcher and in the dashboard differ | open an issue |

## Switches in Voice Control

Message “Not saved (*code*)”. **Nothing** was changed.

| Code | Meaning | What to do |
| --- | --- | --- |
| `status_transition_not_allowed` | The campaign is not on `Aktiv` or `Pausiert` | Change the status in the Airtable interface ([01](01-kampagnen.md)) |
| `rule_inactive` | Scraping can only be turned on for an active lead rule | Set the rule to `Aktiv` in the interface |
| `config_key_missing` | The key is missing in `Config` or exists twice | report to the technical team |
| `hard_limit_unclear` | `max_parallel_hard_limit` is missing, exists twice or is not a number | report to the technical team |
| `over_hard_limit` | More lines than the cap | smaller number; only the owner changes the cap |
| `stopped_concurrently` | While turning on, somebody or the error stop turned dialing off at the same time; the dashboard has turned it off again | Look at the cause in the error log, then turn on again |
| `dial_on_revert_failed` | Turning on had to be taken back, and resetting failed | **immediately** set `Config.dial_enabled` in Airtable to `false` ([`kill-switch.md`](../../runbooks/kill-switch.md)) |
| `not_configured` | The write token is missing (this was the case until 2026-12-14, 21:05; it has been set since then, read in Cloudflare on 2026-12-17) | The owner sets it ([`dashboard.md`](../../runbooks/dashboard.md), stage 3). Until then change in Airtable |
| `bad_response` or only a number (for example `403`, `502`) | The dashboard did not confirm the click: the answer came without a confirmation from the worker, for example because the sign-in has expired (since the follow-up fix for #221, deployed on 2026-12-14; before that, “No change” was shown in this case) | Reload the page and sign in again. The card then shows the value stored in Airtable; only then click again |
| `record_not_found` | The record no longer exists | reload the page |
| `auth` | Write token rejected | report to the technical team |
| `rate_limit` | Airtable rate limit | wait one minute |
| `airtable_error`, `network` | Airtable or network cannot be reached | try again later; in an emergency directly in Airtable |
| `log_failed_not_changed` | The entry in the error log failed; nothing was changed (since #364, deployed on 2026-12-14) | try again later |
| `not_changed_log_stale` | Nothing changed, but the error log contains an entry about the change, and the correcting entry failed | report to the technical team; add to the entry in the error log by hand |
| `change_unclear` | Timeout while writing; it is open whether the value was set | **Check in Airtable** which value is there; report to the technical team |
| `log_failed_reverted`, `log_failed_not_reverted`, `log_failed_newer_value` | Only until the deploy of #364: the entry failed, the change was taken back or not taken back | Check in Airtable which value is there |

## Campaigns

| What I see | Probable cause | What to do |
| --- | --- | --- |
| Campaign `Aktiv`, but no calls | Dialing is off (`Config.dial_enabled` = `false`, as of 2026-12-24); nobody is called | wait: it is only turned on for the pilot (#180) |
| Campaign “Running”, but no calls | invalid or missing active guide (skipped silently); no leads with this campaign; daily limit or share of lines `0` or reached; kill switch; test mode | check in this order, [01](01-kampagnen.md), step 4 |
| Voice Control shows “Not started yet”, “Start missing” or “Legal basis missing” | field in the campaign | fill in the field (legal basis only by Denis) |
| Voice Control shows “Period is over”, status is still `Aktiv` | The status does not change by itself | finish the campaign ([01](01-kampagnen.md), step 5) |
| `Prompt-Version` shows the old version after a change | the new guide is invalid or its version is not higher | check the guide rules ([01](01-kampagnen.md), step 6) |
| The discount of a promotion is not offered | promotion off or outside its period; `Prozent` empty; `Max Rabatt %` of the channel empty or so high that the price would fall below the purchase price; wrong level in “Gilt für”; a more specific promotion without `Prozent` goes first | [01](01-kampagnen.md), step 7 |
| **Wrong guide or wrong discount is live** | – | [emergency stop](03-alerts-und-tagesbericht.md#emergency-stop), then [`kampagnen-betrieb.md`](../../runbooks/kampagnen-betrieb.md), section 4 |
| A lead ends up in the wrong campaign | priority of the campaigns, lead rules | Check the priority. On the next run of “Leads aus Firmen” (by hand, needs “bestätige”) a lead moves by itself to the campaign that wins by priority (#215) |

The rows about campaigns were checked on 2026-12-25 against the source code that runs in n8n; not yet with real calls (#180).

## Calls, leads, payments

| What I see | What to do |
| --- | --- |
| Alarm „Kill-Switch ausgelöst“ (kill switch triggered) | [03](03-alerts-und-tagesbericht.md), “What to do for which alarm” |
| Leads in the review list | [04](04-leads-rueckrufe-dnc.md), “Check blocked leads” |
| “Callback agreed, lead blocked” above 0 | [04](04-leads-rueckrufe-dnc.md), “Callbacks” |
| Somebody was called in spite of a do-not-call request, wrong call, complaint | Kill switch, set the lead to DNC, inform Denis ([`incident.md`](../../runbooks/incident.md)) |
| The agent says something wrong (price, service, missing AI notice) | Kill switch, inform Denis ([`incident.md`](../../runbooks/incident.md)); it is only judged from the transcript |
| Payment with “Amount mismatch”, double or wrong payment | `Config.payment_enabled` = `false`; delete nothing in Stripe. Denis decides on refunds ([`incident.md`](../../runbooks/incident.md)) |
| Data sent to the wrong person, access data visible somewhere | inform Denis immediately; [`SECURITY.md`](../../../SECURITY.md) |
| Mail to customers is not sent | To be expected as long as Gmail is missing in n8n. Table `Follow-ups`, column `Fehler` |

## Form after payment

The form „Angaben für Ihre Stellenanzeige“ (details for your job ad; `/form/stepsales-angaben?token=…`) is the link from the mail after payment. Answers are in `Einreichungen` in the column `Antworten`, files next to it; the team gets a Telegram task.

| What I see | Probable cause | What to do |
| --- | --- | --- |
| The customer has submitted, but `Antworten` is empty or still says `Wird gespeichert · …` (being saved) | Saving was interrupted, or a second tab blocks for a moment; the reservation expires after two minutes | wait two minutes and read again; otherwise ask the customer to open the link again and submit once |
| The customer sees „Diese Eingabe wurde nicht gespeichert …“ (this entry was not saved) | The form had already been completed or was saved elsewhere at the same moment | Check in `Einreichungen`; if it says `eingereicht` (submitted), everything is there. Otherwise have the link opened again |
| The customer sees „Ihre Angaben konnten gerade nicht gespeichert werden …“ (your details could not be saved just now) | Saving finally failed; the reservation was released | Ask the customer to open the link again and submit once. If it fails again: inform the technical team and check the n8n run |
| Answers look incomplete or mixed, or the Telegram task came twice or with a different state | Very rare: two simultaneous submissions of the same customer (e.g. two tabs) overlapped. Airtable has no conditional writing; the remaining gap between checking and saving is accepted on purpose ([technology](../../technik/03-workflows.md), “Nach Zahlung”) | Clarify the valid version in `Einreichungen` and Telegram; ask the customer to confirm; do not publish a double task twice. Before saving again, clarify which answers should apply. Inform the technical team and record it in the issue |

If our own form `stepsales.net/angaben` is turned on (#180, off today), the messages and steps in the [runbook](../../runbooks/angaben-formular.md) apply, for example for „Dieser Link ist abgelaufen“ (this link has expired).

Different customers have different form links and do not disturb each other; the remaining risk only concerns the same link.

## Who helps

| Topic | Who |
| --- | --- |
| Decisions, content, approvals (“bestätige”), data breach | Denis |
| Technology: dashboard, n8n, agent, deploy | Adel; Claude when instructed |
