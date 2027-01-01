"""Smoke-Tests: schnelle Grundprüfung, dass nichts Offensichtliches kaputt ist.

Diese Tests laufen in Sekunden und brauchen keine externen Dienste. Sie fangen die
häufigsten Bruchstellen ab: Module lassen sich nicht importieren, Pflichtdateien fehlen,
JSON-Dateien sind kaputt. Die ausführliche Prüfung bleibt der CI-Workflow (ci.yml).
"""

from __future__ import annotations

import importlib
import json
import os
import re
import shutil
import subprocess
import sys
from pathlib import Path

import pytest
import yaml

ROOT = Path(__file__).resolve().parents[2]
VERIFY = ROOT / ".github" / "workflows" / "verify.yml"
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


def _lines_with_value(path: Path) -> list[int]:
    """Nur Zeilennummern: Was der Test selbst in der Hand hat, kann pytest ausgeben."""
    lines = path.read_text(encoding="utf-8").splitlines()
    return [
        number
        for number, line in enumerate(lines, 1)
        if not line.strip().startswith("#") and line.partition("=")[2].strip()
    ]


def test_env_example_has_no_secrets() -> None:
    """In .env.example stehen nur Leerstellen, keine echten Secrets."""
    numbers = _lines_with_value(ROOT / ".env.example")
    if numbers:
        # Kein assert: pytest schriebe die verglichenen Werte ins Job-Log.
        pytest.fail(
            f".env.example enthält Werte (möglicherweise Secrets), Zeilen: {numbers}",
            pytrace=False,
        )


@pytest.mark.parametrize(
    "options",
    [
        ["-q"],  # verify.yml
        ["-m", "not live"],  # ci.yml
        ["-vv", "--showlocals", "--tb=long"],  # gesprächigste Ausgabe
    ],
    ids=["verify", "ci", "showlocals"],
)
def test_env_example_check_never_prints_the_value(tmp_path: Path, options: list[str]) -> None:
    """Der Test oben läuft in einer Kopie mit synthetischem Wert; die echte Ausgabe zählt."""
    sentinel = "NUR-SYNTHETISCH-4711"
    tests = tmp_path / "agent" / "tests"
    tests.mkdir(parents=True)
    shutil.copy(__file__, tests / "test_smoke.py")
    shutil.copy(ROOT / "agent" / "pyproject.toml", tmp_path / "agent")
    (tmp_path / ".env.example").write_text(f"# Test\nLEER=\nFIKTIV={sentinel}\n", encoding="utf-8")
    target = "tests/test_smoke.py::test_env_example_has_no_secrets"
    result = subprocess.run(
        [sys.executable, "-m", "pytest", target, *options],
        cwd=tmp_path / "agent",
        capture_output=True,
        text=True,
        check=False,
    )
    output = result.stdout + result.stderr
    assert sentinel not in output
    assert result.returncode == 1
    assert "Zeilen: [3]" in output


def _git_env() -> dict[str, str]:
    """Ohne GIT_*: In einem Git-Hook träfe GIT_DIR sonst das echte Repo statt des Test-Repos."""
    return {key: value for key, value in os.environ.items() if not key.startswith("GIT_")}


def _env_check(repo: Path) -> subprocess.CompletedProcess[str]:
    """Führt den Schritt aus verify.yml in ``repo`` aus: eine Regel für Workflow und Test."""
    steps = yaml.safe_load(VERIFY.read_text(encoding="utf-8"))["jobs"]["dateien"]["steps"]
    script = next(s["run"] for s in steps if s.get("name") == "Keine .env-Datei committet")
    return subprocess.run(
        ["bash", "-c", script],
        cwd=repo,
        env=_git_env(),
        capture_output=True,
        text=True,
        check=False,
    )


def _repo(path: Path, tracked: list[str]) -> Path:
    subprocess.run(["git", "init", "-q", str(path)], env=_git_env(), check=True)
    for name in tracked:
        file = path / name
        file.parent.mkdir(parents=True, exist_ok=True)
        file.write_text("FIKTIV=NUR-SYNTHETISCH-4711\n", encoding="utf-8")
        subprocess.run(["git", "-C", str(path), "add", "-f", name], env=_git_env(), check=True)
    return path


def test_no_env_file_committed() -> None:
    """Keine .env-Datei im Repo (Secrets gehören nicht ins Git)."""
    result = _env_check(ROOT)
    assert result.returncode == 0, result.stdout + result.stderr


@pytest.mark.parametrize(
    "name",
    [
        ".env",
        ".env.local",
        "agent/.env",
        "dashboard/.env.production",
        "a/b c/ü/.env",
        "a/.env.example.bak",
    ],
)
def test_env_check_finds_tracked_files_everywhere(tmp_path: Path, name: str) -> None:
    result = _env_check(_repo(tmp_path, ["README.md", name]))
    assert result.returncode == 1
    assert "::error::" in result.stdout
    assert "NUR-SYNTHETISCH-4711" not in result.stdout + result.stderr


def test_env_check_allows_untracked_files_and_examples(tmp_path: Path) -> None:
    """Eine lokale .env ist erlaubt, ob von .gitignore erfasst oder nicht."""
    repo = _repo(tmp_path, [".env.example", "agent/.env.example", "src/env.py", "docs/x.env.md"])
    for name in (".env", "agent/.env", "src/.env.local"):
        (repo / name).write_text("FIKTIV=NUR-SYNTHETISCH-4711\n", encoding="utf-8")
    result = _env_check(repo)
    assert result.returncode == 0, result.stdout + result.stderr


def test_env_check_fails_when_git_fails(tmp_path: Path) -> None:
    """Ohne Antwort von git gibt es kein „Keine .env-Datei“."""
    repo = _repo(tmp_path, ["README.md", "agent/.env"])
    (repo / ".git" / "index").write_bytes(b"kaputt")
    result = _env_check(repo)
    assert result.returncode not in (0, 1)
    assert "fatal:" in result.stderr
    assert "Keine .env-Datei" not in result.stdout


# Vor --locked sind nur uv-Optionen erlaubt: Nach dem Befehl (``uv run pytest --locked``) bekäme
# ihn pytest, nicht uv. Optionen mit Wert stehen einzeln da, sonst zählt der Befehl als Wert.
UV_LOCKED = re.compile(
    r"uv (?:run|sync)"
    r"(?: --(?:project|directory|group|extra|with|python) [^\s-]\S*| -\S+)*? --locked\b"
)


def _unlocked_uv_calls(text: str) -> list[str]:
    calls = re.findall(r"\buv (?:run|sync)\b[^\n;&|]*", text)
    return [call for call in calls if not UV_LOCKED.match(call)]


@pytest.mark.parametrize(
    "line",
    [
        "uv sync --locked",
        "uv run --locked pytest -q",
        "uv run --project agent --locked pytest",
        "uv run --project=agent -q --locked pytest",
    ],
)
def test_uv_lock_check_accepts_locked_calls(line: str) -> None:
    assert _unlocked_uv_calls(line) == []


@pytest.mark.parametrize(
    "line",
    [
        "uv sync",
        "uv run pytest -q",
        "uv run pytest --locked",
        "uv run -q pytest --locked",
        "uv run --project agent pytest --locked",
        "uv run --locked ruff check && uv run pytest",
    ],
)
def test_uv_lock_check_finds_unlocked_calls(line: str) -> None:
    assert len(_unlocked_uv_calls(line)) == 1


def test_verify_never_rewrites_uv_lock() -> None:
    """Ohne --locked schreibt ``uv run`` eine veraltete uv.lock neu, und die Prüfung wird grün."""
    text = VERIFY.read_text(encoding="utf-8")
    assert "uv sync" in text and "uv run" in text
    assert _unlocked_uv_calls(text) == []
