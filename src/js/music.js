// Player de músicas do GCP-Fluid Mídia (núcleo + telas do player).
// - Motor Hi-Fi com reprodução contínua sem intervalos (music-engine.js)
// - Fila de reprodução completa (tocar agora / em seguida / adicionar / reordenar / salvar)
// - Karaokê de precisão em tempo real e de alta precisão, mudança de tom e andamento, repetição A–B
// - Letras sincronizadas com tradução e cifras importadas de verdade (com prévia, capotraste,
//   tamanho da letra, duas colunas, rolagem acompanhando a música e exportação)
// - Metadados lidos das tags dos arquivos; nada é sobrescrito automaticamente pela internet.
import * as CS from './chord-sheet.js';
import { readAudioMeta, metaNeedsMore, parseLRC, CHORD_RE, isChordLine, transposeChordSheet, transposeChord, scoreTrackMatch, extractChordsFromHTML, directChordURLs, rankChordResults, chordSheetScore, normText, qualityOf } from './audio-meta.js';
import { processKaraokeLocal } from './vocal-engine.js';
import * as Eng from './music-engine.js';
import { fmtDuration, isAudio } from './media.js';
import * as Lib from './library.js';
import { t, tn, lang } from './i18n.js';
import { h, $, iconEl, iconBtn, btn, modal, field, toast, busy, slider, segmented, contextMenu, onBack } from './ui.js';

export { EQ_PRESETS } from './music-engine.js';
export { renderMusicLibrary } from './music-library.js';

const uid = () => Math.random().toString(36).slice(2, 10);
const P = () => window.prisma;
const META_VERSION = 3;
const extOf = (n) => String(n || '').split('.').pop().toLowerCase();

// ---------- Banco da biblioteca de músicas ----------
export function musicDB() {
  const l = Lib.lib();
  l.musicMeta ||= {};
  l.lyrics ||= {};
  l.chords ||= {};
  l.playlists ||= [];
  l.musicStats ||= {};
  l.musicPrefs ||= {};
  return l;
}

let saveTimer = 0;
export function saveSoon() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => Lib.saveLib(), 600);
}

export function trackMeta(item) {
  const m = musicDB().musicMeta[item.path];
  if (m && m._v === META_VERSION) return m;
  return readAudioMeta(null, item.name, item.path);
}
export function isIndexed(item) { return musicDB().musicMeta[item.path]?._v === META_VERSION; }
export function quality(item) { return qualityOf(trackMeta(item).tech, extOf(item.name)); }

// Lê um pedaço do arquivo (Range) — usado para o índice de MP4 no fim do arquivo.
async function readRange(path, start, end) {
  try {
    const r = await fetch(P().mediaURL(path), { headers: { Range: `bytes=${start}-${end - 1}` } });
    const ab = await r.arrayBuffer();
    if (r.status === 206) return new Uint8Array(ab);
    return new Uint8Array(ab).subarray(start, end);
  } catch {
    const all = await P().fs.read(path);
    return all.subarray(start, end);
  }
}

// Reduz a capa embutida para a biblioteca (a capa completa é lida do arquivo quando precisa).
function shrinkCover(dataUrl, max = 360) {
  return new Promise((resolve) => {
    if (!dataUrl || !dataUrl.startsWith('data:image')) return resolve(dataUrl || '');
    if (dataUrl.length < 60000) return resolve(dataUrl);
    const img = new Image();
    img.onload = () => {
      const s = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
      const c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(img.naturalWidth * s));
      c.height = Math.max(1, Math.round(img.naturalHeight * s));
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      resolve(c.toDataURL('image/jpeg', 0.86));
    };
    img.onerror = () => resolve('');
    img.src = dataUrl;
  });
}

const COVER_NAMES = ['cover.jpg', 'folder.jpg', 'front.jpg', 'Cover.jpg', 'Folder.jpg', 'Front.jpg', 'cover.png', 'folder.png', 'AlbumArt.jpg', 'albumart.jpg', 'capa.jpg', 'Capa.jpg'];
const folderCoverCache = new Map();
export function dirOf(p) {
  const s = String(p || '');
  const i = Math.max(s.lastIndexOf('/'), s.lastIndexOf('\\'));
  return i > 0 ? s.slice(0, i) : s;
}
export async function folderCover(dir) {
  if (folderCoverCache.has(dir)) return folderCoverCache.get(dir);
  let found = '';
  if (P().fs.exists) {
    const sep = dir.includes('\\') && !dir.includes('/') ? '\\' : '/';
    for (const n of COVER_NAMES) {
      const f = `${dir}${sep}${n}`;
      try { if (await P().fs.exists(f)) { found = f; break; } } catch { /* segue */ }
    }
  }
  folderCoverCache.set(dir, found);
  return found;
}

/** Lê as tags do arquivo (sem internet). force = ignora o que está salvo e relê o arquivo. */
export async function readFileTags(item) {
  const fs = P().fs;
  let size = item.size || 0;
  let head = fs.readHead ? await fs.readHead(item.path, 262144) : await fs.read(item.path);
  let tail = null;
  const more = metaNeedsMore(head, size || head.length);
  if (more?.head && fs.readHead) head = await fs.readHead(item.path, more.head);
  else if (more?.head) head = await fs.read(item.path);
  else if (more?.tailOffset && size) tail = await readRange(item.path, more.tailOffset, size);
  const m = readAudioMeta(head, item.name, item.path, size || head.length, tail);
  m.cover = await shrinkCover(m.cover);
  if (!m.cover) {
    const fc = await folderCover(dirOf(item.path));
    if (fc) m.cover = P().mediaURL(fc);
  }
  return m;
}

const pending = new Map();
export async function ensureTrackMeta(item, { force = false } = {}) {
  const db = musicDB();
  const cur = db.musicMeta[item.path];
  if (!force && cur?._v === META_VERSION) return cur;
  if (pending.has(item.path)) return pending.get(item.path);
  const job = (async () => {
    try {
      const m = await readFileTags(item);
      // Edições feitas no editor (que não puderam ser gravadas no arquivo) continuam valendo.
      const keep = !force && cur?._v === META_VERSION && cur._overrides ? cur._overrides : (cur?._overrides || null);
      const out = { ...m, ...(force ? {} : keep || {}), _v: META_VERSION, _overrides: force ? null : keep };
      db.musicMeta[item.path] = out;
      saveSoon();
      return out;
    } catch {
      return readAudioMeta(null, item.name, item.path);
    } finally {
      pending.delete(item.path);
    }
  })();
  pending.set(item.path, job);
  return job;
}

/** Aplica alterações de metadados (editor). overrides ficam guardadas para não se perderem numa releitura. */
export function setTrackMeta(path, patch, { persistOverride = true } = {}) {
  const db = musicDB();
  const cur = db.musicMeta[path] || {};
  const overrides = persistOverride ? { ...(cur._overrides || {}), ...patch } : cur._overrides || null;
  db.musicMeta[path] = { ...cur, ...patch, _v: META_VERSION, _overrides: overrides };
  saveSoon();
}

/** Lê em segundo plano as tags das faixas ainda não indexadas. */
let indexing = null;
export function indexTracks(tracks, onBatch) {
  const todo = tracks.filter((tr) => !isIndexed(tr));
  if (!todo.length || indexing) return indexing;
  indexing = (async () => {
    let n = 0;
    const conc = /Android/i.test(navigator.userAgent) ? 2 : 6;
    let last = performance.now();
    for (let i = 0; i < todo.length; i += conc) {
      await Promise.all(todo.slice(i, i + conc).map((tr) => ensureTrackMeta(tr).catch(() => null)));
      n += conc;
      if (performance.now() - last > 900 || i + conc >= todo.length) { last = performance.now(); onBatch?.(Math.min(n, todo.length), todo.length); }
    }
    Lib.saveLib();
  })().finally(() => { indexing = null; });
  return indexing;
}

// ---------- Estatísticas ----------
export function stats(path) { return musicDB().musicStats[path] || { plays: 0, last: 0 }; }
function countPlay(path) {
  const db = musicDB();
  const s = db.musicStats[path] || { plays: 0, last: 0 };
  s.plays = (s.plays || 0) + 1;
  s.last = Date.now();
  db.musicStats[path] = s;
  saveSoon();
}
export const isFavorite = (path) => Lib.meta(path).flag === 'pick';
export function toggleFavorite(paths) {
  const on = !paths.every((p) => isFavorite(p));
  Lib.setMeta(paths, { flag: on ? 'pick' : null });
  renderBars();
  return on;
}

// ---------- Playlists ----------
export const playlists = () => musicDB().playlists;
export function createPlaylist(name, paths = []) {
  const pl = { id: uid(), name: String(name || '').trim().slice(0, 60) || 'Playlist', paths: [...new Set(paths)], created: Date.now() };
  playlists().push(pl);
  Lib.saveLib();
  return pl;
}
export function addToPlaylist(id, paths) {
  const pl = playlists().find((p) => p.id === id);
  if (!pl) return 0;
  const set = new Set(pl.paths);
  let n = 0;
  for (const p of paths) if (!set.has(p)) { set.add(p); n++; }
  pl.paths = [...set];
  Lib.saveLib();
  return n;
}
export function removeFromPlaylist(id, paths) {
  const pl = playlists().find((p) => p.id === id);
  if (!pl) return;
  const rm = new Set(paths);
  pl.paths = pl.paths.filter((p) => !rm.has(p));
  Lib.saveLib();
}
export function deletePlaylist(id) {
  const db = musicDB();
  db.playlists = db.playlists.filter((p) => p.id !== id);
  Lib.saveLib();
}
export function renamePlaylist(id, name) {
  const pl = playlists().find((p) => p.id === id);
  if (pl && name.trim()) { pl.name = name.trim().slice(0, 60); Lib.saveLib(); }
}
export function playlistM3U(pl, items) {
  const byPath = new Map(items.map((x) => [x.path, x]));
  const lines = ['#EXTM3U', `#PLAYLIST:${pl.name}`];
  for (const p of pl.paths) {
    const it = byPath.get(p);
    const m = it ? trackMeta(it) : {};
    lines.push(`#EXTINF:${Math.round(m.tech?.duration || -1)},${[m.artist, m.title].filter(Boolean).join(' - ')}`, p);
  }
  return `${lines.join('\n')}\n`;
}
export function parseM3U(text, baseDir = '') {
  const out = [];
  for (const raw of String(text || '').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    if (/^[a-z]+:\/\//i.test(line) && !line.startsWith('file://')) continue;
    let p = line.replace(/^file:\/\//, '');
    try { p = decodeURIComponent(p); } catch { /* mantém */ }
    if (!/^([a-zA-Z]:[\\/]|\/)/.test(p) && baseDir) p = `${baseDir}/${p}`;
    out.push(p);
  }
  return out;
}

/** Itens de menu "Adicionar à playlist" (para menus de contexto e barras de seleção). */
export function playlistMenu(paths, after) {
  const pls = playlists();
  return [
    ...pls.map((pl) => ({ label: pl.name, icon: 'list', action: () => { const n = addToPlaylist(pl.id, paths); toast(t('mus_added_playlist', n, pl.name), 'ok'); after?.(); } })),
    '-',
    { label: t('mus_new_playlist_from'), icon: 'plus', action: () => askPlaylistName(paths, after) },
  ];
}
export function askPlaylistName(paths = [], after) {
  const inp = h('input', { class: 'text', placeholder: t('mus_playlist_name') });
  const go = () => { const v = inp.value.trim(); if (!v) return; const pl = createPlaylist(v, paths); md.close(); toast(t('mus_added_playlist', pl.paths.length, pl.name), 'ok'); after?.(pl); };
  inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
  const md = modal({ title: t('mus_new_playlist'), body: field(t('mus_playlist_name'), inp), footer: [btn(t('cancel'), '', () => md.close(), 'ghost'), btn(t('lib_create'), 'check', go, 'primary')] });
  setTimeout(() => inp.focus(), 50);
}

// ---------- Estado do player e fila ----------
const player = {
  queue: [],
  index: -1,
  shuffle: false,
  original: null, // fila antes de embaralhar
  repeat: 'off', // off | all | one
  expanded: false,
  tab: 'queue', // queue | lyrics | chords | audio | info
  lyricView: 'sync',
  showTranslation: false,
  chordTranspose: 0,
  chordFont: 15,
  chordCols: false,
  chordSimple: false,
  chordCapo: 0,
  chordSync: false,
  autoScroll: false,
  scrollSpeed: 28,
  scrollRaf: 0,
  vizRaf: 0,
  loopA: null,
  loopB: null,
  counted: null,
  fullCover: null,
};

function savePrefs() {
  const db = musicDB();
  db.musicPrefs = { engine: { ...Eng.settings }, chordFont: player.chordFont, chordCols: player.chordCols, repeat: player.repeat };
  saveSoon();
}
let prefsLoaded = false;
function loadPrefs() {
  if (prefsLoaded) return;
  prefsLoaded = true;
  const p = musicDB().musicPrefs || {};
  Eng.loadSettings(p.engine);
  if (p.chordFont) player.chordFont = p.chordFont;
  if (p.chordCols) player.chordCols = !!p.chordCols;
  if (p.repeat) player.repeat = p.repeat;
}

export function currentTrack() {
  return player.index >= 0 && player.index < player.queue.length ? player.queue[player.index] : null;
}
export const queue = () => player.queue;
export const queueIndex = () => player.index;
export const isPlaying = () => Eng.hasTrack() && !Eng.isPaused();

function trackURL(tr) {
  const stem = karaokeCache.get(tr.path);
  return player.useStem && stem ? stem.url : P().mediaURL(tr.path);
}

let wired = false;
function wireEngine() {
  if (wired) return;
  wired = true;
  loadPrefs();
  Eng.on('time', onTime);
  Eng.on('state', () => { renderBars(); updateOverlayTransport(); });
  Eng.on('loading', () => renderBars());
  Eng.on('ended', onTrackEnded);
  Eng.on('advanced', onAdvanced);
  Eng.on('path', () => { if (player.expanded && (player.tab === 'audio' || player.tab === 'info')) renderOverlay(); updateQualityBadges(); });
  Eng.on('error', (msg) => toast(`${t('mus_play_error')}${msg ? `: ${msg}` : ''}`, 'error'));
}

function nextIndex() {
  if (!player.queue.length) return -1;
  if (player.repeat === 'one') return player.index;
  if (player.index + 1 < player.queue.length) return player.index + 1;
  return player.repeat === 'all' ? 0 : -1;
}

async function preloadNext() {
  const ni = nextIndex();
  if (ni < 0) { Eng.clearNext(); return; }
  const nx = player.queue[ni];
  const meta = await ensureTrackMeta(nx);
  if (currentTrack() && player.queue[nextIndex()] === nx) Eng.preloadNext(nx, { url: P().mediaURL(nx.path), meta });
}

async function startCurrent({ startAt = 0, autoplay = true } = {}) {
  wireEngine();
  const tr = currentTrack();
  if (!tr) return;
  player.chordTranspose = 0;
  player.loopA = player.loopB = null;
  player.counted = null;
  player.fullCover = null;
  player.useStem = false;
  renderBars();
  const meta = await ensureTrackMeta(tr);
  if (currentTrack() !== tr) return;
  const ok = await Eng.load(tr, { url: trackURL(tr), meta, size: tr.size || 0, startAt, autoplay });
  if (!ok || currentTrack() !== tr) return;
  afterTrackChange(tr);
}

function afterTrackChange(tr) {
  renderBars();
  if (player.expanded) renderOverlay();
  autoFetchLyricsIfMissing(tr);
  loadFullCover(tr);
  setTimeout(() => { if (currentTrack() === tr) preloadNext(); }, 1500);
  window.dispatchEvent(new CustomEvent('gcp-music-track', { detail: { path: tr.path } }));
}

function onAdvanced(track) {
  // Emenda sem intervalo concluída pelo motor: avança a fila.
  const ni = nextIndex();
  if (ni >= 0 && player.queue[ni]?.path === track?.path) player.index = ni;
  else {
    const idx = player.queue.findIndex((x) => x.path === track?.path);
    if (idx >= 0) player.index = idx;
  }
  player.chordTranspose = 0;
  player.loopA = player.loopB = null;
  player.counted = null;
  player.fullCover = null;
  afterTrackChange(currentTrack());
}

function onTrackEnded() {
  const tr = currentTrack();
  if (tr && player.counted !== tr.path) { countPlay(tr.path); player.counted = tr.path; }
  const ni = nextIndex();
  if (ni < 0) { renderBars(); updateOverlayTransport(); return; }
  player.index = ni;
  startCurrent();
}

export async function playTrack(item, queueList = null) {
  if (Array.isArray(queueList) && queueList.length) {
    player.queue = [...queueList];
    player.original = null;
    player.index = Math.max(0, player.queue.findIndex((x) => x.path === item.path));
    if (player.shuffle) shuffleRest();
  } else {
    const idx = player.queue.findIndex((x) => x.path === item.path);
    if (idx >= 0) player.index = idx;
    else { player.queue.splice(player.index + 1, 0, item); player.index = Math.max(0, player.index + 1); }
  }
  await startCurrent();
}

export async function playShuffled(list) {
  if (!list?.length) return;
  const arr = [...list];
  for (let i = arr.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [arr[i], arr[j]] = [arr[j], arr[i]]; }
  player.shuffle = true;
  player.queue = arr;
  player.original = [...list];
  player.index = 0;
  await startCurrent();
}

export function playQueueAt(i) {
  if (i < 0 || i >= player.queue.length) return;
  player.index = i;
  startCurrent();
}

export function playNext(items) {
  const list = items.filter((x) => isAudio(x.name));
  if (!list.length) return;
  if (!currentTrack()) { playTrack(list[0], list); return; }
  player.queue.splice(player.index + 1, 0, ...list);
  toast(list.length === 1 ? t('mus_queued_next') : t('mus_added_queue', list.length), 'ok');
  Eng.clearNext();
  preloadNext();
  refreshQueueUI();
}
export function addToQueue(items) {
  const list = items.filter((x) => isAudio(x.name));
  if (!list.length) return;
  if (!currentTrack()) { playTrack(list[0], list); return; }
  player.queue.push(...list);
  if (player.original) player.original.push(...list);
  toast(t('mus_added_queue', list.length), 'ok');
  if (nextIndex() >= player.queue.length - list.length) { Eng.clearNext(); preloadNext(); }
  refreshQueueUI();
}
export function removeFromQueue(i) {
  if (i === player.index) return;
  player.queue.splice(i, 1);
  if (i < player.index) player.index--;
  Eng.clearNext();
  preloadNext();
  refreshQueueUI();
}
export function moveInQueue(from, to) {
  if (from === to || from < 0 || to < 0 || from >= player.queue.length || to >= player.queue.length) return;
  const cur = currentTrack();
  const [x] = player.queue.splice(from, 1);
  player.queue.splice(to, 0, x);
  player.index = player.queue.indexOf(cur);
  Eng.clearNext();
  preloadNext();
  refreshQueueUI();
}
export function clearQueue() {
  const cur = currentTrack();
  player.queue = cur ? [cur] : [];
  player.index = cur ? 0 : -1;
  player.original = null;
  Eng.clearNext();
  refreshQueueUI();
}
function shuffleRest() {
  const cur = currentTrack();
  player.original = [...player.queue];
  const rest = player.queue.filter((_, i) => i !== player.index);
  for (let i = rest.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [rest[i], rest[j]] = [rest[j], rest[i]]; }
  player.queue = cur ? [cur, ...rest] : rest;
  player.index = cur ? 0 : -1;
}
export function toggleShuffle() {
  player.shuffle = !player.shuffle;
  if (player.shuffle) shuffleRest();
  else if (player.original) {
    const cur = currentTrack();
    player.queue = player.original;
    player.original = null;
    player.index = Math.max(0, player.queue.indexOf(cur));
  }
  Eng.clearNext();
  preloadNext();
  renderBars();
  refreshQueueUI();
}
export function cycleRepeat() {
  player.repeat = player.repeat === 'off' ? 'all' : player.repeat === 'all' ? 'one' : 'off';
  savePrefs();
  Eng.clearNext();
  preloadNext();
  renderBars();
  updateOverlayTransport();
}
function refreshQueueUI() {
  renderBars();
  if (player.expanded && player.tab === 'queue') renderOverlay();
  window.dispatchEvent(new CustomEvent('gcp-music-queue'));
}

export function toggleMusicPlay() {
  if (!currentTrack()) return;
  Eng.toggle();
}
export function stepTrack(dir = 1) {
  if (!player.queue.length) return;
  if (dir < 0 && Eng.currentTime() > 4) { Eng.seek(0); return; }
  let i = player.index + dir;
  if (i >= player.queue.length) i = player.repeat === 'all' || player.repeat === 'one' ? 0 : player.queue.length - 1;
  if (i < 0) i = player.repeat === 'all' ? player.queue.length - 1 : 0;
  player.index = i;
  startCurrent();
}
export function stopPlayer() {
  if (player.popout) setPopout(false);
  Eng.stop();
  player.queue = [];
  player.index = -1;
  closeExpandedPlayer();
  renderBars();
}

function onTime({ current, duration }) {
  const tr = currentTrack();
  if (!tr) return;
  if (player.loopA !== null && player.loopB !== null && current >= player.loopB) Eng.seek(player.loopA);
  if (player.counted !== tr.path && (current > 30 || (duration && current > duration * 0.5))) { countPlay(tr.path); player.counted = tr.path; }
  if (barProg && duration && !barProg.matches(':active')) barProg.value = Math.round((current / duration) * 1000);
  if (barTime) barTime.textContent = `${fmtDuration(current)} / ${fmtDuration(duration)}`;
  const mp = barTime && document.querySelector('#music-bar.collapsed .mb-mini-prog i');
  if (mp && duration) mp.style.width = `${Math.min(100, (current / duration) * 100)}%`;
  pushMiniState();
  if (!player.expanded) return;
  const ov = $('#music-overlay');
  const ovProg = ov?.querySelector('.ov-seek');
  const ovTime = ov?.querySelector('.ov-time');
  if (ovProg && duration && !ovProg.matches(':active')) ovProg.value = Math.round((current / duration) * 1000);
  if (ovTime) ovTime.textContent = `${fmtDuration(current)} / ${fmtDuration(duration)}`;
  if (player.tab === 'lyrics') syncLyrics(current, tr);
  if (player.tab === 'chords' && player.chordSync) syncChordScroll(current, duration);
}

// ---------- Karaokê de alta precisão (pré-processado) ----------
const karaokeCache = new Map(); // path -> { url, vocalsUrl, wavBytes, vocalsWavBytes, mode }

export async function runKaraokeHD(tr, useAI = false) {
  if (!tr) return;
  const b = busy(useAI ? t('mus_karaoke_ai_running') : t('mus_karaoke_hd_running'), trackMeta(tr).title);
  try {
    if (useAI && P().audio?.separateAI) {
      const res = await P().audio.separateAI(tr.path);
      if (res?.ok && res.instrumental) {
        karaokeCache.set(tr.path, { url: P().mediaURL(res.instrumental), vocalsUrl: res.vocals ? P().mediaURL(res.vocals) : '', mode: 'ai', filePath: res.instrumental });
        await useStem(tr, true);
        toast(t('mus_karaoke_hd_ready'), 'ok');
        return;
      }
      if (res?.reason === 'not-installed') toast(t('mus_karaoke_ai_fallback'), 'info', 4500);
    }
    const s = Eng.settings;
    const res = await processKaraokeLocal(tr.path, { strength: s.kStrength, guide: s.kGuide, preserve: s.kPreserve, mode: s.kMode, onProgress: (p) => b.progress(p) });
    karaokeCache.set(tr.path, { url: res.url, vocalsUrl: res.vocalsUrl, wavBytes: res.wavBytes, vocalsWavBytes: res.vocalsWavBytes, mode: 'hd' });
    await useStem(tr, true);
    toast(t('mus_karaoke_hd_ready'), 'ok');
  } catch (err) {
    toast(err?.message || t('mus_karaoke_fail'), 'error');
  } finally {
    b.done();
  }
}

async function useStem(tr, on) {
  if (currentTrack() !== tr) return;
  player.useStem = on && karaokeCache.has(tr.path);
  if (player.useStem) await Eng.setKaraoke({ karaoke: false });
  const at = Eng.currentTime();
  const wasPaused = Eng.isPaused();
  const meta = trackMeta(tr);
  await Eng.load(tr, { url: trackURL(tr), meta: player.useStem ? { ...meta, rg: null } : meta, startAt: at, autoplay: !wasPaused });
  renderBars();
  if (player.expanded) renderOverlay();
}

export async function setKaraokeOn(on) {
  const tr = currentTrack();
  if (!tr) return;
  if (!on && player.useStem) { await useStem(tr, false); }
  if (on && karaokeCache.has(tr.path)) { await useStem(tr, true); return; }
  await Eng.setKaraoke({ karaoke: !!on });
  renderBars();
  if (player.expanded) renderOverlay();
}
export const karaokeActive = () => Eng.settings.karaoke || !!player.useStem;

// ---------- Internet: letras e capas (sem mexer nas tags) ----------
async function fetchJSON(url) {
  try {
    const r = await P().fetchJSON(url);
    return r?.ok ? r.json : null;
  } catch { return null; }
}

/** Procura somente a capa do álbum (artista + álbum conhecidos). Não altera nenhum outro campo. */
export async function fetchCoverOnline(item, { quiet = false } = {}) {
  const m = await ensureTrackMeta(item);
  if (!m.album || !(m.albumArtist || m.artist)) { if (!quiet) toast(t('mus_cover_need_album'), 'info', 4000); return false; }
  const artist = m.albumArtist || m.artist;
  const albumQ = m.album.replace(/\s*[([]\s*(?:19|20)\d{2}\s*[)\]]\s*$/, '');
  const na = normText(artist), nb = normText(albumQ);
  const okName = (ra, rb) => {
    ra = normText(ra || ''); rb = normText(rb || '').replace(/\s*(deluxe|remaster(ed)?|edition|ao vivo|live|edicao|expanded)\b.*$/, '').trim();
    return !!ra && !!rb && (ra === na || ra.includes(na) || na.includes(ra)) && (rb === nb || rb.startsWith(nb) || nb.startsWith(rb));
  };
  // Várias fontes, da melhor resolução para a mais comum.
  let cover = '';
  const term = encodeURIComponent(`${artist} ${albumQ}`);
  for (const cc of ['BR', 'US']) {
    if (cover) break;
    const json = await fetchJSON(`https://itunes.apple.com/search?term=${term}&entity=album&limit=12&country=${cc}`);
    const hit = (json?.results || []).find((r) => okName(r.artistName, r.collectionName));
    if (hit?.artworkUrl100) cover = hit.artworkUrl100.replace('100x100bb', '1000x1000bb');
  }
  if (!cover) {
    const json = await fetchJSON(`https://api.deezer.com/search/album?q=${term}&limit=12`);
    const hit = (json?.data || []).find((r) => okName(r.artist?.name, r.title));
    if (hit) cover = hit.cover_xl || hit.cover_big || '';
  }
  if (!cover) {
    const q = `release:"${albumQ.replace(/"/g, '')}" AND artist:"${artist.replace(/"/g, '')}"`;
    const json = await fetchJSON(`https://musicbrainz.org/ws/2/release-group/?query=${encodeURIComponent(q)}&fmt=json&limit=5`);
    const hit = (json?.['release-groups'] || []).find((r) => okName((r['artist-credit'] || []).map((a) => a.name).join(' '), r.title));
    if (hit) {
      const ca = await fetchJSON(`https://coverartarchive.org/release-group/${hit.id}`);
      const img = (ca?.images || []).find((i) => i.front) || ca?.images?.[0];
      cover = img?.thumbnails?.large || img?.thumbnails?.['500'] || img?.image || '';
    }
  }
  if (!cover) { if (!quiet) toast(t('mus_cover_not_found'), 'info'); return false; }
  const same = Object.values(musicDB().musicMeta).filter((x) => x._v === META_VERSION && normText(x.album) === nb && normText(x.albumArtist || x.artist) === na);
  for (const [p, x] of Object.entries(musicDB().musicMeta)) if (same.includes(x) && !x.cover) setTrackMeta(p, { cover });
  setTrackMeta(item.path, { cover });
  if (!quiet) toast(t('mus_cover_ok'), 'ok');
  renderBars();
  if (player.expanded) renderOverlay();
  return true;
}

export async function searchLyricsCandidates(query, localMeta = {}) {
  const results = [];
  const list = await fetchJSON(`https://lrclib.net/api/search?q=${encodeURIComponent(query)}`);
  if (Array.isArray(list)) {
    for (const x of list) {
      if (!x.syncedLyrics && !x.plainLyrics) continue;
      const sc = localMeta.title ? scoreTrackMatch(localMeta, { title: x.trackName || '', artist: x.artistName || '', duration: x.duration || 0 }) : 60;
      results.push({ source: 'LRCLIB', title: x.trackName || query, artist: x.artistName || '', album: x.albumName || '', duration: x.duration || 0, synced: x.syncedLyrics || '', plain: x.plainLyrics || '', score: sc + (x.syncedLyrics ? 12 : 0) });
    }
  }
  if (localMeta.artist && localMeta.title && !results.length) {
    const ovh = await fetchJSON(`https://api.lyrics.ovh/v1/${encodeURIComponent(localMeta.artist)}/${encodeURIComponent(localMeta.title)}`);
    if (ovh?.lyrics) results.push({ source: 'Lyrics.ovh', title: localMeta.title, artist: localMeta.artist, album: '', duration: 0, synced: '', plain: ovh.lyrics.trim(), score: 70 });
  }
  return results.sort((a, b) => b.score - a.score);
}

export async function fetchLyricsOnline(item, { quiet = false } = {}) {
  const m = await ensureTrackMeta(item);
  if (!m.title) return null;
  const dur = m.tech?.duration || 0;
  const q = [m.artist, m.title].filter(Boolean).join(' ');
  const cands = await searchLyricsCandidates(q, { title: m.title, artist: m.artist, duration: dur });
  const hit = cands.find((c) => c.score >= 62);
  if (!hit) { if (!quiet) toast(t('mus_lyrics_not_found'), 'info'); return null; }
  const db = musicDB();
  db.lyrics[item.path] = { synced: hit.synced || '', plain: hit.plain || '', translations: db.lyrics[item.path]?.translations || {} };
  saveSoon();
  if (!quiet) toast(t('mus_lyrics_ok'), 'ok');
  if (player.expanded && currentTrack() === item) renderOverlay();
  return db.lyrics[item.path];
}
async function autoFetchLyricsIfMissing(item) {
  const db = musicDB();
  const m = trackMeta(item);
  if (m.lyrics && !db.lyrics[item.path]) {
    const synced = /\[\d{1,2}:\d{2}/.test(m.lyrics);
    db.lyrics[item.path] = { synced: synced ? m.lyrics : '', plain: synced ? '' : m.lyrics, translations: {} };
    saveSoon();
    if (player.expanded) renderOverlay();
    return;
  }
  if (!db.lyrics[item.path] && m.fromTags) fetchLyricsOnline(item, { quiet: true }).catch(() => {});
}

function openLyricsSearchDialog(item, onImported) {
  const m = trackMeta(item);
  const inp = h('input', { class: 'text grow', value: [m.artist, m.title].filter(Boolean).join(' '), placeholder: t('mus_search_ph') });
  const listEl = h('div', { class: 'col gap-sm mus-search-list' });
  const runSearch = async () => {
    const q = inp.value.trim();
    if (!q) return;
    listEl.replaceChildren(h('p', { class: 'muted small' }, t('mus_searching')));
    const cands = await searchLyricsCandidates(q, { title: m.title, artist: m.artist, duration: m.tech?.duration || 0 });
    if (!cands.length) { listEl.replaceChildren(h('p', { class: 'muted small' }, t('mus_lyrics_not_found'))); return; }
    listEl.replaceChildren(...cands.slice(0, 12).map((c) =>
      h('div', { class: 'mus-search-row' },
        h('div', { class: 'grow ellipsis' },
          h('b', { class: 'ellipsis' }, c.title),
          h('small', { class: 'muted ellipsis' }, [c.artist, c.album, c.duration ? fmtDuration(c.duration) : '', c.source].filter(Boolean).join(' · '))),
        h('span', { class: 'badge' }, c.synced ? t('mus_lyr_sync') : t('mus_lyr_full')),
        btn(t('mus_import_btn'), 'download', () => {
          musicDB().lyrics[item.path] = { synced: c.synced, plain: c.plain, translations: {} };
          saveSoon();
          md.close();
          toast(t('mus_lyrics_ok'), 'ok');
          onImported?.();
        }, 'primary xs'))));
  };
  inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') runSearch(); });
  const md = modal({
    title: t('mus_fetch_lyrics'),
    kicker: `${m.title}${m.artist ? ` · ${m.artist}` : ''}`,
    wide: true,
    body: h('div', { class: 'col gap' }, h('div', { class: 'row gap-sm' }, inp, btn(t('search'), 'search', runSearch, 'primary sm')), listEl),
    footer: [
      btn(t('mus_lyrics_edit'), 'pen', () => { md.close(); openLyricsEditor(item, onImported); }, 'ghost'),
      btn(t('close'), '', () => md.close(), 'ghost'),
    ],
  });
  runSearch();
}

function openLyricsEditor(item, onSaved) {
  const db = musicDB();
  const cur = db.lyrics[item.path] || {};
  const ta = h('textarea', { class: 'text mono', rows: 16, placeholder: '[00:12.30] …' }, cur.synced || cur.plain || '');
  const md = modal({
    title: t('mus_lyrics_edit'),
    wide: true,
    body: h('div', { class: 'col gap' }, h('p', { class: 'muted small' }, t('mus_lyrics_edit_hint')), ta),
    footer: [
      btn(t('cancel'), '', () => md.close(), 'ghost'),
      btn(t('save'), 'check', () => {
        const v = ta.value.trim();
        const synced = /\[\d{1,2}:\d{2}/.test(v);
        db.lyrics[item.path] = { synced: synced ? v : '', plain: synced ? '' : v, translations: {} };
        saveSoon();
        md.close();
        onSaved?.();
      }, 'primary'),
    ],
  });
}

// ---------- Cifras: busca, prévia e importação ----------
async function readChordPage(url) {
  const res = await P().fetchPage?.(url, { render: true });
  if (!res?.ok) return { text: '', title: '' };
  let text = res.chords || '';
  if (!text && res.text) text = extractChordsFromHTML(res.text);
  return { text: text || '', title: res.title || '' };
}

function chordPreview(text) {
  return h('pre', { class: 'cs-preview mono' }, text.split(/\r?\n/).slice(0, 80).join('\n'));
}

function openChordSearchDialog(item, onImported) {
  const m = trackMeta(item);
  const inp = h('input', { class: 'text grow', value: [m.artist, m.title].filter(Boolean).join(' '), placeholder: t('mus_search_ph') });
  const listEl = h('div', { class: 'col gap-sm mus-search-list' });
  const prevEl = h('div', { class: 'col gap-sm cs-preview-wrap' }, h('p', { class: 'muted small' }, t('mus_chord_pick_hint')));
  let chosen = null;

  const save = (text, label) => {
    musicDB().chords[item.path] = text;
    saveSoon();
    md.close();
    toast(`${t('mus_chord_imported')}${label ? `: ${label}` : ''}`, 'ok');
    onImported?.();
  };
  const preview = async (url, label, row) => {
    listEl.querySelectorAll('.mus-search-row').forEach((r) => r.classList.remove('on'));
    row?.classList.add('on');
    prevEl.replaceChildren(h('p', { class: 'muted small' }, t('mus_chord_reading')));
    const { text } = await readChordPage(url);
    if (!text || chordSheetScore(text) < 2) {
      chosen = null;
      prevEl.replaceChildren(h('p', { class: 'muted small' }, t('mus_chord_extract_fail')));
      return;
    }
    chosen = { text, label };
    prevEl.replaceChildren(
      h('div', { class: 'row gap-sm' }, h('b', { class: 'grow ellipsis' }, label), btn(t('mus_chord_import'), 'download', () => save(text, label), 'primary sm')),
      chordPreview(text));
  };
  const row = (r, badge) => {
    const el = h('div', { class: 'mus-search-row', onclick: () => preview(r.url, r.title, el) },
      h('div', { class: 'grow ellipsis' }, h('b', { class: 'ellipsis' }, r.title), h('small', { class: 'muted ellipsis' }, r.host || r.url)),
      badge);
    return el;
  };

  const runSearch = async () => {
    const q = inp.value.trim();
    if (!q) return;
    listEl.replaceChildren(h('p', { class: 'muted small' }, t('mus_searching')));
    // 1) Endereços diretos nos principais sites de cifra (artista + título)
    const direct = m.artist && m.title ? directChordURLs(m.artist, m.title) : [];
    const directRows = [];
    await Promise.all(direct.map(async (url) => {
      const { text, title } = await readChordPage(url);
      if (text && chordSheetScore(text) >= 2) directRows.push({ url, title: title || `${m.title} · ${m.artist}`, host: new URL(url).host, text });
    }));
    // 2) Busca aberta na internet
    const res = await P().webSearch?.(`${q} cifra`);
    const hits = rankChordResults(res?.ok ? (res.results || []) : []).filter((x) => !direct.includes(x.url));
    const rows = [
      ...directRows.map((r) => { const el = row(r, h('span', { class: 'badge ok' }, t('mus_chord_direct'))); el.onclick = () => { listEl.querySelectorAll('.mus-search-row').forEach((x) => x.classList.remove('on')); el.classList.add('on'); chosen = r; prevEl.replaceChildren(h('div', { class: 'row gap-sm' }, h('b', { class: 'grow ellipsis' }, r.title), btn(t('mus_chord_import'), 'download', () => save(r.text, r.title), 'primary sm')), chordPreview(r.text)); }; return el; }),
      ...hits.map((r) => row(r, r.audioOnly ? h('span', { class: 'badge warn' }, t('mus_chord_no_text')) : r.textSite ? h('span', { class: 'badge' }, t('mus_chord_text_ok')) : null)),
    ];
    if (!rows.length) { listEl.replaceChildren(h('p', { class: 'muted small' }, t('mus_no_results'))); return; }
    listEl.replaceChildren(...rows);
    rows[0].click();
  };
  inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') runSearch(); });
  const md = modal({
    title: t('mus_search_cifra'),
    kicker: `${m.title}${m.artist ? ` · ${m.artist}` : ''}`,
    wide: true,
    body: h('div', { class: 'col gap' },
      h('div', { class: 'row gap-sm' }, inp, btn(t('search'), 'search', runSearch, 'primary sm')),
      h('div', { class: 'cs-search-grid' }, listEl, prevEl)),
    footer: [
      btn(t('mus_paste_cifra'), 'pen', () => { md.close(); openChordEditor(item, onImported); }, 'ghost'),
      btn(t('close'), '', () => md.close(), 'ghost'),
      btn(t('mus_chord_import'), 'download', () => { if (chosen) save(chosen.text, chosen.label || chosen.title); }, 'primary'),
    ],
  });
  runSearch();
}

// Detecta os acordes no próprio áudio e monta a cifra sobre a letra sincronizada.
async function detectChordsFor(item) {
  const b = busy(t('cdt_working'), t('cdt_reading'));
  try {
    const SR = 16000;
    let pcm = null;
    if (P()?.audio?.pcm) {
      const r = await P().audio.pcm(item.path, SR).catch(() => null);
      const bytes = r?.data || r;
      if (bytes && bytes.byteLength > 16) {
        const buf = bytes.buffer ? bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) : bytes;
        const i16 = new Int16Array(buf, 0, Math.floor(buf.byteLength / 2));
        pcm = new Float32Array(i16.length);
        for (let i = 0; i < i16.length; i++) pcm[i] = i16[i] / 32768;
      }
    }
    if (!pcm) {
      const ab = await (await fetch(P().mediaURL(item.path))).arrayBuffer();
      const audio = await new OfflineAudioContext(1, 1, SR).decodeAudioData(ab);
      pcm = new Float32Array(audio.length);
      for (let c = 0; c < audio.numberOfChannels; c++) { const d = audio.getChannelData(c); for (let i = 0; i < d.length; i++) pcm[i] += d[i] / audio.numberOfChannels; }
    }
    b.update(t('cdt_working'), t('cdt_listening'));
    await new Promise((r) => setTimeout(r, 30));
    const { detectChords, buildChordSheet } = await import('./chord-engine.js');
    const { chords, key } = detectChords(pcm, SR, { onProgress: (p) => b.progress(p) });
    if (!chords.length) { toast(t('cdt_none'), 'info'); return; }
    b.update(t('cdt_working'), t('cdt_lyrics'));
    const db = musicDB();
    let lyr = db.lyrics[item.path];
    if (!lyr?.synced && !lyr?.plain) lyr = await fetchLyricsOnline(item, { quiet: true }).catch(() => null);
    let lines = lyr?.synced ? parseLRC(lyr.synced) : [];
    let approx = false;
    if (!lines.length && lyr?.plain) {
      // Só letra simples: distribui as linhas entre o primeiro e o último acorde.
      const plain = lyr.plain.split(/\r?\n/);
      const t0 = chords[0].t, t1 = chords[chords.length - 1].end;
      const step = (t1 - t0) / Math.max(1, plain.length);
      lines = plain.map((text, i) => ({ time: t0 + i * step, text }));
      approx = true;
    }
    const m = trackMeta(item);
    let text = buildChordSheet(chords, lines, { title: [m.title, m.artist].filter(Boolean).join(' — '), key });
    if (approx) text = `${t('cdt_approx')}\n${text}`;
    b.done();
    b.done = () => {};
    CS.openChordEditorWindow({
      title: `${t('cdt_review')} · ${m.title || ''}`,
      text,
      renderPreview: (txt) => { const { linesEl, dictRow } = renderChordSheetDOM(txt, 0, item.path); return h('div', { class: 'col gap-sm' }, dictRow, linesEl); },
      onSave: (txt) => { db.chords[item.path] = txt; saveSoon(); toast(t('mus_chord_saved'), 'ok'); if (player.expanded) renderOverlay(); },
    });
  } catch (e) {
    toast(`${t('cdt_fail')}: ${e?.message || e}`, 'error', 6000);
  } finally { b.done(); }
}

function openChordEditor(item, onSaved) {
  const db = musicDB();
  const m = trackMeta(item);
  CS.openChordEditorWindow({
    title: `${t('mus_paste_cifra')} · ${m.title || ''}`,
    text: db.chords[item.path] || '',
    renderPreview: (txt) => {
      if (!txt.trim()) return h('p', { class: 'muted small' }, t('mus_chords_empty'));
      const { linesEl, dictRow } = renderChordSheetDOM(txt, 0, item.path);
      return h('div', { class: 'col gap-sm' }, dictRow, linesEl);
    },
    onSave: (txt) => { db.chords[item.path] = txt; saveSoon(); toast(t('mus_chord_saved'), 'ok'); onSaved?.(); },
  });
}

async function translateLyrics(item) {
  const db = musicDB();
  const entry = db.lyrics[item.path];
  if (!entry || (!entry.synced && !entry.plain)) { toast(t('mus_lyrics_not_found'), 'info'); return; }
  const targetLang = lang();
  if (entry.translations?.[targetLang]) { player.showTranslation = !player.showTranslation; renderOverlay(); return; }
  const lines = entry.synced ? parseLRC(entry.synced).map((x) => x.text) : entry.plain.split(/\r?\n/).filter(Boolean);
  if (!lines.length) return;
  toast(t('mus_translating'), 'info', 2500);
  const translated = [];
  for (let i = 0; i < lines.length; i += 8) {
    const chunk = lines.slice(i, i + 8);
    const joined = chunk.join('\n');
    const res = await fetchJSON(`https://api.mymemory.translated.net/get?q=${encodeURIComponent(joined)}&langpair=${encodeURIComponent(`autodetect|${targetLang}`)}`);
    const parts = (res?.responseData?.translatedText || joined).split('\n');
    for (let k = 0; k < chunk.length; k++) translated.push(parts[k] || chunk[k]);
  }
  entry.translations ||= {};
  entry.translations[targetLang] = translated;
  saveSoon();
  player.showTranslation = true;
  toast(t('mus_translated_ok'), 'ok');
  if (player.expanded) renderOverlay();
}

// ---------- Capa em alta resolução para a tela cheia ----------
async function loadFullCover(tr) {
  try {
    const m = trackMeta(tr);
    if (!m.cover || !m.cover.startsWith('data:')) return;
    const fs = P().fs;
    const head = fs.readHead ? await fs.readHead(tr.path, 2 * 1024 * 1024) : null;
    if (!head || currentTrack() !== tr) return;
    const full = readAudioMeta(head, tr.name, tr.path, tr.size || head.length);
    if (full.cover && full.cover.length > m.cover.length) {
      player.fullCover = full.cover;
      const img = $('#music-overlay .ov-cover');
      if (img && img.tagName === 'IMG') img.src = full.cover;
    }
  } catch { /* fica a capa reduzida */ }
}

// ---------- Selo de qualidade ----------
export function qualityBadge(item, cls = '') {
  const q = quality(item);
  if (!q.label) return null;
  return h('span', { class: `q-badge ${q.hires ? 'hires' : q.lossless ? 'lossless' : 'lossy'} ${cls}`, title: q.hires ? t('mus_hires') : q.lossless ? t('mus_lossless') : t('mus_lossy') }, q.label);
}
function updateQualityBadges() {
  const sp = Eng.signalPath();
  const el = $('#music-bar .mb-path');
  if (el) {
    el.className = `mb-path ${sp.transparent ? 'ok' : ''}`;
    el.textContent = Eng.settings.hifi ? 'Hi-Fi' : sp.transparent ? '•' : '';
    el.title = pathText(sp);
  }
}
function pathText(sp) {
  const parts = [];
  if (sp.fileRate) parts.push(`${sp.codec || ''} ${sp.bits ? `${sp.bits} bits / ` : ''}${(sp.fileRate / 1000).toFixed(1)} kHz`.trim());
  parts.push(sp.resampled ? t('mus_resampled', `${(sp.ctxRate / 1000).toFixed(1)} kHz`) : `${(sp.ctxRate / 1000 || 0).toFixed(1)} kHz`);
  parts.push(sp.transparent ? t('mus_bitperfect') : `${t('mus_processed')}: ${sp.steps.map((s) => t(`mus_step_${s}`)).join(', ')}`);
  return parts.join(' → ');
}

// ---------- Mini-player persistente (#music-bar) ----------
let barProg = null, barTime = null;

// ---------- Mini player flutuante (arrastável, posição salva) ----------
const MINI_KEY = 'gcp-music-mini-pos';
let miniDrag = null;
function miniBounds() {
  const sb = document.getElementById('statusbar');
  const sbH = sb && sb.offsetParent ? sb.getBoundingClientRect().height : 0;
  return { w: window.innerWidth, h: window.innerHeight - sbH };
}
function placeMini(bar) {
  let pos = null;
  try { pos = JSON.parse(localStorage.getItem(MINI_KEY) || 'null'); } catch { pos = null; }
  requestAnimationFrame(() => {
    const r = bar.getBoundingClientRect();
    const b = miniBounds();
    const x = pos ? pos.x : b.w - r.width - 14;
    const y = pos ? pos.y : b.h - r.height - 12;
    bar.style.right = 'auto'; bar.style.bottom = 'auto';
    bar.style.left = `${Math.max(6, Math.min(b.w - r.width - 6, x))}px`;
    bar.style.top = `${Math.max(6, Math.min(b.h - r.height - 6, y))}px`;
  });
  if (bar.dataset.drag) return;
  bar.dataset.drag = '1';
  bar.addEventListener('pointerdown', (e) => {
    if (!bar.classList.contains('collapsed') || e.button !== 0 || e.target.closest('button,input,a')) return;
    const r = bar.getBoundingClientRect();
    miniDrag = { dx: e.clientX - r.left, dy: e.clientY - r.top, id: e.pointerId, moved: false };
    bar.setPointerCapture(e.pointerId);
    bar.classList.add('dragging');
  });
  bar.addEventListener('pointermove', (e) => {
    if (!miniDrag || e.pointerId !== miniDrag.id) return;
    const r = bar.getBoundingClientRect();
    const b = miniBounds();
    miniDrag.moved = true;
    bar.style.left = `${Math.max(6, Math.min(b.w - r.width - 6, e.clientX - miniDrag.dx))}px`;
    bar.style.top = `${Math.max(6, Math.min(b.h - r.height - 6, e.clientY - miniDrag.dy))}px`;
  });
  const end = (e) => {
    if (!miniDrag || e.pointerId !== miniDrag.id) return;
    bar.classList.remove('dragging');
    if (miniDrag.moved) { try { localStorage.setItem(MINI_KEY, JSON.stringify({ x: parseFloat(bar.style.left), y: parseFloat(bar.style.top) })); } catch { /* ok */ } }
    miniDrag = null;
  };
  bar.addEventListener('pointerup', end);
  bar.addEventListener('pointercancel', end);
}
if (typeof window !== 'undefined' && window.addEventListener) window.addEventListener('resize', () => { const bar = $('#music-bar'); if (bar && bar.classList.contains('collapsed') && !bar.hidden) placeMini(bar); });

// ---------- Destacar: janela própria, sempre visível, que vai para qualquer tela ----------
const canPopout = () => typeof window !== 'undefined' && !!window.prisma?.mini;
let miniWired = false, lastMiniPush = 0;
function wireMini() {
  if (miniWired || !canPopout()) return;
  miniWired = true;
  window.prisma.mini.onCmd((c) => {
    if (!c) return;
    if (c.cmd === 'toggle') toggleMusicPlay();
    else if (c.cmd === 'next') stepTrack(1);
    else if (c.cmd === 'prev') stepTrack(-1);
    else if (c.cmd === 'seek') { const d = Eng.duration(); if (d) Eng.seek(Math.max(0, Math.min(1, +c.value || 0)) * d); }
    else if (c.cmd === 'ready') pushMiniState(true);
    else if (c.cmd === 'dock') { player.popout = false; renderBars(); }
    else if (c.cmd === 'expand') { setPopout(false); openExpandedPlayer(); }
  });
  window.prisma.mini.onClosed(() => { if (player.popout) { player.popout = false; renderBars(); } });
}
// Comandos de mídia vindos da bandeja do sistema e da janela destacada.
if (typeof window !== 'undefined') queueMicrotask(() => wireMini());
export async function setPopout(on) {
  if (!canPopout()) return;
  wireMini();
  if (on) {
    player.popout = true;
    await window.prisma.mini.open();
    renderBars();
    pushMiniState(true);
  } else {
    player.popout = false;
    window.prisma.mini.close();
    renderBars();
  }
}
function pushMiniState(force = false) {
  if (!player.popout || !canPopout()) return;
  const now = performance.now();
  if (!force && now - lastMiniPush < 240) return;
  lastMiniPush = now;
  const tr = currentTrack();
  if (!tr) { window.prisma.mini.state({ empty: true }); return; }
  const m = trackMeta(tr);
  const cover = player.fullCover || m.cover || '';
  window.prisma.mini.state({
    title: m.title, artist: [m.artist, m.album].filter(Boolean).join(' — ') || tr.name,
    cover: /^(data:|prisma:|https?:)/.test(cover) ? cover : '',
    paused: Eng.isPaused(), cur: Eng.currentTime(), dur: Eng.duration(),
    labels: { play: t('play'), pause: t('pause'), next: t('next'), prev: t('previous'), back: t('mus_popin'), expand: t('mus_expand') },
  });
}
export function setBarCollapsed(on) {
  player.barCollapsed = !!on;
  try { localStorage.setItem('gcp-music-bar-collapsed', on ? '1' : ''); } catch { /* sem armazenamento */ }
  renderBars();
}
export function renderBars() {
  if (player.barCollapsed === undefined) { try { player.barCollapsed = localStorage.getItem('gcp-music-bar-collapsed') === '1'; } catch { player.barCollapsed = false; } }
  const bar = $('#music-bar');
  if (!bar) return;
  const tr = currentTrack();
  if (!tr) { bar.hidden = true; bar.replaceChildren(); return; }
  const m = trackMeta(tr);
  const paused = Eng.isPaused();
  const loading = Eng.isLoading();
  const cur = Eng.currentTime(), dur = Eng.duration();
  barProg = h('input', {
    type: 'range', class: 'mb-seek', min: 0, max: 1000, value: dur ? Math.round((cur / dur) * 1000) : 0,
    onchange: (e) => { const d = Eng.duration(); if (d) Eng.seek((+e.target.value / 1000) * d); },
  });
  barTime = h('span', { class: 'mono small muted mb-time' }, `${fmtDuration(cur)} / ${fmtDuration(dur)}`);
  const fav = isFavorite(tr.path);
  const nextUp = player.queue[nextIndex()];
  bar.classList.toggle('collapsed', !!player.barCollapsed);
  if (player.popout) { bar.hidden = true; bar.replaceChildren(); pushMiniState(true); return; }
  if (player.barCollapsed) {
    bar.replaceChildren(
      h('span', { class: 'mb-grip', title: t('mus_mini_drag') }, iconEl('grip', 12)),
      h('button', { class: 'mb-mini-cover', type: 'button', title: t('mus_expand'), onclick: () => openExpandedPlayer() },
        m.cover ? h('img', { src: m.cover, alt: '' }) : iconEl('music', 18)),
      h('div', { class: 'mb-mini-meta' }, h('b', { class: 'ellipsis' }, m.title), h('small', { class: 'muted ellipsis' }, m.artist || ''), barTime),
      iconBtn('skipBack', t('previous'), () => stepTrack(-1), 'xs'),
      h('button', { class: `btn primary xs mb-play ${loading ? 'loading' : ''}`, title: paused ? t('play') : t('pause'), onclick: () => toggleMusicPlay() }, iconEl(loading ? 'refresh' : paused ? 'play' : 'pause', 14)),
      iconBtn('skipForward', t('next'), () => stepTrack(1), 'xs'),
      canPopout() ? iconBtn('external', t('mus_popout'), () => setPopout(true), 'xs') : null,
      iconBtn('chevronUp', t('mus_bar_show'), () => setBarCollapsed(false), 'xs'),
      iconBtn('x', t('mus_bar_close'), () => stopPlayer(), 'xs'),
      h('div', { class: 'mb-mini-prog' }, h('i', { style: { width: `${dur ? Math.min(100, (cur / dur) * 100) : 0}%` } })));
    placeMini(bar);
    bar.hidden = false;
    return;
  }
  bar.style.left = ''; bar.style.top = ''; bar.style.right = ''; bar.style.bottom = '';
  bar.replaceChildren(
    h('div', { class: 'mb-track', onclick: () => openExpandedPlayer() },
      m.cover ? h('img', { class: 'mb-cover', src: m.cover, alt: '' }) : h('span', { class: 'mb-cover empty' }, iconEl('music', 18)),
      h('div', { class: 'mb-meta' },
        h('b', { class: 'ellipsis' }, m.title),
        h('small', { class: 'muted ellipsis' }, [m.artist, m.album].filter(Boolean).join(' — ') || tr.name),
        h('span', { class: 'row gap-xs' }, qualityBadge(tr, 'xs'), h('span', { class: 'mb-path' })))),
    iconBtn('heart', t('mus_favorite'), () => toggleFavorite([tr.path]), `xs mb-fav ${fav ? 'on' : ''}`),
    h('div', { class: 'mb-center' },
      h('div', { class: 'row gap-sm center' },
        iconBtn('shuffle', t('mus_shuffle'), () => toggleShuffle(), `xs ${player.shuffle ? 'on' : ''}`),
        iconBtn('skipBack', t('previous'), () => stepTrack(-1), 'sm'),
        h('button', { class: `btn primary sm mb-play ${loading ? 'loading' : ''}`, title: paused ? t('play') : t('pause'), onclick: () => toggleMusicPlay() }, iconEl(loading ? 'refresh' : paused ? 'play' : 'pause', 16)),
        iconBtn('skipForward', nextUp && nextUp !== tr ? `${t('next')}: ${trackMeta(nextUp).title}` : t('next'), () => stepTrack(1), 'sm'),
        h('button', { class: `ibtn xs ${player.repeat !== 'off' ? 'on' : ''} mb-repeat`, title: `${t('mus_repeat')}: ${t(`mus_repeat_${player.repeat}`)}`, onclick: () => cycleRepeat() }, iconEl('repeat', 14), player.repeat === 'one' ? h('i', { class: 'rep1' }, '1') : null)),
      h('div', { class: 'row gap-sm mb-prog-row' }, barProg, barTime)),
    h('div', { class: 'mb-right' },
      btn(t('mus_karaoke'), 'mic', () => setKaraokeOn(!karaokeActive()), `${karaokeActive() ? 'primary' : 'ghost'} xs`),
      btn(t('mus_chords'), 'music', () => { player.tab = 'chords'; openExpandedPlayer(); }, 'ghost xs mb-hide-sm'),
      iconBtn('list', `${t('mus_queue')} (${player.queue.length})`, () => { player.tab = 'queue'; openExpandedPlayer(); }, 'sm'),
      iconBtn('sliders', t('mus_eq'), () => { player.tab = 'audio'; openExpandedPlayer(); }, `sm ${Eng.settings.eqOn && !Eng.settings.hifi ? 'on' : ''}`),
      h('input', { type: 'range', class: 'mb-vol', min: 0, max: 100, value: Math.round(Eng.settings.volume * 100), title: t('vid_volume'), oninput: (e) => { Eng.setVolume(+e.target.value / 100); }, onchange: () => savePrefs() }),
      iconBtn('maximize', t('mus_expand'), () => openExpandedPlayer(), 'sm'),
      canPopout() ? iconBtn('external', t('mus_popout'), () => setPopout(true), 'xs') : null,
      iconBtn('chevronDown', t('mus_bar_hide'), () => setBarCollapsed(true), 'xs'),
      iconBtn('x', t('mus_bar_close'), () => stopPlayer(), 'xs')));
  bar.hidden = false;
  updateQualityBadges();
}

// ---------- Player expandido (#music-overlay) ----------
let activeLyricIdx = -1;
function syncLyrics(cur, tr) {
  const entry = musicDB().lyrics[tr.path];
  if (!entry?.synced) return;
  const lines = parseLRC(entry.synced);
  let idx = -1;
  for (let i = 0; i < lines.length; i++) if (cur >= lines[i].time - 0.15) idx = i; else break;
  if (idx === activeLyricIdx) return;
  activeLyricIdx = idx;
  const els = $('#music-overlay')?.querySelectorAll('.lyr-line');
  if (!els) return;
  els.forEach((el, k) => { el.classList.toggle('active', k === idx); el.classList.toggle('past', k < idx); });
  if (idx >= 0 && player.lyricView === 'sync') els[idx]?.scrollIntoView({ behavior: 'smooth', block: 'center' });
}
function syncChordScroll(cur, dur) {
  const box = $('#music-overlay .cs-scroll');
  if (!box || !dur) return;
  const lead = Math.min(12, dur * 0.06);
  const p = Math.max(0, Math.min(1, (cur - lead) / Math.max(1, dur - lead * 2)));
  const target = p * (box.scrollHeight - box.clientHeight);
  box.scrollTop += (target - box.scrollTop) * 0.25;
}

export function openExpandedPlayer(tab) {
  if (!currentTrack()) return;
  if (tab) player.tab = tab;
  const was = player.expanded;
  player.expanded = true;
  renderOverlay();
  if (!was) { const ov = $('#music-overlay'); onBack(null, () => { if (!player.expanded || ov?.hidden) return false; closeExpandedPlayer(); return true; }); }
}
export function closeExpandedPlayer() {
  CS.hideChordHover();
  player.expanded = false;
  stopChordAutoScroll();
  if (player.vizRaf) { cancelAnimationFrame(player.vizRaf); player.vizRaf = 0; }
  const ov = $('#music-overlay');
  if (ov) { ov.replaceChildren(); ov.hidden = true; }
}
export const isExpanded = () => player.expanded;

// Modo "Editar" da música: abre a faixa no editor do Estúdio de Áudio.
export function openTrackEditor(tr = currentTrack()) {
  if (!tr) return;
  closeExpandedPlayer();
  if (isPlaying()) toggleMusicPlay();
  import('./audio-studio.js').then((A) => A.openAudioStudio({
    file: tr, tab: 'edit',
    onSaved: (dest) => window.dispatchEvent(new CustomEvent('gcp-add-folder', { detail: { path: String(dest).replace(/[\\/][^\\/]*$/, ''), refresh: true } })),
  }));
}

function stopChordAutoScroll() {
  player.autoScroll = false;
  if (player.scrollRaf) { cancelAnimationFrame(player.scrollRaf); player.scrollRaf = 0; }
}
function startChordAutoScroll(box) {
  stopChordAutoScroll();
  player.autoScroll = true;
  let last = performance.now();
  const step = (now) => {
    if (!player.autoScroll || !box.isConnected) return;
    const dt = (now - last) / 1000;
    last = now;
    box.scrollTop += player.scrollSpeed * dt;
    player.scrollRaf = requestAnimationFrame(step);
  };
  player.scrollRaf = requestAnimationFrame(step);
}

function showChordPopover(chordName, path) {
  CS.openChordPopover(chordName, { db: musicDB(), path, save: saveSoon, onChange: () => { if (player.tab === 'chords') renderOverlay(); } });
}

function simplifyChord(name) {
  const m = /^([A-G](?:#|b)?)(m(?!aj))?/.exec(name);
  if (!m) return name;
  const bass = /\/([A-G](?:#|b)?)$/.exec(name);
  return `${m[1]}${m[2] ? 'm' : ''}${bass ? `/${bass[1]}` : ''}`;
}

function renderChordSheetDOM(rawText, semis, path = player.queue[player.index]?.path) {
  // Capotraste: as formas mostradas ficam abaixo do tom real.
  const shown = transposeChordSheet(rawText, semis - player.chordCapo);
  const used = new Set();
  const lines = shown.split(/\r?\n/).map((line) => {
    if (!isChordLine(line)) return h('div', { class: 'cs-line' }, line || ' ');
    const frag = document.createDocumentFragment();
    let last = 0;
    CHORD_RE.lastIndex = 0;
    let mm;
    while ((mm = CHORD_RE.exec(line))) {
      if (mm.index > last) frag.append(document.createTextNode(line.slice(last, mm.index)));
      const name = player.chordSimple ? simplifyChord(mm[1]) : mm[1];
      used.add(name);
      const chBtn = h('button', { class: 'cs-chord', type: 'button', 'aria-label': `${name} — ${t('mus_chord_click')}`, onclick: () => showChordPopover(name, path) }, name);
      CS.bindChordHover(chBtn, name, { db: musicDB(), path });
      frag.append(chBtn);
      last = mm.index + mm[1].length;
    }
    if (last < line.length) frag.append(document.createTextNode(line.slice(last)));
    return h('div', { class: 'cs-line chords' }, frag);
  });
  const dictRow = used.size ? h('div', { class: 'cs-dict-row' },
    [...used].slice(0, 32).map((ch) => { const svg = CS.diagramFor(ch, { db: musicDB(), path }); return svg ? h('div', { class: 'cs-dict-card', html: svg, title: t('cd_click_variations'), onclick: () => showChordPopover(ch, path) }) : null; })) : null;
  return { linesEl: h('div', { class: `cs-sheet mono ${player.chordCols ? 'cols' : ''}`, style: { fontSize: `${player.chordFont}px` } }, lines), dictRow };
}

function startVisualizer(canvas) {
  if (player.vizRaf) cancelAnimationFrame(player.vizRaf);
  let data = null;
  const draw = () => {
    if (!player.expanded || !canvas.isConnected) return;
    const x = canvas.getContext('2d');
    const dpr = window.devicePixelRatio || 1;
    const w = canvas.clientWidth * dpr, h0 = canvas.clientHeight * dpr;
    if (canvas.width !== w) canvas.width = w;
    if (canvas.height !== h0) canvas.height = h0;
    x.clearRect(0, 0, w, h0);
    const an = Eng.analyser();
    if (an) {
      if (!data || data.length !== an.frequencyBinCount) data = new Uint8Array(an.frequencyBinCount);
      an.getByteFrequencyData(data);
      // Barras em escala logarítmica (graves à esquerda), estilo analisador de estúdio
      const bars = 48;
      const bw = w / bars;
      const accent = getComputedStyle(document.body).getPropertyValue('--accent').trim() || '#4dabf7';
      const n = data.length;
      for (let i = 0; i < bars; i++) {
        const a = Math.floor(Math.pow(n, i / bars)), b = Math.max(a + 1, Math.floor(Math.pow(n, (i + 1) / bars)));
        let v = 0;
        for (let k = a; k < b && k < n; k++) v = Math.max(v, data[k]);
        const val = v / 255;
        const bh = Math.max(2 * dpr, val * (h0 - 4));
        x.fillStyle = accent;
        x.globalAlpha = 0.3 + val * 0.7;
        x.fillRect(i * bw + 1, h0 - bh, Math.max(1, bw - 2), bh);
      }
      x.globalAlpha = 1;
    }
    player.vizRaf = requestAnimationFrame(draw);
  };
  player.vizRaf = requestAnimationFrame(draw);
}

function updateOverlayTransport() {
  if (!player.expanded) return;
  const b = $('#music-overlay .ov-play');
  if (b) b.replaceChildren(iconEl(Eng.isPaused() ? 'play' : 'pause', 22));
  const r = $('#music-overlay .ov-repeat');
  if (r) { r.classList.toggle('on', player.repeat !== 'off'); r.title = `${t('mus_repeat')}: ${t(`mus_repeat_${player.repeat}`)}`; }
}

function practiceBox(tr) {
  const s = Eng.settings;
  const ab = player.loopA !== null && player.loopB !== null;
  return h('div', { class: 'sto-card karaoke-box' },
    h('div', { class: 'row gap-sm' }, iconEl('mic', 16), h('b', { class: 'grow' }, t('mus_karaoke_mode')),
      btn(karaokeActive() ? t('mus_karaoke_on') : t('mus_karaoke_off'), 'mic', () => setKaraokeOn(!karaokeActive()), `${karaokeActive() ? 'primary' : 'ghost'} xs`)),
    player.useStem
      ? h('small', { class: 'muted' }, t('mus_karaoke_hd_active'))
      : h('div', { class: 'col gap-xs' },
        h('div', { class: 'row gap-sm wrap' }, h('span', { class: 'small muted' }, t('mus_karaoke_method')),
          segmented([{ value: 'smart', label: t('mus_karaoke_smart') }, { value: 'max', label: t('mus_karaoke_max') }], s.kMode || 'smart', (v) => { Eng.setKaraoke({ kMode: v }); savePrefs(); renderOverlay(); }, 'xs')),
        h('small', { class: 'muted' }, t(s.kMode === 'max' ? 'mus_karaoke_max_hint' : 'mus_karaoke_smart_hint')),
        slider({ label: t('mus_vocal_cut'), min: 0, max: 100, value: Math.round(s.kStrength * 100), reset: 95, format: (v) => `${v}%`, onInput: (v) => Eng.setKaraoke({ kStrength: v / 100 }), onChange: () => savePrefs() }),
        slider({ label: t('mus_guide_vocal'), min: 0, max: 100, value: Math.round(s.kGuide * 100), reset: 0, format: (v) => `${v}%`, onInput: (v) => Eng.setKaraoke({ kGuide: v / 100 }), onChange: () => savePrefs() }),
        slider({ label: t('mus_preserve_instr'), min: 0, max: 100, value: Math.round(s.kPreserve * 100), reset: 50, format: (v) => `${v}%`, onInput: (v) => Eng.setKaraoke({ kPreserve: v / 100 }), onChange: () => savePrefs() })),
    h('div', { class: 'row gap-sm wrap' },
      btn(karaokeCache.has(tr.path) ? t('mus_karaoke_reprocess') : t('mus_karaoke_hd_btn'), 'sparkles', () => runKaraokeHD(tr, false), 'primary xs'),
      P().audio?.separateAI ? btn(t('mus_karaoke_ai_btn'), 'zap', () => runKaraokeHD(tr, true), 'ghost xs') : null,
      karaokeCache.get(tr.path)?.wavBytes ? btn(t('mus_save_inst'), 'download', () => saveStem(tr, 'inst'), 'ghost xs') : null,
      karaokeCache.get(tr.path)?.vocalsWavBytes ? btn(t('mus_save_vocals'), 'download', () => saveStem(tr, 'voc'), 'ghost xs') : null),
    h('div', { class: 'row gap-sm wrap practice-row' },
      h('span', { class: 'small muted' }, t('mus_key_shift')),
      iconBtn('minus', '-1', () => { Eng.setKaraoke({ semitones: Math.max(-6, s.semitones - 1) }); renderOverlay(); }, 'xs'),
      h('span', { class: 'badge' }, s.semitones > 0 ? `+${s.semitones}` : String(s.semitones)),
      iconBtn('plus', '+1', () => { Eng.setKaraoke({ semitones: Math.min(6, s.semitones + 1) }); renderOverlay(); }, 'xs'),
      h('span', { class: 'small muted' }, t('mus_tempo')),
      h('select', { class: 'sel xs', onchange: (e) => Eng.setTempo(+e.target.value) },
        [0.5, 0.6, 0.7, 0.75, 0.8, 0.85, 0.9, 0.95, 1, 1.05, 1.1, 1.2, 1.25].map((v) => h('option', { value: v, selected: Math.abs(v - s.tempo) < 0.001 }, `${Math.round(v * 100)}%`)))),
    h('div', { class: 'row gap-sm wrap practice-row' },
      h('span', { class: 'small muted' }, t('mus_ab_loop')),
      btn(player.loopA !== null ? `A ${fmtDuration(player.loopA)}` : t('mus_ab_set_a'), '', () => { player.loopA = Eng.currentTime(); if (player.loopB !== null && player.loopB <= player.loopA) player.loopB = null; renderOverlay(); }, `${player.loopA !== null ? 'primary' : 'ghost'} xs`),
      btn(player.loopB !== null ? `B ${fmtDuration(player.loopB)}` : t('mus_ab_set_b'), '', () => { const c = Eng.currentTime(); if (player.loopA !== null && c > player.loopA + 0.5) { player.loopB = c; Eng.seek(player.loopA); } renderOverlay(); }, `${player.loopB !== null ? 'primary' : 'ghost'} xs`),
      ab || player.loopA !== null ? iconBtn('x', t('mus_ab_clear'), () => { player.loopA = player.loopB = null; renderOverlay(); }, 'xs') : null));
}

async function saveStem(tr, kind) {
  const st = karaokeCache.get(tr.path);
  const bytes = kind === 'voc' ? st?.vocalsWavBytes : st?.wavBytes;
  if (!bytes) return;
  const suffix = kind === 'voc' ? '-voz.wav' : '-instrumental.wav';
  const dest = await P().fs.save({ title: t('save'), defaultPath: tr.path.replace(/\.[^.]+$/, suffix), filters: [{ name: 'WAV', extensions: ['wav'] }] });
  if (dest) { await P().fs.write(dest, bytes); toast(t('saved'), 'ok'); }
}

function lyricsPane(tr) {
  const lyr = musicDB().lyrics[tr.path];
  const transArr = lyr?.translations?.[lang()] || null;
  const syncedLines = lyr?.synced ? parseLRC(lyr.synced) : [];
  const plainLines = !syncedLines.length && lyr?.plain ? lyr.plain.split(/\r?\n/) : [];
  activeLyricIdx = -1;
  return h('div', { class: 'ov-pane' },
    h('div', { class: 'row gap-sm wrap' },
      btn(t('mus_fetch_lyrics'), 'search', () => openLyricsSearchDialog(tr, () => renderOverlay()), 'primary xs'),
      btn(t('mus_translate'), 'globe', () => translateLyrics(tr), `${player.showTranslation && transArr ? 'primary' : 'ghost'} xs`),
      btn(t('mus_lyrics_edit'), 'pen', () => openLyricsEditor(tr, () => renderOverlay()), 'ghost xs'),
      syncedLines.length ? segmented([{ value: 'sync', label: t('mus_lyr_sync') }, { value: 'full', label: t('mus_lyr_full') }], player.lyricView, (v) => { player.lyricView = v; renderOverlay(); }, 'sm') : null),
    syncedLines.length ? h('div', { class: `lyr-box ${player.lyricView}` }, syncedLines.map((ln, idx) =>
      h('button', { class: 'lyr-line', onclick: () => Eng.seek(ln.time) },
        h('span', { class: 'lyr-orig' }, ln.text || '♪'),
        player.showTranslation && transArr?.[idx] ? h('small', { class: 'lyr-tr' }, transArr[idx]) : null)))
      : plainLines.length ? h('div', { class: 'lyr-box full' }, plainLines.map((ln, idx) =>
        h('div', { class: 'lyr-line static' }, h('span', { class: 'lyr-orig' }, ln || ' '), player.showTranslation && transArr?.[idx] ? h('small', { class: 'lyr-tr' }, transArr[idx]) : null)))
        : h('div', { class: 'lib-empty' }, iconEl('mic', 28), h('p', {}, t('mus_lyrics_empty'))));
}

function chordsPane(tr) {
  const db = musicDB();
  const chordTxt = db.chords[tr.path] || '';
  const sheetWrap = h('div', { class: 'cs-scroll' });
  if (chordTxt) {
    const { linesEl, dictRow } = renderChordSheetDOM(chordTxt, player.chordTranspose, tr.path);
    sheetWrap.append(...[dictRow, linesEl].filter(Boolean));
  } else sheetWrap.append(h('div', { class: 'lib-empty' }, iconEl('music', 28), h('p', {}, t('mus_chords_empty')),
    btn(t('cdt_detect'), 'sparkles', () => detectChordsFor(tr), 'primary sm', t('cdt_detect_hint'))));
  const autoBtn = btn(t('mus_autoscroll'), 'play', () => {
    if (player.autoScroll) { stopChordAutoScroll(); autoBtn.classList.remove('primary'); autoBtn.classList.add('ghost'); }
    else { player.chordSync = false; startChordAutoScroll(sheetWrap); autoBtn.classList.add('primary'); autoBtn.classList.remove('ghost'); }
  }, 'ghost xs');
  const exportTxt = async () => {
    const m = trackMeta(tr);
    const text = `${m.title}${m.artist ? ` — ${m.artist}` : ''}\n${player.chordTranspose ? `(${player.chordTranspose > 0 ? '+' : ''}${player.chordTranspose})\n` : ''}\n${transposeChordSheet(chordTxt, player.chordTranspose)}`;
    const dest = await P().fs.save({ title: t('mus_chord_export'), defaultPath: tr.path.replace(/\.[^.]+$/, ' - cifra.txt'), filters: [{ name: 'Texto', extensions: ['txt'] }] });
    if (dest) { await P().fs.write(dest, new TextEncoder().encode(text)); toast(t('saved'), 'ok'); }
  };
  const key = (() => { CHORD_RE.lastIndex = 0; const lines = chordTxt.split(/\r?\n/).filter(isChordLine); const mm = lines.length ? CHORD_RE.exec(lines[0]) : null; return mm ? transposeChord(mm[1], player.chordTranspose) : ''; })();
  return h('div', { class: 'ov-pane' },
    h('div', { class: 'row gap-sm wrap' },
      btn(t('mus_search_cifra'), 'search', () => openChordSearchDialog(tr, () => renderOverlay()), 'primary xs'),
      btn(t('mus_import_cifra'), 'upload', async () => {
        const files = await P().fs.open({ title: t('mus_import_cifra'), extensions: ['txt', 'pro', 'cho', 'crd', 'chopro'] });
        if (!files?.[0]) return;
        db.chords[tr.path] = new TextDecoder('utf-8').decode(await P().fs.read(files[0]));
        saveSoon();
        renderOverlay();
      }, 'ghost xs'),
      btn(chordTxt ? t('mus_chord_edit') : t('mus_paste_cifra'), 'pen', () => openChordEditor(tr, () => renderOverlay()), 'ghost xs'),
      chordTxt ? btn(t('mus_chord_export'), 'download', exportTxt, 'ghost xs') : null,
      chordTxt ? btn(t('cp_print_pdf'), 'printer', () => { const m = trackMeta(tr); CS.openChordPrint({ title: m.title, artist: m.artist, key, text: transposeChordSheet(chordTxt, player.chordTranspose - player.chordCapo), db, path: tr.path }); }, 'ghost xs') : null,
      btn(t('cdt_detect'), 'sparkles', () => detectChordsFor(tr), 'ghost xs', t('cdt_detect_hint')),
      btn(t('tun_title'), 'activity', () => import('./tuner.js').then((T) => T.openTuner({ onStart: () => { if (isPlaying()) toggleMusicPlay(); } })), 'ghost xs', t('tun_hint_short'))),
    chordTxt ? h('div', { class: 'row gap-sm wrap cs-tools' },
      h('span', { class: 'small muted' }, t('mus_transpose')),
      iconBtn('minus', '-1', () => { player.chordTranspose--; renderOverlay(); }, 'xs'),
      h('span', { class: 'badge', title: key }, `${player.chordTranspose > 0 ? '+' : ''}${player.chordTranspose}${key ? ` · ${key}` : ''}`),
      iconBtn('plus', '+1', () => { player.chordTranspose++; renderOverlay(); }, 'xs'),
      h('span', { class: 'small muted' }, t('mus_chord_capo')),
      h('select', { class: 'sel xs', onchange: (e) => { player.chordCapo = +e.target.value; renderOverlay(); } }, Array.from({ length: 10 }, (_, i) => h('option', { value: i, selected: i === player.chordCapo }, i ? `${i}ª` : '—'))),
      iconBtn('minus', t('mus_chord_font'), () => { player.chordFont = Math.max(11, player.chordFont - 1); savePrefs(); renderOverlay(); }, 'xs'),
      h('span', { class: 'small muted' }, 'Aa'),
      iconBtn('plus', t('mus_chord_font'), () => { player.chordFont = Math.min(30, player.chordFont + 1); savePrefs(); renderOverlay(); }, 'xs'),
      btn(t('mus_chord_columns'), 'columns', () => { player.chordCols = !player.chordCols; savePrefs(); renderOverlay(); }, `${player.chordCols ? 'primary' : 'ghost'} xs`),
      btn(t('mus_chord_simplify'), '', () => { player.chordSimple = !player.chordSimple; renderOverlay(); }, `${player.chordSimple ? 'primary' : 'ghost'} xs`),
      btn(t('cd_lefty'), '', () => { CS.setLefty(!CS.isLefty()); renderOverlay(); }, `${CS.isLefty() ? 'primary' : 'ghost'} xs`, t('cd_lefty_hint')),
      btn(t('mus_chord_sync_scroll'), 'clock', () => { player.chordSync = !player.chordSync; stopChordAutoScroll(); renderOverlay(); }, `${player.chordSync ? 'primary' : 'ghost'} xs`),
      autoBtn,
      h('input', { type: 'range', min: 10, max: 120, value: player.scrollSpeed, title: t('mus_scroll_speed'), oninput: (e) => { player.scrollSpeed = +e.target.value; } })) : null,
    sheetWrap);
}

function queuePane() {
  const list = h('div', { class: 'queue-list big' });
  let dragFrom = -1;
  player.queue.forEach((qItem, qi) => {
    const qm = trackMeta(qItem);
    const row = h('div', {
      class: `queue-row ${qi === player.index ? 'on' : ''} ${qi < player.index ? 'past' : ''}`, draggable: 'true',
      ondragstart: (e) => { dragFrom = qi; e.dataTransfer.effectAllowed = 'move'; },
      ondragover: (e) => { e.preventDefault(); row.classList.add('drop'); },
      ondragleave: () => row.classList.remove('drop'),
      ondrop: (e) => { e.preventDefault(); row.classList.remove('drop'); moveInQueue(dragFrom, qi); },
      ondblclick: () => playQueueAt(qi),
    },
      h('span', { class: 'q-grip' }, iconEl('grip', 12)),
      qi === player.index ? h('span', { class: 'q-now' }, iconEl(Eng.isPaused() ? 'pause' : 'play', 12)) : h('span', { class: 'mono small muted q-num' }, String(qi + 1).padStart(2, '0')),
      qm.cover ? h('img', { class: 'q-cover', src: qm.cover, alt: '' }) : h('span', { class: 'q-cover empty' }, iconEl('music', 12)),
      h('div', { class: 'grow ellipsis q-meta', onclick: () => playQueueAt(qi) }, h('b', { class: 'ellipsis' }, qm.title), h('small', { class: 'muted ellipsis' }, [qm.artist, qm.album].filter(Boolean).join(' — '))),
      h('span', { class: 'mono small muted' }, qm.tech?.duration ? fmtDuration(qm.tech.duration) : ''),
      qi !== player.index ? iconBtn('x', t('mus_queue_remove'), () => removeFromQueue(qi), 'xs') : h('span', { class: 'q-sp' }));
    list.append(row);
  });
  const total = player.queue.reduce((s, x) => s + (trackMeta(x).tech?.duration || 0), 0);
  return h('div', { class: 'ov-pane' },
    h('div', { class: 'row gap-sm wrap' },
      h('b', { class: 'grow' }, `${t('mus_queue')} · ${t('mus_tracks_n', player.queue.length)}${total ? ` · ${fmtDuration(total)}` : ''}`),
      btn(t('mus_queue_save'), 'list', () => askPlaylistName(player.queue.map((x) => x.path)), 'ghost xs'),
      btn(t('mus_queue_clear'), 'trash', () => clearQueue(), 'ghost xs')),
    player.queue.length ? list : h('div', { class: 'lib-empty' }, h('p', {}, t('mus_queue_empty'))),
    h('small', { class: 'muted' }, t('mus_queue_hint')));
}

function audioPane() {
  const s = Eng.settings;
  const sp = Eng.signalPath();
  const devSel = h('select', { class: 'sel', onchange: async (e) => { const ok = await Eng.setOutputDevice(e.target.value); if (!ok) toast(t('mus_output_fail'), 'warn'); savePrefs(); } },
    h('option', { value: '' }, t('mus_output_default')));
  Eng.listOutputDevices().then((list) => { for (const d of list) devSel.append(h('option', { value: d.id, selected: d.id === s.sinkId }, d.label)); });
  const sw = (label, hint, on, fn) => h('label', { class: 'switch-row' },
    h('input', { type: 'checkbox', checked: on, onchange: (e) => fn(e.target.checked) }),
    h('span', { class: 'col' }, h('b', {}, label), hint ? h('small', { class: 'muted' }, hint) : null));
  return h('div', { class: 'ov-pane' },
    h('div', { class: 'sto-card eq-card' },
      h('div', { class: 'row gap-sm' }, h('h4', { class: 'grow' }, t('mus_eq')),
        sw(t('mus_eq_on'), s.hifi ? t('mus_eq_hifi_off') : '', s.eqOn, (v) => { Eng.setEQEnabled(v); savePrefs(); renderOverlay(); })),
      h('div', { class: 'vid-presets' }, Object.keys(Eng.EQ_PRESETS).map((id) =>
        h('button', { class: `chip sm ${s.eqPreset === id ? 'on' : ''}`, onclick: () => { Eng.setEQ([...Eng.EQ_PRESETS[id]], id); if (!s.eqOn) Eng.setEQEnabled(true); savePrefs(); renderOverlay(); } }, t(`mus_eq_${id}`)))),
      h('div', { class: 'eq-bands' }, Eng.EQ_BANDS.map((f, i) => h('label', { class: 'eq-band' },
        h('input', { type: 'range', min: -12, max: 12, step: 0.5, value: s.eq[i] || 0, orient: 'vertical', oninput: (e) => { const v = [...s.eq]; v[i] = +e.target.value; Eng.setEQ(v, 'custom'); e.target.nextSibling.textContent = `${v[i] > 0 ? '+' : ''}${v[i]}`; }, onchange: () => savePrefs(), ondblclick: (e) => { const v = [...s.eq]; v[i] = 0; e.target.value = 0; Eng.setEQ(v, 'custom'); savePrefs(); } }),
        h('small', { class: 'mono' }, `${s.eq[i] > 0 ? '+' : ''}${s.eq[i] || 0}`),
        h('small', { class: 'muted' }, f >= 1000 ? `${f / 1000}k` : String(f)))))),
    h('div', { class: 'sto-card signal-card' },
      h('h4', {}, t('mus_signal_path')),
      h('div', { class: `signal-path ${sp.transparent ? 'ok' : ''}` },
        h('span', { class: 'sp-node' }, sp.codec || '—', sp.fileRate ? h('small', {}, `${sp.bits ? `${sp.bits}-bit · ` : ''}${(sp.fileRate / 1000).toFixed(1)} kHz`) : null),
        h('span', { class: 'sp-arrow' }, '→'),
        h('span', { class: 'sp-node' }, sp.mode === 'buffer' ? t('mus_mode_buffer') : t('mus_mode_stream'), h('small', {}, sp.ctxRate ? `${(sp.ctxRate / 1000).toFixed(1)} kHz` : '')),
        ...sp.steps.map((st) => [h('span', { class: 'sp-arrow' }, '→'), h('span', { class: 'sp-node warn' }, t(`mus_step_${st}`))]).flat(),
        h('span', { class: 'sp-arrow' }, '→'),
        h('span', { class: `sp-node ${sp.transparent ? 'ok' : ''}` }, sp.transparent ? t('mus_bitperfect') : t('mus_processed'))),
      sp.resampled ? h('small', { class: 'muted' }, t('mus_resampled', `${(sp.ctxRate / 1000).toFixed(1)} kHz`)) : null,
      sp.gaplessReady ? h('small', { class: 'ok-text' }, t('mus_gapless_ready')) : null),
    h('div', { class: 'sto-card col gap-sm' },
      sw(t('mus_hifi_mode'), t('mus_hifi_hint'), s.hifi, async (v) => { await Eng.setHiFi(v); savePrefs(); renderBars(); renderOverlay(); }),
      sw(t('mus_gapless'), t('mus_gapless_hint'), s.gapless, async (v) => { await Eng.setGapless(v); savePrefs(); if (v) preloadNext(); }),
      field(t('mus_replaygain'), segmented([{ value: 'off', label: t('mus_rg_off') }, { value: 'track', label: t('mus_rg_track') }, { value: 'album', label: t('mus_rg_album') }], s.rg, (v) => { Eng.setReplayGain(v); savePrefs(); }, 'sm')),
      field(t('mus_output_device'), devSel)));

}

function infoPane(tr) {
  const m = trackMeta(tr);
  const q = quality(tr);
  const st = stats(tr.path);
  const rows = [
    [t('mus_field_title'), m.title], [t('mus_field_artist'), m.artist], [t('tag_album_artist'), m.albumArtist], [t('mus_field_album'), m.album],
    [t('mus_field_year'), m.year], [t('mus_field_genre'), m.genre], [t('mus_field_track'), m.track ? `${m.track}${m.trackTotal ? `/${m.trackTotal}` : ''}` : ''],
    [t('tag_disc'), m.disc], [t('tag_composer'), m.composer],
    [t('mus_col_quality'), q.label], [t('mus_tech_bitrate'), m.tech?.bitrate ? `${m.tech.bitrate} kbps` : ''],
    [t('mus_tech_channels'), m.tech?.channels ? String(m.tech.channels) : ''], [t('mus_col_time'), m.tech?.duration ? fmtDuration(m.tech.duration) : ''],
    [t('mus_replaygain'), m.rg ? `${m.rg.track !== undefined ? `${m.rg.track} dB` : ''}${m.rg.album !== undefined ? ` · ${t('mus_rg_album')}: ${m.rg.album} dB` : ''}` : ''],
    [t('mus_plays_label'), st.plays ? String(st.plays) : '0'], [t('mus_file'), tr.path],
  ].filter(([, v]) => v);
  return h('div', { class: 'ov-pane' },
    h('div', { class: 'row gap-sm wrap' },
      btn(t('tag_editor'), 'pen', () => openTrackMetaDialog(tr, () => { renderBars(); renderOverlay(); }), 'primary xs'),
      btn(t('mus_fetch_cover'), 'image', () => fetchCoverOnline(tr), 'ghost xs'),
      btn(t('tag_reread'), 'refresh', async () => { await ensureTrackMeta(tr, { force: true }); renderBars(); renderOverlay(); }, 'ghost xs'),
      P().fs.reveal ? btn(t('show_in_folder'), 'folder', () => P().fs.reveal(tr.path), 'ghost xs') : null),
    h('div', { class: 'info-grid' }, rows.map(([k, v]) => [h('span', { class: 'muted small' }, k), h('span', { class: 'small sel-text' }, v)]).flat()));
}

export function renderOverlay() {
  CS.hideChordHover();
  const ov = $('#music-overlay');
  const tr = currentTrack();
  if (!ov || !tr || !player.expanded) return;
  stopChordAutoScroll();
  const m = trackMeta(tr);
  const dur = Eng.duration(), cur = Eng.currentTime();
  const viz = h('canvas', { class: 'ov-viz' });
  startVisualizer(viz);
  const cover = player.fullCover || m.cover;
  const left = h('div', { class: 'ov-left' },
    segmented([
      { value: 'gallery', label: t('mode_gallery'), icon: 'grid' },
      { value: 'viewer', label: t('mode_viewer'), icon: 'eye' },
      { value: 'edit', label: t('mode_edit'), icon: 'sliders' },
    ], 'viewer', (v) => { if (v === 'gallery') closeExpandedPlayer(); else if (v === 'edit') openTrackEditor(tr); }, 'sm ov-modes'),
    h('div', { class: 'ov-cover-wrap' }, cover ? h('img', { class: 'ov-cover', src: cover, alt: '' }) : h('div', { class: 'ov-cover empty' }, iconEl('music', 56))),
    h('div', { class: 'ov-title-block' },
      h('h2', {}, m.title),
      h('p', { class: 'muted' }, [m.artist, m.album, m.year].filter(Boolean).join(' · ') || tr.name),
      h('div', { class: 'row gap-xs center' }, qualityBadge(tr), Eng.settings.hifi ? h('span', { class: 'q-badge hifi' }, 'Hi-Fi') : null)),
    viz,
    h('div', { class: 'row gap-sm' },
      h('input', { type: 'range', class: 'ov-seek grow', min: 0, max: 1000, value: dur ? Math.round((cur / dur) * 1000) : 0, onchange: (e) => { const d = Eng.duration(); if (d) Eng.seek((+e.target.value / 1000) * d); } }),
      h('span', { class: 'ov-time mono small muted' }, `${fmtDuration(cur)} / ${fmtDuration(dur)}`)),
    h('div', { class: 'row gap center' },
      iconBtn('shuffle', t('mus_shuffle'), () => { toggleShuffle(); renderOverlay(); }, player.shuffle ? 'on' : ''),
      iconBtn('skipBack', t('previous'), () => stepTrack(-1)),
      h('button', { class: 'btn primary lg ov-play', onclick: () => toggleMusicPlay() }, iconEl(Eng.isPaused() ? 'play' : 'pause', 22)),
      iconBtn('skipForward', t('next'), () => stepTrack(1)),
      h('button', { class: `ibtn ov-repeat ${player.repeat !== 'off' ? 'on' : ''}`, title: `${t('mus_repeat')}: ${t(`mus_repeat_${player.repeat}`)}`, onclick: () => cycleRepeat() }, iconEl('repeat', 16), player.repeat === 'one' ? h('i', { class: 'rep1' }, '1') : null),
      iconBtn('heart', t('mus_favorite'), () => { toggleFavorite([tr.path]); renderOverlay(); }, isFavorite(tr.path) ? 'on fav' : '')),
    practiceBox(tr));

  const tabs = [
    { value: 'queue', label: `${t('mus_tab_next')} (${Math.max(0, player.queue.length - player.index - 1)})`, icon: 'list' },
    { value: 'lyrics', label: t('mus_tab_lyrics'), icon: 'mic' },
    { value: 'chords', label: t('mus_tab_chords'), icon: 'music' },
    { value: 'audio', label: t('mus_tab_audio'), icon: 'sliders' },
    { value: 'info', label: t('mus_tab_info'), icon: 'info' },
  ];
  if (!tabs.some((x) => x.value === player.tab)) player.tab = 'queue';
  const body = player.tab === 'lyrics' ? lyricsPane(tr) : player.tab === 'chords' ? chordsPane(tr) : player.tab === 'queue' ? queuePane() : player.tab === 'audio' ? audioPane() : infoPane(tr);
  const right = h('div', { class: 'ov-right' },
    h('div', { class: 'row gap-sm ov-tabs' },
      segmented(tabs, player.tab, (v) => { player.tab = v; renderOverlay(); }),
      h('span', { class: 'grow' }),
      iconBtn('x', t('close'), () => closeExpandedPlayer(), 'sm')),
    body);

  ov.replaceChildren(
    cover ? h('div', { class: 'ov-bg', style: { backgroundImage: `url("${cover.replace(/"/g, '%22')}")` } }) : null,
    h('div', { class: 'ov-card' }, left, right));
  ov.hidden = false;
  if (player.tab === 'lyrics') { activeLyricIdx = -2; syncLyrics(cur, tr); }
}

// ---------- Editor de uma faixa (atalho para o editor de tags completo) ----------
export function openTrackMetaDialog(item, onSaved) {
  import('./tag-editor.js').then((T) => T.openTagEditor([item], { onSaved }));
}

// Atalhos de teclado do player (fora de campos de texto)
if (typeof document !== 'undefined') document.addEventListener('keydown', (e) => {
  if (!currentTrack() || e.target.closest?.('input, textarea, select, [contenteditable]')) return;
  if (e.key === 'MediaPlayPause') { e.preventDefault(); toggleMusicPlay(); }
  else if (e.key === 'MediaTrackNext') { e.preventDefault(); stepTrack(1); }
  else if (e.key === 'MediaTrackPrevious') { e.preventDefault(); stepTrack(-1); }
  else if (player.expanded && e.key === ' ') { e.preventDefault(); toggleMusicPlay(); }
  else if (player.expanded && e.key === 'Escape') { e.preventDefault(); closeExpandedPlayer(); }
  else if (player.expanded && e.key === 'ArrowRight' && e.shiftKey) { e.preventDefault(); Eng.seek(Eng.currentTime() + 10); }
  else if (player.expanded && e.key === 'ArrowLeft' && e.shiftKey) { e.preventDefault(); Eng.seek(Eng.currentTime() - 10); }
});

// Controles do sistema (teclas de mídia, central de controle, tela de bloqueio)
if ('mediaSession' in navigator) {
  try {
    navigator.mediaSession.setActionHandler('play', () => Eng.play());
    navigator.mediaSession.setActionHandler('pause', () => Eng.pause());
    navigator.mediaSession.setActionHandler('previoustrack', () => stepTrack(-1));
    navigator.mediaSession.setActionHandler('nexttrack', () => stepTrack(1));
    navigator.mediaSession.setActionHandler('seekto', (d) => Eng.seek(d.seekTime));
  } catch { /* sem suporte */ }
  window.addEventListener('gcp-music-track', () => {
    const tr = currentTrack();
    if (!tr) return;
    const m = trackMeta(tr);
    try {
      navigator.mediaSession.metadata = new MediaMetadata({ title: m.title, artist: m.artist || '', album: m.album || '', artwork: m.cover ? [{ src: m.cover, sizes: '360x360' }] : [] });
    } catch { /* sem suporte */ }
  });
}

// Estado do player para o Assistente (somente leitura fora daqui).
export { player };
