#!/usr/bin/env bash
set -euo pipefail
old=app.iris.iris
new=app.somniel.mnemosyne.migrationtest
adb install migration-fixtures/legacy.apk
adb install mobile/build/app/outputs/flutter-apk/app-release.apk
for app in "$old" "$new"; do
  adb shell pm path "$app" | grep -q '^package:'
  adb shell am start -W -n "$app/$old.MainActivity" | tee "migration-fixtures/launch-$app.txt"
  grep -q 'Status: ok' "migration-fixtures/launch-$app.txt"
  adb shell pidof "$app" | grep -q '[0-9]'
done
adb shell dumpsys package "$old" | grep 'versionCode=30 minSdk='
adb shell dumpsys package "$new" | grep 'versionCode=31 minSdk='
echo 'Verified side-by-side legacy and candidate install and launch on dedicated emulator; this is not a catalog transfer or self-update qualification.'
