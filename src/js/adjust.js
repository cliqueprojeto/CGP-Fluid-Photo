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
import { FILM_FILTERS, BASE_CATS, FILTER_CATS } from './films.js';
import { isDevNeutral, prepareDev, devPixel, dehaze, detailPass, finishPass } from './develop.js';
import { applyVignette } from './vignette.js';
import { applyLens, lensActive } from './lens.js';
export { FILTER_CATS };

const BASE_FILTERS = [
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
export const FILTERS = [...BASE_FILTERS.map((f) => ({ ...f, cat: BASE_CATS[f.id] || 'essential' })), ...FILM_FILTERS.map((f) => ({ a: {}, ...f }))];

// Curva monotônica (Fritsch–Carlson) por pontos [x, y]: tabela de 256 valores.
const curveCache = new Map();
export function curveLUT(points) {
  const key = JSON.stringify(points);
  if (curveCache.has(key)) return curveCache.get(key);
  const P = [...points].sort((a, b) => a[0] - b[0]);
  const n = P.length;
  const lut = new Float32Array(256);
  if (n < 2) { for (let i = 0; i < 256; i++) lut[i] = i / 255; curveCache.set(key, lut); return lut; }
  const dx = [], m = [], sl = [];
  for (let i = 0; i < n - 1; i++) { dx[i] = P[i + 1][0] - P[i][0] || 1e-6; sl[i] = (P[i + 1][1] - P[i][1]) / dx[i]; }
  m[0] = sl[0]; m[n - 1] = sl[n - 2];
  for (let i = 1; i < n - 1; i++) m[i] = sl[i - 1] * sl[i] <= 0 ? 0 : (sl[i - 1] + sl[i]) / 2;
  for (let i = 0; i < n - 1; i++) {
    if (!sl[i]) { m[i] = m[i + 1] = 0; continue; }
    const a = m[i] / sl[i], b = m[i + 1] / sl[i], h = a * a + b * b;
    if (h > 9) { const t = 3 / Math.sqrt(h); m[i] = t * a * sl[i]; m[i + 1] = t * b * sl[i]; }
  }
  for (let i = 0; i < 256; i++) {
    const x = i / 255;
    let k = 0;
    while (k < n - 2 && x > P[k + 1][0]) k++;
    if (x <= P[0][0]) { lut[i] = P[0][1]; continue; }
    if (x >= P[n - 1][0]) { lut[i] = P[n - 1][1]; continue; }
    const t = (x - P[k][0]) / dx[k], t2 = t * t, t3 = t2 * t;
    lut[i] = (2 * t3 - 3 * t2 + 1) * P[k][1] + (t3 - 2 * t2 + t) * dx[k] * m[k] + (-2 * t3 + 3 * t2) * P[k + 1][1] + (t3 - t2) * dx[k] * m[k + 1];
  }
  curveCache.set(key, lut);
  return lut;
}
export const curveAt = (lut, v) => { const x = (v <= 0 ? 0 : v >= 1 ? 1 : v) * 255; const i = x | 0; const f = x - i; return i >= 255 ? lut[255] : lut[i] + (lut[i + 1] - lut[i]) * f; };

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
  const c = f.curves;
  const film = (c || f.matrix || f.bw || f.invert || f.halation || f.leak || f.fx) && k > 0 ? {
    k,
    rgb: c?.rgb ? curveLUT(c.rgb) : null, r: c?.r ? curveLUT(c.r) : null, g: c?.g ? curveLUT(c.g) : null, b: c?.b ? curveLUT(c.b) : null,
    matrix: f.matrix || null, bw: f.bw || null, invert: f.invert || null, halation: f.halation || 0, leak: f.leak || null, fx: f.fx || null,
  } : null;
  return { p, mono: f.mono ? k : 0, sepia: f.sepia ? k : 0, split: f.split ? [hexRgb(f.split[0]), hexRgb(f.split[1]), f.split[2] * k] : null, film };
}

export function isIdentity(adjust, filterId) {
  if (filterId && filterId !== 'none') return false;
  return Object.entries(adjust || {}).every(([k, v]) => (k === 'dev' ? isDevNeutral(v) : k === 'vig' || k === 'comic' ? true : !v));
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
  const { p, mono, sepia, split, film } = effectiveParams(adjust, filterId, strength);
  const { width: w, height: h } = img;
  const dev = adjust?.dev || null;
  let src = img.data;
  // Correções de lente primeiro: geometria e vinheta da lente valem para tudo.
  if (dev?.lens && lensActive(dev.lens)) src = applyLens({ width: w, height: h, data: src }, dev.lens).data;
  // Revelação: remover névoa trabalha sobre a imagem de entrada.
  if (dev?.dehaze) { if (src === img.data) src = Uint8ClampedArray.from(src); dehaze(src, w, h, dev.dehaze / 100, scale); }
  const D = dev ? prepareDev(dev, w, h) : null;
  const px = [0, 0, 0];
  const out = new Uint8ClampedArray(src.length);
  const lut = toneLUT(p);

  // Nitidez, clareza e desfoque precisam da vizinhança: luminância desfocada.
  let blurL = null, blurLarge = null;
  // Na Revelação a nitidez tem raio, detalhe e máscara: vai para a passada final.
  const sharp = dev ? 0 : p.sharpness / 100, clar = p.clarity / 100;
  const tex = (dev?.texture || 0) / 100;
  let blurTex = null;
  if (sharp > 0 || clar || tex || D?.localClarity) {
    const L = new Float32Array(w * h);
    for (let i = 0, j = 0; i < w * h; i++, j += 4) L[i] = 0.299 * src[j] + 0.587 * src[j + 1] + 0.114 * src[j + 2];
    if (sharp > 0) { blurL = new Float32Array(w * h); boxBlurChannel(L, blurL, w, h, Math.max(1, Math.round(1.2 * scale))); }
    if (clar || D?.localClarity) { blurLarge = new Float32Array(w * h); const t = new Float32Array(w * h); boxBlurChannel(L, t, w, h, Math.max(2, Math.round(14 * scale))); boxBlurChannel(t, blurLarge, w, h, Math.max(2, Math.round(14 * scale))); }
    // Textura: realça o detalhe fino (banda de frequência média-alta).
    if (tex) { blurTex = new Float32Array(w * h); const t = new Float32Array(w * h); boxBlurChannel(L, t, w, h, Math.max(1, Math.round(3 * scale))); boxBlurChannel(t, blurTex, w, h, Math.max(1, Math.round(3 * scale))); }
  }

  const hl = p.highlights / 100, sh = p.shadows / 100;
  const temp = p.temperature / 100, tint = p.tint / 100;
  const sat = p.saturation / 100, vib = p.vibrance / 100;
  const hue = (p.hue * Math.PI) / 180;
  const cosH = Math.cos(hue), sinH = Math.sin(hue);
  // Com adjust.vig a vinheta configurável substitui a antiga (aplicada no fim).
  const vigCfg = adjust?.vig || null;
  const vig = vigCfg ? 0 : p.vignette / 100, grain = p.grain / 100;
  const cx = w / 2, cy = h / 2, maxD = Math.sqrt(cx * cx + cy * cy);
  let seed = 1234567;
  const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };

  for (let y = 0, i = 0; y < h; y++) {
    for (let x = 0; x < w; x++, i += 4) {
      const a = src[i + 3];
      let r = lut[src[i]], g = lut[src[i + 1]], b = lut[src[i + 2]];
      const pi = y * w + x;

      if (blurL || (blurLarge && clar) || blurTex) {
        const l0 = (0.299 * src[i] + 0.587 * src[i + 1] + 0.114 * src[i + 2]);
        let d = 0;
        if (blurL) d += (l0 - blurL[pi]) * sharp * 2.2;
        if (blurLarge && clar) d += (l0 - blurLarge[pi]) * clar * 0.9;
        if (blurTex) d += (l0 - blurTex[pi]) * tex * 1.4;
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

      if (D) {
        px[0] = r; px[1] = g; px[2] = b;
        // Máscaras por cor e luminância olham a foto original, não a ajustada.
        D.or = src[i] / 255; D.og = src[i + 1] / 255; D.ob = src[i + 2] / 255;
        devPixel(D, px, x, y, blurLarge ? blurLarge[pi] : 0, 0.299 * src[i] + 0.587 * src[i + 1] + 0.114 * src[i + 2], curveLUT, curveAt);
        r = px[0]; g = px[1]; b = px[2];
      }

      if (film) {
        // Emulação de filme: mistura de canais, curvas, P&B pancromático, negativo.
        const r0 = r, g0 = g, b0 = b, fk = film.k;
        if (film.matrix) { const M = film.matrix; const nr = M[0][0] * r + M[0][1] * g + M[0][2] * b, ng = M[1][0] * r + M[1][1] * g + M[1][2] * b, nb = M[2][0] * r + M[2][1] * g + M[2][2] * b; r = nr; g = ng; b = nb; }
        if (film.bw) { const l = film.bw[0] * r + film.bw[1] * g + film.bw[2] * b; r = g = b = l; }
        if (film.rgb) { r = curveAt(film.rgb, r); g = curveAt(film.rgb, g); b = curveAt(film.rgb, b); }
        if (film.r) r = curveAt(film.r, r);
        if (film.g) g = curveAt(film.g, g);
        if (film.b) b = curveAt(film.b, b);
        if (film.invert === 'color') { r = 0.08 + 0.9 * (1 - clamp01(r)); g = 0.05 + 0.62 * (1 - clamp01(g)); b = 0.03 + 0.42 * (1 - clamp01(b)); }
        else if (film.invert === 'bw') { const l = 1 - clamp01(0.299 * r + 0.587 * g + 0.114 * b); r = g = b = 0.04 + l * 0.9; }
        if (fk < 1) { r = r0 + (r - r0) * fk; g = g0 + (g - g0) * fk; b = b0 + (b - b0) * fk; }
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

      if (vig && !dev) {
        const dx = x - cx, dy = y - cy;
        const d = Math.sqrt(dx * dx + dy * dy) / maxD;
        const f = clamp01((d - 0.35) / 0.65);
        const k = 1 - vig * f * f * 0.85;
        if (vig > 0) { r *= k; g *= k; b *= k; } else { const m = -vig * f * f * 0.85; r += (1 - r) * m; g += (1 - g) * m; b += (1 - b) * m; }
      }
      if (grain && !dev) { const n = (rnd() - 0.5) * grain * 0.22; r += n; g += n; b += n; }

      // Uint8ClampedArray já arredonda para o inteiro mais próximo.
      out[i] = clamp01(r) * 255;
      out[i + 1] = clamp01(g) * 255;
      out[i + 2] = clamp01(b) * 255;
      out[i + 3] = a;
    }
  }
  let result = { width: w, height: h, data: out };
  if (dev) {
    detailPass(result, dev, p.sharpness / 100, scale);
    finishPass(result, dev, vigCfg ? 0 : p.vignette, p.grain, scale);
  }
  if (vigCfg && p.vignette) applyVignette(result, p.vignette, vigCfg, scale, gaussianRGBA);
  if (film?.halation) halation(result, film.halation * film.k);
  if (film?.leak) lightLeak(result, film.leak, film.k);
  if (film?.fx) result = comicFX(result, film.fx, film.k, p.comic);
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

// ---------- efeitos de filme que precisam da vizinhança ----------
// Halação: o brilho das luzes fortes vaza em vermelho-alaranjado (filmes sem a
// camada anti-halo, como o CineStill).
function halation(img, amount) {
  const { width: w, height: h, data } = img;
  const N = w * h;
  const hi = new Float32Array(N), tmp = new Float32Array(N);
  for (let p = 0; p < N; p++) {
    const l = (0.299 * data[p * 4] + 0.587 * data[p * 4 + 1] + 0.114 * data[p * 4 + 2]) / 255;
    const v = clamp01((l - 0.72) / 0.28);
    hi[p] = v * v;
  }
  const r = Math.max(2, Math.round(Math.max(w, h) / 110));
  boxBlurChannel(hi, tmp, w, h, r);
  boxBlurChannel(tmp, hi, w, h, r);
  for (let p = 0; p < N; p++) {
    const g = hi[p] * amount;
    if (g < 0.002) continue;
    const i = p * 4;
    data[i] = data[i] + (255 - data[i]) * Math.min(1, g * 1.6);
    data[i + 1] = data[i + 1] + (255 - data[i + 1]) * Math.min(1, g * 0.45);
    data[i + 2] = data[i + 2] + (255 - data[i + 2]) * Math.min(1, g * 0.12);
  }
}

// Vazamento de luz: faixa quente entrando por uma borda (modo "tela").
function lightLeak(img, leak, k) {
  const { width: w, height: h, data } = img;
  const [cr, cg, cb] = leak.color;
  const amt = (leak.amount ?? 0.7) * k;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const u = leak.side === 'right' ? 1 - x / w : x / w;
      const v = y / h;
      const wv = Math.exp(-((u * 3.2) ** 2)) * (0.65 + 0.35 * Math.sin(v * 5 + 1.3)) * amt;
      if (wv < 0.004) continue;
      const i = (y * w + x) * 4;
      data[i] = 255 - (255 - data[i]) * (1 - (cr / 255) * wv);
      data[i + 1] = 255 - (255 - data[i + 1]) * (1 - (cg / 255) * wv);
      data[i + 2] = 255 - (255 - data[i + 2]) * (1 - (cb / 255) * wv);
    }
  }
}

// ---------- quadrinhos ----------
function lumaOf(d, N) { const L = new Float32Array(N); for (let p = 0; p < N; p++) L[p] = (0.299 * d[p * 4] + 0.587 * d[p * 4 + 1] + 0.114 * d[p * 4 + 2]) / 255; return L; }

// Contornos de tinta: Sobel na luminância suavizada, engrossados pela escala da imagem.
function inkLines(L, w, h, thr, D, thick = 1) {
  const N = w * h;
  const sm = new Float32Array(N), tmp = new Float32Array(N);
  const r = Math.max(1, Math.round(D / 700));
  boxBlurChannel(L, tmp, w, h, r);
  boxBlurChannel(tmp, sm, w, h, r);
  const e = new Float32Array(N);
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const p = y * w + x;
      const gx = -sm[p - w - 1] - 2 * sm[p - 1] - sm[p + w - 1] + sm[p - w + 1] + 2 * sm[p + 1] + sm[p + w + 1];
      const gy = -sm[p - w - 1] - 2 * sm[p - w] - sm[p - w + 1] + sm[p + w - 1] + 2 * sm[p + w] + sm[p + w + 1];
      e[p] = clamp01((Math.hypot(gx, gy) - thr) / (thr * 0.8));
    }
  }
  // Engrossa o traço (máximo numa janela pequena).
  const t = Math.max(0, Math.round((D / 1100) * thick));
  if (!t) return e;
  const out = new Float32Array(N);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let m = 0;
    for (let dy = -t; dy <= t; dy++) { const yy = y + dy; if (yy < 0 || yy >= h) continue; for (let dx = -t; dx <= t; dx++) { const xx = x + dx; if (xx < 0 || xx >= w) continue; const v = e[yy * w + xx]; if (v > m) m = v; } }
    out[y * w + x] = m;
  }
  return out;
}

// Retícula: cobertura de tinta (0..1) num ponto, para uma tela girada.
function dot(x, y, cov, cell, ang) {
  const c = Math.cos(ang), s = Math.sin(ang);
  const u = x * c + y * s, v = -x * s + y * c;
  const cu = (Math.floor(u / cell) + 0.5) * cell, cv = (Math.floor(v / cell) + 0.5) * cell;
  const d = Math.hypot(u - cu, v - cv);
  const R = cell * 0.62 * Math.sqrt(clamp01(cov));
  return clamp01(R - d + 0.5);
}

// Efeitos de HQ. k = intensidade (0–1). opts.lines (0–100): quanto traço
// (mais contornos e mais grossos); opts.dots (0–100): tamanho da retícula.
export const COMIC_FX = ['comic', 'popart', 'manga', 'halftone', 'ink', 'noirred', 'cel', 'sketch', 'retro', 'risograph', 'watercolor', 'woodcut', 'neon'];
export function comicFX(img, fx, k = 1, opts = {}) {
  const { width: w, height: h, data } = img;
  const N = w * h;
  const D = Math.max(w, h);
  const out = new Uint8ClampedArray(data);
  const L = lumaOf(data, N);
  const lq = clamp01((opts?.lines ?? 50) / 100), dq = clamp01((opts?.dots ?? 50) / 100);
  // Mais traço = limiar menor e linha mais grossa; retícula de 0,5× a 2×.
  const thrK = 1.7 - lq * 1.4, thick = 0.4 + lq * 1.6;
  const cell = Math.max(3, Math.round((D / 150) * (0.5 + dq * 1.5)));
  const lines0 = inkLines;
  // eslint-disable-next-line no-shadow
  const inkLinesK = (L2, w2, h2, thr, D2) => lines0(L2, w2, h2, thr * thrK, D2, thick);
  if (fx === 'comic' || fx === 'popart' || fx === 'noirred') {
    const lines = inkLinesK(L, w, h, fx === 'popart' ? 0.22 : 0.3, D);
    const lv = fx === 'popart' ? 3 : 5;
    for (let p = 0; p < N; p++) {
      const i = p * 4, x = p % w, y = (p / w) | 0;
      let r = data[i] / 255, g = data[i + 1] / 255, b = data[i + 2] / 255;
      if (fx === 'noirred') {
        // Preto e branco duro, só o vermelho fica.
        const red = clamp01((r - Math.max(g, b) - 0.18) * 3);
        const l = L[p] > 0.5 ? 1 : L[p] > 0.22 ? 0.55 : 0;
        r = l + (r - l) * red; g = l * (1 - red); b = l * (1 - red);
      } else {
        r = Math.round(r * (lv - 1)) / (lv - 1); g = Math.round(g * (lv - 1)) / (lv - 1); b = Math.round(b * (lv - 1)) / (lv - 1);
        if (fx === 'popart') {
          // Pontos Ben-Day nos tons médios.
          const cov = clamp01((0.75 - L[p]) * 1.3);
          const ink = dot(x, y, cov, cell, Math.PI / 12) * 0.55;
          r *= 1 - ink; g *= 1 - ink; b *= 1 - ink;
        } else if (L[p] < 0.4) {
          const ink = dot(x, y, (0.4 - L[p]) * 1.6, cell * 0.8, Math.PI / 4) * 0.35;
          r *= 1 - ink; g *= 1 - ink; b *= 1 - ink;
        }
      }
      const ln = 1 - lines[p];
      out[i] = data[i] + (r * ln * 255 - data[i]) * k;
      out[i + 1] = data[i + 1] + (g * ln * 255 - data[i + 1]) * k;
      out[i + 2] = data[i + 2] + (b * ln * 255 - data[i + 2]) * k;
    }
  } else if (fx === 'manga') {
    const lines = inkLinesK(L, w, h, 0.26, D);
    for (let p = 0; p < N; p++) {
      const i = p * 4, x = p % w, y = (p / w) | 0;
      const l = L[p];
      let v = l > 0.7 ? 1 : l > 0.3 ? 1 - dot(x, y, (0.7 - l) * 1.7, cell * 0.75, Math.PI / 4) : 0.06;
      v *= 1 - lines[p];
      for (let c = 0; c < 3; c++) out[i + c] = data[i + c] + (v * 255 - data[i + c]) * k;
    }
  } else if (fx === 'halftone') {
    // Quadricromia: ciano, magenta, amarelo e preto em telas giradas.
    for (let p = 0; p < N; p++) {
      const i = p * 4, x = p % w, y = (p / w) | 0;
      const r = data[i] / 255, g = data[i + 1] / 255, b = data[i + 2] / 255;
      const K = 1 - Math.max(r, g, b);
      const C = K < 1 ? (1 - r - K) / (1 - K) : 0, M = K < 1 ? (1 - g - K) / (1 - K) : 0, Y = K < 1 ? (1 - b - K) / (1 - K) : 0;
      const dc = dot(x, y, C, cell, 0.2618), dm = dot(x, y, M, cell, 1.309), dy = dot(x, y, Y, cell, 0), dk = dot(x, y, K, cell, 0.7854);
      const R = (1 - dc) * (1 - dk), G = (1 - dm) * (1 - dk), B = (1 - dy) * (1 - dk);
      out[i] = data[i] + (R * 255 - data[i]) * k;
      out[i + 1] = data[i + 1] + (G * 250 - data[i + 1]) * k;
      out[i + 2] = data[i + 2] + (B * 238 - data[i + 2]) * k;
    }
  } else if (fx === 'ink') {
    const lines = inkLinesK(L, w, h, 0.2, D);
    const sp = Math.max(3, Math.round(D / 220));
    for (let p = 0; p < N; p++) {
      const i = p * 4, x = p % w, y = (p / w) | 0;
      // Hachura diagonal nas sombras.
      const hatch = L[p] < 0.45 && ((x + y) % sp) < Math.max(1, sp * (0.45 - L[p]) * 1.4) ? 0.7 : 0;
      const hatch2 = L[p] < 0.22 && ((x - y + 4096 * sp) % sp) < Math.max(1, sp * 0.5) ? 0.7 : 0;
      const v = (1 - Math.max(lines[p], hatch, hatch2)) * 0.97 + 0.03;
      out[i] = data[i] + (v * 250 - data[i]) * k;
      out[i + 1] = data[i + 1] + (v * 246 - data[i + 1]) * k;
      out[i + 2] = data[i + 2] + (v * 236 - data[i + 2]) * k;
    }
  } else if (fx === 'cel') {
    // Animação (cel shading): poucas faixas de luz, cor preservada, contorno forte.
    const lines = inkLinesK(L, w, h, 0.26, D);
    const bands = 4;
    for (let p = 0; p < N; p++) {
      const i = p * 4, l = Math.max(0.02, L[p]);
      const q = Math.min(1, (Math.floor(l * bands) + 0.6) / bands);
      const f = q / l, ln = 1 - lines[p];
      for (let c = 0; c < 3; c++) {
        const v = clamp01((data[i + c] / 255) * f);
        // Mais saturação: afasta do cinza.
        const sv = clamp01(q + (v - q) * 1.35);
        out[i + c] = data[i + c] + (sv * ln * 255 - data[i + c]) * k;
      }
    }
  } else if (fx === 'sketch') {
    // Lápis: "subexposição" da luminância com a versão invertida desfocada.
    const inv = new Float32Array(N), bl = new Float32Array(N);
    for (let p = 0; p < N; p++) inv[p] = 1 - L[p];
    boxBlurChannel(inv, bl, w, h, Math.max(2, Math.round((D / 160) * (0.5 + lq))));
    for (let p = 0; p < N; p++) {
      const i = p * 4;
      let v = clamp01(L[p] / Math.max(0.02, 1 - bl[p]));
      v = v ** (1.2 + lq);
      out[i] = data[i] + (v * 248 - data[i]) * k;
      out[i + 1] = data[i + 1] + (v * 246 - data[i + 1]) * k;
      out[i + 2] = data[i + 2] + (v * 240 - data[i + 2]) * k;
    }
  } else if (fx === 'retro') {
    // HQ antiga: papel amarelado, cores gastas, retícula e registro desalinhado.
    const lines = inkLinesK(L, w, h, 0.3, D);
    const off = Math.max(1, Math.round(D / 600));
    for (let p = 0; p < N; p++) {
      const i = p * 4, x = p % w, y = (p / w) | 0;
      const j = (y * w + Math.min(w - 1, x + off)) * 4;
      let r = data[j] / 255, g = data[i + 1] / 255, b = data[i + 2] / 255;
      const m = (r + g + b) / 3;
      r = m + (r - m) * 0.7; g = m + (g - m) * 0.7; b = m + (b - m) * 0.6;
      r = Math.round(r * 4) / 4; g = Math.round(g * 4) / 4; b = Math.round(b * 4) / 4;
      const ink = dot(x, y, clamp01((0.7 - L[p]) * 1.2), cell, Math.PI / 4) * 0.4;
      const ln = 1 - lines[p];
      r = (0.94 * (1 - ink) * r + 0.06) * ln; g = (0.9 * (1 - ink) * g + 0.07) * ln; b = (0.74 * (1 - ink) * b + 0.06) * ln;
      out[i] = data[i] + (r * 255 - data[i]) * k;
      out[i + 1] = data[i + 1] + (g * 255 - data[i + 1]) * k;
      out[i + 2] = data[i + 2] + (b * 255 - data[i + 2]) * k;
    }
  } else if (fx === 'risograph') {
    // Risografia: duas tintas (rosa e azul) em retículas, levemente desalinhadas.
    const off = Math.max(1, Math.round(D / 500));
    const pink = [1, 0.28, 0.69], blue = [0, 0.47, 0.75];
    for (let p = 0; p < N; p++) {
      const i = p * 4, x = p % w, y = (p / w) | 0;
      const r = data[i] / 255, b = data[i + 2] / 255;
      const lp = L[Math.min(N - 1, p + off)];
      const covP = clamp01((1 - lp) * 0.9 + (r - b) * 0.4), covB = clamp01((1 - L[p]) * 0.9 + (b - r) * 0.4);
      const dp = dot(x + off, y, covP, cell * 0.8, 0.26), db = dot(x, y, covB, cell * 0.8, 1.31);
      for (let c = 0; c < 3; c++) {
        const v = (1 - dp * (1 - pink[c])) * (1 - db * (1 - blue[c])) * 0.97 + 0.02;
        out[i + c] = data[i + c] + (v * 255 - data[i + c]) * k;
      }
    }
  } else if (fx === 'watercolor') {
    // Aquarela: cor desfocada em poucas manchas, borda mais escura e papel.
    const R2 = new Float32Array(N), G2 = new Float32Array(N), B2 = new Float32Array(N), t1 = new Float32Array(N);
    for (let p = 0; p < N; p++) { R2[p] = data[p * 4]; G2[p] = data[p * 4 + 1]; B2[p] = data[p * 4 + 2]; }
    const rad = Math.max(1, Math.round((D / 320) * (0.6 + dq)));
    boxBlurChannel(R2, t1, w, h, rad); R2.set(t1); boxBlurChannel(G2, t1, w, h, rad); G2.set(t1); boxBlurChannel(B2, t1, w, h, rad); B2.set(t1);
    const lines = inkLinesK(L, w, h, 0.34, D);
    let seed = 9; const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
    const lv = 7;
    for (let p = 0; p < N; p++) {
      const i = p * 4;
      const paper = 0.96 + rnd() * 0.04, edge = 1 - lines[p] * 0.35;
      const q = (v) => (Math.round((v / 255) * (lv - 1)) / (lv - 1)) * 0.85 + (v / 255) * 0.15;
      out[i] = data[i] + (clamp01(q(R2[p]) * edge * paper + 0.03) * 255 - data[i]) * k;
      out[i + 1] = data[i + 1] + (clamp01(q(G2[p]) * edge * paper + 0.03) * 255 - data[i + 1]) * k;
      out[i + 2] = data[i + 2] + (clamp01(q(B2[p]) * edge * paper + 0.02) * 255 - data[i + 2]) * k;
    }
  } else if (fx === 'woodcut') {
    // Gravura: linhas paralelas que engrossam nas sombras, em preto sobre papel.
    const lines = inkLinesK(L, w, h, 0.24, D);
    const per = Math.max(3, cell * 0.9);
    for (let p = 0; p < N; p++) {
      const i = p * 4, x = p % w, y = (p / w) | 0;
      const wave = Math.sin((y + Math.sin(x / (per * 6)) * per * 0.8) * (Math.PI * 2 / per)) * 0.5 + 0.5;
      let v = wave < L[p] * 1.1 - 0.05 ? 1 : 0;
      v = Math.min(v, 1 - lines[p]);
      out[i] = data[i] + ((v * 0.92 + 0.04) * 248 - data[i]) * k;
      out[i + 1] = data[i + 1] + ((v * 0.92 + 0.04) * 240 - data[i + 1]) * k;
      out[i + 2] = data[i + 2] + ((v * 0.92 + 0.04) * 226 - data[i + 2]) * k;
    }
  } else if (fx === 'neon') {
    // Neon: fundo escuro e contornos que brilham na cor de cada lugar.
    const lines = inkLinesK(L, w, h, 0.18, D);
    const glow = new Float32Array(N);
    boxBlurChannel(lines, glow, w, h, Math.max(2, Math.round(D / 300)));
    for (let p = 0; p < N; p++) {
      const i = p * 4;
      const r = data[i] / 255, g = data[i + 1] / 255, b = data[i + 2] / 255;
      const mx = Math.max(r, g, b, 0.05);
      const e = clamp01(lines[p] * 1.2 + glow[p] * 1.6);
      for (let c = 0; c < 3; c++) {
        const hue = [r, g, b][c] / mx;
        const v = clamp01(([r, g, b][c] * 0.12) + e * (0.35 + hue * 0.75));
        out[i + c] = data[i + c] + (v * 255 - data[i + c]) * k;
      }
    }
  }
  return { width: w, height: h, data: out };
}
