#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
# Flutter project scaffolding may replace the app lock with template dependencies.
# Preserve the reviewed input and restore it before the locked resolution.
test -s pubspec.lock
lock_snapshot=$(mktemp)
trap 'rm -f "$lock_snapshot"' EXIT
cp pubspec.lock "$lock_snapshot"
flutter create --platforms=android,ios,windows,macos,linux --org app.iris --project-name iris --no-pub .
if [ -f test/widget_test.dart ] && grep -q "MyApp" test/widget_test.dart; then rm test/widget_test.dart; fi
python3 tool/configure.py
cp "$lock_snapshot" pubspec.lock
flutter pub get --enforce-lockfile
python3 tool/configure.py
# Compare normalized bytes to tolerate Git checkout line endings only.
python3 - "$lock_snapshot" <<'PY'
from pathlib import Path
import sys
normalize = lambda p: Path(p).read_bytes().replace(b"\r\n", b"\n")
if normalize("pubspec.lock") != normalize(sys.argv[1]):
    raise SystemExit("Native lockfile changed during bootstrap")
PY
