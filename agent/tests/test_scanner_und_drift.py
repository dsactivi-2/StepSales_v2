"""Auto-Scanner lässt automatische Tickets aus; der n8n-Abgleich ist nie leer grün."""

from __future__ import annotations

import json
import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
WORKFLOWS = ROOT / ".github" / "workflows"
N8N = ROOT / "n8n" / "workflows"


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


def _drift(tmp_path: Path, workflows: list[dict], cursor: str | None = None):
    live = tmp_path / "live.json"
    live.write_text(json.dumps({"data": workflows, "nextCursor": cursor}), encoding="utf-8")
    script = N8N / "scripts" / "versions_drift.py"
    return subprocess.run(
        [sys.executable, "-I", str(script), str(live), str(N8N / "README.md")],
        capture_output=True,
        text=True,
        check=False,
    )


def _recorded() -> list[dict]:
    rows = re.findall(
        r"^\| ([^|]+?) \| `([0-9a-f]{8}-[0-9a-f-]{27})` \|",
        (N8N / "README.md").read_text(encoding="utf-8"),
        re.M,
    )
    return [{"name": f"StepSales – {n}", "versionId": v, "active": True} for n, v in rows]


def test_drift_check_compares_every_recorded_workflow(tmp_path: Path) -> None:
    workflows = _recorded()
    assert len(workflows) >= 21
    result = _drift(tmp_path, [*workflows, {"name": "Fremd", "versionId": "x", "active": True}])
    assert result.returncode == 0, result.stdout + result.stderr
    assert f"Verglichen: {len(workflows)} Workflows" in result.stdout


def test_drift_check_reports_changed_missing_and_unknown(tmp_path: Path) -> None:
    changed, missing, *rest = _recorded()
    new = {"name": "StepSales – Neu", "versionId": "x", "active": True}
    archived = {**missing, "isArchived": True}
    result = _drift(tmp_path, [{**changed, "versionId": "anders"}, archived, *rest, new])
    assert result.returncode == 1
    assert "Abweichungen: 3" in result.stdout
    for word in ("in n8n geändert", "archiviert", "fehlt in der README"):
        assert word in result.stdout


def test_drift_check_is_never_green_without_comparison(tmp_path: Path) -> None:
    assert _drift(tmp_path, []).returncode == 2
    assert _drift(tmp_path, _recorded(), cursor="weiter").returncode == 2
