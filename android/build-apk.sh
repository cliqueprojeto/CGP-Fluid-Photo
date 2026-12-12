#!/usr/bin/env bash
# Gera o APK do GCP-Fluid Photo sem Gradle: aapt2 (recursos), javac + d8 (código),
# zipalign e apksigner (assinatura v2/v3). O editor é o mesmo do desktop (src/),
# copiado para assets/www e servido pelo app num endereço local.
#
#   android/build-apk.sh release <pasta de saída>   APK oficial (precisa da chave)
#   android/build-apk.sh debug   <pasta de saída>   APK de teste (chave de teste)
#
# Chave oficial, só pelo ambiente (nunca no repositório):
#   GCP_ANDROID_KEYSTORE        caminho do keystore PKCS12
#   GCP_ANDROID_SIGNING_ALIAS   alias da chave
#   GCP_ANDROID_STORE_PASSWORD  senha do keystore
#   GCP_ANDROID_KEY_PASSWORD    senha da chave
set -euo pipefail

if [[ $# -ne 2 ]]; then
  echo "Uso: $0 <debug|release> <pasta de saída>" >&2
  exit 2
fi

root=$(cd "$(dirname "$0")/.." && pwd)
app="$root/android/app/src/main"
mode=$1
mkdir -p "$2"
output=$(realpath "$2")
sdk="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-$HOME/Android/Sdk}}"
tools="$sdk/build-tools/36.0.0"
platform="$sdk/platforms/android-36/android.jar"
if [[ ! -x "$tools/aapt2" || ! -f "$platform" ]]; then
  echo "Instale Android SDK Platform 36 e Build Tools 36.0.0 e defina ANDROID_HOME." >&2
  exit 1
fi

version=$(sed -n 's/.*"version": *"\([^"]*\)".*/\1/p' "$root/package.json" | head -1)
IFS=. read -r major minor patch <<<"$version"
code=$((major * 10000 + minor * 100 + patch))

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
mkdir -p "$work/classes" "$work/dex" "$work/apk/assets/www" "$work/apk/assets/licenses"

# Manifesto com a versão do package.json (uma fonte só para desktop e Android).
sed -e "s/android:versionCode=\"[0-9]*\"/android:versionCode=\"$code\"/" \
    -e "s/android:versionName=\"[^\"]*\"/android:versionName=\"$version\"/" \
    "$app/AndroidManifest.xml" > "$work/AndroidManifest.xml"

variant=()
case "$mode" in
  debug)
    variant=(--debug-mode --rename-manifest-package br.com.gestaoculturalpro.gcpfluidphoto.debug)
    sed -i -e 's/android:authorities="br.com.gestaoculturalpro.gcpfluidphoto.share"/android:authorities="br.com.gestaoculturalpro.gcpfluidphoto.debug.share"/' \
      -e 's/android:authorities="br.com.gestaoculturalpro.gcpfluidphoto.stickers"/android:authorities="br.com.gestaoculturalpro.gcpfluidphoto.debug.stickers"/' "$work/AndroidManifest.xml"
    key="$output/.android-debug.keystore"
    if [[ ! -f "$key" ]]; then
      (umask 077; keytool -genkeypair -keystore "$key" -storetype PKCS12 -storepass android -keypass android \
        -alias androiddebugkey -dname 'CN=Android Debug,O=Android,C=US' -keyalg RSA -keysize 2048 -validity 10000 >/dev/null)
    fi
    signing=(--ks "$key" --ks-key-alias androiddebugkey --ks-pass pass:android)
    filename=GCP-Fluid-Photo-Android-debug.apk
    ;;
  release)
    : "${GCP_ANDROID_KEYSTORE:?Informe o caminho para a chave oficial de assinatura.}"
    : "${GCP_ANDROID_SIGNING_ALIAS:?Informe o alias da chave oficial.}"
    : "${GCP_ANDROID_STORE_PASSWORD:?Informe a senha do keystore no ambiente seguro.}"
    : "${GCP_ANDROID_KEY_PASSWORD:?Informe a senha da chave no ambiente seguro.}"
    signing=(--ks "$GCP_ANDROID_KEYSTORE" --ks-key-alias "$GCP_ANDROID_SIGNING_ALIAS"
      --ks-pass env:GCP_ANDROID_STORE_PASSWORD --key-pass env:GCP_ANDROID_KEY_PASSWORD)
    filename=GCP-Fluid-Photo-Android.apk
    ;;
  *) echo "Modo inválido: $mode" >&2; exit 2 ;;
esac

# O editor (HTML, CSS, JavaScript, WebAssembly, fontes e dados das lentes).
cp -R "$root/src/." "$work/apk/assets/www/"
find "$work/apk/assets/www" -name '*.map' -delete
cp "$root/LICENSE" "$root/THIRD_PARTY_NOTICES.md" "$work/apk/assets/licenses/"
cp "$root/licenses/"* "$work/apk/assets/licenses/"

# Código Java (sem bibliotecas de terceiros).
find "$app/java" -name '*.java' > "$work/sources"
javac --release 11 -encoding UTF-8 -classpath "$platform" -d "$work/classes" @"$work/sources"
jar cf "$work/app.jar" -C "$work/classes" .
"$tools/d8" --release --lib "$platform" --min-api 30 --output "$work/dex" "$work/app.jar"
cp "$work"/dex/classes*.dex "$work/apk/"

# Recursos, empacotamento e assinatura.
"$tools/aapt2" compile --dir "$app/res" -o "$work/resources.zip"
"$tools/aapt2" link -I "$platform" --manifest "$work/AndroidManifest.xml" "${variant[@]}" \
  --min-sdk-version 30 --target-sdk-version 36 --version-code "$code" --version-name "$version" \
  -o "$work/unsigned.apk" "$work/resources.zip"
# Recursos já comprimidos (WebAssembly, imagens, fontes) entram sem compressão: abrem mais rápido.
(cd "$work/apk" && zip -q -r -1 "$work/unsigned.apk" . -x '*.wasm' '*.png' '*.jpg' '*.ttf' \
  && zip -q -r -0 "$work/unsigned.apk" . -i '*.wasm' '*.png' '*.jpg' '*.ttf')
"$tools/zipalign" -P 16 -f 4 "$work/unsigned.apk" "$work/aligned.apk"
"$tools/apksigner" sign "${signing[@]}" --v4-signing-enabled false --out "$work/signed.apk" "$work/aligned.apk"
"$tools/apksigner" verify "$work/signed.apk"
mv "$work/signed.apk" "$output/$filename"
printf '%s\n' "$output/$filename"
