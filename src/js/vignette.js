// Vinheta configurável: estilo (realces, cores, tinta, desfoque), forma (oval,
// círculo, retângulo, faixas), ponto médio, arredondamento, suavidade, centro
// deslocável, ângulo, cor e inversão (afeta o centro em vez das bordas).
// Fica em adjust.vig; sem ele, a vinheta antiga de cada modo continua igual.

export const VIG_STYLES = ['highlight', 'color', 'paint', 'blur'];
export const VIG_SHAPES = ['oval', 'circle', 'rect', 'hbars', 'vbars'];
export const VIG_DEFAULTS = { style: 'highlight', shape: 'oval', mid: 50, round: 0, feather: 50, high: 0, cx: 0, cy: 0, angle: 0, color: '#000000', invert: false };

// Prontas para um clique: [id, valor da vinheta, configuração].
export const VIG_PRESETS = [
  ['classic', 35, {}],
  ['soft', 22, { feather: 85, mid: 40 }],
  ['dramatic', 70, { mid: 30, feather: 35, round: 20 }],
  ['white', -45, { style: 'paint', color: '#ffffff', feather: 75 }],
  ['cinema', 70, { shape: 'hbars', mid: 72, feather: 18, style: 'paint' }],
  ['spot', 60, { shape: 'circle', mid: 18, feather: 70 }],
  ['focus', -38, { invert: true, shape: 'circle', mid: 30, feather: 70 }],
  ['dream', 55, { style: 'blur', mid: 35, feather: 80 }],
  ['tilt', 75, { style: 'blur', shape: 'hbars', mid: 42, feather: 55 }],
  ['warm', 45, { style: 'paint', color: '#7a3b10', feather: 70 }],
  ['cool', 45, { style: 'paint', color: '#0e2c5a', feather: 70 }],
  ['frame', 60, { shape: 'rect', round: -60, mid: 78, feather: 12, style: 'paint' }],
];

const smooth = (t) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));
const hex = (c) => { const m = /^#?([0-9a-f]{6})$/i.exec(c || ''); const n = m ? parseInt(m[1], 16) : 0; return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255]; };

// Peso da vinheta (0 = intocado, 1 = efeito total) em cada pixel.
export function vignetteWeights(w, h, vig) {
  const V = { ...VIG_DEFAULTS, ...(vig || {}) };
  const out = new Float32Array(w * h);
  const cx = (w / 2) * (1 + V.cx / 100), cy = (h / 2) * (1 + V.cy / 100);
  const round = V.round / 100;
  const start = 0.12 + (V.mid / 100) * 0.8, span = 0.08 + (V.feather / 100) * 0.95;
  const ang = (V.angle * Math.PI) / 180, ca = Math.cos(ang), sa = Math.sin(ang);
  const m = Math.min(w, h) / 2;
  // Oval acompanha a proporção da foto; círculo usa o lado menor nos dois eixos.
  const sxR = V.shape === 'circle' ? m * (Math.max(w, h) / Math.min(w, h)) ** 0.5 : w / 2;
  const syR = V.shape === 'circle' ? m * (Math.max(w, h) / Math.min(w, h)) ** 0.5 : h / 2;
  const pw = V.shape === 'rect' ? 4 + Math.max(0, -round) * 10 : round < 0 ? 2 + -round * 6 : 2;
  const toCircle = V.shape === 'oval' && round > 0 ? round : 0;
  const ax = 1 + (toCircle && w > h ? (h / w - 1) * toCircle : 0), ay = 1 + (toCircle && h > w ? (w / h - 1) * toCircle : 0);
  const norm = Math.SQRT2 ** (2 / pw);
  for (let y = 0, i = 0; y < h; y++) {
    for (let x = 0; x < w; x++, i++) {
      let u = (x - cx) / sxR, v = (y - cy) / syR;
      if (V.angle) { const ru = u * ca + v * sa, rv = -u * sa + v * ca; u = ru; v = rv; }
      let d;
      if (V.shape === 'hbars') d = Math.abs(v);
      else if (V.shape === 'vbars') d = Math.abs(u);
      else { u = Math.abs(u) / ax; v = Math.abs(v) / ay; d = (u ** pw + v ** pw) ** (1 / pw) / norm; }
      let f = smooth((d - start) / span);
      if (V.invert) f = 1 - f;
      out[i] = f;
    }
  }
  return out;
}

// Aplica sobre {width,height,data}. amount de -100 a 100 (negativo clareia).
// blurFn(img, raio) é o desfoque usado no estilo Desfoque.
export function applyVignette(img, amount, vig, scale = 1, blurFn = null) {
  const a = amount / 100;
  if (!a) return img;
  const V = { ...VIG_DEFAULTS, ...(vig || {}) };
  const { width: w, height: h, data } = img;
  const W = vignetteWeights(w, h, V);
  const hi = V.high / 100;
  if (V.style === 'blur') {
    if (!blurFn) return img;
    const r = Math.max(1, Math.abs(a) * 18 * scale);
    const b = blurFn({ width: w, height: h, data: Uint8ClampedArray.from(data) }, r).data;
    const b2 = blurFn({ width: w, height: h, data: Uint8ClampedArray.from(data) }, r * 0.4).data;
    for (let i = 0, j = 0; i < w * h; i++, j += 4) {
      const f = W[i];
      if (f <= 0) continue;
      // Duas camadas de desfoque: a transição fica gradual como numa lente.
      const near = Math.min(1, f * 2), far = Math.max(0, f * 2 - 1);
      for (let c = 0; c < 3; c++) {
        const mid = data[j + c] + (b2[j + c] - data[j + c]) * near;
        data[j + c] = mid + (b[j + c] - mid) * far;
      }
    }
    return img;
  }
  const col = V.style === 'paint' ? (V.color && V.color.toLowerCase() !== '#000000' ? hex(V.color) : a > 0 ? [0, 0, 0] : [1, 1, 1]) : null;
  for (let i = 0, j = 0; i < w * h; i++, j += 4) {
    const f = W[i];
    if (f <= 0) continue;
    let r = data[j] / 255, g = data[j + 1] / 255, b = data[j + 2] / 255;
    if (col) {
      const k = Math.abs(a) * f * 0.92;
      r += (col[0] - r) * k; g += (col[1] - g) * k; b += (col[2] - b) * k;
    } else if (a > 0) {
      const l = 0.299 * r + 0.587 * g + 0.114 * b;
      const k = 1 - a * f * 0.9 * (1 - hi * l * l);
      if (V.style === 'color') {
        // Prioridade de cores: escurece mantendo a saturação e a matiz.
        const l2 = l * k, s = 1 + a * f * 0.25;
        r = l2 + (r - l) * k * s; g = l2 + (g - l) * k * s; b = l2 + (b - l) * k * s;
      } else { r *= k; g *= k; b *= k; }
    } else {
      const k = -a * f * 0.85;
      if (V.style === 'color') {
        const l = 0.299 * r + 0.587 * g + 0.114 * b, l2 = l + (1 - l) * k;
        r = l2 + (r - l) * (1 - k * 0.5); g = l2 + (g - l) * (1 - k * 0.5); b = l2 + (b - l) * (1 - k * 0.5);
      } else { r += (1 - r) * k; g += (1 - g) * k; b += (1 - b) * k; }
    }
    data[j] = r * 255; data[j + 1] = g * 255; data[j + 2] = b * 255;
  }
  return img;
}
