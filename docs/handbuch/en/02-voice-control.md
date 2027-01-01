# 02 Voice Control (`vc.activi.io`)

- **Status:** 2026-12-30, `main` `5116667c`.
- **Sources:** [`dashboard/README.md`](../../../dashboard/README.md), [`docs/runbooks/dashboard.md`](../../runbooks/dashboard.md), [`docs/runbooks/transkripte.md`](../../runbooks/transkripte.md), interface texts in [`dashboard/public/i18n.js`](../../../dashboard/public/i18n.js), switches in [`dashboard/src/control.ts`](../../../dashboard/src/control.ts), watcher in [`dashboard/src/watch.ts`](../../../dashboard/src/watch.ts), comments in #221 and #222. Decision: [ADR-0029](../../adr/0029-verwaltung-airtable-interface-und-voice-control.md).

“Voice Control” is the name of the dashboard. It is **not control by voice**. It shows what is stored in Airtable and has five switches. Since the deploy of 2026-12-29 you can also change texts here (guides, mail templates, marketing statements), the sale prices of the channels, and appointments and follow-ups. Since 2026-12-30 you can also create and edit campaigns (always as a draft) and leads, and change the calling hours. Lead rules, promotions, the legal basis and starting a campaign stay in the Airtable interface ([01 Campaigns](01-kampagnen.md)).

> **State on `vc.activi.io`** (deploy history in the [runbook](../../runbooks/dashboard.md)): last deployed on 2026-12-30, 15:39, from `main` `5116667c`, version `095d6f71-f8ca-466e-801d-0b9d716d13b4`. It contains the start page with the new navigation (#826), all pages (including “Calls”, #483), five switches, “Approve” and “Reject” (#288), the watcher (#696), the tile “Conversation quality” (#313; still without values as long as the agents run in web test), the alarm center (#829), appointments (#833), evaluation (#834, #837, #838), webhooks for outages (#836, off without secrets), texts (#839), and prices and workflow (#840, #896). The card “Create a campaign from a file” (#245) is set up and was checked with test data. New since 2026-12-30: creating and editing campaigns (#831), creating and editing leads (#832), connections (#845), calling hours and lines (#846) and agent versions (#843); in the afternoon the Activi design (#826), separate measured and calculated costs per campaign (#233) and the note about missing calls in the evaluation (#841). In the code, but **not set up or released yet**: resetting an agent (#843), switching n8n workflows (#842), questions to the evaluation (#841), access for agents (#835) and our own sign-in (#830). The write token `AIRTABLE_WRITE_TOKEN` has been set since 2026-12-14, 21:05; the switches are no longer limited to display. According to the runbook it has not been checked whether switching works; approving was checked with a test lead, rejecting and DNC were not. The watcher was checked in the log and a trial message was sent; all pages were opened after sign-in on 2026-12-30, without using the switches. The pictures below show `main` `d9d82208` of 2026-12-30 with the tables from #180, which are not deployed yet, and invented test data; their labels are in German.

## Sign in

1. Open `https://vc.activi.io`.
2. Cloudflare asks for your email address and sends a one-time code. Only the addresses of Denis and Adel are allowed.
3. Enter the code. The sign-in is valid for 24 hours.

If no code arrives or the page says „Kein Zugriff“ (no access; this text exists only in German): [05 Problems](05-fehlerfaelle.md).

## Header: applies to every page

![Header with navigation, filter, language and design](../bilder/01-kopf.png)

| Element | Meaning |
| --- | --- |
| Data as of | time of the figures. The dashboard reads Airtable at most once per minute |
| Stop calls | Turns dialing off immediately, at the top of every page. The same switch as “Turn off” in the card “Controls” |
| Navigation | Ordered by area since #826: Start, Sales (Campaigns, Leads, Appointments, Prices & workflow), Calls, Evaluation (#834), Technology (Lead search, Errors and alerts, Job groups, Connections (#845, deployed on 2026-12-30); Job groups is display only: monthly report, proposals for search terms, search terms per lead rule), Settings (Texts, #839; Calling hours and lines, #846, deployed on 2026-12-30). On a phone the navigation is at the bottom, with sub-items for Sales, Settings and Technology |
| All / Live data / Test data | Filter by the checkbox `Testdaten`. Does not apply to the lines, nor on the pages “Evaluation”, “Job groups” and “Texts” |
| Refresh | fetch the figures again |
| Language | German, English, Bosnian. Content from Airtable (company names, error notes) is not translated |
| Dark mode / Light mode | appearance |
| Notice “Test mode.” with a petrol edge | The dispatcher only dials test leads, with the reason: `test_mode` is not “false”, no channel can be offered (active, with purchase price and list price), or `anzeigenummer` (caller number) is empty |
| Red bar “Important errors not resolved” | Open important errors; one click leads to the alarm center. See “‘Errors and alerts’ page” |
| Red notice | Airtable could not be read. The figures below are older; the notice says since when. See [05 Problems](05-fehlerfaelle.md) |

What Voice Control **never** shows: phone numbers, email addresses, contact persons. Only the page “Calls” shows the content of conversations, and only if a transcript is stored (section “‘Calls’ page”).

## Start page

Since #826 the start page has a logical order: at the top the state in one sentence and the lines, below that the list **“Needs you”** with buttons to leads in review, blocked leads, open errors and open proposals, then today's figures and the other tables under “More figures”. On a phone, tables become cards. The full card “Controls” is only here on the start page, no longer on every page; “Stop calls” is still in the header of every page.

### Card “Controls”: the five switches

![Card Controls](../bilder/02-steuerung.png)

Every change asks first and states the consequence. Afterwards the error log contains an entry (level `info`, workflow “Voice Control (Dashboard)”, already marked as resolved) with who, when, what, old and new.

| Switch | Button | What happens | Limits |
| --- | --- | --- | --- |
| **Dialing** | “Turn on” / “Turn off” (in the header of every page: “Stop calls”) | “Turn off” is always there (since #524): even if dialing is already off or the card cannot read its state (“unknown”). Turning off sets the kill switch to `false`: no new call starts from the next dispatcher run. Calls in progress end normally. Turning on (since #510) sets `true`; calls are only made if calling hours, test mode and campaigns allow it | If somebody turns dialing off at the same time, the dashboard takes the turning on back immediately (message “stopped_concurrently”). After an automatic stop, fix the cause first ([`kill-switch.md`](../../runbooks/kill-switch.md), “Wieder freigeben”) |
| **Lines** (`max_parallel_calls`) | enter a number, “Set” | this many calls at the same time | 0 up to the cap `max_parallel_hard_limit` (never above 20). More lines mean more simultaneous calls and more cost |
| **Campaign …** | “Pause” / “Resume” | sets the status `Aktiv` ↔ `Pausiert` | Only affects calls once dialing is turned on (#180). Only between `Aktiv` and `Pausiert`. For `Entwurf`, `Test` or `Beendet` the button “Resume” is there, but nothing is saved (message “Not saved (status_transition_not_allowed)”). Change these statuses in the Airtable interface. Resuming means real calls, so it needs “bestätige” (I confirm) from Denis |
| **Scraping: …** (per lead rule) | “Turn on” / “Turn off” | sets `Scraping aktiv` of the rule | Turning on works only for an active rule. **Does not start a fetch**; that only runs by hand in n8n and costs credits |
| **Agent hormone module** (`hormones_enabled`) | “Turn on” / “Turn off” | From the next call on, the agent adapts to the mood of the conversation, for example with sympathy after bad news ([guide](../../technik/08-hormone.md)) | Does not affect calls in progress. If the key is missing in Airtable, only a notice is shown. Agent and workflows know the switch (#360, checked on 2026-12-25). Turning it on in operation changes how the agent talks, so “bestätige” is needed first; the test runs H01 to H06 are not required before the pilot (#367) |

Messages after the click:

| Message | Meaning |
| --- | --- |
| “Saved and logged.” | done |
| “No change, the value was already set.” | nothing written. Exception: “Turn off” for dialing is always written |
| “Saved, but the error log entry is missing.” | only possible when turning dialing off: it stays off, because that is the safe state |
| “Not saved (…).” | nothing changed. The code in brackets says why, see [05 Problems](05-fehlerfaelle.md) |
| “Display only: write token is not set up.” | The switches are locked. This was the state on `vc.activi.io` until 2026-12-14, 21:05; the token has been set since then |

If two people change lines, a campaign or scraping at almost the same time, the change saved last wins; both are in the error log.

### Card “Systems live”

State of LiveKit (calls now, running version per agent), n8n (active workflows, errors in 24 h), Apify (usage) and Stripe (open invoices). “Not set up” means: no key is stored for this source; it says nothing about the state of the source.

### Tiles

![Tiles on the start page](../bilder/03-kacheln.png)

Dialing and lines are at the very top of the start page, the other tiles under “Today at a glance”.

| Tile | Meaning |
| --- | --- |
| **Dialing** | “Ready to dial”: released and within calling hours. “Stopped”: the kill switch is not `true`. “Paused”: outside calling hours, not a calling day, or a blocked day; since #524 also outside the schedule of the dispatcher (Mon–Fri 8:00–18:00, Europe/Berlin) if the calling hours in Config are longer. “Configuration error”: the LiveKit credentials are missing or invalid, or the blocked days or calling days contain an invalid entry. “Unknown”: `dial_enabled` is missing in Config. The tile only reads Airtable; “Systems live” shows whether the dispatcher in n8n is running |
| **Lines** | in use, free, set. “set to X, capped at Y”: the wish is above the cap, at most Y calls are made |
| **Calls today** | call attempts today, of which answered, not reached, in progress, without outcome |
| **Answered today / Failed today** | share of the calls with an outcome. “Answered” means: a person picked up |
| **Open errors** | open entries in the error log by level |

### Queue

![Queue](../bilder/04-warteliste.png)

| Field | Meaning | What to do |
| --- | --- | --- |
| Dialable now | leads the dispatcher may call now | – |
| Scheduled later | the next attempt is in the future | – |
| Callbacks due | agreed callbacks whose time has come; “overdue by more than 60 minutes” is counted separately | Look at overdue ones: is dialing on? Is the campaign paused? |
| Callbacks scheduled | time not reached yet | – |
| **Callback agreed, lead blocked** | The customer expects a call, but the lead has `Wählbar` = off or the company is blocked through another lead (DNC) | **Check.** Will not be called ([04](04-leads-rueckrufe-dnc.md)) |
| Second appointments | leads with an agreed second appointment | – |

### Leads in review

Buttons since 2026-12-22 (#288). Approving was checked with a test lead, rejecting has not been checked yet.

The rules do not let these leads through on their own. The card shows company, reason and time of the check, plus two buttons:

| Button | What happens |
| --- | --- |
| **Approve** | The lead counts as suitable **and** is released for calling. If the campaign is running and dialing is on, this can trigger a real call. The confirmation question says so |
| **Reject** | The lead is not called |

Leads marked “do not call” (DNC, also at the company) and blocked leads cannot be approved. If the lead has changed since it was displayed, the card says so and reloads. Who decided is stored on the lead in `Prüfung Voice Control` and in the error log; `Prüfung von` only shows the dashboard's account in this case. To take back an approval: in Airtable set `Prüfung Entscheidung` to „abgelehnt“ (rejected) and turn `Wählbar` off.

### Review list

![Review list](../bilder/05-pruefliste.png)

Blocked leads with an error note. **A person has to decide here.** Clicking the company opens the record in Airtable. What to do: [04 Leads](04-leads-rueckrufe-dnc.md), “Check blocked leads”.

### Offers, Payments, After payment, Leads by status

Open “More figures” on the start page. Numbers per status, as stored in Airtable. Notes such as “expire within 2 days”, “past the deadline and still open” or “with an amount mismatch” are a reason to look at the record. Denis decides on refunds ([`incident.md`](../../runbooks/incident.md)).

### Error log

![Error log on the start page](../bilder/06-fehler-log.png)

Also under “More figures”. Open entries, newest first, with level, source, workflow, message and whether an alert was sent. Meaning and what to do: [03 Alerts and daily report](03-alerts-und-tagesbericht.md).

## “Campaigns” page

![Campaigns page](../bilder/07-kampagnen.png)

At the top a table of all campaigns, then “New campaign” and “Create a campaign from a file”, below that one card per campaign and at the very bottom “Costs and budget this month”. The row “Without a campaign” shows leads, calls, offers and payments without a campaign.

**State** means: may the dispatcher call leads of this campaign now?

| State | Meaning |
| --- | --- |
| Running | yes |
| Running as test | only leads with `Testdaten` |
| Draft, Paused, Finished | no, because of the status |
| Legal basis missing / Start missing | no, the field is empty |
| Not started yet | no, the start is in the future. Also with status `Aktiv` |
| Period is over | no, the end has passed. The status stays until somebody changes it |

**Create and edit (#831, deployed on 2026-12-30):** “New campaign” always creates a draft; it calls nobody. “Edit” opens the values of a campaign, including the field “Responsible”. “Pause” and “Resume” are also on the card of the campaign. Every change asks first and is written to the error log beforehand. If the campaign is calling at the moment, the question states the consequence: calls in progress continue normally, new values apply from the next dispatcher run.

The page does **not** show whether the campaign has a **valid guide**; only the dispatcher checks that. “Running” without calls can be caused by this ([05 Problems](05-fehlerfaelle.md)).

The card also shows: calls today against the daily limit (“9 of 40 today”), share of lines, open offers and payments with totals, and the **promotions** of the campaign with “valid today”, “outside its period” or “off”. Calls, offers and payments are counted over the whole running time. The daily limit counts all calls of the day, including test data.

**Costs (#233):** The card shows call minutes, call costs, lead costs and cost per lead. Every row says “measured” (stored as is in Airtable) or “calculated” (this split has been deployed since 2026-12-30). If data is missing, the card says so, for example “no prices set” or a dash, never “0”. As long as no prices are entered, there are no call costs.

## “Leads” page

![Leads page with the history open](../bilder/08-leads.png)

- Search by company, select by status and campaign. At most 100 rows; if there are more hits, narrow the search.
- Column **Dialling**: “dialable on”, “dialable off” (with the error note below), “blocked (DNC)” or “no diallable number”.
- Clicking the company opens the **History**: calls with time, type, outcome, duration, agent, campaign; plus offers and payments. No content of conversations.
- The arrow next to the company opens the record in Airtable.
- The history follows the filter: if it is set to “Live data” and the lead is a test lead, you see “This lead is not in the current data or does not belong to the selected filter”.

With #832 (deployed on 2026-12-30) leads can also be searched here by number or email, created and edited; when opened, a lead shows where it came from (job ads). Contact details appear only as “present”. A new lead, and a lead with a new number or company, cannot be called and must be reviewed first. “Unlock” only sends a rejection back to review. If the company is excluded or there is no job ad, the lead stays blocked. Number, email and company cannot be changed during a call. Leads marked “do not call” (DNC) can neither be changed nor unlocked here.

## “Calls” page

The page lists the latest calls (at most 200, newest first) with time, company, type, outcome, duration, agent and campaign. The filter All / Live data / Test data also applies here.

Each call with a call ID has “Read”. The stored transcript appears there. As long as transcript storage is not active (#483), nothing is stored (state: workflow in n8n inactive, [`transkripte.md`](../../runbooks/transkripte.md)). Every opening is recorded in the log of the worker (`transcript_read`), without the content of the conversation. Only Denis and Adel may read, everybody else sees “No access” (#180, deployed on 2026-12-30). The list of readers is not set yet; until then Denis and Adel see “No access” too. Transcripts are kept for 90 days; the deletion rule is not set up yet. The notice during the call is still open (#4).

## “Lead search” page

Under **Technology → Lead search**; until #826 the page was called “Scraping”.

![Lead search page](../bilder/09-scraping.png)

| Area | Meaning |
| --- | --- |
| Runs this month, Ads read, Ads valid, Cost, Credits used | from the table `Quell-Läufe`, calendar month. A dash means: the run did not store the value, not “0” |
| By source | the same figures per portal |
| Rules and limits | every lead rule with campaign, scraping on/off, supplier, sources, age of the ad, limit per run, cost caps, schedule. **“Scraping on” does not start anything by itself** |
| Runs | the latest runs with status (running, succeeded, failed, partial) and errors |

The page cannot show how much of its monthly cap a rule has used. When a cost cap is reached, the alert reports it (#223, in n8n since 2026-12-22).

## “Errors and alerts” page

![Errors and alerts page](../bilder/10-alerts.png)

| Tile | Meaning |
| --- | --- |
| Critical, Error | open, trigger an alert |
| Warning, Info or other level | open, without an alert |
| **Alert pending** | Error or Critical, not reported yet. The workflow “Alert” reports them on its next run (every 10 minutes); the exception is several aborts on the same day ([03](03-alerts-und-tagesbericht.md#alert)) |
| Alert sent | open entries for which a message has already been sent |
| Resolved | marked as resolved in Airtable in the last 7 days |

Below: open by source and by workflow, the list of open and of resolved entries. **An entry in the error log is resolved in Airtable** (table `Fehler-Log`, checkbox `Erledigt`), not here.

**Alarm center (#829):** The messages of the watcher (n8n, LiveKit, Stripe, Apify, alarm workflow) are in the card “Alarm center” below the tiles, with start, duration, end and state. Clicking “Resolve”, “Assign” or “Note” saves the change in the dashboard; the log names the person who is signed in. A Telegram link `#alerts?entry=…` jumps directly to the entry. Below are the daily reports of the watcher; older days can still be read.

**Red bar on every page (#895, deployed on 2026-12-30):** It shows how many important errors are not resolved (critical and errors from the error log, plus the messages of the watcher) and leads to the alarm center with one click. It only disappears once everything is resolved. During the day a Telegram message also reminds you every 4 hours.

## “Appointments” page (#833)

Under **Sales → Appointments** you find appointments and follow-ups in one place. Appointments can be created with lead, start, duration and who carries them out, and can be moved, marked as done or cancelled; follow-ups can be moved, marked as sent or cancelled. Every change asks first and is in the error log with the person and old/new. Appointments outside calling hours and new appointments for blocked leads (DNC) are refused with a clear message. The page shows no recipient email and no agent context.

## “Evaluation” page (#834)

Under **Evaluation** (`#evaluation`) you choose a month (default: the current month in the time zone of the data); it is compared with the month before. Test data are always left out here; the filter All / Live data / Test data does not change the page.

- **Paid deals** are counted by payment date (`Bezahlt am`) and only with status `paid`; plus the revenue from `Betrag erhalten`. **Unassigned** is shown next to it: these are paid payments for which the chain payment → offer → call → agent is broken or one link is test data; they are never guessed from the lead. **Refunded** (`refunded`) and **Wrong amount** (`amount_mismatch`) are shown separately and are not deducted.
- **By agent and direction** (outbound and inbound separately): calls in the call month, paid deals and revenue by payment date, and the previous month for comparison. The **Close rate** is counted by the month of the call: paid deals whose assigned call was in that month (even if the payment came later), divided by the calls of the month.
- **Still open:** A call month counts as still open while it is running or if it ended less than 30 days ago; payments can still come in then. A **Rank** only appears for a closed month and at least 30 calls per agent and direction, otherwise there is “–” with a note.
- **Trend:** the last six call months with calls, deals and rate per direction; newer months are marked “still open”.
- **Monthly storage (#838):** For each month Voice Control only remembers totals (calls, deals, paid/refunded/wrong amount) per agent, direction and campaign – no names, numbers, emails or content of conversations. So comparison and trend still work after contact details have been cleared at the end of the deletion period. Late payments and refunds correct the stored month the next time the evaluation is opened.
- **Calls behind a figure (#837):** Every figure in tiles, the agent table and the trend can be clicked. Below it appears the exact list of the calls counted, with duration, objection, response time, tool errors, prompt version and offers; missing measurements are shown as “missing”, never as 0. For payment figures it also says how many payments have no call.
- **Call details (#837):** “Open call” shows summary, transcript, a link to the analysis in Langfuse, offers and appointments of the call, and all measurements. This content is only loaded when you open it; summary and transcript can contain the content of conversations and personal data (every opening is logged). Here, too, only Denis and Adel see the transcript (#180, deployed on 2026-12-30).
- **Ask about the evaluation (#841):** The card is there but not set up yet; it says “This feature is not set up yet.”

## “Prices & workflow” page (#840)

Under **Sales → Prices & workflow** you find the active channels, the old packages and purchase prices, the questions after payment and the submissions. The filter All / Live data / Test data affects the submissions. You can only change the sale price of a channel (`Verkaufspreis netto`), that is the price at which the agent sells. Packages and their purchase prices are old data and display only; you maintain the purchase price of a channel in Airtable. Every change asks first and is logged in the error log first. A sale price below the purchase price is refused. If an active question is still a placeholder, the page says so: the form after payment is then locked for real customers. Submitted details wait for publication and appear on the start page under “Needs you” with a button that leads here. The team still sets „veröffentlicht“ (published) in Airtable; the page only writes prices.

## “Calling hours and lines” page (#846)

Deployed on 2026-12-30. Under **Settings → Calling hours and lines** you can read and change calling days, calling window, blocked days, simultaneous calls and attempts per lead. Every change asks first and is in the error log with the old and new value. The page refuses invalid values, for example Saturday and Sunday or a window that ends before it begins. If somebody has changed the value in the meantime, your save is refused and you see the new state. Dialing, test mode, payment and the cap on lines cannot be changed here. Allowed values: [`dashboard/README.md`](../../../dashboard/README.md), section “Seite ‚Anrufzeiten und Leitungen‘”.

## “Connections” page (#845)

Deployed on 2026-12-30. Under **Technology → Connections** each system shows “Connected” or the next step. “Connected” only means that a read request has just worked. The page changes and sends nothing.

## “Texts” page (#839)

Under **Settings → Texts** you can read guides, mail templates and marketing statements and edit them with a preview. The preview of the mail templates fills known placeholders with invented sample data; unknown placeholders are named and prevent saving. Every change is first logged in the error log and then written to Airtable. **For an active guide the new text applies to real customers from the next call on**, and the version does not change; this is the right way: [01](01-kampagnen.md), step 6. “Restore previous state” brings back the previous state; another click undoes this restore (so it switches to the text that was replaced before). If somebody else has changed the text in the meantime, your save is refused and you reload the page. The wording remains your decision; the page only writes what you confirm. Filter and language do not change the texts.

## What Voice Control cannot do

- Test, start or finish campaigns, set the legal basis, change promotions: in the Airtable interface. Creating and editing in Voice Control comes with #831 (deployed on 2026-12-30).
- Accept or reject proposals for search terms: in Airtable. The start page shows the card “Search term proposals” with the number of open proposals (#284); the number can be up to 3 hours old, the card says how old it is and leads to the page “Job groups”.
- Approve or block leads outside review: in Airtable ([04](04-leads-rueckrufe-dnc.md)). Only leads in review can be approved or rejected here (section “Leads in review”, #288).
- Start fetching ads: only by hand in n8n.
- End calls in progress: in the LiveKit dashboard ([`kill-switch.md`](../../runbooks/kill-switch.md)).
