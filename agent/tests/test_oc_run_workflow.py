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
  *pulls/7*)
    echo x >> "$LOG.sha"
    [ -z "$NEU" ] || [ "$(grep -c x "$LOG.sha")" -eq 1 ] || SHA=$NEU
    [ "$SHA" != "Fehler" ] || exit 1
    echo "$SHA" ;;
  *"actions/runs?head_sha=$SHA&event=pull_request"*) echo "$RUNS" ;;
  *runs/$BROKEN/rerun*) exit 1 ;;
  *) echo "$*" >> "$LOG" ;;
esac
"""
CI = "11 .github/workflows/ci.yml completed failure"
SECURITY = "12 .github/workflows/security.yml completed success"


def _oc_run(
    tmp_path: Path, sha: str, runs: list[str], broken: str = "-", neu: str = ""
) -> tuple[int, list[str]]:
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
        "NEU": neu,
        "RUNS": "\n".join(runs),
        "BROKEN": broken,
        "LOG": str(log),
    }
    script = textwrap.dedent(text.split("run: |\n")[1])
    result = subprocess.run(["bash", "-c", script], env=env, check=False)  # noqa: S603, S607
    return result.returncode, log.read_text(encoding="utf-8").splitlines()


@pytest.mark.parametrize(
    ("sha", "runs", "broken", "code", "rerun"),
    [
        ("abc", [CI, SECURITY], "-", 0, ["11", "12"]),
        ("abc", [CI, SECURITY], "11", 1, ["12"]),  # ein Fehlstart macht den Lauf rot
        ("abc", ["11 .github/workflows/ci.yml in_progress null", SECURITY], "-", 0, ["12"]),
        # PR des Bots: Läufe warten auf Freigabe
        ("abc", ["11 .github/workflows/ci.yml completed action_required"], "-", 1, []),
        ("abc", [], "-", 1, []),
        ("abc", [CI], "-", 1, ["11"]),  # Security fehlt: melden statt still auslassen
        ("", [CI], "-", 1, []),  # Fork: jq liefert nichts
    ],
)
def test_oc_run_repeats_the_checks_of_the_commit(
    tmp_path: Path, sha: str, runs: list[str], broken: str, code: int, rerun: list[str]
) -> None:
    # Nur Läufe des gelesenen Commits: ein Start auf dem Branch nähme auch spätere Pushes mit.
    calls = [f"api -X POST repos/o/r/actions/runs/{nr}/rerun" for nr in rerun]
    assert _oc_run(tmp_path, sha, runs, broken) == (code, calls)


def test_oc_run_stops_when_the_pr_moved_on(tmp_path: Path) -> None:
    """Ein Re-run des alten Commits bräche die Läufe des neuen ab."""
    assert _oc_run(tmp_path, "abc", [CI, SECURITY], neu="def") == (1, [])


def test_oc_run_names_an_unreadable_pr_head(tmp_path: Path, capfd: pytest.CaptureFixture) -> None:
    """Ein Lesefehler ist kein neuer Commit."""
    assert _oc_run(tmp_path, "abc", [CI, SECURITY], neu="Fehler") == (1, [])
    assert "nicht lesbar" in capfd.readouterr().out


def test_required_ci_has_no_path_filter() -> None:
    """#916: Der Pflicht-Check muss bei jedem PR laufen, sonst wartet GitHub für immer."""
    head = (WORKFLOWS / "ci.yml").read_text(encoding="utf-8").split("\npermissions:")[0]
    assert "pull_request:" in head and "paths" not in head
