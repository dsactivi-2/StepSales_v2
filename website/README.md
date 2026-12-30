# Website stepsales.net (#761)

Kurze Visitenkarte für StepSales, eine Marke der Step2Job GmbH. Statische Dateien in `public/`: kein Build, keine Cookies, nichts von fremden Servern. Skripte gibt es nur auf der Startseite (Bewegung) und auf `/angaben` (Formular). `worker.js` läuft nur für `/angaben/api` und für Adressen ohne Datei (404).

**Stand 2026-12-25: veröffentlicht** unter `https://stepsales.net` und `https://www.stepsales.net`. Die Rechtstexte sind Entwürfe von Claude, keine Rechtsberatung; Denis hat die Datenschutzseite am 2026-12-30 freigegeben, seitdem ist die berichtigte Fassung online (Version `8a2c2b34-d444-4c33-ac46-a9f48f64ef57`, dazu `/angaben` mit ausgeschaltetem Formular). Die fachliche Prüfung steht aus. Jeder weitere Deploy braucht ein „bestätige“.

## Deploy-Verlauf

| Wann (Europe/Sarajevo) | Von | Version | Wer |
| --- | --- | --- | --- |
| 2026-12-25, etwa 17:00 Uhr | `main` `ae04491` | `bfb236a2-624e-4fbf-b18b-75a821d67ed3` | `wrangler deploy` 4.173.1 von Claude in der Sitzung von Adel; „bestätige“ Adel im Chat. Erster Deploy, keine Rücknahme-Version; Rückweg ist `wrangler delete` |
| 2026-12-28, etwa 10:15 Uhr | `main` `e35ccf3` (Website-Stand aus PR 824, `ca6fed7`) | `cdf6d154-54db-46cf-a1f1-ba644917d052` | `wrangler deploy` von Claude in der Sitzung von Adel; „bestätige“ Adel im Chat (2026-12-25, für PR 824). Neue Startseite nach der Vorlage von Adel. Rückweg: `wrangler rollback bfb236a2-624e-4fbf-b18b-75a821d67ed3` |
| 2026-12-28, etwa 10:50 Uhr | `main` `48c3cbd` (PR 864) | `6010f813-234e-4870-a791-a75ab1499457` | `wrangler deploy` von Claude in der Sitzung von Adel; „bestätige“ Adel im Chat. Nur `app.js` geändert: Seite bleibt sichtbar, wenn die Bewegung nicht startet. Danach geprüft: Seiten 200, unbekannte Adresse 404, `app.js` gleich dem Stand in `main`, Bewegung läuft, Konsole leer, keine Cookies. Rückweg: `wrangler rollback cdf6d154-54db-46cf-a1f1-ba644917d052` |
| 2026-12-30, etwa 01:03 Uhr | `main` `ecab67f0` | `8a2c2b34-d444-4c33-ac46-a9f48f64ef57` | `wrangler deploy` von Claude; Freigabe Denis im Chat. Berichtigte Datenschutzseite (#903) und `/angaben` mit ausgeschaltetem Formular (#180). Danach geprüft: alle fünf Seiten gleich dem Stand in `main`, Formular-Eingang antwortet 503 „aus“, MX und SPF unverändert. Nicht geprüft: Testmail. Rückweg: `wrangler rollback 6010f813-234e-4870-a791-a75ab1499457` |

Nach dem Deploy geprüft (2026-12-25): alle vier Seiten, Logo und Skripte liefern 200, eine unbekannte Adresse 404; CSP-Kopfzeile gesetzt; kein `Set-Cookie`, im Browser weder Cookies noch `localStorage`; MX (`smtp.google.com`) und SPF unverändert. Nicht geprüft: Testmail an `info@stepsales.net`, Safari und Firefox.

Nach dem Deploy vom 2026-12-28 geprüft: alle vier Seiten, Logo, Skripte, Bild und beide Schriften liefern 200, eine unbekannte Adresse 404; CSP mit `font-src 'self'` gesetzt; kein `Set-Cookie`, im Browser weder Cookies noch `localStorage`, nichts von fremden Servern, beide Schriften geladen, Konsole leer; kein „BITTE ERGÄNZEN“ im HTML; MX und SPF unverändert. Nicht geprüft: Safari, Firefox.

**Cloudflare „Web Analytics“ (RUM) ist für die Zone aus** (2026-12-25, von Claude im Dashboard in der Sitzung von Adel, Auftrag Adel im Chat: Speed → Real user monitoring → „Disable completely“; Anzeige danach: „RUM is currently disabled for this zone“). Vorher fügte die Zone im Browser `static.cloudflareinsights.com/beacon.min.js` ein; die CSP hat es blockiert, gemessen wurde nichts. Nach dem Abschalten geprüft: Startseite und die drei Rechtstexte enthalten kein fremdes Skript mehr, die Konsole ist leer. Rückweg: dort „Exclude EU“ oder „Enable Globally“; dann stimmt „keine Reichweitenmessung“ in der Datenschutzerklärung nur noch wegen der CSP.

## Seiten

| Adresse | Datei | Inhalt |
| --- | --- | --- |
| `/` | `index.html` | Startseite mit Ablauf, Hinweis für Angerufene, Kontakt |
| `/impressum` | `impressum.html` | Angaben nach § 5 DDG |
| `/datenschutz` | `datenschutz.html` | Datenschutzerklärung für Besucher der Website |
| `/angaben` | `angaben.html`, `angaben.js` | Formular nach dem Kauf (#180, [ADR-0049](../docs/adr/0049-eigenes-formular-nach-dem-kauf.md)), nicht verlinkt, `noindex`. **Aus**, bis das Secret `ANGABEN_SECRET` gesetzt ist: [Runbook](../docs/runbooks/angaben-formular.md) |
| `/datenschutz-kontakte` | `datenschutz-kontakte.html` | Information nach Art. 14 DSGVO (ADR-0027); Text aus [`docs/compliance/art14-seite-stepsales-net.md`](../docs/compliance/art14-seite-stepsales-net.md) |

Entscheidungen Denis (Seite „StepSales odluke“, 2026-12-25): Visitenkarte mit diesen Seiten, Code in `website/`, Hosting bei Cloudflare, Datenschutzhinweis vor dem ersten echten Anruf online, Firmenangaben von step2job.com.

## Woher die Angaben stammen

- Anschrift, Telefon, Geschäftsführerin, Register, Aufsichtsbehörde, „kein Datenschutzbeauftragter“: Impressum und Datenschutzerklärung auf step2job.com, gelesen am 2026-12-25 und erneut am 2026-12-29 (#903): unverändert. Dort steht als E-Mail `admin@step2job.com` und keine USt-IdNr. `steptojob.com` (so in der Entscheidung vom 2026-12-29 geschrieben) ist eine geparkte Domain ohne Firmenangaben.
- E-Mail `info@stepsales.net`: `Config.mail_signatur`.
- Farben: Blau `#0082ff` und dunkles Blau wie auf step2job.com. Eigenes Zeichen `public/logo.svg` (Stufen mit Punkt), daneben „StepSales“ als Schriftzug; dient auch als Favicon. Der Schriftzug steht in Großbuchstaben (Wunsch Adel). Bewegung auf der Startseite mit GSAP 3.15.1 und ScrollTrigger (`public/vendor/`, aus dem npm-Paket `gsap`, unverändert; Lizenz: GSAP Standard License, kostenlos, https://gsap.com/standard-license) und `public/app.js`: Einstieg, Einblenden beim Scrollen, stehender Abschnitt „Ablauf“, Lichtfleck und Neigung zur Maus. Die Dateien liegen im Repo und kommen vom eigenen Server. Ohne Skript und bei „weniger Bewegung“ ist die Seite vollständig lesbar und steht still. Neue GSAP-Version: beide Dateien aus `npm pack gsap` ersetzen und die Version hier nachtragen. Schriften: Plus Jakarta Sans (Überschriften) und Inter (Text) aus `public/fonts/`, je eine variable Datei mit lateinischem Zeichensatz aus den npm-Paketen `@fontsource-variable/plus-jakarta-sans` und `@fontsource-variable/inter` 6.0.0, unverändert; Lizenz SIL OFL 1.1, Text liegt daneben. Die CSP erlaubt dafür `font-src 'self'`.
- Aufbau und Texte der Startseite seit 2026-12-25 nach der Vorlage von Adel (Gamma-Export, Ordner `stepsalesweb` auf seinem Rechner): Einstieg, „Weitere Kandidaten erreichen“, Leistungen, Ablauf, Über uns, Information zum Anruf, häufige Fragen, Kontakt. Das Bild im Einstieg (`public/hero.webp`) stammt aus der Vorlage, verkleinert auf 1100 px. Die Stellen „BITTE ERGÄNZEN“ der Vorlage (Problem der Kunden in eigenen Worten, Kanäle und Laufzeiten, Preisrahmen, Gründungsjahr/Team/Ansprechpartner) sind nicht übernommen und fehlen noch; der Test lässt sie nicht durch. Nur helles Farbschema, wie die Vorlage.

## Regeln

- Außenauftritt: „StepSales, eine Marke der Step2Job GmbH“ (ADR-0017). TheirStack steht auf keiner Seite; `/datenschutz-kontakte` spricht von einem „Datenanbieter“ (Entscheidung Denis, 2026-12-29, #903, wie ADR-0030). Seit dem 2026-12-30 ist auch die veröffentlichte Fassung ohne Namen.
- Keine Preise, Zahlen, Kunden oder Bewertungen.
- Die Frist „6 Monate“ auf `/datenschutz-kontakte` muss zu `Config.loeschfrist_nicht_kunde_monate` passen. Wer den Wert ändert, ändert am selben Tag die Seite und den Entwurf in `docs/compliance/`.
- Jede Textänderung läuft über einen PR und braucht die Freigabe von Denis.

## Prüfen und ansehen

```
node --test website/test/*.test.mjs
npx wrangler dev --config website/wrangler.jsonc
```

Der Test prüft: keine Platzhalter, TheirStack auf keiner Seite, alle internen Links haben ein Ziel, nichts von fremden Servern, Skripte nur als eigene Dateien und nur auf der Startseite und `/angaben`, Frist gleich wie im Entwurf. `angaben.test.mjs` prüft den Eingang `worker.js` mit ersetztem `fetch`.

## Veröffentlichen (nur nach „bestätige“)

1. Die DNS-Zone von `stepsales.net` liegt in Cloudflare (geprüft 2026-12-25); nur deshalb geht `custom_domain` in `wrangler.jsonc`.
2. MX-, SPF- und DKIM-Einträge notieren. Der Deploy legt nur Einträge für `stepsales.net` und `www` an; die Mail-Einträge bleiben.
3. `npx wrangler deploy --config website/wrangler.jsonc`
4. Danach prüfen: alle fünf Seiten (mit `/angaben`) ohne Anmeldung erreichbar, Testmail an `info@stepsales.net` kommt an.
5. Rückweg: `npx wrangler delete --config website/wrangler.jsonc` entfernt die Seite und die beiden Einträge.

## Offen nach dem Veröffentlichen

- Auf `/datenschutz-kontakte` sind diese Stellen ein Entwurf ohne fachliche Prüfung: Rechtsgrundlage, Wortlaut zur Aufzeichnung, Empfänger und Übermittlung in Drittländer, Fristen (offene Fragen im Entwurf in `docs/compliance/`).
- Telefonnummer und E-Mail-Adresse für den Datenschutz bestätigen (übernommen von step2job.com und aus der Mail-Signatur).
- Impressum ohne USt-IdNr.: Die Step2Job GmbH hat eine Steuernummer geliefert, keine USt-IdNr. (Entscheidung 31 in `docs/PLAN.md`). Gibt es doch eine, muss sie ins Impressum (§ 5 DDG).
