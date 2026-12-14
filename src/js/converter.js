// Conversor de arquivos de mídia (Imagens, Áudios e Vídeos) e Organizador de Pastas
// por Artista/Álbum ou Ano/Mês. 100% local, sem alterar os arquivos originais.
import { isAudio, isVideo } from './media.js';
import { readAudioMeta } from './audio-meta.js';
import { decodeBytes } from './doc.js';
import { encode } from './export.js';
import { t, tn } from './i18n.js';
import { h, iconEl, btn, modal, select, field, toast, busy, fmtBytes, segmented, toggle } from './ui.js';

// Codificador WAV PCM 16-bit puro (para converter qualquer áudio ou extrair áudio de vídeo).
export function encodeWavPCM16(audioBuffer) {
  const numCh = Math.min(2, audioBuffer.numberOfChannels || 1);
  const sampleRate = audioBuffer.sampleRate || 44100;
  const len = audioBuffer.length;
  const dataBytes = len * numCh * 2;
  const buf = new ArrayBuffer(44 + dataBytes);
  const v = new DataView(buf);
  const str = (off, s) => { for (let i = 0; i < s.length; i++) v.setUint8(off + i, s.charCodeAt(i)); };
  str(0, 'RIFF'); v.setUint32(4, 36 + dataBytes, true); str(8, 'WAVE');
  str(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, numCh, true);
  v.setUint32(24, sampleRate, true); v.setUint32(28, sampleRate * numCh * 2, true);
  v.setUint16(32, numCh * 2, true); v.setUint16(34, 16, true);
  str(36, 'data'); v.setUint32(40, dataBytes, true);
  const channels = Array.from({ length: numCh }, (_, c) => audioBuffer.getChannelData(c));
  let off = 44;
  for (let i = 0; i < len; i++) {
    for (let c = 0; c < numCh; c++) {
      const s = Math.max(-1, Math.min(1, channels[c][i]));
      v.setInt16(off, s < 0 ? s * 0x8000 : s * 0x7fff, true);
      off += 2;
    }
  }
  return new Uint8Array(buf);
}

async function convertAudioFile(item, format) {
  const P = window.prisma;
  const bytes = await P.fs.read(item.path);
  const ctx = new (window.AudioContext || window.webkitAudioContext)();
  try {
    const ab = await ctx.decodeAudioData(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
    if (format === 'wav') return encodeWavPCM16(ab);
    // WebM/Opus ou OGG via MediaRecorder + MediaStreamDestination
    const mime = format === 'ogg' && MediaRecorder.isTypeSupported('audio/ogg;codecs=opus')
      ? 'audio/ogg;codecs=opus' : 'audio/webm;codecs=opus';
    const dest = ctx.createMediaStreamDestination();
    const src = ctx.createBufferSource();
    src.buffer = ab;
    src.connect(dest);
    const chunks = [];
    const rec = new MediaRecorder(dest.stream, { mimeType: mime, audioBitsPerSecond: 192000 });
    rec.ondataavailable = (e) => { if (e.data?.size) chunks.push(e.data); };
    const done = new Promise((res) => { rec.onstop = res; });
    rec.start(200);
    src.start(0);
    await new Promise((res) => { src.onended = res; });
    if (rec.state !== 'inactive') rec.stop();
    await done;
    return new Uint8Array(await new Blob(chunks, { type: mime }).arrayBuffer());
  } finally {
    ctx.close().catch(() => {});
  }
}

// ---------- Conversor inteligente ----------
// Analisa o que foi selecionado (tipo, codec, recipiente, tamanho, orientação) e sugere o melhor
// destino: vídeo continua vídeo por padrão, mas pode virar só áudio, GIF/animação ou quadro em imagem.
const LOSSLESS_A = new Set(['flac', 'wav', 'aiff', 'aif', 'alac', 'ape', 'wv']);
const extOfName = (n) => (/\.([^.]+)$/.exec(n || '')?.[1] || '').toLowerCase();
const fo = (arr) => arr.map((o) => ({ value: o.value, label: o.d ? `${o.label} (${t(o.d)})` : o.label }));
const kindOf = (x) => (isVideo(x.name) ? 'video' : isAudio(x.name) ? 'audio' : 'image');

export const VIDEO_FORMATS = [
  { value: 'mp4', label: 'MP4 · H.264', d: 'cvd_universal' },
  { value: 'hevc', label: 'MP4 · H.265/HEVC', d: 'cvd_half' },
  { value: 'webm', label: 'WebM · VP9', d: 'cvd_web' },
  { value: 'av1', label: 'WebM · AV1', d: 'cvd_av1' },
  { value: 'mov', label: 'MOV · H.264', d: 'cvd_apple' },
  { value: 'prores', label: 'MOV · ProRes 422', d: 'cvd_edit' },
  { value: 'mkv', label: 'MKV · H.264' },
  { value: 'avi', label: 'AVI · MPEG-4', d: 'cvd_old' },
  { value: 'wmv', label: 'WMV', d: 'cvd_oldwin' },
  { value: 'ogv', label: 'OGV · Theora' },
  { value: '3gp', label: '3GP', d: 'cvd_oldphone' },
  { value: 'remux-mp4', label: 'MP4', d: 'cvd_remux' },
  { value: 'remux-mkv', label: 'MKV', d: 'cvd_remux' },
];
export const AUDIO_FORMATS = [
  { value: 'mp3', label: 'MP3 320 kbps' },
  { value: 'mp3v0', label: 'MP3 VBR (V0)' },
  { value: 'm4a', label: 'M4A · AAC 256 kbps' },
  { value: 'aac', label: 'AAC (ADTS)' },
  { value: 'flac', label: 'FLAC', d: 'cvd_lossless' },
  { value: 'alac', label: 'ALAC · Apple Lossless' },
  { value: 'wav', label: 'WAV 16-bit' },
  { value: 'wav24', label: 'WAV 24-bit' },
  { value: 'aiff', label: 'AIFF' },
  { value: 'opus', label: 'Opus 128 kbps' },
  { value: 'opusvoice', label: 'Opus', d: 'cvd_voice' },
  { value: 'ogg', label: 'OGG Vorbis' },
  { value: 'ac3', label: 'AC-3 (Dolby Digital)' },
  { value: 'wma', label: 'WMA' },
  { value: 'amr', label: 'AMR', d: 'cvd_oldphone' },
];
const AUDIO_OPTS = {
  mp3: { format: 'mp3', bitrate: 320 }, mp3v0: { format: 'mp3', vbr: 0 }, m4a: { format: 'm4a', bitrate: 256 }, aac: { format: 'aac', bitrate: 256 },
  flac: { format: 'flac' }, alac: { format: 'alac' }, wav: { format: 'wav', bits: 16 }, wav24: { format: 'wav', bits: 24 }, aiff: { format: 'aiff' },
  opus: { format: 'opus', bitrate: 128 }, opusvoice: { format: 'opus', bitrate: 32, voice: true, mono: true, sampleRate: 48000 }, ogg: { format: 'ogg' },
  ac3: { format: 'ac3' }, wma: { format: 'wma' }, amr: { format: 'amr' },
};
const AUDIO_EXT_OF = { mp3: 'mp3', mp3v0: 'mp3', m4a: 'm4a', aac: 'aac', flac: 'flac', alac: 'm4a', wav: 'wav', wav24: 'wav', aiff: 'aiff', opus: 'opus', opusvoice: 'opus', ogg: 'ogg', ac3: 'ac3', wma: 'wma', amr: 'amr' };
const IMAGE_FORMATS = [
  { value: 'jpg', label: 'JPEG (.jpg)' }, { value: 'webp', label: 'WebP' }, { value: 'png', label: 'PNG', d: 'cvd_lossless' },
  { value: 'avif', label: 'AVIF' }, { value: 'tiff', label: 'TIFF', d: 'cvd_print' }, { value: 'bmp', label: 'BMP' }, { value: 'gif', label: 'GIF' }, { value: 'ico', label: 'ICO', d: 'cvd_icon' },
];
const ANIM_FORMATS = [{ value: 'gif', label: 'GIF' }, { value: 'webp', label: 'WebP', d: 'cvd_anim' }, { value: 'apng', label: 'APNG' }];
const FRAME_FORMATS = [{ value: 'jpg', label: 'JPEG' }, { value: 'png', label: 'PNG' }];

// Destinos prontos ("para onde vai?").
const VIDEO_PRESETS = {
  universal: { format: 'mp4', quality: 'balanced', height: 0 },
  whatsapp: { format: 'mp4', quality: 'small', height: 720, fps: 30, audioBitrate: 96, maxRate: 1600 },
  social: { format: 'mp4', quality: 'high', height: 1920, fps: 30, audioBitrate: 192 },
  youtube: { format: 'mp4', quality: 'high', height: 0, audioBitrate: 256 },
  web: { format: 'webm', quality: 'balanced', height: 1080 },
  tv: { format: 'mp4', quality: 'balanced', height: 1080, audioBitrate: 192 },
  edit: { format: 'prores', quality: 'high', height: 0 },
  archive: { format: 'hevc', quality: 'balanced', height: 0 },
  email: { format: 'mp4', quality: 'small', height: 480, fps: 30, audioBitrate: 96 },
};
const AUDIO_PRESETS = { compat: 'mp3', apple: 'm4a', lossless: 'flac', applelossless: 'alac', voice: 'opusvoice', edit: 'wav24', web: 'opus' };
const IMAGE_PRESETS = { share: { fmt: 'jpg', q: 88, max: 2048 }, web: { fmt: 'webp', q: 82, max: 1920 }, print: { fmt: 'tiff', q: 100, max: 0 }, lossless: { fmt: 'png', q: 100, max: 0 } };

// Recomendação com explicação, a partir das características reais dos arquivos.
export function recommend(kind, list, info = {}) {
  const exts = list.map((x) => extOfName(x.name));
  const infos = list.map((x) => info[x.path] || {});
  if (kind === 'video') {
    const codecs = infos.map((i) => i.vcodec || '');
    const big = list.some((x, i) => (x.size || 0) > 700e6 || (infos[i].bitrate || 0) > 15000);
    const legacy = exts.some((e) => ['avi', 'wmv', 'flv', '3gp', 'mts', 'm2ts', 'ts', 'ogv', 'mpg', 'mpeg'].includes(e));
    const fancy = codecs.some((c) => /hevc|h265|vp9|av1|prores|mpeg4|wmv|msmpeg|theora|vp8/.test(c));
    const remuxable = exts.every((e) => ['mkv', 'mov', 'm4v'].includes(e)) && codecs.length && codecs.every((c) => c === 'h264');
    if (remuxable) return { preset: 'custom', format: 'remux-mp4', why: t('cv_why_remux') };
    if (legacy || fancy) return { preset: 'universal', format: 'mp4', why: t('cv_why_universal') };
    if (big) return { preset: 'archive', format: 'hevc', why: t('cv_why_big') };
    const vertical = infos.some((i) => i.h > i.w && i.w);
    return { preset: vertical ? 'social' : 'whatsapp', format: 'mp4', why: vertical ? t('cv_why_vertical') : t('cv_why_share') };
  }
  if (kind === 'audio') {
    const allLossless = exts.every((e) => LOSSLESS_A.has(e));
    const raw = exts.every((e) => ['wav', 'aiff', 'aif'].includes(e));
    const voice = list.some((x) => /^(PTT|AUD|audio|WhatsApp)/i.test(x.name)) || exts.some((e) => ['opus', 'amr', 'oga', 'spx'].includes(e));
    if (raw) return { preset: 'lossless', format: 'flac', why: t('cv_why_wav') };
    if (allLossless) return { preset: 'compat', format: 'mp3', why: t('cv_why_lossless') };
    if (voice) return { preset: 'compat', format: 'mp3', why: t('cv_why_voice') };
    return { preset: 'compat', format: 'mp3', why: t('cv_why_lossy') };
  }
  const heavy = exts.some((e) => ['heic', 'heif', 'tif', 'tiff', 'bmp', 'raw', 'cr2', 'nef', 'dng', 'arw'].includes(e));
  const png = exts.every((e) => e === 'png');
  if (heavy) return { preset: 'share', format: 'jpg', why: t('cv_why_heic') };
  if (png) return { preset: 'web', format: 'webp', why: t('cv_why_png') };
  return { preset: 'web', format: 'webp', why: t('cv_why_img') };
}

async function uniqueOut(P, dir, base, ext, srcPath) {
  const sep = dir.includes('\\') ? '\\' : '/';
  let out = `${dir}${sep}${base}.${ext}`;
  let n = 1;
  while (out === srcPath || (await P.fs.exists?.(out).catch(() => false))) { n++; out = `${dir}${sep}${base}-conv${n > 2 ? `-${n - 1}` : ''}.${ext}`; if (n > 200) break; }
  return out;
}
const dirOfPath = (p) => p.replace(/[/\\][^/\\]*$/, '');
const baseOfPath = (p) => p.split(/[/\\]/).pop().replace(/\.[^.]+$/, '');

// Abre o Conversor de mídia. opts.target: 'audio' para já abrir extraindo áudio, 'video', 'image', 'gif'.
export function openConverterDialog(items = [], opts = {}) {
  const P = window.prisma;
  let list = [...items];
  const info = {};
  let hasFF = null;
  const st = {
    outDir: '',
    video: { target: opts.target === 'audio' ? 'audio' : opts.target === 'gif' ? 'gif' : 'video', preset: 'auto', format: 'mp4', quality: 'balanced', height: 0, fps: 0, mute: false, normalize: false, speed: 1, audFormat: 'mp3', animFormat: 'gif', frameFormat: 'jpg' },
    audio: { preset: 'auto', format: 'mp3', normalize: false, mono: false, sampleRate: 0 },
    image: { preset: 'auto', format: 'webp', quality: 85, max: 0 },
  };
  const body = h('div', { class: 'col gap cv' });

  const probeAll = async () => {
    if (!P.audio?.probe || hasFF === false) return;
    for (const it of list) {
      if (info[it.path] || kindOf(it) === 'image') continue;
      try { info[it.path] = (await P.audio.probe(it.path)) || {}; } catch { info[it.path] = {}; }
    }
    render();
  };

  const applyPreset = (kind, preset) => {
    const g = st[kind];
    g.preset = preset;
    const group = list.filter((x) => kindOf(x) === kind);
    if (preset === 'auto') {
      const r = recommend(kind, group, info);
      if (kind === 'video') Object.assign(g, VIDEO_PRESETS[r.preset] || {}, { format: r.format });
      else if (kind === 'audio') g.format = r.format;
      else Object.assign(g, { format: IMAGE_PRESETS[r.preset]?.fmt || r.format, quality: IMAGE_PRESETS[r.preset]?.q || 85, max: IMAGE_PRESETS[r.preset]?.max || 0 });
      return;
    }
    if (kind === 'video' && VIDEO_PRESETS[preset]) Object.assign(g, { quality: 'balanced', height: 0, fps: 0, audioBitrate: 0, maxRate: 0 }, VIDEO_PRESETS[preset]);
    if (kind === 'audio' && AUDIO_PRESETS[preset]) g.format = AUDIO_PRESETS[preset];
    if (kind === 'image' && IMAGE_PRESETS[preset]) Object.assign(g, { format: IMAGE_PRESETS[preset].fmt, quality: IMAGE_PRESETS[preset].q, max: IMAGE_PRESETS[preset].max });
  };

  const chips = (kind, defs) => h('div', { class: 'cv-chips' }, defs.map(([id, icon, label]) => h('button', {
    type: 'button', class: `cv-chip ${st[kind].preset === id ? 'on' : ''}`,
    onclick: () => { applyPreset(kind, id); render(); },
  }, iconEl(icon, 14), h('span', {}, label))));

  const whyBox = (kind, group) => {
    const r = recommend(kind, group, info);
    return h('div', { class: 'cv-why' }, iconEl('sparkles', 14), h('span', {}, r.why));
  };

  const videoCard = (group) => {
    const g = st.video;
    const ff = hasFF !== false;
    const targets = [
      { value: 'video', label: t('cv_t_video'), icon: 'video' },
      { value: 'audio', label: t('cv_t_audio'), icon: 'music' },
      { value: 'gif', label: t('cv_t_gif'), icon: 'image' },
      { value: 'frame', label: t('cv_t_frame'), icon: 'camera' },
    ];
    const tgt = ff ? g.target : 'audio';
    let inner;
    if (tgt === 'video') {
      inner = [
        whyBox('video', group),
        h('small', { class: 'muted upper' }, t('cv_where')),
        chips('video', [['auto', 'sparkles', t('cv_p_auto')], ['universal', 'check', t('cv_p_universal')], ['whatsapp', 'send', 'WhatsApp'], ['social', 'smartphone', t('cv_p_social')], ['youtube', 'play', t('cv_p_youtube')], ['web', 'globe', t('cv_p_web')], ['tv', 'tv', t('cv_p_tv')], ['email', 'mail', t('cv_p_email')], ['archive', 'archive', t('cv_p_archive')], ['edit', 'film', t('cv_p_edit')]]),
        h('div', { class: 'cv-grid' },
          field(t('format'), select(fo(VIDEO_FORMATS), g.format, (v) => { g.format = v; g.preset = 'custom'; render(); })),
          g.format.startsWith('remux') ? null : field(t('cv_quality'), select([{ value: 'high', label: t('cv_q_high') }, { value: 'balanced', label: t('cv_q_balanced') }, { value: 'small', label: t('cv_q_small') }], g.quality, (v) => { g.quality = v; g.preset = 'custom'; })),
          g.format.startsWith('remux') ? null : field(t('cv_resolution'), select([{ value: '0', label: t('cv_original') }, { value: '2160', label: '4K (2160p)' }, { value: '1920', label: '1080 × 1920 (vertical)' }, { value: '1080', label: 'Full HD (1080p)' }, { value: '720', label: 'HD (720p)' }, { value: '480', label: 'SD (480p)' }, { value: '360', label: '360p' }], String(g.height || 0), (v) => { g.height = Number(v); g.preset = 'custom'; })),
          g.format.startsWith('remux') ? null : field(t('cv_fps'), select([{ value: '0', label: t('cv_original') }, { value: '24', label: '24' }, { value: '25', label: '25' }, { value: '30', label: '30' }, { value: '50', label: '50' }, { value: '60', label: '60' }], String(g.fps || 0), (v) => { g.fps = Number(v); g.preset = 'custom'; })),
          g.format.startsWith('remux') ? null : field(t('cv_speed'), select([{ value: '0.5', label: '0,5×' }, { value: '1', label: '1×' }, { value: '1.5', label: '1,5×' }, { value: '2', label: '2×' }, { value: '4', label: '4×' }], String(g.speed), (v) => { g.speed = Number(v); }))),
        h('div', { class: 'row gap wrap' },
          toggle(t('cv_mute'), g.mute, (v) => { g.mute = v; }),
          g.format.startsWith('remux') ? null : toggle(t('cv_normalize'), g.normalize, (v) => { g.normalize = v; })),
      ];
    } else if (tgt === 'audio') {
      inner = [
        h('div', { class: 'cv-why' }, iconEl('music', 14), h('span', {}, ff ? t('cv_why_extract') : t('cv_no_engine_video'))),
        field(t('format'), select(ff ? fo(AUDIO_FORMATS) : [{ value: 'wav', label: 'WAV PCM 16-bit' }, { value: 'webm', label: 'WebM / Opus' }, { value: 'ogg', label: 'OGG / Opus' }], ff ? g.audFormat : (['wav', 'webm', 'ogg'].includes(g.audFormat) ? g.audFormat : 'wav'), (v) => { g.audFormat = v; })),
        ff ? toggle(t('cv_normalize'), g.normalize, (v) => { g.normalize = v; }) : null,
      ];
    } else if (tgt === 'gif') {
      inner = [
        h('div', { class: 'cv-why' }, iconEl('sparkles', 14), h('span', {}, t('cv_why_gif'))),
        h('div', { class: 'cv-grid' },
          field(t('format'), select(fo(ANIM_FORMATS), g.animFormat, (v) => { g.animFormat = v; })),
          field(t('cv_resolution'), select([{ value: '320', label: '320p' }, { value: '480', label: '480p' }, { value: '720', label: '720p' }], String(g.height && g.height <= 720 ? g.height : 480), (v) => { g.height = Number(v); })),
          field(t('cv_fps'), select([{ value: '10', label: '10' }, { value: '12', label: '12' }, { value: '15', label: '15' }, { value: '24', label: '24' }], String(g.fps && g.fps <= 24 ? g.fps : 12), (v) => { g.fps = Number(v); }))),
      ];
    } else {
      inner = [
        h('div', { class: 'cv-why' }, iconEl('camera', 14), h('span', {}, t('cv_why_frame'))),
        field(t('format'), select(fo(FRAME_FORMATS), g.frameFormat, (v) => { g.frameFormat = v; })),
      ];
    }
    return h('div', { class: 'sto-card cv-card' },
      h('div', { class: 'row gap-sm' }, iconEl('video', 16), h('h4', { class: 'grow' }, `${t('media_type_video')} (${group.length})`)),
      h('small', { class: 'muted upper' }, t('cv_convert_to')),
      segmented(ff ? targets : targets.filter((x) => x.value === 'audio'), tgt, (v) => { g.target = v; render(); }, 'sm'),
      ...inner);
  };

  const audioCard = (group) => {
    const g = st.audio;
    const ff = hasFF !== false;
    return h('div', { class: 'sto-card cv-card' },
      h('div', { class: 'row gap-sm' }, iconEl('music', 16), h('h4', { class: 'grow' }, `${t('media_type_audio')} (${group.length})`)),
      ff ? whyBox('audio', group) : h('div', { class: 'cv-why' }, iconEl('info', 14), h('span', {}, t('cv_no_engine_audio'))),
      ff ? h('small', { class: 'muted upper' }, t('cv_where')) : null,
      ff ? chips('audio', [['auto', 'sparkles', t('cv_p_auto')], ['compat', 'smartphone', t('cv_p_compat')], ['apple', 'music', 'Apple / iPhone'], ['lossless', 'disc', t('cv_p_lossless')], ['applelossless', 'disc', 'Apple Lossless'], ['voice', 'mic', t('cv_p_voice')], ['web', 'globe', t('cv_p_web')], ['edit', 'sliders', t('cv_p_edit')]]) : null,
      h('div', { class: 'cv-grid' },
        field(t('format'), select(ff ? fo(AUDIO_FORMATS) : [{ value: 'wav', label: 'WAV PCM 16-bit' }, { value: 'webm', label: 'WebM / Opus' }, { value: 'ogg', label: 'OGG / Opus' }], ff ? g.format : (['wav', 'webm', 'ogg'].includes(g.format) ? g.format : 'wav'), (v) => { g.format = v; g.preset = 'custom'; render(); })),
        ff ? field(t('cv_samplerate'), select([{ value: '0', label: t('cv_original') }, { value: '44100', label: '44,1 kHz' }, { value: '48000', label: '48 kHz' }, { value: '96000', label: '96 kHz' }], String(g.sampleRate || 0), (v) => { g.sampleRate = Number(v); })) : null),
      ff && group.some((x) => !LOSSLESS_A.has(extOfName(x.name))) && ['flac', 'alac', 'wav', 'wav24', 'aiff'].includes(g.format)
        ? h('div', { class: 'cv-why warn' }, iconEl('alert', 14), h('span', {}, t('cv_warn_lossy_up'))) : null,
      ff ? h('div', { class: 'row gap wrap' }, toggle(t('cv_normalize'), g.normalize, (v) => { g.normalize = v; }), toggle(t('cv_mono'), g.mono, (v) => { g.mono = v; })) : null);
  };

  const imageCard = (group) => {
    const g = st.image;
    return h('div', { class: 'sto-card cv-card' },
      h('div', { class: 'row gap-sm' }, iconEl('image', 16), h('h4', { class: 'grow' }, `${t('media_type_photo')} (${group.length})`)),
      whyBox('image', group),
      h('small', { class: 'muted upper' }, t('cv_where')),
      chips('image', [['auto', 'sparkles', t('cv_p_auto')], ['share', 'send', t('cv_p_share')], ['web', 'globe', t('cv_p_web')], ['print', 'printer', t('cv_p_print')], ['lossless', 'image', t('cv_p_lossless')]]),
      h('div', { class: 'cv-grid' },
        field(t('format'), select(fo(IMAGE_FORMATS), g.format, (v) => { g.format = v; g.preset = 'custom'; render(); })),
        ['jpg', 'webp', 'avif'].includes(g.format) ? field(`${t('cv_quality')} · ${g.quality}%`, h('input', { type: 'range', min: 40, max: 100, value: g.quality, oninput: (e) => { g.quality = Number(e.target.value); e.target.closest('.field').querySelector('.field-label').textContent = `${t('cv_quality')} · ${g.quality}%`; } })) : null,
        field(t('cv_max_side'), select([{ value: '0', label: t('cv_original') }, { value: '4096', label: '4096 px' }, { value: '2048', label: '2048 px' }, { value: '1920', label: '1920 px' }, { value: '1280', label: '1280 px' }, { value: '800', label: '800 px' }, { value: '256', label: '256 px' }], String(g.max || 0), (v) => { g.max = Number(v); }))));
  };

  const run = async () => {
    const jobs = list.slice();
    if (!jobs.length) return;
    let cancelled = false;
    const b = busy(t('conv_converting'), '', { onCancel: () => { cancelled = true; P.convert?.cancel?.(); } });
    let ok = 0, fail = 0, before = 0, after = 0, lastOut = '';
    let cur = 0;
    const off = P.convert?.onProgress?.((d) => { if (d?.p != null) b.progress((cur + d.p) / jobs.length); });
    try {
      for (cur = 0; cur < jobs.length; cur++) {
        if (cancelled) break;
        const it = jobs[cur];
        const kind = kindOf(it);
        b.progress(cur / jobs.length, `${cur + 1}/${jobs.length} · ${it.name}`);
        const dir = st.outDir || dirOfPath(it.path);
        const base = baseOfPath(it.path);
        const dur = info[it.path]?.duration || 0;
        let res = null;
        try {
          if (kind === 'video' && hasFF !== false && st.video.target !== 'audio') {
            const g = st.video;
            const o = { duration: dur, outDir: st.outDir || undefined };
            if (g.target === 'video') Object.assign(o, { kind: 'video', format: g.format, quality: g.quality, height: g.height, fps: g.fps, mute: g.mute, normalize: g.normalize, speed: g.speed, audioBitrate: g.audioBitrate, maxRate: g.maxRate });
            else if (g.target === 'gif') Object.assign(o, { kind: 'gif', format: g.animFormat, height: g.height && g.height <= 720 ? g.height : 480, fps: g.fps && g.fps <= 24 ? g.fps : 12 });
            else Object.assign(o, { kind: 'frame', format: g.frameFormat });
            res = await P.convert.media(it.path, o);
          } else if ((kind === 'audio' || kind === 'video') && hasFF !== false) {
            const key = kind === 'video' ? st.video.audFormat : st.audio.format;
            const ao = { ...AUDIO_OPTS[key] };
            const g = kind === 'video' ? st.video : st.audio;
            if (g.normalize) ao.normalize = true;
            if (kind === 'audio' && st.audio.mono) ao.mono = true;
            if (kind === 'audio' && st.audio.sampleRate && key !== 'amr') ao.sampleRate = st.audio.sampleRate;
            ao.duration = dur;
            ao.output = await uniqueOut(P, dir, base, AUDIO_EXT_OF[key], it.path);
            res = await P.convert.run(it.path, ao);
          } else if (kind === 'image') {
            const g = st.image;
            const bytes = await P.fs.read(it.path);
            let canvas = await decodeBytes(bytes, it.name);
            if (g.max && Math.max(canvas.width, canvas.height) > g.max) {
              const k = g.max / Math.max(canvas.width, canvas.height);
              const c2 = document.createElement('canvas');
              c2.width = Math.round(canvas.width * k); c2.height = Math.round(canvas.height * k);
              const cx = c2.getContext('2d'); cx.imageSmoothingQuality = 'high'; cx.drawImage(canvas, 0, 0, c2.width, c2.height);
              canvas = c2;
            }
            const out = await encode(canvas, g.format, { quality: g.quality / 100 });
            const outPath = await uniqueOut(P, dir, base, g.format, it.path);
            await P.fs.write(outPath, out);
            res = { ok: true, output: outPath, size: out.length };
          } else {
            // Sem motor de conversão (celular): áudio pelo próprio navegador.
            const fmt = ['wav', 'webm', 'ogg'].includes(kind === 'video' ? st.video.audFormat : st.audio.format) ? (kind === 'video' ? st.video.audFormat : st.audio.format) : 'wav';
            const out = await convertAudioFile(it, fmt);
            const outPath = await uniqueOut(P, dir, base, fmt, it.path);
            await P.fs.write(outPath, out);
            res = { ok: true, output: outPath, size: out.length };
          }
        } catch (err) { res = { ok: false, error: String(err?.message || err) }; }
        if (res?.ok) {
          ok++; lastOut = res.output || lastOut;
          before += it.size || 0;
          after += res.size || (await P.fs.stat?.(res.output).catch(() => null))?.size || 0;
        } else if (!cancelled) { fail++; console.warn('convert', it.path, res?.error || res?.reason); }
      }
    } finally { off?.(); b.done(); }
    const saved = before && after ? Math.round((1 - after / before) * 100) : null;
    const msg = [t('conv_done', ok)];
    if (saved != null && ok) msg.push(saved >= 0 ? t('cv_saved', fmtBytes(before), fmtBytes(after), saved) : t('cv_bigger', fmtBytes(before), fmtBytes(after)));
    if (fail) msg.push(t('cv_failed', fail));
    toast(msg.join(' · '), fail && !ok ? 'error' : 'ok', 7000);
    if (ok) { opts.onDone?.(lastOut); }
  };

  const render = () => {
    const vids = list.filter((x) => kindOf(x) === 'video');
    const auds = list.filter((x) => kindOf(x) === 'audio');
    const imgs = list.filter((x) => kindOf(x) === 'image');
    const counts = [vids.length ? `${vids.length} ${t('media_type_video').toLowerCase()}` : '', auds.length ? `${auds.length} ${t('media_type_audio').toLowerCase()}` : '', imgs.length ? `${imgs.length} ${t('media_type_photo').toLowerCase()}` : ''].filter(Boolean).join(' · ');
    const total = list.reduce((a, x) => a + (x.size || 0), 0);
    body.replaceChildren(
      h('div', { class: 'row gap wrap' },
        h('span', { class: 'grow muted small' }, list.length ? `${counts}${total ? ` · ${fmtBytes(total)}` : ''}` : t('conv_empty')),
        btn(t('conv_pick_files'), 'open', async () => {
          const picked = await P.fs.open({ title: t('conv_pick_files') });
          if (!picked?.length) return;
          for (const p of picked) {
            if (!list.some((x) => x.path === p)) {
              const s = await P.fs.stat(p).catch(() => ({ size: 0, mtime: Date.now() }));
              list.push({ path: p, name: p.split(/[/\\]/).pop(), size: s.size, mtime: s.mtime });
            }
          }
          for (const k of ['video', 'audio', 'image']) if (st[k].preset === 'auto') applyPreset(k, 'auto');
          render(); probeAll().then(() => { for (const k of ['video', 'audio']) if (st[k].preset === 'auto') applyPreset(k, 'auto'); render(); });
        }, 'ghost sm')),
      vids.length ? videoCard(vids) : null,
      auds.length ? audioCard(auds) : null,
      imgs.length ? imageCard(imgs) : null,
      list.length ? h('div', { class: 'row gap wrap cv-foot' },
        btn(st.outDir ? st.outDir : t('cv_same_folder'), 'folder', async () => {
          if (st.outDir) { st.outDir = ''; render(); return; }
          const d = await P.fs.open?.({ title: t('cv_pick_folder'), folder: true });
          if (d?.[0]) { st.outDir = d[0]; render(); }
        }, 'ghost sm grow', t('cv_out_hint')),
        btn(t('cv_run', list.length), 'zap', run, 'primary')) : null);
  };

  for (const k of ['video', 'audio', 'image']) applyPreset(k, 'auto');
  render();
  modal({ title: t('conv_title'), kicker: 'GCP-Fluid Mídia', body, wide: true });
  (async () => {
    try { hasFF = P.convert?.canMedia ? !!(await P.convert.canMedia()) : false; } catch { hasFF = false; }
    render();
    await probeAll();
    for (const k of ['video', 'audio']) if (st[k].preset === 'auto') applyPreset(k, 'auto');
    render();
  })();
}

// ---------- Organizador de Pastas (por Artista/Álbum ou Ano/Mês) ----------
const safeSeg = (s) => String(s || '').replace(/[<>:"/\\|?*\0]/g, '_').replace(/\s+/g, ' ').trim().slice(0, 60) || 'Outros';

export function buildOrganizePlan(items, baseDir, pattern = 'artist_album', metaLookup = {}) {
  const sep = baseDir.includes('\\') ? '\\' : '/';
  const root = baseDir.replace(/[/\\]+$/, '');
  return items.map((it) => {
    let sub = [];
    if (pattern === 'artist_album') {
      const m = metaLookup[it.path] || {};
      sub = [safeSeg(m.artist || 'Artista Desconhecido'), safeSeg(m.album || 'Sem Álbum')];
    } else if (pattern === 'year_month') {
      const d = new Date(it.mtime || 0);
      sub = [String(d.getFullYear()), String(d.getMonth() + 1).padStart(2, '0')];
    } else {
      sub = [isAudio(it.name) ? 'Musicas' : isVideo(it.name) ? 'Videos' : 'Fotos'];
    }
    return { from: it.path, to: [root, ...sub, it.name].join(sep), name: it.name, folder: sub.join('/') };
  });
}

export function openFolderOrganizer(items, { onDone } = {}) {
  const P = window.prisma;
  if (!P.fs.move || !P.fs.copy) { toast(t('org_desktop_only'), 'info'); return; }
  const st = { pattern: 'artist_album', action: 'copy', targetDir: '', plan: [] };
  const body = h('div', { class: 'col gap' });

  const rebuild = async () => {
    if (!st.targetDir) { st.plan = []; render(); return; }
    const lookup = {};
    if (st.pattern === 'artist_album') {
      for (const it of items.slice(0, 200)) {
        if (!isAudio(it.name)) continue;
        try {
          const head = P.fs.readHead ? await P.fs.readHead(it.path, 65536) : await P.fs.read(it.path);
          lookup[it.path] = readAudioMeta(head, it.name);
        } catch { lookup[it.path] = readAudioMeta(null, it.name); }
      }
    }
    st.plan = buildOrganizePlan(items, st.targetDir, st.pattern, lookup);
    render();
  };

  const render = () => {
    body.replaceChildren(
      h('p', { class: 'muted small' }, t('org_hint', items.length)),
      field(t('org_pattern'), segmented([
        { value: 'artist_album', label: t('org_pat_artist') },
        { value: 'year_month', label: t('org_pat_date') },
        { value: 'type', label: t('org_pat_type') },
      ], st.pattern, (v) => { st.pattern = v; rebuild(); }, 'sm')),
      field(t('org_mode'), segmented([
        { value: 'copy', label: t('org_copy') },
        { value: 'move', label: t('org_move') },
      ], st.action, (v) => { st.action = v; render(); }, 'sm')),
      h('div', { class: 'row gap-sm' },
        btn(st.targetDir ? st.targetDir : t('org_pick_dest'), 'folder', async () => {
          const dirs = await P.fs.open({ title: t('org_pick_dest'), folder: true });
          if (dirs?.[0]) { st.targetDir = dirs[0]; await rebuild(); }
        }, 'ghost sm grow')),
      st.plan.length ? h('div', { class: 'org-preview' },
        st.plan.slice(0, 12).map((p) => h('div', { class: 'org-row mono small' }, h('span', { class: 'ellipsis' }, p.name), iconEl('arrowRight', 12), h('b', { class: 'ellipsis' }, p.folder))),
        st.plan.length > 12 ? h('small', { class: 'muted' }, `+ ${st.plan.length - 12}…`) : null) : null,
      st.plan.length ? btn(t('org_apply', st.plan.length), 'check', async () => {
        const b = busy(t('org_running'), '', { cancelable: true });
        let ok = 0;
        try {
          for (let i = 0; i < st.plan.length; i++) {
            if (b.cancelled?.()) break;
            const p = st.plan[i];
            if (p.from === p.to) continue;
            b.progress?.(i / st.plan.length, p.name);
            if (st.action === 'move') await P.fs.move(p.from, p.to);
            else await P.fs.copy(p.from, p.to);
            ok++;
          }
          toast(t('org_done', ok), 'ok', 5000);
          m.close();
          onDone?.();
        } catch (err) { toast(`${t('save_failed')}: ${err?.message || err}`, 'error', 6000); }
        finally { b.done(); }
      }, 'primary') : null);
  };
  const m = modal({ title: t('org_title'), kicker: 'GCP-Fluid Mídia', body });
  render();
}
