// Painel do modo Revelação: histograma, luz, cor, curva de tons, mixer de cores,
// gradação, detalhe, efeitos, máscaras locais e predefinições.
import { app, emit, on, saveSettings } from './state.js';
import { t } from './i18n.js';
import { h, iconEl, btn, iconBtn, slider, segmented, toggle, field, toast, modal } from './ui.js';
import { ADJUST_DEFAULTS, autoEnhance, curveLUT } from './adjust.js';
import { scaledCanvas, canvasData, makeCanvas, ctx2d } from './doc.js';
import { requestRender, toScreen, toImage, view } from './stage.js';
import { devDefaults, BANDS, BAND_COLORS, LOCAL_KEYS, DEV_PRESETS, presetAdjust, neutralWB, maskWeights, paramCurveLUT, IDENT } from './develop.js';

const RANGES = { exposure: [-100, 100], contrast: [-100, 100], highlights: [-100, 100], shadows: [-100, 100], whites: [-100, 100], blacks: [-100, 100], temperature: [-100, 100], tint: [-100, 100], vibrance: [-100, 100], saturation: [-100, 100], clarity: [-100, 100], sharpness: [0, 150], vignette: [-100, 100], grain: [0, 100] };
const fmt = (min) => (v) => (v > 0 && min < 0 ? `+${Math.round(v)}` : `${Math.round(v)}`);
const doc = () => app.doc;
const dev = () => (doc().adjust.dev ||= devDefaults());

// Um gesto (arrastar um controle) = uma entrada no desfazer.
let gesture = '';
function begin(label) {
  if (gesture === label) return;
  doc().checkpoint(label);
  gesture = label;
  app.sliding = true;
}
function end() {
  gesture = '';
  app.sliding = false;
  requestRender();
  emit('doc-changed');
  scheduleHisto();
}
function touched() { doc().touch(); requestRender(); }

function sl(label, get, set, { min = -100, max = 100, step = 1, reset = 0, cls = '', track, key } = {}) {
  const s = slider({
    label, min, max, step, value: get() ?? reset, reset, format: fmt(min),
    onInput: (v) => { begin(key || label); set(v); touched(); },
    onChange: () => end(),
  });
  if (cls) s.classList.add(...cls.split(' '));
  if (track) { s.classList.add('grad'); s.style.setProperty('--track', track); }
  refs.push(() => s.isConnected && s.set(get() ?? reset));
  return s;
}
let refs = [];
function refresh() { for (const r of refs) r(); scheduleHisto(); }

// Seções recolhíveis; o estado fica salvo.
function fold(id, title, ...children) {
  const open = (app.settings.devOpen ||= { light: true, color: true, presets: false });
  const det = h('details', { class: 'fold', open: open[id] !== false && (open[id] || ['light', 'color'].includes(id)), ontoggle: () => { open[id] = det.open; saveSettings(); } },
    h('summary', {}, h('span', {}, title), iconEl('chevronDown', 14)), h('div', { class: 'fold-body' }, ...children));
  return det;
}

// ---------- histograma ----------
let histoCanvas = null, histoTimer = 0;
function scheduleHisto() { clearTimeout(histoTimer); histoTimer = setTimeout(drawHisto, 90); }
function drawHisto() {
  const c = histoCanvas, d = doc();
  if (!c?.isConnected || !d) return;
  const pv = d.preview(app.sliding ? 1100 : 0);
  const sm = scaledCanvas(pv, 420);
  const px = ctx2d(sm).getImageData(0, 0, sm.width, sm.height).data;
  const R = new Uint32Array(256), G = new Uint32Array(256), B = new Uint32Array(256);
  let lo = 0, hi = 0, n = 0;
  for (let i = 0; i < px.length; i += 4) {
    if (px[i + 3] < 8) continue;
    R[px[i]]++; G[px[i + 1]]++; B[px[i + 2]]++; n++;
    const mx = Math.max(px[i], px[i + 1], px[i + 2]), mn = Math.min(px[i], px[i + 1], px[i + 2]);
    if (mx >= 254) hi++; if (mn <= 1 && mx <= 3) lo++;
  }
  const W = c.width, H = c.height;
  const x = c.getContext('2d');
  x.clearRect(0, 0, W, H);
  let peak = 1;
  for (let i = 2; i < 254; i++) peak = Math.max(peak, R[i], G[i], B[i]);
  x.globalCompositeOperation = 'lighter';
  for (const [arr, col] of [[R, 'rgba(255,69,58,.75)'], [G, 'rgba(48,209,88,.75)'], [B, 'rgba(10,132,255,.8)']]) {
    x.beginPath(); x.moveTo(0, H);
    for (let i = 0; i < 256; i++) x.lineTo((i / 255) * W, H - Math.min(1, arr[i] / peak) * (H - 4));
    x.lineTo(W, H); x.closePath(); x.fillStyle = col; x.fill();
  }
  x.globalCompositeOperation = 'source-over';
  const tri = (left, on2) => { x.beginPath(); if (left) { x.moveTo(3, 3); x.lineTo(13, 3); x.lineTo(3, 13); } else { x.moveTo(W - 3, 3); x.lineTo(W - 13, 3); x.lineTo(W - 3, 13); } x.closePath(); x.fillStyle = on2 ? (left ? '#0a84ff' : '#ff453a') : 'rgba(128,128,128,.45)'; x.fill(); };
  tri(true, lo / Math.max(1, n) > 0.002);
  tri(false, hi / Math.max(1, n) > 0.002);
  const info = c.parentElement?.querySelector('.histo-info');
  if (info) info.textContent = `${t('clip_shadows')} ${((lo / Math.max(1, n)) * 100).toFixed(1)}% · ${t('clip_highlights')} ${((hi / Math.max(1, n)) * 100).toFixed(1)}%`;
}
on('rendered', () => { if (histoCanvas?.isConnected && !app.sliding) scheduleHisto(); });

// ---------- balanço de branco ----------
const WB_PRESETS = [
  { id: 'as_shot', t: 0, i: 0 }, { id: 'daylight', t: 6, i: 2 }, { id: 'cloudy', t: 16, i: 4 }, { id: 'shade', t: 26, i: 6 },
  { id: 'tungsten', t: -46, i: 6 }, { id: 'fluorescent', t: -24, i: 22 }, { id: 'flash', t: 10, i: 0 },
];
function autoWB() {
  const sm = scaledCanvas(doc().base, 400);
  const px = ctx2d(sm).getImageData(0, 0, sm.width, sm.height).data;
  let r = 0, g = 0, b = 0, n = 0;
  for (let i = 0; i < px.length; i += 4) {
    const mx = Math.max(px[i], px[i + 1], px[i + 2]);
    // Mundo cinza, ignorando cores muito saturadas e extremos.
    if (px[i + 3] < 8 || mx < 20 || mx > 245 || mx - Math.min(px[i], px[i + 1], px[i + 2]) > 90) continue;
    r += px[i]; g += px[i + 1]; b += px[i + 2]; n++;
  }
  return n ? neutralWB([r / n, g / n, b / n]) : { temperature: 0, tint: 0 };
}

// ---------- curva de tons ----------
function curveEditor() {
  const D = dev();
  const S = 236;
  const c = h('canvas', { class: 'curve-ed', width: S * 2, height: S * 2, style: { width: `${S}px`, height: `${S}px` } });
  const ch = () => app.curveCh || 'rgb';
  const pts = () => D.curve[ch()];
  const draw = () => {
    const x = c.getContext('2d');
    const W = c.width;
    x.setTransform(1, 0, 0, 1, 0, 0);
    x.clearRect(0, 0, W, W);
    x.strokeStyle = 'rgba(128,128,128,.28)'; x.lineWidth = 1;
    for (let k = 1; k < 4; k++) { x.beginPath(); x.moveTo((W * k) / 4, 0); x.lineTo((W * k) / 4, W); x.moveTo(0, (W * k) / 4); x.lineTo(W, (W * k) / 4); x.stroke(); }
    x.strokeStyle = 'rgba(128,128,128,.45)'; x.setLineDash([6, 6]);
    x.beginPath(); x.moveTo(0, W); x.lineTo(W, 0); x.stroke(); x.setLineDash([]);
    const color = { rgb: getComputedStyle(document.body).getPropertyValue('--fg-bright').trim() || '#fff', r: '#ff453a', g: '#30d158', b: '#0a84ff' }[ch()];
    if (app.curveMode === 'param') {
      const lut = paramCurveLUT(D.pc);
      x.strokeStyle = color; x.lineWidth = 3;
      x.beginPath();
      for (let i = 0; i < 256; i++) { const px = (i / 255) * W, py = W - lut[i] * W; if (i) x.lineTo(px, py); else x.moveTo(px, py); }
      x.stroke();
      x.fillStyle = 'rgba(128,128,128,.6)';
      for (const s of [D.pc.s1, D.pc.s2, D.pc.s3]) x.fillRect((s / 100) * W - 1, W - 10, 3, 10);
      return;
    }
    const lut = curveLUT(pts());
    x.strokeStyle = color; x.lineWidth = 3;
    x.beginPath();
    for (let i = 0; i < 256; i++) { const px = (i / 255) * W, py = W - lut[i] * W; if (i) x.lineTo(px, py); else x.moveTo(px, py); }
    x.stroke();
    for (const [px, py] of pts()) { x.beginPath(); x.arc(px * W, W - py * W, 9, 0, Math.PI * 2); x.fillStyle = color; x.fill(); x.lineWidth = 3; x.strokeStyle = 'rgba(0,0,0,.5)'; x.stroke(); }
  };
  let dragI = -1;
  const pos = (e) => { const r = c.getBoundingClientRect(); return [Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)), Math.max(0, Math.min(1, 1 - (e.clientY - r.top) / r.height))]; };
  c.addEventListener('pointerdown', (e) => {
    if (app.curveMode === 'param') return;
    const [x, y] = pos(e);
    const P = pts();
    dragI = P.findIndex(([px, py]) => Math.hypot(px - x, py - y) < 0.05);
    begin(`curve-${ch()}`);
    if (dragI < 0) {
      const ny = curveLUT(P)[Math.round(x * 255)];
      P.push([x, ny]); P.sort((a, b) => a[0] - b[0]);
      dragI = P.findIndex((p) => p[0] === x);
    }
    c.setPointerCapture(e.pointerId);
    draw(); touched();
  });
  c.addEventListener('pointermove', (e) => {
    if (dragI < 0) return;
    const P = pts();
    let [x, y] = pos(e);
    const lo = dragI > 0 ? P[dragI - 1][0] + 0.01 : 0, hi = dragI < P.length - 1 ? P[dragI + 1][0] - 0.01 : 1;
    // Arrastar um ponto interno para fora da área o remove.
    const r = c.getBoundingClientRect();
    if (dragI > 0 && dragI < P.length - 1 && (e.clientY < r.top - 24 || e.clientY > r.bottom + 24)) { P.splice(dragI, 1); dragI = -1; draw(); touched(); return; }
    x = Math.max(lo, Math.min(hi, x));
    P[dragI] = [x, y];
    draw(); touched();
  });
  const up = () => { if (dragI >= -1 && gesture) end(); dragI = -1; };
  c.addEventListener('pointerup', up);
  c.addEventListener('dblclick', (e) => {
    const [x, y] = pos(e);
    const P = pts();
    const i = P.findIndex(([px, py]) => Math.hypot(px - x, py - y) < 0.05);
    if (i > 0 && i < P.length - 1) { begin('curve-del'); P.splice(i, 1); draw(); touched(); end(); }
  });
  draw();
  refs.push(() => c.isConnected && draw());
  c.redraw = draw;
  return c;
}

// ---------- rodas de cor ----------
function wheel(region, size = 92) {
  const G = dev().grade;
  const c = h('canvas', { class: 'cwheel', width: size * 2, height: size * 2, style: { width: `${size}px`, height: `${size}px` }, title: t('wheel_hint') });
  const R = size * 2 / 2 - 8;
  const draw = () => {
    const x = c.getContext('2d');
    const W = c.width, cx = W / 2;
    x.clearRect(0, 0, W, W);
    const cg = x.createConicGradient ? x.createConicGradient(-Math.PI / 2, cx, cx) : null;
    // Vermelho no topo, girando no sentido horário (igual à posição do marcador).
    if (cg) { for (let k = 0; k <= 12; k++) cg.addColorStop(k / 12, `hsl(${(k * 30) % 360} 90% 55%)`); x.fillStyle = cg; } else x.fillStyle = '#888';
    x.beginPath(); x.arc(cx, cx, R, 0, Math.PI * 2); x.fill();
    const rg = x.createRadialGradient(cx, cx, 0, cx, cx, R);
    rg.addColorStop(0, 'rgba(128,128,128,1)'); rg.addColorStop(1, 'rgba(128,128,128,0)');
    x.fillStyle = rg; x.beginPath(); x.arc(cx, cx, R, 0, Math.PI * 2); x.fill();
    const g = G[region];
    const a = ((g.h - 90) * Math.PI) / 180, rr = (g.s / 100) * R;
    const px = cx + Math.cos(a) * rr, py = cx + Math.sin(a) * rr;
    x.beginPath(); x.arc(px, py, 9, 0, Math.PI * 2); x.fillStyle = '#fff'; x.fill(); x.lineWidth = 3; x.strokeStyle = 'rgba(0,0,0,.6)'; x.stroke();
  };
  const set = (e) => {
    const r = c.getBoundingClientRect();
    const dx = (e.clientX - r.left) / r.width * c.width - c.width / 2, dy = (e.clientY - r.top) / r.height * c.height - c.height / 2;
    const g = G[region];
    g.h = Math.round(((Math.atan2(dy, dx) * 180) / Math.PI + 90 + 360) % 360);
    g.s = Math.round(Math.min(100, (Math.hypot(dx, dy) / R) * 100));
    draw(); touched();
  };
  c.addEventListener('pointerdown', (e) => { begin(`grade-${region}`); c.setPointerCapture(e.pointerId); set(e); c.dragging = true; });
  c.addEventListener('pointermove', (e) => { if (c.dragging) set(e); });
  c.addEventListener('pointerup', () => { c.dragging = false; end(); });
  c.addEventListener('dblclick', () => { begin('grade-reset'); G[region].s = 0; G[region].l = 0; draw(); touched(); end(); refresh(); });
  draw();
  refs.push(() => c.isConnected && draw());
  return c;
}

// ---------- máscaras locais ----------
const newMaskId = () => `m${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
function addMask(kind) {
  const D = dev();
  begin('mask-add');
  const base = { id: newMaskId(), kind, on: true, invert: false, amount: 100, adj: Object.fromEntries(LOCAL_KEYS.map((k) => [k, 0])) };
  if (kind === 'linear') Object.assign(base, { x0: 0.5, y0: 0.05, x1: 0.5, y1: 0.55 });
  if (kind === 'radial') Object.assign(base, { cx: 0.5, cy: 0.5, rx: 0.25, ry: 0.25, rot: 0, feather: 50 });
  if (kind === 'brush') Object.assign(base, { strokes: [] });
  // Sem ajuste a máscara não faz nada: começa com um pouco de exposição.
  base.adj.exposure = kind === 'linear' ? -30 : 25;
  D.masks.push(base);
  app.devMask = base.id;
  app.devMaskOverlay = true;
  touched(); end();
  app.hooks.renderPanel?.();
}
const curMask = () => doc()?.adjust.dev?.masks?.find((m) => m.id === app.devMask) || null;

// ---------- predefinições ----------
let presetState = null; // { pr, base, k }
function applyPreset(pr, k) {
  const d = doc();
  const base = presetState?.pr === pr ? presetState.base : structuredClone(d.adjust);
  if (presetState?.pr !== pr) { d.checkpoint(`preset-${pr.id || pr.name}`); presetState = { pr, base, k }; }
  presetState.k = k;
  const scaled = presetAdjust(pr, k, ADJUST_DEFAULTS);
  const out = structuredClone(base);
  for (const key of Object.keys(pr.a || {})) out[key] = scaled[key];
  out.dev = structuredClone(base.dev || devDefaults());
  for (const g of Object.keys(pr.dev || {})) out.dev[g] = scaled.dev[g];
  d.adjust = out;
  touched();
}
async function savePreset() {
  const d = doc();
  const name = await new Promise((resolve) => {
    const input = h('input', { class: 'text', maxlength: 50, placeholder: t('preset_name') });
    let done = false;
    const finish = (v) => { if (done) return; done = true; m.close(); resolve(v); };
    const m = modal({ title: t('preset_save'), body: field(t('preset_name'), input), footer: [btn(t('cancel'), '', () => finish(null), 'ghost'), btn(t('save'), 'save', () => finish(input.value.trim() || null), 'primary')], onClose: () => finish(null) });
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') finish(input.value.trim() || null); });
    setTimeout(() => input.focus(), 30);
  });
  if (!name) return;
  const a = {};
  for (const [k, v] of Object.entries(d.adjust)) if (k !== 'dev' && v) a[k] = v;
  const D = d.adjust.dev || devDefaults();
  const pr = { id: `u${Date.now().toString(36)}`, name, a, dev: { pc: D.pc, curve: D.curve, hsl: D.hsl, bw: D.bw, grade: D.grade, texture: D.texture, dehaze: D.dehaze } };
  (app.settings.devPresets ||= []).unshift(structuredClone(pr));
  saveSettings();
  toast(t('preset_saved', name), 'ok');
  app.hooks.renderPanel?.();
}

// Copiar e colar a revelação entre fotos.
export function copySettings() {
  const d = doc();
  if (!d) return;
  app.devClipboard = structuredClone({ adjust: d.adjust, filter: d.filter, filterStrength: d.filterStrength });
  toast(t('settings_copied'), 'ok');
}
export function pasteSettings() {
  const d = doc(), c = app.devClipboard;
  if (!d || !c) { toast(t('nothing_to_paste'), 'info'); return; }
  d.checkpoint('paste-settings');
  d.adjust = structuredClone(c.adjust);
  d.filter = c.filter; d.filterStrength = c.filterStrength;
  touched(); emit('doc-changed'); app.hooks.renderPanel?.();
  toast(t('settings_pasted'), 'ok');
}

export function setBeforeAfter(v) {
  app.beforeAfter = app.beforeAfter === v ? null : v;
  requestRender();
  app.hooks.renderPanel?.();
}

// ---------- painel ----------
export function developPanel(el) {
  const d = doc();
  const A = d.adjust;
  refs = [];
  const D = dev();
  const flat = (k, label = t(`adj_${k}`), extra = {}) => sl(label, () => A[k] || 0, (v) => { A[k] = v; }, { min: RANGES[k]?.[0] ?? -100, max: RANGES[k]?.[1] ?? 100, key: k, ...extra });
  const dv = (k, label, extra = {}) => sl(label, () => D[k], (v) => { D[k] = v; }, { key: k, ...extra });

  // Barra superior: antes/depois, cópia e redefinir.
  const ba = app.beforeAfter;
  el.append(h('div', { class: 'dev-bar' },
    h('div', { class: 'seg sm' },
      h('button', { class: `seg-btn ${ba === 'before' ? 'on' : ''}`, title: `${t('ba_before')} (\\)`, onclick: () => setBeforeAfter('before') }, iconEl('eye', 14)),
      h('button', { class: `seg-btn ${ba === 'split' ? 'on' : ''}`, title: `${t('ba_split')} (Shift+Y)`, onclick: () => setBeforeAfter('split') }, iconEl('splitView', 14)),
      h('button', { class: `seg-btn ${ba === 'side' ? 'on' : ''}`, title: `${t('ba_side')} (Y)`, onclick: () => setBeforeAfter('side') }, iconEl('layout', 14))),
    h('span', { class: 'grow' }),
    iconBtn('copy', `${t('copy_settings')} (Ctrl+Shift+C)`, () => copySettings(), 'sm'),
    iconBtn('paste', `${t('paste_settings')} (Ctrl+Shift+V)`, () => pasteSettings(), `sm ${app.devClipboard ? '' : 'disabled'}`),
    iconBtn('refresh', t('reset_all'), () => { d.checkpoint('reset-develop'); d.adjust = structuredClone(ADJUST_DEFAULTS); presetState = null; touched(); emit('doc-changed'); app.hooks.renderPanel?.(); }, 'sm')));

  // Histograma.
  histoCanvas = h('canvas', { class: 'histo', width: 560, height: 180 });
  el.append(h('div', { class: 'histo-box' }, histoCanvas, h('div', { class: 'row' },
    h('small', { class: 'histo-info mono' }, ''),
    h('span', { class: 'grow' }),
    h('button', { class: `chip xs ${app.clipView ? 'on' : ''}`, title: `${t('clip_view')} (J)`, onclick: () => { app.clipView = !app.clipView; requestRender(); app.hooks.renderPanel?.(); } }, t('clip_view')))));
  scheduleHisto();

  // Predefinições.
  const userPresets = app.settings.devPresets || [];
  const pbtn = (pr, label) => h('button', { class: `chip ${presetState?.pr === pr ? 'on' : ''}`, onclick: () => { applyPreset(pr, 1); emit('doc-changed'); app.hooks.renderPanel?.(); } }, label);
  el.append(fold('presets', t('dev_presets'),
    h('div', { class: 'chips wrap' }, DEV_PRESETS.map((pr) => pbtn(pr, t(`dp_${pr.id}`)))),
    userPresets.length ? h('div', { class: 'chips wrap user-presets' }, userPresets.map((pr) => h('span', { class: 'chip-group' }, pbtn(pr, pr.name), iconBtn('x', t('delete'), () => { app.settings.devPresets = userPresets.filter((x) => x !== pr); saveSettings(); app.hooks.renderPanel?.(); }, 'xs')))) : null,
    presetState ? sl(t('preset_amount'), () => Math.round(presetState.k * 100), (v) => applyPreset(presetState.pr, v / 100), { min: 0, max: 200, reset: 100, key: 'preset-amount' }) : null,
    btn(t('preset_save'), 'bookmark', () => savePreset(), 'ghost sm')));

  // Luz.
  el.append(fold('light', t('grp_light'),
    h('div', { class: 'row gap' },
      btn(t('auto_tone'), 'sparkles', () => {
        d.checkpoint('auto');
        const a = autoEnhance(canvasData(scaledCanvas(d.base, 800)));
        for (const k of ['exposure', 'contrast', 'highlights', 'shadows', 'whites', 'blacks']) A[k] = a[k];
        touched(); emit('doc-changed'); refresh();
      }, 'ghost sm grow')),
    flat('exposure'), flat('contrast'), flat('highlights'), flat('shadows'), flat('whites'), flat('blacks')));

  // Cor.
  const wbSel = h('select', { class: 'sel sm', onchange: (e) => {
    const v = e.target.value;
    d.checkpoint('wb');
    if (v === 'auto') Object.assign(A, autoWB());
    else { const p = WB_PRESETS.find((x) => x.id === v); if (p) { A.temperature = p.t; A.tint = p.i; } }
    touched(); emit('doc-changed'); refresh();
  } }, h('option', { value: '' }, t('wb_custom')), h('option', { value: 'auto' }, t('wb_auto')), WB_PRESETS.map((p) => h('option', { value: p.id }, t(`wb_${p.id}`))));
  el.append(fold('color', t('grp_color'),
    h('div', { class: 'row gap' },
      h('span', { class: 'muted small' }, t('white_balance')), h('span', { class: 'grow' }), wbSel,
      iconBtn('pipette', `${t('wb_picker')} (W)`, () => { app.wbPick = !app.wbPick; app.hooks.updateCursor?.(); app.hooks.renderPanel?.(); }, `sm ${app.wbPick ? 'on accent' : ''}`)),
    app.wbPick ? h('p', { class: 'hint small' }, t('wb_picker_hint')) : null,
    flat('temperature', t('adj_temperature'), { track: 'linear-gradient(90deg,#3a7bd5,#d8d8d8,#f2b33d)' }),
    flat('tint', t('adj_tint'), { track: 'linear-gradient(90deg,#34c759,#d8d8d8,#d03cc6)' }),
    flat('vibrance'), flat('saturation')));

  // Curva de tons.
  const mode = app.curveMode || 'point';
  const curveBox = h('div', { class: 'curve-box' });
  const buildCurve = () => {
    curveBox.replaceChildren(
      h('div', { class: 'row gap' },
        segmented([{ value: 'param', label: t('curve_param') }, { value: 'point', label: t('curve_point') }], app.curveMode || 'point', (v) => { app.curveMode = v; buildCurve(); }, 'sm'),
        h('span', { class: 'grow' }),
        (app.curveMode || 'point') === 'point' ? segmented(['rgb', 'r', 'g', 'b'].map((c) => ({ value: c, label: c.toUpperCase() })), app.curveCh || 'rgb', (v) => { app.curveCh = v; buildCurve(); }, 'sm ch') : null),
      curveEditor(),
      (app.curveMode || 'point') === 'param'
        ? h('div', {}, ['highlights', 'lights', 'darks', 'shadows'].map((k) => sl(t(`pc_${k}`), () => D.pc[k], (v) => { D.pc[k] = v; curveBox.querySelector('canvas')?.redraw?.(); }, { key: `pc-${k}` })),
          ['s1', 's2', 's3'].map((k, i) => sl(`${t('pc_split')} ${i + 1}`, () => D.pc[k], (v) => { D.pc[k] = Math.max(i ? D.pc[['s1', 's2'][i - 1]] + 5 : 5, Math.min(i < 2 ? D.pc[['s2', 's3'][i]] - 5 : 95, v)); curveBox.querySelector('canvas')?.redraw?.(); }, { min: 5, max: 95, reset: [25, 50, 75][i], key: `pc-${k}`, cls: 'compact' })))
        : h('div', { class: 'row gap' }, h('small', { class: 'hint grow' }, t('curve_hint')), btn(t('reset'), 'refresh', () => { begin('curve-reset'); D.curve[app.curveCh || 'rgb'] = IDENT.map((p) => [...p]); touched(); end(); buildCurve(); }, 'ghost xs')));
  };
  void mode;
  buildCurve();
  el.append(fold('curve', t('tone_curve'), curveBox));

  // Mixer de cores / P&B.
  const mixBox = h('div');
  const buildMix = () => {
    const tab = app.hslTab || 'hue';
    const sliders = D.bw.on
      ? BANDS.map((b, i) => sl(t(`band_${b}`), () => D.bw.mix[i], (v) => { D.bw.mix[i] = v; }, { key: `bw-${b}`, track: `linear-gradient(90deg,#111,${BAND_COLORS[i]},#eee)` }))
      : BANDS.map((b, i) => sl(t(`band_${b}`), () => D.hsl[tab][i], (v) => { D.hsl[tab][i] = v; }, {
        key: `hsl-${tab}-${b}`,
        track: tab === 'hue' ? `linear-gradient(90deg,${BAND_COLORS[(i + 7) % 8]},${BAND_COLORS[i]},${BAND_COLORS[(i + 1) % 8]})` : tab === 'sat' ? `linear-gradient(90deg,#888,${BAND_COLORS[i]})` : `linear-gradient(90deg,#111,${BAND_COLORS[i]},#fff)`,
      }));
    mixBox.replaceChildren(
      toggle(t('bw_mode'), D.bw.on, (v) => { begin('bw'); D.bw.on = v; touched(); end(); buildMix(); }, t('bw_mode_hint')),
      D.bw.on ? null : segmented([{ value: 'hue', label: t('hsl_hue') }, { value: 'sat', label: t('hsl_sat') }, { value: 'lum', label: t('hsl_lum') }], tab, (v) => { app.hslTab = v; buildMix(); }, 'sm'),
      ...sliders,
      btn(t('reset'), 'refresh', () => { begin('mix-reset'); if (D.bw.on) D.bw.mix = devDefaults().bw.mix; else D.hsl[tab] = Array(8).fill(0); touched(); end(); buildMix(); }, 'ghost xs'));
  };
  buildMix();
  el.append(fold('mixer', D.bw.on ? t('bw_mix') : t('color_mixer'), mixBox));

  // Gradação de cores.
  const G = D.grade;
  const wl = (k) => h('div', { class: 'wheel-cell' }, h('small', {}, t(`grade_${k}`)), wheel(k, k === 'global' ? 120 : 84),
    sl(t('grade_lum'), () => G[k].l, (v) => { G[k].l = v; }, { key: `gl-${k}`, cls: 'compact' }));
  el.append(fold('grading', t('color_grading'),
    h('div', { class: 'wheels' }, wl('shadows'), wl('mids'), wl('highs')),
    h('div', { class: 'wheels one' }, wl('global')),
    sl(t('grade_blend'), () => G.blend, (v) => { G.blend = v; }, { min: 0, max: 100, reset: 50, key: 'g-blend' }),
    sl(t('grade_balance'), () => G.balance, (v) => { G.balance = v; }, { key: 'g-balance' })));

  // Detalhe.
  el.append(fold('detail', t('grp_detail'),
    h('h5', {}, t('sharpening')),
    flat('sharpness', t('sharp_amount'), { min: 0, max: 150 }),
    dv('sharpRadius', t('sharp_radius'), { min: 5, max: 30, reset: 10 }),
    dv('sharpDetail', t('sharp_detail'), { min: 0, max: 100, reset: 25 }),
    dv('sharpMask', t('sharp_masking'), { min: 0, max: 100 }),
    h('h5', {}, t('noise_reduction')),
    dv('nrLum', t('nr_lum'), { min: 0, max: 100 }),
    dv('nrColor', t('nr_color'), { min: 0, max: 100 })));

  // Efeitos.
  el.append(fold('effects', t('grp_effects'),
    dv('texture', t('texture')), flat('clarity'), dv('dehaze', t('dehaze')),
    h('h5', {}, t('vignette_postcrop')),
    flat('vignette', t('amount')),
    dv('vigMid', t('vig_mid'), { min: 0, max: 100, reset: 50 }),
    dv('vigRound', t('vig_round')),
    dv('vigFeather', t('vig_feather'), { min: 0, max: 100, reset: 50 }),
    dv('vigHigh', t('vig_high'), { min: 0, max: 100 }),
    h('h5', {}, t('grain')),
    flat('grain', t('amount'), { min: 0, max: 100 }),
    dv('grainSize', t('grain_size'), { min: 0, max: 100, reset: 25 }),
    dv('grainRough', t('grain_rough'), { min: 0, max: 100, reset: 50 })));

  // Máscaras.
  const masks = D.masks;
  const cm = curMask();
  const kindIcon = { linear: 'gradientLinear', radial: 'gradientRadial', brush: 'brush' };
  el.append(fold('masks', `${t('local_masks')}${masks.length ? ` (${masks.length})` : ''}`,
    h('div', { class: 'row gap wrap' },
      btn(t('mask_linear'), 'gradientLinear', () => addMask('linear'), 'ghost sm'),
      btn(t('mask_radial'), 'gradientRadial', () => addMask('radial'), 'ghost sm'),
      btn(t('mask_brush'), 'brush', () => addMask('brush'), 'ghost sm')),
    masks.length ? h('div', { class: 'mask-list' }, masks.map((m, i) => h('div', { class: `mask-row ${m.id === app.devMask ? 'on' : ''}` },
      h('button', { class: 'mask-pick', onclick: () => { app.devMask = app.devMask === m.id ? null : m.id; requestRender(); app.hooks.renderPanel?.(); } },
        iconEl(kindIcon[m.kind], 15), h('span', {}, `${t(`mask_${m.kind}`)} ${i + 1}`)),
      iconBtn(m.on === false ? 'eyeOff' : 'eye', t('mask_toggle'), () => { begin('mask-toggle'); m.on = m.on === false; touched(); end(); app.hooks.renderPanel?.(); }, 'xs'),
      iconBtn('trash', t('delete'), () => { begin('mask-del'); D.masks.splice(i, 1); if (app.devMask === m.id) app.devMask = null; touched(); end(); app.hooks.renderPanel?.(); }, 'xs')))) : h('p', { class: 'hint small' }, t('masks_empty')),
    cm ? h('div', { class: 'mask-edit' },
      h('div', { class: 'row gap wrap' },
        toggle(t('mask_overlay'), !!app.devMaskOverlay, (v) => { app.devMaskOverlay = v; requestRender(); }, '(O)'),
        toggle(t('mask_invert'), !!cm.invert, (v) => { begin('mask-invert'); cm.invert = v; touched(); end(); })),
      cm.kind === 'brush' ? h('div', {},
        h('p', { class: 'hint small' }, t('mask_brush_hint')),
        sl(t('brush_size'), () => Math.round((app.devBrush?.size ?? 0.06) * 1000), (v) => { (app.devBrush ||= {}).size = v / 1000; }, { min: 5, max: 300, reset: 60, key: 'brush-size' }),
        sl(t('brush_feather'), () => app.devBrush?.feather ?? 50, (v) => { (app.devBrush ||= {}).feather = v; }, { min: 0, max: 100, reset: 50, key: 'brush-feather' }),
        sl(t('brush_flow'), () => Math.round((app.devBrush?.flow ?? 1) * 100), (v) => { (app.devBrush ||= {}).flow = v / 100; }, { min: 5, max: 100, reset: 100, key: 'brush-flow' }),
        toggle(t('brush_erase'), !!app.devBrush?.erase, (v) => { (app.devBrush ||= {}).erase = v; }, 'Alt')) : null,
      cm.kind === 'radial' ? sl(t('mask_feather'), () => cm.feather, (v) => { cm.feather = v; }, { min: 0, max: 100, reset: 50, key: 'mask-feather' }) : null,
      sl(t('amount'), () => cm.amount, (v) => { cm.amount = v; }, { min: 0, max: 200, reset: 100, key: 'mask-amount' }),
      LOCAL_KEYS.map((k) => sl(t(k === 'dehaze' ? 'dehaze' : `adj_${k}`), () => cm.adj[k], (v) => { cm.adj[k] = v; }, { key: `m-${k}` }))) : null));

  el.append(h('p', { class: 'hint small' }, t('dblclick_reset')));
  // Abre a seção de máscaras quando há uma selecionada.
  if (cm) el.querySelectorAll('details.fold').forEach((f) => { if (f.querySelector('.mask-edit')) f.open = true; });
}

// ---------- palco: conta-gotas, alças das máscaras, sobreposições ----------
let mdrag = null;
function maskHandles(m) {
  const d = doc();
  const W = d.width, H = d.height;
  if (m.kind === 'linear') {
    return [
      { id: 'p0', x: m.x0 * W, y: m.y0 * H }, { id: 'p1', x: m.x1 * W, y: m.y1 * H },
      { id: 'mid', x: ((m.x0 + m.x1) / 2) * W, y: ((m.y0 + m.y1) / 2) * H },
    ];
  }
  if (m.kind === 'radial') {
    return [
      { id: 'c', x: m.cx * W, y: m.cy * H },
      { id: 'rx', x: (m.cx + m.rx) * W, y: m.cy * H }, { id: 'rx2', x: (m.cx - m.rx) * W, y: m.cy * H },
      { id: 'ry', x: m.cx * W, y: (m.cy - m.ry) * H }, { id: 'ry2', x: m.cx * W, y: (m.cy + m.ry) * H },
    ];
  }
  return [];
}
const devActive = () => app.mode === 'edit' && app.panel === 'adjust' && app.settings.editorMode === 'develop';

export function devPointer(phase, ix, iy, e, sx, sy) {
  if (!devActive()) return false;
  const d = doc();
  if (phase === 'down' && app.wbPick) {
    const s = scaledCanvas(d.base, 1600);
    const k = s.width / d.width;
    const x0 = Math.max(0, Math.round(ix * k) - 2), y0 = Math.max(0, Math.round(iy * k) - 2);
    const px = ctx2d(s).getImageData(x0, y0, 5, 5).data;
    let r = 0, g = 0, b = 0, n = 0;
    for (let i = 0; i < px.length; i += 4) { r += px[i]; g += px[i + 1]; b += px[i + 2]; n++; }
    d.checkpoint('wb-pick');
    Object.assign(d.adjust, neutralWB([r / n, g / n, b / n]));
    app.wbPick = false;
    touched(); emit('doc-changed'); refresh(); app.hooks.updateCursor?.(); app.hooks.renderPanel?.();
    return true;
  }
  const m = curMask();
  if (!m) return false;
  if (phase === 'down') {
    if (m.kind === 'brush') {
      begin('mask-paint');
      const b = app.devBrush || {};
      const stroke = { points: [[ix / d.width, iy / d.height]], size: b.size ?? 0.06, feather: b.feather ?? 50, flow: b.flow ?? 1, erase: !!b.erase || e.altKey };
      m.strokes.push(stroke);
      mdrag = { kind: 'paint', stroke };
      touched();
      return true;
    }
    const hit = maskHandles(m).find((hd) => { const [hx, hy] = toScreen(hd.x, hd.y); return Math.hypot(hx - sx, hy - sy) < 12; });
    if (!hit) return false;
    begin('mask-move');
    mdrag = { kind: 'handle', id: hit.id, ix, iy, snap: structuredClone(m) };
    return true;
  }
  if (!mdrag) return false;
  if (phase === 'move') {
    const W = d.width, H = d.height;
    if (mdrag.kind === 'paint') {
      const pts = mdrag.stroke.points;
      const [lx, ly] = pts[pts.length - 1];
      if (Math.hypot(ix / W - lx, iy / H - ly) * Math.max(W, H) * view.zoom > 3) pts.push([ix / W, iy / H]);
      touched();
      return true;
    }
    const s = mdrag.snap, dx = (ix - mdrag.ix) / W, dy = (iy - mdrag.iy) / H;
    if (m.kind === 'linear') {
      if (mdrag.id === 'p0') { m.x0 = s.x0 + dx; m.y0 = s.y0 + dy; }
      else if (mdrag.id === 'p1') { m.x1 = s.x1 + dx; m.y1 = s.y1 + dy; }
      else { m.x0 = s.x0 + dx; m.y0 = s.y0 + dy; m.x1 = s.x1 + dx; m.y1 = s.y1 + dy; }
    } else if (m.kind === 'radial') {
      if (mdrag.id === 'c') { m.cx = s.cx + dx; m.cy = s.cy + dy; }
      else if (mdrag.id.startsWith('rx')) m.rx = Math.max(0.01, Math.abs(ix / W - s.cx));
      else m.ry = Math.max(0.01, Math.abs(iy / H - s.cy));
      if (e.shiftKey && mdrag.id !== 'c') { const r = mdrag.id.startsWith('rx') ? m.rx * W : m.ry * H; m.rx = r / W; m.ry = r / H; }
    }
    touched();
    return true;
  }
  if (phase === 'up') { mdrag = null; end(); return true; }
  return false;
}

export function devCursor(ix, iy, sx, sy) {
  if (!devActive()) return '';
  if (app.wbPick) return 'crosshair';
  const m = curMask();
  if (!m) return '';
  if (m.kind === 'brush') return 'crosshair';
  return maskHandles(m).some((hd) => { const [hx, hy] = toScreen(hd.x, hd.y); return Math.hypot(hx - sx, hy - sy) < 12; }) ? 'move' : '';
}

// Em coordenadas da imagem (depois da foto): realces/sombras cortados e a máscara.
const ovCache = { clip: null, clipKey: null, mask: null, maskKey: '' };
export function devImageOverlay(ctx, pv, W, H) {
  if (app.mode !== 'edit') return;
  if (app.clipView) {
    if (ovCache.clipKey !== pv) {
      const sm = scaledCanvas(pv, 900);
      const id = ctx2d(sm).getImageData(0, 0, sm.width, sm.height);
      const p = id.data;
      for (let i = 0; i < p.length; i += 4) {
        const mx = Math.max(p[i], p[i + 1], p[i + 2]);
        if (mx >= 254) { p[i] = 255; p[i + 1] = 40; p[i + 2] = 40; p[i + 3] = 220; }
        else if (mx <= 3) { p[i] = 30; p[i + 1] = 110; p[i + 2] = 255; p[i + 3] = 220; }
        else p[i + 3] = 0;
      }
      const c = makeCanvas(sm.width, sm.height); ctx2d(c).putImageData(id, 0, 0);
      ovCache.clip = c; ovCache.clipKey = pv;
    }
    ctx.drawImage(ovCache.clip, 0, 0, W, H);
  }
  const m = devActive() && app.devMaskOverlay ? curMask() : null;
  if (m) {
    const k = Math.min(1, 480 / Math.max(W, H));
    const w = Math.max(1, Math.round(W * k)), hh = Math.max(1, Math.round(H * k));
    const key = `${JSON.stringify(m)}|${w}x${hh}`;
    if (ovCache.maskKey !== key) {
      const wts = maskWeights(m, w, hh);
      const c = makeCanvas(w, hh); const x = ctx2d(c); const id = x.createImageData(w, hh);
      for (let i = 0; i < wts.length; i++) { id.data[i * 4] = 255; id.data[i * 4 + 1] = 45; id.data[i * 4 + 2] = 85; id.data[i * 4 + 3] = wts[i] * 150; }
      x.putImageData(id, 0, 0);
      ovCache.mask = c; ovCache.maskKey = key;
    }
    ctx.drawImage(ovCache.mask, 0, 0, W, H);
  }
}

// Em pixels de tela: alças das máscaras e o pincel.
export function devScreenOverlay(ctx, pointer) {
  if (!devActive()) return;
  const m = curMask();
  if (!m) return;
  const d = doc();
  const accent = getComputedStyle(document.body).getPropertyValue('--accent').trim() || '#8b9cff';
  ctx.save();
  ctx.lineWidth = 1.5;
  if (m.kind === 'linear') {
    const [x0, y0] = toScreen(m.x0 * d.width, m.y0 * d.height), [x1, y1] = toScreen(m.x1 * d.width, m.y1 * d.height);
    const dx = x1 - x0, dy = y1 - y0, L = Math.hypot(dx, dy) || 1;
    const nx = -dy / L * 2000, ny = dx / L * 2000;
    for (const [px, py, dash] of [[x0, y0, false], [x1, y1, false], [(x0 + x1) / 2, (y0 + y1) / 2, true]]) {
      ctx.beginPath(); ctx.setLineDash(dash ? [6, 5] : []);
      ctx.moveTo(px - nx, py - ny); ctx.lineTo(px + nx, py + ny);
      ctx.strokeStyle = 'rgba(0,0,0,.55)'; ctx.lineWidth = 3; ctx.stroke();
      ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.3; ctx.stroke();
    }
    ctx.setLineDash([]);
  } else if (m.kind === 'radial') {
    const [cx, cy] = toScreen(m.cx * d.width, m.cy * d.height);
    const rx = m.rx * d.width * view.zoom, ry = m.ry * d.height * view.zoom;
    ctx.beginPath(); ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(0,0,0,.55)'; ctx.lineWidth = 3; ctx.stroke(); ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.3; ctx.stroke();
    const fe = (m.feather ?? 50) / 100;
    ctx.setLineDash([5, 5]); ctx.beginPath(); ctx.ellipse(cx, cy, rx * (1 - fe), ry * (1 - fe), 0, 0, Math.PI * 2); ctx.stroke(); ctx.setLineDash([]);
  } else if (m.kind === 'brush' && pointer?.inside) {
    const r = ((app.devBrush?.size ?? 0.06) * d.width / 2) * view.zoom;
    ctx.beginPath(); ctx.arc(pointer.x, pointer.y, Math.max(2, r), 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(0,0,0,.6)'; ctx.lineWidth = 2.5; ctx.stroke(); ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.2; ctx.stroke();
    const fe = (app.devBrush?.feather ?? 50) / 100;
    ctx.setLineDash([4, 4]); ctx.beginPath(); ctx.arc(pointer.x, pointer.y, Math.max(1, r * (1 - fe * 0.5)), 0, Math.PI * 2); ctx.stroke(); ctx.setLineDash([]);
  }
  for (const hd of maskHandles(m)) {
    const [hx, hy] = toScreen(hd.x, hd.y);
    ctx.beginPath(); ctx.arc(hx, hy, hd.id === 'c' || hd.id === 'mid' ? 7 : 5.5, 0, Math.PI * 2);
    ctx.fillStyle = hd.id === 'c' || hd.id === 'mid' ? accent : '#fff'; ctx.fill();
    ctx.strokeStyle = 'rgba(0,0,0,.6)'; ctx.lineWidth = 2; ctx.stroke();
  }
  ctx.restore();
}

export function devKey(e) {
  if (app.mode !== 'edit' || app.settings.editorMode !== 'develop') return false;
  const k = e.key;
  if (k === '\\') { setBeforeAfter('before'); return true; }
  if (k === 'y' || k === 'Y') { setBeforeAfter(e.shiftKey ? 'split' : 'side'); return true; }
  if (k === 'j' || k === 'J') { app.clipView = !app.clipView; requestRender(); app.hooks.renderPanel?.(); return true; }
  if (app.panel !== 'adjust') return false;
  if (k === 'w' || k === 'W') { app.wbPick = !app.wbPick; app.hooks.updateCursor?.(); app.hooks.renderPanel?.(); return true; }
  if ((k === 'o' || k === 'O') && curMask()) { app.devMaskOverlay = !app.devMaskOverlay; requestRender(); app.hooks.renderPanel?.(); return true; }
  return false;
}

Object.assign(app.hooks, { devPointer, devCursor, devImageOverlay, devScreenOverlay, devKey });
void toImage;
