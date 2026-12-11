// Objetos sobre a imagem (desenhos, textos, figurinhas). Ficam em coordenadas da
// imagem e continuam editáveis até a exportação.

let nextId = 1;
export const newId = () => `o${Date.now().toString(36)}${(nextId++).toString(36)}`;

export const BOX_TYPES = new Set(['rect', 'ellipse', 'text', 'counter', 'pixelate', 'blur', 'sticker', 'spotlight']);
export const FONTS = [
  { id: 'sans', css: 'Inter, "Noto Sans", system-ui, sans-serif' },
  { id: 'mono', css: '"JetBrainsMono Nerd Font", "JetBrains Mono", monospace' },
  { id: 'serif', css: '"Noto Serif", Georgia, serif' },
  { id: 'display', css: '"Noto Sans", Impact, "Arial Black", sans-serif' },
  { id: 'hand', css: '"Comic Neue", "Comic Sans MS", cursive' },
];

const imgCache = new Map();
export function stickerImage(src, onload) {
  let im = imgCache.get(src);
  if (!im) {
    im = new Image();
    im.decoding = 'async';
    im.onload = () => onload?.();
    im.src = src;
    imgCache.set(src, im);
  }
  return im;
}

export function bbox(o) {
  if (o.points) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const [x, y] of o.points) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
    const pad = (o.width || 4) / 2;
    return { x: x0 - pad, y: y0 - pad, w: x1 - x0 + pad * 2, h: y1 - y0 + pad * 2 };
  }
  if (o.type === 'line' || o.type === 'arrow') {
    const pad = (o.width || 4) * 1.5;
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
  if (o.hidden) return false;
  if (o.points) {
    for (let i = 1; i < o.points.length; i++) if (segDist(x, y, ...o.points[i - 1], ...o.points[i]) <= tol + (o.width || 4) / 2) return true;
    return o.points.length === 1 && Math.hypot(x - o.points[0][0], y - o.points[0][1]) <= tol + o.width;
  }
  if (o.type === 'line' || o.type === 'arrow') return segDist(x, y, o.x1, o.y1, o.x2, o.y2) <= tol + (o.width || 4);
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
  return `${o.italic ? 'italic ' : ''}${o.bold ? 800 : 500} ${o.size}px ${f.css}`;
}

export function measureText(ctx, o) {
  ctx.save();
  ctx.font = fontCSS(o);
  const lines = String(o.text || ' ').split('\n');
  const w = Math.max(...lines.map((l) => ctx.measureText(l || ' ').width));
  ctx.restore();
  const pad = o.bg ? o.size * 0.4 : 0;
  return { w: w + pad * 2, h: lines.length * o.size * 1.25 + pad * 2, lines, pad };
}

function arrowHead(ctx, x1, y1, x2, y2, size, style) {
  const a = Math.atan2(y2 - y1, x2 - x1);
  ctx.beginPath();
  ctx.moveTo(x2, y2);
  ctx.lineTo(x2 - size * Math.cos(a - 0.45), y2 - size * Math.sin(a - 0.45));
  if (style === 'open') { ctx.moveTo(x2, y2); ctx.lineTo(x2 - size * Math.cos(a + 0.45), y2 - size * Math.sin(a + 0.45)); ctx.stroke(); return; }
  ctx.lineTo(x2 - size * 0.7 * Math.cos(a), y2 - size * 0.7 * Math.sin(a));
  ctx.lineTo(x2 - size * Math.cos(a + 0.45), y2 - size * Math.sin(a + 0.45));
  ctx.closePath();
  ctx.fill();
}

// source: canvas da imagem já ajustada (para desfoque e pixelização).
export function drawObject(ctx, o, source, redraw, k = 1) {
  if (o.hidden) return;
  ctx.save();
  ctx.globalAlpha = o.opacity ?? 1;
  if (o.shadow) { ctx.shadowColor = 'rgba(0,0,0,.45)'; ctx.shadowBlur = Math.max(4, (o.width || 6) * 2); ctx.shadowOffsetY = Math.max(2, (o.width || 6) * 0.6); }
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
    case 'line':
    case 'arrow': {
      const head = Math.max(10, o.width * 3.6);
      let { x1, y1, x2, y2 } = o;
      const a = Math.atan2(y2 - y1, x2 - x1);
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
      roundRect(ctx, o.x, o.y, o.w, o.h, o.radius || 0);
      if (o.fill) { ctx.fillStyle = o.fill; ctx.fill(); }
      if (o.width > 0) ctx.stroke();
      break;
    case 'ellipse':
      ctx.beginPath();
      ctx.ellipse(o.x + o.w / 2, o.y + o.h / 2, Math.abs(o.w / 2), Math.abs(o.h / 2), 0, 0, Math.PI * 2);
      if (o.fill) { ctx.fillStyle = o.fill; ctx.fill(); }
      if (o.width > 0) ctx.stroke();
      break;
    case 'text': {
      const m = measureText(ctx, o);
      o.w = m.w; o.h = m.h;
      if (o.bg) { ctx.shadowColor = 'transparent'; ctx.fillStyle = o.bg; roundRect(ctx, o.x, o.y, m.w, m.h, o.size * 0.25); ctx.fill(); if (o.shadow) { ctx.shadowColor = 'rgba(0,0,0,.45)'; } }
      ctx.font = fontCSS(o);
      ctx.textBaseline = 'top';
      ctx.textAlign = o.align || 'left';
      const tx = o.align === 'center' ? o.x + m.w / 2 : o.align === 'right' ? o.x + m.w - m.pad : o.x + m.pad;
      m.lines.forEach((line, i) => {
        const ty = o.y + m.pad + i * o.size * 1.25 + o.size * 0.1;
        if (o.outline) { ctx.lineWidth = Math.max(2, o.size / 8); ctx.strokeStyle = o.outline; ctx.strokeText(line, tx, ty); }
        ctx.fillStyle = o.color;
        ctx.fillText(line, tx, ty);
      });
      break;
    }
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
      const im = stickerImage(o.src, redraw);
      if (im.complete && im.naturalWidth) {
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

// k = escala da fonte em relação à imagem (a prévia na tela é reduzida).
export function drawAll(ctx, objects, source, w, h, redraw, k = 1) {
  for (const o of objects) drawObject(ctx, o, source, redraw, k);
  drawSpotlights(ctx, objects, w, h);
}
