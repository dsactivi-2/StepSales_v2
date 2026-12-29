"""Das Handbuch in Deutsch, Bosnisch und Englisch bleibt gleich aufgebaut (#180, #238).

Geprüft wird nur der Aufbau: gleiche Dateien, gleiche Folge der Überschriften-Ebenen und gleiche
Bilder. Ob die Übersetzung inhaltlich stimmt, prüft ein Mensch.
"""

from __future__ import annotations

import re
from pathlib import Path
from urllib.parse import unquote

import pytest

HANDBUCH = Path(__file__).resolve().parents[2] / "docs/handbuch"
PAGES = sorted(path.name for path in HANDBUCH.glob("*.md"))
FENCE_RE = re.compile(r"^ {0,3}(`{3,}|~{3,}).*?^ {0,3}\1[`~]*[ \t]*$", re.M | re.S)
HEADING_RE = re.compile(r"^(#{1,6}) ", re.M)
IMAGE_RE = re.compile(r"!\[[^\]]*\]\(\s*([^)\s]+)[^)]*\)")


def _structure(path: Path) -> tuple[list[int], list[Path | str]]:
    """Überschriften-Ebenen (ohne Codeblöcke) und Bilder (Pfade aufgelöst, Webadressen als Text)."""
    text = FENCE_RE.sub("", path.read_text(encoding="utf-8"))
    levels = [len(marks) for marks in HEADING_RE.findall(text)]
    return levels, [
        target if "://" in target else (path.parent / unquote(target)).resolve()
        for target in IMAGE_RE.findall(text)
    ]


@pytest.mark.parametrize("lang", ["bs", "en"])
def test_same_pages(lang: str) -> None:
    assert PAGES, "Kein deutsches Handbuch gefunden"
    assert sorted(path.name for path in (HANDBUCH / lang).glob("*.md")) == PAGES


@pytest.mark.parametrize("lang", ["bs", "en"])
@pytest.mark.parametrize("page", PAGES)
def test_same_headings_and_images(lang: str, page: str) -> None:
    levels, images = _structure(HANDBUCH / page)
    translated_levels, translated_images = _structure(HANDBUCH / lang / page)
    assert translated_levels == levels, f"{lang}/{page}: andere Überschriften als im deutschen Text"
    assert translated_images == images, f"{lang}/{page}: andere Bilder als im deutschen Text"
    assert all(isinstance(image, str) or image.is_file() for image in images), f"{page}: Bild fehlt"


@pytest.mark.parametrize(
    ("german", "english"),
    [
        ('![Bild](bild.png "Titel")', '![Image](../bild.png "Title")'),
        ("![Bild](mein%20bild.png)", "![Image](../mein%20bild.png)"),
        ("![Bild](https://example.com/bild.png)", "![Image](https://example.com/bild.png)"),
        ("~~~sh\n# Kommentar\n~~~", "~~~sh\nls\n~~~"),
        ("  ```sh\n# Kommentar\n  ```", "  ```sh\nls\n  ```"),
        ("````md\n```\n# Beispiel\n```\n````", "````md\n```\nls\n```\n````"),
    ],
    ids=["titel", "prozent", "url", "tilde", "eingerueckt", "vier-backticks"],
)
def test_markdown_forms(
    german: str, english: str, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Gültiges Markdown, das im Handbuch heute noch nicht vorkommt, meldet keinen Fehler."""
    monkeypatch.setitem(globals(), "HANDBUCH", tmp_path)
    (tmp_path / "en").mkdir()
    for name in ("bild.png", "mein bild.png"):
        (tmp_path / name).touch()
    (tmp_path / "seite.md").write_text(f"# Seite\n\n{german}\n", encoding="utf-8")
    (tmp_path / "en/seite.md").write_text(f"# Page\n\n{english}\n", encoding="utf-8")
    test_same_headings_and_images("en", "seite.md")


def test_code_block_ends_only_at_a_bare_fence(tmp_path: Path) -> None:
    page = tmp_path / "seite.md"
    page.write_text("# A\n```sh\n```bash\n# x\n````  \n## B\n", encoding="utf-8")
    assert _structure(page) == ([1, 2], [])
