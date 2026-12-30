# TheirStack-Skills

Stand: 2026-12-10 (#260, Teil von #250). Drei Skills für Claude beschreiben, wie StepSales mit TheirStack arbeitet. Sie liegen unter `.claude/skills/` und stehen damit jeder Claude-Code-Session in diesem Repo zur Verfügung.

| Skill | Wofür | Nicht für |
| --- | --- | --- |
| [`stepsales-theirstack-suche`](../../.claude/skills/stepsales-theirstack-suche/SKILL.md) | Lead-Regel einer Kampagne in eine TheirStack-Suche übersetzen, zählen, Kosten in Credits rechnen, Budget auf Kampagnen und Fundorte aufteilen | Bau des Workflows, Störungen |
| [`stepsales-theirstack-n8n`](../../.claude/skills/stepsales-theirstack-n8n/SKILL.md) | Anbindung an n8n bauen und ändern: API-Abruf, Webhook-Empfänger, Abbildung auf Airtable, Adapter in `lead-core` | reine Zählungen, Störungen |
| [`stepsales-theirstack-betrieb`](../../.claude/skills/stepsales-theirstack-betrieb/SKILL.md) | Laufende Anbindung prüfen und entstören: Zustellungen, Credits, Tageslimit, Abgleich mit n8n und Airtable | neue Suchen, Bau des Workflows |

## Welche Fassung gilt

- Es gilt die Fassung im Repo. Sie begann am 2026-12-10 als Kopie aus dem Claude-Konto des Owners und wurde seitdem im Repo geändert (z. B. #641); ob das Konto gleich ist, ist nicht geprüft.
- Entscheidungen des Owners gehen den Skills vor (`AGENTS.md` §2). Jeder Skill verweist dafür auf das Projekt-Dokument „StepSales – Entscheidungen von Denis“; dasselbe steht in [ADR-0030](../adr/0030-theirstack-als-lieferant.md).
- Ein Skill ist eine Arbeitsanleitung, keine Freigabe. Jeder Live-Schritt braucht weiter ein eigenes „bestätige“ (`AGENTS.md` §4).

## Konto und Repo gleich halten

Eine Änderung an einem Skill hat zwei Orte: das Claude-Konto (dort wird sie über eine Vorschlagskarte gespeichert) und dieses Repo (per PR). Wer nur einen Ort ändert, erzeugt zwei Fassungen.

1. Änderung im Chat vorschlagen und im Konto speichern.
2. Die gespeicherte `SKILL.md` unverändert in den passenden Ordner unter `.claude/skills/` kopieren, als PR.
3. Im PR nennen, welche Entscheidung die Änderung auslöst.

## Was nicht geprüft ist

- Für die drei Skills gab es keine Testläufe. Sechs Testfälle sind im Projekt-Dokument „StepSales – TheirStack und n8n: Skills und Anpassungen“ vorgeschlagen, aber nicht gelaufen.
- Filternamen, Preise und Grenzen in den Skills sind ein Stand vom 2026-12-09 und 2026-12-10. Die Skills verlangen selbst, sie vor Gebrauch in der TheirStack-Doku nachzulesen.

## Plugin

Seit 2026-12-10 gibt es das Plugin `stepsales` (#240; Version in [`plugin.json`](../../.claude/plugin-src/plugin.json)). Es bündelt diese drei Skills mit `stepsales-voice-kb` und `stepsales-neue-kampagne`. Quelle bleibt `.claude/skills/`; das Paket wird daraus gebaut und liegt gebaut unter `plugins/stepsales/` ([ADR-0034](../adr/0034-plugin-marketplace-im-repo.md)):

```
python .claude/plugin-src/build_plugin.py --repo
```

Inhalt, Installation und was nicht geprüft ist: [`.claude/plugin-src/README.md`](../../.claude/plugin-src/README.md). Der Test `agent/tests/test_plugin_paket.py` hält Paket und Skills zusammen.
