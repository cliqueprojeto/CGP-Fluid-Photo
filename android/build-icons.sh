#!/usr/bin/env bash
# Gera as camadas do ícone adaptativo do Android a partir de src/assets/icon.svg:
# fundo (o degradê), frente (o prisma e o espectro na área segura) e monocromático.
set -euo pipefail
root=$(cd "$(dirname "$0")/.." && pwd)
out="$root/android/app/src/main/res/drawable-xxxhdpi"
mkdir -p "$out"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
python3 - "$root/src/assets/icon.svg" "$work" <<'PY'
import re, sys
svg = open(sys.argv[1]).read()
work = sys.argv[2]
defs = re.search(r'<defs>.*?</defs>', svg, re.S).group(0)
body = svg[svg.index('</defs>') + len('</defs>'):svg.rindex('</svg>')]
# Tira o quadrado arredondado do fundo: o Android aplica a própria máscara.
body = re.sub(r'<rect x="24" y="24" width="464" height="464" rx="104" fill="url\(#g\)"/>', '', body, count=1)
defs_full = defs.replace('<rect x="24" y="24" width="464" height="464" rx="104"/>', '<rect x="-64" y="-64" width="640" height="640"/>')
# 108 dp de lado; o desenho de 512 ocupa 80 dp no centro (a máscara mostra ~72 dp).
s = 80 / 512
off = (108 - 80) / 2
fg = f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 108 108" width="432" height="432">{defs_full}<g transform="translate({off} {off}) scale({s})">{body}</g></svg>'
bg = f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 108 108" width="432" height="432">{defs}<rect width="108" height="108" fill="url(#g)"/></svg>'
open(f'{work}/fg.svg', 'w').write(fg)
open(f'{work}/bg.svg', 'w').write(bg)
PY
rsvg-convert "$work/fg.svg" -o "$out/ic_launcher_foreground.png"
rsvg-convert "$work/bg.svg" -o "$out/ic_launcher_background.png"
magick "$out/ic_launcher_foreground.png" -alpha extract -threshold 8% -background white -alpha shape "$out/ic_launcher_monochrome.png"
echo "ícone adaptativo em $out"
