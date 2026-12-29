"""Der Dashboard-Lauf startet auch, wenn sich Dateien ändern, die seine Tests lesen (#915)."""

from __future__ import annotations

import os
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
DASHBOARD = ROOT / "dashboard"
WORKFLOW = ROOT / ".github/workflows/dashboard.yml"
OWN = {"dashboard/**", ".github/workflows/dashboard.yml"}


def _files_read_outside_dashboard() -> set[str]:
    found = set()
    for folder in ("src", "test", "scripts", "dev", "public"):
        for file in (DASHBOARD / folder).rglob("*"):
            if file.suffix not in {".ts", ".js", ".mjs"}:
                continue
            text = file.read_text(encoding="utf-8")
            for relative in re.findall(r"""['"`]((?:\.\./)+[^'"`\s]+)['"`]""", text):
                path = Path(os.path.normpath(file.parent / relative))
                if not path.is_relative_to(DASHBOARD):
                    found.add(path.relative_to(ROOT).as_posix())
            # scripts/generate-schema.mjs: join(REPO_ROOT, 'airtable', 'schema.json')
            for parts in re.findall(r"join\(REPO_ROOT,((?:\s*'[^']+',?)+)\s*\)", text):
                found.add("/".join(re.findall(r"'([^']+)'", parts)))
    return found


def test_path_filters_cover_every_file_the_dashboard_reads() -> None:
    needed = _files_read_outside_dashboard()
    assert {"airtable/schema.json", "n8n/workflows/src/dispatcher.ts"} <= needed
    text = WORKFLOW.read_text(encoding="utf-8")
    filters = re.findall(r"^    paths:\n((?:      - .+\n)+)", text, re.MULTILINE)
    assert len(filters) == 2  # pull_request und push
    for block in filters:
        assert set(re.findall(r'- "(.+)"', block)) == needed | OWN
