// Detecção e seleção locais (sem IA): varinha mágica precisa, refino de uma
// caixa até o contorno do objeto e o mapeamento da foto em elementos.
// Tudo trabalha em Lab (cor como o olho vê) e é puro: recebe {width, height,
// data} e devolve máscaras Uint8Array (0–255), testável fora da janela.
import { fillHoles, dropIslands, featherMask } from './removal.js';

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

// ---------- Lab ----------
const LIN = new Float32Array(256);
for (let i = 0; i < 256; i++) { const c = i / 255; LIN[i] = c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }
const fLab = (v) => (v > 0.008856 ? Math.cbrt(v) : 7.787 * v + 16 / 116);
export function rgbToLab(r, g, b) {
  const lr = LIN[r], lg = LIN[g], lb = LIN[b];
  const x = fLab((0.4124 * lr + 0.3576 * lg + 0.1805 * lb) / 0.95047);
  const y = fLab(0.2126 * lr + 0.7152 * lg + 0.0722 * lb);
  const z = fLab((0.0193 * lr + 0.1192 * lg + 0.9505 * lb) / 1.08883);
  return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
}
// Lab da imagem inteira, guardado por imagem: mexer na tolerância refaz a
// seleção na hora, sem converter tudo de novo.
const labCache = new WeakMap();
export function labImage(img) {
  const hit = labCache.get(img.data);
  if (hit) return hit;
  const N = img.width * img.height, d = img.data;
  const out = new Float32Array(N * 3);
  // Tabela para cores repetidas (fotos têm muitas): chave de 18 bits.
  const memo = new Map();
  for (let p = 0, i = 0; p < N; p++, i += 4) {
    const key = ((d[i] >> 2) << 12) | ((d[i + 1] >> 2) << 6) | (d[i + 2] >> 2);
    let v = memo.get(key);
    if (!v) { v = rgbToLab(d[i], d[i + 1], d[i + 2]); if (memo.size < 200000) memo.set(key, v); }
    out[p * 3] = v[0]; out[p * 3 + 1] = v[1]; out[p * 3 + 2] = v[2];
  }
  labCache.set(img.data, out);
  return out;
}
// Distância perceptual; o brilho pesa menos, para sombras suaves e reflexos
// não cortarem um objeto de uma cor só.
const dist = (L, p, l0, a0, b0, wl = 0.65) => {
  const dl = (L[p * 3] - l0) * wl, da = L[p * 3 + 1] - a0, db = L[p * 3 + 2] - b0;
  return Math.sqrt(dl * dl + da * da + db * db);
};

// Tolerância da interface (1–100) em ΔE.
export const wandDelta = (tolerance) => 1.5 + clamp(tolerance, 1, 100) * 0.55;

// ---------- varinha mágica ----------
// sample: raio da amostra (0 = só o pixel; 1 = 3×3; 2 = 5×5), para o ruído da
// foto não decidir a cor. softness (0–100): faixa de transição na borda.
// edgeStop: não atravessa contornos fortes mesmo com cores parecidas.
export function magicWandPro(img, sx, sy, { tolerance = 32, contiguous = true, sample = 1, softness = 35, edgeStop = true } = {}) {
  const { width: w, height: h } = img;
  const N = w * h;
  const L = labImage(img);
  sx = clamp(Math.round(sx), 0, w - 1); sy = clamp(Math.round(sy), 0, h - 1);
  let l0 = 0, a0 = 0, b0 = 0, n = 0;
  for (let y = sy - sample; y <= sy + sample; y++) for (let x = sx - sample; x <= sx + sample; x++) {
    if (x < 0 || y < 0 || x >= w || y >= h) continue;
    const p = y * w + x; l0 += L[p * 3]; a0 += L[p * 3 + 1]; b0 += L[p * 3 + 2]; n++;
  }
  l0 /= n; a0 /= n; b0 /= n;
  const tol = wandDelta(tolerance);
  const band = tol * clamp(softness, 0, 100) / 100;
  const soft = (d) => (d <= tol ? 255 : band > 0 && d < tol + band ? Math.round(255 * (1 - (d - tol) / band)) : 0);
  const mask = new Uint8Array(N);
  if (!contiguous) {
    for (let p = 0; p < N; p++) mask[p] = soft(dist(L, p, l0, a0, b0));
    return dropIslands(mask, w, h, 0.0005);
  }
  // Contorno forte: salto de brilho/cor entre vizinhos acima do limite.
  const edgeLim = Math.max(10, tol * 1.1);
  const step = (p, q) => {
    const dl = L[p * 3] - L[q * 3], da = L[p * 3 + 1] - L[q * 3 + 1], db = L[p * 3 + 2] - L[q * 3 + 2];
    return Math.sqrt(dl * dl + da * da + db * db);
  };
  const seen = new Uint8Array(N);
  const stack = new Int32Array(N);
  let sp = 0;
  const s0 = sy * w + sx;
  stack[sp++] = s0; seen[s0] = 1; mask[s0] = 255;
  while (sp) {
    const p = stack[--sp];
    const x = p % w, y = (p / w) | 0;
    for (let k = 0; k < 4; k++) {
      const q = k === 0 ? (x > 0 ? p - 1 : -1) : k === 1 ? (x < w - 1 ? p + 1 : -1) : k === 2 ? (y > 0 ? p - w : -1) : (y < h - 1 ? p + w : -1);
      if (q < 0 || seen[q]) continue;
      const d = dist(L, q, l0, a0, b0);
      const v = soft(d);
      if (!v) continue;
      seen[q] = 1;
      // Na faixa suave ou num contorno forte: marca parcial e para ali.
      if (d > tol || (edgeStop && d > tol * 0.45 && step(p, q) > edgeLim)) { mask[q] = Math.max(mask[q], d > tol ? v : 160); continue; }
      mask[q] = 255;
      stack[sp++] = q;
    }
  }
  // Pontinhos de brilho e ruído dentro da área viram parte dela.
  return fillHoles(mask, w, h, 0.01);
}

// ---------- k-médias em Lab ----------
function rng(seed) { let s = seed >>> 0 || 1; return () => { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; return (s >>> 0) / 4294967296; }; }
export function kmeans(pts, k, iters = 8, seed = 7) {
  const n = pts.length / 3;
  if (!n) return [];
  k = Math.min(k, n);
  const r = rng(seed);
  const C = [];
  // k-means++ simples: cada novo centro longe dos já escolhidos.
  const first = Math.floor(r() * n);
  C.push([pts[first * 3], pts[first * 3 + 1], pts[first * 3 + 2]]);
  const dmin = new Float32Array(n).fill(Infinity);
  while (C.length < k) {
    const c = C[C.length - 1];
    let sum = 0;
    for (let i = 0; i < n; i++) { const d = (pts[i * 3] - c[0]) ** 2 + (pts[i * 3 + 1] - c[1]) ** 2 + (pts[i * 3 + 2] - c[2]) ** 2; if (d < dmin[i]) dmin[i] = d; sum += dmin[i]; }
    let t = r() * sum, j = 0;
    for (; j < n - 1; j++) { t -= dmin[j]; if (t <= 0) break; }
    C.push([pts[j * 3], pts[j * 3 + 1], pts[j * 3 + 2]]);
  }
  const lab = new Int32Array(n);
  for (let it = 0; it < iters; it++) {
    const acc = C.map(() => [0, 0, 0, 0]);
    for (let i = 0; i < n; i++) {
      let best = 0, bd = Infinity;
      for (let c = 0; c < C.length; c++) { const d = (pts[i * 3] - C[c][0]) ** 2 + (pts[i * 3 + 1] - C[c][1]) ** 2 + (pts[i * 3 + 2] - C[c][2]) ** 2; if (d < bd) { bd = d; best = c; } }
      lab[i] = best; const a = acc[best]; a[0] += pts[i * 3]; a[1] += pts[i * 3 + 1]; a[2] += pts[i * 3 + 2]; a[3]++;
    }
    for (let c = 0; c < C.length; c++) if (acc[c][3]) C[c] = [acc[c][0] / acc[c][3], acc[c][1] / acc[c][3], acc[c][2] / acc[c][3]];
  }
  C.labels = lab;
  return C;
}
const nearest = (C, l, a, b) => { let bd = Infinity; for (const c of C) { const d = (l - c[0]) ** 2 + (a - c[1]) ** 2 + (b - c[2]) ** 2; if (d < bd) bd = d; } return Math.sqrt(bd); };

// ---------- caixa → contorno do objeto ----------
// A IA devolve só a caixa. Aqui as cores da borda da caixa (o fundo em volta)
// e as do miolo (o objeto) são aprendidas; cada pixel vai para o lado mais
// parecido, com uma leve preferência pelo centro. Fica o pedaço ligado ao
// miolo, sem furos. Devolve a máscara na imagem inteira.
export function refineBoxMask(img, box) {
  const { width: W, height: H } = img;
  const L = labImage(img);
  const x0 = clamp(Math.floor(box.x), 0, W - 1), y0 = clamp(Math.floor(box.y), 0, H - 1);
  const x1 = clamp(Math.ceil(box.x + box.w), x0 + 1, W), y1 = clamp(Math.ceil(box.y + box.h), y0 + 1, H);
  const bw = x1 - x0, bh = y1 - y0;
  const out = new Uint8Array(W * H);
  if (bw < 4 || bh < 4) { for (let y = y0; y < y1; y++) out.fill(255, y * W + x0, y * W + x1); return out; }
  const ring = Math.max(2, Math.round(Math.min(bw, bh) * 0.06));
  const bgPts = [], fgPts = [];
  const stepS = Math.max(1, Math.round(Math.sqrt((bw * bh) / 6000)));
  const cx = x0 + bw / 2, cy = y0 + bh / 2;
  // Fundo: anel dentro da borda da caixa e logo fora dela.
  for (let y = Math.max(0, y0 - ring); y < Math.min(H, y1 + ring); y += stepS) {
    for (let x = Math.max(0, x0 - ring); x < Math.min(W, x1 + ring); x += stepS) {
      const inner = x >= x0 + ring && x < x1 - ring && y >= y0 + ring && y < y1 - ring;
      const p = y * W + x;
      if (!inner) bgPts.push(L[p * 3], L[p * 3 + 1], L[p * 3 + 2]);
      else {
        const ex = (x - cx) / (bw * 0.5), ey = (y - cy) / (bh * 0.5);
        if (ex * ex + ey * ey < 0.3) fgPts.push(L[p * 3], L[p * 3 + 1], L[p * 3 + 2]);
      }
    }
  }
  const BG = kmeans(Float32Array.from(bgPts), 6, 6, 3);
  const FG = kmeans(Float32Array.from(fgPts.length ? fgPts : bgPts), 5, 6, 5);
  const score = new Float32Array(bw * bh);
  for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) {
    const p = (y + y0) * W + x + x0;
    const l = L[p * 3], a = L[p * 3 + 1], b = L[p * 3 + 2];
    const db = nearest(BG, l, a, b), df = nearest(FG, l, a, b);
    const ex = (x + x0 - cx) / (bw * 0.5), ey = (y + y0 - cy) / (bh * 0.5);
    const prior = clamp(1 - (ex * ex + ey * ey) * 0.7, 0, 1);
    score[y * bw + x] = (db / (db + df + 1e-6)) * 0.78 + prior * 0.22;
  }
  // Suaviza a decisão (3×3) antes do corte, para a borda não serrilhar.
  const sm = new Uint8Array(bw * bh);
  for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) {
    let s = 0, c = 0;
    for (let yy = Math.max(0, y - 1); yy <= Math.min(bh - 1, y + 1); yy++) for (let xx = Math.max(0, x - 1); xx <= Math.min(bw - 1, x + 1); xx++) { s += score[yy * bw + xx]; c++; }
    sm[y * bw + x] = s / c > 0.5 ? 255 : 0;
  }
  // Fica o maior pedaço que toca o miolo; furos internos são preenchidos.
  let m = keepCentral(sm, bw, bh);
  m = fillHoles(m, bw, bh, 0.15);
  if (!m.some((v) => v)) m = sm; // nada ficou: vale a classificação crua
  m = featherMask(m, bw, bh, Math.max(1, Math.round(Math.min(bw, bh) / 160)));
  for (let y = 0; y < bh; y++) out.set(m.subarray(y * bw, y * bw + bw), (y + y0) * W + x0);
  return out;
}
function keepCentral(bin, w, h) {
  const N = w * h, lab = new Int32Array(N).fill(-1), stack = new Int32Array(N);
  const cx0 = Math.floor(w * 0.3), cx1 = Math.ceil(w * 0.7), cy0 = Math.floor(h * 0.3), cy1 = Math.ceil(h * 0.7);
  let best = -1, bestScore = -1;
  const sizes = [];
  for (let p0 = 0; p0 < N; p0++) {
    if (!bin[p0] || lab[p0] >= 0) continue;
    const id = sizes.length;
    let n = 0, core = 0, sp = 0;
    stack[sp++] = p0; lab[p0] = id;
    while (sp) {
      const p = stack[--sp]; n++;
      const x = p % w, y = (p / w) | 0;
      if (x >= cx0 && x < cx1 && y >= cy0 && y < cy1) core++;
      if (x > 0 && bin[p - 1] && lab[p - 1] < 0) { lab[p - 1] = id; stack[sp++] = p - 1; }
      if (x < w - 1 && bin[p + 1] && lab[p + 1] < 0) { lab[p + 1] = id; stack[sp++] = p + 1; }
      if (y > 0 && bin[p - w] && lab[p - w] < 0) { lab[p - w] = id; stack[sp++] = p - w; }
      if (y < h - 1 && bin[p + w] && lab[p + w] < 0) { lab[p + w] = id; stack[sp++] = p + w; }
    }
    sizes.push(n);
    const sc = core * 4 + n;
    if (sc > bestScore) { bestScore = sc; best = id; }
  }
  const out = new Uint8Array(N);
  if (best < 0) return out;
  // Outros pedaços grandes que também tocam o miolo ficam (braço e corpo).
  for (let p = 0; p < N; p++) { const id = lab[p]; if (id === best || (id >= 0 && sizes[id] > sizes[best] * 0.25)) out[p] = 255; }
  return out;
}

// ---------- mapear a foto em elementos ----------
// Para uma imagem pequena (até ~256 px): agrupa cores parecidas (k-médias),
// separa em pedaços conectados, junta os miúdos ao vizinho e os vizinhos de
// cor quase igual. Cada elemento vem com a própria máscara (nesta escala).
export function localSegments(img, { k = 10, minFrac = 0.006, maxRegions = 14 } = {}) {
  const { width: w, height: h } = img;
  const N = w * h;
  const L0 = labImage(img);
  // Desfoque 3×3 em Lab: textura fina não vira dezenas de pedaços.
  const L = new Float32Array(N * 3);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let a = 0, b = 0, c = 0, n = 0;
    for (let yy = Math.max(0, y - 1); yy <= Math.min(h - 1, y + 1); yy++) for (let xx = Math.max(0, x - 1); xx <= Math.min(w - 1, x + 1); xx++) { const q = (yy * w + xx) * 3; a += L0[q]; b += L0[q + 1]; c += L0[q + 2]; n++; }
    const p = (y * w + x) * 3; L[p] = a / n; L[p + 1] = b / n; L[p + 2] = c / n;
  }
  const C = kmeans(L, k, 10, 11);
  const cl = C.labels;
  // Pedaços conectados da mesma cor.
  const reg = new Int32Array(N).fill(-1), stack = new Int32Array(N);
  let R = 0;
  for (let p0 = 0; p0 < N; p0++) {
    if (reg[p0] >= 0) continue;
    const c = cl[p0]; let sp = 0; stack[sp++] = p0; reg[p0] = R;
    while (sp) {
      const p = stack[--sp]; const x = p % w, y = (p / w) | 0;
      if (x > 0 && reg[p - 1] < 0 && cl[p - 1] === c) { reg[p - 1] = R; stack[sp++] = p - 1; }
      if (x < w - 1 && reg[p + 1] < 0 && cl[p + 1] === c) { reg[p + 1] = R; stack[sp++] = p + 1; }
      if (y > 0 && reg[p - w] < 0 && cl[p - w] === c) { reg[p - w] = R; stack[sp++] = p - w; }
      if (y < h - 1 && reg[p + w] < 0 && cl[p + w] === c) { reg[p + w] = R; stack[sp++] = p + w; }
    }
    R++;
  }
  // União de regiões (pai de cada uma).
  const par = Int32Array.from({ length: R }, (_, i) => i);
  const find = (i) => { while (par[i] !== i) { par[i] = par[par[i]]; i = par[i]; } return i; };
  const stats = () => {
    const S = new Map();
    for (let p = 0; p < N; p++) {
      const r = find(reg[p]);
      let s = S.get(r);
      if (!s) { s = { n: 0, l: 0, a: 0, b: 0 }; S.set(r, s); }
      s.n++; s.l += L[p * 3]; s.a += L[p * 3 + 1]; s.b += L[p * 3 + 2];
    }
    return S;
  };
  const adjacency = () => {
    const A = new Map();
    const add = (a, b) => { if (a === b) return; const k2 = a < b ? `${a},${b}` : `${b},${a}`; A.set(k2, (A.get(k2) || 0) + 1); };
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const p = y * w + x, r = find(reg[p]);
      if (x < w - 1) add(r, find(reg[p + 1]));
      if (y < h - 1) add(r, find(reg[p + w]));
    }
    return A;
  };
  const minA = Math.max(4, N * minFrac);
  for (let pass = 0; pass < 4; pass++) {
    const S = stats(), A = adjacency();
    // Vizinho com mais fronteira para cada pedaço miúdo.
    const bestN = new Map();
    for (const [k2, cnt] of A) {
      const [a, b] = k2.split(',').map(Number);
      for (const [u, v] of [[a, b], [b, a]]) {
        if (S.get(u).n >= minA) continue;
        const cur = bestN.get(u);
        if (!cur || cnt > cur.cnt) bestN.set(u, { v, cnt });
      }
    }
    let merged = 0;
    for (const [u, { v }] of bestN) { const a = find(u), b = find(v); if (a !== b) { par[a] = b; merged++; } }
    if (!merged) break;
  }
  // Vizinhos de cor quase igual (a k-médias cortou um degradê). Só entre
  // pedaços já grandes e com as médias atuais, um par por vez: uma faixa de
  // transição não pode servir de ponte entre duas cores diferentes.
  for (let pass = 0; pass < 3; pass++) {
    const S = stats(), A = adjacency();
    const pairs = [];
    for (const [k2] of A) {
      const [a, b] = k2.split(',').map(Number);
      const sa = S.get(a), sb = S.get(b);
      if (!sa || !sb) continue;
      const d = Math.hypot((sa.l / sa.n - sb.l / sb.n) * 0.65, sa.a / sa.n - sb.a / sb.n, sa.b / sa.n - sb.b / sb.n);
      if (d < 7) pairs.push([d, a, b]);
    }
    pairs.sort((x, y) => x[0] - y[0]);
    const used = new Set();
    for (const [, a, b] of pairs) { if (used.has(a) || used.has(b)) continue; used.add(a); used.add(b); par[find(a)] = find(b); }
    if (!used.size) break;
  }
  // Monta os elementos.
  const S = new Map();
  for (let p = 0; p < N; p++) {
    const r = find(reg[p]);
    let s = S.get(r);
    if (!s) { s = { id: r, n: 0, l: 0, a: 0, b: 0, x0: w, y0: h, x1: 0, y1: 0, edge: 0 }; S.set(r, s); }
    const x = p % w, y = (p / w) | 0;
    s.n++; s.l += L0[p * 3]; s.a += L0[p * 3 + 1]; s.b += L0[p * 3 + 2];
    if (x < s.x0) s.x0 = x; if (x > s.x1) s.x1 = x; if (y < s.y0) s.y0 = y; if (y > s.y1) s.y1 = y;
    if (x === 0 || y === 0 || x === w - 1 || y === h - 1) s.edge++;
  }
  const perim = 2 * (w + h) - 4;
  // Faixas finas de transição entre duas cores (contornos) não são elementos.
  const solid = (s) => s.n / ((s.x1 - s.x0 + 1) * (s.y1 - s.y0 + 1)) >= 0.3 || s.n >= N * 0.03;
  let list = [...S.values()].filter((s) => s.n >= minA && s.n < N * 0.92 && solid(s)).map((s) => ({
    rid: s.id, area: s.n / N, border: s.edge / perim,
    lab: [s.l / s.n, s.a / s.n, s.b / s.n],
    box: { x: s.x0 / w, y: s.y0 / h, w: (s.x1 - s.x0 + 1) / w, h: (s.y1 - s.y0 + 1) / h },
  }));
  // Objetos (soltos no meio) primeiro, maiores antes; depois as áreas de fundo.
  list.forEach((s) => { s.bg = s.border > 0.2 || s.area > 0.45; });
  list.sort((a, b) => (a.bg - b.bg) || b.area - a.area);
  list = list.slice(0, maxRegions);
  for (const s of list) {
    const m = new Uint8Array(N);
    for (let p = 0; p < N; p++) if (find(reg[p]) === s.rid) m[p] = 255;
    s.mask = fillHoles(m, w, h, 0.05);
    s.w = w; s.h = h;
    s.color = colorName(s.lab);
  }
  return list;
}

// Nome da cor (chave de tradução col_*) a partir de Lab.
export function colorName([l, a, b]) {
  const c = Math.hypot(a, b);
  if (c < 9) return l > 82 ? 'white' : l < 22 ? 'black' : 'gray';
  const hue = (Math.atan2(b, a) * 180 / Math.PI + 360) % 360;
  if (hue > 25 && hue < 80 && l < 45 && c < 42) return 'brown';
  if (hue >= 345 || hue < 42) return l > 72 && c < 40 ? 'pink' : 'red';
  if (hue < 68) return 'orange';
  if (hue < 105) return 'yellow';
  if (hue < 170) return 'green';
  if (hue < 225) return 'cyan';
  if (hue < 300) return 'blue';
  return l > 65 ? 'pink' : 'purple';
}

// Elemento sob um ponto (em frações 0–1 da imagem): o menor que contém o ponto.
export function segmentAt(segs, fx, fy) {
  let best = null;
  for (const s of segs) {
    if (!s.mask) continue;
    const x = clamp(Math.floor(fx * s.w), 0, s.w - 1), y = clamp(Math.floor(fy * s.h), 0, s.h - 1);
    if (s.mask[y * s.w + x] > 127 && (!best || s.area < best.area)) best = s;
  }
  return best;
}
