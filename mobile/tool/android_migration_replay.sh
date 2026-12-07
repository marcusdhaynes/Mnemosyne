#!/usr/bin/env bash
set -euo pipefail
pkg=app.somniel.mnemosyne.migrationtest
component="$pkg/app.iris.iris.MainActivity"
version() { adb shell dumpsys package "$pkg" | sed -n 's/.*versionCode=\([0-9]*\).*/\1/p' | head -1; }
stamp() { adb shell dumpsys package "$pkg" | grep -m1 firstInstallTime; }
top() { adb shell dumpsys activity activities | grep -m1 topResumedActivity || true; }
diagnostics() {
  adb shell dumpsys jobscheduler "$pkg" || true
  adb logcat -d -s MnemosyneReplay:I '*:S' || true
}
python -m http.server 8765 --bind 127.0.0.1 --directory replay-apks >replay-apks/http.log 2>&1 &
server=$!
trap 'diagnostics; kill "$server" 2>/dev/null || true; adb reverse --remove tcp:8765 || true' EXIT
adb reverse tcp:8765 tcp:8765
adb install replay-apks/source.apk
test "$(version)" = 31
first=$(stamp)
test -n "$first"
# Set the same per-source approval an owner normally configures, only on the disposable emulator.
adb shell appops set --uid "$pkg" REQUEST_INSTALL_PACKAGES allow
adb logcat -c
adb shell am start -W -n "$component"
adb shell input keyevent KEYCODE_HOME
for ((i=0; i<20; i++)); do
  [[ "$(top)" == *launcher* ]] && break
  sleep 1
done
[[ "$(top)" == *launcher* ]]
test "$(version)" = 31
# No taps, shell install, force-run or package mutations from this point until proof.
for ((i=0; i<40; i++)); do
  focus=$(top)
  current=$(version)
  printf 'poll=%s version=%s foreground=%s\n' "$i" "$current" "$focus"
  [[ "$focus" == *launcher* ]]
  if [[ "$current" == 32 ]]; then
    test "$(stamp)" = "$first"
    adb logcat -d -s MnemosyneReplay:I '*:S' | grep -F 'committing signed fixture on background job'
    adb logcat -d -s MnemosyneReplay:I '*:S' | grep -F 'installer-status=0'
    # Foreground the upgraded app only after proving no-touch install to inspect private data.
    adb shell am start -W -n "$component"
    adb logcat -d -s MnemosyneReplay:I '*:S' | grep -F 'target-private-marker=true'
    echo 'PASS: same-signer Mnemosyne fixture updated in the background; private marker and firstInstallTime survived.'
    exit 0
  fi
  test "$current" = 31
  sleep 10
done
echo 'No verified automatic background update within test interval.'
exit 1
