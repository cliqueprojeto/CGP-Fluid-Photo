// Modo Revelação: controles fotográficos avançados. Ficam em adjust.dev e só
// existem depois do primeiro ajuste feito nesse modo; os ajustes básicos (luz e
// cor) são os mesmos do modo Simples.
//
// dev = {
//   pc:    { highlights, lights, darks, shadows, s1, s2, s3 }   curva paramétrica
//   curve: { rgb, r, g, b }                                     curvas de pontos [[x,y]…] (0–1)
//   hsl:   { hue: [8], sat: [8], lum: [8] }                     mixer por faixa de cor
//   bw:    { on, mix: [8] }                                     preto e branco com mistura
//   grade: { shadows, mids, highs, global: { h, s, l }, blend, balance }
//   texture, dehaze, sharpRadius, sharpDetail, sharpMask, nrLum, nrColor,
//   vigMid, vigRound, vigFeather, vigHigh, grainSize, grainRough
//   masks: [{ id, name, on, amount, adj: {…}, parts: [part…] }]
//   part:  { id, kind, mode: 'add'|'subtract'|'intersect', invert, on, … }
//          kind 'linear' (x0,y0,x1,y1), 'radial' (cx,cy,rx,ry,rot,feather),
//          'brush' (strokes), 'luminance' (lo,hi,feather), 'color' (color,tol,feather),
//          'ai' (ai: subject|sky|background|object|describe|people, query, raster)
//   Máscaras antigas (sem parts) valem como uma parte só.
// }

import { lensActive } from './lens.js';
export const BANDS = ['red', 'orange', 'yellow', 'green', 'aqua', 'blue', 'purple', 'magenta'];
export const BAND_HUES = [0, 30, 60, 120, 180, 225, 270, 315];
export const BAND_COLORS = ['#ff453a', '#ff9f0a', '#ffd60a', '#30d158', '#40c8e0', '#0a84ff', '#8e5cf7', '#ff2d92'];
export const LOCAL_KEYS = ['exposure', 'contrast', 'highlights', 'shadows', 'whites', 'blacks', 'temperature', 'tint', 'saturation', 'clarity', 'dehaze'];
export const IDENT = [[0, 0], [1, 1]];

export function devDefaults() {
  return {
    pc: { highlights: 0, lights: 0, darks: 0, shadows: 0, s1: 25, s2: 50, s3: 75 },
    curve: { rgb: IDENT.map((p) => [...p]), r: IDENT.map((p) => [...p]), g: IDENT.map((p) => [...p]), b: IDENT.map((p) => [...p]) },
    hsl: { hue: Array(8).fill(0), sat: Array(8).fill(0), lum: Array(8).fill(0) },
    bw: { on: false, mix: [-10, 0, 20, -20, -20, -30, -10, 10] },
    grade: { shadows: { h: 220, s: 0, l: 0 }, mids: { h: 40, s: 0, l: 0 }, highs: { h: 45, s: 0, l: 0 }, global: { h: 30, s: 0, l: 0 }, blend: 50, balance: 0 },
    texture: 0, dehaze: 0,
    sharpRadius: 10, sharpDetail: 25, sharpMask: 0,
    nrLum: 0, nrColor: 0,
    vigMid: 50, vigRound: 0, vigFeather: 50, vigHigh: 0,
    grainSize: 25, grainRough: 50,
    masks: [],
  };
}

const isIdentCurve = (c) => !c || (c.length === 2 && c[0][0] === 0 && c[0][1] === 0 && c[1][0] === 1 && c[1][1] === 1);
const zero = (a) => !a || a.every((v) => !v);

// Neutro = não muda a imagem (parâmetros de forma, como raio ou tamanho, não contam).
export function isDevNeutral(dev) {
  if (!dev) return true;
  const pc = dev.pc || {};
  if (pc.highlights || pc.lights || pc.darks || pc.shadows) return false;
  if (dev.curve && !['rgb', 'r', 'g', 'b'].every((k) => isIdentCurve(dev.curve[k]))) return false;
  if (dev.hsl && !(zero(dev.hsl.hue) && zero(dev.hsl.sat) && zero(dev.hsl.lum))) return false;
  if (dev.bw?.on) return false;
  const g = dev.grade;
  if (g && ['shadows', 'mids', 'highs', 'global'].some((k) => g[k]?.s || g[k]?.l)) return false;
  if (dev.texture || dev.dehaze || dev.nrLum || dev.nrColor) return false;
  if (lensActive(dev.lens)) return false;
  if (dev.masks?.some((m) => m.on !== false && Object.values(m.adj || {}).some(Boolean))) return false;
  return true;
}

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const smooth = (t) => { t = clamp01(t); return t * t * (3 - 2 * t); };

// Curva paramétrica: quatro regiões separadas por três divisórias móveis.
export function paramCurveLUT(pc) {
  const lut = new Float32Array(256);
  const s1 = (pc.s1 ?? 25) / 100, s2 = (pc.s2 ?? 50) / 100, s3 = (pc.s3 ?? 75) / 100;
  const regions = [[0, s1, pc.shadows], [s1 * 0.5, s2, pc.darks], [s2, s3 + (1 - s3) * 0.5, pc.lights], [s3, 1, pc.highlights]];
  let prev = 0;
  for (let i = 0; i < 256; i++) {
    const x = i / 255;
    let y = x;
    for (const [a, b, v] of regions) {
      if (!v) continue;
      const c = (a + b) / 2, half = Math.max(0.05, (b - a) / 2 + 0.12);
      const t = 1 - Math.min(1, Math.abs(x - c) / half);
      y += (v / 100) * 0.22 * t * t * (3 - 2 * t) * Math.sin(Math.PI * clamp01(x * 0.98 + 0.01));
    }
    y = clamp01(y);
    // Monótona por construção: nunca inverte os tons.
    if (y < prev) y = prev;
    prev = y;
    lut[i] = y;
  }
  return lut;
}

// Matiz em graus → vetor de cor com luminância zero (para tingir).
function tintVector(hDeg) {
  const h = (((hDeg % 360) + 360) % 360) / 60;
  const c = 1, x = c * (1 - Math.abs((h % 2) - 1));
  let r = 0, g = 0, b = 0;
  if (h < 1) [r, g, b] = [c, x, 0]; else if (h < 2) [r, g, b] = [x, c, 0]; else if (h < 3) [r, g, b] = [0, c, x];
  else if (h < 4) [r, g, b] = [0, x, c]; else if (h < 5) [r, g, b] = [x, 0, c]; else [r, g, b] = [c, 0, x];
  const l = 0.299 * r + 0.587 * g + 0.114 * b;
  return [r - l, g - l, b - l];
}

// Pesos das duas faixas vizinhas para uma matiz (somam 1).
function bandPair(hDeg) {
  let i = 7;
  for (let k = 0; k < 8; k++) if (hDeg >= BAND_HUES[k]) i = k;
  const a = BAND_HUES[i], b = i === 7 ? 360 : BAND_HUES[i + 1];
  const t = (hDeg - a) / (b - a);
  return [i, (i + 1) % 8, t];
}

function hsl2rgb(h, s, l, out) {
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const hp = (((h % 360) + 360) % 360) / 60;
  const x = c * (1 - Math.abs((hp % 2) - 1));
  let r = 0, g = 0, b = 0;
  if (hp < 1) [r, g, b] = [c, x, 0]; else if (hp < 2) [r, g, b] = [x, c, 0]; else if (hp < 3) [r, g, b] = [0, c, x];
  else if (hp < 4) [r, g, b] = [0, x, c]; else if (hp < 5) [r, g, b] = [x, 0, c]; else [r, g, b] = [c, 0, x];
  const m = l - c / 2;
  out[0] = r + m; out[1] = g + m; out[2] = b + m;
}

// ---------- máscaras locais ----------
const brushCache = new Map();
function brushMask(m, w, h) {
  const key = `${m.id}|${w}x${h}|${JSON.stringify(m.strokes)}`;
  if (brushCache.has(key)) return brushCache.get(key);
  const c = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(w, h) : Object.assign(document.createElement('canvas'), { width: w, height: h });
  const x = c.getContext('2d', { willReadFrequently: true });
  x.lineCap = 'round'; x.lineJoin = 'round';
  for (const s of m.strokes || []) {
    const r = Math.max(1, (s.size * w) / 2);
    const feather = (s.feather ?? 50) / 100;
    x.globalCompositeOperation = s.erase ? 'destination-out' : 'source-over';
    x.filter = feather > 0.02 ? `blur(${r * feather * 0.5}px)` : 'none';
    x.strokeStyle = `rgba(255,255,255,${s.flow ?? 1})`;
    x.lineWidth = r * 2 * (1 - feather * 0.35);
    x.beginPath();
    // Curvas pelos pontos médios: o traço segue a mão sem quinas.
    const P = s.points;
    x.moveTo(P[0][0] * w, P[0][1] * h);
    for (let i = 1; i < P.length - 1; i++) x.quadraticCurveTo(P[i][0] * w, P[i][1] * h, ((P[i][0] + P[i + 1][0]) / 2) * w, ((P[i][1] + P[i + 1][1]) / 2) * h);
    if (P.length > 1) x.lineTo(P[P.length - 1][0] * w, P[P.length - 1][1] * h);
    else x.lineTo(P[0][0] * w + 0.01, P[0][1] * h);
    x.stroke();
  }
  const d = x.getImageData(0, 0, w, h).data;
  const out = new Float32Array(w * h);
  for (let i = 0; i < out.length; i++) out[i] = d[i * 4 + 3] / 255;
  if (brushCache.size > 12) brushCache.delete(brushCache.keys().next().value);
  brushCache.set(key, out);
  return out;
}

// Peso de uma parte (0–1) num pixel: coordenadas da imagem e a cor (0–1).
function partFn(m, w, h) {
  let f = () => 0;
  if (m.kind === 'linear') {
    const x0 = m.x0 * w, y0 = m.y0 * h, x1 = m.x1 * w, y1 = m.y1 * h;
    const dx = x1 - x0, dy = y1 - y0, L2 = dx * dx + dy * dy || 1;
    f = (x, y) => smooth(1 - ((x - x0) * dx + (y - y0) * dy) / L2);
  } else if (m.kind === 'radial') {
    const cx = m.cx * w, cy = m.cy * h, rx = Math.max(1, m.rx * w), ry = Math.max(1, m.ry * h);
    const c = Math.cos(-(m.rot || 0)), s = Math.sin(-(m.rot || 0));
    const fe = clamp01((m.feather ?? 50) / 100);
    f = (x, y) => {
      const lx = (x - cx) * c - (y - cy) * s, ly = (x - cx) * s + (y - cy) * c;
      const d = Math.sqrt((lx / rx) ** 2 + (ly / ry) ** 2);
      return d <= 1 - fe ? 1 : d >= 1 ? 0 : smooth((1 - d) / Math.max(1e-3, fe));
    };
  } else if (m.kind === 'brush') {
    const a = brushMask(m, w, h);
    f = (x, y) => a[(y | 0) * w + (x | 0)];
  } else if (m.kind === 'ai') {
    // Contorno da IA guardado em resolução reduzida; amostra proporcional.
    const R = m.raster;
    if (R?.data?.length === R.w * R.h) {
      const sx = R.w / w, sy = R.h / h, D = R.data;
      f = (x, y) => D[Math.min(R.h - 1, (y * sy) | 0) * R.w + Math.min(R.w - 1, (x * sx) | 0)] / 255;
    }
  } else if (m.kind === 'luminance') {
    const lo = (m.lo ?? 50) / 100, hi = (m.hi ?? 100) / 100, fe = Math.max(0.004, ((m.feather ?? 30) / 100) * 0.5);
    f = (x, y, r, g, b) => {
      const l = 0.299 * r + 0.587 * g + 0.114 * b;
      return l < lo ? smooth(1 - (lo - l) / fe) : l > hi ? smooth(1 - (l - hi) / fe) : 1;
    };
  } else if (m.kind === 'color' && m.color) {
    // Distância em luma/croma (YCbCr): a cor escolhida e as parecidas.
    const [cr, cg, cb] = m.color;
    const ty = 0.299 * cr + 0.587 * cg + 0.114 * cb, tu = cb - ty, tv = cr - ty;
    const tol = 0.03 + ((m.tol ?? 30) / 100) * 0.35, fe = Math.max(0.01, ((m.feather ?? 40) / 100) * 0.3);
    f = (x, y, r, g, b) => {
      const yy = 0.299 * r + 0.587 * g + 0.114 * b;
      const d = Math.hypot(b - yy - tu, r - yy - tv) + Math.abs(yy - ty) * 0.35;
      return d <= tol ? 1 : d >= tol + fe ? 0 : smooth(1 - (d - tol) / fe);
    };
  }
  return m.invert ? (x, y, r, g, b) => 1 - f(x, y, r, g, b) : f;
}

// Peso da máscara: as partes se somam, subtraem ou cruzam, na ordem.
function maskFn(m, w, h) {
  if (!m.parts) return partFn(m, w, h);
  const fns = m.parts.filter((p) => p.on !== false).map((p) => [p.mode || 'add', partFn(p, w, h)]);
  if (!fns.length) return () => 0;
  if (fns.length === 1) return fns[0][1];
  return (x, y, r, g, b) => {
    let v = fns[0][1](x, y, r, g, b);
    for (let i = 1; i < fns.length; i++) {
      const [mode, f] = fns[i];
      const q = f(x, y, r, g, b);
      if (mode === 'subtract') v *= 1 - q; else if (mode === 'intersect') v *= q; else if (q > v) v = q;
    }
    return v;
  };
}
// Usa cor? Então a sobreposição precisa dos pixels da foto.
export const maskNeedsColor = (m) => (m.parts || [m]).some((p) => p.kind === 'luminance' || p.kind === 'color');

// Pesos de uma máscara numa grade w×h (para a sobreposição no palco). rgba: os
// pixels da foto na mesma grade, para as partes por cor e luminância.
export function maskWeights(m, w, h, rgba) {
  const fn = maskFn(m, w, h);
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x;
    out[i] = rgba ? fn(x, y, rgba[i * 4] / 255, rgba[i * 4 + 1] / 255, rgba[i * 4 + 2] / 255) : fn(x, y, 0.5, 0.5, 0.5);
  }
  return out;
}

// Tudo o que o laço de pixels precisa, calculado uma vez por imagem.
export function prepareDev(dev, w, h) {
  if (!dev) return null;
  const pcOn = dev.pc && (dev.pc.highlights || dev.pc.lights || dev.pc.darks || dev.pc.shadows);
  const cv = dev.curve || {};
  const g = dev.grade || {};
  const regions = ['shadows', 'mids', 'highs', 'global'].map((k) => {
    const r = g[k] || {};
    return r.s || r.l ? { v: tintVector(r.h || 0), s: (r.s || 0) / 100, l: (r.l || 0) / 100 } : null;
  });
  const hslOn = dev.hsl && !(zero(dev.hsl.hue) && zero(dev.hsl.sat) && zero(dev.hsl.lum));
  const masks = (dev.masks || []).filter((m) => m.on !== false && Object.values(m.adj || {}).some(Boolean)).map((m) => ({
    fn: maskFn(m, w, h), amt: (m.amount ?? 100) / 100,
    a: Object.fromEntries(LOCAL_KEYS.map((k) => [k, (m.adj?.[k] || 0) / 100])),
  }));
  return {
    pc: pcOn ? paramCurveLUT(dev.pc) : null,
    curve: ['rgb', 'r', 'g', 'b'].some((k) => !isIdentCurve(cv[k])) ? cv : null,
    hsl: hslOn ? dev.hsl : null,
    bw: dev.bw?.on ? dev.bw.mix : null,
    grade: regions.some(Boolean) ? { regions, blend: (g.blend ?? 50) / 100, pivot: 0.5 - (g.balance || 0) / 250 } : null,
    masks: masks.length ? masks : null,
    localClarity: masks.some((m) => m.a.clarity),
    tmp: [0, 0, 0],
  };
}

// Cor de um pixel (0–1, já com os ajustes básicos). curveAt/curveLUT vêm de adjust.js.
export function devPixel(D, rgb, x, y, blurLarge, l0, curveLUT, curveAt) {
  let [r, g, b] = rgb;
  if (D.masks) {
    const r0 = D.or ?? r, g0 = D.og ?? g, b0 = D.ob ?? b;
    for (const m of D.masks) {
      const wgt = m.fn(x, y, r0, g0, b0) * m.amt;
      if (wgt < 0.002) continue;
      const a = m.a;
      if (a.exposure) { const k = 2 ** (a.exposure * 2 * wgt); r *= k; g *= k; b *= k; }
      if (a.contrast) { const cf = 1 + a.contrast * wgt * (a.contrast > 0 ? 1.2 : 0.7); r = (r - 0.5) * cf + 0.5; g = (g - 0.5) * cf + 0.5; b = (b - 0.5) * cf + 0.5; }
      if (a.highlights || a.shadows || a.whites || a.blacks) {
        const l = 0.299 * r + 0.587 * g + 0.114 * b;
        const hm = clamp01((l - 0.45) / 0.55), sm = clamp01((0.55 - l) / 0.55);
        const k = (a.highlights * hm * hm * 0.45 + a.shadows * sm * sm * 0.55 + a.whites * 0.25 * l * l + a.blacks * 0.25 * (1 - l) * (1 - l)) * wgt;
        r += k; g += k; b += k;
      }
      if (a.temperature) { r += a.temperature * 0.14 * wgt; b -= a.temperature * 0.14 * wgt; }
      if (a.tint) { g -= a.tint * 0.11 * wgt; r += a.tint * 0.04 * wgt; b += a.tint * 0.04 * wgt; }
      if (a.clarity && blurLarge) { const d = ((l0 - blurLarge) / 255) * a.clarity * 1.1 * wgt; r += d; g += d; b += d; }
      if (a.dehaze) {
        // Positivo tira a névoa (afasta do véu claro); negativo acrescenta.
        const k = a.dehaze * 0.3 * wgt;
        if (k > 0) { r = (r - 0.85 * k) / (1 - k); g = (g - 0.85 * k) / (1 - k); b = (b - 0.85 * k) / (1 - k); }
        else { r = r * (1 + k) - 0.85 * k; g = g * (1 + k) - 0.85 * k; b = b * (1 + k) - 0.85 * k; }
      }
      if (a.saturation) { const l = 0.299 * r + 0.587 * g + 0.114 * b; const k = 1 + a.saturation * wgt; r = l + (r - l) * k; g = l + (g - l) * k; b = l + (b - l) * k; }
    }
  }
  if (D.hsl || D.bw) {
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b), c = mx - mn;
    let hue = 0;
    if (c > 1e-5) {
      if (mx === r) hue = 60 * (((g - b) / c) % 6); else if (mx === g) hue = 60 * ((b - r) / c + 2); else hue = 60 * ((r - g) / c + 4);
      if (hue < 0) hue += 360;
    }
    const [i, j, t] = bandPair(hue);
    if (D.bw) {
      const base = 0.299 * r + 0.587 * g + 0.114 * b;
      const k = ((1 - t) * D.bw[i] + t * D.bw[j]) / 100;
      const v = base + k * c * 0.75;
      r = g = b = v;
    } else if (c > 1e-5) {
      const H = D.hsl;
      const dh = ((1 - t) * H.hue[i] + t * H.hue[j]) * 0.3;
      const ds = ((1 - t) * H.sat[i] + t * H.sat[j]) / 100;
      const dl = ((1 - t) * H.lum[i] + t * H.lum[j]) / 100;
      let l = (mx + mn) / 2;
      let s = c / (1 - Math.abs(2 * l - 1) || 1e-5);
      s = clamp01(s * (1 + ds));
      l = clamp01(l + dl * 0.3 * Math.min(1, c * 2.5));
      hsl2rgb(hue + dh, s, l, D.tmp);
      [r, g, b] = D.tmp;
    }
  }
  if (D.pc) { r = curveAt(D.pc, r); g = curveAt(D.pc, g); b = curveAt(D.pc, b); }
  if (D.curve) {
    const cv = D.curve;
    if (!isIdentCurve(cv.rgb)) { const L = curveLUT(cv.rgb); r = curveAt(L, r); g = curveAt(L, g); b = curveAt(L, b); }
    if (!isIdentCurve(cv.r)) r = curveAt(curveLUT(cv.r), r);
    if (!isIdentCurve(cv.g)) g = curveAt(curveLUT(cv.g), g);
    if (!isIdentCurve(cv.b)) b = curveAt(curveLUT(cv.b), b);
  }
  if (D.grade) {
    const { regions, blend, pivot } = D.grade;
    const l = clamp01(0.299 * r + 0.587 * g + 0.114 * b);
    const soft = 0.35 + blend * 0.9;
    const ws = smooth((pivot - l) / (pivot * soft) + 0.15), wh = smooth((l - pivot) / ((1 - pivot) * soft) + 0.15);
    const wm = clamp01(1 - ws - wh);
    const W = [ws, wm, wh, 1];
    let dr = 0, dg = 0, db = 0, dl = 0;
    for (let k = 0; k < 4; k++) {
      const R = regions[k];
      if (!R) continue;
      const amt = R.s * W[k] * 0.55;
      dr += R.v[0] * amt; dg += R.v[1] * amt; db += R.v[2] * amt;
      dl += R.l * W[k] * 0.22;
    }
    r += dr + dl; g += dg + dl; b += db + dl;
  }
  rgb[0] = r; rgb[1] = g; rgb[2] = b;
}

// ---------- passadas sobre a imagem inteira ----------
function boxBlur(src, dst, w, h, r) {
  const tmp = new Float32Array(w * h);
  const inv = 1 / (2 * r + 1);
  for (let y = 0; y < h; y++) {
    const row = y * w;
    let acc = 0;
    for (let x = -r; x <= r; x++) acc += src[row + Math.min(w - 1, Math.max(0, x))];
    for (let x = 0; x < w; x++) { tmp[row + x] = acc * inv; acc += src[row + Math.min(w - 1, x + r + 1)] - src[row + Math.max(0, x - r)]; }
  }
  for (let x = 0; x < w; x++) {
    let acc = 0;
    for (let y = -r; y <= r; y++) acc += tmp[Math.min(h - 1, Math.max(0, y)) * w + x];
    for (let y = 0; y < h; y++) { dst[y * w + x] = acc * inv; acc += tmp[Math.min(h - 1, y + r + 1) * w + x] - tmp[Math.max(0, y - r) * w + x]; }
  }
}
export function blurF(src, w, h, r, passes = 2) {
  let cur = src;
  for (let p = 0; p < passes; p++) { const out = new Float32Array(w * h); boxBlur(cur, out, w, h, r); cur = out; }
  return cur;
}

// Remover névoa (canal escuro, como na literatura de desembaçamento); negativo acrescenta névoa.
export function dehaze(data, w, h, amount, scale) {
  const n = w * h;
  const dark = new Float32Array(n);
  let hist = new Uint32Array(256);
  for (let i = 0, j = 0; i < n; i++, j += 4) {
    const m = Math.min(data[j], data[j + 1], data[j + 2]);
    dark[i] = m / 255;
    hist[Math.round(0.299 * data[j] + 0.587 * data[j + 1] + 0.114 * data[j + 2])]++;
  }
  // Luz atmosférica: o brilho dos 0,5% mais claros.
  let acc = 0, A = 1;
  for (let v = 255; v >= 0; v--) { acc += hist[v]; if (acc >= n * 0.005) { A = Math.max(0.6, v / 255); break; } }
  hist = null;
  const db = blurF(dark, w, h, Math.max(3, Math.round(18 * scale)), 2);
  const k = Math.max(-1, Math.min(1, amount));
  for (let i = 0, j = 0; i < n; i++, j += 4) {
    if (k > 0) {
      const tr = Math.max(0.25, 1 - 0.92 * k * Math.min(db[i], dark[i] + 0.08) / A);
      for (let c = 0; c < 3; c++) { const I = data[j + c] / 255; data[j + c] = Math.max(0, Math.min(255, ((I - A) / tr + A) * 255)); }
    } else {
      const hz = -k * 0.55 * (0.4 + 0.6 * db[i]);
      for (let c = 0; c < 3; c++) data[j + c] = data[j + c] * (1 - hz) + A * 255 * 0.92 * hz;
    }
  }
}

// Nitidez (quantidade, raio, detalhe, máscara de bordas) e redução de ruído.
export function detailPass(img, dev, sharp, scale) {
  const { width: w, height: h, data } = img;
  const n = w * h;
  const nrL = (dev.nrLum || 0) / 100, nrC = (dev.nrColor || 0) / 100;
  if (!(sharp > 0) && !nrL && !nrC) return;
  const Y = new Float32Array(n), Cb = nrC ? new Float32Array(n) : null, Cr = nrC ? new Float32Array(n) : null;
  for (let i = 0, j = 0; i < n; i++, j += 4) {
    const r = data[j], g = data[j + 1], b = data[j + 2];
    Y[i] = 0.299 * r + 0.587 * g + 0.114 * b;
    if (Cb) { Cb[i] = b - Y[i]; Cr[i] = r - Y[i]; }
  }
  const Y0 = Float32Array.from(Y);
  if (nrL) {
    const bl = blurF(Y, w, h, Math.max(1, Math.round((1 + nrL * 3) * scale)), 2);
    for (let i = 0; i < n; i++) {
      const d = Y[i] - bl[i];
      // Preserva bordas: só suaviza onde a diferença é pequena (ruído).
      const edge = Math.min(1, Math.abs(d) / (6 + 30 * (1 - nrL)));
      Y[i] += (bl[i] - Y[i]) * nrL * (1 - edge * edge);
    }
  }
  let cb2 = null, cr2 = null;
  if (nrC) { const r = Math.max(1, Math.round((2 + nrC * 6) * scale)); cb2 = blurF(Cb, w, h, r, 2); cr2 = blurF(Cr, w, h, r, 2); }
  if (sharp > 0) {
    const radius = Math.max(0.5, ((dev.sharpRadius ?? 10) / 10) * scale);
    const bl = blurF(Y, w, h, Math.max(1, Math.round(radius)), radius < 1.5 ? 1 : 2);
    const detail = (dev.sharpDetail ?? 25) / 100;
    const maskT = (dev.sharpMask || 0) / 100;
    let edges = null;
    if (maskT > 0) {
      edges = new Float32Array(n);
      for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
        const i = y * w + x;
        edges[i] = Math.hypot(bl[i + 1] - bl[i - 1], bl[i + w] - bl[i - w]);
      }
    }
    for (let i = 0; i < n; i++) {
      let d = Y[i] - bl[i];
      // Detalhe baixo contém os halos: limita a diferença.
      const lim = 6 + detail * 60;
      if (d > lim) d = lim + (d - lim) * detail; else if (d < -lim) d = -lim + (d + lim) * detail;
      let k = sharp * 1.8;
      if (edges) k *= smooth((edges[i] - maskT * 22) / (4 + maskT * 10));
      Y[i] += d * k;
    }
  }
  for (let i = 0, j = 0; i < n; i++, j += 4) {
    const dy = Y[i] - Y0[i];
    if (Cb) {
      const cb = Cb[i] + (cb2[i] - Cb[i]) * nrC, cr = Cr[i] + (cr2[i] - Cr[i]) * nrC;
      const yy = Y[i];
      const r = cr + yy, b = cb + yy, g = (yy - 0.299 * r - 0.114 * b) / 0.587;
      data[j] = r; data[j + 1] = g; data[j + 2] = b;
    } else { data[j] += dy; data[j + 1] += dy; data[j + 2] += dy; }
  }
}

// Vinheta pós-recorte (ponto médio, arredondamento, difusão, prioridade de realces)
// e granulação independente da resolução (tamanho e aspereza).
export function finishPass(img, dev, vignette, grain, scale) {
  const { width: w, height: h, data } = img;
  const vig = vignette / 100, gr = grain / 100;
  if (!vig && !gr) return;
  const cx = w / 2, cy = h / 2;
  const round = (dev.vigRound || 0) / 100;
  const mid = (dev.vigMid ?? 50) / 100, feather = (dev.vigFeather ?? 50) / 100, hi = (dev.vigHigh || 0) / 100;
  const pw = round < 0 ? 2 + -round * 6 : 2;
  const ax = round > 0 ? 1 + (Math.min(w, h) / Math.max(w, h) - 1) * round * (w >= h ? 1 : 0) : 1;
  const ay = round > 0 ? 1 + (Math.min(w, h) / Math.max(w, h) - 1) * round * (h > w ? 1 : 0) : 1;
  const start = 0.15 + mid * 0.75, span = 0.12 + feather * 0.9;
  // Grão: ruído de valor numa grade fixa em pixels da imagem original.
  const cell = Math.max(0.6, (1 + ((dev.grainSize ?? 25) / 100) * 3.5) * scale);
  const rough = (dev.grainRough ?? 50) / 100;
  const hash = (ix, iy) => { let t = (ix * 374761393 + iy * 668265263) | 0; t = Math.imul(t ^ (t >>> 13), 1274126177); return ((t ^ (t >>> 16)) >>> 0) / 4294967296 - 0.5; };
  for (let y = 0, j = 0; y < h; y++) {
    const ny = Math.abs((y - cy) / cy) / ay;
    const gy = y / cell, iy0 = Math.floor(gy), fy = gy - iy0;
    for (let x = 0; x < w; x++, j += 4) {
      let r = data[j] / 255, g = data[j + 1] / 255, b = data[j + 2] / 255;
      if (vig) {
        const nx = Math.abs((x - cx) / cx) / ax;
        const d = (nx ** pw + ny ** pw) ** (1 / pw) / Math.SQRT2 ** (2 / pw);
        const f = smooth((d - start) / span);
        if (f > 0) {
          if (vig > 0) {
            const l = 0.299 * r + 0.587 * g + 0.114 * b;
            const k = 1 - vig * f * 0.9 * (1 - hi * l * l);
            r *= k; g *= k; b *= k;
          } else { const m = -vig * f * 0.85; r += (1 - r) * m; g += (1 - g) * m; b += (1 - b) * m; }
        }
      }
      if (gr) {
        const gx = x / cell, ix0 = Math.floor(gx), fx = gx - ix0;
        const n00 = hash(ix0, iy0), n10 = hash(ix0 + 1, iy0), n01 = hash(ix0, iy0 + 1), n11 = hash(ix0 + 1, iy0 + 1);
        let nz = (n00 * (1 - fx) + n10 * fx) * (1 - fy) + (n01 * (1 - fx) + n11 * fx) * fy;
        nz = nz * (1 - rough * 0.6) + hash(x * 7 + 13, y * 11 + 5) * rough * 0.6;
        const l = 0.299 * r + 0.587 * g + 0.114 * b;
        const amt = gr * 0.34 * Math.sqrt(Math.max(0.05, l * (1 - l) * 4));
        r += nz * amt; g += nz * amt; b += nz * amt;
      }
      data[j] = r * 255; data[j + 1] = g * 255; data[j + 2] = b * 255;
    }
  }
}

// Balanço de branco pelo conta-gotas: temperatura e matiz que neutralizam a cor.
export function neutralWB(rgb) {
  const [r, g, b] = rgb.map((v) => v / 255);
  const tt = (b - r) / 0.24;
  const r2 = r + 0.12 * tt, b2 = b - 0.12 * tt;
  const u = (g - (r2 + b2) / 2) / 0.14;
  return { temperature: Math.round(Math.max(-100, Math.min(100, tt * 100))), tint: Math.round(Math.max(-100, Math.min(100, u * 100))) };
}

// Predefinições de revelação (valores; a intensidade as escala de 0 a 200%).
export const DEV_PRESETS = [
  { id: 'golden_hour', a: { temperature: 24, tint: 6, vibrance: 18, highlights: -18, shadows: 16 }, dev: { grade: { highs: { h: 42, s: 30 }, shadows: { h: 25, s: 12 } } } },
  { id: 'teal_orange', a: { contrast: 14, vibrance: 10 }, dev: { grade: { shadows: { h: 190, s: 38 }, highs: { h: 32, s: 34 }, balance: -10 }, hsl: { hue: [0, -8, 0, 0, 8, -6, 0, 0], sat: [0, 14, 0, -24, 10, 12, 0, 0] } } },
  { id: 'faded_matte', a: { contrast: -14, saturation: -10 }, dev: { curve: { rgb: [[0, 0.1], [0.25, 0.27], [0.75, 0.76], [1, 0.95]] } } },
  { id: 'crisp_landscape', a: { contrast: 12, highlights: -30, shadows: 24, vibrance: 22, clarity: 18 }, dev: { dehaze: 14, texture: 16, hsl: { sat: [0, 6, 10, 14, 10, 18, 0, 0], lum: [0, 0, 0, -8, 0, -14, 0, 0] } } },
  { id: 'soft_portrait', a: { exposure: 6, contrast: -6, clarity: -18, vibrance: 6 }, dev: { texture: -24, hsl: { lum: [6, 10, 4, 0, 0, 0, 0, 0], sat: [-4, -8, 0, 0, 0, 0, 0, 0] } } },
  { id: 'moody', a: { exposure: -10, contrast: 18, highlights: -40, shadows: -6, saturation: -18 }, dev: { grade: { shadows: { h: 215, s: 22 }, mids: { h: 200, s: 8 } }, pc: { darks: -16, shadows: 10 } } },
  { id: 'bright_airy', a: { exposure: 22, contrast: -10, highlights: -24, shadows: 30, whites: 10, vibrance: 8 }, dev: { pc: { lights: 10, darks: 8 } } },
  { id: 'cinematic', a: { contrast: 20, highlights: -26, saturation: -10 }, dev: { grade: { shadows: { h: 185, s: 30 }, highs: { h: 38, s: 26 } }, pc: { highlights: -10, shadows: 8 }, curve: { rgb: [[0, 0.04], [0.5, 0.5], [1, 0.96]] } } },
  { id: 'selenium', a: { contrast: 20 }, dev: { bw: { on: true, mix: [-10, 0, 20, -20, -20, -30, -10, 10] }, grade: { shadows: { h: 270, s: 16 }, highs: { h: 40, s: 8 } } } },
  { id: 'sepia_print', a: { contrast: 10 }, dev: { bw: { on: true, mix: [10, 20, 20, -10, -20, -20, 0, 10] }, grade: { global: { h: 35, s: 32 }, shadows: { h: 25, s: 18 } } } },
  { id: 'hc_bw', a: { contrast: 40, clarity: 24, whites: 14, blacks: -18 }, dev: { bw: { on: true, mix: [20, 10, 30, -20, -30, -50, -10, 10] }, texture: 18 } },
  { id: 'soft_bw', a: { contrast: -12, highlights: -20, shadows: 20 }, dev: { bw: { on: true, mix: [0, 10, 10, 0, 0, -10, 0, 0] }, curve: { rgb: [[0, 0.06], [1, 0.96]] } } },
  { id: 'urban', a: { contrast: 24, clarity: 30, vibrance: -10, saturation: -16 }, dev: { texture: 20, dehaze: 10, grade: { shadows: { h: 200, s: 14 } } } },
  { id: 'autumn', a: { temperature: 16, vibrance: 14 }, dev: { hsl: { hue: [0, -10, -16, -40, 0, 0, 0, 0], sat: [10, 24, 18, -10, 0, -14, 0, 0] } } },
  { id: 'vivid_food', a: { exposure: 6, contrast: 10, vibrance: 26, clarity: 10 }, dev: { texture: 12, hsl: { sat: [16, 18, 12, 8, 0, 0, 0, 0] } } },
  { id: 'night_city', a: { highlights: -30, shadows: 20, temperature: -16, vibrance: 18 }, dev: { dehaze: 12, grade: { shadows: { h: 230, s: 26 }, highs: { h: 30, s: 20 } } } },
  { id: 'pastel_dream', a: { exposure: 10, contrast: -20, saturation: -12 }, dev: { curve: { rgb: [[0, 0.12], [1, 0.97]] }, grade: { shadows: { h: 280, s: 16 }, highs: { h: 330, s: 14 } } } },
  { id: 'cross_process', a: { contrast: 16, saturation: 10 }, dev: { curve: { r: [[0, 0], [0.25, 0.2], [0.75, 0.82], [1, 1]], g: [[0, 0], [0.3, 0.27], [0.7, 0.76], [1, 1]], b: [[0, 0.12], [1, 0.86]] } } },
];

// Mistura uma predefinição com intensidade k (0–2) sobre os ajustes neutros.
export function presetAdjust(preset, k, ADJUST_DEFAULTS) {
  const a = structuredClone(ADJUST_DEFAULTS);
  for (const [key, v] of Object.entries(preset.a || {})) a[key] = Math.max(-100, Math.min(100, Math.round(v * k)));
  const dev = devDefaults();
  const P = preset.dev || {};
  const lerpCurve = (pts) => pts.map(([x, y]) => [x, Math.max(0, Math.min(1, x + (y - x) * k))]);
  if (P.pc) for (const kk of ['highlights', 'lights', 'darks', 'shadows']) if (P.pc[kk]) dev.pc[kk] = P.pc[kk] * k;
  if (P.curve) for (const ch of ['rgb', 'r', 'g', 'b']) if (P.curve[ch]) dev.curve[ch] = lerpCurve(P.curve[ch]);
  if (P.hsl) for (const kk of ['hue', 'sat', 'lum']) if (P.hsl[kk]) dev.hsl[kk] = P.hsl[kk].map((v) => v * k);
  if (P.bw) dev.bw = { on: k > 0.15 ? !!P.bw.on : false, mix: [...P.bw.mix] };
  if (P.grade) {
    for (const kk of ['shadows', 'mids', 'highs', 'global']) if (P.grade[kk]) dev.grade[kk] = { h: P.grade[kk].h, s: Math.min(100, (P.grade[kk].s || 0) * k), l: (P.grade[kk].l || 0) * k };
    if (P.grade.balance) dev.grade.balance = P.grade.balance;
  }
  for (const kk of ['texture', 'dehaze']) if (P[kk]) dev[kk] = P[kk] * k;
  a.dev = dev;
  return a;
}
