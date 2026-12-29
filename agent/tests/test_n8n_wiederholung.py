"""Wiederholung bei kurzen Airtable-Fehlern (#890).

Jeder Node, der nach außen geht (Airtable, HTTP, Gmail, Telegram), wird entweder von n8n wiederholt
(``retryOnFail``: drei Versuche, je 1 s Abstand) oder steht hier mit dem Grund, warum nicht.
Bei Stripe werden nur Abfragen (GET) wiederholt.
"""

from __future__ import annotations

import re

import pytest
from n8n_code import load_src

EXTERNAL = re.compile(
    r"^const \w+ = node\(\{\s*type: 'n8n-nodes-base\.(\w+)',.*?^\}\);", re.M | re.S
)
TYPES = {"airtable", "httpRequest", "gmail", "telegram"}

STRIPE = "Geld: nie von selbst; der nächste Aufruf führt die Rechnung weiter (#889)"
NO_RETRY: dict[str, dict[str, str]] = {
    "agent-tools.ts": {
        "Offer: create record": "create: könnte ein zweites Angebot anlegen",
    },
    "zahlung.ts": {
        "Stripe: create customer": STRIPE,
        "Stripe: create invoice": STRIPE,
        "Stripe: add item": STRIPE,
        "Stripe: finalize invoice": STRIPE,
        "Stripe: send invoice": STRIPE,
    },
    "dispatcher.ts": {
        "Write heartbeat": "bricht den Lauf nicht ab; der nächste Lauf schreibt neu",
        "Create call record": "create: könnte einen zweiten Anruf-Datensatz anlegen",
        "Dispatch agent": "könnte einen zweiten Anruf auslösen",
    },
    "ergebnisabgleich.ts": {
        "Mark calls failed": "könnte ein inzwischen gemeldetes Ergebnis überschreiben",
    },
    "mail-senden.ts": {
        "Send via Gmail": "könnte dieselbe Mail zweimal senden",
    },
    "alert.ts": {
        "Send alert mail": "könnte dieselbe Meldung zweimal senden; nächster Lauf holt sie nach",
        "Send alert Telegram": "könnte dieselbe Meldung zweimal senden",
    },
}


def external_nodes(filename: str) -> dict[str, str]:
    """Name → Quelltext aller Nodes, die nach außen gehen."""
    out = {}
    for m in EXTERNAL.finditer(load_src(filename)):
        if m.group(1) in TYPES:
            name = re.search(r"\bname: '([^']+)'", m.group(0))
            assert name
            out[name.group(1)] = m.group(0)
    return out


@pytest.mark.parametrize("filename", sorted(NO_RETRY))
def test_every_external_node_retries_or_has_a_reason(filename: str) -> None:
    nodes = external_nodes(filename)
    assert len(nodes) >= 7, "Nodes nicht erkannt"
    without = {name for name, block in nodes.items() if "retryOnFail: true" not in block}
    assert without == set(NO_RETRY[filename])


@pytest.mark.parametrize("filename", sorted(NO_RETRY))
def test_create_and_send_are_never_retried(filename: str) -> None:
    for name, block in external_nodes(filename).items():
        reads = "n8n-nodes-base.airtable'" in block or "method: 'GET'" in block
        if "operation: 'create'" in block or not reads:
            assert "retryOnFail" not in block, name
