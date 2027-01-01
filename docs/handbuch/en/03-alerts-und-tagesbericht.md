# 03 Alerts, daily report and emergency stop

- **Status:** 2026-12-23, `main` `719ce9e`; alarms and emergency stop per campaign checked again on 2026-12-25 (`main` `73c453f`).
- **Sources:** [`alert.ts`](../../../n8n/workflows/src/alert.ts), [`tagesbericht.ts`](../../../n8n/workflows/src/tagesbericht.ts), [`fehler-stopp.ts`](../../../n8n/workflows/src/fehler-stopp.ts), [`watch.ts`](../../../dashboard/src/watch.ts), [`n8n/workflows/README.md`](../../../n8n/workflows/README.md) (overview), [`n8n/workflows/CHRONIK.md`](../../../n8n/workflows/CHRONIK.md) (“Berichte und Hinweise je Kampagne”), [`kill-switch.md`](../../runbooks/kill-switch.md), [`incident.md`](../../runbooks/incident.md), [`kampagnen-betrieb.md`](../../runbooks/kampagnen-betrieb.md) section 4.

The messages in Telegram and the error notes are in German. This page quotes them in German and explains them in English.

## Where the messages arrive

| Channel | State |
| --- | --- |
| Telegram group “StepSales Telegram” (bot @Verena_StepSales_bot) | arrives |
| Email to `Config.alarm_email` | **does not arrive today:** the Gmail sign-in is missing in n8n, the mail branch fails |
| Voice Control | error log on the start page and page “Errors and alerts” (deployed since 2026-12-14) |

Source: [`n8n/workflows/README.md`](../../../n8n/workflows/README.md), rows “Alert” and “Tagesbericht” of the overview.

## Alert

The n8n workflow “StepSales – Alert” runs **every 10 minutes, around the clock** (active since 2026-12-03). It sends **one** message per run, and only if there is something new.

**Structure:**

```
StepSales: 2 Fehler (1 kritisch)

🔴 Kill-Switch ausgelöst · 10.12. 21:02 – AUTO-STOP …
🟠 [TEST] Anruf ohne Ergebnis · <Call-ID> – Agent hat kein Ergebnis gemeldet; Lead zur Prüfung gesperrt.

Dashboard: https://vc.activi.io
```

In English: “2 errors (1 critical)”, “Kill switch triggered”, “Call without outcome – agent reported no outcome; lead blocked for review”.

- 🔴 = critical, 🟠 = error. `[TEST]` = concerns test data.
- It reports open entries in the error log with level `error` or `critical` that have not had an alert yet. Warnings (`warn`) and infos do **not** come as an alert; they are in the daily report and in Voice Control.
- In addition the alert itself detects three cases and writes them to the error log: kill switch triggered automatically, mail failed, call without outcome. A fourth was added with #536 (in n8n since 2026-12-22): “Dispatcher läuft nicht” (dispatcher is not running); it only applies when dialing is on and within calling hours. A fifth with #223 (in n8n since 2026-12-22): “Kostendeckel erreicht” (cost cap reached) when fetching new ads, one message per lead rule and month; “Lead-Quellen (TheirStack)” is inactive at the moment, until then there is no such message. A sixth with #669 (taken over into n8n, “Alert” is active): “Agentin stumm” (agent silent) on an inbound call.
- “Fehler der Agentin” (agent error, #697) is written to the error log by “Agent-Tools”; the branch has been in n8n since 2026-12-23 and “Agent-Tools” has been active since the same day (read in n8n); the agents run in web test.
- At most 20 lines per message (`Config.alert_max_items`), the rest: “… und N weitere im Fehler-Log.” (… and N more in the error log).
- The alert reports every entry **once**. It stays open until somebody sets `Erledigt` in Airtable; until then Voice Control sends one collected reminder 🔔 every 4 hours between 8:00 and 20:00 (#895, deployed on 2026-12-30).
- Exception (#1090; applies once both workflows are connected to “Fehler-Meldung” in n8n): if “Nach Zahlung” or “Angaben-Formular” aborts several times on the same day, only **one** alert is sent for it. Further aborts are in the error log as “Alert pending”. Only when the reported lines are resolved does the next run report the remaining ones together (“… Läufe im Fehler-Log”, runs in the error log).

### Watcher: alarm when the alarm itself fails

Deployed on 2026-12-23 with version `b96c7e06` (#696). “Alert” runs in n8n and reads from Airtable; if one of them fails, it is silent. That is why Voice Control checks from outside every 5 minutes and writes to the Telegram group itself (“StepSales Wächter”): 🔴 on failure, ✅ when it works again. Checked in the worker log and with a trial message; the page after sign-in was not checked. What to do then: [`dashboard.md`](../../runbooks/dashboard.md), “Wächter”.

### What to do for which alarm

| Alarm (start of the line) | Meaning | What to do |
| --- | --- | --- |
| 🔴 **Kill-Switch ausgelöst** (kill switch triggered) | An error in Dispatcher, Ergebnisabgleich (outcome check) or Agent-Tools stopped dialing automatically (`dial_enabled` = `false`) | Do not turn anything on. The cause is in Airtable `Config` → row `dial_enabled` → `Beschreibung` (`AUTO-STOP <time>: <workflow> / <node>: <error>`). What to do: [`kill-switch.md`](../../runbooks/kill-switch.md), “Ursache prüfen” and “Wieder freigeben” |
| 🔴 **Zahlung abgebrochen** (payment aborted; #895) | Creating an invoice or processing a payment failed for a technical reason. Calls continue | Open the run in n8n (link or run number in the message); check in Stripe whether the invoice was created and sent; make up for it, then set `Erledigt` in Airtable |
| 🔴 **Nach Zahlung abgebrochen** (aborted after payment), **Angaben-Formular abgebrochen** (details form aborted; #1073; not connected in n8n yet) | A step after a payment failed, or a customer’s details were not processed. Calls continue | In the error log, look at **all** lines of that day with this beginning, make up for what was left undone, then set `Erledigt` on each |
| 🟠 **Dispatcher läuft nicht** (dispatcher is not running; #536, in n8n since 2026-12-22; only works when dialing is on) | Dialing is on and it is within calling hours, but the dispatcher has not reported for more than 10 minutes. No calls are made. Comes once per day | Check in n8n whether “StepSales – Dispatcher” is active and what the latest executions show: [`kill-switch.md`](../../runbooks/kill-switch.md), “Dispatcher läuft nicht” |
| 🟠 **Kostendeckel erreicht** (cost cap reached; #223, in n8n since 2026-12-22) | A lead rule has used up its cost cap for the month and fetches no new ads until the end of the month. Existing leads are still called. Comes once per lead rule and month, at the first start the cap prevents | Nothing, if this is intended: it continues by itself in the new month. Otherwise Denis decides on a higher cap (Airtable, `Lead-Regeln`, `Kostendeckel USD je Monat`) |
| 🟠 **Kostendeckel zu niedrig** (cost cap too low; #223, in n8n since 2026-12-22) | The cost cap per run is not enough for a single ad; the lead rule fetches nothing | Denis decides on the value (Airtable, `Lead-Regeln`, `Kostendeckel USD je Lauf`) |
| 🟠 **Anruf ohne Ergebnis** (call without outcome) | A call ended without an outcome being saved. The lead is blocked for review | Look at the lead in the review list ([04](04-leads-rueckrufe-dnc.md)). If it happens often: report it in an issue |
| 🟠 **Agentin stumm** (agent silent; #669, in n8n since 2026-12-22) | On an inbound call the agent said nothing; the caller hung up no earlier than 8 seconds after being connected. The lead and an agreed callback stay unchanged | Call yourself and check whether the agent speaks. If it happens often: look at the agent logs ([`incident.md`](../../runbooks/incident.md)) and report it in an issue |
| 🟠 **Fehler der Agentin** (agent error; #697, in n8n since 2026-12-23; agents in web test) | A technical error occurred during a call, e.g. “the model did not start speaking” or “dial failed”. The call may still have gone well | Once: look at the outcome of the call. If the same message repeats: look at the LiveKit logs for the call ID ([`incident.md`](../../runbooks/incident.md)) and report it in an issue |
| 🟠 **Mail fehlgeschlagen** (mail failed) | A mail to a customer was not sent | Table `Follow-ups`, column `Fehler`. To be expected as long as Gmail is missing in n8n |
| 🟠 **Versand unklar** (sending unclear; #891, in n8n since 2026-12-29) | It is unclear whether a mail was sent (timeout at Gmail, or saving afterwards failed). It is not sent again by itself | Look in Gmail under “Sent”. If it was sent: set the follow-up to `sent`. If it was not sent: set it to `failed`, then it may be sent again |
| 🟠 **Leitfaden fehlt** (guide missing) | A running campaign has no valid active guide; its leads are not dialed | Check the guide ([01](01-kampagnen.md), step 6) |
| 🟠 **Kampagne ungültig** (campaign invalid) | A required detail of the campaign is missing or invalid; the message says which one | Correct the detail ([01](01-kampagnen.md), step 2) |
| other 🔴 / 🟠 | error from a workflow | Read the message, look in Voice Control, if in doubt [emergency stop](#emergency-stop) and issue |

“Leitfaden fehlt” and “Kampagne ungültig” are found by the daily report (in n8n since 2026-12-14), even when dialing is off. So they do not come immediately but with the next report (working days, 07:30).

### Resolve an entry

1. The cause is fixed.
2. Airtable → table `Fehler-Log` → entry → set the checkbox **`Erledigt`** (resolved).

Without `Erledigt` the entry stays open in Voice Control and counts in the daily report under “offen insgesamt” (open in total). If the same case happens again while the old entry is open, there is **no** new entry for notes per campaign.

## Daily report

The n8n workflow “StepSales – Tagesbericht” comes **Mon to Fri at 07:30** (Europe/Berlin), on Mondays for Friday to Sunday. It only reads.

**Structure today (in n8n):**

```
StepSales – Tagesbericht 09.12.2026

Anrufe: 12 (+1 Test) · davon eingehend 2
Gespräche: 3 · Ø 4:12 min
Ergebnisse: no_answer 5, voicemail 3, offer_promised 1, …
Angebote: 1 · 1.490,00 € netto
Zahlungen: 0
Fehler: 0 kritisch, 1 Fehler, 2 Warnungen · offen insgesamt: 1
```

The lines mean: calls (of which inbound), conversations with average duration, outcomes, offers with net amount, payments, errors (critical, errors, warnings, open in total). The figures are examples. “(+N Test)” means: that many test data in addition, not in the main figure. “offen insgesamt” counts open entries of the levels Error and Critical without test data.

**Open questions (#611, in n8n since 2026-12-24):** If the agent could not answer a question, it is stored on the call in `Offene Fragen`. The daily report names new questions of the period once, at most 10 (`Offene Fragen (neu im Zeitraum):`), in full and without cutting them at 300 characters. The agent should not mention names; the code removes links (also bare domains) and numbers. Email addresses stay in plain text (owner's decision, 2026-12-24). The field in Airtable exists. Real questions only arrive in telephone operation (check: #495). The concept for mail attachments in R2 is in [ADR-0040](../../adr/0040-mailanhaenge-in-r2.md), not implemented.

**What to do:**

| Line | Watch for |
| --- | --- |
| Anrufe, Gespräche (calls, conversations) | Suddenly 0 on a working day: has dialing been stopped? Voice Control, tile “Dialing” |
| Ergebnisse (outcomes) | many `failed`: technical problem, open an issue. `no_answer` also contains people who hung up in the middle of the call |
| Fehler (errors) | “offen insgesamt” above 0: look at the error log and resolve |

### Part “Kampagnen” (campaigns) and “Hinweise” (notes)

**In n8n since 2026-12-14** (#223, first report on 2026-12-15); the text version of the campaign since 2026-12-22 (#224). Below the report there is one line per running campaign with state, dialable leads and figures, plus notes:

| Note | What to do |
| --- | --- |
| 🟡 Kampagne endet bald (campaign ends soon, in at most 7 days) | Extend `Ende` or prepare the end ([01](01-kampagnen.md), step 5) |
| 🟡 Aktion läuft aus (promotion expires, in at most 7 days) | Extend the promotion or let it expire. After the end there are no more follow-ups for its offers |
| 🟡 Kampagne ohne wählbare Leads (campaign without dialable leads) | Load more leads or pause the campaign |
| 🟡 Aktiv ohne Testlauf (active without a test run, #224) | There is no test call with a conversation for an active guide. Test before calling continues, or pause the campaign ([rules per status](../../kampagnen/STATUS-REGELN.md)) |
| 🟡 Kampagnentext, Aktionstext oder Rückruf-Text ohne Testlauf (campaign, promotion or callback text without a test run; #224, in n8n since 2026-12-22) | The text was changed or is new, and there has been no test call with this version yet (for the callback text: no test callback). Test it; the campaign may keep running meanwhile ([rules per status](../../kampagnen/STATUS-REGELN.md), section 6) |
| Leitfaden fehlt (guide missing) | Check the guide; also comes as an alert |
| Kampagne ungültig (campaign invalid) | Correct the detail; also comes as an alert |
| “Testbetrieb: gewählt werden nur Test-Leads. Grund: …” (test mode: only test leads are dialed, with the reason) | not an error as long as test mode is intended |

The 7 days and the levels are a proposal and **not decided** ([`n8n/workflows/CHRONIK.md`](../../../n8n/workflows/CHRONIK.md), “Offen (Denis)”). Details: [`kampagnen-betrieb.md`](../../runbooks/kampagnen-betrieb.md), 1.5.

The daily report does not report a daily limit that has been reached or the scraping limit (#217, #233). When a cost cap is reached, the alert reports it (#223, in n8n since 2026-12-22).

## Emergency stop

**If in doubt: stop first, then write it down.** Note the time.

| Situation | Where | What | Stops | Does not stop |
| --- | --- | --- | --- | --- |
| **Unclear or urgent** | Voice Control → “Controls” → Dialing → **“Turn off”**. If the switch is locked or saving fails (the write token has been set since 2026-12-14, but according to the runbook switching has not been checked yet): Airtable → `Config` → row `dial_enabled` → `Wert` = `false` | kill switch | all new calls of all campaigns, after 2 minutes at the latest | calls in progress, callbacks from customers, follow-up mails, discounts in calls in progress |
| A campaign is wrong | Voice Control → “Pause”, or interface → status `Pausiert` | pause the campaign | new calls of this campaign from the next run | everything from the row above |
| Wrong discount | Interface → Aktionen → `Aktiv` off | promotion off | the discount from the next offer | offers already created or sent |
| Wrong invoices are about to go out | Airtable → `Config` → `payment_enabled` → `false` | payments off | new invoices | invoices already sent |
| A call must end immediately | LiveKit dashboard → project → Rooms → end room `call-…` | – | this call | – |
| Airtable cannot be reached | n8n → deactivate the dispatcher | – | the dispatcher completely | – |

Sources: [`kampagnen-betrieb.md`](../../runbooks/kampagnen-betrieb.md), 4.1; [`kill-switch.md`](../../runbooks/kill-switch.md); [`incident.md`](../../runbooks/incident.md), section 1.

**Afterwards:**

1. Assess the situation and note only IDs, no content of conversations or contact details ([`incident.md`](../../runbooks/incident.md), section 2).
2. Inform Denis. If you suspect a data breach, immediately ([`SECURITY.md`](../../../SECURITY.md)).
3. Open an issue.
4. **Turn on again** after the cause is fixed and “bestätige” from Denis: in Airtable or in Voice Control with “Turn on” (since #510). After an automatic stop, first reset `Beschreibung` in `Config`; Voice Control takes the turning on back if dialing is turned off at the same time: [`kill-switch.md`](../../runbooks/kill-switch.md), “Wieder freigeben”.

Whether Adel or Claude may stop in an emergency without asking is **not settled** ([`kampagnen-betrieb.md`](../../runbooks/kampagnen-betrieb.md), section 5, question 1).
