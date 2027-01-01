"""Test-Schutz (.github/scripts/test_schutz.py): Abschwächen von Tests braucht eine Freigabe."""

from __future__ import annotations

import importlib.util
import json
import subprocess
import sys
from datetime import UTC, datetime, timedelta
from pathlib import Path

import pytest
import yaml

ROOT = Path(__file__).resolve().parents[2]
SKRIPT = ROOT / ".github/scripts/test_schutz.py"
spec = importlib.util.spec_from_file_location("test_schutz", SKRIPT)
t = importlib.util.module_from_spec(spec)
spec.loader.exec_module(t)

ALT = "def test_a():\n    assert 1 == 1\n    assert 2 == 2\n\ndef test_b():\n    assert 3 == 3\n"

TOML = "[project]\nversion='1'\n[tool.ruff]\nselect=['S']\n"

PAKET = '{"version": "1", "scripts": {"test": "vitest run"}}'


@pytest.fixture
def repo(tmp_path, monkeypatch):
    monkeypatch.chdir(tmp_path)

    def g(*a):
        subprocess.run(
            ["git", "-c", "user.name=t", "-c", "user.email=t@example.invalid", *a],
            check=True,
            capture_output=True,
        )

    g("init", "-q")
    (tmp_path / "tests").mkdir()
    (tmp_path / "tests/test_ä.py").write_text(ALT)
    (tmp_path / "app.py").write_text("x=1\n")
    (tmp_path / "web_test.py").write_text("x=1\n")
    (tmp_path / "summe_test.py").write_text(ALT)
    (tmp_path / "einzel_test.py").write_text("def test_a():\n    assert 1 == 1\n")
    (tmp_path / "pyproject.toml").write_text(TOML)
    (tmp_path / "package.json").write_text(PAKET)
    (tmp_path / "src").mkdir()
    (tmp_path / "src/summe.test.ts").write_text("test('a', () => { expect(1).toBe(1) })\n")
    (tmp_path / "src/api.spec.md").write_text("# Beschreibung\n")
    (tmp_path / "test_wurzel.py").write_text(ALT)
    g("add", "-A")
    g("commit", "-qm", "a")

    def aendern(fn):
        fn(tmp_path)
        g("add", "-A")
        g("commit", "-qm", "b", "--allow-empty")
        return t.befunde("HEAD~1", "HEAD")

    return aendern


def w(text):
    return lambda p: (p / "tests/test_ä.py").write_text(text)


@pytest.mark.parametrize(
    "fn,teil",
    [
        (lambda p: (p / "tests/test_ä.py").unlink(), "gelöscht"),
        (lambda p: (p / "tests/test_ä.py").rename(p / "alt.py"), "gelöscht"),
        (w(ALT.replace("def test_b", "def b")), "Testfälle"),
        (w(ALT.replace("    assert 2 == 2\n", "")), "Prüfungen"),
        (w(ALT.replace("    assert 2 == 2", "    # assert 2 == 2")), "Prüfungen"),
        (
            lambda p: (p / "src/summe.test.ts").write_text(
                "test('a', () => {\n  // expect(1)\n})\n"
            ),
            "src/summe.test.ts: weniger Prüfungen",
        ),
        (
            w("import pytest\n" + ALT.replace("def test_b", "@pytest.mark.skip\ndef test_b")),
            "übersprungene",
        ),
        (lambda p: (p / "pyproject.toml").write_text(TOML.replace("'S'", "")), "Prüfregeln"),
        (lambda p: (p / "pyproject.toml").unlink(), "Prüfregeln"),
        (
            lambda p: (p / "package.json").write_text(PAKET.replace("vitest run", "true")),
            "Prüfregeln",
        ),
        (lambda p: (p / "src/summe.test.ts").unlink(), "src/summe.test.ts: Testdatei gelöscht"),
        (lambda p: (p / "test_wurzel.py").unlink(), "test_wurzel.py: Testdatei gelöscht"),
        (lambda p: (p / "einzel_test.py").unlink(), "einzel_test.py: Testdatei gelöscht"),
        (lambda p: (p / "summe_test.py").rename(p / "summe.py"), "summe_test.py: Testdatei"),
        (lambda p: (p / "summe_test.py").write_text("x=1\n"), "summe_test.py: Testdatei"),
        (
            lambda p: (p / "summe_test.py").write_text(ALT.replace("    assert 2 == 2\n", "")),
            "summe_test.py: weniger Prüfungen",
        ),
    ],
)
def test_rot(repo, fn, teil):
    assert any(teil in b for b in repo(fn))


@pytest.mark.parametrize(
    "fn",
    [
        lambda p: (p / "app.py").write_text("x=2\n"),
        lambda p: (p / "app.py").unlink(),
        lambda p: (p / "web_test.py").unlink(),  # Produktcode trotz des Namens
        lambda p: (p / "web_test.py").write_text("x=2\n"),
        lambda p: (p / "summe_test.py").rename(p / "betrag_test.py"),
        lambda p: (p / "neu_test.py").write_text(ALT),
        lambda p: (p / "src/api.spec.md").unlink(),  # Beschreibung, kein Test
        w(ALT + "\n# hier kein unittest.skip verwenden\n"),
        w(ALT + "\ndef test_c():\n    assert True\n"),
        lambda p: (p / "tests/test_neu.py").write_text(ALT),
        lambda p: (p / "tests/test_ä.py").rename(p / "tests/test_z.py"),
        lambda p: (p / "src/summe.test.ts").rename(p / "src/test_summe.test.ts"),
        lambda p: None,
        lambda p: (p / "pyproject.toml").write_text(TOML.replace("'1'", "'2'")),
        lambda p: (p / "package.json").write_text(PAKET.replace('"1"', '"2"')),
    ],
)
def test_gruen(repo, fn):
    assert repo(fn) == []


@pytest.mark.parametrize(
    "zeile",
    [
        "@unittest.skipIf(True, 'x')",
        "@skip('x')",
        "@unittest.expectedFailure",
        "raise unittest.SkipTest('x')",
        "self.skipTest('x')",
    ],
)
def test_rot_bei_skips_aus_unittest(repo, zeile):
    assert repo(w(ALT + f"\n{zeile}\n")) == ["tests/test_ä.py: mehr übersprungene Tests (0 -> 1)"]


@pytest.mark.parametrize(
    "alt,neu",
    [
        ("tests/test_ä.py", "tests/test_ä.py.bak"),
        ("tests/test_ä.py", "tests/hilfe.py"),
        ("tests/test_ä.py", "anders/test_ä.py"),
        ("src/summe.test.ts", "src/alt/summe.test.ts"),
        ("src/summe.test.ts", "src/summe.spec.ts"),
    ],
)
def test_rot_wenn_umbenannte_tests_nicht_mehr_laufen(repo, alt, neu):
    def umbenennen(p):
        (p / neu).parent.mkdir(exist_ok=True)
        (p / alt).rename(p / neu)

    assert repo(umbenennen) == [f"{alt}: Testdatei gelöscht, verschoben oder ohne Testfälle"]


def test_jede_datei_eines_diffs_wird_geprueft(repo):
    def aendern(p):
        (p / "app.py").rename(p / "app2.py")
        (p / "package.json").write_text(PAKET.replace("vitest run", "true"))
        (p / "pyproject.toml").write_text(TOML.replace("'S'", ""))
        (p / "src/summe.test.ts").unlink()
        (p / "src/neu.test.ts").write_text("test('neu', () => {})\nconst lang = 'ganz anders'\n")
        (p / "tests/test_ä.py").rename(p / "tests/test_b.py")
        (p / "test_wurzel.py").write_text(ALT.replace("    assert 2 == 2\n", ""))

    assert repo(aendern) == [
        "package.json: Prüfregeln geändert",
        "pyproject.toml: Prüfregeln geändert",
        "src/summe.test.ts: Testdatei gelöscht, verschoben oder ohne Testfälle",
        "test_wurzel.py: weniger Prüfungen (3 -> 2)",
    ]


def test_unbekannter_stand_bricht_ab_statt_gruen_zu_melden(repo):
    repo(lambda p: None)
    with pytest.raises(subprocess.CalledProcessError):
        t.befunde("gibt-es-nicht", "HEAD")


def test_bekannte_grenze_gleich_viele_pruefungen(repo):
    assert repo(w(ALT.replace("3 == 3", "True"))) == []


KOPF = datetime(2027, 1, 1, 12, 0, tzinfo=UTC)


def ereignis(wer, minuten, art="labeled", label="test-aenderung-ok"):
    zeit = (KOPF + timedelta(minutes=minuten)).strftime("%Y-%m-%dT%H:%M:%SZ")
    return {"event": art, "actor": {"login": wer}, "created_at": zeit, "label": {"name": label}}


@pytest.mark.parametrize(
    "ereignisse,soll",
    [
        ([ereignis("dsactivi-2", 5)], True),
        ([ereignis("dsactivi-2", -5)], False),  # neuer Commit nach dem Label
        ([ereignis("dsactivi-2", 0)], False),
        ([ereignis("github-actions[bot]", 5)], False),  # Bot darf nicht freigeben
        ([ereignis("adelddev", 5)], False),
        ([ereignis("dsactivi-2", 5), ereignis("dsactivi-2", 6, "unlabeled")], False),
        ([ereignis("dsactivi-2", 6, "unlabeled"), ereignis("dsactivi-2", 5)], False),
        ([ereignis("dsactivi-2", 6, "unlabeled"), ereignis("dsactivi-2", 7)], True),
        ([ereignis("dsactivi-2", 5), ereignis("dsactivi-2", 9, label="bereit")], True),
        ([ereignis("dsactivi-2", 5, label="bereit")], False),
        ([{"event": "closed", "actor": None, "created_at": "2027-01-01T13:00:00Z"}], False),
        ([ereignis("dsactivi-2", 5) | {"actor": None}], False),  # gelöschtes Konto
        ([], False),
    ],
)
def test_freigabe(ereignisse, soll):
    assert t.freigegeben(ereignisse, KOPF) is soll


CI_JOB = yaml.safe_load((ROOT / ".github/workflows/ci.yml").read_text(encoding="utf-8"))["jobs"][
    "test"
]
SCHRITTE = [s.get("name", s.get("uses", "")) for s in CI_JOB["steps"]]
FAKE_GH = """#!/usr/bin/env bash
case "$*" in
  *"/issues/7/events"*) [ -n "$FAKE_EVENTS" ] && printf '[%s]' "$FAKE_EVENTS" ;;
  *) echo "unerwartet: $*" >&2; exit 2 ;;
esac
"""


@pytest.fixture
def ci(tmp_path, monkeypatch):
    """Führt den CI-Schritt in einem echten Repo mit origin/main aus, gh ist nachgebaut."""
    repo = tmp_path / "repo"
    repo.mkdir()
    bin_ = tmp_path / "bin"
    bin_.mkdir()
    (bin_ / "gh").write_text(FAKE_GH, encoding="utf-8")
    (bin_ / "gh").chmod(0o755)
    (bin_ / "python3").symlink_to(sys.executable)

    def g(*a):
        subprocess.run(
            ["git", "-c", "user.name=t", "-c", "user.email=t@example.invalid", *a],
            check=True,
            capture_output=True,
            cwd=repo,
        )

    def lauf(aendern, *, skript=True, events="[]", stand="2027-01-01T12:00:00Z", main=True):
        g("init", "-q")
        (repo / "tests").mkdir()
        (repo / "tests/test_a.py").write_text(ALT)
        (repo / "pyproject.toml").write_text("[tool.pytest]\nx = 1\n")
        if skript:
            ziel = repo / ".github/scripts/test_schutz.py"
            ziel.parent.mkdir(parents=True)
            ziel.write_text(SKRIPT.read_text(encoding="utf-8"), encoding="utf-8")
        g("add", "-A")
        g("commit", "-qm", "basis")
        g("branch", "main-stand")
        aendern(repo)
        g("add", "-A")
        g("commit", "-qm", "pr", "--allow-empty")
        g("checkout", "-q", "-B", "pr")
        # main ist inzwischen weiter: Der neue Test dort darf nicht als gelöscht zählen.
        g("checkout", "-q", "main-stand")
        (repo / "tests/test_neu_auf_main.py").write_text(ALT)
        g("add", "-A")
        g("commit", "-qm", "main")
        if main:
            g("update-ref", "refs/remotes/origin/main", "HEAD")
        g("checkout", "-q", "pr")
        schritt = CI_JOB["steps"][SCHRITTE.index("Test-Schutz")]
        return subprocess.run(
            ["bash", "-e", "-c", schritt["run"]],
            cwd=repo,
            env={
                "PATH": f"{bin_}:/usr/bin:/bin",
                "RUNNER_TEMP": str(tmp_path),
                "GITHUB_REPOSITORY": "o/r",
                "PR": "7" if stand else "",
                "STAND": stand,
                "HEAD_SHA": "HEAD",
                "FAKE_EVENTS": events,
            },
            capture_output=True,
            text=True,
        )

    return lauf


def loeschen(p):
    (p / "tests/test_a.py").unlink()


def freigabe(minuten=5):
    return json.dumps([ereignis("dsactivi-2", minuten)])


def test_ci_geloeschter_test_ist_rot_und_nennt_datei_und_label(ci):
    r = ci(loeschen)
    assert r.returncode == 1
    assert "tests/test_a.py" in r.stdout and "test-aenderung-ok" in r.stdout


def test_ci_freigabe_macht_gruen(ci):
    r = ci(loeschen, events=freigabe())
    assert r.returncode == 0, r.stderr
    assert "tests/test_a.py" in r.stdout  # bleibt sichtbar


def test_ci_rueckdatierter_commit_nutzt_keine_alte_freigabe(ci, monkeypatch):
    """Die Zeit im Commit ist fälschbar, deshalb zählt die von GitHub gemeldete."""
    monkeypatch.setenv("GIT_COMMITTER_DATE", "2001-01-01T00:00:00Z")
    assert ci(loeschen, events=freigabe(-5)).returncode == 1


def test_ci_ohne_pr_ereignis_gibt_es_keine_freigabe(ci):
    """workflow_dispatch kennt keine Push-Zeit."""
    assert ci(loeschen, events=freigabe(), stand="").returncode == 1


def test_ci_umbenannte_pruefregeln_sind_rot(ci):
    def aendern(p):
        (p / "pyproject.toml").rename(p / "alt.toml")

    r = ci(aendern)
    assert r.returncode == 1
    assert "pyproject.toml: Prüfregeln geändert" in r.stdout


def test_ci_harmlose_aenderung_ist_gruen(ci):
    r = ci(lambda p: (p / "app.py").write_text("x = 1\n"))
    assert r.returncode == 0, r.stderr
    assert "Keine Abschwächung" in r.stdout


def test_ci_nimmt_das_skript_von_main(ci):
    def aendern(p):
        loeschen(p)
        (p / ".github/scripts/test_schutz.py").write_text("print('ok')\n")

    assert ci(aendern).returncode == 1


def test_ci_ereignisse_nicht_lesbar_ist_rot(ci):
    assert ci(lambda p: None, events="").returncode != 0


def test_ci_ohne_stand_von_main_ist_rot(ci):
    assert ci(lambda p: None, main=False).returncode != 0


def test_ci_einfuehrung_des_skripts_nur_hinweis(ci):
    def aendern(p):
        loeschen(p)
        (p / ".github/scripts").mkdir(parents=True)
        (p / ".github/scripts/test_schutz.py").write_text("print('neu')\n")

    r = ci(aendern, skript=False)
    assert r.returncode == 0
    assert "::notice::" in r.stdout


def test_ci_skript_fehlt_ueberall_ist_rot(ci):
    """Nicht geprüft ist nie grün, auch wenn jemand das Skript von main löscht."""
    assert ci(lambda p: None, skript=False).returncode == 1


def test_ci_laeuft_vor_code_aus_dem_pr():
    """Sonst könnte Code aus dem PR (npm, uv, pytest) das Ergebnis vorher verändern."""
    nr = SCHRITTE.index("Test-Schutz")
    assert nr == 1 and "checkout" in SCHRITTE[0]
    assert "continue-on-error" not in CI_JOB["steps"][nr]


def test_ci_stand_kommt_von_github():
    env = CI_JOB["steps"][SCHRITTE.index("Test-Schutz")]["env"]
    assert env["STAND"] == "${{ github.event.pull_request.updated_at }}"


@pytest.mark.parametrize(
    "ausgabe,code,soll",
    [
        ("5526 passed, 12 deselected in 403.59s (0:06:43)", "0", "✅ **Alle Tests bestanden.**"),
        ("2316 passed, 3210 skipped, 12 deselected in 90.1s", "0", "3210 Tests übersprungen"),
        ("1 failed, 2316 passed, 3210 skipped in 90.1s", "1", "3210 Tests übersprungen"),
        ("1 failed, 5525 passed in 90.1s", "1", "❌ **Tests fehlgeschlagen**"),
    ],
)
def test_coverage_kommentar_nennt_uebersprungene(tmp_path, ausgabe, code, soll):
    wf = yaml.safe_load(
        (ROOT / ".github/workflows/test-coverage-comment.yml").read_text(encoding="utf-8")
    )
    steps = wf["jobs"]["coverage"]["steps"]
    (tmp_path / "gh").write_text("#!/bin/sh\n", encoding="utf-8")
    (tmp_path / "gh").chmod(0o755)
    (tmp_path / "test-output.txt").write_text(f"...\n{ausgabe}\n", encoding="utf-8")
    subprocess.run(
        ["bash", "-e", "-c", steps[-1]["run"]],
        check=True,
        cwd=tmp_path,
        env={
            "PATH": f"{tmp_path}:/usr/bin:/bin",
            "RUNNER_TEMP": str(tmp_path),
            "TEST_EXIT": code,
            "PR_NR": "7",
            "LAUF": "https://example.invalid",
        },
    )
    text = (tmp_path / "kommentar.md").read_text(encoding="utf-8")
    assert soll in text
    assert ("Alle Tests bestanden" in text) == (code == "0" and "skipped" not in ausgabe)
    # Ohne luxon überspringt pytest die n8n-Tests (L7).
    assert any(s.get("working-directory") == "n8n/workflows" for s in steps)
