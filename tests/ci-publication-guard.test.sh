#!/usr/bin/env bash
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
cat > "$tmp/git" <<'MOCK'
#!/usr/bin/env bash
set -eu
[[ "$*" == 'ls-remote --exit-code origin refs/heads/main' ]]
if [[ "${MOCK_MODE:-}" == error ]]; then exit 128; fi
printf '%s\trefs/heads/main\n' "${MOCK_HEAD:-}"
MOCK
chmod +x "$tmp/git"
export PATH="$tmp:$PATH"
expected=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
export MOCK_HEAD="$expected"
bash "$root/tools/assert-current-main.sh" "$expected"
reject() {
  if bash "$root/tools/assert-current-main.sh" "$1"; then
    echo "Guard incorrectly accepted candidate" >&2; exit 1
  fi
}
export MOCK_HEAD=bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb
reject "$expected"
export MOCK_HEAD=''
reject "$expected"
export MOCK_MODE=error
reject "$expected"
unset MOCK_MODE
export MOCK_HEAD="$expected"
reject "invalid"
echo "PASS: current main, stale main, missing head, transport failure and malformed SHA"
