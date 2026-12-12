// Palco: desenha a imagem, os objetos e as sobreposições, e trata o ponteiro
// conforme a ferramenta ativa.
import { app, emit } from './state.js';
import { drawAll, hitTest, bbox, translate, resizeTo, newId, BOX_TYPES, measureText, fontCSS } from './objects.js';
import { unionMask, subtractMask } from './removal.js';
import { magicWandPro } from './detect-local.js';
import { stampMask, stampSpacing, normBrush } from './brush.js';
import { makeCanvas, ctx2d, canvasData } from './doc.js';
import { t } from './i18n.js';
import { $ } from './ui.js';
import { target, toTarget, maskToDoc, activeLayer } from './target.js';

let canvas, wrap, ctx;
export const view = { zoom: 1, ox: 0, oy: 0, fitted: true };
let raf = 0;
let pointer = { x: 0, y: 0, inside: false };
let drag = null;
let spaceDown = false;
// Ctrl de verdade pressionado: a pinça do touchpad manda ctrlKey sem a tecla.
let ctrlHeld = false;
const IS_MAC = /Mac|iPhone|iPad/i.test(navigator.userAgentData?.platform || navigator.platform || navigator.userAgent);
let checker = null;
let maskCanvas = null;
let maskDirty = true;
let textEditor = null;

export function initStage() {
  canvas = $('#stage');
  wrap = $('#stage-wrap');
  ctx = canvas.getContext('2d');
  new ResizeObserver(() => { resize(); if (view.fitted) fit(); else requestRender(); }).observe(wrap);
  canvas.addEventListener('pointerdown', touchDown);
  canvas.addEventListener('pointermove', touchMove);
  canvas.addEventListener('pointerup', touchUp);
  canvas.addEventListener('pointercancel', touchUp);
  canvas.addEventListener('pointerleave', () => { pointer.inside = false; requestRender(); });
  canvas.addEventListener('pointerenter', () => { pointer.inside = true; });
  canvas.addEventListener('wheel', onWheel, { passive: false });
  canvas.addEventListener('dblclick', onDblClick);
  canvas.addEventListener('contextmenu', onContext);
  window.addEventListener('keydown', (e) => { if (e.key === 'Control') ctrlHeld = true; if (e.code === 'Space' && !isTyping()) { spaceDown = true; canvas.style.cursor = 'grab'; } });
  window.addEventListener('keyup', (e) => { if (e.key === 'Control') ctrlHeld = false; if (e.code === 'Space') { spaceDown = false; updateCursor(); } });
  window.addEventListener('blur', () => { ctrlHeld = false; });
  resize();
}

// Menu do "botão direito". No toque ele vem do toque longo (touch.js): o que o
// dedo começou sem mexer (mover um objeto, um traço de um ponto) é desfeito.
function onContext(e) {
  e.preventDefault();
  if (isMaskTool() && app.maskTool === 'sam') return;
  if (e.__touch && drag) {
    const d = app.doc;
    if (drag.type === 'move' && !drag.moved) { d?.history.pop(); drag = null; }
    else if (drag.type === 'create' && d) {
      const b = bbox(drag.o);
      if (Math.max(b.w, b.h) * view.zoom < 14) { d.objects = d.objects.filter((o) => o !== drag.o); d.history.pop(); app.selected = null; drag = null; d.touch(); }
      else return;
    } else if (drag.type === 'pan') drag = null;
    else return;
    updateCursor(); requestRender();
  }
  emit('stage-context', e);
}

const isTyping = () => { const a = document.activeElement; return a && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA' || a.isContentEditable) && a.type !== 'range'; };

function resize() {
  const r = wrap.getBoundingClientRect();
  const dpr = window.devicePixelRatio || 1;
  canvas.width = Math.max(1, Math.round(r.width * dpr));
  canvas.height = Math.max(1, Math.round(r.height * dpr));
  canvas.style.width = `${r.width}px`;
  canvas.style.height = `${r.height}px`;
}

export function stageSize() { const r = wrap.getBoundingClientRect(); return { w: r.width, h: r.height }; }

export function fit() {
  const d = app.doc;
  if (!d) return;
  const { w, h } = stageSize();
  const pad = app.mode === 'viewer' ? 24 : 48;
  const W = app.crop ? d.width : d.width, H = d.height;
  const z = Math.min((w - pad * 2) / W, (h - pad * 2) / H, app.mode === 'viewer' ? 1 : 4);
  view.zoom = Math.max(0.01, z);
  view.ox = (w - W * view.zoom) / 2;
  view.oy = (h - H * view.zoom) / 2;
  view.fitted = true;
  requestRender();
  emit('zoom', view.zoom);
}

export function zoomTo(z, cx, cy) {
  const { w, h } = stageSize();
  cx ??= w / 2; cy ??= h / 2;
  z = Math.max(0.02, Math.min(32, z));
  const ix = (cx - view.ox) / view.zoom, iy = (cy - view.oy) / view.zoom;
  view.zoom = z;
  view.ox = cx - ix * z;
  view.oy = cy - iy * z;
  view.fitted = false;
  requestRender();
  emit('zoom', view.zoom);
}
export const zoomBy = (f, cx, cy) => zoomTo(view.zoom * f, cx, cy);
// Move a vista (rolagem); a imagem nunca sai toda da tela.
export function panBy(dx, dy) {
  const d = app.doc;
  if (!d) return;
  const { w, h } = stageSize();
  const iw = d.width * view.zoom, ih = d.height * view.zoom, m = 64;
  view.ox = Math.min(w - m, Math.max(m - iw, view.ox + dx));
  view.oy = Math.min(h - m, Math.max(m - ih, view.oy + dy));
  view.fitted = false;
  requestRender();
  emit('zoom', view.zoom);
}
export const zoom100 = () => zoomTo(1);

export const toImage = (x, y) => [(x - view.ox) / view.zoom, (y - view.oy) / view.zoom];
export const toScreen = (x, y) => [x * view.zoom + view.ox, y * view.zoom + view.oy];

export function requestRender() {
  if (raf) return;
  raf = requestAnimationFrame(() => { raf = 0; render(); });
}

// Desenhos da tela são prévia: camadas com ajustes são calculadas reduzidas.
requestRender.preview = true;

export function maskChanged() { maskDirty = true; maskRect = null; requestRender(); }

function checkerPattern() {
  if (checker && checker.key === getComputedStyle(document.body).getPropertyValue('--checker-a')) return checker.pat;
  const s = getComputedStyle(document.body);
  const a = s.getPropertyValue('--checker-a').trim() || '#ccc', b = s.getPropertyValue('--checker-b').trim() || '#fff';
  const c = makeCanvas(16, 16);
  const x = c.getContext('2d');
  x.fillStyle = b; x.fillRect(0, 0, 16, 16);
  x.fillStyle = a; x.fillRect(0, 0, 8, 8); x.fillRect(8, 8, 8, 8);
  checker = { key: a, pat: ctx.createPattern(c, 'repeat') };
  return checker.pat;
}

const css = (name) => getComputedStyle(document.body).getPropertyValue(name).trim();

// A sobreposição da máscara é refeita só no retângulo pintado desde o último
// quadro (pincel), não na foto inteira: em fotos grandes o traço não engasga.
let maskRect = null, maskTint = '';
export function maskStamp(x, y, r) {
  const b = { x0: Math.floor(x - r - 2), y0: Math.floor(y - r - 2), x1: Math.ceil(x + r + 2), y1: Math.ceil(y + r + 2) };
  if (!maskDirty || maskRect) maskRect = maskRect ? { x0: Math.min(maskRect.x0, b.x0), y0: Math.min(maskRect.y0, b.y0), x1: Math.max(maskRect.x1, b.x1), y1: Math.max(maskRect.y1, b.y1) } : b;
  maskDirty = true;
}
function updateMaskCanvas() {
  const m = app.mask;
  if (!m) { maskCanvas = null; maskRect = null; return; }
  // Vermelho para remover, verde para manter: visível sobre qualquer foto.
  const tint = app.maskKeep ? '#19d68c' : '#ff2e63';
  const full = !maskCanvas || maskCanvas.width !== m.w || maskCanvas.height !== m.h || !maskRect || tint !== maskTint;
  if (!maskCanvas || maskCanvas.width !== m.w || maskCanvas.height !== m.h) maskCanvas = makeCanvas(m.w, m.h);
  maskTint = tint;
  const x0 = full ? 0 : Math.max(0, maskRect.x0), y0 = full ? 0 : Math.max(0, maskRect.y0);
  const x1 = full ? m.w : Math.min(m.w, maskRect.x1), y1 = full ? m.h : Math.min(m.h, maskRect.y1);
  maskRect = null;
  maskDirty = false;
  if (x1 <= x0 || y1 <= y0) return;
  const w = x1 - x0, hh = y1 - y0;
  const id = new ImageData(w, hh);
  const [r, g, b] = hexToRgb(tint);
  const d = id.data, M = m.data;
  for (let yy = 0; yy < hh; yy++) {
    let p = (y0 + yy) * m.w + x0, i = yy * w * 4;
    for (let xx = 0; xx < w; xx++, p++, i += 4) {
      const v = M[p];
      if (!v) continue;
      // Borda da seleção em branco: dá para ver o contorno mesmo em áreas da mesma cor.
      const gx = x0 + xx, gy = y0 + yy;
      const edge = v > 127 && (gx === 0 || gy === 0 || gx === m.w - 1 || gy === m.h - 1 || M[p - 1] < 128 || M[p + 1] < 128 || M[p - m.w] < 128 || M[p + m.w] < 128);
      if (edge) { d[i] = 255; d[i + 1] = 255; d[i + 2] = 255; d[i + 3] = 235; continue; }
      d[i] = r; d[i + 1] = g; d[i + 2] = b; d[i + 3] = v * 0.55;
    }
  }
  ctx2d(maskCanvas).putImageData(id, x0, y0);
}

function hexToRgb(hex) {
  const n = parseInt(hex.replace('#', '').slice(0, 6), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function render() {
  const dpr = window.devicePixelRatio || 1;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  const d = app.doc;
  if (!d) return;
  const W = d.width, H = d.height;
  let pv = d.anim && app.animPlaying && !app.crop ? d.previewFrame(d.frameIndex(app.animTime)) : d.preview(app.sliding ? 1100 : 0);
  // Colagem: prévia rápida enquanto a página final é redesenhada.
  if (d._stale && app.collagePreview) pv = app.collagePreview;
  // Revelação: antes, dividido ou lado a lado.
  const ba = app.mode === 'edit' && app.settings.editorMode === 'develop' ? app.beforeAfter : null;
  if (ba === 'side' && !app.crop) { renderSide(dpr, pv, d._proxy || d.base); return; }
  // Comparar: mostra o original (sem ajustes) enquanto o botão está pressionado.
  if (app.compare || ba === 'before') pv = d._proxy || d.base;
  // Remover por cor: prévia ao vivo da transparência.
  else if (app.colorKey && app.ckPreview) pv = app.ckPreview;
  const k = pv.width / W;

  if (app.crop) { renderCrop(dpr, pv); return; }

  // Fundo xadrez (transparência), em escala de tela.
  ctx.save();
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.beginPath();
  ctx.rect(view.ox, view.oy, W * view.zoom, H * view.zoom);
  ctx.clip();
  ctx.fillStyle = checkerPattern();
  ctx.fillRect(view.ox, view.oy, W * view.zoom, H * view.zoom);
  ctx.restore();

  ctx.setTransform(dpr * view.zoom, 0, 0, dpr * view.zoom, dpr * view.ox, dpr * view.oy);
  ctx.imageSmoothingEnabled = view.zoom < 2.5;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(pv, 0, 0, W, H);
  ctx.imageSmoothingEnabled = true;
  if (ba === 'split') {
    ctx.save(); ctx.beginPath(); ctx.rect(0, 0, W / 2, H); ctx.clip();
    ctx.drawImage(d._proxy || d.base, 0, 0, W, H);
    ctx.restore();
  }
  if (app.mode === 'edit' || app.showObjectsInViewer !== false) drawAll(ctx, d.objects, pv, W, H, requestRender, k, app.animPlaying ? app.animTime : null, app.animPlaying ? d.loopSeconds() : 0);
  app.hooks.devImageOverlay?.(ctx, pv, W, H);

  if (app.mask && app.mode === 'edit') {
    if (maskDirty) updateMaskCanvas();
    if (maskCanvas) { ctx.imageSmoothingEnabled = false; ctx.drawImage(maskCanvas, 0, 0, W, H); ctx.imageSmoothingEnabled = true; }
  }

  // A partir daqui, em pixels de tela.
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  if (app.mode === 'edit') {
    drawDetections();
    app.hooks.collageOverlay?.(ctx);
    app.hooks.devScreenOverlay?.(ctx, pointer);
    if (ba === 'split') splitLabels(W, H);
    if (ba === 'before') baLabel(t('ba_before'), view.ox + 12, view.oy + 12);
    drawSelection();
    if (drag?.type === 'box-select') {
      const [x0, y0] = toScreen(drag.x0, drag.y0), [x1, y1] = toScreen(drag.x1, drag.y1);
      ctx.strokeStyle = css('--accent'); ctx.lineWidth = 1.5; ctx.setLineDash([6, 4]);
      ctx.strokeRect(Math.min(x0, x1), Math.min(y0, y1), Math.abs(x1 - x0), Math.abs(y1 - y0));
      ctx.setLineDash([]);
    }
    if (app.samPoints?.length && isMaskTool()) {
      for (const [x, y, l] of app.samPoints) {
        const [sx, sy] = toScreen(x, y);
        ctx.beginPath(); ctx.arc(sx, sy, 6, 0, Math.PI * 2);
        ctx.fillStyle = l ? css('--green') || '#22c55e' : css('--red') || '#ef4444'; ctx.fill();
        ctx.lineWidth = 2; ctx.strokeStyle = '#fff'; ctx.stroke();
      }
    }
    if (pointer.inside && app.colorKey) drawLoupe();
    if (pointer.inside && brushTool()) drawBrushCursor(pointer.x, pointer.y, (app.brush.size / 2) * view.zoom, normBrush(app.brush));
    else if (pointer.inside && app.mode === 'edit' && app.panel === 'draw' && app.tool === 'pen' && !drag && (app.draw.width || 0) >= 6) drawBrushCursor(pointer.x, pointer.y, app.draw.width / 2, { tip: 'round', hardness: 1 });
  }
  emit('rendered');
}

// Contorno da ponta sob o cursor (duas linhas, clara e escura, para aparecer
// em qualquer foto), com uma cruz quando o pincel é muito pequeno.
function drawBrushCursor(x, y, r, b) {
  r = Math.max(2, r);
  const path = (rr) => {
    ctx.beginPath();
    if (b.tip === 'square') ctx.rect(x - rr, y - rr, rr * 2, rr * 2);
    else if (b.tip === 'flat') ctx.ellipse(x, y, rr, Math.max(1, rr * 0.28), (b.angle * Math.PI) / 180, 0, Math.PI * 2);
    else ctx.arc(x, y, rr, 0, Math.PI * 2);
  };
  ctx.save();
  ctx.lineWidth = 1.5;
  path(r); ctx.strokeStyle = 'rgba(0,0,0,.6)'; ctx.stroke();
  path(Math.max(1, r - 1.2)); ctx.strokeStyle = 'rgba(255,255,255,.92)'; ctx.stroke();
  if (b.tip !== 'square' && b.tip !== 'flat' && b.hardness < 0.95 && r > 10) { ctx.setLineDash([3, 3]); path(r * Math.max(0.15, b.hardness)); ctx.strokeStyle = 'rgba(255,255,255,.55)'; ctx.stroke(); ctx.setLineDash([]); }
  if (r < 6) { ctx.beginPath(); ctx.moveTo(x - 8, y); ctx.lineTo(x + 8, y); ctx.moveTo(x, y - 8); ctx.lineTo(x, y + 8); ctx.strokeStyle = 'rgba(255,255,255,.9)'; ctx.stroke(); }
  ctx.restore();
}

// Antes e depois lado a lado (só para ver; a edição continua no modo normal).
function renderSide(dpr, after, before) {
  const d = app.doc;
  const { w, h } = stageSize();
  const W = d.width, H = d.height;
  const gap = 16, half = (w - gap * 3) / 2;
  const z = Math.min(half / W, (h - 64) / H);
  const dw = W * z, dh = H * z, y = (h - dh) / 2;
  const xs = [gap + (half - dw) / 2, gap * 2 + half + (half - dw) / 2];
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  [before, after].forEach((img, i) => {
    ctx.save();
    ctx.beginPath(); ctx.rect(xs[i], y, dw, dh); ctx.clip();
    ctx.fillStyle = checkerPattern(); ctx.fillRect(xs[i], y, dw, dh);
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, xs[i], y, dw, dh);
    if (i === 1 && d.objects.length) { ctx.translate(xs[i], y); ctx.scale(z, z); drawAll(ctx, d.objects, after, W, H, requestRender, after.width / W); }
    ctx.restore();
    baLabel(i ? t('ba_after') : t('ba_before'), xs[i] + 10, y + 10);
  });
}
function baLabel(text, x, y) {
  ctx.save();
  ctx.font = '600 12px Inter, system-ui, sans-serif';
  const tw = ctx.measureText(text).width + 16;
  ctx.fillStyle = 'rgba(0,0,0,.62)';
  ctx.beginPath(); ctx.roundRect ? ctx.roundRect(x, y, tw, 22, 6) : ctx.rect(x, y, tw, 22); ctx.fill();
  ctx.fillStyle = '#fff'; ctx.textBaseline = 'middle';
  ctx.fillText(text, x + 8, y + 11.5);
  ctx.restore();
}
function splitLabels(W, H) {
  const [x0, y0] = toScreen(0, 0), [xm] = toScreen(W / 2, 0), [, y1] = toScreen(0, H);
  ctx.save();
  ctx.strokeStyle = 'rgba(255,255,255,.9)'; ctx.lineWidth = 1.5;
  ctx.beginPath(); ctx.moveTo(xm, y0); ctx.lineTo(xm, y1); ctx.stroke();
  ctx.restore();
  baLabel(t('ba_before'), x0 + 10, y0 + 10);
  baLabel(t('ba_after'), xm + 10, y0 + 10);
}

// Lupa do conta-gotas: pixels ampliados sob o ponteiro e a cor exata.
let hoverRGB = null;
function sampleBase(ix, iy, r = 1) {
  // Do alvo (camada ativa ou foto), na imagem original mesmo durante a prévia.
  const src = app.hooks.sampleSource?.() || target().base;
  [ix, iy] = toTarget(ix, iy);
  const W = src.width, H = src.height;
  const x = Math.max(0, Math.min(W - 1, Math.round(ix))), y = Math.max(0, Math.min(H - 1, Math.round(iy)));
  const x0 = Math.max(0, x - r), y0 = Math.max(0, y - r), x1 = Math.min(W - 1, x + r), y1 = Math.min(H - 1, y + r);
  const px = ctx2d(src).getImageData(x0, y0, x1 - x0 + 1, y1 - y0 + 1).data;
  const acc = [0, 0, 0];
  let n = 0;
  for (let i = 0; i < px.length; i += 4) { if (px[i + 3] < 8) continue; acc[0] += px[i]; acc[1] += px[i + 1]; acc[2] += px[i + 2]; n++; }
  return n ? acc.map((v) => v / n) : [px[0], px[1], px[2]];
}
function drawLoupe() {
  const d = app.doc;
  const [ix, iy] = toImage(pointer.x, pointer.y);
  if (ix < 0 || iy < 0 || ix >= d.width || iy >= d.height) return;
  const R = 60, cells = 13;
  const { w, h } = stageSize();
  let lx = pointer.x + 84, ly = pointer.y - 84;
  if (lx + R > w - 8) lx = pointer.x - 84;
  if (ly - R < 8) ly = pointer.y + 84;
  const half = Math.floor(cells / 2);
  ctx.save();
  ctx.beginPath(); ctx.arc(lx, ly, R, 0, Math.PI * 2); ctx.clip();
  ctx.fillStyle = checkerPattern(); ctx.fillRect(lx - R, ly - R, R * 2, R * 2);
  ctx.imageSmoothingEnabled = false;
  const cx = Math.floor(ix), cy = Math.floor(iy);
  const cell = (R * 2) / cells;
  ctx.drawImage(d.base, cx - half, cy - half, cells, cells, lx - R, ly - R, R * 2, R * 2);
  ctx.strokeStyle = 'rgba(255,255,255,.9)'; ctx.lineWidth = 1.5;
  ctx.strokeRect(lx - cell / 2, ly - cell / 2, cell, cell);
  ctx.strokeStyle = 'rgba(0,0,0,.6)'; ctx.lineWidth = 1;
  ctx.strokeRect(lx - cell / 2 - 1.5, ly - cell / 2 - 1.5, cell + 3, cell + 3);
  ctx.restore();
  const rgb = hoverRGB || [0, 0, 0];
  const hx = `#${rgb.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')}`.toUpperCase();
  ctx.beginPath(); ctx.arc(lx, ly, R, 0, Math.PI * 2);
  ctx.lineWidth = 6; ctx.strokeStyle = hx; ctx.stroke();
  ctx.lineWidth = 1.5; ctx.strokeStyle = 'rgba(255,255,255,.85)'; ctx.stroke();
  ctx.font = '600 12px "JetBrains Mono", monospace';
  const tw = ctx.measureText(hx).width + 16;
  ctx.fillStyle = 'rgba(0,0,0,.72)';
  ctx.fillRect(lx - tw / 2, ly + R + 8, tw, 20);
  ctx.fillStyle = '#fff'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText(hx, lx, ly + R + 18);
  ctx.textAlign = 'start'; ctx.textBaseline = 'alphabetic';
}

// Pintura de um elemento mapeado (cache por estado marcado/desmarcado).
const HUES = [210, 140, 35, 280, 0, 180, 60, 320, 100, 250, 20, 160, 300, 80];
function tintOf(det) {
  const key = det.on ? 'on' : 'off';
  det._tint ||= {};
  if (det._tint[key]) return det._tint[key];
  const { data, w, h } = det.lmask;
  const c = makeCanvas(w, h), x = ctx2d(c), id = x.createImageData(w, h);
  const hue = HUES[(det.id - 1) % HUES.length];
  const [r, g, b] = det.on ? [239, 68, 68] : hsl(hue, 0.85, 0.55);
  for (let p = 0; p < w * h; p++) {
    if (data[p] < 128) continue;
    const px = p % w, py = (p / w) | 0;
    const edge = px === 0 || py === 0 || px === w - 1 || py === h - 1 || data[p - 1] < 128 || data[p + 1] < 128 || data[p - w] < 128 || data[p + w] < 128;
    id.data[p * 4] = r; id.data[p * 4 + 1] = g; id.data[p * 4 + 2] = b;
    id.data[p * 4 + 3] = edge ? 235 : det.on ? 120 : 70;
  }
  x.putImageData(id, 0, 0);
  return (det._tint[key] = c);
}
function hsl(hh, s2, l) {
  const k = (n) => (n + hh / 30) % 12, a = s2 * Math.min(l, 1 - l);
  const f = (n) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  return [f(0) * 255, f(8) * 255, f(4) * 255].map(Math.round);
}

function drawDetections() {
  if (!app.detections?.length) return;
  const acc = css('--accent');
  ctx.font = '600 12px Inter, system-ui, sans-serif';
  const T = target();
  const local = !T.isLayer;
  app.detections.forEach((det, i) => {
    const b = det.px;
    const [x, y] = toScreen(b.x, b.y);
    const w = b.w * view.zoom, hh = b.h * view.zoom;
    if (det.lmask && local) {
      // Mapeamento: o formato do elemento pintado por cima, com contorno.
      const [ox, oy] = toScreen(0, 0);
      ctx.save();
      ctx.imageSmoothingEnabled = true;
      ctx.drawImage(tintOf(det), ox, oy, app.doc.width * view.zoom, app.doc.height * view.zoom);
      ctx.restore();
      const label = `${i + 1}. ${det.label}`;
      ctx.font = '600 12px Inter, system-ui, sans-serif';
      const tw = ctx.measureText(label).width + 12;
      ctx.fillStyle = det.on ? css('--red') || '#ef4444' : 'rgba(0,0,0,.6)';
      ctx.fillRect(x, Math.max(0, y - 20), tw, 20);
      ctx.fillStyle = '#fff';
      ctx.fillText(label, x + 6, Math.max(0, y - 20) + 14);
      return;
    }
    ctx.lineWidth = det.on ? 2.5 : 1.5;
    ctx.strokeStyle = det.on ? css('--red') || '#ef4444' : acc;
    ctx.setLineDash(det.on ? [] : [5, 4]);
    ctx.strokeRect(x, y, w, hh);
    ctx.setLineDash([]);
    const label = `${i + 1}. ${det.label}`;
    const tw = ctx.measureText(label).width + 12;
    ctx.fillStyle = det.on ? css('--red') || '#ef4444' : acc;
    ctx.fillRect(x, Math.max(0, y - 20), tw, 20);
    ctx.fillStyle = det.on ? '#fff' : css('--accent-fg');
    ctx.fillText(label, x + 6, Math.max(0, y - 20) + 14);
  });
}

// Varinha: aplica (ou refaz, com as opções atuais) o último clique.
export function wandApply(quiet = false) {
  const L = app.wandLast;
  if (!L || !app.mask) return;
  const m = maskToDoc(magicWandPro(L.img, L.tx, L.ty, { tolerance: app.wandTolerance ?? 32, contiguous: app.wandContiguous !== false, sample: app.wandSample ?? 1, softness: app.wandSoftness ?? 35, edgeStop: app.wandEdges !== false }));
  app.mask.data = L.sub ? subtractMask(L.before, m) : unionMask(L.before, m);
  maskChanged();
  if (!quiet) emit('mask-updated');
}

// Caixa detectada sob o ponteiro: a etiqueta sempre vale; o interior, se inside.
function lmaskAt(det, ix, iy) {
  const [tx, ty] = toTarget(ix, iy), T = target(), m = det.lmask;
  const x = Math.floor((tx / T.width) * m.w), y = Math.floor((ty / T.height) * m.h);
  return x >= 0 && y >= 0 && x < m.w && y < m.h && m.data[y * m.w + x] > 127;
}
function detectionAt(sx, sy, ix, iy, inside) {
  let best = null;
  ctx.font = '600 12px Inter, system-ui, sans-serif';
  app.detections.forEach((det, i) => {
    const b = det.px;
    const [x, y] = toScreen(b.x, b.y);
    const tw = ctx.measureText(`${i + 1}. ${det.label}`).width + 12;
    const onTag = sx >= x && sx <= x + tw && sy >= Math.max(0, y - 20) && sy <= Math.max(0, y - 20) + 20;
    let onBox = inside && ix >= b.x && ix <= b.x + b.w && iy >= b.y && iy <= b.y + b.h;
    // Elemento mapeado localmente: vale o formato dele, não a caixa.
    if (onBox && det.lmask) onBox = lmaskAt(det, ix, iy);
    const size = det.lmask ? det.area : (b.w * b.h) / ((app.doc.width * app.doc.height) || 1);
    if ((onTag || onBox) && (!best || size < best.size || onTag)) best = { det, size };
  });
  return best?.det || null;
}

// ---------- seleção de objetos ----------
function selectedObj() { return app.doc?.objects.find((o) => o.id === app.selected) || null; }

function screenBox(o) {
  const b = bbox(o);
  const [x, y] = toScreen(b.x, b.y);
  return { x, y, w: b.w * view.zoom, h: b.h * view.zoom };
}

function handlesFor(o) {
  const s = screenBox(o);
  const pts = {
    nw: [s.x, s.y], ne: [s.x + s.w, s.y], sw: [s.x, s.y + s.h], se: [s.x + s.w, s.y + s.h],
    n: [s.x + s.w / 2, s.y], s: [s.x + s.w / 2, s.y + s.h], w: [s.x, s.y + s.h / 2], e: [s.x + s.w, s.y + s.h / 2],
  };
  if (o.type === 'line' || o.type === 'arrow') return { p1: toScreen(o.x1, o.y1), p2: toScreen(o.x2, o.y2) };
  if (o.type === 'counter' || o.type === 'text') { delete pts.n; delete pts.s; delete pts.w; delete pts.e; }
  if (BOX_TYPES.has(o.type) && o.type !== 'counter' && !['pixelate', 'blur', 'spotlight'].includes(o.type)) pts.rot = [s.x + s.w / 2, s.y - 26];
  // Pontos girados com o objeto.
  if (o.rot) {
    const cx = s.x + s.w / 2, cy = s.y + s.h / 2, c = Math.cos(o.rot), si = Math.sin(o.rot);
    for (const k of Object.keys(pts)) { const [px, py] = pts[k]; pts[k] = [cx + (px - cx) * c - (py - cy) * si, cy + (px - cx) * si + (py - cy) * c]; }
  }
  // Ponta do balão: em coordenadas da imagem, não gira com a caixa.
  if (o.type === 'balloon' && o.tail && o.kind !== 'caption') pts.tail = toScreen(o.tail.x, o.tail.y);
  return pts;
}

// Camada ativa sem estar selecionada: contorno tracejado e etiqueta com o nome.
function drawActiveLayer() {
  const o = activeLayer();
  if (!o || o.hidden || o.id === app.selected) return;
  const s = screenBox(o);
  const acc = css('--accent');
  ctx.save();
  if (o.rot) { const cx = s.x + s.w / 2, cy = s.y + s.h / 2; ctx.translate(cx, cy); ctx.rotate(o.rot); ctx.translate(-cx, -cy); }
  ctx.setLineDash([7, 5]); ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(0,0,0,.45)'; ctx.strokeRect(s.x - 2, s.y - 2, s.w + 4, s.h + 4);
  ctx.lineWidth = 1.5; ctx.strokeStyle = acc; ctx.strokeRect(s.x - 2, s.y - 2, s.w + 4, s.h + 4);
  ctx.restore();
  const label = `${t('layer_active')} · ${o.name || o.label || t('layer_image')}`.slice(0, 48);
  ctx.save();
  ctx.font = '600 11px Inter, system-ui, sans-serif';
  const tw = ctx.measureText(label).width + 14;
  const lx = Math.max(4, s.x - 2), ly = Math.max(4, s.y - 24);
  ctx.fillStyle = acc; ctx.beginPath(); if (ctx.roundRect) ctx.roundRect(lx, ly, tw, 19, 5); else ctx.rect(lx, ly, tw, 19); ctx.fill();
  ctx.fillStyle = css('--accent-fg') || '#06121f'; ctx.textBaseline = 'middle'; ctx.fillText(label, lx + 7, ly + 10);
  ctx.restore();
}

function drawSelection() {
  drawActiveLayer();
  const o = selectedObj();
  if (!o) return;
  const acc = css('--accent');
  const s = screenBox(o);
  ctx.save();
  if (o.rot && o.type !== 'line' && o.type !== 'arrow') { const cx = s.x + s.w / 2, cy = s.y + s.h / 2; ctx.translate(cx, cy); ctx.rotate(o.rot); ctx.translate(-cx, -cy); }
  ctx.strokeStyle = acc; ctx.lineWidth = 1.5; ctx.setLineDash([5, 4]);
  if (o.type !== 'line' && o.type !== 'arrow') ctx.strokeRect(s.x - 4, s.y - 4, s.w + 8, s.h + 8);
  ctx.restore();
  ctx.setLineDash([]);
  const hs = handlesFor(o);
  for (const [k, [x, y]] of Object.entries(hs)) {
    ctx.beginPath();
    if (k === 'rot') {
      const [sx, sy] = hs.n || [x, y + 26];
      ctx.moveTo(sx, sy); ctx.lineTo(x, y); ctx.strokeStyle = acc; ctx.lineWidth = 1.5; ctx.stroke();
      ctx.beginPath(); ctx.arc(x, y, 6.5, 0, Math.PI * 2);
    } else if (k === 'tail') {
      ctx.arc(x, y, 7, 0, Math.PI * 2);
      ctx.fillStyle = acc; ctx.fill(); ctx.strokeStyle = '#fff'; ctx.lineWidth = 2; ctx.stroke();
      continue;
    } else ctx.rect(x - 5, y - 5, 10, 10);
    ctx.fillStyle = '#fff'; ctx.fill(); ctx.strokeStyle = acc; ctx.lineWidth = 2; ctx.stroke();
  }
}

// No dedo, as alças aceitam um toque mais largo.
let coarseTol = 0;
function hitHandle(o, x, y) {
  const hs = handlesFor(o);
  const tol = 8 + coarseTol;
  let best = null, bd = Infinity;
  for (const [k, [hx, hy]] of Object.entries(hs)) {
    const dd = Math.max(Math.abs(x - hx), Math.abs(y - hy));
    if (dd <= tol && dd < bd) { best = k; bd = dd; }
  }
  return best;
}
// Ferramentas de forma: tocar numa forma que já existe seleciona e move em vez
// de criar outra (Shift força uma forma nova por cima).
export const SHAPE_TOOLS = ['line', 'arrow', 'rect', 'ellipse', 'counter', 'pixelate', 'blur', 'spotlight'];

// ---------- corte e endireitamento ----------
const DEG = Math.PI / 180;

export function cropInside(r, angle, W, H) {
  const a = -angle * DEG, c = Math.cos(a), s = Math.sin(a), cx = W / 2, cy = H / 2;
  const eps = 0.75;
  for (const [px, py] of [[r.x, r.y], [r.x + r.w, r.y], [r.x, r.y + r.h], [r.x + r.w, r.y + r.h]]) {
    const x = cx + (px - cx) * c - (py - cy) * s, y = cy + (px - cx) * s + (py - cy) * c;
    if (x < -eps || y < -eps || x > W + eps || y > H + eps) return false;
  }
  return r.w >= 1 && r.h >= 1;
}

// Encolhe o retângulo em torno do centro até caber na imagem girada.
export function shrinkToFit(r, angle, W, H) {
  if (cropInside(r, angle, W, H)) return r;
  const cx = r.x + r.w / 2, cy = r.y + r.h / 2;
  let lo = 0, hi = 1;
  for (let i = 0; i < 30; i++) {
    const m = (lo + hi) / 2;
    const t2 = { x: cx - (r.w * m) / 2, y: cy - (r.h * m) / 2, w: r.w * m, h: r.h * m };
    if (cropInside(t2, angle, W, H)) lo = m; else hi = m;
  }
  let out = { x: cx - (r.w * lo) / 2, y: cy - (r.h * lo) / 2, w: r.w * lo, h: r.h * lo };
  // Centro fora da imagem: recentraliza.
  if (out.w < 4) { const s = Math.min(W, H) / 2; out = shrinkToFit({ x: W / 2 - s / 2, y: H / 2 - s / 2, w: s, h: s }, angle, W, H); }
  return out;
}

function renderCrop(dpr, pv) {
  const d = app.doc, W = d.width, H = d.height, cr = app.crop;
  ctx.setTransform(dpr * view.zoom, 0, 0, dpr * view.zoom, dpr * view.ox, dpr * view.oy);
  ctx.save();
  ctx.translate(W / 2, H / 2);
  ctx.rotate(cr.angle * DEG);
  if (cr.flipH || cr.flipV) ctx.scale(cr.flipH ? -1 : 1, cr.flipV ? -1 : 1);
  ctx.translate(-W / 2, -H / 2);
  ctx.drawImage(pv, 0, 0, W, H);
  drawAll(ctx, d.objects, pv, W, H, requestRender, pv.width / W);
  ctx.restore();

  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const r = cr.rect;
  const [x, y] = toScreen(r.x, r.y);
  const w = r.w * view.zoom, h = r.h * view.zoom;
  // Escurece fora do recorte.
  ctx.fillStyle = 'rgba(0,0,0,.58)';
  ctx.beginPath();
  ctx.rect(0, 0, canvas.width / dpr, canvas.height / dpr);
  ctx.rect(x, y, w, h);
  ctx.fill('evenodd');
  // Grade: terços normalmente; fina enquanto o ângulo muda.
  ctx.strokeStyle = 'rgba(255,255,255,.55)';
  ctx.lineWidth = 1;
  const n = cr.fineGrid ? 9 : cr.grid === 'golden' ? 0 : 3;
  ctx.beginPath();
  if (cr.grid === 'golden') {
    for (const f of [0.382, 0.618]) { ctx.moveTo(x + w * f, y); ctx.lineTo(x + w * f, y + h); ctx.moveTo(x, y + h * f); ctx.lineTo(x + w, y + h * f); }
  } else if (cr.grid !== 'none') {
    for (let i = 1; i < n; i++) { ctx.moveTo(x + (w * i) / n, y); ctx.lineTo(x + (w * i) / n, y + h); ctx.moveTo(x, y + (h * i) / n); ctx.lineTo(x + w, y + (h * i) / n); }
  }
  ctx.stroke();
  ctx.strokeStyle = '#fff';
  ctx.lineWidth = 1.5;
  ctx.strokeRect(x, y, w, h);
  // Cantos em L.
  ctx.lineWidth = 4;
  const L = Math.min(22, w / 3, h / 3);
  ctx.beginPath();
  for (const [cx, cy, dx, dy] of [[x, y, 1, 1], [x + w, y, -1, 1], [x, y + h, 1, -1], [x + w, y + h, -1, -1]]) {
    ctx.moveTo(cx, cy + dy * L); ctx.lineTo(cx, cy); ctx.lineTo(cx + dx * L, cy);
  }
  for (const [cx, cy, horiz] of [[x + w / 2, y, true], [x + w / 2, y + h, true], [x, y + h / 2, false], [x + w, y + h / 2, false]]) {
    if (horiz) { ctx.moveTo(cx - 10, cy); ctx.lineTo(cx + 10, cy); } else { ctx.moveTo(cx, cy - 10); ctx.lineTo(cx, cy + 10); }
  }
  ctx.stroke();
  // Medidas.
  ctx.font = '600 12px "JetBrainsMono Nerd Font", monospace';
  const label = `${Math.round(r.w)} × ${Math.round(r.h)}${cr.angle ? `  ·  ${cr.angle.toFixed(1)}°` : ''}`;
  const tw = ctx.measureText(label).width + 14;
  ctx.fillStyle = 'rgba(0,0,0,.7)';
  ctx.fillRect(x + w / 2 - tw / 2, y + h + 10, tw, 22);
  ctx.fillStyle = '#fff';
  ctx.textAlign = 'center';
  ctx.fillText(label, x + w / 2, y + h + 25);
  ctx.textAlign = 'left';
}

function cropHandle(x, y) {
  const r = app.crop.rect;
  const [sx, sy] = toScreen(r.x, r.y);
  const w = r.w * view.zoom, h = r.h * view.zoom;
  const near = (a, b) => Math.abs(a - b) <= 12;
  const inX = x > sx - 12 && x < sx + w + 12, inY = y > sy - 12 && y < sy + h + 12;
  const l = near(x, sx) && inY, rr = near(x, sx + w) && inY, t2 = near(y, sy) && inX, b = near(y, sy + h) && inX;
  const k = `${t2 ? 'n' : b ? 's' : ''}${l ? 'w' : rr ? 'e' : ''}`;
  if (k) return k;
  if (x > sx && x < sx + w && y > sy && y < sy + h) return 'move';
  return null;
}

// ---------- ponteiro ----------
export function isMaskTool() { return ['sam', 'brush', 'erase', 'magic', 'box', 'wand'].includes(app.maskTool) && app.panel === 'remove' && app.maskActive; }
const PAINT_TOOLS = ['brush', 'erase', 'magic'];
function brushTool() { return (isMaskTool() && PAINT_TOOLS.includes(app.maskTool)) || app.tool === 'alpha-erase' || app.tool === 'alpha-restore' || (app.panel === 'retouch' && app.tool.startsWith('rt-')); }
// Pincel de pixels ativo (máscara, borracha mágica, refino): as teclas [ e ] mudam o tamanho.
export const pixelBrushActive = () => brushTool();

export function updateCursor() {
  if (!canvas) return;
  let c = 'default';
  if (spaceDown) c = 'grab';
  else if (app.mode === 'viewer') c = view.fitted ? 'zoom-in' : 'grab';
  else if (app.crop || app.colorKey || (app.wbPick && app.panel === 'adjust')) c = 'crosshair';
  else if (brushTool()) c = 'none';
  else if (isMaskTool()) c = 'crosshair';
  else if (app.tool === 'pick') c = 'copy';
  else if (app.tool === 'text') c = 'text';
  else if (app.tool !== 'select' && app.tool !== 'pan') c = 'crosshair';
  else if (app.tool === 'pan') c = 'grab';
  canvas.style.cursor = c;
}

function local(e) {
  const r = canvas.getBoundingClientRect();
  return [e.clientX - r.left, e.clientY - r.top];
}

// Rolagem como nos editores profissionais:
//   Alt (Option no Mac) + rolagem: amplia e reduz no ponto do cursor;
//   Ctrl (Cmd no Mac) ou Shift + rolagem: move para os lados;
//   rolagem: sobe e desce (no touchpad, os dois dedos movem para qualquer lado);
//   pinça do touchpad: amplia e reduz.
// No visualizador a rolagem simples continua ampliando.
function onWheel(e) {
  if (!app.doc) return;
  e.preventDefault();
  const [x, y] = local(e);
  const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? stageSize().h : 1;
  const dx = e.deltaX * unit, dy = e.deltaY * unit;
  const pinch = e.ctrlKey && (!ctrlHeld || IS_MAC);
  if (e.altKey) {
    // Sobre um quadro da colagem, Alt + rolagem amplia a foto dentro dele.
    if (app.mode === 'edit') { const [ix, iy] = toImage(x, y); if (app.hooks.collageWheel?.(ix, iy, dy || dx)) return; }
    zoomBy(Math.exp(-(dy || dx) * 0.0018), x, y);
    return;
  }
  if (pinch) { zoomBy(Math.exp(-dy * 0.01), x, y); return; }
  if ((IS_MAC ? e.metaKey : e.ctrlKey) || e.shiftKey) { panBy(-(dy || dx), 0); return; }
  if (app.mode === 'viewer') {
    if (Math.abs(dx) > Math.abs(dy) * 2) return;
    zoomBy(Math.exp(-dy * 0.0018), x, y);
    return;
  }
  panBy(-dx, -dy);
}

// Fora da imagem (e longe de objetos, alças e máscaras) o clique arrasta a tela.
function outsideImage(ix, iy, sx, sy) {
  const d = app.doc;
  if (!d || app.crop || app.mode !== 'edit') return false;
  const m = brushTool() ? app.brush.size / 2 : 0;
  if (ix >= -m && iy >= -m && ix <= d.width + m && iy <= d.height + m) return false;
  const sel = selectedObj();
  if (sel && hitHandle(sel, sx, sy)) return false;
  if (d.objects.some((o) => hitTest(o, ix, iy, 6 / view.zoom))) return false;
  if (app.hooks.devCursor?.(ix, iy, sx, sy)) return false;
  if (app.detections?.length && detectionAt(sx, sy, ix, iy, true)) return false;
  return true;
}

function onDblClick(e) {
  if (!app.doc) return;
  const [x, y] = local(e);
  if (app.mode === 'viewer') { if (view.fitted) zoomTo(Math.max(1, view.zoom * 2.5), x, y); else fit(); return; }
  if (app.tool === 'select') {
    const o = selectedObj();
    if (o?.type === 'text' || o?.type === 'balloon') editText(o);
    else if (o?.type === 'sticker' && o.badge) app.hooks.editBadge?.(o);
  }
}

// ---------- toque (celular, tablet, tela sensível) ----------
// Dois dedos: pinça para zoom e arrasto da foto, em qualquer modo e ferramenta.
// Um dedo: a ferramenta só começa após um instante ou um movimento, para que o
// segundo dedo da pinça não risque a foto. No visualizador, deslizar troca de foto
// e o toque duplo amplia.
const touches = new Map();
let pinch = null;
let held = null;
let lastTap = null;
function touchDown(e) {
  if (e.pointerType !== 'touch') return onDown(e);
  touches.set(e.pointerId, local(e));
  if (touches.size === 2) {
    if (held) { clearTimeout(held.timer); held = null; }
    else if (drag) { if (drag.type === 'pan' || drag.type === 'dev') drag = null; else onUp(e); }
    const [a, b] = [...touches.values()];
    pinch = { d: Math.hypot(a[0] - b[0], a[1] - b[1]) || 1, mx: (a[0] + b[0]) / 2, my: (a[1] + b[1]) / 2 };
    return;
  }
  if (touches.size > 2 || pinch) return;
  held = { e, timer: setTimeout(flushHeld, 70) };
}
function flushHeld() {
  if (!held) return;
  const ev = held.e;
  clearTimeout(held.timer);
  held = null;
  onDown(ev);
}
function touchMove(e) {
  if (e.pointerType !== 'touch') return onMove(e);
  if (touches.has(e.pointerId)) touches.set(e.pointerId, local(e));
  if (pinch) {
    if (touches.size < 2 || !app.doc) return;
    const [a, b] = [...touches.values()];
    const d = Math.hypot(a[0] - b[0], a[1] - b[1]) || 1;
    const mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2;
    zoomTo(view.zoom * (d / pinch.d), mx, my);
    view.ox += mx - pinch.mx;
    view.oy += my - pinch.my;
    pinch = { d, mx, my };
    requestRender();
    return;
  }
  if (held && held.e.pointerId === e.pointerId) {
    const [x0, y0] = local(held.e), [x, y] = local(e);
    if (Math.hypot(x - x0, y - y0) < 8) return;
    flushHeld();
  }
  onMove(e);
}
function touchUp(e) {
  if (e.pointerType !== 'touch') return onUp(e);
  touches.delete(e.pointerId);
  if (pinch) { if (!touches.size) pinch = null; return; }
  if (held && held.e.pointerId === e.pointerId) flushHeld();
  const dr = drag;
  if (dr?.type === 'pan' && app.mode === 'viewer' && dr.fitted) {
    const [sx, sy] = local(e);
    const dx = sx - dr.sx, dy = sy - dr.sy;
    onUp(e);
    if (Math.abs(dx) > 64 && Math.abs(dx) > Math.abs(dy) * 1.4) { app.hooks.navigate?.(dx < 0 ? 1 : -1); return; }
    if (Math.abs(dx) + Math.abs(dy) < 10) {
      const now = performance.now();
      if (lastTap && now - lastTap.t < 320 && Math.hypot(sx - lastTap.x, sy - lastTap.y) < 30) { lastTap = null; onDblClick(e); return; }
      lastTap = { t: now, x: sx, y: sy };
    }
    if (dr.moved) fit();
    return;
  }
  onUp(e);
}

function onDown(e) {
  if (!app.doc) return;
  coarseTol = e.pointerType === 'touch' ? 10 : e.pointerType === 'pen' ? 4 : 0;
  try { canvas.setPointerCapture(e.pointerId); } catch { /* o dedo já saiu da tela */ }
  const [sx, sy] = local(e);
  const [ix, iy] = toImage(sx, sy);
  const d = app.doc;

  if (e.button === 1 || spaceDown || app.tool === 'pan' || (app.mode === 'viewer' && e.button === 0)) {
    drag = { type: 'pan', sx, sy, ox: view.ox, oy: view.oy, moved: false, fitted: view.fitted };
    canvas.style.cursor = 'grabbing';
    return;
  }
  if (app.mode !== 'edit') return;
  // GIF tocando: para no quadro 1 para editar o que se vê (a edição vale para todos).
  if (d.anim && app.animPlaying && e.button === 0 && !outsideImage(ix, iy, sx, sy)) app.hooks.animPreview?.(false);
  if (e.button === 0 && outsideImage(ix, iy, sx, sy)) {
    drag = { type: 'pan', sx, sy, ox: view.ox, oy: view.oy, moved: false, outside: true };
    canvas.style.cursor = 'grabbing';
    return;
  }
  if (app.colorKey && e.button === 0) {
    if (ix >= 0 && iy >= 0 && ix < d.width && iy < d.height) emit('colorkey-pick', { x: ix, y: iy, rgb: sampleBase(ix, iy, 1), add: e.shiftKey, remove: e.altKey });
    return;
  }
  if (e.button === 0 && app.hooks.devPointer?.('down', ix, iy, e, sx, sy)) { drag = { type: 'dev' }; requestRender(); return; }
  if (e.button === 2 && !(isMaskTool() && app.maskTool === 'sam')) return;

  if (app.crop) {
    const hnd = cropHandle(sx, sy);
    if (hnd) drag = { type: 'crop', hnd, sx, sy, r0: { ...app.crop.rect } };
    else drag = { type: 'crop-new', ix, iy };
    app.crop.dragging = true;
    return;
  }

  // Objetos detectados: clique dentro da caixa marca/desmarca (Delete remove).
  // Pincel e borracha só marcam pela etiqueta, para não atrapalhar a pintura.
  if (app.detections?.length && e.button === 0) {
    // Com uma ferramenta de máscara ativa, a foto é dela: os elementos se marcam pela etiqueta ou pela lista.
    const det = detectionAt(sx, sy, ix, iy, !isMaskTool());
    if (det) {
      if (!e.shiftKey && !e.ctrlKey && !det.on) for (const x of app.detections) x.on = false;
      det.on = !det.on;
      emit('detections');
      requestRender();
      return;
    }
  }

  if (isMaskTool()) {
    emit('mask-pointer', { phase: 'down', x: ix, y: iy, e });
    if (PAINT_TOOLS.includes(app.maskTool)) {
      // Alt com o pincel desmarca, como numa borracha temporária.
      const value = app.maskTool === 'erase' || (e.altKey && app.maskTool === 'brush') ? 0 : 255;
      drag = { type: 'mask-paint', last: [ix, iy], value, seed: (Math.random() * 1e6) | 0, n: 0 };
      ensureMask();
      stampMask(app.mask.data, app.mask.w, app.mask.h, ix, iy, app.brush, value, drag.seed);
      maskStamp(ix, iy, app.brush.size / 2);
      requestRender();
    } else if (app.maskTool === 'box') drag = { type: 'box-select', x0: ix, y0: iy, x1: ix, y1: iy };
    else if (app.maskTool === 'wand') {
      ensureMask();
      // Varinha no alvo (camada ativa ou foto); a seleção volta em pixels da foto.
      const T = target();
      const [tx, ty] = toTarget(ix, iy);
      if (tx < 0 || ty < 0 || tx >= T.width || ty >= T.height) return;
      // Guarda o clique e a seleção de antes: mexer na tolerância depois
      // refaz este último clique na hora (prévia ao vivo).
      app.wandLast = { tx: Math.floor(tx), ty: Math.floor(ty), before: app.mask.data.slice(), sub: e.altKey, img: canvasData(T.base) };
      wandApply();
    }
    return;
  }

  if (app.tool === 'alpha-erase' || app.tool === 'alpha-restore') {
    emit('alpha-stroke', { phase: 'down', x: ix, y: iy });
    drag = { type: 'alpha', last: [ix, iy] };
    return;
  }

  if (app.tool === 'redeye' && app.panel === 'remove') { emit('redeye-click', { x: ix, y: iy }); return; }
  if (app.panel === 'retouch' && app.tool.startsWith('rt-')) {
    emit('retouch-stroke', { phase: 'down', x: ix, y: iy });
    drag = { type: 'retouch', last: [ix, iy] };
    return;
  }

  if (app.tool === 'pick') {
    const pv = d.preview();
    const k = pv.width / d.width;
    const px = ctx2d(pv).getImageData(Math.max(0, Math.min(pv.width - 1, Math.round(ix * k))), Math.max(0, Math.min(pv.height - 1, Math.round(iy * k))), 1, 1).data;
    const hex = `#${[px[0], px[1], px[2]].map((v) => v.toString(16).padStart(2, '0')).join('')}`;
    emit('color-picked', hex);
    return;
  }

  if (app.tool === 'select') {
    const sel = selectedObj();
    if (sel) {
      const hnd = hitHandle(sel, sx, sy);
      if (hnd) {
        d.checkpoint('transform');
        drag = { type: hnd === 'rot' ? 'rotate' : hnd === 'tail' ? 'tail' : hnd === 'p1' || hnd === 'p2' ? 'endpoint' : 'resize', hnd, o: sel, b0: bbox(sel), ix, iy, snap: structuredClone(sel) };
        return;
      }
    }
    const tol = 6 / view.zoom;
    const hit = [...d.objects].reverse().find((o) => hitTest(o, ix, iy, tol));
    app.selected = hit?.id || null;
    emit('selection');
    if (!hit && e.button === 0 && app.hooks.collagePointer?.('down', ix, iy, e, sx, sy)) { drag = { type: 'collage' }; requestRender(); return; }
    if (hit) {
      d.checkpoint('move');
      drag = { type: 'move', o: hit, ix, iy, moved: false };
      if (e.altKey) { const copy = structuredClone(hit); copy.id = newId(); d.objects.push(copy); app.selected = copy.id; drag.o = copy; }
    } else {
      drag = { type: 'pan', sx, sy, ox: view.ox, oy: view.oy, moved: false };
    }
    requestRender();
    return;
  }

  // Forma já existente sob o ponteiro: edita ela (alças, mover), sem criar outra.
  if (SHAPE_TOOLS.includes(app.tool) && e.button === 0 && !e.shiftKey) {
    const sel = selectedObj();
    const hnd = sel && hitHandle(sel, sx, sy);
    if (hnd) {
      d.checkpoint('transform');
      drag = { type: hnd === 'rot' ? 'rotate' : hnd === 'tail' ? 'tail' : hnd === 'p1' || hnd === 'p2' ? 'endpoint' : 'resize', hnd, o: sel, b0: bbox(sel), ix, iy, snap: structuredClone(sel) };
      return;
    }
    const tol = (6 + coarseTol) / view.zoom;
    const hit = [...d.objects].reverse().find((o) => o.type !== 'sticker' && hitTest(o, ix, iy, tol));
    if (hit) {
      if (app.selected !== hit.id) { app.selected = hit.id; emit('selection'); app.hooks.renderPanel?.(); }
      d.checkpoint('move');
      drag = { type: 'move', o: hit, ix, iy, moved: false };
      requestRender();
      return;
    }
  }

  // Ferramentas de desenho.
  const s = app.draw;
  // Espessuras em pixels de tela: o traço tem a mesma cara em qualquer resolução.
  const sw = Math.max(1, s.width / view.zoom);
  const base = { id: newId(), color: s.color, width: sw, opacity: s.opacity, shadow: s.shadow };
  let o = null;
  switch (app.tool) {
    case 'pen': o = { ...base, type: 'pen', tip: s.tip || 'round', points: [[ix, iy]] }; break;
    case 'highlighter': o = { ...base, type: 'highlighter', width: Math.max(14 / view.zoom, sw * 3), shadow: false, points: [[ix, iy]] }; break;
    case 'line': o = { ...base, type: 'line', x1: ix, y1: iy, x2: ix, y2: iy, dash: s.dash, edge: s.edge || null }; break;
    case 'arrow': o = { ...base, type: 'arrow', x1: ix, y1: iy, x2: ix, y2: iy, head: s.arrowHead, style: s.arrowStyle || 'line', dash: s.dash, both: s.arrowBoth, curve: s.arrowCurve, edge: s.edge || null, gloss: !!s.gloss }; break;
    case 'rect': o = { ...base, type: 'rect', x: ix, y: iy, w: 0, h: 0, fill: s.fill, radius: s.radius, dash: s.dash, edge: s.edge || null, gloss: !!s.gloss }; break;
    case 'ellipse': o = { ...base, type: 'ellipse', x: ix, y: iy, w: 0, h: 0, fill: s.fill, dash: s.dash, edge: s.edge || null, gloss: !!s.gloss }; break;
    case 'pixelate': case 'blur': o = { id: base.id, type: app.tool, x: ix, y: iy, w: 0, h: 0, strength: Math.max(2, s.strength / view.zoom), opacity: 1 }; break;
    case 'spotlight': o = { id: base.id, type: 'spotlight', x: ix, y: iy, w: 0, h: 0, round: true, dim: 0.6, opacity: 1 }; break;
    case 'counter': {
      d.checkpoint('counter');
      const r = Math.max(10 / view.zoom, sw * 2.6);
      o = { ...base, type: 'counter', x: ix, y: iy, r, n: s.counter++ };
      d.objects.push(o);
      app.selected = o.id;
      d.touch(); emit('doc-changed'); emit('selection'); requestRender();
      return;
    }
    case 'text': {
      const hit = d.objects.slice().reverse().find((x) => (x.type === 'text' || x.type === 'balloon') && hitTest(x, ix, iy, 4 / view.zoom));
      if (hit) { app.selected = hit.id; emit('selection'); editText(hit); return; }
      d.checkpoint('text');
      o = { ...base, type: 'text', x: ix, y: iy, w: 10, h: 10, text: '', font: s.font, size: Math.max(10, Math.round(s.size / view.zoom)), bold: s.bold, italic: s.italic, bg: s.bg, outline: s.outline, align: 'left', rot: 0, shadow: s.shadow };
      d.objects.push(o);
      app.selected = o.id;
      emit('selection');
      editText(o, true);
      return;
    }
    default: return;
  }
  d.checkpoint(app.tool);
  d.objects.push(o);
  app.selected = o.id;
  drag = { type: 'create', o, ix, iy };
  requestRender();
}

function onMove(e) {
  const [sx, sy] = local(e);
  pointer = { x: sx, y: sy, inside: true };
  const [ix, iy] = toImage(sx, sy);
  emit('pointer', { x: ix, y: iy });
  if (app.colorKey && app.doc && ix >= 0 && iy >= 0 && ix < app.doc.width && iy < app.doc.height) {
    hoverRGB = sampleBase(ix, iy, 0);
    emit('colorkey-hover', { rgb: hoverRGB });
    requestRender();
  }
  if (!drag) {
    if (brushTool() || app.devMask || (app.tool === 'pen' && app.panel === 'draw')) requestRender();
    const dc = app.mode === 'edit' && !app.crop ? app.hooks.devCursor?.(ix, iy, sx, sy) : '';
    if (dc) { canvas.style.cursor = dc; return; }
    if (!spaceDown && outsideImage(ix, iy, sx, sy)) { canvas.style.cursor = 'grab'; return; }
    if (!spaceDown && canvas.style.cursor === 'grab' && app.mode === 'edit') updateCursor();
    if (app.mode === 'edit' && (app.tool === 'select' || SHAPE_TOOLS.includes(app.tool)) && !app.crop) {
      const o = selectedObj();
      if (app.tool !== 'select' && !(o && hitHandle(o, sx, sy)) && !app.doc?.objects.some((x) => x.type !== 'sticker' && hitTest(x, ix, iy, 6 / view.zoom))) { updateCursor(); return; }
      const hnd = o && hitHandle(o, sx, sy);
      canvas.style.cursor = hnd === 'rot' ? 'grab' : hnd ? (/^(n|s)$/.test(hnd) ? 'ns-resize' : /^(e|w)$/.test(hnd) ? 'ew-resize' : hnd === 'ne' || hnd === 'sw' ? 'nesw-resize' : hnd.startsWith('p') ? 'move' : 'nwse-resize') : app.doc?.objects.some((x) => hitTest(x, ix, iy, 6 / view.zoom)) ? 'move' : app.hooks.collageCursor?.(ix, iy, sx, sy) || 'default';
    } else if (app.crop) {
      const hnd = cropHandle(sx, sy);
      canvas.style.cursor = !hnd ? 'crosshair' : hnd === 'move' ? 'move' : /^(n|s)$/.test(hnd) ? 'ns-resize' : /^(e|w)$/.test(hnd) ? 'ew-resize' : hnd === 'ne' || hnd === 'sw' ? 'nesw-resize' : 'nwse-resize';
    }
    return;
  }
  // Traços (pincéis, caneta, borracha): usa todos os pontos que o mouse ou a
  // caneta mandaram desde o último quadro, não só o último. Curvas rápidas
  // saem redondas em vez de serrilhadas.
  const stroke = drag.type === 'mask-paint' || drag.type === 'alpha' || (drag.type === 'create' && drag.o?.points) || (drag.type === 'dev' && app.hooks.devStroking?.());
  const evs = stroke && e.getCoalescedEvents ? e.getCoalescedEvents() : [];
  if (evs.length > 1) for (const ce of evs) { const [cx, cy] = local(ce); const [jx, jy] = toImage(cx, cy); dragMove(ce, cx, cy, jx, jy); }
  else dragMove(e, sx, sy, ix, iy);
  requestRender();
}

function dragMove(e, sx, sy, ix, iy) {
  const d = app.doc;
  switch (drag.type) {
    case 'dev':
      app.hooks.devPointer?.('move', ix, iy, e, sx, sy);
      break;
    case 'collage':
      app.hooks.collagePointer?.('move', ix, iy, e, sx, sy);
      canvas.style.cursor = app.hooks.collageCursor?.(ix, iy, sx, sy) || 'grabbing';
      break;
    case 'pan':
      view.ox = drag.ox + (sx - drag.sx);
      view.oy = drag.oy + (sy - drag.sy);
      if (Math.abs(sx - drag.sx) + Math.abs(sy - drag.sy) > 3) drag.moved = true;
      view.fitted = false;
      break;
    case 'move': {
      const dx = ix - drag.ix, dy = iy - drag.iy;
      translate(drag.o, dx, dy);
      drag.ix = ix; drag.iy = iy; drag.moved = true;
      d.touch();
      break;
    }
    case 'resize': {
      const b = drag.b0, hnd = drag.hnd;
      let x0 = b.x, y0 = b.y, x1 = b.x + b.w, y1 = b.y + b.h;
      if (hnd.includes('w')) x0 = ix; if (hnd.includes('e')) x1 = ix;
      if (hnd.includes('n')) y0 = iy; if (hnd.includes('s')) y1 = iy;
      // Proporção travada nos cantos (Shift libera) para figurinhas, textos e contadores.
      const keep = ['sticker', 'text', 'counter'].includes(drag.o.type) ? !e.shiftKey : e.shiftKey;
      if (keep && hnd.length === 2) {
        const ar = b.w / Math.max(1e-6, b.h);
        const w = x1 - x0, h = y1 - y0;
        if (Math.abs(w) / ar > Math.abs(h)) { const nh = Math.abs(w) / ar * Math.sign(h || 1); if (hnd.includes('n')) y0 = y1 - nh; else y1 = y0 + nh; }
        else { const nw = Math.abs(h) * ar * Math.sign(w || 1); if (hnd.includes('w')) x0 = x1 - nw; else x1 = x0 + nw; }
      }
      const snap = structuredClone(drag.snap);
      Object.assign(drag.o, snap);
      resizeTo(drag.o, b, { x: Math.min(x0, x1), y: Math.min(y0, y1), w: Math.max(2, Math.abs(x1 - x0)), h: Math.max(2, Math.abs(y1 - y0)) });
      d.touch();
      break;
    }
    case 'rotate': {
      const b = bbox(drag.o);
      let a = Math.atan2(iy - (b.y + b.h / 2), ix - (b.x + b.w / 2)) + Math.PI / 2;
      if (!e.shiftKey) { const step = Math.PI / 12; const snapA = Math.round(a / step) * step; if (Math.abs(snapA - a) < 0.06) a = snapA; }
      drag.o.rot = a;
      d.touch();
      break;
    }
    case 'tail':
      drag.o.tail = { x: ix, y: iy };
      d.touch();
      break;
    case 'endpoint': {
      let nx = ix, ny = iy;
      const o = drag.o;
      if (e.shiftKey) { const [ax, ay] = drag.hnd === 'p1' ? [o.x2, o.y2] : [o.x1, o.y1]; const ang = Math.round(Math.atan2(ny - ay, nx - ax) / (Math.PI / 4)) * (Math.PI / 4); const len = Math.hypot(nx - ax, ny - ay); nx = ax + len * Math.cos(ang); ny = ay + len * Math.sin(ang); }
      if (drag.hnd === 'p1') { o.x1 = nx; o.y1 = ny; } else { o.x2 = nx; o.y2 = ny; }
      d.touch();
      break;
    }
    case 'create': {
      const o = drag.o;
      if (o.points) {
        const last = o.points[o.points.length - 1];
        if (Math.hypot(ix - last[0], iy - last[1]) * view.zoom > 1.5) o.points.push([ix, iy]);
        if (e.shiftKey && o.points.length > 1) o.points = [o.points[0], [ix, iy]];
      } else if (o.type === 'line' || o.type === 'arrow') {
        let nx = ix, ny = iy;
        if (e.shiftKey) { const ang = Math.round(Math.atan2(iy - o.y1, ix - o.x1) / (Math.PI / 4)) * (Math.PI / 4); const len = Math.hypot(ix - o.x1, iy - o.y1); nx = o.x1 + len * Math.cos(ang); ny = o.y1 + len * Math.sin(ang); }
        o.x2 = nx; o.y2 = ny;
      } else {
        let w = ix - drag.ix, h = iy - drag.iy;
        if (e.shiftKey) { const m = Math.max(Math.abs(w), Math.abs(h)); w = m * Math.sign(w || 1); h = m * Math.sign(h || 1); }
        o.x = Math.min(drag.ix, drag.ix + w); o.y = Math.min(drag.iy, drag.iy + h); o.w = Math.abs(w); o.h = Math.abs(h);
      }
      d.touch();
      break;
    }
    case 'crop': cropDrag(ix, iy, e); break;
    case 'crop-new': {
      const r = { x: Math.min(drag.ix, ix), y: Math.min(drag.iy, iy), w: Math.abs(ix - drag.ix), h: Math.abs(iy - drag.iy) };
      if (app.crop.aspect) { r.h = r.w / app.crop.aspect; if (iy < drag.iy) r.y = drag.iy - r.h; }
      if (r.w > 4 && r.h > 4 && cropInside(r, app.crop.angle, d.width, d.height)) { app.crop.rect = r; emit('crop-changed'); }
      break;
    }
    case 'mask-paint': {
      const [lx, ly] = drag.last;
      const dist = Math.hypot(ix - lx, iy - ly);
      // Carimbos com espaçamento da ponta: traço contínuo, sem contas.
      const step = normBrush(app.brush).tip === 'round' || normBrush(app.brush).tip === 'soft' ? Math.max(1, Math.min(2, app.brush.size / 8)) : stampSpacing(app.brush);
      for (let s = step; s <= dist; s += step) stampMask(app.mask.data, app.mask.w, app.mask.h, lx + ((ix - lx) * s) / dist, ly + ((iy - ly) * s) / dist, app.brush, drag.value, drag.seed + ++drag.n);
      if (dist > 0) { maskStamp(lx, ly, app.brush.size / 2); maskStamp(ix, iy, app.brush.size / 2); }
      drag.last = [ix, iy];
      break;
    }
    case 'box-select': drag.x1 = ix; drag.y1 = iy; break;
    case 'alpha': emit('alpha-stroke', { phase: 'move', x: ix, y: iy, from: drag.last }); drag.last = [ix, iy]; break;
    case 'retouch': emit('retouch-stroke', { phase: 'move', x: ix, y: iy, from: drag.last }); drag.last = [ix, iy]; break;
    default: break;
  }
}

function cropDrag(ix, iy, e) {
  const d = app.doc, cr = app.crop, r0 = drag.r0, hnd = drag.hnd;
  const [sx0, sy0] = toImage(drag.sx, drag.sy);
  const dx = ix - sx0, dy = iy - sy0;
  let r;
  if (hnd === 'move') r = { ...r0, x: r0.x + dx, y: r0.y + dy };
  else {
    let x0 = r0.x, y0 = r0.y, x1 = r0.x + r0.w, y1 = r0.y + r0.h;
    if (hnd.includes('w')) x0 += dx; if (hnd.includes('e')) x1 += dx;
    if (hnd.includes('n')) y0 += dy; if (hnd.includes('s')) y1 += dy;
    r = { x: Math.min(x0, x1), y: Math.min(y0, y1), w: Math.abs(x1 - x0), h: Math.abs(y1 - y0) };
    const ar = cr.aspect || (e.shiftKey ? r0.w / r0.h : 0);
    if (ar) {
      if (hnd === 'n' || hnd === 's') { const nw = r.h * ar; r.x = r0.x + (r0.w - nw) / 2; r.w = nw; }
      else if (hnd === 'e' || hnd === 'w') { const nh = r.w / ar; r.y = r0.y + (r0.h - nh) / 2; r.h = nh; }
      else { const nh = r.w / ar; if (hnd.includes('n')) r.y = r0.y + r0.h - nh; r.h = nh; }
    }
  }
  if (r.w < 8 || r.h < 8) return;
  if (cropInside(r, cr.angle, d.width, d.height)) { cr.rect = r; emit('crop-changed'); }
  else if (hnd === 'move') {
    // Desliza junto à borda: tenta mover em cada eixo separadamente.
    const rx = { ...cr.rect, x: r.x }, ry = { ...cr.rect, y: r.y };
    if (cropInside(rx, cr.angle, d.width, d.height)) cr.rect = rx;
    if (cropInside({ ...cr.rect, y: r.y }, cr.angle, d.width, d.height)) cr.rect = { ...cr.rect, y: ry.y };
    emit('crop-changed');
  }
}

function onUp(e) {
  if (!drag) return;
  const d = app.doc;
  const dr = drag;
  drag = null;
  if (app.crop) app.crop.dragging = false;
  try { canvas.releasePointerCapture(e.pointerId); } catch { /* já solto */ }
  updateCursor();
  if (dr.type === 'dev') { const [sx, sy] = local(e); const [ix, iy] = toImage(sx, sy); app.hooks.devPointer?.('up', ix, iy, e, sx, sy); }
  if (dr.type === 'collage') { const [sx, sy] = local(e); const [ix, iy] = toImage(sx, sy); app.hooks.collagePointer?.('up', ix, iy, e, sx, sy); }
  if (dr.type === 'pan' && !dr.moved && !dr.outside && app.mode === 'edit' && app.tool === 'select') { app.selected = null; emit('selection'); }
  if (dr.type === 'move' && !dr.moved) d.history.pop();
  if (dr.type === 'create') {
    const o = dr.o;
    const b = bbox(o);
    const tiny = o.points ? o.points.length < 2 && o.type !== 'pen' : (o.type === 'line' || o.type === 'arrow') ? Math.hypot(o.x2 - o.x1, o.y2 - o.y1) < 3 : b.w < 3 || b.h < 3;
    if (tiny && !(o.type === 'pen' && o.points.length === 1)) { d.objects.pop(); d.history.pop(); app.selected = null; }
    emit('selection');
  }
  if (dr.type === 'box-select') {
    const box = { x: Math.min(dr.x0, dr.x1), y: Math.min(dr.y0, dr.y1), w: Math.abs(dr.x1 - dr.x0), h: Math.abs(dr.y1 - dr.y0) };
    if (box.w > 3 && box.h > 3) emit('mask-pointer', { phase: 'box', box, e });
  }
  if (dr.type === 'mask-paint') { maskChanged(); emit('mask-updated'); if (app.maskTool === 'magic') emit('magic-erase'); }
  if (dr.type === 'alpha') emit('alpha-stroke', { phase: 'up' });
  if (dr.type === 'retouch') emit('retouch-stroke', { phase: 'up' });
  if (['move', 'resize', 'rotate', 'endpoint', 'create', 'tail'].includes(dr.type)) { d.touch(); emit('doc-changed'); }
  requestRender();
}

export function ensureMask() {
  const d = app.doc;
  if (!app.mask || app.mask.w !== d.width || app.mask.h !== d.height) app.mask = { data: new Uint8Array(d.width * d.height), w: d.width, h: d.height };
  return app.mask;
}

// ---------- edição de texto no lugar ----------
export function editText(o, isNew = false) {
  closeTextEditor();
  const d = app.doc;
  const ta = document.createElement('textarea');
  ta.className = 'text-editor';
  ta.value = o.text;
  ta.placeholder = t('type_here');
  const balloon = o.type === 'balloon';
  const place = () => {
    const [x, y] = toScreen(o.x, o.y);
    if (balloon) {
      const padX = o.w * 0.15, padY = o.h * 0.18;
      ta.style.left = `${x + padX * view.zoom}px`;
      ta.style.top = `${y + padY * view.zoom}px`;
      ta.style.width = `${Math.max(60, (o.w - padX * 2) * view.zoom)}px`;
      ta.style.height = `${Math.max(28, (o.h - padY * 2) * view.zoom)}px`;
      ta.style.font = fontCSS({ ...o, size: o.size * view.zoom });
      ta.style.lineHeight = '1.15';
      ta.style.textAlign = 'center';
      ta.style.textTransform = o.upper ? 'uppercase' : 'none';
      ta.style.color = o.color || '#111';
      ta.style.padding = '0';
      ta.style.whiteSpace = 'pre-wrap';
      ta.style.background = 'rgba(255,255,255,.92)';
      ta.style.transform = o.rot ? `rotate(${o.rot}rad)` : '';
      return;
    }
    const m = measureText(ctx, { ...o, text: ta.value || ta.placeholder });
    ta.style.left = `${x}px`;
    ta.style.top = `${y}px`;
    ta.style.width = `${Math.max(80, m.w * view.zoom + 24)}px`;
    ta.style.height = `${m.h * view.zoom + 8}px`;
    ta.style.font = fontCSS({ ...o, size: o.size * view.zoom });
    ta.style.lineHeight = '1.25';
    ta.style.color = o.color;
    ta.style.padding = `${(o.bg ? o.size * 0.4 : 0) * view.zoom}px`;
    ta.style.background = o.bg || 'transparent';
    ta.style.transform = o.rot ? `rotate(${o.rot}rad)` : '';
  };
  const hidden = { ...o };
  // O balão continua visível enquanto se digita; só o texto some.
  if (balloon) o.hideText = true; else o.hidden = true;
  requestRender();
  place();
  wrap.append(ta);
  ta.focus();
  ta.select();
  ta.addEventListener('input', place);
  const commit = () => {
    if (!textEditor) return;
    textEditor = null;
    ta.remove();
    o.hidden = false;
    delete o.hideText;
    const v = ta.value.replace(/\s+$/, '');
    if (balloon) {
      if (v !== hidden.text) { if (!isNew) d.checkpoint('text'); o.text = v; }
    } else if (!v) {
      const i = d.objects.indexOf(o);
      if (i >= 0) d.objects.splice(i, 1);
      if (isNew) d.history.pop();
      app.selected = null;
    } else {
      if (!isNew && v !== hidden.text) d.checkpoint('text');
      o.text = v;
    }
    d.touch();
    emit('doc-changed');
    emit('selection');
    requestRender();
  };
  ta.addEventListener('blur', commit);
  ta.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Escape' || (e.key === 'Enter' && (e.ctrlKey || e.metaKey))) { e.preventDefault(); ta.blur(); }
  });
  textEditor = { ta, commit };
}

export function closeTextEditor() { if (textEditor) textEditor.ta.blur(); }

// Posição para inserir algo: sob o ponteiro se estiver sobre a imagem, senão no centro visível.
export function insertPoint() {
  const d = app.doc;
  if (pointer.inside) {
    const [x, y] = toImage(pointer.x, pointer.y);
    if (x >= 0 && y >= 0 && x <= d.width && y <= d.height) return [x, y];
  }
  const { w, h } = stageSize();
  const [cx, cy] = toImage(w / 2, h / 2);
  return [Math.max(0, Math.min(d.width, cx)), Math.max(0, Math.min(d.height, cy))];
}

export function selectionScreenBox() {
  const o = selectedObj();
  if (!o) return null;
  const b = screenBox(o);
  // A barra flutuante não pode cobrir a alça do rabicho do balão.
  if (o.type === 'balloon' && o.tail && o.kind !== 'caption') {
    const [tx, ty] = toScreen(o.tail.x, o.tail.y);
    const x0 = Math.min(b.x, tx - 8), y0 = Math.min(b.y, ty - 8), x1 = Math.max(b.x + b.w, tx + 8), y1 = Math.max(b.y + b.h, ty + 8);
    return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  }
  return b;
}
app.hooks.updateCursor = () => updateCursor();
