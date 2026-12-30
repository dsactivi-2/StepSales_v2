# 01 Campaigns

- **Status:** 2026-12-25, `main` `73c453f`. Checked again on that day: status, test, start, pause, guide and promotion (steps 3 to 7). The rest dates from 2026-12-10. What has been possible in Voice Control since the deploy of 2026-12-29 was checked against the source code.
- **Sources:** [`kampagnen-verwaltung.md`](../../runbooks/kampagnen-verwaltung.md) (where to click), [`kampagnen-betrieb.md`](../../runbooks/kampagnen-betrieb.md) (what happens afterwards), [`airtable/schema.md`](../../../airtable/schema.md) (section “Kampagnen”), [`dispatcher.ts`](../../../n8n/workflows/src/dispatcher.ts) (checks when dialing). Technical background: [06 Kampagnen](../../technik/06-kampagnen.md).

> **Important:** The dispatcher with the campaign rules has been active in n8n since 2026-12-23. **Still, nobody is called as long as dialing is off** (`Config.dial_enabled` = `false`, read on 2026-12-24); the agents are also still running in web test. Steps 3 to 7 therefore only affect calls once dialing is turned on. Their rules were checked on 2026-12-25 against the source code that runs in n8n; they have not been tried with a real call (#180).

You work in the Airtable interface **“Kampagnen-Verwaltung”** (campaign management) of the StepSales base. It has five pages: Kampagnen (campaigns), Leitfäden (guides), Lead-Regeln (lead rules), Aktionen (promotions), Leads ([`kampagnen-verwaltung.md`](../../runbooks/kampagnen-verwaltung.md), “Seiten”). The interface does not block wrong entries. The field `Prüfhinweis` shows what is missing for campaigns, promotions and lead rules (since 2026-12-24); empty = everything is fine.

Since 2026-12-29 the texts of a guide can also be changed in Voice Control: page “Texts” ([02](02-voice-control.md)). For approved guides, please still follow step 6. Since 2026-12-30 campaigns can also be created (always as a draft) and edited there: page “Campaigns”, “New campaign” (#831). Legal basis, test, start and finish stay in the Airtable interface.

## Overview: life of a campaign

```
Entwurf ──► Test ──► Aktiv ◄──► Pausiert
                        │
                        └──► Beendet
```

| Status | What happens |
| --- | --- |
| `Entwurf` (draft) | nothing. No workflow reads the campaign |
| `Test` | only leads with the checkbox `Testdaten` are dialed |
| `Aktiv` (active) | the leads of the campaign are dialed if all conditions are met (step 4) |
| `Pausiert` (paused), `Beendet` (finished) | no new calls. For the system both are the same; the difference is only information for people |

A status **never changes by itself**, not even after the end date. Source: [`kampagnen-betrieb.md`](../../runbooks/kampagnen-betrieb.md), section 1.2.

## 1. Prepare a campaign

Collect all details before you create the campaign. There is a checklist for this, [`docs/kampagnen/AUFNAHME.md`](../../kampagnen/AUFNAHME.md), with twelve groups of questions. It is easier with the skill **“stepsales-neue-kampagne”** in Claude: it asks for everything and creates a file with the answers and the open points ([`docs/kampagnen/README.md`](../../kampagnen/README.md)).

- The skill does not create anything in Airtable. You upload the file in Voice Control: page “Campaigns”, card “Create a campaign from a file” (#245, since 2026-12-25): “Check”, look at the preview, “Create draft”. Only one person may import at a time. Afterwards a person enters the legal basis in Airtable. Creating it by hand still works, as described below.
- Prices, discounts, the legal basis and the wording of the guide come only from Denis. If something is missing, the campaign stays on `Entwurf`.

## 2. Create a campaign

1. Interface “Kampagnen-Verwaltung” → page **Kampagnen**.
2. In the column **“Entwurf”**, click **“+”**.
3. Fill in:

| Field | Required | What to enter |
| --- | --- | --- |
| Kampagne (campaign) | yes | name, at most 120 characters |
| Kampagnen-ID (campaign ID) | yes | only capital letters, digits and `_`, 3 to 40 characters, e.g. `K3_FRUEHJAHR`. Never changed again |
| Produkt (product) | yes | what is being sold, two sentences, at most 600 characters, **without prices** |
| Ziel (goal) | recommended | one sentence, at most 600 characters |
| Start | yes | first day on which calls may be made |
| Ende (end) | no | last day; empty = open. Not before the start |
| Rechtsgrundlage (legal basis) | yes | selection; without it nobody is ever dialed. A new value needs a decision by Denis |
| Priorität (priority) | recommended | 1 = first. Decides which campaign gets a lead that fits several |
| Anteil Leitungen % (share of lines) | no | 0 to 100. Empty = no limit of its own, `0` = no line |
| Tageslimit Anrufe (daily call limit) | no | maximum number of call attempts per day. Empty = no limit, `0` = no call |
| Inbound-Bezug, Inbound-Hinweise (context and notes for inbound calls) | no | what the agent refers to when the customer calls back |
| Verantwortlich, Notiz (responsible, note) | no | free text |

4. Then create one record each on the pages **Leitfäden** and **Lead-Regeln** and link it to the campaign (steps 6 and 8).

**Result:** The card is in the column “Entwurf”, the field `Läuft gerade` (currently running) shows “nein” (no). Nothing happens.

**Caution:** A lead rule with `Aktiv` and `Scraping aktiv` is used when job ads are fetched even for a campaign in `Entwurf`. When you create it, leave `Scraping aktiv` off until you want ads to be fetched ([`kampagnen-betrieb.md`](../../runbooks/kampagnen-betrieb.md), 3.1).

## 3. Test a campaign

The test needs real technology and therefore approvals. Who may do what: [`kampagnen-betrieb.md`](../../runbooks/kampagnen-betrieb.md), section 3.

1. Drag the card to the column **“Test”**.
2. Set the campaign's guide to `Status` = `Test` or `Aktiv`.
3. Prepare a test lead: `Testdaten` = on, `Kampagne` linked, `Wählbar` (dialable) = on, internal test number.
4. `Config.test_mode` stays `true`. Then only test leads are called.
5. Technology (dispatcher in n8n, agent with telephone) and turning on dialing only after “bestätige” from Denis. Then turn dialing off again.

**Result:** The table `Anrufe` (calls) has a new row with this campaign and the version of the guide under `Prompt-Version`. Voice Control shows the campaign as “Running as test”.

The web test in the browser does **not** use the guide from Airtable but a draft in the code ([`deploy.md`](../../runbooks/deploy.md), “Deploy mit Kampagnen”).

## 4. Start a campaign

**Needs “bestätige” from Denis:** after that, real calls go out.

Check first ([`kampagnen-betrieb.md`](../../runbooks/kampagnen-betrieb.md), 3.3):

- [ ] Tests from step 3 have been run and entered in [`docs/testing/CHANGELOG.md`](../../testing/CHANGELOG.md).
- [ ] At least one guide of the campaign has `Status` = `Aktiv` (a guide in `Test` does not count for real leads).
- [ ] `Start` reached, `Rechtsgrundlage`, `Produkt`, `Kampagnen-ID` set.
- [ ] The leads have the campaign. This is done by the n8n run “Leads aus Firmen” (leads from companies); it is started by hand and needs its own “bestätige”.
- [ ] Kill switch, test mode and calling hours are deliberately open ([`kill-switch.md`](../../runbooks/kill-switch.md)).

Then drag the card to the column **“Aktiv”**.

**Result:** After the next dispatcher run within calling hours, `Anrufe` has new rows with this campaign. Voice Control (page Campaigns) shows “Running”.

**No calls?** Check in this order: status, start and end, legal basis, valid active guide, daily limit and share of lines not reached, leads with campaign and `Wählbar` = on, kill switch. A guide with an invalid field is **skipped silently**; since 2026-12-14 the daily report shows a running campaign without a valid active guide as “Leitfaden fehlt” (guide missing) ([03](03-alerts-und-tagesbericht.md)). See [05 Problems](05-fehlerfaelle.md).

## 5. Pause, resume, finish

| What | Where | Effect |
| --- | --- | --- |
| Pause | Interface: drag the card to “Pausiert”. Or Voice Control, card “Controls”, button **“Pause”** (chapter [02](02-voice-control.md)) | no new calls for this campaign from the next dispatcher run |
| Resume | drag the card to “Aktiv”, or button **“Resume”** | same as starting; needs “bestätige” |
| Finish | drag the card to “Beendet”, or set `Ende` | same as pausing |

What **keeps running** when you pause or finish ([`kampagnen-betrieb.md`](../../runbooks/kampagnen-betrieb.md), 1.3):

- calls in progress;
- follow-up mails for offers already sent;
- discounts from the campaign's promotions, also when customers call back.

With `Pausiert` and `Beendet`, TheirStack does not fetch ads for the campaign's lead rules (#217, in n8n since 2026-12-24; fetching itself is still off).

Agreed callbacks and second appointments of the campaign are **not** dialed during the pause. If “Ergebnisabgleich” (outcome check) is turned on, it sets a second appointment to `rescheduled` 45 minutes after it was due to begin and blocks the lead (`Wählbar` = off, error note). Today it is off, so a missed appointment simply stays as it is (#180). So look at open callbacks and second appointments before you pause; after resuming, check the blocked leads ([04](04-leads-rueckrufe-dnc.md)).

When you **finish** a campaign, also do this by hand, because no workflow does it:

1. Set `Status` to `Beendet`, even if `Ende` has already passed.
2. Promotions of the campaign: `Aktiv` off.
3. Lead rules of the campaign: `Scraping aktiv` off.
4. Settle open callbacks and second appointments.

What should happen to the leads, offers and follow-ups of a finished campaign is **not decided** ([`kampagnen-betrieb.md`](../../runbooks/kampagnen-betrieb.md), section 5, questions 2 to 6).

## 6. Maintain a guide

**Denis** decides on and approves the wording. A change to the guide counts as a change to the prompt: test it according to [`docs/testing/CHANGE-RULES.md`](../../testing/CHANGE-RULES.md) and add an entry in [`docs/testing/CHANGELOG.md`](../../testing/CHANGELOG.md).

**Create a new guide:** page **Leitfäden** → “+”.

| Field | Rule; otherwise the guide is skipped silently |
| --- | --- |
| Leitfaden (name) | required, at most 120 characters |
| Kampagne | exactly one |
| Einsatz (use) | `standard` applies if no other one fits. Without a guide for `standard`, leads whose use has no guide of its own are not dialed |
| Ziel, Einstieg, Positionierung (goal, opening, positioning) | required, at most 600 characters each |
| Fragen, Verboten (questions, forbidden) | one entry per line, at most 8 lines, at most 300 characters per line |
| Einwände (objections) | like questions; every line `objection => answer` |
| Rabatt-Modus (discount mode) | empty or `nie_als_einstieg` = standard. `aktion_darf_genannt_werden` = the agent may mention a currently valid promotion already in the opening (#229). Agent and workflows have known the second value since 2026-12-22 |
| Version | required, only letters, digits, `.`, `_`, `-`, e.g. `2026-12-10.1` |
| Status | `Entwurf`, `Test`, `Aktiv`, `Archiv`. Only `Aktiv` goes to real customers |
| Freigegeben am, Freigegeben von (approved on, approved by) | after approval by Denis; `Freigegeben am` is enough as proof |

Sources: `dispatcher.ts`, `guideOk` and `pickGuide`; details in [06 Kampagnen](../../technik/06-kampagnen.md), section 3.

**Changing a guide: never overwrite the active one.** Every change to an active guide goes to real customers without a test. This is the right way ([`kampagnen-betrieb.md`](../../runbooks/kampagnen-betrieb.md), 3.8):

1. Create a new record: same campaign, same use, **higher version**, status `Test`.
2. Test as in step 3. Test leads get the new version, real leads still get the old one.
3. After approval by Denis: set the new guide to `Aktiv` and fill in the approval fields, set the old one to `Archiv`.

**Be careful with the page “Texts” in Voice Control:** it overwrites the selected guide immediately, even an active one, and does not raise the version. So only change a guide in `Entwurf` or `Test` there. Use, status and version are shown there next to the selected text.

**Result:** In `Anrufe`, `Prompt-Version` shows the new version for new calls (before the “+”; after it comes the ID of the campaign texts, #224). If it still shows the old one, the new guide is invalid (check the table above) or its version is not higher: if there are several valid guides, the highest version wins.

A call in progress always keeps the guide it started with.

## 7. Maintain a promotion (discount)

> **How much discount is allowed is stored only in Airtable.** For each channel the smaller value of `Prozent` here and `Max Rabatt %` of the channel applies; if one is missing, there is no discount (#460). The percentage and the period come from Denis.

**Create:** page **Aktionen** (calendar) → click a day or “+”.

| Field | What to enter |
| --- | --- |
| Aktion (promotion) | name, e.g. “Weihnachtsaktion” (Christmas promotion) |
| Kampagne | exactly one |
| Aktiv | on |
| Prozent (percent) | whole number, `10` = 10%. Empty = no discount. If the value is above `Max Rabatt %` of the channel, the channel's value applies |
| Art (type) | `verhandlungsrabatt_bis` or `fester_aktionsrabatt`. Both work the same today: `Prozent` is the upper limit, the agent does not deduct anything on her own (#460) |
| Gültig von, Gültig bis (valid from, valid until) | period; the end must not be before the start. An offer is valid until “Gültig bis” at the latest |
| Gilt für (applies to) | `kampagne`, `portal`, `kanal_art` or `kanal`; plus the matching field (`Portal`, `Kanal-Art`, `Kanäle`). If several fit, only the most specific one counts: channel before channel type before portal before campaign. Do not choose `angebot`, it has no effect (#460) |
| Info für die Agentin (information for the agent) | what the agent may say, **without prices**, at most 600 characters. Only reaches her with `kampagne` and `portal` |
| Priorität | 1 = first, if there are several promotions at the same level |

Sources: [`airtable/schema.md`](../../../airtable/schema.md), table `Aktionen`; [`kampagnen-betrieb.md`](../../runbooks/kampagnen-betrieb.md), 3.7.

**Result:** From the next call on, the agent may give leads of this campaign a discount up to this amount. Voice Control (page Campaigns) shows the promotion with “valid today”.

**End it:** `Aktiv` off. Takes effect from the next offer, also in calls in progress. Offers already sent stay as they are.

## 8. Set lead rules and the scraping limit

A lead rule decides which companies come into the campaign and how job ads are searched for. Page **Lead-Regeln** → “+” or open an existing rule.

| Field | Meaning | Does it work today? |
| --- | --- | --- |
| Regel, Kampagne (rule, campaign) | name, exactly one campaign | – |
| Aktiv | only active rules count | yes (TheirStack fetch) |
| Lieferant (supplier) | `theirstack` or `apify`; empty = `apify`. The TheirStack fetch only takes rules with `theirstack` | yes (TheirStack fetch) |
| Quellen (sources) | `indeed`, `stepstone`, `stellenanzeigen` | yes (TheirStack fetch) |
| Suchbegriffe (search terms) | one term per line | yes (TheirStack fetch) |
| Anzeige Alter von / bis Tage (age of the ad from / to, in days) | age of the ad. If you set “von” (from), also set “bis” (to) (#216) | yes, when new leads are assigned to the campaign (run “Leads aus Firmen”, by hand) |
| Firmengröße von / bis, Max Anzeigen je Firma, Zusätzliche Ausschlüsse (company size from / to, max ads per company, additional exclusions) | filters for companies | yes, like the row above |
| **Scraping aktiv** | off = nothing is fetched for this rule | yes |
| **Limit Anzeigen je Lauf** (ad limit per run) | upper limit per fetch | yes (TheirStack fetch) |
| Kostendeckel USD je Lauf / je Monat (cost cap in USD per run / per month) | cost cap | yes (TheirStack fetch, in n8n since 2026-12-24, #217). The alert reports when a limit is reached (#223) |
| Zeitplan (schedule) | `manuell`, `taeglich`, `woechentlich` | **no**: today ads are only fetched by hand |

Sources: [`airtable/schema.md`](../../../airtable/schema.md), table `Lead-Regeln`; [`theirstack-core.js`](../../../n8n/workflows/src/lib/theirstack-core.js) reads `Aktiv`, `Scraping aktiv`, `Lieferant`, `Limit Anzeigen je Lauf`, `Kostendeckel USD je Lauf`, `Kostendeckel USD je Monat`, `Suchbegriffe`, `Quellen` and the schedule; a limit that has been reached is reported by [`alert.ts`](../../../n8n/workflows/src/alert.ts) (#223); [`n8n/workflows/CHRONIK.md`](../../../n8n/workflows/CHRONIK.md), “Töpfe und Budget für den TheirStack-Abruf”; assignment: in the same file “Kampagne am Lead”, addendum 15:37 (in n8n since 2026-12-10, only for campaigns with status `Aktiv` or `Test`). What stays the same for all campaigns (block list, DNC, hard exclusions): `schema.md`, introduction to `Lead-Regeln`.

**“Scraping aktiv” does not start anything.** The TheirStack fetch only runs by hand in n8n, first in the mode “nur zählen” (count only), and costs credits. Start it only after “bestätige”. You can also turn scraping on and off in Voice Control (chapter [02](02-voice-control.md)).

Accepting new proposals for search terms: [`suchbegriffe-vorschlaege.md`](../../runbooks/suchbegriffe-vorschlaege.md) (workflow created in n8n on 2026-12-10, inactive; as of 2026-12-14).

## Emergency

A wrong guide or a wrong discount is live: [03 Alerts and daily report](03-alerts-und-tagesbericht.md), “Emergency stop”, and [`kampagnen-betrieb.md`](../../runbooks/kampagnen-betrieb.md), section 4.
