"""Gemergter PR schließt verknüpfte Issues und entlastet offene geschützte Tickets."""

from __future__ import annotations

import json
import os
import subprocess
import textwrap
from pathlib import Path

import pytest

WORKFLOW = Path(__file__).resolve().parents[2] / ".github" / "workflows" / "pr-close-issue.yml"
FAKE_GH = """#!/usr/bin/env bash
set -euo pipefail
if [ "$1" = issue ] && [ "$2" = view ]; then
  [ ! -f "$FAKE/fail-view-$3" ]
  cat "$FAKE/issue-$3.json" 2>/dev/null ||
    printf '{"state":"OPEN","title":"[Task] Normal","labels":[]}\\n'
elif [ "$1" = issue ] && [ "$2" = close ]; then
  echo "close $3 ${*:4}" >> "$FAKE/log"
  [ ! -f "$FAKE/fail-$3" ]
elif [ "$1" = issue ] && [ "$2" = edit ]; then
  echo "edit $3 ${*:4}" >> "$FAKE/log"
  [ ! -f "$FAKE/fail-edit-$3" ]
elif [ "$1" = issue ] && [ "$2" = comment ]; then
  echo "comment $3 ${*:4}" >> "$FAKE/log"
  [ ! -f "$FAKE/fail-comment-$3" ]
elif [ "$1" = workflow ] && [ "$2" = run ]; then
  echo "workflow run ${*:3}" >> "$FAKE/log"
  [ ! -f "$FAKE/fail-workflow" ]
else
  echo "unerwartet: $*" >&2
  exit 2
fi
"""


def _run(
    tmp_path: Path,
    body: str,
    issues: dict[str, dict] | None = None,
    fail: list[str] | None = None,
) -> tuple[int, list[str]]:
    script = textwrap.dedent(WORKFLOW.read_text(encoding="utf-8").split("run: |\n")[1])
    gh = tmp_path / "gh"
    gh.write_text(FAKE_GH, encoding="utf-8")
    gh.chmod(0o755)
    for nr, info in (issues or {}).items():
        (tmp_path / f"issue-{nr}.json").write_text(json.dumps(info), encoding="utf-8")
    for nr in fail or []:
        (tmp_path / f"fail-{nr}").write_text("", encoding="utf-8")
    env = {
        "PATH": f"{tmp_path}{os.pathsep}{os.environ['PATH']}",
        "FAKE": str(tmp_path),
        "GH_REPO": "dsactivi-2/StepSales_v2",
        "PR_NR": "42",
        "PR_BODY": body,
    }
    result = subprocess.run(["bash", "-c", script], env=env, check=False)  # noqa: S603, S607
    log = tmp_path / "log"
    return result.returncode, log.read_text(encoding="utf-8").splitlines() if log.exists() else []


def test_workflow_laeuft_nur_bei_gemergtem_pr_und_darf_issues_schreiben() -> None:
    text = WORKFLOW.read_text(encoding="utf-8")
    assert "pull_request:\n    types: [closed]" in text
    assert "    if: github.event.pull_request.merged\n" in text
    assert "permissions: {}\n" in text
    assert "issues: write" in text
    assert "actions: write" in text
    assert "contents: write" not in text and "pull-requests: write" not in text


@pytest.mark.parametrize(
    ("body", "issues", "fail", "closed", "returncode"),
    [
        ("Closes #7", {}, [], ["7"], 0),
        ("Fixes #5, resolves #6\nCloses: #7", {}, [], ["5", "6", "7"], 0),
        ("Siehe #7 und #8", {}, [], [], 0),
        ("prefix #12", {}, [], [], 0),
        ("nonfixes #12\nCloses #14", {}, [], ["14"], 0),
        ("Closes #9", {"9": {"state": "CLOSED"}}, [], [], 0),
        ("Closes #13\nFixes #14", {}, ["13"], ["13", "14"], 1),
    ],
)
def test_verknuepfte_issues_werden_nur_bei_wortgrenze_geschlossen(
    tmp_path: Path,
    body: str,
    issues: dict[str, dict],
    fail: list[str],
    closed: list[str],
    returncode: int,
) -> None:
    code, lines = _run(tmp_path, body, issues, fail)
    assert code == returncode
    assert [line.split()[1] for line in lines if line.startswith("close ")] == closed
    assert all("weil PR #42 gemergt wurde" in line for line in lines if line.startswith("close "))


@pytest.mark.parametrize(
    "info",
    [
        {"state": "OPEN", "title": "[Epic] Großes Ziel", "labels": []},
        {
            "state": "OPEN",
            "title": "[Task] Etwas umsetzen",
            "labels": [{"name": "owner:denis"}],
        },
        {
            "state": "OPEN",
            "title": "[Entscheidung] Etwas klären",
            "labels": [{"name": "type:decision"}],
        },
    ],
)
def test_geschuetzte_issues_werden_durch_closes_nicht_geschlossen(
    tmp_path: Path, info: dict
) -> None:
    code, lines = _run(tmp_path, "Closes #7", {"7": info})
    assert code == 0
    assert lines == []


def test_teil_von_entfernt_jetzt_dran_und_startet_die_naechste_stufe(tmp_path: Path) -> None:
    info = {
        "state": "OPEN",
        "title": "[Epic] Großes Ziel",
        "labels": [{"name": "Jetzt dran"}],
    }
    code, lines = _run(tmp_path, "Teil von #8", {"8": info})
    assert code == 0
    assert lines[0] == "edit 8 --remove-label Jetzt dran"
    assert lines[1].startswith("comment 8 ")
    assert "bleibt offen" in lines[1]
    assert "Backlog-Stufe" in lines[1]
    assert lines[2] == "workflow run backlog-stufen.yml --repo dsactivi-2/StepSales_v2"


@pytest.mark.parametrize(
    ("body", "info"),
    [
        (
            "Teil von #8",
            {
                "state": "OPEN",
                "title": "[Task] Normal",
                "labels": [{"name": "Jetzt dran"}],
            },
        ),
        (
            "Teil von #8",
            {"state": "OPEN", "title": "[Epic] Großes Ziel", "labels": []},
        ),
        (
            "Teil von #8",
            {"state": "CLOSED", "title": "[Epic] Großes Ziel", "labels": [{"name": "Jetzt dran"}]},
        ),
        (
            "Anteil von #8",
            {
                "state": "OPEN",
                "title": "[Epic] Großes Ziel",
                "labels": [{"name": "Jetzt dran"}],
            },
        ),
    ],
)
def test_teil_von_laesst_andere_tickets_und_treffer_unberuehrt(
    tmp_path: Path, body: str, info: dict
) -> None:
    code, lines = _run(tmp_path, body, {"8": info})
    assert code == 0
    assert lines == []


def test_closes_und_teil_von_im_selben_pr(tmp_path: Path) -> None:
    issues = {
        "7": {"state": "OPEN", "title": "[Bug] Normal", "labels": []},
        "8": {
            "state": "OPEN",
            "title": "[Task] Für Denis",
            "labels": [{"name": "owner:denis"}, {"name": "Jetzt dran"}],
        },
    }
    code, lines = _run(tmp_path, "Closes #7\nTeil von #8", issues)
    assert code == 0
    assert [line.split()[0] for line in lines] == ["close", "edit", "comment", "workflow"]
    assert lines[0].startswith("close 7 ")
    assert lines[1] == "edit 8 --remove-label Jetzt dran"
    assert lines[2].startswith("comment 8 ")
    assert lines[3] == "workflow run backlog-stufen.yml --repo dsactivi-2/StepSales_v2"
