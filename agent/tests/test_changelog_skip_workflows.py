"""PRs, die nur CHANGELOG.md ändern: Tests und OpenCode-Reviews überspringen.

Die Bedingung wird je Job per ``if`` geprüft, nicht am Workflow-Trigger. So bleiben
Pflichtprüfungen als bestanden sichtbar. Bei Zweifel oder API-Fehler laufen die Jobs.
"""

from __future__ import annotations

import json
import os
import subprocess
from pathlib import Path

import pytest
import yaml

WORKFLOWS = Path(__file__).resolve().parents[2] / ".github" / "workflows"
ERWARTET = {
    "ci.yml": ["test"],
    "security.yml": ["dependencies", "code"],
    "dashboard.yml": ["check"],
    "commit-message-lint.yml": ["lint"],
    "test-coverage-comment.yml": ["coverage"],
    "opencode-review.yml": ["pruefen"],
    "opencode-doku-check.yml": ["doku-pruefen"],
    "opencode-tool-contract-check.yml": ["vertrag-pruefen"],
    "opencode-prompt-review.yml": ["prompt-review"],
    "opencode-pr-summary.yml": ["zusammenfassen"],
}
PFLICHTNAMEN = {
    "Tests und ruff (agent, n8n-Code-Nodes)",
    "Abhängigkeiten (pip-audit, npm audit)",
    "Code-Prüfung (ruff, Regelgruppe S)",
    "Secret-Scan (gitleaks)",
}
FAKE_GH = """#!/usr/bin/env bash
set -euo pipefail
printf '%s\\n' "$*" >> "$FAKE/aufrufe"
if [ -f "$FAKE/fehler" ]; then
  echo "API kaputt" >&2
  exit 50
fi
cat "$FAKE/antwort.json"
"""


def _workflow(name: str) -> dict:
    return yaml.safe_load((WORKFLOWS / name).read_text(encoding="utf-8"))


def _script(name: str) -> str:
    changed = _workflow(name)["jobs"]["changed"]
    return changed["steps"][0]["run"]


def _run(
    tmp_path: Path,
    script: str,
    antwort: object | None,
    *,
    event: str = "pull_request",
    fehler: bool = False,
) -> str:
    bin_dir = tmp_path / "bin"
    bin_dir.mkdir(exist_ok=True)
    (tmp_path / "aufrufe").unlink(missing_ok=True)
    gh = bin_dir / "gh"
    gh.write_text(FAKE_GH, encoding="utf-8")
    gh.chmod(0o755)
    (tmp_path / "antwort.json").write_text(
        antwort if isinstance(antwort, str) else json.dumps(antwort), encoding="utf-8"
    )
    if fehler:
        (tmp_path / "fehler").touch()
    output = tmp_path / "output"
    output.write_text("", encoding="utf-8")
    env = {
        "PATH": f"{bin_dir}{os.pathsep}{os.environ['PATH']}",
        "FAKE": str(tmp_path),
        "GITHUB_OUTPUT": str(output),
        "GH_REPO": "o/r",
        "EVENT": event,
        "PR_NR": "7" if event == "pull_request" else "",
        "GH_TOKEN": "x",
    }
    result = subprocess.run(  # noqa: S603
        ["bash", "-e", "-c", script], env=env, check=False, capture_output=True, text=True
    )
    assert result.returncode == 0, result.stderr
    return output.read_text(encoding="utf-8")


@pytest.mark.parametrize("name", sorted(ERWARTET))
def test_jobs_haben_die_skip_bedingung_und_pflichtnamen_bleiben(name: str) -> None:
    jobs = _workflow(name)["jobs"]
    assert "changed" in jobs
    for job_name in ERWARTET[name]:
        job = jobs[job_name]
        assert job["needs"] == "changed"
        condition = job["if"]
        assert "!cancelled()" in condition
        assert "needs.changed.outputs.nur_changelog != 'true'" in condition
    if name in {"ci.yml", "security.yml"}:
        namen = {job.get("name") for job in jobs.values()}
        assert PFLICHTNAMEN & namen
        if name == "security.yml":
            assert "if" not in jobs["secrets"] and "needs" not in jobs["secrets"]
            assert "pull_request:" in (WORKFLOWS / name).read_text(encoding="utf-8")


def test_alle_workflows_nutzen_denselben_pruefskript() -> None:
    skripte = {_script(name) for name in ERWARTET}
    assert len(skripte) == 1


@pytest.mark.parametrize("name", sorted(ERWARTET))
def test_nur_changelog_wird_erkannt(tmp_path: Path, name: str) -> None:
    script = _script(name)
    assert "nur_changelog=true\n" in _run(tmp_path, script, [[{"filename": "CHANGELOG.md"}]])


@pytest.mark.parametrize(
    ("antwort", "fehler"),
    [
        ([[{"filename": "CHANGELOG.md"}], [{"filename": "README.md"}]], False),
        ([[{"filename": "CHANGELOG.md"}, {"filename": "agent/src/x.py"}]], False),
        ([[{"filename": "CHANGELOG.md", "previous_filename": "README.md"}]], False),
        ([[]], False),
        ([[{"filename": "CHANGELOG.md"}]], True),
        ("kein json", False),
    ],
)
def test_zweifel_und_fehler_lassen_die_jobs_laufen(
    tmp_path: Path, antwort: object, fehler: bool
) -> None:
    text = _run(tmp_path, _script("ci.yml"), antwort, fehler=fehler)
    assert "nur_changelog=false\n" in text


def test_push_auf_main_und_dispatch_bleiben_false_ohne_api_aufruf(tmp_path: Path) -> None:
    script = _script("ci.yml")
    for event in ("push", "workflow_dispatch", "schedule"):
        text = _run(tmp_path, script, [[{"filename": "CHANGELOG.md"}]], event=event)
        assert "nur_changelog=false\n" in text
        assert not (tmp_path / "aufrufe").exists()
