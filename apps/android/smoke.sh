#!/bin/bash
# Starts the debug APK in an emulator and waits for the page's own check (host.js).
set -u
cd "$(dirname "$0")"
sdk=$ANDROID_HOME
image="system-images;android-34;google_apis;x86_64"
manager=$(ls -d "$sdk"/cmdline-tools/*/bin | tail -1)
# avdmanager and the emulator disagree on the default folder on some machines.
export ANDROID_AVD_HOME=$PWD/build/avd
mkdir -p "$ANDROID_AVD_HOME"
fail() { echo "::error::Android $1"; exit 1; }

sudo chmod 666 /dev/kvm
yes | "$manager/sdkmanager" --install "$image" emulator platform-tools > /dev/null
echo no | "$manager/avdmanager" create avd --force --name smoke --package "$image" --device pixel_6 > /dev/null || fail "could not create the emulator"
"$sdk/emulator/emulator" -avd smoke -no-window -no-audio -no-snapshot -no-boot-anim -gpu swiftshader_indirect > emulator.log 2>&1 &
emulator=$!
adb="$sdk/platform-tools/adb"
timeout 300 "$adb" wait-for-device shell 'while [ -z "$(getprop sys.boot_completed)" ]; do sleep 2; done' || fail "emulator did not start: $(tail -2 emulator.log | tr '\n' ' ')"

"$adb" install -r app/build/outputs/apk/debug/app-debug.apk || fail "install failed"
"$adb" logcat -c
"$adb" shell am start -n io.github.bammbiy.musicability/.MainActivity --ez smoke true
for _ in $(seq 60); do
  "$adb" logcat -d > logcat.txt
  grep -q "MusicAbility: smoke" logcat.txt && break
  sleep 2
done
kill "$emulator"
line=$(grep -E "MusicAbility:|AndroidRuntime:|chromium:" logcat.txt | cut -c1-300 | head -4 | tr '\n' ' ')
grep -q "smoke ok" logcat.txt || fail "${line:-no message from the page}"
echo "::notice::Android $line"
