"""Das Handbuch in Deutsch, Bosnisch und Englisch bleibt gleich aufgebaut (#180, #238).

Geprüft wird nur der Aufbau: gleiche Dateien, gleiche Folge der Überschriften-Ebenen und gleiche
Bilder. Ob die Übersetzung inhaltlich stimmt, prüft ein Mensch.
"""

from __future__ import annotations

import re
from pathlib import Path

import pytest

HANDBUCH = Path(__file__).resolve().parents[2] / "docs/handbuch"
PAGES = sorted(path.name for path in HANDBUCH.glob("*.md"))
FENCE_RE = re.compile(r"^```.*?^```", re.M | re.S)
HEADING_RE = re.compile(r"^(#{1,6}) ", re.M)
IMAGE_RE = re.compile(r"!\[[^\]]*\]\(([^)]+)\)")


def _structure(path: Path) -> tuple[list[int], list[Path]]:
    """Ebenen der Überschriften (ohne Codeblöcke) und Bilder als aufgelöste Pfade."""
    text = FENCE_RE.sub("", path.read_text(encoding="utf-8"))
    levels = [len(marks) for marks in HEADING_RE.findall(text)]
    return levels, [(path.parent / target).resolve() for target in IMAGE_RE.findall(text)]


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
    assert all(image.is_file() for image in images), f"{page}: Bild fehlt"
