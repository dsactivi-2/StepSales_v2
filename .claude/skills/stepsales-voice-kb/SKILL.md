---
name: stepsales-voice-kb
description: Regeln für den StepSales-Voice-Agenten (LiveKit, Outbound-Vertrieb von Stellenanzeigen-Kanälen). Verwenden, wenn Prompt, Tools, Angebotslogik oder Simulationen des Agenten in agent/ geändert werden.
---

# StepSales Voice-Agent: Wissensbasis

Quellen: Transkripte ausgewählter Videos des LiveKit-YouTube-Kanals (Stand 2026-12-05, Liste unten) und die LiveKit-Doku. Jede Regel nennt ihre Quelle in eckigen Klammern. Für API-Details immer die aktuelle Doku prüfen (Skill `reading-livekit-docs` bzw. LiveKit-Docs-MCP), nicht aus dem Gedächtnis schreiben [V4].

## 1. Grundsatz: Katalog nicht in den Prompt

- Der Kanal-Katalog (Airtable `Kanäle`, tblRCiOn7gjjChedo) wird **nicht** in den System-Prompt kopiert. Der Agent holt ihn per Tool, wenn er ihn braucht. Kontext klein halten = schneller und weniger erfundene Fakten [Doku: building-livekit-agents, „keep context small“].
- Preise, Laufzeiten und Inhalte nennt der Agent **nur** aus dem Tool-Ergebnis. Fehlt etwas, sagt er das und nennt genau einen möglichen nächsten Schritt: Unterlagen per Mail oder einen Rückruftermin; nichts versprechen, was kein Tool kann (`AGENTS.md` §5, #597, #598). Nie raten [V2: Agent behauptete Fähigkeiten, die er nicht hatte; erst die Simulation hat es gezeigt].
- Einkaufspreise und Aufschlag verlassen nie den Server. Das Tool liefert nur den Verkaufspreis. Der Agent rechnet nichts selbst (wie heute beim Rabatt) [Code besitzt Zustand und Geld, Modell nur Bedeutung: building-livekit-agents].

## 2. Tools `kanaele_empfehlen` und `kanal_suchen` (gebaut, #136)

`kanaele_empfehlen`, Eingabe: `branche`, `region`, `dringlichkeit` (niedrig/mittel/hoch), optional `budget` (Euro netto) und `berufsfeld`. Ausgabe: höchstens 3 aktive Kanäle, unter anderem mit `kanal_id`, `name`, `laufzeit_tage`, `preis_netto`, `max_rabatt_prozent`, `pitch`, `leistungen`, `aussagen`, `warum`, `aktion`. `kanal_suchen` prüft ein Portal, das der Kunde selbst nennt (`suchbegriff`), und liefert `gefunden`, `treffer` und `alternative`. Alle Felder: `docs/contracts/tools-webhook.md`.

- **Höchstens 3 Optionen am Telefon.** Mehr kann ein Mensch akustisch nicht vergleichen. Erst die beste Option mit einem Satz Begründung, die anderen nur auf Nachfrage [V3: am Telefon kurz und gesprochen formulieren].
- Erst qualifizieren (Branche, Region, Budget, Dringlichkeit), dann das Tool aufrufen. Nicht vorher Kanäle aufzählen.
- Fragt der Kunde nach einem Portal, das nicht im Ergebnis ist: `kanal_suchen` aufrufen. Ist es buchbar, anbieten; sonst das offen sagen und die Alternative aus dem Ergebnis nennen. Ohne Tool-Ergebnis nicht behaupten, dass es das gibt oder nicht gibt.
- „Ich will nur StepStone“: respektieren, StepStone anbieten, höchstens **eine** Ergänzung vorschlagen (meist Kleinanzeigen + Google for Jobs als günstige Basis).
- Angebot: `create_offer` mit `kanal_ids` (1 bis 3), ohne `package_id`. Den Rabatt prüfen Agent und n8n: Es gilt der kleinere Wert aus `Aktionen.Prozent` und `Kanäle.Max Rabatt %`, nie unter Einkauf (#460).
- Versand: erst `confirm_email`, dann `send_followup` (`offer`, `recap`, `material`; `material` braucht 1 bis 3 `kanal_ids`, #627). Vor `send_payment_link` steht `save_billing_address` (ADR-0025).

## 3. Langsame Tools: keine Stille

- n8n-Aufrufe (Katalog, Angebot, Stripe) können mehrere Sekunden dauern. Stille am Telefon wirkt wie ein abgebrochener Anruf; Kunden legen auf [V3].
- Bei Tools, die länger als ca. 2 s brauchen können: sofort kurz ansagen („Moment, ich schaue kurz, was für Sie passt“) und Zwischenstände melden. LiveKit Agents bietet dafür asynchrone Function Tools (`ctx.update(...)` im Tool) bzw. Filler [V3]. Im Agenten ist das nicht eingebaut (Stand 2026-12-30); die Ansage steht nur im Prompt. API vor Umsetzung in der Doku prüfen.
- Doppelte Aufrufe verhindern: Angebot und Zahlungslink dürfen nicht zweimal entstehen. Empfehlung aus dem Video, im Agenten nicht eingebaut: für schreibende Tools Duplikate ablehnen (`on_duplicate`-Modus „reject“) und schreibende Schritte nicht abbrechbar machen; lesende (Katalog) dürfen abbrechbar sein [V3].

## 4. Sprechen statt Vorlesen

- Konkrete Beispielpaare im Prompt statt vager Stilanweisungen („sei locker“ wirkt nicht) [V5].
  - Statt „Ich würde Ihnen gerne das Paket StepStone Pro empfehlen.“ → „Also, für Ihre Stelle würde ich StepStone nehmen. Das ist die bekannteste Börse für Bürokräfte.“
- Regeln mehrfach wiederholen: Regel nennen, Beispiel zeigen, an anderer Stelle mit neuem Beispiel wiederholen [V5].
- Ruhiger Grundton, keine wechselnden Emotionen in einer Antwort [V5].
- Persönlichkeit als hörbares Verhalten beschreiben, nicht als Adjektive (z. B. „wenn du etwas nicht verstanden hast: ‚Entschuldigung, das habe ich nicht verstanden, was sagten Sie?‘“) [V5].
- Preise ausschreiben, wie man sie spricht: „neunhundertneunundneunzig Euro netto“, keine Ziffern mit Punkt/Komma, kein „€“-Zeichen. Laufzeit als „dreißig Tage“.
- Wenn der Agent nachschlägt: laut überbrücken („Ich schaue kurz nach … so, hier sehe ich es“) [V5, V3].
- Ausdrucks-/SSML-Tags nur, wenn das TTS sie unterstützt; sonst werden sie mitgesprochen. Im Audio-Test prüfen [V2: Tags im gesprochenen Text erst im Audio-Modus aufgefallen].

## 5. Ablauf eines Outbound-Anrufs

1. **Anrufbeantworter erkennen**, bevor der Agent pitcht. Gebaut mit der Answering Machine Detection (AMD) von LiveKit in `agent/src/stepsales_agent/main.py` [V7]: Bei Mailbox, Sprachmenü (IVR) oder Anruf-Vorprüfung legt der Agent ohne Nachricht auf (#495); wiederholt wird nach den Retry-Regeln (ADR-0016). Er navigiert kein Menü.
2. **Hinweis KI und Protokollierung** am Anfang, klar und kurz; Ablehnung respektieren [V6]. Die Aufzeichnung der Sitzung schaltet `STEPSALES_RECORD` je Deployment (ADR-0037); mitten im Gespräch lässt sie sich im heutigen Code nicht abschalten.
3. **Qualifizieren** als feste Abfolge (Ansprechpartner, Stelle, Region, Budget, Dringlichkeit). Heute führt der Prompt durch die Fragen. `AgentTask`/`TaskGroup` (jede Frage ein Schritt mit typisiertem Ergebnis [V8, V6]) sind nicht eingebaut. Ergebnis landet über `qualify_lead` in Airtable.
4. **Empfehlung** über `kanaele_empfehlen` (Abschnitt 2).
5. **Abschluss**: Angebot per Mail, Zahlungslink, oder Zweittermin. Einen Rückruf erst mit `confirm_callback` bestätigen lassen, dann `log_call_outcome` mit `callback_agreed` (#592).
6. **Wunsch nach einem Menschen**: Der Agent sagt den festen Satz `HUMAN_PROMISE` aus `human_guard.py` und speichert `log_call_outcome` mit `human_requested=true`. Live weitergeleitet wird nicht (#637).

## 6. Leitplanken

- Komplexe Regeln (Recht, Beschwerden, DNC-Wunsch, Beleidigung) nicht alle in den Haupt-Prompt. Muster „Observer“: ein zweites Modell liest das Transkript im Hintergrund mit und spielt bei Verstoß einen Hinweis in den Kontext des Agenten ein, ohne die Antwort zu blockieren [V9]. Bei StepSales prüft heute Code statt eines zweiten Modells: `dnc_guard.py` und `dnc_marker.py` sichern den Wunsch „nicht mehr anrufen“ (`dnc_requested`), `human_guard.py` den Wunsch nach einem Menschen.
- Ausgabe-Wächter vor dem Sprechen nur, wenn das Modell die Antwort vorher als Text erzeugt (Kaskade) [V1].

## 7. Testen

- **Simulationen** mit `lk agent simulate`: simulierter Kunde + echter Agent + Bewerter. Text-Modus schnell und günstig, Audio-Modus für echte Latenz, Unterbrechungen und Stille [V2]. Bei jedem PR läuft nur `uv run pytest`. Die Szenarien in `agent/simulations/` laufen im Audio-Modus gegen ein Web-Test-Deployment, kosten Geld und brauchen ein „bestätige“ (`docs/runbooks/deploy.md`, „Sprach-Simulation“).
- Im Audio-Modus muss der Agent zuerst sprechen [V2]. Im Web-Test und bei Inbound tut er das; am Telefon wartet der Outbound-Agent auf die Begrüßung (#495).
- Audio mit Störungen testen (Hintergrundlärm, Paketverlust): Anrufer sitzen in der Werkstatt oder im Auto [V2].
- Jede Persona braucht Ziel und klares Ende, sonst läuft das Gespräch endlos [V2].
- Schreibende Tools (Airtable, Stripe, Mail) in Simulationen mocken [V2].
- Simulationen ersetzen keine Unit-Tests (pytest prüft Tool-Aufrufe Zug für Zug) [V2].

Welche Szenarien gelten und wann sie laufen, steht in `docs/testing/SCENARIOS.md` und `docs/testing/CHANGE-RULES.md`. Für den Katalog immer dabei: kleines Budget (< 300 €), „nur StepStone“, regionale Stelle mit einem Standort, dringende Besetzung, Vertriebsstelle, Kunde fragt nach einem Portal, das nicht im Katalog ist, Rabattwunsch über dem Maximum, Mailbox, Wunsch nach Menschen, DNC-Wunsch.

## Quellen

| Kürzel | Video |
|---|---|
| V1 | Your Voice Agent Just Said the Wrong Thing. Here's How to Stop It – youtube.com/watch?v=VIHyCbWiRQA |
| V2 | Fix Your AI Voice Agent Before Users Break It – youtube.com/watch?v=ycSxhQTKX7Y |
| V3 | Fix Voice Agent Tool Call Latency With Async Function Tools – youtube.com/watch?v=AQZOIr3511U |
| V4 | AI Agents Still Using Wrong Information? Here's Why – youtube.com/watch?v=GW3s-BVxng4 |
| V5 | Your Voice Agent Sounds Fake, Here's the Prompt Fix – youtube.com/watch?v=m8DJQmH2QqQ |
| V6 | Production Voice AI Workflows: Consent and Escalations – youtube.com/watch?v=bc9kI5TRhX4 |
| V7 | Answering Machine Detection with LiveKit Agents – youtube.com/watch?v=aVXk6N31X7o |
| V8 | Build a Voice Agent That Captures Structured Data with LiveKit – youtube.com/watch?v=uLT96gQdm-I |
| V9 | LiveKit Agent Observer Guardrails – youtube.com/watch?v=jzpHIY_iTTw |

Weitere Kandidaten, noch nicht ausgewertet: Reduce the Latency of your Voice Agent (jnedfk5PL2A), Adaptive Interruption Handling (DSXCE7D4Kvs), Semantic Turn Detection (XbrlOY4Z-Ow), No-Code Voice AI Agent with LiveKit + n8n (jEXUt8qFuBs), How to redact PII (s2_1HCOzvdA).
