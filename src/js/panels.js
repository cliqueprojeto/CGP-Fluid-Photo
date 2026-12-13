// Painel lateral do modo de edição: uma aba por grupo de ferramentas.
import { app, emit, on, saveSettings } from './state.js';
import { t, tn } from './i18n.js';
import { h, $, iconEl, btn, iconBtn, slider, segmented, select, toggle, colorRow, field, toast, busy, confirmDialog, isCancel, contextMenu, modal, showError } from './ui.js';
import { ADJUST_GROUPS, ADJUST_RANGES, ADJUST_DEFAULTS, FILTERS, FILTER_CATS, applyAdjustments, autoEnhance, isIdentity } from './adjust.js';
import { canvasData, dataToCanvas, scaledCanvas, rotate90, flip, cropRotate, inscribedRect, resizeDoc, makeCanvas, ctx2d } from './doc.js';
import { wandApply } from './stage.js';
import { requestRender, fit, ensureMask, maskChanged, insertPoint, shrinkToFit, cropInside, updateCursor, view } from './stage.js';
import { FONTS, newId, bbox, primeRaster, isImageLayer, rasterOf, QUICK_STYLES, applyQuickStyle, drawObject } from './objects.js';
import { target, toTarget, maskToTarget, maskToDoc, activeLayer, setActiveLayer } from './target.js';
import { EMOJI_GROUPS, STICKER_CATS, vectorStickers, vectorSVG, badgeVariants, badgeSVG, iconStickerSVG, ICON_STICKERS, svgURL, emojiURL, PALETTES, BADGE_SHAPE_IDS } from './stickers.js';
import { icon } from './icons.js';
import * as ops from './ops.js';
import { growMask, featherMask, invertMask, maskArea, colorKey } from './removal.js';
import { pixelJob } from './pixel.js';
import { FORMATS } from './export.js';
import { collagePanel } from './collage-ui.js';
import { comicPanel } from './comic-ui.js';
import { developPanel } from './develop-ui.js';
import { brushControls, penControls } from './brush-ui.js';
import { SKY_PRESETS, drawSky } from './retouch.js';
import { retouchPanel } from './retouch-ui.js';
import { layersPanel, layerName, layerFromSelection } from './layers-ui.js';
import { withKbd } from './keymap.js';
import { vignetteSection } from './vignette-ui.js';
import { animSection } from './anim-ui.js';

const TABS = [
  { id: 'collage', icon: 'layout', when: () => !!app.doc?.collage },
  { id: 'layers', icon: 'layers' },
  { id: 'adjust', icon: 'sliders' },
  { id: 'filters', icon: 'aperture' },
  { id: 'crop', icon: 'crop' },
  { id: 'draw', icon: 'pen' },
  { id: 'stickers', icon: 'sticker' },
  { id: 'comic', icon: 'balloon' },
  { id: 'remove', icon: 'bgRemove' },
  { id: 'retouch', icon: 'face' },
  { id: 'export', icon: 'download' },
];

let body = null;

export function initPanels() {
  syncRail();
  body = $('#panel-body');
  renderPanel();
}

// As abas dependem do documento (a da colagem só aparece numa colagem).
let railKey = '';
export function syncRail() {
  const tabs = TABS.filter((tb) => !tb.when || tb.when());
  if (!tabs.some((tb) => tb.id === app.panel)) app.panel = 'adjust';
  const key = `${tabs.map((tb) => tb.id).join()}|${app.panel}|${document.documentElement.lang}`;
  if (key === railKey) return;
  railKey = key;
  const rail = $('#panel-rail');
  rail.innerHTML = '';
  for (const tab of tabs) {
    rail.append(h('button', { class: `rail-btn ${app.panel === tab.id ? 'on' : ''}`, dataset: { tab: tab.id }, title: t(`tab_${tab.id}`), onclick: () => railTap(tab.id) },
      iconEl(tab.icon, 19), h('span', {}, t(`tab_${tab.id}`))));
  }
}
app.hooks.renderPanel = () => renderPanel();
app.hooks.openPanel = (id) => openPanel(id);

// Celular em pé: tocar de novo na aba ativa recolhe a folha (mais espaço para a foto);
// tocar numa aba com a folha recolhida abre de novo.
const sheetQuery = matchMedia('(max-width: 760px)');
function railTap(id) {
  const panel = document.getElementById('panel');
  if (sheetQuery.matches && app.panel === id) { panel.classList.toggle('sheet-min'); return; }
  panel.classList.remove('sheet-min');
  openPanel(id);
}

export function openPanel(id) {
  if (app.panel === id) return renderPanel();
  leavePanel(app.panel, id);
  app.panel = id;
  if (body) body.scrollTop = 0;
  for (const b of document.querySelectorAll('.rail-btn')) b.classList.toggle('on', b.dataset.tab === id);
  // Na faixa rolável do celular, a aba aberta fica sempre à vista.
  if (sheetQuery.matches) document.querySelector('.rail-btn.on')?.scrollIntoView({ inline: 'nearest', block: 'nearest' });
  if (id === 'crop') enterCrop();
  if (id !== 'draw' && !['select', 'pan'].includes(app.tool)) app.tool = 'select';
  renderPanel();
  updateCursor();
  requestRender();
  emit('panel', id);
}

function leavePanel(from) {
  if (from === 'crop' && app.crop) { app.crop = null; fit(); }
  if (from === 'remove') { exitMask(); app.signatureMode = false; if (app.colorKey) ckRestore(); app.colorKey = null; app.ckPreview = null; if (app.tool.startsWith('alpha')) app.tool = 'select'; app.detections = []; }
  if (from === 'draw' && app.tool === 'pick') app.tool = 'select';
  if (from === 'retouch' && app.tool.startsWith('rt-')) app.tool = 'select';
}

export function renderPanel() {
  if (!body) return;
  syncRail();
  const keep = body.scrollTop;
  body.innerHTML = '';
  if (!app.doc) { body.append(h('div', { class: 'panel-empty' }, iconEl('image', 32), h('p', {}, t('open_to_edit')))); return; }
  const develop = app.settings.editorMode === 'develop';
  const fn = { collage: collagePanel, adjust: develop ? developPanel : adjustPanel, filters: filtersPanel, crop: cropPanel, draw: drawPanel, stickers: stickersPanel, comic: comicPanel, retouch: retouchPanel, layers: layersPanel, remove: removePanel, export: exportPanel }[app.panel];
  const headKey = app.panel === 'adjust' && develop ? 'develop' : app.panel;
  body.append(h('div', { class: 'panel-head' }, h('h3', {}, t(`tab_${headKey}`)), h('p', {}, t(`tab_${headKey}_desc`))));
  const tb = targetBanner(app.panel);
  if (tb) body.append(tb);
  fn?.(body);
  // Redesenhar o painel não pode jogar a rolagem para o topo.
  if (app.panelKeepScroll !== false) body.scrollTop = keep;
}

const section = (title, ...children) => h('section', { class: 'psec' }, title ? h('h4', {}, title) : null, ...children);

// Barra no topo dos painéis de edição: em que camada as edições (e a IA) vão
// acontecer, com a lista para trocar. Só aparece quando há camadas de imagem.
const TARGET_PANELS = ['adjust', 'filters', 'retouch', 'remove'];
export function targetBanner(panel) {
  const d = app.doc;
  if (!d || !TARGET_PANELS.includes(panel)) return null;
  const layers = d.objects.filter((o) => isImageLayer(o) && !o.locked);
  if (!layers.length) return null;
  const o = activeLayer();
  const thumb = makeCanvas(40, 30);
  try {
    const src = o ? (rasterOf(o) || null) : d.preview();
    if (src) { const k = Math.min(40 / src.width, 30 / src.height); ctx2d(thumb).drawImage(src, (40 - src.width * k) / 2, (30 - src.height * k) / 2, src.width * k, src.height * k); }
  } catch { /* miniatura opcional */ }
  const opts = [{ value: '', label: t('layer_background_photo') }, ...[...layers].reverse().map((x) => ({ value: x.id, label: layerName(x) }))];
  return h('div', { class: `target-bar ${o ? 'on-layer' : ''}`, title: t('target_hint') },
    h('span', { class: 'tb-thumb' }, thumb),
    h('span', { class: 'tb-txt' }, h('small', {}, t('target_editing')),
      select(opts, o?.id || '', (v) => { app.selected = v || null; if (v) app.tool = 'select'; emit('selection'); requestRender(); renderPanel(); }, 'tb-sel')));
}
on('target', () => { if ((TARGET_PANELS.includes(app.panel) || app.panel === 'layers') && app.mode === 'edit') renderPanel(); requestRender(); });

// ---------- ajustes ----------
let sliding = false;
const sliderRefs = {};
function adjustPanel(el) {
  const d = target();
  const fb = filterBanner();
  if (fb) el.append(fb);
  el.append(h('div', { class: 'row gap' },
    btn(t('auto_enhance'), 'autofix', () => {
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
      if (k === 'vignette') continue;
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
  el.append(vignetteSection({ sliderRef: (s) => { sliderRefs.vignette = s; } }));
  el.append(recolorSection());
  el.append(h('p', { class: 'hint' }, t('dblclick_reset')));
}

// Trocar uma cor por outra (ex.: aurora verde → roxa), sem IA.
const RECOLOR_FROM = [['vermelho', '#e02424'], ['laranja', '#ff8a00'], ['amarelo', '#ffd400'], ['verde', '#2ecc40'], ['ciano', '#00c8d6'], ['azul', '#2f6bff'], ['roxo', '#8e44ff'], ['rosa', '#ff4fa3']];
function recolorSection() {
  const st = (app.recolor ||= { from: 'verde', to: '#8e44ff', tolerance: 0, strength: 100 });
  const sw = (list, val, onPick) => h('div', { class: 'swatches' }, list.map(([id, hex]) => h('button', { class: `sw ${val === id || val === hex ? 'on' : ''}`, type: 'button', title: t(`col_${id}`), style: `--c:${hex}`, onclick: () => { onPick(id, hex); renderPanel(); } })));
  return section(t('recolor_title'),
    h('p', { class: 'hint' }, t('recolor_hint')),
    field(t('recolor_from'), sw(RECOLOR_FROM, st.from, (id) => { st.from = id; })),
    field(t('recolor_to'), h('div', { class: 'row gap wrap' }, sw(RECOLOR_FROM, st.to, (_id, hex) => { st.to = hex; }),
      h('input', { type: 'color', class: 'color-in', value: /^#/.test(st.to) ? st.to : '#8e44ff', title: t('recolor_custom'), oninput: (e) => { st.to = e.target.value; } }))),
    slider({ label: t('recolor_range'), min: 0, max: 60, value: st.tolerance, format: (v) => (v ? `${v}°` : t('auto')), reset: 0, onInput: (v) => { st.tolerance = v; } }),
    slider({ label: t('strength'), min: 10, max: 100, value: st.strength, format: (v) => `${v}%`, reset: 100, onInput: (v) => { st.strength = v; } }),
    btn(t('recolor_apply'), 'droplet', () => run(() => ops.replaceColor({ from: st.from, to: st.to, tolerance: st.tolerance || undefined, strength: st.strength }), t('recolor_done')), 'primary full'));
}

function refreshSliders() { const d = target(); for (const [k, s] of Object.entries(sliderRefs)) if (s.isConnected) s.set(d.adjust[k] || 0); }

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
// Categorias ativas (vazio = todas) e miniaturas em cache por estado da imagem.
const filterCats = new Set();
const fthumbs = { key: '', map: new Map(), src: null };
let thumbJob = 0;

function filtersPanel(el) {
  const d = target();
  const key = `${d.baseVersion}|${d.width}x${d.height}|${JSON.stringify(d.adjust)}`;
  if (fthumbs.key !== key) {
    // Miniaturas do alvo: a camada ativa ou a foto.
    const proxy = !d.isLayer && d._proxy && d._proxyVersion === d.baseVersion ? d._proxy : d.base;
    fthumbs.key = key; fthumbs.map = new Map(); fthumbs.src = canvasData(scaledCanvas(proxy, 150));
  }
  const toggleCat = (c) => { if (c === 'all') filterCats.clear(); else if (filterCats.has(c)) filterCats.delete(c); else filterCats.add(c); renderPanel(); };
  el.append(h('div', { class: 'chips cat-chips' },
    h('button', { class: `chip ${filterCats.size ? '' : 'on'}`, onclick: () => toggleCat('all') }, t('fcat_all')),
    FILTER_CATS.map((c) => h('button', { class: `chip ${filterCats.has(c) ? 'on' : ''}`, onclick: () => toggleCat(c) }, t(`fcat_${c}`), h('small', {}, ` ${FILTERS.filter((f) => f.cat === c).length}`))),
    filterCats.size ? h('button', { class: 'chip clear', onclick: () => toggleCat('all'), title: t('clear_filter_cats') }, iconEl('x', 12), t('clear')) : null));
  const cats = filterCats.size ? FILTER_CATS.filter((c) => filterCats.has(c)) : FILTER_CATS;
  const pending = [];
  for (const c of cats) {
    const list = FILTERS.filter((f) => f.cat === c);
    if (!list.length) continue;
    const grid = h('div', { class: 'filter-grid' });
    for (const f of list) {
      const thumb = h('canvas', { width: fthumbs.src.width, height: fthumbs.src.height });
      const cached = fthumbs.map.get(f.id);
      if (cached) thumb.getContext('2d').drawImage(cached, 0, 0); else pending.push([f, thumb]);
      grid.append(h('button', { class: `filter ${d.filter === f.id ? 'on' : ''}`, title: `${f.name || t(`flt_${f.id}`)} · ${t('filter_dbl_hint')}`, onclick: () => {
        // Dois cliques no mesmo filtro: vai aos ajustes com o filtro aplicado.
        // (O painel é redesenhado no primeiro clique, então o duplo é contado aqui.)
        const now = performance.now();
        const dbl = lastFilterClick.id === f.id && now - lastFilterClick.at < 450;
        lastFilterClick = { id: f.id, at: now };
        if (dbl && f.id !== 'none') return customizeFilter();
        if (d.filter === f.id) return;
        d.checkpoint('filter'); d.filter = f.id; d.touch(); requestRender(); emit('doc-changed'); renderPanel();
      } }, thumb, h('span', {}, f.name || t(`flt_${f.id}`))));
    }
    el.append(h('h4', { class: 'filter-cat' }, t(`fcat_${c}`)));
    if (/^film_|instant/.test(c)) el.append(h('p', { class: 'hint small' }, t(`fcat_${c}_hint`)));
    el.append(grid);
  }
  if (cats.some((c) => /^film_|instant|lomo/.test(c))) el.append(h('p', { class: 'hint small' }, iconEl('info', 12), ' ', t('film_note')));
  // Miniaturas em lotes: a lista aparece na hora e vai sendo preenchida.
  const job = ++thumbJob;
  const src = fthumbs.src, sc = src.width / d.width;
  const step = () => {
    if (job !== thumbJob) return;
    const t0 = performance.now();
    while (pending.length && performance.now() - t0 < 24) {
      const [f, cv] = pending.shift();
      let c = fthumbs.map.get(f.id);
      if (!c) { c = dataToCanvas(f.id === 'none' && isIdentity(d.adjust, 'none') ? src : applyAdjustments(src, d.adjust, f.id, 100, sc)); fthumbs.map.set(f.id, c); }
      cv.getContext('2d').drawImage(c, 0, 0);
    }
    if (pending.length) setTimeout(step, 0);
  };
  step();
  if (d.filter !== 'none') {
    const cur = FILTERS.find((f) => f.id === d.filter);
    const cmp = compareButton(); cmp.classList.add('compact');
    const rm = btn(t('remove_filter'), 'x', () => { d.checkpoint('filter'); d.filter = 'none'; d.touch(); requestRender(); emit('doc-changed'); renderPanel(); }, 'ghost grow compact');
    rm.title = t('remove_filter');
    el.append(h('div', { class: 'sticky-actions col filter-actions' }, slider({ label: `${t('intensity')} · ${cur?.name || t(`flt_${d.filter}`)}`, min: 0, max: 100, value: d.filterStrength, reset: 100,
      onInput: (v) => { if (!sliding) { d.checkpoint('filter-strength'); sliding = true; } d.filterStrength = v; d.touch(); requestRender(); },
      onChange: () => { sliding = false; emit('doc-changed'); } }),
    h('div', { class: 'row gap fa-row' }, btn(t('filter_customize'), 'sliders', () => customizeFilter(), 'primary grow'), cmp, rm)));
  } else el.append(h('div', { class: 'row gap' }, compareButton()));
}

let lastFilterClick = { id: '', at: 0 };
// Os ajustes valem por cima do filtro: abre o painel de ajustes com ele aplicado.
function customizeFilter() {
  const d = app.doc && target();
  if (!d || d.filter === 'none') return;
  openPanel('adjust');
  const cur = FILTERS.find((f) => f.id === d.filter);
  toast(t('filter_customize_toast', cur?.name || t(`flt_${d.filter}`)), 'info', 3500);
}

// Faixa no topo dos ajustes: lembra que há um filtro aplicado por baixo.
export function filterBanner() {
  const d = app.doc && target();
  if (!d || d.filter === 'none') return null;
  const cur = FILTERS.find((f) => f.id === d.filter);
  return h('div', { class: 'filter-banner' }, iconEl('aperture', 15),
    h('span', { class: 'grow' }, t('filter_applied_on', cur?.name || t(`flt_${d.filter}`), d.filterStrength)),
    h('button', { class: 'link', onclick: () => openPanel('filters') }, t('filter_change')));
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
    btn(t('auto_straighten'), 'autofix', () => { const a = detectTilt(d.base); setAngle(a); angle.set(cr.angle); angleOut.value = cr.angle; syncNums(); toast(t('tilt_found', `${cr.angle.toFixed(1)}°`), 'ok'); }, 'ghost full')));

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
  // A forma selecionada continua selecionada ao escolher a ferramenta dela.
  const o = selected();
  if (id !== 'select' && !(o && o.type === id)) app.selected = null;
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
  if (o && objKey in o || (o && ['fill', 'bg', 'outline', 'shadow', 'dash', 'opacity', 'edge', 'gloss'].includes(objKey)) || (o?.type === 'arrow' && objKey === 'style') || (o?.type === 'pen' && objKey === 'tip')) {
    app.doc.checkpoint(`prop-${k}`);
    if (objKey === 'width' && o.type === 'highlighter') o.width = Math.max(14, v * 3) / view.zoom;
    else if (objKey === 'width') o.width = Math.max(1, v / view.zoom);
    else if (objKey === 'size') o.size = Math.max(6, v / view.zoom);
    else o[objKey] = v;
    app.doc.touch(); emit('doc-changed'); requestRender();
  }
}

// Miniaturas dos estilos prontos, desenhadas com o próprio motor das formas.
function quickStyles(kind, o) {
  const wrap = h('div', { class: 'qstyles' });
  for (const st of QUICK_STYLES) {
    const c = document.createElement('canvas');
    c.width = 96; c.height = 96;
    const x = c.getContext('2d');
    const base = { id: 'qs', width: 9, opacity: 1, dash: false };
    let sample;
    if (kind === 'rect') sample = { ...base, type: 'rect', x: 16, y: 22, w: 64, h: 52, radius: 10, fill: '' };
    else if (kind === 'ellipse') sample = { ...base, type: 'ellipse', x: 14, y: 22, w: 68, h: 52, fill: '' };
    else if (kind === 'line') sample = { ...base, type: 'line', x1: 16, y1: 76, x2: 80, y2: 20 };
    else sample = { ...base, type: 'arrow', x1: 14, y1: 80, x2: 82, y2: 18, style: o?.style || app.draw.arrowStyle || 'tapered', head: 'solid', width: 11 };
    applyQuickStyle(sample, st);
    drawObject(x, sample, null, null);
    wrap.append(h('button', { class: 'qstyle', type: 'button', title: t(`qs_${st.id}`), onclick: () => {
      const tgt = selected();
      app.draw.color = st.color; app.draw.edge = st.edge || null; app.draw.shadow = !!st.shadow; app.draw.gloss = !!st.gloss;
      if (st.fill !== undefined) app.draw.fill = st.fill;
      if (tgt && ['line', 'arrow', 'rect', 'ellipse'].includes(tgt.type)) { app.doc.checkpoint('style'); applyQuickStyle(tgt, st); app.doc.touch(); emit('doc-changed'); }
      requestRender(); renderPanel();
    } }, c));
  }
  return wrap;
}

function drawPanel(el) {
  const d = app.doc;
  const grid = h('div', { class: 'tool-grid' }, DRAW_TOOLS.map(([id, ic]) => h('button', { class: `tool ${app.tool === id ? 'on' : ''}`, title: withKbd(t(`tool_${id}`), `tool_${id}`), onclick: () => setTool(id) }, iconEl(ic, 18), h('span', {}, t(`tool_${id}`)))));
  el.append(grid);
  const o = selected();
  const kind = o?.type || app.tool;
  const s = app.draw;

  const props = section(o ? t('selected_object') : t('properties'));
  if (kind !== 'pixelate' && kind !== 'blur' && kind !== 'spotlight' && kind !== 'pan' && kind !== 'sticker') {
    props.append(field(t('color'), colorRow(palette(), o?.color || s.color, (c) => setProp('color', c))));
  }
  if (kind === 'pen') {
    props.append(field(t('brush_tip_title'), penControls({ value: o?.tip || s.tip, width: s.width, onTip: (v) => setProp('tip', v), onWidth: (v, commit) => { if (commit) setProp('width', v); else s.width = v; } })));
  } else if (['highlighter', 'line', 'arrow', 'rect', 'ellipse', 'select', 'counter'].includes(kind)) {
    props.append(slider({ label: t('thickness'), min: 1, max: 60, value: s.width, onChange: (v) => setProp('width', v), onInput: (v) => { s.width = v; } }));
  }
  // Estilos prontos e contorno externo: setas e formas com acabamento de captura de tela profissional.
  if (['line', 'arrow', 'rect', 'ellipse'].includes(kind)) {
    props.append(field(t('quick_styles'), quickStyles(kind, o)));
    if (kind === 'arrow') props.append(field(t('arrow_style'), segmented([{ value: 'tapered', label: t('arrow_tapered') }, { value: 'block', label: t('arrow_block') }, { value: 'line', label: t('arrow_line') }], o?.style || s.arrowStyle || 'line', (v) => setProp('arrowStyle', v, 'style'), 'sm wrap')));
    props.append(field(t('shape_edge'), colorRow(['', '#ffffff', '#000000', '#1c1c1e', '#ffcc00', ...palette().slice(0, 4)], o ? (o.edge || '') : (s.edge || ''), (c) => setProp('edge', c || null), true), t('shape_edge_hint')));
  }
  if (['rect', 'ellipse'].includes(kind)) {
    props.append(field(t('fill'), colorRow(['', '#ffffff', '#000000', ...palette().slice(0, 6), 'rgba(255,214,10,.35)'], o?.fill ?? s.fill, (c) => setProp('fill', c), true)));
    if (kind === 'rect') props.append(slider({ label: t('corner_radius'), min: 0, max: 80, value: o?.radius ?? s.radius, onChange: (v) => setProp('radius', v), onInput: (v) => { s.radius = v; } }));
  }
  if (['rect', 'ellipse', 'arrow'].includes(kind)) props.append(toggle(t('shape_gloss'), o?.gloss ?? !!s.gloss, (v) => setProp('gloss', v), t('shape_gloss_hint')));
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
  if (kind === 'sticker' && o?.badge) props.append(btn(t('badge_customize'), 'type', () => badgeEditor(o), 'primary full'));
  if (kind === 'sticker' && o) props.append(h('div', { class: 'row gap' }, btn(t('flip_h'), 'flipH', () => { d.checkpoint('flip'); o.flip = !o.flip; d.touch(); requestRender(); }, 'ghost grow')));
  el.append(props);
  if (o && !['pixelate', 'blur', 'spotlight'].includes(o.type)) el.append(animSection(o));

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

export function addSticker(src, aspect = 1, at = null, label = '', extra = null) {
  const d = app.doc;
  if (!d) return;
  const [x, y] = at || insertPoint();
  const w = Math.min(d.width, d.height) * 0.24;
  const hh = w / aspect;
  d.checkpoint('sticker');
  const o = { id: newId(), type: 'sticker', src, x: x - w / 2, y: y - hh / 2, w, h: hh, rot: 0, opacity: 1, label, ...(extra || {}) };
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
      if (cat === 'badges') for (const b of badgeTemplates()) if (!q || b.text.toLowerCase().includes(q)) out.push({ kind: 'svg', svg: badgeSVG(b.shape, b.text, b.pal), name: b.text, cat, badge: { shape: b.shape, text: b.text, pal: b.pal }, mine: b.id });
      for (const v of badgeVariants(cat)) { const text = t(v.key); if (!q || text.toLowerCase().includes(q)) out.push({ kind: 'svg', svg: badgeSVG(v.shape, text, v.pal), name: text, cat, badge: { shape: v.shape, text, pal: v.pal } }); }
    } else if (cat === 'icons') {
      for (const n of ICON_STICKERS) if (!q || n.toLowerCase().includes(q) || t(`ic_${n}`, '').toLowerCase().includes(q)) out.push({ kind: 'svg', svg: iconStickerSVG(n, col), name: n, cat });
    } else {
      for (const id of vectorStickers(cat)) if (!q || id.toLowerCase().includes(q) || t(`vs_${id}`, '').toLowerCase().includes(q)) out.push({ kind: 'svg', svg: vectorSVG(cat, id, col), name: t(`vs_${id}`, id), cat });
    }
  }
  return out.slice(0, q ? 400 : 2000);
}

// ---------- selos com texto próprio ----------
// O selo guarda forma, texto e cores: dá para reescrever depois (duplo clique)
// e guardar como modelo, que aparece primeiro em Selos.
export function badgeTemplates() { return (app.settings.badgeTemplates ||= []); }
export function badgeEditor(o = null, init = null) {
  const b = structuredClone(o?.badge || init || { shape: 'pill', text: t('st_sale'), pal: PALETTES[0] });
  const preview = h('div', { class: 'badge-preview checker' });
  const draw = () => { preview.replaceChildren(h('img', { src: svgURL(badgeSVG(b.shape, b.text || ' ', b.pal)), alt: '' })); };
  const textIn = h('input', { class: 'text', value: b.text, maxlength: 40, placeholder: t('badge_text_ph'), oninput: (e) => { b.text = e.target.value; draw(); } });
  const shapes = h('div', { class: 'chips' });
  const renderShapes = () => shapes.replaceChildren(...BADGE_SHAPE_IDS.map((id) => h('button', { class: `chip ${b.shape === id ? 'on' : ''}`, onclick: () => { b.shape = id; renderShapes(); draw(); } }, t(`badge_shape_${id}`))));
  renderShapes();
  const pals = h('div', { class: 'badge-pals' });
  const renderPals = () => pals.replaceChildren(...PALETTES.map((pp) => h('button', { class: `badge-pal ${pp[0] === b.pal[0] && pp[1] === b.pal[1] ? 'on' : ''}`, style: { '--bg': pp[0], '--fg': pp[1] }, title: pp.join(' / '), onclick: () => { b.pal = [...pp]; renderPals(); bgIn.value = pp[0]; fgIn.value = pp[1]; draw(); } }, 'Aa')));
  const bgIn = h('input', { type: 'color', value: b.pal[0], oninput: (e) => { b.pal = [e.target.value, b.pal[1]]; renderPals(); draw(); } });
  const fgIn = h('input', { type: 'color', value: b.pal[1], oninput: (e) => { b.pal = [b.pal[0], e.target.value]; renderPals(); draw(); } });
  renderPals();
  draw();
  const apply = () => {
    const svg = badgeSVG(b.shape, b.text || ' ', b.pal);
    const d = app.doc;
    if (o && d) {
      d.checkpoint('badge');
      const cx = o.x + o.w / 2, cy = o.y + o.h / 2;
      const ar = svgAspect(svg);
      o.src = svgURL(svg); o.badge = structuredClone(b); o.label = b.text;
      o.h = o.w / ar; o.x = cx - o.w / 2; o.y = cy - o.h / 2;
      d.touch(); emit('doc-changed'); requestRender();
    } else addSticker(svgURL(svg), svgAspect(svg), null, b.text, { badge: structuredClone(b) });
  };
  const saveTpl = () => {
    const list = badgeTemplates();
    if (!list.some((x) => x.text === b.text && x.shape === b.shape && x.pal[0] === b.pal[0] && x.pal[1] === b.pal[1])) list.unshift({ id: `b${Date.now().toString(36)}`, ...structuredClone(b) });
    app.settings.badgeTemplates = list.slice(0, 60);
    saveSettings();
    toast(t('badge_tpl_saved'), 'ok');
    if (app.panel === 'stickers') renderPanel();
  };
  const m = modal({
    title: o ? t('badge_customize') : t('badge_create'),
    body: h('div', { class: 'badge-editor' }, preview,
      h('div', { class: 'badge-side' },
        field(t('badge_text'), textIn),
        field(t('badge_shape'), shapes),
        field(t('badge_colors'), h('div', {}, pals, h('div', { class: 'row gap' }, h('label', { class: 'row gap small' }, bgIn, t('badge_bg')), h('label', { class: 'row gap small' }, fgIn, t('badge_fg'))))))),
    footer: [
      btn(t('badge_tpl_save'), 'bookmark', () => saveTpl(), 'ghost'),
      btn(o ? t('apply') : t('badge_insert'), o ? 'check' : 'plus', () => { apply(); m.close(); }, 'primary'),
    ],
  });
  setTimeout(() => { textIn.focus(); textIn.select(); }, 30);
}
app.hooks.editBadge = (o) => badgeEditor(o);

function stickersPanel(el) {
  // Figurinhas do WhatsApp a partir da imagem atual (estáticas ou animadas).
  el.append(h('div', { class: 'wa-card' },
    h('div', { class: 'wa-card-head' }, iconEl('whatsapp', 18), h('b', {}, t('wa_stickers')), h('small', { class: 'muted' }, t('wa_stickers_hint'))),
    h('div', { class: 'row gap wrap' },
      btn(t('wa_make_sticker'), 'sticker', () => { const d = app.doc; if (d) import('./whatsapp.js').then((W) => { app.settings.waSticker = { ...(app.settings.waSticker || {}), kind: 'static' }; W.stickerDialog(d.render(), d.meta.name); }); }, 'primary sm'),
      btn(t('wa_animated'), 'play', () => { const d = app.doc; if (d) import('./whatsapp.js').then((W) => { app.settings.waSticker = { ...(app.settings.waSticker || {}), kind: 'animated' }; W.stickerDialog(d.render(), d.meta.name); }); }, 'ghost sm'),
      btn(t('wa_pack'), 'layers', () => import('./whatsapp.js').then((W) => W.packDialog()), 'ghost sm'))));
  el.append(h('div', { class: 'row gap' }, btn(t('qr_title'), 'qr', () => app.hooks.openQR?.(), 'ghost sm grow')));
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
  if (['badges', 'celebrate', 'social', 'notices'].includes(stickerCat)) el.append(h('div', { class: 'row gap' },
    btn(t('badge_create'), 'type', () => badgeEditor(null, { shape: 'burst', text: t('st_sale'), pal: PALETTES[0] }), 'ghost sm grow'),
    h('small', { class: 'muted' }, t('badge_hint'))));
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
        else addSticker(svgURL(it.svg), svgAspect(it.svg), at, it.name, it.badge ? { badge: structuredClone(it.badge) } : null);
      };
      b.onclick = () => add(null);
      if (it.badge) {
        if (it.mine) b.classList.add('mine');
        b.oncontextmenu = (e) => { e.preventDefault(); contextMenu(e.clientX, e.clientY, [
          { label: t('badge_insert'), icon: 'plus', action: () => add(null) },
          { label: t('badge_customize'), icon: 'type', action: () => badgeEditor(null, it.badge) },
          it.mine ? { label: t('badge_tpl_delete'), icon: 'trash', danger: true, action: () => { app.settings.badgeTemplates = badgeTemplates().filter((x) => x.id !== it.mine); saveSettings(); renderGrid(); } } : null,
        ]); };
      }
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
  app.maskInverted = false;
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
    if (isCancel(err)) toast(t('cancelled'), 'info');
    else showError(err);
    renderPanel();
    return null;
  }
}

function removePanel(el) {
  const d = target();
  if (app.signatureMode) return signaturePanel(el);
  if (app.colorKey) return colorKeyPanel(el);
  if (app.maskActive) return maskPanel(el);
  if (app.skyEdit) return skyPanel(el);
  if (app.tool === 'redeye') return redEyePanel(el);
  const selTool = () => (ops.segModel() ? 'sam' : 'brush');
  detectBlock(el);

  const card = (ic, title, desc, onClick, cls = '') => h('button', { class: `rcard ${cls}`, onclick: onClick }, h('span', { class: 'rcard-ic' }, iconEl(ic, 20)), h('span', { class: 'rcard-txt' }, h('b', {}, title), h('small', {}, desc)));
  const cut = (invert) => run(() => ops.removeBackground({ subject: app.bgSubject || 'auto', replace: invert ? null : app.bgReplace || null, feather: app.bgFeather ?? 1, invert }), t(invert ? 'subject_removed' : 'bg_removed'));
  // Três perguntas simples: o que fica (fundo ou assunto), o que sai (um
  // objeto, pessoas) e o que muda (cor, céu, olhos). Cada cartão diz o resultado.
  el.append(h('div', { class: 'rgroup-title' }, t('rg_cutout')));
  el.append(h('div', { class: 'rcards' },
    card('bgRemove', t('rm_bg'), t('rm_bg_desc2'), () => cut(false), 'hero'),
    card('person', t('rm_subject'), t('rm_subject_desc'), () => cut(true)),
    card('scissors', t('rm_keep'), t('rm_keep_desc'), () => { app.maskActive = true; app.maskKeep = true; app.maskTool = selTool(); ensureMask(); updateCursor(); renderPanel(); })));
  el.append(h('div', { class: 'rgroup-title' }, t('rg_erase')));
  el.append(h('div', { class: 'rcards' },
    card('objectRemove', t('rm_object'), t('rm_object_desc'), () => { app.maskActive = true; app.maskKeep = false; app.maskTool = 'magic'; ensureMask(); updateCursor(); renderPanel(); requestRender(); }),
    card('users', t('rm_people'), t('rm_people_desc'), () => run(() => ops.removePeople(), t('people_removed'))),
    card('signature', t('rm_signature'), t('rm_signature_desc'), () => { app.signatureMode = true; app.signatureSource = d.base; d.checkpoint('signature'); app.sigOpts = { threshold: 50, smooth: 35, boost: 30, ink: 'original', inkColor: '#1a1a1a' }; applySignature(); renderPanel(); })));
  el.append(h('div', { class: 'rgroup-title' }, t('rg_change')));
  el.append(h('div', { class: 'rcards' },
    card('droplet', t('rm_color'), t('rm_color_desc'), () => enterColorKey()),
    card('cloud', t('rm_sky'), t('rm_sky_desc'), () => run(() => enterSky())),
    card('eye', t('rm_redeye'), t('rm_redeye_desc'), () => { app.tool = 'redeye'; updateCursor(); renderPanel(); })));

  // Opções do recorte de fundo (fechadas: o padrão já serve na maioria das fotos).
  const bgEngines = ops.BG_ENGINES;
  const engName = (e) => (e === 'none' ? t('engine_none') : t(`engine_${e}`));
  const opts = h('details', { class: 'psec rdetails', open: app.bgOptsOpen !== false, ontoggle: (e) => { app.bgOptsOpen = e.target.open; } }, h('summary', {}, h('h4', {}, t('bg_options'))),
    field(t('subject'), segmented([{ value: 'auto', label: t('subj_auto') }, { value: 'person', label: t('subj_person') }, { value: 'product', label: t('subj_product') }], app.bgSubject || 'auto', (v) => { app.bgSubject = v; }, 'wrap')),
    field(t('new_background'), segmented([{ value: '', label: t('bg_transparent') }, { value: '#ffffff', label: t('bg_white') }, { value: 'blur', label: t('bg_blur') }, { value: 'gradient', label: t('bg_gradient') }], app.bgReplace || '', (v) => { app.bgReplace = v || null; }, 'wrap')),
    slider({ label: t('edge_softness'), min: 0, max: 8, value: app.bgFeather ?? 1, onInput: (v) => { app.bgFeather = v; } }),
    field(t('bg_engine'), select(bgEngines.map((e) => ({ value: e, label: e === 'auto' ? t('engine_auto') : engName(e) })), app.settings.ai.bgEngine || 'auto', (v) => { app.settings.ai.bgEngine = v; saveSettings(); renderPanel(); }), t('engine_now', engName(ops.bgEngine()))),
    field(t('fill_engine'), select(ops.FILL_ENGINES.map((e) => ({ value: e, label: e === 'auto' ? t('engine_auto') : engName(e) })), app.settings.ai.fillEngine || 'auto', (v) => { app.settings.ai.fillEngine = v; saveSettings(); renderPanel(); }), t('engine_now', engName(ops.fillEngine()))));
  el.append(opts);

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
    h('p', { class: 'hint' }, ops.segModel() || ops.detectRole() ? t('ai_using', ops.segModel() || ops.detectRole().model) : t('need_ai_vision'))));

  aiWhere(el);
}

function brushSliders() { return brushControls(); }

// Borracha mágica: o traço vira máscara e some ao soltar o pincel; o modo
// continua ativo para apagar a próxima coisa.
export async function magicErase() {
  if (!app.mask || !app.maskActive || app.maskTool !== 'magic') return;
  const d = app.doc;
  const m = app.mask.data.slice();
  app.mask.data.fill(0); maskChanged();
  if (maskArea(m) < 4) return;
  const tm = maskToTarget(m);
  if (maskArea(tm) < 4) { toast(t('outside_layer'), 'info'); return; }
  await run(() => ops.fillMask(tm, 'magic-erase', undefined, { strength: (app.rmStrength ?? 100) / 100 }));
  if (app.maskActive) { ensureMask(); maskChanged(); }
  requestRender();
  return d;
}

// Fecha qualquer modo de edição aberto (corte, máscara, cor, assinatura, céu,
// olhos vermelhos) antes de outra ação, como as do assistente. O que já está
// na foto fica; o resto é descartado.
export function leaveModes() {
  if (app.crop) { app.crop = null; fit(); }
  if (app.colorKey) { app.colorKey = null; app.ckPreview = null; ckRestore(); }
  if (app.maskActive) { exitMask(); app.maskKeep = false; }
  if (app.signatureMode) { app.signatureMode = false; app.refineSource = app.signatureSource; }
  if (app.skyEdit) app.skyEdit = null;
  if (app.tool === 'redeye' || app.tool.startsWith('alpha') || app.tool.startsWith('rt-')) app.tool = 'select';
  updateCursor();
}

// ---------- mudar céu ----------
async function enterSky() {
  const d = target();
  const mask = await ops.skyMask();
  app.skyEdit = { source: d.base, mask, preset: 'blue', custom: null, harmonize: 40 };
  d.checkpoint('sky');
  applySky();
}
function applySky() {
  const d = target(), se = app.skyEdit;
  if (!se) return;
  d.base = ops.composeSkyCanvas(se.source, se.mask, se.custom || se.preset, se.harmonize / 100);
  d.baseVersion++; d.touch(); requestRender(); renderPanel();
}
const skyThumbs = new Map();
function skyThumb(id) {
  if (!skyThumbs.has(id)) skyThumbs.set(id, drawSky(id, 96, 60, makeCanvas, 5).toDataURL('image/jpeg', 0.85));
  return skyThumbs.get(id);
}
function skyPanel(el) {
  const se = app.skyEdit;
  el.append(h('div', { class: 'callout' }, iconEl('cloud', 16), h('span', {}, t('sky_hint'))));
  el.append(section(t('sky_choose'), h('div', { class: 'sky-grid' }, SKY_PRESETS.map((id) => h('button', { class: `sky-tile ${!se.custom && se.preset === id ? 'on' : ''}`, type: 'button', title: t(`sky_${id}`), onclick: () => { se.preset = id; se.custom = null; applySky(); } },
    h('img', { src: skyThumb(id), alt: '' }), h('span', {}, t(`sky_${id}`))))),
    btn(t('sky_custom'), 'image', async () => {
      const files = await window.prisma.fs.open({ title: t('sky_custom') });
      if (!files?.length) return;
      const bytes = await window.prisma.fs.read(files[0]);
      const im = new Image(); im.src = URL.createObjectURL(new Blob([bytes])); await im.decode();
      se.custom = im; applySky();
    }, `ghost full ${se.custom ? 'active' : ''}`)));
  el.append(section(t('sky_blend'), slider({ label: t('sky_harmonize'), min: 0, max: 100, value: se.harmonize, format: (v) => `${v}%`, reset: 40, onChange: (v) => { se.harmonize = v; applySky(); } })));
  el.append(h('div', { class: 'sticky-actions col' },
    btn(t('apply'), 'check', () => { app.skyEdit = null; emit('doc-changed'); renderPanel(); toast(t('sky_done'), 'ok'); }, 'primary full'),
    btn(t('cancel'), 'x', () => { app.skyEdit = null; app.doc.undo(); app.doc.future.pop(); requestRender(); renderPanel(); }, 'ghost full')));
}

// ---------- olhos vermelhos ----------
function redEyePanel(el) {
  el.append(h('div', { class: 'callout' }, iconEl('eye', 16), h('span', {}, t('redeye_hint'))));
  el.append(h('div', { class: 'col gap' },
    btn(t('redeye_auto'), 'autofix', () => run(() => ops.fixRedEyes(), t('redeye_done')), 'primary full'),
    slider({ label: t('redeye_size'), min: 4, max: 200, value: app.redeyeSize ?? 40, format: (v) => `${v}px`, reset: 40, onInput: (v) => { app.redeyeSize = v; } }),
    h('p', { class: 'hint' }, ops.detectRole() ? t('redeye_ai') : t('redeye_local')),
    btn(t('done'), 'check', () => { app.tool = 'select'; updateCursor(); renderPanel(); }, 'ghost full')));
}

// Quem faz cada tarefa: a IA é sempre na nuvem; sem chave, valem os modos sem IA.
function aiWhere(el) {
  const bg = ops.bgEngine(), fill = ops.fillEngine();
  const seg = ops.segModel();
  const box = h('div', { class: 'local-status' }, iconEl('cloud', 15), h('span', {},
    h('b', {}, t('proc_cloud_on')), h('br'),
    `${t('rm_bg')}: ${bg === 'none' ? t('engine_none') : bg === 'gemini' ? seg : t(`engine_${bg}`)}`, h('br'),
    `${t('remove_fill')}: ${fill === 'cloud' ? ops.aiRole('edit')?.model : t(`engine_${fill}`)}`, h('br'),
    `${t('mt_sam')}: ${seg || t('engine_none')}`,
    ops.cloudConfigured() ? '' : h('span', {}, h('br'), h('span', { class: 'bad' }, t('need_cloud_key')))));
  el.append(section(t('ai_processing'), box));
}

// ---------- remover por cor (conta-gotas ao vivo) ----------
const ckState = { proxy: null, key: '', timer: 0, orig: null, src: null, id: null };
// Camada ativa: a prévia entra no lugar dos pixels da camada só na tela; a
// imagem original fica guardada para amostrar, aplicar ou voltar.
function ckSource() {
  const T = target();
  if (!T.isLayer) return { T, canvas: T.base, layer: null };
  if (!ckState.orig || ckState.id !== T.layer.id) { ckState.orig = T.base; ckState.src = T.layer.src; ckState.id = T.layer.id; }
  return { T, canvas: ckState.orig, layer: T.layer };
}
export function ckRestore() {
  if (ckState.orig && ckState.src) primeRaster(ckState.src, ckState.orig);
  ckState.orig = null; ckState.src = null; ckState.id = null;
  requestRender();
}
// Cor sob o cursor, lida do alvo original (para a tela e o conta-gotas).
app.hooks.sampleSource = () => (app.colorKey && ckState.orig ? ckState.orig : null);
export function enterColorKey() {
  const d = app.doc;
  ckRestore();
  app.colorKey = { samples: [], seeds: [], tolerance: 22, softness: 12, contiguous: true, despill: true, invert: false };
  app.ckPreview = null;
  app.selected = null;
  ckState.key = '';
  d.checkpoint('color-key-start'); d.history.pop();
  updateCursor(); renderPanel(); requestRender();
}
function exitColorKey() { app.colorKey = null; app.ckPreview = null; ckRestore(); updateCursor(); renderPanel(); requestRender(); }
const ckOpts = (k, scale = 1) => ({ samples: k.samples.map((s) => s.rgb), seeds: k.seeds.map(([x, y]) => [x * scale, y * scale]), tolerance: k.tolerance * 0.6, softness: k.softness * 0.3, contiguous: k.contiguous, despill: k.despill, invert: k.invert });
export function colorKeyPreview() {
  const k = app.colorKey;
  if (!app.doc || !k) return;
  clearTimeout(ckState.timer);
  ckState.timer = setTimeout(() => {
    if (!app.colorKey) return;
    const { T, canvas, layer } = ckSource();
    const key = `${layer ? layer.id : T.baseVersion}|${canvas.width}`;
    if (ckState.key !== key) { ckState.key = key; ckState.proxy = canvasData(scaledCanvas(canvas, 1100)); }
    if (!k.samples.length) { app.ckPreview = null; if (layer) primeRaster(ckState.src, canvas); requestRender(); return; }
    const sc = ckState.proxy.width / canvas.width;
    const pv = dataToCanvas(colorKey(ckState.proxy, ckOpts(k, sc)));
    if (layer) { app.ckPreview = null; primeRaster(ckState.src, pv); } else app.ckPreview = pv;
    requestRender();
  }, 16);
}
function colorKeyPanel(el) {
  const k = app.colorKey;
  const hex = (rgb) => `#${rgb.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')}`;
  const live = h('div', { class: 'ck-live' }, h('i', { class: 'ck-sw', id: 'ck-hover-sw' }), h('span', { id: 'ck-hover-hex', class: 'mono' }, t('ck_hover')));
  el.append(h('div', { class: 'callout' }, iconEl('droplet', 16), h('span', {}, t('ck_hint'))));
  el.append(section(t('ck_live'), live,
    h('div', { class: 'ck-samples' },
      k.samples.length ? k.samples.map((sm, i) => h('button', { class: 'ck-chip', title: t('ck_remove_sample'), onclick: () => { k.samples.splice(i, 1); k.seeds.splice(i, 1); colorKeyPreview(); renderPanel(); } },
        h('i', { class: 'ck-sw', style: { background: hex(sm.rgb) } }), h('span', { class: 'mono' }, hex(sm.rgb)), iconEl('x', 12))) : h('p', { class: 'hint' }, t('ck_none')))));
  el.append(section(t('ck_options'),
    slider({ label: t('tolerance'), min: 1, max: 100, value: k.tolerance, onInput: (v) => { k.tolerance = v; colorKeyPreview(); } }),
    slider({ label: t('edge_softness'), min: 0, max: 100, value: k.softness, onInput: (v) => { k.softness = v; colorKeyPreview(); } }),
    toggle(t('ck_contiguous'), k.contiguous, (v) => { k.contiguous = v; colorKeyPreview(); }, t('ck_contiguous_hint')),
    toggle(t('ck_despill'), k.despill, (v) => { k.despill = v; colorKeyPreview(); }, t('ck_despill_hint')),
    toggle(t('ck_invert'), k.invert, (v) => { k.invert = v; colorKeyPreview(); })));
  el.append(h('div', { class: 'sticky-actions col' },
    btn(t('ck_apply'), 'check', () => applyColorKey(), `primary full ${k.samples.length ? '' : 'disabled'}`),
    btn(t('cancel'), 'x', () => exitColorKey(), 'ghost full')));
}
async function applyColorKey() {
  const k = app.colorKey;
  if (!k?.samples.length) return;
  const b = busy(t('removing_bg'), t('rm_color'), { onCancel: () => ops.cancelAI() });
  try {
    const { T, canvas, layer } = ckSource();
    const out = await pixelJob('colorKey', { img: canvasData(canvas), opts: ckOpts(k, 1) });
    if (layer) ckRestore();
    app.refineSource = canvas;
    T.setBase(dataToCanvas(out), 'color-key');
    app.colorKey = null; app.ckPreview = null;
    emit('doc-changed');
    toast(t('ck_done'), 'ok');
  } catch (err) { showError(err); }
  finally { b.done(); updateCursor(); renderPanel(); requestRender(); }
}
on('colorkey-pick', (ev) => {
  const k = app.colorKey;
  if (!k) return;
  const { add, remove } = ev;
  let { x, y, rgb } = ev;
  // Camada ativa: o ponto e a cor vêm dos pixels originais da camada.
  const src = ckSource();
  if (src.layer) {
    [x, y] = toTarget(x, y);
    if (x < 0 || y < 0 || x >= src.canvas.width || y >= src.canvas.height) return;
    const px = ctx2d(src.canvas).getImageData(Math.floor(x), Math.floor(y), 1, 1).data;
    rgb = [px[0], px[1], px[2]];
  }
  if (remove) {
    // Alt+clique: tira a amostra mais parecida.
    let bi = -1, bd = Infinity;
    k.samples.forEach((sm, i) => { const dd = Math.hypot(sm.rgb[0] - rgb[0], sm.rgb[1] - rgb[1], sm.rgb[2] - rgb[2]); if (dd < bd) { bd = dd; bi = i; } });
    if (bi >= 0) { k.samples.splice(bi, 1); k.seeds.splice(bi, 1); }
  } else if (add || !k.samples.length) { k.samples.push({ rgb }); k.seeds.push([x, y]); }
  else { k.samples = [{ rgb }]; k.seeds = [[x, y]]; }
  colorKeyPreview();
  renderPanel();
});
on('colorkey-hover', ({ rgb }) => {
  const sw = document.getElementById('ck-hover-sw'), tx = document.getElementById('ck-hover-hex');
  if (!sw || !tx) return;
  const hx = `#${rgb.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')}`;
  sw.style.background = hx; tx.textContent = `${hx.toUpperCase()} · RGB ${rgb.map(Math.round).join(', ')}`;
});

async function detectionsToMask() {
  const sel = app.detections.filter((x) => x.on);
  if (!sel.length) throw new Error(t('nothing_selected'));
  const b = busy(t('selecting'), '', { onCancel: () => ops.cancelAI() });
  try { const m = maskToDoc(await ops.masksForDetections(sel, b)); ensureMask(); app.mask.data = app.mask.data.map((v, i) => Math.max(v, m[i])); maskChanged(); } finally { b.done(); }
  app.detections = app.detections.filter((x) => !x.on); requestRender(); emit('detections');
}
on('detections-to-mask', () => run(detectionsToMask));

// Detecção prévia: vem antes de tudo. A foto é mapeada em elementos (no
// aparelho ou pela IA); tocar num elemento marca, e a máscara do que foi
// marcado aparece para conferir e ajustar antes de aplicar.
function detectBlock(el) {
  const dets = app.detections || [];
  const marked = dets.filter((x) => x.on);
  const q = h('input', { class: 'text', placeholder: t('detect_placeholder'), value: app.detQuery || '', oninput: (e) => { app.detQuery = e.target.value; } });
  const ai = !!ops.detectRole();
  const toMask = () => run(async () => {
    if (!app.maskActive) { app.maskActive = true; app.maskKeep = false; app.maskTool = 'brush'; app.maskInverted = false; ensureMask(); updateCursor(); }
    await detectionsToMask();
    renderPanel();
  });
  const list = dets.length ? h('div', { class: 'det-chips' }, dets.map((det) => h('button', { class: `det-chip ${det.on ? 'on' : ''}`, type: 'button', 'aria-pressed': det.on,
    onclick: () => { det.on = !det.on; requestRender(); emit('detections'); } },
    h('span', { class: 'det-n' }, det.id), h('span', { class: 'ellipsis' }, det.label)))) : null;
  el.append(h('section', { class: 'psec det-block' },
    h('h4', {}, iconEl('scan', 14), ' ', t('det_title')),
    h('p', { class: 'hint' }, dets.length ? t('det_tap_hint') : t('det_hint')),
    h('div', { class: 'row gap' },
      btn(t('det_local'), 'scan', () => run(async () => { await ops.detectLocal(); renderPanel(); }), `${dets.length && dets[0].local ? 'ghost' : 'primary'} grow`),
      btn(t('det_ai'), 'ai', () => { if (!ai) return toast(t('need_ai_vision'), 'info'); run(async () => { await ops.detectObjects((app.detQuery || '').trim()); renderPanel(); }); }, `ghost grow ${ai ? '' : 'disabled'}`)),
    ai ? q : null,
    list,
    dets.length ? h('div', { class: 'row gap wrap' },
      btn(t('det_all'), 'checkCircle', () => { for (const x of dets) x.on = !x.bg; requestRender(); emit('detections'); }, 'ghost sm'),
      btn(t('unmark'), 'x', () => { for (const x of dets) x.on = false; requestRender(); emit('detections'); }, 'ghost sm'),
      btn(t('det_clear'), 'trash', () => { app.detections = []; requestRender(); emit('detections'); }, 'ghost sm')) : null,
    dets.length ? btn(marked.length ? `${t(app.maskActive ? 'add_to_selection' : 'det_make_mask')} (${marked.length})` : t('det_pick_first'), 'target', toMask, `primary full ${marked.length ? '' : 'disabled'}`) : null));
}

function maskPanel(el) {
  const d = app.doc;
  detectBlock(el);
  const tools = [...(app.maskKeep ? [] : [{ value: 'magic', icon: 'ai', label: t('mt_magic') }]), { value: 'sam', icon: 'target', label: t('mt_sam') }, { value: 'brush', icon: 'brush', label: t('mt_brush') }, { value: 'erase', icon: 'eraser', label: t('mt_erase') }, { value: 'box', icon: 'scan', label: t('mt_box') }, { value: 'wand', icon: 'wand', label: t('mt_wand') }];
  el.append(h('div', { class: 'callout' }, iconEl('info', 16), h('span', {}, t(`mt_${app.maskTool}_hint`))));
  el.append(segmented(tools, app.maskTool, (v) => { app.maskTool = v; app.samPoints = []; updateCursor(); renderPanel(); requestRender(); }, tools.length > 5 ? 'tools6' : 'tools5'));
  if ((app.maskTool === 'sam' || app.maskTool === 'box') && !ops.segModel()) el.append(h('p', { class: 'hint' }, iconEl('cloud', 12), ' ', t(app.maskTool === 'sam' ? 'need_seg' : 'box_no_cloud')));
  if (app.maskTool === 'brush' || app.maskTool === 'erase' || app.maskTool === 'magic') el.append(section(t('brush_tip_title'), brushSliders()));
  if (app.maskTool === 'wand') {
    // Mexer em qualquer opção refaz o último clique na hora: dá para ver a
    // seleção crescer ou encolher antes de aplicar.
    const live = (k) => (v) => { app[k] = v; wandApply(true); };
    const done2 = () => { wandApply(); };
    el.append(section(t('wand_opts'),
      slider({ label: t('tolerance'), min: 1, max: 100, value: app.wandTolerance ?? 32, reset: 32, onInput: live('wandTolerance'), onChange: done2 }),
      slider({ label: t('wand_softness'), min: 0, max: 100, value: app.wandSoftness ?? 35, format: (v) => `${v}%`, reset: 35, onInput: live('wandSoftness'), onChange: done2 }),
      field(t('wand_sample'), segmented([{ value: 0, label: t('wand_sample_pt') }, { value: 1, label: '3×3' }, { value: 2, label: '5×5' }], app.wandSample ?? 1, (v) => { app.wandSample = v; wandApply(); })),
      toggle(t('contiguous'), app.wandContiguous !== false, (v) => { app.wandContiguous = v; wandApply(); }),
      toggle(t('wand_edges'), app.wandEdges !== false, (v) => { app.wandEdges = v; wandApply(); }, t('wand_edges_hint')),
      app.wandLast ? h('p', { class: 'hint' }, iconEl('info', 12), ' ', t('wand_live_hint')) : null));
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
      btn(t('invert'), 'contrast', () => { app.maskInverted = !app.maskInverted; mOp((m) => invertMask(m)); }, `ghost sm ${app.maskInverted ? 'active' : ''}`),
      btn(t('clear'), 'x', () => mOp((m) => m.fill(0)), 'ghost sm'),
      btn(t('new_object'), 'plus', () => { app.samPoints = []; renderPanel(); }, 'ghost sm'))));

  // Depois de selecionar: o que fazer com a seleção, em cartões com o resultado escrito.
  const has = area > 0;
  const strength = () => (app.rmStrength ?? 100) / 100;
  const feathered = () => maskToTarget(featherMask(app.mask.data, d.width, d.height, app.rmFeather ?? 1));
  // Intensidade e borda: valem para o que for aplicado a seguir.
  el.append(section(t('rm_tuning'),
    slider({ label: t('rm_strength'), min: 10, max: 100, value: app.rmStrength ?? 100, format: (v) => `${v}%`, reset: 100, onInput: (v) => { app.rmStrength = v; } }),
    slider({ label: t('edge_softness'), min: 0, max: 12, value: app.rmFeather ?? 1, reset: 1, onInput: (v) => { app.rmFeather = v; } }),
    h('p', { class: 'hint' }, t('rm_tuning_hint'))));
  const outcome = (ic, title, desc, fn, primary = false) => h('button', { class: `outcome ${primary ? 'on' : ''}`, type: 'button', disabled: !has, onclick: fn }, h('b', {}, iconEl(ic, 14), title), h('small', {}, desc));
  el.append(h('div', { class: 'sticky-actions col' },
    h('div', { class: 'sel-preview' }, iconEl(app.maskInverted ? 'contrast' : 'target', 14),
      h('span', { class: 'grow' }, has ? t(app.maskInverted ? 'sel_is_inverted' : 'sel_is_normal', `${pct}%`) : t('mask_empty')),
      btn(t('invert'), 'contrast', () => { if (!app.mask) return; app.mask.data = invertMask(app.mask.data); app.maskInverted = !app.maskInverted; app.samPoints = []; maskChanged(); renderPanel(); }, `ghost xs ${app.maskInverted ? 'active' : ''}`)),
    h('div', { class: 'outcomes' },
      app.maskKeep ? null : outcome('wand', t('remove_fill'), t('oc_fill_desc'), () => run(async () => { const m = maskToTarget(app.mask.data); exitMask(); app.maskKeep = false; app.maskInverted = false; if (maskArea(m) < 4) throw new Error(t('outside_layer')); await ops.fillMask((app.rmFeather ?? 1) > 1 ? featherMask(m, target().width, target().height, (app.rmFeather ?? 1) - 1) : m, 'remove', undefined, { strength: strength() }); }, t('object_removed')), !app.maskKeep),
      outcome('scissors', t('keep_selection'), t('oc_keep_desc'), () => { const m = feathered(); exitMask(); app.maskKeep = false; app.maskInverted = false; ops.cutoutMask(m, true, { strength: strength() }); renderPanel(); toast(t('cutout_done'), 'ok'); }, app.maskKeep),
      outcome('eraser', t('make_transparent'), t('oc_clear_desc'), () => { const m = feathered(); exitMask(); app.maskInverted = false; ops.cutoutMask(m, false, { strength: strength() }); renderPanel(); }),
      outcome('layers', t('layer_from_sel'), t('oc_layer_desc'), () => { layerFromSelection(); exitMask(); app.maskKeep = false; app.maskInverted = false; renderPanel(); requestRender(); })),
    btn(t('cancel'), 'x', () => { exitMask(); app.maskKeep = false; app.maskInverted = false; app.detections = []; renderPanel(); requestRender(); }, 'ghost full')));
}

function applySignature() {
  const d = target();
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
  // Fundo: transparente (PNG, WEBP…) por padrão; ou uma cor sólida.
  const bgColors = ['#ffffff', '#000000', '#f5f5f4', '#1f2937'];
  if (fmt.alpha) el.append(toggle(t('export_transparent'), ex.transparent !== false, (v) => { ex.transparent = v; saveSettings(); renderPanel(); }, t('export_transparent_hint')));
  else el.append(h('p', { class: 'hint' }, iconEl('info', 13), ' ', t('no_alpha_note')));
  if (!fmt.alpha || ex.transparent === false) el.append(field(t('export_bg'), colorRow(bgColors, ex.background || '#ffffff', (c) => { ex.background = c; saveSettings(); })));
  el.append(h('div', { class: 'col gap' },
    btn(t('save_as'), 'save', () => emit('export', {}), 'primary full'),
    btn(t('copy_image'), 'copy', () => emit('copy'), 'ghost full'),
    btn(t('print'), 'printer', () => emit('print'), 'ghost full')));
  el.append(h('p', { class: 'hint' }, iconEl('shield', 13), ' ', t('original_safe')));
}
