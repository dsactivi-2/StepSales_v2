"""Mail senden: dieselbe FU-ID geht nie zweimal raus, ein unklarer Versand wird gemeldet (#891)."""

from __future__ import annotations

import re
from datetime import datetime, timedelta
from pathlib import Path
from typing import Any

import pytest
from n8n_code import config_rows, extract_js, first_json, load_src, read_edges, run_node
from test_n8n_workflows import LEAD

SRC = load_src("mail-senden.ts")
ALERT = load_src("alert.ts")
FU_ID = "call-TEST-0001:send_followup:3"
START = datetime.fromisoformat("2026-11-26T10:00:00+01:00")


def _t(seconds: float) -> str:
    return (START + timedelta(seconds=seconds)).isoformat()


def _render(existing: list[dict[str, Any]]) -> dict[str, Any]:
    nodes = {
        "Start": [{"zweck": "recap", "lead_id": LEAD["id"], "fu_id": FU_ID}],
        "Load config": config_rows(
            test_mode="true", mail_dienst="gmail", absender_adresse="noreply@example.invalid"
        ),
        "Find template": [{"id": "recTPL1", "Betreff": "TEST", "Text": "TEST"}],
        "Find existing follow-up": existing,
        "Get lead": [dict(LEAD)],
    }
    nodes["Start"][0]["empfaenger"] = "anna@example.invalid"
    return first_json(run_node(extract_js(SRC, "Render mail"), nodes=nodes, now=_t(0)))


class Run:
    """Ein Lauf: Kennung, Eintrag und Bestätigung mit den echten Code-Nodes."""

    def __init__(self, read_at: float) -> None:
        self.token = first_json(run_node(extract_js(SRC, "Claim token"), now=_t(read_at)))

    def claim(self, at: float) -> dict[str, Any]:
        nodes = {"Render mail": [_render([])], "Claim token": [self.token]}
        code = extract_js(SRC, "Prepare claim")
        self.written = first_json(run_node(extract_js(SRC, "Claim written"), now=_t(at)))
        return {"id": "recFU1", **first_json(run_node(code, nodes=nodes, now=_t(at)))}

    def confirm(self, rows: list[dict[str, Any]], at: float) -> dict[str, Any]:
        nodes = {
            "Read claim": rows,
            "Claim token": [self.token],
            "Claim written": [self.written],
            "Render mail": [_render([])],
        }
        return first_json(run_node(extract_js(SRC, "Confirm claim"), nodes=nodes, now=_t(at)))


@pytest.mark.parametrize("last", ["a", "b"])
def test_two_runs_at_the_same_time_send_one_mail(last: str) -> None:
    a, b = Run(0), Run(0.1)
    claims = {"a": a.claim(0.6), "b": b.claim(0.6)}
    row = claims[last]  # Upsert über FU-ID: der letzte Eintrag bleibt stehen
    out = {"a": a.confirm([row], 4.8), "b": b.confirm([row], 4.9)}
    assert out[last]["send"] is True
    other = out["b" if last == "a" else "a"]
    assert other["send"] is False
    assert other["_response"]["data"] == {"fu_id": FU_ID, "status": "sending", "duplicate": True}


def test_two_rows_for_one_fu_id_still_send_one_mail() -> None:
    """Legt Airtable bei zwei gleichzeitigen Upserts zwei Zeilen an, wählen beide dieselbe."""
    a, b = Run(0), Run(0.1)
    rows = [a.claim(0.5), {**b.claim(0.5), "id": "recFU2"}]
    out = [a.confirm(rows, 4.8), b.confirm(rows[::-1], 4.9)]
    assert sorted(o["send"] for o in out) == [False, True]


def test_late_claim_does_not_send() -> None:
    """Der Eintrag kam erst, als ein anderer Lauf schon bestätigt haben konnte."""
    run = Run(0)
    out = run.confirm([run.claim(4.5)], 9.2)
    assert out["send"] is False
    assert out["_response"]["error"]["code"] == "mail_unclear"
    assert run.confirm([run.claim(0.5)], 1)["send"] is False  # ohne Wartezeit


@pytest.mark.parametrize("retried", [None, "Find existing follow-up", "Claim", "Read claim"])
def test_one_airtable_retry_still_sends_one_mail(retried: str | None) -> None:
    """#890: 0,7 s je Aufruf (ADR-0020); eine Wiederholung kostet 1 s Pause und einen Aufruf."""

    def took(name: str) -> float:
        return 0.7 + (1.7 if name == retried else 0)

    slow, other = Run(0), Run(0.1)
    written = took("Find existing follow-up") + took("Claim")
    other.claim(1)
    row = slow.claim(written)  # der langsamere Lauf schreibt zuletzt
    confirmed = written + slow.token["settle_seconds"] + took("Read claim")
    assert slow.confirm([row], confirmed)["send"] is True
    assert other.confirm([row], 1 + other.token["settle_seconds"] + 0.7)["send"] is False


def test_already_sent_row_wins() -> None:
    run = Run(0)
    out = run.confirm([run.claim(0.5), {"id": "recFU2", "FU-ID": FU_ID, "Status": "sent"}], 4.8)
    assert out["send"] is False


@pytest.mark.parametrize(
    "row",
    [
        # Speichern nach dem Versand gescheitert: „planned“ blieb stehen
        {"Status": "planned", "Geplant für": _t(-600), "Fehler": "versand_laeuft: x"},
        # Zeitüberschreitung bei Gmail: auch in den ersten 5 Minuten
        {"Status": "planned", "Geplant für": _t(-10), "Fehler": "mail_unclear: timeout"},
    ],
)
def test_unclear_mail_is_not_sent_again(row: dict[str, Any]) -> None:
    out = _render([{"id": "recFU1", "FU-ID": FU_ID, **row}])
    assert out["_action"] == "done"  # „done“ schreibt nichts, der Eintrag bleibt unklar
    assert out["_response"]["error"]["code"] == "mail_unclear"


def test_sent_row_wins_over_a_second_row() -> None:
    planned = {"id": "recFU1", "FU-ID": FU_ID, "Status": "planned", "Geplant für": _t(-600)}
    out = _render([planned, {"id": "recFU2", "FU-ID": FU_ID, "Status": "sent"}])
    assert out["_response"]["data"]["status"] == "sent"


def test_failed_mail_can_be_sent_again() -> None:
    row = {"id": "recFU1", "FU-ID": FU_ID, "Status": "failed", "Fehler": "mail_failed: 400"}
    assert _render([row])["_action"] == "send"


def _gmail_error(error: Any) -> dict[str, Any]:
    nodes = {"Render mail": [_render([])]}
    code = extract_js(SRC, "Prepare failed record")
    return first_json(run_node(code, nodes=nodes, input_json={"error": error}))


@pytest.mark.parametrize(
    "error",
    [
        {"message": "400 - bad request", "name": "AxiosError", "status": 400},
        {"message": "Forbidden", "httpCode": "403"},
        "429 - rate limit",
        {"message": "connect ECONNREFUSED", "code": "ECONNREFUSED"},
        {"message": "refresh token is invalid", "code": "EAUTH"},
    ],
)
def test_rejected_mail_is_failed(error: Any) -> None:
    out = _gmail_error(error)
    assert out["Status"] == "failed"
    assert out["Fehler"].startswith("mail_failed: ")
    assert out["_response"]["error"]["code"] == "mail_failed"


@pytest.mark.parametrize(
    "error",
    [
        {"message": "timeout of 300000ms exceeded", "code": "ECONNABORTED"},
        {"message": "socket hang up", "code": "ECONNRESET"},
        {"message": "503 - backend error", "status": 503},
        {"message": "Request Timeout", "status": 408},
        "unbekannt",
        None,
    ],
)
def test_unclear_gmail_answer_stays_planned(error: Any) -> None:
    out = _gmail_error(error)
    assert out["Status"] == "planned"
    assert "Gesendet am" not in out
    assert out["Fehler"].startswith("mail_unclear: ")
    assert out["_response"]["error"]["code"] == "mail_unclear"


def test_alert_reports_unclear_mail() -> None:
    row = {"id": "recFU1", "FU-ID": FU_ID, "Status": "planned", "Fehler": "versand_laeuft: x"}
    nodes = {"Load config": config_rows(alarm_email="a@example.invalid")}
    nodes["Find failed mails"] = [row]
    out = first_json(run_node(extract_js(ALERT, "Collect alerts"), nodes=nodes))
    [entry] = out["derived"]
    assert entry["Kurztext"] == "Versand unklar · " + FU_ID
    assert entry["Stufe"] == "error"
    assert "Gesendet" in entry["Meldung"]
    query = ALERT[ALERT.index("name: 'Find failed mails'") :].split("credentials")[0]
    assert "{Status}='planned'" in query and "'Status'" in query


def test_sent_record_clears_the_token() -> None:
    nodes = {"Render mail": [_render([])]}
    out = first_json(run_node(extract_js(SRC, "Prepare sent record"), nodes=nodes))
    assert out["Status"] == "sent" and out["Fehler"] is None


def test_gmail_is_only_reached_through_the_confirmed_claim(tmp_path: Path) -> None:
    edges = read_edges("mail-senden.ts", tmp_path)
    path = ["Claim token"]
    while path[-1] != "Send via Gmail":
        path.append(edges[(path[-1], 0)])
    assert path == [
        "Claim token",
        "Find existing follow-up",
        "Render mail",
        "Route action",
        "Prepare claim",
        "Claim follow-up",
        "Claim written",
        "Settle claim",
        "Read claim",
        "Confirm claim",
        "Claim won?",
        "Build MIME",
        "Send via Gmail",
    ]
    assert edges[("Claim won?", 1)] == "Result already sent"
    assert re.search(r"name: 'Claim won\?'[\s\S]{0,300}\$json\.send ", SRC)
