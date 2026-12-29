"""Wöchentlicher Backlog-Status-Bericht (#875): Auswertung und Kommentar im festen Issue."""

from __future__ import annotations

import json
import os
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SCRIPT = ROOT / "dashboard/scripts/backlog-status-report.sh"
FAKE_GH = """#!/usr/bin/env bash
set -euo pipefail
if [ "$1" = api ]; then
  case "$*" in
    *"issues?state=open"*) [ -z "${FAKE_ISSUES_FAIL:-}" ] || exit 1; cat "$FAKE_ISSUES" ;;
    *"issues/comments"*) [ -z "${FAKE_COMMENTS_FAIL:-}" ] || exit 1; cat "$FAKE_COMMENTS" ;;
    *) echo "unerwartet: $*" >&2; exit 2 ;;
  esac
  exit 0
fi
printf '%s\\n' "$*" >> "$FAKE_GH_LOG"
if [ "$1 $2" = "issue comment" ]; then
  body=""
  prev=""
  for arg in "$@"; do
    if [ "$prev" = "--body-file" ]; then body="$arg"; fi
    prev="$arg"
  done
  cp "$body" "$FAKE_REPORT_BODY"
  exit 0
fi
echo "unerwartet: $*" >&2
exit 2
"""


def _issue(
    number: int,
    title: str,
    labels: tuple[str, ...] = (),
    *,
    body: str = "",
    **extra,
) -> dict:
    return {
        "number": number,
        "title": title,
        "state": "open",
        "body": body,
        "labels": [{"name": name} for name in labels],
        **extra,
    }


def _comment(number: int, body: str) -> dict:
    return {
        "issue_url": f"https://api.github.com/repos/dsactivi-2/StepSales_v2/issues/{number}",
        "body": body,
    }


ISSUES = [
    _issue(1, "TEST Eins", ("Jetzt dran", "prio:p0", "owner:denis")),
    _issue(
        2,
        "TEST Zwei",
        ("Backlog 2", "prio:p1", "owner:adel"),
        body="Wartet auf: #1",
    ),
    _issue(3, "TEST Drei", ("Backlog 1", "owner:claude"), body="Wartet auf: #4"),
    _issue(4, "TEST Zu", ("Backlog 1",), state="closed"),
    _issue(5, "TEST Fünf", body="- Wartet auf: #2, #99"),
    _issue(6, "TEST PR", ("Backlog 1",), pull_request={}),
    _issue(875, "Wöchentlicher Backlog-Status-Bericht", ("Jetzt dran",)),
]
COMMENTS = [
    _comment(1, "Wartet auf: #6"),
    _comment(3, "Wartet auf: #4"),
]


def _run(tmp_path: Path, issues: list[dict], comments: list[dict], **extra: str):
    bin_dir = tmp_path / "bin"
    bin_dir.mkdir(parents=True, exist_ok=True)
    gh = bin_dir / "gh"
    gh.write_text(FAKE_GH, encoding="utf-8")
    gh.chmod(0o755)
    issues_path = tmp_path / "issues.json"
    comments_path = tmp_path / "comments.json"
    # gh api --paginate liefert je Seite ein Array hintereinander.
    issues_path.write_text(json.dumps(issues[:4]) + json.dumps(issues[4:]), encoding="utf-8")
    comments_path.write_text(json.dumps(comments[:1]) + json.dumps(comments[1:]), encoding="utf-8")
    log = tmp_path / "gh.log"
    body = tmp_path / "report.md"
    env = {
        **os.environ,
        **extra,
        "PATH": f"{bin_dir}:{os.environ['PATH']}",
        "GH_TOKEN": "test",
        "GH_REPO": "dsactivi-2/StepSales_v2",
        "REPORT_ISSUE": "875",
        "FAKE_ISSUES": str(issues_path),
        "FAKE_COMMENTS": str(comments_path),
        "FAKE_GH_LOG": str(log),
        "FAKE_REPORT_BODY": str(body),
    }
    result = subprocess.run(
        ["bash", str(SCRIPT)], env=env, capture_output=True, text=True, check=False
    )
    return result, log, body


def test_report_groups_stage_priority_blocked_and_owner(tmp_path: Path) -> None:
    result, log, body_file = _run(tmp_path, ISSUES, COMMENTS)
    assert result.returncode == 0, result.stderr
    assert "Backlog-Bericht an Issue #875 gepostet" in result.stdout
    lines = log.read_text(encoding="utf-8").splitlines()
    assert len(lines) == 1
    assert lines[0].startswith("issue comment 875 --repo dsactivi-2/StepSales_v2 --body-file ")
    report = body_file.read_text(encoding="utf-8")
    assert report.startswith("## Backlog-Status – ")
    assert "| Stufe | prio:p0 | prio:p1 | ohne Priorität | Gesamt |" in report
    assert "| Jetzt dran | 1 | 0 | 0 | 1 |" in report
    assert "| Backlog 1 | 0 | 0 | 1 | 1 |" in report
    assert "| Backlog 2 | 0 | 1 | 0 | 1 |" in report
    assert "| ohne Stufe | 0 | 0 | 1 | 1 |" in report
    assert "### Blockierte Issues\n\n" in report
    assert "- #2 TEST Zwei – wartet auf #1" in report
    assert "- #5 TEST Fünf – wartet auf #2" in report
    assert "#3 " not in report.split("### Blockierte Issues")[1].split("###")[0]
    assert "| owner:adel | 1 |" in report
    assert "| owner:claude | 1 |" in report
    assert "| owner:denis | 1 |" in report
    assert "| ohne Owner | 1 |" in report
    # Das Berichts-Issue selbst und PRs zählen nicht mit.
    assert "TEST PR" not in report
    assert "Wöchentlicher Backlog-Status-Bericht" not in report


def test_read_errors_post_nothing(tmp_path: Path) -> None:
    for failure in ("FAKE_ISSUES_FAIL", "FAKE_COMMENTS_FAIL"):
        result, log, body_file = _run(tmp_path / failure, ISSUES, COMMENTS, **{failure: "1"})
        assert result.returncode != 0
        assert not log.exists()
        assert not body_file.exists()
