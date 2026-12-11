// Painel lateral do modo de edição: uma aba por grupo de ferramentas.
import { app, emit, on, saveSettings } from './state.js';
import { t, tn } from './i18n.js';
import { h, $, iconEl, btn, iconBtn, slider, segmented, select, toggle, colorRow, field, toast, busy, confirmDialog } from './ui.js';
import { ADJUST_GROUPS, ADJUST_RANGES, ADJUST_DEFAULTS, FILTERS, applyAdjustments, autoEnhance } from './adjust.js';
import { canvasData, dataToCanvas, scaledCanvas, rotate90, flip, cropRotate, inscribedRect, resizeDoc, makeCanvas, ctx2d } from './doc.js';
import { requestRender, fit, ensureMask, maskChanged, insertPoint, shrinkToFit, cropInside, updateCursor, view } from './stage.js';
import { FONTS, newId, bbox } from './objects.js';
import { EMOJI_GROUPS, STICKER_CATS, vectorStickers, vectorSVG, badgeVariants, badgeSVG, iconStickerSVG, ICON_STICKERS, svgURL, emojiURL } from './stickers.js';
import { icon } from './icons.js';
import * as ops from './ops.js';
import { growMask, featherMask, invertMask, maskArea } from './removal.js';
import { FORMATS } from './export.js';
import { LocalAI, MODEL_SIZES } from './localai.js';

const TABS = [
  { id: 'adjust', icon: 'sliders' },
  { id: 'filters', icon: 'aperture' },
  { id: 'crop', icon: 'crop' },
  { id: 'draw', icon: 'pen' },
  { id: 'stickers', icon: 'sticker' },
  { id: 'remove', icon: 'wand' },
  { id: 'export', icon: 'download' },
];

let body = null;

export function initPanels() {
  const rail = $('#panel-rail');
  rail.innerHTML = '';
  for (const tab of TABS) {
    rail.append(h('button', { class: `rail-btn ${app.panel === tab.id ? 'on' : ''}`, dataset: { tab: tab.id }, title: t(`tab_${tab.id}`), onclick: () => openPanel(tab.id) },
      iconEl(tab.icon, 19), h('span', {}, t(`tab_${tab.id}`))));
  }
  body = $('#panel-body');
  renderPanel();
}

export function openPanel(id) {
  if (app.panel === id) return renderPanel();
  leavePanel(app.panel, id);
  app.panel = id;
  for (const b of document.querySelectorAll('.rail-btn')) b.classList.toggle('on', b.dataset.tab === id);
  if (id === 'crop') enterCrop();
  if (id !== 'draw' && !['select', 'pan'].includes(app.tool)) app.tool = 'select';
  renderPanel();
  updateCursor();
  requestRender();
  emit('panel', id);
}

function leavePanel(from) {
  if (from === 'crop' && app.crop) { app.crop = null; fit(); }
  if (from === 'remove') { exitMask(); app.signatureMode = false; if (app.tool.startsWith('alpha')) app.tool = 'select'; app.detections = []; }
  if (from === 'draw' && app.tool === 'pick') app.tool = 'select';
}

export function renderPanel() {
  if (!body) return;
  body.innerHTML = '';
  if (!app.doc) { body.append(h('div', { class: 'panel-empty' }, iconEl('image', 32), h('p', {}, t('open_to_edit')))); return; }
  const fn = { adjust: adjustPanel, filters: filtersPanel, crop: cropPanel, draw: drawPanel, stickers: stickersPanel, remove: removePanel, export: exportPanel }[app.panel];
  body.append(h('div', { class: 'panel-head' }, h('h3', {}, t(`tab_${app.panel}`)), h('p', {}, t(`tab_${app.panel}_desc`))));
  fn?.(body);
}

const section = (title, ...children) => h('section', { class: 'psec' }, title ? h('h4', {}, title) : null, ...children);

// ---------- ajustes ----------
let sliding = false;
const sliderRefs = {};
function adjustPanel(el) {
  const d = app.doc;
  el.append(h('div', { class: 'row gap' },
    btn(t('auto_enhance'), 'sparkles', () => {
      d.checkpoint('auto');
      const small = scaledCanvas(d.base, 800);
      d.adjust = { ...d.adjust, ...autoEnhance(canvasData(small)) };
      d.touch(); refreshSliders(); requestRender(); emit('doc-changed');
      toast(t('enhanced'), 'ok');
    }, 'primary grow'),
    btn(t('reset'), 'refresh', () => { d.checkpoint('reset-adjust'); d.adjust = { ...ADJUST_DEFAULTS }; d.touch(); refreshSliders(); requestRender(); emit('doc-changed'); }, 'ghost'),
  ));
  el.append(h('div', { class: 'row gap' }, compareButton()));
  for (const g of ADJUST_GROUPS) {
    const sec = section(t(`grp_${g.id}`));
    for (const k of g.keys) {
      const [min, max] = ADJUST_RANGES[k];
      const s = slider({
        label: t(`adj_${k}`), min, max, value: d.adjust[k] || 0, reset: 0,
        format: (v) => (v > 0 && min < 0 ? `+${v}` : `${v}`),
        onInput: (v) => { if (!sliding) { d.checkpoint(`adj-${k}`); sliding = true; } d.adjust[k] = v; d.touch(); requestRender(); },
        onChange: () => { sliding = false; emit('doc-changed'); },
      });
      sliderRefs[k] = s;
      sec.append(s);
    }
    el.append(sec);
  }
  el.append(h('p', { class: 'hint' }, t('dblclick_reset')));
}

function refreshSliders() { for (const [k, s] of Object.entries(sliderRefs)) if (s.isConnected) s.set(app.doc.adjust[k] || 0); }

function compareButton() {
  const b = btn(t('compare'), 'contrast', null, 'ghost grow', t('compare_hint'));
  const onDown = () => { app.compare = true; requestRender(); };
  const onUp = () => { app.compare = false; requestRender(); };
  b.addEventListener('pointerdown', onDown);
  b.addEventListener('pointerup', onUp);
  b.addEventListener('pointerleave', onUp);
  return b;
}

// ---------- filtros ----------
function filtersPanel(el) {
  const d = app.doc;
  const small = scaledCanvas(d.preview(), 150);
  const data = canvasData(small);
  const grid = h('div', { class: 'filter-grid' });
  for (const f of FILTERS) {
    const c = f.id === 'none' ? small : dataToCanvas(applyAdjustments(data, {}, f.id, 100, small.width / d.width));
    const thumb = h('canvas', { width: c.width, height: c.height });
    thumb.getContext('2d').drawImage(c, 0, 0);
    grid.append(h('button', { class: `filter ${d.filter === f.id ? 'on' : ''}`, onclick: () => {
      d.checkpoint('filter'); d.filter = f.id; d.touch(); requestRender(); emit('doc-changed'); renderPanel();
    } }, thumb, h('span', {}, t(`flt_${f.id}`))));
  }
  el.append(grid);
  if (d.filter !== 'none') {
    el.append(section(t('intensity'), slider({ label: t(`flt_${d.filter}`), min: 0, max: 100, value: d.filterStrength, reset: 100,
      onInput: (v) => { if (!sliding) { d.checkpoint('filter-strength'); sliding = true; } d.filterStrength = v; d.touch(); requestRender(); },
      onChange: () => { sliding = false; emit('doc-changed'); } })));
  }
  el.append(h('div', { class: 'row gap' }, compareButton()));
}

// ---------- corte ----------
const ASPECTS = [
  ['free', 0], ['original', -1], ['1:1', 1], ['4:5', 4 / 5], ['5:4', 5 / 4], ['4:3', 4 / 3], ['3:4', 3 / 4], ['3:2', 3 / 2], ['2:3', 2 / 3],
  ['16:9', 16 / 9], ['9:16', 9 / 16], ['21:9', 21 / 9], ['A4', 210 / 297], ['A4L', 297 / 210], ['3x4', 3 / 4], ['10x15', 10 / 15], ['story', 9 / 16], ['cover', 820 / 312],
];

export function enterCrop() {
  const d = app.doc;
  if (!d) return;
  app.selected = null;
  app.crop = { angle: 0, rect: { x: 0, y: 0, w: d.width, h: d.height }, aspect: 0, aspectId: 'free', grid: 'thirds' };
  fit();
}

function setAspect(id, ar) {
  const d = app.doc, cr = app.crop;
  if (ar === -1) ar = d.width / d.height;
  cr.aspect = ar; cr.aspectId = id;
  if (!ar) { requestRender(); return; }
  // Maior retângulo com a proporção, centrado no recorte atual.
  const c = { x: cr.rect.x + cr.rect.w / 2, y: cr.rect.y + cr.rect.h / 2 };
  let w = d.width, hh = w / ar;
  if (hh > d.height) { hh = d.height; w = hh * ar; }
  let r = { x: c.x - w / 2, y: c.y - hh / 2, w, h: hh };
  r.x = Math.max(0, Math.min(d.width - w, r.x)); r.y = Math.max(0, Math.min(d.height - hh, r.y));
  cr.rect = shrinkToFit(r, cr.angle, d.width, d.height);
  requestRender();
}

function setAngle(a) {
  const d = app.doc, cr = app.crop;
  cr.angle = Math.max(-45, Math.min(45, Math.round(a * 10) / 10));
  // Mantém a proporção do recorte e encaixa dentro da imagem girada.
  const ar = cr.aspect || cr.rect.w / cr.rect.h;
  const ins = inscribedRect(d.width, d.height, cr.angle);
  let w = cr.angle ? Math.min(ins.w, cr.rect.w) : cr.rect.w, hh = w / ar;
  if (!cr.aspect && !cr.angle) { requestRender(); return; }
  const r = { x: d.width / 2 - w / 2, y: d.height / 2 - hh / 2, w, h: hh };
  cr.rect = shrinkToFit(cropInside(cr.rect, cr.angle, d.width, d.height) ? cr.rect : r, cr.angle, d.width, d.height);
  requestRender();
}

// Endireitamento automático: histograma da orientação das bordas fortes.
export function detectTilt(canvas) {
  const c = scaledCanvas(canvas, 640);
  const { data, width: w, height: hh } = canvasData(c);
  const g = new Float32Array(w * hh);
  for (let i = 0; i < w * hh; i++) g[i] = 0.299 * data[i * 4] + 0.587 * data[i * 4 + 1] + 0.114 * data[i * 4 + 2];
  const bins = new Float32Array(301); // -15°..15° em passos de 0,1°
  for (let y = 1; y < hh - 1; y++) for (let x = 1; x < w - 1; x++) {
    const i = y * w + x;
    const gx = g[i - w + 1] + 2 * g[i + 1] + g[i + w + 1] - g[i - w - 1] - 2 * g[i - 1] - g[i + w - 1];
    const gy = g[i + w - 1] + 2 * g[i + w] + g[i + w + 1] - g[i - w - 1] - 2 * g[i - w] - g[i - w + 1];
    const mag = Math.hypot(gx, gy);
    if (mag < 90) continue;
    // Ângulo da linha (perpendicular ao gradiente), dobrado para perto de 0° ou 90°.
    let a = (Math.atan2(gy, gx) * 180) / Math.PI + 90;
    a = ((a % 90) + 90) % 90;
    if (a > 45) a -= 90;
    if (Math.abs(a) > 15) continue;
    bins[Math.round((a + 15) * 10)] += mag;
  }
  // Suaviza e acha o pico, ignorando o 0 exato (bordas da própria imagem).
  let best = 150, bv = 0;
  for (let i = 3; i < 298; i++) {
    let s = 0;
    for (let k = -3; k <= 3; k++) s += bins[i + k] * (4 - Math.abs(k));
    if (s > bv) { bv = s; best = i; }
  }
  return -(best / 10 - 15);
}

function cropPanel(el) {
  const d = app.doc;
  if (!app.crop) enterCrop();
  const cr = app.crop;
  el.append(section(t('aspect'), h('div', { class: 'chips' }, ASPECTS.map(([id, ar]) => h('button', { class: `chip ${cr.aspectId === id ? 'on' : ''}`, onclick: (e) => {
    setAspect(id, ar); for (const c of e.currentTarget.parentElement.children) c.classList.toggle('on', c === e.currentTarget); syncNums();
  } }, t(`ar_${id}`, id))))));

  const angleOut = h('input', { class: 'num', type: 'number', step: 0.1, min: -45, max: 45, value: cr.angle, onchange: (e) => { setAngle(+e.target.value || 0); angle.set(cr.angle); syncNums(); } });
  const angle = slider({ label: t('straighten'), min: -45, max: 45, step: 0.1, value: cr.angle, reset: 0, format: (v) => `${(+v).toFixed(1)}°`,
    onInput: (v) => { cr.fineGrid = true; setAngle(v); angleOut.value = cr.angle; syncNums(); },
    onChange: () => { cr.fineGrid = false; requestRender(); } });
  const nudge = (dv) => { setAngle(cr.angle + dv); angle.set(cr.angle); angleOut.value = cr.angle; syncNums(); };
  el.append(section(t('angle'), angle,
    h('div', { class: 'row gap' }, iconBtn('chevronLeft', '-1°', () => nudge(-1)), btn(`-${(0.1).toLocaleString(document.documentElement.lang)}°`, null, () => nudge(-0.1), 'ghost sm'), angleOut, btn(`+${(0.1).toLocaleString(document.documentElement.lang)}°`, null, () => nudge(0.1), 'ghost sm'), iconBtn('chevronRight', '+1°', () => nudge(1))),
    btn(t('auto_straighten'), 'wandSparkle', () => { const a = detectTilt(d.base); setAngle(a); angle.set(cr.angle); angleOut.value = cr.angle; syncNums(); toast(t('tilt_found', `${cr.angle.toFixed(1)}°`), 'ok'); }, 'ghost full')));

  el.append(section(t('rotate_flip'), h('div', { class: 'row gap' },
    btn(t('rotate_left'), 'rotateCcw', () => { rotate90(d, -1); enterCrop(); renderPanel(); emit('doc-changed'); }, 'ghost grow'),
    btn(t('rotate_right'), 'rotateCw', () => { rotate90(d, 1); enterCrop(); renderPanel(); emit('doc-changed'); }, 'ghost grow')),
  h('div', { class: 'row gap' },
    btn(t('flip_h'), 'flipH', () => { flip(d, true); enterCrop(); renderPanel(); emit('doc-changed'); }, 'ghost grow'),
    btn(t('flip_v'), 'flipV', () => { flip(d, false); enterCrop(); renderPanel(); emit('doc-changed'); }, 'ghost grow'))));

  const nums = {};
  const numIn = (k) => h('input', { class: 'num', type: 'number', min: 0, step: 1, value: Math.round(cr.rect[k]), onchange: (e) => {
    const r = { ...cr.rect, [k]: Math.max(0, +e.target.value || 0) };
    if (cr.aspect && k === 'w') r.h = r.w / cr.aspect;
    if (cr.aspect && k === 'h') r.w = r.h * cr.aspect;
    if (cropInside(r, cr.angle, d.width, d.height)) { cr.rect = r; requestRender(); } else toast(t('crop_outside'), 'error');
    syncNums();
  } });
  for (const k of ['x', 'y', 'w', 'h']) nums[k] = numIn(k);
  const syncNums = () => { for (const k of ['x', 'y', 'w', 'h']) if (document.activeElement !== nums[k]) nums[k].value = Math.round(cr.rect[k]); };
  on('crop-changed', syncNums);
  el.append(section(t('precise'), h('div', { class: 'grid4' }, field('X', nums.x), field('Y', nums.y), field(t('width'), nums.w), field(t('height'), nums.h)),
    field(t('grid'), segmented([{ value: 'thirds', label: t('grid_thirds') }, { value: 'golden', label: t('grid_golden') }, { value: 'none', label: t('grid_none') }], cr.grid, (v) => { cr.grid = v; requestRender(); }))));

  el.append(h('div', { class: 'row gap sticky-actions' },
    btn(t('reset'), 'refresh', () => { enterCrop(); renderPanel(); }, 'ghost'),
    btn(t('apply_crop'), 'check', applyCrop, 'primary grow')));

  // Redimensionar
  let lock = true;
  const wIn = h('input', { class: 'num', type: 'number', min: 1, value: d.width });
  const hIn = h('input', { class: 'num', type: 'number', min: 1, value: d.height });
  wIn.oninput = () => { if (lock) hIn.value = Math.max(1, Math.round((+wIn.value * d.height) / d.width)); };
  hIn.oninput = () => { if (lock) wIn.value = Math.max(1, Math.round((+hIn.value * d.width) / d.height)); };
  el.append(section(t('resize'), h('div', { class: 'row gap' }, field(t('width'), wIn), field(t('height'), hIn)),
    toggle(t('keep_ratio'), true, (v) => { lock = v; }),
    h('div', { class: 'chips' }, [25, 50, 75, 150, 200].map((p) => h('button', { class: 'chip', onclick: () => { wIn.value = Math.round((d.width * p) / 100); hIn.value = Math.round((d.height * p) / 100); } }, `${p}%`))),
    btn(t('apply_resize'), 'maximize', () => {
      const w = Math.round(+wIn.value), hh = Math.round(+hIn.value);
      if (w < 1 || hh < 1 || w > 20000 || hh > 20000) return toast(t('invalid_size'), 'error');
      resizeDoc(d, w, hh); enterCrop(); renderPanel(); emit('doc-changed');
      toast(`${w} × ${hh}`, 'ok');
    }, 'ghost full')));
}

export function applyCrop() {
  const d = app.doc, cr = app.crop;
  if (!cr) return;
  const r = cr.rect;
  const full = !cr.angle && Math.round(r.x) === 0 && Math.round(r.y) === 0 && Math.round(r.w) === d.width && Math.round(r.h) === d.height;
  if (!full) cropRotate(d, { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.w), h: Math.round(r.h) }, cr.angle);
  emit('doc-changed');
  enterCrop();
  renderPanel();
  toast(t('cropped'), 'ok');
}

// ---------- desenho ----------
const DRAW_TOOLS = [
  ['select', 'pointer', 'V'], ['pan', 'hand', 'H'], ['pen', 'pen', 'P'], ['highlighter', 'highlighter', 'M'], ['line', 'line', 'L'], ['arrow', 'arrow', 'A'],
  ['rect', 'square', 'R'], ['ellipse', 'circle', 'E'], ['text', 'type', 'T'], ['counter', 'hash', 'N'], ['blur', 'blur', 'B'], ['pixelate', 'pixelate', 'X'],
  ['spotlight', 'eye', 'S'], ['pick', 'pipette', 'I'],
];

export function palette() {
  const s = getComputedStyle(document.body);
  const v = (n) => s.getPropertyValue(n).trim();
  return [...new Set(['#ff3b30', '#ff9500', '#ffcc00', '#34c759', '#00c7be', '#007aff', '#af52de', '#ff2d55', '#ffffff', '#000000', v('--accent'), v('--red'), v('--green'), v('--blue'), v('--magenta')].filter(Boolean).map((c) => c.toLowerCase()))].slice(0, 14);
}

export function setTool(id) {
  app.tool = id;
  if (!['select'].includes(id)) app.selected = null;
  updateCursor();
  emit('tool', id);
  if (app.panel === 'draw') renderPanel();
  requestRender();
}

function selected() { return app.doc?.objects.find((o) => o.id === app.selected) || null; }

// Muda uma propriedade: no objeto selecionado (com desfazer) e no padrão da ferramenta.
function setProp(k, v, objKey = k) {
  app.draw[k] = v;
  const o = selected();
  if (o && objKey in o || (o && ['fill', 'bg', 'outline', 'shadow', 'dash', 'opacity'].includes(objKey))) {
    app.doc.checkpoint(`prop-${k}`);
    if (objKey === 'width' && o.type === 'highlighter') o.width = Math.max(14, v * 3) / view.zoom;
    else if (objKey === 'width') o.width = Math.max(1, v / view.zoom);
    else if (objKey === 'size') o.size = Math.max(6, v / view.zoom);
    else o[objKey] = v;
    app.doc.touch(); emit('doc-changed'); requestRender();
  }
}

function drawPanel(el) {
  const d = app.doc;
  const grid = h('div', { class: 'tool-grid' }, DRAW_TOOLS.map(([id, ic, key]) => h('button', { class: `tool ${app.tool === id ? 'on' : ''}`, title: `${t(`tool_${id}`)} (${key})`, onclick: () => setTool(id) }, iconEl(ic, 18), h('span', {}, t(`tool_${id}`)))));
  el.append(grid);
  const o = selected();
  const kind = o?.type || app.tool;
  const s = app.draw;

  const props = section(o ? t('selected_object') : t('properties'));
  if (kind !== 'pixelate' && kind !== 'blur' && kind !== 'spotlight' && kind !== 'pan' && kind !== 'sticker') {
    props.append(field(t('color'), colorRow(palette(), o?.color || s.color, (c) => setProp('color', c))));
  }
  if (['pen', 'highlighter', 'line', 'arrow', 'rect', 'ellipse', 'select', 'counter'].includes(kind)) {
    props.append(slider({ label: t('thickness'), min: 1, max: 40, value: s.width, onChange: (v) => setProp('width', v), onInput: (v) => { s.width = v; } }));
  }
  if (['rect', 'ellipse'].includes(kind)) {
    props.append(field(t('fill'), colorRow(['', '#ffffff', '#000000', ...palette().slice(0, 6), 'rgba(255,214,10,.35)'], o?.fill ?? s.fill, (c) => setProp('fill', c), true)));
    if (kind === 'rect') props.append(slider({ label: t('corner_radius'), min: 0, max: 80, value: o?.radius ?? s.radius, onChange: (v) => setProp('radius', v), onInput: (v) => { s.radius = v; } }));
  }
  if (kind === 'arrow') {
    props.append(field(t('arrow_head'), segmented([{ value: 'solid', label: t('head_solid') }, { value: 'open', label: t('head_open') }], o?.head || s.arrowHead, (v) => setProp('arrowHead', v, 'head'))));
    props.append(toggle(t('both_ends'), o?.both ?? s.arrowBoth, (v) => setProp('arrowBoth', v, 'both')));
    props.append(toggle(t('curved'), o?.curve ?? s.arrowCurve, (v) => setProp('arrowCurve', v, 'curve')));
  }
  if (['line', 'arrow', 'rect', 'ellipse'].includes(kind)) props.append(toggle(t('dashed'), o?.dash ?? s.dash, (v) => setProp('dash', v)));
  if (kind === 'text') {
    props.append(field(t('font'), select(FONTS.map((f) => ({ value: f.id, label: t(`font_${f.id}`) })), o?.font || s.font, (v) => setProp('font', v))));
    props.append(slider({ label: t('font_size'), min: 8, max: 200, value: s.size, onChange: (v) => setProp('size', v), onInput: (v) => { s.size = v; } }));
    props.append(h('div', { class: 'row gap' },
      toggle(t('bold'), o?.bold ?? s.bold, (v) => setProp('bold', v)),
      toggle(t('italic'), o?.italic ?? s.italic, (v) => setProp('italic', v))));
    props.append(field(t('text_bg'), colorRow(['', '#000000', '#ffffff', 'rgba(0,0,0,.6)', ...palette().slice(0, 5)], o?.bg ?? s.bg, (c) => setProp('bg', c))));
    props.append(field(t('outline'), colorRow(['', '#000000', '#ffffff'], o?.outline ?? s.outline ?? '', (c) => setProp('outline', c))));
    if (o) props.append(field(t('align'), segmented([{ value: 'left', label: t('left') }, { value: 'center', label: t('center') }, { value: 'right', label: t('right') }], o.align || 'left', (v) => setProp('align', v))));
  }
  if (['pixelate', 'blur'].includes(kind)) {
    props.append(slider({ label: t('strength'), min: 4, max: 60, value: s.strength, onChange: (v) => { s.strength = v; if (o) { d.checkpoint('strength'); o.strength = v / view.zoom; d.touch(); requestRender(); } }, onInput: (v) => { s.strength = v; } }));
    if (o) props.append(toggle(t('rounded'), !!o.round, (v) => { d.checkpoint('round'); o.round = v; d.touch(); requestRender(); }));
  }
  if (kind !== 'pan' && kind !== 'pick') {
    props.append(slider({ label: t('opacity'), min: 10, max: 100, value: Math.round((o?.opacity ?? s.opacity) * 100), format: (v) => `${v}%`, onChange: (v) => setProp('opacity', v / 100), onInput: (v) => { s.opacity = v / 100; } }));
    props.append(toggle(t('shadow'), o?.shadow ?? s.shadow, (v) => setProp('shadow', v)));
  }
  if (kind === 'counter') props.append(h('div', { class: 'row gap' }, h('span', { class: 'muted' }, t('next_number', s.counter)), btn(t('restart'), 'refresh', () => { s.counter = 1; renderPanel(); }, 'ghost sm')));
  if (kind === 'pick') props.append(h('p', { class: 'hint' }, t('pick_hint')));
  if (kind === 'sticker' && o) props.append(h('div', { class: 'row gap' }, btn(t('flip_h'), 'flipH', () => { d.checkpoint('flip'); o.flip = !o.flip; d.touch(); requestRender(); }, 'ghost grow')));
  el.append(props);

  if (o) {
    el.append(h('div', { class: 'row gap' },
      btn(t('duplicate'), 'copy', () => duplicateSelected(), 'ghost grow'),
      iconBtn('bringFront', t('bring_front'), () => reorder(1)),
      iconBtn('sendBack', t('send_back'), () => reorder(-1)),
      iconBtn('trash', t('delete'), () => deleteSelected(), 'danger')));
  }

  // Lista de objetos (camadas).
  if (d.objects.length) {
    const list = h('div', { class: 'layers' });
    [...d.objects].reverse().forEach((ob) => {
      list.append(h('div', { class: `layer ${ob.id === app.selected ? 'on' : ''}`, onclick: () => { app.selected = ob.id; app.tool = 'select'; emit('selection'); renderPanel(); requestRender(); } },
        iconEl({ pen: 'pen', highlighter: 'highlighter', line: 'line', arrow: 'arrow', rect: 'square', ellipse: 'circle', text: 'type', counter: 'hash', blur: 'blur', pixelate: 'pixelate', sticker: 'sticker', spotlight: 'eye' }[ob.type] || 'shapes', 15),
        h('span', { class: 'grow ellipsis' }, ob.type === 'text' ? ob.text || t('tool_text') : ob.type === 'counter' ? `${t('tool_counter')} ${ob.n}` : t(`tool_${ob.type}`, ob.type)),
        iconBtn(ob.hidden ? 'eyeOff' : 'eye', t('toggle_visibility'), (e) => { e.stopPropagation(); d.checkpoint('visibility'); ob.hidden = !ob.hidden; d.touch(); renderPanel(); requestRender(); }, 'sm'),
        iconBtn('x', t('delete'), (e) => { e.stopPropagation(); d.checkpoint('delete'); d.objects.splice(d.objects.indexOf(ob), 1); if (app.selected === ob.id) app.selected = null; d.touch(); emit('doc-changed'); renderPanel(); requestRender(); }, 'sm')));
    });
    el.append(section(tn('n_objects', d.objects.length), list,
      h('div', { class: 'row gap' },
        btn(t('merge_drawings'), 'layers', () => { d.flatten('flatten'); app.selected = null; emit('doc-changed'); renderPanel(); requestRender(); toast(t('merged'), 'ok'); }, 'ghost grow'),
        btn(t('clear_all'), 'trash', async () => { if (await confirmDialog(t('clear_all'), t('clear_all_q'), t('clear_all'), true)) { d.checkpoint('clear'); d.objects = []; app.selected = null; d.touch(); emit('doc-changed'); renderPanel(); requestRender(); } }, 'ghost danger'))));
  }
}

export function duplicateSelected() {
  const d = app.doc, o = selected();
  if (!o) return;
  d.checkpoint('duplicate');
  const c = structuredClone(o);
  c.id = newId();
  const off = 16 / view.zoom;
  if (c.points) c.points = c.points.map(([x, y]) => [x + off, y + off]);
  else if (c.x1 !== undefined) { c.x1 += off; c.y1 += off; c.x2 += off; c.y2 += off; } else { c.x += off; c.y += off; }
  d.objects.push(c);
  app.selected = c.id;
  d.touch(); emit('doc-changed'); emit('selection'); requestRender();
  if (app.panel === 'draw') renderPanel();
}

export function deleteSelected() {
  const d = app.doc, o = selected();
  if (!o) return false;
  d.checkpoint('delete');
  d.objects.splice(d.objects.indexOf(o), 1);
  app.selected = null;
  d.touch(); emit('doc-changed'); emit('selection'); requestRender();
  if (app.panel === 'draw') renderPanel();
  return true;
}

export function reorder(dir) {
  const d = app.doc, o = selected();
  if (!o) return;
  d.checkpoint('order');
  const i = d.objects.indexOf(o);
  d.objects.splice(i, 1);
  if (dir > 0) d.objects.push(o); else d.objects.unshift(o);
  d.touch(); requestRender(); if (app.panel === 'draw') renderPanel();
}

// ---------- figurinhas ----------
let stickerCat = 'badges';
let stickerColor = null;
let stickerQuery = '';

export function addSticker(src, aspect = 1, at = null, label = '') {
  const d = app.doc;
  if (!d) return;
  const [x, y] = at || insertPoint();
  const w = Math.min(d.width, d.height) * 0.24;
  const hh = w / aspect;
  d.checkpoint('sticker');
  const o = { id: newId(), type: 'sticker', src, x: x - w / 2, y: y - hh / 2, w, h: hh, rot: 0, opacity: 1, label };
  d.objects.push(o);
  app.selected = o.id;
  if (app.panel === 'draw' || app.panel === 'stickers') app.tool = 'select';
  d.touch(); emit('doc-changed'); emit('selection'); requestRender();
  return o;
}

function svgAspect(s) { const m = s.match(/viewBox="0 0 ([\d.]+) ([\d.]+)"/); return m ? +m[1] / +m[2] : 1; }

function stickerItems() {
  const col = stickerColor || getComputedStyle(document.body).getPropertyValue('--accent').trim() || '#ff3b30';
  const out = [];
  const q = stickerQuery.trim().toLowerCase();
  const cats = q ? STICKER_CATS : [stickerCat];
  for (const cat of cats) {
    if (cat.startsWith('emoji-')) {
      for (const ch of EMOJI_GROUPS[cat.slice(6)]) if (!q || q === ch) out.push({ kind: 'emoji', ch, cat });
    } else if (['badges', 'celebrate', 'social', 'notices'].includes(cat)) {
      for (const v of badgeVariants(cat)) { const text = t(v.key); if (!q || text.toLowerCase().includes(q)) out.push({ kind: 'svg', svg: badgeSVG(v.shape, text, v.pal), name: text, cat }); }
    } else if (cat === 'icons') {
      for (const n of ICON_STICKERS) if (!q || n.toLowerCase().includes(q) || t(`ic_${n}`, '').toLowerCase().includes(q)) out.push({ kind: 'svg', svg: iconStickerSVG(n, col), name: n, cat });
    } else {
      for (const id of vectorStickers(cat)) if (!q || id.toLowerCase().includes(q) || t(`vs_${id}`, '').toLowerCase().includes(q)) out.push({ kind: 'svg', svg: vectorSVG(cat, id, col), name: t(`vs_${id}`, id), cat });
    }
  }
  return out.slice(0, q ? 400 : 2000);
}

function stickersPanel(el) {
  const search = h('input', { class: 'search', type: 'search', placeholder: t('search_stickers'), value: stickerQuery, oninput: (e) => { stickerQuery = e.target.value; renderGrid(); } });
  el.append(h('div', { class: 'search-wrap' }, iconEl('search', 15), search));
  const cats = h('div', { class: 'chips scroll' }, STICKER_CATS.map((c) => h('button', { class: `chip ${c === stickerCat ? 'on' : ''}`, onclick: (e) => { stickerCat = c; stickerQuery = ''; search.value = ''; for (const x of e.currentTarget.parentElement.children) x.classList.toggle('on', x === e.currentTarget); renderGrid(); renderColor(); } },
    c.startsWith('emoji-') ? `${EMOJI_GROUPS[c.slice(6)][0]} ${t(`cat_${c}`)}` : t(`cat_${c}`))));
  el.append(cats);
  const colorWrap = h('div');
  const renderColor = () => {
    colorWrap.innerHTML = '';
    if (['icons', 'shapes', 'arrows', 'bubbles', 'frames'].includes(stickerCat)) colorWrap.append(field(t('color'), colorRow(palette(), stickerColor || palette()[10] || '#ff3b30', (c) => { stickerColor = c; renderGrid(); })));
  };
  renderColor();
  el.append(colorWrap);
  const grid = h('div', { class: 'sticker-grid' });
  el.append(grid);
  const renderGrid = () => {
    grid.innerHTML = '';
    const items = stickerItems();
    grid.classList.toggle('emoji', items[0]?.kind === 'emoji');
    if (!items.length) { grid.append(h('p', { class: 'muted' }, t('no_results'))); return; }
    const frag = document.createDocumentFragment();
    for (const it of items) {
      const b = h('button', { class: `stk ${it.kind}`, title: it.name || it.ch || '', draggable: 'true' });
      if (it.kind === 'emoji') b.textContent = it.ch;
      else b.append(h('img', { src: svgURL(it.svg), alt: it.name || '', loading: 'lazy', draggable: 'false' }));
      const add = (at) => {
        if (it.kind === 'emoji') addSticker(emojiURL(it.ch, 320), 1, at, it.ch);
        else addSticker(svgURL(it.svg), svgAspect(it.svg), at, it.name);
      };
      b.onclick = () => add(null);
      b.ondragstart = (e) => { e.dataTransfer.setData('application/x-prisma-sticker', '1'); app.dragSticker = add; };
      frag.append(b);
    }
    grid.append(frag);
  };
  renderGrid();
  el.append(h('div', { class: 'row gap' }, btn(t('import_sticker'), 'upload', async () => {
    const files = await window.prisma.fs.open({ title: t('import_sticker') });
    for (const p of files) {
      const bytes = await window.prisma.fs.read(p);
      const url = URL.createObjectURL(new Blob([bytes]));
      const im = new Image(); im.src = url; await im.decode();
      // Guarda como data URL: a figurinha continua válida no histórico.
      const c = makeCanvas(im.naturalWidth, im.naturalHeight); ctx2d(c).drawImage(im, 0, 0);
      addSticker(c.toDataURL('image/png'), im.naturalWidth / im.naturalHeight);
    }
  }, 'ghost full')));
}

// ---------- remoção inteligente ----------
function exitMask() {
  app.maskActive = false;
  app.mask = null;
  app.samPoints = [];
  app.samBase = null;
  maskChanged();
  updateCursor();
}

async function run(fn, okMsg) {
  try {
    const r = await fn();
    if (okMsg) toast(okMsg, 'ok');
    renderPanel();
    return r;
  } catch (err) {
    console.error(err);
    toast(String(err.message || err), 'error', 7000);
    renderPanel();
    return null;
  }
}

function removePanel(el) {
  const d = app.doc;
  if (app.signatureMode) return signaturePanel(el);
  if (app.maskActive) return maskPanel(el);

  const card = (ic, title, desc, onClick, cls = '') => h('button', { class: `rcard ${cls}`, onclick: onClick }, h('span', { class: 'rcard-ic' }, iconEl(ic, 20)), h('span', { class: 'rcard-txt' }, h('b', {}, title), h('small', {}, desc)));
  el.append(h('div', { class: 'rcards' },
    card('bgRemove', t('rm_bg'), t('rm_bg_desc'), () => run(() => ops.removeBackground({ subject: app.bgSubject || 'auto', replace: app.bgReplace || null, feather: app.bgFeather ?? 1 }), t('bg_removed')), 'hero'),
    card('users', t('rm_people'), t('rm_people_desc'), () => run(() => ops.removePeople(), t('people_removed'))),
    card('objectRemove', t('rm_object'), t('rm_object_desc'), () => { app.maskActive = true; app.maskTool = app.settings.localAI ? 'sam' : 'brush'; ensureMask(); updateCursor(); renderPanel(); requestRender(); }),
    card('signature', t('rm_signature'), t('rm_signature_desc'), () => { app.signatureMode = true; app.signatureSource = d.base; d.checkpoint('signature'); app.sigOpts = { threshold: 50, smooth: 35, boost: 30, ink: 'original', inkColor: '#1a1a1a' }; applySignature(); renderPanel(); }),
    card('scissors', t('rm_keep'), t('rm_keep_desc'), () => { app.maskActive = true; app.maskKeep = true; app.maskTool = app.settings.localAI ? 'sam' : 'brush'; ensureMask(); updateCursor(); renderPanel(); }),
    card('droplet', t('rm_color'), t('rm_color_desc'), () => { app.maskActive = true; app.maskTool = 'wand'; ensureMask(); updateCursor(); renderPanel(); }),
  ));

  // Opções do recorte de fundo.
  const bgEngines = ['auto', 'birefnet', 'modnet', 'removebg', 'photoroom', 'gemini', 'border'];
  el.append(section(t('bg_options'),
    field(t('subject'), segmented([{ value: 'auto', label: t('subj_auto') }, { value: 'person', label: t('subj_person') }, { value: 'product', label: t('subj_product') }], app.bgSubject || 'auto', (v) => { app.bgSubject = v; })),
    field(t('new_background'), segmented([{ value: '', label: t('bg_transparent') }, { value: '#ffffff', label: t('bg_white') }, { value: 'blur', label: t('bg_blur') }, { value: 'gradient', label: t('bg_gradient') }], app.bgReplace || '', (v) => { app.bgReplace = v || null; })),
    slider({ label: t('edge_softness'), min: 0, max: 8, value: app.bgFeather ?? 1, onInput: (v) => { app.bgFeather = v; } }),
    field(t('bg_engine'), select(bgEngines.map((e) => ({ value: e, label: e === 'auto' ? `${t('engine_auto')} → ${t(`engine_${ops.bgEngine(app.bgSubject)}`)}` : t(`engine_${e}`) })), app.settings.ai.bgEngine || 'auto', (v) => { app.settings.ai.bgEngine = v; saveSettings(); renderPanel(); })),
    field(t('fill_engine'), select(['auto', 'lama', 'cloud', 'fast'].map((e) => ({ value: e, label: e === 'auto' ? `${t('engine_auto')} → ${t(`engine_${ops.fillEngine()}`)}` : t(`engine_${e}`) })), app.settings.ai.fillEngine || 'auto', (v) => { app.settings.ai.fillEngine = v; saveSettings(); renderPanel(); }))));

  // Refinar a transparência.
  const hasAlpha = !!app.refineSource;
  el.append(section(t('refine_edges'),
    h('p', { class: 'hint' }, hasAlpha ? t('refine_hint') : t('refine_hint_none')),
    h('div', { class: 'row gap' },
      btn(t('brush_erase'), 'eraser', () => { app.tool = app.tool === 'alpha-erase' ? 'select' : 'alpha-erase'; updateCursor(); renderPanel(); }, `ghost grow ${app.tool === 'alpha-erase' ? 'active' : ''}`),
      btn(t('brush_restore'), 'brush', () => { if (!hasAlpha) return toast(t('refine_hint_none'), 'info'); app.tool = app.tool === 'alpha-restore' ? 'select' : 'alpha-restore'; updateCursor(); renderPanel(); }, `ghost grow ${app.tool === 'alpha-restore' ? 'active' : ''}`)),
    app.tool.startsWith('alpha') ? brushSliders() : null,
    h('div', { class: 'row gap' },
      btn(t('trim_transparent'), 'crop', () => { if (ops.trimToContent()) toast(t('trimmed'), 'ok'); else toast(t('nothing_to_trim'), 'info'); }, 'ghost grow'),
      btn(t('save_png'), 'download', () => emit('export-quick', { format: 'png' }), 'primary grow'))));

  // IA de texto livre.
  const prompt = h('input', { class: 'text', placeholder: t('ai_remove_placeholder') });
  el.append(section(t('ai_describe'),
    h('div', { class: 'row gap' }, prompt, btn(t('remove'), 'wand', () => { const q = prompt.value.trim(); if (q) run(() => ops.removeByQuery(q), t('object_removed')); }, 'primary')),
    h('p', { class: 'hint' }, ops.aiRole('vision') ? t('ai_using', ops.aiRole('vision').model) : t('need_ai_vision'))));

  localStatus(el);
}

function brushSliders() {
  return h('div', {},
    slider({ label: t('brush_size'), min: 2, max: 400, value: app.brush.size, onInput: (v) => { app.brush.size = v; requestRender(); } }),
    slider({ label: t('hardness'), min: 0, max: 100, value: Math.round(app.brush.hardness * 100), format: (v) => `${v}%`, onInput: (v) => { app.brush.hardness = v / 100; } }));
}

async function localStatus(el) {
  const box = h('div', { class: 'local-status' }, iconEl('cpu', 15), h('span', {}, t('local_ai_checking')));
  el.append(section(t('local_ai'), box,
    toggle(t('local_ai_enable'), app.settings.localAI, (v) => { app.settings.localAI = v; saveSettings(); renderPanel(); }, t('local_ai_hint'))));
  if (!app.settings.localAI) { box.lastChild.textContent = t('local_ai_off'); return; }
  try {
    const s = await LocalAI.status();
    const parts = ['birefnet', 'modnet', 'sam', 'lama'].map((k) => `${s[k] ? '✓' : '↓'} ${t(`engine_${k}`)}${s[k] ? '' : ` (${MODEL_SIZES[k]} MB)`}`);
    box.lastChild.innerHTML = '';
    box.lastChild.append(h('b', {}, s.webgpu ? t('gpu_on') : t('gpu_off')), h('br'), parts.join(' · '));
  } catch { box.lastChild.textContent = t('local_ai_unavailable'); }
}

function maskPanel(el) {
  const d = app.doc;
  const tools = [{ value: 'sam', icon: 'target', label: t('mt_sam') }, { value: 'brush', icon: 'brush', label: t('mt_brush') }, { value: 'erase', icon: 'eraser', label: t('mt_erase') }, { value: 'box', icon: 'scan', label: t('mt_box') }, { value: 'wand', icon: 'wand', label: t('mt_wand') }];
  el.append(h('div', { class: 'callout' }, iconEl('info', 16), h('span', {}, t(`mt_${app.maskTool}_hint`))));
  el.append(segmented(tools, app.maskTool, (v) => { app.maskTool = v; app.samPoints = []; updateCursor(); renderPanel(); requestRender(); }, 'tools5'));
  if (app.maskTool === 'brush' || app.maskTool === 'erase') el.append(brushSliders());
  if (app.maskTool === 'wand') {
    el.append(slider({ label: t('tolerance'), min: 1, max: 100, value: app.wandTolerance ?? 32, onInput: (v) => { app.wandTolerance = v; } }));
    el.append(toggle(t('contiguous'), app.wandContiguous !== false, (v) => { app.wandContiguous = v; }));
  }
  const area = app.mask ? maskArea(app.mask.data) : 0;
  const pct = area ? ((area / (d.width * d.height)) * 100).toFixed(1) : '0';
  const mOp = (fn) => { if (!app.mask) return; app.mask.data = fn(app.mask.data); app.samPoints = []; maskChanged(); renderPanel(); };
  const px = Math.max(2, Math.round(Math.max(d.width, d.height) / 300));
  el.append(section(`${t('selection')} · ${pct}%`,
    h('div', { class: 'grid3' },
      btn(t('grow'), 'plus', () => mOp((m) => growMask(m, d.width, d.height, px)), 'ghost sm'),
      btn(t('shrink'), 'minus', () => mOp((m) => growMask(m, d.width, d.height, -px)), 'ghost sm'),
      btn(t('smooth'), 'wavy', () => mOp((m) => featherMask(m, d.width, d.height, px)), 'ghost sm'),
      btn(t('invert'), 'contrast', () => mOp((m) => invertMask(m)), 'ghost sm'),
      btn(t('clear'), 'x', () => mOp((m) => m.fill(0)), 'ghost sm'),
      btn(t('new_object'), 'plus', () => { app.samPoints = []; renderPanel(); }, 'ghost sm'))));

  // Detecção por IA.
  const q = h('input', { class: 'text', placeholder: t('detect_placeholder') });
  const detList = h('div', { class: 'det-list' });
  const renderDets = () => {
    detList.innerHTML = '';
    for (const det of app.detections) {
      detList.append(h('label', { class: `det ${det.on ? 'on' : ''}` }, h('input', { type: 'checkbox', checked: det.on, onchange: (e) => { det.on = e.target.checked; requestRender(); renderDets(); } }), h('span', {}, `${det.id}. ${det.label}`)));
    }
    if (app.detections.length) detList.append(btn(t('add_to_selection'), 'plus', () => run(async () => {
      const sel = app.detections.filter((x) => x.on);
      if (!sel.length) throw new Error(t('nothing_selected'));
      const b = busy(t('selecting'));
      try { const m = await ops.masksForDetections(sel, b); ensureMask(); app.mask.data = app.mask.data.map((v, i) => Math.max(v, m[i])); maskChanged(); } finally { b.done(); }
      app.detections = app.detections.filter((x) => !x.on); requestRender();
    }), 'ghost full'));
  };
  renderDets();
  el.append(section(t('detect_ai'), h('div', { class: 'row gap' }, q, btn(t('detect'), 'scan', () => run(async () => { await ops.detectObjects(q.value.trim()); renderDets(); }), 'ghost')), detList,
    ops.aiRole('vision') ? null : h('p', { class: 'hint' }, t('need_ai_vision'))));

  const has = area > 0;
  el.append(h('div', { class: 'sticky-actions col' },
    app.maskKeep ? null : btn(t('remove_fill'), 'wand', () => run(async () => { const m = app.mask.data; exitMask(); app.maskKeep = false; await ops.fillMask(m); }, t('object_removed')), `primary full ${has ? '' : 'disabled'}`),
    h('div', { class: 'row gap' },
      btn(t('keep_selection'), 'scissors', () => { const m = featherMask(app.mask.data, d.width, d.height, 1); exitMask(); app.maskKeep = false; ops.cutoutMask(m, true); renderPanel(); toast(t('cutout_done'), 'ok'); }, `${app.maskKeep ? 'primary' : 'ghost'} grow`),
      btn(t('make_transparent'), 'eraser', () => { const m = featherMask(app.mask.data, d.width, d.height, 1); exitMask(); ops.cutoutMask(m, false); renderPanel(); }, 'ghost grow')),
    btn(t('cancel'), 'x', () => { exitMask(); app.maskKeep = false; app.detections = []; renderPanel(); requestRender(); }, 'ghost full')));
}

function applySignature() {
  const d = app.doc;
  d.base = ops.signature(app.sigOpts);
  d.baseVersion++; d.touch(); requestRender();
}

function signaturePanel(el) {
  const o = app.sigOpts;
  const upd = () => applySignature();
  el.append(h('div', { class: 'callout' }, iconEl('signature', 16), h('span', {}, t('sig_hint'))));
  el.append(slider({ label: t('sig_threshold'), min: 0, max: 100, value: o.threshold, onInput: (v) => { o.threshold = v; upd(); } }));
  el.append(slider({ label: t('sig_smooth'), min: 0, max: 100, value: o.smooth, onInput: (v) => { o.smooth = v; upd(); } }));
  el.append(slider({ label: t('sig_boost'), min: 0, max: 100, value: o.boost, onInput: (v) => { o.boost = v; upd(); } }));
  el.append(field(t('ink_color'), segmented([{ value: 'original', label: t('ink_original') }, { value: 'black', label: t('ink_black') }, { value: 'blue', label: t('ink_blue') }, { value: 'custom', label: t('ink_custom') }], o.ink, (v) => { o.ink = v; upd(); renderPanel(); })));
  if (o.ink === 'custom') el.append(colorRow(palette(), o.inkColor, (c) => { o.inkColor = c; upd(); }));
  el.append(h('div', { class: 'sticky-actions col' },
    btn(t('apply_and_trim'), 'check', () => { app.signatureMode = false; app.refineSource = app.signatureSource; ops.trimToContent(); emit('doc-changed'); renderPanel(); toast(t('signature_done'), 'ok'); }, 'primary full'),
    h('div', { class: 'row gap' },
      btn(t('apply'), 'check', () => { app.signatureMode = false; app.refineSource = app.signatureSource; emit('doc-changed'); renderPanel(); }, 'ghost grow'),
      btn(t('cancel'), 'x', () => { app.signatureMode = false; app.doc.undo(); requestRender(); renderPanel(); }, 'ghost grow'))));
}

// ---------- exportar ----------
function exportPanel(el) {
  const d = app.doc;
  const ex = app.settings.export;
  const fmt = FORMATS.find((f) => f.id === ex.format) || FORMATS[0];
  el.append(section(t('format'), h('div', { class: 'chips fmt' }, FORMATS.map((f) => h('button', { class: `chip ${f.id === ex.format ? 'on' : ''}`, onclick: () => { ex.format = f.id; saveSettings(); renderPanel(); } }, f.id.toUpperCase())))));
  el.append(h('p', { class: 'hint' }, t(`fmt_${fmt.id}`)));
  if (fmt.quality) el.append(slider({ label: t('quality'), min: 10, max: 100, value: ex.quality, format: (v) => `${v}%`, onInput: (v) => { ex.quality = v; }, onChange: () => saveSettings() }));
  const dims = h('output', { class: 'muted' });
  const updDims = () => { dims.textContent = `${Math.round((d.width * ex.scale) / 100)} × ${Math.round((d.height * ex.scale) / 100)} px`; };
  el.append(section(t('size'), slider({ label: t('scale'), min: 5, max: 400, value: ex.scale, reset: 100, format: (v) => `${v}%`, onInput: (v) => { ex.scale = v; updDims(); }, onChange: () => saveSettings() }), dims));
  updDims();
  if (!fmt.alpha) el.append(h('p', { class: 'hint' }, iconEl('info', 13), ' ', t('no_alpha_note')));
  el.append(h('div', { class: 'col gap' },
    btn(t('save_as'), 'save', () => emit('export', {}), 'primary full'),
    btn(t('copy_image'), 'copy', () => emit('copy'), 'ghost full'),
    btn(t('print'), 'printer', () => emit('print'), 'ghost full')));
  el.append(h('p', { class: 'hint' }, iconEl('shield', 13), ' ', t('original_safe')));
}
