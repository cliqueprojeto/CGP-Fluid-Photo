#!/usr/bin/env bash
# Gera o instalador por usuário (Linux, sem senha) em dist/:
#   Instalar-GCP-Fluid-Photo          executável de dois cliques (abre direto pelo Files)
#   GCP-Fluid-Photo-<versão>.run      o mesmo pacote como script, para o terminal
#   gcp-fluid-photo-<versão>.tar.gz   pacote simples (descompacte e rode install.sh)
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"
VERSION="$(sed -n 's/.*"version": *"\([^"]*\)".*/\1/p' package.json | head -1)"
OUT="$ROOT/dist"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
PKG="$WORK/gcp-fluid-photo"
mkdir -p "$PKG/app" "$PKG/icons" "$OUT"
rm -f "$OUT"/Instalar-GCP-* "$OUT"/GCP-*.run "$OUT"/gcp-*.tar.gz "$OUT/SHA256SUMS"

echo "▸ Montando o pacote $VERSION"
cp main.js preload.js updater.js media-tools.js p2p.js package.json LICENSE THIRD_PARTY_NOTICES.md CHANGELOG.md "$PKG/app/"
cp -r src "$PKG/app/src"
cp -r licenses "$PKG/app/licenses"
if [ -d vendor/bin ]; then mkdir -p "$PKG/app/vendor" && cp -r vendor/bin "$PKG/app/vendor/bin"; fi
cp packaging/install.sh packaging/uninstall.sh packaging/gcp-fluid-photo.desktop "$PKG/"
chmod +x "$PKG/install.sh" "$PKG/uninstall.sh"
cp src/assets/icon.svg "$PKG/icons/gcp-fluid-photo.svg"
for s in 16 24 32 48 64 128 256 512; do
  rsvg-convert -w "$s" -h "$s" src/assets/icon.svg -o "$PKG/icons/$s.png"
done

tar -C "$WORK" -czf "$WORK/payload.tar.gz" gcp-fluid-photo
cp "$WORK/payload.tar.gz" "$OUT/gcp-fluid-photo-$VERSION.tar.gz"

echo "▸ Compilando o instalador de dois cliques"
gcc -O2 -s -Wall -Wextra -o "$WORK/stub" packaging/stub.c
STUB_SIZE=$(stat -c %s "$WORK/stub")
{
  cat "$WORK/stub"
  cat "$WORK/payload.tar.gz"
  # Rodapé: onde o pacote começa (64 bits, little-endian) e a assinatura.
  python3 -c "import struct,sys; sys.stdout.buffer.write(struct.pack('<Q', $STUB_SIZE) + b'GCPPRSM1')"
} > "$OUT/Instalar-GCP-Fluid-Photo"
chmod +x "$OUT/Instalar-GCP-Fluid-Photo"

echo "▸ Gerando o .run"
{
  cat <<'HEAD'
#!/usr/bin/env bash
# Instalador do GCP-Fluid Photo. Rode: bash GCP-Fluid-Photo-*.run
set -e
D="$(mktemp -d)"; trap 'rm -rf "$D"' EXIT
sed '1,/^__PAYLOAD__$/d' "$0" | tar -xz -C "$D"
bash "$D/gcp-fluid-photo/install.sh" "$@"
exit $?
__PAYLOAD__
HEAD
  cat "$WORK/payload.tar.gz"
} > "$OUT/GCP-Fluid-Photo-$VERSION.run"
chmod +x "$OUT/GCP-Fluid-Photo-$VERSION.run"

(cd "$OUT" && sha256sum "Instalar-GCP-Fluid-Photo" "GCP-Fluid-Photo-$VERSION.run" "gcp-fluid-photo-$VERSION.tar.gz" > SHA256SUMS)
ls -lh "$OUT"
