// Colagens e páginas de revista em quadrinhos: o modelo (layouts, designs,
// fundos) e o desenho da página. A interface fica em collage-ui.js.
//
// Uma colagem é { page, layout, style, cells }:
//   page   { id, w, h }                  tamanho em pixels
//   layout { family, n, variant, tree | free }
//          tree: nós { d: 'x'|'y', r, k, a, b } (corte vertical "x" ou horizontal
//          "y" na razão r, inclinado por k) e folhas { leaf: i }
//          free: quadros soltos { x, y, w, h, rot, shape } em frações da área útil
//   style  fundo, espaçamento, margem, cantos, borda, sombra, moldura, efeito
//   cells  [{ src, zoom, ox, oy, rot, flip, filter, fit, matte, caption }] uma por quadro
//          caption: legenda escrita pela pessoa (nunca o nome do arquivo)
//          fit 'cover' (padrão) preenche o quadro cortando; 'contain' mostra a
//          foto inteira, com o resto do quadro em matte ('blur', 'none' ou cor)
import { makeCanvas, ctx2d } from './doc.js';

export const PAGE_SIZES = [
  { id: 'p45', w: 2400, h: 3000 }, { id: 'sq', w: 3000, h: 3000 }, { id: 'p34', w: 2400, h: 3200 }, { id: 'p23', w: 2400, h: 3600 },
  { id: 'story', w: 1800, h: 3200 }, { id: 'wide', w: 3200, h: 1800 }, { id: 'l43', w: 3200, h: 2400 }, { id: 'l32', w: 3300, h: 2200 },
  { id: 'a4p', w: 2480, h: 3508 }, { id: 'a4l', w: 3508, h: 2480 }, { id: 'comic', w: 1988, h: 3075 }, { id: 'gibi', w: 1594, h: 2244 },
];

// ---------- aleatório reproduzível (a mesma variação gera o mesmo layout) ----------
function rng(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

// ---------- árvore de cortes ----------
const L = () => ({ leaf: 0 });
const cut = (d, r, a, b, k = 0) => ({ d, r, k, a, b });
// n quadros em sequência numa direção, com tamanhos iguais (ou pesos).
function seq(n, d, weights, slant = 0, alt = true) {
  const w = weights || Array(n).fill(1);
  const build = (i) => {
    if (i === n - 1) return L();
    const rest = w.slice(i).reduce((x, y) => x + y, 0);
    const k = slant ? slant * (alt && i % 2 ? -1 : 1) : 0;
    return cut(d, w[i] / rest, L(), build(i + 1), k);
  };
  return build(0);
}
function numberLeaves(node) {
  let i = 0;
  const walk = (nd) => { if ('leaf' in nd) nd.leaf = i++; else { walk(nd.a); walk(nd.b); } };
  walk(node);
  return node;
}
// Distribui n em linhas (ex.: 7 → [3, 2, 2]).
function rowsOf(n, cols) {
  const rows = Math.ceil(n / cols);
  const base = Math.floor(n / rows), extra = n % rows;
  return Array.from({ length: rows }, (_, i) => base + (i < extra ? 1 : 0));
}

// Famílias de layout: cada uma devolve a árvore (ou quadros livres) para n fotos.
export const FAMILIES = [
  { id: 'grid', variants: 2, min: 1, make: (n, v) => { const cols = v ? Math.max(1, Math.floor(Math.sqrt(n))) : Math.ceil(Math.sqrt(n)); const rows = rowsOf(n, cols); return seq(rows.length, 'y', null, 0).a ? stackRows(rows, 0, 0) : seq(rows[0], 'x'); } },
  { id: 'hero', variants: 4, min: 2, make: (n, v) => heroLayout(n, v) },
  { id: 'columns', variants: 2, min: 2, make: (n, v) => seq(n, v ? 'y' : 'x') },
  { id: 'mosaic', variants: 4, min: 3, make: (n, v) => mosaic(n, v) },
  { id: 'magazine', variants: 3, min: 3, make: (n, v) => magazine(n, v) },
  { id: 'comic', variants: 4, min: 2, make: (n, v) => comic(n, v) },
  { id: 'diagonal', variants: 2, min: 2, make: (n, v) => seq(n, v ? 'y' : 'x', null, 0.22, true) },
  { id: 'scatter', variants: 4, min: 1, free: true, make: (n, v) => scatter(n, v) },
  { id: 'circles', variants: 2, min: 1, free: true, make: (n, v) => circles(n, v) },
  { id: 'honeycomb', variants: 1, min: 2, free: true, make: (n) => honeycomb(n) },
  { id: 'wall', variants: 3, min: 4, make: (n, v) => photoWall(n, v) },
  { id: 'clothesline', variants: 3, min: 1, free: true, make: (n, v) => clothesline(n, v) },
  { id: 'heart', variants: 2, min: 9, free: true, make: (n, v) => heartShape(n, v) },
];

// Parede de fotos (mosaico): fileiras cheias com larguras variadas (v0), fotos
// maiores (v1) ou colunas de alturas variadas, como um painel (v2).
function photoWall(n, v) {
  const rnd = rng(2207 + v * 59 + n * 3);
  const per = v === 1 ? [2, 3] : [3, 5];
  const lines = [];
  let left = n;
  while (left > 0) { let c = per[0] + Math.floor(rnd() * (per[1] - per[0] + 1)); if (left - c > 0 && left - c < per[0]) c = left - per[0] >= per[0] ? c : left; c = Math.min(c, left); lines.push(c); left -= c; }
  const along = v === 2 ? 'y' : 'x', across = v === 2 ? 'x' : 'y';
  const build = (li) => {
    const cnt = lines[li];
    const line = seq(cnt, along, Array.from({ length: cnt }, () => 0.6 + rnd() * 0.9));
    if (li === lines.length - 1) return line;
    const rest = lines.length - li;
    return cut(across, Math.min(0.8, (1 / rest) * (0.85 + rnd() * 0.3)), line, build(li + 1));
  };
  return build(0);
}

// Varal: fotos penduradas em 1 a 3 cordas, com prendedores; a corda faz
// barriga entre os prendedores. pin = onde o prendedor segura (topo da foto).
function clothesline(n, v) {
  const rnd = rng(5311 + v * 71 + n * 11);
  const L = Math.min(4, n <= 2 ? 1 : n <= 6 ? 2 : n <= 12 ? 3 : 4);
  const per = Array.from({ length: L }, (_, j) => Math.floor(n / L) + (j < n % L ? 1 : 0));
  const cells = [];
  per.forEach((cnt, j) => {
    const band = 1 / L;
    const lineY = j * band + band * 0.1;
    const cw = 1 / cnt;
    const w = Math.min(cw * 0.78, band * 0.82 * (v === 2 ? 1 : 0.84));
    const h = v === 2 ? w : w / 0.84;
    for (let k = 0; k < cnt; k++) {
      const cx = (k + 0.5) * cw + (rnd() - 0.5) * cw * 0.12;
      const sag = Math.sin(((k + 0.5) / cnt) * Math.PI) * band * 0.06;
      const rot = (rnd() - 0.5) * (v === 1 ? 0.06 : 0.18);
      const top = lineY + sag + band * 0.03;
      cells.push({ x: cx - w / 2, y: top, w, h: Math.min(h, band * 0.86), rot, shape: 'rect', pin: { x: cx, y: top, line: j } });
    }
  });
  return cells;
}

// Coração. Até 18 fotos, elas seguem o contorno (simétricas, uma na ponta) e,
// se sobrar uma, ela fica grande no meio. Acima disso, o coração é preenchido
// por fotos quadradas. v1 gira as fotos de leve, como coladas à mão.
// u: true mantém as proporções em qualquer página (escala única, centrada).
const HEART = (() => {
  const curve = (t) => [16 * Math.sin(t) ** 3, -(13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t))];
  const N = 720;
  const pts = Array.from({ length: N }, (_, k) => curve((k / N) * Math.PI * 2));
  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
  const span = Math.max(x1 - x0, y1 - y0);
  // Normalizado para [0,1] mantendo a proporção.
  const norm = pts.map(([x, y]) => [(x - (x0 + x1) / 2) / span + 0.5, (y - (y0 + y1) / 2) / span + 0.5]);
  const len = [0];
  for (let k = 1; k <= N; k++) { const a = norm[k - 1], b = norm[k % N]; len.push(len[k - 1] + Math.hypot(b[0] - a[0], b[1] - a[1])); }
  return { norm, len, N, L: len[N] };
})();
function heartAt(d) {
  const { norm, len, N } = HEART;
  let lo = 0, hi = N;
  while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (len[mid] <= d) lo = mid; else hi = mid; }
  const a = norm[lo], b = norm[(lo + 1) % N];
  const f = (d - len[lo]) / (len[lo + 1] - len[lo] || 1);
  return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f];
}
function heartShape(n, v = 0) {
  const rnd = rng(6007 + n * 13 + v);
  const rot = () => (v === 1 ? (rnd() - 0.5) * 0.22 : 0);
  const out = [];
  const place = (cx, cy, size) => out.push({ x: cx - size / 2, y: cy - size / 2, w: size, h: size, rot: rot(), shape: 'rect', square: true, u: true });
  if (n <= 18) {
    // Número ímpar no contorno, com a foto do meio na ponta de baixo e os
    // lados espelhados. g é a folga junto ao vinco de cima: escolhe a que deixa
    // as fotos maiores sem que se cubram (quadrados não se cobrem quando a
    // maior diferença em x ou y entre centros passa do lado).
    const ring = n % 2 ? n : n - 1;
    const cheb = (a, b) => Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]));
    const step = HEART.L / ring;
    let best = null;
    for (let q = 1; q <= 24; q++) {
      const g = step * (q / 24);
      const ps = Array.from({ length: ring }, (_, j) => heartAt(g + (j * (HEART.L - 2 * g)) / (ring - 1)));
      let D = Infinity;
      for (let j = 0; j < ring; j++) for (let i = j + 1; i < ring; i++) D = Math.min(D, cheb(ps[j], ps[i]));
      if (!best || D > best.D) best = { D, ps };
    }
    const su = best.D * (v === 1 ? 1.12 : 0.97);
    const k = 1 / (1 + su), pad = (su * k) / 2;
    for (const [px, py] of best.ps) place(pad + px * k, pad + py * k, su * k);
    if (ring < n) {
      // A foto que sobra vai no meio, do maior tamanho que não cobre o anel.
      const top = HEART.norm[0], tip = HEART.norm[HEART.N / 2];
      const c = [(top[0] + tip[0]) / 2, (top[1] + tip[1]) / 2];
      const sc = Math.min(su * 2.4, Math.min(...best.ps.map((p) => 2 * cheb(c, p) - su)) * 0.92);
      place(pad + c[0] * k, pad + c[1] * k, Math.max(su, sc) * k);
    }
    return out;
  }
  // Preenchido: a grade mais grossa que ainda tem lugar para todas as fotos.
  for (let cols = 5; cols < 60; cols++) {
    const cw = 1 / cols;
    const cand = [];
    for (let r = 0; r < cols; r++) for (let c = 0; c < cols; c++) {
      const px = (c + 0.5) * cw, py = (r + 0.5) * cw;
      if (pointInPoly(HEART.norm, px, py)) cand.push({ px, py, d: Math.hypot(px - 0.5, py - 0.45) });
    }
    if (cand.length < n) continue;
    // Sobras saem do miolo, simétricas em relação ao eixo do coração.
    const keep = cand.sort((a, b) => b.d - a.d || a.px - b.px).slice(0, n);
    for (const p of keep) place(p.px, p.py, cw * 0.94);
    return out;
  }
  return circles(n, 0);
}

function stackRows(rows, slantRow, slantCell) {
  const build = (i) => {
    const row = seq(rows[i], 'x', null, slantCell);
    if (i === rows.length - 1) return row;
    const rest = rows.length - i;
    return cut('y', 1 / rest, row, build(i + 1), slantRow * (i % 2 ? -1 : 1));
  };
  return build(0);
}

function heroLayout(n, v) {
  const rest = n - 1;
  const d = v === 0 || v === 2 ? 'x' : 'y';
  const sub = rest <= 3 ? seq(rest, d === 'x' ? 'y' : 'x') : stackRowsDir(rest, d === 'x' ? 'y' : 'x');
  const r = rest <= 2 ? 0.6 : 0.64;
  return v < 2 ? cut(d, r, L(), sub) : cut(d, 1 - r, sub, L());
}
function stackRowsDir(n, d) {
  // Grade dentro de uma faixa: d é a direção em que a faixa é comprida.
  const lines = Math.ceil(n / 3);
  const per = rowsOf(n, Math.ceil(n / lines));
  const other = d === 'x' ? 'y' : 'x';
  const build = (i) => { const row = seq(per[i], d); return i === per.length - 1 ? row : cut(other, 1 / (per.length - i), row, build(i + 1)); };
  return build(0);
}

function mosaic(n, v) {
  const rnd = rng(9173 + v * 131 + n * 7);
  const build = (m, depth) => {
    if (m === 1) return L();
    const a = v % 2 ? Math.ceil(m / 2) : Math.floor(m / 2) || 1;
    const b = m - a;
    const r = Math.min(0.75, Math.max(0.25, a / m + (rnd() - 0.5) * 0.16));
    const d = (depth + v) % 2 ? 'y' : 'x';
    return cut(d, r, build(a, depth + 1), build(b, depth + 1));
  };
  return build(n, 0);
}

function magazine(n, v) {
  const rest = n - 1;
  const bottom = rest <= 4 ? seq(rest, 'x') : stackRows(rowsOf(rest, Math.ceil(rest / 2)), 0, 0);
  if (v === 0) return cut('y', 0.62, L(), bottom);
  if (v === 1) return cut('y', 0.38, bottom, L());
  // Destaque à esquerda com coluna de miniaturas.
  return cut('x', 0.66, L(), rest <= 4 ? seq(rest, 'y') : stackRowsDir(rest, 'y'));
}

function comic(n, v) {
  // Linhas de 1 a 3 quadros, com sarjetas inclinadas como numa página de HQ.
  const rnd = rng(4421 + v * 97 + n * 13);
  const rows = [];
  let left = n;
  const pattern = [[1, 2, 3], [2, 1, 2], [3, 2, 1], [2, 2, 1]][v % 4];
  let i = 0;
  while (left > 0) { const c = Math.min(left, pattern[i % pattern.length]); rows.push(c); left -= c; i++; }
  const build = (ri) => {
    const cnt = rows[ri];
    const weights = Array.from({ length: cnt }, () => 0.8 + rnd() * 0.6);
    const row = seq(cnt, 'x', weights, cnt > 1 ? 0.06 + rnd() * 0.05 : 0, true);
    if (ri === rows.length - 1) return row;
    const restRows = rows.length - ri;
    const h = (1 / restRows) * (cnt === 1 ? 1.15 : 0.95);
    return cut('y', Math.min(0.7, h), row, build(ri + 1), (rnd() - 0.5) * 0.06);
  };
  return build(0);
}

function scatter(n, v) {
  const rnd = rng(733 + v * 211 + n * 17);
  const cols = Math.max(1, Math.round(Math.sqrt(n * (v === 2 ? 1.6 : 1))));
  const rows = Math.ceil(n / cols);
  const cw = 1 / cols, ch = 1 / rows;
  // v3 (mural arrumado): fotos menores, sem se cobrirem, giro leve.
  const tidy = v === 3;
  const size = tidy ? Math.min(cw * 0.86, ch * 0.86 * 0.84) : Math.min(cw * 1.08, ch * 1.08 * 0.84);
  const cells = [];
  for (let i = 0; i < n; i++) {
    const c = i % cols, r = Math.floor(i / cols);
    const inRow = r === rows - 1 ? n - r * cols : cols;
    const off = (cols - inRow) * cw / 2;
    const w = size, h = size / 0.84;
    const jit = tidy ? 0.06 : 1;
    const cx = off + (c + 0.5) * cw + (rnd() - 0.5) * cw * 0.18 * jit, cy = (r + 0.5) * ch + (rnd() - 0.5) * ch * 0.16 * jit;
    cells.push({ x: cx - w / 2, y: cy - h / 2, w, h: Math.min(h, ch * (tidy ? 0.9 : 1.12)), rot: (rnd() - 0.5) * (v === 1 ? 0.12 : tidy ? 0.1 : 0.26), shape: 'rect' });
  }
  return cells;
}

function circles(n, v) {
  const cols = Math.max(1, Math.ceil(Math.sqrt(n)));
  const rows = Math.ceil(n / cols);
  const cells = [];
  for (let i = 0; i < n; i++) {
    const c = i % cols, r = Math.floor(i / cols);
    const inRow = r === rows - 1 ? n - r * cols : cols;
    const cw = 1 / cols, ch = 1 / rows;
    const d = Math.min(cw, ch) * (v ? 0.98 - (i % 3) * 0.12 : 0.94);
    const off = (cols - inRow) * cw / 2;
    cells.push({ x: off + (c + 0.5) * cw - d / 2, y: (r + 0.5) * ch - d / 2, w: d, h: d, rot: 0, shape: 'ellipse', square: true });
  }
  return cells;
}

function honeycomb(n) {
  const cols = Math.max(1, Math.ceil(Math.sqrt(n * 1.2)));
  const rows = Math.ceil(n / cols);
  const cells = [];
  const cw = 1 / (cols + 0.5), ch = 1 / (rows * 0.78 + 0.22);
  for (let i = 0; i < n; i++) {
    const c = i % cols, r = Math.floor(i / cols);
    const x = c * cw + (r % 2 ? cw / 2 : 0), y = r * ch * 0.78;
    cells.push({ x: x + cw * 0.03, y: y + ch * 0.03, w: cw * 0.94, h: ch * 0.94, rot: 0, shape: 'hex' });
  }
  return cells;
}

export function makeLayout(family, n, variant = 0) {
  const f = FAMILIES.find((x) => x.id === family) || FAMILIES[0];
  const v = variant % f.variants;
  if (f.free) return { family: f.id, n, variant: v, free: f.make(n, v) };
  return { family: f.id, n, variant: v, tree: numberLeaves(f.make(n, v)) };
}
export const familiesFor = (n) => FAMILIES.filter((f) => n >= f.min);

// ---------- designs ----------
export const DESIGNS = [
  { id: 'minimal', style: { bg: { type: 'solid', c1: '#ffffff' }, gap: 10, margin: 10, radius: 0, border: 0, borderColor: '#ffffff', shadow: 0, frame: 'none', filter: 'none' } },
  { id: 'gallery', style: { bg: { type: 'solid', c1: '#f6f5f2' }, gap: 34, margin: 60, radius: 0, border: 3, borderColor: '#ffffff', shadow: 10, frame: 'none', filter: 'none' } },
  { id: 'rounded', style: { bg: { type: 'gradient', c1: '#f3efe9', c2: '#e6edf3', angle: 135 }, gap: 22, margin: 34, radius: 30, border: 0, borderColor: '#ffffff', shadow: 16, frame: 'none', filter: 'none' } },
  { id: 'noir', style: { bg: { type: 'solid', c1: '#0c0c0e' }, gap: 8, margin: 8, radius: 0, border: 0, borderColor: '#ffffff', shadow: 0, frame: 'none', filter: 'noir' } },
  { id: 'polaroid', family: 'scatter', style: { bg: { type: 'paper', c1: '#e8e2d6' }, gap: 0, margin: 40, radius: 4, border: 0, borderColor: '#ffffff', shadow: 24, frame: 'polaroid', filter: 'polaroid600' } },
  { id: 'scrapbook', family: 'scatter', style: { bg: { type: 'paper', c1: '#d8c29d' }, gap: 0, margin: 50, radius: 0, border: 16, borderColor: '#fffdf7', shadow: 16, frame: 'tape', filter: 'portra400' } },
  { id: 'magazine', style: { bg: { type: 'solid', c1: '#ffffff' }, gap: 12, margin: 40, radius: 0, border: 0, borderColor: '#111111', shadow: 0, frame: 'none', filter: 'none', decor: 'magazine' } },
  { id: 'comic', family: 'comic', style: { bg: { type: 'solid', c1: '#ffffff' }, gap: 26, margin: 46, radius: 0, border: 9, borderColor: '#111111', shadow: 0, frame: 'ink', filter: 'comic' } },
  { id: 'comiccover', family: 'hero', style: { bg: { type: 'rays', c1: '#ffd60a', c2: '#ff9f0a' }, gap: 24, margin: 46, radius: 0, border: 10, borderColor: '#111111', shadow: 0, frame: 'ink', filter: 'comic', decor: 'comiccover' } },
  { id: 'popart', family: 'grid', style: { bg: { type: 'halftone', c1: '#ffd60a', c2: '#ff375f' }, gap: 30, margin: 40, radius: 0, border: 12, borderColor: '#111111', shadow: 0, frame: 'ink', filter: 'popart' } },
  { id: 'manga', family: 'comic', style: { bg: { type: 'solid', c1: '#ffffff' }, gap: 20, margin: 40, radius: 0, border: 7, borderColor: '#000000', shadow: 0, frame: 'ink', filter: 'manga' } },
  { id: 'vintage', style: { bg: { type: 'paper', c1: '#efe5cf' }, gap: 26, margin: 46, radius: 0, border: 14, borderColor: '#fffaf0', shadow: 10, frame: 'none', filter: 'vintage' } },
  { id: 'film', family: 'columns', style: { bg: { type: 'solid', c1: '#111111' }, gap: 16, margin: 90, radius: 6, border: 0, borderColor: '#111111', shadow: 0, frame: 'film', filter: 'gold200' } },
  { id: 'neon', style: { bg: { type: 'radial', c1: '#1a1033', c2: '#07070d' }, gap: 26, margin: 46, radius: 20, border: 5, borderColor: '#00e5ff', shadow: 0, frame: 'neon', filter: 'cool' } },
  { id: 'pastel', style: { bg: { type: 'gradient', c1: '#fde2e4', c2: '#cde7f0', angle: 160 }, gap: 24, margin: 40, radius: 24, border: 10, borderColor: '#ffffff', shadow: 10, frame: 'none', filter: 'pastel' } },
  { id: 'mural', family: 'wall', style: { bg: { type: 'solid', c1: '#ffffff' }, gap: 6, margin: 6, radius: 0, border: 0, borderColor: '#ffffff', shadow: 0, frame: 'none', filter: 'none' } },
  { id: 'varal', family: 'clothesline', style: { bg: { type: 'brick', c1: '#ece6dc', c2: '#d9d1c4' }, gap: 0, margin: 50, radius: 2, border: 0, borderColor: '#ffffff', shadow: 18, frame: 'polaroid', filter: 'none', captions: 'card' } },
  { id: 'corkboard', family: 'scatter', variant: 3, style: { bg: { type: 'cork', c1: '#c4925c', c2: '#9c6b3c' }, gap: 0, margin: 60, radius: 0, border: 14, borderColor: '#ffffff', shadow: 14, frame: 'pin', filter: 'none' } },
  { id: 'heart', family: 'heart', style: { bg: { type: 'gradient', c1: '#ffe3ea', c2: '#ffd1dc', angle: 160 }, gap: 0, margin: 70, radius: 6, border: 4, borderColor: '#ffffff', shadow: 6, frame: 'none', filter: 'none' } },
  { id: 'kraft', style: { bg: { type: 'grid', c1: '#f7f4ec', c2: '#cfd8e3' }, gap: 26, margin: 46, radius: 2, border: 12, borderColor: '#ffffff', shadow: 14, frame: 'tape', filter: 'none' } },
];
export const BG_TYPES = ['solid', 'gradient', 'radial', 'paper', 'halftone', 'rays', 'stripes', 'grid', 'cork', 'brick', 'wood'];

export function newSpec({ n = 4, pageId = 'p45', design = 'minimal', family } = {}) {
  const page = PAGE_SIZES.find((p) => p.id === pageId) || PAGE_SIZES[0];
  const ds = DESIGNS.find((x) => x.id === design) || DESIGNS[0];
  return {
    page: { id: page.id, w: page.w, h: page.h },
    // Disposição do design só se houver fotos suficientes para ela (o coração pede 9).
    layout: (() => { const fam = family || ds.family || 'grid'; const ok = (FAMILIES.find((f) => f.id === fam)?.min ?? 1) <= n; return makeLayout(ok ? fam : 'grid', n, ok && !family ? ds.variant || 0 : 0); })(),
    style: structuredClone(ds.style),
    design: ds.id,
    cells: Array.from({ length: n }, () => ({ src: null, zoom: 1, ox: 0, oy: 0, rot: 0, flip: false })),
  };
}

// ---------- geometria ----------
function clipHalf(poly, p1, p2, keepPositive) {
  const side = (p) => (p2[0] - p1[0]) * (p[1] - p1[1]) - (p2[1] - p1[1]) * (p[0] - p1[0]);
  const out = [];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length];
    const sa = side(a) * (keepPositive ? 1 : -1), sb = side(b) * (keepPositive ? 1 : -1);
    if (sa >= 0) out.push(a);
    if ((sa >= 0) !== (sb >= 0)) { const t = sa / (sa - sb); out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]); }
  }
  return out;
}
function bboxOf(poly) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of poly) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}
function cleanPoly(poly) {
  const out = [];
  for (const p of poly) { const q = out[out.length - 1]; if (!q || Math.hypot(p[0] - q[0], p[1] - q[1]) > 0.5) out.push(p); }
  if (out.length > 1 && Math.hypot(out[0][0] - out[out.length - 1][0], out[0][1] - out[out.length - 1][1]) < 0.5) out.pop();
  // Tira vértices colineares.
  return out.filter((p, i) => { const a = out[(i - 1 + out.length) % out.length], b = out[(i + 1) % out.length]; return Math.abs((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0])) > 0.5 * Math.hypot(b[0] - a[0], b[1] - a[1]); });
}

// Recua cada lado de um polígono convexo; lados na borda da área útil não recuam.
function insetPoly(poly, d, W, H) {
  if (d <= 0 || poly.length < 3) return poly;
  const n = poly.length;
  const cx = poly.reduce((s, p) => s + p[0], 0) / n, cy = poly.reduce((s, p) => s + p[1], 0) / n;
  const e = 1;
  const onBorder = (a, b) => (Math.abs(a[0]) < e && Math.abs(b[0]) < e) || (Math.abs(a[0] - W) < e && Math.abs(b[0] - W) < e) || (Math.abs(a[1]) < e && Math.abs(b[1]) < e) || (Math.abs(a[1] - H) < e && Math.abs(b[1] - H) < e);
  const lines = [];
  for (let i = 0; i < n; i++) {
    const a = poly[i], b = poly[(i + 1) % n];
    const dx = b[0] - a[0], dy = b[1] - a[1], len = Math.hypot(dx, dy) || 1;
    let nx = dy / len, ny = -dx / len;
    const mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2;
    if ((cx - mx) * nx + (cy - my) * ny < 0) { nx = -nx; ny = -ny; }
    const off = onBorder(a, b) ? 0 : d;
    lines.push([[a[0] + nx * off, a[1] + ny * off], [b[0] + nx * off, b[1] + ny * off]]);
  }
  const out = [];
  for (let i = 0; i < n; i++) {
    const [p1, p2] = lines[(i - 1 + n) % n], [p3, p4] = lines[i];
    const den = (p1[0] - p2[0]) * (p3[1] - p4[1]) - (p1[1] - p2[1]) * (p3[0] - p4[0]);
    if (Math.abs(den) < 1e-9) { out.push(p3); continue; }
    const t = ((p1[0] - p3[0]) * (p3[1] - p4[1]) - (p1[1] - p3[1]) * (p3[0] - p4[0])) / den;
    out.push([p1[0] + t * (p2[0] - p1[0]), p1[1] + t * (p2[1] - p1[1])]);
  }
  return out;
}

// Quadros finais em pixels da página: polígonos (já com espaçamento) e divisórias.
export function computeCells(spec) {
  const { w: W, h: H } = spec.page;
  const s = spec.style;
  const unit = Math.min(W, H) / 1000;
  const m = s.margin * unit, gap = s.gap * unit;
  const CW = W - 2 * m, CH = H - 2 * m;
  const cells = [];
  const dividers = [];
  if (spec.layout.free) {
    const S = Math.min(CW, CH);
    spec.layout.free.forEach((f, i) => {
      let w = f.w * CW, h = f.h * CH;
      if (f.square) { const d = Math.min(w, h); w = d; h = d; }
      let cx = m + (f.x + f.w / 2) * CW, cy = m + (f.y + f.h / 2) * CH;
      if (f.u) { w = f.w * S; h = f.h * S; cx = m + (CW - S) / 2 + (f.x + f.w / 2) * S; cy = m + (CH - S) / 2 + (f.y + f.h / 2) * S; }
      // O varal pendura pelo prendedor: a foto gira em torno dele, não do centro.
      const rot = f.rot || 0;
      let ccx = cx, ccy = cy, pin = null;
      if (f.pin) {
        pin = { x: m + f.pin.x * CW, y: m + f.pin.y * CH, line: f.pin.line };
        ccx = pin.x - Math.sin(rot) * h / 2; ccy = pin.y + Math.cos(rot) * h / 2;
      }
      const poly = shapePoly(f.shape, ccx, ccy, w, h, rot);
      cells.push({ i, poly, shape: f.shape, rot, cx: ccx, cy: ccy, w, h, box: bboxOf(poly), pin });
    });
    return { cells, dividers, m, unit };
  }
  const walk = (node, poly) => {
    if ('leaf' in node) {
      const local = cleanPoly(poly.map(([x, y]) => [x - m, y - m]));
      const ins = insetPoly(local, gap / 2, CW, CH).map(([x, y]) => [x + m, y + m]);
      const box = bboxOf(ins);
      cells[node.leaf] = { i: node.leaf, poly: ins, shape: 'poly', rot: 0, cx: box.x + box.w / 2, cy: box.y + box.h / 2, w: box.w, h: box.h, box };
      return;
    }
    const b = bboxOf(poly);
    let p1, p2;
    if (node.d === 'x') { const xt = b.x + b.w * (node.r + node.k / 2), xb = b.x + b.w * (node.r - node.k / 2); p1 = [xt, b.y - 1]; p2 = [xb, b.y + b.h + 1]; }
    else { const yl = b.y + b.h * (node.r - node.k / 2), yr = b.y + b.h * (node.r + node.k / 2); p1 = [b.x - 1, yl]; p2 = [b.x + b.w + 1, yr]; }
    const A = clipHalf(poly, p1, p2, node.d === 'x'), B = clipHalf(poly, p1, p2, node.d !== 'x');
    dividers.push({ node, p1, p2, box: b });
    walk(node.a, A);
    walk(node.b, B);
  };
  walk(spec.layout.tree, [[m, m], [m + CW, m], [m + CW, m + CH], [m, m + CH]]);
  return { cells, dividers, m, unit };
}

function shapePoly(shape, cx, cy, w, h, rot) {
  let pts;
  if (shape === 'hex') pts = Array.from({ length: 6 }, (_, k) => { const a = Math.PI / 6 + (k * Math.PI) / 3; return [Math.cos(a) * w / 2, Math.sin(a) * h / 2 * 1.15]; });
  else if (shape === 'ellipse') pts = Array.from({ length: 40 }, (_, k) => { const a = (k / 40) * Math.PI * 2; return [Math.cos(a) * w / 2, Math.sin(a) * h / 2]; });
  else pts = [[-w / 2, -h / 2], [w / 2, -h / 2], [w / 2, h / 2], [-w / 2, h / 2]];
  const c = Math.cos(rot), s = Math.sin(rot);
  return pts.map(([x, y]) => [cx + x * c - y * s, cy + x * s + y * c]);
}

export function pointInPoly(poly, x, y) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

// Caminho com cantos arredondados (arcTo em cada vértice).
function polyPath(ctx, poly, r) {
  ctx.beginPath();
  const n = poly.length;
  if (!r || n > 12) { ctx.moveTo(poly[0][0], poly[0][1]); for (let i = 1; i < n; i++) ctx.lineTo(poly[i][0], poly[i][1]); ctx.closePath(); return; }
  const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  const start = mid(poly[n - 1], poly[0]);
  ctx.moveTo(start[0], start[1]);
  for (let i = 0; i < n; i++) {
    const p = poly[i], q = poly[(i + 1) % n], o = poly[(i - 1 + n) % n];
    const rr = Math.min(r, Math.hypot(q[0] - p[0], q[1] - p[1]) / 2, Math.hypot(o[0] - p[0], o[1] - p[1]) / 2);
    ctx.arcTo(p[0], p[1], q[0], q[1], rr);
  }
  ctx.closePath();
}

// ---------- fundo ----------
const paperCache = new Map();
function paperPattern(ctx, c1) {
  if (!paperCache.has(c1)) {
    const t = makeCanvas(256, 256);
    const x = ctx2d(t);
    x.fillStyle = c1; x.fillRect(0, 0, 256, 256);
    const id = x.getImageData(0, 0, 256, 256);
    const r = rng(77);
    for (let i = 0; i < id.data.length; i += 4) { const n = (r() - 0.5) * 18; id.data[i] += n; id.data[i + 1] += n; id.data[i + 2] += n * 0.9; }
    x.putImageData(id, 0, 0);
    x.globalAlpha = 0.08; x.strokeStyle = '#6b5a3e';
    for (let i = 0; i < 40; i++) { x.beginPath(); const a = r() * 256, b = r() * 256; x.moveTo(a, b); x.quadraticCurveTo(a + (r() - 0.5) * 40, b + (r() - 0.5) * 40, a + (r() - 0.5) * 60, b + (r() - 0.5) * 60); x.stroke(); }
    paperCache.set(c1, t);
  }
  return ctx.createPattern(paperCache.get(c1), 'repeat');
}

export function drawBackground(ctx, W, H, bg) {
  const c1 = bg.c1 || '#ffffff', c2 = bg.c2 || '#000000';
  ctx.save();
  if (bg.type === 'gradient') {
    const a = ((bg.angle ?? 135) * Math.PI) / 180, L2 = Math.abs(W * Math.cos(a)) / 2 + Math.abs(H * Math.sin(a)) / 2;
    const g = ctx.createLinearGradient(W / 2 - Math.cos(a) * L2, H / 2 - Math.sin(a) * L2, W / 2 + Math.cos(a) * L2, H / 2 + Math.sin(a) * L2);
    g.addColorStop(0, c1); g.addColorStop(1, c2); ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  } else if (bg.type === 'radial') {
    const g = ctx.createRadialGradient(W / 2, H * 0.4, 0, W / 2, H / 2, Math.hypot(W, H) / 1.6);
    g.addColorStop(0, c1); g.addColorStop(1, c2); ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  } else if (bg.type === 'paper') {
    ctx.fillStyle = paperPattern(ctx, c1); ctx.fillRect(0, 0, W, H);
  } else if (bg.type === 'halftone') {
    ctx.fillStyle = c1; ctx.fillRect(0, 0, W, H);
    const cell = Math.max(10, Math.round(Math.min(W, H) / 60));
    ctx.fillStyle = c2;
    for (let y = 0, row = 0; y < H + cell; y += cell * 0.866, row++) for (let x = row % 2 ? cell / 2 : 0; x < W + cell; x += cell) {
      const d = Math.hypot(x - W * 0.2, y - H * 0.15) / Math.hypot(W, H);
      const r = cell * 0.42 * Math.max(0.15, 1 - d * 1.2);
      ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
    }
  } else if (bg.type === 'rays') {
    ctx.fillStyle = c1; ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = c2;
    const cx = W / 2, cy = H * 0.42, R = Math.hypot(W, H);
    for (let k = 0; k < 36; k += 2) { const a0 = (k / 36) * Math.PI * 2, a1 = ((k + 1) / 36) * Math.PI * 2; ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(cx + Math.cos(a0) * R, cy + Math.sin(a0) * R); ctx.lineTo(cx + Math.cos(a1) * R, cy + Math.sin(a1) * R); ctx.closePath(); ctx.fill(); }
  } else if (bg.type === 'stripes') {
    ctx.fillStyle = c1; ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = c2;
    const sw = Math.max(12, Math.round(Math.min(W, H) / 40));
    ctx.translate(W / 2, H / 2); ctx.rotate(-Math.PI / 4);
    const R = Math.hypot(W, H);
    for (let x = -R; x < R; x += sw * 2) ctx.fillRect(x, -R, sw, R * 2);
  } else if (bg.type === 'grid') {
    ctx.fillStyle = c1; ctx.fillRect(0, 0, W, H);
    ctx.strokeStyle = c2; ctx.lineWidth = Math.max(1, Math.min(W, H) / 900);
    const g = Math.max(16, Math.round(Math.min(W, H) / 36));
    ctx.beginPath();
    for (let x = 0; x <= W; x += g) { ctx.moveTo(x, 0); ctx.lineTo(x, H); }
    for (let y = 0; y <= H; y += g) { ctx.moveTo(0, y); ctx.lineTo(W, y); }
    ctx.stroke();
  } else if (bg.type === 'cork') {
    ctx.fillStyle = c1; ctx.fillRect(0, 0, W, H);
    const r = rng(77);
    const n = Math.round((W * H) / 900);
    for (let i = 0; i < n; i++) {
      const x = r() * W, y = r() * H, s2 = 1 + r() * Math.min(W, H) / 500;
      ctx.fillStyle = r() < 0.5 ? c2 : r() < 0.5 ? 'rgba(255,240,210,0.35)' : 'rgba(60,30,10,0.25)';
      ctx.beginPath(); ctx.ellipse(x, y, s2, s2 * (0.5 + r()), r() * 3, 0, Math.PI * 2); ctx.fill();
    }
  } else if (bg.type === 'brick') {
    ctx.fillStyle = c2; ctx.fillRect(0, 0, W, H);
    const bh = Math.max(20, Math.round(Math.min(W, H) / 28)), bw = bh * 2.6, mort = Math.max(2, bh * 0.09);
    const r = rng(31);
    for (let y = 0, row = 0; y < H; y += bh, row++) for (let x = row % 2 ? -bw / 2 : 0; x < W; x += bw) {
      ctx.fillStyle = c1; ctx.globalAlpha = 0.86 + r() * 0.14;
      ctx.fillRect(x + mort / 2, y + mort / 2, bw - mort, bh - mort);
    }
    ctx.globalAlpha = 1;
  } else if (bg.type === 'wood') {
    ctx.fillStyle = c1; ctx.fillRect(0, 0, W, H);
    const pw = Math.max(60, Math.round(W / 7));
    const r = rng(53);
    for (let x = 0; x < W; x += pw) {
      ctx.fillStyle = `rgba(0,0,0,${0.04 + r() * 0.08})`; ctx.fillRect(x, 0, pw, H);
      ctx.strokeStyle = c2; ctx.globalAlpha = 0.35; ctx.lineWidth = Math.max(1, pw / 90);
      for (let k = 0; k < 7; k++) { const gx = x + r() * pw; ctx.beginPath(); ctx.moveTo(gx, 0); for (let y = 0; y < H; y += H / 12) ctx.lineTo(gx + Math.sin(y / (H / 5) + k) * pw * 0.05, y); ctx.stroke(); }
      ctx.globalAlpha = 1;
      ctx.fillStyle = 'rgba(0,0,0,0.25)'; ctx.fillRect(x, 0, Math.max(2, pw / 70), H);
    }
  } else { ctx.fillStyle = c1; ctx.fillRect(0, 0, W, H); }
  ctx.restore();
}

// ---------- página ----------
// photos(id) devolve o canvas da foto (já com o efeito) ou null.
export function renderCollage(spec, photos, { emptyFill = 'rgba(128,128,128,0.18)' } = {}) {
  const { w: W, h: H } = spec.page;
  const c = makeCanvas(W, H);
  const x = ctx2d(c);
  const s = spec.style;
  drawBackground(x, W, H, s.bg);
  const { cells, unit } = computeCells(spec);
  const radius = (s.radius || 0) * unit;
  const border = (s.border || 0) * unit;
  if (s.frame === 'film') drawFilmStrip(x, W, H, unit);
  if (cells.some((c) => c?.pin)) drawStrings(x, cells, W, unit);
  for (const cell of cells) {
    if (!cell || cell.poly.length < 3) continue;
    const st = spec.cells[cell.i] || {};
    let poly = cell.poly;
    // Polaroide: cartão branco com a borda de baixo maior.
    if (s.frame === 'polaroid') {
      drawCard(x, cell, unit, s, radius);
      poly = polaroidWindow(cell, unit);
    } else if (s.shadow > 0) {
      x.save();
      x.shadowColor = 'rgba(0,0,0,0.35)'; x.shadowBlur = s.shadow * unit; x.shadowOffsetY = s.shadow * unit * 0.35;
      polyPath(x, poly, radius); x.fillStyle = s.borderColor || '#fff'; x.fill();
      x.restore();
    }
    x.save();
    polyPath(x, poly, radius);
    x.clip();
    const img = st.src ? photos(st.src, st.filter || s.filter) : null;
    if (img) drawPhoto(x, img, cell, poly, st);
    else { x.fillStyle = typeof emptyFill === 'function' ? emptyFill(cell.i) : emptyFill; x.fill(); }
    if (border > 0 && s.frame !== 'polaroid') {
      polyPath(x, poly, radius);
      x.lineWidth = border * 2; x.strokeStyle = s.borderColor || '#000'; x.lineJoin = 'round'; x.stroke();
    }
    x.restore();
    if (s.frame === 'neon') { x.save(); polyPath(x, poly, radius); x.shadowColor = s.borderColor; x.shadowBlur = 26 * unit; x.lineWidth = Math.max(2, border); x.strokeStyle = s.borderColor; x.stroke(); x.restore(); }
    if (s.frame === 'tape') drawTape(x, cell, unit, cell.i);
    if (s.frame === 'pin') drawPin(x, cell, unit, cell.i);
    if (cell.pin) drawClip(x, cell, unit);
    const cap = (st.caption || '').trim();
    if (cap && (s.captions || 'auto') !== 'off') drawCaption(x, cell, unit, s, cap, poly);
  }
  return c;
}

// Escala da foto no quadro: cobre (corta o que sobra) ou cabe inteira.
export function photoScale(iw, ih, fw, fh, st) {
  const contain = st.fit === 'contain';
  return (contain ? Math.min(fw / iw, fh / ih) : Math.max(fw / iw, fh / ih)) * Math.max(1, st.zoom || 1);
}

function drawPhoto(x, img, cell, poly, st) {
  const b = cell.box;
  const rot = ((st.rot || 0) % 360 + 360) % 360;
  const iw = rot % 180 ? img.height : img.width, ih = rot % 180 ? img.width : img.height;
  // Quadro sem a inclinação do quadro livre.
  const fw = cell.shape === 'poly' ? b.w : cell.w, fh = cell.shape === 'poly' ? b.h : cell.h;
  const k = photoScale(iw, ih, fw, fh, st);
  const dw = iw * k, dh = ih * k;
  // Com a foto inteira, o vão em volta pode ser a própria foto desfocada.
  if (st.fit === 'contain' && st.matte !== 'none' && (dw < fw - 0.5 || dh < fh - 0.5)) {
    x.save();
    x.translate(cell.cx, cell.cy);
    x.rotate(cell.rot);
    if (!st.matte || st.matte === 'blur') {
      const kc = Math.max(fw / iw, fh / ih) * 1.08;
      x.rotate((rot * Math.PI) / 180);
      if (st.flip) x.scale(-1, 1);
      x.filter = `blur(${Math.max(6, Math.round(Math.min(fw, fh) * 0.04))}px) brightness(0.82) saturate(1.1)`;
      const cw = (rot % 180 ? ih : iw) * kc, ch = (rot % 180 ? iw : ih) * kc;
      x.drawImage(img, -cw / 2, -ch / 2, cw, ch);
    } else {
      x.fillStyle = st.matte;
      x.fillRect(-fw / 2 - 2, -fh / 2 - 2, fw + 4, fh + 4);
    }
    x.restore();
  }
  const ox = ((st.ox || 0) * (dw - fw)) / 2, oy = ((st.oy || 0) * (dh - fh)) / 2;
  x.save();
  x.translate(cell.cx + ox * Math.cos(cell.rot) - oy * Math.sin(cell.rot), cell.cy + ox * Math.sin(cell.rot) + oy * Math.cos(cell.rot));
  x.rotate(cell.rot + (rot * Math.PI) / 180);
  if (st.flip) x.scale(-1, 1);
  x.imageSmoothingQuality = 'high';
  x.drawImage(img, -(rot % 180 ? dh : dw) / 2, -(rot % 180 ? dw : dh) / 2, rot % 180 ? dh : dw, rot % 180 ? dw : dh);
  x.restore();
  void poly;
}

function polaroidWindow(cell, unit) {
  const p = Math.max(8, Math.min(cell.w, cell.h) * 0.06);
  const w = cell.w - p * 2, h = cell.h - p * 1 - p * 3.4;
  const c = Math.cos(cell.rot), s = Math.sin(cell.rot);
  const cx = cell.cx + (-(p * 2.4) / 2) * -s * 1, cy = cell.cy - (p * 2.4) / 2 * c;
  void unit;
  return shapePoly('rect', cx, cy, w, h, cell.rot);
}
function drawCard(x, cell, unit, s, radius) {
  x.save();
  x.shadowColor = 'rgba(0,0,0,0.35)'; x.shadowBlur = (s.shadow || 0) * unit; x.shadowOffsetY = (s.shadow || 0) * unit * 0.3;
  polyPath(x, cell.poly, radius);
  x.fillStyle = '#fbfaf6'; x.fill();
  x.restore();
}
// Cordas do varal: passam pelos prendedores de cada linha, com barriga.
function drawStrings(x, cells, W, unit) {
  const lines = new Map();
  for (const c of cells) if (c?.pin) (lines.get(c.pin.line) || lines.set(c.pin.line, []).get(c.pin.line)).push(c.pin);
  x.save();
  x.strokeStyle = 'rgba(70,55,40,0.85)'; x.lineWidth = Math.max(2, 4 * unit); x.lineCap = 'round';
  x.shadowColor = 'rgba(0,0,0,0.25)'; x.shadowBlur = 4 * unit; x.shadowOffsetY = 3 * unit;
  for (const pins of lines.values()) {
    pins.sort((a, b) => a.x - b.x);
    const pts = [{ x: 0, y: pins[0].y - 30 * unit }, ...pins, { x: W, y: pins[pins.length - 1].y - 30 * unit }];
    x.beginPath(); x.moveTo(pts[0].x, pts[0].y);
    for (let i = 1; i < pts.length; i++) { const a = pts[i - 1], b = pts[i]; const sag = Math.min(60 * unit, Math.abs(b.x - a.x) * 0.06); x.quadraticCurveTo((a.x + b.x) / 2, Math.max(a.y, b.y) + sag, b.x, b.y); }
    x.stroke();
  }
  x.restore();
}
// Prendedor de madeira no topo da foto.
function drawClip(x, cell, unit) {
  const w = 16 * unit, h = 52 * unit;
  x.save();
  x.translate(cell.pin.x, cell.pin.y);
  x.rotate(cell.rot);
  x.shadowColor = 'rgba(0,0,0,0.3)'; x.shadowBlur = 5 * unit; x.shadowOffsetY = 2 * unit;
  x.fillStyle = '#c89b6a';
  x.beginPath(); x.roundRect?.(-w / 2, -h * 0.45, w, h, 3 * unit); if (!x.roundRect) x.rect(-w / 2, -h * 0.45, w, h); x.fill();
  x.shadowColor = 'transparent';
  x.fillStyle = 'rgba(90,60,30,0.55)'; x.fillRect(-w / 2, -h * 0.05, w, 3 * unit);
  x.fillStyle = 'rgba(255,255,255,0.25)'; x.fillRect(-w / 2 + 2 * unit, -h * 0.42, 3 * unit, h * 0.9);
  x.restore();
}
// Tachinha colorida no topo (mural de cortiça).
function drawPin(x, cell, unit, i) {
  const cols = ['#e63946', '#2a9d8f', '#f4a261', '#457b9d', '#9b5de5', '#ffbe0b'];
  const c = cols[i % cols.length];
  const px = cell.cx - Math.sin(cell.rot) * -cell.h * 0.44, py = cell.cy + Math.cos(cell.rot) * -cell.h * 0.44;
  const r = 16 * unit;
  x.save();
  x.shadowColor = 'rgba(0,0,0,0.4)'; x.shadowBlur = 6 * unit; x.shadowOffsetX = 4 * unit; x.shadowOffsetY = 5 * unit;
  const g = x.createRadialGradient(px - r * 0.35, py - r * 0.35, r * 0.1, px, py, r);
  g.addColorStop(0, '#ffffff'); g.addColorStop(0.25, c); g.addColorStop(1, c);
  x.fillStyle = g; x.beginPath(); x.arc(px, py, r, 0, Math.PI * 2); x.fill();
  x.restore();
}
// Legenda escrita pela pessoa. No cartão (polaroide/varal) vai na faixa de
// baixo, à mão; nas outras, numa faixa translúcida dentro da foto.
const CAPTION_FONTS = { hand: '"Fluid Comic Neue", "Comic Neue", "Comic Sans MS", cursive', sans: 'Inter, "Noto Sans", sans-serif', serif: '"Noto Serif", Georgia, serif' };
// Cabe o texto na largura: tenta uma linha, depois duas (quebrando no espaço
// mais perto do meio), e só então diminui a letra. maxH limita a altura total.
function fitLines(x, text, maxW, fs0, maxH, font) {
  const set = (f) => { x.font = `700 ${f}px ${font}`; };
  const split = () => {
    const words = text.split(/\s+/);
    if (words.length < 2) return [text];
    let best = null;
    for (let i = 1; i < words.length; i++) {
      const a = words.slice(0, i).join(' '), b = words.slice(i).join(' ');
      const wmax = Math.max(x.measureText(a).width, x.measureText(b).width);
      if (!best || wmax < best.w) best = { w: wmax, lines: [a, b] };
    }
    return best.lines;
  };
  let fs = fs0;
  set(fs);
  if (x.measureText(text).width <= maxW) return { lines: [text], fs };
  const two = split();
  for (let k = 0; k < 40; k++) {
    set(fs);
    const fitsW = two.every((ln) => x.measureText(ln).width <= maxW);
    if (fitsW && fs * 2.2 <= maxH) return { lines: two, fs };
    if (fs <= 8) break;
    fs *= 0.92;
  }
  set(fs);
  return { lines: two, fs };
}
function drawCaption(x, cell, unit, s, text, poly) {
  const card = s.frame === 'polaroid';
  const font = CAPTION_FONTS[s.captionFont || (card ? 'hand' : 'sans')] || CAPTION_FONTS.sans;
  const scale = (s.captionSize || 100) / 100;
  x.save();
  x.translate(cell.cx, cell.cy);
  x.rotate(cell.rot);
  x.textAlign = 'center'; x.textBaseline = 'middle';
  if (card) {
    const p = Math.max(8, Math.min(cell.w, cell.h) * 0.06);
    const band = p * 3.4;
    const { lines, fs } = fitLines(x, text, cell.w - p * 2, band * 0.5 * scale, band * 0.92, font);
    x.fillStyle = s.captionColor || '#2b2b2b';
    const y = cell.h / 2 - band / 2 - p * 0.2;
    lines.forEach((ln, k) => x.fillText(ln, 0, y + (k - (lines.length - 1) / 2) * fs * 1.08));
  } else {
    const b = bboxOf(poly);
    const w = Math.min(cell.w, b.w);
    const base = Math.max(12, Math.min(cell.w, cell.h) * 0.075) * scale;
    const { lines, fs } = fitLines(x, text, w * 0.9, base, base * 2.4, font);
    const bh = fs * (1 + lines.length * 1.1);
    const y = cell.h / 2 - bh / 2 - (s.radius || 0) * unit * 0.3;
    if ((s.captions || 'auto') !== 'plain') {
      const g = x.createLinearGradient(0, y - bh / 2, 0, y + bh / 2);
      g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(1, 'rgba(0,0,0,0.6)');
      x.fillStyle = g; x.fillRect(-w / 2, y - bh / 2, w, bh);
    }
    x.fillStyle = s.captionColor || '#ffffff';
    x.shadowColor = 'rgba(0,0,0,0.5)'; x.shadowBlur = fs * 0.2;
    lines.forEach((ln, k) => x.fillText(ln, 0, y + fs * 0.1 + (k - (lines.length - 1) / 2) * fs * 1.1));
  }
  x.restore();
}

function drawTape(x, cell, unit, i) {
  const r = rng(91 + i * 7);
  const tw = Math.max(40, cell.w * 0.28), th = Math.max(14, 34 * unit);
  for (const side of [-1, 1]) {
    if (r() < 0.25 && side === 1) continue;
    const ang = cell.rot + side * (0.6 + r() * 0.2);
    const px = cell.cx + Math.cos(cell.rot) * side * cell.w * 0.42 - Math.sin(cell.rot) * -cell.h * 0.46;
    const py = cell.cy + Math.sin(cell.rot) * side * cell.w * 0.42 + Math.cos(cell.rot) * -cell.h * 0.46;
    x.save(); x.translate(px, py); x.rotate(ang);
    x.fillStyle = 'rgba(244, 236, 200, 0.78)';
    x.fillRect(-tw / 2, -th / 2, tw, th);
    x.fillStyle = 'rgba(255,255,255,0.25)'; x.fillRect(-tw / 2, -th / 2, tw, th * 0.3);
    x.restore();
  }
}
function drawFilmStrip(x, W, H, unit) {
  // Furos de tracionamento nas bordas compridas.
  const vertical = H >= W;
  const hole = 26 * unit, gapH = 22 * unit, edge = 30 * unit;
  x.save(); x.fillStyle = '#f2efe6';
  const L2 = vertical ? H : W;
  for (let p = gapH; p < L2 - hole; p += hole + gapH) {
    for (const e of [edge, (vertical ? W : H) - edge - hole * 0.7]) {
      const [rx, ry, rw, rh] = vertical ? [e, p, hole * 0.7, hole] : [p, e, hole, hole * 0.7];
      x.beginPath(); x.roundRect?.(rx, ry, rw, rh, 4 * unit); if (!x.roundRect) x.rect(rx, ry, rw, rh); x.fill();
    }
  }
  x.restore();
}

// Miniatura do layout (para os botões).
export function layoutThumb(layout, w = 64, h = 80, color = '#888') {
  const spec = { page: { w, h }, layout, style: { gap: 50, margin: 40, radius: 0 }, cells: [] };
  const { cells } = computeCells(spec);
  const c = makeCanvas(w, h);
  const x = c.getContext('2d');
  x.fillStyle = color;
  for (const cell of cells) { if (!cell) continue; polyPath(x, cell.poly, 0); x.fill(); }
  return c;
}
