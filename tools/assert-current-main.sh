#!/usr/bin/env bash
# Fail closed on a stale candidate, unknown head, or transport failure.
set -euo pipefail
expected="${1:-}"
if [[ ! "$expected" =~ ^[a-f0-9]{40}$ ]]; then
  echo "Invalid candidate revision" >&2; exit 1
fi
remote="$(git ls-remote --exit-code origin refs/heads/main)"
if [[ "$remote" != "$expected"$'\trefs/heads/main' ]]; then
  echo "Publication refused: candidate is not the current main revision" >&2; exit 1
fi
echo "Current main revision verified for publication: $expected"
