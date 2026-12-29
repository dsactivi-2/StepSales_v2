"""``/oc run``: das Skript aus dem Workflow läuft hier gegen ein nachgestelltes ``gh``."""

from __future__ import annotations

import os
import subprocess
import textwrap
from pathlib import Path

import pytest

WORKFLOWS = Path(__file__).resolve().parents[2] / ".github" / "workflows"
FAKE_GH = """#!/usr/bin/env bash
case "$*" in
  *pulls/7*) echo "$SHA" ;;
  *"actions/runs?head_sha=$SHA&event=pull_request"*) echo "$RUNS" ;;
  *runs/$BROKEN/rerun*) exit 1 ;;
  *) echo "$*" >> "$LOG" ;;
esac
"""
CI = "11 .github/workflows/ci.yml completed failure"
SECURITY = "12 .github/workflows/security.yml completed success"


@pytest.mark.parametrize(
    ("sha", "runs", "broken", "code", "rerun"),
    [
        ("abc", [CI, SECURITY], "-", 0, ["11", "12"]),
        ("abc", [CI, SECURITY], "11", 1, ["12"]),  # ein Fehlstart macht den Lauf rot
        ("abc", ["11 .github/workflows/ci.yml in_progress null", SECURITY], "-", 0, ["12"]),
        # PR des Bots: Läufe warten auf Freigabe
        ("abc", ["11 .github/workflows/ci.yml completed action_required"], "-", 1, []),
        ("abc", [], "-", 1, []),
        ("", [CI], "-", 1, []),  # Fork: jq liefert nichts
    ],
)
def test_oc_run_repeats_the_checks_of_the_commit(
    tmp_path: Path, sha: str, runs: list[str], broken: str, code: int, rerun: list[str]
) -> None:
    text = (WORKFLOWS / "oc-run.yml").read_text(encoding="utf-8")
    gh = tmp_path / "gh"
    gh.write_text(FAKE_GH, encoding="utf-8")
    gh.chmod(0o755)
    log = tmp_path / "log"
    log.touch()
    env = {
        "PATH": f"{tmp_path}{os.pathsep}{os.environ['PATH']}",
        "GITHUB_REPOSITORY": "o/r",
        "PR_NUMBER": "7",
        "SHA": sha,
        "RUNS": "\n".join(runs),
        "BROKEN": broken,
        "LOG": str(log),
    }
    script = textwrap.dedent(text.split("run: |\n")[1])
    result = subprocess.run(["bash", "-c", script], env=env, check=False)  # noqa: S603, S607
    assert result.returncode == code
    # Nur Läufe des gelesenen Commits: ein Start auf dem Branch nähme auch spätere Pushes mit.
    assert log.read_text(encoding="utf-8").splitlines() == [
        f"api -X POST repos/o/r/actions/runs/{nr}/rerun" for nr in rerun
    ]


def test_required_ci_has_no_path_filter() -> None:
    """#916: Der Pflicht-Check muss bei jedem PR laufen, sonst wartet GitHub für immer."""
    head = (WORKFLOWS / "ci.yml").read_text(encoding="utf-8").split("\npermissions:")[0]
    assert "pull_request:" in head and "paths" not in head
