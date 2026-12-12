// Retoques por pixel: trocar uma cor por outra, compor um céu novo e corrigir
// olhos vermelhos. Funções puras sobre dados de imagem ({ width, height, data }),
// sem estado do app, para poderem ser testadas fora da interface. O desenho dos
// céus prontos recebe a fábrica de canvas de quem chama.

// ---------- cores por nome (pt, en, es) ----------
const NAMED = [
  [['vermelho', 'vermelha', 'red', 'rojo', 'roja', 'encarnado'], '#e02424'],
  [['laranja', 'orange', 'naranja', 'alaranjado'], '#ff8a00'],
  [['amarelo', 'amarela', 'yellow', 'amarillo', 'amarilla'], '#ffd400'],
  [['dourado', 'dourada', 'gold', 'golden', 'dorado', 'dorada'], '#d4a017'],
  [['verde', 'green', 'esverdeado'], '#2ecc40'],
  [['ciano', 'cian', 'cyan', 'turquesa', 'turquoise', 'agua', 'aqua'], '#00c8d6'],
  [['azul', 'blue'], '#2f6bff'],
  [['anil', 'indigo', 'índigo', 'azul-marinho', 'marinho', 'navy'], '#2b2f8f'],
  [['roxo', 'roxa', 'purple', 'morado', 'morada', 'purpura', 'púrpura', 'violeta', 'violet', 'lilas', 'lilás', 'lilac', 'lila'], '#8e44ff'],
  [['magenta', 'fucsia', 'fúcsia', 'fuchsia', 'pink-escuro'], '#e600c3'],
  [['rosa', 'pink', 'rosado', 'rosada', 'cor-de-rosa'], '#ff4fa3'],
  [['marrom', 'brown', 'marron', 'marrón', 'castanho', 'castanha', 'cafe', 'café'], '#8b5a2b'],
  [['branco', 'branca', 'white', 'blanco', 'blanca'], '#ffffff'],
  [['preto', 'preta', 'black', 'negro', 'negra'], '#111111'],
  [['cinza', 'gray', 'grey', 'gris'], '#808080'],
  [['prata', 'silver', 'plata', 'prateado'], '#c0c0c0'],
];
const fold = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').trim();
const NAME_MAP = new Map();
for (const [names, hex] of NAMED) for (const n of names) NAME_MAP.set(fold(n), { hex, name: names[0] });
export const COLOR_WORDS = [...NAME_MAP.keys()];
// Tons de uma cor nomeada que a troca deve pegar (verde: do amarelado ao azulado).
const HUE_TOL = { vermelho: 28, laranja: 22, amarelo: 22, dourado: 20, verde: 48, ciano: 26, azul: 34, anil: 26, roxo: 34, magenta: 26, rosa: 26, marrom: 22 };

export function rgbToHsl(r, g, b) {
  r /= 255; g /= 255; b /= 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
  const l = (mx + mn) / 2;
  if (mx === mn) return [0, 0, l];
  const d = mx - mn;
  const s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn);
  let h;
  if (mx === r) h = (g - b) / d + (g < b ? 6 : 0);
  else if (mx === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  return [h * 60, s, l];
}
export function hslToRgb(h, s, l) {
  h = ((h % 360) + 360) % 360 / 360;
  if (s <= 0) { const v = Math.round(l * 255); return [v, v, v]; }
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s, p = 2 * l - q;
  const f = (t) => { t = (t + 1) % 1; if (t < 1 / 6) return p + (q - p) * 6 * t; if (t < 1 / 2) return q; if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6; return p; };
  return [Math.round(f(h + 1 / 3) * 255), Math.round(f(h) * 255), Math.round(f(h - 1 / 3) * 255)];
}

// Aceita nome de cor (pt/en/es) ou #rrggbb. Devolve tom, saturação e luz.
export function parseColor(v) {
  if (v && typeof v === 'object' && 'h' in v) return v;
  const s = fold(v);
  if (!s) return null;
  let hex = null, name = s;
  const hm = s.match(/^#?([0-9a-f]{6}|[0-9a-f]{3})$/);
  if (hm) { hex = hm[1].length === 3 ? hm[1].split('').map((c) => c + c).join('') : hm[1]; hex = `#${hex}`; }
  else {
    const hit = NAME_MAP.get(s) || [...NAME_MAP.entries()].find(([k]) => s.split(/[\s-]+/).includes(k))?.[1];
    if (!hit) return null;
    hex = hit.hex; name = hit.name;
  }
  const n = parseInt(hex.slice(1), 16);
  const [h, sat, l] = rgbToHsl(n >> 16 & 255, n >> 8 & 255, n & 255);
  return { hex, name, h, s: sat, l, achromatic: sat < 0.12, tol: HUE_TOL[name] };
}

const smooth = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const hueDist = (a, b) => { const d = Math.abs(a - b) % 360; return d > 180 ? 360 - d : d; };
const hueSigned = (a, b) => { let d = (a - b) % 360; if (d > 180) d -= 360; if (d < -180) d += 360; return d; };

// Tom predominante entre os pixels saturados (opcionalmente só dentro da máscara).
export function dominantHue(img, mask = null) {
  const bins = new Float64Array(36);
  const { data } = img;
  const n = img.width * img.height;
  const step = Math.max(1, Math.floor(n / 400000));
  for (let p = 0; p < n; p += step) {
    if (mask && mask[p] < 128) continue;
    const [h, s, l] = rgbToHsl(data[p * 4], data[p * 4 + 1], data[p * 4 + 2]);
    if (s < 0.25 || l < 0.08 || l > 0.92) continue;
    bins[Math.floor(h / 10) % 36] += s;
  }
  let best = -1, bi = 0;
  for (let i = 0; i < 36; i++) { const v = bins[(i + 35) % 36] * 0.5 + bins[i] + bins[(i + 1) % 36] * 0.5; if (v > best) { best = v; bi = i; } }
  if (best <= 0) return null;
  // Nome da cor mais próxima (para as mensagens), com o tom real encontrado.
  const hue = bi * 10 + 5;
  let near = null, nd = 1e9;
  for (const [names] of NAMED) {
    const c = parseColor(names[0]);
    if (c.achromatic || c.l < 0.3 || ['dourado', 'anil'].includes(c.name)) continue;
    const dd = hueDist(c.h, hue);
    if (dd < nd) { nd = dd; near = c; }
  }
  return { ...near, h: hue };
}

// Troca uma faixa de tons por outra cor, mantendo luz, textura e transições.
// tolerance em graus de tom; strength 0..1; mask (0..255) limita a área.
export function replaceColor(img, { from, to, tolerance, strength = 1, mask = null }) {
  const f = parseColor(from), tt = parseColor(to);
  if (!f || f.achromatic || !tt) return { changed: 0 };
  const tol = Math.max(6, Math.min(90, tolerance ?? f.tol ?? 36));
  const { data } = img;
  const n = img.width * img.height;
  let changed = 0;
  for (let p = 0; p < n; p++) {
    const i = p * 4;
    const mk = mask ? mask[p] / 255 : 1;
    if (mk <= 0) continue;
    const r = data[i], g = data[i + 1], b = data[i + 2];
    const [h, s, l] = rgbToHsl(r, g, b);
    const dh = hueDist(h, f.h);
    if (dh >= tol) continue;
    // Inclui os tons escuros e pouco saturados das bordas (brilho que se apaga).
    const w = (1 - smooth(tol * 0.6, tol, dh)) * smooth(0.04, 0.14, s) * smooth(0.008, 0.045, l) * (1 - smooth(0.93, 0.995, l)) * strength * mk;
    if (w <= 0.003) continue;
    let nr, ng, nb;
    if (tt.achromatic) {
      // Para branco, preto ou cinza: tira a cor e leva a luz na direção pedida.
      const nl = Math.max(0, Math.min(1, l + (tt.l - 0.5) * 0.6));
      [nr, ng, nb] = hslToRgb(0, 0, nl);
    } else {
      const nh = tt.h + hueSigned(h, f.h) * 0.45;
      const ns = Math.max(0, Math.min(1, s * 0.65 + tt.s * 0.35 * Math.min(1, s / 0.35)));
      const nl = Math.max(0, Math.min(1, l + (tt.l - f.l) * 0.35 * w));
      [nr, ng, nb] = hslToRgb(nh, ns, nl);
    }
    data[i] = Math.round(r + (nr - r) * w);
    data[i + 1] = Math.round(g + (ng - g) * w);
    data[i + 2] = Math.round(b + (nb - b) * w);
    if (w > 0.25) changed++;
  }
  return { changed, from: f, to: tt };
}

// ---------- olhos vermelhos ----------
// Peso do "vermelho de flash": pupila muito saturada; pele e lábios ficam de fora.
function redWeight(r, g, b) {
  const mx = Math.max(g, b);
  if (r < 70) return 0;
  const ratio = r / Math.max(1, mx);
  return smooth(1.55, 2.3, ratio) * smooth(30, 80, r - mx);
}
function fixPixel(data, i, w) {
  const r = data[i], g = data[i + 1], b = data[i + 2];
  const avg = (g + b) / 2;
  const dark = 1 - 0.22 * w;
  data[i] = Math.round((r + (avg - r) * w) * dark);
  data[i + 1] = Math.round(g * dark);
  data[i + 2] = Math.round(b * dark);
}
// Corrige o vermelho dentro de uma caixa (pixels); devolve quantos pixels mudaram.
export function fixRedEyeBox(img, box) {
  const { width: W, height: H, data } = img;
  const x0 = Math.max(0, Math.floor(box.x)), y0 = Math.max(0, Math.floor(box.y));
  const x1 = Math.min(W, Math.ceil(box.x + box.w)), y1 = Math.min(H, Math.ceil(box.y + box.h));
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, rx = Math.max(1, (x1 - x0) / 2), ry = Math.max(1, (y1 - y0) / 2);
  let n = 0;
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
    const i = (y * W + x) * 4;
    const e = ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2;
    const w = redWeight(data[i], data[i + 1], data[i + 2]) * (1 - smooth(0.75, 1.05, e));
    if (w > 0.02) { fixPixel(data, i, w); if (w > 0.3) n++; }
  }
  return n;
}
// Clique num olho: corrige o vermelho num raio em volta do ponto.
export function fixRedEyeAt(img, x, y, radius) {
  return fixRedEyeBox(img, { x: x - radius, y: y - radius, w: radius * 2, h: radius * 2 });
}
// Procura pares de pupilas vermelhas (redondas, do mesmo tamanho, lado a lado).
export function findRedEyes(img) {
  const { width: W, height: H, data } = img;
  const red = new Uint8Array(W * H);
  for (let p = 0; p < W * H; p++) if (redWeight(data[p * 4], data[p * 4 + 1], data[p * 4 + 2]) > 0.45) red[p] = 1;
  const seen = new Uint8Array(W * H);
  const blobs = [];
  const minA = Math.max(6, W * H * 1.5e-6), maxA = Math.max(900, W * H * 0.004);
  const stack = [];
  for (let p = 0; p < W * H; p++) {
    if (!red[p] || seen[p]) continue;
    let area = 0, minX = W, minY = H, maxX = 0, maxY = 0;
    stack.push(p); seen[p] = 1;
    while (stack.length) {
      const q = stack.pop(); area++;
      const x = q % W, y = (q / W) | 0;
      if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y;
      if (area > maxA * 2) continue;
      for (const nq of [q - 1, q + 1, q - W, q + W]) {
        if (nq < 0 || nq >= W * H || seen[nq] || !red[nq]) continue;
        if ((nq === q - 1 && x === 0) || (nq === q + 1 && x === W - 1)) continue;
        seen[nq] = 1; stack.push(nq);
      }
    }
    const bw = maxX - minX + 1, bh = maxY - minY + 1;
    if (area < minA || area > maxA) continue;
    const ar = bw / bh;
    if (ar < 0.5 || ar > 2 || area / (bw * bh) < 0.45) continue;
    blobs.push({ x: minX, y: minY, w: bw, h: bh, area, cx: minX + bw / 2, cy: minY + bh / 2 });
  }
  const paired = new Set();
  for (let i = 0; i < blobs.length; i++) for (let j = i + 1; j < blobs.length; j++) {
    const a = blobs[i], b = blobs[j];
    const size = (a.w + b.w) / 2;
    const ratio = Math.max(a.area, b.area) / Math.min(a.area, b.area);
    const dx = Math.abs(a.cx - b.cx), dy = Math.abs(a.cy - b.cy);
    if (ratio < 3.2 && dy < size * 1.6 && dx > size * 1.5 && dx < size * 12) { paired.add(i); paired.add(j); }
  }
  return [...paired].map((i) => { const b = blobs[i]; const px = b.w * 0.45, py = b.h * 0.45; return { x: b.x - px, y: b.y - py, w: b.w + px * 2, h: b.h + py * 2 }; });
}

// ---------- céu ----------
export const SKY_PRESETS = ['blue', 'clouds', 'sunset', 'golden', 'pastel', 'dramatic', 'night', 'aurora'];

function rng(seed) { let s = seed >>> 0 || 1; return () => { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; return ((s >>> 0) % 1e6) / 1e6; }; }
// Ruído suave em camadas (nuvens), calculado numa grade pequena.
function fbm(w, h, seed, octaves = 5, base = 4) {
  const out = new Float32Array(w * h);
  const rnd = rng(seed);
  let amp = 1, tot = 0;
  for (let o = 0; o < octaves; o++) {
    const gx = Math.ceil(base * 2 ** o * (w / Math.max(w, h))) + 2, gy = Math.ceil(base * 2 ** o * (h / Math.max(w, h))) + 2;
    const grid = new Float32Array(gx * gy).map(() => rnd());
    for (let y = 0; y < h; y++) {
      const fy = (y / h) * (gy - 2), iy = Math.floor(fy), ty = fy - iy, sy = ty * ty * (3 - 2 * ty);
      for (let x = 0; x < w; x++) {
        const fx = (x / w) * (gx - 2), ix = Math.floor(fx), tx = fx - ix, sx = tx * tx * (3 - 2 * tx);
        const a = grid[iy * gx + ix], b = grid[iy * gx + ix + 1], c = grid[(iy + 1) * gx + ix], d = grid[(iy + 1) * gx + ix + 1];
        out[y * w + x] += (a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy) * amp;
      }
    }
    tot += amp; amp *= 0.5;
  }
  for (let p = 0; p < out.length; p++) out[p] /= tot;
  return out;
}
const SKY_DEF = {
  blue: { stops: [[0, '#2c64c8'], [0.6, '#5d97e0'], [1, '#bcdcf5']], clouds: 0.35, cloud: [255, 255, 255], shade: 0.12 },
  clouds: { stops: [[0, '#3f74c4'], [0.7, '#86b3e6'], [1, '#d4e6f6']], clouds: 0.62, cloud: [250, 251, 255], shade: 0.22 },
  sunset: { stops: [[0, '#26245e'], [0.35, '#7a3a7c'], [0.62, '#e0577a'], [0.82, '#ff9a3c'], [1, '#ffd27a']], clouds: 0.32, cloud: [255, 170, 130], shade: 0.35, sun: [0.72, 0.97, '#fff2c0'] },
  golden: { stops: [[0, '#5b8fd0'], [0.55, '#a9c4e0'], [0.85, '#f3cf94'], [1, '#ffc46e']], clouds: 0.38, cloud: [255, 226, 180], shade: 0.2, sun: [0.25, 0.98, '#fff6d8'] },
  pastel: { stops: [[0, '#9fbfe8'], [0.6, '#cfd8f2'], [1, '#f7d6e0']], clouds: 0.3, cloud: [255, 244, 248], shade: 0.1 },
  dramatic: { stops: [[0, '#1d242e'], [0.6, '#4a5566'], [1, '#8c96a3']], clouds: 0.85, cloud: [196, 202, 210], shade: 0.55 },
  night: { stops: [[0, '#040817'], [0.7, '#0f1c42'], [1, '#26386b']], clouds: 0.1, cloud: [70, 80, 120], shade: 0.3, stars: 1, moon: [0.78, 0.2] },
  aurora: { stops: [[0, '#030714'], [0.7, '#0a1834'], [1, '#13264a']], clouds: 0, cloud: [0, 0, 0], shade: 0, stars: 0.8, aurora: true },
};
// Desenha um céu pronto no tamanho pedido; mk(w, h) cria um canvas.
export function drawSky(preset, w, h, mk, seed = 7) {
  const def = SKY_DEF[preset] || SKY_DEF.blue;
  const c = mk(w, h);
  const x = c.getContext('2d');
  const g = x.createLinearGradient(0, 0, 0, h);
  for (const [o, col] of def.stops) g.addColorStop(o, col);
  x.fillStyle = g; x.fillRect(0, 0, w, h);
  if (def.sun) {
    const [sx, sy, col] = def.sun, r = Math.max(w, h) * 0.55;
    const rg = x.createRadialGradient(sx * w, sy * h, 0, sx * w, sy * h, r);
    rg.addColorStop(0, col); rg.addColorStop(0.08, `${col}cc`); rg.addColorStop(0.35, `${col}33`); rg.addColorStop(1, `${col}00`);
    x.fillStyle = rg; x.fillRect(0, 0, w, h);
  }
  if (def.stars) {
    const rnd = rng(seed * 31 + 3);
    const n = Math.round(w * h / 900 * def.stars);
    for (let i = 0; i < n; i++) {
      const sx = rnd() * w, sy = rnd() * h * 0.92, a = rnd() ** 2.2;
      x.fillStyle = `rgba(255,255,255,${(0.25 + a * 0.75).toFixed(3)})`;
      const r = (rnd() < 0.04 ? 1.4 : 0.7) * Math.max(1, w / 1600);
      x.beginPath(); x.arc(sx, sy, r, 0, Math.PI * 2); x.fill();
    }
  }
  if (def.moon) {
    const [mx, my] = def.moon, r = Math.min(w, h) * 0.05;
    const glow = x.createRadialGradient(mx * w, my * h, r * 0.8, mx * w, my * h, r * 5);
    glow.addColorStop(0, 'rgba(220,230,255,.35)'); glow.addColorStop(1, 'rgba(220,230,255,0)');
    x.fillStyle = glow; x.fillRect(0, 0, w, h);
    x.fillStyle = '#f4f1e6'; x.beginPath(); x.arc(mx * w, my * h, r, 0, Math.PI * 2); x.fill();
  }
  if (def.aurora) {
    // Cortinas de luz: faixas onduladas, verdes embaixo e violeta em cima.
    const sw = 480, sh = Math.max(2, Math.round(480 * h / w));
    const noise = fbm(sw, sh, seed + 11, 4, 3);
    const a = mk(sw, sh), ax = a.getContext('2d');
    const id = ax.createImageData(sw, sh);
    for (let y = 0; y < sh; y++) for (let xx = 0; xx < sw; xx++) {
      const u = xx / sw, v = y / sh;
      const center = 0.42 + Math.sin(u * 5.2 + noise[y * sw + xx] * 2.4) * 0.12 + Math.sin(u * 13.1) * 0.03;
      const band = Math.exp(-(((v - center) / 0.17) ** 2));
      const streak = 0.55 + 0.45 * Math.sin(u * 140 + noise[y * sw + xx] * 9) ** 2;
      const k = band * streak * (0.6 + noise[y * sw + xx] * 0.6);
      const up = Math.max(0, Math.min(1, (center - v) / 0.25 + 0.5));
      const i = (y * sw + xx) * 4;
      id.data[i] = Math.round(60 + 120 * up); id.data[i + 1] = Math.round(255 - 170 * up); id.data[i + 2] = Math.round(150 + 90 * up);
      id.data[i + 3] = Math.round(Math.min(1, k * 1.25) * 235);
    }
    ax.putImageData(id, 0, 0);
    x.save(); x.globalCompositeOperation = 'screen'; x.imageSmoothingQuality = 'high'; x.drawImage(a, 0, 0, w, h); x.restore();
  }
  if (def.clouds > 0) {
    const sw = 420, sh = Math.max(2, Math.round(420 * h / w));
    const noise = fbm(sw, sh, seed, 6, 3);
    const cc = mk(sw, sh), cx = cc.getContext('2d');
    const id = cx.createImageData(sw, sh);
    const thr = 1 - def.clouds;
    for (let y = 0; y < sh; y++) for (let xx = 0; xx < sw; xx++) {
      const p = y * sw + xx;
      // Nuvens mais densas e achatadas perto do horizonte.
      const v = y / sh;
      const n = noise[p] + (v - 0.5) * 0.08;
      const a = smooth(thr * 0.78 + 0.18, thr * 0.78 + 0.42, n);
      const shade = 1 - def.shade * smooth(0.45, 0.8, noise[Math.min(noise.length - 1, p + sw * 2)]);
      const i = p * 4;
      id.data[i] = def.cloud[0] * shade; id.data[i + 1] = def.cloud[1] * shade; id.data[i + 2] = def.cloud[2] * shade;
      id.data[i + 3] = Math.round(a * 240);
    }
    cx.putImageData(id, 0, 0);
    x.imageSmoothingQuality = 'high';
    x.drawImage(cc, 0, 0, w, h);
  }
  return c;
}

// Compõe o céu sobre a foto. base e sky são dados de imagem do mesmo tamanho;
// mask (0..255) marca o céu. harmonize (0..1) leva a luz e a cor do céu novo
// para o resto da foto. Devolve dados novos.
export function composeSky(base, sky, mask, { harmonize = 0.4 } = {}) {
  const { width: W, height: H } = base;
  const out = new Uint8ClampedArray(base.data);
  const n = W * H;
  // Cor média do céu novo perto do horizonte e do primeiro plano atual.
  let sr = 0, sg = 0, sb = 0, sc = 0, fr = 0, fg = 0, fb = 0, fc = 0;
  const step = Math.max(1, Math.floor(n / 200000));
  let bottom = 0;
  for (let p = 0; p < n; p += step) if (mask[p] > 128) bottom = Math.max(bottom, (p / W) | 0);
  for (let p = 0; p < n; p += step) {
    const i = p * 4;
    if (mask[p] > 128) { if ((p / W | 0) > bottom * 0.5) { sr += sky.data[i]; sg += sky.data[i + 1]; sb += sky.data[i + 2]; sc++; } }
    else { fr += base.data[i]; fg += base.data[i + 1]; fb += base.data[i + 2]; fc++; }
  }
  const lum = (r, g, b) => 0.299 * r + 0.587 * g + 0.114 * b;
  let gain = 1, tr = 0, tg = 0, tb = 0;
  if (sc && fc && harmonize > 0) {
    sr /= sc; sg /= sc; sb /= sc; fr /= fc; fg /= fc; fb /= fc;
    const sl = lum(sr, sg, sb), fl = Math.max(1, lum(fr, fg, fb));
    gain = 1 + (Math.max(0.4, Math.min(1.25, sl / fl * 1.1)) - 1) * harmonize * 0.6;
    // Tom do céu sem a luz: só a cor puxa o primeiro plano.
    tr = (sr - sl) * 0.22 * harmonize; tg = (sg - sl) * 0.22 * harmonize; tb = (sb - sl) * 0.22 * harmonize;
  }
  for (let p = 0; p < n; p++) {
    const i = p * 4, a = mask[p] / 255;
    const k = 1 - a;
    let r = base.data[i], g = base.data[i + 1], b = base.data[i + 2];
    if (k > 0 && harmonize > 0) { r = r * gain + tr; g = g * gain + tg; b = b * gain + tb; }
    out[i] = sky.data[i] * a + r * k;
    out[i + 1] = sky.data[i + 1] * a + g * k;
    out[i + 2] = sky.data[i + 2] * a + b * k;
    out[i + 3] = base.data[i + 3];
  }
  return { width: W, height: H, data: out };
}
