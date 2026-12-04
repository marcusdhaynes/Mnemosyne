#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
flutter create --platforms=android,ios,windows,macos,linux --org app.iris --project-name iris --no-pub .
if [ -f test/widget_test.dart ] && grep -q "MyApp" test/widget_test.dart; then rm test/widget_test.dart; fi
python3 tool/configure.py
flutter pub get --enforce-lockfile
python3 tool/configure.py
