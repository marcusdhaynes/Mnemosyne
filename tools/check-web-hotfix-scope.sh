#!/usr/bin/env bash
set -euo pipefail
: "${BASELINE:?}" "${BASELINE_RUN:?}" "${GITHUB_SHA:?}" "${GITHUB_REPOSITORY:?}" "${GITHUB_OUTPUT:?}"
echo 'eligible=false' >> "$GITHUB_OUTPUT"
[[ "$BASELINE" =~ ^[0-9a-f]{40}$ && "$GITHUB_SHA" =~ ^[0-9a-f]{40}$ && "$BASELINE_RUN" =~ ^[1-9][0-9]*$ ]]
if git merge-base --is-ancestor "$BASELINE" "$GITHUB_SHA"; then
  :
else
  status=$?
  if [[ "$status" == 1 ]]; then exit 0; fi
  exit "$status"
fi
scope=$(mktemp)
trap 'rm -f "$scope"' EXIT
# Explicitly check git's status before consuming the NUL-delimited inventory.
git diff --no-renames --name-only -z "$BASELINE" "$GITHUB_SHA" > "$scope"
while IFS= read -r -d '' path; do
  case "$path" in
    web/style.css|web/index.html|web/app.js|web/sw.js|tests/browser_scale_test.py|tests/browser_test.py|docs/AUDIT_PROGRESS.md|docs/audit-register.json) ;;
    *) echo "Full qualification required: $path"; exit 0 ;;
  esac
done < "$scope"
git diff --quiet "$BASELINE" "$GITHUB_SHA" -- mobile
run=$(gh api "repos/$GITHUB_REPOSITORY/actions/runs/$BASELINE_RUN")
attempt=$(jq -er --arg sha "$BASELINE" --arg id "$BASELINE_RUN" '
  select((.id|tostring)==$id and .head_sha==$sha and .head_branch=="main" and .status=="completed" and .conclusion=="success")
  | .run_attempt | select(type=="number" and .>=1 and floor==.)' <<< "$run")
jobs=$(gh api "repos/$GITHUB_REPOSITORY/actions/runs/$BASELINE_RUN/attempts/$attempt/jobs?per_page=100")
jq -e --arg sha "$BASELINE" --arg id "$BASELINE_RUN" --arg attempt "$attempt" '
  (.total_count == (.jobs|length)) and
  ((.jobs|map(.id)|unique|length) == .total_count) and
  (all(.jobs[]; .head_sha==$sha and (.run_id|tostring)==$id and (.run_attempt|tostring)==$attempt)) and
  ([.jobs[] | select(.status=="completed" and .conclusion=="success") | .name] as $passed |
    all(["web","qualify-release","native (ubuntu-latest, apk)","native (ubuntu-latest, linux)","native (macos-latest, ios)","native (macos-latest, macos)","native (windows-latest, windows)"][]; . as $required | ($passed|map(select(.==$required))|length)==1))' <<< "$jobs" >/dev/null
echo 'eligible=true' >> "$GITHUB_OUTPUT"
