#!/usr/bin/env bash
# Wöchentlicher Backlog-Status-Bericht (#875): liest offene Issues und Kommentare und
# kommentiert die Übersicht in das dauerhaft offene Issue REPORT_ISSUE.
# Braucht GH_TOKEN, GH_REPO und REPORT_ISSUE. Schreibt nur einen Kommentar in dieses Issue.
set -euo pipefail

report_issue="${REPORT_ISSUE:?REPORT_ISSUE fehlt}"
[[ "$report_issue" =~ ^[0-9]+$ ]] || {
  echo "REPORT_ISSUE muss eine Issue-Nummer sein: $report_issue" >&2
  exit 1
}

issues_file="$(mktemp)"
comments_file="$(mktemp)"
open_issues_file="$(mktemp)"
open_comments_file="$(mktemp)"
report_file="$(mktemp)"
trap 'rm -f "$issues_file" "$comments_file" "$open_issues_file" "$open_comments_file" "$report_file"' EXIT

# Scheitert eine Abfrage, bricht der Lauf ab; im Issue bleibt der letzte Bericht stehen.
gh api --paginate "repos/${GH_REPO:?GH_REPO fehlt}/issues?state=open&per_page=100" > "$issues_file"
gh api --paginate "repos/${GH_REPO:?GH_REPO fehlt}/issues/comments?per_page=100" > "$comments_file"

jq -s --argjson report "$report_issue" '
  (add // [])
  | map(select(.pull_request == null and .state == "open" and .number != $report))
  | map({
      number,
      title: (.title // ""),
      labels: [.labels[]? | .name],
      body: (.body // "")
    })
' "$issues_file" > "$open_issues_file"

jq -s '
  (add // [])
  | map({
      number: (.issue_url | capture("/issues/(?<n>[0-9]+)$").n | tonumber),
      body: (.body // "")
    })
' "$comments_file" > "$open_comments_file"

TODAY="$(date -u +%Y-%m-%d)" jq -nr \
  --slurpfile issues "$open_issues_file" \
  --slurpfile comments "$open_comments_file" '
  def has($name): (.labels | index($name)) != null;
  def backlog_numbers:
    [.labels[] | select(test("^Backlog [0-9]+$")) | capture("^Backlog (?<n>[0-9]+)$").n | tonumber];
  def stage:
    if has("Jetzt dran") then "Jetzt dran"
    elif (backlog_numbers | length) > 0 then "Backlog \(backlog_numbers | min)"
    else "ohne Stufe"
    end;
  def stage_key:
    if . == "Jetzt dran" then [0]
    elif . == "ohne Stufe" then [2]
    else [1, (capture("^Backlog (?<n>[0-9]+)$").n | tonumber)]
    end;
  def prio:
    ([.labels[] | select(startswith("prio:"))] | sort | first) // "ohne Priorität";
  def prio_key:
    if . == "ohne Priorität" then [1, 0, ""]
    else [0, (if test("^prio:p[0-9]+$") then (capture("p(?<n>[0-9]+)$").n | tonumber) else 999 end), .]
    end;
  def owner:
    ([.labels[] | select(startswith("owner:"))] | sort | first) // "ohne Owner";
  def owner_key:
    if . == "ohne Owner" then [1, ""] else [0, .] end;
  def dep_numbers($text):
    [ $text | split("\n")[]
      | select(test("Wartet auf:"; "i"))
      | match("#[0-9]+"; "g").string | ltrimstr("#") | tonumber
    ];

  $issues[0] as $issues
  | $comments[0] as $comments
  | ($issues | map(.number)) as $open_nrs
  | ([$issues[] | prio] | unique | sort_by(prio_key)) as $prios
  | ([$issues[] | stage] | unique | sort_by(stage_key)) as $stages
  | (
      [
        "## Backlog-Status – \(env.TODAY)",
        "",
        "### Nach Stufe und Priorität",
        ""
      ]
      + (
          if ($issues | length) == 0 then
            ["Keine offenen Issues.", ""]
          else
            [
              "| Stufe | " + ($prios | map("\(.) |") | join(" ")) + " Gesamt |",
              "| --- | " + ($prios | map("---: |") | join(" ")) + " ---: |"
            ]
            + [
                $stages[] as $stage
                | "| \($stage) | "
                  + ($prios
                     | map(. as $p
                           | ([$issues[] | select(stage == $stage and prio == $p)] | length | tostring) + " |")
                     | join(" "))
                  + " \([ $issues[] | select(stage == $stage) ] | length) |"
              ]
            + [""]
          end
        )
      + [
          "### Blockierte Issues",
          ""
        ]
      + (
          [ $issues[]
            | . as $issue
            | ([$issue.body, ($comments[] | select(.number == $issue.number) | .body)] | join("\n")) as $text
            | ([dep_numbers($text)[]
                | select(. != $issue.number)
                | select(. as $d | $open_nrs | index($d))
               ]) as $blockers
            | select(($blockers | length) > 0)
            | {number: $issue.number, title: $issue.title, blockers: ($blockers | unique | sort)}
          ]
          | sort_by(.number)
          | if length == 0 then
              ["Keine.", ""]
            else
              [.[] | "- #\(.number) \(.title) – wartet auf " + (.blockers | map("#\(.)") | join(", "))] + [""]
            end
        )
      + [
          "### Verteilung nach Owner",
          "",
          "| Owner | Offen |",
          "| --- | ---: |"
        ]
      + ([$issues[] | owner] | unique | sort_by(owner_key)
         | [.[] as $owner
            | "| \($owner) | \([ $issues[] | select(owner == $owner) ] | length) |"])
    )
  | join("\n")
' > "$report_file"

gh issue comment "$report_issue" --repo "$GH_REPO" --body-file "$report_file" > /dev/null
echo "Backlog-Bericht an Issue #$report_issue gepostet."
