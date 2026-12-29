"""CHANGELOG-Generator: das Skript läuft in einem echten Git-Repo mit nachgestelltem ``gh``."""

from __future__ import annotations

import os
import shutil
import subprocess
import textwrap
from pathlib import Path

WORKFLOW = Path(__file__).resolve().parents[2] / ".github/workflows/changelog-generator.yml"
START = "# Changelog\n\n## [Unreleased]\n\n### Added\n- alt\n\n### Changed\n\n### Fixed\n- alt2\n"
FAKE_GH = """#!/usr/bin/env bash
case "$1 $2" in
  "api --paginate") echo "$FILES" ;;
  "pr list") [[ "$*" != *"--head chore/changelog-sammlung --state open"* ]] || cat "$LOG" ;;
  "pr create") echo 1 >> "$LOG" ;;
esac
"""


def _git(cwd: Path, *args: str) -> str:
    cmd = ["git", "-c", "user.name=t", "-c", "user.email=t@example.com", *args]
    return subprocess.run(cmd, cwd=cwd, check=True, capture_output=True, text=True).stdout  # noqa: S603


def test_entries_of_several_merges_end_up_in_one_pull_request(tmp_path: Path) -> None:  # noqa: PLR0915
    origin, work, bin_dir = tmp_path / "origin.git", tmp_path / "work", tmp_path / "bin"
    bin_dir.mkdir()
    (bin_dir / "gh").write_text(FAKE_GH, encoding="utf-8")
    (bin_dir / "gh").chmod(0o755)
    log = tmp_path / "log"
    stderr = tmp_path / "stderr"
    log.touch()
    _git(tmp_path, "init", "-q", "--bare", "-b", "main", str(origin))
    _git(tmp_path, "clone", "-q", str(origin), str(work))
    _git(work, "commit", "-q", "--allow-empty", "-m", "start")

    def on_main(text: str) -> None:
        _git(work, "checkout", "-q", "main")
        (work / "CHANGELOG.md").write_text(text, encoding="utf-8")
        _git(work, "add", "CHANGELOG.md")
        _git(work, "commit", "-q", "-m", "x")
        _git(work, "push", "-q", "origin", "main")

    script = textwrap.dedent(WORKFLOW.read_text(encoding="utf-8").split("run: |\n")[1])

    def merged(number: str, title: str, files: str = "a.py") -> int:
        env = {
            "PATH": f"{bin_dir}{os.pathsep}{os.environ['PATH']}",
            "HOME": str(tmp_path),
            "GH_REPO": "o/r",
            "PR_NR": number,
            "PR_TITLE": title,
            "FILES": files,
            "LOG": str(log),
        }
        with stderr.open("w", encoding="utf-8") as err:
            return subprocess.run(  # noqa: S603
                ["bash", "-c", script],  # noqa: S607
                cwd=work,
                env=env,
                check=False,
                stderr=err,
            ).returncode

    def collected() -> str:
        return _git(origin, "show", "chore/changelog-sammlung:CHANGELOG.md")

    on_main(START)
    merged("1", r"fix(n8n): Pfad \\n und `$(x)` bleiben Text")
    on_main(START.replace("- alt\n", "- von Hand\n- alt\n"))  # gleiche Stelle: kein Konflikt
    merged("2", "feat: neu")
    merged("2", "feat: neu")  # Lauf wiederholt: kein zweiter Eintrag
    merged("3", "docs: selbst eingetragen", "a.py\nCHANGELOG.md")
    text = collected()
    assert "### Added\n- feat: neu (#2)\n- von Hand\n- alt\n" in text
    assert "### Fixed\n- fix(n8n): Pfad \\\\n und `$(x)` bleiben Text (#1)\n- alt2\n" in text
    assert "(#3)" not in text
    assert log.read_text(encoding="utf-8") == "1\n"  # nur ein PR

    _git(work, "push", "-q", "origin", "chore/changelog-sammlung:main")  # Sammel-PR übernommen
    log.write_text("", encoding="utf-8")
    _git(work, "fetch", "-q", "origin")
    merged("4", "chore: danach")
    assert log.read_text(encoding="utf-8") == "1\n"  # danach entsteht ein neuer PR
    assert collected().count("(#1)") == 1 and "### Changed\n- chore: danach (#4)" in collected()

    # Per Squash übernommen: der alte Branch ist kein Vorfahr von main, nichts kommt doppelt.
    # Unreleased ist danach leer: Der Abschnitt entsteht neu, ältere Versionen bleiben unberührt.
    released = collected().replace("## [Unreleased]\n", "## [Unreleased]\n\n## [1.0.0]\n")
    _git(work, "fetch", "-q", "origin")
    _git(work, "checkout", "-q", "-B", "main", "origin/main")
    on_main(released)
    assert merged("5", "fix: neu") == 0
    assert "## [Unreleased]\n\n### Fixed\n- fix: neu (#5)\n\n## [1.0.0]\n" in collected()
    assert collected().count("(#4)") == 1

    real_git = Path(shutil.which("git") or "git").as_posix()

    def fake_git(line: str) -> None:
        text = f'#!/usr/bin/env bash\n{line}\nexec "{real_git}" "$@"\n'
        (bin_dir / "git").write_text(text, encoding="utf-8")
        (bin_dir / "git").chmod(0o755)

    # Jemand schiebt während des Laufs einen Eintrag auf den Branch: beide bleiben erhalten.
    branch = "refs/heads/chore/changelog-sammlung"
    _git(work, "checkout", "-q", "-B", "fremd", "chore/changelog-sammlung")
    text = collected().replace("- fix: neu (#5)\n", "- fix: neu (#5)\n- fix: fremd (#99)\n")
    (work / "CHANGELOG.md").write_text(text, encoding="utf-8")
    _git(work, "commit", "-q", "-m", "fremd", "--", "CHANGELOG.md")
    _git(work, "push", "-q", "origin", "fremd")
    once = tmp_path / "einmal"
    fake_git(
        f'if [ "$1" = commit ] && [ ! -e "{once.as_posix()}" ]; then touch "{once.as_posix()}"; '
        f'"{real_git}" --git-dir="{origin.as_posix()}" update-ref {branch} refs/heads/fremd; fi'
    )
    assert merged("6", "fix: gleichzeitig") == 0
    assert once.exists()
    assert "stale info" in stderr.read_text(encoding="utf-8")  # erster Push abgelehnt
    assert [collected().count(f"(#{nr})") for nr in (5, 6, 99)] == [1, 1, 1]

    # Der Push scheitert immer: rot statt still ohne Eintrag, der Branch bleibt unverändert.
    before = collected()
    pushes = tmp_path / "pushes"
    fake_git(f'[ "$1" != push ] || {{ echo x >> "{pushes.as_posix()}"; exit 1; }}')
    assert merged("8", "fix: abgelehnt") == 1
    assert pushes.read_text(encoding="utf-8").count("x") == 3
    assert collected() == before

    # Branch nicht lesbar: abbrechen statt gesammelte Einträge zu überschreiben.
    fake_git('[ "$1" != ls-remote ] || exit 128')
    assert merged("7", "fix: Netz weg") == 128
    assert collected() == before
