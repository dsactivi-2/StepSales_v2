"""Fehler-Meldung (#895): Ein Abbruch in „Zahlung“ wird gemeldet und stoppt die Anrufe nie.

Alle Daten fiktiv.
"""

from __future__ import annotations

import re
from typing import Any

import pytest
from n8n_code import config_rows, extract_js, first_json, load_src, run_node

SRC = load_src("fehler-meldung.ts")
WORKFLOW = {"id": "x", "name": "StepSales – Zahlung"}
EVENT = {
    "execution": {
        "id": "231",
        "url": "https://n8n.example/execution/231",
        "error": {"message": "Invalid email: kunde@example.com"},
        "lastNodeExecuted": "Invoice: create",
    },
    "workflow": WORKFLOW,
}


def _entry(event: dict[str, Any], now: str = "2026-12-29T10:00:00+01:00") -> dict[str, Any]:
    return first_json(
        run_node(
            extract_js(SRC, "Build entry"),
            nodes={"On workflow error": [event]},
            now=now,
        )
    )


def test_entry_is_critical_and_without_error_text() -> None:
    out = _entry(EVENT)
    assert out["Kurztext"] == "Zahlung abgebrochen · Lauf 231"
    assert (out["Stufe"], out["Quelle"]) == ("critical", "n8n")
    assert out["Workflow"] == "StepSales – Zahlung"
    assert out["Ausführungs-ID"] == "231"
    assert "Invoice: create" in out["Meldung"]
    assert "Lauf 231" in out["Meldung"]
    assert "https://" not in str(out)
    assert "example.com" not in str(out)  # Fehlertext kann Kundendaten enthalten


def test_trigger_error_without_execution_still_reports() -> None:
    out = _entry({"trigger": {"error": {"message": "x"}, "mode": "trigger"}, "workflow": WORKFLOW})
    assert out["Kurztext"] == "Zahlung abgebrochen · 29.12.2026 10:00:00.000"
    assert out["Ausführungs-ID"] == ""


@pytest.mark.parametrize("name", ["Zahlung", "Nach Zahlung", "Angaben-Formular"])
def test_errors_without_execution_in_same_second_stay_separate(name: str) -> None:
    event = {"workflow": {"id": "x", "name": f"StepSales – {name}"}}
    keys = [_entry(event, f"2026-12-29T10:00:00.{ms}+01:00")["Kurztext"] for ms in ("001", "002")]
    assert keys == [f"{name} abgebrochen · 29.12.2026 10:00:00.{ms}" for ms in ("001", "002")]


@pytest.mark.parametrize("name", ["Nach Zahlung", "Angaben-Formular"])
def test_new_abort_after_done_entry_is_alerted_on_same_day(name: str) -> None:
    """P1 aus #1087: Lauf B darf nicht in der erledigten Zeile von Lauf A verschwinden."""
    table: dict[str, dict[str, Any]] = {}

    def abort(run_id: str, now: str) -> dict[str, Any]:
        """Wie der Airtable-Upsert über Kurztext: Nicht gesendete Felder bleiben stehen."""
        event = {
            "execution": {"id": run_id, "lastNodeExecuted": "Plan"},
            "workflow": {"id": "x", "name": f"StepSales – {name}"},
        }
        entry = _entry(event, now)
        row = table.setdefault(entry["Kurztext"], {"id": f"recLOG{len(table)}"})
        row.update(entry)
        return row

    def alerts() -> list[Any]:
        nodes = {
            "Load config": config_rows(alarm_email="alarm@example.com"),
            "Find recent log": list(table.values()),
            "Find failed mails": [],
            "Find calls without result": [],
        }
        return run_node(extract_js(load_src("alert.ts"), "Collect alerts"), nodes=nodes)

    row_a = abort("231", "2026-12-29T10:00:00+01:00")
    assert first_json(alerts())["mark_ids"] == [row_a["id"]]
    row_a.update({"Erledigt": True, "Alert gesendet": True})

    abort("231", "2026-12-29T10:05:00+01:00")  # derselbe Lauf: keine zweite Zeile, kein Alarm
    assert len(table) == 1
    assert alerts() == []

    row_b = abort("232", "2026-12-29T15:00:00+01:00")
    out = first_json(alerts())
    assert out["send"] is True
    assert out["mark_ids"] == [row_b["id"]]
    assert out["alerted"] == [f"{name} abgebrochen · Lauf 232"]


def test_never_touches_config() -> None:
    """Nur die Tabelle Fehler-Log, kein Config-Zugriff: Das Wählen kann hier nicht ausgehen."""
    assert "tblF7wK3OESuyDoFJ" not in SRC
    assert re.findall(r"table: (\w+)", SRC) == ["T_FEHLERLOG"]
    assert "'tbl4Bi56YZstrhe6i'" in SRC
    chain = re.sub(r"\s+", "", SRC[SRC.index("export default workflow") :])
    assert ".add(onError).to(buildEntry).to(writeLog)" in chain
    assert "retryOnFail: true" in SRC and "maxTries: 3" in SRC
    assert "continueRegularOutput" not in SRC  # Schreibfehler muss rot werden
