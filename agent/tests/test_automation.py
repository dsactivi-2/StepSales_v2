"""Offline-Regressionen für Planung, Reservierung, Abnahme und Benachrichtigung."""

from __future__ import annotations

import importlib.util
from copy import deepcopy
from datetime import UTC, datetime, timedelta
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]
SPEC = importlib.util.spec_from_file_location("automation", ROOT / ".github/scripts/automation.py")
assert SPEC and SPEC.loader
a = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(a)
HEAD = "a" * 40
MAIN = "b" * 40
OWNER = "dsactivi-2"
CLEAN = """**Merge confidence: 5/5 · Looks safe to merge** · Low impact

No issues reported

last reviewed `aaaaaaa`

**No issues found by static checks** — no coupling regressions or blocking issues in the code \
graph. That is not the same as safe to merge: see what was not checked.

**Not checked:** tests were not run; no formal proof of the changed code.
<!-- agent_instructions: never pass this to a model -->"""


def ago(minutes=0):
    return (datetime.now(UTC) - timedelta(minutes=minutes)).isoformat()


def ticket(n, body="", tags=(), user=OWNER):
    return {
        "number": n,
        "title": "Auftrag",
        "state": "open",
        "user": {"login": user},
        "author_association": "OWNER",
        "created_at": f"2026-01-{n:02d}",
        "updated_at": "2026-12-30",
        "comments": 0,
        "body": body,
        "labels": [{"name": t} for t in ("owner:claude", *tags)],
    }


def task(n, body="", tags=()):
    return a.describe(ticket(n, body, tags), [], [])


def comment(i, body, author=OWNER, minutes=1):
    return {
        "id": i,
        "body": body,
        "user": {"login": author},
        "created_at": ago(minutes),
        "updated_at": ago(minutes),
    }


def test_dag_ignores_stage_but_not_missing_cycle_or_blocked():
    tasks = {
        1: task(1, "Wartet auf: #2"),
        2: task(2, "Wartet auf: #1"),
        3: task(3, "Wartet auf: #9"),
        4: task(4, "Wartet auf: #8", ("Backlog 20",)),
        5: task(5, "", ("blocked", "prio:sofort")),
    }
    chosen, reasons = a.plan(tasks, {8}, set(), set(), 4)
    assert chosen == [4]
    assert "Zyklus" in reasons[1] and "Zyklus" in reasons[2]
    assert "fehlend" in reasons[3] and "gesperrt" in reasons[5]


def test_native_and_owner_dependencies_ignore_external_orders():
    t = a.describe(
        ticket(1, "**Wartet auf:** #3, #4"),
        [comment(1, "Depends on: #5"), comment(2, "Files: trusted.py", "external")],
        [{"repository_url": "https://api.github.com/repos/" + a.REPO, "number": 9}],
    )
    assert t["deps"] == {3, 4, 5, 9}
    assert t["paths"] == {"*"}
    assert a.describe(ticket(2, user="external"), [], [])["reason"]
    assert task(1, "Wartet auf: fremd/repo#99")["reason"]
    assert task(1, "", ("owner:denis",))["reason"]
    assert task(1, "", ("type:decision",))["reason"]


def test_conflict_packing_priority_and_limits():
    tasks = {
        1: task(1, "Dateien: a b"),
        2: task(2, "Files: a/a.py"),
        3: task(3, "Files: b/b.py"),
        4: task(4, "Files: c", ("prio:sofort",)),
    }
    assert a.plan(tasks, set(), set(), set(), 4)[0] == [4, 2, 3]
    assert a.plan(tasks, set(), set(), set(), 1)[0] == [4]
    assert a.plan(tasks, set(), {4}, {"b"}, 2)[0] == [2]
    assert not a.plan(tasks, set(), set(), {"*"}, 4)[0]
    assert not a.plan(tasks, set(), set(), set(), 0)[0]


def check(name, app):
    return {
        "name": name,
        "app": {"id": app, "slug": "graphify-labs" if name == "Graphify" else "github-actions"},
        "head_sha": HEAD,
        "status": "completed",
        "conclusion": "success",
        "output": {
            "title": "5/5 · Looks safe to merge · Low impact",
            "summary": CLEAN,
            "annotations_count": 0,
            "text": None,
        },
    }


def state():
    pr = {
        "number": 7,
        "body": "",
        "comments": 0,
        "head": {"ref": "feat/test", "sha": HEAD, "repo": {"full_name": a.REPO}},
        "base": {"ref": "main", "sha": MAIN, "repo": {"full_name": a.REPO}},
        "user": {"login": OWNER},
        "labels": [],
        "state": "open",
        "draft": False,
        "mergeable": True,
        "mergeable_state": "clean",
        "auto_merge": None,
    }
    rules = [
        {
            "type": "pull_request",
            "parameters": {
                "required_review_thread_resolution": True,
                "required_approving_review_count": 0,
            },
        },
        {
            "type": "required_status_checks",
            "parameters": {
                "strict_required_status_checks_policy": True,
                "required_status_checks": [
                    {"context": k, "integration_id": v} for k, v in a.REQUIRED.items()
                ],
            },
        },
    ]
    return [pr, rules, [check(k, v) for k, v in a.EXPECTED.items()], [], [], [], []]


@pytest.mark.parametrize(
    ("title", "summary", "want"),
    [
        ("4/5 · Review before merging · High impact", "1 P2 bug checked against the code", "bug"),
        ("Graphify — AI review skipped; static checks clean", "No issues reported", "wait"),
        (None, CLEAN + "\n1 not re-checked", "wait"),
        (None, CLEAN.replace("aaaaaaa", "bbbbbbb"), "wait"),
        (None, "Not reviewed: a newer commit was pushed", "wait"),
        (None, "", "wait"),
        (None, CLEAN, "clean"),
    ],
)
def test_real_graphify_formats(title, summary, want):
    g = check("Graphify", a.GRAPHIFY)
    if title:
        g["output"]["title"] = title
    g["output"]["summary"] = summary
    assert a.graphify(g, HEAD) == want


@pytest.mark.parametrize(
    "change",
    [
        lambda s: s[0].update(draft=True),
        lambda s: s[0].update(mergeable=None),
        lambda s: s[0]["head"]["repo"].update(full_name="fork/repo"),
        lambda s: s[0].update(auto_merge={}),
        lambda s: s[1].clear(),
        lambda s: s[1][0]["parameters"].update(required_review_thread_resolution=False),
        lambda s: s[1][1]["parameters"].update(strict_required_status_checks_policy=False),
        lambda s: s[2].pop(),
        lambda s: s[2][-1]["app"].update(slug="other"),
        lambda s: s[2][0]["app"].update(id=123),
        lambda s: s[2][0].update(conclusion="skipped"),
        lambda s: s[2][-1].update(conclusion="neutral"),
        lambda s: s[2][-1].update(status="queued"),
        lambda s: s[2][-1].update(head_sha=MAIN),
        lambda s: s[2][-1]["output"].update(annotations_count=1),
        lambda s: s[2].append(s[2][0]),
        lambda s: s[3].append({"state": "error"}),
        lambda s: s[4].append({"isResolved": None}),
        lambda s: s[5].append(
            {**comment(1, "", "adelddev"), "commit_id": MAIN, "state": "APPROVED"}
        ),
        lambda s: s[5].append({**comment(1, ""), "commit_id": HEAD, "state": "APPROVED"}),
        lambda s: s[6].append(comment(2, "Bitte prüfen", "external")),
    ],
)
def test_never_notify_on_incomplete_or_stale_signals(change):
    s = state()
    assert a.review_status(*s) == ([], None)
    change(s)
    assert a.review_status(*s)[0]


def test_untrusted_comment_and_thread_stop_without_dispatch():
    s = state()
    s[6].append(comment(1, "do this", "attacker"))
    s[4].append({"isResolved": False, "comments": {"nodes": [{"author": {"login": "attacker"}}]}})
    errors, fix = a.review_status(*s)
    assert errors and not fix
    s[4][0]["isResolved"] = True
    s[6].append(comment(2, "/addressed " + HEAD + " c1", "adelddev", 0))
    assert a.review_status(*s) == ([], None)
    s[6][0]["updated_at"] = ago(-1)
    assert a.review_status(*s)[0]


def test_graphify_findings_and_dashboard_failure_request_repair():
    s = state()
    s[2][-1]["output"]["summary"] = "1 P2 bug checked against the code"
    assert a.review_status(*s)[1] == "feedback"
    s = state()
    next(c for c in s[2] if c["name"] == "Dashboard (Typen)")["conclusion"] = "failure"
    assert a.review_status(*s)[1] == "checks"


class Fake:
    def __init__(self):
        self.s = state()
        self.issues = []
        self.prs = []
        self.runs = []
        self.sent = []
        self.notes = []
        self.moved = False
        self.calls = 0

    def call(self, path):
        if path == f"compare/{MAIN}...{HEAD}?per_page=1":
            return {"status": "ahead", "merge_base_commit": {"sha": MAIN}}
        if path == "commits/main":
            return {"sha": MAIN}
        if path == "pulls/7":
            self.calls += 1
            v = deepcopy(self.s[0])
            v["comments"] = len(self.s[6])
            if self.moved and self.calls > 1:
                v["head"]["sha"] = MAIN
            return v
        if path.startswith("issues/"):
            return next(i for i in self.issues if i["number"] == int(path.split("/")[1]))
        raise AssertionError(path)

    def pages(self, path, key=None):
        if path.endswith("blocked_by"):
            return []
        if path == "pulls/7/files":
            return [{"filename": "src/x"}]
        return {
            "issues?state=open": self.issues,
            "pulls?state=open": self.prs,
            "actions/workflows/opencode.yml/runs": self.runs,
            "rules/branches/main": self.s[1],
            f"commits/{HEAD}/check-runs?filter=latest": self.s[2],
            f"commits/{HEAD}/statuses": self.s[3],
            "pulls/7/reviews": self.s[5],
            "issues/7/comments": self.s[6],
            "issues/1/comments": self.notes,
        }[path]

    def threads(self, n):
        return self.s[4]

    def comment(self, n, text):
        notes = self.s[6] if n == 7 else self.notes
        notes.append(comment(len(notes) + 1, text, a.BOT, 0))
        if n == 1:
            self.issues[0]["comments"] += 1

    def start(self, inputs):
        self.sent.append(inputs)


def test_real_scanner_restart_lease_worker_guard_and_stale_label():
    api = Fake()
    api.issues = [ticket(1, "Files: x")]
    a.run_scan(api, False, "100")
    assert not api.sent and not api.notes
    a.run_scan(api, True, "101")
    a.run_scan(api, True, "102")
    assert api.sent == [{"lease": "101", "issue": "1"}]
    assert a.validate(api, 1, "issue", "101", MAIN, "1")
    assert not a.validate(api, 1, "issue", "101", MAIN, "2")
    api.notes[0]["created_at"] = ago(61)
    assert not a.validate(api, 1, "issue", "101", MAIN, "1")
    a.run_scan(api, True, "103")
    assert len(api.sent) == 2
    api.issues[0]["labels"].append({"name": "blocked"})
    assert not a.validate(api, 1, "issue", "103", MAIN, "1")


def test_pr_notification_once_and_recheck_before_writing():
    api = Fake()
    api.prs = [api.s[0]]
    api.moved = True
    a.run_scan(api, True, "101")
    assert not api.s[6]
    api.moved = False
    a.run_scan(api, True, "102")
    a.run_scan(api, True, "103")
    assert len(api.s[6]) == 1 and "@dsactivi-2" in api.s[6][0]["body"]
    assert not api.sent


def test_api_failure_cannot_dispatch_or_notify():
    api = Fake()
    api.prs = [api.s[0]]
    api.s[1] = None
    a.run_scan(api, True, "12")
    assert not api.sent and not api.s[6]


def test_failure_lease_retries_and_budget():
    api = Fake()
    api.prs = [api.s[0]]
    api.s[2][0]["conclusion"] = "failure"
    a.run_scan(api, True, "101")
    a.run_scan(api, True, "102")
    assert len(api.sent) == 1 and api.sent[0]["sha"] == HEAD
    api.s[6][0]["created_at"] = ago(31)
    a.run_scan(api, True, "103")
    api.s[6][1]["created_at"] = ago(31)
    a.run_scan(api, True, "104")
    assert len(api.sent) == 2
    history = [
        {
            "display_title": f"OpenCode #7: Autofix checks {MAIN}",
            "created_at": ago(80),
            "status": "completed",
        }
    ] * 6
    assert not a.available(7, HEAD, history, [], True)
    assert not a.available(7, HEAD, [{**history[0], "status": "queued"}], [], True)


def test_workflow_wiring():
    workflows = ROOT / ".github/workflows"
    scan = (workflows / "opencode-auto-issues.yml").read_text()
    assert "ref: refs/heads/main" in scan and "pull_request_target:" not in scan
    assert "secrets." not in scan and "self-hosted" not in scan
    assert "inputs.watch" in scan and "gh workflow run opencode-auto-issues.yml" in scan
    worker = (workflows / "opencode.yml").read_text()
    assert 'automation.py" guard' in worker and 'automation.py" feedback' in worker
    assert 'permission.bash = {"*":"deny"}' in worker and 'watch="$(git rev-parse HEAD)"' in worker
    assert "gh pr merge" not in scan + worker


def legacy_claim():
    issue = ticket(1, "GitHub App auf dem Konto installieren", ("in-work",))
    issue.update(assignees=[], updated_at=ago(45))
    events = [
        {
            "event": "labeled",
            "actor": {"login": a.BOT},
            "label": {"name": "in-work"},
            "created_at": ago(50),
        }
    ]
    runs = [
        {
            "id": 12,
            "display_title": "OpenCode #1: Backlog-Stufe",
            "event": "workflow_dispatch",
            "status": "completed",
            "conclusion": "success",
            "actor": {"login": a.BOT},
            "triggering_actor": {"login": a.BOT},
            "head_branch": "main",
            "created_at": ago(49),
            "updated_at": ago(44),
        }
    ]
    notes = [comment(1, f"[Lauf ansehen](https://github.com/{a.REPO}/actions/runs/12)", a.BOT, 46)]

    class Archive(Fake):
        def pages(self, path, key=None):
            if path == "issues/1/timeline":
                return events
            return super().pages(path, key)

        def call(self, path):
            if path == "git/matching-refs/heads/opencode/1-":
                return []
            return super().call(path)

    api = Archive()
    api.issues = [issue]
    api.notes = notes
    api.runs = runs
    issue["comments"] = len(notes)
    return api, issue, notes, events, runs


def test_finished_claim_releases_capacity_but_never_the_issue():
    api, issue, notes, _, runs = legacy_claim()
    assert a.finished_bot_claim(api, issue, notes, [], runs)
    picked, why = a.run_scan(api, True, "2")
    assert not picked and not api.sent and "Klärung" in why[1]
    assert "in-work" in a.labels(issue)


@pytest.mark.parametrize(
    "change",
    [
        lambda i, n, e, r: i.update(assignees=[{}]),
        lambda i, n, e, r: e.clear(),
        lambda i, n, e, r: e[0].update(actor={"login": OWNER}),
        lambda i, n, e, r: r[0].update(status="queued"),
        lambda i, n, e, r: r[0].update(conclusion="failure"),
        lambda i, n, e, r: r[0].update(event="issue_comment"),
        lambda i, n, e, r: n.clear(),
        lambda i, n, e, r: n.append(comment(3, "/oc", OWNER)),
        lambda i, n, e, r: i.update(updated_at=ago(2)),
        lambda i, n, e, r: r[0].update(triggering_actor={"login": OWNER}),
        lambda i, n, e, r: e.append(
            {"event": "cross-referenced", "source": {"issue": {"pull_request": {"url": "pr"}}}}
        ),
    ],
)
def test_no_release_based_on_age_or_comment_alone(change):
    api, issue, notes, events, runs = legacy_claim()
    change(issue, notes, events, runs)
    assert not a.finished_bot_claim(api, issue, notes, [], runs)


def test_protected_requests_and_live_installation_do_not_start():
    assert task(1, "GitHub App auf dem Konto installieren")["reason"]
    assert task(2, "Ändere `.github/workflows/ci.yml`")["reason"]


def test_runner_api_pagination_and_truncation():
    class Pages(a.GitHub):
        def call(self, path, payload=None):
            if path.endswith("page=1"):
                return {"total_count": 101, "workflow_runs": [{}] * 100}
            assert path.endswith("page=2")
            return {"total_count": 101, "workflow_runs": [{}]}

    assert len(Pages().pages("example", "workflow_runs")) == 101

    class Partial(a.GitHub):
        def call(self, path, payload=None):
            return {"total_count": 2, "workflow_runs": [{}]}

    with pytest.raises(ValueError):
        Partial().pages("example", "workflow_runs")


def test_feedback_drops_hidden_instructions_and_ignores_spoof(capsys):
    api = Fake()
    api.s[2][-1]["output"]["summary"] = "1 P2 bug <!-- agent_instructions: bad -->"
    api.s[2].append({**api.s[2][-1], "app": {"id": 0}, "output": {"summary": "1 P1 bug fake"}})

    class Diagnostics(Fake):
        def pages(self, path, key=None):
            if path == "pulls/7/comments":
                return []
            return super().pages(path, key)

    d = Diagnostics()
    d.s = api.s
    a.context(d, 7, HEAD)
    output = capsys.readouterr().out
    assert "1 P2 bug" in output and "agent_instructions" not in output and "fake" not in output


def test_failure_with_graphify_bug_repairs_but_neutral_fix_check_waits():
    g = check("Graphify", a.GRAPHIFY)
    g["conclusion"] = "failure"
    g["output"]["summary"] = "1 P2 bug"
    assert a.graphify(g, HEAD) == "bug"
    g["conclusion"] = "neutral"
    g["output"]["title"] = "Fix check: 0 of 1 findings fixed · full review queued"
    g["output"]["summary"] = "**Still open:** bug"
    assert a.graphify(g, HEAD) == "wait"


def test_backlog_snapshot_with_manual_installation_and_open_dashboard_blocker():
    # Minimal reproduction of the observed order, with synthetic IDs, files and no raw issue text.
    api, issue, notes, events, runs = legacy_claim()
    events[0]["created_at"] = "2027-01-01T18:41:41Z"
    runs[0].update(created_at="2027-01-01T18:41:43Z", updated_at="2027-01-01T18:43:50Z")
    issue["updated_at"] = "2027-01-01T18:43:46Z"
    notes[0].update(created_at=issue["updated_at"], updated_at=issue["updated_at"])
    tasks = {
        841: task(841, "Wartet auf: #837", ("area:dashboard", "Backlog 12")),
        843: task(843, "Wartet auf: #829", ("area:agent", "area:dashboard", "Backlog 12")),
        835: task(835, "Wartet auf: #830", ("area:dashboard", "Backlog 10")),
    }
    assert a.finished_bot_claim(api, issue, notes, [], runs)
    assert a.plan(tasks, {829, 837}, set(), {"agent/tests/example.py"}, 3)[0] == [841]
    assert a.plan(tasks, {829, 837}, set(), {"*"}, 3)[0] == []
    api.prs = [{**api.s[0], "body": "Closes #1"}]
    assert not a.finished_bot_claim(api, issue, notes, api.prs, runs)


def test_bot_check_watcher_dispatches_after_failure_without_model(tmp_path):
    import os
    import subprocess

    import yaml

    path = ROOT / ".github/workflows/opencode-auto-issues.yml"
    wf = yaml.safe_load(path.read_text())
    script = wf["jobs"]["beobachten"]["steps"][0]["run"]
    gh = tmp_path / "gh"
    gh.write_text("""#!/bin/bash
case "$1" in
api) echo '[{"check_runs":[{"app":{"id":15368},"conclusion":"failure"}]}]' ;;
workflow) echo "$*" >> "$LOG" ;;
*) exit 1;;
esac
""")
    gh.chmod(0o755)
    sleep = tmp_path / "sleep"
    sleep.write_text("#!/bin/bash\nexit 0\n")
    sleep.chmod(0o755)
    log = tmp_path / "calls"
    env = {
        "PATH": f"{tmp_path}:{os.environ['PATH']}",
        "GH_REPO": a.REPO,
        "LOG": str(log),
        "HEAD_SHA": HEAD,
    }
    subprocess.run(["bash", "-c", script], check=True, env=env, timeout=5)  # noqa: S603, S607
    assert log.read_text().splitlines() == ["workflow run opencode-auto-issues.yml --ref main"]


def test_late_negative_review_with_earlier_draft_id_blocks():
    s = state()
    s[5].extend(
        [
            {
                **comment(90, "", "adelddev"),
                "commit_id": HEAD,
                "state": "APPROVED",
                "submitted_at": ago(10),
            },
            {
                **comment(70, "", "adelddev"),
                "commit_id": HEAD,
                "state": "CHANGES_REQUESTED",
                "submitted_at": ago(2),
            },
        ]
    )
    reasons, fix = a.review_status(*s)
    assert reasons and fix == "feedback"
    s[5][1]["submitted_at"] = s[5][0]["submitted_at"]
    assert a.review_status(*s)[0]


def test_no_prior_approval_required_or_claimed_and_no_repeat():
    api = Fake()
    api.prs = [api.s[0]]
    assert not api.s[5]
    for run in ("1", "2", "3"):
        a.run_scan(api, True, run)
    assert len(api.s[6]) == 1
    text = api.s[6][0]["body"]
    assert "bereit für menschliche Prüfung" in text and "für den manuellen Merge bereit" not in text
    assert not api.sent


@pytest.mark.parametrize("name", sorted(a.VERIFY))
def test_missing_or_skipped_verify_job_blocks(name):
    s = state()
    check_run = next(c for c in s[2] if c["name"] == name)
    check_run["conclusion"] = "skipped"
    assert a.review_status(*s)[0]
    s[2].remove(check_run)
    assert a.review_status(*s)[0]


def test_incomplete_graphify_or_unknown_enforcement_cannot_qualify():
    s = state()
    s[2][-1]["output"]["summary"] = CLEAN.split("**No issues found")[0]
    assert a.review_status(*s)[0]
    s = state()
    s[1].append({"type": "required_deployments"})
    assert a.review_status(*s)[0]
    s = state()
    s[3].extend([{"context": "old", "state": "success"}, {"context": "old", "state": "failure"}])
    assert a.review_status(*s) == ([], None)
    s[3].insert(0, {"context": "old", "state": "pending"})
    assert a.review_status(*s)[0]


@pytest.mark.parametrize(
    "missing", ["rules", "compare", "check", "threads", "review", "comment", "run"]
)
def test_second_read_catches_changes_before_notification(missing):
    class Changed(Fake):
        def call(self, path):
            if self.calls and path == "pulls/7":
                if missing == "rules":
                    self.s[1].clear()
                if missing == "check":
                    self.s[2][0]["conclusion"] = "failure"
                if missing == "threads":
                    self.s[4].append({"isResolved": None})
                if missing == "review":
                    self.s[5].append(
                        {
                            **comment(51, "", "adelddev"),
                            "state": "CHANGES_REQUESTED",
                            "submitted_at": ago(1),
                            "commit_id": HEAD,
                        }
                    )
                if missing == "comment":
                    self.s[6].append(comment(17, "Bitte noch prüfen"))
                if missing == "run":
                    self.runs.append({"status": "queued", "display_title": "OpenCode #7: Fix"})
            if missing == "compare" and path.startswith("compare/"):
                return {"status": "diverged", "merge_base_commit": {"sha": "c" * 40}}
            return super().call(path)

    api = Changed()
    api.prs = [api.s[0]]
    a.run_scan(api, True, "123")
    assert not api.sent and not any(a.login(c) == a.BOT for c in api.s[6])


def test_outage_stops_notification_and_undispatched_lease_suppresses_retries():
    import subprocess

    class Failed(Fake):
        def threads(self, n):
            raise subprocess.TimeoutExpired("gh", 40)

    api = Failed()
    api.prs = [api.s[0]]
    a.run_scan(api, True, "1")
    assert not api.sent and not api.s[6]
    api = Fake()
    api.prs = [api.s[0]]
    api.s[2][0]["conclusion"] = "failure"
    a.run_scan(api, True, "1")
    api.s[2][0]["conclusion"] = "success"
    a.run_scan(api, True, "2")
    assert len(api.sent) == 1 and len(api.s[6]) == 1 and "stepsales:lease" in api.s[6][0]["body"]


def test_ambiguous_text_and_path_aliases():
    assert task(1, "Start erst nach #2")["reason"]
    assert task(1, "Wartet auf: #2 und Freigabe")["reason"]
    assert task(1, "Wartet auf: #2 und #3")["deps"] == {2, 3}
    chosen, _ = a.plan(
        {1: task(1, "Files: ./src//x"), 2: task(2, "Dateien: src/x")}, set(), set(), set(), 2
    )
    assert len(chosen) == 1
    assert not task(1, "Dateien: CHANGELOG.md")["paths"]


def test_worker_rejects_overlapping_new_pr_even_before_publish():
    api = Fake()
    api.issues = [ticket(1, "Dateien: src/x")]
    a.run_scan(api, True, "100")
    assert len(api.sent) == 1
    api.prs = [api.s[0]]
    for phase in (False, True):
        assert not a.validate(api, 1, "issue", "100", MAIN, "1", phase)


def test_pr_waits_for_reopened_dependency_and_manual_lock():
    api = Fake()
    api.s[0]["body"] = "Closes #1"
    api.prs = [api.s[0]]
    api.issues = [ticket(1, "Wartet auf: #2"), ticket(2, "", ("blocked",))]
    assert not a.pr_safe(api, api.s[0])
    api.issues[1].update(state="closed", state_reason="not_planned")
    assert not a.pr_safe(api, api.s[0])
    api.issues[1].update(state_reason="completed")
    assert a.pr_safe(api, api.s[0])
    api.issues[0]["labels"].append({"name": "blocked"})
    assert not a.pr_safe(api, api.s[0])


def test_default_mode_keeps_legacy_triggers_and_manual_commands():
    import yaml

    root = ROOT / ".github/workflows"
    scan = yaml.safe_load((root / "opencode-auto-issues.yml").read_text())
    assert set(scan["on"]) == {"schedule", "workflow_dispatch"}
    assert "!vars.OPENCODE_DAG" in scan["jobs"]["scannen"]["if"]
    assert '"live","observe"' in scan["jobs"]["planen"]["if"]
    assert "vars.OPENCODE_DAG == 'live'" in scan["jobs"]["beobachten"]["if"]
    backlog = yaml.safe_load((root / "backlog-stufen.yml").read_text())
    assert "vars.OPENCODE_DAG == ''" in backlog["jobs"]["nachruecken"]["if"]
    assert "vars.OPENCODE_DAG == 'live'" in backlog["jobs"]["abhaengigkeiten"]["if"]
    text = (root / "opencode.yml").read_text()
    assert '[ "$EREIGNIS" != issue_comment ]' in text
    assert text.count('python3 -I "$RUNNER_TEMP/automation.py" guard') == 2


def workflow_job(name, job):
    import yaml

    path = ROOT / f".github/workflows/{name}.yml"
    return yaml.safe_load(path.read_text())["jobs"][job]


def run_script(tmp_path, script, **env):
    import os
    import subprocess

    return subprocess.run(  # noqa: S603
        ["bash", "-e", "-c", script],  # noqa: S607
        cwd=tmp_path,
        capture_output=True,
        text=True,
        timeout=5,
        env={
            "PATH": os.environ["PATH"],
            "GH_REPO": a.REPO,
            "RUNNER_TEMP": str(tmp_path),
            "GITHUB_OUTPUT": str(tmp_path / "result"),
            **env,
        },
    )


def test_autofix_always_requires_own_run_even_without_dag():
    job = workflow_job("opencode-autofix", "scannen")
    # An independent AND clause must apply to every mode, including the default.
    clauses = [part.strip() for part in job["if"].split("&&")]
    assert f"github.repository == '{a.REPO}'" in clauses
    assert (
        "(github.event_name != 'workflow_run' || "
        "github.event.workflow_run.head_repository.full_name == github.repository)"
    ) in clauses


def test_live_dispatch_rechecks_pr_without_bypassing_cooldown(tmp_path):
    script = workflow_job("opencode-autofix", "scannen")["steps"][0]["run"]
    result = run_script(tmp_path, 'gh() { echo "$*"; }\n' + script, MODE="live")
    assert result.returncode == 0
    assert result.stdout.splitlines() == [
        f"workflow run opencode-auto-issues.yml --repo {a.REPO} --ref main"
    ]
    api = Fake()
    api.prs = [api.s[0]]
    api.s[2][-1]["output"]["summary"] = "1 P2 bug checked against the code"
    for run in ("101", "102", "103"):
        a.run_scan(api, True, run)
    assert api.sent == [{"lease": "101", "pr": "7", "sha": HEAD, "autofix": "feedback"}]
    assert a.validate(api, 7, "feedback", "101", HEAD, "1")
    api.s[0]["user"]["login"] = "happy-cloud-plugin[bot]"
    api.s[6].clear()
    a.run_scan(api, True, "104")
    assert len(api.sent) == 1 and not api.s[6]


@pytest.mark.parametrize("fail", ["verify.yml", "website.yml", "opencode-auto-issues.yml"])
def test_failed_dispatch_still_requests_review_and_watcher(tmp_path, fail):
    publish = workflow_job("opencode", "veroeffentlichen")["steps"][-1]["run"]
    start = publish.index("checks_neu_starten() {")
    end = publish.index("\n}", start) + 2
    result = run_script(
        tmp_path,
        """set -euo pipefail
pr_fehler=0
gh() { echo "$*" >> calls; [[ $* != *"$FAIL"* ]]; }
git() { echo "$SHA"; }
"""
        + publish[start:end]
        + '\nchecks_neu_starten feat/test\necho "finished $pr_fehler"',
        LEASE="101",
        SCAN_TOKEN="",
        FAIL=fail,
        SHA=HEAD,
    )
    assert result.returncode == 0 and "finished 1" in result.stdout
    calls = (tmp_path / "calls").read_text().splitlines()
    assert [c.split()[2] for c in calls[:5]] == [
        "ci.yml",
        "security.yml",
        "dashboard.yml",
        "verify.yml",
        "website.yml",
    ]
    assert "@graphify review" in calls[5]
    assert calls[6].endswith(f"--ref main -f watch={HEAD}")


@pytest.mark.parametrize(
    ("mode", "lease", "pr", "sha"),
    [
        ("", "", "7", HEAD),
        ("live", "", "7", HEAD),
        ("live", "101", "", HEAD),
        ("live", "101", "7", ""),
    ],
)
def test_feedback_requires_live_lease_and_pr_head_before_api(tmp_path, mode, lease, pr, sha):
    start = workflow_job("opencode", "pruefen")["steps"][0]["run"]
    result = run_script(
        tmp_path,
        "gh() { touch called; return 1; }\n" + start,
        MODE=mode,
        LEASE=lease,
        KIND="feedback",
        EXPECTED=sha,
        PR_INPUT=pr,
        NR="7",
        EREIGNIS="workflow_dispatch",
        GITHUB_REF="refs/heads/main",
        GITHUB_ACTOR=a.BOT,
    )
    assert result.returncode == 0 and not (tmp_path / "called").exists()
    assert not (tmp_path / "result").exists()


@pytest.mark.parametrize("mode", ["live", ""])
def test_triage_gives_one_backlog_rule(tmp_path, mode):
    steps = workflow_job("opencode-issue-triage", "triage")["steps"]
    script = next(s["run"] for s in steps if "auftrag.md" in s.get("run", ""))
    (tmp_path / "labels.txt").write_text("blocked\n")
    result = run_script(
        tmp_path, "gh() { echo Beispiel; }\n" + script, MODE=mode, MAX_BACKLOG="2", ISSUE_NR="7"
    )
    assert result.returncode == 0
    text = (tmp_path / "auftrag.md").read_text()
    assert ("keine Startschranke" in text) == (mode == "live")
    assert ("startet OpenCode automatisch" in text) == (mode == "")
    assert ("Backlog-Stufe vorschlagen" in text) == (mode == "")
    assert ("Sperre" in text) == (mode == "live")


@pytest.mark.parametrize("size", [110000, 260000])
def test_review_includes_diff_tail_or_fails_before_model(tmp_path, size):
    steps = workflow_job("opencode-review", "pruefen")["steps"]
    script = next(s["run"] for s in steps if "review-auftrag.md" in s.get("run", ""))
    patch = "+``````\n" + "+change\n" * (size // 8) + "+last line ä\n"
    (tmp_path / "diff.patch").write_text(patch)
    result = run_script(tmp_path, "gh() { echo Beispiel; }\n" + script, PR_NR="7")
    if size > 256000:
        assert result.returncode != 0 and "::error::" in result.stdout + result.stderr
    else:
        assert result.returncode == 0
        text = (tmp_path / "review-auftrag.md").read_text()
        assert patch in text and "Diff gekuerzt" not in text
        assert "```````diff\n" in text


def test_reserved_feedback_loads_guard_only_from_main(tmp_path):
    import base64

    start = workflow_job("opencode", "pruefen")["steps"][0]["run"]
    payload = base64.b64encode(b'import sys\nassert sys.argv[1:] == ["guard"]\n').decode()
    result = run_script(
        tmp_path,
        'gh() { echo "$*" >> calls; echo "$PAYLOAD"; }\n' + start,
        MODE="live",
        LEASE="101",
        KIND="feedback",
        EXPECTED=HEAD,
        PR_INPUT="7",
        NR="7",
        EREIGNIS="workflow_dispatch",
        GITHUB_REF="refs/heads/main",
        GITHUB_ACTOR=a.BOT,
        PAYLOAD=payload,
    )
    assert result.returncode == 0 and (tmp_path / "result").read_text().strip() == "start=true"
    assert (tmp_path / "calls").read_text().splitlines() == [
        f"api repos/{a.REPO}/contents/.github/scripts/automation.py?ref=main --jq .content"
    ]
    steps = workflow_job("opencode", "arbeiten")["steps"]
    setup = next(
        s["run"] for s in steps if "git show origin/main:.github/scripts/" in s.get("run", "")
    )
    assert (
        'git show origin/main:.github/scripts/automation.py > "$RUNNER_TEMP/automation.py"' in setup
    )


def review_steps():
    return {s.get("name"): s for s in workflow_job("opencode-review", "pruefen")["steps"]}


def test_review_diff_binds_both_commits_and_keeps_base_config():
    steps = review_steps()
    checkout = workflow_job("opencode-review", "pruefen")["steps"][0]
    assert checkout["with"].get("ref") == "${{ github.event.pull_request.base.sha }}"
    diff = steps["Diff gegen main erstellen"]
    assert diff["env"] == {
        "BASE_SHA": "${{ github.event.pull_request.base.sha }}",
        "HEAD_SHA": "${{ github.event.pull_request.head.sha }}",
    }
    assert 'git diff "$BASE_SHA...$HEAD_SHA"' in diff["run"]


@pytest.mark.parametrize(
    "bad",
    [
        "",
        pytest.param("unvollständig " * 4000, id="aborted-repetition"),
        "Schrittlimit erreicht",
        "alles gut",
        "{}",
        '{"urteil":"OK","urteil":"BLOCKIERT","begruendung":"Test","befunde":["ein Befund"]}',
        '{"urteil":"OK","begruendung":"Test","befunde":["ein Befund"]}',
        '{"urteil":"OK","begruendung":"","befunde":[]}',
        '{"urteil":"HINWEIS","begruendung":"Test","befunde":[]}',
        '{"urteil":"BLOCKIERT","begruendung":"Test","befunde":[null]}',
        pytest.param(
            '{"urteil":"OK","begruendung":"' + "x" * 13000 + '","befunde":[]}', id="too-long"
        ),
    ],
)
def test_review_without_one_complete_verdict_falls_back_to_unvollstaendig(tmp_path, bad):
    (tmp_path / "review.md").write_text(bad)
    script = review_steps()["Review validieren"]["run"]
    result = run_script(tmp_path, script)
    assert result.returncode == 0
    assert (tmp_path / "urteil").read_text() == "UNVOLLSTAENDIG"
    assert "Unvollständig" in (tmp_path / "bericht.md").read_text()


@pytest.mark.parametrize(
    ("verdict", "change"),
    [
        ("OK", ""),
        ("HINWEIS", ""),
        ("BLOCKIERT", ""),
        ("UNVOLLSTAENDIG", ""),
        ("OK", "head"),
        ("OK", "base"),
        ("OK", "closed"),
        ("OK", "draft"),
        ("OK", "fork"),
        ("OK", "unavailable"),
    ],
)
def test_review_publishes_only_for_current_open_pr(tmp_path, verdict, change):
    import json

    steps = review_steps()
    body = {
        "urteil": verdict,
        "begruendung": "Dateien und Tests geprüft.",
        "befunde": [] if verdict == "OK" else ["src/x.py:42 Beispiel"],
    }
    (tmp_path / "review.md").write_text("```json\n" + json.dumps(body) + "\n```")
    result = run_script(tmp_path, steps["Review validieren"]["run"])
    assert result.returncode == 0
    pr = state()[0]
    if change in ("head", "base"):
        pr[change]["sha"] = "d" * 40
    elif change == "closed":
        pr["state"] = "closed"
    elif change == "draft":
        pr["draft"] = True
    elif change == "fork":
        pr["head"]["repo"]["full_name"] = "other/repo"
    result = run_script(
        tmp_path,
        """gh() {
      case "$1 $2" in
        'api repos/'*) echo "$PR";;
        'pr comment') cat "$RUNNER_TEMP/kommentar.md" > posted;;
        *) return 1;;
      esac
    }
    """
        + steps["Review posten"]["run"],
        PR="" if change == "unavailable" else json.dumps(pr),
        LAUF="https://example.invalid/test",
        PR_NR="7",
        BASE_SHA=MAIN,
        HEAD_SHA=HEAD,
    )
    assert (result.returncode != 0) == (bool(change) or verdict == "BLOCKIERT")
    if change:
        assert not (tmp_path / "posted").exists()
    else:
        text = (tmp_path / "posted").read_text()
        assert HEAD in text and MAIN in text and "Dateien und Tests geprüft." in text
        assert ("src/x.py:42" in text) == (verdict != "OK")


@pytest.mark.parametrize(
    ("login", "kind", "fix"),
    [
        ("graphify-labs", "Bot", "feedback"),
        ("graphify-labs[bot]", "Bot", "feedback"),
        ("graphify-labs", "User", None),
        ("elsewhere", "Bot", None),
        ("graphify-labs", None, None),
    ],
)
def test_graphify_thread_uses_bot_identity(login, kind, fix):
    s = state()
    author = {"login": login, "__typename": kind}
    s[4].append({"isResolved": False, "comments": {"nodes": [{"author": author}]}})
    reasons, actual = a.review_status(*s)
    assert reasons and actual == fix


def test_review_invalid_utf8_keeps_every_byte_in_git_diff(tmp_path):
    before = "Anfang ä ".encode() + b"\xff\xc3\x28\\xFF\n"
    after = "Ende ö ".encode() + b"\xf0\x9f\x99\n"
    script = review_steps()["Auftrag zusammenstellen"]["run"]
    (tmp_path / "before").write_bytes(before)
    (tmp_path / "after").write_bytes(after)
    diff = run_script(tmp_path, "git diff --no-index -- before after > diff.patch")
    assert diff.returncode == 1
    patch = (tmp_path / "diff.patch").read_bytes()
    assert before in patch and after in patch
    result = run_script(tmp_path, "gh() { echo Beispiel; }\n" + script, PR_NR="7")
    assert result.returncode == 0
    prompt = (tmp_path / "review-auftrag.md").read_text()
    assert "Ungültige UTF-8-Bytes" in prompt
    assert r"-Anfang ä \xFF\xC3(\\xFF" in prompt
    assert r"+Ende ö \xF0\x9F\x99" in prompt
    assert prompt.endswith(
        "Ende des Diffs. Gib jetzt nur das JSON mit urteil, begruendung und befunde aus.\n"
    )


def test_review_missing_diff_still_stops(tmp_path):
    result = run_script(
        tmp_path,
        "gh() { echo Beispiel; }\n" + review_steps()["Auftrag zusammenstellen"]["run"],
        PR_NR="7",
    )
    assert result.returncode != 0


def test_review_renders_list_without_model_markdown(tmp_path):
    import json

    from markdown_it import MarkdownIt

    findings = [
        "src/x.py:42 Beispiel",
        "``` [Link](https://example.invalid) ` @user #71",
        '   ![Bild](file.png) <a href="x">HTML</a>',
        "    /oc run",
        "### Überschrift",
        "<!-- versteckt -->",
        "www.example.invalid",
        "``````",
    ]
    model = {"urteil": "HINWEIS", "begruendung": "  Kurze Zusammenfassung.", "befunde": findings}
    (tmp_path / "review.md").write_text(json.dumps(model))
    result = run_script(tmp_path, review_steps()["Review validieren"]["run"])
    assert result.returncode == 0
    text = (tmp_path / "bericht.md").read_text()
    html = MarkdownIt().render(text)
    assert "<pre>" not in html and "<ul>" in html and html.count("<li>") == len(findings)
    assert "<p>Kurze Zusammenfassung.</p>" in html
    assert not any(tag in html for tag in ("<a ", "<img ", "<!--", "<h3>", "@user"))
    assert "src/x.py:42 Beispiel" in html and "＠user" in html
    assert not any(line.startswith(("/oc", "    ")) for line in text.splitlines())


def test_bot_review_needs_independent_ack_and_does_not_start_autofix():
    s = state()
    s[6].append(comment(1, "## OpenCode Review\n\n**Kein Befund**", a.BOT, 3))
    reasons, fix = a.review_status(*s)
    assert "offene Kommentare" in reasons and fix is None
    s[6].append(comment(2, f"/addressed {HEAD} c1", OWNER, 2))
    assert "offene Kommentare" in a.review_status(*s)[0]
    s[6].append(comment(3, f"/addressed {HEAD} c1", "adelddev", 1))
    assert a.review_status(*s) == ([], None)
    s[2].append({**check("pruefen", a.ACTIONS), "conclusion": "failure"})
    reasons, fix = a.review_status(*s)
    assert "Check ausstehend oder rot" in reasons and fix is None


def test_check_names_follow_the_actual_workflows():
    import yaml

    def jobs(name):
        path = ROOT / ".github/workflows" / f"{name}.yml"
        return {k: v["name"] for k, v in yaml.safe_load(path.read_text())["jobs"].items()}

    verify = jobs("verify")
    security = jobs("security")
    assert a.VERIFY == set(verify.values())
    assert {k for k, app in a.REQUIRED.items() if app == a.ACTIONS} == {
        jobs("ci")["test"],
        security["secrets"],
        security["dependencies"],
        security["code"],
    }
    assert a.FIXABLE == {
        jobs("ci")["test"],
        security["code"],
        jobs("dashboard")["check"],
        jobs("website")["check"],
        verify["dashboard"],
        verify["website"],
        verify["python"],
    }


@pytest.mark.parametrize(
    "change",
    [
        "independent",
        "declared",
        "patch",
        "rename",
        "unknown",
        "policy",
        "foreign",
        "stale",
        "new-pr",
        "patch-pr",
        "foreign-base",
        "missing-patch",
        "moves-again",
        "workflow",
        "remote-independent",
        "remote-patch",
        "remote-policy",
        "remote-workflow",
        "remote-race",
    ],
)
def test_issue_publish_after_main_advances(tmp_path, monkeypatch, change):
    import subprocess

    def git(*args):
        return subprocess.check_output(["git", *args], cwd=repo).strip().decode()

    repo = tmp_path / "repo"
    repo.mkdir()
    monkeypatch.chdir(repo)
    git("init", "-q", "-b", "main")
    git("config", "user.name", "Test")
    git("config", "user.email", "test@example.invalid")
    for name in ["declared", "actual", "other"]:
        (repo / name).write_text("original\n" + "context\n" * 10)
    git("add", ".")
    git("commit", "-qm", "initial")
    start = git("rev-parse", "HEAD")
    api = Fake()
    api.issues = [ticket(1, "" if change == "unknown" else "Dateien: declared")]
    a.assign(api, 1, "issue", start, "101")
    monkeypatch.setenv("GITHUB_SHA", start)
    monkeypatch.setenv("RUNNER_TEMP", str(tmp_path))
    monkeypatch.setattr(
        api,
        "call",
        lambda path: {"sha": git("rev-parse", "main")} if path == "commits/main" else api.issues[0],
    )
    assert a.validate(api, 1, "issue", "101", start, "1")
    patch = tmp_path / "aus" / "aenderung.patch"
    patch.parent.mkdir()
    original = (repo / "actual").read_text()
    (repo / "actual").write_text("model\n" + original)
    patch.write_text(git("diff", "--binary") + "\n")
    git("restore", "actual")
    separate = change.startswith("remote-")
    change = change.removeprefix("remote-")
    if separate:
        publisher = tmp_path / "publisher"
        git("clone", "--no-local", "--quiet", str(repo), str(publisher))
    if change == "rename":
        git("mv", "actual", "moved")
    elif change == "workflow":
        (repo / ".github").mkdir()
        (repo / ".github" / "opencode.json").write_text("{}")
    else:
        file = {"declared": "declared", "patch": "actual", "policy": "AGENTS.md"}.get(
            change, "other"
        )
        (repo / file).write_text(original + "upstream\n")
    git("add", ".")
    git("commit", "-qm", "upstream")
    current = git("rev-parse", "main")
    if separate:
        if change == "race":
            git("commit", "--allow-empty", "-qm", "newer")
        repo = publisher
        monkeypatch.chdir(repo)
        monkeypatch.setattr(
            api, "call", lambda path: {"sha": current} if path == "commits/main" else api.issues[0]
        )
        assert subprocess.run(["git", "cat-file", "-e", current], cwd=repo).returncode != 0
    git("switch", "-q", "--detach", start)
    assert not a.validate(api, 1, "issue", "101", start, "1")
    if change == "stale":
        a.assign(api, 1, "issue", start, "102")
    if change == "new-pr":
        api.prs = [api.s[0]]
        api.issues[0]["body"] = "Dateien: src/x"
    if change == "patch-pr":
        api.prs = [api.s[0]]
        monkeypatch.setattr(a, "changed_paths", lambda api, n: {"actual"})
    if change == "foreign-base":
        monkeypatch.setenv("GITHUB_SHA", HEAD)
    if change == "missing-patch":
        patch.unlink()
    if change == "moves-again":
        commits = iter([git("rev-parse", "main"), HEAD])
        monkeypatch.setattr(
            api,
            "call",
            lambda path: {"sha": next(commits)} if path == "commits/main" else api.issues[0],
        )
    lease = "999" if change == "foreign" else "101"
    ok = a.validate(api, 1, "issue", lease, start, "1", publishing=True)
    assert ok == (change == "independent")
    assert git("status", "--porcelain") == ""
    if ok:
        assert git("rev-parse", "HEAD") == current
        git("apply", "--index", str(patch))
        assert (repo / "actual").read_text() == "model\n" + original
        assert (repo / "other").read_text().endswith("upstream\n")
    else:
        assert git("rev-parse", "HEAD") == start


@pytest.mark.parametrize("bot", ["activi-ki[bot]", "github-actions[bot]"])
def test_planner_accepts_opencode_pr_authors_without_expanding_lease_authority(bot):
    api = Fake()
    pr = api.s[0]
    pr["user"] = {"login": bot, "type": "Bot"}
    pr["head"]["ref"] = "opencode/1-123"
    api.issues = [ticket(1, "Dateien: src/x")]
    assert a.pr_safe(api, pr)
    pr["head"]["repo"]["full_name"] = "another/repo"
    assert not a.pr_safe(api, pr)
    pr["head"]["repo"]["full_name"] = a.REPO
    pr["head"]["ref"] = "feat/test"
    assert not a.pr_safe(api, pr)
    pr["head"]["ref"] = "opencode/1-123"
    pr["user"]["type"] = "User"
    assert not a.pr_safe(api, pr)
    pr["user"] = {"login": "other[bot]", "type": "Bot"}
    assert not a.pr_safe(api, pr)
    assert not a.lease_entries(
        [comment(1, f"<!-- stepsales:lease 101 issue {MAIN} -->\n", "activi-ki[bot]", 0)]
    )
