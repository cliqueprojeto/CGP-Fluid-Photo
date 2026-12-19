// GCP-Fluid Photo — núcleo da interface.
import { app, on, emit, saveSettings, DEFAULT_SETTINGS } from './state.js';
import { isRaw, readExif } from './exif.js';
import { rawThumbCanvas } from './raw.js';
import { VIG_PRESETS, VIG_DEFAULTS } from './vignette.js';
import { t, tn, setLang, lang, resolveLang, LANGS } from './i18n.js';
import { h, $, $$, iconEl, iconBtn, btn, toast, modal, modalOpen, confirmDialog, choiceDialog, contextMenu, busy, fmtBytes, segmented, field, isBusy, cancelBusy, isCancel, showError, shownPath, runBack } from './ui.js';
import { resolveTheme, tokens, applyTokens, THEMES } from './themes.js';
import { Doc, decodeBytes, makeCanvas, ctx2d, scaledCanvas, rotate90, flip, cropRotate, inscribedRect, resizeDoc } from './doc.js';
import { initStage, fit, zoomBy, zoom100, zoomTo, view, requestRender, updateCursor, insertPoint, closeTextEditor, selectionScreenBox, toImage, pixelBrushActive } from './stage.js';
import { initPanels, openPanel, renderPanel, setTool, duplicateSelected, deleteSelected, reorder, applyCrop, enterCrop, addSticker, detectTilt, palette, leaveModes, magicErase } from './panels.js';
import { brushKey } from './brush-ui.js';
import { setErrorInfo, errorLine } from './errors.js';
import { normBrush } from './brush.js';
import { initAssistant } from './assistant.js';
import { openSettings, openThemes, openAISetup, openSupport, openAbout, openShortcuts, openMacPermissions, creditCard, applyTrayPrefs } from './dialogs.js';
import { openPrint } from './print.js';
import { encode, FORMATS, canvasBytes, flattenOn } from './export.js';
import { autoEnhance, ADJUST_DEFAULTS, FILTERS } from './adjust.js';
import { rankModels, editModels, segModels, chat as aiChat } from './ai.js';
import { canvasData } from './doc.js';
import { newId, measureText, loadFonts, isImageLayer } from './objects.js';
import { target as editTarget, toDoc, maskToTarget, activeLayer } from './target.js';
import { layerName } from './layers-ui.js';
import * as KM from './keymap.js';
import { badgeSVG, svgURL, emojiURL } from './stickers.js';
import * as ops from './ops.js';
import { initTouch } from './touch.js';
import { openSlideshow, slideshowOpen, closeSlideshow } from './slideshow.js';
import { anyAnim } from './anim.js';
import { animExportDialog, animPreview, sceneOf, isAnimated, animatedFileBytes } from './animexport.js';
import { animatedKind, decodeAnimated } from './animated.js';
import { renderAnimBar } from './anim-ui.js';
import { startCollage, exportProject, collageMenu } from './collage-ui.js';
import * as WApp from './whatsapp.js';
import * as Lib from './library.js';
import * as Media from './media.js';
import * as Col from './collections.js';
import * as Sto from './storage.js';
import * as People from './people.js';
import * as Music from './music.js';
import * as Conv from './converter.js';
import * as YTStudio from './yt-studio.js';
import { copySettings, pasteSettings } from './develop-ui.js';
import { addBalloon, addStyledText } from './comic-ui.js';
import { devDefaults, DEV_PRESETS, presetAdjust, BANDS, LOCAL_KEYS } from './develop.js';
import { FAMILIES, DESIGNS, PAGE_SIZES } from './collage.js';

const P = window.prisma;

// ---------------------------------------------------------------- início
async function init() {
  const [info, settings, omarchy, rounding, keys] = await Promise.all([P.info(), P.settings.get(), P.theme.omarchy(), P.theme.rounding(), P.keys.status()]);
  app.info = info;
  setErrorInfo({ version: info.version });
  app.settings = deepMerge(structuredClone(DEFAULT_SETTINGS), settings || {});
  app.omarchy = omarchy;
  // Android: cantos suaves por padrão (no desktop, os cantos seguem o Hyprland).
  app.rounding = rounding ?? (P.android ? 12 : 0);
  app.keys = keys;
  migrateSettings();
  // Pasta da biblioteca de músicas escolhida pelo usuário (HD/SSD externo ou secundário).
  if (app.settings.musicDir) app.info.music = app.settings.musicDir;
  // Pincel escolhido da última vez (ponta, tamanho, dureza, fluxo).
  if (app.settings.brush) app.brush = normBrush(app.settings.brush);
  setLang(resolveLang(app.settings.lang, info));
  applyTrayPrefs();
  applyTheme();
  buildShell();
  initStage();
  // As fontes de HQ e cartaz vêm com o app; redesenha quando terminarem de carregar.
  loadFonts(() => requestRender());
  initPanels();
  initAssistant();
  bindGlobal();
  P.theme.onOmarchy((th) => { app.omarchy = th; applyTheme(); renderSidebar(); });
  P.theme.onRounding((r) => { app.rounding = r ?? 0; applyTheme(); });
  P.onOpenFiles((files) => openTargets(files));
  // Fontes salvas (pastas importadas).
  app.sources = (app.settings.sources || []).map((s) => ({ ...s, items: [] }));
  // Android: a primeira abertura já mostra a Câmera, Imagens, Vídeos, Músicas e Downloads.
  if (info.platform === 'android' && !app.settings.androidFolders) {
    app.settings.androidFolders = true;
    for (const p of [info.camera, info.pictures, info.videos, info.music, info.downloads]) if (p && !app.sources.some((s) => s.path === p)) app.sources.push({ path: p, recursive: p !== info.downloads, items: [] });
    app.settings.sources = app.sources.filter((s) => !s.temp).map(({ path: p, recursive: r }) => ({ path: p, recursive: r }));
    saveSettings();
  }
  P.onMediaPermission?.((ok) => { if (ok) refreshSources(true); });
  P.onSourcesChanged?.(() => refreshSources(true));
  if (app.settings.autoMapMedia) ensureAutoMappedFolders();
  app.hooks.navigate = (dir) => navigate(dir);
  // Botão/gesto de voltar do Android: fecha o que estiver aberto, um passo por vez.
  window.__gcpBack = () => {
    if (isBusy()) { cancelBusy(); return true; }
    if (slideshowOpen()) { closeSlideshow(); return true; }
    if (closeDrawer()) return true;
    const esc = () => new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true, cancelable: true });
    if (modalOpen() || !$('#ctxmenu').hidden) { document.dispatchEvent(esc()); return true; }
    document.activeElement?.blur?.();
    if (app.faceTagMode && app.mode === 'viewer') { toggleFaceTagMode(); return true; }
    if (runBack()) return true;
    // Na galeria: volta para a seção anterior (Músicas → Todas as mídias…) antes de sair do app.
    if (app.mode === 'gallery' && !app.gsel.size && $('#assistant').hidden && sourceHistory.length) {
      const prev = sourceHistory.pop();
      selectSource(prev, { fromBack: true });
      return true;
    }
    if (app.mode === 'gallery' && !app.gsel.size && $('#assistant').hidden) return false;
    onKey(esc());
    return true;
  };
  app.hooks.animPreview = animPreview;
  app.hooks.renderAnimBar = renderAnimBar;
  initTouch({ back: goBack, forward: goForward });
  // Mostra a janela antes de ler as pastas: com milhares de fotos e vídeos (Android),
  // esperar a leitura completa deixava a tela escura e parecendo travada.
  setMode('gallery');
  document.body.classList.remove('booting');
  const scan = refreshSources(true).catch((err) => console.error(err));
  const pending = await P.pendingFiles().catch(() => []);
  await scan;
  if (pending.length) await openTargets(pending);
  // Atualiza posição das caixas de rostos ao dar zoom/pan no visualizador.
  on('rendered', () => { if (app.faceTagMode && app.doc && app.mode === 'viewer') People.renderFacesOverlay(app.doc, { active: true, onChange: onFaceTagChange }); });
  // macOS: verifica acesso às pastas padrão e oferece botão rápido para liberar permissões.
  if (info.platform === 'darwin' && !info.screenshot && P.mac?.permissions) {
    P.mac.permissions().then(async (st) => {
      if (!st) return;
      const key = 'mac-permissions-sequoia';
      if (!localStorage.getItem(key) || !st.allOk) {
        await openMacPermissions(st);
        localStorage.setItem(key, '1');
      }
    }).catch(() => toast(t('mac_perm_toast'), 'warn', 14000));
  }
  // Gancho só para o modo de captura (verificação visual automatizada).
  if (info.screenshot) window.__prisma = { app, openMovie, addFolder, selectSource, renderGallery, setMode, newCollage, setEditorMode, openTargets, openIndex, openPanel, setTool, openSupport, openAbout, openSettings, openThemes, openAISetup, openShortcuts, openPrint, toggleAssistant, exportDialog, execTool, ops, emit, setLang, applyTheme, buildShell };
  if (app.settings.updates && !info.screenshot) checkUpdates();
}

// ---------------------------------------------------------------- voltar e avançar
// Voltar fecha o que estiver aberto e sobe um nível (editor → foto → galeria),
// como o gesto do Android. A tela deixada fica guardada para Avançar, como num
// navegador; abrir outra coisa limpa o que havia para avançar.
const DEPTH = { gallery: 0, viewer: 1, edit: 2 };
const navFwd = [];
let navReplay = false;
function noteNav(mode) {
  if (mode === app.mode || !app.mode) return;
  if (DEPTH[mode] < DEPTH[app.mode]) {
    navFwd.push({ mode: app.mode, panel: app.panel, path: app.doc?.meta.path || null, index: app.index });
    if (navFwd.length > 20) navFwd.shift();
  } else if (!navReplay) navFwd.length = 0;
}
function goBack() {
  if (window.__gcpBack?.()) return true;
  return false;
}
async function goForward() {
  const s = navFwd.pop();
  if (!s) { toast(t('nav_nothing_forward'), 'info', 1600); return false; }
  navReplay = true;
  try {
    if (s.mode === 'gallery') setMode('gallery');
    else if (app.doc && (!s.path || app.doc.meta.path === s.path)) setMode(s.mode);
    else {
      const i = app.images.findIndex((x) => x.path === s.path);
      if (i >= 0) await openIndex(i, s.mode); else if (app.doc) setMode(s.mode);
    }
    if (s.mode === 'edit' && s.panel && app.panel !== s.panel) openPanel(s.panel);
  } finally { navReplay = false; }
  return true;
}

// Ajustes de versões anteriores: onde a IA trabalha, modelo recomendado e ordem
// dos modelos de edição.
function migrateSettings() {
  const s = app.settings, ai = s.ai;
  // A IA local saiu: motores e preferências antigas voltam ao automático.
  delete ai.processing; delete s.localAI;
  if (['birefnet', 'modnet'].includes(ai.bgEngine)) ai.bgEngine = 'auto';
  if (ai.fillEngine === 'lama') ai.fillEngine = 'auto';
  const changed = [];
  for (const [pid, m] of Object.entries(ai.models || {})) {
    if (!m?.list?.length) continue;
    // Os contornos saíram da família 2.5: a lista é refeita com os modelos atuais.
    if (pid === 'gemini') m.seg = segModels(m.list);
    // A pontuação antiga lia o tamanho do modelo ("31b") como versão.
    const best = rankModels(pid, m.list.map((id) => ({ id })), ai.pref || 'quality')[0]?.id;
    if (best && m.best !== best && /gemma|\d+b\b/i.test(m.best || '')) {
      for (const role of ['agent', 'vision']) if (ai[role]?.provider === pid && ai[role].model === m.best) { ai[role] = { provider: pid, model: best }; changed.push(best); }
      m.best = best;
    }
    if (m.edit?.length) {
      const sorted = editModels(pid, m.edit.map((id) => ({ id }))).map((x) => x.id);
      if (ai.edit?.provider === pid && ai.edit.model === m.edit[0] && sorted[0] !== m.edit[0]) ai.edit = { provider: pid, model: sorted[0] };
      m.edit = sorted;
    }
  }
  if (changed.length) setTimeout(() => toast(t('model_updated', changed[0]), 'info', 7000), 1500);
  saveSettings();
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
  app.iconURL = svg ? svgURL(svg) : 'assets/icon.svg';
  for (const img of $$('img.app-icon')) img.src = app.iconURL;
  P.ui?.setTheme?.(tk['--bg'] || '#0f1117', light);
  let link = document.querySelector('link[rel=icon]');
  if (!link) { link = h('link', { rel: 'icon' }); document.head.append(link); }
  link.href = app.iconURL;
  requestRender();
}

// ---------------------------------------------------------------- casca
function buildShell() {
  document.documentElement.lang = { pt: 'pt-BR', en: 'en', es: 'es' }[lang()];
  if (!$('#scrim')) {
    document.body.append(h('div', { id: 'scrim', onclick: () => closeDrawer() }));
    $('#sidebar').addEventListener('click', (e) => { if (isCompact() && e.target.closest('.nav-item, .side-actions .btn')) setTimeout(closeDrawer, 0); });
    compactQuery.addEventListener('change', () => { app.drawerOpen = false; syncSidebar(); renderTopbar(); });
  }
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

function allLibraryItems() {
  const seen = new Set();
  const hidden = Lib.hiddenSet();
  return app.sources.flatMap((s) => s.items).filter((x) => (!hidden.has(x.path) && (seen.has(x.path) ? false : seen.add(x.path))));
}

function ensureAutoMappedFolders() {
  const i = app.info || {};
  const cands = [i.pictures, i.videos, i.music, i.camera, i.downloads].filter(Boolean);
  let added = 0;
  for (const p of cands) {
    if (!app.sources.some((s) => s.path === p)) {
      app.sources.push({ path: p, recursive: p !== i.downloads, items: [] });
      added++;
    }
  }
  if (added) {
    app.settings.sources = app.sources.filter((s) => !s.temp).map(({ path: p, recursive: r }) => ({ path: p, recursive: r }));
    saveSettings();
  }
  return added;
}

async function toggleAutoMapMedia() {
  app.settings.autoMapMedia = !app.settings.autoMapMedia;
  saveSettings();
  if (app.settings.autoMapMedia) {
    ensureAutoMappedFolders();
    await refreshSources(true);
    toast(t('lib_automap_on'), 'ok');
  } else {
    toast(t('lib_automap_off'), 'info');
  }
  renderSidebar();
}

function removeFromLibrary(paths) {
  paths = [...new Set(paths)].filter(Boolean);
  if (!paths.length) return;
  const n = Lib.hideFromLibrary(paths);
  for (const p of paths) app.gsel.delete(p);
  app.images = currentList();
  renderSidebar();
  if (app.mode === 'gallery') renderGallery();
  toast(t('lib_removed_only_n', n), 'ok', 6000, [{
    label: t('undo'),
    onClick: () => { Lib.unhideFromLibrary(paths); app.images = currentList(); renderSidebar(); if (app.mode === 'gallery') renderGallery(); },
  }]);
}

function renderSidebar() {
  const sb = $('#sidebar');
  syncSidebar();
  const allItems = allLibraryItems();
  const allCount = allItems.length;
  const countKind = (k) => allItems.filter((x) => Media.mediaKind(x) === k).length;
  const videoCount = countKind('video');
  const audioCount = countKind('audio');
  const rawCount = countKind('raw');
  const gifCount = countKind('gif');
  const shotCount = countKind('screenshot');
  const photoCount = countKind('photo');
  const peopleCount = People.listPeople().length;
  const srcItem = (id, ic, label, count, extra, more = {}) => h('button', { class: `nav-item ${app.source === id ? 'on' : ''}`, onclick: () => selectSource(id), ...more, title: typeof label === 'string' ? label : '' },
    typeof ic === 'string' ? iconEl(ic, 16) : ic, h('span', { class: 'grow ellipsis' }, label), count !== undefined ? h('span', { class: 'count' }, count) : null, extra || null);
  const toolTile = (ic, shortLabel, title, fn, active = false) => h('button', {
    class: `side-tool-tile ${active ? 'on' : ''}`,
    title,
    onclick: fn,
  }, iconEl(ic, 15), h('span', {}, shortLabel));

  const footIcon = (ic, title, fn, cls = '') => h('button', {
    class: `side-foot-btn ${cls}`,
    title,
    onclick: fn,
  }, iconEl(ic, 15));

  sb.replaceChildren(
    h('div', { class: 'brand' },
      h('img', { class: 'app-icon', src: app.iconURL || 'assets/icon.svg', alt: '' }),
      h('div', {}, h('div', { class: 'brand-name' }, 'GCP-Fluid Mídia'), h('div', { class: 'brand-sub' }, t('tagline')))),
    h('div', { class: 'side-actions' },
      h('div', { class: 'side-open-row' },
        btn(t('open_images'), 'open', () => openDialog(), 'primary grow', KM.kbd('open')),
        iconBtn('folderPlus', `${t('import_folder')} (${KM.kbd('open_folder')})`, () => openFolderDialog(), 'side-folder-btn')),
      h('div', { class: 'side-tools-dock' },
        toolTile('download', t('yt_short'), t('yt_nav'), () => selectSource('view:yt'), app.source === 'view:yt'),
        toolTile('zap', t('conv_short'), t('conv_title'), () => Conv.openConverterDialog(selItems())),
        toolTile('mic', t('as_tile'), t('audio_studio'), () => openStudio()),
        toolTile('film', t('mv_tile'), t('mv_title'), () => openMovie(selItems())),
        toolTile('layout', t('collage_short'), t('new_collage'), () => newCollage(selItems())),
        toolTile('qr', 'QR', t('qr_title'), () => openQR()))),
    h('div', { class: 'side-scroll' },
      h('div', { class: 'side-label' }, t('library')),
      srcItem('all', 'images', t('all_images'), allCount),
      srcItem('recent', 'clock', t('recent'), Math.min(60, allCount)),
      srcItem('view:map', 'mapPin', t('col_map')),
      h('div', { class: 'side-label' }, t('col_collections')),
      srcItem('time:days', 'calendar', t('col_days')),
      srcItem('view:people', 'users', t('col_people'), peopleCount || undefined),
      srcItem('view:music', 'music', t('col_music'), audioCount || undefined),
      srcItem('view:storage', 'pieChart', t('col_storage')),
      h('div', { class: 'side-label' }, t('col_media_types')),
      srcItem('media:photo', 'image', t('media_type_photo'), photoCount),
      srcItem('media:video', 'video', t('media_type_video'), videoCount),
      srcItem('media:audio', 'music', t('media_type_audio'), audioCount),
      rawCount ? srcItem('media:raw', 'aperture', t('media_type_raw'), rawCount) : null,
      gifCount ? srcItem('media:gif', 'film', t('media_type_gif'), gifCount) : null,
      shotCount ? srcItem('media:screenshot', 'scan', t('media_type_screenshot'), shotCount) : null,
      catalogSection(srcItem),
      h('div', { class: 'side-label row' },
        h('span', { class: 'grow' }, t('folders')),
        iconBtn('zap', t('lib_automap_hint'), () => toggleAutoMapMedia(), `xs ${app.settings.autoMapMedia ? 'on' : ''}`),
        allItems.length ? iconBtn('folder', t('org_title'), () => Conv.openFolderOrganizer(allItems, { onDone: () => refreshSources(true) }), 'xs') : null,
        iconBtn('refresh', t('refresh'), () => refreshSources(true), 'xs')),
      app.sources.map((s) => srcItem(s.path, folderThumb(s, s.temp ? 'fileImage' : s.path === app.info.camera ? 'camera' : s.path === app.info.music ? 'music' : 'folder'), s.temp ? t('opened_files') : folderLabel(s.path), s.items.length,
        iconBtn('x', t('remove_folder'), (e) => { e.stopPropagation(); removeSource(s.path); }, 'xs hover-only')))),
    h('nav', { class: 'side-nav compact' },
      footIcon('ai', t('ai_and_models'), () => openAISetup()),
      footIcon('palette', t('themes'), () => openThemes()),
      footIcon('settings', t('settings'), () => openSettings()),
      footIcon('keyboard', t('shortcuts'), () => openShortcuts()),
      footIcon('heart', t('support'), () => openSupport(), 'love'),
      footIcon('info', t('about'), () => openAbout())),
    h('div', { class: 'side-foot compact' },
      h('span', { class: 'version' }, `v${app.info.version}`),
      h('a', { class: 'side-credit-link', href: '#', onclick: (e) => { e.preventDefault(); P.open('https://www.gestaoculturalpro.com.br'); } }, 'Bruno Albertini')));
}

// Prévia da pasta: a primeira foto ou vídeo dela (o ícone fica por baixo enquanto carrega).
function folderThumb(src, ic) {
  const first = src.items.find((x) => !Media.isAudio(x.name) && !/\.svg$/i.test(x.name));
  if (!first) return iconEl(ic, 16);
  const img = thumbImg(first);
  img.onerror = () => img.remove();
  return h('span', { class: 'nav-thumb' }, iconEl(ic, 14), img);
}

// Pastas padrão do Android com nome traduzido; as demais pelo nome da pasta.
function folderLabel(p) {
  const i = app.info;
  if (i.platform === 'android') {
    if (p === i.camera) return t('folder_camera');
    if (p === i.pictures) return t('folder_pictures');
    if (p === i.downloads) return t('folder_downloads');
  }
  return shownPath(baseName(p));
}

const navBtn = (ic, label, fn, cls = '') => h('button', { class: `nav-item ${cls}`, onclick: fn }, iconEl(ic, 16), h('span', {}, label));
const baseName = (p) => p.split('/').filter(Boolean).pop() || p;

function onFaceTagChange(cmd) {
  if (cmd === 'close') {
    app.faceTagMode = false;
    People.clearFacesOverlay();
    renderTopbar();
    return;
  }
  renderSidebar();
}
function toggleFaceTagMode() {
  if (!app.doc || app.mode !== 'viewer') return;
  app.faceTagMode = !app.faceTagMode;
  if (app.faceTagMode) People.renderFacesOverlay(app.doc, { active: true, onChange: onFaceTagChange });
  else People.clearFacesOverlay();
  renderTopbar();
}

function renderTopbar() {
  const tb = $('#topbar');
  const d = app.doc;
  const vid = Media.activeVideoItem();
  const modeSeg = segmented([
    { value: 'gallery', label: t('mode_gallery'), icon: 'grid' },
    { value: 'viewer', label: t('mode_viewer'), icon: 'eye' },
    { value: 'edit', label: modeEditLabel(), icon: modeEditIcon() },
  ], app.mode, (v) => setMode(v), 'modes');
  const langSeg = h('div', { class: 'seg lang' }, LANGS.map((l) => h('button', { class: `seg-btn ${lang() === l ? 'on' : ''}`, onclick: () => { app.settings.lang = l; saveSettings(); emit('lang'); }, title: t(`lang_${l}`) }, l.toUpperCase())));
  tb.replaceChildren(
    h('div', { class: 'tb-left' },
      iconBtn(isCompact() ? 'menu' : 'sidebar', t('toggle_sidebar'), () => {
        // No editor a barra começa recolhida para dar espaço à imagem; fora dele a escolha é salva.
        if (isCompact()) app.drawerOpen = !app.drawerOpen;
        else if (app.mode === 'edit') app.sidebarInEdit = !app.sidebarInEdit;
        else { app.settings.sidebar = !app.settings.sidebar; saveSettings(); }
        syncSidebar();
      }),
      vid && app.mode !== 'gallery' ? h('div', { class: 'doc-title' },
        h('b', { class: 'ellipsis', title: vid.path || vid.name }, vid.name),
        h('small', {}, [vid.w && vid.h ? `${vid.w} × ${vid.h}` : '', vid.duration ? Media.fmtDuration(vid.duration) : ''].filter(Boolean).join(' · '))) :
      d && app.mode !== 'gallery' ? h('div', { class: 'doc-title' },
        h('b', { class: 'ellipsis', title: d.meta.path || d.meta.name }, d.meta.name),
        d.dirty ? h('span', { class: 'dirty', title: t('unsaved') }) : null,
        h('small', {}, `${d.width} × ${d.height}`)) : h('div', { class: 'doc-title' }, h('b', {}, t(`mode_${app.mode}`))),
      d && !vid && app.mode !== 'gallery' ? h('div', { class: 'tb-group' },
        iconBtn('undo', KM.withKbd(t('undo'), 'undo'), () => undo(), d.history.length ? '' : 'disabled'),
        iconBtn('redo', KM.withKbd(t('redo'), 'redo'), () => redo(), d.future.length ? '' : 'disabled')) : null,
      d && !vid && app.mode !== 'gallery' ? h('div', { class: 'tb-group zoom' },
        iconBtn('zoomOut', t('zoom_out'), () => zoomBy(1 / 1.25)),
        h('button', { class: 'zoom-val', onclick: (e) => { const el = e.currentTarget; clearTimeout(zoomClick); zoomClick = setTimeout(() => zoomPopover(el), 230); }, ondblclick: () => { clearTimeout(zoomClick); zoomPop?.close(); if (view.fitted) zoom100(); else fit(); }, title: t('zoom_custom_hint') }, `${Math.round(view.zoom * 100)}%`),
        iconBtn('zoomIn', t('zoom_in'), () => zoomBy(1.25)),
        iconBtn('fit', t('fit'), () => fit())) : null),
    h('div', { class: 'tb-center' }, modeSeg,
      d && !vid && app.mode === 'edit' ? segmented([
        { value: 'simple', label: t('editor_simple'), icon: 'sliders', title: t('editor_simple_hint') },
        { value: 'develop', label: t('editor_develop'), icon: 'aperture', title: t('editor_develop_hint') },
      ], app.settings.editorMode || 'simple', (v) => setEditorMode(v), 'modes editor-mode') : null),
    h('div', { class: 'tb-right' },
      d && !vid && app.mode === 'viewer' ? h('button', { class: `btn ${app.faceTagMode ? 'accent' : 'ghost'} sm`, onclick: () => toggleFaceTagMode(), title: t('ppl_tag_face') }, iconEl('users', 15), h('span', {}, t('col_people'))) : null,
      d && !vid && app.mode === 'viewer' && app.images.length > 1 ? iconBtn('slideshow', KM.withKbd(t('slideshow'), 'slideshow'), () => toggleSlideshow(true), 'ss-open') : null,
      d && !vid && app.mode !== 'gallery' ? iconBtn('whatsapp', t('wa_send_quick'), (e) => whatsappMenu(e.currentTarget), 'wa-btn') : null,
      d && !vid && app.mode !== 'gallery' ? h('button', { class: 'btn ghost tb-print', onclick: () => printCurrent(), title: KM.withKbd(t('print'), 'print') }, iconEl('printer', 15), h('span', {}, t('print_short'))) : null,
      d && !vid ? h('button', { class: 'btn ghost tb-save', title: KM.withKbd(t('save_as'), 'save_as'), onclick: (e) => exportMenu(e.currentTarget) }, iconEl('download', 15), h('span', { class: 'tb-fmt' }, (app.settings.export.format || 'png').toUpperCase()), iconEl('chevronDown', 12)) : null,
      h('button', { class: `btn ${$('#assistant').hidden ? 'ghost' : 'accent'} assistant-btn`, onclick: () => toggleAssistant(), title: KM.withKbd(t('assistant'), 'assistant') }, iconEl('ai', 15), h('span', {}, t('assistant'))),
      langSeg,
      iconBtn(app.themeLight ? 'moon' : 'sun', t('toggle_mode'), () => { app.settings.mode = app.themeLight ? 'dark' : 'light'; saveSettings(); emit('theme'); }, 'tb-wide'),
      iconBtn('palette', t('themes'), () => openThemes(), 'tb-wide'),
      iconBtn('heart', t('support'), () => openSupport(), 'love tb-wide'),
      iconBtn('more', t('more'), (e) => moreMenu(e.currentTarget), 'tb-more')));
}

// Menu "mais" do celular: o que não cabe na barra superior.
function moreMenu(anchor) {
  const r = anchor.getBoundingClientRect();
  const d = app.doc;
  contextMenu(r.right - 220, r.bottom + 6, [
    d && app.mode !== 'gallery' ? { label: t('fit'), icon: 'fit', action: () => fit() } : null,
    d && app.mode !== 'gallery' && P.share ? { label: t('share_photo'), icon: 'share', action: () => shareNative() } : null,
    d && app.mode !== 'gallery' ? { label: t('wa_send_quick'), icon: 'whatsapp', action: () => whatsappMenu(anchor) } : null,
    d && app.mode !== 'gallery' ? { label: t('print'), icon: 'printer', action: () => printCurrent() } : null,
    app.mode === 'gallery' ? { label: t('print'), icon: 'printer', action: () => printGallery() } : null,
    '-',
    { label: t('toggle_mode'), icon: app.themeLight ? 'moon' : 'sun', action: () => { app.settings.mode = app.themeLight ? 'dark' : 'light'; saveSettings(); emit('theme'); } },
    { label: t('themes'), icon: 'palette', action: () => openThemes() },
    { label: t('language'), icon: 'globe', sub: LANGS.map((l) => ({ label: t(`lang_${l}`), icon: lang() === l ? 'checkCircle' : 'circle', action: () => { app.settings.lang = l; saveSettings(); emit('lang'); } })) },
    { label: t('settings'), icon: 'settings', action: () => openSettings() },
    { label: t('support'), icon: 'heart', action: () => openSupport() },
  ]);
}

// Compartilhar pela folha do sistema (Android): a foto como está, em JPEG.
async function shareNative() {
  const d = app.doc;
  if (!d || !P.share) return;
  closeTextEditor();
  const b = busy(t('wa_preparing'));
  try {
    const bytes = await encode(flattenOn(d.render(), '#ffffff'), 'jpg', { quality: 0.92 });
    await P.share({ bytes, name: `${(d.meta.name || 'foto').replace(/\.[^.]+$/, '')}.jpg`, title: t('share_photo') });
  } catch (err) { showError(err); } finally { b.done(); }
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

// Celular, tablet e janelas estreitas: a barra lateral vira uma gaveta por cima.
const compactQuery = matchMedia('(max-width: 1024px)');
const isCompact = () => compactQuery.matches;
function closeDrawer() {
  if (!app.drawerOpen) return false;
  app.drawerOpen = false;
  syncSidebar();
  return true;
}
function syncSidebar() {
  const drawer = isCompact();
  const open = drawer ? !!app.drawerOpen : app.mode === 'edit' ? !!app.sidebarInEdit : app.settings.sidebar;
  $('#sidebar').classList.toggle('collapsed', !open);
  document.body.classList.toggle('drawer-open', drawer && open);
}

// Sem nenhuma imagem, a galeria dá lugar à tela de boas-vindas (que vive no visualizador).
function updateEmpty() {
  const specialView = typeof app.source === 'string' && (app.source.startsWith('view:') || app.source.startsWith('time:') || app.source.startsWith('media:') || app.source.startsWith('person:') || app.source.startsWith('cluster:'));
  const empty = !app.doc && !Media.isVideoActive() && !app.images.length && !specialView;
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
      btn(t('paste_image'), 'paste', () => pasteImage(), 'ghost lg'),
      btn(t('new_collage'), 'layout', () => newCollage([]), 'ghost lg'),
      btn(t('qr_title'), 'qr', () => openQR(), 'ghost lg')),
    h('div', { class: 'hero-feats' }, [['ai', 'feat_ai'], ['bgRemove', 'feat_remove'], ['crop', 'feat_crop'], ['pen', 'feat_draw'], ['layout', 'feat_collage'], ['balloon', 'feat_comic'], ['curve', 'feat_develop'], ['sticker', 'feat_stickers'], ['printer', 'feat_print']].map(([ic, k]) => h('div', {}, iconEl(ic, 18), h('span', {}, t(k))))),
    h('small', { class: 'muted' }, t('hero_drop'))));
}

// ---------------------------------------------------------------- modos
// Ao entrar em qualquer edição, a reprodução anterior para (música, vídeo, prévias),
// para o editor abrir sem duas mídias tocando ao mesmo tempo.
function haltPlayback() {
  if (Music.isPlaying()) Music.toggleMusicPlay();
  Media.pauseVideo();
  for (const el of document.querySelectorAll('video, audio')) { try { if (!el.paused) el.pause(); } catch { /* ok */ } }
}

// Na seção de músicas os modos seguem a mídia: Galeria = biblioteca,
// Visualizar = player detalhado (próximas faixas, letra, cifras, áudio), Editar = editor da faixa.
const isMusicSection = () => app.source === 'view:music' || app.source === 'media:audio';
const VIDEO_SECTIONS = new Set(['media:video']);
const PHOTO_SECTIONS = new Set(['media:photo', 'media:raw', 'media:gif', 'media:screenshot']);
const kindOfItem = (it) => (!it ? '' : Media.isAudio(it.name) ? 'audio' : Media.isVideo(it.name) ? 'video' : 'photo');
// Item que os modos Visualizar/Editar abrem a partir da galeria: o aberto (se for desta seção),
// o último visto nesta seção ou o primeiro dela.
function sectionTargetIndex() {
  const cur = Media.activeVideoItem()?.path || app.doc?.meta?.path;
  let i = cur ? app.images.findIndex((x) => x.path === cur) : -1;
  if (i < 0 && app.images.length) i = 0;
  return i;
}
// Tipo de mídia que define o que Galeria/Visualizar/Editar fazem nesta seção.
function sectionKind() {
  if (isMusicSection()) return 'audio';
  if (app.mode !== 'gallery') return Media.activeVideoItem() ? 'video' : app.doc ? 'photo' : '';
  if (VIDEO_SECTIONS.has(app.source)) return 'video';
  if (PHOTO_SECTIONS.has(app.source)) return 'photo';
  // seção mista (Todas, Recentes, Dias, Pessoas, pastas…): segue a mídia aberta, se for desta seção
  const cur = Media.activeVideoItem()?.path || app.doc?.meta?.path;
  return kindOfItem(cur && app.images.find((x) => x.path === cur)) || 'photo';
}
function modeEditLabel() {
  const k = sectionKind();
  return k === 'video' ? t('vid_quick_edit') : k === 'audio' ? t('mus_mode_edit') : t('mode_edit');
}
function modeEditIcon() {
  const k = sectionKind();
  return k === 'video' ? 'film' : k === 'audio' ? 'waveform' : 'sliders';
}
async function setMusicMode(mode) {
  if (mode === 'gallery') { Music.closeExpandedPlayer(); return; }
  let tr = Music.currentTrack();
  if (!tr) {
    const auds = allLibraryItems().filter((x) => Media.isAudio(x.name));
    if (!auds.length) { toast(t('mus_mode_empty'), 'info'); return; }
    await Music.playTrack(auds[0], auds);
    tr = Music.currentTrack();
  }
  if (mode === 'viewer') Music.openExpandedPlayer('queue');
  else { haltPlayback(); Music.openTrackEditor(tr); }
}

function setMode(mode) {
  const vid = Media.activeVideoItem();
  if (isMusicSection() && (app.mode === 'gallery' || (!app.doc && !vid))) { if (app.mode !== 'gallery') setMode('gallery'); setMusicMode(mode); return; }
  // Da galeria de uma seção, Visualizar/Editar abrem a mídia desta seção (não a foto que ficou aberta antes).
  if (app.mode === 'gallery' && mode !== 'gallery') {
    const cur = vid?.path || app.doc?.meta?.path;
    if (!cur || !app.images.some((x) => x.path === cur)) {
      const i = sectionTargetIndex();
      if (i < 0) { toast(t('mode_nothing'), 'info'); renderTopbar(); return; }
      const it = app.images[i];
      if (kindOfItem(it) === 'audio' && mode === 'viewer') {
        const queue = app.images.filter((x) => Media.isAudio(x.name));
        Promise.resolve(Music.currentTrack()?.path === it.path ? null : Music.playTrack(it, queue)).then(() => Music.openExpandedPlayer('queue'));
        return;
      }
      openIndex(i, mode);
      return;
    }
  }
  if (mode === 'edit' && app.mode !== 'edit') haltPlayback();
  if (mode !== 'gallery' && !app.doc && !vid) {
    if (app.images.length) { openIndex(app.index >= 0 ? app.index : 0, mode); return; }
    mode = 'gallery';
  }
  noteNav(mode);
  if (app.faceTagMode && mode !== 'viewer') { app.faceTagMode = false; People.clearFacesOverlay(); }
  if (app.animPlaying && (mode === 'gallery' || (mode !== 'edit' && !app.doc?.anim))) animPreview(false);
  // Imagem animada (GIF): toca sozinha ao abrir no visualizador.
  if (mode === 'viewer' && app.doc?.anim && !app.animPlaying) animPreview(true);
  if (app.mode === 'edit' && mode !== 'edit') { closeTextEditor(); if (app.crop) app.crop = null; app.maskActive = false; app.mask = null; app.detections = []; }
  app.mode = mode;
  document.body.dataset.mode = mode;
  if (vid) {
    if (mode === 'gallery') {
      Media.closeVideoView();
      $('#stage').hidden = false;
    } else {
      $('#stage').hidden = true;
      openVideoItem(vid, app.index, mode);
    }
  } else {
    $('#stage').hidden = false;
  }
  const activeVid = Media.isVideoActive();
  updateEmpty();
  syncSidebar();
  $('#panel').hidden = mode !== 'edit' || activeVid;
  $('#filmstrip').hidden = mode !== 'viewer' || !app.settings.filmstrip || app.images.length < 2;
  const showNav = mode === 'viewer' && app.images.length > 1;
  $('#nav-prev').hidden = !showNav;
  $('#nav-next').hidden = !showNav;
  if (mode === 'gallery') renderGallery();
  if (mode === 'viewer') renderFilmstrip();
  if (mode === 'edit' && !activeVid) { if (app.panel === 'crop') enterCrop(); renderPanel(); }
  if (mode === 'viewer') { app.selected = null; }
  updateCursor();
  renderTopbar();
  renderStatus();
  if (!activeVid) requestAnimationFrame(() => fit());
  renderFloatbar();
  renderAnimBar();
  emit('mode', mode);
}

// Simples ou Revelação: muda o painel de ajustes (os valores são os mesmos).
app.hooks.setEditorMode = (v) => setEditorMode(v);
function setEditorMode(v) {
  app.settings.editorMode = v;
  saveSettings();
  app.beforeAfter = null;
  app.wbPick = false;
  if (app.mode === 'edit' && v === 'develop' && app.panel !== 'adjust') openPanel('adjust');
  renderPanel();
  renderTopbar();
  requestRender();
}

function toggleAssistant(force) {
  const a = $('#assistant');
  a.hidden = force !== undefined ? !force : !a.hidden;
  renderTopbar();
  setTimeout(() => { fit(); if (!a.hidden) a.querySelector('textarea')?.focus(); }, 30);
}

// ---------------------------------------------------------------- biblioteca
app.timeLevel = 'all'; // years | months | days | all
app.timeKey = null;    // ex.: '2026' ou '2026-12' ou '2026-12-13'
app.mapCluster = null;

function currentList() {
  let list;
  if (isVirtual(app.source)) list = app.virtualItems || [];
  else if (app.source.startsWith('media:')) {
    const kind = app.source.slice(6);
    list = app.sources.flatMap((s) => s.items).filter((x) => Media.mediaKind(x) === kind);
  } else if (app.source.startsWith('cluster:') && app.mapCluster) {
    list = app.mapCluster.items || [];
  } else if (app.source === 'all' || app.source === 'recent' || app.source.startsWith('time:') || app.source.startsWith('view:')) {
    list = app.sources.flatMap((s) => s.items);
  } else {
    list = app.sources.find((s) => s.path === app.source)?.items || [];
  }
  const seen = new Set();
  const hidden = Lib.hiddenSet();
  list = list.filter((x) => (!hidden.has(x.path) && (seen.has(x.path) ? false : seen.add(x.path))));
  if (app.timeKey) list = Col.filterByTimeKey(list, app.timeKey);
  if (Lib.filterActive(app.libFilter)) list = list.filter((x) => Lib.passes(x, app.libFilter));
  if (app.libFilter.kind && !app.source.startsWith('media:')) list = list.filter((x) => kindMatches(x, app.libFilter.kind));
  if (app.source === 'recent') return [...list].sort((a, b) => b.mtime - a.mtime).slice(0, 60);
  const s = app.settings.sort;
  const rate = (x) => Lib.meta(x.path).rating || 0;
  return [...list].sort((a, b) => (s === 'name' ? a.name.localeCompare(b.name, undefined, { numeric: true }) : s === 'size' ? b.size - a.size : s === 'rating' ? rate(b) - rate(a) || b.mtime - a.mtime : b.mtime - a.mtime));
}

// ---------------------------------------------------------------- catálogos
// Fontes "virtuais": catálogos (cat:<id>), pessoas (person:<id>) e coleções automáticas.
const isVirtual = (id) => typeof id === 'string' && (id.startsWith('cat:') || id.startsWith('smart:') || id.startsWith('person:'));
function virtualPaths(id) {
  if (id.startsWith('cat:')) return Lib.catalogById(id.slice(4))?.paths || [];
  if (id.startsWith('person:')) return People.pathsOfPerson(id.slice(7));
  const m = Lib.lib().meta;
  if (id === 'smart:picks') return Object.keys(m).filter((p) => m[p].flag === 'pick');
  if (id === 'smart:rated') return Object.keys(m).filter((p) => (m[p].rating || 0) > 0);
  return [];
}
async function loadVirtual() {
  if (!isVirtual(app.source)) return;
  const known = new Map(app.sources.flatMap((s) => s.items).map((x) => [x.path, x]));
  const { items, missing } = await Lib.resolvePaths(virtualPaths(app.source), known);
  app.virtualItems = items;
  app.virtualMissing = missing;
}
const sourceHistory = [];
async function selectSource(id, { fromBack = false } = {}) {
  if (!fromBack && app.source && app.source !== id) { sourceHistory.push(app.source); if (sourceHistory.length > 30) sourceHistory.shift(); }
  app.source = id;
  app.timeKey = null;
  if (id === 'time:days') app.timeLevel = 'days';
  else if (id === 'time:months') app.timeLevel = 'months';
  else if (id === 'time:years') app.timeLevel = 'years';
  else if (!id.startsWith('cluster:')) app.timeLevel = 'all';
  if (!id.startsWith('cluster:')) app.mapCluster = null;
  if (isVirtual(id)) await loadVirtual();
  renderSidebar();
  if (app.mode === 'gallery') { renderGallery(); renderTopbar(); } else setMode('gallery');
}
function sourceTitle() {
  if (app.source === 'all') return t('all_images');
  if (app.source === 'recent') return t('recent');
  if (app.source === '::opened') return t('opened_files');
  if (app.source === 'view:map') return t('col_map');
  if (app.source === 'view:people') return t('col_people');
  if (app.source === 'view:music') return t('col_music');
  if (app.source === 'view:yt') return t('yt_nav');
  if (app.source === 'view:storage') return t('col_storage');
  if (app.source === 'time:days') return t('col_days');
  if (app.source === 'time:months') return t('col_months');
  if (app.source === 'time:years') return t('col_years');
  if (app.source.startsWith('media:')) return t(`media_type_${app.source.slice(6)}`);
  if (app.source.startsWith('person:')) return People.personById(app.source.slice(7))?.name || t('col_people');
  if (app.source.startsWith('cluster:') && app.mapCluster) return `${app.mapCluster.lat.toFixed(2)}°, ${app.mapCluster.lng.toFixed(2)}°`;
  if (app.source === 'smart:picks') return t('lib_picks');
  if (app.source === 'smart:rated') return t('lib_rated');
  if (app.source.startsWith('cat:')) return Lib.catalogById(app.source.slice(4))?.name || t('lib_catalog');
  return baseName(app.source);
}
async function promptText(title, value = '', { label = t('lib_name'), ok = t('save'), max = 60, multiline = false } = {}) {
  return new Promise((resolve) => {
    const input = multiline ? h('textarea', { class: 'text', rows: 3, maxlength: max }, value) : h('input', { class: 'text', value, maxlength: max });
    let done = false;
    const finish = (v) => { if (done) return; done = true; m.close(); resolve(v); };
    const m = modal({
      title, body: h('div', { class: 'col gap' }, field(label, input)),
      footer: [btn(t('cancel'), '', () => finish(null), 'ghost'), btn(ok, 'check', () => finish(input.value.trim()), 'primary')],
      onClose: () => finish(null),
    });
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !(multiline && e.shiftKey)) { e.preventDefault(); finish(input.value.trim()); } });
    setTimeout(() => { input.focus(); input.select?.(); }, 30);
  });
}
// Editor do catálogo: nome, ícone e cor (com prévia). Serve para criar e editar.
function catalogDialog(c = null, { paths = [] } = {}) {
  return new Promise((resolve) => {
    const st = { name: c?.name || (paths.length ? tn('lib_n_photos_default', paths.length) : ''), icon: Lib.catalogIcon(c), color: c?.color || Lib.nextCatalogColor() };
    const input = h('input', { class: 'text', value: st.name, maxlength: 60, placeholder: t('lib_name') });
    const preview = h('div', { class: 'cat-preview' });
    const icons = h('div', { class: 'cat-icons' });
    const colors = h('div', { class: 'cat-colors' });
    const custom = h('input', { type: 'color', class: 'cat-custom', value: st.color, title: t('lib_color_custom'), oninput: (e) => { st.color = e.target.value; paint(); } });
    const paint = () => {
      preview.replaceChildren(h('span', { class: 'cat-badge', style: { '--cat': st.color } }, iconEl(st.icon, 22)), h('b', { class: 'ellipsis' }, input.value.trim() || t('lib_new_catalog')));
      icons.replaceChildren(...Lib.CATALOG_ICONS.map((ic) => h('button', { class: `cat-ic ${ic === st.icon ? 'on' : ''}`, style: { '--cat': st.color }, title: ic, 'aria-pressed': ic === st.icon, onclick: () => { st.icon = ic; paint(); } }, iconEl(ic, 18))));
      colors.replaceChildren(...Lib.CATALOG_COLORS.map((col) => h('button', { class: `cat-sw ${col === st.color ? 'on' : ''}`, style: { background: col }, title: col, 'aria-pressed': col === st.color, onclick: () => { st.color = col; custom.value = col; paint(); } })), h('label', { class: `cat-sw custom ${Lib.CATALOG_COLORS.includes(st.color) ? '' : 'on'}`, title: t('lib_color_custom') }, iconEl('pipette', 14), custom));
    };
    input.addEventListener('input', paint);
    let done = false;
    const finish = (ok) => {
      if (done) return;
      const name = input.value.trim();
      if (ok && !name) { input.focus(); return; }
      done = true; m.close();
      resolve(ok ? { name, icon: st.icon, color: st.color } : null);
    };
    const m = modal({
      title: c ? t('lib_edit_catalog') : t('lib_new_catalog'), cls: 'cat-modal',
      body: h('div', { class: 'col gap' }, preview, field(t('lib_name'), input), field(t('lib_icon'), icons), field(t('lib_color'), colors)),
      footer: [btn(t('cancel'), '', () => finish(false), 'ghost'), btn(c ? t('save') : t('lib_create'), 'check', () => finish(true), 'primary')],
      onClose: () => finish(false),
    });
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); finish(true); } });
    paint();
    setTimeout(() => { input.focus(); input.select(); }, 30);
  });
}
async function createCatalog(paths = []) {
  const r = await catalogDialog(null, { paths });
  if (!r) return null;
  const c = Lib.newCatalog(r.name, paths, r);
  renderSidebar();
  toast(paths.length ? t('lib_catalog_created_n', c.name, paths.length) : t('lib_catalog_created', c.name), 'ok');
  return c;
}
async function editCatalog(c) {
  const r = await catalogDialog(c);
  if (!r) return;
  Lib.updateCatalog(c.id, r);
  renderSidebar();
  if (app.mode === 'gallery') renderGallery();
}
const catBadge = (c, size = 16) => h('span', { class: 'cat-badge sm', style: { '--cat': c.color } }, iconEl(Lib.catalogIcon(c), size));

// Organizar fotos em catálogos: marca vários de uma vez (cada um mostra se
// tem todas, algumas ou nenhuma das fotos) e, dentro de um catálogo, move.
function organizeDialog(paths) {
  if (!paths.length) return;
  const states = Lib.membership(paths);
  const start = { ...states };
  const here = app.source.startsWith('cat:') ? app.source.slice(4) : null;
  const list = h('div', { class: 'cat-list' });
  const paint = () => list.replaceChildren(...Lib.catalogs().map((c) => {
    const s = states[c.id];
    return h('button', { class: `cat-row ${s}`, role: 'checkbox', 'aria-checked': s === 'all' ? 'true' : s === 'some' ? 'mixed' : 'false',
      onclick: () => { states[c.id] = s === 'all' ? 'none' : 'all'; paint(); } },
      h('span', { class: 'cat-check' }, s === 'all' ? iconEl('check', 14) : s === 'some' ? iconEl('minus', 14) : null),
      catBadge(c), h('span', { class: 'grow ellipsis' }, c.name), h('span', { class: 'count' }, c.paths.length));
  }), h('button', { class: 'cat-row add', onclick: async () => { const c = await createCatalog([]); if (c) { states[c.id] = 'all'; start[c.id] = 'none'; paint(); } } },
    h('span', { class: 'cat-check' }, iconEl('plus', 14)), h('span', { class: 'grow' }, t('lib_new_catalog'))));
  paint();
  const apply = () => {
    const diff = {};
    for (const [id, v] of Object.entries(states)) if (v !== start[id]) diff[id] = v;
    const r = Lib.applyMembership(paths, diff);
    m.close();
    toast(t('lib_organized', r.added, r.removed), 'ok');
    renderSidebar();
    if (here && diff[here] === 'none') { app.gsel = new Set(); selectSource(app.source); }
  };
  const others = Lib.catalogs().filter((c) => c.id !== here);
  const m = modal({
    title: t('lib_organize'), kicker: tn('n_images', paths.length), cls: 'cat-modal',
    body: h('div', { class: 'col gap' }, h('p', { class: 'faint small' }, t('lib_organize_hint')), list,
      here && others.length ? h('div', { class: 'col gap-sm' }, h('div', { class: 'side-label' }, t('lib_move_to')),
        h('div', { class: 'cat-move' }, others.map((c) => h('button', { class: 'chip', onclick: () => { m.close(); moveSelection(here, c.id, paths); } }, catBadge(c, 14), c.name)))) : null),
    footer: [btn(t('cancel'), '', () => m.close(), 'ghost'), btn(t('apply'), 'check', apply, 'primary')],
  });
}
function moveSelection(fromId, toId, paths) {
  const to = Lib.catalogById(toId);
  const had = new Set(to.paths);
  Lib.moveToCatalog(fromId, toId, paths);
  const undo = () => { Lib.addToCatalog(fromId, paths); Lib.removeFromCatalog(toId, paths.filter((p) => !had.has(p))); renderSidebar(); if (app.source === `cat:${fromId}`) selectSource(app.source); };
  toast(t('lib_moved_n', paths.length, to.name), 'ok', 5000, [{ label: t('undo'), onClick: undo }]);
  app.gsel = new Set();
  renderSidebar();
  if (app.source === `cat:${fromId}`) selectSource(app.source);
}

// Importar para dentro de um catálogo: fotos soltas ou uma pasta inteira.
async function importToCatalog(c, folder) {
  const picked = await P.fs.open({ title: folder ? t('lib_import_folder') : t('lib_import_photos'), folder: !!folder });
  if (!picked?.length) return;
  let paths = picked;
  if (folder) {
    const b = busy(t('reading_folder'));
    try {
      paths = [];
      for (const f of picked) {
        await addFolder(f, true);
        paths.push(...(await P.fs.list(f, true)).map((x) => x.path));
      }
    } finally { b.done(); }
  }
  const n = Lib.addToCatalog(c.id, paths);
  toast(n ? t('lib_added_n', n, c.name) : t('lib_already'), n ? 'ok' : 'info');
  await selectSource(`cat:${c.id}`);
}

// Gerenciar catálogos: lista com editar, subir/descer, duplicar e apagar.
function manageCatalogs() {
  const body = h('div', { class: 'cat-list manage' });
  const paint = () => {
    const cats = Lib.catalogs();
    body.replaceChildren(...cats.map((c, i) => h('div', { class: 'cat-row' },
      catBadge(c), h('span', { class: 'grow ellipsis' }, c.name), h('span', { class: 'count' }, c.paths.length),
      iconBtn('pen', t('lib_edit_catalog'), async () => { await editCatalog(c); paint(); }, 'sm'),
      iconBtn('arrowUp', t('lib_move_up'), () => { Lib.moveCatalog(c.id, -1); paint(); renderSidebar(); }, `sm ${i ? '' : 'disabled'}`),
      iconBtn('chevronDown', t('lib_move_down'), () => { Lib.moveCatalog(c.id, 1); paint(); renderSidebar(); }, `sm ${i < cats.length - 1 ? '' : 'disabled'}`),
      iconBtn('copy', t('lib_duplicate'), () => { Lib.duplicateCatalog(c.id, `${c.name} (2)`); paint(); renderSidebar(); }, 'sm'),
      iconBtn('trash', t('lib_delete_catalog'), async () => { if (await deleteCatalogAsk(c)) paint(); }, 'sm danger'))),
    !cats.length ? h('p', { class: 'faint' }, t('lib_new_catalog_hint')) : null,
    h('button', { class: 'cat-row add', onclick: async () => { if (await createCatalog([])) paint(); } }, h('span', { class: 'cat-check' }, iconEl('plus', 14)), h('span', { class: 'grow' }, t('lib_new_catalog'))));
  };
  paint();
  modal({ title: t('lib_manage'), body, cls: 'cat-modal' });
}
async function deleteCatalogAsk(c) {
  if (!(await confirmDialog(t('lib_delete_catalog'), t('lib_delete_q', c.name), t('lib_delete_catalog'), true))) return false;
  Lib.deleteCatalog(c.id);
  if (app.source === `cat:${c.id}`) app.source = 'all';
  renderSidebar();
  if (app.mode === 'gallery') renderGallery();
  return true;
}
function catalogMenu(e, c) {
  const i = Lib.catalogs().indexOf(c), last = Lib.catalogs().length - 1;
  contextMenu(e.clientX, e.clientY, [
    { head: c.name },
    { label: t('lib_open'), icon: 'eye', action: () => selectSource(`cat:${c.id}`) },
    { label: t('lib_edit_catalog'), icon: 'pen', action: () => editCatalog(c) },
    { label: t('lib_add_selected'), icon: 'plus', disabled: !app.gsel.size, action: () => { const n = Lib.addToCatalog(c.id, [...app.gsel]); toast(t('lib_added_n', n, c.name), 'ok'); renderSidebar(); } },
    { label: t('lib_import_photos'), icon: 'image', action: () => importToCatalog(c, false) },
    { label: t('lib_import_folder'), icon: 'folderPlus', action: () => importToCatalog(c, true) },
    '-',
    { label: t('slideshow'), icon: 'slideshow', disabled: !c.paths.length, action: async () => { await selectSource(`cat:${c.id}`); if (app.images.length) openSlideshow({ items: app.images, start: 0, onExit: (k) => openIndex(k, 'viewer') }); } },
    { label: t('collage'), icon: 'layout', action: async () => { await selectSource(`cat:${c.id}`); newCollage(app.images.slice(0, 20)); } },
    { label: t('print_contact'), icon: 'grid', action: async () => { await selectSource(`cat:${c.id}`); openContactSheet(); } },
    '-',
    { label: t('lib_move_up'), icon: 'arrowUp', disabled: i <= 0, action: () => { Lib.moveCatalog(c.id, -1); renderSidebar(); } },
    { label: t('lib_move_down'), icon: 'chevronDown', disabled: i >= last, action: () => { Lib.moveCatalog(c.id, 1); renderSidebar(); } },
    { label: t('lib_duplicate'), icon: 'copy', action: () => { Lib.duplicateCatalog(c.id, `${c.name} (2)`); renderSidebar(); } },
    { label: t('lib_manage'), icon: 'settings', action: () => manageCatalogs() },
    '-',
    { label: t('lib_delete_catalog'), icon: 'trash', danger: true, action: () => deleteCatalogAsk(c) },
  ]);
}
// Seção da barra lateral: catálogos (soltar fotos sobre um catálogo as adiciona)
// e as coleções automáticas.
function catalogSection(srcItem) {
  const cats = Lib.catalogs();
  const meta = Lib.lib().meta;
  const picks = Object.values(meta).filter((m) => m.flag === 'pick').length;
  const rated = Object.values(meta).filter((m) => (m.rating || 0) > 0).length;
  const drop = (c) => ({
    ondragover: (e) => { if (e.dataTransfer.types.includes('application/x-fluid-paths')) { e.preventDefault(); e.currentTarget.classList.add('drop-on'); } },
    ondragleave: (e) => e.currentTarget.classList.remove('drop-on'),
    ondrop: (e) => {
      e.currentTarget.classList.remove('drop-on');
      const raw = e.dataTransfer.getData('application/x-fluid-paths');
      if (!raw) return;
      e.preventDefault(); e.stopPropagation();
      const n = Lib.addToCatalog(c.id, JSON.parse(raw));
      toast(n ? t('lib_added_n', n, c.name) : t('lib_already'), n ? 'ok' : 'info');
      renderSidebar();
    },
    oncontextmenu: (e) => { e.preventDefault(); catalogMenu(e, c); },
  });
  return [
    h('div', { class: 'side-label row' }, h('span', { class: 'grow' }, t('lib_catalogs')),
      cats.length ? iconBtn('settings', t('lib_manage'), () => manageCatalogs(), 'xs') : null,
      iconBtn('plus', t('lib_new_catalog'), () => createCatalog(app.gsel.size ? [...app.gsel] : []), 'xs')),
    ...cats.map((c) => srcItem(`cat:${c.id}`, Lib.catalogIcon(c), c.name, c.paths.length, null, { ...drop(c), style: { '--cat': c.color }, 'data-cat': c.id })),
    !cats.length ? h('button', { class: 'nav-item faint', onclick: () => createCatalog(app.gsel.size ? [...app.gsel] : []) }, iconEl('plus', 16), h('span', { class: 'grow ellipsis' }, t('lib_new_catalog_hint'))) : null,
    picks ? srcItem('smart:picks', 'flag', t('lib_picks'), picks) : null,
    rated ? srcItem('smart:rated', 'star', t('lib_rated'), rated) : null,
  ];
}

// ---------------------------------------------------------------- marcações
// Estrelas (0–5), bandeira (P escolhe, X rejeita, U tira), cor (6–9) e legenda.
// Valem para as fotos marcadas ou, sem marcação, para a que está sob o mouse.
function markTargets(path) {
  if (path && !app.gsel.has(path)) return [path];
  if (app.gsel.size) return [...app.gsel];
  return app.hoverPath ? [app.hoverPath] : app.images[app.index] ? [app.images[app.index].path] : [];
}
function applyMark(paths, patch, msg) {
  if (!paths.length) return;
  Lib.setMeta(paths, patch);
  if (msg) toast(paths.length > 1 ? `${msg} · ${tn('n_images', paths.length)}` : msg, 'ok', 1400);
  refreshMarks(paths);
  renderSidebar();
}
// Atualiza só os selos das miniaturas mudadas (sem refazer a galeria); com
// filtro ativo a foto pode sair da lista, então aí refaz.
function refreshMarks(paths) {
  if (app.mode !== 'gallery') return;
  if (Lib.filterActive(app.libFilter) || isVirtual(app.source) || app.settings.sort === 'rating') { if (isVirtual(app.source)) loadVirtual().then(renderGallery); else renderGallery(); return; }
  for (const p of paths) {
    const el = $(`#gallery [data-path="${CSS.escape(p)}"]`);
    el?.querySelector('.tile-marks')?.replaceWith(tileMarks(p));
    el?.classList.toggle('rejected', Lib.meta(p).flag === 'reject');
    if (el?.classList.contains('lrow')) el.replaceWith(listRow(app.images.findIndex((x) => x.path === p)));
  }
}
const ratingMsg = (n) => (n ? Lib.stars(n) : t('lib_no_stars'));
const setRating = (paths, n) => applyMark(paths, { rating: n }, ratingMsg(n));
const setFlag = (paths, f) => applyMark(paths, { flag: f || null }, f === 'pick' ? t('lib_flag_pick') : f === 'reject' ? t('lib_flag_reject') : t('lib_flag_none'));
const setLabel = (paths, l) => applyMark(paths, { label: l || null }, l ? t(`lib_label_${l}`) : t('lib_label_none'));
async function editCaption(paths) {
  const cur = paths.length === 1 ? Lib.meta(paths[0]).caption || '' : '';
  const v = await promptText(t('lib_caption'), cur, { label: t('lib_caption_label'), max: 140, multiline: true });
  if (v === null) return;
  applyMark(paths, { caption: v || null }, v ? t('lib_caption_saved') : t('lib_caption_removed'));
}
function tileMarks(path) {
  const m = Lib.meta(path);
  const lab = Lib.LABELS.find((l) => l.id === m.label);
  return h('span', { class: 'tile-marks' },
    m.flag ? h('i', { class: `tm-flag ${m.flag}`, title: t(`lib_flag_${m.flag}`) }, iconEl(m.flag === 'pick' ? 'flag' : 'xCircle', 12)) : null,
    m.rating ? h('i', { class: 'tm-stars', title: Lib.stars(m.rating) }, '★'.repeat(m.rating)) : null,
    lab ? h('i', { class: 'tm-label', style: { background: lab.hex }, title: t(`lib_label_${lab.id}`) }) : null);
}
function marksMenu(paths) {
  const m = paths.length === 1 ? Lib.meta(paths[0]) : {};
  return [
    { label: t('lib_rating'), icon: 'star', sub: [0, 1, 2, 3, 4, 5].map((n) => ({ label: n ? `${Lib.stars(n)}` : t('lib_no_stars'), kbd: String(n), checked: (m.rating || 0) === n, action: () => setRating(paths, n) })) },
    { label: t('lib_flag'), icon: 'flag', sub: [
      { label: t('lib_flag_pick'), kbd: KM.kbd('flag_pick'), checked: m.flag === 'pick', action: () => setFlag(paths, 'pick') },
      { label: t('lib_flag_reject'), kbd: KM.kbd('flag_reject'), checked: m.flag === 'reject', action: () => setFlag(paths, 'reject') },
      { label: t('lib_flag_none'), kbd: KM.kbd('flag_none'), action: () => setFlag(paths, null) },
    ] },
    { label: t('lib_label'), icon: 'tag', sub: [...Lib.LABELS.map((l) => ({ label: t(`lib_label_${l.id}`), color: l.hex, kbd: l.key, checked: m.label === l.id, action: () => setLabel(paths, l.id) })), { label: t('lib_label_none'), action: () => setLabel(paths, null) }] },
    { label: t('lib_caption_edit'), icon: 'type', action: () => editCaption(paths) },
    { label: t('lib_catalogs'), icon: 'bookmark', sub: [
      ...Lib.catalogs().map((c) => {
        const all = paths.every((p) => c.paths.includes(p));
        return { label: c.name, color: c.color, icon: Lib.catalogIcon(c), checked: all, action: () => { if (all) { Lib.removeFromCatalog(c.id, paths); toast(t('lib_removed_from', c.name), 'ok'); if (app.source === `cat:${c.id}`) selectSource(app.source); } else { const n = Lib.addToCatalog(c.id, paths); toast(t('lib_added_n', n, c.name), 'ok'); } renderSidebar(); } };
      }),
      Lib.catalogs().length ? '-' : null,
      Lib.catalogs().length ? { label: t('lib_organize'), icon: 'checkCircle', action: () => organizeDialog(paths) } : null,
      { label: t('lib_new_catalog_with'), icon: 'plus', action: () => createCatalog(paths) },
    ].filter(Boolean) },
    app.source.startsWith('cat:') && Lib.catalogs().length > 1 ? { label: t('lib_move_to'), icon: 'arrowRight', sub: Lib.catalogs().filter((c) => `cat:${c.id}` !== app.source).map((c) => ({ label: c.name, color: c.color, icon: Lib.catalogIcon(c), action: () => moveSelection(app.source.slice(4), c.id, paths) })) } : null,
    app.source.startsWith('cat:') ? { label: t('lib_remove_here'), icon: 'minus', action: () => { const id = app.source.slice(4); Lib.removeFromCatalog(id, paths); app.gsel = new Set(); selectSource(app.source); } } : null,
  ].filter(Boolean);
}

async function refreshSources(quiet) {
  for (const s of app.sources) {
    if (s.temp) continue;
    // Uma pasta que sumiu ou perdeu a permissão não impede as outras de abrir.
    try { s.items = await P.fs.list(s.path, s.recursive) || []; } catch (err) { console.error(err); s.items = s.items || []; }
  }
  P.fs.watchSources?.(app.sources.filter((s) => !s.temp).map((s) => s.path));
  app.images = currentList();
  if (!quiet) toast(tn('n_images', app.images.length), 'info');
  renderSidebar();
  if (app.mode === 'gallery') renderGallery();
}

// Pastas adicionadas por outros módulos (importação de USB, estúdio de áudio, downloads).
window.addEventListener('gcp-add-folder', async (e) => {
  const p = e.detail?.path;
  if (!p) return;
  // Já coberta por uma pasta da biblioteca (mesma pasta ou subpasta): só atualiza.
  const covered = app.sources.some((s) => s.path === p || p.startsWith(`${s.path}/`) || p.startsWith(`${s.path}\\`));
  if (!covered) await addFolder(p, true, { select: false });
  else await refreshSources(true);
  renderSidebar();
  renderGallery();
});

async function addFolder(path, recursive = true, opts = {}) {
  const rec = typeof recursive === 'boolean' ? recursive : true;
  let s = app.sources.find((x) => x.path === path);
  if (!s) {
    s = { path, recursive: rec, items: [] };
    app.sources.push(s);
  } else if (rec && !s.recursive) {
    s.recursive = true;
  }
  app.settings.sources = app.sources.filter((x) => !x.temp).map(({ path: p, recursive: r }) => ({ path: p, recursive: r }));
  saveSettings();

  const b = busy(t('reading_folder'), path);
  try { s.items = await P.fs.list(path, s.recursive); } finally { b.done(); }
  if (s.items.length) Lib.unhideFromLibrary(s.items.map((x) => x.path));
  P.fs.watchSources?.(app.sources.filter((x) => !x.temp).map((x) => x.path));
  app.timeKey = null;

  if (opts.select !== false) {
    const audioCount = s.items.filter((x) => Media.isAudio(x.name)).length;
    const isMusicContext = app.source === 'view:music' || app.source === 'media:audio';
    app.source = (isMusicContext || (audioCount > 0 && audioCount >= s.items.length * 0.5)) ? 'view:music' : path;
  }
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
  let totalImported = 0;
  for (const p of paths) {
    const s = await addFolder(p, true);
    totalImported += s?.items?.length || 0;
  }
  setMode('gallery');
  renderGallery();
  toast(totalImported ? t('lib_imported_n', totalImported) : t('lib_folder_empty'), totalImported ? 'ok' : 'info');
}

// Miniaturas: geradas sob demanda, quatro por vez.
const thumbs = new Map();
const thumbQueue = [];
let thumbActive = 0;
// Áudio sem capa: cartão com cor própria do álbum, nota musical e título (nunca o ícone do app).
function audioTile(m, item) {
  const key = m?.album || m?.artist || item.name;
  let hsh = 0;
  for (const ch of String(key)) hsh = (hsh * 31 + ch.charCodeAt(0)) >>> 0;
  const hue = hsh % 360;
  const esc = (x) => String(x || '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const cut = (x, n) => (String(x || '').length > n ? `${String(x).slice(0, n - 1)}…` : String(x || ''));
  const title = esc(cut(m?.title || item.name.replace(/\.[^.]+$/, ''), 22));
  const sub = esc(cut(m?.artist || (/^(PTT|AUD)-/i.test(item.name) ? 'WhatsApp' : ''), 26));
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="360" height="360" viewBox="0 0 360 360"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="hsl(${hue},55%,34%)"/><stop offset="1" stop-color="hsl(${(hue + 40) % 360},60%,16%)"/></linearGradient></defs><rect width="360" height="360" fill="url(#g)"/><circle cx="180" cy="150" r="78" fill="rgba(255,255,255,.08)"/><path d="M160 195V108l70-14v83" fill="none" stroke="#fff" stroke-width="12" stroke-linecap="round" stroke-linejoin="round" opacity=".9"/><circle cx="145" cy="195" r="17" fill="#fff" opacity=".9"/><circle cx="215" cy="177" r="17" fill="#fff" opacity=".9"/><text x="180" y="290" text-anchor="middle" font-family="system-ui,sans-serif" font-size="24" font-weight="700" fill="#fff">${title}</text><text x="180" y="322" text-anchor="middle" font-family="system-ui,sans-serif" font-size="18" fill="rgba(255,255,255,.75)">${sub}</text></svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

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
        let url;
        if (Media.isAudio(item.name)) {
          const m = await Music.ensureTrackMeta(item);
          url = m.cover || audioTile(m, item);
        } else if (Media.isVideo(item.name)) {
          url = await Media.videoThumb(item);
          const badge = img.parentElement?.querySelector('.tile-vid-badge');
          if (badge && item.duration) badge.textContent = `▶ ${Media.fmtDuration(item.duration)}`;
        } else if (P.thumbURL && (url = await Media.nativeThumb(item))) {
          // Android: miniatura do sistema, sem trazer a foto inteira para a página.
        } else {
          const bytes = await P.fs.read(item.path);
          const blob = new Blob([bytes], { type: item.name.toLowerCase().endsWith('.svg') ? 'image/svg+xml' : '' });
          try {
            // Cru de câmera: a miniatura vem da prévia embutida (rápida).
            const bmp = isRaw(item.name) ? await rawThumbCanvas(bytes) : await createImageBitmap(blob, { imageOrientation: 'from-image' });
            const k = Math.min(1, 360 / Math.max(bmp.width, bmp.height));
            const c = makeCanvas(bmp.width * k, bmp.height * k);
            const x = ctx2d(c); x.imageSmoothingQuality = 'medium'; x.drawImage(bmp, 0, 0, c.width, c.height);
            bmp.close?.();
            item.w = bmp.width; item.h = bmp.height;
            url = URL.createObjectURL(await new Promise((r) => c.toBlob(r, 'image/webp', 0.82)));
          } catch { url = URL.createObjectURL(blob); }
        }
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
  queueMicrotask(() => window.dispatchEvent(new CustomEvent('gcp-selection')));
  const g = $('#gallery');
  app.images = currentList();
  const list = app.images;
  const title = sourceTitle();
  const view = app.settings.galleryView || 'grid';
  const cat = app.source.startsWith('cat:') ? Lib.catalogById(app.source.slice(4)) : null;
  const isSpecial = app.source === 'view:map' || app.source === 'view:people' || app.source === 'view:music' || app.source === 'media:audio' || app.source === 'view:yt' || app.source === 'view:storage';

  // Barra temporal estilo Fotos do macOS: Anos | Meses | Dias | Todas
  const timeSeg = !isSpecial ? segmented([
    { value: 'years', label: t('col_years') },
    { value: 'months', label: t('col_months') },
    { value: 'days', label: t('col_days') },
    { value: 'all', label: t('col_all_media') },
  ], app.timeLevel || 'all', (v) => { app.timeLevel = v; app.timeKey = null; renderGallery(); }, 'time-seg') : null;

  const totalSize = list.reduce((s, x) => s + (Number(x.size) || 0), 0);
  const backCrumb = app.timeKey ? btn(`${t('sc_nav_back')} · ${app.timeKey}`, 'chevronLeft', () => { app.timeKey = null; renderGallery(); }, 'ghost xs')
    : app.source.startsWith('person:') ? btn(t('col_people'), 'chevronLeft', () => selectSource('view:people'), 'ghost xs')
    : app.source.startsWith('cluster:') ? btn(t('col_map'), 'chevronLeft', () => selectSource('view:map'), 'ghost xs')
    : null;

  const head = h('div', { class: 'gal-head' },
    h('div', {},
      h('h2', {}, backCrumb, cat ? h('span', { class: 'cat-badge lg', style: { '--cat': cat.color } }, iconEl(Lib.catalogIcon(cat), 18)) : null, title),
      !isSpecial ? h('small', { class: 'muted' }, tn('n_images', list.length), totalSize ? ` · ${fmtBytes(totalSize)}` : '', app.virtualMissing?.length && isVirtual(app.source) ? ` · ${tn('lib_missing', app.virtualMissing.length)}` : '') : null),
    timeSeg,
    !isSpecial ? h('div', { class: 'row gap wrap' },
      segmented([{ value: 'grid', icon: 'grid', title: t('view_grid') }, { value: 'justified', icon: 'justified', title: t('view_justified') }, { value: 'list', icon: 'list', title: t('view_list') }, { value: 'compare', icon: 'splitView', title: t('view_compare') }], view, (v) => { app.settings.galleryView = v; saveSettings(); renderGallery(); }, 'icon-seg'),
      segmented([{ value: 'date', label: t('sort_date') }, { value: 'name', label: t('sort_name') }, { value: 'size', label: t('sort_size') }, { value: 'rating', label: '★', title: t('sort_rating') }], app.settings.sort, (v) => { app.settings.sort = v; saveSettings(); renderGallery(); }),
      h('input', { type: 'range', class: 'thumb-size', min: 110, max: 320, value: app.settings.thumbSize, title: t('thumb_size'), oninput: (e) => { app.settings.thumbSize = +e.target.value; g.style.setProperty('--thumb', `${e.target.value}px`); saveSettings(); } }),
      cat ? btn(t('lib_import_short'), 'plus', (e) => { const r = e.currentTarget.getBoundingClientRect(); contextMenu(r.left, r.bottom + 4, [
        { label: t('lib_import_photos'), icon: 'image', action: () => importToCatalog(cat, false) },
        { label: t('lib_import_folder'), icon: 'folderPlus', action: () => importToCatalog(cat, true) },
        '-',
        { label: t('lib_edit_catalog'), icon: 'pen', action: () => editCatalog(cat) },
        { label: t('lib_manage'), icon: 'settings', action: () => manageCatalogs() }]); }, 'ghost cat-import') : null,
      list.length ? btn(t('slideshow'), 'slideshow', () => openSlideshow({ items: app.images.filter((x) => !Media.isVideo(x.name)), start: 0, onExit: (i) => openIndex(i, 'viewer') }), 'ghost') : null,
      list.length ? btn(t('print_short'), 'printer', () => printGallery(), 'ghost') : null,
      list.length ? btn(t('print_contact'), 'grid', () => openContactSheet(), 'ghost') : null,
      list.length ? btn(t('collage'), 'layout', () => newCollage(selItems().length ? selItems() : []), 'ghost') : null) : null,
    !isSpecial ? filterBar() : null,
    !isSpecial ? selectionBar() : null);
  g.style.setProperty('--thumb', `${app.settings.thumbSize}px`);
  g.dataset.view = view;
  updateEmpty();

  // Visualizações especiais: Mapa, Pessoas e Armazenamento & Limpeza.
  if (app.source === 'view:map') {
    const allItems = allLibraryItems();
    g.replaceChildren(head, Col.renderMapView(allItems, {
      thumbImg,
      onPickCluster: (cl) => { app.mapCluster = cl; app.source = `cluster:${cl.key}`; app.timeLevel = 'all'; renderSidebar(); renderGallery(); },
      onRescan: async () => { await Col.scanGps(allItems); renderGallery(); },
    }));
    return;
  }
  if (app.source === 'view:people') {
    const allItems = allLibraryItems();
    g.replaceChildren(head, People.renderPeopleView(allItems, {
      thumbImg,
      onPickPerson: (p) => selectSource(`person:${p.id}`),
      onRefresh: () => { renderSidebar(); renderGallery(); },
    }));
    return;
  }
  if (app.source === 'view:music' || app.source === 'media:audio') {
    const allItems = allLibraryItems();
    g.replaceChildren(head, Music.renderMusicLibrary(allItems, {
      mode: app.source === 'media:audio' ? 'gallery' : 'center',
      roots: app.sources.map((s) => s.path).filter((p) => typeof p === 'string' && !p.startsWith('catalog:')),
      onImported: async () => { await refreshSources(true); renderSidebar(); renderGallery(); },
      onRefresh: () => { renderSidebar(); renderGallery(); },
      onOpenOrganizer: (items) => Conv.openFolderOrganizer(items, { onDone: () => refreshSources(true) }),
      onOpenConverter: (items) => Conv.openConverterDialog(items),
      onRemoveFromLib: (paths) => removeFromLibrary(paths),
      onTrash: (paths) => trashPaths(paths),
    }));
    return;
  }
  if (app.source === 'view:yt') {
    const allItems = allLibraryItems();
    g.replaceChildren(head, YTStudio.renderYTStudio(allItems, {
      onRefresh: () => { renderSidebar(); renderGallery(); },
      onMediaAdded: async (filePath) => {
        await refreshSources(true);
        const dir = String(filePath || '').replace(/[/\\][^/\\]+$/, '');
        if (dir && !app.sources.some((s) => s.path === dir)) {
          await addFolder(dir, { select: false });
        }
        renderSidebar();
      },
      onOpenMedia: async (filePath, mode) => {
        const name = String(filePath || '').split(/[/\\]/).pop() || filePath;
        const item = { path: filePath, name, size: 0, mtime: Date.now() };
        if (mode === 'audio' || Media.isAudio(name)) {
          Music.playTrack(item, [item]);
          Music.openExpandedPlayer();
        } else {
          app.images = [item];
          await openIndex(0, 'viewer');
        }
      },
    }));
    return;
  }
  if (app.source === 'view:storage') {
    const allItems = allLibraryItems();
    g.replaceChildren(head, Sto.renderStorageView(allItems, list, {
      thumbImg,
      onOpenItem: async (it) => {
        app.source = 'all';
        app.images = currentList();
        const idx = app.images.findIndex((x) => x.path === it.path);
        if (idx >= 0) await openIndex(idx, 'viewer');
      },
      onTrashPaths: (paths) => trashPaths(paths),
      onFilterSource: (src) => selectSource(src),
      onRefresh: () => renderGallery(),
    }));
    return;
  }

  // Modo de cartões temporais (Anos / Meses / Dias estilo Fotos do macOS)
  if (!app.timeKey && app.timeLevel && app.timeLevel !== 'all' && list.length) {
    g.replaceChildren(head, Col.renderTimelineCards(list, {
      level: app.timeLevel,
      thumbImg,
      onPick: (grp) => {
        app.timeKey = grp.key;
        app.timeLevel = 'all';
        renderGallery();
      },
    }));
    return;
  }

  if (!list.length) {
    const filtered = Lib.filterActive(app.libFilter);
    g.replaceChildren(head, h('div', { class: 'gal-empty' }, filtered || isVirtual(app.source) || app.source.startsWith('media:') ? h('div', { class: 'lib-empty' },
      iconEl(filtered ? 'search' : cat ? Lib.catalogIcon(cat) : 'images', 28),
      h('p', {}, filtered ? t('lib_filter_empty') : cat ? t('lib_catalog_empty') : t('lib_smart_empty')),
      filtered ? btn(t('lib_filter_clear'), 'x', () => { app.libFilter = { ...Lib.EMPTY_FILTER }; renderGallery(); }, 'ghost sm') : null,
      !filtered && cat ? h('div', { class: 'row gap wrap center' }, btn(t('lib_import_photos'), 'image', () => importToCatalog(cat, false), 'primary sm'), btn(t('lib_import_folder'), 'folderPlus', () => importToCatalog(cat, true), 'ghost sm')) : null) : null));
    updateEmpty();
    return;
  }
  if (view === 'list') { g.replaceChildren(head, listView(list)); return; }
  if (view === 'compare') { g.replaceChildren(head, compareView()); return; }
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
    const grid = h('div', { class: view === 'justified' ? 'gal-just' : 'gal-grid' });
    for (const [i, it] of items) {
      const m = Lib.meta(it.path);
      const vid = Media.isVideo(it.name);
      const img = thumbImg(it);
      const tile = h('button', { class: `tile ${vid ? 'is-video' : ''} ${i === app.index ? 'on' : ''} ${app.gsel.has(it.path) ? 'picked' : ''} ${m.flag === 'reject' ? 'rejected' : ''}`, title: m.caption ? `${m.caption}\n${it.name}` : it.name, dataset: { path: it.path, i },
        draggable: 'true',
        ondragstart: (e) => tileDragStart(e, it.path),
        onmouseenter: () => { app.hoverPath = it.path; },
        onmouseleave: () => { if (app.hoverPath === it.path) app.hoverPath = null; },
        ondblclick: (e) => { if (!(e.ctrlKey || e.shiftKey) && !app.gsel.size) openIndex(i, 'edit'); },
        onclick: (e) => tileClick(e, i),
        oncontextmenu: (e) => { e.preventDefault(); tileMenu(e, i); } },
        img,
        vid ? h('span', { class: 'tile-vid-badge' }, it.duration ? `▶ ${Media.fmtDuration(it.duration)}` : '▶') : null,
        h('span', { class: `tile-name ${m.caption ? 'cap' : ''}` }, m.caption || it.name), tileMarks(it.path),
        h('span', { class: 'tile-check', title: t('select'), onclick: (e) => { e.stopPropagation(); toggleSel(i, e.shiftKey); } }, iconEl('check', 13)));
      // Mosaico justificado: cada miniatura ocupa a largura da sua proporção.
      if (view === 'justified') {
        const ar = it.w && it.h ? it.w / it.h : 1.5;
        setAspect(tile, ar);
        img.addEventListener('load', () => { if (img.naturalWidth) setAspect(tile, img.naturalWidth / img.naturalHeight); });
      }
      grid.append(tile);
    }
    frag.append(grid);
  }
  g.replaceChildren(head, frag);
}

function setAspect(tile, ar) {
  ar = Math.max(0.4, Math.min(3, ar));
  tile.style.flexGrow = ar;
  tile.style.flexBasis = `calc(var(--thumb) * ${ar.toFixed(3)})`;
  tile.style.aspectRatio = ar.toFixed(3);
}
// Arrastar miniaturas: para um catálogo da barra lateral (adiciona) ou para
// fora da janela (outros programas recebem os arquivos).
function tileDragStart(e, path) {
  const paths = app.gsel.has(path) ? [...app.gsel] : [path];
  e.dataTransfer.setData('application/x-fluid-paths', JSON.stringify(paths));
  e.dataTransfer.setData('text/uri-list', paths.map((p) => `file://${encodeURI(p)}`).join('\r\n'));
  e.dataTransfer.effectAllowed = 'copy';
}

// Barra de filtro: estrelas mínimas, bandeira, cor e busca por nome ou legenda.
app.libFilter = { ...Lib.EMPTY_FILTER };
// Filtro rápido por tipo de mídia (Biblioteca com tudo misturado).
function kindMatches(x, kind) {
  const k = Media.mediaKind(x);
  if (kind === 'photo') return k === 'photo' || k === 'raw' || k === 'gif';
  return k === kind;
}
function kindFilter(f, set) {
  if (app.source.startsWith('media:') || app.source === 'view:music') return null;
  const all = (isVirtual(app.source) ? app.virtualItems || [] : app.sources.flatMap((s) => s.items));
  const opts = [['photo', 'image'], ['video', 'video'], ['audio', 'music'], ['screenshot', 'scan']]
    .filter(([k]) => k === f.kind || all.some((x) => kindMatches(x, k)));
  if (opts.length < 2 && !f.kind) return null;
  return segmented([{ value: '', label: t('lib_all') }, ...opts.map(([k, ic]) => ({ value: k, icon: ic, title: t(`media_type_${k}`) }))], f.kind || '', (v) => set({ kind: v }), 'sm lib-kinds');
}
function filterBar() {
  const f = app.libFilter;
  const set = (patch) => { app.libFilter = { ...f, ...patch }; renderGallery(); };
  const search = h('input', { class: 'text lib-search', type: 'search', placeholder: t('lib_search_ph'), value: f.text,
    oninput: (e) => { clearTimeout(filterBar.timer); const v = e.target.value; filterBar.timer = setTimeout(() => { app.libFilter = { ...app.libFilter, text: v }; const pos = e.target.selectionStart; renderGallery(); const n = $('#gallery .lib-search'); n?.focus(); n?.setSelectionRange(pos, pos); }, 220); } });
  return h('div', { class: `lib-filter ${Lib.filterActive(f) ? 'active' : ''}` },
    iconEl('search', 14),
    search,
    h('div', { class: 'lib-stars', title: t('lib_filter_stars') }, [1, 2, 3, 4, 5].map((n) => h('button', { class: `star ${f.rating >= n ? 'on' : ''}`, onclick: () => set({ rating: f.rating === n ? 0 : n }), title: `${n}+` }, '★'))),
    segmented([{ value: '', label: t('lib_all') }, { value: 'pick', icon: 'flag', title: t('lib_flag_pick') }, { value: 'unflagged', label: '—', title: t('lib_unflagged') }, { value: 'reject', icon: 'xCircle', title: t('lib_flag_reject') }], f.flag, (v) => set({ flag: v }), 'sm'),
    h('div', { class: 'lib-labels' }, Lib.LABELS.map((l) => h('button', { class: `lab ${f.label === l.id ? 'on' : ''}`, style: { background: l.hex }, title: t(`lib_label_${l.id}`), onclick: () => set({ label: f.label === l.id ? '' : l.id }) }))),
    kindFilter(f, set),
    Lib.filterActive(f) ? btn(t('lib_filter_clear'), 'x', () => { app.libFilter = { ...Lib.EMPTY_FILTER }; renderGallery(); }, 'ghost xs') : null);
}

// Lista com detalhes: miniatura, nome e legenda, data, tamanho, medidas,
// estrelas, bandeira, cor e catálogos. A legenda é editável ali mesmo.
const fmtDate = (ms) => new Intl.DateTimeFormat(document.documentElement.lang, { dateStyle: 'short', timeStyle: 'short' }).format(new Date(ms));
function listView(list) {
  return h('div', { class: 'lib-list' },
    h('div', { class: 'lrow lhead' }, h('span', {}), h('span', {}, t('lib_col_name')), h('span', {}, t('lib_col_date')), h('span', {}, t('lib_col_size')), h('span', {}, t('lib_rating')), h('span', {}, t('lib_flag')), h('span', {}, t('lib_catalogs'))),
    ...list.map((_, i) => listRow(i)));
}
function listRow(i) {
  const it = app.images[i];
  const m = Lib.meta(it.path);
  const cap = h('input', { class: 'lcap', value: m.caption || '', placeholder: t('lib_caption_ph'), maxlength: 140,
    onclick: (e) => e.stopPropagation(), ondblclick: (e) => e.stopPropagation(),
    onchange: (e) => applyMark([it.path], { caption: e.target.value.trim() || null }) });
  return h('div', { class: `lrow ${app.gsel.has(it.path) ? 'picked' : ''} ${i === app.index ? 'on' : ''} ${m.flag === 'reject' ? 'rejected' : ''}`, dataset: { path: it.path, i },
    draggable: 'true', ondragstart: (e) => tileDragStart(e, it.path),
    onmouseenter: () => { app.hoverPath = it.path; },
    onclick: (e) => { if (e.target.closest('button, input')) return; tileClick(e, i); },
    ondblclick: () => openIndex(i, 'edit'),
    oncontextmenu: (e) => { e.preventDefault(); tileMenu(e, i); } },
    h('span', { class: 'lthumb' }, thumbImg(it)),
    h('span', { class: 'lname' }, h('b', { class: 'ellipsis' }, it.name), cap),
    h('span', { class: 'muted small' }, fmtDate(it.mtime)),
    h('span', { class: 'muted small' }, `${fmtBytes(it.size)}${it.w ? ` · ${it.w}×${it.h}` : ''}`),
    h('span', { class: 'lib-stars' }, [1, 2, 3, 4, 5].map((n) => h('button', { class: `star ${(m.rating || 0) >= n ? 'on' : ''}`, onclick: () => setRating([it.path], m.rating === n ? 0 : n) }, '★'))),
    h('span', { class: 'lflags' },
      h('button', { class: `lflag ${m.flag === 'pick' ? 'pick' : ''}`, title: t('lib_flag_pick'), onclick: () => setFlag([it.path], m.flag === 'pick' ? null : 'pick') }, iconEl('flag', 14)),
      h('button', { class: `lflag ${m.flag === 'reject' ? 'reject' : ''}`, title: t('lib_flag_reject'), onclick: () => setFlag([it.path], m.flag === 'reject' ? null : 'reject') }, iconEl('xCircle', 14)),
      h('button', { class: 'lflag', title: t('lib_label'), onclick: (e) => contextMenu(e.clientX, e.clientY, marksMenu([it.path])[2].sub) }, h('i', { class: 'tm-label', style: { background: Lib.LABELS.find((l) => l.id === m.label)?.hex || 'transparent' } }))),
    h('span', { class: 'lcats' }, Lib.catalogsOf(it.path).map((c) => h('i', { class: 'cat-chip', style: { '--c': c.color } }, c.name))));
}

// Comparar: 2 a 4 fotos marcadas lado a lado, grandes, para escolher a melhor.
function compareView() {
  const sel = selItems().slice(0, 4);
  if (sel.length < 2) return h('div', { class: 'lib-empty' }, iconEl('splitView', 28), h('p', {}, t('lib_compare_hint')));
  return h('div', { class: `lib-compare n${sel.length}` }, sel.map((it) => {
    const i = app.images.indexOf(it);
    const m = Lib.meta(it.path);
    const img = h('img', { alt: it.name, draggable: 'false' });
    P.fs.read(it.path).then((b) => { img.src = URL.createObjectURL(new Blob([b])); });
    return h('div', { class: `cmp-card ${m.flag === 'pick' ? 'picked-best' : ''}`, dataset: { path: it.path } },
      h('div', { class: 'cmp-img', ondblclick: () => openIndex(i, 'viewer'), oncontextmenu: (e) => { e.preventDefault(); tileMenu(e, i); } }, img),
      h('div', { class: 'cmp-bar' },
        h('b', { class: 'ellipsis' }, m.caption || it.name),
        h('span', { class: 'lib-stars' }, [1, 2, 3, 4, 5].map((n) => h('button', { class: `star ${(m.rating || 0) >= n ? 'on' : ''}`, onclick: () => { setRating([it.path], m.rating === n ? 0 : n); renderGallery(); } }, '★'))),
        btn(m.flag === 'pick' ? t('lib_flag_pick') : t('lib_choose'), 'flag', () => { setFlag([it.path], m.flag === 'pick' ? null : 'pick'); renderGallery(); }, m.flag === 'pick' ? 'primary sm' : 'ghost sm'),
        iconBtn('x', t('lib_compare_drop'), () => { app.gsel.delete(it.path); renderGallery(); }, 'sm')));
  }));
}

// ---------------------------------------------------------------- seleção na galeria
// Clique abre; Ctrl+clique (ou o círculo da miniatura) marca; Shift+clique marca um
// intervalo. Com algo marcado, o clique simples também marca.
app.gsel = new Set();
let selAnchor = -1;
const selItems = () => app.images.filter((x) => app.gsel.has(x.path));
function tileClick(e, i) {
  if (e.shiftKey) return toggleSel(i, true);
  if (e.ctrlKey || e.metaKey || app.gsel.size) return toggleSel(i, false);
  openIndex(i, 'viewer');
}
function toggleSel(i, range) {
  const it = app.images[i];
  if (!it) return;
  if (range && selAnchor >= 0) {
    const [a, b] = [Math.min(selAnchor, i), Math.max(selAnchor, i)];
    for (let k = a; k <= b; k++) app.gsel.add(app.images[k].path);
  } else if (app.gsel.has(it.path)) app.gsel.delete(it.path);
  else app.gsel.add(it.path);
  selAnchor = i;
  syncSelection();
}
function setSelection(paths) { app.gsel = new Set(paths); syncSelection(); }
function syncSelection() {
  for (const el of $$('#gallery .tile')) el.classList.toggle('picked', app.gsel.has(el.dataset.path));
  $('#gallery').classList.toggle('selecting', app.gsel.size > 0);
  $('#gallery .sel-bar')?.replaceWith(selectionBar());
}
function selectionBar() {
  const n = app.gsel.size;
  if (!n) return h('div', { class: 'sel-bar', hidden: true });
  const auds = selItems().filter((x) => Media.isAudio(x.name));
  const onlyAudio = auds.length === n;
  return h('div', { class: 'sel-bar' },
    h('b', {}, tn('n_selected', n)),
    btn(t('select_all'), 'checkCircle', () => setSelection(app.images.map((x) => x.path)), 'ghost sm'),
    btn(t('clear_selection'), 'x', () => setSelection([]), 'ghost sm'),
    h('span', { class: 'grow' }),
    btn(t('lib_catalogs'), 'bookmark', (e) => { const r = e.currentTarget.getBoundingClientRect(); contextMenu(r.left, r.bottom + 4, marksMenu([...app.gsel]).find((x) => x.icon === 'bookmark').sub); }, 'ghost sm'),
    btn(t('lib_marks'), 'star', (e) => { const r = e.currentTarget.getBoundingClientRect(); contextMenu(r.left, r.bottom + 4, marksMenu([...app.gsel])); }, 'ghost sm'),
    app.gsel.size >= 2 && app.gsel.size <= 4 ? btn(t('view_compare'), 'splitView', () => { app.settings.galleryView = 'compare'; saveSettings(); renderGallery(); }, 'ghost sm') : null,
    btn(t('wa_send'), 'whatsapp', () => shareSelection(), 'ghost sm wa-sm'),
    auds.length ? btn(t('play'), 'play', () => Music.playTrack(auds[0], auds), 'primary sm') : null,
    auds.length ? btn(t('mus_add_queue'), 'list', () => Music.addToQueue(auds), 'ghost sm') : null,
    auds.length ? btn(t('mus_add_playlist'), 'plus', (e) => { const r = e.currentTarget.getBoundingClientRect(); contextMenu(r.left, r.bottom + 4, Music.playlistMenu(auds.map((x) => x.path))); }, 'ghost sm') : null,
    auds.length === 1 ? btn(t('as_tab_transcribe'), 'type', () => openStudio({ file: auds[0].path, tab: 'transcribe' }), 'ghost sm') : null,
    auds.length ? btn(t('as_tab_convert'), 'zap', () => openStudio({ files: auds, tab: 'convert' }), 'ghost sm') : null,
    onlyAudio ? null : btn(t('print_short'), 'printer', () => printGallery(), 'ghost sm'),
    onlyAudio ? null : btn(t('print_contact'), 'grid', () => openContactSheet(), 'ghost sm'),
    onlyAudio ? null : btn(t('collage'), 'layout', () => newCollage(selItems()), auds.length ? 'ghost sm' : 'primary sm'),
    onlyAudio ? null : btn(t('mv_create'), 'film', () => openMovie(selItems()), 'ghost sm'),
    onlyAudio || app.gsel.size < 2 ? null : btn(t('mv_magic'), 'sparkles', () => openMovie(selItems(), { magic: true }), 'ghost sm'),
    app.gsel.size >= 2 ? btn(t('slideshow'), 'slideshow', () => { const items = selItems(); openSlideshow({ items, start: 0, onExit: (i) => { const k = app.images.indexOf(items[i]); if (k >= 0) openIndex(k, 'viewer'); } }); }, 'ghost sm') : null,
    btn(t('move_to_trash'), 'trash', () => trashPaths([...app.gsel]), 'ghost sm danger sel-trash'));
}

// ---------- QR Code ----------
// Com imagem aberta no editor, o QR entra como figurinha; sempre dá para abrir
// como imagem nova (para editar, imprimir, exportar).
async function openQR() {
  const { openQRGenerator } = await import('./qr-ui.js');
  openQRGenerator({
    onInsert: app.doc && app.mode === 'edit' ? (canvas) => { const o = addSticker(canvas.toDataURL('image/png'), canvas.width / canvas.height, null, 'QR Code'); if (o) toast(t('qr_inserted'), 'ok'); } : null,
    onOpen: async (canvas, name) => { if (!(await confirmLeave())) return; openDoc(new Doc(canvas, { name: `${name}.png`, path: null }), 'edit'); },
  });
}
app.hooks.openQR = () => openQR();

// ---------- WhatsApp ----------
async function shareSelection(paths) {
  const list = paths || selItems().map((x) => x.path);
  if (!list.length) return;
  const first = app.images.find((x) => x.path === list[0]);
  let preview = null;
  try { preview = await decodeBytes(await P.fs.read(list[0]), first?.name || ''); } catch { /* sem miniatura */ }
  WApp.shareFiles(list, preview);
}
function shareCurrent() {
  const d = app.doc;
  if (!d) return;
  closeTextEditor();
  WApp.shareImage(d.render(), d.meta.name);
}
function stickerFromCurrent() {
  const d = app.doc;
  if (!d) return;
  closeTextEditor();
  // Camadas animadas: a figurinha animada pode usar a própria animação delas.
  WApp.stickerDialog(d.render(), d.meta.name, isAnimated(d) ? sceneOf(d, 1024) : null);
}
function whatsappMenu(anchor) {
  const r = anchor.getBoundingClientRect();
  contextMenu(r.left, r.bottom + 6, [
    { head: t('wa_share') },
    { label: t('wa_send_photo'), icon: 'image', action: () => shareCurrent() },
    { label: t('wa_make_sticker'), icon: 'sticker', action: () => stickerFromCurrent() },
    { label: t('wa_make_animated'), icon: 'play', action: () => { app.settings.waSticker = { ...(app.settings.waSticker || {}), kind: 'animated' }; stickerFromCurrent(); } },
    '-',
    { label: t('wa_pack'), icon: 'layers', action: () => WApp.packDialog() },
  ]);
}

function printCurrent() {
  const d = app.doc;
  if (!d) return printGallery();
  closeTextEditor();
  openPrint({ current: { render: () => d.render(), name: d.meta.name, path: d.meta.path }, selected: selItems(), all: app.images, source: 'current' });
}
function printGallery(preset = {}) {
  const sel = selItems();
  if (!sel.length && !app.images.length) return;
  openPrint({ selected: sel, all: app.images, source: sel.length ? 'selected' : 'all', preset });
}

// Estúdio de Áudio (gravar, editar, converter, transcrever). Salvar recarrega a pasta.
function openStudio(opts = {}) {
  haltPlayback();
  import('./audio-studio.js').then((A) => A.openAudioStudio({
    ...opts,
    onSaved: (dest) => {
      window.dispatchEvent(new CustomEvent('gcp-add-folder', { detail: { path: String(dest).replace(/[\\/][^\\/]*$/, ''), refresh: true } }));
      opts.onSaved?.(dest);
    },
  }));
}

// Editor de Filmes: fotos, vídeos e músicas viram um filme (seleção ou pasta atual).
function openMovie(items = selItems(), opts = {}) {
  haltPlayback();
  return import('./movie.js').then((Mv) => Mv.openMovieEditor({
    items,
    magic: opts.magic,
    side: opts.side,
    hooks: {
      currentList: () => app.images,
      allMedia: () => app.sources.flatMap((src) => src.items),
      openStudio: (o) => openStudio(o),
      onSaved: (dest) => window.dispatchEvent(new CustomEvent('gcp-add-folder', { detail: { path: String(dest).replace(/[\\/][^\\/]*$/, ''), refresh: true } })),
    },
  }));
}
app.hooks.openMovie = (items, opts) => openMovie(items || selItems(), opts);

function tileMenu(e, i) {
  const it = app.images[i];
  contextMenu(e.clientX, e.clientY, [
    { label: t('view'), icon: 'eye', action: () => openIndex(i, 'viewer') },
    { label: t('edit'), icon: 'sliders', action: () => openIndex(i, 'edit') },
    { label: app.gsel.has(it.path) ? t('unselect') : t('select'), icon: 'checkCircle', action: () => toggleSel(i, false) },
    '-',
    { head: app.gsel.size > 1 && app.gsel.has(it.path) ? `${t('lib_marks')} · ${tn('n_images', app.gsel.size)}` : t('lib_marks') },
    ...marksMenu(markTargets(it.path)),
    '-',
    { label: t('print_short'), icon: 'printer', action: () => openPrint({ current: { name: it.name, path: it.path }, selected: selItems(), all: app.images, source: 'current' }) },
    { label: t('copy_image'), icon: 'copy', action: async () => { const c = await decodeBytes(await P.fs.read(it.path), it.name); await P.clip.writeImage(await canvasBytes(c)); toast(t('copied'), 'ok'); } },
    { label: t('conv_title'), icon: 'zap', action: () => Conv.openConverterDialog(app.gsel.size > 1 && app.gsel.has(it.path) ? selItems() : [it]) },
    ...(Media.isAudio(it.name) ? [
      { label: t('audio_studio_edit'), icon: 'waveform', action: () => openStudio({ file: it.path }) },
      { label: t('as_tab_transcribe'), icon: 'type', action: () => openStudio({ file: it.path, tab: 'transcribe' }) },
      { label: t('as_tab_convert'), icon: 'zap', action: () => openStudio({ files: app.gsel.size > 1 && app.gsel.has(it.path) ? selItems().filter((x) => Media.isAudio(x.name)) : [it], tab: 'convert' }) },
    ] : []),
    { label: app.gsel.size > 1 && app.gsel.has(it.path) ? t('mv_create_sel') : t('mv_create'), icon: 'film', action: () => openMovie(app.gsel.size > 1 && app.gsel.has(it.path) ? selItems() : [it]) },
    { label: t('show_in_folder'), icon: 'folder', action: () => P.fs.reveal(it.path) },
    '-',
    { head: t('wa_share') },
    { label: app.gsel.size > 1 && app.gsel.has(it.path) ? `${t('wa_send')} (${app.gsel.size})` : t('wa_send'), icon: 'whatsapp', action: () => (app.gsel.size > 1 && app.gsel.has(it.path) ? shareSelection() : shareSelection([it.path])) },
    { label: t('wa_make_sticker'), icon: 'sticker', action: async () => { const c = await decodeBytes(await P.fs.read(it.path), it.name); WApp.stickerDialog(c, it.name); } },
    '-',
    { label: app.gsel.size > 1 && app.gsel.has(it.path) ? `${t('lib_remove_only')} (${app.gsel.size})` : t('lib_remove_only'), icon: 'x', action: () => removeFromLibrary(app.gsel.size > 1 && app.gsel.has(it.path) ? [...app.gsel] : [it.path]) },
    { label: app.gsel.size > 1 && app.gsel.has(it.path) ? `${t('move_to_trash')} (${app.gsel.size})` : t('move_to_trash'), icon: 'trash', danger: true, action: () => (app.gsel.size > 1 && app.gsel.has(it.path) ? trashPaths([...app.gsel]) : trashItem(i)) },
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

// Documentos com alterações: a foto aberta e as páginas da colagem/revista.
function dirtyDocs() {
  const all = [app.doc, ...(app.project?.pages || [])].filter(Boolean);
  return all.filter((d, i) => all.indexOf(d) === i && d.dirty);
}
async function confirmLeaveAll() {
  const p = app.project;
  if (p && p.pages.some((d) => d.dirty)) {
    const v = await choiceDialog(t('unsaved_project_title'), t('unsaved_project_text', p.pages.length), [
      { label: t('cancel'), value: null, cls: 'ghost' },
      { label: t('discard'), value: 'discard', cls: 'ghost danger' },
      { label: t('export_project'), value: 'save', cls: 'primary' },
    ]);
    if (v === 'save') return !!(await exportProject());
    return v === 'discard';
  }
  return confirmLeave();
}

function openVideoItem(it, i, mode = 'viewer') {
  // "Editar" num vídeo abre o Editor de Filmes (linha do tempo com cortes,
  // trechos e transições). O editor rápido continua a um toque de distância.
  if (mode === 'edit' && !app.quickVideoEdit && app.settings.videoEditor !== 'quick') {
    openVideoItem(it, i, 'viewer');
    openMovie([it], { side: 'tl' }).then(() => toast(t('mv_opened_timeline'), 'info', 6000, [{
      label: t('mv_quick_editor'),
      onClick: async () => { (await import('./movie.js')).closeMovie(); app.quickVideoEdit = true; try { openVideoItem(it, i, 'edit'); } finally { app.quickVideoEdit = false; } },
    }]));
    return;
  }
  app.doc = null;
  app.index = i;
  app.mode = mode === 'gallery' ? 'viewer' : mode;
  document.body.dataset.mode = app.mode;
  $('#stage').hidden = true;
  Media.openVideoView(it, app.mode, {
    onSwitchMode: (m) => setMode(m),
    onMeta: () => { renderTopbar(); renderStatus(); },
    onCaptureFrame: (canvas, srcItem) => {
      Media.closeVideoView();
      $('#stage').hidden = false;
      const stem = srcItem.name.replace(/\.[^.]+$/, '');
      const doc = new Doc(canvas, { name: `${stem}-frame.png`, path: srcItem.path.replace(/[^/\\]+$/, `${stem}-frame.png`), size: 0, mtime: Date.now() });
      doc.dirty = true;
      openDoc(doc, 'edit');
      toast(t('vid_frame_captured'), 'ok');
    },
  });
  updateEmpty();
  syncSidebar();
  $('#panel').hidden = true;
  $('#filmstrip').hidden = app.mode !== 'viewer' || !app.settings.filmstrip || app.images.length < 2;
  const showNav = app.mode === 'viewer' && app.images.length > 1;
  $('#nav-prev').hidden = !showNav;
  $('#nav-next').hidden = !showNav;
  if (app.mode === 'viewer') renderFilmstrip();
  renderTopbar();
  renderStatus();
  renderFloatbar();
  renderAnimBar();
}

async function openIndex(i, mode = app.mode === 'gallery' ? 'viewer' : app.mode) {
  const it = app.images[i];
  if (!it) return;
  if (Media.isAudio(it.name)) {
    if (mode === 'edit') { haltPlayback(); Music.openTrackEditor(it); return; }
    const queue = app.images.filter((x) => Media.isAudio(x.name));
    await Music.playTrack(it, queue.length ? queue : [it]);
    return;
  }
  if (Media.isVideo(it.name)) {
    if (app.doc && !(await (app.project ? confirmLeaveAll() : confirmLeave()))) return;
    if (app.project) { app.project = null; app.panel = app.panel === 'collage' ? 'adjust' : app.panel; }
    openVideoItem(it, i, mode);
    return;
  }
  if (Media.isVideoActive()) {
    Media.closeVideoView();
    $('#stage').hidden = false;
  }
  if (app.doc && app.doc.meta.path === it.path) { app.index = i; setMode(mode); return; }
  if (!(await (app.project ? confirmLeaveAll() : confirmLeave()))) return;
  if (app.project) { app.project = null; app.panel = app.panel === 'collage' ? 'adjust' : app.panel; }
  const b = app.mode === 'gallery' ? null : null;
  try {
    const bytes = await P.fs.read(it.path);
    const raw = isRaw(it.name);
    const rb = raw ? busy(t('raw_developing')) : null;
    let canvas;
    // GIF, WebP animado ou APNG: todos os quadros, para tocar e editar.
    const kind = raw ? null : animatedKind(bytes);
    let anim = null;
    if (kind) { try { anim = await decodeAnimated(bytes, kind); } catch (err) { console.warn('anim', err); } }
    try { canvas = anim ? anim.frames[0] : await decodeBytes(bytes, it.name).catch((e) => nativeDecode(it, e)); } finally { rb?.done(); }
    const doc = new Doc(canvas, { name: it.name, path: it.path, size: it.size || bytes.length, mtime: it.mtime, raw: raw || undefined });
    if (anim) doc.anim = { frames: anim.frames, delays: anim.delays, ref: canvas };
    if (app.animPlaying) animPreview(false);
    openDoc(doc, mode);
    if (anim) animPreview(true);
    renderAnimBar();
    if (canvas.rawInfo?.preview) toast(t('raw_preview_only'), 'info', 7000);
    app.doc.meta.exif = canvas.rawInfo?.exif || readExif(bytes);
    app.index = i;
    renderFilmstrip();
    renderStatus();
  } catch (err) {
    showError(err, `${t('cannot_open')} ${it.name}`);
  }
  void b;
}

// Formato que a página não abre (HEIC, alguns DNG/AVIF): no Android o sistema decodifica.
async function nativeDecode(it, err) {
  if (!P.thumbURL) throw err;
  const r = await fetch(P.thumbURL(it.path, 1600)).catch(() => null);
  if (!r?.ok) throw err;
  const bmp = await createImageBitmap(await r.blob());
  const c = makeCanvas(bmp.width, bmp.height);
  ctx2d(c).drawImage(bmp, 0, 0);
  bmp.close?.();
  return c;
}

async function newCollage(items = [], preset) {
  if (!(await confirmLeaveAll())) return;
  app.project = null;
  return startCollage(items, { openDoc, preset });
}
// Atalho dos painéis (HQ): usa as fotos marcadas na galeria ou a foto aberta.
app.hooks.newCollage = (preset) => newCollage(selItems(), preset);

function openDoc(doc, mode = 'viewer') {
  app.doc = doc;
  app.selected = null;
  app.activeLayer = null;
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

// Apresentação: tela própria com controles (slideshow.js). Começa na foto
// aberta (ou na primeira) e, ao sair, deixa aberta a última foto mostrada.
function toggleSlideshow(force) {
  if (slideshowOpen()) { if (force !== true) closeSlideshow(); return; }
  if (force === false || !app.images.length) return;
  const start = app.mode === 'gallery' && !app.doc ? 0 : Math.max(0, app.index);
  openSlideshow({ items: app.images, start, onExit: (i) => { if (i !== app.index || app.mode === 'gallery') openIndex(i, 'viewer'); } });
}

async function trashItem(i) {
  const it = app.images[i];
  if (it) await trashPaths([it.path]);
}

// Lixeira de uma ou várias fotos (seleção da galeria): uma confirmação só.
// No Android, as fotos da galeria pedem uma única confirmação do sistema.
async function trashPaths(paths) {
  paths = [...new Set(paths)].filter(Boolean);
  if (!paths.length) return;
  const first = app.images.find((x) => x.path === paths[0]);
  const q = paths.length === 1 ? t('trash_q', first?.name || baseName(paths[0])) : t('trash_many_q', paths.length);
  if (!(await confirmDialog(t('move_to_trash'), q, paths.length === 1 ? t('move_to_trash') : tn('trash_n', paths.length), true))) return;
  const idx = app.images.findIndex((x) => x.path === paths[0]);
  const b = paths.length > 1 ? busy(t('trashing')) : null;
  const gone = [];
  try {
    if (P.fs.trashMany && paths.length > 1) {
      if ((await P.fs.trashMany(paths)) === false) return;
      gone.push(...paths);
    } else {
      for (const p of paths) {
        try { if ((await P.fs.trash(p)) !== false) gone.push(p); } catch (err) { if (paths.length === 1) throw err; console.warn('trash', p, err); }
      }
    }
  } catch (err) { showError(err); return; } finally { b?.done(); }
  if (!gone.length) return;
  const set = new Set(gone);
  for (const s of app.sources) s.items = s.items.filter((x) => !set.has(x.path));
  for (const p of gone) Lib.movePath(p, null);
  if (app.virtualItems) app.virtualItems = app.virtualItems.filter((x) => !set.has(x.path));
  for (const p of gone) app.gsel.delete(p);
  app.images = currentList();
  if (app.doc && set.has(app.doc.meta.path)) {
    if (app.animPlaying) animPreview(false);
    app.doc = null;
    if (app.images.length && app.mode !== 'gallery') await openIndex(Math.max(0, Math.min(idx, app.images.length - 1)), app.mode);
    else setMode('gallery');
  }
  if (app.mode === 'gallery') renderGallery();
  renderSidebar();
  toast(gone.length === 1 ? t('moved_to_trash') : tn('moved_n_to_trash', gone.length), 'ok');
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
      if (P.android) {
        const { pdfFromCanvases } = await import('./pdfwrite.js');
        const where = await P.fs.write(file, await pdfFromCanvases([{ canvas: flattenOn(c, '#ffffff'), wmm, hmm }]));
        if (typeof where === 'string') file = where;
      } else {
      const html = `<!DOCTYPE html><html><head><style>@page{size:${wmm}mm ${hmm}mm;margin:0}body{margin:0}img{display:block;width:${wmm}mm;height:${hmm}mm}</style></head><body><img src="data:image/png;base64,${b64(bytes)}"></body></html>`;
      await P.print.pdf(html, file, { pageSize: { width: wmm, height: hmm } });
      }
    } else {
      // PNG e outros formatos com transparência: o fundo pode ser preenchido.
      const fmtAlpha = FORMATS.find((x) => x.id === fmtId)?.alpha;
      // GIF ou WebP de uma imagem animada (ou com camadas animadas): continua animado.
      const bytes = (fmtId === 'gif' || fmtId === 'webp') && isAnimated(app.doc) ? await animatedFileBytes(app.doc, fmtId, ex.quality / 100) : await encode(fmtAlpha && ex.transparent === false ? flattenOn(c, ex.background || '#ffffff') : c, fmtId, { quality: ex.quality / 100, background: ex.background || '#ffffff' });
      const where = await P.fs.write(file, bytes);
      // O Android pode gravar em outra pasta (Imagens/GCP-Fluid Photo) quando a escolhida não aceita.
      if (typeof where === 'string') file = where;
    }
    app.doc.markSaved();
    renderTopbar();
    toast(t('saved_to', shownPath(file)), 'ok', 4200);
    // Se salvou numa pasta da biblioteca, atualiza a lista.
    const dir = file.slice(0, file.lastIndexOf('/'));
    const src = app.sources.find((s) => !s.temp && (dir === s.path || (s.recursive && dir.startsWith(`${s.path}/`)))) || app.sources.find((s) => s.temp && s.items.some((x) => x.path.startsWith(`${dir}/`)));
    if (src) { src.items = src.temp ? (await P.fs.list(dir, false)) : await P.fs.list(src.path, src.recursive); app.images = currentList(); renderSidebar(); }
    return file;
  } catch (err) {
    if (err.message === 'avif-unsupported') toast(t('avif_unsupported'), 'error', 6000); else showError(err, t('save_failed'));
    return null;
  } finally { b.done(); }
}

// Zoom por valor: controle deslizante (escala logarítmica, ao vivo), campo
// numérico e atalhos. Fecha com Esc ou clique fora.
let zoomPop = null, zoomClick = 0;
function zoomPopover(anchor) {
  if (zoomPop) { zoomPop.close(); return; }
  const LMIN = Math.log(0.02), LMAX = Math.log(32);
  const toPos = (z) => Math.round(((Math.log(z) - LMIN) / (LMAX - LMIN)) * 1000);
  const fromPos = (v) => Math.exp(LMIN + (v / 1000) * (LMAX - LMIN));
  const range = h('input', { type: 'range', min: 0, max: 1000, step: 1, value: toPos(view.zoom), class: 'zoom-range', 'aria-label': t('zoom') });
  const num = h('input', { type: 'number', min: 2, max: 3200, step: 1, value: Math.round(view.zoom * 100), class: 'text zoom-num' });
  const apply = (z) => { zoomTo(z); };
  range.addEventListener('input', () => { const z = fromPos(+range.value); num.value = Math.round(z * 100); apply(z); });
  num.addEventListener('keydown', (e) => { if (e.key === 'Enter') { const v = Math.max(2, Math.min(3200, +num.value || 100)); apply(v / 100); range.value = toPos(v / 100); } e.stopPropagation(); });
  num.addEventListener('change', () => { const v = Math.max(2, Math.min(3200, +num.value || 100)); apply(v / 100); range.value = toPos(v / 100); });
  const chip = (label, fn) => h('button', { class: 'chip', onclick: () => { fn(); range.value = toPos(view.zoom); num.value = Math.round(view.zoom * 100); } }, label);
  const pop = h('div', { class: 'zoom-pop', role: 'dialog' },
    h('div', { class: 'row gap' }, iconEl('zoomOut', 14), range, iconEl('zoomIn', 14)),
    h('div', { class: 'row gap' }, num, h('span', { class: 'muted' }, '%'), h('span', { class: 'grow' }), chip(t('fit'), () => fit())),
    h('div', { class: 'chips' }, [10, 25, 50, 100, 200, 400, 800].map((v) => chip(`${v}%`, () => zoomTo(v / 100)))));
  document.body.append(pop);
  const r = anchor.getBoundingClientRect();
  pop.style.left = `${Math.max(8, Math.min(r.left + r.width / 2 - 150, innerWidth - 308))}px`;
  pop.style.top = `${r.bottom + 8}px`;
  const sync = () => { if (document.activeElement !== num) num.value = Math.round(view.zoom * 100); range.value = toPos(view.zoom); };
  const off = on('zoom', sync);
  const out = (e) => { if (!pop.contains(e.target) && !e.target.closest?.('.zoom-val')) close(); };
  const key = (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); } };
  const close = () => { pop.remove(); off?.(); document.removeEventListener('mousedown', out, true); document.removeEventListener('keydown', key, true); zoomPop = null; };
  setTimeout(() => { document.addEventListener('mousedown', out, true); document.addEventListener('keydown', key, true); }, 0);
  zoomPop = { close };
  setTimeout(() => range.focus(), 20);
}

// Menu do botão de exportar: formato, fundo do PNG e atalhos de saída.
function exportMenu(anchor) {
  const ex = app.settings.export;
  const r = anchor.getBoundingClientRect();
  const alpha = FORMATS.find((f) => f.id === ex.format)?.alpha;
  contextMenu(r.left, r.bottom + 6, [
    ...FORMATS.map((f) => ({ label: `${f.id.toUpperCase()} · ${t(`fmt_${f.id}_short`)}`, icon: f.id === ex.format ? 'checkCircle' : 'fileImage', kbd: f.id === ex.format ? '●' : '', action: () => { ex.format = f.id; saveSettings(); renderTopbar(); exportDialog(f.id); } })),
    '-',
    alpha ? { label: t('export_transparent'), icon: ex.transparent !== false ? 'checkCircle' : 'square', action: () => { ex.transparent = ex.transparent === false; saveSettings(); toast(ex.transparent ? t('export_transparent_on') : t('export_transparent_off'), 'info'); exportMenu(anchor); } } : null,
    { label: `${t('save_as')} (${ex.format.toUpperCase()})`, icon: 'save', kbd: KM.kbd('save_as'), action: () => exportDialog() },
    { label: t('copy_image'), icon: 'copy', kbd: KM.kbd('copy'), action: () => copyImage() },
    P.share ? { label: t('share_photo'), icon: 'share', action: () => shareNative() } : null,
    { label: t('wa_send_photo'), icon: 'whatsapp', action: () => shareCurrent() },
    app.doc && isAnimated(app.doc) ? { label: t('anim_export'), icon: 'play', action: () => animExportDialog() } : null,
    { label: t('export_options'), icon: 'sliders', action: () => { if (app.mode !== 'edit') setMode('edit'); openPanel('export'); } },
  ]);
}

async function exportDialog(fmt) {
  if (!app.doc) return;
  closeTextEditor();
  const fmtId = fmt || app.settings.export.format;
  const d = app.doc;
  let dir = d.meta.path ? d.meta.path.slice(0, d.meta.path.lastIndexOf('/')) : app.info.pictures;
  if (dir.startsWith('content:')) dir = app.info.pictures;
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
  if (app.project?.pages.length > 1 || d.collage) return exportProject();
  closeTextEditor();
  if (!d.meta.path) return exportDialog();
  // Cru de câmera nunca é regravado: a cópia editada sai em JPEG.
  const fmtId = isRaw(d.meta.name) ? (FORMATS.find((f) => f.id === 'jpg' || f.id === 'jpeg')?.id || 'png') : d.anim && /\.(gif|webp)$/i.test(d.meta.name) ? d.meta.name.split('.').pop().toLowerCase() : d.meta.path.toLowerCase().endsWith('.png') || hasAlpha() ? 'png' : (FORMATS.find((f) => d.meta.name.toLowerCase().endsWith(`.${f.ext}`))?.id || 'png');
  let dir = d.meta.path.slice(0, d.meta.path.lastIndexOf('/'));
  // Foto recebida de outro app (Android): a cópia vai para Imagens/GCP-Fluid Photo.
  if (dir.startsWith('content:')) dir = `${app.info.pictures}/GCP-Fluid Photo`;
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
  try { await P.clip.writeImage(await canvasBytes(app.doc.render())); toast(t('copied_image'), 'ok'); } catch (err) { showError(err); } finally { b.done(); }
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
  printGallery({ layout: 'contact', caption: true });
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
async function removeMarkedDetections() {
  const ids = app.detections.filter((x) => x.on).map((x) => x.id);
  if (!ids.length) return;
  try { await ops.removeDetections(ids); toast(t('object_removed'), 'ok'); } catch (err) { reportError(err); }
  renderPanel(); renderFloatbar(); requestRender();
}

// Barra junto aos objetos detectados marcados.
function detectionBar(fb) {
  const marked = app.detections.filter((x) => x.on);
  const last = marked[marked.length - 1];
  const [x0, y0] = [last.px.x * view.zoom + view.ox, last.px.y * view.zoom + view.oy];
  const w = last.px.w * view.zoom, hh = last.px.h * view.zoom;
  fb.hidden = false;
  fb.replaceChildren(
    h('span', { class: 'fb-label' }, tn('n_marked', marked.length)),
    h('button', { class: 'btn danger sm', onclick: () => removeMarkedDetections(), title: 'Delete' }, iconEl('trash', 14), h('span', {}, t('remove'))),
    app.maskActive ? iconBtn('plus', t('add_to_selection'), () => { emit('detections-to-mask'); }, 'sm') : null,
    iconBtn('x', t('unmark'), () => { for (const x of app.detections) x.on = false; requestRender(); renderFloatbar(); }, 'sm'));
  const wr = $('#stage-wrap').getBoundingClientRect();
  const fw = fb.offsetWidth || 240;
  let x = x0 + w / 2 - fw / 2, y = y0 + hh + 12;
  if (y > wr.height - 52) y = Math.max(8, y0 - 56);
  x = Math.max(8, Math.min(wr.width - fw - 8, x));
  fb.style.transform = `translate(${x}px, ${y}px)`;
}

function renderFloatbar() {
  const fb = $('#floatbar');
  const box = app.mode === 'edit' && !app.crop ? selectionScreenBox() : null;
  const o = app.doc?.objects.find((x) => x.id === app.selected);
  if ((!box || !o) && app.mode === 'edit' && app.detections?.some((x) => x.on)) return detectionBar(fb);
  if (!box || !o) { fb.hidden = true; return; }
  fb.hidden = false;
  const cols = palette().slice(0, 6);
  fb.replaceChildren(
    ...(o.type !== 'sticker' && o.type !== 'blur' && o.type !== 'pixelate' && o.type !== 'spotlight' ? cols.map((c) => h('button', { class: 'fsw', style: { '--c': c }, onclick: () => { app.doc.checkpoint('color'); o.color = c; app.doc.touch(); requestRender(); renderPanel(); } })) : []),
    o.type === 'text' ? iconBtn('type', t('edit_text'), () => { import('./stage.js').then((m) => m.editText(o)); }, 'sm') : null,
    iconBtn('copy', KM.withKbd(t('duplicate'), 'duplicate'), () => duplicateSelected(), 'sm'),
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
  // Alvo das edições: a camada ativa (pixels, ajustes e filtro dela) ou a foto.
  const T = d ? editTarget() : null;
  const L = T?.isLayer ? T.layer : null;
  // Frações (0..1) ou pixels do alvo -> ponto na foto; tamanhos pela caixa do alvo.
  const FW = L ? L.w : d?.width, FH = L ? L.h : d?.height;
  const at = (fx, fy) => (L ? toDoc(frac(fx, T.width), frac(fy, T.height)) : [frac(fx, d.width), frac(fy, d.height)]);
  const fw = (v) => (v === undefined || v === null ? undefined : v <= 1.0001 ? v * FW : L ? v * (L.w / T.width) : v);
  const fh = (v) => (v === undefined || v === null ? undefined : v <= 1.0001 ? v * FH : L ? v * (L.h / T.height) : v);
  const needDoc = !['get_state', 'set_theme', 'set_language', 'navigate', 'open_panel', 'list_filters', 'create_collage', 'set_editor_mode'].includes(name);
  if (needDoc && !d) throw new Error(t('open_first'));
  // Qualquer modo aberto (corte, máscara, remover cor, céu…) fecha antes: o
  // pedido vale qualquer que seja a opção selecionada na tela.
  if (needDoc && !['get_state', 'list_filters', 'describe_image', 'detect_objects'].includes(name)) { leaveModes(); renderPanel(); }
  const done = (extra = {}) => { renderTopbar(); renderPanel(); requestRender(); return { ok: true, ...extra }; };
  switch (name) {
    case 'get_state':
      return { image: d ? { name: d.meta.name, width: d.width, height: d.height, adjustments: T.adjust, filter: T.filter, objects: d.objects.map((o) => ({ type: o.type, text: o.text, ...(isImageLayer(o) ? { layer: layerName(o), active: o === L } : {}) })), can_undo: d.history.length } : null,
        editing: !d ? null : L ? { target: 'layer', layer: layerName(L), width: T.width, height: T.height, note: 'Every edit, coordinate and the attached image refer ONLY to this selected layer.' } : { target: 'photo', note: 'Edits apply to the photo (background); layers on top are not included in the attached image.' }, mode: app.mode, panel: app.panel, library: app.images.length, index: app.index, theme: app.settings.theme, mode_theme: app.settings.mode, language: lang(), detections: app.detections.map((x) => ({ id: x.id, label: x.label })) };
    case 'set_adjustments': {
      T.checkpoint('ai-adjust');
      for (const [k, v] of Object.entries(a)) if (k in ADJUST_DEFAULTS && typeof v === 'number') T.adjust[k] = Math.max(-180, Math.min(180, v));
      T.touch(); return done({ adjustments: T.adjust });
    }
    case 'auto_enhance': T.checkpoint('auto'); T.adjust = { ...T.adjust, ...autoEnhance(canvasData(scaledCanvas(T.base, 800))) }; T.touch(); return done({ adjustments: T.adjust });
    case 'apply_filter': {
      if (!FILTERS.find((f) => f.id === a.id)) throw new Error(`filter ${a.id}`);
      T.checkpoint('filter'); T.filter = a.id; T.filterStrength = a.strength ?? 100; T.touch(); return done();
    }
    case 'rotate': rotate90(T, a.direction === 'ccw' ? -1 : 1); if (!L) fit(); return done({ width: T.width, height: T.height });
    case 'flip': flip(T, a.axis !== 'vertical'); return done();
    case 'straighten': case 'auto_straighten': {
      const ang = name === 'auto_straighten' ? detectTilt(T.base) : Math.max(-45, Math.min(45, +a.angle || 0));
      if (Math.abs(ang) < 0.05) return { ok: true, angle: 0, note: 'already straight' };
      const r = inscribedRect(T.width, T.height, ang);
      cropRotate(T, { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.w), h: Math.round(r.h) }, ang);
      if (!L) fit(); return done({ angle: ang });
    }
    case 'crop': {
      const d = T;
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
      cropRotate(d, r, 0); if (!L) fit(); return done({ width: d.width, height: d.height });
    }
    case 'resize': {
      const d = T;
      let w = a.width, hh = a.height;
      if (!w && !hh) throw new Error('width or height');
      if (!w) w = Math.round((hh * d.width) / d.height);
      if (!hh) hh = Math.round((w * d.height) / d.width);
      resizeDoc(d, Math.round(w), Math.round(hh)); if (!L) fit(); return done({ width: d.width, height: d.height });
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
      const r = await ops.removeBackground({ subject: subj, replace: a.replace_color || null, invert: !!a.invert });
      return done({ transparent: !a.replace_color, ...r });
    }
    case 'replace_color': return done(await ops.replaceColor({ from: a.from, to: a.to, area: a.area || '', tolerance: a.tolerance, strength: a.strength ?? 100 }));
    case 'replace_sky': return done(await ops.replaceSky({ preset: a.preset, harmonize: a.harmonize ?? 40 }));
    case 'fix_red_eye': return done(await ops.fixRedEyes());
    case 'portrait_retouch': {
      const kinds = [...ops.BEAUTY_FACE, 'tone_even', 'tone_light', 'tone_tan', 'tone_rosy', 'tone_warm', 'tone_cool', 'slim', 'widen', 'hair'];
      if (!kinds.includes(a.kind)) return { ok: false, error: `unknown kind; use one of ${kinds.join(', ')}` };
      return done(await ops.beautyApply(a.kind, { amount: Math.max(5, Math.min(100, a.amount ?? 50)) / 100, color: a.color || null }));
    }
    case 'set_vignette': {
      const pr = VIG_PRESETS.find((p) => p[0] === a.preset);
      const base = pr ? { ...VIG_DEFAULTS, ...pr[2] } : { ...VIG_DEFAULTS, ...(T.adjust.vig || {}) };
      for (const k of ['style', 'shape', 'mid', 'feather', 'round', 'color', 'invert', 'cx', 'cy']) if (a[k] !== undefined) base[k] = a[k];
      T.checkpoint('vignette');
      T.adjust = { ...T.adjust, vignette: Math.max(-100, Math.min(100, a.amount ?? (pr ? pr[1] : T.adjust.vignette || 35))), vig: base };
      T.touch(); emit('doc-changed');
      return done();
    }
    case 'describe_image': return describeImage();
    case 'remove_signature_background': {
      T.checkpoint('signature');
      app.signatureSource = T.base;
      T.base = ops.signature({ threshold: 50, smooth: 35, boost: 30, ink: a.ink || 'original' });
      T.baseVersion++; T.touch();
      app.refineSource = app.signatureSource;
      ops.trimToContent();
      return done();
    }
    case 'keep_only': await ops.keepOnly(a.query); return done();
    case 'generative_edit': await ops.cloudEditWhole(a.prompt); return done();
    case 'add_text': {
      d.checkpoint('ai-text');
      const size = Math.max(10, (a.size && a.size < 1 ? a.size * FH : a.size) || FH * 0.06);
      const o = { id: newId(), type: 'text', text: String(a.text), x: 0, y: 0, w: 10, h: 10, font: a.font || 'sans', size, bold: a.bold ?? true, color: a.color || '#ffffff', bg: a.background || '', shadow: !a.background, opacity: 1, rot: 0, align: 'center' };
      // (x, y) é o centro do texto; mantém o bloco inteiro dentro da imagem.
      const m = measureText(ctx2d(makeCanvas(1, 1)), o);
      o.w = m.w; o.h = m.h;
      const [cx, cy] = at(a.x ?? 0.5, a.y ?? 0.1);
      o.x = Math.max(0, Math.min(d.width - m.w, cx - m.w / 2));
      o.y = Math.max(0, Math.min(d.height - m.h, cy - m.h / 2));
      d.objects.push(o); d.touch(); return done({ id: o.id });
    }
    case 'add_shape': {
      d.checkpoint('ai-shape');
      const sw = Math.max(2, (a.width || 6) * Math.max(FW, FH) / 1500);
      const base = { id: newId(), color: a.color || '#ff3b30', width: sw, opacity: 1, shadow: true };
      const [x1, y1] = at(a.x, a.y);
      let o;
      if (a.type === 'arrow' || a.type === 'line') { const [x2, y2] = at(a.x2 ?? a.x + 0.1, a.y2 ?? a.y + 0.1); o = { ...base, type: a.type, x1, y1, x2, y2, head: 'solid' }; }
      else if (a.type === 'counter') o = { ...base, type: 'counter', x: x1, y: y1, r: sw * 3, n: app.draw.counter++ };
      else o = { ...base, type: a.type, x: x1, y: y1, w: fw(a.w ?? 0.2), h: fh(a.h ?? 0.2), strength: Math.max(FW, FH) / 80, round: a.type === 'spotlight', dim: 0.6 };
      d.objects.push(o); d.touch(); return done({ id: o.id });
    }
    case 'add_sticker': {
      const pos = at(a.x ?? 0.5, a.y ?? 0.5);
      let o;
      if (a.emoji) o = addSticker(emojiURL(a.emoji, 320), 1, pos, a.emoji);
      else if (a.badge) { const s = badgeSVG('pill', a.badge, ['#ff3b5c', '#ffffff']); o = addSticker(svgURL(s), 380 / 110, pos, a.badge); }
      else throw new Error('emoji or badge');
      if (a.size && o) { const w = fw(a.size); const k = w / o.w; o.x += (o.w - w) / 2; o.y += (o.h - o.h * k) / 2; o.w = w; o.h *= k; }
      return done();
    }
    case 'list_filters': {
      const out = {};
      for (const f of FILTERS) (out[f.cat || 'essential'] ||= []).push(f.id);
      return { ok: true, categories: out };
    }
    case 'set_editor_mode': setEditorMode(a.mode === 'develop' ? 'develop' : 'simple'); return { ok: true, mode: app.settings.editorMode };
    case 'develop': {
      const d = T;
      d.checkpoint('ai-develop');
      const D = (d.adjust.dev ||= devDefaults());
      const num = (v, lo, hi) => Math.max(lo, Math.min(hi, +v || 0));
      if (a.texture !== undefined) D.texture = num(a.texture, -100, 100);
      if (a.dehaze !== undefined) D.dehaze = num(a.dehaze, -100, 100);
      if (a.black_and_white !== undefined) D.bw.on = !!a.black_and_white;
      for (const [b, v] of Object.entries(a.hsl || {})) {
        const i = BANDS.indexOf(b); if (i < 0) continue;
        for (const k of ['hue', 'sat', 'lum']) if (v?.[k] !== undefined) D.hsl[k][i] = num(v[k], -100, 100);
      }
      for (const [b, v] of Object.entries(a.bw_mix || {})) { const i = BANDS.indexOf(b); if (i >= 0) D.bw.mix[i] = num(v, -100, 100); }
      for (const [r, v] of Object.entries(a.grading || {})) {
        if (!D.grade[r] || typeof v !== 'object') continue;
        if (v.hue !== undefined) D.grade[r].h = ((+v.hue % 360) + 360) % 360;
        if (v.sat !== undefined) D.grade[r].s = num(v.sat, 0, 100);
        if (v.lum !== undefined) D.grade[r].l = num(v.lum, -100, 100);
      }
      if (a.grading_blend !== undefined) D.grade.blend = num(a.grading_blend, 0, 100);
      if (a.grading_balance !== undefined) D.grade.balance = num(a.grading_balance, -100, 100);
      for (const k of ['highlights', 'lights', 'darks', 'shadows']) if (a.curve?.[k] !== undefined) D.pc[k] = num(a.curve[k], -100, 100);
      const map = { sharpen_radius: ['sharpRadius', 5, 30], sharpen_detail: ['sharpDetail', 0, 100], sharpen_masking: ['sharpMask', 0, 100], noise_luminance: ['nrLum', 0, 100], noise_color: ['nrColor', 0, 100], vignette_midpoint: ['vigMid', 0, 100], vignette_roundness: ['vigRound', -100, 100], vignette_feather: ['vigFeather', 0, 100], grain_size: ['grainSize', 0, 100], grain_roughness: ['grainRough', 0, 100] };
      for (const [k, [key, lo, hi]] of Object.entries(map)) if (a[k] !== undefined) D[key] = num(a[k], lo, hi);
      d.touch(); return done({ develop: { texture: D.texture, dehaze: D.dehaze, bw: D.bw.on } });
    }
    case 'apply_develop_preset': {
      const d = T;
      const pr = DEV_PRESETS.find((x) => x.id === a.id);
      if (!pr) throw new Error(`preset ${a.id}`);
      d.checkpoint(`preset-${pr.id}`);
      const k = Math.max(0, Math.min(2, (a.amount ?? 100) / 100));
      const scaled = presetAdjust(pr, k, ADJUST_DEFAULTS);
      const out = structuredClone(d.adjust);
      for (const key of Object.keys(pr.a || {})) out[key] = scaled[key];
      out.dev = structuredClone(d.adjust.dev || devDefaults());
      for (const g of Object.keys(pr.dev || {})) out.dev[g] = scaled.dev[g];
      d.adjust = out; d.touch(); return done({ preset: pr.id });
    }
    case 'add_local_adjustment': {
      // Máscaras locais valem só para a foto (o painel avisa o mesmo).
      if (L) throw new Error('Local adjustment masks work only on the photo (Background). For this selected layer use set_adjustments or develop, or ask the user to choose Background.');
      d.checkpoint('ai-mask');
      const D = (d.adjust.dev ||= devDefaults());
      const f = (v, def) => Math.max(0, Math.min(1, v ?? def));
      const m = { id: `m${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`, kind: a.kind === 'radial' ? 'radial' : 'linear', on: true, invert: !!a.invert, amount: 100, adj: Object.fromEntries(LOCAL_KEYS.map((k) => [k, 0])) };
      if (m.kind === 'linear') Object.assign(m, { x0: f(a.x0, 0.5), y0: f(a.y0, 0), x1: f(a.x1, 0.5), y1: f(a.y1, 0.5) });
      else Object.assign(m, { cx: f(a.cx, 0.5), cy: f(a.cy, 0.5), rx: f(a.rx, 0.25), ry: f(a.ry, 0.25), rot: 0, feather: Math.max(0, Math.min(100, a.feather ?? 50)) });
      for (const [k, v] of Object.entries(a.adjust || {})) if (k in m.adj) m.adj[k] = Math.max(-100, Math.min(100, +v || 0));
      D.masks.push(m); d.touch(); return done({ id: m.id });
    }
    case 'create_collage': {
      const items = a.source === 'all' ? app.images : a.source === 'current' ? [] : selItems().length ? selItems() : [];
      const n = Math.max(1, Math.min(20, a.count || items.length || 4));
      const preset = { n, family: FAMILIES.find((x) => x.id === a.layout) ? a.layout : undefined, design: DESIGNS.find((x) => x.id === a.design) ? a.design : undefined, page: PAGE_SIZES.find((x) => x.id === a.page) ? a.page : undefined };
      const doc2 = await newCollage(items.slice(0, n), preset);
      return { ok: !!doc2, pages: app.project?.pages.length || 0 };
    }
    case 'add_comic_page': {
      if (!d.collage) throw new Error('open a collage first');
      app.hooks.collageAddPage?.(!!a.duplicate);
      return { ok: true, pages: app.project?.pages.length || 0 };
    }
    case 'add_balloon': {
      const w = a.width ? fw(a.width) : undefined;
      const c = a.x !== undefined ? at(a.x, a.y ?? 0.5) : null;
      const tl = a.tail_x !== undefined ? at(a.tail_x, a.tail_y ?? 0.9) : null;
      const o = addBalloon(a.kind || 'speech', { text: String(a.text), x: c ? c[0] : undefined, y: c ? c[1] : undefined, w, tail: tl ? { x: tl[0], y: tl[1] } : undefined });
      return done({ id: o.id });
    }
    case 'add_styled_text': {
      const o = addStyledText(a.style, String(a.text), a.x !== undefined ? at(a.x, a.y ?? 0.5) : undefined);
      return done({ id: o.id });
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
    case 'open_print': openPrint({ current: { render: () => d.render(), name: d.meta.name, path: d.meta.path }, selected: selItems(), all: app.images, source: 'current', preset: { ...(a.paper ? { paper: a.paper } : {}), ...(a.layout ? { layout: a.layout } : {}) } }); return { ok: true, note: 'print dialog opened for the user' };
    case 'navigate': if (a.index !== undefined) await openIndex(a.index, app.mode === 'gallery' ? 'viewer' : app.mode); else await navigate(a.to === 'previous' ? -1 : 1); return { ok: true, name: app.doc?.meta.name };
    case 'open_panel': if (a.panel === 'viewer') setMode('viewer'); else { setMode('edit'); openPanel(a.panel); } return { ok: true };
    case 'set_theme': if (a.theme && THEMES.find((x) => x.id === a.theme)) app.settings.theme = a.theme; if (a.mode) app.settings.mode = a.mode; saveSettings(); emit('theme'); return { ok: true };
    case 'set_language': app.settings.lang = a.language; saveSettings(); emit('lang'); return { ok: true };
    default: throw new Error(`unknown tool ${name}`);
  }
}
// Descrição curta da foto por um modelo com visão (para modelos só de texto).
async function describeImage() {
  const role = ops.detectRole() || ops.aiRole('vision');
  if (!role) throw new Error(t('need_ai_vision'));
  const snap = ops.snapshotForAI(1024);
  const r = await aiChat({ provider: role.provider, model: role.model, system: 'You describe photos for an editing assistant. Be factual and brief.', messages: [{ role: 'user', content: 'Describe this photo in 3 to 6 short sentences: main subject, objects and where they are, dominant colors (name them), sky, number of people, lighting.', images: [snap.dataURL] }], maxTokens: 600 });
  return { description: r.text || '' };
}
app.hooks.execTool = async (name, args) => {
  const r = await execTool(name, args);
  emit('doc-changed');
  return r;
};
app.hooks.snapshot = (max) => ops.snapshotForAI(max);

// ---------------------------------------------------------------- eventos
function bindGlobal() {
  on('doc-changed', () => { renderTopbar(); renderFloatbar(); renderAnimBar(); });
  on('selection', () => { renderFloatbar(); if (app.panel === 'draw' && app.mode === 'edit') renderPanel(); });
  on('rendered', () => renderFloatbar());
  on('zoom', () => {
    const pct = `${Math.round(view.zoom * 100)}%`;
    for (const el of [$('.zoom-val'), $('#status-zoom')]) if (el) el.textContent = pct;
  });
  on('tool', () => renderStatusLight());
  on('panel', () => { renderStatusLight(); renderFloatbar(); });
  on('theme', () => { applyTheme(); renderTopbar(); renderSidebar(); renderEmpty(); });
  on('keymap', () => { renderTopbar(); renderSidebar(); renderPanel(); renderFloatbar(); });
  on('lang', () => { setLang(resolveLang(app.settings.lang, app.info)); buildShell(); initPanels(); emit('lang-applied'); applyTrayPrefs(); if (app.mode === 'gallery') renderGallery(); });
  on('layout', () => setMode(app.mode));
  on('ai-changed', () => renderStatus());
  on('settings', () => renderPanel());
  on('export', () => exportDialog());
  on('export-quick', ({ format }) => exportDialog(format));
  on('copy', () => copyImage());
  on('print', () => printCurrent());
  on('toggle-assistant', (v) => toggleAssistant(v));
  on('color-picked', (hex) => { app.draw.color = hex; toast(`${t('color')}: ${hex}`, 'info', 1600); setTool('pen'); });
  on('mask-updated', () => { if (app.panel === 'remove') renderPanel(); });
  on('detections', () => { renderFloatbar(); if (app.panel === 'remove' && app.mode === 'edit') renderPanel(); });
  on('mask-pointer', ({ phase, x, y, box, e }) => {
    if (phase === 'down' && app.maskTool === 'sam') ops.clickSelect(x, y, !(e.altKey || e.button === 2)).then(() => renderPanel()).catch((err) => reportError(err));
    if (phase === 'box') ops.boxSelect(box).then(() => renderPanel()).catch((err) => reportError(err));
  });
  on('alpha-stroke', (ev) => ops.alphaStroke(ev));
  on('magic-erase', () => magicErase());
  on('retouch-stroke', (ev) => ops.retouchStroke(ev));
  on('redeye-click', async ({ x, y }) => {
    try { await ops.fixRedEyes({ point: { x, y } }); toast(t('redeye_done'), 'ok'); }
    catch (err) { showError(err); }
  });
  on('stage-context', (e) => stageMenu(e));

  window.addEventListener('keydown', onKey);
  window.addEventListener('resize', () => renderFloatbar());
  window.addEventListener('paste', (e) => { if (isTyping()) return; e.preventDefault(); pasteImage(); });
  // Fechar a janela no meio de um processamento: cancela e segue o fluxo normal.
  P.onPing?.(() => { if (isBusy()) { cancelBusy(); ops.cancelAI(); } });
  window.addEventListener('beforeunload', (e) => {
    if (isBusy()) { cancelBusy(); ops.cancelAI(); }
    if (dirtyDocs().length && !app.forceQuit) { e.preventDefault(); e.returnValue = ''; setTimeout(() => quit(), 0); }
  });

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
    // Foto da bandeja da colagem solta sobre um quadro.
    if (e.dataTransfer.types.includes('application/x-fluid-photo') && app.doc?.collage) {
      const r = wrap.getBoundingClientRect();
      const [ix, iy] = toImage(e.clientX - r.left, e.clientY - r.top);
      app.hooks.collageDrop?.(ix, iy, [e.dataTransfer.getData('application/x-fluid-photo')]);
      return;
    }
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
    // Arquivos soltos sobre uma colagem entram nos quadros em vez de abrir.
    const files = fixed.filter((x) => x.type === 'file').map((x) => x.path);
    if (files.length && app.doc?.collage && app.mode === 'edit') {
      const r = wrap.getBoundingClientRect();
      const [ix, iy] = toImage(e.clientX - r.left, e.clientY - r.top);
      if (app.hooks.collageDrop?.(ix, iy, files)) return;
    }
    if (fixed.length) openTargets(fixed);
  });
}

function renderStatusLight() { const el = $('#status-hint'); if (el) el.textContent = statusHint(); }
// Aviso curto na barra de status (ex.: tamanho do pincel); volta sozinho.
let hintTimer = 0;
function setStatusHint(text) {
  const el = $('#status-hint');
  if (!el) return;
  el.textContent = text;
  el.classList.add('flash');
  clearTimeout(hintTimer);
  hintTimer = setTimeout(() => { el.classList.remove('flash'); renderStatusLight(); }, 1400);
}

// Botão direito no palco: o que está sob o cursor vem primeiro (quadro da
// colagem, objeto, seleção), depois a imagem, agrupada em submenus.
function stageMenu(e) {
  const d = app.doc;
  if (!d) return;
  const [ix, iy] = toImage(e.offsetX ?? e.clientX, e.offsetY ?? e.clientY);
  const sel = d.objects.find((x) => x.id === app.selected);
  const go = (panel) => () => { setMode('edit'); openPanel(panel); };
  const items = [];
  const cm = d.collage ? collageMenu(ix, iy) : null;
  if (cm) items.push(...cm, '-');
  if (sel) items.push(
    { head: t('ctx_object') },
    { label: t('duplicate'), icon: 'copy', kbd: KM.kbd('duplicate'), action: () => duplicateSelected() },
    { label: t('bring_front'), icon: 'bringFront', action: () => reorder(1) },
    { label: t('send_back'), icon: 'sendBack', action: () => reorder(-1) },
    { label: t('delete'), icon: 'trash', kbd: 'Del', danger: true, action: () => deleteSelected() },
    '-');
  if (app.mode === 'edit' && app.mask) items.push(
    { head: t('selection') },
    { label: t('rm_object'), icon: 'objectRemove', action: () => { const m = maskToTarget(app.mask.data); app.mask = null; app.maskActive = false; openPanel('remove'); ops.fillMask(m).then(() => { toast(t('object_removed'), 'ok'); renderPanel(); requestRender(); }).catch((err) => reportError(err)); } },
    { label: t('ctx_clear_selection'), icon: 'x', action: () => { app.mask = null; renderPanel(); requestRender(); } },
    '-');
  items.push(
    { head: t('ctx_image') },
    { label: t('copy_image'), icon: 'copy', kbd: KM.kbd('copy'), action: () => copyImage() },
    { label: t('paste'), icon: 'paste', kbd: KM.comboLabel('Mod+V'), action: () => pasteImage() },
    { label: t('wa_share'), icon: 'whatsapp', sub: [
      { label: t('wa_send_photo'), icon: 'image', action: () => shareCurrent() },
      { label: t('wa_make_sticker'), icon: 'sticker', action: () => stickerFromCurrent() },
      { label: t('wa_make_animated'), icon: 'play', action: () => { app.settings.waSticker = { ...(app.settings.waSticker || {}), kind: 'animated' }; stickerFromCurrent(); } },
      { label: t('wa_pack'), icon: 'layers', action: () => WApp.packDialog() },
      isAnimated(d) ? { label: t('anim_send_gif'), icon: 'play', action: () => animExportDialog('gif') } : null,
    ].filter(Boolean) },
    !d.collage ? { label: t('ctx_transform'), icon: 'rotateCw', sub: [
      { label: t('rotate_left'), icon: 'rotateCcw', action: () => execTool('rotate', { direction: 'ccw' }) },
      { label: t('rotate_right'), icon: 'rotateCw', action: () => execTool('rotate', { direction: 'cw' }) },
      { label: t('flip_h'), icon: 'flipH', action: () => execTool('flip', { axis: 'horizontal' }) },
      { label: t('flip_v'), icon: 'flipV', action: () => execTool('flip', { axis: 'vertical' }) },
      '-',
      { label: t('auto_straighten'), icon: 'ruler', action: () => execTool('auto_straighten').catch((err) => reportError(err)) },
      { label: t('tab_crop'), icon: 'crop', action: go('crop') },
    ] } : null,
    !d.collage ? { label: t('ctx_adjust'), icon: 'sliders', sub: [
      { label: t('auto_enhance'), icon: 'autofix', action: () => { setMode('edit'); execTool('auto_enhance'); } },
      { label: t('tab_adjust'), icon: 'sliders', action: go('adjust') },
      { label: t('tab_filters'), icon: 'aperture', action: go('filters') },
      { label: t('editor_develop'), icon: 'aperture', action: () => { setMode('edit'); setEditorMode('develop'); } },
      '-',
      app.mode === 'edit' ? { label: t('copy_settings'), icon: 'copy', kbd: KM.kbd('copy_settings'), action: () => copySettings() } : null,
      app.mode === 'edit' ? { label: t('paste_settings'), icon: 'paste', kbd: KM.kbd('paste_settings'), action: () => pasteSettings() } : null,
    ] } : null,
    !d.collage ? { label: t('ctx_ai'), icon: 'ai', sub: [
      { label: t('rm_bg'), icon: 'bgRemove', action: () => { setMode('edit'); openPanel('remove'); ops.removeBackground({}).then(() => toast(t('bg_removed'), 'ok')).catch((err) => reportError(err)); } },
      { label: t('rm_object'), icon: 'objectRemove', action: go('remove') },
    ] } : null,
    { label: t('ctx_insert'), icon: 'plus', sub: [
      { label: t('tool_text'), icon: 'type', kbd: KM.kbd('tool_text'), action: () => { setMode('edit'); openPanel('draw'); setTool('text'); } },
      { label: t('tab_draw'), icon: 'pen', action: go('draw') },
      { label: t('tab_stickers'), icon: 'sticker', action: go('stickers') },
      { label: t('tab_comic'), icon: 'balloon', action: go('comic') },
      { label: t('qr_title'), icon: 'qr', action: () => openQR() },
    ] },
    '-',
    { head: t('ctx_view') },
    { label: t('fit'), icon: 'fit', kbd: KM.kbd('fit'), action: () => fit() },
    { label: '100%', icon: 'zoomIn', kbd: KM.kbd('zoom100'), action: () => zoom100() },
    { label: t('zoom_custom'), icon: 'search', action: () => { const el = $('.zoom-val'); if (el) zoomPopover(el); } },
    app.images.length > 1 ? { label: t('slideshow'), icon: 'slideshow', kbd: KM.kbd('slideshow'), action: () => toggleSlideshow(true) } : null,
    '-',
    { head: t('ctx_output') },
    { label: t('save'), icon: 'save', kbd: KM.kbd('save'), action: () => quickSave() },
    { label: t('save_as'), icon: 'download', kbd: KM.kbd('save_as'), sub: ['png', 'jpg', 'webp', 'avif', 'pdf'].map((f) => ({ label: t(`fmt_${f}_short`), action: () => exportDialog(f) })).concat(['-', { label: t('export_options'), icon: 'settings', action: () => exportDialog() }]) },
    { label: t('print'), icon: 'printer', kbd: KM.kbd('print'), action: () => printCurrent() },
    d.meta.path ? { label: t('show_in_folder'), icon: 'folder', action: () => P.fs.reveal(d.meta.path) } : null);
  contextMenu(e.clientX, e.clientY, items);
}

const isTyping = () => { const a = document.activeElement; return a && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA' || a.tagName === 'SELECT' || a.isContentEditable) && a.type !== 'range' && a.type !== 'checkbox'; };


async function quit() {
  if (isBusy()) { cancelBusy(); ops.cancelAI(); }
  if (!(await confirmLeaveAll())) return;
  app.forceQuit = true;
  window.close();
}

// Erros: cancelar não é falha.
function reportError(err, context = '') { showError(err, context); }

// Ações dos atalhos (a lista e as combinações ficam em keymap.js; o usuário pode trocar).
// Devolver false passa a vez para o próximo uso da mesma tecla.
const KEY_ACTIONS = {
  open: () => openDialog(),
  open_folder: () => openFolderDialog(),
  save: () => quickSave(),
  save_as: () => exportDialog(),
  print: () => (app.mode === 'gallery' ? printGallery() : printCurrent()),
  copy: () => copyImage(),
  undo: () => undo(),
  redo: () => redo(),
  assistant: () => toggleAssistant(),
  help: () => openShortcuts(),
  quit: () => quit(),
  gallery: () => setMode('gallery'),
  view: () => { if (!app.images.length) return false; openIndex(Math.max(0, app.index), 'viewer'); },
  edit: () => setMode('edit'),
  prev: () => { if (app.mode === 'edit' && app.selected) return false; navigate(-1); },
  next: () => { if (app.mode === 'edit' && app.selected) return false; navigate(1); },
  nav_back: () => goBack(),
  nav_forward: () => goForward(),
  fullscreen: (e, combo) => {
    // Letra sozinha no editor fica para as ferramentas.
    if (app.mode === 'edit' && /^[A-Z]$/.test(combo)) return false;
    if (document.fullscreenElement) document.exitFullscreen(); else document.documentElement.requestFullscreen?.();
  },
  fit: () => fit(),
  zoom100: () => zoom100(),
  zoom_in: () => zoomBy(1.25),
  zoom_out: () => zoomBy(0.8),
  compare: (e) => {
    if (app.hooks.devAction?.('compare')) return;
    if (e.repeat || app.compare) return;
    app.compare = true; requestRender();
    const code = e.code, key = e.key;
    window.addEventListener('keyup', function up(ev) { if (ev.code === code || ev.key === key) { app.compare = false; requestRender(); window.removeEventListener('keyup', up); } });
  },
  slideshow: () => toggleSlideshow(),
  info: () => toggleInfo(),
  rotate: () => { rotate90(app.doc, 1); fit(); emit('doc-changed'); },
  trash: () => (app.mode === 'gallery' && app.gsel.size ? trashPaths([...app.gsel]) : trashItem(app.index)),
  crop: () => openPanel('crop'),
  duplicate: () => duplicateSelected(),
  ba_side: () => app.hooks.devAction?.('ba_side') || false,
  ba_split: () => app.hooks.devAction?.('ba_split') || false,
  clip_view: () => app.hooks.devAction?.('clip_view') || false,
  wb_picker: () => app.hooks.devAction?.('wb_picker') || false,
  mask_overlay: () => app.hooks.devAction?.('mask_overlay') || false,
  copy_settings: () => copySettings(),
  paste_settings: () => pasteSettings(),
  select_all: () => setSelection(app.images.map((x) => x.path)),
  flag_pick: () => setFlag(markTargets(), 'pick'),
  flag_reject: () => setFlag(markTargets(), 'reject'),
  flag_none: () => setFlag(markTargets(), null),
};

function runKeyAction(e, combo, typing) {
  for (const a of KM.matches(combo, app.mode, typing)) {
    let r;
    if (a.tool) {
      if (app.crop || app.maskActive) continue;
      if (app.panel !== 'draw') openPanel('draw');
      setTool(a.tool);
    } else {
      r = KEY_ACTIONS[a.id]?.(e, combo);
      if (r === false) continue;
    }
    e.preventDefault();
    return true;
  }
  return false;
}

function onKey(e) {
  // Processando: Esc cancela, Ctrl+Q cancela e sai; o resto espera.
  if (isBusy() && !modalOpen()) {
    if (e.key === 'Escape') { e.preventDefault(); cancelBusy(); }
    else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'q') { e.preventDefault(); quit(); }
    return;
  }
  if (modalOpen()) return;
  const k = e.key;
  const ctrl = e.ctrlKey || e.metaKey;
  const typing = isTyping();
  const combo = KM.comboFromEvent(e);
  // Com o cursor num campo, só os atalhos com Ctrl/Cmd marcados para isso.
  if (typing) { runKeyAction(e, combo, true); return; }
  // Atalhos do player / editor de vídeo (Espaço, , . quadro a quadro, S cortar, Del excluir trecho, Ctrl+D duplicar, Ctrl+Z desfazer).
  if (Media.isVideoActive() && app.mode !== 'gallery' && Media.videoKeyAction(k, ctrl, e.shiftKey)) {
    e.preventDefault();
    return;
  }
  // [ e ]: tamanho do pincel (Shift: dureza), em qualquer pincel ou na caneta.
  if (!ctrl && app.mode === 'edit' && (k === '[' || k === ']' || e.code === 'BracketLeft' || e.code === 'BracketRight')) {
    const target = pixelBrushActive() ? 'pixel' : app.panel === 'draw' && app.tool === 'pen' ? 'pen' : null;
    if (target && brushKey(e, target)) {
      e.preventDefault();
      const size = target === 'pen' ? app.draw.width : Math.round(app.brush.size);
      setStatusHint(target === 'pixel' && e.shiftKey ? `${t('hardness')}: ${Math.round(app.brush.hardness * 100)}%` : `${t('brush_size')}: ${size}px`);
      renderPanel();
      return;
    }
  }
  if (k === 'Escape' && !ctrl) {
    if (app.hooks.devKey?.(e)) return;
    if (app.mode === 'gallery' && app.gsel.size) return setSelection([]);
    if (app.detections.some((x) => x.on)) { for (const x of app.detections) x.on = false; requestRender(); renderFloatbar(); return; }
    if (app.crop && app.mode === 'edit') { enterCrop(); renderPanel(); return; }
    if (app.maskActive) { app.maskActive = false; app.mask = null; renderPanel(); requestRender(); return; }
    if (app.tool === 'redeye') { app.tool = 'select'; updateCursor(); renderPanel(); return; }
    if (app.selected) { app.selected = null; emit('selection'); requestRender(); return; }
    if (app.wbPick) { app.wbPick = false; updateCursor(); renderPanel(); return; }
    if (app.beforeAfter) { app.beforeAfter = null; requestRender(); renderPanel(); return; }
    if (app.collageCell >= 0 && app.doc?.collage) { app.collageCell = -1; requestRender(); renderPanel(); return; }
    if (!$('#assistant').hidden) return toggleAssistant(false);
    if (app.mode === 'edit') return setMode('viewer');
    if (app.mode === 'viewer') return setMode('gallery');
    return;
  }
  // Atalhos personalizáveis.
  if (runKeyAction(e, combo, false)) return;
  if (ctrl) return;
  if (app.mode === 'gallery') {
    if (e.altKey) return;
    // Marcações pelo teclado, como num organizador de fotos: 0–5 estrelas e 6–9 rótulos de cor.
    if (/^[0-5]$/.test(k)) { e.preventDefault(); return setRating(markTargets(), +k); }
    const lab = Lib.LABELS.find((l) => l.key && l.key === k);
    if (lab) { e.preventDefault(); const tg = markTargets(); return setLabel(tg, tg.length === 1 && Lib.meta(tg[0]).label === lab.id ? null : lab.id); }
    return;
  }
  // Objetos detectados pela IA: clique marca, Delete remove.
  if ((k === 'Delete' || k === 'Backspace') && app.mode === 'edit' && app.detections.some((x) => x.on)) {
    e.preventDefault();
    removeMarkedDetections();
    return;
  }
  if (app.mode !== 'edit') return;
  // Modo de edição.
  if (k === 'Delete' || k === 'Backspace') { if (deleteSelected()) e.preventDefault(); return; }
  if (k === 'Enter' && app.crop) { applyCrop(); return; }
  if (app.selected && k.startsWith('Arrow')) {
    e.preventDefault();
    const o = app.doc.objects.find((x) => x.id === app.selected);
    const step = (e.shiftKey ? 10 : 1) / view.zoom;
    import('./objects.js').then((m) => { m.translate(o, k === 'ArrowLeft' ? -step : k === 'ArrowRight' ? step : 0, k === 'ArrowUp' ? -step : k === 'ArrowDown' ? step : 0); app.doc.touch(); requestRender(); });
  }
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
// Atualizações: o app procura a nova versão, baixa, confere e aplica sozinho
// (sem desinstalar). manual = aberto pelo botão das Configurações.
async function checkUpdates(manual = false) {
  if (!P.update) return;
  const r = await P.update.check();
  if (!r?.ok) { if (manual) toast(t('update_check_failed'), 'warn', 6000); return; }
  app.update = r;
  if (!r.available) { if (manual) toast(t('update_none', r.current), 'ok'); return; }
  toast(t('update_available', r.version), 'info', 20000, [
    ...(r.canInstall ? [{ label: t('update_now'), onClick: () => installUpdate() }] : []),
    { label: t('update_notes'), onClick: () => P.open(r.url) },
  ]);
}
app.hooks.checkUpdates = (manual) => checkUpdates(manual);
// Assistente em todos os contextos (galeria, músicas, pessoas, ferramentas).
Object.assign(app.hooks, {
  currentList: () => currentList(),
  renderGallery: () => { renderSidebar(); if (app.mode === 'gallery') renderGallery(); },
  selectSource: (id) => selectSource(id),
  setMode: (m) => setMode(m),
  openTargets: (list) => openTargets(list),
  refreshSources: () => refreshSources(true).then(() => { renderSidebar(); if (app.mode === 'gallery') renderGallery(); }),
  printGallery: () => printGallery(),
  onMediaSaved: (dest) => window.dispatchEvent(new CustomEvent('gcp-add-folder', { detail: { path: String(dest).replace(/[\\/][^\\/]*$/, '') } })),
});
async function installUpdate() {
  const u = app.update;
  if (!u) return;
  const b = busy(t('update_downloading', u.version), u.asset?.name || '');
  const off = P.update.onProgress?.(({ got, total }) => { if (total) b.progress?.(got / total, `${fmtBytes(got)} / ${fmtBytes(total)}`); });
  let r;
  try { r = await P.update.install(); } catch (e) { r = { ok: false, error: String(e?.message || e) }; } finally { b.done(); off?.(); }
  if (r?.ok) { toast(r.action === 'dmg' ? t('update_dmg') : r.action === 'installer' ? t('update_confirm') : t('update_restarting'), 'ok', 12000); return; }
  if (r?.error === 'cancelled') { toast(t('cancelled'), 'info'); return; }
  if (r?.error === 'permission') { toast(t('update_permission'), 'warn', 15000, [{ label: t('update_now'), onClick: () => installUpdate() }]); return; }
  toast(r?.error === 'checksum' ? t('update_checksum') : t('update_failed'), 'warn', 12000, [{ label: t('update_page'), onClick: () => P.open(u.url) }]);
}

init().catch((err) => {
  console.error(err);
  document.body.classList.remove('booting');
  document.body.append(h('pre', { class: 'fatal' }, String(err.stack || err)));
});
