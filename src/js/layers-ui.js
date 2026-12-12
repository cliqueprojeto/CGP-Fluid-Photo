// Painel Camadas: cada elemento sobre a foto (imagem, texto, desenho, forma,
// figurinha) é uma camada, com miniatura, visibilidade, trava, opacidade e modo
// de mesclagem; a foto é a camada Fundo. Dá para reordenar arrastando, mesclar,
// achatar e criar camadas de arquivos, da área de transferência ou da seleção.
import { app, emit } from './state.js';
import { t, tn } from './i18n.js';
import { h, iconEl, iconBtn, btn, slider, select, toggle, toast, showError, confirmDialog } from './ui.js';
import { makeCanvas, ctx2d, canvasData } from './doc.js';
import { drawObject, bbox, newId } from './objects.js';
import { activeLayer } from './target.js';
import { requestRender } from './stage.js';
import { addSticker } from './panels.js';
import { animSection } from './anim-ui.js';

export const BLEND_MODES = ['normal', 'multiply', 'screen', 'overlay', 'darken', 'lighten', 'color-dodge', 'color-burn', 'hard-light', 'soft-light', 'difference', 'exclusion', 'hue', 'saturation', 'color', 'luminosity'];
const TYPE_ICON = { pen: 'pen', highlighter: 'highlighter', line: 'line', arrow: 'arrow', rect: 'square', ellipse: 'circle', text: 'type', counter: 'hash', blur: 'blur', pixelate: 'pixelate', sticker: 'image', spotlight: 'eye', balloon: 'balloon' };

const rerender = () => app.hooks.renderPanel?.();
const changed = () => { app.doc.touch(); emit('doc-changed'); requestRender(); rerender(); };

export function layerName(o) {
  if (o.name) return o.name;
  if (o.type === 'text') return o.text?.split('\n')[0]?.slice(0, 40) || t('tool_text');
  if (o.type === 'counter') return `${t('tool_counter')} ${o.n}`;
  if (o.type === 'sticker') return o.label || t('layer_image');
  return t(`tool_${o.type}`, o.type);
}

function thumb(o, d) {
  const tw = 46, th = Math.max(20, Math.min(46, Math.round(46 * d.height / d.width)));
  const c = makeCanvas(tw, th);
  const x = ctx2d(c);
  const k = tw / d.width;
  x.save(); x.scale(k, k);
  try { if (o) drawObject(x, { ...o, hidden: false, blend: 'normal' }, d.base, () => {}, 1); else x.drawImage(d.base, 0, 0); } catch { /* miniatura opcional */ }
  x.restore();
  return c;
}

// Desenha só esta camada (ou estas) num canvas do tamanho da foto.
function rasterize(objs, d) {
  const c = makeCanvas(d.width, d.height);
  const x = ctx2d(c);
  for (const o of objs) drawObject(x, { ...o, hidden: false }, d.base, () => {}, 1);
  return c;
}
// Recorta o que tem pixel visível e devolve uma camada de imagem no lugar.
function toImageLayer(canvas, name, at = null) {
  const d = app.doc;
  const id = canvasData(canvas).data;
  let x0 = d.width, y0 = d.height, x1 = -1, y1 = -1;
  for (let y = 0; y < d.height; y++) for (let x = 0; x < d.width; x++) if (id[(y * d.width + x) * 4 + 3] > 2) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  if (x1 < 0) return null;
  const w = x1 - x0 + 1, hh = y1 - y0 + 1;
  const crop = makeCanvas(w, hh);
  ctx2d(crop).drawImage(canvas, x0, y0, w, hh, 0, 0, w, hh);
  return { id: newId(), type: 'sticker', src: crop.toDataURL('image/png'), x: x0, y: y0, w, h: hh, rot: 0, opacity: 1, label: name, name, ...(at || {}) };
}

function mergeDown(o) {
  const d = app.doc;
  const i = d.objects.indexOf(o);
  if (i <= 0) return mergeIntoBase(o);
  const below = d.objects[i - 1];
  d.checkpoint('merge-down');
  const layer = toImageLayer(rasterize([below, o], d), layerName(below));
  d.objects.splice(i - 1, 2, ...(layer ? [layer] : []));
  app.selected = layer?.id || null;
  changed();
}
function mergeIntoBase(o) {
  const d = app.doc;
  const c = makeCanvas(d.width, d.height);
  const x = ctx2d(c);
  x.drawImage(d.base, 0, 0);
  drawObject(x, { ...o, hidden: false }, d.base, () => {}, 1);
  d.setBase(c, 'merge-base');
  d.objects = d.objects.filter((ob) => ob !== o);
  app.selected = null;
  changed();
}

async function importLayer() {
  const files = await window.prisma.fs.open({ title: t('layer_add_image') });
  for (const p of files || []) {
    try {
      const bytes = await window.prisma.fs.read(p);
      const im = new Image(); im.src = URL.createObjectURL(new Blob([bytes])); await im.decode();
      const c = makeCanvas(im.naturalWidth, im.naturalHeight); ctx2d(c).drawImage(im, 0, 0);
      const d = app.doc;
      // Entra cabendo na foto, centralizada.
      const k = Math.min(1, (d.width * 0.8) / c.width, (d.height * 0.8) / c.height);
      const w = c.width * k, hh = c.height * k;
      addSticker(c.toDataURL('image/png'), c.width / c.height, [d.width / 2, d.height / 2], p.split(/[\\/]/).pop(), { w, h: hh, x: (d.width - w) / 2, y: (d.height - hh) / 2, name: p.split(/[\\/]/).pop() });
    } catch (err) { showError(err, t('layer_add_image')); }
  }
  rerender();
}
async function pasteLayer() {
  try {
    const r = await window.prisma.clip.readImage();
    if (!r) { toast(t('clipboard_empty'), 'info'); return; }
    // Um arquivo copiado vem como caminho; uma imagem copiada, como bytes.
    const bytes = r.path ? await window.prisma.fs.read(r.path) : r;
    const im = new Image(); im.src = URL.createObjectURL(new Blob([bytes])); await im.decode();
    const c = makeCanvas(im.naturalWidth, im.naturalHeight); ctx2d(c).drawImage(im, 0, 0);
    const d = app.doc;
    const k = Math.min(1, (d.width * 0.8) / c.width, (d.height * 0.8) / c.height);
    const w = c.width * k, hh = c.height * k;
    addSticker(c.toDataURL('image/png'), c.width / c.height, null, t('layer_pasted'), { w, h: hh, x: (d.width - w) / 2, y: (d.height - hh) / 2, name: t('layer_pasted') });
    rerender();
  } catch (err) { showError(err); }
}
export function layerFromSelection() {
  const d = app.doc;
  const m = app.mask;
  if (!m || m.w !== d.width) { toast(t('layer_need_selection'), 'info'); return; }
  const c = makeCanvas(d.width, d.height);
  const x = ctx2d(c);
  x.drawImage(d.render({ objects: false }), 0, 0);
  const id = x.getImageData(0, 0, d.width, d.height);
  for (let p = 0; p < m.data.length; p++) id.data[p * 4 + 3] = Math.min(id.data[p * 4 + 3], m.data[p]);
  x.putImageData(id, 0, 0);
  const layer = toImageLayer(c, t('layer_from_sel'));
  if (!layer) { toast(t('layer_need_selection'), 'info'); return; }
  d.checkpoint('layer-from-selection');
  d.objects.push(layer);
  app.selected = layer.id;
  changed();
  toast(t('layer_created'), 'ok');
}

// Estilo da camada: sombra, brilho externo e contorno, com cor e tamanho.
const STYLE_COLORS = ['#000000', '#ffffff', '#ffd400', '#ff3b30', '#2f6bff', '#19d68c', '#ff4fa3'];
function styleSection(o) {
  const d = app.doc;
  const sw = (key, fallback) => h('div', { class: 'row gap wrap' },
    ...STYLE_COLORS.map((c) => h('button', { class: `sw ${o[key] === c ? 'on' : ''}`, type: 'button', style: `--c:${c}`, onclick: () => { d.checkpoint(`style-${key}`); o[key] = c; changed(); } })),
    h('input', { type: 'color', class: 'color-in', value: o[key] || fallback, title: t('recolor_custom'), onchange: (e) => { d.checkpoint(`style-${key}`); o[key] = e.target.value; changed(); } }));
  let sliding = false;
  const size = (key, label, min, max, def) => slider({ label, min, max, value: o[key] ?? def, reset: def, format: (v) => `${v}px`,
    onInput: (v) => { if (!sliding) { d.checkpoint(`style-${key}`); sliding = true; } o[key] = v; d.touch(); requestRender(); }, onChange: () => { sliding = false; emit('doc-changed'); } });
  return h('section', { class: 'psec' }, h('h4', {}, t('layer_style')),
    toggle(t('layer_shadow'), !!o.shadow, (v) => { d.checkpoint('style-shadow'); o.shadow = v; changed(); }),
    toggle(t('layer_glow'), !!o.glow, (v) => { d.checkpoint('style-glow'); o.glow = v ? '#ffd400' : null; changed(); }),
    o.glow ? sw('glow', '#ffd400') : null,
    o.glow ? size('glowSize', t('layer_glow_size'), 4, 80, 18) : null,
    toggle(t('layer_outline'), !!o.outline, (v) => { d.checkpoint('style-outline'); o.outline = v ? '#ffffff' : null; changed(); }),
    o.outline ? sw('outline', '#ffffff') : null,
    o.outline ? size('outlineWidth', t('layer_outline_width'), 1, 40, 4) : null);
}

let dragId = null;
export function layersPanel(el) {
  const d = app.doc;
  el.append(h('div', { class: 'layer-actions' },
    btn(t('layer_add_image'), 'image', importLayer, 'ghost grow'),
    btn(t('layer_paste'), 'paste', pasteLayer, 'ghost grow'),
    btn(t('layer_from_sel'), 'scissors', layerFromSelection, 'ghost grow')));

  const list = h('div', { class: 'layers big', role: 'list' });
  const act = activeLayer(d);
  [...d.objects].reverse().forEach((o) => {
    const name = h('span', { class: 'grow ellipsis layer-name', title: t('layer_rename_hint') }, layerName(o));
    name.ondblclick = (e) => {
      e.stopPropagation();
      const inp = h('input', { class: 'text layer-rename', value: layerName(o) });
      const done = (save) => { if (save && inp.value.trim()) { d.checkpoint('rename'); o.name = inp.value.trim().slice(0, 60); d.touch(); } rerender(); };
      inp.onkeydown = (ev) => { ev.stopPropagation(); if (ev.key === 'Enter') done(true); if (ev.key === 'Escape') done(false); };
      inp.onblur = () => done(true);
      name.replaceWith(inp); inp.focus(); inp.select();
    };
    const row = h('div', {
      class: `layer ${o.id === app.selected ? 'on' : ''} ${o === act ? 'active' : ''} ${o.hidden ? 'off' : ''}`, role: 'listitem', draggable: 'true',
      onclick: () => { app.selected = o.id; if (!o.locked) app.tool = 'select'; emit('selection'); rerender(); requestRender(); },
      ondragstart: (e) => { dragId = o.id; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', o.id); },
      ondragover: (e) => { e.preventDefault(); row.classList.add('drop'); },
      ondragleave: () => row.classList.remove('drop'),
      ondrop: (e) => {
        e.preventDefault(); row.classList.remove('drop');
        const from = d.objects.findIndex((x) => x.id === dragId), to = d.objects.indexOf(o);
        if (from < 0 || from === to) return;
        d.checkpoint('reorder');
        const [m] = d.objects.splice(from, 1);
        d.objects.splice(to, 0, m);
        changed();
      },
    },
      h('span', { class: 'layer-thumb' }, thumb(o, d)),
      iconEl(TYPE_ICON[o.type] || 'layers', 13),
      h('span', { class: 'layer-text grow' }, name, o === act ? h('small', { class: 'layer-active' }, t('layer_active')) : null, o.blend && o.blend !== 'normal' ? h('small', { class: 'layer-blend' }, t(`blend_${o.blend}`)) : null),
      iconBtn(o.locked ? 'lock' : 'unlock', t(o.locked ? 'layer_unlock' : 'layer_lock'), (e) => { e.stopPropagation(); d.checkpoint('lock'); o.locked = !o.locked; if (o.locked && app.selected === o.id) app.selected = null; changed(); }, 'sm'),
      iconBtn(o.hidden ? 'eyeOff' : 'eye', t('toggle_visibility'), (e) => { e.stopPropagation(); d.checkpoint('visibility'); o.hidden = !o.hidden; changed(); }, 'sm'));
    list.append(row);
  });
  // A foto (Fundo) fica sempre embaixo.
  // Clicar no Fundo volta as edições para a foto.
  list.append(h('div', { class: `layer base ${act ? '' : 'active'}`, role: 'listitem', title: t('layer_background_hint'), onclick: () => { app.selected = null; emit('selection'); rerender(); requestRender(); } },
    h('span', { class: 'layer-thumb' }, thumb(null, d)), iconEl('image', 13),
    h('span', { class: 'layer-text grow' }, h('span', { class: 'ellipsis' }, t('layer_background')), act ? null : h('small', { class: 'layer-active' }, t('layer_active'))), iconEl('lock', 13)));
  el.append(h('section', { class: 'psec' }, h('h4', {}, tn('n_layers', d.objects.length + 1)), list,
    d.objects.length ? h('p', { class: 'hint small' }, iconEl('info', 12), ' ', t('layer_active_hint')) : h('p', { class: 'hint' }, t('layer_empty_hint'))));

  const o = d.objects.find((x) => x.id === app.selected);
  if (o) {
    el.append(h('section', { class: 'psec' }, h('h4', {}, t('layer_props')),
      slider({ label: t('opacity'), min: 0, max: 100, value: Math.round((o.opacity ?? 1) * 100), format: (v) => `${v}%`, reset: 100,
        onInput: (v) => { o.opacity = v / 100; d.touch(); requestRender(); }, onChange: () => { d.checkpoint('opacity'); emit('doc-changed'); } }),
      h('label', { class: 'field' }, h('span', {}, t('blend_mode')), select(BLEND_MODES.map((m) => ({ value: m, label: t(`blend_${m}`) })), o.blend || 'normal', (v) => { d.checkpoint('blend'); o.blend = v; changed(); })),
      h('div', { class: 'grid3' },
        btn(t('duplicate'), 'copy', () => { d.checkpoint('duplicate'); const c = structuredClone(o); c.id = newId(); c.name = `${layerName(o)} ${t('layer_copy')}`; c.x = (c.x ?? 0) + 12; c.y = (c.y ?? 0) + 12; d.objects.splice(d.objects.indexOf(o) + 1, 0, c); app.selected = c.id; changed(); }, 'ghost sm'),
        btn(t('layer_up'), 'arrowUp', () => { const i = d.objects.indexOf(o); if (i < d.objects.length - 1) { d.checkpoint('reorder'); d.objects.splice(i, 1); d.objects.splice(i + 1, 0, o); changed(); } }, 'ghost sm'),
        btn(t('layer_down'), 'chevronDown', () => { const i = d.objects.indexOf(o); if (i > 0) { d.checkpoint('reorder'); d.objects.splice(i, 1); d.objects.splice(i - 1, 0, o); changed(); } }, 'ghost sm'),
        btn(t('layer_merge_down'), 'layers', () => mergeDown(o), 'ghost sm'),
        btn(t('layer_merge_base'), 'image', () => { d.checkpoint('merge-base-pre'); d.history.pop(); mergeIntoBase(o); }, 'ghost sm'),
        btn(t('delete'), 'trash', () => { d.checkpoint('delete'); d.objects = d.objects.filter((x) => x !== o); app.selected = null; changed(); }, 'ghost sm'))));
    el.append(styleSection(o));
  }
  if (d.objects.length) el.append(animSection(o && !['pixelate', 'blur', 'spotlight'].includes(o.type) ? o : null));
  if (d.objects.length) {
    el.append(btn(t('layer_flatten'), 'layers', async () => {
      if (!(await confirmDialog(t('layer_flatten'), t('layer_flatten_q'), t('layer_flatten')))) return;
      d.flatten('flatten'); app.selected = null; emit('doc-changed'); requestRender(); rerender(); toast(t('merged'), 'ok');
    }, 'ghost full'));
  }
}

export { bbox };
