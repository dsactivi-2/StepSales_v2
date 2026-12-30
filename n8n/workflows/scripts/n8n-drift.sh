#!/usr/bin/env bash
# Täglicher n8n-Abgleich (#1030, #1031): vergleicht die Versionen aus n8n/workflows/README.md
# mit n8n und hält höchstens ein offenes Drift-Issue aktuell.
# Liest in n8n nur GET /api/v1/workflows (Schlüssel mit workflow:list genügt).
# Braucht N8N_API_KEY, N8N_BASE_URL, GH_TOKEN, GH_REPO; optional LAUF.
set -euo pipefail

script_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
readme="n8n/workflows/README.md"
while [ $# -gt 0 ]; do
  case "$1" in
    --readme)
      readme="${2:?--readme braucht einen Pfad}"
      shift 2
      ;;
    *)
      echo "unbekanntes Argument: $1" >&2
      exit 2
      ;;
  esac
done

: "${N8N_BASE_URL:?N8N_BASE_URL fehlt}"
: "${N8N_API_KEY:?N8N_API_KEY fehlt}"

report="$(mktemp)"
issues_file="$(mktemp)"
body="$(mktemp)"
trap 'rm -f "$report" "$issues_file" "$body"' EXIT

set +e
node "$script_dir/version_check.mjs" --readme "$readme" > "$report"
status=$?
set -e

cat "$report"

if [ "$status" -eq 2 ]; then
  echo "Drift-Prüfung fehlgeschlagen (Exit 2); nichts verglichen oder n8n nicht lesbar." >&2
  exit 2
fi
if [ "$status" -ne 0 ] && [ "$status" -ne 1 ]; then
  echo "Drift-Prüfung fehlgeschlagen (Exit $status)." >&2
  exit "$status"
fi
if [ "$status" -eq 0 ]; then
  echo "Kein Versions-Drift."
  exit 0
fi

: "${GH_TOKEN:?GH_TOKEN fehlt}"
: "${GH_REPO:?GH_REPO fehlt}"

gh api --paginate "repos/$GH_REPO/issues?state=open&per_page=100" > "$issues_file"
numbers="$(jq -rs '[.[][] | select(.pull_request == null and (.title | startswith("chore: n8n-Quelltext-Drift")) and .user.login == "github-actions[bot]") | .number] | unique | sort | .[]' "$issues_file")"

{
  cat "$report"
  echo ""
  echo "---"
  if [ -n "${LAUF:-}" ]; then
    echo "[Lauf ansehen]($LAUF)"
  fi
} > "$body"

title="chore: n8n-Quelltext-Drift erkannt"
nr=""
for n in $numbers; do
  if [ -z "$nr" ]; then
    nr="$n"
  else
    gh issue close "$n" --repo "$GH_REPO" --reason "not planned" > /dev/null
    echo "Doppeltes Drift-Issue #$n geschlossen."
  fi
done

if [ -n "$nr" ]; then
  gh issue edit "$nr" --repo "$GH_REPO" --title "$title" --body-file "$body" > /dev/null
  echo "Drift-Issue #$nr aktualisiert."
else
  url="$(gh issue create --repo "$GH_REPO" --title "$title" --body-file "$body" --label "type:chore,area:n8n,prio:p2")"
  echo "Drift-Issue angelegt: $url"
fi
