"""Hilfs-Workflows ohne Modell: Labels übernehmen, Backlog-Bericht, PR-Erinnerung, Airtable."""

from __future__ import annotations

import json
import os
import subprocess
from pathlib import Path

import pytest
import yaml

WORKFLOWS = Path(__file__).resolve().parents[2] / ".github" / "workflows"
FAKE_GH = """#!/usr/bin/env bash
set -euo pipefail
case "$1 $2" in
  "api --paginate") cat "$FAKE/comments.json" ;;
  "label list") printf '%s\\n' "$LABELS" ;;
  "issue list"|"pr list")
    printf '%s\\n' "$*" >> "$FAKE/log"
    while [ "$1" != "--jq" ]; do shift; done
    jq -r "$2" "$FAKE/list.json"
    ;;
  "issue edit"|"issue create"|"issue comment"|"pr comment")
    printf '%s\\n' "$*" >> "$FAKE/log"
    while [ $# -gt 0 ]; do
      if [ "$1" = "--body-file" ]; then cp "$2" "$FAKE/body.md"; fi
      shift
    done
    ;;
  *) echo "unerwartet: $*" >&2; exit 2 ;;
esac
"""
LABELS = "\n".join(
    ["type:feat", "prio:p1", "Backlog 3", "blocked", "security", "area:docs", "area:n8n"]
)
BOT = "github-actions[bot]"


def _workflow(name: str) -> dict:
    return yaml.safe_load((WORKFLOWS / name).read_text(encoding="utf-8"))


def _run(tmp_path: Path, name: str, **env: str) -> tuple[list[str], str]:
    """Führt den letzten Schritt des Workflows mit nachgebautem gh aus."""
    job = next(iter(_workflow(name)["jobs"].values()))
    gh = tmp_path / "gh"
    gh.write_text(FAKE_GH, encoding="utf-8")
    gh.chmod(0o755)
    result = subprocess.run(  # noqa: S603
        ["bash", "-e", "-c", job["steps"][-1]["run"]],  # noqa: S607
        env={
            "PATH": f"{tmp_path}{os.pathsep}{os.environ['PATH']}",
            "FAKE": str(tmp_path),
            "RUNNER_TEMP": str(tmp_path),
            "GH_REPO": "dsactivi-2/StepSales_v2",
            **env,
        },
        capture_output=True,
        text=True,
        check=False,
    )
    assert result.returncode == 0, result.stdout + result.stderr
    log, body = tmp_path / "log", tmp_path / "body.md"
    return (
        log.read_text(encoding="utf-8").splitlines() if log.exists() else [],
        body.read_text(encoding="utf-8") if body.exists() else "",
    )


def _comment(body: str, login: str = BOT) -> dict:
    return {"user": {"login": login}, "body": body}


def _triage(*cells: str) -> dict:
    rows = "\n".join(f"| {cell} | TEST Begründung `owner:claude` |" for cell in cells)
    return _comment(f"## Issue-Triage\n\n| Label | Begründung |\n|---|---|\n{rows}\n\n---\nEnde")


def _labels(tmp_path: Path, comments: list[dict], answer: str = "bestätige"):
    # gh api --paginate liefert je Seite ein Array hintereinander.
    pages = json.dumps(comments[:1]) + json.dumps(comments[1:])
    (tmp_path / "comments.json").write_text(pages, encoding="utf-8")
    return _run(tmp_path, "label-auto-apply.yml", LABELS=LABELS, ISSUE_NR="7", KOMMENTAR=answer)


@pytest.mark.parametrize("answer", ["bestätige", "Bestätige.\r\n"])
def test_labels_werden_vollstaendig_gesetzt(tmp_path: Path, answer: str) -> None:
    comments = [
        _comment("TEST"),
        _triage("type:feat", "`prio:p1` ✓", "**Backlog 3**", "`area:docs` +"),
        _comment(answer, "dsactivi-2"),
    ]
    log, body = _labels(tmp_path, comments, answer)
    assert log[0] == (
        "issue edit 7 --add-label Backlog 3 --add-label area:docs "
        "--add-label prio:p1 --add-label type:feat"
    )
    assert "4 Labels gesetzt" in body
    assert "Nicht übernommen" not in body


def test_unbekannte_und_gestrichene_labels_werden_nur_genannt(tmp_path: Path) -> None:
    triage = _triage("type:feat", "prio:p3", "~~blocked~~", "`security` ✗", "`area:n8n` (optional)")
    log, body = _labels(tmp_path, [triage])
    assert log[0] == "issue edit 7 --add-label type:feat"
    for cell in ("prio:p3", "~~blocked~~", "security ✗", "area:n8n (optional)"):
        assert f"- {cell}\n" in body.split("Nicht übernommen")[1]


@pytest.mark.parametrize(
    "grund",
    ["Nicht setzen: TEST", "**NICHT** nötig; TEST", "**Entfernen:** TEST", "ENTFERNEN – TEST"],
)
def test_von_der_triage_abgelehnte_labels_werden_nicht_gesetzt(tmp_path: Path, grund: str) -> None:
    triage = _triage("type:feat", f"`security` | {grund}", "blocked | Nicht **ENTFERNEN**: TEST")
    log, body = _labels(tmp_path, [triage])
    assert log[0] == "issue edit 7 --add-label blocked --add-label type:feat"
    assert "- security (laut Triage nicht setzen)\n" in body.split("Nicht übernommen")[1]


def test_ohne_gueltiges_label_wird_nichts_gesetzt(tmp_path: Path) -> None:
    log, body = _labels(tmp_path, [_triage("prio:p3")])
    assert [line.split()[1] for line in log] == ["comment"]
    assert "Kein Label gesetzt" in body


@pytest.mark.parametrize(
    "answer",
    [
        "bestätige Empfehlung",
        "bestätige nicht",
        "Stand: Deploy wartet auf „bestätige“.",
    ],
)
def test_nur_die_reine_antwort_zaehlt(tmp_path: Path, answer: str) -> None:
    assert _labels(tmp_path, [_triage("type:feat")], answer) == ([], "")


@pytest.mark.parametrize(
    "comments",
    [
        [_comment("TEST")],
        [_triage("type:feat"), _comment("TEST andere Frage des Bots")],
        [_comment(_triage("type:feat")["body"], "fremd")],
    ],
)
def test_bestaetige_gilt_nur_der_letzten_frage_des_bots(
    tmp_path: Path, comments: list[dict]
) -> None:
    assert _labels(tmp_path, comments) == ([], "")


def test_backlog_bericht_nutzt_das_skript_und_ein_festes_issue() -> None:
    job = _workflow("backlog-status-report.yml")["jobs"]["bericht"]
    step = job["steps"][-1]
    assert step["run"] == "bash dashboard/scripts/backlog-status-report.sh"
    assert step["env"]["REPORT_ISSUE"] == "${{ vars.BACKLOG_REPORT_ISSUE || '875' }}"
    assert job["permissions"] == {"contents": "read", "issues": "write"}


def test_erinnerung_an_alte_prs_und_gescheiterte_entwuerfe(tmp_path: Path) -> None:
    def pr(number: int, updated: str = "2020-01-01T00:00:00Z", draft: bool = False, *labels: str):
        return {
            "number": number,
            "updatedAt": updated,
            "isDraft": draft,
            "labels": [{"name": name} for name in labels],
        }

    prs = [
        pr(1),
        pr(2, "2999-01-01T00:00:00Z"),
        pr(3, draft=True),
        pr(4, "2020-01-01T00:00:00Z", True, "human-required"),
    ]
    (tmp_path / "list.json").write_text(json.dumps(prs), encoding="utf-8")
    log, _ = _run(tmp_path, "stale-pr-reminder.yml")
    assert "--limit 200" in log[0]
    assert [line.split()[2] for line in log if line.startswith("pr comment")] == ["1", "4"]


@pytest.mark.parametrize(
    ("open_issues", "expected"),
    [
        ([], "issue create"),
        ([{"number": 5, "title": "TEST anderes Ticket"}], "issue create"),
        (
            [{"number": 9, "title": "chore: Airtable-Schema-Drift erkannt (2026-12-01)"}],
            "issue edit 9 ",
        ),
    ],
)
def test_airtable_abweichung_hat_hoechstens_ein_ticket(
    tmp_path: Path, open_issues: list[dict], expected: str
) -> None:
    (tmp_path / "list.json").write_text(json.dumps(open_issues), encoding="utf-8")
    (tmp_path / "bericht.md").write_text("TEST Bericht", encoding="utf-8")
    env = _workflow("airtable-schema-drift.yml")["jobs"]["schema-drift"]["steps"][-1]["env"]
    log, body = _run(
        tmp_path, "airtable-schema-drift.yml", LAUF="https://example.invalid", TITEL=env["TITEL"]
    )
    assert [line for line in log if not line.startswith("issue list")][0].startswith(expected)
    assert len(log) == 2
    assert "TEST Bericht" in body


def test_airtable_abgleich_laeuft_nie_doppelt() -> None:
    # Zwei Läufe zugleich fänden beide kein Issue und legten beide eins an.
    assert _workflow("airtable-schema-drift.yml")["concurrency"] == {
        "group": "airtable-schema-drift",
        "cancel-in-progress": False,
    }
