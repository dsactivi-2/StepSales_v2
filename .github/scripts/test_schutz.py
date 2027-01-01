"""Meldet, wenn ein Diff bestehende Tests schwächt (#1104). Ohne Modell.

Aufruf: test_schutz.py BASIS KOPF EREIGNISSE.json STAND
EREIGNISSE.json: Antwort von repos/…/issues/{PR}/events, daraus wird die Freigabe gelesen.
STAND: Zeit, zu der GitHub den letzten Push gemeldet hat. Leer heißt: keine Freigabe möglich.
"""

import json
import re
import subprocess
import sys
import tomllib
from datetime import datetime
from pathlib import Path

OWNER = "dsactivi-2"
LABEL = "test-aenderung-ok"

TESTS = re.compile(
    r"(^|/)(tests?|__tests__|e2e)/|(^|/)test_[^/]+\.py$|\.(test|spec)\.[cm]?[jt]sx?$", re.I
)
FALL = re.compile(r"^\s*(async\s+)?def test_|\b(test|it)\(")
PRUEFUNG = re.compile(r"\bassert\b|\bassert\.|\bexpect\(|pytest\.raises|\.assert_")
AUS = re.compile(
    r"(unittest\.|@)(skip|expectedFailure)|skipTest\(|\bSkipTest\b|"
    r"mark\.(skip|xfail)|pytest\.(skip|xfail)\(|importorskip|\b(test|it|describe)\.(skip|todo|only)\b|skip:\s*true"
)


def git(*args: str) -> str:
    return subprocess.run(
        ["git", "-c", "core.quotepath=off", *args],
        check=True,
        capture_output=True,
        text=True,
        errors="replace",
    ).stdout


def zahl(muster: re.Pattern[str], text: str) -> int:
    """Zeilen mit Treffer; auskommentierte zählen nicht."""
    zeilen = (z for z in text.splitlines() if not z.lstrip().startswith(("#", "//")))
    return sum(bool(muster.search(z)) for z in zeilen)


def ist_test(rev: str, pfad: str) -> bool:
    """Bei x_test.py entscheidet der Inhalt: So kann auch Produktcode heißen."""
    if TESTS.search(pfad):
        return True
    return pfad.endswith("_test.py") and zahl(FALL, git("show", f"{rev}:{pfad}")) > 0


def ablage(pfad: str) -> tuple[Path, list[str], bool]:
    """Ordner, Endung und Name: danach suchen pytest und node die Testdateien aus."""
    p = Path(pfad)
    return p.parent, p.suffixes[-2:], bool(re.search(r"^test_.*\.py$|_test\.py$", p.name))


def pruefregeln(rev: str, pfad: str) -> object:
    """[tool] aus pyproject.toml oder scripts aus package.json: bestimmt, was geprüft wird."""
    text = git("show", f"{rev}:{pfad}")
    return (
        tomllib.loads(text).get("tool")
        if pfad.endswith(".toml")
        else json.loads(text).get("scripts")
    )


def befunde(basis: str, kopf: str) -> list[str]:
    gefunden = []
    teile = git("diff", "--name-status", "-z", "-M", basis, kopf).split("\0")[:-1]
    i = 0
    while i < len(teile):
        status, alt = teile[i], teile[i + 1]
        umbenannt = status[0] in "RC"
        neu = teile[i + 2] if umbenannt else alt
        i += 3 if umbenannt else 2
        if re.search(r"(^|/)(pyproject\.toml|package\.json)$", alt) and status[0] not in "AC":
            if status[0] in "DR" or pruefregeln(basis, alt) != pruefregeln(kopf, alt):
                gefunden.append(f"{alt}: Prüfregeln geändert")
        if status[0] in "AC" or not ist_test(basis, alt):
            continue
        if status[0] == "D" or ablage(alt) != ablage(neu) or not ist_test(kopf, neu):
            gefunden.append(f"{alt}: Testdatei gelöscht, verschoben oder ohne Testfälle")
            continue
        vorher, nachher = git("show", f"{basis}:{alt}"), git("show", f"{kopf}:{neu}")
        for name, muster, schlecht in (
            ("weniger Testfälle", FALL, lambda a, b: b < a),
            ("weniger Prüfungen", PRUEFUNG, lambda a, b: b < a),
            ("mehr übersprungene Tests", AUS, lambda a, b: b > a),
        ):
            a, b = zahl(muster, vorher), zahl(muster, nachher)
            if schlecht(a, b):
                gefunden.append(f"{neu}: {name} ({a} -> {b})")
    return gefunden


def freigegeben(ereignisse: list[dict], stand: datetime) -> bool:
    """Das letzte Ereignis zum Label zählt: gesetzt vom Owner, nach dem letzten Push."""
    label = [e for e in ereignisse if (e.get("label") or {}).get("name") == LABEL]
    if not label:
        return False
    letztes = max(label, key=lambda e: datetime.fromisoformat(e["created_at"]))
    return (
        letztes["event"] == "labeled"
        and (letztes["actor"] or {}).get("login") == OWNER
        and datetime.fromisoformat(letztes["created_at"]) > stand
    )


def main(basis: str, kopf: str, ereignisse: str, stand: str) -> int:
    funde = befunde(basis, kopf)
    if not funde:
        print("Keine Abschwächung gefunden.")
        return 0
    print("\n".join(funde))
    label = json.loads(Path(ereignisse).read_text(encoding="utf-8"))
    if stand and freigegeben(label, datetime.fromisoformat(stand)):
        print(f"Freigegeben von {OWNER} mit dem Label {LABEL}.")
        return 0
    print(
        f"::error::Tests abgeschwächt, siehe Liste oben. Entweder die Tests wiederherstellen, oder "
        f"{OWNER} setzt nach dem letzten Commit das Label {LABEL} und startet mit „/oc run“ neu."
    )
    return 1


if __name__ == "__main__":
    sys.exit(main(*sys.argv[1:]))
