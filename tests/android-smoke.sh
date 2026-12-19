#!/usr/bin/env bash
# Executar em runner Ubuntu descartável, com Android SDK, Java 21 e KVM.
set -euo pipefail
export PATH="$ANDROID_HOME/cmdline-tools/latest/bin:$ANDROID_HOME/platform-tools:$ANDROID_HOME/emulator:$PATH"
work=$(mktemp -d)
phase=SDK
trap 'echo "::error::Android - falha em $phase (linha $LINENO)"' ERR
image='system-images;android-35;google_apis;x86_64'
sdkmanager "platforms;android-36" "build-tools;36.0.0" emulator platform-tools "$image" >/dev/null
phase=emulador
export ANDROID_USER_HOME="$work/android-user"
export ANDROID_AVD_HOME="$ANDROID_USER_HOME/avd"
export ANDROID_EMULATOR_HOME="$ANDROID_USER_HOME"
mkdir -p "$ANDROID_AVD_HOME"
if [[ ! -w /dev/kvm ]]; then sudo chgrp "$(id -gn)" /dev/kvm; sudo chmod g+rw /dev/kvm; fi
avdmanager create avd --name fluid --package "$image" --device pixel_5 --path "$ANDROID_AVD_HOME/fluid.avd" <<< no
if [[ -f "$ANDROID_AVD_HOME/fluid.avd/config.ini" && ! -f "$ANDROID_AVD_HOME/fluid.ini" ]]; then
  printf 'avd.ini.encoding=UTF-8\npath=%s/fluid.avd\ntarget=android-35\n' "$ANDROID_AVD_HOME" > "$ANDROID_AVD_HOME/fluid.ini"
fi
emulator -list-avds | grep -Fx fluid
adb start-server
emulator -avd fluid -no-window -no-audio -no-boot-anim -no-snapshot -gpu software -no-metrics -cores 2 -memory 2048 -camera-back none -camera-front none >"$work/emulator.log" 2>&1 &
pid=$!
trap 'kill "$pid" 2>/dev/null || true' EXIT

# Só a cópia descartável de depuração inclui o roteiro e expõe os controles de teste.
phase=debug
git archive HEAD | tar -x -C "$work"
pkg=br.com.gestaoculturalpro.gcpfluidphoto.debug
sed -i 's/if (info.screenshot) window.__prisma/window.__prisma/' "$work/src/js/app.js"
sed -i '/<\/body>/i <script type="module" src="smoke.js"></script>' "$work/src/index.html"
sed "s|__VIDEO__|/data/data/$pkg/files/red.mp4|;s/^})();$/})().then(() => console.warn('FLUID_OK')).catch(e => console.error('FLUID_FAIL ' + e.message));/" tests/gallery-smoke.js > "$work/src/smoke.js"
bash "$work/android/build-apk.sh" debug "$work/dist"
phase=inicializacao
for i in {1..80}; do
  if ! kill -0 "$pid" 2>/dev/null; then break; fi
  if adb shell getprop sys.boot_completed 2>/dev/null | grep -q 1; then break; fi
  sleep 3
done
if ! adb shell getprop sys.boot_completed 2>/dev/null | grep -q 1; then
  echo "::error::Emulador $(tail -c 1600 "$work/emulator.log" | tr '\n' ' ')"
  exit 1
fi
adb shell input keyevent 82
phase=instalacao
adb install -g "$work/dist/GCP-Fluid-Photo-Android-debug.apk"
adb shell "run-as $pkg mkdir -p files"
adb shell -T "run-as $pkg sh -c 'cat > files/red.mp4'" < tests/fixtures/red.mp4
test "$(adb shell run-as "$pkg" stat -c %s files/red.mp4 | tr -d '\r')" = "$(stat -c %s tests/fixtures/red.mp4)"
# Aguarde o WebView e o gerenciador de pacotes após o primeiro boot.
adb shell am wait-for-broadcast-idle
adb logcat -c
adb shell am start -W -n "$pkg/br.com.gestaoculturalpro.gcpfluidphoto.MainActivity"
phase=editores
played=false
for i in {1..90}; do
  logs=$(adb logcat -d -s GCPFluid:V)
  if [[ "$logs" == *FLUID_FAIL* ]]; then break; fi
  if [[ "$logs" == *FLUID_OK* ]]; then echo "Editores verificados no WebView"; exit 0; fi
  if [[ "$logs" == *FLUID_PLAY* && "$played" == false ]]; then
    size=$(adb shell wm size | tail -1 | awk '{print $NF}' | tr -d '\r')
    sleep 1
    adb shell input tap "$(( ${size%x*} / 2 ))" "$(( ${size#*x} / 2 ))"
    played=true
  fi
  sleep 1
done
echo "::error::WebView $(echo "$logs" | tail -c 2000 | tr '\n' ' ')"
exit 1
