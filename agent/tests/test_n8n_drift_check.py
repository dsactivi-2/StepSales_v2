"""Täglicher n8n-Abgleich (#1030, #1031): Versionen aus der README gegen n8n."""

from __future__ import annotations

import json
import os
import re
import shutil
import subprocess
import threading
from collections.abc import Callable
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any
from urllib.parse import parse_qs, urlparse

import pytest

ROOT = Path(__file__).resolve().parents[2]
SCRIPT = ROOT / "n8n/workflows/scripts/version_check.mjs"
SHELL_SCRIPT = ROOT / "n8n/workflows/scripts/n8n-drift.sh"
README = ROOT / "n8n/workflows/README.md"

ALPHA_ID = "AAAAAAAAAAAA"
BETA_ID = "BBBBBBBBBBBB"
ALPHA_VERSION = "11111111-1111-4111-8111-111111111111"
BETA_VERSION = "22222222-2222-4222-8222-222222222222"
KEY = "fiktiver-schluessel"

FIXTURE_README = f"""# n8n-Workflows

## Stand in n8n

| Workflow | Version in n8n | Code-Nodes gleich `main` |
| --- | --- | --- |
| Alpha | `{ALPHA_VERSION}` | 1 von 1 |
| Beta | `{BETA_VERSION}` | 2 von 2 |

## Übersicht

| Workflow | ID | Auslöser | Aufgabe | Einstellungen |
| --- | --- | --- | --- | --- |
| StepSales – Alpha | `{ALPHA_ID}` | Manuell | Test | – |
| StepSales – Beta | `{BETA_ID}` | Manuell | Test | – |
"""


class _Server:
    def __init__(self, responder: Callable[[str], tuple[int, Any]]):
        self.requests: list[tuple[str, str, str]] = []
        server_requests = self.requests

        class Handler(BaseHTTPRequestHandler):
            def _answer(self) -> None:
                server_requests.append(
                    (self.command, self.path, self.headers.get("X-N8N-API-KEY", ""))
                )
                status, body = responder(self.path)
                raw = body if isinstance(body, bytes) else json.dumps(body).encode("utf-8")
                self.send_response(status)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(raw)))
                self.end_headers()
                self.wfile.write(raw)

            def do_GET(self) -> None:
                self._answer()

            def do_POST(self) -> None:
                self._answer()

            def log_message(self, *args: Any) -> None:
                pass

        self.httpd = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.thread = threading.Thread(target=self.httpd.serve_forever, daemon=True)
        self.thread.start()

    @property
    def base_url(self) -> str:
        host, port = self.httpd.server_address[:2]
        return f"http://{host}:{port}"

    def close(self) -> None:
        self.httpd.shutdown()
        self.httpd.server_close()
        self.thread.join(timeout=5)


def _serve(tmp_path: Path, responder: Callable[[str], tuple[int, Any]]) -> _Server:
    server = _Server(responder)
    return server


def _run_node(tmp_path: Path, readme_text: str, base_url: str, key: str = KEY):
    if shutil.which("node") is None:
        pytest.skip("node fehlt – Drift-Prüfung nicht ausführbar")
    readme = tmp_path / "README.md"
    readme.write_text(readme_text, encoding="utf-8")
    env = {**os.environ, "N8N_BASE_URL": base_url, "N8N_API_KEY": key}
    return subprocess.run(
        ["node", str(SCRIPT), "--readme", str(readme)],
        env=env,
        capture_output=True,
        text=True,
        check=False,
    )


def _workflow(wf_id: str, version: str) -> dict[str, str]:
    return {"id": wf_id, "name": f"StepSales – {wf_id}", "versionId": version, "active": False}


def test_compares_all_workflows_and_reports_the_count(tmp_path: Path) -> None:
    def responder(path: str) -> tuple[int, Any]:
        return 200, {
            "data": [_workflow(ALPHA_ID, ALPHA_VERSION), _workflow(BETA_ID, BETA_VERSION)],
            "nextCursor": None,
        }

    server = _serve(tmp_path, responder)
    try:
        proc = _run_node(tmp_path, FIXTURE_README, server.base_url)
    finally:
        server.close()
    assert proc.returncode == 0, proc.stdout + proc.stderr
    assert "Verglichen: **2 von 2 Workflows**" in proc.stdout
    assert "Kein Versions-Drift erkannt." in proc.stdout
    assert server.requests == [("GET", "/api/v1/workflows?limit=250", KEY)]
    assert KEY not in proc.stdout + proc.stderr


def test_real_readme_compares_every_workflow_in_the_stand_table(tmp_path: Path) -> None:
    text = README.read_text(encoding="utf-8")
    stand = text.split("\n## Stand in n8n\n", 1)[1].split("\n## ", 1)[0]
    rows = []
    for line in stand.splitlines():
        if not line.startswith("| ") or line.startswith(("| Workflow", "| ---")):
            continue
        cells = [cell.strip() for cell in line.strip().strip("|").split("|")]
        if len(cells) >= 2 and cells[1].startswith("`"):
            rows.append((cells[0], cells[1].strip("`")))
    overview = text.split("\n## Übersicht\n", 1)[1].split("\n## ", 1)[0]
    ids: dict[str, str] = {}
    for line in overview.splitlines():
        if not line.startswith("| StepSales – "):
            continue
        cells = [cell.strip() for cell in line.strip().strip("|").split("|")]
        match = re.search(r"`([A-Za-z0-9]{12,24})`", cells[1])
        if match:
            ids[cells[0].removeprefix("StepSales – ")] = match.group(1)
    assert rows and all(name in ids for name, _ in rows)
    data = [_workflow(ids[name], version) for name, version in rows]

    server = _serve(tmp_path, lambda _path: (200, {"data": data, "nextCursor": None}))
    try:
        proc = _run_node(tmp_path, text, server.base_url)
    finally:
        server.close()
    assert proc.returncode == 0, proc.stdout + proc.stderr
    assert f"Verglichen: **{len(rows)} von {len(rows)} Workflows**" in proc.stdout


def test_changed_version_is_reported_as_drift(tmp_path: Path) -> None:
    def responder(path: str) -> tuple[int, Any]:
        return 200, {
            "data": [
                _workflow(ALPHA_ID, ALPHA_VERSION),
                _workflow(BETA_ID, "33333333-3333-4333-8333-333333333333"),
            ],
            "nextCursor": None,
        }

    server = _serve(tmp_path, responder)
    try:
        proc = _run_node(tmp_path, FIXTURE_README, server.base_url)
    finally:
        server.close()
    assert proc.returncode == 1, proc.stdout + proc.stderr
    assert "Verglichen: **2 von 2 Workflows**" in proc.stdout
    assert "### Abweichungen (1)" in proc.stdout
    assert "| Beta |" in proc.stdout
    assert "Version in n8n weicht von der README ab" in proc.stdout
    assert "Kein Versions-Drift erkannt" not in proc.stdout


def test_missing_workflow_in_n8n_is_drift_and_not_green(tmp_path: Path) -> None:
    server = _serve(
        tmp_path,
        lambda _path: (
            200,
            {"data": [_workflow(ALPHA_ID, ALPHA_VERSION)], "nextCursor": None},
        ),
    )
    try:
        proc = _run_node(tmp_path, FIXTURE_README, server.base_url)
    finally:
        server.close()
    assert proc.returncode == 1, proc.stdout + proc.stderr
    assert "Verglichen: **1 von 2 Workflows**" in proc.stdout
    assert "in n8n nicht gefunden" in proc.stdout


NO_ROWS_README = f"""# n8n-Workflows

## Stand in n8n

| Workflow | Version in n8n | Code-Nodes gleich `main` |
| --- | --- | --- |

## Übersicht

| Workflow | ID | Auslöser | Aufgabe | Einstellungen |
| --- | --- | --- | --- | --- |
| StepSales – Alpha | `{ALPHA_ID}` | Manuell | Test | – |
"""


@pytest.mark.parametrize("readme_text", ["", NO_ROWS_README])
def test_nothing_compared_is_an_error_never_green(tmp_path: Path, readme_text: str) -> None:
    server = _serve(
        tmp_path,
        lambda _path: (
            200,
            {"data": [_workflow(ALPHA_ID, ALPHA_VERSION)], "nextCursor": None},
        ),
    )
    try:
        proc = _run_node(tmp_path, readme_text, server.base_url)
    finally:
        server.close()
    assert proc.returncode == 2, proc.stdout + proc.stderr
    assert "Kein Versions-Drift" not in proc.stdout
    assert "Fehler:" in proc.stderr


def test_empty_live_list_is_an_error_never_green(tmp_path: Path) -> None:
    server = _serve(tmp_path, lambda _path: (200, {"data": [], "nextCursor": None}))
    try:
        proc = _run_node(tmp_path, FIXTURE_README, server.base_url)
    finally:
        server.close()
    assert proc.returncode == 2, proc.stdout + proc.stderr
    assert "nichts verglichen" in proc.stderr
    assert "Kein Versions-Drift" not in proc.stdout


def test_follows_next_cursor_and_only_reads_workflow_list(tmp_path: Path) -> None:
    def responder(path: str) -> tuple[int, Any]:
        cursor = parse_qs(urlparse(path).query).get("cursor", [None])[0]
        if cursor is None:
            return 200, {
                "data": [_workflow(ALPHA_ID, ALPHA_VERSION)],
                "nextCursor": "seite-2",
            }
        assert cursor == "seite-2"
        return 200, {
            "data": [_workflow(BETA_ID, BETA_VERSION)],
            "nextCursor": None,
        }

    server = _serve(tmp_path, responder)
    try:
        proc = _run_node(tmp_path, FIXTURE_README, server.base_url)
    finally:
        server.close()
    assert proc.returncode == 0, proc.stdout + proc.stderr
    assert [method for method, _path, _key in server.requests] == ["GET", "GET"]
    assert [urlparse(path).path for _method, path, _key in server.requests] == [
        "/api/v1/workflows",
        "/api/v1/workflows",
    ]
    assert "cursor=seite-2" in server.requests[1][1]


def test_api_error_is_an_error_never_green(tmp_path: Path) -> None:
    server = _serve(tmp_path, lambda _path: (500, {"message": "kaputt"}))
    try:
        proc = _run_node(tmp_path, FIXTURE_README, server.base_url)
    finally:
        server.close()
    assert proc.returncode == 2, proc.stdout + proc.stderr
    assert "HTTP 500" in proc.stderr
    assert "Kein Versions-Drift" not in proc.stdout


def _fake_gh(tmp_path: Path) -> tuple[Path, Path, Path]:
    bin_dir = tmp_path / "bin"
    bin_dir.mkdir(exist_ok=True)
    log = tmp_path / "gh.log"
    body = tmp_path / "gh.body"
    log.unlink(missing_ok=True)
    body.unlink(missing_ok=True)
    gh = bin_dir / "gh"
    gh.write_text(
        "#!/usr/bin/env bash\n"
        "set -euo pipefail\n"
        'printf "%s\\n" "$*" >> "$FAKE_GH_LOG"\n'
        'if [ "$1" = "api" ]; then cat "$FAKE_GH_ISSUES"; exit 0; fi\n'
        'prev=""\nbody=""\nfor arg in "$@"; do\n'
        '  if [ "$prev" = "--body-file" ]; then body="$arg"; fi\n'
        '  prev="$arg"\n'
        "done\n"
        'if [ -n "$body" ]; then cp "$body" "$FAKE_GH_BODY"; fi\n'
        'if [ "$1 $2" = "issue create" ]; then\n'
        '  echo "https://github.com/example/repo/issues/1"\n'
        "  exit 0\n"
        "fi\n"
        'if [ "$1 $2" = "issue edit" ]; then exit 0; fi\n'
        'if [ "$1 $2" = "issue close" ]; then exit 0; fi\n'
        "exit 8\n",
        encoding="utf-8",
    )
    gh.chmod(0o755)
    return bin_dir, log, body


def _run_shell(tmp_path: Path, base_url: str, issues: list[dict[str, Any]], **extra: str):
    bin_dir, log, body = _fake_gh(tmp_path)
    issues_file = tmp_path / "issues.json"
    issues_file.write_text(json.dumps(issues), encoding="utf-8")
    readme = tmp_path / "README.md"
    readme.write_text(FIXTURE_README, encoding="utf-8")
    env = {
        **os.environ,
        **extra,
        "PATH": f"{bin_dir}:{os.environ['PATH']}",
        "N8N_BASE_URL": base_url,
        "N8N_API_KEY": KEY,
        "GH_TOKEN": "test",
        "GH_REPO": "example/repo",
        "LAUF": "https://github.com/example/repo/actions/runs/9",
        "FAKE_GH_LOG": str(log),
        "FAKE_GH_BODY": str(body),
        "FAKE_GH_ISSUES": str(issues_file),
    }
    proc = subprocess.run(
        ["bash", str(SHELL_SCRIPT), "--readme", str(readme)],
        env=env,
        capture_output=True,
        text=True,
        check=False,
    )
    return proc, log, body


def _issue(number: int, user: str = "github-actions[bot]", **extra: Any) -> dict[str, Any]:
    return {
        "number": number,
        "title": "chore: n8n-Quelltext-Drift erkannt (2026-12-29)",
        "state": "open",
        "user": {"login": user},
        **extra,
    }


def test_shell_creates_one_issue_and_updates_it_instead_of_creating_another(
    tmp_path: Path,
) -> None:
    server = _serve(
        tmp_path,
        lambda _path: (
            200,
            {
                "data": [
                    _workflow(ALPHA_ID, ALPHA_VERSION),
                    _workflow(BETA_ID, "33333333-3333-4333-8333-333333333333"),
                ],
                "nextCursor": None,
            },
        ),
    )
    try:
        first, log, body = _run_shell(tmp_path, server.base_url, [])
        assert first.returncode == 0, first.stdout + first.stderr
        entries = log.read_text(encoding="utf-8").splitlines()
        assert sum(1 for line in entries if line.startswith("issue create")) == 1
        assert not any("issue edit" in line for line in entries)
        assert "Verglichen: **2 von 2 Workflows**" in body.read_text(encoding="utf-8")
        assert "Beta" in body.read_text(encoding="utf-8")

        second, log2, body2 = _run_shell(
            tmp_path,
            server.base_url,
            [_issue(42), _issue(99, user="fremd")],
        )
        assert second.returncode == 0, second.stdout + second.stderr
        entries2 = log2.read_text(encoding="utf-8").splitlines()
        assert not any(line.startswith("issue create") for line in entries2)
        assert sum(1 for line in entries2 if line.startswith("issue edit 42 ")) == 1
        assert not any(" 99 " in line for line in entries2)
        assert "Abweichungen" in body2.read_text(encoding="utf-8")
    finally:
        server.close()


def test_shell_closes_duplicate_open_drift_issues_and_keeps_one(tmp_path: Path) -> None:
    server = _serve(
        tmp_path,
        lambda _path: (
            200,
            {
                "data": [
                    _workflow(ALPHA_ID, ALPHA_VERSION),
                    _workflow(BETA_ID, "33333333-3333-4333-8333-333333333333"),
                ],
                "nextCursor": None,
            },
        ),
    )
    try:
        proc, log, _body = _run_shell(
            tmp_path, server.base_url, [_issue(43), _issue(42), _issue(44, user="fremd")]
        )
    finally:
        server.close()
    assert proc.returncode == 0, proc.stdout + proc.stderr
    entries = log.read_text(encoding="utf-8").splitlines()
    assert sum(1 for line in entries if line.startswith("issue edit 42 ")) == 1
    assert sum(1 for line in entries if line.startswith("issue close 43 ")) == 1
    assert not any("issue create" in line for line in entries)
    assert not any(" 44 " in line for line in entries)


def test_shell_with_no_drift_does_not_write_to_github(tmp_path: Path) -> None:
    server = _serve(
        tmp_path,
        lambda _path: (
            200,
            {
                "data": [
                    _workflow(ALPHA_ID, ALPHA_VERSION),
                    _workflow(BETA_ID, BETA_VERSION),
                ],
                "nextCursor": None,
            },
        ),
    )
    try:
        proc, log, _body = _run_shell(tmp_path, server.base_url, [])
    finally:
        server.close()
    assert proc.returncode == 0, proc.stdout + proc.stderr
    assert "Kein Versions-Drift erkannt." in proc.stdout
    assert not log.exists()


def test_shell_fails_when_nothing_was_compared(tmp_path: Path) -> None:
    server = _serve(tmp_path, lambda _path: (200, {"data": [], "nextCursor": None}))
    try:
        proc, log, _body = _run_shell(tmp_path, server.base_url, [])
    finally:
        server.close()
    assert proc.returncode == 2, proc.stdout + proc.stderr
    assert "nichts verglichen" in proc.stderr
    assert "Kein Versions-Drift" not in proc.stdout
    assert not log.exists()
