"""Prüft den Live-Status: Sind n8n, Airtable, LiveKit und Stripe gelesen und wie erwartet?

python3 live_pruefung.py <live-status.md> <docs/runbooks/deploy.md>. Nur lesend, ohne Schlüssel.
Ende mit 0 = alles in Ordnung, 1 = mindestens ein Punkt stimmt nicht.
"""

import re
import sys

# Gilt bis zum Pilot mit echten Kunden. Danach hier bewusst ändern (#180).
SOLL_CONFIG = {"test_mode": "true", "payment_enabled": "false"}
AGENTS = ("stepsales-gptlive", "stepsales-inbound")


def abschnitt(status: str, name: str) -> str:
    treffer = re.search(rf"^## {name}\n(.*?)(?=^## |\Z)", status, re.M | re.S)
    return treffer[1].strip() if treffer else "nicht gelesen (Abschnitt fehlt)"


def pruefe(status: str, deploy: str) -> list[tuple[bool, str]]:
    teile = {
        name: abschnitt(status, name) for name in ("n8n", "Config", "LiveKit", "Stripe")
    }
    punkte = []
    for name, text in teile.items():
        ok = bool(text) and not text.startswith("nicht gelesen")
        punkte.append((ok, f"{name}: gelesen" if ok else f"{name}: {text or 'leer'}"))

    if punkte[0][0]:
        anzahl = int((re.search(r"^Aktiv \((\d+)\)", teile["n8n"], re.M) or [0, 0])[1])
        punkte.append((anzahl > 0, f"n8n: {anzahl} Workflows aktiv"))
        # Auffangnetz für Anrufe ohne Ergebnis: Ein Ausschalten fiele sonst nicht auf (#1070).
        aktiv = re.split(r"^Inaktiv \(", teile["n8n"], maxsplit=1, flags=re.M)[0]
        ok = "\n- Ergebnisabgleich — " in aktiv
        punkte.append((ok, f"n8n: Ergebnisabgleich {'aktiv' if ok else 'nicht aktiv'}"))
    if punkte[1][0]:
        for key, soll in SOLL_CONFIG.items():
            ist = (
                re.search(rf"^- {key}: (.*)$", teile["Config"], re.M) or [0, "(fehlt)"]
            )[1]
            punkte.append((ist == soll, f"Airtable: {key} = {ist}, erwartet {soll}"))
    if punkte[2][0]:
        zeile = re.search(r"^- \*\*Zuletzt deployt.*$", deploy, re.M)
        for agent in AGENTS:
            soll = re.search(rf"`{agent}` Version `([^`]+)`", zeile[0]) if zeile else None
            ist = re.search(rf"^- {agent} — (.+?) — (.+)$", teile["LiveKit"], re.M)
            if not soll or not ist:
                wo = [o for o, m in (("im Runbook", soll), ("in LiveKit", ist)) if not m]
                punkte.append((False, f"LiveKit: {agent} fehlt {' und '.join(wo)}"))
                continue
            punkte.append(
                (ist[1] == soll[1], f"LiveKit: {agent} {ist[1]}, eingetragen {soll[1]}")
            )
            # Sleeping: LiveKit legt unbenutzte Agents schlafen, der nächste Anruf weckt sie.
            punkte.append(
                (ist[2] in ("Running", "Sleeping"), f"LiveKit: {agent} ist {ist[2]}")
            )
    if punkte[3][0]:
        modus = (re.search(r"^- Modus: (.+)$", teile["Stripe"], re.M) or [0, "(fehlt)"])[1]
        punkte.append((modus == "Test", f"Stripe: Modus {modus}, erwartet Test"))
    return punkte


def main(status_pfad: str, deploy_pfad: str) -> int:
    with (
        open(status_pfad, encoding="utf-8") as f,
        open(deploy_pfad, encoding="utf-8") as g,
    ):
        punkte = pruefe(f.read(), g.read())
    print("\n## Prüfung")
    for ok, text in punkte:
        print(f"- {'✅' if ok else '❌'} {text}")
    return 0 if all(ok for ok, _ in punkte) else 1


if __name__ == "__main__":
    sys.exit(main(*sys.argv[1:]))
