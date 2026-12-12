// Pontas de pincel compartilhadas pelas máscaras, borrachas e pelo refino de
// bordas. Cada ponta diz quanto cobre cada pixel em volta do centro; o traço é
// uma sequência de carimbos com espaçamento proporcional ao tamanho.

export const PIXEL_TIPS = ['round', 'soft', 'square', 'flat', 'spray', 'chalk'];
export const PEN_TIPS = ['round', 'marker', 'calligraphy', 'brush', 'pencil', 'spray', 'neon'];
export const QUICK_SIZES = [5, 10, 20, 40, 80, 150, 300];
export const PEN_SIZES = [2, 4, 8, 12, 20, 32, 60];

const smooth = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
// Ruído determinístico por pixel: a textura do giz fica presa ao papel, não ao traço.
function hash(x, y, s = 0) {
  let h = (x * 374761393 + y * 668265263 + s * 2246822519) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
function valueNoise(x, y, scale) {
  const fx = x / scale, fy = y / scale, ix = Math.floor(fx), iy = Math.floor(fy), tx = fx - ix, ty = fy - iy;
  const sx = tx * tx * (3 - 2 * tx), sy = ty * ty * (3 - 2 * ty);
  const a = hash(ix, iy, 7), b = hash(ix + 1, iy, 7), c = hash(ix, iy + 1, 7), d = hash(ix + 1, iy + 1, 7);
  return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
}

export function normBrush(b = {}) {
  return { size: b.size ?? 40, hardness: b.hardness ?? 0.75, tip: PIXEL_TIPS.includes(b.tip) ? b.tip : 'round', flow: b.flow ?? 1, angle: b.angle ?? 35 };
}

// Cobertura (0..1) da ponta no deslocamento (dx, dy) a partir do centro.
export function tipCoverage(b, dx, dy, r, px = 0, py = 0, seed = 0) {
  const hard = b.tip === 'soft' ? Math.min(b.hardness, 0.12) : b.hardness;
  let d;
  if (b.tip === 'square') d = Math.max(Math.abs(dx), Math.abs(dy)) / r;
  else if (b.tip === 'flat') {
    const a = (b.angle * Math.PI) / 180, ca = Math.cos(a), sa = Math.sin(a);
    const u = dx * ca + dy * sa, v = -dx * sa + dy * ca;
    d = Math.hypot(u, v / 0.28) / r;
  } else d = Math.hypot(dx, dy) / r;
  if (d > 1) return 0;
  let k = d <= hard ? 1 : 1 - (d - hard) / Math.max(0.001, 1 - hard);
  if (b.tip === 'soft') k = k * k * (3 - 2 * k);
  if (b.tip === 'spray') k = hash(px, py, seed) < 0.07 * (1.2 - d) ? 1 : 0;
  else if (b.tip === 'chalk') k *= smooth(0.32, 0.62, valueNoise(px, py, Math.max(1.5, r / 5)) * 0.6 + hash(px, py, 3) * 0.4);
  return k;
}

// Um carimbo na máscara: value 255 pinta, 0 apaga. flow limita a cobertura.
export function stampMask(mask, w, h, x, y, brush, value = 255, seed = 0) {
  const b = normBrush(brush);
  const r = Math.max(1, b.size / 2);
  const x0 = Math.max(0, Math.floor(x - r)), x1 = Math.min(w - 1, Math.ceil(x + r));
  const y0 = Math.max(0, Math.floor(y - r)), y1 = Math.min(h - 1, Math.ceil(y + r));
  const top = Math.max(0.05, Math.min(1, b.flow));
  for (let yy = y0; yy <= y1; yy++) {
    for (let xx = x0; xx <= x1; xx++) {
      const k = tipCoverage(b, xx - x, yy - y, r, xx, yy, seed) * top;
      if (k <= 0) continue;
      const i = yy * w + xx;
      if (value > 0) mask[i] = Math.max(mask[i], Math.round(value * k));
      else mask[i] = Math.min(mask[i], Math.round(255 * (1 - k)));
    }
  }
}

// Espaçamento entre carimbos: pontas duras e o spray pedem passos menores.
export function stampSpacing(brush) {
  const b = normBrush(brush);
  const f = b.tip === 'spray' ? 0.12 : b.tip === 'flat' ? 0.06 : 0.1;
  return Math.max(1, b.size * f);
}

// Imagem do carimbo (alfa) para pintar num canvas; guarda as últimas usadas.
const cache = new Map();
export function stampCanvas(brush, mk, seed = 0) {
  const b = normBrush(brush);
  const key = `${b.tip}|${Math.round(b.size)}|${b.hardness.toFixed(2)}|${b.flow.toFixed(2)}|${Math.round(b.angle)}|${b.tip === 'spray' ? seed % 8 : 0}`;
  if (cache.has(key)) return cache.get(key);
  const r = Math.max(1, b.size / 2), s = Math.ceil(r * 2) + 2;
  const c = mk(s, s), x = c.getContext('2d');
  const id = x.createImageData(s, s);
  for (let yy = 0; yy < s; yy++) for (let xx = 0; xx < s; xx++) {
    const k = tipCoverage(b, xx - s / 2 + 0.5, yy - s / 2 + 0.5, r, xx, yy, seed % 8) * b.flow;
    id.data[(yy * s + xx) * 4 + 3] = Math.round(255 * Math.max(0, Math.min(1, k)));
  }
  x.putImageData(id, 0, 0);
  if (cache.size > 24) cache.delete(cache.keys().next().value);
  cache.set(key, c);
  return c;
}

// ---------- pontas do traço vetorial (Desenhar) ----------
function rng(seed) { let s = (seed >>> 0) || 1; return () => { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; return (s >>> 0) / 4294967296; }; }
const strSeed = (id) => { let h = 2166136261; for (const ch of String(id || 'x')) h = Math.imul(h ^ ch.charCodeAt(0), 16777619); return h >>> 0; };
// Pontos reamostrados a cada `step` ao longo do traço.
function resample(p, step) {
  if (p.length < 2) return p.slice();
  const out = [p[0]];
  let carry = 0;
  for (let i = 1; i < p.length; i++) {
    const [ax, ay] = p[i - 1], [bx, by] = p[i];
    const seg = Math.hypot(bx - ax, by - ay);
    let t = step - carry;
    while (t <= seg) { out.push([ax + ((bx - ax) * t) / seg, ay + ((by - ay) * t) / seg]); t += step; }
    carry = seg - (t - step);
  }
  out.push(p[p.length - 1]);
  return out;
}
function smoothPath(ctx, p) {
  ctx.beginPath();
  ctx.moveTo(p[0][0], p[0][1]);
  if (p.length === 1) ctx.lineTo(p[0][0] + 0.01, p[0][1]);
  for (let i = 1; i < p.length - 1; i++) ctx.quadraticCurveTo(p[i][0], p[i][1], (p[i][0] + p[i + 1][0]) / 2, (p[i][1] + p[i + 1][1]) / 2);
  if (p.length > 1) ctx.lineTo(p[p.length - 1][0], p[p.length - 1][1]);
}

// Desenha um traço de caneta com a ponta escolhida. O contexto já vem com cor,
// espessura e opacidade do objeto.
export function strokePen(ctx, o) {
  const p = o.points;
  const w = o.width;
  const tip = PEN_TIPS.includes(o.tip) ? o.tip : 'round';
  if (!p?.length) return;
  if (tip === 'round') { smoothPath(ctx, p); ctx.stroke(); return; }
  if (tip === 'marker') {
    ctx.lineCap = 'square'; ctx.lineJoin = 'bevel';
    ctx.globalAlpha *= 0.88;
    smoothPath(ctx, p); ctx.stroke(); return;
  }
  if (tip === 'neon') {
    ctx.save();
    ctx.shadowColor = o.color; ctx.shadowBlur = w * 2.2;
    smoothPath(ctx, p); ctx.stroke();
    ctx.shadowBlur = w * 0.8; ctx.stroke();
    ctx.restore();
    ctx.save(); ctx.lineWidth = Math.max(1, w * 0.38); ctx.strokeStyle = 'rgba(255,255,255,.92)'; ctx.shadowBlur = 0;
    smoothPath(ctx, p); ctx.stroke(); ctx.restore();
    return;
  }
  const pts = resample(p, Math.max(0.6, w * 0.18));
  if (tip === 'calligraphy') {
    // Pena chata a 40°: a largura muda com a direção do traço.
    const a = (-40 * Math.PI) / 180, nx = Math.cos(a) * w * 0.55, ny = Math.sin(a) * w * 0.55;
    ctx.save(); ctx.fillStyle = ctx.strokeStyle;
    for (let i = 1; i < pts.length; i++) {
      const [ax, ay] = pts[i - 1], [bx, by] = pts[i];
      ctx.beginPath();
      ctx.moveTo(ax - nx, ay - ny); ctx.lineTo(ax + nx, ay + ny); ctx.lineTo(bx + nx, by + ny); ctx.lineTo(bx - nx, by - ny);
      ctx.closePath(); ctx.fill();
    }
    if (pts.length === 1) { ctx.beginPath(); ctx.moveTo(pts[0][0] - nx, pts[0][1] - ny); ctx.lineTo(pts[0][0] + nx, pts[0][1] + ny); ctx.lineWidth = Math.max(1, w * 0.12); ctx.stroke(); }
    ctx.restore();
    return;
  }
  if (tip === 'brush') {
    // Pincel com entrada e saída afinadas.
    let total = 0; const acc = [0];
    for (let i = 1; i < pts.length; i++) { total += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]); acc.push(total); }
    const ramp = Math.min(total * 0.3, w * 6);
    ctx.save(); ctx.lineCap = 'round';
    for (let i = 1; i < pts.length; i++) {
      const s = acc[i];
      const k = ramp > 0 ? Math.min(1, Math.min(s, total - s) / ramp) : 1;
      ctx.lineWidth = Math.max(0.6, w * (0.18 + 0.82 * Math.sin((k * Math.PI) / 2)));
      ctx.beginPath(); ctx.moveTo(pts[i - 1][0], pts[i - 1][1]); ctx.lineTo(pts[i][0], pts[i][1]); ctx.stroke();
    }
    if (pts.length === 1) { ctx.beginPath(); ctx.arc(pts[0][0], pts[0][1], w / 2, 0, Math.PI * 2); ctx.fillStyle = ctx.strokeStyle; ctx.fill(); }
    ctx.restore();
    return;
  }
  const rnd = rng(strSeed(o.id));
  if (tip === 'pencil') {
    // Grafite: vários traços finos com pequenos desvios e falhas.
    ctx.save(); ctx.lineCap = 'round';
    const passes = 3;
    for (let k = 0; k < passes; k++) {
      ctx.globalAlpha = (o.opacity ?? 1) * 0.42;
      ctx.lineWidth = Math.max(0.6, w * 0.45);
      ctx.beginPath();
      for (let i = 0; i < pts.length; i++) {
        const jx = (rnd() - 0.5) * w * 0.5, jy = (rnd() - 0.5) * w * 0.5;
        if (i === 0 || rnd() < 0.04) ctx.moveTo(pts[i][0] + jx, pts[i][1] + jy); else ctx.lineTo(pts[i][0] + jx, pts[i][1] + jy);
      }
      ctx.stroke();
    }
    ctx.restore();
    return;
  }
  if (tip === 'spray') {
    ctx.save(); ctx.fillStyle = ctx.strokeStyle;
    const radius = w * 1.6, dot = Math.max(0.6, w * 0.07);
    const per = Math.max(6, Math.round(w * 1.4));
    for (const [x, y] of pts) {
      for (let k = 0; k < per; k++) {
        const a = rnd() * Math.PI * 2, d = Math.sqrt(rnd()) * radius * (0.35 + rnd() * 0.65);
        ctx.globalAlpha = (o.opacity ?? 1) * (0.35 + rnd() * 0.65);
        ctx.fillRect(x + Math.cos(a) * d, y + Math.sin(a) * d, dot, dot);
      }
    }
    ctx.restore();
  }
}
