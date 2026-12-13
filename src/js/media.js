// Mídias: classificação (foto, vídeo, música/áudio, RAW, GIF, captura de tela),
// miniaturas de vídeo, player integrado e Editor de Vídeo estilo iMovie / GCP-Video Editor
// com timeline visual, agulha arrastável, cortes com atalho S, exclusão visual de trechos,
// transições, filtros e banco de textos animados.
import { isRaw } from './exif.js';
import { t } from './i18n.js';
import { h, $, iconEl, iconBtn, btn, toast, busy, fmtBytes, slider, segmented } from './ui.js';
import { makeCanvas, ctx2d } from './doc.js';

export const VIDEO_EXT = ['mp4', 'm4v', 'mov', 'webm', 'mkv', 'avi', 'ogv', '3gp', 'wmv', 'flv', 'mts', 'm2ts', 'ts'];
export const AUDIO_EXT = ['mp3', 'flac', 'wav', 'ogg', 'opus', 'm4a', 'aac', 'wma', 'aiff', 'aif', 'alac', 'amr'];
const VIDEO_SET = new Set(VIDEO_EXT);
const AUDIO_SET = new Set(AUDIO_EXT);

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

// Miniatura de vídeo sob demanda usando streaming local (Range 206).
export async function videoThumb(item) {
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

// Funções puras de timeline (testáveis em Node!).
let clipSeq = 1;
export function makeInitialClips(duration) {
  const d = Math.max(0.1, Number(duration) || 10);
  return [{ id: `c${clipSeq++}`, start: 0, end: d, speed: 1, volume: 100, muted: false, transition: 'none' }];
}

export function timelineDuration(clips) {
  return clips.reduce((s, c) => s + Math.max(0.05, (c.end - c.start) / (c.speed || 1)), 0);
}

// Mapeia tempo da timeline (tOut) -> { clip, index, sourceTime, localTime, clipDur }.
export function mapTimelineTime(clips, tOut) {
  let acc = 0;
  for (let i = 0; i < clips.length; i++) {
    const c = clips[i];
    const dur = Math.max(0.05, (c.end - c.start) / (c.speed || 1));
    if (tOut <= acc + dur || i === clips.length - 1) {
      const local = Math.max(0, Math.min(dur, tOut - acc));
      return { clip: c, index: i, sourceTime: c.start + local * (c.speed || 1), localTime: local, clipDur: dur, offset: acc };
    }
    acc += dur;
  }
  return null;
}

// Corta o clipe exatamente na agulha (tOut), dividindo em dois clipes independentes.
export function splitClipsAt(clips, tOut) {
  const hit = mapTimelineTime(clips, tOut);
  if (!hit) return clips;
  const { clip, index, sourceTime } = hit;
  if (sourceTime - clip.start < 0.15 || clip.end - sourceTime < 0.15) return clips;
  const left = { ...clip, end: sourceTime };
  const right = { ...clip, id: `c${clipSeq++}`, start: sourceTime };
  const next = [...clips];
  next.splice(index, 1, left, right);
  return next;
}

// Exclui o clipe selecionado (Ripple Delete — fecha o espaço automaticamente).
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

export function videoTransformCSS(st) {
  const t0 = [];
  if (st.rotate) t0.push(`rotate(${st.rotate}deg)`);
  if (st.flipH || st.flipV) t0.push(`scale(${st.flipH ? -1 : 1}, ${st.flipV ? -1 : 1})`);
  return t0.join(' ') || 'none';
}

// Estado ativo do player/editor de vídeo.
let activeVideo = null;
export const isVideoActive = () => !!activeVideo;
export const activeVideoItem = () => activeVideo?.item || null;

export function closeVideoView() {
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

export function toggleVideoPlay() {
  if (!activeVideo) return false;
  const { video, state, seekTimeline } = activeVideo;
  if (video.paused) {
    const total = timelineDuration(state.clips);
    if (state.playhead >= total - 0.05) seekTimeline(0);
    video.play().catch(() => {});
  } else {
    video.pause();
  }
  return true;
}

export function videoKeyAction(key, ctrl = false, shift = false) {
  if (!activeVideo) return false;
  const { video, state, seekTimeline, pushHistory, undo, redo, renderEditor } = activeVideo;
  if (key === ' ') { toggleVideoPlay(); return true; }
  if (key === ',' || key === '<') { video.pause(); seekTimeline(Math.max(0, state.playhead - 1 / 30)); return true; }
  if (key === '.' || key === '>') { video.pause(); seekTimeline(Math.min(timelineDuration(state.clips), state.playhead + 1 / 30)); return true; }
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

// Abre o Player ou o Editor de Vídeo com Timeline (estilo iMovie / GCP-Video Editor).
export function openVideoView(item, mode = 'viewer', hooks = {}) {
  const wrap = $('#video-stage');
  if (!wrap) return;
  const reuse = activeVideo && activeVideo.item.path === item.path;
  const st = reuse ? activeVideo.state : {
    clips: makeInitialClips(item.duration || 10),
    selectedClip: null,
    playhead: 0,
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
    text: '',
    textStyle: 'fade',
    textPos: 'bottom',
    textColor: '#ffffff',
    history: [],
    future: [],
    initialized: false,
  };
  if (!st.selectedClip && st.clips.length) st.selectedClip = st.clips[0].id;
  const wasPlaying = reuse ? !activeVideo.video.paused : mode === 'viewer';
  if (activeVideo) closeVideoView();

  const url = window.prisma?.mediaURL?.(item.path) || '';
  const video = h('video', { class: 'vid-el', src: url, playsInline: true, preload: 'auto', crossOrigin: 'anonymous' });
  const textPreview = h('div', { class: 'vid-text-ov', hidden: true });
  const transOverlay = h('div', { class: 'vid-trans-ov' });
  const viewport = h('div', { class: 'vid-viewport', onclick: () => toggleVideoPlay() }, video, transOverlay, textPreview);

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
      if (sel && mode === 'edit') sel.speed = sp;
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
    btn(t('vid_capture_frame'), 'camera', captureFrame, 'ghost sm'),
    mode === 'viewer' ? btn(t('vid_quick_edit'), 'film', () => hooks.onSwitchMode?.('edit'), 'primary sm') : null,
    fsBtn);

  const editorHost = h('div', { class: 'vid-editor-dock', hidden: mode !== 'edit' });

  const snapshot = () => JSON.stringify(st.clips);
  const pushHistory = () => {
    st.history.push(snapshot());
    if (st.history.length > 40) st.history.shift();
    st.future = [];
  };
  const undo = () => {
    if (!st.history.length) return;
    st.future.push(snapshot());
    st.clips = JSON.parse(st.history.pop());
    st.selectedClip = st.clips[0]?.id || null;
    renderEditor();
  };
  const redo = () => {
    if (!st.future.length) return;
    st.history.push(snapshot());
    st.clips = JSON.parse(st.future.pop());
    st.selectedClip = st.clips[0]?.id || null;
    renderEditor();
  };

  function seekTimeline(tOut) {
    const total = timelineDuration(st.clips);
    st.playhead = Math.max(0, Math.min(total, tOut));
    const hit = mapTimelineTime(st.clips, st.playhead);
    if (hit && Number.isFinite(video.duration)) {
      if (Math.abs(video.currentTime - hit.sourceTime) > 0.04) video.currentTime = hit.sourceTime;
      video.playbackRate = mode === 'edit' ? (hit.clip.speed || 1) : (st.speed || 1);
      video.muted = st.muted || !!hit.clip.muted;
      video.volume = Math.max(0, Math.min(1, ((hit.clip.volume ?? st.volume) / 100)));
    }
    syncUI();
  }

  function applyLive() {
    video.style.filter = videoFilterCSS(st);
    video.style.transform = videoTransformCSS(st);
    const hit = mapTimelineTime(st.clips, st.playhead);
    video.playbackRate = mode === 'edit' && hit ? (hit.clip.speed || 1) : st.speed;
    video.muted = st.muted || !!(hit && hit.clip.muted);
    video.volume = Math.max(0, Math.min(1, (st.volume / 100)));
    if (st.text.trim()) {
      textPreview.textContent = st.text;
      textPreview.dataset.pos = st.textPos;
      textPreview.dataset.style = st.textStyle;
      textPreview.style.color = st.textColor || '#ffffff';
      textPreview.hidden = false;
    } else {
      textPreview.hidden = true;
    }
  }

  let playheadLine = null;
  function syncUI() {
    const total = mode === 'edit' ? timelineDuration(st.clips) : (Number.isFinite(video.duration) ? video.duration : (item.duration || 0));
    const cur = mode === 'edit' ? st.playhead : (video.currentTime || 0);
    playBtn.replaceChildren(iconEl(video.paused ? 'play' : 'pause', 18));
    muteBtn.classList.toggle('on', st.muted);
    timeLbl.textContent = `${fmtTimecode(cur)} / ${fmtTimecode(total)}`;
    if (total > 0) {
      seekRange.value = Math.round((cur / total) * 1000);
      if (playheadLine) playheadLine.style.left = `${Math.max(0, Math.min(100, (cur / total) * 100))}%`;
    }
  }

  function renderEditor() {
    if (mode !== 'edit') return;
    const total = Math.max(0.1, timelineDuration(st.clips));
    const sel = st.clips.find((c) => c.id === st.selectedClip) || st.clips[0];
    if (sel) st.selectedClip = sel.id;

    // Régua + pista visual de clipes + agulha vermelha arrastável (estilo iMovie / GCP-Video Editor)
    playheadLine = h('div', { class: 'tl-playhead', style: { left: `${Math.min(100, (st.playhead / total) * 100)}%` } });
    const track = h('div', { class: 'tl-track' },
      st.clips.map((c, idx) => {
        const dur = Math.max(0.05, (c.end - c.start) / (c.speed || 1));
        const pct = (dur / total) * 100;
        return h('div', {
          class: `tl-clip ${c.id === st.selectedClip ? 'on' : ''}`,
          style: { width: `${pct}%` },
          onclick: (e) => { e.stopPropagation(); st.selectedClip = c.id; renderEditor(); },
          title: `${t('vid_clip')} #${idx + 1} (${fmtTimecode(c.start)} → ${fmtTimecode(c.end)})`,
        },
          h('span', { class: 'tl-clip-name' }, `#${idx + 1} · ${fmtTimecode(dur)}${c.speed !== 1 ? ` · ${c.speed}×` : ''}`),
          c.transition && c.transition !== 'none' ? h('span', { class: 'tl-tr-badge' }, t(`vid_tr_${c.transition}`)) : null);
      }),
      playheadLine);

    const scrubAt = (clientX) => {
      const r = track.getBoundingClientRect();
      const frac = Math.max(0, Math.min(1, (clientX - r.left) / Math.max(1, r.width)));
      video.pause();
      seekTimeline(frac * total);
    };
    track.addEventListener('pointerdown', (e) => {
      if (e.target.closest('.tl-clip') && e.detail === 1) {
        // Permite selecionar o clipe e mover a agulha para o ponto clicado.
        scrubAt(e.clientX);
      } else {
        scrubAt(e.clientX);
      }
      const onMove = (me) => scrubAt(me.clientX);
      const onUp = () => { window.removeEventListener('pointermove', onMove); window.removeEventListener('pointerup', onUp); };
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
    });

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
        btn(t('vid_delete_clip'), 'trash', () => videoKeyAction('Delete'), `ghost xs danger ${st.clips.length <= 1 ? 'disabled' : ''}`, 'Del'),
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
          })) : null,
        sel ? h('div', { class: 'vid-ed-sec' },
          h('div', { class: 'vid-ed-label' }, t('vid_transitions')),
          h('div', { class: 'vid-presets' }, VIDEO_TRANSITIONS.map((tr) =>
            h('button', {
              class: `chip sm ${sel.transition === tr ? 'on' : ''}`,
              onclick: () => { pushHistory(); sel.transition = tr; renderEditor(); },
            }, t(`vid_tr_${tr}`)))),
          h('div', { class: 'row gap-sm wrap', style: { marginTop: '6px' } },
            btn(t('rotate_left'), 'rotateCcw', () => { st.rotate = (st.rotate + 270) % 360; applyLive(); }, 'ghost xs'),
            btn(t('rotate_right'), 'rotateCw', () => { st.rotate = (st.rotate + 90) % 360; applyLive(); }, 'ghost xs'),
            btn(t('flip_h'), 'flipH', () => { st.flipH = !st.flipH; applyLive(); }, 'ghost xs'),
            btn(t('flip_v'), 'flipV', () => { st.flipV = !st.flipV; applyLive(); }, 'ghost xs'))) : null);
    } else if (st.tab === 'effects') {
      tabBody = h('div', { class: 'vid-ed-grid' },
        h('div', { class: 'vid-ed-sec' },
          h('div', { class: 'vid-ed-label' }, t('vid_color_section')),
          h('div', { class: 'vid-presets' }, VIDEO_PRESETS.map((p) =>
            h('button', {
              class: `chip sm ${st.preset === p.id ? 'on' : ''}`,
              onclick: () => { st.preset = p.id; applyLive(); renderEditor(); },
            }, t(`vid_preset_${p.id}`))))),
        h('div', { class: 'vid-ed-sec' },
          h('div', { class: 'vid-ed-label' }, t('tab_adjust')),
          slider({ label: t('adj_brightness'), min: 50, max: 160, value: st.brightness, reset: 100, format: (v) => `${v}%`, onInput: (v) => { st.brightness = v; applyLive(); } }),
          slider({ label: t('adj_contrast'), min: 50, max: 160, value: st.contrast, reset: 100, format: (v) => `${v}%`, onInput: (v) => { st.contrast = v; applyLive(); } }),
          slider({ label: t('adj_saturation'), min: 0, max: 200, value: st.saturation, reset: 100, format: (v) => `${v}%`, onInput: (v) => { st.saturation = v; applyLive(); } }),
          slider({ label: t('adj_blur'), min: 0, max: 20, value: st.blur, reset: 0, format: (v) => `${v}`, onInput: (v) => { st.blur = v; applyLive(); } })));
    } else {
      tabBody = h('div', { class: 'vid-ed-grid' },
        h('div', { class: 'vid-ed-sec' },
          h('div', { class: 'vid-ed-label' }, t('vid_overlay_section')),
          h('input', {
            class: 'text sm', value: st.text, maxlength: 90, placeholder: t('vid_text_ph'),
            oninput: (e) => { st.text = e.target.value; applyLive(); },
          }),
          h('div', { class: 'row gap-sm wrap' },
            h('select', { class: 'select sm', onchange: (e) => { st.textPos = e.target.value; applyLive(); } },
              ['top', 'center', 'bottom'].map((pos) => h('option', { value: pos, selected: st.textPos === pos }, t(`vid_pos_${pos}`)))),
            h('input', { type: 'color', value: st.textColor || '#ffffff', oninput: (e) => { st.textColor = e.target.value; applyLive(); } }))),
        h('div', { class: 'vid-ed-sec' },
          h('div', { class: 'vid-ed-label' }, t('vid_text_anim')),
          h('div', { class: 'vid-presets' }, VIDEO_TEXT_STYLES.map((ts) =>
            h('button', {
              class: `chip sm ${st.textStyle === ts ? 'on' : ''}`,
              onclick: () => { st.textStyle = ts; applyLive(); renderEditor(); },
            }, t(`vid_tstyle_${ts}`))))));
    }

    editorHost.replaceChildren(toolbar, h('div', { class: 'tl-wrap' }, track), tabBody);
  }

  // Avança pela timeline multi-clipe automaticamente durante a reprodução no modo Editar.
  let rafId = 0;
  const tickPlay = () => {
    if (!activeVideo || activeVideo.video !== video) return;
    if (mode === 'edit' && !video.paused && Number.isFinite(video.duration)) {
      const hit = mapTimelineTime(st.clips, st.playhead);
      if (hit) {
        const { clip, index, offset } = hit;
        if (video.currentTime >= clip.end - 0.04) {
          if (index + 1 < st.clips.length) {
            const nxt = st.clips[index + 1];
            st.playhead = offset + (clip.end - clip.start) / (clip.speed || 1) + 0.001;
            video.currentTime = nxt.start;
            video.playbackRate = nxt.speed || 1;
            video.muted = st.muted || !!nxt.muted;
          } else {
            video.pause();
            seekTimeline(0);
          }
        } else {
          st.playhead = offset + Math.max(0, (video.currentTime - clip.start) / (clip.speed || 1));
        }
        syncUI();
      }
    }
    rafId = requestAnimationFrame(tickPlay);
    if (activeVideo) activeVideo.raf = rafId;
  };

  video.onloadedmetadata = () => {
    if (Number.isFinite(video.duration) && video.duration > 0) {
      item.duration = video.duration;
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
    if (wasPlaying) video.play().catch(() => {});
  };
  video.ontimeupdate = () => { if (mode !== 'edit') syncUI(); };
  video.onplay = () => { syncUI(); rafId = requestAnimationFrame(tickPlay); };
  video.onpause = syncUI;
  video.onerror = () => toast(t('vid_unsupported'), 'warn', 6000);

  wrap.replaceChildren(h('div', { class: `vid-shell ${mode}` }, viewport, controls, editorHost));
  wrap.hidden = false;
  activeVideo = { item, mode, video, state: st, syncUI, applyLive, seekTimeline, pushHistory, undo, redo, renderEditor, raf: rafId };
  applyLive();
  renderEditor();
  syncUI();
}

function drawProcessedFrame(canvas, video, st, tOut = 0, transAlpha = 1, transKind = 'none') {
  const x = ctx2d(canvas);
  const w = canvas.width, h0 = canvas.height;
  x.save();
  x.fillStyle = transKind === 'flash' && transAlpha < 1 ? '#ffffff' : '#000000';
  x.fillRect(0, 0, w, h0);
  x.globalAlpha = transKind === 'fade' || transKind === 'black' || transKind === 'flash' ? transAlpha : 1;
  x.filter = videoFilterCSS(st);
  const slideOff = transKind === 'slide' ? (1 - transAlpha) * w * 0.25 : 0;
  const zoomK = transKind === 'zoom' ? 1 + (1 - transAlpha) * 0.14 : 1;
  x.translate(w / 2 + slideOff, h0 / 2);
  x.scale(zoomK, zoomK);
  if (st.rotate) x.rotate((st.rotate * Math.PI) / 180);
  x.scale(st.flipH ? -1 : 1, st.flipV ? -1 : 1);
  const rot90 = st.rotate === 90 || st.rotate === 270;
  const dw = rot90 ? h0 : w, dh = rot90 ? w : h0;
  x.drawImage(video, -dw / 2, -dh / 2, dw, dh);
  x.restore();

  if (st.text && st.text.trim()) {
    const raw = st.text.trim();
    const prog = Math.min(1, (tOut % 4) / 0.8);
    const txt = st.textStyle === 'typewriter' ? raw.slice(0, Math.max(1, Math.ceil(raw.length * prog))) : raw;
    const fs = Math.max(18, Math.round(Math.min(w, h0) / 16));
    x.save();
    x.font = `700 ${fs}px system-ui, -apple-system, sans-serif`;
    x.textAlign = 'center';
    x.textBaseline = 'middle';
    const baseY = st.textPos === 'top' ? fs * 1.5 : st.textPos === 'center' ? h0 / 2 : h0 - fs * 1.5;
    const dy = st.textStyle === 'slideUp' ? (1 - prog) * fs : 0;
    const sc = st.textStyle === 'zoom' ? 0.75 + 0.25 * prog : 1;
    x.globalAlpha = st.textStyle === 'fade' ? prog : 1;
    x.translate(w / 2, baseY + dy);
    x.scale(sc, sc);
    if (st.textStyle === 'cinema' || st.textStyle === 'lower') {
      const m = x.measureText(txt);
      x.fillStyle = 'rgba(0,0,0,0.62)';
      x.fillRect(-m.width / 2 - 18, -fs * 0.7, m.width + 36, fs * 1.4);
    }
    if (st.textStyle === 'neon') {
      x.shadowColor = st.textColor || '#3bc9db';
      x.shadowBlur = 18;
    }
    x.lineWidth = Math.max(3, fs * 0.14);
    x.strokeStyle = 'rgba(0,0,0,0.75)';
    x.strokeText(txt, 0, 0, w * 0.9);
    x.fillStyle = st.textColor || '#ffffff';
    x.fillText(txt, 0, 0, w * 0.9);
    x.restore();
  }
}

// Exporta toda a timeline (todos os clipes ativos em sequência, com transições, filtros e textos animados).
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
  const b = busy(t('vid_exporting'), `${st.clips.length} ${t('vid_clips')} · ${fmtTimecode(totalOut)}`, { cancelable: true });
  const prevPaused = video.paused, prevTime = video.currentTime, prevMuted = video.muted;
  let cancelled = false, raf = 0;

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
      if (b.cancelled?.()) { cancelled = true; break; }
      video.currentTime = clip.start;
      await new Promise((r) => { video.onseeked = r; setTimeout(r, 400); });
      video.onseeked = null;
      video.playbackRate = clip.speed || 1;
      video.muted = st.muted || !!clip.muted;
      video.volume = Math.max(0, Math.min(1, ((clip.volume ?? st.volume) / 100)));
      await video.play();

      const clipDur = Math.max(0.05, (clip.end - clip.start) / (clip.speed || 1));
      await new Promise((resolve) => {
        const tick = () => {
          if (b.cancelled?.()) { cancelled = true; resolve(); return; }
          const local = Math.max(0, (video.currentTime - clip.start) / (clip.speed || 1));
          const tOut = elapsed + local;
          const trans = clip.transition || 'none';
          const alpha = trans !== 'none' && local < 0.45 ? Math.max(0.05, local / 0.45) : 1;
          drawProcessedFrame(canvas, video, st, tOut, alpha, trans);
          b.progress?.(Math.min(1, tOut / totalOut), `${Math.round(Math.min(1, tOut / totalOut) * 100)}%`);
          if (video.paused || video.ended || video.currentTime >= clip.end - 0.03) { resolve(); return; }
          raf = requestAnimationFrame(tick);
        };
        raf = requestAnimationFrame(tick);
      });
      cancelAnimationFrame(raf);
      video.pause();
      elapsed += clipDur;
    }

    if (rec.state !== 'inactive') rec.stop();
    await stopped;
    if (cancelled) { toast(t('cancelled'), 'info'); return; }
    const bytes = new Uint8Array(await new Blob(chunks, { type: chosen.mime }).arrayBuffer());
    await window.prisma.fs.write(dest, bytes);
    toast(`${t('saved_to', dest.split(/[/\\]/).pop())} (${fmtBytes(bytes.length)})`, 'ok', 6000);
  } catch (err) {
    toast(`${t('save_failed')}: ${err?.message || err}`, 'error', 6000);
  } finally {
    cancelAnimationFrame(raf);
    b.done();
    video.muted = prevMuted;
    video.currentTime = prevTime;
    if (!prevPaused) video.play().catch(() => {});
  }
}
