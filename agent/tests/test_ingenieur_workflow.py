"""Ingenieur-Agent (#844, ADR-0048): Rechte getrennt, nichts Internes im öffentlichen Protokoll."""

from __future__ import annotations

import json
import os
import re
import subprocess
import textwrap
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]
TEXT = (ROOT / ".github/workflows/ingenieur-diagnose.yml").read_text(encoding="utf-8")
READ, WRITE = TEXT.split("\n  diagnose:\n")[1].split("\n  vorschlagen:\n")
ORDER = "wh-testab-testcd-f"
INTERNAL = "TEST interne Diagnose"


def _script(job: str, name: str) -> str:
    step = re.split(r"\n      - ", job.split(f"- name: {name}\n")[1])[0]
    return textwrap.dedent(step.split("        run: |\n")[1])


def _bash(script: str, tmp_path: Path, **env: str) -> subprocess.CompletedProcess[str]:
    return subprocess.run(  # noqa: S603
        ["bash", "-e", "-c", script],  # noqa: S607
        cwd=tmp_path / "repo",
        env={
            "PATH": f"{tmp_path / 'bin'}{os.pathsep}{os.environ['PATH']}",
            "HOME": str(tmp_path),
            "RUNNER_TEMP": str(tmp_path),
            "GITHUB_OUTPUT": str(tmp_path / "output"),
            "GITHUB_EVENT_PATH": str(tmp_path / "event.json"),
            **env,
        },
        check=False,
        capture_output=True,
        text=True,
    )


def _git(folder: Path, *args: str) -> str:
    return subprocess.run(  # noqa: S603
        ["git", *args],  # noqa: S607
        cwd=folder,
        check=True,
        capture_output=True,
        text=True,
    ).stdout


def _repo(tmp_path: Path) -> Path:
    """Repo mit einem lokalen Ersatz für GitHub und einem Ordner für Ersatzprogramme."""
    (tmp_path / "bin").mkdir()
    remote, repo = tmp_path / "remote.git", tmp_path / "repo"
    _git(tmp_path, "init", "--quiet", "--bare", str(remote))
    _git(tmp_path, "init", "--quiet", "--initial-branch=main", str(repo))
    (repo / ".github").mkdir()
    (repo / ".github/ci.yml").write_text("alt\n", encoding="utf-8")
    (repo / "code.ts").write_text("alt\n", encoding="utf-8")
    _git(repo, "add", "code.ts", ".github/ci.yml")
    _git(repo, "-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-qm", "alt")
    _git(repo, "remote", "add", "origin", str(remote))
    _git(repo, "push", "--quiet", "origin", "main")
    return repo


def _fake(tmp_path: Path, name: str, body: str) -> None:
    path = tmp_path / "bin" / name
    path.write_text(f"#!/bin/sh\n{body}\n", encoding="utf-8")
    path.chmod(0o755)


def test_model_and_write_access_are_separate() -> None:
    assert "\npermissions: {}\n" in TEXT
    assert "    permissions:\n      contents: read\n    outputs:" in READ
    assert "write" not in READ.split("    steps:")[0]
    assert "persist-credentials: false" in READ
    assert "opencode run" not in WRITE
    # Der Schreibjob kennt weder den Rückweg noch einen Modellschlüssel.
    assert set(re.findall(r"secrets\.(\w+)", WRITE)) == {"OPENCODE_PUSH_TOKEN"}
    # Der Modellschritt bekommt nur den Schlüssel des Modells.
    model = READ.split("- name: OpenCode (nur lesen")[1].split("\n      - name:")[0]
    assert set(re.findall(r"secrets\.(\w+)", model)) == {"OPEN_ROUTER_API_KEY"}
    # Keine Shell für das Modell; das vertraute Skript liegt außerhalb seines Arbeitsordners.
    assert "'.permission.bash = \"deny\"' .github/opencode.json" in READ
    config = json.loads((ROOT / ".github/opencode.json").read_text(encoding="utf-8"))
    assert next(iter(config["permission"].items())) == ("*", "deny")
    assert READ.count('node "$RUNNER_TEMP/fest/scripts/engineer-run.mjs"') == 2
    assert READ.index("cp -R dashboard/src") < READ.index("opencode run")


def test_never_merges_and_starts_only_by_dispatch_on_main() -> None:
    assert "gh pr merge" not in TEXT
    assert "--auto" not in TEXT
    triggers = TEXT.split("'on':\n")[1].split("\npermissions:")[0]
    assert re.findall(r"^  (\w+):", triggers, re.MULTILINE) == ["workflow_dispatch"]
    assert "github.ref == 'refs/heads/main' &&" in READ
    assert 'contains(fromJSON(\'["dsactivi-2","adelddev"]\'), github.actor)' in READ


def test_nothing_internal_is_published() -> None:
    # Eingaben landen über run-name, env und Ausdrücke im öffentlichen Protokoll.
    assert "inputs.auftrag }}" not in TEXT
    assert "github.event.inputs" not in TEXT
    assert "GITHUB_STEP_SUMMARY" not in TEXT
    assert re.findall(r"path: \$\{\{ runner\.temp \}\}/(\S+)", READ) == ["aenderung.patch"]
    assert re.findall(r"^run-name: (.+)$", TEXT, re.MULTILINE) == ["Ingenieur-Agent"]


def test_off_without_secrets_and_the_id_is_masked(tmp_path: Path) -> None:
    _repo(tmp_path)
    (tmp_path / "event.json").write_text(json.dumps({"inputs": {"auftrag": ORDER}}))
    script = _script(READ, "Kennung maskieren und Einrichtung prüfen")
    names = ("ACCESS_CLIENT_ID", "ACCESS_CLIENT_SECRET", "ENGINEER_DIAGNOSIS_SECRET")
    keys = dict.fromkeys((*names, "OPENROUTER_API_KEY"), "TEST")
    off = _bash(script, tmp_path, **{**keys, "AGENT_KEY": "", "ENGINEER_DIAGNOSIS_SECRET": ""})
    assert off.returncode == 0, off.stderr
    assert off.stdout.startswith(f"::add-mask::{ORDER}\n")
    assert not (tmp_path / "output").exists()
    assert READ.count("if: steps.bereit.outputs.ja == 'true'") == 4
    no_access = {**keys, "ACCESS_CLIENT_ID": "", "ACCESS_CLIENT_SECRET": ""}
    assert _bash(script, tmp_path, **no_access, AGENT_KEY="").returncode == 0
    assert not (tmp_path / "output").exists()
    # Service-Token von Access oder eigener Schlüssel (#847).
    for env in ({**keys, "AGENT_KEY": ""}, {**no_access, "AGENT_KEY": "TEST"}):
        on = _bash(script, tmp_path, **env)
        assert on.returncode == 0, on.stderr
        assert (tmp_path / "output").read_text() == "ja=true\n"
        (tmp_path / "output").unlink()


def test_model_output_stays_out_of_the_log(tmp_path: Path) -> None:
    repo = _repo(tmp_path)
    (tmp_path / "auftrag.md").touch()
    script = _script(READ, "OpenCode (nur lesen und Dateien ändern)")
    _fake(tmp_path, "opencode", f"echo '{INTERNAL}'; echo '{INTERNAL}' >&2; echo neu > code.ts")
    good = _bash(script, tmp_path, OPENROUTER_API_KEY="TEST-KEY")
    assert good.returncode == 0, good.stderr
    assert INTERNAL not in good.stdout + good.stderr
    assert "+neu" in (tmp_path / "aenderung.patch").read_text(encoding="utf-8")
    assert (repo / "code.ts").read_text(encoding="utf-8") == "neu\n"
    _fake(tmp_path, "opencode", f"echo '{INTERNAL}' >&2; exit 3")
    failed = _bash(script, tmp_path, OPENROUTER_API_KEY="TEST-KEY")
    assert failed.returncode == 1
    assert INTERNAL not in failed.stdout + failed.stderr
    _fake(tmp_path, "opencode", "echo TEST-KEY")
    assert _bash(script, tmp_path, OPENROUTER_API_KEY="TEST-KEY").returncode == 1


def test_pull_request_is_a_neutral_draft_without_github_files(tmp_path: Path) -> None:
    repo = _repo(tmp_path)
    (repo / "code.ts").write_text("neu\n", encoding="utf-8")
    (repo / ".github/ci.yml").write_text("neu\n", encoding="utf-8")
    (tmp_path / "aus").mkdir()
    (tmp_path / "aus/aenderung.patch").write_text(_git(repo, "diff"), encoding="utf-8")
    _git(repo, "checkout", "--quiet", "--", "code.ts", ".github/ci.yml")
    _fake(tmp_path, "gh", f"echo \"$@\" >> '{tmp_path}/gh.log'")
    script = _script(WRITE, "Branch und Pull Request")
    env = {
        "GH_TOKEN": "TEST",
        "PUSH_TOKEN": "",
        "GH_REPO": "example/repo",
        "BRANCH": "diagnose/4711",
    }
    result = _bash(script, tmp_path, **env)
    assert result.returncode == 0, result.stderr
    remote = tmp_path / "remote.git"
    assert _git(remote, "diff", "--name-only", "main", "diagnose/4711") == "code.ts\n"
    calls = (tmp_path / "gh.log").read_text(encoding="utf-8").splitlines()
    assert calls[0].startswith("pr create --draft --base main --head diagnose/4711 ")
    assert [c.split()[2] for c in calls[1:]] == ["ci.yml", "security.yml", "dashboard.yml"]
    body = (tmp_path / "pr-body.md").read_text(encoding="utf-8")
    assert "Gemergt wird nur von Hand." in body
    assert not re.search(r"wh-|https?://|\d{4}-\d{2}", body)
    # Neustart mit neuem Patch: eigener Branch, der erste bleibt unverändert.
    assert "BRANCH: diagnose/${{ github.run_id }}-${{ github.run_attempt }}\n" in TEXT
    before = _git(remote, "rev-parse", "diagnose/4711")
    _git(repo, "checkout", "--quiet", "main")
    (repo / "code.ts").write_text("anders\n", encoding="utf-8")
    (tmp_path / "aus/aenderung.patch").write_text(_git(repo, "diff"), encoding="utf-8")
    _git(repo, "checkout", "--quiet", "--", "code.ts")
    again = _bash(script, tmp_path, **{**env, "BRANCH": "diagnose/4711-2"})
    assert again.returncode == 0, again.stderr
    assert _git(remote, "show", "diagnose/4711-2:code.ts") == "anders\n"
    assert _git(remote, "rev-parse", "diagnose/4711") == before


@pytest.mark.parametrize(
    ("found", "code", "kept"),
    [("echo 0", 1, False), ("echo 1", 0, True), ("exit 1", 1, True)],
    ids=["kein PR", "PR trotz Fehler da", "nicht lesbar"],
)
def test_failed_pull_request_deletes_only_an_unused_branch(
    tmp_path: Path, found: str, code: int, kept: bool
) -> None:
    repo = _repo(tmp_path)
    (repo / "code.ts").write_text("neu\n", encoding="utf-8")
    (tmp_path / "aus").mkdir()
    (tmp_path / "aus/aenderung.patch").write_text(_git(repo, "diff"), encoding="utf-8")
    _git(repo, "checkout", "--quiet", "--", "code.ts")
    _fake(tmp_path, "sleep", f"echo sleep $1 >> '{tmp_path}/gh.log'")
    log = f"echo \"$@\" >> '{tmp_path}/gh.log'"
    _fake(tmp_path, "gh", f'{log}; case "$2" in create) exit 1;; list) {found};; esac')
    result = _bash(
        _script(WRITE, "Branch und Pull Request"),
        tmp_path,
        GH_REPO="example/repo",
        BRANCH="diagnose/4711-1",
    )
    assert result.returncode == code, result.stderr
    calls = (tmp_path / "gh.log").read_text(encoding="utf-8").splitlines()
    # Erst warten, dann nachsehen: Ein neuer Pull Request kann in der Liste noch fehlen.
    assert [c.split()[:2] for c in calls[:3]] == [["pr", "create"], ["sleep", "15"], ["pr", "list"]]
    assert len(calls) == (6 if code == 0 else 3)  # mit Pull Request laufen auch die drei Prüfungen
    branches = _git(tmp_path / "remote.git", "branch", "--format=%(refname:short)").split()
    assert branches == (["diagnose/4711-1", "main"] if kept else ["main"])
