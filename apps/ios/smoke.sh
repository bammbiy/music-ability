#!/bin/bash
# Starts the simulator build and waits for the page's own check (host.js).
set -u
cd "$(dirname "$0")"
device=$(xcrun simctl list devices available | grep -oE 'iPhone[^(]*\([0-9A-F-]{36}\)' | tail -1 | grep -oE '[0-9A-F-]{36}')
xcrun simctl boot "$device"
xcrun simctl bootstatus "$device" -b > /dev/null
xcrun simctl install "$device" build/Debug-iphonesimulator/MusicAbility.app
xcrun simctl launch --console-pty "$device" io.github.bammbiy.musicability --smoke > smoke.log 2>&1 &
for _ in $(seq 60); do
  grep -q "MusicAbility: smoke" smoke.log && break
  sleep 2
done
line=$(grep "MusicAbility:" smoke.log | head -3 | tr '\r\n' '  ')
xcrun simctl shutdown "$device"
if grep -q "smoke ok" smoke.log; then echo "::notice::iOS $line"; else echo "::error::iOS ${line:-no message from the page: $(tail -3 smoke.log | tr '\n' ' ')}"; exit 1; fi
