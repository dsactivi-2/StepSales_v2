# Architecture Decision Records

Format: [Vorlage](template.md). Neue ADR = nächste freie Nummer. Akzeptieren darf nur der Owner.

| Nr | Titel | Status |
| --- | --- | --- |
| 0001 | [ADRs verwenden](0001-adrs-verwenden.md) | Akzeptiert |
| 0002 | [LiveKit Cloud als Voice-Runtime statt Dograh](0002-livekit-cloud-als-voice-runtime.md) | Akzeptiert (Owner, 2026-11-25) |
| 0003 | [Zwei Agents, eine Codebasis, Modell per Agent-Name](0003-zwei-agents-eine-codebasis.md) | Vorgeschlagen; geändert durch 0021 |
| 0004 | [Airtable + n8n als Datenspeicher und Steuerung](0004-airtable-und-n8n-als-system-of-record.md) | Akzeptiert (Owner, 2026-11-25) |
| 0005 | [Agent-Tools über einen authentifizierten n8n-Webhook](0005-agent-tools-ueber-einen-n8n-webhook.md) | Akzeptiert |
| 0006 | [Zahlungsstatus nur per Stripe-Webhook](0006-zahlungsstatus-nur-per-stripe-webhook.md) | Akzeptiert |
| 0007 | [Telefonie über FusionPBX und sipgate](0007-telefonie-ueber-fusionpbx-und-sipgate.md) | Akzeptiert (Owner, 2026-11-25) |
| 0008 | [Langfuse-Tracing inkl. Transkripten](0008-langfuse-tracing-mit-transkripten.md) | Akzeptiert (Owner, 2026-11-25) |
| 0009 | [Pakete in Airtable, zur Laufzeit geladen](0009-pakete-in-airtable.md) | Abgelöst durch ADR-0028 und #440 (2026-12-23) |
| 0010 | [Mail und Kalender konfigurierbar statt fest verdrahtet](0010-mail-und-kalender-konfigurierbar.md) | Vorgeschlagen |
| 0011 | [Anrufablauf, Dispatch-Vertrag und zwei Deployments](0011-anrufablauf-und-dispatch-vertrag.md) | Vorgeschlagen; geändert durch 0021 |
| 0012 | [n8n-Workflows: Aufteilung, Idempotenz, fail-closed](0012-n8n-workflows-idempotenz-und-fail-closed.md) | Akzeptiert |
| 0013 | [GPT-Live optional direkt über OpenAI (eigener Key)](0013-gptlive-direkt-ueber-openai.md) | Akzeptiert |
| 0014 | [Lead-Pilot: Quellen und Berufsfilter](0014-lead-pilot-quellen-und-berufsfilter.md) | Vorgeschlagen |
| 0015 | [Lead-Intelligence: Akquise-Architektur und Strategie-Routing](0015-lead-intelligence-architektur.md) | Akzeptiert (Chat 2026-11-30, Bestätigung Denis offen) |
| 0016 | [Wiederwahl bei Nichterreichen (No-Answer-Regel)](0016-wiederwahl-bei-nichterreichen.md) | Akzeptiert (Chat 2026-12-01, Bestätigung durch Merge von #74) |
| 0017 | [Marke StepSales, Vertragspartner Step2Job GmbH](0017-marke-stepsales-vertragspartner-step2job.md) | Akzeptiert (Chat 2026-12-01, Bestätigung durch Merge von #74) |
| 0018 | [Rechnung, Zahlung und Onboarding nach Zahlung](0018-rechnung-zahlung-und-onboarding.md) | Akzeptiert für die fachlichen Entscheidungen (Chat 2026-12-01); Bau-Stand 2026-12-29: „Zahlung“ in n8n aktiv (Stripe im Testmodus), „Nach Zahlung“ inaktiv; geändert durch 0024, ergänzt durch 0025 |
| 0019 | [Monitoring-Dashboard, Alerts und tägliche Prüfung](0019-monitoring-dashboard-und-alerts.md) | Akzeptiert für die Owner-Entscheidungen inkl. Dashboard in zwei Stufen (Chat 2026-12-01); übrige Technik vorgeschlagen |
| 0020 | [Dispatcher füllt sofort nach, Leitungszahl mit Obergrenze](0020-dispatcher-sofort-nachfuellen-und-leitungsgrenze.md) | Akzeptiert |
| 0021 | [Inbound als eigene Rolle, GPT-Live produktiv, Gemini als Non-Production-Deployment](0021-inbound-rolle-und-deployments.md) | Akzeptiert (Adel nach Absprache mit Denis, Chat 2026-12-02) |
| 0022 | [Tester, Coach und Regeln für Änderungen am Prompt](0022-tester-coach-und-aenderungsregeln.md) | Akzeptiert für die Owner-Entscheidungen (Chat 2026-12-02, Bestätigung durch Merge von #105; Nachtrag zu #112); Abruf der Transkripte noch nicht ausprobiert |
| 0023 | [Anzeigentext speichern, Anschrift aus der Anzeige, Domain aus der E-Mail-Adresse](0023-anzeigentext-anschrift-und-domain-aus-email.md) | Akzeptiert für die Owner-Entscheidungen (Chat 2026-12-05/06, #149); Feldnamen und Technik mit Merge von #149 |
| 0024 | [Rechnungsversand durch Stripe](0024-rechnungsversand-durch-stripe.md) | Akzeptiert (Denis, Chat 2026-12-05, #141); Absender Option A mit Merge von #142 |
| 0025 | [Rechnungsanschrift wird im Gespräch bestätigt und am Lead gespeichert](0025-rechnungsanschrift-im-gespraech.md) | Akzeptiert (Denis, Chat 2026-12-05, #143); Tool-Weg und Feldnamen mit Merge von #144 |
| 0026 | [Löschfrist für Leads ohne Kauf über Config](0026-loeschfrist-leads-ueber-config.md) | Akzeptiert (Frist 6 Monate ab letztem Kontakt, Entscheidung Denis 2026-12-16; eingeschaltet 2026-12-17, #466) |
| 0027 | [Information nach Art. 14 DSGVO für Leads aus Stellenanzeigen](0027-information-nach-art-14.md) | Vorgeschlagen (Entwurf für Denis, #155); Fragen 1, 4 (Ort) und 5 entschieden, Antwort zu Frage 3 zur Prüfung (Denis, 2026-12-15 und 2026-12-22); rechtlich nicht geprüft |
| 0028 | [Kampagnen als Daten, Basis-Prompt im Code](0028-kampagnen-modell.md) | Akzeptiert für die Owner-Entscheidungen (Denis, Chat 2026-12-09, #207); Tabellen und Technik vorgeschlagen |
| 0029 | [Verwaltung über Airtable-Interface, Steuerung über Voice Control](0029-verwaltung-airtable-interface-und-voice-control.md) | Akzeptiert für die Owner-Entscheidungen (Denis, Chat 2026-12-09, #207; ergänzt 2026-12-10 um die Freigabe von Leads in Prüfung, #289); ergänzt 2026-12-29 um Kampagnen und Leads in Voice Control; Technik vorgeschlagen; ergänzt 0019 |
| 0030 | [TheirStack als Lieferant – Quelle bleibt das Portal](0030-theirstack-als-lieferant.md) | Akzeptiert für die Owner-Entscheidungen (Denis, Chat 2026-12-09 und 2026-12-10, #250); Abbildung und Weg der Daten vorgeschlagen; erweitert 0014 und 0015 |
| 0031 | [Suchbegriffe monatlich prüfen – Vorschläge mit Freigabe, danach automatische Anpassung](0031-suchbegriffe-vorschlaege-mit-freigabe.md) | Akzeptiert für die Owner-Entscheidungen (Denis, Chat 2026-12-09 und 2026-12-10, #205); Tabellen und Workflow „Vorschlag umsetzen“ angelegt, Monatslauf offen |
| 0032 | [Cognee-GitHub-Quelle zunächst als begrenzten Versuch prüfen](0032-cognee-github-wissensindex.md) | Vorgeschlagen; GitHub-Auswahl laut Denis geprüft (2026-12-30), Testfragen und Ergebnis offen (#310) |
| 0033 | [Hormon-Modul – optionale Gesprächslage, gesteuert vom Backend-Modell](0033-hormon-modul.md) | Akzeptiert für die Owner-Entscheidungen (Denis, Chat 2026-12-13, #360); Werte und Wortlaut vorgeschlagen; ohne Schalter aus, Stand 2026-12-29 in `Config` eingeschaltet |
| 0034 | [Plugin „stepsales“ über einen Marketplace im Repo verteilen](0034-plugin-marketplace-im-repo.md) | Akzeptiert (Denis, Sprachchat 2026-12-14, #413); Sync in der Claude-App noch nicht geprüft |
| 0035 | [Transkripte dauerhaft in Cloudflare R2 ablegen und im Dashboard lesbar machen](0035-transkript-ablage-in-r2.md) | Vorschlag (Ablage in R2 und Reiter im Dashboard: Adel, Chat 2026-12-16, #483; Frist 90 Tage und Leserkreis: Denis, 2026-12-29, #180); Hinweis im Gespräch offen (Denis, #4) |
| 0036 | [GPT-Live 1.1 direkt über OpenAI](0036-gpt-live-1-1-direkt-ueber-openai.md) | Akzeptiert (Denis, Chat 2026-12-18, #549, #550); Modell und EU-Plan ersetzt durch ADR-0039 |
| 0037 | [Aufzeichnung von Gesprächen bei LiveKit und Langfuse](0037-aufzeichnung-von-gespraechen.md) | Akzeptiert (Denis, Chat 2026-12-17, #504); Löschfrist 15 Tage bei LiveKit nicht einstellbar, bei Langfuse vom Plan abhängig (#505) |
| 0038 | [Wissensdatenbank Kanäle: Inhalte und Marketing-Aussagen in Airtable, Empfehlung und Suche über zwei Agent-Tools](0038-wissensdatenbank-kanaele.md) | Akzeptiert für die Punkte unter „Entschieden“ (Denis, 2026-12-15, 2026-12-16 und 2026-12-22, #435, #460); Schritte A bis D im Quelltext (#438); offen: Kampagne 2, aktive Kanäle |
| 0039 | [GPT-Live 1.2 und gpt-6-luna über den globalen OpenAI-Endpunkt](0039-gpt-live-1-2-und-gpt-6-luna.md) | Akzeptiert (Denis, Chat 2026-12-21, #578, #580); EU-Datenresidenz des Sprachmodells bewusst nicht genutzt |
| 0040 | [Mailanhänge in Cloudflare R2 archivieren](0040-mailanhaenge-in-r2.md) | Vorgeschlagen (Owner, Chat 2026-12-24: ein- und ausgehend, alle Mails, Bucket `stepsales-transkripte`); Erfassungsweg, Frist, Löschung, Zugriff und Rechtsgrundlage offen; nicht umgesetzt |
| 0041 | [Durable Object `TEXT_LOCK` serialisiert Textänderungen in Voice Control](0041-durable-object-sperre-fuer-texte.md) | Akzeptiert (Denis, Fragenboard 2026-12-29); Technik PR #874, #839; ergänzt ADR-0029 nur für Texte |
| 0042 | [Durable Object `PRICE_LOCK` serialisiert Preisänderungen in Voice Control](0042-durable-object-sperre-fuer-preise.md) | Akzeptiert (Denis, Fragenboard 2026-12-29); Technik PR zu #840; ergänzt ADR-0029 nur für Preise |
| 0043 | [MCP-Zugang für Agenten in Voice Control, nur lesend](0043-mcp-zugang-fuer-agenten.md) | Akzeptiert (Denis, Fragenboard 2026-12-29); nicht eingerichtet; Stufe „Lesen“ umgesetzt, Steuern nur beschrieben und nicht gebaut |
| 0044 | [Durable Object `WORKFLOW_LOCK` verhindert doppelte Wiederholungen von n8n-Läufen](0044-durable-object-sperre-fuer-n8n-workflows.md) | Akzeptiert (Denis, Fragenboard 2026-12-29); Freigabeliste im Pilot leer; ergänzt ADR-0029 nur für n8n-Workflows |
| 0045 | [Eigener Login für Voice Control mit WorkOS AuthKit](0045-eigener-login-mit-workos.md) | Vorgeschlagen (Anbieter entschieden: Denis, Chat 2026-12-29, #830); Personendaten liegen laut WorkOS in den USA (Denis: in Ordnung, 2026-12-30); offen sind der Vertrag zur Auftragsverarbeitung und wann eingeschaltet wird (Owner); Code deployt am 2026-12-30, nicht eingerichtet; Nachtrag „Live-Status und Agenten ohne Cloudflare Access“ (#847) vorgeschlagen, nicht deployt |
| 0046 | [Fragen an die Auswertung über OpenRouter, Voice Control rechnet, das Modell erklärt nur](0046-fragen-an-die-auswertung.md) | Vorgeschlagen (Technik zu #841; Modell, Schlüssel und Deploy durch den Owner); ergänzt ADR-0029 nur für die Auswertung |
| 0047 | [LiveKit-Agents in Voice Control auf die vorige Version zurücksetzen](0047-livekit-agenten-zuruecksetzen.md) | Vorgeschlagen (Technik zu #843; Schlüssel, Freigabe und Deploy durch den Owner); ergänzt ADR-0044 |
| 0048 | [Ingenieur-Agent OpenCode: Diagnose bei Störungen und Vorschlag als Pull Request](0048-ingenieur-agent-opencode.md) | Vorgeschlagen (Technik zu #844; Einrichtung und Deploy durch den Owner) |
| 0049 | [Eigenes deutsches Formular nach dem Kauf](0049-eigenes-formular-nach-dem-kauf.md) | Vorgeschlagen (eigenes Formular und feste Adresse entschieden: Denis, 2026-12-29, #180; Technik, Adresse und Ablauf nach 30 Tagen sind ein Vorschlag); nicht eingerichtet, aus; ergänzt ADR-0018 |
| 0050 | [Fehler-Meldung für „Zahlung“ statt Fehler-Stopp](0050-fehler-meldung-statt-fehler-stopp.md) | Akzeptiert für die Entscheidung (Denis, 2026-12-29, #895); Quelltext #1009, in n8n seit 2026-12-30; #1073 nimmt „Nach Zahlung“ und „Angaben-Formular“ dazu (Zuordnung in n8n offen) |
| 0051 | [Gemeinsame Auftragsplanung für OpenCode](0051-opencode-auftragsplanung.md) | Vorgeschlagen, nicht aktiviert |
