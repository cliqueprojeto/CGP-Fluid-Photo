#!/usr/bin/env bash
# Gera os instaladores para Omarchy/Arch em dist/:
#   Instalar-GCP-Prisma          executável de dois cliques (abre direto pelo Files)
#   GCP-Prisma-<versão>.run      o mesmo pacote como script, para o terminal
#   gcp-prisma-<versão>.tar.gz   pacote simples (descompacte e rode install.sh)
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"
VERSION="$(sed -n 's/.*"version": *"\([^"]*\)".*/\1/p' package.json | head -1)"
OUT="$ROOT/dist"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
PKG="$WORK/gcp-prisma"
mkdir -p "$PKG/app" "$PKG/icons" "$OUT"

echo "▸ Montando o pacote $VERSION"
cp main.js preload.js package.json "$PKG/app/"
[[ -f LICENSE ]] && cp LICENSE "$PKG/app/"
cp -r src "$PKG/app/src"
cp -r native "$PKG/app/native"
cp packaging/install.sh packaging/uninstall.sh packaging/gcp-prisma.desktop "$PKG/"
chmod +x "$PKG/install.sh" "$PKG/uninstall.sh"
cp src/assets/icon.svg "$PKG/icons/gcp-prisma.svg"
for s in 16 24 32 48 64 128 256 512; do
  rsvg-convert -w "$s" -h "$s" src/assets/icon.svg -o "$PKG/icons/$s.png"
done

tar -C "$WORK" -czf "$WORK/payload.tar.gz" gcp-prisma
cp "$WORK/payload.tar.gz" "$OUT/gcp-prisma-$VERSION.tar.gz"

echo "▸ Compilando o instalador de dois cliques"
gcc -O2 -s -Wall -Wextra -o "$WORK/stub" packaging/stub.c
STUB_SIZE=$(stat -c %s "$WORK/stub")
{
  cat "$WORK/stub"
  cat "$WORK/payload.tar.gz"
  # Rodapé: onde o pacote começa (64 bits, little-endian) e a assinatura.
  python3 -c "import struct,sys; sys.stdout.buffer.write(struct.pack('<Q', $STUB_SIZE) + b'GCPPRSM1')"
} > "$OUT/Instalar-GCP-Prisma"
chmod +x "$OUT/Instalar-GCP-Prisma"

echo "▸ Gerando o .run"
{
  cat <<'HEAD'
#!/usr/bin/env bash
# Instalador do GCP-Prisma. Rode: bash GCP-Prisma-*.run
set -e
D="$(mktemp -d)"; trap 'rm -rf "$D"' EXIT
sed '1,/^__PAYLOAD__$/d' "$0" | tar -xz -C "$D"
bash "$D/gcp-prisma/install.sh" "$@"
exit $?
__PAYLOAD__
HEAD
  cat "$WORK/payload.tar.gz"
} > "$OUT/GCP-Prisma-$VERSION.run"
chmod +x "$OUT/GCP-Prisma-$VERSION.run"

(cd "$OUT" && sha256sum "Instalar-GCP-Prisma" "GCP-Prisma-$VERSION.run" "gcp-prisma-$VERSION.tar.gz" > SHA256SUMS)
ls -lh "$OUT"
