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


def _event(workflow: str, execution: dict[str, Any] | None = None) -> dict[str, Any]:
    return {
        "execution": execution
        if execution is not None
        else {
            "id": "231",
            "url": "https://n8n.example/execution/231",
            "lastNodeExecuted": "Node",
        },
        "workflow": {"id": "x", "name": workflow},
    }


def test_entry_is_critical_and_without_error_text() -> None:
    out = _entry(EVENT)
    assert out["Kurztext"] == "Zahlung abgebrochen · Lauf 231"
    assert (out["Stufe"], out["Quelle"]) == ("critical", "n8n")
    assert out["Workflow"] == "StepSales – Zahlung"
    assert out["Ausführungs-ID"] == "231"
    assert "Invoice: create" in out["Meldung"]
    assert "https://n8n.example/execution/231" in out["Meldung"]
    assert "example.com" not in str(out)  # Fehlertext kann Kundendaten enthalten


def test_trigger_error_without_execution_still_reports() -> None:
    out = _entry({"trigger": {"error": {"message": "x"}, "mode": "trigger"}, "workflow": WORKFLOW})
    assert out["Kurztext"] == "Zahlung abgebrochen · 29.12.2026 10:00:00.000"
    assert out["Ausführungs-ID"] == ""


@pytest.mark.parametrize("name", ["Zahlung", "Nach Zahlung", "Angaben-Formular"])
def test_errors_without_execution_in_same_second_stay_separate(name: str) -> None:
    event = {"workflow": {"id": "x", "name": f"StepSales – {name}"}}
    keys = [_entry(event, f"2026-12-29T10:00:00.{ms}+01:00")["Kurztext"] for ms in ("001", "002")]
    day = "29.12.2026 · " if name != "Zahlung" else "29.12.2026 "
    assert keys == [f"{name} abgebrochen · {day}10:00:00.{ms}" for ms in ("001", "002")]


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
    assert out["alerted"] == [f"{name} abgebrochen · 29.12.2026"]


def test_never_touches_config() -> None:
    """Nur die Tabelle Fehler-Log, kein Config-Zugriff: Das Wählen kann hier nicht ausgehen."""
    assert "tblF7wK3OESuyDoFJ" not in SRC
    assert re.findall(r"table: (\w+)", SRC) == ["T_FEHLERLOG"]
    assert "'tbl4Bi56YZstrhe6i'" in SRC
    chain = re.sub(r"\s+", "", SRC[SRC.index("export default workflow") :])
    assert ".add(onError).to(buildEntry).to(writeLog)" in chain
    assert "retryOnFail: true" in SRC and "maxTries: 3" in SRC
    assert "continueRegularOutput" not in SRC  # Schreibfehler muss rot werden


def test_daily_workflows_use_berlin_day_and_execution_id() -> None:
    for workflow, short in (
        ("StepSales – Nach Zahlung", "Nach Zahlung"),
        ("StepSales – Angaben-Formular", "Angaben-Formular"),
    ):
        out = _entry(
            _event(
                workflow,
                {
                    "id": "231",
                    "url": "https://n8n.example/execution/231",
                    "lastNodeExecuted": "Plan",
                },
            ),
            now="2026-12-29T23:30:00+01:00",
        )
        assert out["Kurztext"] == f"{short} abgebrochen · 29.12.2026 · Lauf 231"
        assert out["Workflow"] == workflow
        assert out["Ausführungs-ID"] == "231"
        assert out["Stufe"] == "critical"
        assert "Vorgang prüfen und nachholen" in out["Meldung"]
        assert "https://n8n.example/execution/231" in out["Meldung"]


def test_daily_workflows_keep_one_row_per_execution() -> None:
    a = _entry(_event("StepSales – Nach Zahlung", {"id": "231"}))
    b = _entry(_event("StepSales – Nach Zahlung", {"id": "232"}))
    assert a["Kurztext"] == "Nach Zahlung abgebrochen · 29.12.2026 · Lauf 231"
    assert b["Kurztext"] == "Nach Zahlung abgebrochen · 29.12.2026 · Lauf 232"
    assert a["Kurztext"] != b["Kurztext"]


def test_daily_day_is_berlin_calendar_day() -> None:
    late = _entry(_event("StepSales – Nach Zahlung", {"id": "231"}), now="2026-12-29T23:30:00Z")
    early = _entry(_event("StepSales – Nach Zahlung", {"id": "232"}), now="2026-12-29T22:30:00Z")
    # 23:30 UTC ist in Berlin schon der 30.12.; 22:30 UTC noch der 29.12.
    assert late["Kurztext"] == "Nach Zahlung abgebrochen · 30.12.2026 · Lauf 231"
    assert early["Kurztext"] == "Nach Zahlung abgebrochen · 29.12.2026 · Lauf 232"


def test_daily_without_usable_execution_id_uses_time() -> None:
    for execution in ({}, {"id": ""}, {"id": "   "}, {"id": "bad id!"}, {"id": "x" * 101}):
        out = _entry(
            _event("StepSales – Nach Zahlung", execution),
            now="2026-12-29T10:00:00+01:00",
        )
        assert out["Ausführungs-ID"] == ""
        assert out["Kurztext"] == "Nach Zahlung abgebrochen · 29.12.2026 · 10:00:00.000"


def test_daily_execution_id_is_trimmed() -> None:
    out = _entry(_event("StepSales – Nach Zahlung", {"id": " 231 "}))
    assert out["Ausführungs-ID"] == "231"
    assert out["Kurztext"].endswith("Lauf 231")


def test_daily_never_writes_error_text() -> None:
    event = _event(
        "StepSales – Nach Zahlung",
        {
            "id": "231",
            "error": {"message": "Invalid email: kunde@example.com"},
            "lastNodeExecuted": "Plan",
        },
    )
    out = _entry(event)
    assert "example.com" not in str(out)


def test_payment_stays_per_run() -> None:
    a = _entry(_event("StepSales – Zahlung", {"id": "231"}))
    b = _entry(_event("StepSales – Zahlung", {"id": "232"}))
    assert a["Kurztext"] == "Zahlung abgebrochen · Lauf 231"
    assert b["Kurztext"] == "Zahlung abgebrochen · Lauf 232"
    assert "29.12.2026" not in a["Kurztext"]
