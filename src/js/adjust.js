// Ajustes e filtros. Funções puras sobre {data, width, height} (RGBA 8 bits),
// usadas na prévia (imagem reduzida) e na exportação (resolução total).

export const ADJUST_DEFAULTS = {
  exposure: 0, brightness: 0, contrast: 0, highlights: 0, shadows: 0, whites: 0, blacks: 0,
  temperature: 0, tint: 0, saturation: 0, vibrance: 0, hue: 0,
  clarity: 0, sharpness: 0, blur: 0, vignette: 0, grain: 0, fade: 0,
};

export const ADJUST_GROUPS = [
  { id: 'light', keys: ['exposure', 'brightness', 'contrast', 'highlights', 'shadows', 'whites', 'blacks'] },
  { id: 'color', keys: ['temperature', 'tint', 'saturation', 'vibrance', 'hue'] },
  { id: 'detail', keys: ['clarity', 'sharpness', 'blur'] },
  { id: 'effects', keys: ['vignette', 'grain', 'fade'] },
];

export const ADJUST_RANGES = {
  exposure: [-100, 100], brightness: [-100, 100], contrast: [-100, 100], highlights: [-100, 100], shadows: [-100, 100],
  whites: [-100, 100], blacks: [-100, 100], temperature: [-100, 100], tint: [-100, 100], saturation: [-100, 100],
  vibrance: [-100, 100], hue: [-180, 180], clarity: [-100, 100], sharpness: [0, 100], blur: [0, 100],
  vignette: [-100, 100], grain: [0, 100], fade: [0, 100],
};

// Filtros: um conjunto de ajustes mais um tom (mono, sépia, divisão de tons).
export const FILTERS = [
  { id: 'none', a: {} },
  { id: 'vivid', a: { saturation: 28, vibrance: 22, contrast: 14 } },
  { id: 'luminous', a: { exposure: 10, shadows: 30, highlights: -18, vibrance: 14 } },
  { id: 'warm', a: { temperature: 32, vibrance: 10, contrast: 6 } },
  { id: 'cool', a: { temperature: -30, tint: -4, contrast: 8 } },
  { id: 'cinema', a: { contrast: 22, saturation: -12, fade: 10, vignette: 26 }, split: ['#1e6f8a', '#f2a65a', 0.22] },
  { id: 'teal', a: { contrast: 16, saturation: 8 }, split: ['#008b8b', '#ff9e4a', 0.32] },
  { id: 'golden', a: { temperature: 38, highlights: -12, shadows: 14, vibrance: 18 }, split: ['#6b3e1f', '#ffd27a', 0.18] },
  { id: 'pastel', a: { contrast: -22, saturation: -18, fade: 26, exposure: 8 } },
  { id: 'retro', a: { contrast: -8, fade: 22, temperature: 18, grain: 28, vignette: 22 }, split: ['#3b2f6e', '#f6c177', 0.25] },
  { id: 'film', a: { contrast: 10, fade: 14, grain: 20, saturation: -8 } },
  { id: 'drama', a: { contrast: 42, clarity: 40, highlights: -30, shadows: -10, vignette: 30, saturation: -10 } },
  { id: 'fade', a: { fade: 40, contrast: -14, saturation: -14 } },
  { id: 'arctic', a: { temperature: -42, exposure: 6, saturation: -10, highlights: 10 } },
  { id: 'rose', a: { tint: 22, temperature: 8, fade: 10 }, split: ['#6d2e5b', '#ffc2d1', 0.2] },
  { id: 'mono', a: { contrast: 12 }, mono: true },
  { id: 'noir', a: { contrast: 48, clarity: 30, vignette: 34, blacks: -18 }, mono: true },
  { id: 'silver', a: { contrast: -6, fade: 16, highlights: 12 }, mono: true },
  { id: 'sepia', a: { contrast: 6, fade: 10 }, sepia: true },
  { id: 'vintage', a: { contrast: -10, fade: 24, grain: 24, vignette: 30 }, sepia: true },
];

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);

function hexRgb(hex) {
  const n = parseInt(hex.slice(1), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

// Combina os ajustes do usuário com o filtro escolhido (intensidade 0–100).
export function effectiveParams(adjust, filterId, strength = 100) {
  const f = FILTERS.find((x) => x.id === filterId) || FILTERS[0];
  const k = strength / 100;
  const p = { ...ADJUST_DEFAULTS, ...adjust };
  for (const [key, v] of Object.entries(f.a)) p[key] = (p[key] || 0) + v * k;
  return { p, mono: f.mono ? k : 0, sepia: f.sepia ? k : 0, split: f.split ? [hexRgb(f.split[0]), hexRgb(f.split[1]), f.split[2] * k] : null };
}

export function isIdentity(adjust, filterId) {
  if (filterId && filterId !== 'none') return false;
  return Object.entries(adjust || {}).every(([, v]) => !v);
}

// Tabelas por canal: exposição, brilho, contraste, brancos/pretos, desbotar.
function toneLUT(p) {
  const lut = new Float32Array(256);
  const ex = 2 ** (p.exposure / 50);
  const br = p.brightness / 100;
  const ct = p.contrast / 100;
  const cf = ct >= 0 ? 1 + ct * 1.6 : 1 + ct * 0.85;
  const wh = p.whites / 100, bl = p.blacks / 100;
  const fade = p.fade / 100;
  for (let i = 0; i < 256; i++) {
    let v = i / 255;
    v = v * ex;
    // Brilho como curva gama: clareia os meios-tons sem estourar os extremos.
    if (br) v = br > 0 ? 1 - (1 - clamp01(v)) ** (1 + br * 1.2) : clamp01(v) ** (1 - br * 1.2);
    v = (v - 0.5) * cf + 0.5;
    v = v + wh * 0.25 * v * v + bl * 0.25 * (1 - v) * (1 - v);
    v = clamp01(v);
    if (fade) v = v * (1 - fade * 0.28) + fade * 0.12;
    lut[i] = v;
  }
  return lut;
}

function boxBlurChannel(src, dst, w, h, r) {
  // Desfoque de caixa separável, em duas passadas, num único canal Float32.
  const tmp = new Float32Array(w * h);
  const inv = 1 / (2 * r + 1);
  for (let y = 0; y < h; y++) {
    const row = y * w;
    let acc = 0;
    for (let x = -r; x <= r; x++) acc += src[row + Math.min(w - 1, Math.max(0, x))];
    for (let x = 0; x < w; x++) {
      tmp[row + x] = acc * inv;
      acc += src[row + Math.min(w - 1, x + r + 1)] - src[row + Math.max(0, x - r)];
    }
  }
  for (let x = 0; x < w; x++) {
    let acc = 0;
    for (let y = -r; y <= r; y++) acc += tmp[Math.min(h - 1, Math.max(0, y)) * w + x];
    for (let y = 0; y < h; y++) {
      dst[y * w + x] = acc * inv;
      acc += tmp[Math.min(h - 1, y + r + 1) * w + x] - tmp[Math.max(0, y - r) * w + x];
    }
  }
}

export function gaussianRGBA(img, radius) {
  const { width: w, height: h, data } = img;
  const r = Math.max(1, Math.round(radius / 2));
  const out = new Uint8ClampedArray(data.length);
  const ch = new Float32Array(w * h), tmp = new Float32Array(w * h);
  for (let c = 0; c < 4; c++) {
    for (let i = 0; i < w * h; i++) ch[i] = data[i * 4 + c];
    boxBlurChannel(ch, tmp, w, h, r);
    boxBlurChannel(tmp, ch, w, h, r);
    boxBlurChannel(ch, tmp, w, h, r);
    for (let i = 0; i < w * h; i++) out[i * 4 + c] = tmp[i];
  }
  return { width: w, height: h, data: out };
}

// Aplica tudo. scale = razão entre a imagem processada e a original (a prévia é
// reduzida), para que raios de desfoque e nitidez pareçam iguais na exportação.
export function applyAdjustments(img, adjust, filterId, strength = 100, scale = 1) {
  const { p, mono, sepia, split } = effectiveParams(adjust, filterId, strength);
  const { width: w, height: h } = img;
  const src = img.data;
  const out = new Uint8ClampedArray(src.length);
  const lut = toneLUT(p);

  // Nitidez, clareza e desfoque precisam da vizinhança: luminância desfocada.
  let blurL = null, blurLarge = null;
  const sharp = p.sharpness / 100, clar = p.clarity / 100;
  if (sharp > 0 || clar) {
    const L = new Float32Array(w * h);
    for (let i = 0, j = 0; i < w * h; i++, j += 4) L[i] = 0.299 * src[j] + 0.587 * src[j + 1] + 0.114 * src[j + 2];
    if (sharp > 0) { blurL = new Float32Array(w * h); boxBlurChannel(L, blurL, w, h, Math.max(1, Math.round(1.2 * scale))); }
    if (clar) { blurLarge = new Float32Array(w * h); const t = new Float32Array(w * h); boxBlurChannel(L, t, w, h, Math.max(2, Math.round(14 * scale))); boxBlurChannel(t, blurLarge, w, h, Math.max(2, Math.round(14 * scale))); }
  }

  const hl = p.highlights / 100, sh = p.shadows / 100;
  const temp = p.temperature / 100, tint = p.tint / 100;
  const sat = p.saturation / 100, vib = p.vibrance / 100;
  const hue = (p.hue * Math.PI) / 180;
  const cosH = Math.cos(hue), sinH = Math.sin(hue);
  const vig = p.vignette / 100, grain = p.grain / 100;
  const cx = w / 2, cy = h / 2, maxD = Math.sqrt(cx * cx + cy * cy);
  let seed = 1234567;
  const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };

  for (let y = 0, i = 0; y < h; y++) {
    for (let x = 0; x < w; x++, i += 4) {
      const a = src[i + 3];
      let r = lut[src[i]], g = lut[src[i + 1]], b = lut[src[i + 2]];
      const pi = y * w + x;

      if (blurL || blurLarge) {
        const l0 = (0.299 * src[i] + 0.587 * src[i + 1] + 0.114 * src[i + 2]);
        let d = 0;
        if (blurL) d += (l0 - blurL[pi]) * sharp * 2.2;
        if (blurLarge) d += (l0 - blurLarge[pi]) * clar * 0.9;
        d /= 255;
        r += d; g += d; b += d;
      }

      if (hl || sh) {
        const l = 0.299 * r + 0.587 * g + 0.114 * b;
        const hm = clamp01((l - 0.45) / 0.55), sm = clamp01((0.55 - l) / 0.55);
        const k = hl * hm * hm * 0.45 + sh * sm * sm * 0.55;
        r += k; g += k; b += k;
      }

      if (temp) { r += temp * 0.12; b -= temp * 0.12; g += temp * 0.02; }
      if (tint) { g -= tint * 0.1; r += tint * 0.04; b += tint * 0.04; }

      if (hue) {
        // Rotação de matiz no espaço YIQ: preserva a luminância.
        const Y = 0.299 * r + 0.587 * g + 0.114 * b;
        const I = 0.596 * r - 0.274 * g - 0.322 * b;
        const Q = 0.211 * r - 0.523 * g + 0.312 * b;
        const I2 = I * cosH - Q * sinH, Q2 = I * sinH + Q * cosH;
        r = Y + 0.956 * I2 + 0.621 * Q2; g = Y - 0.272 * I2 - 0.647 * Q2; b = Y - 1.106 * I2 + 1.703 * Q2;
      }

      if (sat || vib) {
        const l = 0.299 * r + 0.587 * g + 0.114 * b;
        const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
        const cur = mx - mn;
        let k = 1 + sat;
        if (vib) k += vib * (1 - clamp01(cur * 1.6)) * 0.9;
        r = l + (r - l) * k; g = l + (g - l) * k; b = l + (b - l) * k;
      }

      if (split) {
        const l = clamp01(0.299 * r + 0.587 * g + 0.114 * b);
        const [sc, hc, amt] = split;
        const ws = (1 - l) * amt, wh2 = l * amt;
        r = r * (1 - ws - wh2) + (sc[0] * l + r * 0.5) * ws + hc[0] * wh2;
        g = g * (1 - ws - wh2) + (sc[1] * l + g * 0.5) * ws + hc[1] * wh2;
        b = b * (1 - ws - wh2) + (sc[2] * l + b * 0.5) * ws + hc[2] * wh2;
        // Mantém a luminância original depois de tingir.
        const l2 = 0.299 * r + 0.587 * g + 0.114 * b;
        const d = l - l2; r += d; g += d; b += d;
      }

      if (mono) {
        const l = 0.299 * r + 0.587 * g + 0.114 * b;
        r = r + (l - r) * mono; g = g + (l - g) * mono; b = b + (l - b) * mono;
      }
      if (sepia) {
        const sr = r * 0.393 + g * 0.769 + b * 0.189, sg = r * 0.349 + g * 0.686 + b * 0.168, sb = r * 0.272 + g * 0.534 + b * 0.131;
        r = r + (sr - r) * sepia; g = g + (sg - g) * sepia; b = b + (sb - b) * sepia;
      }

      if (vig) {
        const dx = x - cx, dy = y - cy;
        const d = Math.sqrt(dx * dx + dy * dy) / maxD;
        const f = clamp01((d - 0.35) / 0.65);
        const k = 1 - vig * f * f * 0.85;
        if (vig > 0) { r *= k; g *= k; b *= k; } else { const m = -vig * f * f * 0.85; r += (1 - r) * m; g += (1 - g) * m; b += (1 - b) * m; }
      }
      if (grain) { const n = (rnd() - 0.5) * grain * 0.22; r += n; g += n; b += n; }

      // Uint8ClampedArray já arredonda para o inteiro mais próximo.
      out[i] = clamp01(r) * 255;
      out[i + 1] = clamp01(g) * 255;
      out[i + 2] = clamp01(b) * 255;
      out[i + 3] = a;
    }
  }
  let result = { width: w, height: h, data: out };
  if (p.blur > 0) result = gaussianRGBA(result, (p.blur / 100) * 24 * scale);
  return result;
}

// "Aprimorar": estima exposição, contraste e balanço de branco pelo histograma.
export function autoEnhance(img) {
  const { data } = img;
  const hist = new Uint32Array(256);
  let rs = 0, gs = 0, bs = 0, n = 0, satSum = 0;
  const step = Math.max(1, Math.floor(data.length / 4 / 250000)) * 4;
  for (let i = 0; i < data.length; i += step) {
    if (data[i + 3] < 16) continue;
    const r = data[i], g = data[i + 1], b = data[i + 2];
    hist[Math.round(0.299 * r + 0.587 * g + 0.114 * b)]++;
    rs += r; gs += g; bs += b; n++;
    satSum += (Math.max(r, g, b) - Math.min(r, g, b)) / 255;
  }
  if (!n) return { ...ADJUST_DEFAULTS };
  const pct = (q) => { let acc = 0; for (let i = 0; i < 256; i++) { acc += hist[i]; if (acc >= q * n) return i; } return 255; };
  const lo = pct(0.01), hi = pct(0.99), mid = pct(0.5);
  const range = Math.max(1, hi - lo);
  const a = { ...ADJUST_DEFAULTS };
  a.contrast = Math.round(Math.max(-10, Math.min(35, (200 - range) / 4)));
  a.exposure = Math.round(Math.max(-40, Math.min(40, (118 - mid) / 2.2)));
  a.blacks = Math.round(Math.max(-25, Math.min(10, -lo / 2.5)));
  a.whites = Math.round(Math.max(-10, Math.min(25, (255 - hi) / 3)));
  a.shadows = mid < 90 ? 22 : 8;
  a.highlights = hi > 245 ? -18 : -6;
  const avg = (rs + gs + bs) / 3 / n;
  const warm = (rs / n - bs / n) / Math.max(1, avg);
  a.temperature = Math.round(Math.max(-25, Math.min(25, -warm * 60)));
  const meanSat = satSum / n;
  a.vibrance = Math.round(Math.max(0, Math.min(35, (0.32 - meanSat) * 90)));
  a.sharpness = 18;
  return a;
}
