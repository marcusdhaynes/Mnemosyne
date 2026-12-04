#!/usr/bin/env bash
set -euo pipefail
[[ ${GITHUB_ACTIONS:-} == true && ${RUNNER_OS:-} == Linux ]] || { echo 'Expected disposable Linux Actions runner' >&2; exit 2; }
case ${1:-} in
  build) packages=(clang cmake ninja-build pkg-config libgtk-3-dev liblzma-dev libsqlite3-dev) ;;
  smoke) packages=(xvfb xauth openbox xdotool scrot gdb gsettings-desktop-schemas) ;;
  *) echo 'Expected build or smoke phase' >&2; exit 2 ;;
esac
options=(-o Acquire::Retries=3 -o Acquire::http::Timeout=30 -o Acquire::https::Timeout=30 -o DPkg::Lock::Timeout=60)
# A partial index refresh must never be mistaken for successful provisioning.
sudo apt-get "${options[@]}" -o APT::Update::Error-Mode=any update
sudo apt-get "${options[@]}" install -y "${packages[@]}"
