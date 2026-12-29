"""Die PR-Beschreibung kommt begrenzt und abgegrenzt in den Auftrag (Graphify, PR #878)."""

from __future__ import annotations

import os
import subprocess
import textwrap
from pathlib import Path

import pytest

WORKFLOWS = Path(__file__).resolve().parents[2] / ".github" / "workflows"
NOTE = "[PR-Body gekuerzt"


@pytest.mark.parametrize(
    ("name", "order"),
    [
        ("opencode-prompt-review.yml", "auftrag.md"),
        ("opencode-review.yml", "review-auftrag.md"),
    ],
)
@pytest.mark.parametrize(
    ("body", "cut"), [("x" * 10000, False), ("x" * 9999 + "ä", True), ("y" * 500_000, True)]
)
def test_long_pr_text_is_cut_and_fenced(
    tmp_path: Path, name: str, order: str, body: str, cut: bool
) -> None:
    text = (WORKFLOWS / name).read_text(encoding="utf-8")
    start = text.rindex("run: |\n", 0, text.index(f'}} > "$RUNNER_TEMP/{order}"')) + 7
    end = text.index(f'}} > "$RUNNER_TEMP/{order}"') + len(f'}} > "$RUNNER_TEMP/{order}"')
    (tmp_path / "body").write_text(body, encoding="utf-8")
    fake = tmp_path / "gh"
    fake.write_text(
        f"#!/bin/sh\ncase \"$*\" in *body*) cat '{tmp_path}/body';; *) echo Titel;; esac\n",
        encoding="utf-8",
    )
    fake.chmod(0o755)
    for patch in ("diff.patch", "prompt-diff.patch"):
        (tmp_path / patch).write_text("+neu\n", encoding="utf-8")
    env = {
        "PATH": f"{tmp_path}{os.pathsep}{os.environ['PATH']}",
        "RUNNER_TEMP": str(tmp_path),
        "GH_REPO": "o/r",
        "PR_NR": "1",
    }
    script = textwrap.dedent(text[start:end])
    subprocess.run(["bash", "-e", "-c", script], env=env, check=True)  # noqa: S603, S607
    result = (tmp_path / order).read_bytes().decode("utf-8")  # wirft bei halbem Zeichen
    assert (NOTE in result) is cut
    fence = "`" * 10001
    quoted = result.split(fence + "markdown\n")[1].split("\n" + fence + "\n")[0]
    assert quoted.startswith(body[:9999]) and len(quoted) < 10_100
