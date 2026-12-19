// Objetos sobre a imagem (desenhos, textos, figurinhas). Ficam em coordenadas da
// imagem e continuam editáveis até a exportação.
import { strokePen } from './brush.js';
import { ADJUST_DEFAULTS, applyAdjustments, isIdentity } from './adjust.js';
import { animState, loopSeconds, hasAnim } from './anim.js';

let nextId = 1;
export const newId = () => `o${Date.now().toString(36)}${(nextId++).toString(36)}`;

export const BOX_TYPES = new Set(['rect', 'ellipse', 'text', 'counter', 'pixelate', 'blur', 'sticker', 'spotlight', 'balloon']);
// As fontes com arquivo (assets/fonts) vêm com o app: funcionam em qualquer sistema.
export const FONTS = [
  { id: 'sans', css: 'Inter, "Noto Sans", system-ui, sans-serif' },
  { id: 'mono', css: '"JetBrainsMono Nerd Font", "JetBrains Mono", monospace' },
  { id: 'serif', css: '"Noto Serif", Georgia, serif' },
  { id: 'display', css: '"Noto Sans", Impact, "Arial Black", sans-serif' },
  { id: 'hand', css: '"Fluid Comic Neue", "Comic Neue", "Comic Sans MS", cursive' },
  { id: 'comic', css: '"Fluid Bangers", Impact, sans-serif', file: true },
  { id: 'comicbold', css: '"Fluid Luckiest Guy", "Fluid Bangers", Impact, sans-serif', file: true },
  { id: 'letter', css: '"Fluid Comic Neue", "Comic Neue", cursive', file: true },
  { id: 'impact', css: '"Fluid Anton", Impact, "Arial Black", sans-serif', file: true },
  { id: 'poster', css: '"Fluid Bebas Neue", "Arial Narrow", sans-serif', file: true },
  { id: 'marker', css: '"Fluid Permanent Marker", "Comic Sans MS", cursive', file: true },
  { id: 'script', css: '"Fluid Pacifico", cursive', file: true },
  { id: 'elegant', css: '"Fluid Playfair Display", "Noto Serif", Georgia, serif', file: true },
];
// Fontes desenhadas no canvas precisam estar carregadas antes do primeiro desenho.
export function loadFonts(onReady) {
  if (!document.fonts?.load) return;
  const fams = ['Fluid Bangers', 'Fluid Luckiest Guy', 'Fluid Comic Neue', 'Fluid Anton', 'Fluid Bebas Neue', 'Fluid Permanent Marker', 'Fluid Pacifico', 'Fluid Playfair Display'];
  Promise.allSettled(fams.flatMap((f) => [document.fonts.load(`400 32px "${f}"`), document.fonts.load(`800 32px "${f}"`)])).then(() => onReady?.());
}

const imgCache = new Map();
export function stickerImage(src, onload) {
  let im = imgCache.get(src);
  if (!im) {
    im = new Image();
    im.decoding = 'async';
    im.src = src;
    imgCache.set(src, im);
  }
  // A primeira consulta pode vir da exportação, sem callback de prévia.
  if (!im.complete && onload) im.addEventListener('load', onload, { once: true });
  return im;
}

// Camada de imagem: figurinha com imagem própria (não os selos de texto).
export const isImageLayer = (o) => !!o && o.type === 'sticker' && !!o.src && !o.badge;

// Pixels das camadas de imagem, um canvas por src. A edição de uma camada entra
// aqui na hora (sem esperar o PNG novo ser decodificado), e os pincéis desenham
// direto no canvas guardado, que a tela mostra enquanto o traço acontece.
const rasters = new Map();
export function primeRaster(src, canvas) {
  rasters.delete(src);
  rasters.set(src, canvas);
  while (rasters.size > 24) rasters.delete(rasters.keys().next().value);
}
// Canvas com os pixels da camada; null enquanto a imagem não carregou.
export function rasterOf(o) {
  const hit = rasters.get(o.src);
  if (hit) return hit;
  const im = stickerImage(o.src);
  if (!(im.complete && im.naturalWidth)) return null;
  let w = im.naturalWidth, h = im.naturalHeight;
  // Figurinha vetorial: vira pixels com folga para a tela (até 2048 px).
  if (/^data:image\/svg|\.svg(\?|$)/i.test(o.src)) {
    const side = Math.min(2048, Math.max(w, h, (o.w || 0) * 2, (o.h || 0) * 2));
    const k = side / Math.max(w, h);
    w = Math.max(1, Math.round(w * k)); h = Math.max(1, Math.round(h * k));
  }
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  c.getContext('2d', { willReadFrequently: true }).drawImage(im, 0, 0, w, h);
  primeRaster(o.src, c);
  return c;
}
export function rasterReady(o) {
  const im = stickerImage(o.src);
  return im.complete && im.naturalWidth ? Promise.resolve() : im.decode().catch(() => {});
}
// Ajustes e filtro da própria camada, em cache por imagem e por valores.
// Na tela (prévia) a conta é feita em no máximo 1600 px; na exportação, inteira.
const looks = new WeakMap();
function layerLook(o, im, preview) {
  const adj = o.adjust || ADJUST_DEFAULTS, flt = o.filter || 'none';
  if (isIdentity(adj, flt)) return im;
  const key = `${JSON.stringify(adj)}|${flt}|${o.filterStrength ?? 100}|${preview ? 1 : 0}`;
  const hit = looks.get(im);
  if (hit && hit.key === key) return hit.c;
  const w0 = im.naturalWidth || im.width, h0 = im.naturalHeight || im.height;
  const k = preview ? Math.min(1, 1600 / Math.max(w0, h0)) : 1;
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w0 * k)); c.height = Math.max(1, Math.round(h0 * k));
  const x = c.getContext('2d', { willReadFrequently: true });
  x.imageSmoothingQuality = 'high';
  x.drawImage(im, 0, 0, c.width, c.height);
  const out = applyAdjustments(x.getImageData(0, 0, c.width, c.height), adj, flt, o.filterStrength ?? 100, k);
  x.putImageData(out instanceof ImageData ? out : new ImageData(new Uint8ClampedArray(out.data), out.width, out.height), 0, 0);
  looks.set(im, { key, c });
  return c;
}

export function bbox(o) {
  if (o.points) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const [x, y] of o.points) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
    // Spray e neon passam da linha central: a caixa acompanha.
    const pad = (o.width || 4) * (o.tip === 'spray' ? 1.7 : o.tip === 'neon' ? 1.6 : o.tip === 'calligraphy' ? 0.6 : 0.5);
    return { x: x0 - pad, y: y0 - pad, w: x1 - x0 + pad * 2, h: y1 - y0 + pad * 2 };
  }
  if (o.type === 'line' || o.type === 'arrow') {
    const pad = (o.width || 4) * (o.type === 'arrow' && (o.style === 'tapered' || o.style === 'block') ? 1.9 : 1.5) + (o.edge ? (o.edgeW ?? edgeOf(o)) : 0);
    return { x: Math.min(o.x1, o.x2) - pad, y: Math.min(o.y1, o.y2) - pad, w: Math.abs(o.x2 - o.x1) + pad * 2, h: Math.abs(o.y2 - o.y1) + pad * 2 };
  }
  if (o.type === 'counter') return { x: o.x - o.r, y: o.y - o.r, w: o.r * 2, h: o.r * 2 };
  return { x: o.x, y: o.y, w: o.w, h: o.h };
}

function segDist(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1, dy = y2 - y1;
  const l = dx * dx + dy * dy;
  let t = l ? ((px - x1) * dx + (py - y1) * dy) / l : 0;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

// Converte um ponto para o espaço local de um objeto girado.
export function toLocal(o, x, y) {
  if (!o.rot) return [x, y];
  const b = bbox(o);
  const cx = b.x + b.w / 2, cy = b.y + b.h / 2;
  const c = Math.cos(-o.rot), s = Math.sin(-o.rot);
  return [cx + (x - cx) * c - (y - cy) * s, cy + (x - cx) * s + (y - cy) * c];
}

export function hitTest(o, x, y, tol) {
  if (o.hidden || o.locked) return false;
  if (o.points) {
    for (let i = 1; i < o.points.length; i++) if (segDist(x, y, ...o.points[i - 1], ...o.points[i]) <= tol + (o.width || 4) / 2) return true;
    return o.points.length === 1 && Math.hypot(x - o.points[0][0], y - o.points[0][1]) <= tol + o.width;
  }
  if (o.type === 'line' || o.type === 'arrow') return segDist(x, y, o.x1, o.y1, o.x2, o.y2) <= tol + (o.width || 4) * (o.style === 'tapered' || o.style === 'block' ? 1.6 : 1);
  if (o.type === 'counter') return Math.hypot(x - o.x, y - o.y) <= o.r + tol;
  const [lx, ly] = toLocal(o, x, y);
  const b = bbox(o);
  if (o.type === 'ellipse' && !o.fill) {
    const rx = b.w / 2, ry = b.h / 2, cx = b.x + rx, cy = b.y + ry;
    const d = Math.hypot((lx - cx) / Math.max(1, rx), (ly - cy) / Math.max(1, ry));
    return Math.abs(d - 1) * Math.min(rx, ry) <= tol + (o.width || 4);
  }
  if (o.type === 'rect' && !o.fill) {
    const inside = lx >= b.x - tol && lx <= b.x + b.w + tol && ly >= b.y - tol && ly <= b.y + b.h + tol;
    const inner = lx > b.x + tol + o.width && lx < b.x + b.w - tol - o.width && ly > b.y + tol + o.width && ly < b.y + b.h - tol - o.width;
    return inside && !inner;
  }
  return lx >= b.x - tol && lx <= b.x + b.w + tol && ly >= b.y - tol && ly <= b.y + b.h + tol;
}

export function translate(o, dx, dy) {
  if (o.points) o.points = o.points.map(([x, y]) => [x + dx, y + dy]);
  else if (o.type === 'line' || o.type === 'arrow') { o.x1 += dx; o.y1 += dy; o.x2 += dx; o.y2 += dy; }
  else { o.x += dx; o.y += dy; }
  if (o.tail) { o.tail.x += dx; o.tail.y += dy; }
}

// Redimensiona de uma caixa antiga para uma nova.
export function resizeTo(o, from, to) {
  const sx = to.w / Math.max(1e-6, from.w), sy = to.h / Math.max(1e-6, from.h);
  const mapX = (x) => to.x + (x - from.x) * sx, mapY = (y) => to.y + (y - from.y) * sy;
  if (o.points) { o.points = o.points.map(([x, y]) => [mapX(x), mapY(y)]); o.width = Math.max(1, o.width * Math.sqrt(Math.abs(sx * sy))); }
  else if (o.type === 'line' || o.type === 'arrow') { o.x1 = mapX(o.x1); o.y1 = mapY(o.y1); o.x2 = mapX(o.x2); o.y2 = mapY(o.y2); }
  else if (o.type === 'counter') { o.x = to.x + to.w / 2; o.y = to.y + to.h / 2; o.r = Math.max(6, Math.min(to.w, to.h) / 2); }
  else {
    if (o.type === 'text') o.size = Math.max(6, o.size * Math.abs(sy));
    if (o.tail) { o.tail.x = mapX(o.tail.x); o.tail.y = mapY(o.tail.y); }
    o.x = Math.min(to.x, to.x + to.w); o.y = Math.min(to.y, to.y + to.h); o.w = Math.abs(to.w); o.h = Math.abs(to.h);
  }
}

// Aplica uma transformação afim [a,b,c,d,e,f] (x' = a*x + c*y + e) a todos os pontos.
export function transformObject(o, m, rotDelta = 0) {
  const T = (x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
  if (o.points) o.points = o.points.map(([x, y]) => T(x, y));
  else if (o.type === 'line' || o.type === 'arrow') { [o.x1, o.y1] = T(o.x1, o.y1); [o.x2, o.y2] = T(o.x2, o.y2); }
  else if (o.type === 'counter') [o.x, o.y] = T(o.x, o.y);
  else {
    if (o.tail) [o.tail.x, o.tail.y] = T(o.tail.x, o.tail.y);
    const [cx, cy] = T(o.x + o.w / 2, o.y + o.h / 2);
    const flip = m[0] * m[3] - m[1] * m[2] < 0;
    // Uma rotação de 90° troca largura e altura de quem não gira sozinho.
    const swap = Math.abs(m[1]) > 0.5 && (o.type === 'pixelate' || o.type === 'blur' || o.type === 'spotlight');
    if (swap) [o.w, o.h] = [o.h, o.w];
    else o.rot = (o.rot || 0) + rotDelta * (flip ? -1 : 1);
    o.x = cx - o.w / 2; o.y = cy - o.h / 2;
  }
}

function roundRect(ctx, x, y, w, h, r) {
  r = Math.max(0, Math.min(r, Math.abs(w) / 2, Math.abs(h) / 2));
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

export function fontCSS(o) {
  const f = FONTS.find((x) => x.id === o.font) || FONTS[0];
  // Fontes de título só têm um peso: negrito sintético as deixaria borradas.
  const weight = f.file && !['letter', 'elegant'].includes(f.id) ? 400 : o.bold ? 800 : 500;
  return `${o.italic ? 'italic ' : ''}${weight} ${o.size}px ${f.css}`;
}
const textOf = (o) => (o.upper ? String(o.text || '').toLocaleUpperCase() : String(o.text || ''));

export function measureText(ctx, o) {
  ctx.save();
  ctx.font = fontCSS(o);
  if ('letterSpacing' in ctx) ctx.letterSpacing = `${(o.spacing || 0) * o.size}px`;
  const lines = (textOf(o) || ' ').split('\n');
  const w = Math.max(...lines.map((l) => ctx.measureText(l || ' ').width));
  ctx.restore();
  const pad = o.bg || o.frame ? o.size * 0.4 : o.burst ? o.size * 0.15 : 0;
  const ext = (o.extrude || 0) * o.size;
  return { w: w + pad * 2 + ext, h: lines.length * o.size * (o.lineHeight || 1.25) + pad * 2 + ext, lines, pad, ext };
}

// ---------- balões de HQ ----------
export const BALLOON_KINDS = ['speech', 'thought', 'shout', 'whisper', 'caption', 'electric', 'round', 'scream'];
function rng(seed) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const seedOf = (id) => [...String(id)].reduce((a, c) => (a * 31 + c.charCodeAt(0)) | 0, 7);

// Contorno do balão (sem a ponta), em coordenadas locais do objeto.
function balloonPath(ctx, o) {
  const { x, y, w, h } = o;
  const cx = x + w / 2, cy = y + h / 2, rx = w / 2, ry = h / 2;
  ctx.beginPath();
  switch (o.kind) {
    case 'caption': ctx.rect(x, y, w, h); break;
    case 'round': roundRect(ctx, x, y, w, h, Math.min(w, h) * 0.28); break;
    case 'thought': {
      // Nuvem: arcos em volta da elipse.
      const n = Math.max(9, Math.round((w + h) / Math.max(30, Math.min(w, h) * 0.32)));
      const r = rng(seedOf(o.id));
      for (let i = 0; i <= n; i++) {
        const a = (i / n) * Math.PI * 2;
        const px = cx + Math.cos(a) * rx * 0.86, py = cy + Math.sin(a) * ry * 0.86;
        if (!i) { ctx.moveTo(px, py); continue; }
        const am = ((i - 0.5) / n) * Math.PI * 2;
        const bump = 1.12 + r() * 0.1;
        ctx.quadraticCurveTo(cx + Math.cos(am) * rx * bump, cy + Math.sin(am) * ry * bump, px, py);
      }
      ctx.closePath();
      break;
    }
    case 'shout':
    case 'scream': {
      // Grito: estrela irregular.
      const n = o.kind === 'scream' ? 22 : 16;
      const r = rng(seedOf(o.id));
      for (let i = 0; i < n * 2; i++) {
        const a = (i / (n * 2)) * Math.PI * 2;
        const k = i % 2 ? 0.78 + r() * 0.05 : 1.06 + r() * 0.18;
        const px = cx + Math.cos(a) * rx * k, py = cy + Math.sin(a) * ry * k;
        if (i) ctx.lineTo(px, py); else ctx.moveTo(px, py);
      }
      ctx.closePath();
      break;
    }
    case 'electric': {
      // Rádio/robô: borda em zigue-zague.
      const n = Math.max(18, Math.round((w + h) / 14));
      for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2;
        const k = i % 2 ? 0.93 : 1.04;
        const px = cx + Math.cos(a) * rx * k, py = cy + Math.sin(a) * ry * k;
        if (i) ctx.lineTo(px, py); else ctx.moveTo(px, py);
      }
      ctx.closePath();
      break;
    }
    default: ctx.ellipse(cx, cy, Math.max(1, rx), Math.max(1, ry), 0, 0, Math.PI * 2);
  }
}

// Ponta apontando para quem fala (o.tail, em coordenadas da imagem).
function tailPath(ctx, o, tip) {
  const cx = o.x + o.w / 2, cy = o.y + o.h / 2, rx = o.w / 2, ry = o.h / 2;
  const a = Math.atan2((tip.y - cy) / Math.max(1, ry), (tip.x - cx) / Math.max(1, rx));
  // Ponta dentro do balão: não desenha.
  if (((tip.x - cx) / rx) ** 2 + ((tip.y - cy) / ry) ** 2 < 1.1) return false;
  const spread = o.kind === 'caption' ? 0.12 : 0.2;
  const inset = o.kind === 'caption' || o.kind === 'round' ? 0.92 : 0.8;
  const p1 = [cx + Math.cos(a - spread) * rx * inset, cy + Math.sin(a - spread) * ry * inset];
  const p2 = [cx + Math.cos(a + spread) * rx * inset, cy + Math.sin(a + spread) * ry * inset];
  ctx.beginPath();
  if (o.kind === 'shout' || o.kind === 'scream' || o.kind === 'electric') {
    const m = [(p1[0] + tip.x) / 2, (p1[1] + tip.y) / 2];
    const nx = -(tip.y - cy) * 0.08, ny = (tip.x - cx) * 0.08;
    ctx.moveTo(...p1); ctx.lineTo(m[0] + nx, m[1] + ny); ctx.lineTo(m[0] - nx * 0.4, m[1] - ny * 0.4); ctx.lineTo(tip.x, tip.y); ctx.lineTo(...p2);
  } else {
    // Ligeiramente curva, como no traço à mão.
    const bend = o.tailBend ?? 0.25;
    const mx = (cx + tip.x) / 2 + (tip.y - cy) * bend * 0.3, my = (cy + tip.y) / 2 - (tip.x - cx) * bend * 0.3;
    ctx.moveTo(...p1); ctx.quadraticCurveTo(mx, my, tip.x, tip.y); ctx.quadraticCurveTo(mx, my, ...p2);
  }
  ctx.closePath();
  return true;
}

// Quebra o texto em linhas que cabem na largura.
export function wrapLines(ctx, text, maxW) {
  const out = [];
  for (const para of String(text).split('\n')) {
    const words = para.split(/\s+/).filter(Boolean);
    if (!words.length) { out.push(''); continue; }
    let line = words[0];
    for (const wd of words.slice(1)) {
      const test = `${line} ${wd}`;
      if (ctx.measureText(test).width <= maxW) line = test; else { out.push(line); line = wd; }
    }
    out.push(line);
  }
  return out;
}

function drawBalloon(ctx, o) {
  const sw = o.strokeW ?? Math.max(2, Math.min(o.w, o.h) * 0.025);
  const fill = o.fill || '#ffffff', stroke = o.stroke || '#111111';
  // A ponta fica em coordenadas da imagem; com o balão girado, desfaz a rotação.
  let tip = o.tail;
  if (tip && o.rot) {
    const cx = o.x + o.w / 2, cy = o.y + o.h / 2, c = Math.cos(-o.rot), s = Math.sin(-o.rot);
    tip = { x: cx + (tip.x - cx) * c - (tip.y - cy) * s, y: cy + (tip.x - cx) * s + (tip.y - cy) * c };
  }
  ctx.lineJoin = 'round';
  // Thought: bolinhas em vez de ponta.
  const bubbles = [];
  if (tip && o.kind === 'thought') {
    const cx = o.x + o.w / 2, cy = o.y + o.h / 2;
    const a = Math.atan2(tip.y - cy, tip.x - cx);
    const ex = cx + Math.cos(a) * o.w * 0.48, ey = cy + Math.sin(a) * o.h * 0.48;
    const base = Math.min(o.w, o.h) * 0.11;
    for (let i = 0; i < 3; i++) { const t2 = (i + 1) / 3.2; bubbles.push([ex + (tip.x - ex) * t2, ey + (tip.y - ey) * t2, base * (1 - i * 0.28)]); }
  }
  const hasTail = tip && o.kind !== 'thought' && o.tailOn !== false;
  // Contorno primeiro (traço duplo), depois o preenchimento: a ponta e o balão viram uma forma só.
  if (o.kind === 'whisper') ctx.setLineDash([sw * 3, sw * 2.2]);
  ctx.strokeStyle = stroke; ctx.lineWidth = sw * 2; ctx.fillStyle = fill;
  if (sw > 0) {
    balloonPath(ctx, o); ctx.stroke();
    if (hasTail && tailPath(ctx, o, tip)) ctx.stroke();
    for (const [bx, by, br] of bubbles) { ctx.beginPath(); ctx.arc(bx, by, br, 0, Math.PI * 2); ctx.stroke(); }
  }
  ctx.setLineDash([]);
  ctx.shadowColor = 'transparent';
  balloonPath(ctx, o); ctx.fill();
  if (hasTail && tailPath(ctx, o, tip)) ctx.fill();
  for (const [bx, by, br] of bubbles) { ctx.beginPath(); ctx.arc(bx, by, br, 0, Math.PI * 2); ctx.fill(); }
  // Texto centralizado e quebrado dentro da área útil.
  const padX = o.w * (o.kind === 'caption' || o.kind === 'round' ? 0.08 : 0.17), padY = o.h * (o.kind === 'caption' || o.kind === 'round' ? 0.1 : 0.2);
  ctx.font = fontCSS(o);
  if ('letterSpacing' in ctx) ctx.letterSpacing = `${(o.spacing || 0) * o.size}px`;
  const lines = wrapLines(ctx, textOf(o), Math.max(10, o.w - padX * 2));
  const lh = o.size * (o.lineHeight || 1.15);
  const total = lines.length * lh;
  ctx.fillStyle = o.color || '#111111';
  ctx.textAlign = o.kind === 'caption' && o.align !== 'center' ? 'left' : 'center';
  ctx.textBaseline = 'middle';
  const tx = ctx.textAlign === 'left' ? o.x + padX : o.x + o.w / 2;
  let ty = o.y + o.h / 2 - total / 2 + lh / 2;
  if (!o.hideText) for (const line of lines) { ctx.fillText(line, tx, ty); ty += lh; }
  if ('letterSpacing' in ctx) ctx.letterSpacing = '0px';
  // Cresce para caber o texto (como o balão desenhado à mão).
  const need = total + padY * 2;
  if (need > o.h + 1 && !o.fixed) { const grow = need - o.h; o.y -= grow / 2; o.h = need; }
}

// Explosão atrás de onomatopeias.
function burstPath(ctx, cx, cy, rx, ry, seed, n = 14) {
  const r = rng(seed);
  ctx.beginPath();
  for (let i = 0; i < n * 2; i++) {
    const a = (i / (n * 2)) * Math.PI * 2 - Math.PI / 2;
    const k = i % 2 ? 0.62 + r() * 0.08 : 1 + r() * 0.16;
    const px = cx + Math.cos(a) * rx * k, py = cy + Math.sin(a) * ry * k;
    if (i) ctx.lineTo(px, py); else ctx.moveTo(px, py);
  }
  ctx.closePath();
}

function arrowHead(ctx, x1, y1, x2, y2, size, style, outline = false) {
  const a = Math.atan2(y2 - y1, x2 - x1);
  ctx.beginPath();
  ctx.moveTo(x2, y2);
  ctx.lineTo(x2 - size * Math.cos(a - 0.45), y2 - size * Math.sin(a - 0.45));
  if (style === 'open') { ctx.moveTo(x2, y2); ctx.lineTo(x2 - size * Math.cos(a + 0.45), y2 - size * Math.sin(a + 0.45)); ctx.stroke(); return; }
  ctx.lineTo(x2 - size * 0.7 * Math.cos(a), y2 - size * 0.7 * Math.sin(a));
  ctx.lineTo(x2 - size * Math.cos(a + 0.45), y2 - size * Math.sin(a + 0.45));
  ctx.closePath();
  if (outline) ctx.stroke(); else ctx.fill();
}

// ---------- formas premium ----------
// Contorno externo (ex.: branco em volta da seta vermelha) e setas cheias.
export const edgeOf = (o) => Math.max(1.5, (o.width || 4) * 0.45);
function edgeStroke(ctx, o, path) {
  ctx.save();
  ctx.setLineDash([]);
  ctx.strokeStyle = o.edge;
  ctx.lineWidth = (o.width || 4) + 2 * (o.edgeW ?? edgeOf(o));
  ctx.lineJoin = 'round'; ctx.lineCap = 'round';
  path(); ctx.stroke();
  ctx.restore();
  // A sombra já saiu com o contorno.
  ctx.shadowColor = 'transparent';
}
function linePath(ctx, o) {
  ctx.beginPath(); ctx.moveTo(o.x1, o.y1);
  if (o.curve) ctx.quadraticCurveTo((o.x1 + o.x2) / 2 - (o.y2 - o.y1) * 0.25, (o.y1 + o.y2) / 2 + (o.x2 - o.x1) * 0.25, o.x2, o.y2);
  else ctx.lineTo(o.x2, o.y2);
}
function mixWhite(c, k) {
  const m = /^#([0-9a-f]{6})$/i.exec(c || '');
  if (!m) return c;
  const n = parseInt(m[1], 16);
  const ch = (v) => Math.round(v + (255 - v) * k).toString(16).padStart(2, '0');
  return `#${ch(n >> 16)}${ch((n >> 8) & 255)}${ch(n & 255)}`;
}
// Polígono da seta cheia ao longo da linha (reta ou curva): "tapered" afina
// para a cauda, "block" tem corpo reto. Pontos em coordenadas da imagem.
export function fatArrowPolygon(o) {
  const W = Math.max(2, o.width || 4);
  const { x1, y1, x2, y2 } = o;
  const L = Math.hypot(x2 - x1, y2 - y1) || 1;
  const block = o.style === 'block';
  const headL = Math.min(L * (o.both ? 0.32 : 0.45), W * (block ? 2.6 : 3.4));
  const headW = W * (block ? 1.35 : 1.7);
  const shaftEnd = W * (block ? 0.55 : 0.6), shaftStart = o.both ? shaftEnd : W * (block ? 0.55 : 0.1);
  const cx = (x1 + x2) / 2 - (y2 - y1) * 0.25, cy = (y1 + y2) / 2 + (x2 - x1) * 0.25;
  const at = (t) => {
    if (!o.curve) return [[x1 + (x2 - x1) * t, y1 + (y2 - y1) * t], [x2 - x1, y2 - y1]];
    const u = 1 - t;
    return [[u * u * x1 + 2 * u * t * cx + t * t * x2, u * u * y1 + 2 * u * t * cy + t * t * y2], [2 * u * (cx - x1) + 2 * t * (x2 - cx), 2 * u * (cy - y1) + 2 * t * (y2 - cy)]];
  };
  const t0 = o.both ? headL / L : 0, t1 = 1 - headL / L;
  const N = o.curve ? 24 : 2;
  const left = [], right = [];
  for (let i = 0; i <= N; i++) {
    const tt = t0 + (t1 - t0) * (i / N);
    const [[px, py], [dx, dy]] = at(tt);
    const len = Math.hypot(dx, dy) || 1, nx = -dy / len, ny = dx / len;
    const hw = shaftStart + (shaftEnd - shaftStart) * (i / N);
    left.push([px + nx * hw, py + ny * hw]); right.push([px - nx * hw, py - ny * hw]);
  }
  const head = (tt, tipX, tipY, flip) => {
    const [[px, py], [dx, dy]] = at(tt);
    const len = Math.hypot(dx, dy) || 1, nx = -dy / len, ny = dx / len;
    // Asa levemente recuada: a ponta fica mais elegante.
    const back = flip ? -1 : 1;
    const ux = (dx / len) * back, uy = (dy / len) * back;
    const wing = block ? 0 : headL * 0.12;
    return [[px + nx * headW - ux * wing, py + ny * headW - uy * wing], [tipX, tipY], [px - nx * headW - ux * wing, py - ny * headW - uy * wing]];
  };
  const hEnd = head(t1, x2, y2, false);
  const pts = [...left, hEnd[0], hEnd[1], hEnd[2], ...right.reverse()];
  if (o.both) { const hs = head(t0, x1, y1, true); pts.push(hs[2], hs[1], hs[0]); }
  return pts;
}
function drawFatArrow(ctx, o) {
  const pts = fatArrowPolygon(o);
  const path = () => { ctx.beginPath(); pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); ctx.closePath(); };
  ctx.setLineDash([]);
  ctx.lineJoin = 'round';
  if (o.edge) {
    ctx.save(); ctx.strokeStyle = o.edge; ctx.lineWidth = 2 * (o.edgeW ?? edgeOf(o)); path(); ctx.stroke(); ctx.restore();
    ctx.shadowColor = 'transparent';
  }
  path();
  if (o.gloss) {
    const g = ctx.createLinearGradient(o.x1, o.y1, o.x2, o.y2);
    g.addColorStop(0, mixWhite(o.color || '#ff3b30', 0.3)); g.addColorStop(1, o.color || '#ff3b30');
    ctx.fillStyle = g;
  }
  ctx.fill();
}

// Estilos rápidos (como uma paleta de estilos prontos): cor, contorno externo,
// preenchimento e sombra de uma vez.
export const QUICK_STYLES = [
  { id: 'red', color: '#ff3b30', edge: '#ffffff', shadow: true },
  { id: 'yellow', color: '#ffcc00', edge: '#1c1c1e', shadow: true },
  { id: 'blue', color: '#0a84ff', edge: '#ffffff', shadow: true },
  { id: 'green', color: '#30d158', edge: '#ffffff', shadow: true },
  { id: 'purple', color: '#bf5af2', edge: '#ffffff', shadow: true },
  { id: 'black', color: '#1c1c1e', edge: '#ffffff', shadow: true },
  { id: 'white', color: '#ffffff', edge: '#1c1c1e', shadow: true },
  { id: 'orange', color: '#ff9f0a', edge: null, shadow: true },
  { id: 'redfill', color: '#ff3b30', edge: '#ffffff', shadow: true, fill: 'rgba(255,59,48,.18)' },
  { id: 'yellowfill', color: '#ffcc00', edge: null, shadow: false, fill: 'rgba(255,214,10,.28)' },
  { id: 'bluegloss', color: '#0a84ff', edge: '#ffffff', shadow: true, fill: '#0a84ff', gloss: true },
  { id: 'plain', color: '#ff3b30', edge: null, shadow: false },
];
export function applyQuickStyle(o, st) {
  o.color = st.color;
  o.edge = st.edge || null;
  o.shadow = !!st.shadow;
  if (o.type === 'rect' || o.type === 'ellipse') { o.fill = st.fill ?? (o.fill && st.fill === undefined ? o.fill : ''); o.gloss = !!st.gloss; }
  else o.gloss = !!st.gloss;
  return o;
}

// source: canvas da imagem já ajustada (para desfoque e pixelização).
// Estilos de camada (brilho externo e contorno) e modo de mesclagem envolvem o
// desenho do elemento. O brilho e o contorno usam só a sombra do elemento,
// desenhado fora da tela, para não repetir o próprio elemento por cima.
const FAR = 20000;
function shadowOnly(ctx, o, source, redraw, k, color, blur, offs) {
  const m = ctx.getTransform();
  const sx = Math.hypot(m.a, m.b) || 1;
  ctx.save();
  ctx.translate(-FAR / sx, 0);
  ctx.shadowColor = color;
  ctx.shadowBlur = blur * sx;
  for (const [dx, dy] of offs) {
    ctx.shadowOffsetX = FAR + dx * sx; ctx.shadowOffsetY = dy * sx;
    drawObjectRaw(ctx, { ...o, shadow: false }, source, redraw, k);
  }
  ctx.restore();
}
export function drawObject(ctx, o, source, redraw, k = 1) {
  if (o.hidden) return;
  const styled = (o.blend && o.blend !== 'normal') || o.glow || o.outline;
  if (!styled) return drawObjectRaw(ctx, o, source, redraw, k);
  ctx.save();
  if (o.blend && o.blend !== 'normal') ctx.globalCompositeOperation = o.blend;
  if (o.glow) shadowOnly(ctx, o, source, redraw, k, o.glow, Math.max(4, o.glowSize ?? 18), [[0, 0], [0, 0]]);
  if (o.outline) {
    const r = Math.max(1, o.outlineWidth ?? 4);
    const offs = Array.from({ length: 16 }, (_, i) => [Math.cos((i / 16) * Math.PI * 2) * r, Math.sin((i / 16) * Math.PI * 2) * r]);
    shadowOnly(ctx, o, source, redraw, k, o.outline, 0, offs);
  }
  drawObjectRaw(ctx, o, source, redraw, k);
  ctx.restore();
}
function drawObjectRaw(ctx, o, source, redraw, k = 1) {
  if (o.hidden) return;
  ctx.save();
  ctx.globalAlpha = o.opacity ?? 1;
  if (o.shadow) {
    // A sombra é medida em pixels do canvas: acompanha o zoom da tela e a exportação.
    const tf = ctx.getTransform(), z = Math.hypot(tf.a, tf.b) || 1;
    ctx.shadowColor = 'rgba(0,0,0,.42)'; ctx.shadowBlur = Math.max(4, (o.width || 6) * 2.2) * z; ctx.shadowOffsetX = Math.max(1, (o.width || 6) * 0.35) * z; ctx.shadowOffsetY = Math.max(2, (o.width || 6) * 0.7) * z;
  }
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = o.color || '#ff3b30';
  ctx.fillStyle = o.color || '#ff3b30';
  ctx.lineWidth = o.width || 4;
  if (o.dash) ctx.setLineDash([o.width * 2.5, o.width * 2]);

  if (BOX_TYPES.has(o.type) && o.rot) {
    const b = bbox(o);
    ctx.translate(b.x + b.w / 2, b.y + b.h / 2);
    ctx.rotate(o.rot);
    ctx.translate(-(b.x + b.w / 2), -(b.y + b.h / 2));
  }

  switch (o.type) {
    case 'pen':
    case 'highlighter': {
      if (o.type === 'pen' && o.tip && o.tip !== 'round') { strokePen(ctx, o); break; }
      if (o.type === 'highlighter') { ctx.globalAlpha = (o.opacity ?? 1) * 0.42; ctx.globalCompositeOperation = 'multiply'; ctx.lineCap = 'square'; }
      const p = o.points;
      ctx.beginPath();
      ctx.moveTo(p[0][0], p[0][1]);
      if (p.length === 1) ctx.lineTo(p[0][0] + 0.01, p[0][1]);
      // Curvas pelos pontos médios: traço suave.
      for (let i = 1; i < p.length - 1; i++) ctx.quadraticCurveTo(p[i][0], p[i][1], (p[i][0] + p[i + 1][0]) / 2, (p[i][1] + p[i + 1][1]) / 2);
      if (p.length > 1) ctx.lineTo(p[p.length - 1][0], p[p.length - 1][1]);
      ctx.stroke();
      break;
    }
    case 'arrow':
      if (o.style === 'tapered' || o.style === 'block') { drawFatArrow(ctx, o); break; }
    // falls through
    case 'line': {
      const head = Math.max(10, o.width * 3.6);
      let { x1, y1, x2, y2 } = o;
      const a = Math.atan2(y2 - y1, x2 - x1);
      if (o.edge) {
        edgeStroke(ctx, o, () => linePath(ctx, o));
        if (o.type === 'arrow') {
          ctx.save(); ctx.setLineDash([]); ctx.strokeStyle = o.edge; ctx.lineJoin = 'round';
          ctx.lineWidth = o.head === 'open' ? o.width + 2 * (o.edgeW ?? edgeOf(o)) : 2 * (o.edgeW ?? edgeOf(o));
          const mx = (x1 + x2) / 2 - (y2 - y1) * 0.25, my = (y1 + y2) / 2 + (x2 - x1) * 0.25;
          if (o.curve) arrowHead(ctx, mx, my, x2, y2, head, o.head, true);
          else { arrowHead(ctx, x1, y1, x2, y2, head, o.head, true); if (o.both) arrowHead(ctx, x2, y2, x1, y1, head, o.head, true); }
          ctx.restore();
        }
      }
      const shorten = o.type === 'arrow' && o.head !== 'open' ? head * 0.6 : 0;
      ctx.beginPath();
      const sx = o.type === 'arrow' && o.both ? x1 + shorten * Math.cos(a) : x1, sy = o.type === 'arrow' && o.both ? y1 + shorten * Math.sin(a) : y1;
      ctx.moveTo(sx, sy);
      if (o.curve) {
        const mx = (x1 + x2) / 2 - (y2 - y1) * 0.25, my = (y1 + y2) / 2 + (x2 - x1) * 0.25;
        ctx.quadraticCurveTo(mx, my, x2 - shorten * Math.cos(a), y2 - shorten * Math.sin(a));
        ctx.stroke(); ctx.setLineDash([]);
        if (o.type === 'arrow') arrowHead(ctx, mx, my, x2, y2, head, o.head);
      } else {
        ctx.lineTo(x2 - shorten * Math.cos(a), y2 - shorten * Math.sin(a));
        ctx.stroke(); ctx.setLineDash([]);
        if (o.type === 'arrow') { arrowHead(ctx, x1, y1, x2, y2, head, o.head); if (o.both) arrowHead(ctx, x2, y2, x1, y1, head, o.head); }
      }
      break;
    }
    case 'rect':
    case 'ellipse': {
      const path = () => { if (o.type === 'rect') roundRect(ctx, o.x, o.y, o.w, o.h, o.radius || 0); else { ctx.beginPath(); ctx.ellipse(o.x + o.w / 2, o.y + o.h / 2, Math.abs(o.w / 2), Math.abs(o.h / 2), 0, 0, Math.PI * 2); } };
      if (o.edge && o.width > 0) edgeStroke(ctx, o, path);
      path();
      if (o.fill) {
        // Preenchimento com degradê suave (estilo "vidro"): mais claro em cima.
        if (o.gloss) { const g = ctx.createLinearGradient(0, o.y, 0, o.y + o.h); g.addColorStop(0, mixWhite(o.fill, 0.35)); g.addColorStop(1, o.fill); ctx.fillStyle = g; } else ctx.fillStyle = o.fill;
        ctx.fill();
        // A sombra vale só uma vez (no preenchimento ou no traço).
        if (o.width > 0) ctx.shadowColor = 'transparent';
      }
      if (o.width > 0) { path(); ctx.stroke(); }
      break;
    }
    case 'text': {
      const m = measureText(ctx, o);
      o.w = m.w; o.h = m.h;
      const cxT = o.x + m.w / 2, cyT = o.y + m.h / 2;
      if (o.burst) {
        ctx.save(); ctx.shadowColor = 'transparent';
        burstPath(ctx, cxT, cyT, m.w * 0.72, m.h * 0.95, seedOf(o.id));
        ctx.lineWidth = Math.max(3, o.size * 0.08); ctx.strokeStyle = o.burst.stroke || '#111'; ctx.lineJoin = 'miter';
        ctx.fillStyle = o.burst.fill || '#ffd60a'; ctx.fill(); ctx.stroke();
        ctx.restore();
      }
      if (o.bg) { ctx.shadowColor = 'transparent'; ctx.fillStyle = o.bg; roundRect(ctx, o.x, o.y, m.w, m.h, o.size * (o.bgRadius ?? 0.25)); ctx.fill(); if (o.shadow) { ctx.shadowColor = 'rgba(0,0,0,.45)'; } }
      if (o.frame) { ctx.save(); ctx.shadowColor = 'transparent'; ctx.strokeStyle = o.frame; ctx.lineWidth = Math.max(2, o.size * 0.09); roundRect(ctx, o.x + ctx.lineWidth / 2, o.y + ctx.lineWidth / 2, m.w - ctx.lineWidth, m.h - ctx.lineWidth, o.size * 0.12); ctx.stroke(); ctx.restore(); }
      ctx.font = fontCSS(o);
      if ('letterSpacing' in ctx) ctx.letterSpacing = `${(o.spacing || 0) * o.size}px`;
      ctx.textBaseline = 'top';
      ctx.textAlign = o.align || 'left';
      // Inclinação itálica de cartaz (skew), em torno do centro do texto.
      if (o.skew) { ctx.translate(cxT, cyT); ctx.transform(1, 0, Math.tan(o.skew), 1, 0, 0); ctx.translate(-cxT, -cyT); }
      const tx = o.align === 'center' ? o.x + (m.w - m.ext) / 2 : o.align === 'right' ? o.x + m.w - m.ext - m.pad : o.x + m.pad;
      const lh = o.size * (o.lineHeight || 1.25);
      let fillStyle = o.color;
      if (o.gradient) {
        const g = ctx.createLinearGradient(0, o.y + m.pad, 0, o.y + m.pad + m.lines.length * lh);
        g.addColorStop(0, o.gradient[0]); g.addColorStop(1, o.gradient[1]);
        fillStyle = g;
      }
      const ow = o.outline ? Math.max(2, o.size * (o.outlineW ?? 0.125)) : 0;
      m.lines.forEach((line, i) => {
        const ty = o.y + m.pad + i * lh + o.size * 0.1;
        // Profundidade 3D: camadas deslocadas atrás do texto.
        if (o.extrude) {
          const steps = Math.max(2, Math.round(m.ext / Math.max(1, o.size * 0.012)));
          ctx.save(); ctx.shadowColor = 'transparent';
          for (let k = steps; k >= 1; k--) {
            const dd = (m.ext * k) / steps;
            if (ow) { ctx.lineWidth = ow; ctx.strokeStyle = o.outline; ctx.strokeText(line, tx + dd, ty + dd); }
            ctx.fillStyle = o.extrudeColor || '#111'; ctx.fillText(line, tx + dd, ty + dd);
          }
          ctx.restore();
        }
        if (o.glow) {
          ctx.save(); ctx.shadowColor = o.glow; ctx.shadowBlur = o.size * 0.45; ctx.fillStyle = o.glow;
          ctx.fillText(line, tx, ty); ctx.fillText(line, tx, ty);
          ctx.restore();
        }
        if (ow) { ctx.lineWidth = ow; ctx.strokeStyle = o.outline; ctx.lineJoin = 'round'; ctx.strokeText(line, tx, ty); }
        ctx.fillStyle = fillStyle;
        ctx.fillText(line, tx, ty);
      });
      if ('letterSpacing' in ctx) ctx.letterSpacing = '0px';
      break;
    }
    case 'balloon':
      drawBalloon(ctx, o);
      break;
    case 'counter': {
      ctx.beginPath();
      ctx.arc(o.x, o.y, o.r, 0, Math.PI * 2);
      ctx.fill();
      ctx.shadowColor = 'transparent';
      ctx.lineWidth = Math.max(2, o.r / 6);
      ctx.strokeStyle = '#ffffff';
      ctx.stroke();
      ctx.fillStyle = o.textColor || '#ffffff';
      ctx.font = `800 ${Math.round(o.r * 1.1)}px Inter, system-ui, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(o.n), o.x, o.y + o.r * 0.05);
      break;
    }
    case 'pixelate':
    case 'blur': {
      if (!source) break;
      const x = Math.round(o.x), y = Math.round(o.y), w = Math.max(1, Math.round(o.w)), h = Math.max(1, Math.round(o.h));
      ctx.shadowColor = 'transparent';
      ctx.beginPath();
      if (o.round) ctx.ellipse(x + w / 2, y + h / 2, w / 2, h / 2, 0, 0, Math.PI * 2); else ctx.rect(x, y, w, h);
      ctx.clip();
      if (o.type === 'pixelate') {
        const cell = Math.max(2, o.strength || 14);
        const tw = Math.max(1, Math.ceil(w / cell)), th = Math.max(1, Math.ceil(h / cell));
        const t = document.createElement('canvas');
        t.width = tw; t.height = th;
        t.getContext('2d').drawImage(source, x * k, y * k, w * k, h * k, 0, 0, tw, th);
        ctx.imageSmoothingEnabled = false;
        ctx.drawImage(t, 0, 0, tw, th, x, y, tw * cell, th * cell);
      } else {
        // O raio do filtro vale em pixels do canvas: compensa a escala atual.
        const tf = ctx.getTransform();
        ctx.filter = `blur(${Math.max(2, o.strength || 14) * Math.hypot(tf.a, tf.b)}px)`;
        ctx.drawImage(source, (x - 40) * k, (y - 40) * k, (w + 80) * k, (h + 80) * k, x - 40, y - 40, w + 80, h + 80);
        ctx.filter = 'none';
      }
      break;
    }
    case 'spotlight':
      break;
    case 'sticker': {
      const raw = rasters.get(o.src) || stickerImage(o.src, redraw);
      if (raw instanceof HTMLCanvasElement || (raw.complete && raw.naturalWidth)) {
        const im = layerLook(o, raw, redraw?.preview === true);
        ctx.save();
        if (o.flip) { ctx.translate(o.x + o.w, o.y); ctx.scale(-1, 1); ctx.drawImage(im, 0, 0, o.w, o.h); }
        else ctx.drawImage(im, o.x, o.y, o.w, o.h);
        ctx.restore();
      }
      break;
    }
    default:
      break;
  }
  ctx.restore();
}

// Holofote: escurece tudo fora das áreas marcadas (desenhado depois dos demais).
export function drawSpotlights(ctx, objects, w, h) {
  const spots = objects.filter((o) => o.type === 'spotlight' && !o.hidden);
  if (!spots.length) return;
  ctx.save();
  ctx.fillStyle = `rgba(0,0,0,${spots[0].dim ?? 0.55})`;
  ctx.beginPath();
  ctx.rect(0, 0, w, h);
  for (const o of spots) {
    if (o.round) { ctx.moveTo(o.x + o.w, o.y + o.h / 2); ctx.ellipse(o.x + o.w / 2, o.y + o.h / 2, o.w / 2, o.h / 2, 0, 0, Math.PI * 2, true); }
    else { ctx.moveTo(o.x, o.y); ctx.lineTo(o.x, o.y + o.h); ctx.lineTo(o.x + o.w, o.y + o.h); ctx.lineTo(o.x + o.w, o.y); ctx.closePath(); }
  }
  ctx.fill('evenodd');
  ctx.restore();
}

// Objeto no meio da animação: texto letra a letra, seta crescendo do início.
function revealed(o, r) {
  if (r == null || r >= 1) return o;
  if (o.type === 'text' || o.type === 'balloon') {
    const chars = [...String(o.text || '')];
    return { ...o, text: chars.slice(0, Math.ceil(chars.length * r)).join(''), fixed: true };
  }
  if (o.type === 'line' || o.type === 'arrow') return { ...o, x2: o.x1 + (o.x2 - o.x1) * Math.max(0.02, r), y2: o.y1 + (o.y2 - o.y1) * Math.max(0.02, r) };
  if (o.points) return { ...o, points: o.points.slice(0, Math.max(1, Math.ceil(o.points.length * r))) };
  return o;
}

// Desenha um objeto no tempo t (segundos) do loop de duração D.
export function drawObjectAt(ctx, o, source, redraw, k, t, D) {
  const st = animState(o, t, D);
  if (!st) return drawObject(ctx, o, source, redraw, k);
  const b = bbox(o);
  const cx = b.x + b.w / 2, cy = b.y + b.h / 2;
  const piv = (st.pivot || 0) * b.h;
  const s = st.s ?? 1;
  ctx.save();
  if (st.hue) ctx.filter = `hue-rotate(${st.hue}deg)`;
  ctx.translate(cx + (st.dx || 0) * b.w, cy + (st.dy || 0) * b.h + piv);
  ctx.rotate(st.r || 0);
  ctx.scale(s * (st.sx ?? 1), s * (st.sy ?? 1));
  ctx.translate(-cx, -cy - piv);
  let ob = { ...o, opacity: (o.opacity ?? 1) * Math.max(0, Math.min(1, st.a ?? 1)) };
  if (st.glow != null) ob.glow = o.glow || o.color || '#ffffff';
  if (st.reveal != null && st.reveal < 1) {
    const r = revealed(ob, st.reveal);
    // Formas sem "caminho" (retângulo, imagem): aparecem da esquerda para a direita.
    if (r === ob) { ctx.beginPath(); ctx.rect(b.x - b.w, b.y - b.h, b.w * (1 + st.reveal), b.h * 3); ctx.clip(); }
    ob = r;
  }
  drawObject(ctx, ob, source, redraw, k);
  ctx.restore();
}

// k = escala da fonte em relação à imagem (a prévia na tela é reduzida).
// t: tempo da animação em segundos (null = parado, como na edição).
export function drawAll(ctx, objects, source, w, h, redraw, k = 1, t = null, loop = 0) {
  if (t == null) for (const o of objects) drawObject(ctx, o, source, redraw, k);
  else {
    const D = loop || loopSeconds(objects);
    for (const o of objects) drawObjectAt(ctx, o, source, redraw, k, t, D);
  }
  drawSpotlights(ctx, objects, w, h);
}
export { hasAnim };
