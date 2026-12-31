"""Fehler-Meldung (#895): Ein Abbruch in „Zahlung“ wird gemeldet und stoppt die Anrufe nie.

Alle Daten fiktiv.
"""

from __future__ import annotations

import re
from typing import Any

from n8n_code import extract_js, first_json, load_src, run_node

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


def _entry(event: dict[str, Any]) -> dict[str, Any]:
    return first_json(
        run_node(
            extract_js(SRC, "Build entry"),
            nodes={"On workflow error": [event]},
            now="2026-12-29T10:00:00+01:00",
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
    assert out["Kurztext"] == "Zahlung abgebrochen · 29.12.2026 10:00:00"
    assert out["Ausführungs-ID"] == ""


def test_never_touches_config() -> None:
    """Nur die Tabelle Fehler-Log, kein Config-Zugriff: Das Wählen kann hier nicht ausgehen."""
    assert "tblF7wK3OESuyDoFJ" not in SRC
    assert re.findall(r"table: (\w+)", SRC) == ["T_FEHLERLOG"]
    assert "'tbl4Bi56YZstrhe6i'" in SRC
    chain = re.sub(r"\s+", "", SRC[SRC.index("export default workflow") :])
    assert ".add(onError).to(buildEntry).to(writeLog)" in chain
    assert "retryOnFail: true" in SRC and "maxTries: 3" in SRC
    assert "continueRegularOutput" not in SRC  # Schreibfehler muss rot werden
