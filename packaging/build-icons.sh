#!/usr/bin/env bash
# Gera os ícones de todas as plataformas a partir de src/assets/icon.svg.
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"
mkdir -p build/icons
rsvg-convert -w 1024 -h 1024 src/assets/icon.svg -o build/icon.png
for s in 16 24 32 48 64 128 256 512 1024; do
  rsvg-convert -w "$s" -h "$s" src/assets/icon.svg -o "build/icons/${s}x${s}.png"
done
magick build/icons/16x16.png build/icons/24x24.png build/icons/32x32.png build/icons/48x48.png build/icons/64x64.png build/icons/128x128.png build/icons/256x256.png build/icon.ico
rsvg-convert -w 512 -h 512 src/assets/icon.svg -o src/assets/icon.png
echo "ícones prontos em build/"
