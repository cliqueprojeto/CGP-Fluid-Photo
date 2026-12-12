// Temas: "Sistema" segue o tema da área de trabalho ao vivo; os demais são paletas premium,
// cada uma com variação escura e clara.

const P = (bg, bg2, bg3, surface, fg, dim, bright, accent, selection, extra = {}) => ({
  background: bg, dark_background: bg2, darker_background: bg3, lighter_background: surface,
  foreground: fg, dark_foreground: dim, bright_foreground: bright, accent, selection, ...extra,
});

const DARK_SPECTRUM = { red: '#f38ba8', orange: '#fab387', yellow: '#f9e2af', green: '#a6e3a1', cyan: '#94e2d5', blue: '#89b4fa', magenta: '#cba6f7' };
const LIGHT_SPECTRUM = { red: '#d20f39', orange: '#e05d10', yellow: '#b07d08', green: '#2f8f2f', cyan: '#127a87', blue: '#1e66f5', magenta: '#8839ef' };

export const THEMES = [
  { id: 'omarchy', swatch: ['var(--accent)'], system: true },
  { id: 'prisma', dark: P('#0f1220', '#0b0e19', '#080a12', '#181c2e', '#e6e8f2', '#8d93ad', '#ffffff', '#8b9cff', '#2a3160', { magenta: '#c49bff' }),
    light: P('#f6f7fb', '#eceef6', '#e2e5f0', '#ffffff', '#1b1f33', '#5c6280', '#0a0d1a', '#4f5ee8', '#d8dcfb') },
  { id: 'obsidian', dark: P('#121212', '#0c0c0c', '#070707', '#1c1c1c', '#e8e6e3', '#8f8b85', '#ffffff', '#e8c07d', '#3a3226'),
    light: P('#faf9f7', '#f1efeb', '#e7e4de', '#ffffff', '#1d1b18', '#6b665e', '#000000', '#a87422', '#efe2c8') },
  { id: 'ocean', dark: P('#0d1b2a', '#0a1622', '#07111a', '#14263a', '#dbe7f3', '#8aa2bb', '#f4f9ff', '#5fb3f9', '#1d3d5e'),
    light: P('#f2f7fc', '#e6eff8', '#d9e6f3', '#ffffff', '#11243a', '#557089', '#06111e', '#1673c9', '#cfe4f8') },
  { id: 'emerald', dark: P('#0e1714', '#0a120f', '#070d0b', '#15221d', '#dcefe6', '#86a597', '#f3fffa', '#4fd69c', '#1c3d30'),
    light: P('#f3faf6', '#e7f3ec', '#daebe1', '#ffffff', '#11261c', '#53705f', '#04140c', '#13925b', '#cdeedd') },
  { id: 'amethyst', dark: P('#151021', '#100c1a', '#0b0812', '#1e172f', '#ebe3f7', '#9a8db3', '#ffffff', '#b98cff', '#382a5c'),
    light: P('#f8f5fd', '#efe9f9', '#e5dcf5', '#ffffff', '#20163a', '#66598a', '#0e0820', '#7b3fe4', '#e4d6fb') },
  { id: 'amber', dark: P('#17130c', '#110e08', '#0b0905', '#211b11', '#f1e7d4', '#a8977a', '#fffaf0', '#f5a524', '#41321a'),
    light: P('#fcf8f0', '#f5eedf', '#ece2cc', '#ffffff', '#2a2010', '#76664a', '#140e03', '#c27803', '#f6e3bd') },
  { id: 'ruby', dark: P('#1a0f12', '#140b0e', '#0d0709', '#25151a', '#f3e1e5', '#a8868e', '#fff5f7', '#ff5d7a', '#4a1d29'),
    light: P('#fdf5f6', '#f8eaed', '#f1dce1', '#ffffff', '#2e1218', '#7d5660', '#16050a', '#d11f45', '#f8d3db') },
  { id: 'arctic', dark: P('#11161c', '#0d1116', '#090c10', '#18202a', '#e3ebf2', '#8b9aab', '#ffffff', '#88c0d0', '#253545'),
    light: P('#f5f8fa', '#eaf0f4', '#dfe7ee', '#ffffff', '#16212c', '#5b6b7b', '#071018', '#2e7d97', '#d3e6ee') },
  { id: 'sakura', dark: P('#1b1218', '#150e13', '#0f0a0d', '#261a22', '#f4e4ee', '#ad8fa1', '#fff7fc', '#ff8fc8', '#4b2a3e'),
    light: P('#fdf6fa', '#f9ebf3', '#f3dfea', '#ffffff', '#341a2a', '#80607a', '#190a13', '#d6409f', '#f9d6ea') },
  { id: 'coffee', dark: P('#1a1512', '#14100e', '#0e0b09', '#241d19', '#efe5dc', '#a39283', '#fffaf5', '#d4a373', '#43352a'),
    light: P('#faf6f2', '#f2ebe3', '#e8ded3', '#ffffff', '#2b2018', '#77685b', '#150e09', '#94643a', '#eddccb') },
  { id: 'neon', dark: P('#0a0a12', '#07070d', '#040408', '#12121f', '#e4e6ff', '#8486aa', '#ffffff', '#00f0ff', '#1d2147', { magenta: '#ff3df2' }),
    light: P('#f7f7ff', '#ececfa', '#e0e0f4', '#ffffff', '#141430', '#5a5c85', '#05051a', '#0077ff', '#d6e4ff') },
  { id: 'forest', dark: P('#14170f', '#0f120b', '#0a0c07', '#1c2016', '#e6ead9', '#949a82', '#fbfdf3', '#a7c957', '#343d24'),
    light: P('#f7f8f2', '#eef0e5', '#e3e6d6', '#ffffff', '#1e2414', '#636b51', '#0c1005', '#5b7f1a', '#e2ebc8') },
  { id: 'graphite', dark: P('#16181d', '#111317', '#0c0d10', '#1f2228', '#e1e3e8', '#8b9099', '#ffffff', '#c3c8d2', '#363a44'),
    light: P('#f7f8f9', '#eef0f2', '#e3e6ea', '#ffffff', '#1a1c21', '#5f646d', '#000000', '#3b4250', '#dde1e7') },
];

const FALLBACK = THEMES[1].dark;

export function hexToRgb(hex) {
  const h = hex.replace('#', '');
  const n = parseInt(h.length === 3 ? h.split('').map((c) => c + c).join('') : h, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
export function rgbToHex([r, g, b]) {
  return '#' + [r, g, b].map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('');
}
export function luminance(hex) {
  const [r, g, b] = hexToRgb(hex).map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
export function mix(a, b, t) {
  const A = hexToRgb(a), B = hexToRgb(b);
  return rgbToHex(A.map((v, i) => v + (B[i] - v) * t));
}
// Texto sobre uma cor: escolhe o que dá mais contraste (WCAG), escuro ou branco.
export function contrastOn(hex) {
  const lin = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
  const n = parseInt(hex.slice(1, 7), 16);
  const L = 0.2126 * lin(n >> 16) + 0.7152 * lin((n >> 8) & 255) + 0.0722 * lin(n & 255);
  return (1.05 / (L + 0.05)) >= ((L + 0.05) / (0.0137 + 0.05)) ? '#ffffff' : '#0b0d12';
}

// Contraste WCAG entre duas cores (1 a 21).
export function contrast(a, b) {
  const la = luminance(a), lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}
// Aproxima a cor de `toward` até ter o contraste pedido com `bg`.
export function ensureContrast(col, bg, min, toward) {
  let c = col;
  for (let i = 1; i <= 12 && contrast(c, bg) < min; i++) c = mix(col, toward, i / 12);
  return c;
}
function hueSat(hex) {
  const [r, g, b] = hexToRgb(hex).map((v) => v / 255);
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
  if (!d) return [0, 0];
  let hh = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  hh *= 60; if (hh < 0) hh += 360;
  const l = (mx + mn) / 2;
  return [hh, d / (1 - Math.abs(2 * l - 1) || 1)];
}
// Segunda cor de destaque: a cor da própria paleta mais distante do acento
// no círculo cromático (e com saturação), para os dois grupos de botões
// ativos não se confundirem.
function secondAccent(c, accent) {
  const [ha] = hueSat(accent);
  let best = null, bd = -1;
  for (const k of ['blue', 'magenta', 'cyan', 'green', 'orange', 'red', 'yellow']) {
    const v = c[k];
    if (!v || !/^#[0-9a-f]{6}/i.test(v)) continue;
    const [hv, sv] = hueSat(v);
    if (sv < 0.25) continue;
    const dist = Math.min(Math.abs(hv - ha), 360 - Math.abs(hv - ha));
    if (dist > bd) { bd = dist; best = v; }
  }
  return best || mix(accent, '#7f8cff', 0.6);
}

// Monta o conjunto completo de variáveis CSS a partir de uma paleta.
export function tokens(pal, light) {
  const c = { ...(light ? LIGHT_SPECTRUM : DARK_SPECTRUM), ...pal };
  const bg = c.background || FALLBACK.background;
  const fg = c.foreground || FALLBACK.foreground;
  const accent = c.accent || '#FFD60A';
  const surface = c.lighter_background || mix(bg, fg, 0.06);
  // Botão ativo preenchido: precisa se destacar da barra; o texto sobre ele
  // escolhe claro ou escuro pelo contraste, em qualquer tema.
  const away = light ? '#000000' : '#ffffff';
  const fill = ensureContrast(accent, bg, 1.9, light ? '#000000' : mix(accent, '#ffffff', 0.5));
  const accent2 = ensureContrast(secondAccent(c, accent), bg, 1.9, light ? '#000000' : '#ffffff');
  return {
    '--bg': bg,
    '--bg2': c.dark_background || mix(bg, light ? '#ffffff' : '#000000', 0.25),
    '--bg3': c.darker_background || mix(bg, light ? '#ffffff' : '#000000', 0.45),
    '--surface': surface,
    '--surface2': mix(surface, fg, 0.05),
    '--fg': fg,
    '--fg-dim': c.dark_foreground || c.muted || mix(fg, bg, 0.4),
    '--fg-faint': mix(fg, bg, 0.62),
    '--fg-bright': c.bright_foreground || fg,
    '--accent': accent,
    '--accent-fg': contrastOn(accent),
    '--accent-fill': fill,
    '--accent-fill-fg': contrastOn(fill),
    '--accent2': accent2,
    '--accent2-fg': contrastOn(accent2),
    '--accent2-soft': mix(bg, accent2, light ? 0.14 : 0.2),
    // Acento como texto ou ícone sobre o fundo (amarelo no claro vira ocre).
    '--accent-ink': ensureContrast(accent, bg, 3.2, light ? '#000000' : fg),
    '--accent-ring': mix(fill, away, 0.28),
    '--accent-soft': mix(bg, accent, light ? 0.14 : 0.18),
    '--accent-line': mix(bg, accent, 0.45),
    '--selection': c.selection || mix(bg, accent, 0.3),
    '--border': mix(bg, fg, light ? 0.13 : 0.12),
    '--border-strong': mix(bg, fg, light ? 0.24 : 0.22),
    '--hover': mix(bg, fg, light ? 0.06 : 0.07),
    '--red': c.red, '--orange': c.orange, '--yellow': c.yellow, '--green': c.green,
    '--cyan': c.cyan, '--blue': c.blue, '--magenta': c.magenta,
    '--love': c.magenta && !light ? mix(c.red, c.magenta, 0.35) : (light ? '#d6336c' : '#f06595'),
    '--shadow': light ? '0 10px 30px rgba(20,24,40,.12), 0 2px 6px rgba(20,24,40,.08)' : '0 14px 40px rgba(0,0,0,.45), 0 2px 8px rgba(0,0,0,.35)',
    '--checker-a': light ? '#e9ebf0' : mix(bg, '#000000', 0.15),
    '--checker-b': light ? '#ffffff' : mix(bg, fg, 0.08),
    'color-scheme': light ? 'light' : 'dark',
  };
}

// Resolve a paleta escolhida. mode: 'dark' | 'light' | 'auto'
export function resolveTheme(id, mode, omarchy) {
  const t = THEMES.find((x) => x.id === id) || THEMES[0];
  if (t.system) {
    const sysLight = omarchy ? omarchy.mode === 'light' : false;
    const pal = omarchy?.colors && Object.keys(omarchy.colors).length ? omarchy.colors : null;
    if (pal && (mode === 'auto' || (mode === 'light') === sysLight)) return { light: sysLight, palette: pal };
    // Pediu a variação oposta à do sistema: deriva a outra variação mantendo o acento.
    const light = mode === 'light' || (mode === 'auto' && sysLight);
    const base = light ? THEMES[1].light : THEMES[1].dark;
    if (!pal) return { light, palette: base };
    return { light, palette: deriveVariant(pal, light) };
  }
  const light = mode === 'light' || (mode === 'auto' && omarchy?.mode === 'light');
  return { light, palette: light ? t.light : t.dark };
}

function deriveVariant(pal, light) {
  const acc = pal.accent || '#8b9cff';
  if (light) {
    const bg = mix('#ffffff', acc, 0.04);
    return { background: bg, dark_background: mix(bg, acc, 0.05), darker_background: mix(bg, acc, 0.09), lighter_background: '#ffffff',
      foreground: '#1a1d26', dark_foreground: '#5d6272', bright_foreground: '#000000', accent: luminance(acc) > 0.45 ? mix(acc, '#000000', 0.45) : acc, selection: mix('#ffffff', acc, 0.25) };
  }
  const bg = mix('#0e1016', acc, 0.05);
  return { background: bg, dark_background: mix(bg, '#000000', 0.25), darker_background: mix(bg, '#000000', 0.45), lighter_background: mix(bg, '#ffffff', 0.05),
    foreground: '#e4e6ee', dark_foreground: '#8d92a3', bright_foreground: '#ffffff', accent: luminance(acc) < 0.2 ? mix(acc, '#ffffff', 0.45) : acc, selection: mix(bg, acc, 0.3) };
}

export function applyTokens(el, tk) {
  for (const [k, v] of Object.entries(tk)) {
    if (k === 'color-scheme') el.style.colorScheme = v; else if (v) el.style.setProperty(k, v);
  }
}

export function previewColors(theme, light, omarchy) {
  if (theme.system) {
    const c = omarchy?.colors || THEMES[1].dark;
    return [c.background, c.accent, c.foreground];
  }
  const p = light ? theme.light : theme.dark;
  return [p.background, p.accent, p.foreground];
}
