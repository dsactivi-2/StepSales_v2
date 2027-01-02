"""Trusted main-only coordinator for the existing OpenCode worker. No checkout of PRs."""

import json
import os
import re
import subprocess
import sys
from datetime import UTC, datetime
from pathlib import Path, PurePosixPath
from tempfile import TemporaryDirectory

REPO = "dsactivi-2/StepSales_v2"
OWNERS = {"dsactivi-2", "adelddev"}
BOT = "github-actions[bot]"
ACTIONS = 15368
GRAPHIFY = 4356270
TEST = "Tests und ruff (agent, n8n-Code-Nodes)"
SECURITY = "Code-Prüfung (ruff, Regelgruppe S)"
REQUIRED = {
    TEST: ACTIONS,
    SECURITY: ACTIONS,
    "Secret-Scan (gitleaks)": ACTIONS,
    "Abhängigkeiten (pip-audit, npm audit)": ACTIONS,
    "Graphify": GRAPHIFY,
}
# Verify has no path filters. A missing dispatch must not silently pass.
VERIFY = {
    "Pflichtdateien und JSON prüfen",
    "Python (Syntax, Import, Smoke-Tests)",
    "Dashboard (Typen)",
    "Website (Tests)",
}
EXPECTED = {TEST: ACTIONS, **dict.fromkeys(sorted(VERIFY), ACTIONS), **REQUIRED}
FIXABLE = {
    TEST,
    SECURITY,
    "Dashboard (Typen)",
    "Dashboard (Typen, Tests, Probe-Build)",
    "Website (Tests)",
    "Website (Regeln aus #761)",
    "Python (Syntax, Import, Smoke-Tests)",
}
PRIORITY = {
    "sofort": 0,
    "p0": 1,
    "critical": 1,
    "high": 2,
    "p1": 2,
    "medium": 3,
    "p2": 3,
    "low": 4,
}
WAIT = re.compile(
    r"^[\s*#>–-]*(?:wartet auf|abhängigkeiten|blocked by|depends on)\s*:?\s*(.*)$",
    re.IGNORECASE,
)
LINK = re.compile(
    r"\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?|teil von)\s*:?\s*#(\d+)\b",
    re.IGNORECASE,
)
SHA = re.compile("[0-9a-f]{40}")


def login(item):
    return item["user"]["login"]


def labels(item):
    return {label["name"].casefold() for label in item["labels"]}


def directives(text):
    deps, paths, invalid = set(), set(), False
    for line in text.replace("**", "").replace("`", "").splitlines():
        match = WAIT.fullmatch(line)
        if match:
            value = match[1].strip()
            refs = re.findall(r"(?<![\w/])#([1-9]\d*)\b", value)
            if value.lower() not in ("keine", "none", "-") and not re.fullmatch(
                r"#[1-9]\d*(?:(?:[ ,;]+| +(?>und|and) +)#[1-9]\d*)*\.?",
                value,
                re.IGNORECASE,
            ):
                invalid = True
            deps.update(map(int, refs))
        elif re.search(
            r"\b(?:wartet auf|abhängig von|erst nach|blocked by|depends on)\b",
            line,
            re.IGNORECASE,
        ):
            invalid = True
        files = re.fullmatch(r"\s*(?:Dateien|Files)\s*:\s*(.+)", line, re.IGNORECASE)
        if files:
            for path in re.split("[,; ]+", files[1]):
                if not path:
                    continue
                if (
                    not re.fullmatch(r"[a-zA-Z0-9_./-]+", path)
                    or ".." in path
                    or path.startswith("/")
                ):
                    invalid = True
                else:
                    paths.add(str(PurePosixPath(path)))
    return deps, paths, invalid


def describe(issue, comments, native):
    tags = labels(issue)
    trusted = [issue["body"] or ""] + [
        c["body"] for c in comments if login(c) in OWNERS
    ]
    deps, paths, bad = directives("\n".join(trusted))
    for dep in native:
        if dep["repository_url"] != f"https://api.github.com/repos/{REPO}":
            bad = True
        else:
            deps.add(dep["number"])
    areas = {t[5:] for t in tags if t.startswith("area:")}
    if not paths:
        paths = {
            {
                "agent": "agent",
                "dashboard": "dashboard",
                "n8n": "n8n",
                "docs": "docs",
                "website": "website",
                "airtable": "airtable",
            }.get(a, "*")
            for a in areas
        } or {"*"}
    paths.discard("CHANGELOG.md")
    if "." in paths:
        paths = {"*"}
    title = issue["title"].lower()
    reason = ""
    if "blocked" in tags or "in-work" in tags:
        reason = "manuell gesperrt oder in Arbeit"
    elif login(issue) not in OWNERS or issue["author_association"] not in (
        "OWNER",
        "COLLABORATOR",
    ):
        reason = "kein autorisierter Auftrag"
    elif title.startswith(
        (
            "live-status",
            "dependency dashboard",
            "[epic]",
            "[entscheidung]",
            "[decision]",
        )
    ) or tags & {"type:epic", "type:decision", "feature:später"}:
        reason = "Sammelthema, Entscheidung oder später"
    elif {x for x in tags if x.startswith("owner:")} not in (
        {"owner:claude"},
        {"owner:opencode"},
    ):
        reason = "menschliche oder unklare Zuständigkeit"
    elif any(p.split("/")[0] in (".github", ".claude") for p in paths) or re.search(
        r"(?:^|[^a-zA-Z0-9_])\.(?:github|claude)/|App muss der Owner|Owner muss die App|GitHub[- ]App.{0,100}installier",
        issue["body"] or "",
        re.IGNORECASE,
    ):
        reason = "geschützte Konfiguration oder App-Einrichtung durch Owner"
    elif bad:
        reason = "unklare Abhängigkeit oder Datei"
    elif issue["state"] != "open" or "pull_request" in issue:
        reason = "kein offenes Issue"
    prio = min([PRIORITY.get(t[5:], 5) for t in tags if t.startswith("prio:")] + [5])
    rank = min([int(t[-1]) for t in tags if re.fullmatch(r"rang:[1-5]", t)] + [6])
    return {
        "deps": deps,
        "paths": paths,
        "reason": reason,
        "priority": prio,
        "rank": 4 if rank == 6 else rank,
        "created": issue["created_at"],
    }


def overlaps(left, right):
    return any(
        a == "*"
        or b == "*"
        or (a + "/").startswith(b + "/")
        or (b + "/").startswith(a + "/")
        for a in left
        for b in right
    )


def plan(tasks, done, reserved, occupied, slots):
    """At most four concurrent workers. No global backlog barrier. Unknown paths serialize."""
    reasons = {}
    incoming = {n: 0 for n in tasks}
    ready = []
    for n, t in tasks.items():
        for d in t["deps"] & tasks.keys():
            incoming[d] += 1
        stack = list(t["deps"])
        seen = set()
        while stack:
            d = stack.pop()
            if d in seen:
                continue
            seen.add(d)
            if d in tasks:
                stack.extend(tasks[d]["deps"])
        pending = sorted(t["deps"] - done)
        if n in seen:
            reasons[n] = "Zyklus " + str(pending)
        elif pending:
            reasons[n] = "offen/fehlend " + str(pending)
        elif t["reason"]:
            reasons[n] = t["reason"]
        elif n in reserved:
            reasons[n] = "PR, Lauf oder Reservierung"
        elif overlaps(t["paths"], occupied):
            reasons[n] = "Dateikonflikt mit laufender Arbeit"
        else:
            ready.append(n)
    ready.sort(
        key=lambda n: (
            tasks[n]["rank"],
            tasks[n]["priority"],
            -incoming[n],
            tasks[n]["created"],
            n,
        )
    )
    # Bounded exact packing in priority order. Preserve the best solution if the search is cut short.
    best = []
    budget = 30000

    def extend(start, used, picked):
        nonlocal budget, best
        if len(picked) > len(best):
            best = picked
        for index in range(start, len(ready)):
            if (
                budget <= 0
                or len(best) >= slots
                or len(picked) + len(ready) - index <= len(best)
            ):
                return
            budget -= 1
            n = ready[index]
            scope = tasks[n]["paths"]
            if not overlaps(used, scope):
                extend(index + 1, used | scope, [*picked, n])

    extend(0, set(), [])
    for n in ready:
        reasons[n] = "eingeplant" if n in best else "wartet auf Slot oder Datei"
    for n, t in tasks.items():
        if t["reason"] and t["reason"] not in reasons[n]:
            reasons[n] += " · " + t["reason"]
    return best, reasons


def graphify(check, sha):
    if not (
        check["head_sha"] == sha
        and check["name"] == "Graphify"
        and check["app"]["id"] == GRAPHIFY
        and check["app"]["slug"] == "graphify-labs"
        and check["status"] == "completed"
        and check["conclusion"] in ("success", "failure")
    ):
        return "wait"
    title = check["output"]["title"] or ""
    text = re.sub(
        r"<!--.*?-->", "", check["output"]["summary"] or "", flags=re.DOTALL
    ).strip()
    if re.search(
        r"\b[1-9]\d* (?:P\d+ )?(?:bugs?|findings?)\b|still open:", text, re.IGNORECASE
    ):
        return "bug"
    if check["conclusion"] != "success":
        return "wait"
    if not re.fullmatch(
        r"5/5 · Looks safe to merge · (?:Low|Medium|High) impact", title
    ):
        return "wait"
    # Positive allowlist. A new report format must be inspected before it is trusted.
    match = re.fullmatch(
        r"\*\*Merge confidence: 5/5 · Looks safe to merge\*\* · (Low|Medium|High) impact\s+"
        r"No issues reported\s+last reviewed `([a-f0-9]{7,40})`\s+"
        r"\*\*No issues found by static checks\*\* — no coupling regressions or blocking issues "
        r"in the code graph\. That is not the same as safe to merge: see what was not checked\.\s+"
        r"\*\*Not checked:\*\* tests were not run; no formal proof of the changed code\.",
        text,
    )
    return (
        "clean"
        if match
        and title.endswith(f"· {match[1]} impact")
        and sha.startswith(match[2])
        and not check["output"].get("text")
        and check["output"].get("annotations_count") == 0
        else "wait"
    )


def eligible(pr):
    return (
        pr["state"] == "open"
        and pr["draft"] is False
        and pr["base"]["ref"] == "main"
        and pr["head"]["repo"]
        and pr["head"]["repo"]["full_name"] == pr["base"]["repo"]["full_name"] == REPO
        and pr["head"]["ref"] not in ("main", "master")
        and SHA.fullmatch(pr["head"]["sha"])
        and (
            login(pr) in OWNERS
            or (
                login(pr) in {BOT, "activi-ki[bot]"}
                and pr["user"].get("type") == "Bot"
                and pr["head"]["ref"].startswith("opencode/")
            )
        )
        and "blocked" not in labels(pr)
    )


def trusted_thread(thread):
    if thread["isResolved"] is not False:
        return False
    author = thread["comments"]["nodes"][0]["author"] or {}
    return (author.get("__typename") == "User" and author.get("login") in OWNERS) or (
        author.get("__typename") == "Bot"
        and author.get("login") in {"graphify-labs", "graphify-labs[bot]"}
    )


def review_status(pr, rules, checks, statuses, threads, reviews, comments):
    """Only a current, independent full Graphify review can qualify. No approval mutation."""
    sha = pr["head"]["sha"]
    reasons = []
    fix = None
    if not eligible(pr):
        return ["nicht zugelassen"], None
    if pr["mergeable"] is False and pr["mergeable_state"] == "dirty":
        fix = "conflict"
    if (
        pr["mergeable"] is not True
        or pr["mergeable_state"] != "clean"
        or pr["auto_merge"] is not None
    ):
        reasons.append("Merge-Status")
    required = {}
    for r in rules:
        if r["type"] not in {
            "deletion",
            "non_fast_forward",
            "copilot_code_review",
            "pull_request",
            "required_status_checks",
        }:
            reasons.append("unbekannte Schutzregel")
        if (
            r["type"] == "pull_request"
            and r["parameters"]["required_approving_review_count"] != 0
        ):
            reasons.append("zusätzliche Abnahme erforderlich")
        if r["type"] == "required_status_checks":
            cfg = r["parameters"]
            if cfg["strict_required_status_checks_policy"] is not True:
                reasons.append("Branchschutz")
            for item in cfg["required_status_checks"]:
                name = item["context"]
                app = item["integration_id"]
                if name in required and required[name] != app:
                    reasons.append("widersprüchliche Regeln")
                required[name] = app
    if required != REQUIRED or not any(
        r["type"] == "pull_request"
        and r["parameters"]["required_review_thread_resolution"] is True
        for r in rules
    ):
        reasons.append("Pflichtprüfungen unbekannt")
    # /statuses is newest first and includes superseded failures for each context.
    contexts = set()
    for status in statuses:
        key = status.get("context")
        if not key or (key not in contexts and status["state"] != "success"):
            reasons.append("Commitstatus")
        contexts.add(key)
    found = set()
    for c in checks:
        name = c["name"]
        app = c["app"]["id"]
        if c["head_sha"] != sha:
            reasons.append("veralteter Check")
            continue
        if name in EXPECTED:
            if app != EXPECTED[name] or name in found:
                reasons.append("uneindeutiger Check")
                continue
            found.add(name)
        if c["status"] != "completed" or c["conclusion"] != "success":
            if (
                name not in EXPECTED
                and name not in FIXABLE
                and c["status"] == "completed"
                and c["conclusion"] == "skipped"
            ):
                continue
            reasons.append("Check ausstehend oder rot")
            if (
                name in FIXABLE
                and app == ACTIONS
                and c["status"] == "completed"
                and c["conclusion"] in ("failure", "timed_out")
            ):
                fix = fix or "checks"
        if name == "Graphify":
            outcome = graphify(c, sha)
            if outcome != "clean":
                reasons.append("Graphify " + outcome)
            if outcome == "bug":
                fix = fix or "feedback"
    if found != EXPECTED.keys():
        reasons.append("Pflichtprüfung fehlt")
    if any(t["isResolved"] is not True for t in threads):
        reasons.append("offene Threads")
    actionable = any(trusted_thread(t) for t in threads)
    latest = {}
    for rev in reviews:
        if rev["state"] in ("APPROVED", "CHANGES_REQUESTED", "DISMISSED"):
            # Review IDs can be allocated when a draft is created, before submission.
            previous = latest.get(login(rev))
            if not rev.get("submitted_at"):
                reasons.append("Zeitpunkt des Reviews unbekannt")
                continue
            if previous and previous["submitted_at"] == rev["submitted_at"]:
                reasons.append("Reihenfolge der Reviews unklar")
            if not previous or rev["submitted_at"] > previous["submitted_at"]:
                latest[login(rev)] = rev
        elif rev["state"] != "COMMENTED":
            reasons.append("unbekanntes Review")
    for author, r in latest.items():
        if r["state"] != "APPROVED" or r["commit_id"] != sha or author == login(pr):
            reasons.append("Review fehlt oder veraltet")
    feedback = outstanding(pr, comments, reviews)
    if feedback:
        reasons.append("offene Kommentare")
    trusted_feedback = any(
        login(c) in OWNERS and "c" + str(c["id"]) in feedback for c in comments
    )
    trusted_feedback |= any(
        login(c) in OWNERS and "r" + str(c["id"]) in feedback for c in reviews
    )
    if (
        trusted_feedback
        or actionable
        or any(
            author in OWNERS and r["state"] == "CHANGES_REQUESTED"
            for author, r in latest.items()
        )
    ):
        fix = fix or "feedback"
    return reasons, fix


def outstanding(pr, comments, reviews):
    # GitHub has no resolved bit for top-level comments. A trusted, head-bound acknowledgement
    # must postdate the last edit. Never parse free text as approval.
    acks = {}
    result = []
    for c in comments:
        match = re.fullmatch(
            r"/addressed ([a-f0-9]{40}) ([cr]\d+(?: [cr]\d+)*)", c["body"].strip()
        )
        if (
            match
            and match[1] == pr["head"]["sha"]
            and login(c) in OWNERS
            and login(c) != login(pr)
        ):
            for key in match[2].split():
                acks[key] = max(acks.get(key, ""), c["created_at"])
    for prefix, items in [("c", comments), ("r", reviews)]:
        for c in items:
            body = (c["body"] or "").strip()
            key = prefix + str(c["id"])
            if not body:
                continue
            if login(c) == BOT and body == "@graphify review":
                continue
            if login(c) == BOT and re.fullmatch(
                r"<!-- stepsales:(?:ready|lease) [^\n]+ -->\n[^\n]*", body
            ):
                continue
            if login(c) in OWNERS and re.fullmatch(
                r"/addressed [a-f0-9]{40} (?:[cr]\d+ ?)+|/oc[be]? run|@graphify review",
                body,
            ):
                continue
            if acks.get(key, "") > (
                c.get("updated_at") or c.get("submitted_at") or "z"
            ):
                continue
            result.append(key)
    return result


class GitHub:
    def call(self, path, payload=None):
        target = "graphql" if path == "graphql" else f"repos/{REPO}/{path}"
        cmd = ["gh", "api", target]
        if payload is not None:
            cmd += ["--input", "-"]
        result = subprocess.run(
            cmd,
            input=json.dumps(payload) if payload is not None else None,
            capture_output=True,
            text=True,
            timeout=40,
            check=True,
        )
        return json.loads(result.stdout) if result.stdout else None

    def pages(self, path, key=None):
        result = []
        sep = "&" if "?" in path else "?"
        for page in range(1, 101):
            data = self.call(f"{path}{sep}per_page=100&page={page}")
            batch = data[key] if key else data
            if not isinstance(batch, list):
                raise TypeError("unvollständige API-Antwort")
            result.extend(batch)
            if len(batch) < 100:
                if key and len(result) != data["total_count"]:
                    raise ValueError("unvollständige Liste")
                return result
        raise ValueError("zu viele Seiten")

    def threads(self, n):
        query = """query($n:Int!,$cursor:String){repository(owner:"dsactivi-2",name:"StepSales_v2"){
           pullRequest(number:$n){reviewThreads(first:100,after:$cursor){
             nodes{isResolved comments(first:1){nodes{databaseId author{login __typename}}}} pageInfo{hasNextPage endCursor}}}}}"""
        cursor = None
        result = []
        for _ in range(100):
            data = self.call(
                "graphql", {"query": query, "variables": {"n": n, "cursor": cursor}}
            )
            if data.get("errors"):
                raise ValueError("GraphQL-Fehler")
            items = data["data"]["repository"]["pullRequest"]["reviewThreads"]
            result.extend(items["nodes"])
            if items["pageInfo"]["hasNextPage"] is False:
                return result
            cursor = items["pageInfo"]["endCursor"]
            if not cursor:
                break
        raise ValueError("unvollständige Threads")

    def comment(self, n, text):
        return self.call(f"issues/{n}/comments", {"body": text})

    def start(self, inputs):
        self.call(
            "actions/workflows/opencode.yml/dispatches",
            {"ref": "main", "inputs": inputs},
        )


def seconds(iso):
    return (datetime.now(UTC) - datetime.fromisoformat(iso)).total_seconds()


def runs_for(n, runs):
    return [r for r in runs if r["display_title"].startswith(f"OpenCode #{n}:")]


def active(runs):
    return any(r["status"] != "completed" for r in runs)


def lease_entries(comments):
    entries = []
    for c in comments:
        if login(c) != BOT:
            continue
        match = re.match(
            r"^<!-- stepsales:lease (\d+) (issue|conflict|checks|feedback) ([a-f0-9]{40}) -->\n",
            c["body"],
        )
        if match:
            entries.append((match[1], match[2], match[3], c["created_at"]))
    return entries


def available(n, sha, runs, comments, is_pr):
    history = runs_for(n, runs)
    if active(history):
        return False
    leases = lease_entries(comments)
    if is_pr:
        attempts = [
            r
            for r in history
            if r["display_title"].startswith(f"OpenCode #{n}: Autofix ")
        ]
        if len(attempts) >= 6 or sum(sha in r["display_title"] for r in attempts) >= 2:
            return False
        if any(seconds(r["created_at"]) < 1800 for r in attempts):
            return False
        return (
            len(leases) < 6
            and sum(e[2] == sha for e in leases) < 2
            and all(seconds(e[3]) >= 1800 for e in leases)
        )
    return (
        len(leases) < 3
        and all(seconds(e[3]) >= 3600 for e in leases)
        and all(seconds(r["created_at"]) >= 3600 for r in history)
    )


def snapshot(api, n):
    pr = api.call(f"pulls/{n}")
    if not eligible(pr):
        raise ValueError("unzulässiger PR")
    sha = pr["head"]["sha"]
    rules = api.pages("rules/branches/main")
    checks = api.pages(f"commits/{sha}/check-runs?filter=latest", "check_runs")
    statuses = api.pages(f"commits/{sha}/statuses")
    threads = api.threads(n)
    reviews = api.pages(f"pulls/{n}/reviews")
    comments = api.pages(f"issues/{n}/comments")
    if pr["comments"] != len(comments):
        raise ValueError("unvollständige Kommentare")
    reasons, fix = review_status(
        pr, rules, checks, statuses, threads, reviews, comments
    )
    if api.call("commits/main")["sha"] != pr["base"]["sha"]:
        reasons.append("main geändert")
    if not reasons:
        base = pr["base"]["sha"]
        compare = api.call(f"compare/{base}...{sha}?per_page=1")
        if compare["status"] != "ahead" or compare["merge_base_commit"]["sha"] != base:
            reasons.append("main ist kein Vorfahr des PR-Kopfs")
    return pr, reasons, fix, comments


def linked(pr):
    refs = set(map(int, LINK.findall(pr["body"] or "")))
    m = re.match(r"^opencode/(\d+)-", pr["head"]["ref"])
    if m:
        refs.add(int(m[1]))
    return refs


def read_task(api, issue):
    n = issue["number"]
    comments = api.pages(f"issues/{n}/comments")
    if issue["comments"] != len(comments):
        raise ValueError("Kommentarzahl geändert")
    native = api.pages(f"issues/{n}/dependencies/blocked_by")
    task = describe(issue, comments, native)
    return task, comments


def complete(api, n):
    value = api.call(f"issues/{n}")
    if "pull_request" in value:
        return bool(value["pull_request"]["merged_at"])
    return value["state"] == "closed" and value["state_reason"] == "completed"


def pr_safe(api, pr):
    if not eligible(pr):
        return False
    for number in linked(pr):
        issue = api.call(f"issues/{number}")
        if "blocked" in labels(issue) or login(issue) not in OWNERS:
            return False
        # A linked PR can own an in-work issue. Keep all other eligibility checks intact.
        original = {
            **issue,
            "labels": [
                tag for tag in issue["labels"] if tag["name"].casefold() != "in-work"
            ],
        }
        task, _ = read_task(api, original)
        if task["reason"]:
            return False
        if not all(complete(api, d) for d in task["deps"]):
            return False
    return True


def assign(api, n, kind, sha, run):
    entry = f"<!-- stepsales:lease {run} {kind} {sha} -->\nOpenCode übernimmt diesen Auftrag."
    api.comment(n, entry)
    inputs = {"lease": str(run)}
    if kind == "issue":
        inputs["issue"] = str(n)
    else:
        inputs.update(pr=str(n), sha=sha, autofix=kind)
    api.start(inputs)


def report(text):
    print(text, flush=True)
    if "GITHUB_STEP_SUMMARY" in os.environ:
        with open(os.environ["GITHUB_STEP_SUMMARY"], "a", encoding="utf-8") as f:
            print("- " + text, file=f)


def process_pr(api, pr, runs, live, capacity, run):
    n = pr["number"]
    sha = pr["head"]["sha"]
    if not pr_safe(api, pr) or active(runs_for(n, runs)):
        report(
            f"PR #{n} wartet auf Freigabe des Auftrags, Abhängigkeiten oder laufenden Worker"
        )
        return 0
    fresh, reasons, fix, comments = snapshot(api, n)
    if fresh["head"]["sha"] != sha or not pr_safe(api, fresh):
        return 0
    leases = lease_entries(comments)
    if (
        leases
        and seconds(leases[-1][3]) < 1800
        and not any(r["created_at"] >= leases[-1][3] for r in runs_for(n, runs))
    ):
        report(f"PR #{n} reserviert, warte auf den Lauf")
        return 1
    if reasons:
        if "offene Kommentare" in reasons:
            ids = outstanding(fresh, comments, api.pages(f"pulls/{n}/reviews"))
            report(f"PR #{n} offene Verweise: " + " ".join(ids))
        report(f"PR #{n} wartet: " + ", ".join(sorted(set(reasons))))
        if fix:
            if capacity <= 0:
                report(
                    f"PR #{n} wartet auf Slot, Dateifreigabe oder manuelle Bearbeitung"
                )
            elif not available(n, sha, runs, comments, True):
                report(
                    f"PR #{n} wartet auf Cooldown oder hat das Versuchslimit erreicht"
                )
            elif live:
                assign(api, n, fix, sha, run)
                return 1
        return 0
    marker = f"<!-- stepsales:ready {sha} -->"
    if any(login(c) == BOT and c["body"].startswith(marker + "\n") for c in comments):
        return 0
    if not live:
        report(f"PR #{n} erfüllt die Kriterien in der Simulation")
        return 0
    # Read the entire decision again before making the public, head-specific notification.
    final, errors, _, notes = snapshot(api, n)
    if errors or final != fresh or notes != comments or not pr_safe(api, final):
        return 0
    if active(
        runs_for(n, api.pages("actions/workflows/opencode.yml/runs", "workflow_runs"))
    ):
        return 0
    latest = api.call(f"pulls/{n}")
    if latest != final or latest["base"]["sha"] != api.call("commits/main")["sha"]:
        return 0
    api.comment(
        n,
        marker
        + f"\n@dsactivi-2 PR #{n} ist bereit für menschliche Prüfung (Stand `{sha}`). Graphify und Tests geprüft. Bitte vor dem manuellen Merge den aktuellen Stand kontrollieren.",
    )
    return 0


def finished_bot_claim(api, issue, comments, prs, runs):
    """Exclude a proven idle legacy claim from capacity, never clear the issue's lock."""
    n = issue["number"]
    if issue["assignees"] or any(n in linked(p) for p in prs):
        return False
    history = runs_for(n, runs)
    if (
        not history
        or active(history)
        or any(not r.get("display_title") and r["status"] != "completed" for r in runs)
    ):
        return False
    events = api.pages(f"issues/{n}/timeline")
    labels_changed = [
        event
        for event in events
        if event["event"] in ("labeled", "unlabeled")
        and event["label"]["name"].casefold() == "in-work"
    ]
    if not labels_changed:
        return False
    claim = labels_changed[-1]
    if claim["event"] != "labeled" or claim["actor"]["login"] != BOT:
        return False
    start = claim["created_at"]
    after = [r for r in history if r["created_at"] >= start]
    if not after or any(
        r["event"] != "workflow_dispatch"
        or r["head_branch"] != "main"
        or r["actor"]["login"] != BOT
        or r["triggering_actor"]["login"] != BOT
        or r["display_title"] != f"OpenCode #{n}: Backlog-Stufe"
        or r["conclusion"] != "success"
        for r in after
    ):
        return False
    # A nearby dispatch, a completed execution and its exact run link corroborate the API history.
    first = min(datetime.fromisoformat(r["created_at"]) for r in after)
    if (first - datetime.fromisoformat(start)).total_seconds() > 300:
        return False
    last = max(after, key=lambda r: r["updated_at"])
    if issue["updated_at"] > last["updated_at"]:
        return False
    if any(c["updated_at"] >= start and login(c) != BOT for c in comments):
        return False
    if not any(
        login(c) == BOT
        and last["created_at"] <= c["created_at"] <= last["updated_at"]
        and f"(https://github.com/{REPO}/actions/runs/{last['id']})" in c["body"]
        for c in comments
    ):
        return False
    for event in events:
        if event["event"] == "cross-referenced" and event["source"]["issue"].get(
            "pull_request"
        ):
            return False
        if (
            event["event"] in ("connected", "referenced", "assigned", "reopened")
            and event["created_at"] >= start
        ):
            return False
        if (
            event.get("created_at", "") >= start
            and event["event"] != "commented"
            and (event.get("actor") or {}).get("login") != BOT
        ):
            return False
    if api.call(f"git/matching-refs/heads/opencode/{n}-") != []:
        return False
    # A fresh read closes the window between the initial list, timeline and branch checks.
    if api.call(f"issues/{n}")["updated_at"] != issue["updated_at"]:
        return False
    return not any(n in linked(p) for p in api.pages("pulls?state=open"))


def changed_paths(api, n):
    files = api.pages(f"pulls/{n}/files")
    if not files or len(files) >= 3000:
        return {"*"}
    return {
        f[k]
        for f in files
        for k in ("filename", "previous_filename")
        if k in f and f[k] != "CHANGELOG.md"
    }


def conflicts_now(api, n, scope):
    for pr in api.pages("pulls?state=open"):
        if pr["number"] == n:
            continue
        if n in linked(pr) or overlaps(scope, changed_paths(api, pr["number"])):
            return True
    return False


def run_scan(api, live, run, slots=4):
    if not 1 <= slots <= 4:
        raise ValueError("ungültige Slotzahl")
    issues = {
        i["number"]: i
        for i in api.pages("issues?state=open")
        if "pull_request" not in i
    }
    prs = api.pages("pulls?state=open")
    runs = api.pages("actions/workflows/opencode.yml/runs", "workflow_runs")
    # Issue/PR titles also appear in manual runs. Never infer completion from a title alone.
    working = [r for r in runs if r["status"] != "completed"]
    capacity = max(0, slots - len(working))
    occupied = set()
    reserved = set()
    tasks = {}
    notes = {}
    done = set()
    for n, i in issues.items():
        task, comments = read_task(api, i)
        tasks[n] = task
        notes[n] = comments
        if "in-work" in labels(i):
            try:
                if finished_bot_claim(api, i, comments, prs, runs):
                    task["reason"] = (
                        "Bot-Auftrag beendet, kein PR. Manuelle Klärung, keine globale Sperre oder Wiederholung"
                    )
                    reserved.add(n)
                    continue
            except (KeyError, TypeError, ValueError, subprocess.SubprocessError):
                report(
                    f"#{n} Beleg zur alten Reservierung fehlt. Sperre bleibt bestehen."
                )
            if "*" in task["paths"]:
                report(
                    f"#{n} reserviert alle Dateien. Umfang per Dateien: pfad/a, pfad/b präzisieren oder nach Prüfung in-work entfernen."
                )
            occupied.update(task["paths"])
            reserved.add(n)
            if not active(runs_for(n, runs)):
                capacity = max(0, capacity - 1)
        if not available(n, "", runs, comments, False):
            if len(lease_entries(comments)) >= 3:
                report(f"#{n} Versuchslimit erreicht, manuelle Klärung nötig")
            reserved.add(n)
        entries = lease_entries(comments)
        if (
            entries
            and seconds(entries[-1][3]) < 3600
            and not any(r["created_at"] >= entries[-1][3] for r in runs_for(n, runs))
        ):
            occupied.update(task["paths"])
            capacity = max(0, capacity - 1)
    pr_paths = {}
    for pr in prs:
        reserved.update(linked(pr))
        pr_paths[pr["number"]] = changed_paths(api, pr["number"])
    for r in working:
        match = re.match(r"OpenCode #(\d+):", r["display_title"])
        if not match:
            capacity = 0
            continue
        n = int(match[1])
        occupied.update(pr_paths.get(n, tasks.get(n, {"paths": {"*"}})["paths"]))
    busy = set(occupied)
    for scope in pr_paths.values():
        occupied.update(scope)
    for d in (
        set().union(*(t["deps"] for t in tasks.values() if not t["reason"]))
        - issues.keys()
    ):
        try:
            if complete(api, d):
                done.add(d)
        except subprocess.CalledProcessError:
            report(f"Blocker #{d} fehlt oder ist nicht lesbar")
    for pr in prs:
        if not eligible(pr):
            continue
        try:
            scope = pr_paths[pr["number"]]
            restricted = "*" in scope or any(
                p.split("/")[0] in (".github", ".claude") for p in scope
            )
            restricted |= any(
                other != pr["number"] and overlaps(scope, paths)
                for other, paths in pr_paths.items()
            )
            free = 0 if overlaps(scope, busy) or restricted else capacity
            used = process_pr(api, pr, runs, live, free, run)
            capacity -= used
            if used:
                busy.update(scope)
        except (ValueError, KeyError, TypeError, subprocess.SubprocessError):
            report(f"PR #{pr['number']} unvollständig, keine Freigabe")
            capacity = 0
    selected, reasons = plan(tasks, done, reserved, occupied, capacity)
    for n, why in reasons.items():
        report(
            f"#{n} · Rang {tasks[n]['rank']} · Prioritätswert {tasks[n]['priority']} · {why}"
        )
    if live:
        main = api.call("commits/main")["sha"]
        for n in selected:
            current = api.call(f"issues/{n}")
            task, comments = read_task(api, current)
            if (
                task != tasks[n]
                or comments != notes[n]
                or current["updated_at"] != issues[n]["updated_at"]
            ):
                continue
            if not all(complete(api, d) for d in task["deps"]):
                continue
            if conflicts_now(api, n, task["paths"]):
                report(f"#{n} neuer PR oder Dateikonflikt vor Start")
                continue
            assign(api, n, "issue", main, run)
    return selected, reasons


def advance_issue_base(api, n, scope, start, current):
    """Move the clean publisher checkout only across unrelated changes on main."""
    if not scope or "*" in scope or not SHA.fullmatch(current):
        return False
    if os.environ.get("GITHUB_SHA") != start:
        return False
    patch = Path(os.environ["RUNNER_TEMP"]) / "aus" / "aenderung.patch"
    if not patch.is_file() or patch.is_symlink():
        return False

    def git(*args, env=None):
        return subprocess.check_output(
            ["git", "-c", "core.hooksPath=/dev/null", *args], env=env, timeout=30
        )

    def paths(*refs, env=None):
        data = git("diff", "--name-only", "--no-renames", "-z", *refs, env=env)
        return set(data.decode().split("\0")) - {""}

    if git("rev-parse", "HEAD").strip().decode() != start or git(
        "status", "--porcelain"
    ):
        return False
    # A full checkout can still predate the API snapshot. Never switch to a moving ref.
    try:
        git("cat-file", "-e", current)
    except subprocess.CalledProcessError:
        git(
            "fetch",
            "--quiet",
            "--no-tags",
            "--no-recurse-submodules",
            "origin",
            "refs/heads/main",
        )
        if git("rev-parse", "FETCH_HEAD").strip().decode() != current:
            return False
    git("merge-base", "--is-ancestor", start, current)
    changed = paths(start, current)
    if overlaps(changed, scope | {".github", ".claude"}) or any(
        PurePosixPath(p).name
        in {"AGENTS.md", "AGENTS_SECURITY.md", ".gitattributes", ".gitmodules"}
        for p in changed
    ):
        return False
    # Inspect both sides of renames and the actual patch, even outside declared paths.
    # Nothing from the artifact is checked out. The worker still applies its path filters.
    with TemporaryDirectory() as directory:
        env = {**os.environ, "GIT_INDEX_FILE": str(Path(directory) / "index")}
        git("read-tree", start, env=env)
        git("apply", "--cached", str(patch), env=env)
        touched = paths("--cached", start, env=env)
    if not touched or overlaps(touched, changed | {".github", ".claude"}):
        return False
    if conflicts_now(api, n, touched) or api.call("commits/main")["sha"] != current:
        return False
    git("switch", "--quiet", "--detach", current)
    return True


def validate(api, n, kind, lease, sha, attempt, publishing=False):
    if (
        attempt != "1"
        or not lease.isdigit()
        or kind not in ("issue", "conflict", "checks", "feedback")
    ):
        return False
    if kind == "issue":
        issue = api.call(f"issues/{n}")
        task, comments = read_task(api, issue)
        if task["reason"] or not all(complete(api, d) for d in task["deps"]):
            return False
        if conflicts_now(api, n, task["paths"]):
            return False
    else:
        pr, reasons, fix, comments = snapshot(api, n)
        scope = changed_paths(api, n)
        if (
            "*" in scope
            or any(x.split("/")[0] in (".github", ".claude") for x in scope)
            or conflicts_now(api, n, scope)
        ):
            return False
        if (
            pr["head"]["sha"] != sha
            or not reasons
            or fix != kind
            or not pr_safe(api, pr)
        ):
            return False
    leases = lease_entries(comments)
    if not (
        leases
        and leases[-1][:3] == (lease, kind, sha)
        and 0 <= seconds(leases[-1][3]) < (3600 if publishing else 1800)
    ):
        return False
    if kind == "issue":
        current = api.call("commits/main")["sha"]
        if current != sha:
            return publishing and advance_issue_base(
                api, n, task["paths"], sha, current
            )
    return True


def context(api, n, sha):
    """Supply trusted diagnostics as data. External messages can block but cannot instruct."""
    evidence = []

    def add(source, text):
        clean = re.sub(r"<!--.*?(?:-->|\Z)", "", text or "", flags=re.DOTALL)
        if clean.strip():
            evidence.append([source, clean[:2500]])

    for c in api.pages(f"commits/{sha}/check-runs?filter=latest", "check_runs"):
        if graphify(c, sha) == "bug":
            add("Graphify", c["output"]["summary"])
    ids = {
        t["comments"]["nodes"][0]["databaseId"]
        for t in api.threads(n)
        if t["isResolved"] is False
    }
    for c in api.pages(f"pulls/{n}/comments"):
        if (c["id"] in ids or c.get("in_reply_to_id") in ids) and login(c) in OWNERS | {
            "graphify-labs[bot]"
        }:
            add("Thread", c["body"])
    for r in api.pages(f"pulls/{n}/reviews"):
        if login(r) in OWNERS and r["state"] in ("COMMENTED", "CHANGES_REQUESTED"):
            add("Review", r["body"])
    print(json.dumps(evidence, ensure_ascii=False))


def main():
    if (
        os.environ["GITHUB_REPOSITORY"] != REPO
        or os.environ["GITHUB_REF"] != "refs/heads/main"
    ):
        raise ValueError("main erforderlich")
    api = GitHub()
    if sys.argv[1] == "scan":
        run_scan(
            api,
            os.environ["MODE"] == "live",
            os.environ["GITHUB_RUN_ID"],
            int(os.getenv("SLOTS") or "4"),
        )
    elif sys.argv[1] == "guard":
        if not validate(
            api,
            int(os.environ["NR"]),
            os.getenv("KIND") or "issue",
            os.environ["LEASE"],
            os.getenv("EXPECTED") or os.environ["GITHUB_SHA"],
            os.environ["GITHUB_RUN_ATTEMPT"],
            os.getenv("PHASE") == "publish",
        ):
            raise ValueError("Auftrag abgelaufen oder gesperrt")
    elif sys.argv[1] == "feedback":
        context(api, int(os.environ["NR"]), os.environ["EXPECTED"])
    else:
        raise ValueError("unbekannter Modus")


if __name__ == "__main__":
    main()
