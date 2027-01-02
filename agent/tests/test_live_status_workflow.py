"""Tests für den Live-Status-Workflow (#794): fester Issue-Text, zwei Läufe dasselbe Issue."""

from __future__ import annotations

import json
import os
import re
import subprocess
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]
WORKFLOW = ROOT / ".github/workflows/live-status.yml"
SCRIPT = ROOT / "dashboard/scripts/live-status.sh"


def _write_executable(path: Path, text: str) -> None:
    path.write_text(text, encoding="utf-8")
    path.chmod(0o755)


def _fake_tools(tmp_path: Path, status_text: str) -> tuple[Path, Path, Path]:
    bin_dir = tmp_path / "bin"
    bin_dir.mkdir(exist_ok=True)
    state = tmp_path / "issue_number"
    log = tmp_path / "gh.log"
    _write_executable(
        bin_dir / "curl",
        "#!/usr/bin/env bash\n"
        'out=""\nprev=""\n'
        'for arg in "$@"; do\n'
        '  if [ "$prev" = "-o" ]; then out="$arg"; fi\n'
        '  prev="$arg"\n'
        "done\n"
        'if [ -n "${FAKE_HEADERS:-}" ]; then { echo "$*"; cat; } > "$FAKE_HEADERS"; fi\n'
        'printf "%s" "$FAKE_STATUS" > "$out"\n',
    )
    _write_executable(
        bin_dir / "gh",
        "#!/usr/bin/env bash\n"
        "set -euo pipefail\n"
        'printf "%s\\n" "$*" >> "$FAKE_GH_LOG"\n'
        'if [ "$1" = "api" ]; then\n'
        '  case "$*" in\n'
        '    *commits/main*) [ -z "${FAKE_MAIN_FAILS:-}" ] || exit 1; echo "abcdef12" ;;\n'
        '    *"issues?state=all"*) [ -z "${FAKE_ISSUES_FAIL:-}" ] || exit 1;'
        ' cat "$FAKE_GH_ISSUES" ;;\n'
        "    *) exit 8 ;;\n"
        "  esac\n"
        "  exit 0\n"
        "fi\n"
        'body=""\nprev=""\n'
        'for arg in "$@"; do\n'
        '  if [ "$prev" = "--body-file" ]; then body="$arg"; fi\n'
        '  prev="$arg"\n'
        "done\n"
        'cp "$body" "$FAKE_GH_STATE.body"\n'
        'if [ "$1 $2" = "issue edit" ]; then\n'
        '  [ "$3" = "$(cat "$FAKE_GH_STATE")" ] || { echo "falsche Issue-Nummer" >&2; exit 9; }\n'
        "  exit 0\n"
        "fi\n"
        'if [ "$1 $2" = "issue create" ]; then\n'
        '  printf "42" > "$FAKE_GH_STATE"\n'
        '  echo "https://github.com/dsactivi-2/StepSales_v2/issues/42"\n'
        "  exit 0\n"
        "fi\n"
        "exit 8\n",
    )
    return bin_dir, state, log


def _issue(number: int, title: str, user: str, labels: tuple[str, ...] = (), **extra) -> dict:
    return {
        "number": number,
        "title": title,
        "state": "open",
        "user": {"login": user},
        "labels": [{"name": name} for name in labels],
        **extra,
    }


ISSUES = [
    _issue(1, "TEST Eins", "dsactivi-2", ("Backlog 1", "prio:p0")),
    _issue(2, "TEST Zwei", "dsactivi-2", ("Backlog 1",)),
    _issue(3, "TEST Drei", "dsactivi-2", ("Backlog 10",)),
    _issue(4, "TEST Vier", "dsactivi-2", ("Backlog 2",)),
    _issue(5, "TEST PR", "dsactivi-2", ("Backlog 1",), pull_request={}),
    _issue(6, "TEST Zu", "dsactivi-2", ("Backlog 1",), state="closed"),
    # Fremdes Issue mit demselben Titel: wird nie überschrieben.
    _issue(7, "Live-Status", "fremd"),
]
GITHUB_TEXT = (
    "\n## GitHub\n- main: abcdef12\n\n## Offene Issues\n"
    "- Backlog 1: 2\n- Backlog 2: 1\n- Backlog 10: 1\n- ohne Backlog: 1\n"
)


def _run_script(
    tmp_path: Path,
    status_text: str,
    state: Path | None = None,
    log: Path | None = None,
    **extra: str,
):
    bin_dir, default_state, default_log = _fake_tools(tmp_path, status_text)
    state = state or default_state
    log = log or default_log
    issues = list(ISSUES)
    if state.exists():
        issues.append(_issue(42, "Live-Status", "github-actions[bot]"))
    # gh api --paginate liefert je Seite ein Array hintereinander.
    pages = tmp_path / "issues.json"
    pages.write_text(json.dumps(issues[:3]) + json.dumps(issues[3:]), encoding="utf-8")
    env = {
        **os.environ,
        "FAKE_GH_ISSUES": str(pages),
        "PATH": f"{bin_dir}:{os.environ['PATH']}",
        "GH_TOKEN": "test",
        "GH_REPO": "dsactivi-2/StepSales_v2",
        "STATUS_URL": "https://vc.activi.test/api/status",
        "CF_ACCESS_CLIENT_ID": "client.access",
        "CF_ACCESS_CLIENT_SECRET": "secret",
        "FAKE_STATUS": status_text,
        "FAKE_GH_STATE": str(state),
        "FAKE_GH_LOG": str(log),
        **extra,
    }
    result = subprocess.run(
        ["bash", str(SCRIPT)], env=env, capture_output=True, text=True, check=False
    )
    return result, state, log


DEPLOY = (ROOT / "docs/runbooks/deploy.md").read_text(encoding="utf-8")
LETZTER = next(line for line in DEPLOY.splitlines() if line.startswith("- **Zuletzt deployt"))
VERSIONEN = dict(re.findall(r"`(stepsales-\w+)` Version `(\w+)`", LETZTER))
SYSTEME = (
    "\n## n8n\nAktiv (2):\n- Alert — aaaaaaaa\n- Ergebnisabgleich — bbbbbbbb\n"
    "\nInaktiv (0):\n- keine\n"
    "\n## Config\n- payment_enabled: false\n- test_mode: true\n\n## LiveKit\n"
    + "".join(f"- {name} — {version} — Running\n" for name, version in VERSIONEN.items())
    + "\n## Stripe\n- Modus: Test\n"
)
GOOD = "# Live-Status\n\nStand: 2026-12-25T06:00:00.000Z\n" + SYSTEME
GOOD2 = "# Live-Status\n\nStand: 2026-12-25T07:00:00.000Z\n" + SYSTEME


def test_workflow_hat_knoepfe_zeitplan_und_fester_issue_nummer() -> None:
    text = WORKFLOW.read_text(encoding="utf-8")
    assert "workflow_dispatch:" in text
    assert "schedule:" in text
    assert "cron: '0 */8 * * *'" in text
    assert "issues: write" in text
    assert "CF_ACCESS_CLIENT_ID" in text and "CF_ACCESS_CLIENT_SECRET" in text
    assert "VC_STATUS_KEY: ${{ secrets.VC_STATUS_KEY }}" in text
    assert "bash dashboard/scripts/live-status.sh" in text
    assert "issue comment" not in text and "gh pr" not in text
    assert '-H "CF-Access' not in SCRIPT.read_text(encoding="utf-8")
    assert "dashboard/scripts/live-status.sh" in text


PRUEFUNG = (
    "\n## Prüfung\n"
    "- ✅ n8n: gelesen\n- ✅ Config: gelesen\n- ✅ LiveKit: gelesen\n- ✅ Stripe: gelesen\n"
    "- ✅ n8n: 2 Workflows aktiv\n"
    "- ✅ n8n: Ergebnisabgleich aktiv\n"
    "- ✅ Airtable: test_mode = true, erwartet true\n"
    "- ✅ Airtable: payment_enabled = false, erwartet false\n"
    + "".join(
        f"- ✅ LiveKit: {agent} {v}, eingetragen {v}\n- ✅ LiveKit: {agent} ist Running\n"
        for agent, v in VERSIONEN.items()
    )
    + "- ✅ Stripe: Modus Test, erwartet Test\n"
)


def test_zwei_laeufe_aktualisieren_dasselbe_issue(tmp_path: Path) -> None:
    first, state, log = _run_script(tmp_path, GOOD)
    assert first.returncode == 0, first.stderr
    assert "Live-Status-Issue angelegt" in first.stdout
    assert state.read_text(encoding="utf-8") == "42"
    assert log.read_text(encoding="utf-8").count("issue create") == 1
    body = Path(f"{state}.body")
    text = body.read_text(encoding="utf-8")
    assert text == GOOD + GITHUB_TEXT + PRUEFUNG

    second, state2, log2 = _run_script(tmp_path, GOOD2, state=state, log=log)
    assert second.returncode == 0, second.stderr
    assert "Live-Status-Issue #42 aktualisiert" in second.stdout
    assert state2.read_text(encoding="utf-8") == "42"
    entries = log2.read_text(encoding="utf-8").splitlines()
    assert sum(1 for line in entries if line.startswith("issue create")) == 1
    assert sum(1 for line in entries if line.startswith("issue edit 42 ")) == 1
    assert not any("issue comment" in line for line in entries)
    text = body.read_text(encoding="utf-8")
    assert text == GOOD2 + GITHUB_TEXT + PRUEFUNG


CF = ["CF-Access-Client-Id: client.access", "CF-Access-Client-Secret: secret"]
KEY = "Authorization: Bearer TEST-KEY"
OHNE_ACCESS = {"CF_ACCESS_CLIENT_ID": "", "CF_ACCESS_CLIENT_SECRET": ""}


@pytest.mark.parametrize(
    ("extra", "erwartet"),
    [
        ({}, CF),
        ({"VC_STATUS_KEY": "TEST-KEY"}, [KEY, *CF]),
        ({"VC_STATUS_KEY": "TEST-KEY", **OHNE_ACCESS}, [KEY]),
        (OHNE_ACCESS, None),
        ({"VC_STATUS_KEY": "TEST-KEY", "CF_ACCESS_CLIENT_SECRET": ""}, None),
    ],
)
def test_zugang_ueber_access_oder_eigenen_schluessel(
    tmp_path: Path, extra: dict[str, str], erwartet: list[str] | None
) -> None:
    headers = tmp_path / "headers"
    result, state, _ = _run_script(tmp_path, GOOD, FAKE_HEADERS=str(headers), **extra)
    assert "TEST-KEY" not in result.stdout + result.stderr
    if erwartet is None:
        assert result.returncode != 0
        assert not headers.exists() and not state.exists()
        return
    assert result.returncode == 0, result.stderr
    args, *lines = headers.read_text(encoding="utf-8").splitlines()
    assert "TEST-KEY" not in args and "secret" not in args
    assert [line for line in lines if line] == erwartet


def test_main_nicht_lesbar_steht_als_nicht_gelesen(tmp_path: Path) -> None:
    result, state, _ = _run_script(tmp_path, GOOD, FAKE_MAIN_FAILS="1")
    assert result.returncode == 0, result.stderr
    assert "- main: nicht gelesen\n" in Path(f"{state}.body").read_text(encoding="utf-8")


def test_issue_liste_nicht_lesbar_kein_schreibzugriff(tmp_path: Path) -> None:
    result, state, log = _run_script(tmp_path, GOOD, FAKE_ISSUES_FAIL="1")
    assert result.returncode != 0
    assert not state.exists()
    assert "issue " not in log.read_text(encoding="utf-8")


def test_kein_status_kein_schreibzugriff(tmp_path: Path) -> None:
    result, state, log = _run_script(tmp_path, "<html>Access login</html>")
    assert result.returncode != 0
    assert "kein Live-Status" in result.stderr
    assert not state.exists()
    assert not log.exists()


@pytest.mark.parametrize(
    ("alt", "neu", "meldung"),
    [
        ("- test_mode: true", "- test_mode: false", "❌ Airtable: test_mode = false"),
        ("- payment_enabled: false\n", "", "❌ Airtable: payment_enabled = (fehlt)"),
        (VERSIONEN["stepsales-inbound"], "fremd", "❌ LiveKit: stepsales-inbound fremd"),
        ("— Running", "— CrashLoop", "❌ LiveKit: stepsales-gptlive ist CrashLoop"),
        ("- Modus: Test", "- Modus: ECHT", "❌ Stripe: Modus ECHT, erwartet Test"),
        ("- Modus: Test", "nicht gelesen (auth)", "❌ Stripe: nicht gelesen (auth)"),
        ("- stepsales-gptlive —", "- anders —", "❌ LiveKit: stepsales-gptlive fehlt in LiveKit"),
        ("## LiveKit", "## Anderes", "❌ LiveKit: nicht gelesen (Abschnitt fehlt)"),
        ("Aktiv (2)", "Aktiv (0)", "❌ n8n: 0 Workflows aktiv"),
        (
            "- Ergebnisabgleich — bbbbbbbb\n\nInaktiv (0):\n- keine\n",
            "\nInaktiv (1):\n- Ergebnisabgleich — bbbbbbbb\n",
            "❌ n8n: Ergebnisabgleich nicht aktiv",
        ),
        # Die Blockreihenfolge darf einen deaktivierten Abgleich nicht als aktiv melden.
        (
            "Aktiv (2):\n- Alert — aaaaaaaa\n- Ergebnisabgleich — bbbbbbbb\n"
            "\nInaktiv (0):\n- keine",
            "Inaktiv (1):\n- Ergebnisabgleich — bbbbbbbb\n\nAktiv (1):\n- Alert — aaaaaaaa",
            "❌ n8n: Ergebnisabgleich nicht aktiv",
        ),
        ("- Ergebnisabgleich — bbbbbbbb\n", "", "❌ n8n: Ergebnisabgleich nicht aktiv"),
    ],
)
def test_pruefung_wird_rot_und_schreibt_trotzdem(
    tmp_path: Path, alt: str, neu: str, meldung: str
) -> None:
    assert alt in GOOD
    result, state, _ = _run_script(tmp_path, GOOD.replace(alt, neu))
    assert result.returncode == 1
    assert "::error::Live-Prüfung" in result.stdout
    assert meldung in Path(f"{state}.body").read_text(encoding="utf-8")


def test_abgestuerztes_pruefskript_steht_im_issue(tmp_path: Path) -> None:
    (tmp_path / "bin").mkdir()
    _write_executable(tmp_path / "bin/python3", "#!/usr/bin/env bash\nexit 1\n")
    result, state, _ = _run_script(tmp_path, GOOD)
    assert result.returncode == 1
    text = Path(f"{state}.body").read_text(encoding="utf-8")
    assert text.startswith(GOOD + GITHUB_TEXT + "\n## Prüfung\n- ❌ Das Prüfskript ist abgebrochen")
