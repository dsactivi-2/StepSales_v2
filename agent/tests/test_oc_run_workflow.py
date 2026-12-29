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
  *pulls/7/files*) echo "$FILES" ;;
  *pulls/7*) echo "$BRANCH" ;;
  *$BROKEN/dispatches*) exit 1 ;;
  *) echo "$*" >> "$LOG" ;;
esac
"""


@pytest.mark.parametrize(
    ("branch", "files", "broken", "code", "started"),
    [
        ("fix/1-x", "agent/a.py", "keiner", 0, 4),
        ("fix/1-x", "agent/a.py", "website.yml", 1, 3),  # ein Fehlstart macht den Lauf rot
        ("", "agent/a.py", "keiner", 1, 0),  # Fork: jq liefert nichts
        # geänderte Abläufe laufen nicht mit
        ("fix/1-x", "agent/a.py\n.github/workflows/ci.yml", "keiner", 1, 0),
    ],
)
def test_oc_run_starts_the_checks(
    tmp_path: Path, branch: str, files: str, broken: str, code: int, started: int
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
        "BRANCH": branch,
        "FILES": files,
        "BROKEN": broken,
        "LOG": str(log),
    }
    script = textwrap.dedent(text.split("run: |\n")[1])
    result = subprocess.run(["bash", "-c", script], env=env, check=False)  # noqa: S603, S607
    assert result.returncode == code
    lines = log.read_text(encoding="utf-8").splitlines()
    assert len(lines) == started
    assert all("ref=fix/1-x" in line for line in lines)


def test_required_ci_has_no_path_filter() -> None:
    """#916: Der Pflicht-Check muss bei jedem PR laufen, sonst wartet GitHub für immer."""
    head = (WORKFLOWS / "ci.yml").read_text(encoding="utf-8").split("\npermissions:")[0]
    assert "pull_request:" in head and "paths" not in head
