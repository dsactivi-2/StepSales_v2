"""Vergleicht die Versionen in n8n mit der Tabelle „Stand in n8n“ der README (#1030).

python3 versions_drift.py <antwort.json> <README.md>, Antwort von GET /api/v1/workflows. Nur lesend.
Gleiche Version heißt: seit dem dort eingetragenen Inhaltsvergleich hat sich in n8n nichts geändert.
Ende mit 0 = gleich, 3 = Abweichung, 2 = nichts verglichen. 1 bleibt für Abstürze von Python frei.
"""

import json
import re
import sys
from collections import Counter

PREFIX = "StepSales – "
ROW = re.compile(r"^\|\s*([^|]+?)\s*\|\s*`([0-9a-f]{8}-[0-9a-f-]{27})`\s*\|", re.M)


def compare(live: list[dict], readme: str) -> tuple[int, list[str]]:
    expected = dict(ROW.findall(readme))
    ours = [w for w in live if w["name"].startswith(PREFIX) and not w.get("isArchived")]
    found = {w["name"].removeprefix(PREFIX): w for w in ours}
    names = Counter(w["name"].removeprefix(PREFIX) for w in ours)
    rows = [
        f"| {n} | {k}-mal in n8n, Name nicht eindeutig |"
        for n, k in names.items()
        if k > 1
    ]
    for name, version in expected.items():
        if name not in found:
            rows.append(f"| {name} | fehlt in n8n oder ist archiviert |")
        elif found[name].get("versionId") != version:
            rows.append(
                f"| {name} | in n8n geändert, in der README nicht eingetragen |"
            )
    for name in sorted(found.keys() - expected.keys()):
        if found[name].get("active"):
            rows.append(f"| {name} | aktiv in n8n, fehlt in der README |")
    return len(expected.keys() & found.keys()), rows


def main(live_path: str, readme_path: str) -> int:
    with open(live_path, encoding="utf-8") as f:
        answer = json.load(f)
    if not isinstance(answer, dict) or not isinstance(answer.get("data"), list):
        print("Fehler: Die Antwort von n8n hat eine unerwartete Form.")
        return 2
    if answer.get("nextCursor"):
        print("Fehler: Die Antwort von n8n ist unvollständig (weitere Seiten).")
        return 2
    with open(readme_path, encoding="utf-8") as f:
        count, rows = compare(answer["data"], f.read())
    if not count:
        print("Fehler: Es wurde kein Workflow verglichen.")
    print(f"Verglichen: {count} Workflows, Abweichungen: {len(rows)}")
    if rows:
        print("\n| Workflow | Problem |\n| --- | --- |\n" + "\n".join(rows))
    if not count:
        return 2
    return 3 if rows else 0


if __name__ == "__main__":
    sys.exit(main(*sys.argv[1:]))
