// Seção Vinheta (Simples e Revelação): prontas com miniatura da própria foto,
// estilo, forma, centro arrastável e os ajustes finos.
import { app, emit } from './state.js';
import { t } from './i18n.js';
import { h, iconEl, slider, segmented, toggle, field, btn } from './ui.js';
import { makeCanvas, ctx2d, scaledCanvas } from './doc.js';
import { requestRender } from './stage.js';
import { VIG_DEFAULTS, VIG_PRESETS, VIG_STYLES, VIG_SHAPES, applyVignette } from './vignette.js';
import { target as editTarget } from './target.js';
import { gaussianRGBA } from './adjust.js';

const SHAPE_ICON = { oval: 'circle', circle: 'aperture', rect: 'square', hbars: 'menu', vbars: 'splitView' };
let sliding = false;

function cfg() { const d = editTarget(); return { ...VIG_DEFAULTS, ...(d.adjust.vig || {}) }; }
function set(patch, label = 'vignette') {
  const d = editTarget();
  if (!sliding) d.checkpoint(label);
  d.adjust = { ...d.adjust, vig: { ...cfg(), ...patch } };
  d.touch(); requestRender();
}
const done = () => { sliding = false; emit('doc-changed'); };

// Miniatura: a foto pequena com a vinheta aplicada.
let thumbSrc = null, thumbKey = null;
function preview(amount, vig) {
  const d = editTarget();
  if (thumbKey !== d.base) { thumbSrc = scaledCanvas(d.base, 96); thumbKey = d.base; }
  const c = makeCanvas(thumbSrc.width, thumbSrc.height);
  const x = ctx2d(c);
  x.drawImage(thumbSrc, 0, 0);
  const id = x.getImageData(0, 0, c.width, c.height);
  applyVignette({ width: c.width, height: c.height, data: id.data }, amount, vig, c.width / d.width, gaussianRGBA);
  x.putImageData(id, 0, 0);
  return c;
}

// Quadro onde se arrasta o centro da vinheta.
function centerPad(V, rerender) {
  const dot = h('span', { class: 'vig-dot' });
  const pad = h('div', { class: 'vig-pad', title: t('vig_center_hint') }, h('span', { class: 'vig-cross' }), dot);
  const place = (cx, cy) => { dot.style.left = `${50 + cx / 2}%`; dot.style.top = `${50 + cy / 2}%`; };
  place(V.cx, V.cy);
  const at = (e) => {
    const r = pad.getBoundingClientRect();
    const cx = Math.round(Math.max(-100, Math.min(100, ((e.clientX - r.left) / r.width - 0.5) * 200)));
    const cy = Math.round(Math.max(-100, Math.min(100, ((e.clientY - r.top) / r.height - 0.5) * 200)));
    place(cx, cy); set({ cx, cy }, 'vig-center'); sliding = true;
  };
  pad.onpointerdown = (e) => { pad.setPointerCapture(e.pointerId); at(e); pad.onpointermove = at; };
  pad.onpointerup = () => { pad.onpointermove = null; done(); };
  pad.ondblclick = () => { set({ cx: 0, cy: 0 }); done(); place(0, 0); rerender(); };
  return pad;
}

export function vignetteSection({ rerender, sliderRef } = {}) {
  const d = editTarget();
  const V = cfg();
  const amount = d.adjust.vignette || 0;
  const re = () => (rerender || app.hooks.renderPanel)?.();
  const sec = h('section', { class: 'psec vig-sec' }, h('h4', {}, t('vig_title')));
  // Prontas.
  sec.append(h('div', { class: 'vig-presets' }, VIG_PRESETS.map(([id, amt, conf]) => {
    const vig = { ...VIG_DEFAULTS, ...conf };
    const on = amount === amt && Object.entries(vig).every(([k, v]) => V[k] === v);
    return h('button', {
      class: `vig-preset ${on ? 'on' : ''}`, type: 'button', title: t(`vigp_${id}_hint`, t(`vigp_${id}`)),
      onclick: () => { d.checkpoint('vig-preset'); d.adjust = { ...d.adjust, vignette: amt, vig }; d.touch(); requestRender(); emit('doc-changed'); re(); },
    }, preview(amt, vig), h('span', {}, t(`vigp_${id}`)));
  })));
  const amountSl = slider({
    label: t('vig_amount'), min: -100, max: 100, value: amount, reset: 0, format: (v) => (v > 0 ? `+${v}` : `${v}`),
    onInput: (v) => { if (!sliding) { d.checkpoint('adj-vignette'); sliding = true; } d.adjust = { ...d.adjust, vignette: v, vig: d.adjust.vig || { ...VIG_DEFAULTS } }; d.touch(); requestRender(); },
    onChange: done,
  });
  if (sliderRef) sliderRef(amountSl);
  sec.append(amountSl);
  sec.append(field(t('vig_style'), segmented(VIG_STYLES.map((s) => ({ value: s, label: t(`vigs_${s}`) })), V.style, (v) => { set({ style: v }); done(); re(); }, 'vig-styles')));
  sec.append(h('p', { class: 'hint' }, t(`vigs_${V.style}_hint`)));
  sec.append(field(t('vig_shape'), segmented(VIG_SHAPES.map((s) => ({ value: s, label: t(`vigsh_${s}`), icon: SHAPE_ICON[s] })), V.shape, (v) => { set({ shape: v }); done(); re(); }, 'vig-shapes')));
  const sl = (key, label, min, max, reset, fmt) => slider({ label, min, max, value: V[key], reset, format: fmt || ((v) => `${v}`), onInput: (v) => { set({ [key]: v }, `vig-${key}`); sliding = true; }, onChange: done });
  sec.append(sl('mid', t('vig_mid'), 0, 100, 50));
  sec.append(sl('feather', t('vig_feather'), 0, 100, 50));
  if (V.shape === 'oval' || V.shape === 'rect') sec.append(sl('round', t('vig_round'), -100, 100, 0, (v) => (v > 0 ? `+${v}` : `${v}`)));
  if (V.style === 'highlight' || V.style === 'color') sec.append(sl('high', t('vig_high'), 0, 100, 0));
  if (V.shape !== 'circle') sec.append(sl('angle', t('vig_angle'), -90, 90, 0, (v) => `${v}°`));
  if (V.style === 'paint') sec.append(field(t('vig_color'), h('div', { class: 'row gap wrap' },
    ...['#000000', '#ffffff', '#7a3b10', '#0e2c5a', '#4a1a5c', '#b8860b'].map((c) => h('button', { class: `sw ${V.color === c ? 'on' : ''}`, type: 'button', style: `--c:${c}`, onclick: () => { set({ color: c }); done(); re(); } })),
    h('input', { type: 'color', class: 'color-in', value: V.color, title: t('recolor_custom'), oninput: (e) => { set({ color: e.target.value }, 'vig-color'); sliding = true; }, onchange: () => { done(); re(); } }))));
  sec.append(field(t('vig_center'), h('div', { class: 'vig-center' }, centerPad(V, re), h('small', { class: 'hint' }, t('vig_center_hint')))));
  sec.append(toggle(t('vig_invert'), !!V.invert, (v) => { set({ invert: v }); done(); re(); }, t('vig_invert_hint')));
  sec.append(btn(t('vig_reset'), 'refresh', () => { d.checkpoint('vig-reset'); const a = { ...d.adjust, vignette: 0 }; delete a.vig; d.adjust = a; d.touch(); requestRender(); emit('doc-changed'); re(); }, 'ghost full'));
  return sec;
}

export { iconEl };
