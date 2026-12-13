// Mídias: classificação (foto, vídeo, RAW, GIF, captura de tela), miniaturas de
// vídeo, player integrado e Editor Rápido de Vídeo inspirado no GCP-Video Editor.
import { isRaw } from './exif.js';
import { t } from './i18n.js';
import { h, $, iconEl, iconBtn, btn, toast, busy, fmtBytes } from './ui.js';
import { makeCanvas, ctx2d } from './doc.js';

export const VIDEO_EXT = ['mp4', 'm4v', 'mov', 'webm', 'mkv', 'avi', 'ogv', '3gp', 'wmv', 'flv', 'mts', 'm2ts', 'ts'];
const VIDEO_SET = new Set(VIDEO_EXT);

export function extOf(name) {
  const s = String(name || '').split('?')[0];
  const i = s.lastIndexOf('.');
  return i >= 0 ? s.slice(i + 1).toLowerCase() : '';
}

export const isVideo = (name) => VIDEO_SET.has(extOf(name));
export const isGif = (name) => extOf(name) === 'gif' || extOf(name) === 'apng';
export function isScreenshot(name) {
  return /(screenshot|captura|screen[\s_-]?shot|gravacao|print[\s_-]?screen|snip)/i.test(String(name || ''));
}
export function mediaKind(item) {
  const n = typeof item === 'string' ? item : item?.name || item?.path || '';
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

// Miniatura de vídeo sob demanda usando o streaming local (Range 206).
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
    const cleanup = () => {
      v.pause();
      v.removeAttribute('src');
      v.load();
    };
    const fail = (err) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(err || new Error('video-thumb'));
    };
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
        c.toBlob((blob) => {
          cleanup();
          if (blob) resolve(URL.createObjectURL(blob));
          else reject(new Error('blob'));
        }, 'image/webp', 0.8);
      } catch (e) {
        cleanup();
        reject(e);
      }
    };
    v.src = url;
  });
}

// Predefinições de cor do Editor Rápido de Vídeo.
export const VIDEO_PRESETS = [
  { id: 'none', filter: '' },
  { id: 'cinema', filter: 'contrast(1.14) saturate(1.12) sepia(0.08)' },
  { id: 'warm', filter: 'sepia(0.18) saturate(1.22) brightness(1.03)' },
  { id: 'cool', filter: 'hue-rotate(12deg) saturate(1.08) contrast(1.05)' },
  { id: 'vivid', filter: 'saturate(1.42) contrast(1.1)' },
  { id: 'bw', filter: 'grayscale(1) contrast(1.15)' },
  { id: 'sepia', filter: 'sepia(0.85) contrast(1.05)' },
  { id: 'retro', filter: 'sepia(0.35) contrast(0.92) brightness(1.06) saturate(0.85)' },
];

export function videoFilterCSS(st) {
  const preset = VIDEO_PRESETS.find((p) => p.id === st.preset)?.filter || '';
  const parts = [];
  if (st.brightness !== 100) parts.push(`brightness(${(st.brightness / 100).toFixed(2)})`);
  if (st.contrast !== 100) parts.push(`contrast(${(st.contrast / 100).toFixed(2)})`);
  if (st.saturation !== 100) parts.push(`saturate(${(st.saturation / 100).toFixed(2)})`);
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

export function isVideoActive() {
  return !!activeVideo;
}

export function activeVideoItem() {
  return activeVideo?.item || null;
}

export function closeVideoView() {
  if (!activeVideo) return;
  try {
    activeVideo.video.pause();
    activeVideo.video.removeAttribute('src');
    activeVideo.video.load();
  } catch { /* já encerrado */ }
  activeVideo = null;
  const wrap = $('#video-stage');
  if (wrap) {
    wrap.replaceChildren();
    wrap.hidden = true;
  }
}

export function toggleVideoPlay() {
  if (!activeVideo) return false;
  const v = activeVideo.video;
  if (v.paused) {
    if (activeVideo.mode === 'edit' && v.currentTime >= activeVideo.state.out - 0.05) {
      v.currentTime = activeVideo.state.in;
    }
    v.play().catch(() => {});
  } else {
    v.pause();
  }
  return true;
}

export function videoKeyAction(key) {
  if (!activeVideo) return false;
  const { video, state, syncUI } = activeVideo;
  if (key === ' ') { toggleVideoPlay(); return true; }
  if (key === ',' || key === '<') { video.pause(); video.currentTime = Math.max(0, video.currentTime - 1 / 30); syncUI(); return true; }
  if (key === '.' || key === '>') { video.pause(); video.currentTime = Math.min(video.duration || 0, video.currentTime + 1 / 30); syncUI(); return true; }
  if (activeVideo.mode === 'edit') {
    if (key.toLowerCase() === 'i') { state.in = Math.min(video.currentTime, Math.max(0, state.out - 0.2)); syncUI(); return true; }
    if (key.toLowerCase() === 'o') { state.out = Math.max(video.currentTime, Math.min(video.duration || 0, state.in + 0.2)); syncUI(); return true; }
  }
  return false;
}

// Abre o player ou o Editor Rápido de Vídeo (inspirado no GCP-Video Editor).
export function openVideoView(item, mode = 'viewer', hooks = {}) {
  const wrap = $('#video-stage');
  if (!wrap) return;
  const reuse = activeVideo && activeVideo.item.path === item.path;
  const st = reuse ? activeVideo.state : {
    in: 0,
    out: item.duration || 0,
    speed: 1,
    volume: 100,
    muted: false,
    preset: 'none',
    brightness: 100,
    contrast: 100,
    saturation: 100,
    rotate: 0,
    flipH: false,
    flipV: false,
    text: '',
    textPos: 'bottom',
    textSize: 36,
  };
  const prevTime = reuse ? activeVideo.video.currentTime : 0;
  const wasPlaying = reuse ? !activeVideo.video.paused : mode === 'viewer';
  if (activeVideo) closeVideoView();

  const url = window.prisma?.mediaURL?.(item.path) || '';
  const video = h('video', {
    class: 'vid-el',
    src: url,
    playsInline: true,
    preload: 'auto',
    crossOrigin: 'anonymous',
  });

  const textPreview = h('div', { class: 'vid-text-ov', hidden: true });
  const viewport = h('div', { class: 'vid-viewport', onclick: () => toggleVideoPlay() }, video, textPreview);

  // Controles de transporte e linha do tempo
  const playBtn = h('button', { class: 'icon-btn sm', title: t('vid_play_pause'), onclick: () => toggleVideoPlay() }, iconEl('play', 18));
  const timeLbl = h('span', { class: 'vid-time mono' }, '00:00.0 / 00:00.0');
  const seekRange = h('input', {
    type: 'range', class: 'vid-seek', min: 0, max: 1000, value: 0,
    oninput: (e) => {
      if (!Number.isFinite(video.duration) || !video.duration) return;
      video.currentTime = (+e.target.value / 1000) * video.duration;
      syncUI();
    },
  });
  const trimHighlight = h('div', { class: 'vid-trim-bar' });
  const timelineWrap = h('div', { class: 'vid-timeline' }, trimHighlight, seekRange);

  const muteBtn = h('button', {
    class: 'icon-btn sm', title: t('vid_mute'),
    onclick: () => { st.muted = !st.muted; applyLive(); syncUI(); },
  }, iconEl('volume', 16));
  const speedSel = h('select', {
    class: 'select sm', title: t('vid_speed'),
    onchange: (e) => { st.speed = Number(e.target.value) || 1; applyLive(); syncUI(); },
  }, [0.25, 0.5, 1, 1.5, 2].map((sp) => h('option', { value: sp, selected: sp === st.speed }, `${sp}×`)));

  const captureFrame = () => {
    if (!video.videoWidth || !video.videoHeight) { toast(t('vid_loading'), 'info'); return; }
    const rot90 = st.rotate === 90 || st.rotate === 270;
    const cw = rot90 ? video.videoHeight : video.videoWidth;
    const ch = rot90 ? video.videoWidth : video.videoHeight;
    const c = makeCanvas(cw, ch);
    drawProcessedFrame(c, video, st);
    hooks.onCaptureFrame?.(c, item);
  };

  const fsBtn = iconBtn('maximize', t('vid_fullscreen'), () => {
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    else viewport.requestFullscreen?.().catch(() => {});
  }, 'sm');

  const controls = h('div', { class: 'vid-controls' },
    playBtn,
    mode === 'edit' ? iconBtn('chevronLeft', t('vid_prev_frame'), () => videoKeyAction(','), 'sm') : null,
    mode === 'edit' ? iconBtn('chevronRight', t('vid_next_frame'), () => videoKeyAction('.'), 'sm') : null,
    timelineWrap,
    timeLbl,
    muteBtn,
    speedSel,
    btn(t('vid_capture_frame'), 'camera', captureFrame, 'ghost sm'),
    mode === 'viewer' ? btn(t('vid_quick_edit'), 'sliders', () => hooks.onSwitchMode?.('edit'), 'primary sm') : null,
    fsBtn);

  // Painel do Editor Rápido de Vídeo (inspirado no GCP-Video Editor)
  let editorDock = null;
  let inLbl, outLbl, durLbl, inSlider, outSlider;
  if (mode === 'edit') {
    inLbl = h('span', { class: 'mono small' }, '00:00.0');
    outLbl = h('span', { class: 'mono small' }, '00:00.0');
    durLbl = h('span', { class: 'badge' }, '00:00.0');
    inSlider = h('input', {
      type: 'range', min: 0, max: 1000, value: 0,
      oninput: (e) => {
        if (!video.duration) return;
        st.in = Math.min((+e.target.value / 1000) * video.duration, Math.max(0, st.out - 0.2));
        video.currentTime = st.in;
        syncUI();
      },
    });
    outSlider = h('input', {
      type: 'range', min: 0, max: 1000, value: 1000,
      oninput: (e) => {
        if (!video.duration) return;
        st.out = Math.max((+e.target.value / 1000) * video.duration, Math.min(video.duration, st.in + 0.2));
        video.currentTime = st.out;
        syncUI();
      },
    });

    const mkSlider = (label, key, min, max, unit = '%') => {
      const val = h('small', { class: 'mono muted' }, `${st[key]}${unit}`);
      const inp = h('input', {
        type: 'range', min, max, value: st[key],
        oninput: (e) => { st[key] = +e.target.value; val.textContent = `${st[key]}${unit}`; applyLive(); },
      });
      return h('label', { class: 'vid-slider' }, h('span', { class: 'row' }, h('span', { class: 'grow' }, label), val), inp);
    };

    const presetRow = h('div', { class: 'vid-presets' }, VIDEO_PRESETS.map((p) => {
      const b = h('button', {
        class: `chip ${st.preset === p.id ? 'on' : ''}`,
        onclick: () => {
          st.preset = p.id;
          for (const el of presetRow.children) el.classList.remove('on');
          b.classList.add('on');
          applyLive();
        },
      }, t(`vid_preset_${p.id}`));
      return b;
    }));

    const textInput = h('input', {
      class: 'text sm', value: st.text, maxlength: 80, placeholder: t('vid_text_ph'),
      oninput: (e) => { st.text = e.target.value; applyLive(); },
    });
    const posSel = h('select', {
      class: 'select sm',
      onchange: (e) => { st.textPos = e.target.value; applyLive(); },
    }, ['top', 'center', 'bottom'].map((pos) => h('option', { value: pos, selected: st.textPos === pos }, t(`vid_pos_${pos}`))));

    editorDock = h('div', { class: 'vid-editor-dock' },
      h('div', { class: 'vid-ed-head' },
        h('div', { class: 'row gap-sm' },
          iconEl('film', 16),
          h('b', {}, t('vid_editor_title')),
          durLbl),
        h('div', { class: 'row gap-sm wrap' },
          btn(t('vid_set_in'), 'scissors', () => videoKeyAction('i'), 'ghost xs'),
          btn(t('vid_set_out'), 'scissors', () => videoKeyAction('o'), 'ghost xs'),
          btn(t('rotate_left'), 'rotateCcw', () => { st.rotate = (st.rotate + 270) % 360; applyLive(); }, 'ghost xs'),
          btn(t('rotate_right'), 'rotateCw', () => { st.rotate = (st.rotate + 90) % 360; applyLive(); }, 'ghost xs'),
          btn(t('flip_h'), 'flipH', () => { st.flipH = !st.flipH; applyLive(); }, 'ghost xs'),
          btn(t('reset'), 'refresh', () => {
            Object.assign(st, { in: 0, out: video.duration || 0, speed: 1, volume: 100, muted: false, preset: 'none', brightness: 100, contrast: 100, saturation: 100, rotate: 0, flipH: false, flipV: false, text: '' });
            openVideoView(item, 'edit', hooks);
          }, 'ghost xs'),
          btn(t('vid_export'), 'download', () => exportEditedVideo(video, item, st), 'primary sm'))),
      h('div', { class: 'vid-ed-grid' },
        h('div', { class: 'vid-ed-sec' },
          h('div', { class: 'vid-ed-label' }, t('vid_trim_section')),
          h('div', { class: 'row gap-sm' }, h('span', { class: 'small muted' }, 'In'), inSlider, inLbl),
          h('div', { class: 'row gap-sm' }, h('span', { class: 'small muted' }, 'Out'), outSlider, outLbl),
          mkSlider(t('vid_volume'), 'volume', 0, 100, '%')),
        h('div', { class: 'vid-ed-sec' },
          h('div', { class: 'vid-ed-label' }, t('vid_color_section')),
          presetRow,
          h('div', { class: 'vid-sliders-row' },
            mkSlider(t('adj_brightness'), 'brightness', 50, 160),
            mkSlider(t('adj_contrast'), 'contrast', 50, 160),
            mkSlider(t('adj_saturation'), 'saturation', 0, 200))),
        h('div', { class: 'vid-ed-sec' },
          h('div', { class: 'vid-ed-label' }, t('vid_overlay_section')),
          h('div', { class: 'row gap-sm' }, textInput, posSel))));
  }

  function applyLive() {
    video.style.filter = videoFilterCSS(st);
    video.style.transform = videoTransformCSS(st);
    video.playbackRate = st.speed;
    video.muted = st.muted;
    video.volume = Math.max(0, Math.min(1, st.volume / 100));
    if (st.text.trim()) {
      textPreview.textContent = st.text;
      textPreview.dataset.pos = st.textPos;
      textPreview.hidden = false;
    } else {
      textPreview.hidden = true;
    }
  }

  function syncUI() {
    const dur = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : (item.duration || 0);
    if (dur > 0 && (!st.out || st.out > dur)) st.out = dur;
    const cur = video.currentTime || 0;
    playBtn.replaceChildren(iconEl(video.paused ? 'play' : 'pause', 18));
    muteBtn.classList.toggle('on', st.muted);
    timeLbl.textContent = `${fmtTimecode(cur)} / ${fmtTimecode(dur)}`;
    if (dur > 0) {
      seekRange.value = Math.round((cur / dur) * 1000);
      const pIn = (st.in / dur) * 100;
      const pOut = (st.out / dur) * 100;
      trimHighlight.style.left = `${pIn}%`;
      trimHighlight.style.width = `${Math.max(0, pOut - pIn)}%`;
      if (mode === 'edit') {
        inSlider.value = Math.round((st.in / dur) * 1000);
        outSlider.value = Math.round((st.out / dur) * 1000);
        inLbl.textContent = fmtTimecode(st.in);
        outLbl.textContent = fmtTimecode(st.out);
        const effDur = Math.max(0, (st.out - st.in) / (st.speed || 1));
        durLbl.textContent = `${fmtTimecode(effDur)} (${st.speed}×)`;
      }
    }
  }

  video.onloadedmetadata = () => {
    if (Number.isFinite(video.duration)) {
      item.duration = video.duration;
      if (!st.out || st.out > video.duration) st.out = video.duration;
    }
    item.w = video.videoWidth || item.w;
    item.h = video.videoHeight || item.h;
    if (prevTime > 0 && prevTime < (video.duration || 0)) video.currentTime = prevTime;
    applyLive();
    syncUI();
    hooks.onMeta?.(item);
    if (wasPlaying) video.play().catch(() => {});
  };
  video.ontimeupdate = () => {
    if (mode === 'edit' && st.out > 0 && !video.paused && video.currentTime >= st.out) {
      video.pause();
      video.currentTime = st.in;
    }
    syncUI();
  };
  video.onplay = syncUI;
  video.onpause = syncUI;
  video.onerror = () => toast(t('vid_unsupported'), 'warn', 6000);

  wrap.replaceChildren(h('div', { class: `vid-shell ${mode}` }, viewport, controls, editorDock));
  wrap.hidden = false;
  activeVideo = { item, mode, video, state: st, syncUI, applyLive };
  applyLive();
  syncUI();
}

function drawProcessedFrame(canvas, video, st) {
  const x = ctx2d(canvas);
  const w = canvas.width, h0 = canvas.height;
  x.save();
  x.fillStyle = '#000';
  x.fillRect(0, 0, w, h0);
  x.filter = videoFilterCSS(st);
  x.translate(w / 2, h0 / 2);
  if (st.rotate) x.rotate((st.rotate * Math.PI) / 180);
  x.scale(st.flipH ? -1 : 1, st.flipV ? -1 : 1);
  const rot90 = st.rotate === 90 || st.rotate === 270;
  const dw = rot90 ? h0 : w;
  const dh = rot90 ? w : h0;
  x.drawImage(video, -dw / 2, -dh / 2, dw, dh);
  x.restore();
  if (st.text && st.text.trim()) {
    const fs = Math.max(18, Math.round((Math.min(w, h0) / 18) * ((st.textSize || 36) / 36)));
    x.save();
    x.font = `700 ${fs}px system-ui, -apple-system, sans-serif`;
    x.textAlign = 'center';
    x.textBaseline = 'middle';
    const y = st.textPos === 'top' ? fs * 1.4 : st.textPos === 'center' ? h0 / 2 : h0 - fs * 1.4;
    x.lineWidth = Math.max(3, fs * 0.14);
    x.strokeStyle = 'rgba(0,0,0,0.75)';
    x.strokeText(st.text.trim(), w / 2, y, w * 0.9);
    x.fillStyle = '#ffffff';
    x.fillText(st.text.trim(), w / 2, y, w * 0.9);
    x.restore();
  }
}

// Exporta o trecho editado do vídeo (In → Out) com filtros, rotação, velocidade, texto e áudio.
async function exportEditedVideo(video, item, st) {
  if (!video.videoWidth || !video.videoHeight || !Number.isFinite(video.duration)) {
    toast(t('vid_loading'), 'info');
    return;
  }
  if (typeof MediaRecorder === 'undefined') {
    toast(t('vid_export_unsupported'), 'warn');
    return;
  }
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
  const dest = await window.prisma.fs.save({
    title: t('vid_export'),
    defaultPath: defPath,
    filters: [{ name: chosen.ext.toUpperCase(), extensions: [chosen.ext] }],
  });
  if (!dest) return;

  const rot90 = st.rotate === 90 || st.rotate === 270;
  const maxDim = 1280;
  const rawW = rot90 ? video.videoHeight : video.videoWidth;
  const rawH = rot90 ? video.videoWidth : video.videoHeight;
  const k = Math.min(1, maxDim / Math.max(rawW, rawH));
  const canvas = makeCanvas(Math.max(2, Math.round((rawW * k) / 2) * 2), Math.max(2, Math.round((rawH * k) / 2) * 2));

  const b = busy(t('vid_exporting'), `${fmtTimecode(st.in)} → ${fmtTimecode(st.out)}`, { cancelable: true });
  const prevPaused = video.paused;
  const prevTime = video.currentTime;
  const prevMuted = video.muted;
  let cancelled = false;
  let raf = 0;

  try {
    video.pause();
    video.currentTime = st.in;
    await new Promise((r) => { video.onseeked = r; setTimeout(r, 400); });
    video.onseeked = null;

    const stream = canvas.captureStream(30);
    // Captura áudio se não estiver mudo e suportado.
    if (!st.muted && st.volume > 0) {
      try {
        const vs = video.captureStream?.() || video.mozCaptureStream?.();
        for (const tr of vs?.getAudioTracks?.() || []) stream.addTrack(tr);
      } catch { /* vídeo sem áudio ou restrição do motor */ }
    }

    const chunks = [];
    const rec = new MediaRecorder(stream, { mimeType: chosen.mime, videoBitsPerSecond: 4_500_000 });
    rec.ondataavailable = (e) => { if (e.data && e.data.size) chunks.push(e.data); };
    const stopped = new Promise((res) => { rec.onstop = res; });

    const totalSpan = Math.max(0.1, st.out - st.in);
    rec.start(250);
    video.playbackRate = st.speed;
    video.muted = st.muted;
    video.volume = Math.max(0, Math.min(1, st.volume / 100));
    await video.play();

    await new Promise((resolve) => {
      const tick = () => {
        if (b.cancelled?.()) { cancelled = true; resolve(); return; }
        drawProcessedFrame(canvas, video, st);
        const pct = Math.max(0, Math.min(1, (video.currentTime - st.in) / totalSpan));
        b.progress?.(pct, `${Math.round(pct * 100)}%`);
        if (video.paused || video.ended || video.currentTime >= st.out) {
          resolve();
          return;
        }
        raf = requestAnimationFrame(tick);
      };
      raf = requestAnimationFrame(tick);
    });

    cancelAnimationFrame(raf);
    video.pause();
    if (rec.state !== 'inactive') rec.stop();
    await stopped;

    if (cancelled) {
      toast(t('cancelled'), 'info');
      return;
    }
    const blob = new Blob(chunks, { type: chosen.mime });
    const bytes = new Uint8Array(await blob.arrayBuffer());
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
