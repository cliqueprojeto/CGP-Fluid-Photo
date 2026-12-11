// GCP-Prisma — núcleo da interface.
import { app, on, emit, saveSettings, DEFAULT_SETTINGS } from './state.js';
import { t, tn, setLang, lang, resolveLang, LANGS } from './i18n.js';
import { h, $, $$, iconEl, iconBtn, btn, toast, modal, modalOpen, confirmDialog, choiceDialog, contextMenu, busy, fmtBytes, segmented } from './ui.js';
import { resolveTheme, tokens, applyTokens, THEMES } from './themes.js';
import { Doc, decodeBytes, makeCanvas, ctx2d, scaledCanvas, rotate90, flip, cropRotate, inscribedRect, resizeDoc } from './doc.js';
import { initStage, fit, zoomBy, zoom100, zoomTo, view, requestRender, updateCursor, insertPoint, closeTextEditor, selectionScreenBox, toImage } from './stage.js';
import { initPanels, openPanel, renderPanel, setTool, duplicateSelected, deleteSelected, applyCrop, enterCrop, addSticker, detectTilt, palette } from './panels.js';
import { initAssistant } from './assistant.js';
import { openSettings, openThemes, openAISetup, openSupport, openAbout, openShortcuts, creditCard } from './dialogs.js';
import { openPrint } from './print.js';
import { encode, FORMATS, canvasBytes } from './export.js';
import { autoEnhance, ADJUST_DEFAULTS, FILTERS } from './adjust.js';
import { canvasData } from './doc.js';
import { newId, measureText } from './objects.js';
import { badgeSVG, svgURL, emojiURL } from './stickers.js';
import * as ops from './ops.js';

const P = window.prisma;

// ---------------------------------------------------------------- início
async function init() {
  const [info, settings, omarchy, rounding, keys] = await Promise.all([P.info(), P.settings.get(), P.theme.omarchy(), P.theme.rounding(), P.keys.status()]);
  app.info = info;
  app.settings = deepMerge(structuredClone(DEFAULT_SETTINGS), settings || {});
  app.omarchy = omarchy;
  app.rounding = rounding ?? 0;
  app.keys = keys;
  setLang(resolveLang(app.settings.lang, info));
  applyTheme();
  buildShell();
  initStage();
  initPanels();
  initAssistant();
  bindGlobal();
  P.theme.onOmarchy((th) => { app.omarchy = th; applyTheme(); renderSidebar(); });
  P.theme.onRounding((r) => { app.rounding = r ?? 0; applyTheme(); });
  P.onOpenFiles((files) => openTargets(files));
  // Fontes salvas (pastas importadas).
  app.sources = (app.settings.sources || []).map((s) => ({ ...s, items: [] }));
  await refreshSources(true);
  const pending = await P.pendingFiles();
  if (pending.length) await openTargets(pending);
  else setMode(app.images.length ? 'gallery' : 'gallery');
  document.body.classList.remove('booting');
  // Gancho só para o modo de captura (verificação visual automatizada).
  if (info.screenshot) window.__prisma = { app, setMode, openTargets, openIndex, openPanel, setTool, openSupport, openAbout, openSettings, openThemes, openAISetup, openShortcuts, openPrint, toggleAssistant, exportDialog, execTool, ops, emit, setLang, applyTheme, buildShell };
  if (app.settings.updates && !info.screenshot) checkUpdates();
}

function deepMerge(a, b) {
  for (const [k, v] of Object.entries(b || {})) {
    if (v && typeof v === 'object' && !Array.isArray(v) && a[k] && typeof a[k] === 'object' && !Array.isArray(a[k])) deepMerge(a[k], v);
    else a[k] = v;
  }
  return a;
}

// ---------------------------------------------------------------- tema
async function applyTheme() {
  const { light, palette: pal } = resolveTheme(app.settings.theme, app.settings.mode, app.omarchy);
  app.themeLight = light;
  const tk = tokens(pal, light);
  applyTokens(document.body, tk);
  document.body.style.setProperty('--radius', `${Math.min(14, app.rounding)}px`);
  document.body.style.setProperty('--radius-sm', `${Math.min(6, app.rounding)}px`);
  document.body.classList.toggle('light', light);
  document.body.classList.toggle('rounded', app.rounding > 0);
  const svg = await P.theme.iconSVG({ colors: { ...pal, accent: tk['--accent'], red: tk['--red'], orange: tk['--orange'], yellow: tk['--yellow'], green: tk['--green'], cyan: tk['--cyan'], blue: tk['--blue'], magenta: tk['--magenta'] } });
  app.iconURL = svgURL(svg);
  for (const img of $$('img.app-icon')) img.src = app.iconURL;
  let link = document.querySelector('link[rel=icon]');
  if (!link) { link = h('link', { rel: 'icon' }); document.head.append(link); }
  link.href = app.iconURL;
  requestRender();
}

// ---------------------------------------------------------------- casca
function buildShell() {
  document.documentElement.lang = { pt: 'pt-BR', en: 'en', es: 'es' }[lang()];
  renderSidebar();
  renderTopbar();
  renderStatus();
  renderEmpty();
  $('#nav-prev').replaceChildren(iconEl('chevronLeft', 26));
  $('#nav-next').replaceChildren(iconEl('chevronRight', 26));
  $('#nav-prev').onclick = () => navigate(-1);
  $('#nav-next').onclick = () => navigate(1);
  $('#nav-prev').title = t('previous');
  $('#nav-next').title = t('next');
  $('#drop-hint').replaceChildren(h('div', {}, iconEl('upload', 34), h('b', {}, t('drop_here'))));
}

function renderSidebar() {
  const sb = $('#sidebar');
  syncSidebar();
  const allCount = app.images.length;
  const srcItem = (id, ic, label, count, extra) => h('button', { class: `nav-item ${app.source === id ? 'on' : ''}`, onclick: () => { app.source = id; renderSidebar(); setMode('gallery'); }, title: typeof label === 'string' ? label : '' },
    iconEl(ic, 16), h('span', { class: 'grow ellipsis' }, label), count !== undefined ? h('span', { class: 'count' }, count) : null, extra || null);
  sb.replaceChildren(
    h('div', { class: 'brand' },
      h('img', { class: 'app-icon', src: app.iconURL || 'assets/icon.svg', alt: '' }),
      h('div', {}, h('div', { class: 'brand-name' }, 'GCP-Prisma'), h('div', { class: 'brand-sub' }, t('tagline')))),
    h('div', { class: 'side-actions' },
      btn(t('open_images'), 'open', () => openDialog(), 'primary full', 'Ctrl+O'),
      btn(t('import_folder'), 'folderPlus', () => openFolderDialog(), 'ghost full', 'Ctrl+Shift+O')),
    h('div', { class: 'side-scroll' },
      h('div', { class: 'side-label' }, t('library')),
      srcItem('all', 'images', t('all_images'), allCount),
      srcItem('recent', 'clock', t('recent'), Math.min(60, allCount)),
      app.sources.length ? h('div', { class: 'side-label row' }, h('span', { class: 'grow' }, t('folders')), iconBtn('refresh', t('refresh'), () => refreshSources(true), 'xs')) : null,
      app.sources.map((s) => srcItem(s.path, s.temp ? 'fileImage' : 'folder', s.temp ? t('opened_files') : baseName(s.path), s.items.length,
        iconBtn('x', t('remove_folder'), (e) => { e.stopPropagation(); removeSource(s.path); }, 'xs hover-only')))),
    h('nav', { class: 'side-nav' },
      navBtn('sparkles', t('ai_and_models'), () => openAISetup()),
      navBtn('palette', t('themes'), () => openThemes()),
      navBtn('settings', t('settings'), () => openSettings()),
      navBtn('keyboard', t('shortcuts'), () => openShortcuts()),
      navBtn('heart', t('support'), () => openSupport(), 'love'),
      navBtn('info', t('about'), () => openAbout())),
    h('div', { class: 'side-foot' }, h('div', { class: 'version' }, `${t('version')} ${app.info.version}`), creditCard(true)));
}

const navBtn = (ic, label, fn, cls = '') => h('button', { class: `nav-item ${cls}`, onclick: fn }, iconEl(ic, 16), h('span', {}, label));
const baseName = (p) => p.split('/').filter(Boolean).pop() || p;

function renderTopbar() {
  const tb = $('#topbar');
  const d = app.doc;
  const modeSeg = segmented([
    { value: 'gallery', label: t('mode_gallery'), icon: 'grid' },
    { value: 'viewer', label: t('mode_viewer'), icon: 'eye' },
    { value: 'edit', label: t('mode_edit'), icon: 'sliders' },
  ], app.mode, (v) => setMode(v), 'modes');
  const langSeg = h('div', { class: 'seg lang' }, LANGS.map((l) => h('button', { class: `seg-btn ${lang() === l ? 'on' : ''}`, onclick: () => { app.settings.lang = l; saveSettings(); emit('lang'); }, title: t(`lang_${l}`) }, l.toUpperCase())));
  tb.replaceChildren(
    h('div', { class: 'tb-left' },
      iconBtn('sidebar', t('toggle_sidebar'), () => {
        // No editor a barra começa recolhida para dar espaço à imagem; fora dele a escolha é salva.
        if (app.mode === 'edit') app.sidebarInEdit = !app.sidebarInEdit;
        else { app.settings.sidebar = !app.settings.sidebar; saveSettings(); }
        syncSidebar();
      }),
      d ? h('div', { class: 'doc-title' },
        h('b', { class: 'ellipsis', title: d.meta.path || d.meta.name }, d.meta.name),
        d.dirty ? h('span', { class: 'dirty', title: t('unsaved') }) : null,
        h('small', {}, `${d.width} × ${d.height}`)) : h('div', { class: 'doc-title' }, h('b', {}, t(`mode_${app.mode}`))),
      d && app.mode !== 'gallery' ? h('div', { class: 'tb-group' },
        iconBtn('undo', `${t('undo')} (Ctrl+Z)`, () => undo(), d.history.length ? '' : 'disabled'),
        iconBtn('redo', `${t('redo')} (Ctrl+Shift+Z)`, () => redo(), d.future.length ? '' : 'disabled')) : null,
      d && app.mode !== 'gallery' ? h('div', { class: 'tb-group zoom' },
        iconBtn('zoomOut', t('zoom_out'), () => zoomBy(1 / 1.25)),
        h('button', { class: 'zoom-val', onclick: () => (view.fitted ? zoom100() : fit()), title: t('zoom_toggle') }, `${Math.round(view.zoom * 100)}%`),
        iconBtn('zoomIn', t('zoom_in'), () => zoomBy(1.25)),
        iconBtn('fit', t('fit'), () => fit())) : null),
    h('div', { class: 'tb-center' }, modeSeg),
    h('div', { class: 'tb-right' },
      d ? iconBtn('download', t('save_as'), () => exportDialog(), 'tb-save') : null,
      h('button', { class: `btn ${$('#assistant').hidden ? 'ghost' : 'accent'} assistant-btn`, onclick: () => toggleAssistant(), title: 'Ctrl+J' }, iconEl('sparkles', 15), h('span', {}, t('assistant'))),
      langSeg,
      iconBtn(app.themeLight ? 'moon' : 'sun', t('toggle_mode'), () => { app.settings.mode = app.themeLight ? 'dark' : 'light'; saveSettings(); emit('theme'); }),
      iconBtn('palette', t('themes'), () => openThemes()),
      iconBtn('heart', t('support'), () => openSupport(), 'love')));
}

function renderStatus() {
  const s = $('#statusbar');
  const d = app.doc;
  const item = app.images[app.index];
  s.replaceChildren(
    h('span', {}, d ? `${d.width} × ${d.height} px` : tn('n_images', app.images.length)),
    d?.meta.size ? h('span', {}, fmtBytes(d.meta.size)) : null,
    d ? h('span', {}, (d.meta.name.split('.').pop() || '').toUpperCase()) : null,
    item && app.mode !== 'gallery' ? h('span', {}, `${app.index + 1} / ${app.images.length}`) : null,
    h('span', { class: 'grow' }),
    h('span', { class: 'hint-text', id: 'status-hint' }, statusHint()),
    d && app.mode !== 'gallery' ? h('span', { id: 'status-zoom' }, `${Math.round(view.zoom * 100)}%`) : null,
    h('span', { class: 'ai-dot', title: t('ai_status') }, h('i', { class: app.settings.ai.agent ? 'on' : '' }), app.settings.ai.agent ? app.settings.ai.agent.model : t('ai_off')));
}

function statusHint() {
  if (app.mode === 'gallery') return t('hint_gallery');
  if (app.mode === 'viewer') return t('hint_viewer');
  if (app.crop) return t('hint_crop');
  if (app.maskActive) return t(`mt_${app.maskTool}_hint`);
  return t(`hint_tool_${app.tool}`, t('hint_edit'));
}

function syncSidebar() {
  const open = app.mode === 'edit' ? !!app.sidebarInEdit : app.settings.sidebar;
  $('#sidebar').classList.toggle('collapsed', !open);
}

// Sem nenhuma imagem, a galeria dá lugar à tela de boas-vindas (que vive no visualizador).
function updateEmpty() {
  const empty = !app.doc && !app.images.length;
  const gallery = app.mode === 'gallery' && !empty;
  $('#gallery').hidden = !gallery;
  $('#viewer').hidden = gallery;
  $('#empty').hidden = !empty;
}

function renderEmpty() {
  const e = $('#empty');
  e.replaceChildren(h('div', { class: 'hero' },
    h('img', { class: 'app-icon hero-icon', src: app.iconURL || 'assets/icon.svg', alt: '' }),
    h('h1', {}, t('hero_title')),
    h('p', { class: 'muted' }, t('hero_sub')),
    h('div', { class: 'row gap center wrap' },
      btn(t('open_images'), 'open', () => openDialog(), 'primary lg'),
      btn(t('import_folder'), 'folderPlus', () => openFolderDialog(), 'ghost lg'),
      btn(t('paste_image'), 'paste', () => pasteImage(), 'ghost lg')),
    h('div', { class: 'hero-feats' }, [['sparkles', 'feat_ai'], ['bgRemove', 'feat_remove'], ['crop', 'feat_crop'], ['pen', 'feat_draw'], ['sticker', 'feat_stickers'], ['printer', 'feat_print']].map(([ic, k]) => h('div', {}, iconEl(ic, 18), h('span', {}, t(k))))),
    h('small', { class: 'muted' }, t('hero_drop'))));
}

// ---------------------------------------------------------------- modos
function setMode(mode) {
  if (mode !== 'gallery' && !app.doc) {
    if (app.images.length) { openIndex(app.index >= 0 ? app.index : 0, mode); return; }
    mode = 'gallery';
  }
  if (app.mode === 'edit' && mode !== 'edit') { closeTextEditor(); if (app.crop) app.crop = null; app.maskActive = false; app.mask = null; app.detections = []; }
  app.mode = mode;
  document.body.dataset.mode = mode;
  updateEmpty();
  syncSidebar();
  $('#panel').hidden = mode !== 'edit';
  $('#filmstrip').hidden = mode !== 'viewer' || !app.settings.filmstrip || app.images.length < 2;
  const showNav = mode === 'viewer' && app.images.length > 1;
  $('#nav-prev').hidden = !showNav;
  $('#nav-next').hidden = !showNav;
  if (mode === 'gallery') renderGallery();
  if (mode === 'viewer') renderFilmstrip();
  if (mode === 'edit') { if (app.panel === 'crop') enterCrop(); renderPanel(); }
  if (mode === 'viewer') { app.selected = null; }
  updateCursor();
  renderTopbar();
  renderStatus();
  requestAnimationFrame(() => fit());
  renderFloatbar();
}

function toggleAssistant(force) {
  const a = $('#assistant');
  a.hidden = force !== undefined ? !force : !a.hidden;
  renderTopbar();
  setTimeout(() => { fit(); if (!a.hidden) a.querySelector('textarea')?.focus(); }, 30);
}

// ---------------------------------------------------------------- biblioteca
function currentList() {
  let list;
  if (app.source === 'all' || app.source === 'recent') list = app.sources.flatMap((s) => s.items);
  else list = app.sources.find((s) => s.path === app.source)?.items || [];
  const seen = new Set();
  list = list.filter((x) => (seen.has(x.path) ? false : seen.add(x.path)));
  if (app.source === 'recent') return [...list].sort((a, b) => b.mtime - a.mtime).slice(0, 60);
  const s = app.settings.sort;
  return [...list].sort((a, b) => (s === 'name' ? a.name.localeCompare(b.name, undefined, { numeric: true }) : s === 'size' ? b.size - a.size : b.mtime - a.mtime));
}

async function refreshSources(quiet) {
  for (const s of app.sources) {
    if (s.temp) continue;
    s.items = await P.fs.list(s.path, s.recursive);
  }
  app.images = currentList();
  if (!quiet) toast(tn('n_images', app.images.length), 'info');
  renderSidebar();
  if (app.mode === 'gallery') renderGallery();
}

async function addFolder(path, recursive = true) {
  if (!app.sources.find((s) => s.path === path)) {
    app.sources.push({ path, recursive, items: [] });
    app.settings.sources = app.sources.filter((s) => !s.temp).map(({ path: p, recursive: r }) => ({ path: p, recursive: r }));
    saveSettings();
  }
  const s = app.sources.find((x) => x.path === path);
  const b = busy(t('reading_folder'), path);
  try { s.items = await P.fs.list(path, recursive); } finally { b.done(); }
  app.source = path;
  app.images = currentList();
  renderSidebar();
  return s;
}

function removeSource(path) {
  app.sources = app.sources.filter((s) => s.path !== path);
  app.settings.sources = app.sources.filter((s) => !s.temp).map(({ path: p, recursive: r }) => ({ path: p, recursive: r }));
  saveSettings();
  if (app.source === path) app.source = 'all';
  app.images = currentList();
  renderSidebar();
  if (app.mode === 'gallery') renderGallery();
}

function addTempFiles(items) {
  let s = app.sources.find((x) => x.temp);
  if (!s) { s = { path: '::opened', temp: true, items: [] }; app.sources.unshift(s); }
  for (const it of items) if (!s.items.find((x) => x.path === it.path)) s.items.push(it);
  return s;
}

async function openTargets(targets) {
  const files = targets.filter((x) => x.type === 'file');
  const folders = targets.filter((x) => x.type === 'folder');
  for (const f of folders) await addFolder(f.path, true);
  if (files.length) {
    // "Abrir com" uma imagem: carrega a pasta dela para navegar com ← →.
    const first = files[0].path;
    if (files.length === 1) {
      const dir = first.slice(0, first.lastIndexOf('/')) || '/';
      const items = await P.fs.list(dir, false);
      const s = addTempFiles(items.length ? items : [{ path: first, name: baseName(first), size: 0, mtime: Date.now() }]);
      app.source = s.path;
    } else {
      const items = [];
      for (const f of files) { try { const st = await P.fs.stat(f.path); items.push({ path: f.path, name: baseName(f.path), size: st.size, mtime: st.mtime }); } catch { /* sumiu */ } }
      const s = addTempFiles(items);
      app.source = s.path;
    }
    app.images = currentList();
    renderSidebar();
    const idx = app.images.findIndex((x) => x.path === first);
    await openIndex(Math.max(0, idx), 'viewer');
  } else if (folders.length) {
    setMode('gallery');
  }
}

async function openDialog() {
  const paths = await P.fs.open({ title: t('open_images') });
  if (paths.length) await openTargets(paths.map((p) => ({ type: 'file', path: p })));
}

async function openFolderDialog() {
  const paths = await P.fs.open({ title: t('import_folder'), folder: true });
  if (!paths.length) return;
  for (const p of paths) await addFolder(p, true);
  setMode('gallery');
  toast(tn('n_images', app.images.length), 'ok');
}

// Miniaturas: geradas sob demanda, quatro por vez.
const thumbs = new Map();
const thumbQueue = [];
let thumbActive = 0;
function thumb(item, img) {
  if (thumbs.has(item.path)) { img.src = thumbs.get(item.path); img.classList.add('ready'); return; }
  thumbQueue.push({ item, img });
  pumpThumbs();
}
async function pumpThumbs() {
  while (thumbActive < 4 && thumbQueue.length) {
    const { item, img } = thumbQueue.shift();
    if (!img.isConnected) continue;
    if (thumbs.has(item.path)) { img.src = thumbs.get(item.path); img.classList.add('ready'); continue; }
    thumbActive++;
    (async () => {
      try {
        const bytes = await P.fs.read(item.path);
        const blob = new Blob([bytes], { type: item.name.toLowerCase().endsWith('.svg') ? 'image/svg+xml' : '' });
        let url;
        try {
          const bmp = await createImageBitmap(blob, { imageOrientation: 'from-image' });
          const k = Math.min(1, 360 / Math.max(bmp.width, bmp.height));
          const c = makeCanvas(bmp.width * k, bmp.height * k);
          const x = ctx2d(c); x.imageSmoothingQuality = 'medium'; x.drawImage(bmp, 0, 0, c.width, c.height);
          bmp.close?.();
          item.w = bmp.width; item.h = bmp.height;
          url = URL.createObjectURL(await new Promise((r) => c.toBlob(r, 'image/webp', 0.82)));
        } catch { url = URL.createObjectURL(blob); }
        thumbs.set(item.path, url);
        img.src = url;
        img.classList.add('ready');
      } catch { img.classList.add('broken'); }
      thumbActive--;
      pumpThumbs();
    })();
  }
}

const io = new IntersectionObserver((entries) => {
  for (const e of entries) if (e.isIntersecting) { io.unobserve(e.target); thumb(e.target._item, e.target); }
}, { rootMargin: '400px' });

function thumbImg(item) {
  const img = h('img', { alt: item.name, draggable: 'false' });
  img._item = item;
  io.observe(img);
  return img;
}

function renderGallery() {
  const g = $('#gallery');
  app.images = currentList();
  const list = app.images;
  const title = app.source === 'all' ? t('all_images') : app.source === 'recent' ? t('recent') : app.source === '::opened' ? t('opened_files') : baseName(app.source);
  const head = h('div', { class: 'gal-head' },
    h('div', {}, h('h2', {}, title), h('small', { class: 'muted' }, tn('n_images', list.length))),
    h('div', { class: 'row gap' },
      segmented([{ value: 'date', label: t('sort_date') }, { value: 'name', label: t('sort_name') }, { value: 'size', label: t('sort_size') }], app.settings.sort, (v) => { app.settings.sort = v; saveSettings(); renderGallery(); }),
      h('input', { type: 'range', class: 'thumb-size', min: 110, max: 320, value: app.settings.thumbSize, title: t('thumb_size'), oninput: (e) => { app.settings.thumbSize = +e.target.value; g.style.setProperty('--thumb', `${e.target.value}px`); saveSettings(); } }),
      list.length ? btn(t('slideshow'), 'play', () => { openIndex(0, 'viewer').then(() => toggleSlideshow(true)); }, 'ghost') : null,
      list.length ? btn(t('print_contact'), 'printer', () => openContactSheet(), 'ghost') : null));
  g.style.setProperty('--thumb', `${app.settings.thumbSize}px`);
  if (!list.length) {
    g.replaceChildren(head, h('div', { class: 'gal-empty' }));
    updateEmpty();
    return;
  }
  updateEmpty();
  // Agrupa por mês (ou por pasta na visão geral com várias pastas).
  const groups = new Map();
  const fmt = new Intl.DateTimeFormat(document.documentElement.lang, { month: 'long', year: 'numeric' });
  for (const [i, it] of list.entries()) {
    const key = app.settings.sort === 'date' ? fmt.format(new Date(it.mtime)) : app.settings.sort === 'name' ? (it.name[0] || '#').toUpperCase() : '';
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push([i, it]);
  }
  const frag = document.createDocumentFragment();
  for (const [key, items] of groups) {
    if (key) frag.append(h('h3', { class: 'gal-group' }, key, h('small', {}, ` · ${items.length}`)));
    const grid = h('div', { class: 'gal-grid' });
    for (const [i, it] of items) {
      grid.append(h('button', { class: `tile ${i === app.index ? 'on' : ''}`, title: it.name, ondblclick: () => openIndex(i, 'edit'), onclick: () => openIndex(i, 'viewer'),
        oncontextmenu: (e) => { e.preventDefault(); tileMenu(e, i); } },
        thumbImg(it), h('span', { class: 'tile-name' }, it.name)));
    }
    frag.append(grid);
  }
  g.replaceChildren(head, frag);
}

function tileMenu(e, i) {
  const it = app.images[i];
  contextMenu(e.clientX, e.clientY, [
    { label: t('view'), icon: 'eye', action: () => openIndex(i, 'viewer') },
    { label: t('edit'), icon: 'sliders', action: () => openIndex(i, 'edit') },
    { label: t('copy_image'), icon: 'copy', action: async () => { const c = await decodeBytes(await P.fs.read(it.path), it.name); await P.clip.writeImage(await canvasBytes(c)); toast(t('copied'), 'ok'); } },
    { label: t('show_in_folder'), icon: 'folder', action: () => P.fs.reveal(it.path) },
    '-',
    { label: t('move_to_trash'), icon: 'trash', danger: true, action: () => trashItem(i) },
  ]);
}

function renderFilmstrip() {
  const f = $('#filmstrip');
  if (f.hidden) return;
  const list = app.images;
  f.replaceChildren(...list.map((it, i) => h('button', { class: `film ${i === app.index ? 'on' : ''}`, title: it.name, onclick: () => openIndex(i, app.mode) }, thumbImg(it))));
  f.querySelector('.film.on')?.scrollIntoView({ inline: 'center', block: 'nearest' });
}

// ---------------------------------------------------------------- documentos
async function confirmLeave() {
  const d = app.doc;
  if (!d || !d.dirty) return true;
  const v = await choiceDialog(t('unsaved_title'), t('unsaved_text', d.meta.name), [
    { label: t('cancel'), value: null, cls: 'ghost' },
    { label: t('discard'), value: 'discard', cls: 'ghost danger' },
    { label: t('save_copy'), value: 'save', cls: 'primary' },
  ]);
  if (v === 'save') return !!(await quickSave());
  return v === 'discard';
}

async function openIndex(i, mode = app.mode === 'gallery' ? 'viewer' : app.mode) {
  const it = app.images[i];
  if (!it) return;
  if (app.doc && app.doc.meta.path === it.path) { app.index = i; setMode(mode); return; }
  if (!(await confirmLeave())) return;
  const b = app.mode === 'gallery' ? null : null;
  try {
    const bytes = await P.fs.read(it.path);
    const canvas = await decodeBytes(bytes, it.name);
    openDoc(new Doc(canvas, { name: it.name, path: it.path, size: it.size || bytes.length, mtime: it.mtime }), mode);
    app.index = i;
    renderFilmstrip();
    renderStatus();
  } catch (err) {
    toast(`${t('cannot_open')} ${it.name}: ${err.message}`, 'error', 6000);
  }
  void b;
}

function openDoc(doc, mode = 'viewer') {
  app.doc = doc;
  app.selected = null;
  app.mask = null;
  app.maskActive = false;
  app.detections = [];
  app.crop = null;
  app.refineSource = null;
  app.signatureMode = false;
  app.draw.counter = 1;
  setMode(mode);
  fit();
}

async function navigate(dir) {
  if (!app.images.length) return;
  const n = app.images.length;
  await openIndex((app.index + dir + n) % n, app.mode === 'gallery' ? 'viewer' : app.mode);
}

let slideTimer = null;
function toggleSlideshow(force) {
  const on2 = force ?? !slideTimer;
  clearInterval(slideTimer);
  slideTimer = null;
  if (on2) {
    if (!document.fullscreenElement) document.documentElement.requestFullscreen?.().catch(() => {});
    slideTimer = setInterval(() => { if (app.mode !== 'viewer' || modalOpen()) return toggleSlideshow(false); navigate(1); }, 4000);
    toast(t('slideshow_on'), 'info');
  }
}

async function trashItem(i) {
  const it = app.images[i];
  if (!it) return;
  if (!(await confirmDialog(t('move_to_trash'), t('trash_q', it.name), t('move_to_trash'), true))) return;
  try {
    await P.fs.trash(it.path);
    for (const s of app.sources) s.items = s.items.filter((x) => x.path !== it.path);
    app.images = currentList();
    if (app.doc?.meta.path === it.path) {
      app.doc = null;
      if (app.images.length) await openIndex(Math.min(i, app.images.length - 1), app.mode);
      else setMode('gallery');
    } else if (app.mode === 'gallery') renderGallery();
    renderSidebar();
    toast(t('moved_to_trash'), 'ok');
  } catch (err) { toast(String(err.message || err), 'error'); }
}

// ---------------------------------------------------------------- salvar e exportar
function outName(fmtId) {
  const d = app.doc;
  const f = FORMATS.find((x) => x.id === fmtId) || FORMATS[0];
  const base = d.meta.name.replace(/\.[^.]+$/, '');
  return `${base}${app.settings.export.suffix || '-editado'}.${f.ext}`;
}

function outputCanvas() {
  const d = app.doc;
  let c = d.render();
  const sc = app.settings.export.scale / 100;
  if (sc !== 1) {
    const o = makeCanvas(Math.max(1, Math.round(c.width * sc)), Math.max(1, Math.round(c.height * sc)));
    const x = ctx2d(o); x.imageSmoothingQuality = 'high'; x.drawImage(c, 0, 0, o.width, o.height);
    c = o;
  }
  return c;
}

async function writeOutput(file, fmtId) {
  const ex = app.settings.export;
  const b = busy(t('exporting'), baseName(file));
  try {
    const c = outputCanvas();
    if (fmtId === 'pdf') {
      const { b64 } = await import('./print.js');
      const bytes = await canvasBytes(c, 'image/png');
      const wmm = (c.width / 300) * 25.4, hmm = (c.height / 300) * 25.4;
      const html = `<!DOCTYPE html><html><head><style>@page{size:${wmm}mm ${hmm}mm;margin:0}body{margin:0}img{display:block;width:${wmm}mm;height:${hmm}mm}</style></head><body><img src="data:image/png;base64,${b64(bytes)}"></body></html>`;
      await P.print.pdf(html, file, { pageSize: { width: wmm, height: hmm } });
    } else {
      const bytes = await encode(c, fmtId, { quality: ex.quality / 100 });
      await P.fs.write(file, bytes);
    }
    app.doc.markSaved();
    renderTopbar();
    toast(t('saved_to', file), 'ok', 4200);
    // Se salvou numa pasta da biblioteca, atualiza a lista.
    const dir = file.slice(0, file.lastIndexOf('/'));
    const src = app.sources.find((s) => !s.temp && (dir === s.path || (s.recursive && dir.startsWith(`${s.path}/`)))) || app.sources.find((s) => s.temp && s.items.some((x) => x.path.startsWith(`${dir}/`)));
    if (src) { src.items = src.temp ? (await P.fs.list(dir, false)) : await P.fs.list(src.path, src.recursive); app.images = currentList(); renderSidebar(); }
    return file;
  } catch (err) {
    toast(err.message === 'avif-unsupported' ? t('avif_unsupported') : `${t('save_failed')}: ${err.message}`, 'error', 6000);
    return null;
  } finally { b.done(); }
}

async function exportDialog(fmt) {
  if (!app.doc) return;
  closeTextEditor();
  const fmtId = fmt || app.settings.export.format;
  const d = app.doc;
  const dir = d.meta.path ? d.meta.path.slice(0, d.meta.path.lastIndexOf('/')) : app.info.pictures;
  const filters = FORMATS.map((f) => ({ name: f.id.toUpperCase(), extensions: [f.ext] }));
  const first = filters.findIndex((f) => f.extensions[0] === (FORMATS.find((x) => x.id === fmtId)?.ext));
  if (first > 0) filters.unshift(filters.splice(first, 1)[0]);
  const file = await P.fs.save({ title: t('save_as'), defaultPath: `${dir}/${outName(fmtId)}`, filters });
  if (!file) return null;
  let ext = (file.split('.').pop() || '').toLowerCase();
  if (ext === 'jpeg') ext = 'jpg';
  if (ext === 'tif') ext = 'tiff';
  const f = FORMATS.find((x) => x.ext === ext) || FORMATS.find((x) => x.id === fmtId);
  const target = FORMATS.some((x) => x.ext === ext) ? file : `${file}.${f.ext}`;
  // Nunca sobrescreve o original sem perguntar.
  if (target === d.meta.path && !(await confirmDialog(t('overwrite_q_title'), t('overwrite_q'), t('overwrite'), true))) return null;
  return writeOutput(target, f.id);
}

async function quickSave() {
  const d = app.doc;
  if (!d) return null;
  closeTextEditor();
  if (!d.meta.path) return exportDialog();
  const fmtId = d.meta.path.toLowerCase().endsWith('.png') || hasAlpha() ? 'png' : (FORMATS.find((f) => d.meta.name.toLowerCase().endsWith(`.${f.ext}`))?.id || 'png');
  const dir = d.meta.path.slice(0, d.meta.path.lastIndexOf('/'));
  let name = outName(fmtId);
  // Não apaga uma cópia anterior: numera se já existir.
  let n = 2;
  while (await P.fs.exists(`${dir}/${name}`) && !d.lastSaved?.endsWith(`/${name}`)) { name = outName(fmtId).replace(/(\.[^.]+)$/, `-${n++}$1`); }
  const out = await writeOutput(`${dir}/${name}`, fmtId);
  if (out) d.lastSaved = out;
  return out;
}

function hasAlpha() {
  const d = app.doc;
  const s = scaledCanvas(d.base, 200);
  const data = ctx2d(s).getImageData(0, 0, s.width, s.height).data;
  for (let i = 3; i < data.length; i += 4) if (data[i] < 250) return true;
  return false;
}

async function copyImage() {
  if (!app.doc) return;
  closeTextEditor();
  const b = busy(t('copying'));
  try { await P.clip.writeImage(await canvasBytes(app.doc.render())); toast(t('copied_image'), 'ok'); } catch (err) { toast(String(err.message), 'error'); } finally { b.done(); }
}

async function pasteImage() {
  const r = await P.clip.readImage();
  if (!r) { toast(t('clipboard_empty'), 'info'); return; }
  if (r.path) { await openTargets([{ type: 'file', path: r.path }]); return; }
  const canvas = await decodeBytes(r, 'clipboard.png');
  if (app.doc && app.mode === 'edit') {
    // Colar sobre a imagem aberta: entra como objeto móvel.
    const o = addSticker(canvas.toDataURL('image/png'), canvas.width / canvas.height, null, t('pasted'));
    if (o) { const k = Math.min(1, (app.doc.width * 0.6) / canvas.width); const cx = o.x + o.w / 2, cy = o.y + o.h / 2; o.w = canvas.width * k; o.h = canvas.height * k; o.x = cx - o.w / 2; o.y = cy - o.h / 2; requestRender(); }
    toast(t('pasted_as_layer'), 'ok');
    return;
  }
  if (!(await confirmLeave())) return;
  const name = `${t('pasted')}-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.png`;
  openDoc(new Doc(canvas, { name, path: null, size: r.length }), 'edit');
}

function openContactSheet() {
  if (!app.images.length) return;
  const run = () => openPrint(() => app.doc ? app.doc.render() : makeCanvas(10, 10), { layout: 'contact' });
  if (!app.doc) openIndex(0, 'viewer').then(run); else run();
}

// ---------------------------------------------------------------- desfazer
function undo() {
  const d = app.doc;
  closeTextEditor();
  if (d?.undo()) { app.selected = null; afterHistory(); }
}
function redo() {
  const d = app.doc;
  if (d?.redo()) { app.selected = null; afterHistory(); }
}
function afterHistory() {
  if (app.crop) enterCrop();
  if (app.mask && (app.mask.w !== app.doc.width || app.mask.h !== app.doc.height)) app.mask = null;
  renderPanel();
  renderTopbar();
  requestRender();
  if (app.doc.width !== app._lastW || app.doc.height !== app._lastH) fit();
  app._lastW = app.doc.width; app._lastH = app.doc.height;
}

// ---------------------------------------------------------------- barra flutuante do objeto
function renderFloatbar() {
  const fb = $('#floatbar');
  const box = app.mode === 'edit' && !app.crop ? selectionScreenBox() : null;
  const o = app.doc?.objects.find((x) => x.id === app.selected);
  if (!box || !o) { fb.hidden = true; return; }
  fb.hidden = false;
  const cols = palette().slice(0, 6);
  fb.replaceChildren(
    ...(o.type !== 'sticker' && o.type !== 'blur' && o.type !== 'pixelate' && o.type !== 'spotlight' ? cols.map((c) => h('button', { class: 'fsw', style: { '--c': c }, onclick: () => { app.doc.checkpoint('color'); o.color = c; app.doc.touch(); requestRender(); renderPanel(); } })) : []),
    o.type === 'text' ? iconBtn('type', t('edit_text'), () => { import('./stage.js').then((m) => m.editText(o)); }, 'sm') : null,
    iconBtn('copy', `${t('duplicate')} (Ctrl+D)`, () => duplicateSelected(), 'sm'),
    iconBtn('bringFront', t('bring_front'), () => { import('./panels.js').then((m) => m.reorder(1)); }, 'sm'),
    iconBtn('sendBack', t('send_back'), () => { import('./panels.js').then((m) => m.reorder(-1)); }, 'sm'),
    iconBtn('trash', `${t('delete')} (Del)`, () => deleteSelected(), 'sm danger'));
  const wr = $('#stage-wrap').getBoundingClientRect();
  const fw = fb.offsetWidth || 240;
  let x = box.x + box.w / 2 - fw / 2, y = box.y + box.h + 16;
  if (y > wr.height - 52) y = Math.max(8, box.y - 52);
  x = Math.max(8, Math.min(wr.width - fw - 8, x));
  fb.style.transform = `translate(${x}px, ${y}px)`;
}

// ---------------------------------------------------------------- ferramentas do agente
const frac = (v, total) => (v === undefined || v === null ? undefined : v <= 1.0001 ? v * total : v);

async function execTool(name, a = {}) {
  const d = app.doc;
  const needDoc = !['get_state', 'set_theme', 'set_language', 'navigate', 'open_panel'].includes(name);
  if (needDoc && !d) throw new Error(t('open_first'));
  const done = (extra = {}) => { renderTopbar(); renderPanel(); requestRender(); return { ok: true, ...extra }; };
  switch (name) {
    case 'get_state':
      return { image: d ? { name: d.meta.name, width: d.width, height: d.height, adjustments: d.adjust, filter: d.filter, objects: d.objects.map((o) => ({ type: o.type, text: o.text })), can_undo: d.history.length } : null, mode: app.mode, panel: app.panel, library: app.images.length, index: app.index, theme: app.settings.theme, mode_theme: app.settings.mode, language: lang(), detections: app.detections.map((x) => ({ id: x.id, label: x.label })) };
    case 'set_adjustments': {
      d.checkpoint('ai-adjust');
      for (const [k, v] of Object.entries(a)) if (k in ADJUST_DEFAULTS && typeof v === 'number') d.adjust[k] = Math.max(-180, Math.min(180, v));
      d.touch(); return done({ adjustments: d.adjust });
    }
    case 'auto_enhance': d.checkpoint('auto'); d.adjust = { ...d.adjust, ...autoEnhance(canvasData(scaledCanvas(d.base, 800))) }; d.touch(); return done({ adjustments: d.adjust });
    case 'apply_filter': {
      if (!FILTERS.find((f) => f.id === a.id)) throw new Error(`filter ${a.id}`);
      d.checkpoint('filter'); d.filter = a.id; d.filterStrength = a.strength ?? 100; d.touch(); return done();
    }
    case 'rotate': rotate90(d, a.direction === 'ccw' ? -1 : 1); fit(); return done({ width: d.width, height: d.height });
    case 'flip': flip(d, a.axis !== 'vertical'); return done();
    case 'straighten': case 'auto_straighten': {
      const ang = name === 'auto_straighten' ? detectTilt(d.base) : Math.max(-45, Math.min(45, +a.angle || 0));
      if (Math.abs(ang) < 0.05) return { ok: true, angle: 0, note: 'already straight' };
      const r = inscribedRect(d.width, d.height, ang);
      cropRotate(d, { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.w), h: Math.round(r.h) }, ang);
      fit(); return done({ angle: ang });
    }
    case 'crop': {
      let r;
      if (a.aspect) {
        const [aw, ah] = String(a.aspect).split(/[:x/]/).map(Number);
        const ar = aw / ah;
        let w = d.width, hh = w / ar;
        if (hh > d.height) { hh = d.height; w = hh * ar; }
        const cx = a.x !== undefined ? frac(a.x, d.width) : d.width / 2, cy = a.y !== undefined ? frac(a.y, d.height) : d.height / 2;
        r = { x: Math.max(0, Math.min(d.width - w, cx - w / 2)), y: Math.max(0, Math.min(d.height - hh, cy - hh / 2)), w, h: hh };
      } else r = { x: frac(a.x ?? 0, d.width), y: frac(a.y ?? 0, d.height), w: frac(a.w ?? 1, d.width), h: frac(a.h ?? 1, d.height) };
      r = { x: Math.round(Math.max(0, r.x)), y: Math.round(Math.max(0, r.y)), w: Math.round(Math.min(d.width, r.w)), h: Math.round(Math.min(d.height, r.h)) };
      cropRotate(d, r, 0); fit(); return done({ width: d.width, height: d.height });
    }
    case 'resize': {
      let w = a.width, hh = a.height;
      if (!w && !hh) throw new Error('width or height');
      if (!w) w = Math.round((hh * d.width) / d.height);
      if (!hh) hh = Math.round((w * d.height) / d.width);
      resizeDoc(d, Math.round(w), Math.round(hh)); fit(); return done({ width: d.width, height: d.height });
    }
    case 'detect_objects': { if (app.mode !== 'edit') setMode('edit'); const r = await ops.detectObjects(a.query || ''); return { ok: true, objects: r }; }
    case 'remove_objects': {
      if (app.mode !== 'edit') setMode('edit');
      if (a.ids?.length || a.boxes?.length) await ops.removeDetections(a.ids || [], a.boxes || []);
      else if (a.query) await ops.removeByQuery(a.query);
      else throw new Error('ids, boxes or query');
      return done();
    }
    case 'remove_people': await ops.removePeople(a.query || ''); return done();
    case 'remove_background': {
      const subj = /person|people|pessoa|persona|retrato|portrait/i.test(a.subject || '') ? 'person' : 'auto';
      const r = await ops.removeBackground({ subject: subj, replace: a.replace_color || null });
      return done({ transparent: !a.replace_color, ...r });
    }
    case 'remove_signature_background': {
      d.checkpoint('signature');
      app.signatureSource = d.base;
      d.base = ops.signature({ threshold: 50, smooth: 35, boost: 30, ink: a.ink || 'original' });
      d.baseVersion++; d.touch();
      app.refineSource = app.signatureSource;
      ops.trimToContent();
      return done();
    }
    case 'keep_only': await ops.keepOnly(a.query); return done();
    case 'generative_edit': await ops.cloudEditWhole(a.prompt); return done();
    case 'add_text': {
      d.checkpoint('ai-text');
      const size = Math.max(10, (a.size && a.size < 1 ? a.size * d.height : a.size) || d.height * 0.06);
      const o = { id: newId(), type: 'text', text: String(a.text), x: 0, y: 0, w: 10, h: 10, font: a.font || 'sans', size, bold: a.bold ?? true, color: a.color || '#ffffff', bg: a.background || '', shadow: !a.background, opacity: 1, rot: 0, align: 'center' };
      // (x, y) é o centro do texto; mantém o bloco inteiro dentro da imagem.
      const m = measureText(ctx2d(makeCanvas(1, 1)), o);
      o.w = m.w; o.h = m.h;
      o.x = Math.max(0, Math.min(d.width - m.w, frac(a.x ?? 0.5, d.width) - m.w / 2));
      o.y = Math.max(0, Math.min(d.height - m.h, frac(a.y ?? 0.1, d.height) - m.h / 2));
      d.objects.push(o); d.touch(); return done({ id: o.id });
    }
    case 'add_shape': {
      d.checkpoint('ai-shape');
      const W = d.width, H = d.height, sw = Math.max(2, (a.width || 6) * Math.max(W, H) / 1500);
      const base = { id: newId(), color: a.color || '#ff3b30', width: sw, opacity: 1, shadow: true };
      let o;
      if (a.type === 'arrow' || a.type === 'line') o = { ...base, type: a.type, x1: frac(a.x, W), y1: frac(a.y, H), x2: frac(a.x2 ?? a.x + 0.1, W), y2: frac(a.y2 ?? a.y + 0.1, H), head: 'solid' };
      else if (a.type === 'counter') o = { ...base, type: 'counter', x: frac(a.x, W), y: frac(a.y, H), r: sw * 3, n: app.draw.counter++ };
      else o = { ...base, type: a.type, x: frac(a.x, W), y: frac(a.y, H), w: frac(a.w ?? 0.2, W), h: frac(a.h ?? 0.2, H), strength: Math.max(W, H) / 80, round: a.type === 'spotlight', dim: 0.6 };
      d.objects.push(o); d.touch(); return done({ id: o.id });
    }
    case 'add_sticker': {
      const at = [frac(a.x ?? 0.5, d.width), frac(a.y ?? 0.5, d.height)];
      let o;
      if (a.emoji) o = addSticker(emojiURL(a.emoji, 320), 1, at, a.emoji);
      else if (a.badge) { const s = badgeSVG('pill', a.badge, ['#ff3b5c', '#ffffff']); o = addSticker(svgURL(s), 380 / 110, at, a.badge); }
      else throw new Error('emoji or badge');
      if (a.size && o) { const w = frac(a.size, d.width); const k = w / o.w; o.x += (o.w - w) / 2; o.y += (o.h - o.h * k) / 2; o.w = w; o.h *= k; }
      return done();
    }
    case 'clear_objects': d.checkpoint('clear'); d.objects = []; d.touch(); return done();
    case 'undo': for (let i = 0; i < (a.steps || 1); i++) d.undo(); afterHistory(); return done();
    case 'redo': d.redo(); afterHistory(); return done();
    case 'reset': {
      while (d.history.length) d.undo();
      afterHistory(); return done();
    }
    case 'export_image': {
      const f = FORMATS.find((x) => x.id === String(a.format || 'png').replace('jpeg', 'jpg')) || FORMATS[0];
      if (a.quality) app.settings.export.quality = Math.max(10, Math.min(100, a.quality));
      const file = await exportDialog(f.id);
      return file ? { ok: true, file } : { ok: false, note: 'cancelled by user' };
    }
    case 'copy_to_clipboard': await copyImage(); return { ok: true };
    case 'open_print': openPrint(() => d.render(), { ...(a.paper ? { paper: a.paper } : {}), ...(a.layout ? { layout: a.layout } : {}) }); return { ok: true, note: 'print dialog opened for the user' };
    case 'navigate': if (a.index !== undefined) await openIndex(a.index, app.mode === 'gallery' ? 'viewer' : app.mode); else await navigate(a.to === 'previous' ? -1 : 1); return { ok: true, name: app.doc?.meta.name };
    case 'open_panel': if (a.panel === 'viewer') setMode('viewer'); else { setMode('edit'); openPanel(a.panel); } return { ok: true };
    case 'set_theme': if (a.theme && THEMES.find((x) => x.id === a.theme)) app.settings.theme = a.theme; if (a.mode) app.settings.mode = a.mode; saveSettings(); emit('theme'); return { ok: true };
    case 'set_language': app.settings.lang = a.language; saveSettings(); emit('lang'); return { ok: true };
    default: throw new Error(`unknown tool ${name}`);
  }
}
app.hooks.execTool = async (name, args) => {
  const r = await execTool(name, args);
  emit('doc-changed');
  return r;
};
app.hooks.snapshot = (max) => ops.snapshotForAI(max);

// ---------------------------------------------------------------- eventos
function bindGlobal() {
  on('doc-changed', () => { renderTopbar(); renderFloatbar(); });
  on('selection', () => { renderFloatbar(); if (app.panel === 'draw' && app.mode === 'edit') renderPanel(); });
  on('rendered', () => renderFloatbar());
  on('zoom', () => {
    const pct = `${Math.round(view.zoom * 100)}%`;
    for (const el of [$('.zoom-val'), $('#status-zoom')]) if (el) el.textContent = pct;
  });
  on('tool', () => renderStatusLight());
  on('panel', () => { renderStatusLight(); renderFloatbar(); });
  on('theme', () => { applyTheme(); renderTopbar(); renderSidebar(); renderEmpty(); });
  on('lang', () => { setLang(resolveLang(app.settings.lang, app.info)); buildShell(); initPanels(); emit('lang-applied'); if (app.mode === 'gallery') renderGallery(); });
  on('layout', () => setMode(app.mode));
  on('ai-changed', () => renderStatus());
  on('settings', () => renderPanel());
  on('export', () => exportDialog());
  on('export-quick', ({ format }) => exportDialog(format));
  on('copy', () => copyImage());
  on('print', () => app.doc && openPrint(() => app.doc.render()));
  on('toggle-assistant', (v) => toggleAssistant(v));
  on('color-picked', (hex) => { app.draw.color = hex; toast(`${t('color')}: ${hex}`, 'info', 1600); setTool('pen'); });
  on('mask-updated', () => { if (app.panel === 'remove') renderPanel(); });
  on('mask-pointer', ({ phase, x, y, box, e }) => {
    if (phase === 'down' && app.maskTool === 'sam') {
      if (!app.settings.localAI) { toast(t('enable_local_ai'), 'info'); return; }
      ops.samClick(x, y, !(e.altKey || e.button === 2), e.ctrlKey || e.metaKey);
    }
    if (phase === 'box') {
      if (app.settings.localAI) ops.samBox(box).catch((err) => toast(err.message, 'error'));
      else { import('./stage.js').then((m) => { m.ensureMask(); for (let yy = Math.floor(box.y); yy < box.y + box.h; yy++) for (let xx = Math.floor(box.x); xx < box.x + box.w; xx++) if (xx >= 0 && yy >= 0 && xx < app.mask.w && yy < app.mask.h) app.mask.data[yy * app.mask.w + xx] = 255; m.maskChanged(); renderPanel(); }); }
    }
  });
  on('alpha-stroke', (ev) => ops.alphaStroke(ev));
  on('stage-context', (e) => stageMenu(e));

  window.addEventListener('keydown', onKey);
  window.addEventListener('resize', () => renderFloatbar());
  window.addEventListener('paste', (e) => { if (isTyping()) return; e.preventDefault(); pasteImage(); });
  window.addEventListener('beforeunload', (e) => { if (app.doc?.dirty && !app.forceQuit) { e.preventDefault(); e.returnValue = ''; quit(); } });

  // Arrastar e soltar arquivos, pastas e figurinhas.
  const wrap = $('#stage-wrap');
  let dragDepth = 0;
  document.addEventListener('dragenter', (e) => { if (e.dataTransfer.types.includes('Files')) { dragDepth++; $('#drop-hint').hidden = false; } });
  document.addEventListener('dragleave', () => { dragDepth = Math.max(0, dragDepth - 1); if (!dragDepth) $('#drop-hint').hidden = true; });
  document.addEventListener('dragover', (e) => e.preventDefault());
  document.addEventListener('drop', async (e) => {
    e.preventDefault();
    dragDepth = 0;
    $('#drop-hint').hidden = true;
    if (e.dataTransfer.types.includes('application/x-prisma-sticker') && app.dragSticker && app.doc) {
      const r = wrap.getBoundingClientRect();
      app.dragSticker(toImage(e.clientX - r.left, e.clientY - r.top));
      app.dragSticker = null;
      return;
    }
    const targets = [];
    for (const f of e.dataTransfer.files) {
      const p = P.pathFor(f);
      if (p) targets.push({ type: f.type || /\.[a-z0-9]{2,5}$/i.test(f.name) ? 'file' : 'folder', path: p });
    }
    // Pastas não têm tipo: o processo principal confirma.
    const fixed = [];
    for (const tg of targets) {
      try { const st = await P.fs.list(tg.path, false); if (tg.type === 'folder' || (st.length && !/\.[a-z0-9]+$/i.test(tg.path))) { fixed.push({ type: 'folder', path: tg.path }); continue; } } catch { /* arquivo */ }
      fixed.push(tg);
    }
    if (fixed.length) openTargets(fixed);
  });
}

function renderStatusLight() { const el = $('#status-hint'); if (el) el.textContent = statusHint(); }

function stageMenu(e) {
  const d = app.doc;
  if (!d) return;
  const sel = d.objects.find((x) => x.id === app.selected);
  contextMenu(e.clientX, e.clientY, [
    sel ? { label: t('duplicate'), icon: 'copy', kbd: 'Ctrl+D', action: () => duplicateSelected() } : null,
    sel ? { label: t('delete'), icon: 'trash', kbd: 'Del', danger: true, action: () => deleteSelected() } : null,
    sel ? '-' : null,
    { label: t('copy_image'), icon: 'copy', kbd: 'Ctrl+C', action: () => copyImage() },
    { label: t('paste'), icon: 'paste', kbd: 'Ctrl+V', action: () => pasteImage() },
    '-',
    { label: t('rotate_right'), icon: 'rotateCw', action: () => { rotate90(d, 1); fit(); emit('doc-changed'); } },
    { label: t('rm_bg'), icon: 'bgRemove', action: () => { setMode('edit'); openPanel('remove'); ops.removeBackground({}).then(() => toast(t('bg_removed'), 'ok')).catch((err) => toast(err.message, 'error')); } },
    { label: t('auto_enhance'), icon: 'sparkles', action: () => execTool('auto_enhance') },
    '-',
    { label: t('save_as'), icon: 'save', kbd: 'Ctrl+Shift+S', action: () => exportDialog() },
    { label: t('print'), icon: 'printer', kbd: 'Ctrl+P', action: () => openPrint(() => d.render()) },
    d.meta.path ? { label: t('show_in_folder'), icon: 'folder', action: () => P.fs.reveal(d.meta.path) } : null,
  ]);
}

const isTyping = () => { const a = document.activeElement; return a && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA' || a.tagName === 'SELECT' || a.isContentEditable) && a.type !== 'range' && a.type !== 'checkbox'; };

const TOOL_KEYS = { v: 'select', h: 'pan', p: 'pen', m: 'highlighter', l: 'line', a: 'arrow', r: 'rect', e: 'ellipse', t: 'text', n: 'counter', b: 'blur', x: 'pixelate', s: 'spotlight', i: 'pick' };

async function quit() {
  if (app.doc?.dirty && !(await confirmLeave())) return;
  app.forceQuit = true;
  window.close();
}

function onKey(e) {
  if (modalOpen()) return;
  const k = e.key;
  const ctrl = e.ctrlKey || e.metaKey;
  // Atalhos com Ctrl valem sempre, exceto copiar/colar dentro de campos.
  if (ctrl) {
    const typing = isTyping();
    const lk = k.toLowerCase();
    if (lk === 'o' && !e.shiftKey) { e.preventDefault(); openDialog(); }
    else if (lk === 'o' && e.shiftKey) { e.preventDefault(); openFolderDialog(); }
    else if (lk === 's' && e.shiftKey) { e.preventDefault(); exportDialog(); }
    else if (lk === 's') { e.preventDefault(); quickSave(); }
    else if (lk === 'p') { e.preventDefault(); if (app.doc) openPrint(() => app.doc.render()); }
    else if (lk === 'j') { e.preventDefault(); toggleAssistant(); }
    else if (lk === 'q') { e.preventDefault(); quit(); }
    else if (typing) return;
    else if (lk === 'z' && e.shiftKey) { e.preventDefault(); redo(); }
    else if (lk === 'z') { e.preventDefault(); undo(); }
    else if (lk === 'y') { e.preventDefault(); redo(); }
    else if (lk === 'c') { e.preventDefault(); copyImage(); }
    else if (lk === 'd') { e.preventDefault(); duplicateSelected(); }
    else if (lk === '0') { e.preventDefault(); fit(); }
    else if (lk === '1') { e.preventDefault(); zoom100(); }
    else if (k === '=' || k === '+') { e.preventDefault(); zoomBy(1.25); }
    else if (k === '-') { e.preventDefault(); zoomBy(0.8); }
    return;
  }
  if (isTyping()) return;
  if (k === 'F1' || k === '?') { e.preventDefault(); openShortcuts(); return; }
  if (k === 'F11' || (k.toLowerCase() === 'f' && app.mode !== 'edit')) { e.preventDefault(); if (document.fullscreenElement) document.exitFullscreen(); else document.documentElement.requestFullscreen?.(); return; }
  if (k === 'Escape') {
    if (slideTimer) return toggleSlideshow(false);
    if (app.crop && app.mode === 'edit') { enterCrop(); renderPanel(); return; }
    if (app.maskActive) { app.maskActive = false; app.mask = null; renderPanel(); requestRender(); return; }
    if (app.selected) { app.selected = null; emit('selection'); requestRender(); return; }
    if (!$('#assistant').hidden) return toggleAssistant(false);
    if (app.mode === 'edit') return setMode('viewer');
    if (app.mode === 'viewer') return setMode('gallery');
    return;
  }
  if (k.toLowerCase() === 'g') return setMode('gallery');
  if (app.mode === 'gallery') {
    if (k === 'Enter' && app.images.length) openIndex(Math.max(0, app.index), 'viewer');
    return;
  }
  if (k === 'ArrowRight' && (app.mode === 'viewer' || !app.selected)) { e.preventDefault(); return navigate(1); }
  if (k === 'ArrowLeft' && (app.mode === 'viewer' || !app.selected)) { e.preventDefault(); return navigate(-1); }
  if (k === '0') return fit();
  if (k === '1') return zoom100();
  if (k === '+' || k === '=') return zoomBy(1.25);
  if (k === '-') return zoomBy(0.8);
  if (k === '\\') { app.compare = true; requestRender(); window.addEventListener('keyup', function up(ev) { if (ev.key === '\\') { app.compare = false; requestRender(); window.removeEventListener('keyup', up); } }); return; }
  if (app.mode === 'viewer') {
    if (k === 'Enter' || k.toLowerCase() === 'e') return setMode('edit');
    if (k === ' ') { e.preventDefault(); return toggleSlideshow(); }
    if (k.toLowerCase() === 'i') return toggleInfo();
    if (k.toLowerCase() === 'r') { rotate90(app.doc, 1); fit(); emit('doc-changed'); return; }
    if (k === 'Delete') return trashItem(app.index);
    return;
  }
  // Modo de edição.
  if (k === 'Delete' || k === 'Backspace') { if (deleteSelected()) e.preventDefault(); return; }
  if (k === 'Enter' && app.crop) { applyCrop(); return; }
  if (app.selected && k.startsWith('Arrow')) {
    e.preventDefault();
    const o = app.doc.objects.find((x) => x.id === app.selected);
    const step = (e.shiftKey ? 10 : 1) / view.zoom;
    import('./objects.js').then((m) => { m.translate(o, k === 'ArrowLeft' ? -step : k === 'ArrowRight' ? step : 0, k === 'ArrowUp' ? -step : k === 'ArrowDown' ? step : 0); app.doc.touch(); requestRender(); });
    return;
  }
  if (k.toLowerCase() === 'c' && !e.shiftKey) { openPanel('crop'); return; }
  const tool = TOOL_KEYS[k.toLowerCase()];
  if (tool && !app.crop && !app.maskActive) { if (app.panel !== 'draw') openPanel('draw'); setTool(tool); }
}

function toggleInfo() {
  const c = $('#info-card');
  const d = app.doc;
  if (!d) return;
  if (!c.hidden) { c.hidden = true; return; }
  const it = app.images[app.index];
  const dt = new Intl.DateTimeFormat(document.documentElement.lang, { dateStyle: 'long', timeStyle: 'short' });
  c.replaceChildren(h('b', {}, d.meta.name),
    h('dl', {},
      h('dt', {}, t('dimensions')), h('dd', {}, `${d.width} × ${d.height} px · ${((d.width * d.height) / 1e6).toFixed(1)} MP`),
      h('dt', {}, t('file_size')), h('dd', {}, fmtBytes(d.meta.size)),
      it?.mtime ? [h('dt', {}, t('modified')), h('dd', {}, dt.format(new Date(it.mtime)))] : null,
      d.meta.path ? [h('dt', {}, t('location')), h('dd', { class: 'mono' }, d.meta.path)] : null),
    d.meta.path ? btn(t('show_in_folder'), 'folder', () => P.fs.reveal(d.meta.path), 'ghost sm') : null);
  c.hidden = false;
}

// ---------------------------------------------------------------- atualizações (GitHub)
async function checkUpdates() {
  const r = await P.fetchJSON('https://api.github.com/repos/cliqueprojeto/gcp-prisma/releases/latest');
  if (!r.ok || !r.json?.tag_name) return;
  const latest = r.json.tag_name.replace(/^v/, '');
  const cmp = (a, b) => { const x = a.split('.').map(Number), y = b.split('.').map(Number); for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) - (y[i] || 0); return 0; };
  if (cmp(latest, app.info.version) > 0) {
    toast(t('update_available', latest), 'info', 9000);
    app.update = { version: latest, url: r.json.html_url };
  }
}

init().catch((err) => {
  console.error(err);
  document.body.classList.remove('booting');
  document.body.append(h('pre', { class: 'fatal' }, String(err.stack || err)));
});
