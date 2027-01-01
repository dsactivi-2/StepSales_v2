"""Smoke-Tests: schnelle Grundprüfung, dass nichts Offensichtliches kaputt ist.

Diese Tests laufen in Sekunden und brauchen keine externen Dienste. Sie fangen die
häufigsten Bruchstellen ab: Module lassen sich nicht importieren, Pflichtdateien fehlen,
JSON-Dateien sind kaputt. Die ausführliche Prüfung bleibt der CI-Workflow (ci.yml).
"""

from __future__ import annotations

import importlib
import json
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]
AGENT_SRC = ROOT / "agent" / "src" / "stepsales_agent"

# Alle Python-Module des Agents, die importierbar sein müssen.
AGENT_MODULES = [
    "stepsales_agent",
    "stepsales_agent.config",
    "stepsales_agent.models",
    "stepsales_agent.campaign",
    "stepsales_agent.call_context",
    "stepsales_agent.prompts",
    "stepsales_agent.strategies",
    "stepsales_agent.transcript",
    "stepsales_agent.telemetry",
    "stepsales_agent.dnc_guard",
    "stepsales_agent.dnc_marker",
    "stepsales_agent.hormones",
    "stepsales_agent.human_guard",
    "stepsales_agent.auto_hangup",
    "stepsales_agent.call_quality",
    "stepsales_agent.session_tags",
    "stepsales_agent.open_questions",
    "stepsales_agent.error_report",
    "stepsales_agent.n8n_client",
    "stepsales_agent.inbound",
    "stepsales_agent.web_test",
    "stepsales_agent.sales_agent",
    "stepsales_agent.main",
]

# Pflichtdateien, ohne die das Projekt nicht bauen oder deployen kann.
REQUIRED_FILES = [
    "AGENTS.md",
    "README.md",
    "SECURITY.md",
    "CHANGELOG.md",
    ".env.example",
    "agent/pyproject.toml",
    "agent/uv.lock",
    "agent/src/stepsales_agent/__init__.py",
    "agent/src/stepsales_agent/main.py",
    "agent/src/stepsales_agent/config.py",
    "dashboard/package.json",
    "dashboard/package-lock.json",
    "dashboard/tsconfig.json",
    "dashboard/wrangler.jsonc",
    "dashboard/src/index.ts",
    "n8n/workflows/package.json",
    "n8n/workflows/package-lock.json",
    "airtable/schema.json",
    "airtable/schema.md",
    "website/wrangler.jsonc",
    "website/public/index.html",
    "website/worker.js",
    "telephony/livekit/outbound-trunk.template.json",
    "telephony/livekit/inbound-trunk.template.json",
    "telephony/livekit/dispatch-rule.template.json",
]

# JSON-Dateien, die valide sein müssen.
JSON_FILES = [
    "airtable/schema.json",
    "telephony/livekit/outbound-trunk.template.json",
    "telephony/livekit/inbound-trunk.template.json",
    "telephony/livekit/dispatch-rule.template.json",
    "dashboard/package.json",
    "dashboard/tsconfig.json",
    "dashboard/schema-generator.json",
    "n8n/workflows/package.json",
    "renovate.json",
    ".mcp.json",
]


@pytest.mark.parametrize("module", AGENT_MODULES)
def test_module_imports(module: str) -> None:
    """Jedes Agent-Modul lässt sich importieren, ohne dass es beim Laden abstürzt."""
    importlib.import_module(module)


@pytest.mark.parametrize("relpath", REQUIRED_FILES)
def test_required_file_exists(relpath: str) -> None:
    """Alle Pflichtdateien sind vorhanden."""
    path = ROOT / relpath
    assert path.is_file(), f"Pflichtdatei fehlt: {relpath}"
    assert path.stat().st_size > 0, f"Pflichtdatei ist leer: {relpath}"


@pytest.mark.parametrize("relpath", JSON_FILES)
def test_json_is_valid(relpath: str) -> None:
    """Alle JSON-Konfigurationsdateien lassen sich parsen."""
    path = ROOT / relpath
    assert path.is_file(), f"JSON-Datei fehlt: {relpath}"
    with path.open(encoding="utf-8") as f:
        json.load(f)


def test_agent_source_files_exist() -> None:
    """Der Agent-Quelltext ist da und nicht leer."""
    py_files = list(AGENT_SRC.glob("*.py"))
    assert len(py_files) >= 20, f"Nur {len(py_files)} Python-Dateien in {AGENT_SRC}"


def test_agent_test_files_exist() -> None:
    """Die Test-Suite ist vorhanden."""
    tests_dir = ROOT / "agent" / "tests"
    test_files = list(tests_dir.glob("test_*.py"))
    assert len(test_files) >= 50, f"Nur {len(test_files)} Test-Dateien in {tests_dir}"


def test_dashboard_source_exists() -> None:
    """Dashboard-Quelltext ist vorhanden."""
    src = ROOT / "dashboard" / "src"
    ts_files = list(src.glob("*.ts"))
    assert len(ts_files) >= 10, f"Nur {len(ts_files)} TypeScript-Dateien in {src}"


def test_n8n_source_exists() -> None:
    """n8n-Workflow-Quelltext ist vorhanden."""
    src = ROOT / "n8n" / "workflows" / "src"
    ts_files = list(src.glob("*.ts"))
    assert len(ts_files) >= 10, f"Nur {len(ts_files)} TypeScript-Dateien in {src}"


def test_website_pages_exist() -> None:
    """Alle öffentlichen Webseite-Seiten sind vorhanden."""
    public = ROOT / "website" / "public"
    pages = (
        "index.html",
        "impressum.html",
        "datenschutz.html",
        "angaben.html",
        "datenschutz-kontakte.html",
        "404.html",
    )
    for page in pages:
        assert (public / page).is_file(), f"Webseite fehlt: {page}"


def test_env_example_has_no_secrets() -> None:
    """In .env.example stehen nur Leerstellen, keine echten Secrets."""
    env = (ROOT / ".env.example").read_text(encoding="utf-8")
    for line in env.splitlines():
        line = line.strip()
        if not line or line.startswith("#"):
            continue
        if "=" in line:
            _, _, value = line.partition("=")
            value = value.strip()
            assert value == "", (
                f".env.example enthält einen Wert (möglicherweise ein Secret): {line}"
            )


def test_no_env_file_committed() -> None:
    """Keine .env-Datei im Repo (Secrets gehören nicht ins Git)."""
    assert not (ROOT / ".env").exists(), ".env darf nicht committet werden"
    assert not (ROOT / "agent" / ".env").exists(), "agent/.env darf nicht committet werden"
