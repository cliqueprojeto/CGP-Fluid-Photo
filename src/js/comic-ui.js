// Painel HQ: balões, onomatopeias, estilos de letreiro e filtros de quadrinhos.
// Funciona em qualquer foto e nas páginas de colagem/revista.
import { app, emit, on } from './state.js';
import { t } from './i18n.js';
import { h, iconEl, btn, iconBtn, slider, segmented, select, toggle, colorRow, field, toast } from './ui.js';
import { requestRender, insertPoint, editText } from './stage.js';
import { FONTS, BALLOON_KINDS, newId, drawObject, measureText } from './objects.js';
import { makeCanvas, canvasData, dataToCanvas, scaledCanvas } from './doc.js';
import { applyAdjustments, COMIC_FX } from './adjust.js';

export const SFX = ['POW!', 'BAM!', 'BOOM!', 'CABUM!', 'ZAP!', 'WHAM!', 'CRASH!', 'SPLASH!', 'BANG!', 'WOW!', 'UAU!', 'ZZZ...', 'VRUUM!', 'CLICK!', 'SPLAT!', 'HAHA!', 'KAPOW!', 'THUD!', 'SOC!', 'TCHAU!'];

// Estilos de letreiro: propriedades do objeto de texto (tamanho relativo à imagem).
export const TEXT_STYLES = [
  { id: 'hq_title', s: { font: 'comicbold', color: '#ffd60a', outline: '#111111', outlineW: 0.1, extrude: 0.07, extrudeColor: '#d62828', upper: true, skew: -0.1, shadow: false }, k: 0.11 },
  { id: 'sfx', s: { font: 'comicbold', gradient: ['#fff176', '#ff6d00'], color: '#ffb300', outline: '#111111', outlineW: 0.12, burst: { fill: '#ff1744', stroke: '#111111' }, upper: true, skew: -0.12, shadow: false }, k: 0.1 },
  { id: 'meme', s: { font: 'impact', color: '#ffffff', outline: '#000000', outlineW: 0.14, upper: true, align: 'center', shadow: false }, k: 0.08 },
  { id: 'cover', s: { font: 'elegant', bold: true, color: '#ffffff', shadow: true, spacing: -0.01 }, k: 0.12 },
  { id: 'headline', s: { font: 'poster', color: '#ffffff', bg: '#111111', bgRadius: 0.05, upper: true, spacing: 0.04, shadow: false }, k: 0.07 },
  { id: 'invite', s: { font: 'script', color: '#b5838d', shadow: false }, k: 0.07 },
  { id: 'neon', s: { font: 'marker', color: '#ffffff', glow: '#ff2d92', shadow: false }, k: 0.08 },
  { id: 'tag', s: { font: 'marker', color: '#e53935', outline: '#ffffff', outlineW: 0.06, shadow: true }, k: 0.07, rot: -0.06 },
  { id: 'caption', s: { font: 'letter', bold: true, color: '#111111', bg: '#fff3b0', bgRadius: 0.05, shadow: false }, k: 0.035 },
  { id: 'watermark', s: { font: 'sans', bold: true, color: '#ffffff', opacity: 0.45, upper: true, spacing: 0.25, shadow: false }, k: 0.04 },
  { id: 'retro', s: { font: 'poster', gradient: ['#ff6b6b', '#ffd93d'], color: '#ff6b6b', extrude: 0.06, extrudeColor: '#4d194d', upper: true, shadow: false }, k: 0.1 },
  { id: 'stamp', s: { font: 'poster', color: '#c1121f', frame: '#c1121f', upper: true, spacing: 0.08, opacity: 0.85, shadow: false }, k: 0.06, rot: -0.14 },
  { id: 'manga_sfx', s: { font: 'comic', color: '#111111', outline: '#ffffff', outlineW: 0.16, skew: 0.18, shadow: false }, k: 0.1, rot: 0.12 },
  { id: 'elegant', s: { font: 'elegant', color: '#f5e6c8', spacing: 0.12, upper: true, shadow: true }, k: 0.05 },
];

const doc = () => app.doc;
function addObject(o, label) {
  const d = doc();
  d.checkpoint(label);
  d.objects.push(o);
  app.selected = o.id;
  if (app.tool !== 'select') app.tool = 'select';
  d.touch();
  requestRender();
  emit('doc-changed');
  emit('selection');
  app.hooks.renderPanel?.();
  return o;
}

export function addBalloon(kind = 'speech', { text, x, y, w, tail } = {}) {
  const d = doc();
  const [px, py] = x !== undefined ? [x, y] : insertPoint();
  const bw = w ?? Math.max(160, Math.min(d.width, d.height) * 0.34);
  const bh = kind === 'caption' ? bw * 0.32 : bw * 0.62;
  const size = Math.max(12, Math.round(bw * (kind === 'caption' ? 0.075 : 0.09)));
  const o = {
    id: newId(), type: 'balloon', kind,
    x: Math.max(0, Math.min(d.width - bw, px - bw / 2)), y: Math.max(0, Math.min(d.height - bh, py - bh / 2)), w: bw, h: bh,
    text: text ?? t(kind === 'caption' ? 'balloon_caption_text' : kind === 'shout' || kind === 'scream' ? 'balloon_shout_text' : kind === 'thought' ? 'balloon_thought_text' : 'balloon_text'),
    font: kind === 'caption' ? 'letter' : 'letter', bold: true, size, color: '#111111',
    fill: kind === 'caption' ? '#fff3b0' : '#ffffff', stroke: '#111111', strokeW: Math.max(2, bw * 0.012),
    upper: kind !== 'caption' && kind !== 'whisper', opacity: 1, shadow: false, rot: 0,
    tail: kind === 'caption' ? null : tail || { x: px + bw * 0.18, y: py + bh * 0.95 },
  };
  if (kind === 'shout' || kind === 'scream') { o.font = 'comicbold'; o.size = Math.round(size * 1.1); }
  if (kind === 'electric') o.font = 'poster';
  return addObject(o, 'balloon');
}

export function addStyledText(styleId, text, at) {
  const d = doc();
  const st = TEXT_STYLES.find((x) => x.id === styleId) || TEXT_STYLES[0];
  const [px, py] = at || insertPoint();
  const size = Math.max(14, Math.round(Math.min(d.width, d.height) * st.k));
  const o = { id: newId(), type: 'text', x: px, y: py, w: 10, h: 10, text: text || t(`style_sample_${st.id}`), size, bold: false, italic: false, align: 'center', rot: st.rot ?? 0, opacity: 1, shadow: false, color: '#ffffff', font: 'sans', ...structuredClone(st.s) };
  if (st.id === 'sfx') o.rot = (Math.random() - 0.5) * 0.35;
  // Centraliza pelo tamanho medido.
  const m = measureText(document.createElement('canvas').getContext('2d'), o);
  o.x = Math.max(0, Math.min(d.width - m.w, px - m.w / 2));
  o.y = Math.max(0, Math.min(d.height - m.h, py - m.h / 2));
  return addObject(o, 'styled-text');
}

function applyStyleToSelected(styleId) {
  const d = doc();
  const o = d.objects.find((x) => x.id === app.selected);
  const st = TEXT_STYLES.find((x) => x.id === styleId);
  if (!o || o.type !== 'text' || !st) return false;
  d.checkpoint('text-style');
  for (const k of ['outline', 'outlineW', 'extrude', 'extrudeColor', 'gradient', 'skew', 'spacing', 'upper', 'burst', 'glow', 'frame', 'bg', 'bgRadius']) delete o[k];
  Object.assign(o, structuredClone(st.s));
  d.touch(); requestRender(); emit('doc-changed'); app.hooks.renderPanel?.();
  return true;
}

// Miniaturas dos balões e estilos, desenhadas com o mesmo código da página.
const thumbCache = new Map();
function balloonThumb(kind) {
  if (thumbCache.has(kind)) return thumbCache.get(kind);
  const c = makeCanvas(96, 72);
  const x = c.getContext('2d');
  drawObject(x, { id: `th-${kind}`, type: 'balloon', kind, x: 8, y: 6, w: 80, h: kind === 'caption' ? 30 : 46, text: kind === 'caption' ? 'ABC' : '', font: 'letter', size: 12, color: '#111', fill: kind === 'caption' ? '#fff3b0' : '#fff', stroke: '#111', strokeW: 2, tail: kind === 'caption' ? null : { x: 30, y: 68 }, fixed: true });
  const url = c.toDataURL();
  thumbCache.set(kind, url);
  return url;
}
function styleThumb(st) {
  const key = `st-${st.id}-${document.fonts?.status}`;
  if (thumbCache.has(key)) return thumbCache.get(key);
  const c = makeCanvas(220, 84);
  const x = c.getContext('2d');
  const o = { id: `th-${st.id}`, type: 'text', x: 0, y: 0, text: t(`style_sample_${st.id}`), size: 30, align: 'center', rot: 0, opacity: 1, shadow: false, color: '#fff', font: 'sans', ...structuredClone(st.s) };
  const m = measureText(x, o);
  const k = Math.min(1, 200 / m.w, 70 / m.h);
  x.translate(110 - (m.w * k) / 2, 42 - (m.h * k) / 2);
  x.scale(k, k);
  drawObject(x, o);
  const url = c.toDataURL();
  thumbCache.set(key, url);
  return url;
}
on('lang', () => thumbCache.clear());

const section = (title, ...children) => h('section', { class: 'psec' }, title ? h('h4', {}, title) : null, ...children);

export function comicPanel(el) {
  const d = doc();
  const sel = d.objects.find((x) => x.id === app.selected);

  el.append(section(t('balloons'),
    h('div', { class: 'balloon-grid' }, BALLOON_KINDS.map((k) => h('button', { class: 'balloon-btn', title: t(`balloon_${k}`), onclick: () => { const o = addBalloon(k); setTimeout(() => editText(o, true), 40); } },
      h('img', { src: balloonThumb(k), alt: '' }), h('span', {}, t(`balloon_${k}`))))),
    h('p', { class: 'hint small' }, t('balloon_hint'))));

  // Balão selecionado.
  if (sel?.type === 'balloon') {
    const set = (fn, live) => { if (!live) d.checkpoint('balloon-edit'); fn(sel); d.touch(); requestRender(); if (!live) emit('doc-changed'); };
    let sliding = false;
    const liveSet = (fn) => (v) => { if (!sliding) { d.checkpoint('balloon-edit'); sliding = true; } fn(sel, v); d.touch(); requestRender(); };
    const done = () => { sliding = false; emit('doc-changed'); };
    el.append(section(t('balloon_selected'),
      h('div', { class: 'row gap wrap' },
        btn(t('edit_text'), 'type', () => editText(sel), 'primary sm'),
        iconBtn('copy', t('duplicate'), () => { const c = structuredClone(sel); c.id = newId(); c.x += 24; c.y += 24; if (c.tail) { c.tail.x += 24; c.tail.y += 24; } addObject(c, 'balloon-dup'); }, 'sm'),
        iconBtn('trash', t('delete'), () => { d.checkpoint('delete'); d.objects = d.objects.filter((x) => x !== sel); app.selected = null; d.touch(); requestRender(); emit('doc-changed'); app.hooks.renderPanel?.(); }, 'sm danger')),
      field(t('balloon_kind'), select(BALLOON_KINDS.map((k) => ({ value: k, label: t(`balloon_${k}`) })), sel.kind, (v) => set((o) => { o.kind = v; if (v === 'caption') o.tail = null; else if (!o.tail) o.tail = { x: o.x + o.w * 0.3, y: o.y + o.h * 1.5 }; }))),
      field(t('font'), select(FONTS.map((f) => ({ value: f.id, label: t(`font_${f.id}`) })), sel.font, (v) => set((o) => { o.font = v; }))),
      slider({ label: t('size'), min: 8, max: Math.max(120, Math.round(sel.size * 2)), value: Math.round(sel.size), onInput: liveSet((o, v) => { o.size = v; }), onChange: done }),
      slider({ label: t('stroke_width'), min: 0, max: 30, value: Math.round(sel.strokeW ?? 3), onInput: liveSet((o, v) => { o.strokeW = v; }), onChange: done }),
      field(t('balloon_fill'), colorRow(['#ffffff', '#fff3b0', '#ffd60a', '#ff8fa3', '#a0e7ff', '#111111'], sel.fill, (c) => set((o) => { o.fill = c; }))),
      field(t('balloon_stroke'), colorRow(['#111111', '#ffffff', '#d62828', '#0a84ff'], sel.stroke, (c) => set((o) => { o.stroke = c; }))),
      field(t('text_color'), colorRow(['#111111', '#ffffff', '#d62828', '#0a84ff', '#ffd60a'], sel.color, (c) => set((o) => { o.color = c; }))),
      toggle(t('all_caps'), !!sel.upper, (v) => set((o) => { o.upper = v; })),
      sel.kind !== 'caption' ? toggle(t('balloon_tail'), sel.tailOn !== false, (v) => set((o) => { o.tailOn = v; }), t('balloon_tail_hint')) : null));
  }

  el.append(section(t('sfx_title'),
    h('div', { class: 'chips wrap sfx' }, SFX.map((w) => h('button', { class: 'chip sfx-chip', onclick: () => addStyledText('sfx', w) }, w))),
    h('p', { class: 'hint small' }, t('sfx_hint'))));

  const selText = sel?.type === 'text';
  el.append(section(selText ? t('text_styles_apply') : t('text_styles'),
    h('div', { class: 'style-grid' }, TEXT_STYLES.map((st) => h('button', { class: 'style-card', title: t(`style_${st.id}`), onclick: () => { if (!applyStyleToSelected(st.id)) addStyledText(st.id); } },
      h('img', { src: styleThumb(st), alt: '' }), h('span', {}, t(`style_${st.id}`)))))));

  // Efeitos de quadrinhos na foto (ou em todos os quadros da colagem), com
  // miniatura de cada um e controles de intensidade, traço e retícula.
  const cur = d.collage ? d.collage.style.filter : d.filter;
  const on2 = cur && cur !== 'none' && COMIC_FX.includes(cur);
  const grid = h('div', { class: 'comic-fx-grid' }, COMIC_FX.map((id) => {
    const cv = h('canvas', { width: 96, height: 96 });
    fxThumb(d, id, cv);
    return h('button', { class: `comic-fx ${cur === id ? 'on' : ''}`, type: 'button', title: t(`flt_${id}`), 'aria-pressed': cur === id, onclick: () => applyComicFx(id) }, cv, h('span', {}, t(`flt_${id}`)));
  }));
  const cm = d.adjust?.comic || {};
  let sliding = false;
  const live = (fn) => (v) => { if (!sliding) { d.checkpoint('comic-fx-tune'); sliding = true; } fn(v); d.touch(); requestRender(); };
  const done = () => { sliding = false; emit('doc-changed'); };
  const setComic = (key) => live((v) => { d.adjust = { ...d.adjust, comic: { ...(d.adjust?.comic || {}), [key]: v } }; });
  el.append(section(t('comic_filters'), grid,
    on2 && !d.collage ? h('div', { class: 'col gap comic-tune' },
      slider({ label: t('comic_strength'), min: 0, max: 100, value: d.filterStrength ?? 100, format: (v) => `${v}%`, reset: 100, onInput: live((v) => { d.filterStrength = v; }), onChange: done }),
      slider({ label: t('comic_lines'), min: 0, max: 100, value: cm.lines ?? 50, reset: 50, onInput: setComic('lines'), onChange: done }),
      slider({ label: t('comic_dots'), min: 0, max: 100, value: cm.dots ?? 50, reset: 50, onInput: setComic('dots'), onChange: done }),
      btn(t('remove_filter'), 'x', () => applyComicFx('none'), 'ghost sm')) : null,
    on2 && d.collage ? btn(t('remove_filter'), 'x', () => applyComicFx('none'), 'ghost sm') : null,
    d.collage ? h('p', { class: 'hint small' }, t('comic_filters_collage')) : h('p', { class: 'hint small' }, t('comic_fx_hint'))));

  el.append(section(t('comic_pages'),
    btn(t('comic_new_page'), 'layout', () => app.hooks.newCollage?.({ design: 'comic', family: 'comic', n: 5 }), 'ghost full'),
    btn(t('comic_new_cover'), 'star', () => app.hooks.newCollage?.({ design: 'comiccover', family: 'hero', n: 3 }), 'ghost full'),
    h('p', { class: 'hint small' }, t('comic_pages_hint'))));
}

// Miniaturas dos efeitos: feitas sob demanda e guardadas por foto.
const fxCache = new Map();
let fxKey = '';
function fxThumb(d, id, cv) {
  const key = `${d.baseVersion}|${d.width}x${d.height}`;
  if (key !== fxKey) { fxCache.clear(); fxKey = key; }
  const draw = (c) => { const x = cv.getContext('2d'); x.drawImage(c, 0, 0, cv.width, cv.height); };
  if (fxCache.has(id)) return draw(fxCache.get(id));
  setTimeout(() => {
    if (!cv.isConnected && fxCache.has(id)) return;
    let src = fxCache.get('_src');
    if (!src) {
      const b = d.base, s2 = Math.min(b.width, b.height);
      const sq = makeCanvas(s2, s2); sq.getContext('2d').drawImage(b, (b.width - s2) / 2, (b.height - s2) / 2, s2, s2, 0, 0, s2, s2);
      src = scaledCanvas(sq, 192); fxCache.set('_src', src);
    }
    const c = dataToCanvas(applyAdjustments(canvasData(src), {}, id, 100, src.width / 1400));
    fxCache.set(id, c); draw(c);
  }, 0);
}

function applyComicFx(id) {
  const d = doc();
  d.checkpoint('comic-fx');
  if (d.collage) {
    // Na colagem, o efeito vale para as fotos (os balões continuam limpos).
    d.history.pop();
    app.hooks.collageChange?.((s) => { s.style.filter = id; }, 'collage-fx');
  } else { d.filter = id; d.filterStrength = 100; d.touch(); requestRender(); emit('doc-changed'); }
  app.hooks.renderPanel?.();
}
