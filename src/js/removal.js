// Remoções locais e utilitários de máscara. Máscara = Uint8Array w*h (0–255),
// 255 = selecionado. Tudo puro, testável fora da janela.

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

export function newMask(w, h) { return new Uint8Array(w * h); }

export function maskBounds(mask, w, h, thr = 8) {
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      if (mask[row + x] > thr) {
        if (x < x0) x0 = x; if (x > x1) x1 = x;
        if (y < y0) y0 = y; if (y > y1) y1 = y;
      }
    }
  }
  return x1 < 0 ? null : { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}

export function maskArea(mask, thr = 127) {
  let n = 0;
  for (let i = 0; i < mask.length; i++) if (mask[i] > thr) n++;
  return n;
}

function blurMask(mask, w, h, r) {
  if (r < 1) return mask.slice();
  const src = Float32Array.from(mask), tmp = new Float32Array(w * h), out = new Float32Array(w * h);
  const pass = (a, b) => {
    const inv = 1 / (2 * r + 1);
    for (let y = 0; y < h; y++) {
      const row = y * w; let acc = 0;
      for (let x = -r; x <= r; x++) acc += a[row + clamp(x, 0, w - 1)];
      for (let x = 0; x < w; x++) { tmp[row + x] = acc * inv; acc += a[row + Math.min(w - 1, x + r + 1)] - a[row + Math.max(0, x - r)]; }
    }
    for (let x = 0; x < w; x++) {
      let acc = 0;
      for (let y = -r; y <= r; y++) acc += tmp[clamp(y, 0, h - 1) * w + x];
      for (let y = 0; y < h; y++) { b[y * w + x] = acc * inv; acc += tmp[Math.min(h - 1, y + r + 1) * w + x] - tmp[Math.max(0, y - r) * w + x]; }
    }
  };
  pass(src, out); pass(out, src);
  return Uint8Array.from(src, (v) => clamp(Math.round(v), 0, 255));
}

export function featherMask(mask, w, h, radius) { return blurMask(mask, w, h, Math.round(radius)); }

// Expande (r>0) ou contrai (r<0) a máscara.
export function growMask(mask, w, h, r) {
  if (!r) return mask.slice();
  const b = blurMask(mask.map((v) => (v > 127 ? 255 : 0)), w, h, Math.abs(Math.round(r)));
  return r > 0 ? b.map((v) => (v > 8 ? 255 : 0)) : b.map((v) => (v > 247 ? 255 : 0));
}

// Contorno aproximado (da nuvem) ajustado pelas cores: aprende as cores de
// dentro (área certamente do objeto) e de fora (anel em volta) e reclassifica
// a faixa da borda, onde o contorno pode ter errado por dezenas de pixels.
// O resultado ainda passa pelo filtro guiado para a borda fina.
export function colorBandRefine(img, mask, band) {
  const { width: w, height: h, data } = img;
  const N = w * h;
  const bin = new Uint16Array(N);
  for (let p = 0; p < N; p++) bin[p] = ((data[p * 4] >> 4) << 8) | ((data[p * 4 + 1] >> 4) << 4) | (data[p * 4 + 2] >> 4);
  const inner = growMask(mask, w, h, -band);
  const outer = growMask(mask, w, h, band);
  const far = growMask(mask, w, h, band * 3);
  const hf = new Float32Array(4096), hb = new Float32Array(4096);
  let nf = 0, nb = 0;
  for (let p = 0; p < N; p++) {
    if (inner[p]) { hf[bin[p]]++; nf++; } else if (far[p] && !outer[p]) { hb[bin[p]]++; nb++; }
  }
  if (nf < 50 || nb < 50) return mask.slice();
  // Suaviza os histogramas entre caixas vizinhas: cores parecidas contam.
  const smooth = (hst) => {
    const o = new Float32Array(4096);
    for (let i = 0; i < 4096; i++) {
      const r = i >> 8, g = (i >> 4) & 15, b = i & 15;
      let s = hst[i] * 2;
      if (r > 0) s += hst[i - 256] * 0.5; if (r < 15) s += hst[i + 256] * 0.5;
      if (g > 0) s += hst[i - 16] * 0.5; if (g < 15) s += hst[i + 16] * 0.5;
      if (b > 0) s += hst[i - 1] * 0.5; if (b < 15) s += hst[i + 1] * 0.5;
      o[i] = s;
    }
    return o;
  };
  const sf = smooth(hf), sb = smooth(hb);
  const out = new Uint8Array(N);
  for (let p = 0; p < N; p++) {
    if (inner[p]) { out[p] = 255; continue; }
    if (!outer[p]) continue;
    const pf = (sf[bin[p]] + 0.5) / nf, pb = (sb[bin[p]] + 0.5) / nb;
    const prob = pf / (pf + pb);
    // Só muda o que a cor decide com folga: cor ambígua (cabelo castanho na
    // frente de tijolo) fica como o contorno da nuvem disse.
    out[p] = prob > 0.82 ? 255 : prob < 0.18 ? 0 : mask[p] > 127 ? 255 : 0;
  }
  // Duas passadas de maioria 5×5 tiram pontinhos soltos na faixa.
  let cur = out;
  for (let it = 0; it < 2; it++) {
    const bl = blurMask(cur, w, h, 2);
    const nx = cur.slice();
    for (let p = 0; p < N; p++) if (outer[p] && !inner[p]) nx[p] = bl[p] > 127 ? 255 : 0;
    cur = nx;
  }
  return cur;
}

// Céu dentro da caixa que a nuvem achou: cresce a partir do alto da caixa
// por cores contínuas e lisas (o degradê do céu passa, o prédio não) e soma
// os pedaços de céu vistos entre galhos, pela cor.
export function skyInBox(img, box) {
  const { width: w, height: h, data } = img;
  const x0 = Math.max(0, Math.floor(box.x)), y0 = Math.max(0, Math.floor(box.y));
  const x1 = Math.min(w, Math.ceil(box.x + box.w)), y1 = Math.min(h, Math.ceil(box.y + box.h));
  const out = new Uint8Array(w * h);
  if (x1 - x0 < 4 || y1 - y0 < 4) return out;
  const lum = (p) => 0.299 * data[p * 4] + 0.587 * data[p * 4 + 1] + 0.114 * data[p * 4 + 2];
  // Textura local (gradiente médio 3×3): céu é liso.
  const tex = (p) => {
    const x = p % w, y = (p / w) | 0;
    if (x < 1 || y < 1 || x >= w - 1 || y >= h - 1) return 0;
    return (Math.abs(lum(p - 1) - lum(p + 1)) + Math.abs(lum(p - w) - lum(p + w)) + Math.abs(lum(p - w - 1) - lum(p + w + 1)) + Math.abs(lum(p - w + 1) - lum(p + w - 1))) / 4;
  };
  // Semente: pixels lisos e claros da faixa do alto da caixa.
  const top = y0 + Math.max(2, Math.round((y1 - y0) * 0.12));
  let seeds = [];
  for (let y = y0; y < top; y++) for (let x = x0; x < x1; x++) { const p = y * w + x; if (tex(p) < 6) seeds.push(p); }
  if (seeds.length < 16) return out;
  seeds.sort((a, b) => lum(b) - lum(a));
  seeds = seeds.slice(0, Math.max(16, Math.round(seeds.length * 0.6)));
  const med = (k) => { const v = seeds.map((p) => data[p * 4 + k]).sort((a, b) => a - b); return v[v.length >> 1]; };
  const mr = med(0), mg = med(1), mb = med(2);
  const d2 = (p, r, g, b) => (data[p * 4] - r) ** 2 + (data[p * 4 + 1] - g) ** 2 + (data[p * 4 + 2] - b) ** 2;
  const dev = seeds.map((p) => Math.sqrt(d2(p, mr, mg, mb) / 3)).sort((a, b) => a - b);
  const mad = dev[Math.floor(dev.length * 0.75)];
  const far = Math.max(14, mad * 3) ** 2 * 3;
  const near = Math.max(9, mad * 1.5) ** 2 * 3;
  const step = 7 ** 2 * 3;
  const ml = 0.299 * mr + 0.587 * mg + 0.114 * mb;
  // O céu clareia para o horizonte: mais claro com o mesmo tom ainda é céu.
  const skyish = (q) => {
    const dc = d2(q, mr, mg, mb);
    if (dc <= far) return true;
    if (lum(q) < ml - 4) return false;
    const r = data[q * 4], g = data[q * 4 + 1], b = data[q * 4 + 2];
    return Math.abs((r - g) - (mr - mg)) < 10 && Math.abs((b - g) - (mb - mg)) < 12 && dc <= far * 6;
  };
  const stack = [];
  for (const p of seeds) if (!out[p]) { out[p] = 255; stack.push(p); }
  while (stack.length) {
    const p = stack.pop();
    const x = p % w, y = (p / w) | 0;
    const r = data[p * 4], g = data[p * 4 + 1], b = data[p * 4 + 2];
    for (const q of [x > x0 ? p - 1 : -1, x < x1 - 1 ? p + 1 : -1, y > y0 ? p - w : -1, y < y1 - 1 ? p + w : -1]) {
      if (q < 0 || out[q]) continue;
      if (d2(q, r, g, b) > step || !skyish(q) || tex(q) > 10) continue;
      out[q] = 255; stack.push(q);
    }
  }
  // Céu solto entre galhos: muito perto da cor do céu, liso e com céu por perto.
  const grown = out.slice();
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
    const p = y * w + x;
    if (out[p] || d2(p, mr, mg, mb) > near || tex(p) > 8) continue;
    let nb = 0;
    for (let dy = -6; dy <= 6 && !nb; dy += 3) for (let dx = -6; dx <= 6; dx += 3) { const q = p + dy * w + dx; if (q >= 0 && q < w * h && grown[q]) { nb = 1; break; } }
    if (nb) out[p] = 255;
  }
  return out;
}

export function invertMask(mask) { return mask.map((v) => 255 - v); }

export function unionMask(a, b) { const o = a.slice(); for (let i = 0; i < o.length; i++) o[i] = Math.max(a[i], b[i]); return o; }
export function subtractMask(a, b) { const o = a.slice(); for (let i = 0; i < o.length; i++) o[i] = Math.max(0, a[i] - b[i]); return o; }

// Pinta um círculo suave na máscara (pincel).
export function paintMask(mask, w, h, x, y, radius, hardness = 0.8, value = 255) {
  const r = Math.max(1, radius);
  const x0 = Math.max(0, Math.floor(x - r)), x1 = Math.min(w - 1, Math.ceil(x + r));
  const y0 = Math.max(0, Math.floor(y - r)), y1 = Math.min(h - 1, Math.ceil(y + r));
  const inner = r * hardness;
  for (let yy = y0; yy <= y1; yy++) {
    for (let xx = x0; xx <= x1; xx++) {
      const d = Math.hypot(xx - x, yy - y);
      if (d > r) continue;
      const k = d <= inner ? 1 : 1 - (d - inner) / Math.max(0.001, r - inner);
      const i = yy * w + xx;
      if (value > 0) mask[i] = Math.max(mask[i], Math.round(value * k));
      else mask[i] = Math.min(mask[i], Math.round(255 * (1 - k)));
    }
  }
}

// ---------- assinaturas e documentos ----------
// Estima o papel pela luminância dominante e converte a tinta em opacidade:
// preserva os traços finos e o antisserrilhado, sem halo branco.
export function signatureCutout(img, { threshold = 50, smooth = 35, ink = 'original', inkColor = '#1a1a1a', boost = 30 } = {}) {
  const { width: w, height: h, data } = img;
  const hist = new Uint32Array(256);
  for (let i = 0; i < data.length; i += 4) hist[Math.round(0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2])]++;
  // Papel: o pico mais claro do histograma.
  let paper = 255, best = 0;
  for (let v = 255; v >= 100; v--) { const s = hist[v] + (hist[v - 1] || 0) + (hist[v + 1] || 0); if (s > best) { best = s; paper = v; } }
  const hi = paper - (threshold / 100) * 40 - 4;
  const lo = Math.max(0, hi - 18 - (smooth / 100) * 120);
  const out = new Uint8ClampedArray(data.length);
  const custom = ink !== 'original' ? hexRgb(ink === 'black' ? '#111111' : ink === 'blue' ? '#0b3d91' : inkColor) : null;
  const gain = 1 + boost / 100;
  for (let i = 0; i < data.length; i += 4) {
    const r = data[i], g = data[i + 1], b = data[i + 2];
    const l = 0.299 * r + 0.587 * g + 0.114 * b;
    let a = l >= hi ? 0 : l <= lo ? 1 : (hi - l) / (hi - lo);
    a = clamp(a * gain, 0, 1) * (data[i + 3] / 255);
    if (custom) { out[i] = custom[0]; out[i + 1] = custom[1]; out[i + 2] = custom[2]; }
    else {
      // Remove o branco do papel misturado à tinta (desmultiplicação pelo papel).
      const k = a > 0.02 ? 1 / a : 1;
      out[i] = clamp(paper - (paper - r) * k, 0, 255);
      out[i + 1] = clamp(paper - (paper - g) * k, 0, 255);
      out[i + 2] = clamp(paper - (paper - b) * k, 0, 255);
    }
    out[i + 3] = Math.round(a * 255);
  }
  return { width: w, height: h, data: out };
}

export function hexRgb(hex) {
  const n = parseInt(hex.replace('#', ''), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

// ---------- seleção por cor ----------
function colorDist(d, i, r, g, b) {
  const dr = d[i] - r, dg = d[i + 1] - g, db = d[i + 2] - b;
  return Math.sqrt(0.3 * dr * dr + 0.59 * dg * dg + 0.11 * db * db);
}

// Varinha mágica: preenchimento contíguo a partir de um ponto.
export function magicWand(img, sx, sy, tolerance = 32, contiguous = true) {
  const { width: w, height: h, data } = img;
  const mask = new Uint8Array(w * h);
  sx = clamp(Math.round(sx), 0, w - 1); sy = clamp(Math.round(sy), 0, h - 1);
  const si = (sy * w + sx) * 4;
  const r = data[si], g = data[si + 1], b = data[si + 2];
  const tol = tolerance * 1.6;
  if (!contiguous) {
    for (let p = 0; p < w * h; p++) { const d = colorDist(data, p * 4, r, g, b); if (d <= tol) mask[p] = d > tol * 0.7 ? Math.round(255 * (tol - d) / (tol * 0.3)) : 255; }
    return mask;
  }
  const stack = new Int32Array(w * h);
  let sp = 0;
  stack[sp++] = sy * w + sx;
  mask[sy * w + sx] = 255;
  while (sp) {
    const p = stack[--sp];
    const x = p % w, y = (p / w) | 0;
    const nb = [x > 0 ? p - 1 : -1, x < w - 1 ? p + 1 : -1, y > 0 ? p - w : -1, y < h - 1 ? p + w : -1];
    for (const q of nb) {
      if (q < 0 || mask[q]) continue;
      if (colorDist(data, q * 4, r, g, b) <= tol) { mask[q] = 255; stack[sp++] = q; }
    }
  }
  return mask;
}

// Fundo liso: preenche a partir das bordas com as cores dominantes da borda.
export function borderBackgroundMask(img, tolerance = 28) {
  const { width: w, height: h, data } = img;
  const mask = new Uint8Array(w * h);
  const stack = [];
  const tol = tolerance * 1.6;
  const seeds = [];
  const push = (x, y) => seeds.push(y * w + x);
  for (let x = 0; x < w; x += Math.max(1, (w / 64) | 0)) { push(x, 0); push(x, h - 1); }
  for (let y = 0; y < h; y += Math.max(1, (h / 64) | 0)) { push(0, y); push(w - 1, y); }
  for (const s of seeds) {
    if (mask[s]) continue;
    const r = data[s * 4], g = data[s * 4 + 1], b = data[s * 4 + 2];
    stack.push(s); mask[s] = 255;
    while (stack.length) {
      const p = stack.pop();
      const x = p % w, y = (p / w) | 0;
      const pr = data[p * 4], pg = data[p * 4 + 1], pb = data[p * 4 + 2];
      for (const q of [x > 0 ? p - 1 : -1, x < w - 1 ? p + 1 : -1, y > 0 ? p - w : -1, y < h - 1 ? p + w : -1]) {
        if (q < 0 || mask[q]) continue;
        // Compara com a semente e com o vizinho: segue gradientes suaves do fundo.
        if (colorDist(data, q * 4, r, g, b) <= tol * 1.4 && colorDist(data, q * 4, pr, pg, pb) <= tol * 0.35) { mask[q] = 255; stack.push(q); }
      }
    }
  }
  return mask;
}

// Aplica a máscara como transparência. keep=true mantém o selecionado.
export function applyAlphaMask(img, mask, keep = true) {
  const out = new Uint8ClampedArray(img.data);
  for (let p = 0, i = 3; p < mask.length; p++, i += 4) {
    const m = keep ? mask[p] : 255 - mask[p];
    out[i] = Math.round((out[i] * m) / 255);
  }
  return { width: img.width, height: img.height, data: out };
}

// Limpa a franja de cor do fundo nas bordas semitransparentes (descontaminação).
export function decontaminate(img, radius = 3) {
  const { width: w, height: h, data } = img;
  const out = new Uint8ClampedArray(data);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const a = data[i + 3];
      if (a === 0 || a === 255) continue;
      let r = 0, g = 0, b = 0, n = 0;
      for (let dy = -radius; dy <= radius; dy++) {
        const yy = y + dy; if (yy < 0 || yy >= h) continue;
        for (let dx = -radius; dx <= radius; dx++) {
          const xx = x + dx; if (xx < 0 || xx >= w) continue;
          const j = (yy * w + xx) * 4;
          if (data[j + 3] > 240) { r += data[j]; g += data[j + 1]; b += data[j + 2]; n++; }
        }
      }
      if (n) { const k = a / 255; out[i] = data[i] * k + (r / n) * (1 - k); out[i + 1] = data[i + 1] * k + (g / n) * (1 - k); out[i + 2] = data[i + 2] * k + (b / n) * (1 - k); }
    }
  }
  return { width: w, height: h, data: out };
}

// ---------- preenchimento local (sem modelo) ----------
// Pirâmide "push-pull": preenche o buraco com as cores do entorno, depois
// suaviza por difusão e devolve um pouco de textura medida na vizinhança.
export function inpaintFast(img, mask) {
  const { width: w, height: h } = img;
  const hard = mask.map((v) => (v > 20 ? 1 : 0));
  const levels = [];
  let cw = w, chh = h;
  let col = new Float32Array(w * h * 3), wt = new Float32Array(w * h);
  for (let p = 0; p < w * h; p++) {
    if (!hard[p]) { col[p * 3] = img.data[p * 4]; col[p * 3 + 1] = img.data[p * 4 + 1]; col[p * 3 + 2] = img.data[p * 4 + 2]; wt[p] = 1; }
  }
  levels.push({ w: cw, h: chh, col, wt });
  while (cw > 1 || chh > 1) {
    const nw = Math.max(1, cw >> 1), nh = Math.max(1, chh >> 1);
    const nc = new Float32Array(nw * nh * 3), nwt = new Float32Array(nw * nh);
    for (let y = 0; y < chh; y++) for (let x = 0; x < cw; x++) {
      const p = y * cw + x, q = Math.min(nh - 1, y >> 1) * nw + Math.min(nw - 1, x >> 1);
      const k = wt[p];
      if (!k) continue;
      nc[q * 3] += col[p * 3] * k; nc[q * 3 + 1] += col[p * 3 + 1] * k; nc[q * 3 + 2] += col[p * 3 + 2] * k; nwt[q] += k;
    }
    for (let q = 0; q < nw * nh; q++) if (nwt[q]) { nc[q * 3] /= nwt[q]; nc[q * 3 + 1] /= nwt[q]; nc[q * 3 + 2] /= nwt[q]; nwt[q] = Math.min(1, nwt[q]); }
    cw = nw; chh = nh; col = nc; wt = nwt;
    levels.push({ w: cw, h: chh, col, wt });
    if (levels.length > 16) break;
  }
  for (let l = levels.length - 2; l >= 0; l--) {
    const L = levels[l], U = levels[l + 1];
    for (let y = 0; y < L.h; y++) for (let x = 0; x < L.w; x++) {
      const p = y * L.w + x;
      if (L.wt[p] >= 1) continue;
      // Interpolação bilinear do nível acima.
      const fx = Math.min(U.w - 1, (x + 0.5) / 2 - 0.5), fy = Math.min(U.h - 1, (y + 0.5) / 2 - 0.5);
      const x0 = clamp(Math.floor(fx), 0, U.w - 1), y0 = clamp(Math.floor(fy), 0, U.h - 1);
      const x1 = Math.min(U.w - 1, x0 + 1), y1 = Math.min(U.h - 1, y0 + 1);
      const tx = clamp(fx - x0, 0, 1), ty = clamp(fy - y0, 0, 1);
      const k = L.wt[p];
      for (let c = 0; c < 3; c++) {
        const v = (U.col[(y0 * U.w + x0) * 3 + c] * (1 - tx) + U.col[(y0 * U.w + x1) * 3 + c] * tx) * (1 - ty) +
          (U.col[(y1 * U.w + x0) * 3 + c] * (1 - tx) + U.col[(y1 * U.w + x1) * 3 + c] * tx) * ty;
        L.col[p * 3 + c] = L.col[p * 3 + c] * k + v * (1 - k);
      }
      L.wt[p] = 1;
    }
  }
  const base = levels[0].col;
  // Difusão dentro do buraco para suavizar costuras.
  const bb = maskBounds(mask, w, h, 20);
  if (bb) {
    const x0 = Math.max(1, bb.x - 2), x1 = Math.min(w - 2, bb.x + bb.w + 2), y0 = Math.max(1, bb.y - 2), y1 = Math.min(h - 2, bb.y + bb.h + 2);
    for (let it = 0; it < 30; it++) {
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
        const p = y * w + x;
        if (!hard[p]) continue;
        for (let c = 0; c < 3; c++) base[p * 3 + c] = (base[(p - 1) * 3 + c] + base[(p + 1) * 3 + c] + base[(p - w) * 3 + c] + base[(p + w) * 3 + c]) / 4;
      }
    }
  }
  // Ruído com o desvio padrão do anel ao redor, para não ficar "liso demais".
  let sd = 0;
  if (bb) {
    let s = 0, s2 = 0, n = 0;
    const ring = growMask(mask, w, h, 6);
    for (let p = 0; p < w * h; p++) if (ring[p] && !hard[p]) { const l = 0.299 * img.data[p * 4] + 0.587 * img.data[p * 4 + 1] + 0.114 * img.data[p * 4 + 2]; s += l; s2 += l * l; n++; }
    if (n) sd = Math.sqrt(Math.max(0, s2 / n - (s / n) ** 2));
  }
  let seed = 99;
  const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff - 0.5; };
  const out = new Uint8ClampedArray(img.data);
  for (let p = 0; p < w * h; p++) {
    const m = mask[p] / 255;
    if (!m) continue;
    const n = rnd() * Math.min(18, sd) * 0.6;
    for (let c = 0; c < 3; c++) out[p * 4 + c] = img.data[p * 4 + c] * (1 - m) + (base[p * 3 + c] + n) * m;
    out[p * 4 + 3] = Math.max(img.data[p * 4 + 3], 255 * m);
  }
  return { width: w, height: h, data: out };
}

// Junta um resultado externo (IA) só dentro da máscara suavizada: fora dela a
// imagem continua idêntica, pixel a pixel.
export function compositeInMask(orig, edited, mask, feather = 4) {
  const soft = featherMask(growMask(mask, orig.width, orig.height, Math.max(2, feather)), orig.width, orig.height, feather);
  const out = new Uint8ClampedArray(orig.data);
  for (let p = 0; p < soft.length; p++) {
    const m = soft[p] / 255;
    if (!m) continue;
    const i = p * 4;
    for (let c = 0; c < 4; c++) out[i + c] = orig.data[i + c] * (1 - m) + edited.data[i + c] * m;
  }
  return { width: orig.width, height: orig.height, data: out };
}

// Remove bordas totalmente transparentes.
export function trimTransparent(img, pad = 0) {
  const { width: w, height: h, data } = img;
  const a = new Uint8Array(w * h);
  for (let p = 0; p < w * h; p++) a[p] = data[p * 4 + 3];
  const b = maskBounds(a, w, h, 4);
  if (!b) return null;
  const x = Math.max(0, b.x - pad), y = Math.max(0, b.y - pad);
  return { x, y, w: Math.min(w - x, b.w + pad * 2), h: Math.min(h - y, b.h + pad * 2) };
}

// ---------- refinamento guiado (filtro guiado colorido, He et al.) ----------
// Ajusta uma máscara grosseira às bordas reais da foto: onde a cor muda, a
// máscara muda junto. r = raio (px), eps = regularização (0,001 a 0,01).
function boxSum(src, w, h, r, out, tmp) {
  // Média numa janela (2r+1)², separável, com soma acumulada e bordas reduzidas.
  for (let y = 0; y < h; y++) {
    const row = y * w;
    let acc = 0;
    for (let x = 0; x <= Math.min(r, w - 1); x++) acc += src[row + x];
    for (let x = 0; x < w; x++) {
      const x0 = x - r - 1, x1 = x + r;
      if (x1 < w && x > 0) acc += src[row + x1];
      if (x0 >= 0) acc -= src[row + x0];
      tmp[row + x] = acc / (Math.min(w - 1, x1) - Math.max(0, x - r) + 1);
    }
  }
  for (let x = 0; x < w; x++) {
    let acc = 0;
    for (let y = 0; y <= Math.min(r, h - 1); y++) acc += tmp[y * w + x];
    for (let y = 0; y < h; y++) {
      const y0 = y - r - 1, y1 = y + r;
      if (y1 < h && y > 0) acc += tmp[y1 * w + x];
      if (y0 >= 0) acc -= tmp[y0 * w + x];
      out[y * w + x] = acc / (Math.min(h - 1, y1) - Math.max(0, y - r) + 1);
    }
  }
  return out;
}

// ---------- proteção do assunto ----------
// O ajuste fino pelas cores às vezes "come" partes do assunto (roupa da cor do
// fundo, mão sobre a parede). Três garantias depois do ajuste:
//  1. o miolo do contorno da IA (encolhido pela faixa da borda) nunca sai;
//  2. buracos fechados pequenos dentro do assunto são preenchidos (botões,
//     reflexos, sombras do rosto), mas vãos grandes (entre o braço e o corpo) ficam;
//  3. ilhas soltas pequenas, longe do contorno, saem (manchas no fundo).
// Componentes conectados (4-vizinhos) num limiar de 50%.
function components(bin, w, h) {
  const N = w * h, lab = new Int32Array(N).fill(-1), sizes = [], touches = [];
  const stack = new Int32Array(N);
  for (let p0 = 0; p0 < N; p0++) {
    if (!bin[p0] || lab[p0] >= 0) continue;
    const id = sizes.length;
    let n = 0, sp = 0, edge = false;
    stack[sp++] = p0; lab[p0] = id;
    while (sp) {
      const p = stack[--sp]; n++;
      const x = p % w, y = (p / w) | 0;
      if (x === 0 || y === 0 || x === w - 1 || y === h - 1) edge = true;
      if (x > 0 && bin[p - 1] && lab[p - 1] < 0) { lab[p - 1] = id; stack[sp++] = p - 1; }
      if (x < w - 1 && bin[p + 1] && lab[p + 1] < 0) { lab[p + 1] = id; stack[sp++] = p + 1; }
      if (y > 0 && bin[p - w] && lab[p - w] < 0) { lab[p - w] = id; stack[sp++] = p - w; }
      if (y < h - 1 && bin[p + w] && lab[p + w] < 0) { lab[p + w] = id; stack[sp++] = p + w; }
    }
    sizes.push(n); touches.push(edge);
  }
  return { lab, sizes, touches };
}
export function fillHoles(mask, w, h, maxFrac = 0.02) {
  const N = w * h;
  let area = 0;
  const bg = new Uint8Array(N);
  for (let p = 0; p < N; p++) { if (mask[p] > 127) area++; else bg[p] = 1; }
  if (!area) return mask.slice();
  const { lab, sizes, touches } = components(bg, w, h);
  const out = mask.slice();
  const lim = area * maxFrac;
  for (let p = 0; p < N; p++) { const id = lab[p]; if (id >= 0 && !touches[id] && sizes[id] <= lim) out[p] = 255; }
  return out;
}
export function dropIslands(mask, w, h, minFrac = 0.01, keep = null) {
  const N = w * h;
  const fg = new Uint8Array(N);
  for (let p = 0; p < N; p++) fg[p] = mask[p] > 127 ? 1 : 0;
  const { lab, sizes } = components(fg, w, h);
  if (!sizes.length) return mask.slice();
  const big = Math.max(...sizes);
  // Ilhas que tocam o miolo protegido ficam sempre.
  const anchored = new Uint8Array(sizes.length);
  if (keep) for (let p = 0; p < N; p++) if (keep[p] && lab[p] >= 0) anchored[lab[p]] = 1;
  const out = mask.slice();
  for (let p = 0; p < N; p++) { const id = lab[p]; if (id >= 0 && !anchored[id] && sizes[id] < big * minFrac) out[p] = 0; }
  // Borda suave (abaixo de 50%) junto de uma ilha removida também sai.
  return out;
}
export function protectSubject(refined, coarse, w, h, band) {
  const core = growMask(coarse, w, h, -Math.max(2, Math.round(band * 1.5)));
  let out = refined.slice();
  for (let p = 0; p < out.length; p++) if (core[p] && out[p] < 255) out[p] = 255;
  out = fillHoles(out, w, h, 0.02);
  out = dropIslands(out, w, h, 0.01, core);
  return out;
}

export function guidedRefine(img, mask, r = 8, eps = 0.004) {
  const { width: w, height: h, data } = img;
  const N = w * h;
  const F = () => new Float32Array(N);
  const R = F(), G = F(), B = F(), P = F(), tmp = F();
  for (let p = 0; p < N; p++) { R[p] = data[p * 4] / 255; G[p] = data[p * 4 + 1] / 255; B[p] = data[p * 4 + 2] / 255; P[p] = mask[p] / 255; }
  const mul = (a, b) => { const o = F(); for (let i = 0; i < N; i++) o[i] = a[i] * b[i]; return o; };
  const box = (a) => boxSum(a, w, h, r, F(), tmp);
  const mR = box(R), mG = box(G), mB = box(B), mP = box(P);
  const mRP = box(mul(R, P)), mGP = box(mul(G, P)), mBP = box(mul(B, P));
  const vRR = box(mul(R, R)), vRG = box(mul(R, G)), vRB = box(mul(R, B)), vGG = box(mul(G, G)), vGB = box(mul(G, B)), vBB = box(mul(B, B));
  const aR = F(), aG = F(), aB = F(), bb = F();
  for (let i = 0; i < N; i++) {
    const cR = mRP[i] - mR[i] * mP[i], cG = mGP[i] - mG[i] * mP[i], cB = mBP[i] - mB[i] * mP[i];
    const rr = vRR[i] - mR[i] * mR[i] + eps, rg = vRG[i] - mR[i] * mG[i], rb = vRB[i] - mR[i] * mB[i];
    const gg = vGG[i] - mG[i] * mG[i] + eps, gb = vGB[i] - mG[i] * mB[i], b2 = vBB[i] - mB[i] * mB[i] + eps;
    // Inversa da covariância 3×3 (simétrica).
    const i00 = gg * b2 - gb * gb, i01 = gb * rb - rg * b2, i02 = rg * gb - gg * rb;
    const i11 = rr * b2 - rb * rb, i12 = rb * rg - rr * gb, i22 = rr * gg - rg * rg;
    const det = rr * i00 + rg * i01 + rb * i02 || 1e-9;
    const ar = (cR * i00 + cG * i01 + cB * i02) / det;
    const ag = (cR * i01 + cG * i11 + cB * i12) / det;
    const ab = (cR * i02 + cG * i12 + cB * i22) / det;
    aR[i] = ar; aG[i] = ag; aB[i] = ab;
    bb[i] = mP[i] - ar * mR[i] - ag * mG[i] - ab * mB[i];
  }
  const maR = box(aR), maG = box(aG), maB = box(aB), mb = box(bb);
  const out = new Uint8Array(N);
  for (let i = 0; i < N; i++) {
    let q = maR[i] * R[i] + maG[i] * G[i] + maB[i] * B[i] + mb[i];
    // Curva leve: miolo sólido, transição só na borda.
    q = (q - 0.06) / 0.88;
    out[i] = q <= 0 ? 0 : q >= 1 ? 255 : Math.round(q * 255);
  }
  return out;
}

// ---------- remoção por cor (conta-gotas) ----------
// Distância perceptual (ΔE em Lab) até a cor amostrada mais próxima, numa tabela
// de 64³ cores: o mesmo cálculo serve para a prévia ao vivo e para o resultado.
const LIN = new Float32Array(64);
for (let i = 0; i < 64; i++) { const c = (i * 4 + 2) / 255; LIN[i] = c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }
function labOf(lr, lg, lb) {
  let x = (0.4124 * lr + 0.3576 * lg + 0.1805 * lb) / 0.95047, y = 0.2126 * lr + 0.7152 * lg + 0.0722 * lb, z = (0.0193 * lr + 0.1192 * lg + 0.9505 * lb) / 1.08883;
  const f = (v) => (v > 0.008856 ? Math.cbrt(v) : 7.787 * v + 16 / 116);
  x = f(x); y = f(y); z = f(z);
  return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
}
const srgbLin = (v) => { const c = v / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
export function sampleLab(rgb) { return labOf(srgbLin(rgb[0]), srgbLin(rgb[1]), srgbLin(rgb[2])); }

let lutKey = '';
let lut = null;
export function colorDistanceLUT(samples) {
  const key = JSON.stringify(samples);
  if (key === lutKey && lut) return lut;
  const labs = samples.map(sampleLab);
  lut = new Float32Array(64 * 64 * 64);
  for (let r = 0; r < 64; r++) for (let g = 0; g < 64; g++) for (let b = 0; b < 64; b++) {
    const [L, A, B] = labOf(LIN[r], LIN[g], LIN[b]);
    let best = Infinity;
    for (const s of labs) { const d = (L - s[0]) ** 2 + (A - s[1]) ** 2 + (B - s[2]) ** 2; if (d < best) best = d; }
    lut[(r << 12) | (g << 6) | b] = Math.sqrt(best);
  }
  lutKey = key;
  return lut;
}

// tolerance e softness em ΔE. seeds = pontos [x, y] (em pixels desta imagem) de onde
// a região conectada parte; sem contiguous, a cor sai da imagem toda.
export function colorKey(img, { samples, tolerance = 14, softness = 8, contiguous = true, seeds = [], despill = true, invert = false }) {
  const { width: w, height: h, data } = img;
  const N = w * h;
  const out = new Uint8ClampedArray(data);
  if (!samples?.length) return mkImage(out, w, h);
  const L = colorDistanceLUT(samples);
  const soft = Math.max(0.5, softness);
  const band = tolerance + soft;
  const dist = new Float32Array(N);
  for (let p = 0; p < N; p++) { const i = p * 4; dist[p] = L[((data[i] >> 2) << 12) | ((data[i + 1] >> 2) << 6) | (data[i + 2] >> 2)]; }
  let reach = null;
  if (contiguous && seeds.length) {
    reach = new Uint8Array(N);
    const stack = new Int32Array(N);
    let sp = 0;
    for (const [sx, sy] of seeds) {
      const x = Math.round(sx), y = Math.round(sy);
      if (x < 0 || y < 0 || x >= w || y >= h) continue;
      const p = y * w + x;
      if (!reach[p] && dist[p] < band) { reach[p] = 1; stack[sp++] = p; }
    }
    while (sp) {
      const p = stack[--sp];
      const x = p % w;
      if (x > 0 && !reach[p - 1] && dist[p - 1] < band) { reach[p - 1] = 1; stack[sp++] = p - 1; }
      if (x < w - 1 && !reach[p + 1] && dist[p + 1] < band) { reach[p + 1] = 1; stack[sp++] = p + 1; }
      if (p >= w && !reach[p - w] && dist[p - w] < band) { reach[p - w] = 1; stack[sp++] = p - w; }
      if (p < N - w && !reach[p + w] && dist[p + w] < band) { reach[p + w] = 1; stack[sp++] = p + w; }
    }
  }
  // Cor de fundo média (para desfazer a mistura nas bordas).
  const key = samples.reduce((a, s) => [a[0] + s[0] / samples.length, a[1] + s[1] / samples.length, a[2] + s[2] / samples.length], [0, 0, 0]);
  const kCb = -0.1687 * key[0] - 0.3313 * key[1] + 0.5 * key[2], kCr = 0.5 * key[0] - 0.4187 * key[1] - 0.0813 * key[2];
  const kLen = Math.hypot(kCb, kCr);
  const spill = despill && kLen > 10;
  const ux = spill ? kCb / kLen : 0, uy = spill ? kCr / kLen : 0;
  for (let p = 0; p < N; p++) {
    const i = p * 4;
    const d = dist[p];
    let a = reach && !reach[p] ? 1 : d <= tolerance ? 0 : d >= band ? 1 : (d - tolerance) / soft;
    if (invert) a = 1 - a;
    if (a < 1 && a > 0.02 && despill && !invert) {
      // C = a·F + (1−a)·K  →  F = (C − (1−a)·K) / a
      for (let c = 0; c < 3; c++) out[i + c] = (data[i + c] - (1 - a) * key[c]) / a;
    }
    if (spill && a > 0 && !invert && d < band + soft * 2 + 12) {
      // Tira o reflexo da cor de fundo que sobra nas bordas do que fica.
      const r = out[i], g = out[i + 1], b = out[i + 2];
      const y = 0.299 * r + 0.587 * g + 0.114 * b;
      let cb = -0.1687 * r - 0.3313 * g + 0.5 * b, cr = 0.5 * r - 0.4187 * g - 0.0813 * b;
      const proj = cb * ux + cr * uy;
      if (proj > 0) {
        const wgt = Math.max(0, Math.min(1, 1 - (d - tolerance) / (soft * 3 + 12)));
        cb -= proj * ux * wgt; cr -= proj * uy * wgt;
        out[i] = y + 1.402 * cr; out[i + 1] = y - 0.344136 * cb - 0.714136 * cr; out[i + 2] = y + 1.772 * cb;
      }
    }
    out[i + 3] = data[i + 3] * a;
  }
  return mkImage(out, w, h);
}
// Fora do navegador (testes) não existe ImageData.
const mkImage = (data, w, h) => (typeof ImageData !== 'undefined' ? new ImageData(data, w, h) : { width: w, height: h, data });
