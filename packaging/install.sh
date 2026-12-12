#!/usr/bin/env bash
# Instala o GCP-Fluid Photo para o usuário atual (sem tocar em arquivos do sistema,
# exceto o pacote "electron", que vem do gerenciador de pacotes da distribuição).
#   ./install.sh            instala ou atualiza
#   ./install.sh --no-launch não abre o app ao terminar
set -euo pipefail

APP_ID=gcp-fluid-photo
SRC="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DATA="${XDG_DATA_HOME:-$HOME/.local/share}"
BIN="$HOME/.local/bin"
DEST="$DATA/$APP_ID/app"
LAUNCH=1
[[ "${1:-}" == "--no-launch" ]] && LAUNCH=0

say() { printf '\033[1;36m▸\033[0m %s\n' "$*"; }
notify() { command -v notify-send >/dev/null && notify-send -a "GCP-Fluid Photo" -i "$DATA/icons/hicolor/scalable/apps/$APP_ID.svg" "GCP-Fluid Photo" "$1" || true; }

find_electron() {
  for c in electron electron44 electron43 electron42 electron41 electron40; do
    command -v "$c" >/dev/null 2>&1 && { command -v "$c"; return 0; }
  done
  return 1
}

# ---------- 1. Electron (motor da interface) ----------
if ! find_electron >/dev/null; then
  say "Instalando o Electron (o motor da interface)…"
  if [[ ! -t 0 ]] && command -v xdg-terminal-exec >/dev/null; then
    # Aberto por duplo clique: a senha de administrador precisa de um terminal.
    # Copia o pacote para um lugar que sobrevive à limpeza da pasta temporária.
    STAGE="${XDG_CACHE_HOME:-$HOME/.cache}/gcp-fluid-photo-install"
    if [[ "$SRC" != "$STAGE" ]]; then rm -rf "$STAGE"; mkdir -p "$STAGE"; cp -r "$SRC/." "$STAGE/"; fi
    xdg-terminal-exec --title="Instalar GCP-Fluid Photo" -- bash "$STAGE/install.sh" "$@" &
    exit 0
  fi
  if command -v omarchy-pkg-add >/dev/null; then omarchy-pkg-add electron
  elif command -v pacman >/dev/null; then sudo pacman -S --needed --noconfirm electron
  elif command -v dnf >/dev/null; then sudo dnf install -y electron || true
  elif command -v apt-get >/dev/null; then echo "Instale o Electron (https://www.electronjs.org) e rode este instalador de novo."; exit 1
  fi
  find_electron >/dev/null || { echo "Não foi possível instalar o Electron."; exit 1; }
fi

# ---------- 2. Arquivos do app ----------
say "Copiando o aplicativo para $DEST"
mkdir -p "$DEST.new"
cp -r "$SRC/app/." "$DEST.new/"
rm -rf "$DEST.old"
[[ -d "$DEST" ]] && mv "$DEST" "$DEST.old"
mv "$DEST.new" "$DEST"
rm -rf "$DEST.old"

# ---------- 3. Comando "gcp-fluid-photo" ----------
mkdir -p "$BIN"
cat > "$BIN/$APP_ID" <<LAUNCHER
#!/usr/bin/env bash
# Inicia o GCP-Fluid Photo com o Electron do sistema.
APP="\${XDG_DATA_HOME:-\$HOME/.local/share}/$APP_ID/app"
for c in electron electron44 electron43 electron42 electron41 electron40; do
  command -v "\$c" >/dev/null 2>&1 && exec "\$c" "\$APP" --ozone-platform-hint=auto "\$@"
done
notify-send -a "GCP-Fluid Photo" "GCP-Fluid Photo" "Electron não encontrado. Rode o instalador de novo." 2>/dev/null
exit 1
LAUNCHER
chmod +x "$BIN/$APP_ID"

# ---------- 4. Ícone e entrada no menu de apps (categoria Gráficos) ----------
say "Registrando ícone e atalho no menu de aplicativos"
install -Dm644 "$SRC/icons/$APP_ID.svg" "$DATA/icons/hicolor/scalable/apps/$APP_ID.svg"
for s in 16 24 32 48 64 128 256 512; do
  [[ -f "$SRC/icons/$s.png" ]] && install -Dm644 "$SRC/icons/$s.png" "$DATA/icons/hicolor/${s}x${s}/apps/$APP_ID.png"
done
# Exec com caminho absoluto: funciona mesmo se ~/.local/bin não estiver no PATH da sessão.
mkdir -p "$DATA/applications"
sed -e "s|^Exec=$APP_ID|Exec=$BIN/$APP_ID|" -e "s|^TryExec=$APP_ID|TryExec=$BIN/$APP_ID|" \
  "$SRC/$APP_ID.desktop" > "$DATA/applications/$APP_ID.desktop.tmp"
mv "$DATA/applications/$APP_ID.desktop.tmp" "$DATA/applications/$APP_ID.desktop"
install -Dm755 "$SRC/uninstall.sh" "$DATA/$APP_ID/uninstall.sh"

# ---------- 5. Nome anterior (GCP-Prisma) ----------
# O app mudou de nome: tira o atalho, o comando e o ícone antigos do menu. As
# preferências, chaves e modelos passam para o perfil novo na primeira abertura.
OLD_ID=gcp-prisma
rm -f "$BIN/$OLD_ID" "$DATA/applications/$OLD_ID.desktop" "$DATA/icons/hicolor/scalable/apps/$OLD_ID.svg"
for s in 16 24 32 48 64 128 256 512; do rm -f "$DATA/icons/hicolor/${s}x${s}/apps/$OLD_ID.png"; done
if [[ -d "$DATA/$OLD_ID" ]]; then
  # Uma janela antiga ainda aberta continua usando os arquivos: só apaga depois.
  if pgrep -f "$DATA/$OLD_ID/app" >/dev/null 2>&1; then
    say "A versão antiga (GCP-Prisma) ainda está aberta: feche-a. Os arquivos antigos saem na próxima instalação."
  else
    rm -rf "$DATA/$OLD_ID"
  fi
fi

command -v update-desktop-database >/dev/null && update-desktop-database "$DATA/applications" >/dev/null 2>&1 || true
command -v gtk-update-icon-cache >/dev/null && gtk-update-icon-cache -q -t -f "$DATA/icons/hicolor" >/dev/null 2>&1 || true

VERSION="$(sed -n 's/.*"version": *"\([^"]*\)".*/\1/p' "$DEST/package.json" | head -1)"
say "GCP-Fluid Photo $VERSION instalado."
notify "Instalado. Está no menu de aplicativos (Super + Espaço)."
STAGE="${XDG_CACHE_HOME:-$HOME/.cache}/gcp-fluid-photo-install"
[[ "$SRC" == "$STAGE" ]] && rm -rf "$STAGE"
if [[ $LAUNCH == 1 ]]; then
  (setsid "$BIN/$APP_ID" >/dev/null 2>&1 &) || true
fi
