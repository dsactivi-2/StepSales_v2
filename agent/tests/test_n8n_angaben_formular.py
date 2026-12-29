"""Eigenes Formular nach dem Kauf (#180, ADR-0049): Eingang in n8n, angaben-formular.ts."""

from __future__ import annotations

import base64
import json
from pathlib import Path
from typing import Any

import pytest
from n8n_code import config_rows, extract_js, first_json, load_src, read_edges, run_node

FILE = "angaben-formular.ts"
NOW = "2026-12-10T10:00:00+01:00"
TOKEN = "a" * 32
RIGHTS = "TEST: Ich bestätige, dass wir die Rechte haben."
QUESTIONS: list[dict[str, Any]] = [
    {"id": "recRechte", "Frage": RIGHTS, "Reihenfolge": 90, "Typ": "bestaetigung"},
    {"id": "recTitel", "Frage": "Titel?", "Reihenfolge": 10, "Typ": "text_kurz", "Pflicht": True},
    {
        "id": "recText",
        "Frage": "Anzeigentext?",
        "Reihenfolge": 20,
        "Typ": "text_lang",
        "Hilfetext": "oder Link",
    },
    {
        "id": "recArt",
        "Frage": "Anstellungsart?",
        "Reihenfolge": 30,
        "Typ": "auswahl",
        "Pflicht": True,
        "Auswahloptionen": "Vollzeit\nTeilzeit\n",
    },
    {"id": "recAb", "Frage": "Ab wann?", "Reihenfolge": 40, "Typ": "datum"},
    {"id": "recMail", "Frage": "E-Mail?", "Reihenfolge": 50, "Typ": "email"},
    {"id": "recUrl", "Frage": "Link?", "Reihenfolge": 60, "Typ": "url"},
    {"id": "recTel", "Frage": "Telefon?", "Reihenfolge": 70, "Typ": "telefon"},
    {"id": "recLogo", "Frage": "Logo?", "Reihenfolge": 80, "Typ": "datei"},
]
GOOD = {"recTitel": "Koch (m/w/d)", "recArt": "Vollzeit", "recRechte": "Ja, ich bestätige das."}
PDF = {"contentType": "application/pdf", "filename": "Logo.pdf", "file": "JVBERi0="}


@pytest.fixture(scope="module")
def src() -> str:
    return load_src(FILE)


def _check(
    src: str, body: dict[str, Any], files: dict[str, tuple[str, bytes]] | None = None
) -> dict[str, Any]:
    """„Anfrage prüfen“ mit Dateien als (Name, Inhalt)."""
    binary = {
        k: {"fileName": name, "mimeType": "text/html", "b64": base64.b64encode(raw).decode()}
        for k, (name, raw) in (files or {}).items()
    }
    item = json.dumps({"json": {"body": body}, "binary": binary})
    code = extract_js(src, "Anfrage prüfen")
    read = "await this.helpers.getBinaryDataBuffer(0, k)"
    assert read in code
    code = code.replace(read, "Buffer.from(bin[k].b64, 'base64')")
    return first_json(run_node(code.replace("$input.first()", f"({item})"), now=NOW))


def _submit(**values: Any) -> dict[str, Any]:
    answers = {"stand": "x", "werte": values}
    return {"aktion": "absenden", "token": TOKEN, "antworten": json.dumps(answers)}


def _sub(**kw: Any) -> dict[str, Any]:
    base = {
        "id": "recSUB00000000001",
        "Token": TOKEN,
        "Status": "offen",
        "Lead": ["recLEAD0000000001"],
        "Testdaten": True,
        "Eingeladen am": "2026-12-08T09:00:00.000Z",
    }
    return {**base, **kw}


def _rate(
    src: str,
    request: dict[str, Any],
    sub: dict[str, Any] | None = None,
    questions: list[dict[str, Any]] | None = None,
    switch: str = "true",
) -> dict[str, Any]:
    nodes = {
        "Anfrage prüfen": [{"valid": True, "token": TOKEN, **request}],
        "Config lesen": config_rows(angaben_formular_neu=switch, telegram_chat_id="-100123"),
        "Einreichung lesen": [sub if sub is not None else _sub()],
        "Fragen lesen": QUESTIONS if questions is None else questions,
    }
    return first_json(run_node(extract_js(src, "Bewerten"), nodes=nodes, now=NOW))


def _open(src: str, **kw: Any) -> dict[str, Any]:
    return _rate(src, {"aktion": "oeffnen"}, **kw)["response"]


def _send(
    src: str, values: dict[str, Any], files: list[dict[str, Any]] | None = None, **kw: Any
) -> dict[str, Any]:
    request = {
        "aktion": "absenden",
        "stand": _open(src)["stand"],
        "werte": values,
        "dateien": files or [],
    }
    return _rate(src, {**request, **kw.pop("request", {})}, **kw)


# --- Eingang ---


def test_entry_has_its_own_secret_and_checks_before_airtable(src: str, tmp_path: Path) -> None:
    hook = src[src.index("name: 'Formular-Eingang'") :].split("\n});")[0]
    assert "httpMethod: 'POST'" in hook and "authentication: 'headerAuth'" in hook
    # Wer das Secret der Website kennt, darf nicht auch die Agent-Tools aufrufen.
    assert "httpHeaderAuth: newCredential('StepSales Formular Secret')" in hook
    edges = read_edges(FILE, tmp_path)
    assert edges["Formular-Eingang", 0] == "Anfrage prüfen"
    assert edges["Anfrage prüfen", 0] == "Anfrage gültig?"
    assert edges["Anfrage gültig?", 0] == "Config lesen"
    assert edges["Anfrage gültig?", 1] == "Antwort 400"
    assert edges["Speichern?", 1] == "Antwort Stand"


@pytest.mark.parametrize(
    "body",
    [
        {},
        {"aktion": "oeffnen"},
        {"aktion": "oeffnen", "token": "abc123"},
        {"aktion": "oeffnen", "token": "a" * 32 + "'"},
        {"aktion": "oeffnen", "token": [TOKEN, TOKEN]},
        {"aktion": "loeschen", "token": TOKEN},
        {"aktion": "absenden", "token": TOKEN},
        {"aktion": "absenden", "token": TOKEN, "antworten": "{"},
        {"aktion": "absenden", "token": TOKEN, "antworten": "null"},
        {"aktion": "absenden", "token": TOKEN, "antworten": '{"stand":"x","werte":[]}'},
        {"aktion": "absenden", "token": TOKEN, "antworten": " " * 300001},
    ],
)
def test_bad_requests_never_reach_airtable(src: str, body: dict[str, Any]) -> None:
    assert _check(src, body) == {"valid": False, "response": {"status": "ungueltig"}}


def test_opening_needs_only_the_token(src: str) -> None:
    out = _check(src, {"aktion": "oeffnen", "token": TOKEN})
    assert out == {"valid": True, "aktion": "oeffnen", "token": TOKEN}


def test_file_type_comes_from_the_bytes_not_from_the_name(src: str) -> None:
    files = {
        "datei_recLogo_0": ("Logo für Müller.svg.exe", b"\x89PNG\r\n\x1a\nxx"),
        "datei_recLogo_1": ("a.jpg", b"\xff\xd8\xff\xe0xx"),
        "datei_recLogo_2": ("../../b", b"RIFF1234WEBPxx"),
        "datei_recLogo_3": ("bild.png", b"<svg onload=alert(1)>"),
        "datei_recLogo_4": ("leer.pdf", b""),
    }
    out = _check(src, _submit(), files)["dateien"]
    kinds = [(d["upload"]["filename"], d["upload"]["contentType"]) for d in out[:3]]
    assert kinds == [
        ("Logo für Müller_svg.png", "image/png"),
        ("a.jpg", "image/jpeg"),
        ("____.webp", "image/webp"),
    ]
    assert all("/" not in name and ".." not in name for name, _ in kinds)
    assert all("Erlaubt sind PDF" in d["problem"] and "upload" not in d for d in out[3:])


def test_file_limits(src: str) -> None:
    limit = 5 * 1024 * 1024
    ok = b"%PDF-" + b"x" * (limit - 5)
    out = _check(src, _submit(), {"datei_recA_0": ("a", ok), "datei_recA_1": ("b", ok + b"x")})
    assert "upload" in out["dateien"][0]
    assert out["dateien"][1] == {"frage": "recA", "problem": "Die Datei ist größer als 5 MB."}
    six = {f"datei_recA_{i}": ("a.pdf", b"%PDF-") for i in range(6)}
    assert _check(src, _submit(), six)["valid"] is False
    assert _check(src, _submit(), {"data0": ("a.pdf", b"%PDF-")})["valid"] is False


# --- Link ---


@pytest.mark.parametrize(
    ("kw", "status"),
    [
        ({"switch": "false"}, "aus"),
        ({"switch": ""}, "aus"),
        ({"sub": {}}, "ungueltig"),
        ({"sub": _sub(Token="b" * 32)}, "ungueltig"),
        ({"sub": _sub(Status="abgebrochen")}, "ungueltig"),
        ({"sub": _sub(Status="eingereicht")}, "vorhanden"),
        ({"sub": _sub(Status="veröffentlicht")}, "vorhanden"),
        # ohne Einladung gilt kein Link; 30 Tage ab der letzten Mail
        ({"sub": _sub(**{"Eingeladen am": None})}, "ungueltig"),
        ({"sub": _sub(**{"Eingeladen am": "2026-11-10T09:00:01.000Z"})}, "offen"),
        ({"sub": _sub(**{"Eingeladen am": "2026-11-10T08:59:59.000Z"})}, "abgelaufen"),
        (
            {
                "sub": _sub(
                    **{
                        "Eingeladen am": "2026-11-09T09:00:00.000Z",
                        "Erinnert am": "2026-11-12T09:00:00.000Z",
                    }
                )
            },
            "offen",
        ),
        ({"questions": []}, "aus"),
        (
            {"sub": _sub(Testdaten=False), "questions": [{**QUESTIONS[1], "Platzhalter": True}]},
            "aus",
        ),
        # 2026-12-10T09:00:00Z minus 5 Sekunden bzw. 5 Minuten
        ({"sub": _sub(Antworten="Wird gespeichert · 1796893195000 · 7")}, "laeuft"),
        ({"sub": _sub(Antworten="Wird gespeichert · 1796892900000 · 7")}, "offen"),
    ],
)
def test_what_a_link_may_do(src: str, kw: dict[str, Any], status: str) -> None:
    out = _open(src, **kw)
    assert out["status"] == status
    assert ("fragen" in out) is (status == "offen")
    # Absenden kommt nie weiter als Öffnen
    if status != "offen":
        sent = _send(src, GOOD, **kw)
        assert sent["speichern"] is False and sent["response"] == {"status": status}


def test_questions_are_sorted_and_consent_text_is_untouched(src: str) -> None:
    fragen = _open(src)["fragen"]
    assert [f["id"] for f in fragen][:3] == ["recTitel", "recText", "recArt"]
    assert fragen[-1] == {
        "id": "recRechte",
        "frage": RIGHTS,
        "hilfe": "",
        "typ": "bestaetigung",
        "pflicht": True,  # auch ohne „Pflicht“ in Airtable (#72)
        "optionen": ["Ja, ich bestätige das."],
    }
    assert fragen[2]["optionen"] == ["Vollzeit", "Teilzeit"]


# --- Angaben ---


def test_valid_answers_are_stored_in_the_known_format(src: str) -> None:
    values = {**GOOD, "recText": "Zeile 1\r\nZeile\x00 2", "recAb": "1.2.2027", "recMail": ""}
    out = _send(src, values, [{"frage": "recLogo", "upload": PDF}])
    assert out["speichern"] is True and out["sub_id"] == "recSUB00000000001"
    assert out["uploads"] == [PDF] and out["test"] is True
    parts = out["text"].split("\n\n")
    assert parts[0] == "Titel?:\nKoch (m/w/d)"
    assert parts[1] == "Anzeigentext? (oder Link):\nZeile 1\nZeile 2"
    assert parts[3] == "Ab wann?:\n1.2.2027" and parts[4] == "E-Mail?:\n–"
    assert parts[7] == "Logo?:\nLogo.pdf"
    assert parts[8] == f"{RIGHTS}:\nJa, ich bestätige das."


@pytest.mark.parametrize(
    ("change", "field", "text"),
    [
        ({"recTitel": "  "}, "recTitel", "füllen Sie dieses Feld aus"),
        ({"recTitel": "x" * 501}, "recTitel", "zu lang"),
        ({"recTitel": {"a": 1}}, "recTitel", "ungültig"),
        ({"recText": "x" * 20001}, "recText", "zu lang"),
        ({"recArt": ""}, "recArt", "wählen Sie eine Antwort"),
        ({"recArt": "Minijob"}, "recArt", "eine der Antworten"),
        ({"recRechte": ""}, "recRechte", "Häkchen"),
        ({"recRechte": "Nein"}, "recRechte", "Häkchen"),
        ({"recAb": "31.02.2027"}, "recAb", "TT.MM.JJJJ"),
        ({"recAb": "2027-02-01"}, "recAb", "TT.MM.JJJJ"),
        ({"recMail": "kunde@example"}, "recMail", "E-Mail-Adresse"),
        ({"recUrl": "javascript:alert(1)"}, "recUrl", "vollständige Adresse"),
        ({"recTel": "keine"}, "recTel", "Telefonnummer"),
    ],
)
def test_each_field_is_checked_on_the_server(
    src: str, change: dict[str, Any], field: str, text: str
) -> None:
    out = _send(src, {**GOOD, **change})
    assert out["speichern"] is False and out["response"]["status"] == "fehler"
    assert list(out["response"]["fehler"]) == [field] and text in out["response"]["fehler"][field]


def test_bad_file_stops_the_submission(src: str) -> None:
    out = _send(src, GOOD, [{"frage": "recLogo", "problem": "Die Datei ist größer als 5 MB."}])
    assert out["response"]["fehler"] == {"recLogo": "Die Datei ist größer als 5 MB."}


def test_unknown_fields_and_changed_questions_are_rejected(src: str) -> None:
    assert _send(src, {**GOOD, "recFremd": "x"})["response"] == {"status": "ungueltig"}
    assert _send(src, {**GOOD, "recLogo": "x"})["response"] == {"status": "ungueltig"}
    on_text = _send(src, GOOD, [{"frage": "recTitel", "upload": PDF}])
    assert on_text["response"] == {"status": "ungueltig"}
    # Der Wortlaut am Häkchen wurde geändert, während der Kunde das Formular offen hatte.
    changed = [{**QUESTIONS[0], "Frage": "TEST: anderer Text"}, *QUESTIONS[1:]]
    assert _send(src, GOOD, questions=changed)["response"] == {"status": "geaendert"}


def test_texts_together_must_fit_into_airtable(src: str) -> None:
    long = [{**QUESTIONS[2], "id": f"recT{i}"} for i in range(5)]
    stand = _open(src, questions=long)["stand"]
    values = {f"recT{i}": "x" * 20000 for i in range(5)}
    out = _send(src, values, questions=long, request={"stand": stand})
    assert out["speichern"] is False and len(out["response"]["fehler"]) == 5


# --- Speichern ---


def test_only_the_standing_claim_is_stored(src: str, tmp_path: Path) -> None:
    edges = read_edges(FILE, tmp_path)
    way = ["Speichern?", "Vormerkung", "Einreichung vormerken", "Kurz warten", "Vormerkung lesen"]
    way += ["Eigene Vormerkung?", "Angaben", "Angaben speichern", "Antwort gespeichert", "Dateien"]
    for a, b in zip(way, way[1:], strict=False):
        assert edges[a, 0] == b
    assert edges["Eigene Vormerkung?", 1] == "Antwort läuft"
    # Speichern gescheitert: eigene Vormerkung lösen, dann 500
    assert edges["Angaben speichern", 1] == "Stand nach Fehler"
    assert edges["Noch eigene Vormerkung?", 0] == "Freigabe"
    assert edges["Vormerkung freigeben", 0] == "Antwort 500"
    code = extract_js(src, "Vormerkung")
    claim = first_json(
        run_node(
            f"const $execution = {{ id: '7' }};\n{code}",
            nodes={"Bewerten": [{"sub_id": "recSUB"}]},
            now=NOW,
        )
    )
    # gleiche Form wie „Nach Zahlung“, damit beide Formulare einander sehen
    assert claim == {"id": "recSUB", "Antworten": "Wird gespeichert · 1796893200000 · 7"}
    assert _open(src, sub=_sub(Antworten=claim["Antworten"]))["status"] == "laeuft"


def test_stored_record(src: str) -> None:
    nodes = {"Bewerten": [{"sub_id": "recSUB", "text": "A:\nB"}]}
    out = first_json(run_node(extract_js(src, "Angaben"), nodes=nodes, now=NOW))
    assert out == {
        "id": "recSUB",
        "Antworten": "A:\nB",
        "Status": "eingereicht",
        "Eingereicht am": "2026-12-10T09:00:00.000Z",
    }


def test_task_and_log_after_failed_upload_name_no_file(src: str) -> None:
    rated = {
        "sub_id": "recSUB",
        "lead_id": "recL",
        "test": True,
        "chat": "-100123",
        "text": "Titel:\n<b>" + "x" * 9000,
        "uploads": [{"filename": "Anna.png"}, {"filename": "Logo.pdf"}],
    }
    nodes: dict[str, list[dict[str, Any]]] = {
        "Bewerten": [rated],
        "Datei hochladen": [{"error": {"message": "413 Anna.png zu groß"}}, {"id": "recSUB"}],
    }
    task = first_json(run_node(extract_js(src, "Aufgabe"), nodes=nodes))
    assert task["lost"] == ["Upload abgelehnt: 413 … zu groß"]
    assert task["text"].startswith("[TEST]") and task["text"].endswith("/recSUB")
    assert "&lt;b&gt;" in task["text"] and len(task["text"]) <= 4096
    code = extract_js(src, "Aufgabe angekommen?")
    nodes["Aufgabe"] = [task]
    logs = run_node(code, nodes=nodes, input_json={"error": "chat not found"}, now=NOW)
    names = [i["json"]["Kurztext"] for i in logs]
    assert names == ["Datei nicht gespeichert · recSUB", "Telegram-Aufgabe gescheitert · recSUB"]
    assert "Anna" not in json.dumps(logs, ensure_ascii=False)
    nodes["Aufgabe"] = [{**task, "lost": []}]
    fine = run_node(code, nodes=nodes, input_json={"ok": True}, now=NOW)
    assert first_json(fine) == {"_skip": True}
