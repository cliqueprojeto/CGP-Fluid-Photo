// Mídias: classificação (foto, vídeo, música/áudio, RAW, GIF, captura de tela),
// miniaturas de vídeo, player integrado e Editor de Vídeo Premium com timeline multi-trilha:
// régua de tempo + agulha com timecode, trim e fade-in/fade-out pelas bordas,
// transições de entrada e saída, velocidade por trecho, canal separado de textos animados
// com prévia ao vivo, banco visual de filtros e menu rápido (botão direito / toque longo).
import { isRaw } from './exif.js';
import { t } from './i18n.js';
import { h, $, iconEl, iconBtn, btn, toast, busy, slider, segmented } from './ui.js';
import { makeCanvas, ctx2d } from './doc.js';
import { attachVideoExtras } from './subtitles.js';

export const VIDEO_EXT = ['mp4', 'm4v', 'mov', 'webm', 'mkv', 'avi', 'ogv', '3gp', 'wmv', 'flv', 'mts', 'm2ts', 'ts', 'mpg', 'mpeg', 'vob'];
export const AUDIO_EXT = ['mp3', 'flac', 'wav', 'ogg', 'oga', 'opus', 'm4a', 'm4b', 'aac', 'wma', 'aiff', 'aif', 'alac', 'amr', 'mp2', 'ape', 'wv', 'mpc', 'caf', 'ac3', 'mka', 'spx'];
const VIDEO_SET = new Set(VIDEO_EXT);
const AUDIO_SET = new Set(AUDIO_EXT);

// Endereço que o <video> consegue tocar: no Android, um Blob do arquivo (ver android.js).
export const needsBlobPlayback = () => !!window.prisma?.playURL;
export async function playableURL(path) {
  const P = window.prisma;
  if (P?.playURL) { try { return await P.playURL(path); } catch { /* tenta o endereço direto */ } }
  return P?.mediaURL?.(path) || '';
}

export function extOf(name) {
  const s = String(name || '').split('?')[0];
  const i = s.lastIndexOf('.');
  return i >= 0 ? s.slice(i + 1).toLowerCase() : '';
}

export const isVideo = (name) => VIDEO_SET.has(extOf(name));
export const isAudio = (name) => AUDIO_SET.has(extOf(name));
export const isGif = (name) => extOf(name) === 'gif' || extOf(name) === 'apng';
export function isScreenshot(name) {
  return /(screenshot|captura|screen[\s_-]?shot|gravacao|print[\s_-]?screen|snip)/i.test(String(name || ''));
}
export function mediaKind(item) {
  const n = typeof item === 'string' ? item : item?.name || item?.path || '';
  if (isAudio(n)) return 'audio';
  if (isVideo(n)) return 'video';
  if (isRaw(n)) return 'raw';
  if (isGif(n)) return 'gif';
  if (isScreenshot(n)) return 'screenshot';
  return 'photo';
}

export function fmtDuration(sec) {
  const s = Math.max(0, Math.floor(Number(sec) || 0));
  const h0 = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  return h0 > 0
    ? `${h0}:${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`
    : `${m}:${String(r).padStart(2, '0')}`;
}

export function fmtTimecode(sec) {
  const v = Math.max(0, Number(sec) || 0);
  const m = Math.floor(v / 60);
  const s = Math.floor(v % 60);
  const d = Math.floor((v - Math.floor(v)) * 10);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${d}`;
}

// Miniatura feita pelo sistema (Android): rápida e funciona com vídeos que o
// navegador interno não abre. Devolve null se não houver ou se falhar.
export async function nativeThumb(item, size = 360) {
  const u = window.prisma?.thumbURL?.(item.path, size);
  if (!u) return null;
  try {
    const r = await fetch(u);
    if (!r.ok) return null;
    const d = Number(r.headers.get('X-Duration'));
    if (Number.isFinite(d) && d > 0) item.duration = d;
    const w = Number(r.headers.get('X-Width')), hh = Number(r.headers.get('X-Height'));
    if (w > 0 && hh > 0) { item.w = w; item.h = hh; }
    return URL.createObjectURL(await r.blob());
  } catch { return null; }
}

export async function videoThumb(item) {
  const nat = await nativeThumb(item);
  if (nat) return nat;
  const url = window.prisma?.mediaURL?.(item.path);
  if (!url) throw new Error('no-media-url');
  return new Promise((resolve, reject) => {
    const v = document.createElement('video');
    v.muted = true;
    v.playsInline = true;
    v.preload = 'metadata';
    v.crossOrigin = 'anonymous';
    let settled = false;
    const cleanup = () => { v.pause(); v.removeAttribute('src'); v.load(); };
    const fail = (err) => { if (settled) return; settled = true; cleanup(); reject(err || new Error('video-thumb')); };
    const timer = setTimeout(() => fail(new Error('timeout')), 12000);
    v.onerror = () => { clearTimeout(timer); fail(new Error('video-error')); };
    v.onloadedmetadata = () => {
      if (Number.isFinite(v.duration)) item.duration = v.duration;
      item.w = v.videoWidth || 0;
      item.h = v.videoHeight || 0;
      const target = Number.isFinite(v.duration) && v.duration > 0.6 ? Math.min(1.5, v.duration * 0.15) : 0.05;
      try { v.currentTime = target; } catch { /* segue */ }
    };
    v.onseeked = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        const vw = v.videoWidth || 320, vh = v.videoHeight || 180;
        const k = Math.min(1, 360 / Math.max(vw, vh));
        const c = makeCanvas(Math.max(1, Math.round(vw * k)), Math.max(1, Math.round(vh * k)));
        ctx2d(c).drawImage(v, 0, 0, c.width, c.height);
        c.toBlob((blob) => { cleanup(); if (blob) resolve(URL.createObjectURL(blob)); else reject(new Error('blob')); }, 'image/webp', 0.8);
      } catch (e) { cleanup(); reject(e); }
    };
    v.src = url;
  });
}

// ---------- Banco de Efeitos Visuais do Editor de Vídeo ----------
export const VIDEO_PRESETS = [
  { id: 'none', filter: '' },
  { id: 'cinema', filter: 'contrast(1.16) saturate(1.12) sepia(0.08)' },
  { id: 'teal', filter: 'contrast(1.18) saturate(1.25) hue-rotate(-10deg)' },
  { id: 'warm', filter: 'sepia(0.22) saturate(1.25) brightness(1.04)' },
  { id: 'cool', filter: 'hue-rotate(14deg) saturate(1.08) contrast(1.06)' },
  { id: 'vivid', filter: 'saturate(1.48) contrast(1.12)' },
  { id: 'bw', filter: 'grayscale(1) contrast(1.22)' },
  { id: 'sepia', filter: 'sepia(0.85) contrast(1.05)' },
  { id: 'retro', filter: 'sepia(0.38) contrast(0.92) brightness(1.06) saturate(0.82)' },
  { id: 'dream', filter: 'brightness(1.08) contrast(0.9) saturate(1.18) blur(0.6px)' },
  { id: 'drama', filter: 'contrast(1.32) saturate(0.85) brightness(0.95)' },
  { id: 'neon', filter: 'saturate(1.8) contrast(1.2) hue-rotate(18deg)' },
];

export const VIDEO_TRANSITIONS = ['none', 'fade', 'black', 'slide', 'zoom', 'flash'];
export const VIDEO_TEXT_STYLES = ['fade', 'slideUp', 'zoom', 'typewriter', 'cinema', 'lower', 'neon'];

// ---------- Funções puras de timeline (testáveis em Node) ----------
let clipSeq = 1;
let titleSeq = 1;

export function makeInitialClips(duration) {
  const d = Math.max(0.1, Number(duration) || 10);
  return [{
    id: `c${clipSeq++}`,
    start: 0,
    end: d,
    speed: 1,
    volume: 100,
    muted: false,
    transIn: 'none',
    transOut: 'none',
    fadeIn: 0,
    fadeOut: 0,
  }];
}

export function makeTitleItem(text, start, end, opts = {}) {
  const pos = opts.pos || 'bottom';
  const defY = pos === 'top' ? 14 : pos === 'center' ? 50 : 85;
  return {
    id: `t${titleSeq++}`,
    text: String(text || '').trim() || 'Título',
    start: Math.max(0, Number(start) || 0),
    end: Math.max((Number(start) || 0) + 0.4, Number(end) || (Number(start) || 0) + 3),
    style: opts.style || 'fade',
    pos,
    x: Number.isFinite(opts.x) ? opts.x : 50,
    y: Number.isFinite(opts.y) ? opts.y : defY,
    color: opts.color || '#ffffff',
    size: Number(opts.size) || 44,
  };
}

export function clipDuration(c) {
  return Math.max(0.05, (c.end - c.start) / (c.speed || 1));
}

export function timelineDuration(clips) {
  return clips.reduce((s, c) => s + clipDuration(c), 0);
}

export function mapTimelineTime(clips, tOut) {
  let acc = 0;
  for (let i = 0; i < clips.length; i++) {
    const c = clips[i];
    const dur = clipDuration(c);
    if (tOut < acc + dur - 1e-6 || i === clips.length - 1) {
      const local = Math.max(0, Math.min(dur, tOut - acc));
      return { clip: c, index: i, sourceTime: c.start + local * (c.speed || 1), localTime: local, clipDur: dur, offset: acc };
    }
    acc += dur;
  }
  return null;
}

export function splitClipsAt(clips, tOut) {
  const hit = mapTimelineTime(clips, tOut);
  if (!hit) return clips;
  const { clip, index, sourceTime } = hit;
  if (sourceTime - clip.start < 0.15 || clip.end - sourceTime < 0.15) return clips;
  const left = { ...clip, end: sourceTime, fadeOut: 0, transOut: 'none' };
  const right = { ...clip, id: `c${clipSeq++}`, start: sourceTime, fadeIn: 0, transIn: 'none' };
  const next = [...clips];
  next.splice(index, 1, left, right);
  return next;
}

export function deleteClipById(clips, id) {
  if (clips.length <= 1) return clips;
  return clips.filter((c) => c.id !== id);
}

export function duplicateClipById(clips, id) {
  const idx = clips.findIndex((c) => c.id === id);
  if (idx < 0) return clips;
  const copy = { ...clips[idx], id: `c${clipSeq++}` };
  const next = [...clips];
  next.splice(idx + 1, 0, copy);
  return next;
}

export function trimClipEdge(clip, edge, deltaSec, maxSourceDur) {
  const speed = clip.speed || 1;
  const srcDelta = deltaSec * speed;
  if (edge === 'left') {
    const nextStart = Math.max(0, Math.min(clip.end - 0.2 * speed, clip.start + srcDelta));
    clip.start = Number(nextStart.toFixed(3));
  } else {
    const cap = Math.max(clip.end, Number(maxSourceDur) || clip.end);
    const nextEnd = Math.max(clip.start + 0.2 * speed, Math.min(cap, clip.end + srcDelta));
    clip.end = Number(nextEnd.toFixed(3));
  }
  const dur = clipDuration(clip);
  clip.fadeIn = Math.min(clip.fadeIn || 0, dur * 0.45);
  clip.fadeOut = Math.min(clip.fadeOut || 0, dur * 0.45);
  return clip;
}

export function setClipFade(clip, side, sec) {
  const maxF = Math.min(4, clipDuration(clip) * 0.48);
  const v = Math.max(0, Math.min(maxF, Number(sec) || 0));
  if (side === 'in') clip.fadeIn = Number(v.toFixed(2));
  else clip.fadeOut = Number(v.toFixed(2));
  return clip;
}

// Calcula opacidade e efeito de transição de entrada/saída + fades para um clipe no instante localTime.
export function computeClipTransition(clip, localTime, clipDur) {
  let alpha = 1;
  let kind = 'none';
  let progress = 1;

  const transDur = 0.65;
  const fi = Math.max(0, clip.fadeIn || 0);
  const fo = Math.max(0, clip.fadeOut || 0);

  if (fi > 0 && localTime < fi) {
    alpha = Math.min(alpha, Math.max(0, localTime / fi));
    kind = 'black';
    progress = alpha;
  }
  if (clip.transIn && clip.transIn !== 'none' && localTime < transDur) {
    const p = Math.max(0, Math.min(1, localTime / transDur));
    kind = clip.transIn;
    progress = p;
    if (kind === 'fade' || kind === 'black' || kind === 'flash') alpha = Math.min(alpha, p);
  }
  if (fo > 0 && clipDur - localTime < fo) {
    const p = Math.max(0, (clipDur - localTime) / fo);
    alpha = Math.min(alpha, p);
    kind = 'black';
    progress = p;
  }
  if (clip.transOut && clip.transOut !== 'none' && clipDur - localTime < transDur) {
    const p = Math.max(0, Math.min(1, (clipDur - localTime) / transDur));
    kind = clip.transOut;
    progress = p;
    if (kind === 'fade' || kind === 'black' || kind === 'flash') alpha = Math.min(alpha, p);
  }
  return { alpha, kind, progress };
}

// Calcula estado animado de um texto sobreposto no instante playhead.
export function computeTitleFrame(title, playhead) {
  if (!title || !title.text || playhead < title.start || playhead > title.end) return null;
  const local = playhead - title.start;
  const rem = title.end - playhead;
  const dur = Math.max(0.2, title.end - title.start);
  const inDur = Math.min(0.75, dur * 0.4);
  const outDur = Math.min(0.4, dur * 0.25);
  const prog = Math.max(0, Math.min(1, local / inDur));
  const outAlpha = rem < outDur ? Math.max(0, rem / outDur) : 1;
  const raw = title.text;
  const visibleText = title.style === 'typewriter'
    ? raw.slice(0, Math.max(1, Math.ceil(raw.length * Math.min(1, local / Math.min(1.6, dur * 0.6)))))
    : raw;
  return { title, prog, outAlpha, visibleText };
}

export function videoFilterCSS(st) {
  const preset = VIDEO_PRESETS.find((p) => p.id === st.preset)?.filter || '';
  const parts = [];
  if (st.brightness !== 100) parts.push(`brightness(${(st.brightness / 100).toFixed(2)})`);
  if (st.contrast !== 100) parts.push(`contrast(${(st.contrast / 100).toFixed(2)})`);
  if (st.saturation !== 100) parts.push(`saturate(${(st.saturation / 100).toFixed(2)})`);
  if (st.blur > 0) parts.push(`blur(${(st.blur * 0.25).toFixed(1)}px)`);
  if (preset) parts.push(preset);
  return parts.join(' ') || 'none';
}

export function videoTransformCSS(st, extra = '') {
  const t0 = [];
  if (st.rotate) t0.push(`rotate(${st.rotate}deg)`);
  if (st.flipH || st.flipV) t0.push(`scale(${st.flipH ? -1 : 1}, ${st.flipV ? -1 : 1})`);
  if (extra) t0.push(extra);
  return t0.join(' ') || 'none';
}

// ---------- Menu de contexto flutuante (botão direito / toque longo) ----------
let openCtx = null;
function closeCtxMenu() {
  if (openCtx) { openCtx.remove(); openCtx = null; }
}
function showCtxMenu(x, y, entries) {
  closeCtxMenu();
  const menu = h('div', { class: 'vid-ctx-menu' }, entries.map((e) => {
    if (e === 'sep') return h('div', { class: 'vid-ctx-sep' });
    return h('button', {
      type: 'button',
      class: `vid-ctx-item ${e.danger ? 'danger' : ''}`,
      onclick: (ev) => { ev.stopPropagation(); closeCtxMenu(); e.action(); },
    }, e.icon ? iconEl(e.icon, 14) : null, h('span', {}, e.label), e.kbd ? h('kbd', {}, e.kbd) : null);
  }));
  document.body.append(menu);
  const r = menu.getBoundingClientRect();
  menu.style.left = `${Math.max(8, Math.min(window.innerWidth - r.width - 8, x))}px`;
  menu.style.top = `${Math.max(8, Math.min(window.innerHeight - r.height - 8, y))}px`;
  openCtx = menu;
  const dismiss = (ev) => { if (!menu.contains(ev.target)) { closeCtxMenu(); window.removeEventListener('pointerdown', dismiss, true); } };
  setTimeout(() => window.addEventListener('pointerdown', dismiss, true), 0);
}

// ---------- Estado ativo do player/editor de vídeo ----------
let activeVideo = null;
export const isVideoActive = () => !!activeVideo;
export const activeVideoItem = () => activeVideo?.item || null;

export function closeVideoView() {
  closeCtxMenu();
  if (!activeVideo) return;
  try {
    if (activeVideo.raf) cancelAnimationFrame(activeVideo.raf);
    activeVideo.video.pause();
    activeVideo.video.removeAttribute('src');
    activeVideo.video.load();
  } catch { /* já encerrado */ }
  activeVideo = null;
  const wrap = $('#video-stage');
  if (wrap) { wrap.replaceChildren(); wrap.hidden = true; }
}

// Pausa o vídeo aberto (ao entrar em edição, para não tocar duas mídias ao mesmo tempo).
export function pauseVideo() {
  if (!activeVideo) return;
  activeVideo.state.playing = false;
  try { activeVideo.video.pause(); } catch { /* ok */ }
}

export function toggleVideoPlay() {
  if (!activeVideo) return false;
  const { video, state, seekTimeline } = activeVideo;
  if (video.paused) {
    const total = timelineDuration(state.clips);
    if (state.playhead >= total - 0.06) seekTimeline(0);
    state.playing = true;
    video.play().catch(() => {});
  } else {
    state.playing = false;
    video.pause();
  }
  return true;
}

export function videoKeyAction(key, ctrl = false, shift = false) {
  if (!activeVideo) return false;
  const { video, state, seekTimeline, pushHistory, undo, redo, renderEditor } = activeVideo;
  if (key === ' ') { toggleVideoPlay(); return true; }
  if (key === ',' || key === '<') { state.playing = false; video.pause(); seekTimeline(Math.max(0, state.playhead - 1 / 30)); return true; }
  if (key === '.' || key === '>') { state.playing = false; video.pause(); seekTimeline(Math.min(timelineDuration(state.clips), state.playhead + 1 / 30)); return true; }
  if (activeVideo.mode !== 'edit') return false;
  if (ctrl && key.toLowerCase() === 'z') { if (shift) redo(); else undo(); return true; }
  if (ctrl && key.toLowerCase() === 'd') {
    if (!state.selectedClip) return false;
    pushHistory();
    state.clips = duplicateClipById(state.clips, state.selectedClip);
    renderEditor();
    return true;
  }
  if (!ctrl && key.toLowerCase() === 's') {
    const next = splitClipsAt(state.clips, state.playhead);
    if (next !== state.clips) {
      pushHistory();
      state.clips = next;
      const hit = mapTimelineTime(state.clips, state.playhead + 0.01);
      if (hit) state.selectedClip = hit.clip.id;
      toast(t('vid_split_done'), 'ok', 1500);
      renderEditor();
    }
    return true;
  }
  if (!ctrl && (key === 'Delete' || key === 'Backspace')) {
    if (state.selectedTitle) {
      pushHistory();
      state.titles = state.titles.filter((x) => x.id !== state.selectedTitle);
      state.selectedTitle = state.titles[0]?.id || null;
      renderEditor();
      return true;
    }
    if (state.clips.length <= 1) { toast(t('vid_cannot_delete_last'), 'info', 2000); return true; }
    const targetId = state.selectedClip || mapTimelineTime(state.clips, state.playhead)?.clip.id;
    if (targetId) {
      pushHistory();
      state.clips = deleteClipById(state.clips, targetId);
      state.selectedClip = state.clips[0]?.id || null;
      seekTimeline(Math.min(state.playhead, timelineDuration(state.clips)));
      toast(t('vid_clip_deleted'), 'ok', 1500);
      renderEditor();
    }
    return true;
  }
  return false;
}

// ---------- Abertura do Player / Editor de Vídeo Premium ----------
export function openVideoView(item, mode = 'viewer', hooks = {}) {
  const wrap = $('#video-stage');
  if (!wrap) return;
  const reuse = activeVideo && activeVideo.item.path === item.path;
  const st = reuse ? activeVideo.state : {
    clips: makeInitialClips(item.duration || 10),
    titles: [],
    selectedClip: null,
    selectedTitle: null,
    activeClipIdx: 0,
    playhead: 0,
    playing: false,
    sourceDuration: item.duration || 10,
    previewThumb: '',
    tab: 'timeline', // timeline | effects | titles
    preset: 'none',
    brightness: 100,
    contrast: 100,
    saturation: 100,
    blur: 0,
    rotate: 0,
    flipH: false,
    flipV: false,
    volume: 100,
    muted: false,
    speed: 1,
    history: [],
    future: [],
    initialized: false,
  };
  if (!st.selectedClip && st.clips.length) st.selectedClip = st.clips[0].id;
  const wasPlaying = reuse ? !activeVideo.video.paused : mode === 'viewer';
  if (activeVideo) closeVideoView();

  const url = needsBlobPlayback() ? '' : (window.prisma?.mediaURL?.(item.path) || '');
  const video = h('video', { class: 'vid-el', ...(url ? { src: url } : {}), playsInline: true, preload: 'auto', crossOrigin: 'anonymous' });
  if (!url) {
    const wait = busy(t('vid_preparing'));
    playableURL(item.path).then((u) => {
      wait.done();
      if (!video.isConnected && activeVideo?.video !== video) return;
      video.src = u;
      if (wasPlaying) video.play().catch(() => {});
    }).catch(() => wait.done());
  }
  const textPreview = h('div', { class: 'vid-text-ov', hidden: true });
  const transOverlay = h('div', { class: 'vid-trans-ov' });
  const viewport = h('div', {
    class: 'vid-viewport',
    onclick: (e) => { if (e.target.closest('.vid-text-ov')) return; toggleVideoPlay(); },
  }, video, transOverlay, textPreview);

  // Arraste livre do texto sobreposto para qualquer canto/posição no Preview do vídeo!
  textPreview.addEventListener('pointerdown', (e) => {
    if (mode !== 'edit' || e.button === 2) return;
    const ti = st.titles.find((x) => st.playhead >= x.start && st.playhead <= x.end);
    if (!ti) return;
    e.stopPropagation();
    e.preventDefault();
    st.selectedTitle = ti.id;
    pushHistory();
    const vr = video.getBoundingClientRect();
    const box = vr.width > 40 ? vr : viewport.getBoundingClientRect();
    const x0 = e.clientX, y0 = e.clientY;
    const sx = Number.isFinite(ti.x) ? ti.x : 50;
    const sy = Number.isFinite(ti.y) ? ti.y : (ti.pos === 'top' ? 14 : ti.pos === 'center' ? 50 : 85);
    const onMove = (me) => {
      const nx = Math.max(5, Math.min(95, sx + ((me.clientX - x0) / Math.max(1, box.width)) * 100));
      const ny = Math.max(6, Math.min(94, sy + ((me.clientY - y0) / Math.max(1, box.height)) * 100));
      ti.x = Math.round(nx * 10) / 10;
      ti.y = Math.round(ny * 10) / 10;
      updateLiveOverlays();
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  });

  const playBtn = h('button', { class: 'icon-btn sm', title: t('vid_play_pause'), onclick: () => toggleVideoPlay() }, iconEl('play', 18));
  const timeLbl = h('span', { class: 'vid-time mono' }, '00:00.0 / 00:00.0');
  const seekRange = h('input', {
    type: 'range', class: 'vid-seek', min: 0, max: 1000, value: 0,
    oninput: (e) => {
      const total = timelineDuration(st.clips);
      if (total > 0) seekTimeline((+e.target.value / 1000) * total);
    },
  });
  const muteBtn = h('button', {
    class: 'icon-btn sm', title: t('vid_mute'),
    onclick: () => { st.muted = !st.muted; applyLive(); syncUI(); },
  }, iconEl('volume', 16));
  const speedSel = h('select', {
    class: 'select sm', title: t('vid_speed'),
    onchange: (e) => {
      const sp = Number(e.target.value) || 1;
      st.speed = sp;
      const sel = st.clips.find((c) => c.id === st.selectedClip);
      if (sel && mode === 'edit') { pushHistory(); sel.speed = sp; }
      applyLive();
      syncUI();
      if (mode === 'edit') renderEditor();
    },
  }, [0.25, 0.5, 1, 1.5, 2, 4].map((sp) => h('option', { value: sp, selected: sp === st.speed }, `${sp}×`)));

  const captureFrame = () => {
    if (!video.videoWidth || !video.videoHeight) { toast(t('vid_loading'), 'info'); return; }
    const rot90 = st.rotate === 90 || st.rotate === 270;
    const c = makeCanvas(rot90 ? video.videoHeight : video.videoWidth, rot90 ? video.videoWidth : video.videoHeight);
    drawProcessedFrame(c, video, st, st.playhead);
    hooks.onCaptureFrame?.(c, item);
  };

  // Legendas (ao lado do arquivo, embutidas ou buscadas) e áudio dublado/original.
  const extras = mode === 'viewer' ? attachVideoExtras(video, item, {
    onSourceChange: (u) => {
      const at = video.currentTime, playing = !video.paused;
      video.src = u;
      video.addEventListener('loadedmetadata', () => { try { video.currentTime = at; } catch { /* ok */ } if (playing) video.play().catch(() => {}); }, { once: true });
    },
  }) : null;

  const fsBtn = iconBtn('maximize', t('vid_fullscreen'), () => {
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    else viewport.requestFullscreen?.().catch(() => {});
  }, 'sm');

  const controls = h('div', { class: 'vid-controls' },
    playBtn,
    iconBtn('chevronLeft', t('vid_prev_frame'), () => videoKeyAction(','), 'sm'),
    iconBtn('chevronRight', t('vid_next_frame'), () => videoKeyAction('.'), 'sm'),
    h('div', { class: 'vid-timeline' }, seekRange),
    timeLbl,
    muteBtn,
    speedSel,
    extras?.ccBtn || null,
    extras?.audBtn || null,
    btn(t('vid_capture_frame'), 'camera', captureFrame, 'ghost sm'),
    mode === 'viewer' ? btn(t('vid_quick_edit'), 'film', () => hooks.onSwitchMode?.('edit'), 'primary sm') : null,
    fsBtn);

  const editorHost = h('div', { class: 'vid-editor-dock', hidden: mode !== 'edit' });

  const snapshot = () => JSON.stringify({ clips: st.clips, titles: st.titles });
  const pushHistory = () => {
    st.history.push(snapshot());
    if (st.history.length > 40) st.history.shift();
    st.future = [];
  };
  const restoreSnap = (raw) => {
    const s = JSON.parse(raw);
    st.clips = s.clips || st.clips;
    st.titles = s.titles || [];
    st.selectedClip = st.clips[0]?.id || null;
    st.selectedTitle = st.titles[0]?.id || null;
    renderEditor();
    applyLive();
  };
  const undo = () => { if (!st.history.length) return; st.future.push(snapshot()); restoreSnap(st.history.pop()); };
  const redo = () => { if (!st.future.length) return; st.history.push(snapshot()); restoreSnap(st.future.pop()); };

  function updateLiveOverlays() {
    // 1) Transições de entrada/saída e fade-in/fade-out do clipe atual
    const hit = mode === 'edit' ? mapTimelineTime(st.clips, st.playhead) : null;
    let extraTransform = '';
    if (hit) {
      const tr = computeClipTransition(hit.clip, hit.localTime, hit.clipDur);
      video.style.opacity = String(tr.alpha.toFixed(3));
      if (tr.kind === 'slide' && tr.progress < 1) extraTransform = `translateX(${((1 - tr.progress) * 18).toFixed(1)}%)`;
      else if (tr.kind === 'zoom' && tr.progress < 1) extraTransform = `scale(${(1 + (1 - tr.progress) * 0.14).toFixed(3)})`;
      if (tr.kind === 'flash' && tr.progress < 1) {
        transOverlay.style.background = '#ffffff';
        transOverlay.style.opacity = String((1 - tr.progress).toFixed(3));
      } else if ((tr.kind === 'black' || tr.kind === 'fade') && tr.alpha < 1) {
        transOverlay.style.background = '#000000';
        transOverlay.style.opacity = String((1 - tr.alpha).toFixed(3));
      } else {
        transOverlay.style.opacity = '0';
      }
      // Audio fade proportional to visual fade-in / fade-out
      const baseVol = Math.max(0, Math.min(1, ((hit.clip.volume ?? st.volume) / 100)));
      video.volume = baseVol * tr.alpha;
    } else {
      video.style.opacity = '1';
      transOverlay.style.opacity = '0';
    }
    video.style.filter = videoFilterCSS(st);
    video.style.transform = videoTransformCSS(st, extraTransform);

    // 2) Animações de texto ao vivo na prévia (canal separado de textos, posição livre X/Y + cor real)
    const activeTitle = st.titles.find((ti) => st.playhead >= ti.start && st.playhead <= ti.end);
    const frame = computeTitleFrame(activeTitle, st.playhead);
    if (frame) {
      const { title, prog, outAlpha, visibleText } = frame;
      const px = Number.isFinite(title.x) ? title.x : 50;
      const py = Number.isFinite(title.y) ? title.y : (title.pos === 'top' ? 14 : title.pos === 'center' ? 50 : 85);
      const col = title.color || '#ffffff';
      textPreview.textContent = visibleText;
      textPreview.dataset.pos = title.pos || 'bottom';
      textPreview.dataset.style = title.style || 'fade';
      textPreview.style.left = `${px}%`;
      textPreview.style.top = `${py}%`;
      textPreview.style.bottom = 'auto';
      textPreview.style.setProperty('color', col, 'important');
      textPreview.style.fontSize = `${Math.max(14, Math.round((title.size || 44) * 0.68))}px`;

      let tx = '-50%', ty = '-50%', sc = 1, op = outAlpha;
      if (title.style === 'fade') op *= prog;
      else if (title.style === 'slideUp') { op *= prog; ty = `calc(-50% + ${Math.round((1 - prog) * 34)}px)`; }
      else if (title.style === 'zoom') { op *= prog; sc = 0.65 + 0.35 * prog; }
      else if (title.style === 'lower') { op *= prog; tx = `calc(-50% - ${Math.round((1 - prog) * 60)}px)`; }
      else if (title.style === 'cinema') { op *= prog; textPreview.style.letterSpacing = `${(0.18 - 0.1 * prog).toFixed(3)}em`; }
      else { textPreview.style.letterSpacing = ''; }

      textPreview.style.opacity = String(op.toFixed(3));
      textPreview.style.transform = `translate(${tx}, ${ty}) scale(${sc.toFixed(3)})`;
      textPreview.hidden = false;
    } else {
      textPreview.hidden = true;
    }
  }

  function seekTimeline(tOut) {
    const total = timelineDuration(st.clips);
    st.playhead = Math.max(0, Math.min(total, tOut));
    const hit = mapTimelineTime(st.clips, st.playhead);
    if (hit && Number.isFinite(video.duration)) {
      st.activeClipIdx = hit.index;
      if (Math.abs(video.currentTime - hit.sourceTime) > 0.04) video.currentTime = hit.sourceTime;
      video.playbackRate = mode === 'edit' ? (hit.clip.speed || 1) : (st.speed || 1);
      video.muted = st.muted || !!hit.clip.muted;
      video.volume = Math.max(0, Math.min(1, ((hit.clip.volume ?? st.volume) / 100)));
    }
    updateLiveOverlays();
    syncUI();
  }

  function applyLive() {
    const hit = mapTimelineTime(st.clips, st.playhead);
    video.playbackRate = mode === 'edit' && hit ? (hit.clip.speed || 1) : st.speed;
    video.muted = st.muted || !!(hit && hit.clip.muted);
    video.volume = Math.max(0, Math.min(1, (st.volume / 100)));
    updateLiveOverlays();
  }

  let playheadLine = null;
  let playheadTag = null;
  function syncUI() {
    const total = mode === 'edit' ? timelineDuration(st.clips) : (Number.isFinite(video.duration) ? video.duration : (item.duration || 0));
    const cur = mode === 'edit' ? st.playhead : (video.currentTime || 0);
    playBtn.replaceChildren(iconEl(video.paused ? 'play' : 'pause', 18));
    muteBtn.classList.toggle('on', st.muted);
    timeLbl.textContent = `${fmtTimecode(cur)} / ${fmtTimecode(total)}`;
    if (total > 0) {
      seekRange.value = Math.round((cur / total) * 1000);
      const pct = Math.max(0, Math.min(100, (cur / total) * 100));
      if (playheadLine) playheadLine.style.left = `${pct}%`;
      if (playheadTag) playheadTag.textContent = fmtTimecode(cur);
    }
  }

  function capturePreviewThumb() {
    if (st.previewThumb || !video.videoWidth || !video.videoHeight) return;
    try {
      const k = Math.min(1, 160 / Math.max(video.videoWidth, video.videoHeight));
      const c = makeCanvas(Math.max(1, Math.round(video.videoWidth * k)), Math.max(1, Math.round(video.videoHeight * k)));
      ctx2d(c).drawImage(video, 0, 0, c.width, c.height);
      st.previewThumb = c.toDataURL('image/jpeg', 0.72);
    } catch { /* segue */ }
  }

  function attachLongPress(el, onTrigger) {
    let timer = 0, sx = 0, sy = 0;
    el.addEventListener('contextmenu', (e) => { e.preventDefault(); e.stopPropagation(); onTrigger(e.clientX, e.clientY); });
    el.addEventListener('pointerdown', (e) => {
      if (e.button === 2) return;
      sx = e.clientX; sy = e.clientY;
      timer = setTimeout(() => { timer = 0; onTrigger(sx, sy); }, 550);
    });
    const cancel = () => { if (timer) { clearTimeout(timer); timer = 0; } };
    el.addEventListener('pointermove', (e) => { if (timer && Math.hypot(e.clientX - sx, e.clientY - sy) > 10) cancel(); });
    el.addEventListener('pointerup', cancel);
    el.addEventListener('pointercancel', cancel);
  }

  function clipContextMenu(clip, x, y) {
    st.selectedClip = clip.id;
    showCtxMenu(x, y, [
      { label: t('vid_split'), icon: 'scissors', kbd: 'S', action: () => videoKeyAction('s') },
      'sep',
      { label: `${t('vid_speed')}: 0.5×`, icon: 'zap', action: () => { pushHistory(); clip.speed = 0.5; applyLive(); renderEditor(); } },
      { label: `${t('vid_speed')}: 1×`, icon: 'zap', action: () => { pushHistory(); clip.speed = 1; applyLive(); renderEditor(); } },
      { label: `${t('vid_speed')}: 1.5×`, icon: 'zap', action: () => { pushHistory(); clip.speed = 1.5; applyLive(); renderEditor(); } },
      { label: `${t('vid_speed')}: 2×`, icon: 'zap', action: () => { pushHistory(); clip.speed = 2; applyLive(); renderEditor(); } },
      'sep',
      { label: t('vid_fade_in_1s'), icon: 'sparkles', action: () => { pushHistory(); setClipFade(clip, 'in', clip.fadeIn ? 0 : 1); applyLive(); renderEditor(); } },
      { label: t('vid_fade_out_1s'), icon: 'sparkles', action: () => { pushHistory(); setClipFade(clip, 'out', clip.fadeOut ? 0 : 1); applyLive(); renderEditor(); } },
      { label: clip.muted ? t('vid_unmute_clip') : t('vid_mute_clip'), icon: 'volume', action: () => { pushHistory(); clip.muted = !clip.muted; applyLive(); renderEditor(); } },
      'sep',
      { label: t('duplicate'), icon: 'copy', kbd: 'Ctrl+D', action: () => videoKeyAction('d', true) },
      { label: t('vid_delete_clip'), icon: 'trash', kbd: 'Del', danger: true, action: () => videoKeyAction('Delete') },
    ]);
  }

  function titleContextMenu(ti, x, y) {
    st.selectedTitle = ti.id;
    st.tab = 'titles';
    showCtxMenu(x, y, [
      {
        label: t('duplicate'), icon: 'copy', action: () => {
          pushHistory();
          const dur = ti.end - ti.start;
          const total = timelineDuration(st.clips);
          const ns = Math.min(Math.max(0, total - dur), ti.end + 0.1);
          const cp = makeTitleItem(ti.text, ns, Math.min(total, ns + dur), ti);
          st.titles.push(cp);
          st.selectedTitle = cp.id;
          renderEditor();
        },
      },
      {
        label: t('delete'), icon: 'trash', danger: true, action: () => {
          pushHistory();
          st.titles = st.titles.filter((k) => k.id !== ti.id);
          st.selectedTitle = st.titles[0]?.id || null;
          renderEditor();
          applyLive();
        },
      },
    ]);
  }

  function renderEditor() {
    if (mode !== 'edit') return;
    capturePreviewThumb();
    const total = Math.max(0.1, timelineDuration(st.clips));
    const sel = st.clips.find((c) => c.id === st.selectedClip) || st.clips[0];
    if (sel) st.selectedClip = sel.id;
    const selTitle = st.titles.find((x) => x.id === st.selectedTitle) || st.titles[0] || null;
    if (selTitle && !st.selectedTitle) st.selectedTitle = selTitle.id;

    // 1) Régua de tempo com marcadores proporcionais
    const tickCount = Math.max(4, Math.min(12, Math.round(total < 15 ? total : 8)));
    const rulerTicks = [];
    for (let i = 0; i <= tickCount; i++) {
      const frac = i / tickCount;
      rulerTicks.push(h('span', { class: 'tl-tick', style: { left: `${frac * 100}%` } }, fmtTimecode(frac * total)));
    }
    const ruler = h('div', { class: 'tl-ruler' }, rulerTicks);

    // 2) Agulha vermelha com timecode flutuante
    playheadTag = h('span', { class: 'tl-ph-tag mono' }, fmtTimecode(st.playhead));
    playheadLine = h('div', { class: 'tl-playhead', style: { left: `${Math.min(100, (st.playhead / total) * 100)}%` } }, playheadTag);

    // 3) Pista T (Textos sobrepostos)
    const textLane = h('div', { class: 'tl-lane tl-lane-text' },
      st.titles.map((ti) => {
        const leftPct = Math.max(0, Math.min(100, (ti.start / total) * 100));
        const widthPct = Math.max(2, Math.min(100 - leftPct, ((ti.end - ti.start) / total) * 100));
        const lHandle = h('div', { class: 'tl-handle tl-handle-l', title: t('vid_trim_edge') });
        const rHandle = h('div', { class: 'tl-handle tl-handle-r', title: t('vid_trim_edge') });
        const block = h('div', {
          class: `tl-text-clip ${ti.id === st.selectedTitle ? 'on' : ''}`,
          style: { left: `${leftPct}%`, width: `${widthPct}%` },
          onclick: (e) => { e.stopPropagation(); st.selectedTitle = ti.id; st.tab = 'titles'; renderEditor(); },
        }, lHandle, h('span', { class: 'tl-clip-name' }, `T · ${ti.text}`), rHandle);

        const dragTitle = (kind, e) => {
          e.stopPropagation();
          pushHistory();
          const laneW = Math.max(1, textLane.getBoundingClientRect().width);
          const x0 = e.clientX, s0 = ti.start, e0 = ti.end;
          const onMove = (me) => {
            const dt = ((me.clientX - x0) / laneW) * total;
            if (kind === 'move') {
              const d = e0 - s0;
              ti.start = Math.max(0, Math.min(total - d, s0 + dt));
              ti.end = ti.start + d;
            } else if (kind === 'left') {
              ti.start = Math.max(0, Math.min(e0 - 0.3, s0 + dt));
            } else {
              ti.end = Math.max(s0 + 0.3, Math.min(total, e0 + dt));
            }
            block.style.left = `${(ti.start / total) * 100}%`;
            block.style.width = `${Math.max(2, ((ti.end - ti.start) / total) * 100)}%`;
            updateLiveOverlays();
          };
          const onUp = () => { window.removeEventListener('pointermove', onMove); window.removeEventListener('pointerup', onUp); renderEditor(); };
          window.addEventListener('pointermove', onMove);
          window.addEventListener('pointerup', onUp);
        };
        lHandle.addEventListener('pointerdown', (e) => dragTitle('left', e));
        rHandle.addEventListener('pointerdown', (e) => dragTitle('right', e));
        block.addEventListener('pointerdown', (e) => {
          if (e.button === 2 || e.target.closest('.tl-handle')) return;
          dragTitle('move', e);
        });
        attachLongPress(block, (x, y) => titleContextMenu(ti, x, y));
        return block;
      }));

    // 4) Pista V (Clipes de vídeo com Trim Handles + Fade Handles + Badges)
    const videoLane = h('div', { class: 'tl-lane tl-lane-video' },
      st.clips.map((c, idx) => {
        const dur = clipDuration(c);
        const pct = (dur / total) * 100;
        const fiPct = Math.min(48, ((c.fadeIn || 0) / dur) * 100);
        const foPct = Math.min(48, ((c.fadeOut || 0) / dur) * 100);

        const trimL = h('div', { class: 'tl-handle tl-handle-l', title: t('vid_trim_edge') });
        const trimR = h('div', { class: 'tl-handle tl-handle-r', title: t('vid_trim_edge') });
        const fadeL = h('div', { class: 'tl-fade-dot tl-fade-l', style: { left: `calc(${fiPct}% + 4px)` }, title: t('vid_fade_handle') });
        const fadeR = h('div', { class: 'tl-fade-dot tl-fade-r', style: { right: `calc(${foPct}% + 4px)` }, title: t('vid_fade_handle') });

        const clipEl = h('div', {
          class: `tl-clip ${c.id === st.selectedClip ? 'on' : ''} ${c.muted ? 'muted-clip' : ''}`,
          style: { width: `${pct}%` },
          onclick: (e) => { e.stopPropagation(); st.selectedClip = c.id; st.selectedTitle = null; renderEditor(); },
          title: `${t('vid_clip')} #${idx + 1} (${fmtTimecode(c.start)} → ${fmtTimecode(c.end)})`,
        },
          fiPct > 0.5 ? h('div', { class: 'tl-fade-wedge left', style: { width: `${fiPct}%` } }) : null,
          foPct > 0.5 ? h('div', { class: 'tl-fade-wedge right', style: { width: `${foPct}%` } }) : null,
          trimL,
          fadeL,
          h('span', { class: 'tl-clip-name' }, `#${idx + 1} · ${fmtTimecode(dur)}${c.speed !== 1 ? ` · ${c.speed}×` : ''}${c.muted ? ' · 🔇' : ''}`),
          h('div', { class: 'tl-badges' },
            c.transIn && c.transIn !== 'none' ? h('span', { class: 'tl-tr-badge' }, `↘ ${t(`vid_tr_${c.transIn}`)}`) : null,
            c.transOut && c.transOut !== 'none' ? h('span', { class: 'tl-tr-badge' }, `${t(`vid_tr_${c.transOut}`)} ↗`) : null,
            c.fadeOut > 0 ? h('span', { class: 'tl-tr-badge fade' }, `Fade ${c.fadeOut}s`) : null),
          fadeR,
          trimR);

        // Trim nas bordas (aumentar / diminuir duração do clipe)
        const startTrim = (edge, e) => {
          e.stopPropagation();
          pushHistory();
          const laneW = Math.max(1, videoLane.getBoundingClientRect().width);
          const x0 = e.clientX, origStart = c.start, origEnd = c.end;
          const onMove = (me) => {
            c.start = origStart; c.end = origEnd;
            const dt = ((me.clientX - x0) / laneW) * total;
            trimClipEdge(c, edge, dt, st.sourceDuration);
            renderEditor();
            syncUI();
          };
          const onUp = () => { window.removeEventListener('pointermove', onMove); window.removeEventListener('pointerup', onUp); renderEditor(); };
          window.addEventListener('pointermove', onMove);
          window.addEventListener('pointerup', onUp);
        };
        trimL.addEventListener('pointerdown', (e) => startTrim('left', e));
        trimR.addEventListener('pointerdown', (e) => startTrim('right', e));

        // Fade-in / Fade-out rápido arrastando os pontos superiores das bordas
        const startFade = (side, e) => {
          e.stopPropagation();
          pushHistory();
          const clipW = Math.max(1, clipEl.getBoundingClientRect().width);
          const x0 = e.clientX, f0 = side === 'in' ? (c.fadeIn || 0) : (c.fadeOut || 0);
          const onMove = (me) => {
            const dx = side === 'in' ? (me.clientX - x0) : (x0 - me.clientX);
            setClipFade(c, side, f0 + (dx / clipW) * dur);
            applyLive();
            renderEditor();
          };
          const onUp = () => { window.removeEventListener('pointermove', onMove); window.removeEventListener('pointerup', onUp); renderEditor(); };
          window.addEventListener('pointermove', onMove);
          window.addEventListener('pointerup', onUp);
        };
        fadeL.addEventListener('pointerdown', (e) => startFade('in', e));
        fadeR.addEventListener('pointerdown', (e) => startFade('out', e));

        attachLongPress(clipEl, (x, y) => clipContextMenu(c, x, y));
        return clipEl;
      }));

    // Área completa da timeline (com scrubbing na régua e nas pistas)
    const lanesArea = h('div', { class: 'tl-lanes-area' }, ruler, textLane, videoLane, playheadLine);
    const scrubAt = (clientX) => {
      const r = lanesArea.getBoundingClientRect();
      const frac = Math.max(0, Math.min(1, (clientX - r.left) / Math.max(1, r.width)));
      st.playing = false;
      video.pause();
      seekTimeline(frac * total);
    };
    lanesArea.addEventListener('pointerdown', (e) => {
      if (e.button === 2 || e.target.closest('.tl-handle') || e.target.closest('.tl-fade-dot') || e.target.closest('.tl-text-clip')) return;
      scrubAt(e.clientX);
      const onMove = (me) => scrubAt(me.clientX);
      const onUp = () => { window.removeEventListener('pointermove', onMove); window.removeEventListener('pointerup', onUp); };
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
    });

    const timelineBoard = h('div', { class: 'tl-board' },
      h('div', { class: 'tl-headers' },
        h('div', { class: 'tl-head-cell ruler-cell mono' }, '00:00'),
        h('div', { class: 'tl-head-cell text-cell', title: t('vid_tab_titles') }, iconEl('type', 13), h('span', {}, 'T')),
        h('div', { class: 'tl-head-cell vid-cell', title: t('vid_tab_timeline') }, iconEl('film', 13), h('span', {}, 'V'))),
      lanesArea);

    const toolbar = h('div', { class: 'vid-ed-head' },
      h('div', { class: 'row gap-sm wrap' },
        iconEl('film', 16),
        h('b', {}, t('vid_editor_title')),
        h('span', { class: 'badge' }, `${st.clips.length} ${t('vid_clips')} · ${fmtTimecode(total)}`),
        segmented([
          { value: 'timeline', label: t('vid_tab_timeline'), icon: 'scissors' },
          { value: 'effects', label: t('vid_tab_effects'), icon: 'sparkles' },
          { value: 'titles', label: t('vid_tab_titles'), icon: 'type' },
        ], st.tab, (v) => { st.tab = v; renderEditor(); }, 'sm')),
      h('div', { class: 'row gap-sm wrap' },
        btn(t('vid_split'), 'scissors', () => videoKeyAction('s'), 'ghost xs', 'S'),
        btn(t('vid_add_text'), 'type', () => {
          pushHistory();
          const nt = makeTitleItem(t('vid_default_title'), st.playhead, Math.min(total, st.playhead + Math.min(3.5, total)));
          st.titles.push(nt);
          st.selectedTitle = nt.id;
          st.tab = 'titles';
          renderEditor();
          applyLive();
        }, 'ghost xs'),
        btn(t('vid_delete_clip'), 'trash', () => videoKeyAction('Delete'), `ghost xs danger ${st.clips.length <= 1 && !st.selectedTitle ? 'disabled' : ''}`, 'Del'),
        btn(t('duplicate'), 'copy', () => videoKeyAction('d', true), 'ghost xs', 'Ctrl+D'),
        iconBtn('undo', t('undo'), undo, `xs ${st.history.length ? '' : 'disabled'}`),
        iconBtn('redo', t('redo'), redo, `xs ${st.future.length ? '' : 'disabled'}`),
        btn(t('vid_export'), 'download', () => exportTimelineVideo(video, item, st), 'primary sm')));

    let tabBody;
    if (st.tab === 'timeline') {
      tabBody = h('div', { class: 'vid-ed-grid' },
        sel ? h('div', { class: 'vid-ed-sec' },
          h('div', { class: 'vid-ed-label' }, `${t('vid_selected_clip')} (${fmtTimecode(sel.start)} → ${fmtTimecode(sel.end)})`),
          slider({
            label: t('vid_speed'), min: 0.25, max: 4, step: 0.25, value: sel.speed || 1, reset: 1, format: (v) => `${v}×`,
            onInput: (v) => { sel.speed = v; applyLive(); syncUI(); }, onChange: () => renderEditor(),
          }),
          slider({
            label: t('vid_volume'), min: 0, max: 150, step: 5, value: sel.volume ?? 100, reset: 100, format: (v) => `${v}%`,
            onInput: (v) => { sel.volume = v; st.volume = Math.min(100, v); applyLive(); },
          }),
          h('div', { class: 'row gap-sm' },
            slider({
              label: t('vid_fade_in'), min: 0, max: 3, step: 0.2, value: sel.fadeIn || 0, reset: 0, format: (v) => `${v}s`,
              onInput: (v) => { setClipFade(sel, 'in', v); applyLive(); }, onChange: () => renderEditor(),
            }),
            slider({
              label: t('vid_fade_out'), min: 0, max: 3, step: 0.2, value: sel.fadeOut || 0, reset: 0, format: (v) => `${v}s`,
              onInput: (v) => { setClipFade(sel, 'out', v); applyLive(); }, onChange: () => renderEditor(),
            }))) : null,
        sel ? h('div', { class: 'vid-ed-sec' },
          h('div', { class: 'vid-ed-label' }, t('vid_trans_in')),
          h('div', { class: 'vid-presets' }, VIDEO_TRANSITIONS.map((tr) =>
            h('button', {
              class: `chip sm ${sel.transIn === tr ? 'on' : ''}`,
              onclick: () => { pushHistory(); sel.transIn = tr; applyLive(); renderEditor(); },
            }, t(`vid_tr_${tr}`)))),
          h('div', { class: 'vid-ed-label', style: { marginTop: '6px' } }, t('vid_trans_out')),
          h('div', { class: 'vid-presets' }, VIDEO_TRANSITIONS.map((tr) =>
            h('button', {
              class: `chip sm ${sel.transOut === tr ? 'on' : ''}`,
              onclick: () => { pushHistory(); sel.transOut = tr; applyLive(); renderEditor(); },
            }, t(`vid_tr_${tr}`)))),
          h('div', { class: 'row gap-sm wrap', style: { marginTop: '6px' } },
            btn(t('rotate_left'), 'rotateCcw', () => { st.rotate = (st.rotate + 270) % 360; applyLive(); }, 'ghost xs'),
            btn(t('rotate_right'), 'rotateCw', () => { st.rotate = (st.rotate + 90) % 360; applyLive(); }, 'ghost xs'),
            btn(t('flip_h'), 'flipH', () => { st.flipH = !st.flipH; applyLive(); }, 'ghost xs'),
            btn(t('flip_v'), 'flipV', () => { st.flipV = !st.flipV; applyLive(); }, 'ghost xs'))) : null);
    } else if (st.tab === 'effects') {
      // Banco visual de filtros com prévia real do frame do vídeo!
      tabBody = h('div', { class: 'vid-ed-grid' },
        h('div', { class: 'vid-ed-sec' },
          h('div', { class: 'vid-ed-label' }, t('vid_color_section')),
          h('div', { class: 'vid-filter-bank' }, VIDEO_PRESETS.map((p) =>
            h('button', {
              class: `vid-flt-card ${st.preset === p.id ? 'on' : ''}`,
              onclick: () => { st.preset = p.id; applyLive(); renderEditor(); },
            },
              st.previewThumb
                ? h('img', { src: st.previewThumb, alt: '', style: { filter: p.filter || 'none' } })
                : h('div', { class: 'vid-flt-ph', style: { filter: p.filter || 'none' } }),
              h('span', {}, t(`vid_preset_${p.id}`)))))),
        h('div', { class: 'vid-ed-sec' },
          h('div', { class: 'vid-ed-label' }, t('tab_adjust')),
          slider({ label: t('adj_brightness'), min: 50, max: 160, value: st.brightness, reset: 100, format: (v) => `${v}%`, onInput: (v) => { st.brightness = v; applyLive(); } }),
          slider({ label: t('adj_contrast'), min: 50, max: 160, value: st.contrast, reset: 100, format: (v) => `${v}%`, onInput: (v) => { st.contrast = v; applyLive(); } }),
          slider({ label: t('adj_saturation'), min: 0, max: 200, value: st.saturation, reset: 100, format: (v) => `${v}%`, onInput: (v) => { st.saturation = v; applyLive(); } }),
          slider({ label: t('adj_blur'), min: 0, max: 20, value: st.blur, reset: 0, format: (v) => `${v}`, onInput: (v) => { st.blur = v; applyLive(); } })));
    } else {
      tabBody = h('div', { class: 'vid-ed-grid' },
        h('div', { class: 'vid-ed-sec' },
          h('div', { class: 'row gap-sm' },
            h('div', { class: 'vid-ed-label grow' }, t('vid_overlay_section')),
            btn(t('vid_add_text'), 'plus', () => {
              pushHistory();
              const nt = makeTitleItem(t('vid_default_title'), st.playhead, Math.min(total, st.playhead + Math.min(3.5, total)));
              st.titles.push(nt);
              st.selectedTitle = nt.id;
              renderEditor();
              applyLive();
            }, 'primary xs')),
          selTitle ? h('div', { class: 'col gap-sm' },
            h('input', {
              class: 'text sm', value: selTitle.text, maxlength: 100, placeholder: t('vid_text_ph'),
              oninput: (e) => { selTitle.text = e.target.value; applyLive(); },
              onchange: () => renderEditor(),
            }),
            h('div', { class: 'row gap-sm wrap' },
              h('select', {
                class: 'select sm',
                onchange: (e) => {
                  selTitle.pos = e.target.value;
                  selTitle.x = 50;
                  selTitle.y = selTitle.pos === 'top' ? 14 : selTitle.pos === 'center' ? 50 : 85;
                  applyLive();
                },
              }, ['top', 'center', 'bottom'].map((pos) => h('option', { value: pos, selected: selTitle.pos === pos }, t(`vid_pos_${pos}`)))),
              h('div', { class: 'vid-color-swatches' },
                ['#ffffff', '#fde047', '#f87171', '#38bdf8', '#34d399', '#c084fc', '#fb923c', '#111827'].map((hex) =>
                  h('button', {
                    type: 'button',
                    class: `vid-swatch ${(selTitle.color || '#ffffff').toLowerCase() === hex ? 'on' : ''}`,
                    style: { background: hex },
                    title: hex,
                    onclick: () => { selTitle.color = hex; applyLive(); renderEditor(); },
                  })),
                h('input', {
                  type: 'color',
                  value: selTitle.color || '#ffffff',
                  oninput: (e) => { selTitle.color = e.target.value; applyLive(); },
                  onchange: (e) => { selTitle.color = e.target.value; applyLive(); renderEditor(); },
                })),
              btn(t('delete'), 'trash', () => {
                pushHistory();
                st.titles = st.titles.filter((k) => k.id !== selTitle.id);
                st.selectedTitle = st.titles[0]?.id || null;
                renderEditor();
                applyLive();
              }, 'ghost xs danger')),
            h('small', { class: 'muted' }, t('vid_drag_text_hint')),
            slider({
              label: t('vid_text_size'), min: 16, max: 96, step: 2, value: selTitle.size || 44, reset: 44, format: (v) => `${v}px`,
              onInput: (v) => { selTitle.size = v; applyLive(); },
            })) : h('p', { class: 'muted small' }, t('vid_no_titles_hint'))),
        selTitle ? h('div', { class: 'vid-ed-sec' },
          h('div', { class: 'vid-ed-label' }, t('vid_text_anim')),
          h('div', { class: 'vid-presets' }, VIDEO_TEXT_STYLES.map((ts) =>
            h('button', {
              class: `chip sm ${selTitle.style === ts ? 'on' : ''}`,
              onclick: () => {
                selTitle.style = ts;
                // Posiciona a agulha no início do texto e toca para prévia imediata da animação!
                seekTimeline(selTitle.start);
                renderEditor();
              },
            }, t(`vid_tstyle_${ts}`))))) : null);
    }

    editorHost.replaceChildren(toolbar, timelineBoard, tabBody);
  }

  // Avanço contínuo pela timeline multi-clipe (CORRIGIDO: nunca trava em cortes contíguos!).
  let rafId = 0;
  let seekingNext = false;
  const tickPlay = () => {
    if (!activeVideo || activeVideo.video !== video) return;
    if (mode === 'edit' && !video.paused && Number.isFinite(video.duration)) {
      let idx = Math.max(0, Math.min(st.clips.length - 1, st.activeClipIdx));
      const clip = st.clips[idx];
      let offset = 0;
      for (let i = 0; i < idx; i++) offset += clipDuration(st.clips[i]);
      const dur = clipDuration(clip);

      if (!seekingNext && video.currentTime >= clip.end - 0.035) {
        if (idx + 1 < st.clips.length) {
          const nxt = st.clips[idx + 1];
          st.activeClipIdx = idx + 1;
          st.playhead = offset + dur + 0.002;
          video.playbackRate = nxt.speed || 1;
          video.muted = st.muted || !!nxt.muted;
          if (Math.abs(video.currentTime - nxt.start) > 0.09) {
            seekingNext = true;
            video.currentTime = nxt.start;
            setTimeout(() => { seekingNext = false; }, 120);
          }
          if (video.paused && st.playing) video.play().catch(() => {});
        } else {
          st.playing = false;
          video.pause();
          st.playhead = timelineDuration(st.clips);
          syncUI();
          updateLiveOverlays();
          return;
        }
      } else if (!seekingNext) {
        st.playhead = offset + Math.max(0, Math.min(dur, (video.currentTime - clip.start) / (clip.speed || 1)));
      }
      updateLiveOverlays();
      syncUI();
    }
    rafId = requestAnimationFrame(tickPlay);
    if (activeVideo) activeVideo.raf = rafId;
  };

  video.onloadedmetadata = () => {
    if (Number.isFinite(video.duration) && video.duration > 0) {
      item.duration = video.duration;
      st.sourceDuration = video.duration;
      if (!st.initialized) {
        st.clips = makeInitialClips(video.duration);
        st.selectedClip = st.clips[0].id;
        st.initialized = true;
      }
    }
    item.w = video.videoWidth || item.w;
    item.h = video.videoHeight || item.h;
    applyLive();
    renderEditor();
    seekTimeline(st.playhead);
    hooks.onMeta?.(item);
    if (wasPlaying) { st.playing = true; video.play().catch(() => {}); }
  };
  video.onloadeddata = () => { capturePreviewThumb(); if (mode === 'edit' && st.tab === 'effects') renderEditor(); };
  video.ontimeupdate = () => { if (mode !== 'edit') syncUI(); };
  video.onplay = () => { st.playing = true; syncUI(); rafId = requestAnimationFrame(tickPlay); };
  video.onpause = () => { syncUI(); };
  video.onerror = () => { if (video.getAttribute('src')) toast(t('vid_unsupported'), 'warn', 6000); };

  wrap.replaceChildren(h('div', { class: `vid-shell ${mode}` }, viewport, controls, editorHost));
  wrap.hidden = false;
  activeVideo = { item, mode, video, state: st, syncUI, applyLive, seekTimeline, pushHistory, undo, redo, renderEditor, raf: rafId };
  applyLive();
  renderEditor();
  syncUI();
}

function drawProcessedFrame(canvas, video, st, tOut = 0, trans = { alpha: 1, kind: 'none', progress: 1 }) {
  const x = ctx2d(canvas);
  const w = canvas.width, h0 = canvas.height;
  x.save();
  x.fillStyle = trans.kind === 'flash' && trans.progress < 1 ? '#ffffff' : '#000000';
  x.fillRect(0, 0, w, h0);
  x.globalAlpha = trans.alpha;
  x.filter = videoFilterCSS(st);
  const slideOff = trans.kind === 'slide' ? (1 - trans.progress) * w * 0.22 : 0;
  const zoomK = trans.kind === 'zoom' ? 1 + (1 - trans.progress) * 0.14 : 1;
  x.translate(w / 2 + slideOff, h0 / 2);
  x.scale(zoomK, zoomK);
  if (st.rotate) x.rotate((st.rotate * Math.PI) / 180);
  x.scale(st.flipH ? -1 : 1, st.flipV ? -1 : 1);
  const rot90 = st.rotate === 90 || st.rotate === 270;
  const dw = rot90 ? h0 : w, dh = rot90 ? w : h0;
  x.drawImage(video, -dw / 2, -dh / 2, dw, dh);
  x.restore();

  // Desenha textos animados ativos no canal de textos
  for (const ti of st.titles || []) {
    const frame = computeTitleFrame(ti, tOut);
    if (!frame) continue;
    const { title, prog, outAlpha, visibleText } = frame;
    const fs = Math.max(16, Math.round((title.size || 44) * (Math.min(w, h0) / 720)));
    x.save();
    x.font = `700 ${fs}px system-ui, -apple-system, sans-serif`;
    x.textAlign = 'center';
    x.textBaseline = 'middle';
    const px = Number.isFinite(title.x) ? (w * title.x) / 100 : w / 2;
    const py = Number.isFinite(title.y) ? (h0 * title.y) / 100 : (title.pos === 'top' ? fs * 1.6 : title.pos === 'center' ? h0 / 2 : h0 - fs * 1.6);
    const dy = title.style === 'slideUp' ? (1 - prog) * fs : 0;
    const dx = title.style === 'lower' ? -(1 - prog) * fs * 1.8 : 0;
    const sc = title.style === 'zoom' ? 0.65 + 0.35 * prog : 1;
    x.globalAlpha = (title.style === 'fade' || title.style === 'slideUp' || title.style === 'zoom' || title.style === 'cinema' || title.style === 'lower' ? prog : 1) * outAlpha;
    x.translate(px + dx, py + dy);
    x.scale(sc, sc);
    if (title.style === 'cinema' || title.style === 'lower') {
      const m = x.measureText(visibleText);
      x.fillStyle = 'rgba(0,0,0,0.65)';
      x.fillRect(-m.width / 2 - 20, -fs * 0.72, m.width + 40, fs * 1.44);
    }
    if (title.style === 'neon') {
      x.shadowColor = title.color || '#3bc9db';
      x.shadowBlur = 18;
    }
    x.lineWidth = Math.max(3, fs * 0.14);
    x.strokeStyle = 'rgba(0,0,0,0.75)';
    x.strokeText(visibleText, 0, 0, w * 0.9);
    x.fillStyle = title.color || '#ffffff';
    x.fillText(visibleText, 0, 0, w * 0.9);
    x.restore();
  }
}

async function exportTimelineVideo(video, item, st) {
  if (!video.videoWidth || !video.videoHeight || !Number.isFinite(video.duration)) { toast(t('vid_loading'), 'info'); return; }
  if (typeof MediaRecorder === 'undefined') { toast(t('vid_export_unsupported'), 'warn'); return; }
  const mimeCandidates = [
    { mime: 'video/mp4;codecs=avc1.42E01E,mp4a.40.2', ext: 'mp4' },
    { mime: 'video/mp4', ext: 'mp4' },
    { mime: 'video/webm;codecs=vp9,opus', ext: 'webm' },
    { mime: 'video/webm;codecs=vp8,opus', ext: 'webm' },
    { mime: 'video/webm', ext: 'webm' },
  ];
  const chosen = mimeCandidates.find((c) => MediaRecorder.isTypeSupported(c.mime)) || { mime: 'video/webm', ext: 'webm' };
  const stem = item.name.replace(/\.[^.]+$/, '');
  const defPath = item.path.replace(/[^/\\]+$/, `${stem}-editado.${chosen.ext}`);
  const dest = await window.prisma.fs.save({ title: t('vid_export'), defaultPath: defPath, filters: [{ name: chosen.ext.toUpperCase(), extensions: [chosen.ext] }] });
  if (!dest) return;

  const rot90 = st.rotate === 90 || st.rotate === 270;
  const rawW = rot90 ? video.videoHeight : video.videoWidth;
  const rawH = rot90 ? video.videoWidth : video.videoHeight;
  const k = Math.min(1, 1280 / Math.max(rawW, rawH));
  const canvas = makeCanvas(Math.max(2, Math.round((rawW * k) / 2) * 2), Math.max(2, Math.round((rawH * k) / 2) * 2));

  const totalOut = Math.max(0.1, timelineDuration(st.clips));
  let cancelled = false, raf = 0;
  const b = busy(t('vid_exporting'), `${st.clips.length} ${t('vid_clips')} · ${fmtTimecode(totalOut)}`, { onCancel: () => { cancelled = true; } });
  const prevPaused = video.paused, prevTime = video.currentTime, prevMuted = video.muted;

  try {
    video.pause();
    const stream = canvas.captureStream(30);
    if (!st.muted) {
      try {
        const vs = video.captureStream?.() || video.mozCaptureStream?.();
        for (const tr of vs?.getAudioTracks?.() || []) stream.addTrack(tr);
      } catch { /* sem áudio */ }
    }
    const chunks = [];
    const rec = new MediaRecorder(stream, { mimeType: chosen.mime, videoBitsPerSecond: 4_800_000 });
    rec.ondataavailable = (e) => { if (e.data && e.data.size) chunks.push(e.data); };
    const stopped = new Promise((res) => { rec.onstop = res; });
    rec.start(250);

    let elapsed = 0;
    for (const clip of st.clips) {
      if (cancelled) break;
      video.currentTime = clip.start;
      await new Promise((r) => { video.onseeked = r; setTimeout(r, 400); });
      video.onseeked = null;
      video.playbackRate = clip.speed || 1;
      video.muted = st.muted || !!clip.muted;
      const cDur = clipDuration(clip);
      await video.play();
      await new Promise((res) => {
        const step = () => {
          if (cancelled) { video.pause(); return res(); }
          const local = Math.max(0, (video.currentTime - clip.start) / (clip.speed || 1));
          const trans = computeClipTransition(clip, local, cDur);
          drawProcessedFrame(canvas, video, st, elapsed + local, trans);
          b.progress(Math.min(0.99, (elapsed + local) / totalOut));
          if (video.currentTime >= clip.end - 0.04 || video.ended) { video.pause(); return res(); }
          raf = requestAnimationFrame(step);
        };
        raf = requestAnimationFrame(step);
      });
      elapsed += cDur;
    }
    if (rec.state !== 'inactive') rec.stop();
    await Promise.race([stopped, new Promise((r) => setTimeout(r, 4000))]);
    if (!cancelled) {
      b.progress(1);
      const buf = new Uint8Array(await new Blob(chunks, { type: chosen.mime }).arrayBuffer());
      await window.prisma.fs.write(dest, buf);
      toast(t('vid_export_ok'), 'ok', 4000);
    }
  } catch (err) {
    toast(err?.message || t('vid_export_fail'), 'err');
  } finally {
    if (raf) cancelAnimationFrame(raf);
    b.done();
    video.pause();
    video.playbackRate = st.speed;
    video.muted = prevMuted;
    try { video.currentTime = prevTime; } catch { /* segue */ }
    if (!prevPaused) video.play().catch(() => {});
  }
}
