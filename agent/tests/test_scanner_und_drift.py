"""Auto-Scanner lässt automatische Tickets aus; der n8n-Abgleich ist nie leer grün."""

from __future__ import annotations

import json
import os
import re
import subprocess
import textwrap
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
WORKFLOWS = ROOT / ".github" / "workflows"


def test_scanner_skips_automated_and_owned_issues() -> None:
    text = (WORKFLOWS / "opencode-auto-issues.yml").read_text(encoding="utf-8")
    match = re.search(r"kandidaten=\$\(jq -c '(.*?)' <<< \"\$issues\"\)", text, re.S)
    assert match

    def issue(number: int, title: str, *labels: str) -> dict:
        return {"number": number, "title": title, "labels": [{"name": n} for n in labels]}

    issues = [
        issue(1, "Live-Status", "prio:sofort"),
        issue(2, "Dependency Dashboard"),
        issue(3, "[Task] Live-Status erweitern"),
        issue(4, "[Task] Entscheidung", "owner:denis"),
        issue(5, "[Task] Läuft schon", "in-work"),
    ]
    out = subprocess.run(
        ["jq", "-c", match[1]], input=json.dumps(issues), capture_output=True, text=True, check=True
    )
    assert [i["number"] for i in json.loads(out.stdout)] == [3]


def _read_ids(tmp_path: Path, readme: str) -> subprocess.CompletedProcess[str]:
    text = (WORKFLOWS / "n8n-drift-check.yml").read_text(encoding="utf-8")
    step = text.split("- name: Workflow-IDs aus README lesen", 1)[1].split("- name:", 1)[0]
    script = textwrap.dedent(step.split("run: |\n", 1)[1])
    target = tmp_path / "n8n" / "workflows" / "README.md"
    target.parent.mkdir(parents=True)
    target.write_text(readme, encoding="utf-8")
    env = {**os.environ, "RUNNER_TEMP": str(tmp_path)}
    return subprocess.run(
        ["bash", "-c", script], cwd=tmp_path, env=env, capture_output=True, text=True, check=False
    )


def test_drift_check_fails_when_nothing_is_compared(tmp_path: Path) -> None:
    result = _read_ids(tmp_path, "| StepSales – Alert | `0ClyhKXnoYzqQi3D` | Cron |\n")
    assert result.returncode == 1
    assert "::error::" in result.stdout


def test_drift_check_continues_with_ids(tmp_path: Path) -> None:
    assert _read_ids(tmp_path, "| 12 | Alert | Cron |\n").returncode == 0
