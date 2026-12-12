// Colagens e revistas em quadrinhos: o painel, as páginas do projeto, os modelos
// salvos e a exportação. O desenho fica em collage.js.
import { zipStore } from './zip.js';
import { app, emit, on, saveSettings } from './state.js';
import { t, tn } from './i18n.js';
import { h, iconEl, btn, iconBtn, slider, segmented, select, toggle, colorRow, field, toast, busy, modal, confirmDialog, choiceDialog, showError, shownPath } from './ui.js';
import { Doc, decodeBytes, makeCanvas, ctx2d, scaledCanvas, canvasData, dataToCanvas } from './doc.js';
import { applyAdjustments, ADJUST_DEFAULTS, FILTERS, FILTER_CATS } from './adjust.js';
import { PAGE_SIZES, FAMILIES, DESIGNS, BG_TYPES, newSpec, makeLayout, familiesFor, computeCells, renderCollage, layoutThumb, pointInPoly, photoScale } from './collage.js';
import { requestRender, fit, toScreen } from './stage.js';
import { encode, canvasBytes } from './export.js';
import { transformObject } from './objects.js';
import { meta as libMeta } from './library.js';

const P = window.prisma;
const ctx = { openDoc: null };
const MAX_PHOTOS = 60;

// ---------- fotos (em memória, reduzidas) ----------
const PHOTO_MAX = 2200;
const photoCache = new Map();
const fxCache = new Map();
const memPhotos = new Map(); // 'mem:…' → canvas (fotos que não vêm de arquivo)
const nameOf = (src) => (src.startsWith('mem:') ? memPhotos.get(src)?.name || t('photo') : src.split('/').pop());

function pinned() { return new Set((app.doc?.collage?.cells || []).map((c) => c.src).filter(Boolean)); }
function evict(map, max) {
  if (map.size <= max) return;
  const keep = pinned();
  for (const k of [...map.keys()]) {
    if (map.size <= max) break;
    if (!keep.has(k.split('|')[0])) map.delete(k);
  }
}
async function loadPhoto(src) {
  if (photoCache.has(src)) { const c = photoCache.get(src); photoCache.delete(src); photoCache.set(src, c); return c; }
  let c = memPhotos.get(src)?.canvas;
  if (!c) c = await decodeBytes(await P.fs.read(src), src.split('/').pop());
  if (Math.max(c.width, c.height) > PHOTO_MAX) c = scaledCanvas(c, PHOTO_MAX);
  photoCache.set(src, c);
  evict(photoCache, 22);
  return c;
}
async function ensurePhotos(spec) {
  const missing = [...new Set(spec.cells.map((c) => c.src).filter((s) => s && !photoCache.has(s)))];
  for (const s of missing) {
    try { await loadPhoto(s); } catch (err) { console.warn('foto', s, err); }
  }
}
// Foto com o efeito do quadro (filtro de filme, HQ…), em cache.
function photoFX(src, filter) {
  const base = photoCache.get(src);
  if (!base) return null;
  if (!filter || filter === 'none') return base;
  const key = `${src}|${filter}`;
  let c = fxCache.get(key);
  if (!c) {
    c = dataToCanvas(applyAdjustments(canvasData(base), { ...ADJUST_DEFAULTS }, filter, 100, Math.max(base.width, base.height) / 1600));
    fxCache.set(key, c);
    evict(fxCache, 14);
  }
  return c;
}

// ---------- documento da colagem ----------
const scaledSpec = (spec, k) => ({ ...spec, page: { ...spec.page, w: Math.max(8, Math.round(spec.page.w * k)), h: Math.max(8, Math.round(spec.page.h * k)) } });

function attach(d) {
  d._refresh = () => {
    d.base = renderCollage(d.collage, photoFX);
    d.baseVersion++;
    d.version++;
    d._stale = false;
    if (app.doc === d) app.collagePreview = null;
  };
  return d;
}
function makePage(spec, name) {
  const d = new Doc(makeCanvas(spec.page.w, spec.page.h), { name, path: null });
  d.collage = spec;
  attach(d);
  d._stale = true;
  return d;
}
const stamp = () => new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');

let commitTimer = 0;
let gesture = false;
// Toda mudança passa por aqui: uma entrada no desfazer por gesto, prévia
// imediata em baixa resolução e a página final logo depois.
function change(mut, { live = false, label = 'collage', rerender = true } = {}) {
  const d = app.doc;
  if (!d?.collage) return;
  if (!gesture) { d.checkpoint(label); gesture = true; }
  mut(d.collage);
  d._stale = true;
  d.version++;
  preview(d);
  clearTimeout(commitTimer);
  commitTimer = setTimeout(() => commit(d, rerender), live ? 380 : 0);
}
async function commit(d, rerender = true) {
  gesture = false;
  await ensurePhotos(d.collage);
  if (d._stale) d._refresh();
  requestRender();
  emit('doc-changed');
  if (rerender && app.panel === 'collage') app.hooks.renderPanel?.();
}
function preview(d) {
  if (app.doc !== d) return;
  const k = Math.min(1, 1200 / Math.max(d.width, d.height));
  app.collagePreview = renderCollage(scaledSpec(d.collage, k), photoFX);
  requestRender();
}
export function flushCollage() {
  const d = app.doc;
  clearTimeout(commitTimer);
  gesture = false;
  if (d?._stale) d._refresh();
}

// Muda o número de quadros mantendo as fotos já colocadas.
function setCount(spec, n, family) {
  n = Math.max(1, Math.min(MAX_PHOTOS, n));
  const fam = familiesFor(n).some((f) => f.id === (family || spec.layout.family)) ? family || spec.layout.family : 'grid';
  spec.layout = makeLayout(fam, n, family ? 0 : spec.layout.variant);
  const pool = spec.cells.map((c) => c.src).filter(Boolean);
  const photos = app.project?.photos || [];
  for (const p of photos) if (pool.length < n && !pool.includes(p)) pool.push(p);
  spec.cells = Array.from({ length: n }, (_, i) => ({ ...(spec.cells[i] || { zoom: 1, ox: 0, oy: 0, rot: 0, flip: false }), src: spec.cells[i]?.src ?? pool[i] ?? null }));
}

// ---------- início ----------
// items: fotos da biblioteca { path, name }. Sem nenhuma, usa a foto aberta.
export async function startCollage(items = [], { openDoc, preset } = {}) {
  ctx.openDoc = openDoc || ctx.openDoc;
  const photos = items.map((it) => it.path).slice(0, 60);
  if (!photos.length && app.doc && !app.doc.collage) {
    const key = `mem:${Date.now()}`;
    memPhotos.set(key, { canvas: app.doc.render(), name: app.doc.meta.name });
    photos.push(key);
  }
  const n = Math.max(1, Math.min(MAX_PHOTOS, preset?.n || photos.length || 4));
  const spec = newSpec({ n, design: preset?.design || 'minimal', pageId: preset?.page || 'p45', family: preset?.family });
  spec.cells.forEach((c, i) => { c.src = photos[i] || null; });
  const d = makePage(spec, `${t('collage_file')}-${stamp()}.png`);
  app.project = { pages: [d], index: 0, photos, name: t('collage') };
  const b = busy(t('collage_building'));
  try { await ensurePhotos(spec); d._refresh(); } finally { b.done(); }
  d.history = [];
  app.panel = 'collage';
  app.collageCell = -1;
  ctx.openDoc(d, 'edit');
  emit('project');
  return d;
}

function showPage(i) {
  const p = app.project;
  if (!p || !p.pages[i]) return;
  flushCollage();
  p.index = i;
  app.collageCell = -1;
  app.collagePreview = null;
  const d = p.pages[i];
  ctx.openDoc(d, 'edit');
  ensurePhotos(d.collage).then(() => { if (d._stale) { d._refresh(); requestRender(); } });
}

function addPage(dup) {
  const p = app.project, d = app.doc;
  if (!p || !d?.collage) return;
  flushCollage();
  let spec;
  if (dup) spec = structuredClone(d.collage);
  else {
    spec = structuredClone(d.collage);
    const fam = spec.layout.family;
    spec.layout = makeLayout(fam, spec.layout.n, (spec.layout.variant + 1) % (FAMILIES.find((f) => f.id === fam)?.variants || 1));
    const used = new Set(p.pages.flatMap((pg) => pg.collage.cells.map((c) => c.src)));
    const fresh = p.photos.filter((s) => !used.has(s));
    spec.cells = spec.cells.map((_, i) => ({ src: fresh[i] || null, zoom: 1, ox: 0, oy: 0, rot: 0, flip: false }));
  }
  const nd = makePage(spec, d.meta.name.replace(/(-p\d+)?\.png$/, `-p${p.pages.length + 1}.png`));
  if (dup) nd.objects = structuredClone(d.objects);
  p.pages.splice(p.index + 1, 0, nd);
  showPage(p.index + 1);
}
async function deletePage() {
  const p = app.project;
  if (!p || p.pages.length < 2) return;
  if (!(await confirmDialog(t('page_delete'), t('page_delete_q', p.index + 1), t('delete'), true))) return;
  p.pages.splice(p.index, 1);
  showPage(Math.min(p.index, p.pages.length - 1));
}
function movePage(dir) {
  const p = app.project;
  const j = p.index + dir;
  if (!p || j < 0 || j >= p.pages.length) return;
  [p.pages[p.index], p.pages[j]] = [p.pages[j], p.pages[p.index]];
  p.index = j;
  app.hooks.renderPanel?.();
}

// ---------- fotos do projeto ----------
async function addPhotosDialog() {
  const files = await P.fs.open({ title: t('collage_add_photos') });
  if (!files?.length) return;
  addPhotos(files);
}
export function addPhotos(paths, fillEmpty = true) {
  const p = app.project;
  if (!p) return;
  for (const f of paths) if (!p.photos.includes(f)) p.photos.push(f);
  if (fillEmpty && app.doc?.collage) {
    const free = paths.filter((s) => !app.doc.collage.cells.some((c) => c.src === s));
    if (free.length && app.doc.collage.cells.some((c) => !c.src)) {
      change((s) => { for (const c of s.cells) if (!c.src && free.length) c.src = free.shift(); }, { label: 'collage-photos' });
      return;
    }
  }
  app.hooks.renderPanel?.();
}
function fillEmpty() {
  const p = app.project;
  change((s) => {
    const used = new Set(s.cells.map((c) => c.src));
    const pool = p.photos.filter((x) => !used.has(x));
    for (const c of s.cells) if (!c.src && pool.length) c.src = pool.shift();
  }, { label: 'collage-fill' });
}
function shuffle() {
  change((s) => {
    const srcs = s.cells.map((c) => c.src);
    for (let i = srcs.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [srcs[i], srcs[j]] = [srcs[j], srcs[i]]; }
    s.cells.forEach((c, i) => { c.src = srcs[i]; c.ox = 0; c.oy = 0; });
  }, { label: 'collage-shuffle' });
}
function placeIn(cellIndex, src) {
  change((s) => { const c = s.cells[cellIndex]; if (c) { c.src = src; c.ox = 0; c.oy = 0; c.zoom = 1; } }, { label: 'collage-photo' });
}

// Miniaturas pequenas para a bandeja (em cache).
const trayThumbs = new Map();
function trayThumb(src) {
  const img = h('img', { alt: '', draggable: false });
  const hit = trayThumbs.get(src);
  if (hit) img.src = hit;
  else {
    (async () => {
      try {
        const c = scaledCanvas(await loadPhoto(src), 160);
        const url = c.toDataURL('image/jpeg', 0.8);
        trayThumbs.set(src, url);
        img.src = url;
      } catch { img.classList.add('broken'); }
    })();
  }
  return img;
}

// ---------- modelos salvos ----------
const templates = () => (app.settings.collageTemplates ||= []);
async function promptName(title, value = '') {
  return new Promise((resolve) => {
    const input = h('input', { class: 'text', value, maxlength: 60, placeholder: t('template_name') });
    let done = false;
    const finish = (v) => { if (done) return; done = true; m.close(); resolve(v); };
    const m = modal({
      title, body: h('div', { class: 'col gap' }, field(t('template_name'), input)),
      footer: [btn(t('cancel'), '', () => finish(null), 'ghost'), btn(t('save'), 'save', () => finish(input.value.trim() || null), 'primary')],
      onClose: () => finish(null),
    });
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') finish(input.value.trim() || null); });
    setTimeout(() => { input.focus(); input.select(); }, 30);
  });
}
async function saveTemplate() {
  const d = app.doc;
  if (!d?.collage) return;
  const name = await promptName(t('template_save'), `${t(`design_${d.collage.design}`, d.collage.design)} · ${d.collage.layout.n}`);
  if (!name) return;
  const s = d.collage;
  const list = templates();
  const existing = list.find((x) => x.name.toLowerCase() === name.toLowerCase());
  const tpl = { id: existing?.id || `tpl${Date.now().toString(36)}`, name, page: s.page, layout: s.layout, style: s.style, design: s.design, cellFx: s.cells.map((c) => c.filter || null), objects: structuredClone(d.objects.filter((o) => o.type !== 'sticker' || o.src?.length < 200000)), created: Date.now() };
  if (existing) Object.assign(existing, tpl); else list.unshift(tpl);
  saveSettings();
  toast(t('template_saved', name), 'ok');
  app.hooks.renderPanel?.();
}
function applyTemplate(tpl) {
  const d = app.doc;
  change((s) => {
    const srcs = s.cells.map((c) => c.src).filter(Boolean);
    const pool = [...srcs, ...(app.project?.photos || []).filter((x) => !srcs.includes(x))];
    s.page = structuredClone(tpl.page);
    s.layout = structuredClone(tpl.layout);
    s.style = structuredClone(tpl.style);
    s.design = tpl.design;
    s.cells = Array.from({ length: tpl.layout.n }, (_, i) => ({ src: pool[i] || null, zoom: 1, ox: 0, oy: 0, rot: 0, flip: false, filter: tpl.cellFx?.[i] || undefined }));
  }, { label: 'collage-template' });
  if (tpl.objects?.length && d) { d.objects.push(...structuredClone(tpl.objects).map((o) => ({ ...o, id: `o${Math.random().toString(36).slice(2, 9)}` }))); d.touch(); }
  setTimeout(() => fit(), 30);
}
async function renameTemplate(tpl) {
  const name = await promptName(t('template_rename'), tpl.name);
  if (!name) return;
  tpl.name = name; saveSettings(); app.hooks.renderPanel?.();
}
async function deleteTemplate(tpl) {
  if (!(await confirmDialog(t('template_delete'), t('template_delete_q', tpl.name), t('delete'), true))) return;
  app.settings.collageTemplates = templates().filter((x) => x !== tpl);
  saveSettings(); app.hooks.renderPanel?.();
}

// ---------- painel ----------
const section = (title, ...children) => h('section', { class: 'psec' }, title ? h('h4', {}, title) : null, ...children);
const designThumbs = new Map();
function designThumb(ds, layout) {
  const key = `${ds.id}|${layout.family}|${layout.n}|${layout.variant}`;
  if (designThumbs.has(key)) return designThumbs.get(key);
  const spec = { page: { w: 120, h: 150 }, layout: ds.family && ds.family !== layout.family ? makeLayout(ds.family, layout.n, ds.variant || 0) : layout, style: ds.style, cells: Array(layout.n).fill({}) };
  // Cores alternadas nos quadros vazios para a miniatura não parecer cinza.
  const swatch = ['#e0b07d', '#8fb5d9', '#c9a3d1', '#9ccf9a', '#f2c66d', '#e8918f'];
  const c = renderCollage(spec, () => null, { emptyFill: (i) => swatch[i % swatch.length] });
  const out = c.toDataURL('image/png');
  designThumbs.set(key, out);
  return out;
}

export function collagePanel(el) {
  const d = app.doc;
  const s = d.collage;
  const p = app.project;
  const n = s.layout.n;

  // Páginas da revista.
  if (p) {
    const strip = h('div', { class: 'page-strip' }, p.pages.map((pg, i) => h('button', { class: `page-th ${i === p.index ? 'on' : ''}`, title: `${t('page')} ${i + 1}`, onclick: () => showPage(i) },
      h('img', { src: pageThumb(pg), alt: '' }), h('span', {}, i + 1))));
    el.append(section(t('pages'),
      strip,
      h('div', { class: 'row gap wrap' },
        btn(t('page_add'), 'plus', () => addPage(false), 'ghost sm'),
        btn(t('page_duplicate'), 'copy', () => addPage(true), 'ghost sm'),
        iconBtn('chevronLeft', t('page_move_left'), () => movePage(-1), `sm ${p.index ? '' : 'disabled'}`),
        iconBtn('chevronRight', t('page_move_right'), () => movePage(1), `sm ${p.index < p.pages.length - 1 ? '' : 'disabled'}`),
        p.pages.length > 1 ? iconBtn('trash', t('page_delete'), () => deletePage(), 'sm danger') : null)));
  }

  // Fotos.
  const newSel = app.images.filter((x) => app.gsel?.has(x.path) && !(p?.photos || []).includes(x.path)).map((x) => x.path);
  const tray = h('div', { class: 'photo-tray' }, (p?.photos || []).map((src) => {
    const used = s.cells.some((c) => c.src === src);
    return h('button', {
      class: `tray-ph ${used ? 'used' : ''}`, title: `${nameOf(src)}${app.collageCell >= 0 ? ` — ${t('collage_place_hint')}` : ''}`, draggable: true,
      ondragstart: (e) => { e.dataTransfer.setData('application/x-fluid-photo', src); e.dataTransfer.effectAllowed = 'copy'; },
      onclick: () => { const target = app.collageCell >= 0 ? app.collageCell : s.cells.findIndex((c) => !c.src); if (target >= 0) placeIn(target, src); },
    }, trayThumb(src), used ? h('i', {}, iconEl('check', 11)) : null);
  }));
  el.append(section(t('photos'),
    p?.photos.length ? tray : h('p', { class: 'hint' }, t('collage_no_photos')),
    h('div', { class: 'row gap wrap' },
      btn(t('collage_add_photos'), 'plus', () => addPhotosDialog(), 'ghost sm'),
      newSel.length ? btn(tn('collage_add_selected', newSel.length), 'checkCircle', () => addPhotos(newSel), 'ghost sm') : null,
      btn(t('collage_fill'), 'grid', () => fillEmpty(), `ghost sm ${s.cells.some((c) => !c.src) ? '' : 'disabled'}`),
      btn(t('collage_shuffle'), 'refresh', () => shuffle(), 'ghost sm')),
    h('p', { class: 'hint small' }, t('collage_drag_hint'))));

  // Quantidade e disposição.
  const count = h('div', { class: 'stepper' },
    iconBtn('minus', t('fewer'), () => change((sp) => setCount(sp, n - 1), { label: 'collage-count' }), n > 1 ? 'sm' : 'sm disabled'),
    h('b', {}, tn('n_photos', n)),
    iconBtn('plus', t('more'), () => change((sp) => setCount(sp, n + 1), { label: 'collage-count' }), n < MAX_PHOTOS ? 'sm' : 'sm disabled'));
  const fams = familiesFor(n);
  const lay = h('div', { class: 'layout-grid' });
  const fg = getComputedStyle(document.body).getPropertyValue('--fg-faint').trim() || '#888';
  for (const f of fams) {
    for (let v = 0; v < f.variants; v++) {
      const on = s.layout.family === f.id && s.layout.variant === v;
      const lt = makeLayout(f.id, n, v);
      const c = layoutThumb(lt, 44, 56, on ? getComputedStyle(document.body).getPropertyValue('--accent').trim() || '#8b9cff' : fg);
      lay.append(h('button', { class: `lay-th ${on ? 'on' : ''}`, title: t(`clayout_${f.id}`), onclick: () => change((sp) => { sp.layout = makeLayout(f.id, n, v); }, { label: 'collage-layout' }) }, c));
    }
  }
  el.append(section(t('collage_layout'), count, lay,
    s.layout.tree ? h('p', { class: 'hint small' }, t('collage_divider_hint')) : null));

  // Designs.
  el.append(section(t('collage_design'), h('div', { class: 'design-grid' }, DESIGNS.map((ds) => h('button', {
    class: `design-card ${s.design === ds.id ? 'on' : ''}`,
    onclick: () => change((sp) => {
      sp.style = structuredClone(ds.style);
      sp.design = ds.id;
      if (ds.family && familiesFor(sp.layout.n).some((f) => f.id === ds.family)) sp.layout = makeLayout(ds.family, sp.layout.n, ds.variant || 0);
    }, { label: 'collage-design' }),
  }, h('img', { src: designThumb(ds, s.layout), alt: '' }), h('span', {}, t(`design_${ds.id}`)))))));

  // Estilo.
  const st = s.style;
  const live = (fn) => (v) => change((sp) => fn(sp.style, v), { live: true, label: 'collage-style', rerender: false });
  const done = () => app.hooks.renderPanel?.();
  const bgColors = ['#ffffff', '#f6f5f2', '#efe5cf', '#111111', '#0c0c0e', '#ffd60a', '#ff375f', '#0a84ff', '#30d158', '#fde2e4', '#cde7f0', '#1a1033'];
  el.append(section(t('collage_style'),
    slider({ label: t('collage_gap'), min: 0, max: 80, value: st.gap, onInput: live((x, v) => { x.gap = v; }), onChange: done }),
    slider({ label: t('collage_margin'), min: 0, max: 160, value: st.margin, onInput: live((x, v) => { x.margin = v; }), onChange: done }),
    slider({ label: t('collage_radius'), min: 0, max: 120, value: st.radius, onInput: live((x, v) => { x.radius = v; }), onChange: done }),
    slider({ label: t('collage_border'), min: 0, max: 40, value: st.border, onInput: live((x, v) => { x.border = v; }), onChange: done }),
    field(t('collage_border_color'), colorRow(['#ffffff', '#111111', '#000000', '#ffd60a', '#ff375f', '#00e5ff', '#fffaf0', '#8b5e3c'], st.borderColor, (c) => change((sp) => { sp.style.borderColor = c; }, { live: true, label: 'collage-style' }))),
    slider({ label: t('collage_shadow'), min: 0, max: 60, value: st.shadow, onInput: live((x, v) => { x.shadow = v; }), onChange: done }),
    field(t('collage_frame'), select(['none', 'ink', 'polaroid', 'tape', 'pin', 'film', 'neon'].map((v) => ({ value: v, label: t(`frame_${v}`) })), st.frame, (v) => change((sp) => { sp.style.frame = v; }, { label: 'collage-style' })))));
  el.append(h('div', { class: 'row gap' }, btn(t('qr_title'), 'qr', () => app.hooks.openQR?.(), 'ghost sm grow')));
  // Legendas: texto de cada foto (escrito no quadro abaixo) e o visual delas.
  el.append(section(t('collage_captions'),
    field(t('collage_caption_style'), select([['auto', t('cap_auto')], ['plain', t('cap_plain')], ['off', t('cap_off')]].map(([value, label]) => ({ value, label })), st.captions || 'auto', (v) => change((sp) => { sp.style.captions = v; }, { label: 'collage-style' }))),
    field(t('collage_caption_font'), select([['hand', t('font_hand')], ['sans', t('font_sans')], ['serif', t('font_serif')]].map(([value, label]) => ({ value, label })), st.captionFont || (st.frame === 'polaroid' ? 'hand' : 'sans'), (v) => change((sp) => { sp.style.captionFont = v; }, { label: 'collage-style' }))),
    slider({ label: t('collage_caption_size'), min: 50, max: 200, value: st.captionSize || 100, format: (v) => `${v}%`, reset: 100, onInput: live((x, v) => { x.captionSize = v; }), onChange: done }),
    field(t('collage_caption_color'), colorRow(['#ffffff', '#2b2b2b', '#000000', '#ffd60a', '#ff375f', '#1d4ed8', '#8b5e3c'], st.captionColor || (st.frame === 'polaroid' ? '#2b2b2b' : '#ffffff'), (c) => change((sp) => { sp.style.captionColor = c; }, { live: true, label: 'collage-style' }))),
    btn(t('collage_caps_from_lib'), 'bookmark', () => {
      let n = 0;
      change((sp) => { sp.cells.forEach((c) => { const cap = c.src && !c.src.startsWith('mem:') ? libMeta(c.src).caption : ''; if (cap && !c.caption) { c.caption = cap; n++; } }); }, { label: 'collage-caption' });
      toast(t('collage_caps_filled', n), n ? 'ok' : 'info');
    }, 'ghost sm'),
    h('p', { class: 'hint small' }, t('collage_caption_hint'))));
  el.append(section(t('collage_background'),
    field(t('collage_bg_type'), select(BG_TYPES.map((v) => ({ value: v, label: t(`bg_${v}`) })), st.bg.type, (v) => change((sp) => { sp.style.bg = { ...sp.style.bg, type: v, c2: sp.style.bg.c2 || '#000000' }; }, { label: 'collage-bg' }))),
    field(t('color_1'), colorRow(bgColors, st.bg.c1, (c) => change((sp) => { sp.style.bg = { ...sp.style.bg, c1: c }; }, { live: true, label: 'collage-bg' }))),
    st.bg.type !== 'solid' && st.bg.type !== 'paper' ? field(t('color_2'), colorRow(bgColors, st.bg.c2 || '#000000', (c) => change((sp) => { sp.style.bg = { ...sp.style.bg, c2: c }; }, { live: true, label: 'collage-bg' }))) : null,
    st.bg.type === 'gradient' ? slider({ label: t('angle'), min: 0, max: 360, value: st.bg.angle ?? 135, onInput: live((x, v) => { x.bg = { ...x.bg, angle: v }; }), onChange: done }) : null));

  // Efeito nas fotos (todas) e o quadro selecionado.
  const fxOptions = [{ value: 'none', label: t('flt_none') }, ...FILTER_CATS.flatMap((c) => FILTERS.filter((f) => f.cat === c && f.id !== 'none').map((f) => ({ value: f.id, label: `${t(`fcat_${c}`)} · ${f.name || t(`flt_${f.id}`)}` })))];
  el.append(section(t('collage_photo_fx'),
    select(fxOptions, st.filter || 'none', (v) => change((sp) => { sp.style.filter = v; }, { label: 'collage-fx' })),
    h('p', { class: 'hint small' }, t('collage_fx_hint'))));

  const ci = app.collageCell;
  const cell = ci >= 0 ? s.cells[ci] : null;
  if (cell) {
    const cl = (fn, liveMode = false) => (v) => change((sp) => fn(sp.cells[ci], v), { live: liveMode, label: 'collage-cell', rerender: !liveMode });
    el.append(section(`${t('collage_cell')} ${ci + 1}`,
      cell.src ? h('p', { class: 'hint small ellipsis' }, nameOf(cell.src)) : h('p', { class: 'hint small' }, t('collage_cell_empty')),
      field(t('collage_caption'), h('input', { class: 'text', maxlength: 80, value: cell.caption || '', placeholder: t('collage_caption_ph'), oninput: (e) => change((sp) => { sp.cells[ci].caption = e.target.value; }, { live: true, label: 'collage-caption', rerender: false }), onchange: () => { gesture = false; } })),
      field(t('collage_fit'), segmented([{ value: 'cover', label: t('collage_fit_cover'), icon: 'crop' }, { value: 'contain', label: t('collage_fit_contain'), icon: 'fit' }], cell.fit || 'cover', (v) => change((sp) => { Object.assign(sp.cells[ci], { fit: v, ox: 0, oy: 0, zoom: 1 }); }, { label: 'collage-cell' }), 'sm')),
      cell.fit === 'contain' ? field(t('collage_matte'), select([{ value: 'blur', label: t('collage_matte_blur') }, { value: 'none', label: t('collage_matte_none') }, { value: '#ffffff', label: t('color_white') }, { value: '#000000', label: t('color_black') }], cell.matte || 'blur', (v) => change((sp) => { sp.cells[ci].matte = v; }, { label: 'collage-cell' }))) : null,
      h('div', { class: 'row gap wrap' },
        btn(t('collage_fit_all_contain'), 'fit', () => change((sp) => { for (const c of sp.cells) Object.assign(c, { fit: 'contain', matte: cell.matte || c.matte, ox: 0, oy: 0, zoom: 1 }); }, { label: 'collage-cell' }), 'ghost sm'),
        btn(t('collage_fit_all_cover'), 'crop', () => change((sp) => { for (const c of sp.cells) Object.assign(c, { fit: 'cover', ox: 0, oy: 0, zoom: 1 }); }, { label: 'collage-cell' }), 'ghost sm')),
      slider({ label: t('zoom'), min: 100, max: 400, value: Math.round((cell.zoom || 1) * 100), format: (v) => `${v}%`, reset: 100, onInput: cl((c, v) => { c.zoom = v / 100; }, true), onChange: done }),
      h('p', { class: 'hint small' }, t(cell.fit === 'contain' ? 'collage_fit_contain_hint' : 'collage_fit_cover_hint')),
      h('div', { class: 'row gap wrap' },
        iconBtn('rotateCw', t('rotate_right'), () => change((sp) => { sp.cells[ci].rot = ((sp.cells[ci].rot || 0) + 90) % 360; }, { label: 'collage-cell' }), 'sm'),
        iconBtn('flipH', t('flip_h'), () => change((sp) => { sp.cells[ci].flip = !sp.cells[ci].flip; }, { label: 'collage-cell' }), 'sm'),
        iconBtn('refresh', t('collage_recenter'), () => change((sp) => { Object.assign(sp.cells[ci], { ox: 0, oy: 0, zoom: 1 }); }, { label: 'collage-cell' }), 'sm'),
        cell.src ? btn(t('remove'), 'x', () => change((sp) => { sp.cells[ci].src = null; }, { label: 'collage-cell' }), 'ghost sm') : null),
      field(t('collage_cell_fx'), select([{ value: '', label: t('collage_fx_inherit') }, ...fxOptions], cell.filter || '', (v) => change((sp) => { sp.cells[ci].filter = v || undefined; }, { label: 'collage-cell' })))));
  } else el.append(h('p', { class: 'hint small pad' }, iconEl('pointer', 12), ' ', t('collage_select_hint')));

  // Página.
  el.append(section(t('collage_page'),
    select(PAGE_SIZES.map((ps) => ({ value: ps.id, label: `${t(`page_${ps.id}`)} · ${ps.w}×${ps.h}` })), s.page.id, (v) => setPageSize(v)),
    btn(t('collage_rotate_page'), 'rotateCw', () => setPageSize(s.page.id, true), 'ghost sm')));

  // Modelos.
  const list = templates();
  el.append(section(t('templates'),
    btn(t('template_save'), 'bookmark', () => saveTemplate(), 'ghost full'),
    list.length ? h('div', { class: 'tpl-list' }, list.map((tpl) => h('div', { class: 'tpl-row' },
      h('button', { class: 'tpl-apply', onclick: () => applyTemplate(tpl), title: t('template_apply') },
        h('img', { src: designThumb({ id: tpl.id, style: tpl.style }, tpl.layout), alt: '' }),
        h('span', { class: 'col' }, h('b', { class: 'ellipsis' }, tpl.name), h('small', {}, `${tn('n_photos', tpl.layout.n)} · ${t(`clayout_${tpl.layout.family}`)}`))),
      iconBtn('pen', t('template_rename'), () => renameTemplate(tpl), 'xs'),
      iconBtn('trash', t('template_delete'), () => deleteTemplate(tpl), 'xs')))) : h('p', { class: 'hint small' }, t('templates_empty'))));

  // Saída.
  el.append(h('div', { class: 'sticky-actions col' },
    btn(t('comic_tools'), 'balloon', () => app.hooks.openPanel?.('comic'), 'ghost full'),
    p && p.pages.length > 1 ? btn(tn('export_n_pages', p.pages.length), 'download', () => exportProject(), 'primary full') : btn(t('export_project'), 'download', () => exportProject(), 'primary full'),
    btn(p && p.pages.length > 1 ? t('print_all_pages') : t('print'), 'printer', () => printProject(), 'ghost full')));
}

function setPageSize(id, rotate = false) {
  const d = app.doc;
  const ps = PAGE_SIZES.find((x) => x.id === id) || PAGE_SIZES[0];
  const W0 = d.width, H0 = d.height;
  let w = ps.w, hh = ps.h;
  if (rotate) [w, hh] = [d.collage.page.h, d.collage.page.w];
  change((sp) => { sp.page = { id, w, h: hh }; }, { label: 'collage-page' });
  // Os textos e balões acompanham a página.
  const m = [w / W0, 0, 0, hh / H0, 0, 0];
  for (const o of d.objects) transformObject(o, m, 0);
  setTimeout(() => fit(), 40);
}

const pageThumbs = new WeakMap();
function pageThumb(d) {
  const hit = pageThumbs.get(d);
  if (hit && hit.v === d.baseVersion) return hit.url;
  const url = scaledCanvas(d.base, 140).toDataURL('image/jpeg', 0.75);
  pageThumbs.set(d, { v: d.baseVersion, url });
  return url;
}

// ---------- interação no palco ----------
let drag = null;
function cellsOf(d) { return computeCells(d.collage); }
function cellAt(d, x, y) {
  const { cells } = cellsOf(d);
  for (let i = cells.length - 1; i >= 0; i--) if (cells[i] && pointInPoly(cells[i].poly, x, y)) return i;
  return -1;
}
function dividerAt(d, sx, sy) {
  const { dividers, cells } = cellsOf(d);
  void cells;
  for (const dv of dividers) {
    const [mx, my] = dividerMid(dv);
    const [px, py] = toScreen(mx, my);
    if (Math.hypot(px - sx, py - sy) < 14) return dv;
  }
  return null;
}
function dividerMid(dv) {
  const b = dv.box;
  if (dv.node.d === 'x') return [b.x + b.w * dv.node.r, b.y + b.h / 2];
  return [b.x + b.w / 2, b.y + b.h * dv.node.r];
}

// Ações do botão direito sobre um quadro da colagem (ou da página toda).
export function collageMenu(ix, iy) {
  const d = app.doc;
  if (!d?.collage) return null;
  const i = cellAt(d, ix, iy);
  const done = () => { gesture = false; };
  const act = (fn, label = 'collage-cell') => () => { change(fn, { label }); done(); };
  const page = [
    { head: t('collage_page') },
    { label: t('collage_add_photos'), icon: 'plus', action: () => addPhotosDialog() },
    { label: t('collage_fill'), icon: 'grid', disabled: !d.collage.cells.some((c) => !c.src), action: () => { fillEmpty(); done(); } },
    { label: t('collage_shuffle'), icon: 'refresh', action: () => { shuffle(); done(); } },
    { label: t('collage_fit_all_contain'), icon: 'fit', action: act((sp) => { for (const c of sp.cells) Object.assign(c, { fit: 'contain', ox: 0, oy: 0, zoom: 1 }); }) },
    { label: t('collage_fit_all_cover'), icon: 'crop', action: act((sp) => { for (const c of sp.cells) Object.assign(c, { fit: 'cover', ox: 0, oy: 0, zoom: 1 }); }) },
  ];
  if (i < 0) return page;
  if (app.collageCell !== i) { app.collageCell = i; app.hooks.renderPanel?.(); requestRender(); }
  const c = d.collage.cells[i];
  const photo = c.src ? [
    { head: `${t('collage_cell')} ${i + 1}` },
    c.fit === 'contain'
      ? { label: t('collage_fit_menu_cover'), icon: 'crop', action: act((sp) => { Object.assign(sp.cells[i], { fit: 'cover', ox: 0, oy: 0, zoom: 1 }); }) }
      : { label: t('collage_fit_menu_contain'), icon: 'fit', action: act((sp) => { Object.assign(sp.cells[i], { fit: 'contain', ox: 0, oy: 0, zoom: 1 }); }) },
    { label: t('collage_recenter'), icon: 'refresh', action: act((sp) => { Object.assign(sp.cells[i], { ox: 0, oy: 0, zoom: 1 }); }) },
    { label: t('rotate_right'), icon: 'rotateCw', action: act((sp) => { sp.cells[i].rot = ((sp.cells[i].rot || 0) + 90) % 360; }) },
    { label: t('flip_h'), icon: 'flipH', action: act((sp) => { sp.cells[i].flip = !sp.cells[i].flip; }) },
    c.fit === 'contain' ? { label: t('collage_matte'), icon: 'palette', sub: [['blur', t('collage_matte_blur')], ['none', t('collage_matte_none')], ['#ffffff', t('color_white')], ['#000000', t('color_black')]].map(([v, label]) => ({ label, icon: (c.matte || 'blur') === v ? 'check' : null, action: act((sp) => { sp.cells[i].matte = v; }) })) } : null,
    { label: t('remove'), icon: 'x', danger: true, action: act((sp) => { sp.cells[i].src = null; }) },
  ] : [{ head: `${t('collage_cell')} ${i + 1}` }, { label: t('collage_add_photos'), icon: 'plus', action: () => addPhotosDialog() }];
  return [...photo, '-', ...page];
}

// Devolve true se a colagem tratou o clique.
export function collagePointer(phase, ix, iy, e, sx, sy) {
  const d = app.doc;
  if (!d?.collage || app.panel !== 'collage') return false;
  if (phase === 'down') {
    const dv = d.collage.layout.tree ? dividerAt(d, sx, sy) : null;
    if (dv) { drag = { kind: 'divider', dv, path: pathTo(d.collage.layout.tree, dv.node) }; return true; }
    const i = cellAt(d, ix, iy);
    if (i < 0) { if (app.collageCell >= 0) { app.collageCell = -1; app.hooks.renderPanel?.(); requestRender(); } return false; }
    if (app.collageCell !== i) { app.collageCell = i; app.hooks.renderPanel?.(); }
    const c = d.collage.cells[i];
    const cl = cellsOf(d).cells[i];
    drag = { kind: 'cell', i, x0: ix, y0: iy, ox: c.ox || 0, oy: c.oy || 0, w: cl.box.w, h: cl.box.h, moved: false, target: -1 };
    requestRender();
    return true;
  }
  if (!drag) return false;
  if (phase === 'move') {
    if (drag.kind === 'divider') {
      const node = nodeAt(d.collage.layout.tree, drag.path);
      const b = drag.dv.box;
      const r = node.d === 'x' ? (ix - b.x) / b.w : (iy - b.y) / b.h;
      change(() => { node.r = Math.max(0.1, Math.min(0.9, r)); }, { live: true, label: 'collage-divider', rerender: false });
      return true;
    }
    const over = cellAt(d, ix, iy);
    drag.moved = drag.moved || Math.hypot(ix - drag.x0, iy - drag.y0) > 4;
    if (over !== drag.i && over >= 0) { drag.target = over; app.collageSwapTarget = over; requestRender(); return true; }
    drag.target = -1; app.collageSwapTarget = -1;
    // Arrastar dentro do quadro reenquadra a foto.
    const c = d.collage.cells[drag.i];
    if (!c.src) return true;
    const img = photoCache.get(c.src);
    if (!img) return true;
    const turned = ((c.rot || 0) % 180 + 180) % 180;
    const iw = turned ? img.height : img.width, ih = turned ? img.width : img.height;
    const k = photoScale(iw, ih, drag.w, drag.h, c);
    // Sobra negativa (foto inteira menor que o quadro) também desliza: a foto
    // anda dentro do vão em vez de o quadro andar sobre a foto.
    const spareX = iw * k - drag.w, spareY = ih * k - drag.h;
    change((sp) => {
      const cc = sp.cells[drag.i];
      cc.ox = Math.abs(spareX) > 1 ? Math.max(-1, Math.min(1, drag.ox + ((ix - drag.x0) * 2) / spareX)) : 0;
      cc.oy = Math.abs(spareY) > 1 ? Math.max(-1, Math.min(1, drag.oy + ((iy - drag.y0) * 2) / spareY)) : 0;
    }, { live: true, label: 'collage-pan', rerender: false });
    return true;
  }
  if (phase === 'up') {
    const g = drag;
    drag = null;
    app.collageSwapTarget = -1;
    if (g.kind === 'cell' && g.target >= 0) {
      change((sp) => { const a = sp.cells[g.i], b = sp.cells[g.target]; [a.src, b.src] = [b.src, a.src]; for (const c of [a, b]) { c.ox = 0; c.oy = 0; } }, { label: 'collage-swap' });
      app.collageCell = g.target;
    } else if (g.kind === 'divider' || g.moved) commit(d);
    requestRender();
    return true;
  }
  return false;
}
function pathTo(root, node, path = []) {
  if (root === node) return path;
  if ('leaf' in root) return null;
  return pathTo(root.a, node, [...path, 'a']) || pathTo(root.b, node, [...path, 'b']);
}
function nodeAt(root, path) { return path.reduce((n, k) => n[k], root); }

export function collageWheel(ix, iy, dy) {
  const d = app.doc;
  if (!d?.collage || app.panel !== 'collage') return false;
  const i = cellAt(d, ix, iy);
  if (i < 0) return false;
  app.collageCell = i;
  change((sp) => { const c = sp.cells[i]; c.zoom = Math.max(1, Math.min(4, (c.zoom || 1) * (dy < 0 ? 1.08 : 1 / 1.08))); }, { live: true, label: 'collage-zoom' });
  return true;
}

// Fotos soltas sobre um quadro (da bandeja ou do gerenciador de arquivos).
export function collageDrop(ix, iy, srcs) {
  const d = app.doc;
  if (!d?.collage || !srcs.length) return false;
  const i = cellAt(d, ix, iy);
  if (app.project) for (const s of srcs) if (!app.project.photos.includes(s)) app.project.photos.push(s);
  if (i < 0) { addPhotos(srcs); return true; }
  app.collageCell = i;
  change((sp) => {
    sp.cells[i] = { ...sp.cells[i], src: srcs[0], ox: 0, oy: 0, zoom: 1 };
    const rest = srcs.slice(1);
    for (const c of sp.cells) if (!c.src && rest.length) c.src = rest.shift();
  }, { label: 'collage-photo' });
  return true;
}

// Contorno do quadro escolhido, alças das divisórias e destino da troca.
export function collageOverlay(c2) {
  const d = app.doc;
  if (!d?.collage || app.panel !== 'collage' || app.mode !== 'edit') return;
  const { cells, dividers } = cellsOf(d);
  const accent = getComputedStyle(document.body).getPropertyValue('--accent').trim() || '#8b9cff';
  const outline = (i, color, width, dash) => {
    const cl = cells[i];
    if (!cl) return;
    c2.save();
    c2.beginPath();
    cl.poly.forEach(([x, y], k) => { const [px, py] = toScreen(x, y); if (k) c2.lineTo(px, py); else c2.moveTo(px, py); });
    c2.closePath();
    c2.strokeStyle = color; c2.lineWidth = width;
    if (dash) c2.setLineDash(dash);
    c2.stroke();
    c2.restore();
  };
  if (app.collageCell >= 0) outline(app.collageCell, accent, 2.5);
  if (app.collageSwapTarget >= 0) outline(app.collageSwapTarget, '#ffffff', 3, [8, 6]);
  for (const dv of dividers) {
    const [mx, my] = dividerMid(dv);
    const [px, py] = toScreen(mx, my);
    const vert = dv.node.d === 'x';
    c2.save();
    c2.fillStyle = 'rgba(0,0,0,.55)';
    c2.strokeStyle = '#fff'; c2.lineWidth = 1.5;
    c2.beginPath();
    const w = vert ? 8 : 26, hh = vert ? 26 : 8;
    c2.roundRect ? c2.roundRect(px - w / 2, py - hh / 2, w, hh, 4) : c2.rect(px - w / 2, py - hh / 2, w, hh);
    c2.fill(); c2.stroke();
    c2.restore();
  }
}
export function collageCursor(ix, iy, sx, sy) {
  const d = app.doc;
  if (!d?.collage || app.panel !== 'collage') return '';
  if (drag?.kind === 'divider') return drag.dv.node.d === 'x' ? 'ew-resize' : 'ns-resize';
  if (d.collage.layout.tree) { const dv = dividerAt(d, sx, sy); if (dv) return dv.node.d === 'x' ? 'ew-resize' : 'ns-resize'; }
  if (drag?.kind === 'cell') return drag.target >= 0 ? 'copy' : 'grabbing';
  return cellAt(d, ix, iy) >= 0 ? 'grab' : '';
}

// ---------- exportar e imprimir ----------
function pages() {
  flushCollage();
  return app.project?.pages?.length ? app.project.pages : [app.doc];
}
export async function exportProject() {
  const list = pages();
  const multi = list.length > 1;
  const choice = await choiceDialog(t('export_project'), multi ? tn('export_project_text', list.length) : t('export_page_text'), [
    { label: t('cancel'), value: null, cls: 'ghost' },
    { label: 'PDF', value: 'pdf', cls: multi ? 'primary' : 'ghost' },
    multi ? { label: t('export_cbz'), value: 'cbz', cls: 'ghost' } : null,
    { label: multi ? t('export_pngs') : 'PNG', value: 'png', cls: multi ? 'ghost' : 'primary' },
    { label: 'JPG', value: 'jpg', cls: 'ghost' },
  ].filter(Boolean));
  if (!choice) return null;
  const ext = { pdf: 'pdf', cbz: 'cbz', png: 'png', jpg: 'jpg' }[choice];
  const base = (app.project?.name || t('collage')).replace(/[\\/:*?"<>|]+/g, '-');
  const file = await P.fs.save({ title: t('export_project'), defaultPath: `${app.info.pictures}/${base}-${stamp()}.${ext}`, filters: [{ name: ext.toUpperCase(), extensions: [ext] }] });
  if (!file) return null;
  const b = busy(t('exporting'), '', {});
  try {
    if (choice === 'pdf') {
      const imgs = [];
      for (const d of list) imgs.push(`data:image/jpeg;base64,${b64(await canvasBytes(d.render(), 'image/jpeg', 0.93))}`);
      const pg = list[0].collage?.page || { w: list[0].width, h: list[0].height };
      const wmm = (pg.w / 300) * 25.4, hmm = (pg.h / 300) * 25.4;
      if (P.android) {
        const { pdfBuilder } = await import('./pdfwrite.js');
        const pdf = pdfBuilder(0.93);
        for (const d of list) await pdf.addPage(d.render(), wmm, hmm);
        await P.fs.write(file, pdf.finish());
      } else {
      const html = `<!DOCTYPE html><html><head><style>@page{size:${wmm}mm ${hmm}mm;margin:0}body{margin:0}img{display:block;width:${wmm}mm;height:${hmm}mm;object-fit:contain;page-break-after:always}img:last-child{page-break-after:auto}</style></head><body>${imgs.map((u) => `<img src="${u}">`).join('')}</body></html>`;
      await P.print.pdf(html, file, { pageSize: { width: wmm, height: hmm } });
      }
    } else if (choice === 'cbz') {
      const entries = [];
      for (let i = 0; i < list.length; i++) entries.push({ name: `${String(i + 1).padStart(3, '0')}.jpg`, data: await canvasBytes(list[i].render(), 'image/jpeg', 0.93) });
      await P.fs.write(file, zipStore(entries));
    } else {
      const fmt = choice === 'jpg' ? 'jpg' : 'png';
      for (let i = 0; i < list.length; i++) {
        const out = multi ? file.replace(/(\.[^.]+)$/, `-${String(i + 1).padStart(2, '0')}$1`) : file;
        await P.fs.write(out, await encode(list[i].render(), fmt, { quality: 0.93 }));
      }
    }
    for (const d of list) d.markSaved();
    emit('doc-changed');
    toast(multi ? t('saved_n_pages', list.length, shownPath(file)) : t('saved_to', shownPath(file)), 'ok', 5000);
    return file;
  } catch (err) {
    showError(err, t('save_failed'));
    return null;
  } finally { b.done(); }
}
function b64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
export async function printProject() {
  const list = pages();
  const { openPrint } = await import('./print.js');
  const items = list.map((d, i) => ({ path: `::page${i}`, name: `${t('page')} ${i + 1}`, render: () => d.render() }));
  openPrint({ all: items, source: 'all', preset: { layout: 'single', fit: 'fit', margin: 0 } });
}

// ZIP sem compressão (as páginas já são JPEG): o formato dos leitores de HQ (.cbz).

on('lang', () => designThumbs.clear());
Object.assign(app.hooks, { collagePointer, collageWheel, collageOverlay, collageCursor, collageDrop, flushCollage, collageChange: (mut, label) => change(mut, { label }), collageAddPage: (dup) => addPage(dup) });
