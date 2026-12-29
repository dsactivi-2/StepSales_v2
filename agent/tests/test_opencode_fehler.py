"""Scheitert OpenCode, muss der Grund sichtbar sein. GitHub startet Schritte mit ``bash -e``."""

from __future__ import annotations

import os
import subprocess
import textwrap
from pathlib import Path

import pytest

WORKFLOWS = Path(__file__).resolve().parents[2] / ".github" / "workflows"
FILES = sorted(
    p.name
    for p in WORKFLOWS.glob("opencode*.yml")
    if "opencode run --format json" in p.read_text(encoding="utf-8")
)
ERROR = '{"type":"error","error":{"name":"APIError","data":{"message":"Guthaben\\nleer"}}}'


def _run(tmp_path: Path, name: str, line: str, code: int) -> subprocess.CompletedProcess[str]:
    before, after = (
        (WORKFLOWS / name).read_text(encoding="utf-8").split("opencode run --format json")
    )
    script = before.split("run: |\n")[-1] + "opencode run --format json" + after.split("\n\n")[0]
    fake = tmp_path / "opencode"
    fake.write_text(f"#!/bin/sh\nprintf '%s\\n' '{line}'\nexit {code}\n", encoding="utf-8")
    fake.chmod(0o755)
    (tmp_path / "aus").mkdir()
    for order in ("auftrag.md", "review-auftrag.md"):
        (tmp_path / order).touch()
    env = {
        "PATH": f"{tmp_path}{os.pathsep}{os.environ['PATH']}",
        "RUNNER_TEMP": str(tmp_path),
        "OPENROUTER_API_KEY": "",
        "MODELL": "m",
        "MODUS": "ask",
    }
    return subprocess.run(  # noqa: S603
        ["bash", "-e", "-c", textwrap.dedent(script)],  # noqa: S607
        env=env,
        check=False,
        capture_output=True,
        text=True,
    )


def test_all_nine_workflows_are_covered() -> None:
    assert len(FILES) == 9


@pytest.mark.parametrize("name", FILES)
def test_failure_stays_red_and_names_the_reason(tmp_path: Path, name: str) -> None:
    # Eine abgebrochene Zeile (Absturz beim Schreiben) darf den Grund davor nicht verschlucken.
    result = _run(tmp_path, name, ERROR + '\n{"type":"te', 3)
    assert result.returncode == 3
    answer = tmp_path / "aus" / "antwort.md"
    text = answer.read_text(encoding="utf-8") if answer.exists() else result.stdout
    # Ein Umbruch darf die Protokollzeile nicht abschneiden; in der Antwort stört er nicht.
    if answer.exists():
        text = " ".join(text.split())
    assert "Guthaben leer" in text


@pytest.mark.parametrize("name", FILES)
def test_success_stays_green(tmp_path: Path, name: str) -> None:
    result = _run(tmp_path, name, '{"type":"text","part":{"text":"alles gut"}}', 0)
    assert result.returncode == 0, result.stderr
    assert any("alles gut" in p.read_text(encoding="utf-8") for p in tmp_path.rglob("*.md"))


@pytest.mark.parametrize(
    ("answer", "code", "issue"),
    [
        ("VOLLSTAENDIG", 0, False),
        ("| §6-Regel | Fehlende Datei | Was fehlt |", 0, True),
        ("FEHLER", 1, False),  # Modell ohne Antwort: kein Fehlalarm als Ticket (#976)
        ("**Fehler:** Kein Ergebnis.", 1, False),
    ],
)
def test_post_merge_check_opens_an_issue_only_for_a_table(
    tmp_path: Path, answer: str, code: int, issue: bool
) -> None:
    text = (WORKFLOWS / "opencode-post-merge-doku.yml").read_text(encoding="utf-8")
    script = text.split("- name: Bei Lücken Issue erstellen")[1].split("run: |\n")[1]
    fake = tmp_path / "gh"
    fake.write_text(f"#!/bin/sh\ntouch '{tmp_path}/angelegt'\n", encoding="utf-8")
    fake.chmod(0o755)
    (tmp_path / "ergebnis.md").write_text(answer + "\n", encoding="utf-8")
    result = subprocess.run(  # noqa: S603
        ["bash", "-e", "-c", textwrap.dedent(script)],  # noqa: S607
        env={
            "PATH": f"{tmp_path}{os.pathsep}{os.environ['PATH']}",
            "RUNNER_TEMP": str(tmp_path),
            "SHA": "0123456789",
            "LAUF": "x",
        },
        check=False,
        capture_output=True,
        text=True,
    )
    assert result.returncode == code, result.stderr
    assert (tmp_path / "angelegt").exists() is issue
    # Rot ohne Ticket: Die Antwort muss im Protokoll stehen, sonst ginge ein Hinweis verloren.
    assert code == 0 or f"> {answer}" in result.stdout
