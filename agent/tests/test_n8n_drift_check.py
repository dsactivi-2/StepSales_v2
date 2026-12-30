"""Täglicher n8n-Drift-Check (#1030): alle README-Workflows, bekannte Abweichungen, ein Ticket."""

from __future__ import annotations

import json
import os
import re
import shutil
import subprocess
import threading
from collections.abc import Iterator
from contextlib import contextmanager
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any

import pytest

ROOT = Path(__file__).resolve().parents[2]
SCRIPT = ROOT / "n8n/workflows/scripts/drift_check.mjs"
README = ROOT / "n8n/workflows/README.md"
SRC_DIR = ROOT / "n8n/workflows/src"

FAKE_GH = """#!/usr/bin/env bash
set -euo pipefail
printf '%s\\n' "$*" >> "$FAKE_GH_LOG"
if [ "$1 $2" = "issue list" ]; then
  [ -z "${FAKE_LIST_FAIL:-}" ] || exit 1
  cat "$FAKE_GH_ISSUES"
  exit 0
fi
body=""
prev=""
for arg in "$@"; do
  if [ "$prev" = "--body-file" ]; then body="$arg"; fi
  prev="$arg"
done
if [ "$1 $2" = "issue create" ]; then
  cp "$body" "$FAKE_GH_BODY"
  printf "42" > "$FAKE_GH_STATE"
  echo "https://github.com/dsactivi-2/StepSales_v2/issues/42"
  exit 0
fi
if [ "$1 $2" = "issue edit" ]; then
  [ "$3" = "$(cat "$FAKE_GH_STATE")" ] || exit 7
  cp "$body" "$FAKE_GH_BODY"
  exit 0
fi
exit 8
"""


class _Server:
    def __init__(self, responses: dict[str, tuple[int, str]]) -> None:
        self.responses = responses
        self.requests: list[dict[str, Any]] = []
        outer = self

        class Handler(BaseHTTPRequestHandler):
            def do_GET(self) -> None:
                outer.requests.append(
                    {
                        "method": self.command,
                        "path": self.path,
                        "key": self.headers.get("X-N8N-API-KEY"),
                    }
                )
                key = self.path.rsplit("/", 1)[-1]
                status, body = outer.responses.get(key, (404, '{"message":"nicht gefunden"}'))
                raw = body.encode("utf-8")
                self.send_response(status)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(raw)))
                self.end_headers()
                self.wfile.write(raw)

            def log_message(self, *_args: object) -> None:
                return

        self.httpd = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.thread = threading.Thread(target=self.httpd.serve_forever, daemon=True)

    @property
    def url(self) -> str:
        host, port = self.httpd.server_address[:2]
        return f"http://{host}:{port}"

    def __enter__(self) -> _Server:
        self.thread.start()
        return self

    def __exit__(self, *_args: object) -> None:
        self.httpd.shutdown()
        self.httpd.server_close()
        self.thread.join(timeout=5)


@contextmanager
def _server(responses: dict[str, tuple[int, str]]) -> Iterator[_Server]:
    with _Server(responses) as server:
        yield server


def _source(name: str, codes: list[str]) -> str:
    blocks = []
    variables = []
    for index, code in enumerate(codes):
        var = "start" if index == 0 else f"node{index}"
        node_name = "Start" if index == 0 else f"Node {index}"
        variables.append(var)
        blocks.append(
            "const "
            + var
            + " = node({\n"
            + "  type: 'n8n-nodes-base.code',\n"
            + "  version: 2,\n"
            + "  config: { name: '"
            + node_name
            + "', parameters: { mode: 'runOnceForAllItems', jsCode: `"
            + code
            + "` } }\n"
            + "});"
        )
    tail = (
        f".add({variables[0]}).to({variables[1]})"
        if len(variables) > 1
        else f".add({variables[0]})"
    )
    return (
        "import { node, workflow } from '@n8n/workflow-sdk';\n\n"
        + "\n\n".join(blocks)
        + f"\n\nexport default workflow('{name}', 'StepSales – {name}'){tail};\n"
    )


def _export(entry: dict[str, Any], codes: list[str] | None = None) -> dict[str, Any]:
    used = codes if codes is not None else entry["codes"]
    nodes = []
    for index, code in enumerate(used):
        nodes.append(
            {
                "id": f"00000000-0000-4000-8000-00000000000{index}",
                "name": "Start" if index == 0 else f"Node {index}",
                "type": "n8n-nodes-base.code",
                "typeVersion": 2,
                "position": [index * 200, 0],
                "parameters": {"mode": "runOnceForAllItems", "jsCode": code},
            }
        )
    connections = {}
    if len(used) > 1:
        connections["Start"] = {"main": [[{"node": "Node 1", "type": "main", "index": 0}]]}
    return {
        "_secret": "FIKTIV-GEHEIM",
        "id": entry["id"],
        "name": f"StepSales – {entry['name']}",
        "active": False,
        "nodes": nodes,
        "connections": connections,
    }


def _repo(
    tmp_path: Path,
    entries: list[dict[str, Any]],
    known: dict[str, str] | None = None,
    extra_rows: list[str] | None = None,
) -> Path:
    root = tmp_path / "repo"
    wf_dir = root / "n8n/workflows"
    src_dir = wf_dir / "src"
    src_dir.mkdir(parents=True)
    for entry in entries:
        entry.setdefault("codes", ["return [{ json: { ok: true } }];"])
        entry.setdefault("source", f"src/{entry['name'].lower()}.ts")
        if entry["source"]:
            (root / "n8n/workflows" / entry["source"]).write_text(
                _source(entry["name"], entry["codes"]), encoding="utf-8"
            )
    lines = [
        "# Test-README",
        "",
        "## Stand in n8n",
        "| Workflow | Version in n8n | Code-Nodes gleich `main` |",
        "| --- | --- | --- |",
    ]
    for entry in entries:
        value = (known or {}).get(entry["name"], f"{len(entry['codes'])} von {len(entry['codes'])}")
        lines.append(f"| {entry['name']} | `{entry['id']}` | {value} |")
    lines.extend(
        [
            "",
            "## Übersicht",
            "| Workflow | ID | Auslöser | Aufgabe | Einstellungen |",
            "| --- | --- | --- | --- | --- |",
        ]
    )
    for entry in entries:
        source = f", Quelle `{entry['source']}`" if entry["source"] else ""
        lines.append(
            f"| StepSales – {entry['name']} | `{entry['id']}` | Manuell | Test{source} | – |"
        )
    lines.extend(extra_rows or [])
    (wf_dir / "README.md").write_text("\n".join(lines) + "\n", encoding="utf-8")
    return root


def _entry(name: str, workflow_id: str, **extra: Any) -> dict[str, Any]:
    return {"name": name, "id": workflow_id, **extra}


def _tool_files(tmp_path: Path) -> tuple[Path, Path, Path, Path]:
    bin_dir = tmp_path / "bin"
    bin_dir.mkdir(exist_ok=True)
    gh = bin_dir / "gh"
    gh.write_text(FAKE_GH, encoding="utf-8")
    gh.chmod(0o755)
    return bin_dir, tmp_path / "issues.json", tmp_path / "gh.log", tmp_path / "body.md"


def _run(
    tmp_path: Path,
    root: Path,
    base_url: str,
    *,
    existing: list[dict[str, Any]] | None = None,
    **extra: str,
) -> tuple[subprocess.CompletedProcess[str], list[str], Path, Path]:
    if shutil.which("node") is None:
        pytest.skip("node fehlt – Drift-Skript nicht ausführbar")
    bin_dir, issues_file, log, body_file = _tool_files(tmp_path)
    state_file = tmp_path / "state"
    issues_file.write_text(json.dumps(existing or []).replace("__STATE__", "42"), encoding="utf-8")
    temp_dir = tmp_path / "tmp"
    temp_dir.mkdir(exist_ok=True)
    log.unlink(missing_ok=True)
    api_key = extra.pop("N8N_API_KEY", "test-key")
    env = {
        **os.environ,
        **extra,
        "PATH": f"{bin_dir}{os.pathsep}{os.environ['PATH']}",
        "TMPDIR": str(temp_dir),
        "N8N_API_KEY": api_key,
        "N8N_BASE_URL": base_url,
        "GH_TOKEN": "test",
        "GH_REPO": "dsactivi-2/StepSales_v2",
        "GITHUB_SERVER_URL": "https://github.com",
        "GITHUB_RUN_ID": "99",
        "FAKE_GH_ISSUES": str(issues_file),
        "FAKE_GH_LOG": str(log),
        "FAKE_GH_BODY": str(body_file),
        "FAKE_GH_STATE": str(state_file),
    }
    result = subprocess.run(
        ["node", str(SCRIPT), "--root", str(root)],
        env=env,
        capture_output=True,
        text=True,
        check=False,
    )
    calls = log.read_text(encoding="utf-8").splitlines() if log.exists() else []
    return result, calls, body_file, temp_dir


def test_all_readme_workflows_are_compared_and_the_api_is_only_read(tmp_path: Path) -> None:
    eins = _entry("Eins", "AbCdEfGhIjKlMnOp")
    zwei = _entry("Zwei", "QrStUvWxYzAbCdEf")
    root = _repo(
        tmp_path,
        [eins, zwei],
        extra_rows=[
            "| StepSales – Alt | `ZzYyXxWwVvUuTtSs` | Manuell | Gelöscht; in n8n archiviert | – |",
            (
                "| StepSales – Neu | noch nicht in n8n (nur Quelltext) | Manuell "
                "| Quelle `src/neu.ts` | – |"
            ),
        ],
    )
    with _server(
        {
            eins["id"]: (200, json.dumps(_export(eins))),
            zwei["id"]: (200, json.dumps(_export(zwei))),
        }
    ) as server:
        result, calls, _, temp_dir = _run(tmp_path, root, server.url)
        assert result.returncode == 0, result.stdout + result.stderr
        assert "Workflows verglichen: 2 von 2" in result.stdout
        assert "gleich: 2 · bekannte Abweichung: 0 · Drift: 0 · nicht geprüft: 0" in result.stdout
        assert "Kein neuer Drift erkannt" in result.stdout
        assert "Alt (archiviert)" in result.stdout and "Neu (noch nicht in n8n)" in result.stdout
        assert [r["path"] for r in server.requests] == [
            f"/api/v1/workflows/{eins['id']}",
            f"/api/v1/workflows/{zwei['id']}",
        ]
        assert {r["method"] for r in server.requests} == {"GET"}
        assert {r["key"] for r in server.requests} == {"test-key"}
    assert calls == []
    assert "FIKTIV-GEHEIM" not in result.stdout
    assert list(temp_dir.iterdir()) == []


def test_changed_code_opens_one_ticket_and_reuses_it(tmp_path: Path) -> None:
    changed = _entry("Eins", "AbCdEfGhIjKlMnOp", codes=["return [{ json: { alt: true } }];"])
    equal = _entry("Zwei", "QrStUvWxYzAbCdEf")
    root = _repo(tmp_path, [changed, equal])
    responses = {
        changed["id"]: (200, json.dumps(_export(changed, ["return [{ json: { neu: true } }];"]))),
        equal["id"]: (200, json.dumps(_export(equal))),
    }
    with _server(responses) as server:
        first, calls, body_file, _ = _run(tmp_path, root, server.url)
        assert first.returncode == 1, first.stdout + first.stderr
        assert "Drift: 1" in first.stdout
        assert "Workflows verglichen: 2 von 2" in first.stdout
        assert sum(line.startswith("issue create ") for line in calls) == 1
        assert not any(line.startswith("issue edit ") for line in calls)
        body = body_file.read_text(encoding="utf-8")
        assert "Eins" in body and "Code" in body
        assert "FIKTIV-GEHEIM" not in body and "return [" not in body
        assert "Lauf ansehen" in body

        second, more_calls, body_file, _ = _run(
            tmp_path,
            root,
            server.url,
            existing=[
                {
                    "number": 42,
                    "title": "chore: n8n-Quelltext-Drift erkannt (2026-12-29)",
                    "author": {"login": "github-actions[bot]"},
                }
            ],
        )
        assert second.returncode == 1, second.stdout + second.stderr
        combined = calls + more_calls
        assert sum(line.startswith("issue create ") for line in combined) == 1
        assert sum(line.startswith("issue edit 42 ") for line in combined) == 1
        assert "Drift-Ticket #42 aktualisiert" in second.stdout
        assert "Eins" in body_file.read_text(encoding="utf-8")


@pytest.mark.parametrize(
    "response",
    [
        (200, "kein json"),
        (200, '{"name": "ohne Nodes"}'),
        (500, '{"message": "kaputt"}'),
    ],
    ids=["kein-json", "ohne-nodes", "http-500"],
)
def test_unreadable_export_is_not_equal_and_creates_no_ticket(
    tmp_path: Path, response: tuple[int, str]
) -> None:
    kaputt = _entry("Eins", "AbCdEfGhIjKlMnOp")
    equal = _entry("Zwei", "QrStUvWxYzAbCdEf")
    root = _repo(tmp_path, [kaputt, equal])
    with _server(
        {
            kaputt["id"]: response,
            equal["id"]: (200, json.dumps(_export(equal))),
        }
    ) as server:
        result, calls, body_file, _ = _run(tmp_path, root, server.url)
    assert result.returncode == 2, result.stdout + result.stderr
    assert "Workflows verglichen: 1 von 2" in result.stdout
    assert "nicht geprüft: 1" in result.stdout
    assert "nicht als gleich" in result.stdout
    assert "### Nicht geprüft" in result.stdout
    assert "gleich: 1" in result.stdout
    assert calls == []
    assert not body_file.exists()


def test_known_deviation_from_readme_does_not_open_a_ticket(tmp_path: Path) -> None:
    known = _entry(
        "Eins",
        "AbCdEfGhIjKlMnOp",
        codes=["return [{ json: { a: 1 } }];", "return [{ json: { b: 2 } }];"],
    )
    root = _repo(tmp_path, [known], known={"Eins": "1 von 2"})
    changed = ["return [{ json: { a: 1 } }];", "return [{ json: { b: 3 } }];"]
    with _server({known["id"]: (200, json.dumps(_export(known, changed)))}) as server:
        result, calls, body_file, _ = _run(tmp_path, root, server.url)
    assert result.returncode == 0, result.stdout + result.stderr
    assert "bekannte Abweichung: 1" in result.stdout
    assert "wie in der README dokumentiert" in result.stdout
    assert "Drift: 0" in result.stdout
    assert calls == []
    assert not body_file.exists()


def test_undocumented_code_drift_is_still_reported(tmp_path: Path) -> None:
    entry = _entry("Eins", "AbCdEfGhIjKlMnOp", codes=["return [{ json: { a: 1 } }];"])
    root = _repo(tmp_path, [entry], known={"Eins": "1 von 1"})
    changed = ["return [{ json: { a: 2 } }];"]
    with _server({entry["id"]: (200, json.dumps(_export(entry, changed)))}) as server:
        result, calls, _, _ = _run(tmp_path, root, server.url)
    assert result.returncode == 1, result.stdout + result.stderr
    assert "Code 0 von 1, README nennt 1 von 1" in result.stdout
    assert sum(line.startswith("issue create ") for line in calls) == 1


def test_documented_non_code_difference_is_known_but_a_new_node_is_drift(tmp_path: Path) -> None:
    entry = _entry("Eins", "AbCdEfGhIjKlMnOp")
    root = _repo(tmp_path, [entry])
    notes = _export(entry)
    notes["nodes"][0]["notes"] = "FIKTIVER Hinweis"
    with _server({entry["id"]: (200, json.dumps(notes))}) as server:
        known_result, known_calls, _, _ = _run(tmp_path, root, server.url)
    assert known_result.returncode == 0, known_result.stdout + known_result.stderr
    assert "bekannte Abweichung: 1" in known_result.stdout
    assert "außerhalb des Codes" in known_result.stdout
    assert known_calls == []

    extra = _export(entry)
    extra["nodes"].append(
        {
            "name": "Extra",
            "type": "n8n-nodes-base.noOp",
            "typeVersion": 1,
            "parameters": {},
        }
    )
    with _server({entry["id"]: (200, json.dumps(extra))}) as server:
        drift_result, drift_calls, _, _ = _run(tmp_path, root, server.url)
    assert drift_result.returncode == 1, drift_result.stdout + drift_result.stderr
    assert "außerhalb der dokumentierten Bereiche" in drift_result.stdout
    assert sum(line.startswith("issue create ") for line in drift_calls) == 1


def test_missing_secret_skips_without_network_or_ticket(tmp_path: Path) -> None:
    entry = _entry("Eins", "AbCdEfGhIjKlMnOp")
    root = _repo(tmp_path, [entry])
    with _server({}) as server:
        result, calls, _, _ = _run(tmp_path, root, server.url, N8N_API_KEY="")
        assert result.returncode == 0, result.stdout + result.stderr
        assert "Drift-Check übersprungen" in result.stdout
        assert server.requests == []
    assert calls == []


def test_failed_issue_list_blocks_all_writes(tmp_path: Path) -> None:
    entry = _entry("Eins", "AbCdEfGhIjKlMnOp")
    root = _repo(tmp_path, [entry])
    changed = ["return [{ json: { anders: true } }];"]
    with _server({entry["id"]: (200, json.dumps(_export(entry, changed)))}) as server:
        result, calls, body_file, _ = _run(tmp_path, root, server.url, FAKE_LIST_FAIL="1")
    assert result.returncode == 2
    assert len(calls) == 1 and calls[0].startswith("issue list ")
    assert not body_file.exists()


def test_active_row_without_source_is_not_checked(tmp_path: Path) -> None:
    missing = _entry("Eins", "AbCdEfGhIjKlMnOp", source="")
    equal = _entry("Zwei", "QrStUvWxYzAbCdEf")
    root = _repo(tmp_path, [missing, equal])
    with _server({equal["id"]: (200, json.dumps(_export(equal)))}) as server:
        result, calls, _, _ = _run(tmp_path, root, server.url)
        assert [r["path"] for r in server.requests] == [f"/api/v1/workflows/{equal['id']}"]
    assert result.returncode == 2
    assert "keine Quelldatei in der README" in result.stdout
    assert "Workflows verglichen: 1 von 2" in result.stdout
    assert calls == []


def test_every_active_overview_row_has_an_existing_source() -> None:
    text = README.read_text(encoding="utf-8")
    section = text.split("\n## Übersicht\n", 1)[1].split("\n## ", 1)[0]
    found = []
    for line in section.splitlines():
        if not line.startswith("| StepSales – "):
            continue
        cells = [cell.strip() for cell in line.strip().strip("|").split("|")]
        if cells[1].startswith("noch nicht in n8n") or "in n8n archiviert" in line:
            continue
        match = re.search(r"`(src/[A-Za-z0-9._/-]+\.ts)`", line)
        assert match, f"Quelle fehlt in der Übersicht bei {cells[0]}"
        assert (SRC_DIR / Path(match.group(1)).name).exists(), match.group(1)
        found.append(cells[0])
    assert len(found) == 21
