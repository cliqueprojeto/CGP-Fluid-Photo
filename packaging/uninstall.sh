#!/usr/bin/env bash
# Remove o GCP-Fluid Photo. As preferências e chaves (em ~/.config/GCP-Fluid-Photo) ficam,
# a não ser que se passe --purge.
set -euo pipefail
APP_ID=gcp-fluid-photo
DATA="${XDG_DATA_HOME:-$HOME/.local/share}"
rm -rf "$DATA/$APP_ID"
rm -f "$HOME/.local/bin/$APP_ID" "$DATA/applications/$APP_ID.desktop"
rm -f "$DATA/icons/hicolor/scalable/apps/$APP_ID.svg"
for s in 16 24 32 48 64 128 256 512; do rm -f "$DATA/icons/hicolor/${s}x${s}/apps/$APP_ID.png"; done
if [[ "${1:-}" == "--purge" ]]; then rm -rf "${XDG_CONFIG_HOME:-$HOME/.config}/GCP-Fluid-Photo"; fi
command -v update-desktop-database >/dev/null && update-desktop-database "$DATA/applications" >/dev/null 2>&1 || true
command -v gtk-update-icon-cache >/dev/null && gtk-update-icon-cache -q -t -f "$DATA/icons/hicolor" >/dev/null 2>&1 || true
echo "GCP-Fluid Photo removido."
