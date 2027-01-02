# Vertrag: Zahlung über Stripe (#20)

Workflow „StepSales – Zahlung“, Quelle [`n8n/workflows/src/zahlung.ts`](../../n8n/workflows/src/zahlung.ts). Entscheidungen: [ADR-0006](../adr/0006-zahlungsstatus-nur-per-stripe-webhook.md), [ADR-0017](../adr/0017-marke-stepsales-vertragspartner-step2job.md), [ADR-0018](../adr/0018-rechnung-zahlung-und-onboarding.md), [ADR-0024](../adr/0024-rechnungsversand-durch-stripe.md) (Versand durch Stripe), [ADR-0025](../adr/0025-rechnungsanschrift-im-gespraech.md) (Rechnungsanschrift).

Dieser Vertrag beschreibt den Quelltext auf `main`. Ob der Workflow (`w3giwJuK4l2xNV4D`) in n8n aktiv ist und welche Version dort läuft, steht im [Live-Status (#806)](https://github.com/dsactivi-2/StepSales_v2/issues/806); den Vergleich mit dem Quelltext führt die Tabelle „Stand in n8n“ in [`n8n/workflows/README.md`](../../n8n/workflows/README.md).

In n8n seit 2027-01-02, Version `0729b8f3`, gleich mit `main` `cf3f8969` bis auf Hinweise (`notes`): neu sind die Einträge zu abgelehnten Stripe-Meldungen (#1073). Schon seit 2026-12-29 dort: Versand durch Stripe, Sperren und Rechnungsanschrift (#144) sowie #887, #888 und #889 sind übernommen, „Agent-Tools“ ist als Aufrufer zugelassen. Enthalten ist auch die letzte Änderung an „Invoice: prepare“ (nur das neueste Angebot, `offer_superseded`). Test-Ablauf: [Runbook](../runbooks/stripe-test.md).

## Ein Baustein für beide Wünsche

Eine Stripe-Rechnung mit `collection_method=send_invoice` und `days_until_due` hat ein Zahlungsziel **und** eine Online-Bezahlseite (`hosted_invoice_url`), auf der der Kunde sofort mit den freigeschalteten Methoden zahlt (Stripe-Doku „Hosted invoice page“, „Send email“, gelesen 2026-12-02). Überweisung ohne Stripe bucht Denis in Stripe als „paid out of band“; auch das löst `invoice.paid` aus.

Nicht belegt: ob die Bezahlseite Bankdaten für Überweisung zeigt. Beim Test prüfen.

Zahlungsarten (Entscheidung des Owners 2026-12-05, #138): Karte und Banküberweisung; SEPA-Lastschrift bleibt im Stripe-Konto deaktiviert. Banküberweisung ist erst nach der Identitätsprüfung des Kontoinhabers in Stripe aktiv. Stripe schickt dem Kunden nach erfolgreicher Zahlung einen Zahlungsbeleg (Einstellung „Erfolgreiche Zahlungen“).

## A) Rechnung erzeugen (Sub-Workflow „Create invoice“)

Eingabe: `{"angebot_id": "<Angebot-ID>", "email": "<E-Mail für die Rechnung>", "lead_id": "<Lead-ID, optional>"}`. Mit `lead_id` muss das Angebot zu diesem Lead gehören (so ruft `send_payment_link` auf).

| Prüfung | Fehlercode |
| --- | --- |
| `Config.payment_enabled` ≠ `true` | `payment_not_enabled` |
| Angebot fehlt / Lead fehlt | `offer_not_found` / `lead_not_found` |
| `lead_id` übergeben und Angebot gehört zu einem anderen Lead | `offer_lead_mismatch` |
| Lead hat `DNC` oder Status `dnc` (ADR-0024); Eintrag im Fehler-Log (`warn`) | `lead_dnc` |
| `Config.test_mode` ≠ `false` und weder Lead noch Angebot sind `Testdaten` (ADR-0024); Eintrag im Fehler-Log (`warn`) | `test_mode` |
| E-Mail ungültig | `invalid_email` |
| Angebot schon bezahlt: Angebot `paid` (auch wenn die Zahlung noch `pending` ist, siehe Teil B „Reihenfolge“) oder Zahlung `paid` | `already_paid` |
| Für denselben Lead gibt es ein später verschicktes Angebot, gleich welcher Status (Entscheidung Denis, 2026-12-26). Gilt auch, wenn zum älteren schon eine offene Rechnung besteht; diese bleibt in Stripe offen. Die Meldung nennt das neuere Angebot und fordert auf, den Kunden zu fragen; will er das ältere, wird es mit `send_followup` erneut verschickt und ist dann das neueste | `offer_superseded` |
| Angebot nicht `sent`, `accepted`, `payment_pending`. Bei `draft` nennt die Meldung den fehlenden Schritt (erst mit `send_followup` verschicken), sonst den Status (#640) | `offer_not_open` |
| `Gültig bis` vorbei | `offer_expired` |
| `Endpreis` oder der Preis einer Position fehlt | `price_missing` |
| `Endpreis` liegt über der Summe der Positionen | `price_mismatch` |
| `Config.stripe_tax_rate_id` fehlt | `tax_rate_missing` |
| `Rechnung Straße`, `Rechnung PLZ` (fünf Ziffern) oder `Rechnung Ort` am Lead fehlt (ADR-0025) | `billing_address_missing` |
| In Stripe gibt es zum Angebot schon eine offene Rechnung mit anderer E-Mail oder Anschrift (#889); Eintrag im Fehler-Log (`error`) | `invoice_recipient_differs` |
| In Stripe gibt es zum Angebot eine uneinbringliche oder mehrere Rechnungen, oder die Rechnungsliste ist nicht vollständig lesbar (#889); Eintrag im Fehler-Log (`error`) | `invoice_needs_review` |

Die Sperren `lead_dnc` und `test_mode` kommen vor allen anderen fachlichen Prüfungen und vor jedem Stripe-Aufruf. Offene oder bezahlte Zahlungen zählen nur, wenn sie mit genau diesem Angebot verknüpft sind (exakte Suche über `ARRAYJOIN({Angebot}, ',')`, #522; vorher passte „…:2“ auch auf „…:20“). Gibt es schon eine offene Zahlung mit Link, kommt dieser zurück (`existing: true`), keine zweite Rechnung und kein zweiter Versand. Die Antwort trägt dann `sent`: `true` nur, wenn es in `Follow-ups` den Eintrag `<Zahlungs-Ref>:payment_link` mit `Status=sent` gibt („Invoice: find follow-up“); sonst `false`.

Stripe-Aufrufe (HTTP, Credential „StepSales Stripe Test“, Idempotency-Key je Schritt aus der Angebot-ID, siehe „Wiederholung nach einem Abbruch“): vorhandene Rechnung suchen → Kunde → **Modus-Prüfung** („Stripe: check mode“, #522: `livemode` des Kunden muss zu `Testdaten` passen, sonst Abbruch vor der Rechnung) → Kunde (`name` = `Rechnungsempfänger`, sonst `Firma`; `address[line1]`, `address[postal_code]`, `address[city]`, `address[country]=DE`; Sprache `de`) → Rechnung (`send_invoice`, `days_until_due` = `Config.zahlungsziel_tage` (14, 1–60), EUR, `default_tax_rates[]`, Fußzeile `Config.rechnung_fusszeile` oder „StepSales, eine Marke der Step2Job GmbH“, PDF im Format A4 (`rendering[pdf][page_size]=a4`, #134), Vermerk (`description`) „StepSales, eine Marke der Step2Job GmbH · Angebot <Angebot-ID>“, Metadaten `stepsales=1`, `angebot_id`, `lead_id`) → Position (Endpreis netto in Cent) → Finalisieren. Rechnung muss `open` sein und einen Link haben; Stripe-Modus muss zu `Testdaten` passen (live nur für echte Leads, Test nur für Testdaten), sonst Abbruch.

Danach: Stand der Zahlung frisch lesen („Invoice: recheck payment“). Gibt es zur Rechnung schon eine Zeile, schreibt der Lauf keinen Status mehr, weder an Zahlung noch an Angebot noch an Lead (#543): Ab da ändert nur der Webhook den Status, auch wenn er genau während eines zweiten Laufs bucht. Sonst `Zahlungen` per Upsert über `Zahlungs-Ref` (#522; zwei parallele Läufe mit gleichen Angaben bekommen von Stripe dieselbe Rechnung und schreiben dieselbe Zeile) (`Zahlungs-Ref` = Stripe-Rechnungs-ID, `Betrag erwartet` = Brutto laut Stripe, `pending`, `Zahlungslink`), Angebot → `payment_pending`, Lead → `payment_pending` (nicht bei `paid`, `onboarding_pending`, `fulfilled`, `dnc`, `closed_lost`, `no_fit`).

Antwort nach dem Versand: `{"ok": true, "data": {"payment_ref", "invoice_number", "link", "amount", "due_date", "existing": false, "sent": true, "sent_to"}}`. Bei `existing: true` fehlt `sent_to`, und `sent` sagt, ob der Versand belegt ist.

### Wiederholung nach einem Abbruch (#889)

Bricht ein Lauf ab, bevor die Zahlung in Airtable steht, kennt nur Stripe den Zwischenstand. Vor dem Anlegen liest „Stripe: find invoices“ deshalb alle Rechnungen seit dem Anlegen des Angebots und sucht `metadata[zahlungs_ref]` dieses Angebots. Genommen wird die Liste, nicht die Suche: Neue Daten erscheinen in der Suche verzögert ([Stripe-Doku](https://docs.stripe.com/search), gelesen 2026-12-29).

| In Stripe gefunden | Folge |
| --- | --- |
| nichts oder nur stornierte (`void`) | neue Rechnung |
| Entwurf | wird weitergeführt: Kunde und Rechnung mit den aktuellen Angaben aktualisieren, nur fehlende Positionen anlegen, finalisieren. Bis zum Finalisieren übernimmt die Rechnung E-Mail und Anschrift vom Kunden ([Stripe-Doku](https://docs.stripe.com/api/invoices/object), gelesen 2026-12-29) |
| offen, gleiche E-Mail und Anschrift | wird übernommen: Zahlung in Airtable schreiben, verschicken |
| offen, andere E-Mail oder Anschrift | `invoice_recipient_differs`. Nach dem Finalisieren sind diese Angaben fest; storniert wird nur von Hand in Stripe, danach klappt ein neuer Aufruf |
| bezahlt | `already_paid` und Eintrag im Fehler-Log |
| uneinbringlich, mehrere, Liste unvollständig (mehr als 20 Seiten zu 100) | `invoice_needs_review` |

Stripe lehnt einen Idempotency-Key ab, wenn sich der Inhalt geändert hat, und merkt ihn sich mindestens 24 Stunden ([Stripe-Doku](https://docs.stripe.com/api/idempotent_requests), gelesen 2026-12-29). Der Schlüssel des Kunden enthält deshalb eine Prüfsumme des Inhalts. Der Schlüssel der Rechnung hängt nur am Angebot: Zwei gleichzeitige Läufe mit verschiedenen Angaben bekommen einen Fehler statt zweier Rechnungen.

Bricht „Zahlung“ mit einem Fehler ab (zum Beispiel lehnt Stripe ab), antwortet `send_payment_link` mit `ok:false`, Code `payment_failed`, und schreibt „Rechnung fehlgeschlagen · <Angebot-ID> · Lauf <Lauf-ID>“ ins Fehler-Log (`error`). Der Lauf von „Agent-Tools“ gilt nicht als Fehler.

**Eine fehlgeschlagene Rechnung stoppt die Anrufe nicht, sie wird stark gemeldet** (Entscheidung Denis, 2026-12-29, #895). Error-Workflow von „Zahlung“ ist dafür seit 2026-12-30 „Fehler-Meldung“ (`n8n/workflows/src/fehler-meldung.ts`): ein Eintrag „Zahlung abgebrochen · Lauf <Ausführungs-ID>“ im Fehler-Log, Stufe `critical`, mit Node und Ausführungs-ID. Der Quelltext aus #1073 übernimmt weder die Ausführungs-URL noch Fehlertext aus dem Ereignis. „Alert“ schickt ihn innerhalb von 10 Minuten per Mail und Telegram; Voice Control zeigt ihn auf jeder Seite und erinnert, bis `Erledigt` gesetzt ist. Der Workflow greift nicht auf `Config` zu und kann `dial_enabled` nicht ändern. Scheitert schon der Trigger, fehlt die Ausführungs-ID ([n8n-Doku](https://docs.n8n.io/integrations/builtin/core-nodes/n8n-nodes-base.errortrigger/), gelesen 2026-12-29); dann steht der Berliner Zeitpunkt mit Millisekunden im Kurztext. „Nach Zahlung“ und „Angaben-Formular“ melden im Quelltext ebenso je Lauf (#1073, [ADR-0050](../adr/0050-fehler-meldung-statt-fehler-stopp.md)); nach n8n erst nach der geänderten „Alert“ aus #1090 ([Reihenfolge](../../n8n/workflows/README.md#stand-in-n8n)). Je Abbruch können zwei weitere Zeilen entstehen: „Rechnung fehlgeschlagen“ aus „Agent-Tools“ und „Workflow abgestürzt“ vom Wächter (einmal je Tag).

**In n8n seit 2026-12-30.** Der Alarmweg (Eintrag, Mail, Telegram) ist mit einem Wegwerf-Workflow geprüft; ein Abbruch in „Zahlung“ selbst wurde nicht ausgelöst. Bei der damaligen Prüfung stand der Link zum Lauf in Mail und Telegram über dem Text. Die geänderte Meldung mit Lauf-ID ist noch nicht im Betrieb geprüft. Protokoll und Rückweg: [CHRONIK der Workflows](../../n8n/workflows/CHRONIK.md).

### Versand durch Stripe (ADR-0024, #144)

1. Die beiden Sperren `lead_dnc` und `test_mode` (Tabelle oben) greifen **vor** dem Anlegen der Rechnung.
2. Reihenfolge nach dem Finalisieren: erst `Zahlungen`, Angebot und Lead in Airtable schreiben, dann `POST /v1/invoices/{id}/send` (eigener Idempotency-Key je Angebot, Endung `-send`). So findet der Webhook die Zahlung auch dann, wenn der Versand scheitert. Stripe schickt die Rechnung mit PDF und Bezahllink an die E-Mail des Stripe-Kunden.
3. Danach ein Eintrag in `Follow-ups` (Upsert über `FU-ID` = `<Zahlungs-Ref>:payment_link`, also je Stripe-Rechnung eindeutig): `Stufe=payment_link`, `Status=sent`, `Empfänger` = E-Mail der Rechnung, `Gesendet am`, Lead, Angebot. „Nach Zahlung“ liest die Adresse von dort. Als gesendet gilt nur HTTP 200 mit der ID dieser Rechnung. Sonst: `Status=failed` mit `Fehler`, Eintrag im Fehler-Log (`error`, „Rechnungsversand fehlgeschlagen · <Rechnungs-ID>“, den liest der Alert) und Antwort `ok:false`, Code `invoice_send_failed`. Die Rechnung bleibt offen und wird nicht doppelt angelegt (`existing: true` beim nächsten Aufruf); verschickt wird sie dann von Hand in Stripe.
4. Bei `existing: true` wird nicht erneut versendet. Ist der Versand nicht belegt (`sent: false`, zum Beispiel nach einem gescheiterten Versand), meldet `send_payment_link` `invoice_send_failed` und nicht „verschickt“.
5. Absender: Standard von Stripe, Anzeigename „Step2Job GmbH“, Antworten an `info@stepsales.net`.

Die Vorlage `payment_link_v1` wird nicht mehr verschickt (Wortlaut und Deaktivierung: #180, Abschnitt 2). Im Testmodus verschickt Stripe keine Rechnungsmail, auch nicht an Adressen aus dem Stripe-Team (zweimal geprüft am 2026-12-07, #145). Der Mailtest folgt im Live-Modus (#180).

## B) Webhook `POST /webhook/stepsales-stripe`

| Schritt | Regel |
| --- | --- |
| Echtheit 1: Signatur (#232) | Header `Stripe-Signature`: genau ein `t`, mindestens ein `v1`; andere Einträge (`v0`, `secret`, `destination`, `payload`) zählen nicht. Erwartet wird HMAC-SHA256(Signing Secret, `t` + `.` + Rohtext) als Hex. Ein passendes `v1` genügt, weil Stripe beim Wechsel des Secrets je Secret eine Signatur schickt. Vergleich in fester Laufzeit. `t` darf höchstens 300 Sekunden von der Uhr abweichen, in beide Richtungen ([Stripe-Doku](https://docs.stripe.com/webhooks?verify=verify-manually#verify-manually), gelesen 2026-12-22). Ohne gültige Signatur: 400, keine Anfrage an Stripe, keine Buchung |
| Echtheit 2: Abfrage | Aus dem signierten Rohtext wird nur `id` (`evt_…`) genommen; das Event wird mit dem eigenen API-Schlüssel bei Stripe abgefragt (`GET /v1/events/{id}`) und nur dessen Inhalt verwendet. Unbekannte ID oder Abweichung → 400 |
| Ereignis | nur `invoice.paid`; alles andere 200 `ignored` |
| Zuordnung | genau eine Zahlung mit `Zahlungs-Ref` = Rechnungs-ID, sonst Fehler-Log (error). Mehrere Zeilen derselben Rechnung mit gleichem Betrag und Angebot (alter Stand vor dem Upsert) gelten als eine; gebucht wird die erste (#522) |
| Idempotenz | gleiche `Stripe Event-ID` oder Zahlung schon `paid` → 200, nichts geschrieben |
| Modus | `livemode` muss zu `Testdaten` passen, sonst Fehler-Log (critical), nicht gebucht |
| Betrag | `amount_paid` = `Betrag erwartet` und Währung EUR → `paid`; sonst `amount_mismatch` + Fehler-Log |
| Folge | bei `paid`: Angebot und Lead → `paid`; `paid_out_of_band` → `Methode = bank_transfer` |
| Reihenfolge (#640) | Die Zahlung wird **zuletzt** geschrieben: Angebot → Lead → Zahlung, bei `amount_mismatch` Fehler-Log → Zahlung. An der Zahlung erkennt der Webhook eine Wiederholung. Scheitert ein Schritt davor, bleibt sie `pending`, Stripe bekommt keine 200 und stellt erneut zu; der nächste Lauf schreibt alles noch einmal mit denselben Werten. Im Zwischenstand können Angebot und Lead schon `paid` sein, die Zahlung noch nicht: „Nach Zahlung“ schickt dann noch keine Einladung, Dashboard und Tagesbericht zählen noch keinen Geldeingang, der tägliche Abgleich meldet „Zahlung ohne Webhook“ |

Codes der Antwort 400 (`{"ok": false, "error": "<Code>"}`):

| Code | Bedeutung |
| --- | --- |
| `signature_missing` | Header fehlt oder ist unvollständig, oder der Aufruf hat keinen Text |
| `signature_unavailable` | n8n konnte die Signatur nicht berechnen: Credential fehlt oder „Hmac Secret“ ist leer |
| `signature_invalid` | kein `v1` passt: falsches Secret (auch Test statt Live) oder veränderter Text |
| `signature_expired` | Signatur passt, ist aber mehr als 5 Minuten alt; oder die Uhr des Servers geht falsch |
| `event_id_invalid`, `event_not_found`, `event_invalid` | zweite Prüfung gescheitert |

Nach HTTP 400 verwendet der Workflow (#1073, in n8n seit 2027-01-02) für alle meldepflichtigen Ablehnungen derselben UTC-Stunde denselben Upsert-Schlüssel. Der Workflow schreibt „Stripe-Meldung abgelehnt“ mit dem Vertragscode ins Fehler-Log (Stufe `error`). `signature_missing` verbraucht keinen Stundeneintrag. Die Meldung enthält weder den signierten Text noch Header. Auch beim Rechnungsversand wird nur der HTTP-Status aus der Fehlerantwort übernommen.

Erst nach erfolgreichem Upsert merkt sich der Workflow den Stundenschlüssel. n8n persistiert Workflow Static Data bei erfolgreichem Lauf. Scheitern alle drei Schreibversuche, kann eine weitere Zustellung derselben Stunde erneut schreiben. Ohne weitere Zustellung gibt es keinen automatischen Nachholversuch. Überlappende Läufe oder ein Abbruch zwischen Upsert und dauerhafter Speicherung können mehrere Schreibversuche mit demselben Kurztext verursachen. Der Cache bietet keine atomare Sperre. Ob Airtable konkurrierende Upserts zuverlässig in einer Zeile zusammenführt, ist offline nicht belegt.

Secret: Credential „StepSales Stripe Webhook Test“ (Typ Crypto, Feld „Hmac Secret“), gelesen nur vom Node „Sign payload“ ([n8n-Doku](https://docs.n8n.io/integrations/builtin/core-nodes/n8n-nodes-base.crypto/)). Es gehört zum selben Stripe-Modus wie „StepSales Stripe Test“; beide werden zusammen auf live umgestellt. Lehnt n8n echte Meldungen ab, wiederholt Stripe die Zustellung (live bis zu drei Tage) mit neuer Signatur; der tägliche Abgleich (C) meldet die Zahlung als „Zahlung ohne Webhook“.

Nur dieser Weg setzt `paid` (ADR-0006). Antwort erst nach dem Schreiben, damit Stripe bei Fehlern erneut sendet.

## C) Täglicher Abgleich (Mo–Fr 08:30)

Liest die offenen Stripe-Rechnungen mit `metadata[stepsales]=1` und fragt jede Zahlung, die in Airtable auf `pending` steht, einzeln bei Stripe ab (`GET /v1/invoices/{Zahlungs-Ref}`, #887). Wann die Rechnung erstellt oder bezahlt wurde, spielt keine Rolle; nach dem Bezahldatum kann die Liste von Stripe nicht filtern ([Stripe-Doku](https://docs.stripe.com/api/invoices/list), gelesen 2026-12-29).

- offen und fällig → Fehler-Log `warn` „Rechnung überfällig“
- mehr als 20 Seiten zu 100 offenen Rechnungen im Stripe-Konto (#888; Rechnungen anderer Marken zählen mit) → Fehler-Log `warn` „Abgleich unvollständig“; die gelesenen werden trotzdem ausgewertet
- bei Stripe bezahlt, in Airtable noch `pending` → Fehler-Log `error` „Zahlung ohne Webhook“
- `pending`, aber Stripe liefert die Rechnung nicht (unbekannt, Fehler, keine Rechnungs-ID) → Fehler-Log `warn` „Zahlung nicht abgeglichen“

Bucht nie. Einträge per Upsert über `Kurztext`, also einmal je Rechnung.

## Config-Schlüssel

`payment_enabled` (Standard aus), `stripe_tax_rate_id` (Pflicht, `txr_…`; gehört zum Stripe-Modus: ein Testwert gilt nicht live, beim Umschalten (#180) mitwechseln, heute ein Testwert), `zahlungsziel_tage` (14), `rechnung_fusszeile`, `rechnung_position`, `timezone`.

## Offen

- Zahlungserinnerung an den Kunden: Stripe kann selbst erinnern (Einstellung im Stripe-Konto). Ob wir die nutzen oder eigene Mails, entscheidet #73 (Mahnstufen).
- Nach `paid` die Abfrageliste schicken: gebaut (#62), der Workflow „Nach Zahlung“ ist in n8n noch inaktiv.
- Eine fehlgeschlagene Rechnung nach dem Speichern der Zahlung wird nicht automatisch erneut verschickt.
- Pflichtangaben der Step2Job GmbH auf der Rechnung (Entscheidung des Owners 2026-12-04, #134, #70): Name und Anschrift kommen aus dem Stripe-Konto (Public business information). Die **Steuernummer** steht in der Fußzeile (`Config.rechnung_fusszeile`); eine USt-IdNr. wird nicht eingetragen (§ 14 Abs. 4 Nr. 2 UStG: Steuernummer oder USt-IdNr.).
- Rechnungsnummer: eigener Nummernkreis „SA“ im Stripe-Konto (Präfix `SA`, Zählung über das ganze Konto, Format `SA-0001`). n8n vergibt keine Nummern.
- Keine Bankverbindung der GmbH auf der Rechnung: der Kunde zahlt an Stripe. Eine Direktüberweisung müsste von Hand als „paid out of band“ gebucht werden (siehe oben).
