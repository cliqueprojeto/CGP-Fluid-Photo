// Estúdio de Áudio: gravador de voz/notas (microfone, placa de som ou interface
// de áudio), editor com forma de onda e efeitos base, conversor e transcrição.
// Abre áudios do WhatsApp (opus/ogg/m4a/aac/amr) em todos os modos.
import * as F from './audio-fx.js';
import * as AM from './audio-edit-model.js';
import { app, saveSettings } from './state.js';
import { t } from './i18n.js';
import { h, iconEl, iconBtn, btn, toast, modal, field, segmented, slider, busy, contextMenu, labelIcons } from './ui.js';

const P = () => window.prisma;
const isAndroid = () => !!P()?.android;
const AUDIO_EXT = ['opus', 'ogg', 'oga', 'm4a', 'aac', 'amr', 'mp3', 'wav', 'flac', 'webm', '3gp', 'wma', 'aif', 'aiff', 'caf', 'mp4', 'm4b', 'mka', 'alac'];
const baseName = (p) => String(p || '').split(/[\\/]/).pop();
const stem = (p) => baseName(p).replace(/\.[^.]+$/, '');
const dirOf = (p) => String(p || '').replace(/[\\/][^\\/]*$/, '');
const sep = () => (app.info?.platform === 'win32' ? '\\' : '/');
const stamp = () => { const d = new Date(); const z = (n) => String(n).padStart(2, '0'); return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())} ${z(d.getHours())}-${z(d.getMinutes())}-${z(d.getSeconds())}`; };
const prefs = () => (app.settings.audioStudio ||= { mode: 'voice', channels: 1, gain: 0, countdown: 0, format: 'mp3', bits: 24, autosave: true, lang: '' });
const savePrefs = () => { try { saveSettings(); } catch { /* sem configurações no teste */ } };

let ctxShared = null;
const audioCtx = () => (ctxShared && ctxShared.state !== 'closed' ? ctxShared : (ctxShared = new (window.AudioContext || window.webkitAudioContext)()));
function toAudioBuffer(b) {
  const ctx = audioCtx();
  const ab = ctx.createBuffer(b.ch.length, Math.max(1, F.length(b)), b.sr);
  b.ch.forEach((c, i) => ab.copyToChannel(c, i));
  return ab;
}

// ---------- arquivos ----------
export async function decodeFile(path) {
  const bytes = await P().fs.read(path);
  try {
    const ab = await audioCtx().decodeAudioData(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
    return F.fromAudioBuffer(ab);
  } catch (err) {
    // Formatos que o navegador não abre (AMR, WMA, alguns ALAC): converte primeiro.
    if (P().convert?.run) {
      const r = await P().convert.run(path, { format: 'wav', bits: 24, returnBytes: true, keepCover: false });
      if (r?.ok && r.bytes) {
        const ab = await audioCtx().decodeAudioData(r.bytes.buffer.slice(r.bytes.byteOffset, r.bytes.byteOffset + r.bytes.byteLength));
        return F.fromAudioBuffer(ab);
      }
    }
    throw new Error(t('as_decode_fail', baseName(path)));
  }
}
async function pickAudio({ whatsapp = false, multi = true } = {}) {
  const info = app.info || {};
  const defaultPath = whatsapp
    ? (isAndroid() ? '/storage/emulated/0/Android/media/com.whatsapp/WhatsApp/Media/WhatsApp Voice Notes' : info.downloads)
    : info.music;
  const files = await P().fs.open({ title: whatsapp ? t('as_open_whatsapp') : t('as_open_file'), defaultPath, extensions: AUDIO_EXT, filterName: t('media_type_audio') });
  const list = (files || []).filter(Boolean).map((f) => (typeof f === 'string' ? f : f.path)).filter(Boolean);
  return multi ? list : list.slice(0, 1);
}
async function mediaDuration(path) {
  return new Promise((resolve) => {
    const a = new Audio();
    a.preload = 'metadata';
    const done = (v) => { a.src = ''; resolve(v); };
    a.onloadedmetadata = () => done(Number.isFinite(a.duration) ? a.duration : 0);
    a.onerror = () => done(0);
    setTimeout(() => done(0), 6000);
    a.src = P().mediaURL(path);
  });
}

// Codifica e grava. WAV sai direto; os outros formatos passam pelo conversor
// interno (no computador) ou, no Android, pelo codificador Opus do sistema.
export const FORMATS = [
  { id: 'mp3', label: 'MP3', ext: 'mp3', q: [{ v: 0, l: 'VBR V0 (~245 kbps)' }, { v: 320, l: '320 kbps' }, { v: 192, l: '192 kbps' }, { v: 128, l: '128 kbps' }] },
  { id: 'm4a', label: 'AAC (M4A)', ext: 'm4a', q: [{ v: 256, l: '256 kbps' }, { v: 192, l: '192 kbps' }, { v: 128, l: '128 kbps' }] },
  { id: 'flac', label: 'FLAC', ext: 'flac', lossless: true },
  { id: 'alac', label: 'ALAC (Apple Lossless)', ext: 'm4a', lossless: true },
  { id: 'wav', label: 'WAV', ext: 'wav', lossless: true, q: [{ v: 24, l: '24 bits' }, { v: 16, l: '16 bits' }, { v: 32, l: '32 bits float' }] },
  { id: 'opus', label: 'Opus', ext: 'opus', q: [{ v: 128, l: '128 kbps' }, { v: 96, l: '96 kbps' }, { v: 48, l: `48 kbps (${'voz'})` }, { v: 24, l: '24 kbps (WhatsApp)' }] },
  { id: 'ogg', label: 'OGG Vorbis', ext: 'ogg', q: [{ v: 8, l: 'Q8' }, { v: 6, l: 'Q6' }, { v: 4, l: 'Q4' }] },
];
const canConvert = async () => { try { return !!(await P().convert?.can?.()); } catch { return false; } };
async function availableFormats() {
  if (await canConvert()) return FORMATS;
  return FORMATS.filter((f) => f.id === 'wav' || (f.id === 'opus' && typeof MediaRecorder !== 'undefined'));
}
function convOpts(fmt, q) {
  if (fmt === 'mp3') return q ? { bitrate: q } : { vbr: 0 };
  if (fmt === 'wav') return { bits: q || 24 };
  if (fmt === 'ogg') return { quality: q || 6 };
  if (fmt === 'm4a' || fmt === 'opus') return { bitrate: q || (fmt === 'opus' ? 96 : 256), voice: fmt === 'opus' && q <= 48 };
  return {};
}
async function encodeOpusBrowser(buf, kbps = 96) {
  const live = audioCtx();
  const dest = live.createMediaStreamDestination();
  const src = live.createBufferSource();
  src.buffer = toAudioBuffer(buf);
  src.connect(dest);
  const mime = MediaRecorder.isTypeSupported('audio/ogg;codecs=opus') ? 'audio/ogg;codecs=opus' : 'audio/webm;codecs=opus';
  const rec = new MediaRecorder(dest.stream, { mimeType: mime, audioBitsPerSecond: kbps * 1000 });
  const chunks = [];
  rec.ondataavailable = (e) => { if (e.data?.size) chunks.push(e.data); };
  const stopped = new Promise((r) => { rec.onstop = r; });
  rec.start(250);
  src.start();
  await new Promise((r) => { src.onended = r; });
  rec.stop();
  await stopped;
  return { bytes: new Uint8Array(await new Blob(chunks).arrayBuffer()), ext: mime.includes('ogg') ? 'ogg' : 'webm' };
}
export async function saveBuffer(buf, { fmt = 'wav', q, path, name = 'audio', ask = true } = {}) {
  const f = FORMATS.find((x) => x.id === fmt) || FORMATS[4];
  let ext = f.ext;
  const useConv = fmt !== 'wav' && (await canConvert());
  let bytes = null;
  if (fmt === 'wav') bytes = F.encodeWav(buf, q || 24);
  else if (!useConv) { const r = await encodeOpusBrowser(buf, q || 96); bytes = r.bytes; ext = r.ext; }
  let dest = path;
  if (!dest || ask) {
    const dir = path ? dirOf(path) : (app.info?.music || '');
    dest = await P().fs.save({ title: t('save_as'), defaultPath: `${dir ? dir + sep() : ''}${name}.${ext}`, filters: [{ name: f.label, extensions: [ext] }] });
    if (!dest) return null;
  }
  if (bytes) { await P().fs.write(dest, bytes); return dest; }
  const wav = F.encodeWav(buf, 24);
  const r = await P().convert.run({ bytes: wav, ext: 'wav' }, { format: fmt, output: dest, keepCover: false, duration: F.duration(buf), ...convOpts(fmt, q) });
  if (!r?.ok) throw new Error(r?.error || t('as_save_fail'));
  return r.output || dest;
}

// ---------- transcrição ----------
const TRANSCRIBERS = [
  { id: 'groq', model: 'whisper-large-v3-turbo', kind: 'whisper' },
  { id: 'openai', model: 'whisper-1', kind: 'whisper' },
  { id: 'gemini', model: 'gemini-2.5-flash', kind: 'gemini' },
];
export async function transcribers() {
  let st = {};
  try { st = (await P().keys.status()) || {}; } catch { /* sem chaves */ }
  return TRANSCRIBERS.filter((x) => st[x.id]);
}
function b64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
const LANG_NAMES = { pt: 'Português', en: 'English', es: 'Español', fr: 'Français', it: 'Italiano', de: 'Deutsch' };
// Pedaços de até ~8 min, cortados no ponto mais silencioso perto do fim.
function chunkBounds(b, maxSec = 480) {
  const n = F.length(b), max = Math.round(maxSec * b.sr), out = [];
  let s = 0;
  while (s < n) {
    let e = Math.min(n, s + max);
    if (e < n) {
      const w = Math.round(b.sr * 0.05), look = Math.round(b.sr * 20);
      let best = e, bestV = Infinity;
      for (let i = e - look; i < e; i += w) { const v = F.rms(b, i, i + w); if (v < bestV) { bestV = v; best = i + (w >> 1); } }
      e = best;
    }
    out.push([s, e]);
    s = e;
  }
  return out;
}
export async function transcribe(buf, { provider, lang = '', timestamps = true, onProgress, signal } = {}) {
  const list = await transcribers();
  const tr = list.find((x) => x.id === provider) || list[0];
  if (!tr) throw new Error(t('as_tr_no_key'));
  const agent = app.settings.ai?.agent;
  const model = tr.id === 'gemini' && agent?.provider === 'gemini' && /gemini-(2|3)/.test(agent.model || '') ? agent.model : tr.model;
  const mono = F.resample(F.toMono(buf), 16000);
  const parts = chunkBounds(mono);
  const segs = [];
  for (let i = 0; i < parts.length; i++) {
    if (signal?.aborted) throw new Error('cancelled');
    onProgress?.(i / parts.length, i + 1, parts.length);
    const [s, e] = parts[i];
    const offset = s / mono.sr;
    const wav = F.encodeWav(F.slice(mono, s, e), 16);
    if (tr.kind === 'whisper') {
      const r = await P().ai.request({
        provider: tr.id, path: '/audio/transcriptions', timeout: 300000,
        multipart: { file: { bytes: wav, type: 'audio/wav', filename: 'audio.wav' }, model, response_format: 'verbose_json', temperature: '0', ...(lang ? { language: lang } : {}) },
      });
      if (!r?.ok) throw new Error(r?.json?.error?.message || r?.error || r?.text || `HTTP ${r?.status}`);
      const j = r.json || {};
      if (j.segments?.length) for (const g of j.segments) segs.push({ start: offset + g.start, end: offset + g.end, text: String(g.text || '').trim() });
      else if (j.text) segs.push({ start: offset, end: e / mono.sr, text: String(j.text).trim() });
    } else {
      const langLine = lang ? `The audio is in ${LANG_NAMES[lang] || lang}.` : 'Keep the original language of the audio.';
      const prompt = `Transcribe this audio verbatim. ${langLine} Output only the transcription, one sentence or speaker turn per line, each line starting with the timestamp in the form [mm:ss]. If there is more than one speaker, prefix the text with "Pessoa 1:", "Pessoa 2:" and so on. Mark unintelligible parts as [inaudível]. Do not add comments.`;
      const r = await P().ai.request({
        provider: 'gemini', path: `/models/${model}:generateContent`, timeout: 300000,
        body: { contents: [{ role: 'user', parts: [{ text: prompt }, { inlineData: { mimeType: 'audio/wav', data: b64(wav) } }] }], generationConfig: { temperature: 0, maxOutputTokens: 16384 } },
      });
      if (!r?.ok) throw new Error(r?.json?.error?.message || r?.error || r?.text || `HTTP ${r?.status}`);
      const text = (r.json?.candidates?.[0]?.content?.parts || []).filter((p) => p.text && !p.thought).map((p) => p.text).join('');
      const lines = text.split(/\n+/).map((l) => l.trim()).filter(Boolean);
      const local = [];
      for (const l of lines) {
        const m = /^\[?(\d{1,2}):(\d{2})(?::(\d{2}))?\]?\s*(.*)$/.exec(l);
        if (m) {
          const sec = m[3] !== undefined ? Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) : Number(m[1]) * 60 + Number(m[2]);
          local.push({ start: offset + sec, text: m[4].trim() });
        } else if (local.length) local[local.length - 1].text += ` ${l}`;
        else local.push({ start: offset, text: l });
      }
      local.forEach((g, k) => { g.end = local[k + 1] ? local[k + 1].start : e / mono.sr; segs.push(g); });
    }
  }
  onProgress?.(1, parts.length, parts.length);
  return { segments: segs.filter((g) => g.text), provider: tr.id, model };
}
export function transcriptText(segs, timestamps = true) {
  return segs.map((g) => (timestamps ? `[${F.fmtClock(g.start, false)}] ${g.text}` : g.text)).join('\n');
}
export function transcriptSRT(segs) {
  const tc = (s) => { const ms = Math.round(s * 1000); const z = (n, l = 2) => String(n).padStart(l, '0'); return `${z(Math.floor(ms / 3600000))}:${z(Math.floor(ms / 60000) % 60)}:${z(Math.floor(ms / 1000) % 60)},${z(ms % 1000, 3)}`; };
  return segs.map((g, i) => `${i + 1}\n${tc(g.start)} --> ${tc(Math.max(g.end || g.start + 2, g.start + 0.5))}\n${g.text}\n`).join('\n');
}
async function summarize(text) {
  const agent = app.settings.ai?.agent;
  if (!agent?.provider) throw new Error(t('as_sum_no_ai'));
  const { chat } = await import('./ai.js');
  const lang = app.settings.lang || 'pt';
  const r = await chat({
    provider: agent.provider, model: agent.model, maxTokens: 1500, temperature: 0.2,
    system: `You summarize audio transcriptions (voice notes, WhatsApp audios, meetings). Answer in ${LANG_NAMES[lang] || 'Português'}. Format: a short summary paragraph, then "Pontos principais" bullet list, then "Tarefas / pedidos" bullet list (omit if none), then "Datas e números" (omit if none). Plain text with "-" bullets.`,
    messages: [{ role: 'user', content: text.slice(0, 60000) }],
  });
  return r.text.trim();
}

// ---------- janela ----------
export function openAudioStudio({ file = null, files = null, tab = null, onSaved } = {}) {
  const S = {
    tab: tab || (file ? 'edit' : 'rec'),
    buf: null, name: '', path: '', undo: [], redo: [], sel: null, cursor: 0, view: null, markers: [], clip: null, loop: false,
    splits: [], regions: [], segSel: [], fadeIn: 0, fadeOut: 0, magnet: true, snapZero: true, autoPreview: true,
    takes: [], conv: [], trSegs: null, trText: '', convFiles: [],
  };
  const cleanups = [];
  const body = h('div', { class: 'astudio-body' });
  const tabs = segmented([
    { value: 'rec', label: t('as_tab_rec'), icon: 'mic' },
    { value: 'edit', label: t('as_tab_edit'), icon: 'waveform' },
    { value: 'convert', label: t('as_tab_convert'), icon: 'zap' },
    { value: 'transcribe', label: t('as_tab_transcribe'), icon: 'type' },
  ], S.tab, (v) => { S.tab = v; render(); }, 'astudio-tabs');
  const m = modal({
    title: t('audio_studio'), kicker: t('as_kicker'), wide: true, cls: 'astudio',
    body: h('div', { class: 'astudio-wrap' }, tabs, body),
    onClose: () => { for (const c of cleanups.splice(0)) { try { c(); } catch { /* ok */ } } stopPlayback(); },
  });
  const changed = (dest) => { if (dest) onSaved?.(dest); };
  const setTab = (v) => { S.tab = v; tabs.set(v); render(); };
  let leaveRec = null;

  function setBuffer(b, { name, path, markers } = {}) {
    S.buf = b; S.sel = null; S.cursor = 0; S.undo = []; S.redo = []; S.view = null;
    if (name !== undefined) S.name = name;
    if (path !== undefined) S.path = path;
    S.markers = (markers || []).map((mk) => (typeof mk === 'number' ? { t: Math.round(mk * b.sr), name: '' } : mk));
    S.splits = []; S.regions = []; S.segSel = []; S.fadeIn = 0; S.fadeOut = 0;
  }
  async function loadFile(path) {
    const bz = busy(t('as_loading'), baseName(path));
    try { setBuffer(await decodeFile(path), { name: stem(path), path }); setTab('edit'); }
    catch (err) { toast(err.message || String(err), 'error'); }
    finally { bz.done(); }
  }

  // ===== GRAVADOR =====
  let rec = null;
  function renderRec() {
    const pf = prefs();
    const devSel = h('select', { class: 'sel', title: t('as_input') });
    const fillDevices = async () => {
      let devs = [];
      try { devs = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'audioinput'); } catch { /* sem permissão */ }
      devSel.replaceChildren(
        h('option', { value: '' }, t('as_input_default')),
        ...devs.filter((d) => d.deviceId && d.deviceId !== 'default').map((d, i) => h('option', { value: d.deviceId, selected: d.deviceId === pf.device }, d.label || `${t('as_input')} ${i + 1}`)));
    };
    fillDevices();
    devSel.onchange = () => { pf.device = devSel.value; savePrefs(); if (rec && !rec.recording) startMonitor(); };
    const modeSeg = segmented([{ value: 'voice', label: t('as_mode_voice') }, { value: 'studio', label: t('as_mode_studio') }], pf.mode, (v) => { pf.mode = v; savePrefs(); if (rec && !rec.recording) startMonitor(); }, 'sm');
    const chSeg = segmented([{ value: 1, label: t('as_mono') }, { value: 2, label: t('as_stereo') }], pf.channels, (v) => { pf.channels = Number(v); savePrefs(); if (rec && !rec.recording) startMonitor(); }, 'sm');
    const cdSel = h('select', { class: 'sel', onchange: (e) => { pf.countdown = Number(e.target.value); savePrefs(); } },
      [0, 3, 5, 10].map((n) => h('option', { value: n, selected: n === pf.countdown }, n ? t('as_countdown_n', n) : t('as_countdown_off'))));
    const gainSl = slider({ label: t('as_gain'), min: -12, max: 24, step: 0.5, value: pf.gain || 0, format: (v) => `${v > 0 ? '+' : ''}${v} dB`, onInput: (v) => { pf.gain = v; if (rec?.gain) rec.gain.gain.value = F.dbToGain(v); }, onChange: savePrefs });
    const monChk = h('input', { type: 'checkbox', checked: !!pf.monitor, onchange: (e) => { pf.monitor = e.target.checked; savePrefs(); if (rec?.mon) rec.mon.gain.value = pf.monitor ? 1 : 0; } });
    const autoChk = h('input', { type: 'checkbox', checked: pf.autosave !== false, onchange: (e) => { pf.autosave = e.target.checked; savePrefs(); } });

    const meterBars = [0, 1].map(() => h('div', { class: 'as-meter-bar' }, h('i', { class: 'lvl' }), h('i', { class: 'hold' })));
    const clipLed = h('button', { class: 'as-clip', title: t('as_clip_reset'), onclick: () => { clipLed.classList.remove('on'); } }, 'CLIP');
    const meters = h('div', { class: 'as-meters' },
      h('div', { class: 'as-meter-row' }, h('b', {}, 'L'), meterBars[0]),
      h('div', { class: 'as-meter-row' }, h('b', {}, 'R'), meterBars[1]),
      h('div', { class: 'as-meter-scale' }, ['-60', '-40', '-24', '-12', '-6', '-3', '0'].map((d) => h('span', { style: { left: `${dbPos(Number(d)) * 100}%` } }, d))),
      clipLed);
    const counter = h('div', { class: 'as-counter' }, '0:00.00');
    const status = h('div', { class: 'as-status' }, t('as_ready'));
    const fmtInfo = h('div', { class: 'as-fmt muted text-sm' }, '—');
    const live = h('canvas', { class: 'as-live', height: 90 });
    const recBtn = h('button', { class: 'as-recbtn', title: `${t('as_record')} (R)`, onclick: () => toggleRecord() }, h('span', { class: 'dot' }));
    const pauseBtn = iconBtn('pause', `${t('as_pause')} (P)`, () => togglePause(), 'lg');
    const stopBtn = iconBtn('stop', `${t('as_stop')} (S)`, () => stopRecord(), 'lg');
    const markBtn = iconBtn('flag', `${t('as_marker')} (M)`, () => addMarker(), 'lg');
    const takesBox = h('div', { class: 'as-takes' });

    body.replaceChildren(h('div', { class: 'as-rec' },
      h('div', { class: 'as-rec-opts' },
        field(t('as_input'), h('div', { class: 'row gap-xs' }, devSel, iconBtn('refresh', t('refresh'), fillDevices))),
        field(t('as_mode'), modeSeg, pf.mode === 'studio' ? t('as_mode_studio_hint') : t('as_mode_voice_hint')),
        field(t('as_channels'), chSeg),
        field(t('as_countdown'), cdSel),
        gainSl,
        h('label', { class: 'chk' }, monChk, h('span', {}, t('as_monitor'))),
        h('label', { class: 'chk' }, autoChk, h('span', {}, t('as_autosave')))),
      h('div', { class: 'as-rec-main' },
        h('div', { class: 'as-rec-top' }, status, counter, fmtInfo),
        meters, live,
        h('div', { class: 'as-transport' }, markBtn, recBtn, pauseBtn, stopBtn),
        h('div', { class: 'muted text-xs center' }, t('as_rec_keys'))),
      takesBox));

    function dbPos(db) { return Math.max(0, Math.min(1, (db + 60) / 60)); }
    const holds = [{ v: -90, t: 0 }, { v: -90, t: 0 }];
    function drawMeters(pk) {
      const now = performance.now();
      pk.forEach((p, i) => {
        const db = F.gainToDb(p);
        const bar = meterBars[i];
        bar.firstChild.style.left = `${dbPos(db) * 100}%`;
        if (db > holds[i].v || now - holds[i].t > 1500) { holds[i] = { v: db, t: now }; }
        bar.lastChild.style.left = `${dbPos(holds[i].v) * 100}%`;
        if (p >= 0.989) clipLed.classList.add('on');
      });
    }
    const history = [];
    function drawLive() {
      const c = live, w = c.clientWidth || 600, hh = c.height;
      if (c.width !== w) c.width = w;
      const g = c.getContext('2d');
      g.clearRect(0, 0, w, hh);
      const css = getComputedStyle(document.body);
      g.fillStyle = rec?.recording && !rec.paused ? (css.getPropertyValue('--red') || '#e5484d') : (css.getPropertyValue('--accent') || '#7aa2f7');
      const n = Math.min(history.length, Math.floor(w / 3));
      for (let i = 0; i < n; i++) {
        const v = history[history.length - n + i];
        const bh = Math.max(1, Math.sqrt(v) * hh);
        g.fillRect(w - (n - i) * 3, (hh - bh) / 2, 2, bh);
      }
      if (rec) for (const mk of rec.markers) {
        const secAgo = rec.elapsed() - mk;
        const x = w - secAgo * 30 * 3;
        if (x > 0) { g.fillStyle = '#f5a524'; g.fillRect(x, 0, 2, hh); }
      }
    }
    function renderTakes() {
      takesBox.replaceChildren(S.takes.length ? h('h4', {}, t('as_takes')) : null, ...S.takes.map((tk, i) => h('div', { class: 'as-take' },
        h('span', { class: 'as-take-n' }, String(i + 1)),
        h('div', { class: 'grow' }, h('div', { class: 'ellipsis' }, tk.name), h('div', { class: 'muted text-xs' }, `${F.fmtClock(F.duration(tk.buf), false)} · ${tk.buf.sr / 1000} kHz · ${tk.buf.ch.length === 1 ? t('as_mono') : t('as_stereo')}${tk.path ? ` · ${t('as_saved')}` : ''}`)),
        iconBtn('play', t('play'), () => playBuffer(tk.buf)),
        iconBtn('waveform', t('as_tab_edit'), () => { setBuffer(F.clone(tk.buf), { name: tk.name, path: tk.path || '', markers: tk.markers }); setTab('edit'); }),
        iconBtn('type', t('as_tab_transcribe'), () => { setBuffer(F.clone(tk.buf), { name: tk.name, path: tk.path || '', markers: tk.markers }); setTab('transcribe'); }),
        iconBtn('save', t('save_as'), async () => { try { const d = await saveBuffer(tk.buf, { fmt: pf.format || 'wav', q: pf.q, name: tk.name, path: tk.path }); if (d) { tk.path = d; changed(d); renderTakes(); toast(t('as_saved_to', baseName(d)), 'ok'); } } catch (e) { toast(e.message, 'error'); } }),
        iconBtn('trash', t('delete'), () => { S.takes.splice(i, 1); renderTakes(); }))));
    }
    renderTakes();

    async function startMonitor() {
      stopMonitor();
      const constraints = {
        audio: {
          deviceId: pf.device ? { exact: pf.device } : undefined,
          echoCancellation: pf.mode === 'voice', noiseSuppression: pf.mode === 'voice', autoGainControl: pf.mode === 'voice',
          channelCount: { ideal: pf.channels }, sampleRate: { ideal: 48000 }, sampleSize: { ideal: 24 }, latency: { ideal: 0 },
        },
      };
      let stream;
      try { stream = await navigator.mediaDevices.getUserMedia(constraints); }
      catch (err) {
        if (pf.device) { pf.device = ''; savePrefs(); return startMonitor(); }
        status.textContent = t('as_mic_denied');
        status.className = 'as-status err';
        toast(t('as_mic_denied'), 'error');
        return;
      }
      fillDevices();
      const settings = stream.getAudioTracks()[0]?.getSettings?.() || {};
      const ctx = new (window.AudioContext || window.webkitAudioContext)({ latencyHint: 'interactive', ...(settings.sampleRate ? { sampleRate: settings.sampleRate } : {}) });
      try { await ctx.audioWorklet.addModule(new URL('./recorder-worklet.js', import.meta.url)); }
      catch { toast(t('as_rec_unsupported'), 'error'); ctx.close(); stream.getTracks().forEach((tr) => tr.stop()); return; }
      const src = ctx.createMediaStreamSource(stream);
      const gain = ctx.createGain();
      gain.gain.value = F.dbToGain(pf.gain || 0);
      const node = new AudioWorkletNode(ctx, 'gcp-recorder', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1], channelCount: pf.channels, channelCountMode: 'explicit', channelInterpretation: 'speakers' });
      node.port.postMessage({ channels: pf.channels });
      const mute = ctx.createGain(); mute.gain.value = 0;
      const mon = ctx.createGain(); mon.gain.value = pf.monitor ? 1 : 0;
      src.connect(gain); gain.connect(node); node.connect(mute); mute.connect(ctx.destination); gain.connect(mon); mon.connect(ctx.destination);
      rec = {
        ctx, stream, src, gain, node, mon, chunks: [], recording: false, paused: false, markers: [],
        start: 0, pausedAt: 0, pausedTotal: 0,
        elapsed() { return this.recording ? Math.max(0, (this.paused ? this.pausedAt : ctx.currentTime) - this.start - this.pausedTotal) : 0; },
      };
      const label = stream.getAudioTracks()[0]?.label || '';
      fmtInfo.textContent = `${label ? `${label} · ` : ''}${(ctx.sampleRate / 1000).toFixed(1)} kHz · 32 bits float · ${pf.channels === 1 ? t('as_mono') : t('as_stereo')}`;
      node.port.onmessage = (e) => {
        const d = e.data;
        if (d.type === 'meter') {
          drawMeters(d.peaks);
          if (rec.recording && !rec.paused) history.push(Math.max(d.peaks[0], d.peaks[1] || 0));
          else if (!rec.recording) { history.push(Math.max(d.peaks[0], d.peaks[1] || 0) * 0.5); if (history.length > 2000) history.splice(0, 1000); }
        } else if (d.type === 'data') {
          rec.chunks.push(d.channels);
        } else if (d.type === 'stopped') rec.onStopped?.();
      };
      status.textContent = t('as_ready');
      status.className = 'as-status';
      if (!pf.monitor && (pf.mode === 'studio')) { /* monitoração desligada por padrão: evita microfonia */ }
    }
    function stopMonitor() {
      if (!rec) return;
      try { rec.stream.getTracks().forEach((tr) => tr.stop()); } catch { /* ok */ }
      try { rec.ctx.close(); } catch { /* ok */ }
      rec = null;
    }

    let raf = 0;
    const tick = () => {
      if (!body.isConnected || S.tab !== 'rec') { cancelAnimationFrame(raf); return; }
      if (rec) counter.textContent = F.fmtClock(rec.recording ? rec.elapsed() : 0);
      drawLive();
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);

    async function toggleRecord() {
      if (rec?.recording) return stopRecord();
      if (!rec) await startMonitor();
      if (!rec) return;
      if (rec.ctx.state === 'suspended') await rec.ctx.resume();
      let n = pf.countdown || 0;
      while (n > 0) {
        status.textContent = t('as_starting_in', n);
        status.className = 'as-status warn';
        await new Promise((r) => setTimeout(r, 1000));
        n--;
        if (!rec) return;
      }
      history.length = 0;
      Object.assign(rec, { chunks: [], recording: true, paused: false, markers: [], start: rec.ctx.currentTime, pausedAt: 0, pausedTotal: 0 });
      rec.node.port.postMessage({ cmd: 'start', channels: pf.channels });
      recBtn.classList.add('on');
      status.textContent = t('as_recording');
      status.className = 'as-status rec';
    }
    function togglePause() {
      if (!rec?.recording) return;
      rec.paused = !rec.paused;
      rec.node.port.postMessage({ cmd: rec.paused ? 'pause' : 'resume' });
      if (rec.paused) rec.pausedAt = rec.ctx.currentTime; else rec.pausedTotal += rec.ctx.currentTime - rec.pausedAt;
      status.textContent = rec.paused ? t('as_paused') : t('as_recording');
      status.className = `as-status ${rec.paused ? 'warn' : 'rec'}`;
      pauseBtn.classList.toggle('on', rec.paused);
    }
    function addMarker() { if (rec?.recording) { rec.markers.push(rec.elapsed()); toast(t('as_marker_added', F.fmtClock(rec.elapsed(), false)), 'info', 1200); } }
    function stopRecord(silent = false) {
      if (!rec?.recording) return;
      const r = rec;
      r.onStopped = async () => {
        r.recording = false;
        recBtn.classList.remove('on'); pauseBtn.classList.remove('on');
        status.textContent = t('as_ready'); status.className = 'as-status';
        const total = r.chunks.reduce((s, c) => s + c[0].length, 0);
        if (!total) return;
        const ch = Array.from({ length: r.chunks[0].length }, () => new Float32Array(total));
        let o = 0;
        for (const c of r.chunks) { c.forEach((d, i) => ch[i].set(d, o)); o += c[0].length; }
        r.chunks = [];
        const buf = { sr: r.ctx.sampleRate, ch };
        const tk = { buf, name: `${t('as_take_name')} ${stamp()}`, markers: r.markers.slice() };
        S.takes.unshift(tk);
        if (pf.autosave !== false && app.info?.music && !silent) {
          try {
            const dest = `${app.info.music}${sep()}GCP Gravações${sep()}${tk.name}.wav`;
            await P().fs.write(dest, F.encodeWav(buf, pf.mode === 'studio' ? 24 : 16));
            tk.path = dest;
            changed(dest);
            toast(t('as_saved_to', `GCP Gravações/${baseName(dest)}`), 'ok');
          } catch (err) { toast(err.message || String(err), 'error'); }
        }
        if (body.isConnected && S.tab === 'rec') renderTakes();
        if (r.closeAfter) { try { r.stream.getTracks().forEach((tr) => tr.stop()); r.ctx.close(); } catch { /* ok */ } }
      };
      r.node.port.postMessage({ cmd: 'stop' });
    }
    // Ao sair da aba (ou fechar): termina a gravação, guarda a tomada e libera o microfone.
    leaveRec = () => {
      document.removeEventListener('keydown', onKey);
      if (rec?.recording) { rec.closeAfter = true; stopRecord(); rec = null; } else stopMonitor();
    };
    const onKey = (e) => {
      if (S.tab !== 'rec' || /INPUT|SELECT|TEXTAREA/.test(e.target.tagName)) return;
      const k = e.key.toLowerCase();
      if (k === 'r' || k === ' ') { e.preventDefault(); toggleRecord(); }
      else if (k === 'p') togglePause();
      else if (k === 's') stopRecord();
      else if (k === 'm') addMarker();
    };
    document.addEventListener('keydown', onKey);
    startMonitor();
  }

  // ===== REPRODUÇÃO =====
  let play = null;
  function stopPlayback() {
    if (!play) return;
    try { play.src.onended = null; play.src.stop(); } catch { /* ok */ }
    play = null;
  }
  function playBuffer(b, { from = 0, to = null, loop = false, onEnd } = {}) {
    stopPlayback();
    const ctx = audioCtx();
    if (ctx.state === 'suspended') ctx.resume();
    const src = ctx.createBufferSource();
    src.buffer = toAudioBuffer(b);
    src.connect(ctx.destination);
    const startSec = from / b.sr, endSec = to !== null ? to / b.sr : F.duration(b);
    if (loop && to !== null) { src.loop = true; src.loopStart = startSec; src.loopEnd = endSec; src.start(0, startSec); }
    else src.start(0, startSec, Math.max(0.01, endSec - startSec));
    play = { src, t0: ctx.currentTime, from: startSec, end: endSec, loop };
    src.onended = () => { play = null; onEnd?.(); };
    return play;
  }
  const playPos = () => {
    if (!play) return null;
    const el = audioCtx().currentTime - play.t0;
    if (play.loop) { const len = play.end - play.from; return play.from + (el % len); }
    return play.from + el;
  };

  // ===== EDITOR (estilo DAW: trechos, ímã, fades na forma de onda, regiões nomeadas) =====
  const snap = () => ({ buf: S.buf, sel: S.sel, markers: S.markers.slice(), regions: S.regions.slice(), splits: S.splits.slice(), fadeIn: S.fadeIn, fadeOut: S.fadeOut, segSel: S.segSel.slice() });
  function pushUndo() { S.undo.push(snap()); if (S.undo.length > 40) S.undo.shift(); S.redo = []; }
  function apply(fn, { keepSel = true, after } = {}) {
    if (!S.buf) return;
    stopPlayback();
    const [a, z] = S.sel || [undefined, undefined];
    const bz = busy(t('as_processing'));
    setTimeout(() => {
      try {
        const before = snap();
        const out = fn(S.buf, a, z);
        if (out) {
          S.undo.push(before); if (S.undo.length > 40) S.undo.shift(); S.redo = [];
          S.buf = out; if (!keepSel) S.sel = null; after?.(); clampView();
        }
      } catch (err) { toast(err.message || String(err), 'error'); }
      bz.done();
      renderEdit();
    }, 20);
  }
  function undo() { const u = S.undo.pop(); if (!u) return; stopPlayback(); S.redo.push(snap()); Object.assign(S, u); clampView(); renderEdit(); toast(t('done_undo'), 'info', 900); }
  function redo() { const u = S.redo.pop(); if (!u) return; stopPlayback(); S.undo.push(snap()); Object.assign(S, u); clampView(); renderEdit(); }
  function clampView() {
    const n = F.length(S.buf);
    if (!S.view || S.view[1] > n || S.view[1] - S.view[0] < 64) S.view = [0, n];
    S.cursor = Math.min(S.cursor, n);
    if (S.sel) { S.sel = [Math.max(0, Math.min(S.sel[0], n)), Math.min(S.sel[1], n)]; if (S.sel[1] - S.sel[0] < 2) S.sel = null; }
    S.splits = S.splits.filter((s) => s > 0 && s < n);
    S.markers = S.markers.filter((m) => m.t >= 0 && m.t <= n);
    S.regions = S.regions.filter((r) => r.z > r.a && r.a < n).map((r) => ({ ...r, z: Math.min(r.z, n) }));
    const segs = AM.segments(S.splits, n);
    S.segSel = S.segSel.filter((i) => i < segs.length);
    S.fadeIn = Math.min(S.fadeIn, n / 2); S.fadeOut = Math.min(S.fadeOut, n / 2);
  }
  // Áudio que será ouvido/salvo (com os fades da linha do tempo).
  let rendered = null;
  const output = () => {
    if (!S.fadeIn && !S.fadeOut) return S.buf;
    if (rendered && rendered.src === S.buf && rendered.fi === S.fadeIn && rendered.fo === S.fadeOut) return rendered.out;
    rendered = { src: S.buf, fi: S.fadeIn, fo: S.fadeOut, out: AM.applyFades(S.buf, S.fadeIn, S.fadeOut) };
    return rendered.out;
  };

  // Parâmetros ajustáveis de cada efeito (ícone de ajustes no botão); os últimos valores ficam salvos.
  const FXP_KEY = 'gcp-as-fx-params';
  const fxSaved = () => { try { return JSON.parse(localStorage.getItem(FXP_KEY) || '{}'); } catch { return {}; } };
  const sec = (v) => `${v.toFixed(2)} s`, dbf = (v) => `${v > 0 ? '+' : ''}${v.toFixed(1)} dB`, pct = (v) => `${Math.round(v * 100)}%`, hz = (v) => `${Math.round(v)} Hz`, ms = (v) => `${Math.round(v)} ms`;
  const FX_PARAMS = {
    fadein: [{ k: 'dur', l: 'as_p_dur', min: 0.1, max: 10, step: 0.1, d: 2, f: sec }],
    fadeout: [{ k: 'dur', l: 'as_p_dur', min: 0.1, max: 10, step: 0.1, d: 2, f: sec }],
    normalize: [{ k: 'db', l: 'as_p_target', min: -12, max: 0, step: 0.5, d: -1, f: dbf }],
    denoise: [{ k: 'amount', l: 'as_p_amount', min: 0.1, max: 1, step: 0.05, d: 0.8, f: pct }],
    voice: [{ k: 'low', l: 'as_p_lowcut', min: 40, max: 250, step: 5, d: 85, f: hz }, { k: 'pres', l: 'as_p_presence', min: 0, max: 9, step: 0.5, d: 3, f: dbf }, { k: 'mud', l: 'as_p_mud', min: -8, max: 0, step: 0.5, d: -2.5, f: dbf }],
    hp: [{ k: 'f', l: 'as_p_freq', min: 20, max: 500, step: 5, d: 80, f: hz }],
    comp: [{ k: 'th', l: 'as_p_threshold', min: -50, max: 0, step: 1, d: -20, f: dbf }, { k: 'ratio', l: 'as_p_ratio', min: 1, max: 20, step: 0.5, d: 3, f: (v) => `${v}:1` }, { k: 'at', l: 'as_p_attack', min: 1, max: 100, step: 1, d: 8, f: ms }, { k: 'rel', l: 'as_p_release', min: 20, max: 1000, step: 10, d: 150, f: ms }],
    gate: [{ k: 'th', l: 'as_p_threshold', min: -80, max: -10, step: 1, d: -80, f: (v) => (v <= -80 ? t('as_p_auto') : dbf(v)) }, { k: 'floor', l: 'as_p_floor', min: -80, max: 0, step: 1, d: -30, f: dbf }, { k: 'rel', l: 'as_p_release', min: 20, max: 1000, step: 10, d: 120, f: ms }],
    trimsil: [{ k: 'th', l: 'as_p_threshold', min: -70, max: -20, step: 1, d: -45, f: dbf }],
    pauses: [{ k: 'th', l: 'as_p_threshold', min: -60, max: -20, step: 1, d: -42, f: dbf }, { k: 'min', l: 'as_p_minpause', min: 0.3, max: 3, step: 0.1, d: 0.9, f: sec }, { k: 'keep', l: 'as_p_keep', min: 0.1, max: 1, step: 0.05, d: 0.35, f: sec }],
    echo: [{ k: 'delay', l: 'as_p_delay', min: 0.05, max: 1.5, step: 0.01, d: 0.32, f: sec }, { k: 'fb', l: 'as_p_feedback', min: 0, max: 0.9, step: 0.05, d: 0.35, f: pct }, { k: 'mix', l: 'as_p_mix', min: 0, max: 1, step: 0.05, d: 0.35, f: pct }],
    room: [{ k: 'size', l: 'as_p_size', min: 0.1, max: 1, step: 0.05, d: 0.35, f: pct }, { k: 'damp', l: 'as_p_damp', min: 0, max: 1, step: 0.05, d: 0.4, f: pct }, { k: 'mix', l: 'as_p_mix', min: 0, max: 1, step: 0.05, d: 0.18, f: pct }],
    hall: [{ k: 'size', l: 'as_p_size', min: 0.1, max: 1, step: 0.05, d: 0.85, f: pct }, { k: 'damp', l: 'as_p_damp', min: 0, max: 1, step: 0.05, d: 0.4, f: pct }, { k: 'mix', l: 'as_p_mix', min: 0, max: 1, step: 0.05, d: 0.3, f: pct }],
    phone: [{ k: 'low', l: 'as_p_lowcut', min: 100, max: 1000, step: 10, d: 400, f: hz }, { k: 'high', l: 'as_p_highcut', min: 1500, max: 6000, step: 50, d: 3200, f: hz }],
    bass: [{ k: 'db', l: 'as_p_boost', min: 0, max: 15, step: 0.5, d: 5, f: dbf }, { k: 'f', l: 'as_p_freq', min: 40, max: 300, step: 5, d: 120, f: hz }],
    reverse: [], mono: [], stereo: [], gain: [],
  };
  const fxParams = (id) => { const sv = fxSaved()[id] || {}; return Object.fromEntries((FX_PARAMS[id] || []).map((q) => [q.k, Number.isFinite(sv[q.k]) ? sv[q.k] : q.d])); };
  const EFFECTS = () => [
    { id: 'fadein', label: t('as_fx_fadein'), icon: 'arrowUp', run: (b, a, z, p = fxParams('fadein')) => F.fade(b, 'in', a ?? 0, z ?? Math.min(F.length(b), Math.round(b.sr * p.dur))) },
    { id: 'fadeout', label: t('as_fx_fadeout'), icon: 'chevronDown', run: (b, a, z, p = fxParams('fadeout')) => F.fade(b, 'out', a ?? Math.max(0, F.length(b) - Math.round(b.sr * p.dur)), z) },
    { id: 'normalize', label: t('as_fx_normalize'), icon: 'maximize', run: (b, a, z, p = fxParams('normalize')) => F.normalize(b, p.db, a, z) },
    { id: 'gain', label: t('as_fx_gain'), icon: 'volume', ask: true },
    { id: 'denoise', label: t('as_fx_denoise'), icon: 'sparkles', run: (b, a, z, p = fxParams('denoise')) => F.denoise(b, { amount: p.amount, a, z }) },
    { id: 'voice', label: t('as_fx_voice'), icon: 'mic', run: (b, a, z, p = fxParams('voice')) => { let o = F.filter(b, 'highpass', p.low, { q: 0.707, a, z }); o = F.filter(o, 'peaking', 250, { q: 1, db: p.mud, a, z }); o = F.filter(o, 'peaking', 3200, { q: 0.9, db: p.pres, a, z }); return F.limit(F.compress(o, { threshold: -22, ratio: 2.5, a, z }), -0.5, a, z); } },
    { id: 'hp', label: t('as_fx_highpass'), icon: 'sliders', run: (b, a, z, p = fxParams('hp')) => F.highpass(b, p.f, a, z) },
    { id: 'comp', label: t('as_fx_compressor'), icon: 'contrast', run: (b, a, z, p = fxParams('comp')) => F.compress(b, { threshold: p.th, ratio: p.ratio, attack: p.at / 1000, release: p.rel / 1000, a, z }) },
    { id: 'gate', label: t('as_fx_gate'), icon: 'shield', run: (b, a, z, p = fxParams('gate')) => F.noiseGate(b, { threshold: p.th <= -80 ? 'auto' : p.th, floor: p.floor, release: p.rel / 1000, a, z }) },
    { id: 'trimsil', label: t('as_fx_trim_silence'), icon: 'scissors', whole: true, run: (b, a, z, p = fxParams('trimsil')) => F.trimSilence(b, p.th) },
    { id: 'pauses', label: t('as_fx_pauses'), icon: 'zap', whole: true, run: (b, a, z, p = fxParams('pauses')) => F.shortenPauses(b, { thresholdDb: p.th, minSec: p.min, keep: p.keep }) },
    { id: 'echo', label: t('as_fx_echo'), icon: 'repeat', run: (b, a, z, p = fxParams('echo')) => F.echo(b, { delay: p.delay, feedback: p.fb, mix: p.mix, a, z }) },
    { id: 'room', label: t('as_fx_room'), icon: 'home', run: (b, a, z, p = fxParams('room')) => F.reverb(b, { size: p.size, damp: p.damp, mix: p.mix, a, z }) },
    { id: 'hall', label: t('as_fx_hall'), icon: 'theater', run: (b, a, z, p = fxParams('hall')) => F.reverb(b, { size: p.size, damp: p.damp, mix: p.mix, a, z }) },
    { id: 'phone', label: t('as_fx_phone'), icon: 'phone', run: (b, a, z, p = fxParams('phone')) => F.filter(F.filter(b, 'highpass', p.low, { a, z }), 'lowpass', p.high, { a, z }) },
    { id: 'bass', label: t('as_fx_bass'), icon: 'disc', run: (b, a, z, p = fxParams('bass')) => F.limit(F.filter(b, 'lowshelf', p.f, { db: p.db, a, z }), -0.3, a, z) },
    { id: 'reverse', label: t('as_fx_reverse'), icon: 'rotateCcw', run: (b, a, z) => F.reverse(b, a, z) },
    { id: 'mono', label: t('as_mono'), icon: 'minus', whole: true, run: (b) => F.toMono(b) },
    { id: 'stereo', label: t('as_stereo'), icon: 'columns', whole: true, run: (b) => F.toStereo(b) },
  ];
  // Efeitos de duração variável zeram a estrutura de trechos (as posições deixariam de valer).
  const RESHAPE = new Set(['trimsil', 'pauses']);
  // Janela de ajustes de um efeito: controles, prévia (ouvir antes) e aplicar.
  function fxSettings(fx) {
    if (fx.ask) return askGain();
    const defs = FX_PARAMS[fx.id] || [];
    if (!defs.length) return runEffect(fx);
    const p = fxParams(fx.id);
    const save = () => { const all = fxSaved(); all[fx.id] = p; try { localStorage.setItem(FXP_KEY, JSON.stringify(all)); } catch { /* ok */ } };
    const sliders = h('div', { class: 'as-fxp' });
    const draw = () => sliders.replaceChildren(...defs.map((q) => slider({ label: t(q.l), min: q.min, max: q.max, step: q.step, value: p[q.k], reset: q.d, format: q.f, onInput: (v) => { p[q.k] = v; } })));
    draw();
    const preview = () => {
      if (!S.buf) return;
      const n = F.length(S.buf);
      const [a0, z0] = S.sel || [S.cursor >= n - 10 ? 0 : S.cursor, null];
      const a = a0, z = Math.min(n, z0 ?? a + S.buf.sr * 8, a + S.buf.sr * 12);
      const part = F.slice ? F.slice(S.buf, a, z) : null;
      let out;
      try { out = part ? fx.run(part, undefined, undefined, p) : fx.run(S.buf, a, z, p); } catch (err) { toast(err.message || String(err), 'error'); return; }
      if (part) playBuffer(out, { from: 0, to: null }); else playBuffer(out, { from: a, to: Math.min(F.length(out), z) });
    };
    const mm = modal({
      title: fx.label, kicker: t('as_fx_settings'), cls: 'small',
      body: h('div', { class: 'as-fxp-wrap' }, sliders, h('small', { class: 'muted' }, fx.whole ? t('as_fx_whole') : S.sel ? t('as_fx_on_sel') : t('as_fx_on_all'))),
      onClose: () => stopPlayback(),
      footer: [
        btn(t('as_p_reset'), 'refresh', () => { for (const q of defs) p[q.k] = q.d; draw(); }, 'ghost'),
        btn(t('as_p_preview'), 'headphones', preview, 'ghost'),
        btn(t('apply'), 'check', () => { save(); mm.close(); runEffect(fx, p); }, 'primary'),
      ],
    });
  }
  function runEffect(fx, params) {
    if (fx.ask) return askGain();
    // Sem seleção, mas com trechos marcados: aplica no trecho escolhido.
    if (!S.sel && S.segSel.length === 1 && !fx.whole) { const sg = AM.segments(S.splits, F.length(S.buf))[S.segSel[0]]; if (sg) S.sel = [sg[0], sg[1]]; }
    apply((b, a, z) => (fx.whole ? fx.run(b, undefined, undefined, params) : fx.run(b, a, z, params)), { keepSel: !fx.whole, after: () => { if (RESHAPE.has(fx.id)) { S.splits = []; S.markers = []; S.regions = []; S.segSel = []; } } });
  }
  function askGain() {
    let db = 3;
    const mm = modal({
      title: t('as_fx_gain'), cls: 'small',
      body: slider({ label: t('as_gain'), min: -24, max: 24, step: 0.5, value: db, format: (v) => `${v > 0 ? '+' : ''}${v} dB`, onInput: (v) => { db = v; } }),
      footer: [btn(t('cancel'), null, () => mm.close(), 'ghost'), btn(t('apply'), 'check', () => { mm.close(); apply((b, a, z) => F.limit(F.gain(b, db, a, z), -0.1, a, z)); }, 'primary')],
    });
  }

  // Intervalos alvo das operações: a seleção, ou os trechos marcados.
  function targetRanges() {
    if (S.sel) return [S.sel.slice()];
    if (S.segSel.length) { const segs = AM.segments(S.splits, F.length(S.buf)); return AM.mergeRanges(S.segSel.map((i) => segs[i]).filter(Boolean)); }
    return [];
  }
  function removeRanges(ranges, { magnet = S.magnet } = {}) {
    if (!ranges.length) return toast(t('as_need_sel'), 'info', 1600);
    const first = ranges[0][0];
    if (!magnet) { apply((b) => { let o = b; for (const [a, z] of ranges) o = F.silence(o, a, z); return o; }, { keepSel: false, after: () => { S.segSel = []; } }); return; }
    apply((b) => {
      let o = b;
      let st = { splits: S.splits, markers: S.markers, regions: S.regions };
      for (const [a, z] of [...ranges].sort((x, y) => y[0] - x[0])) { o = F.cut(o, a, z); st = AM.rippleState(st, a, z); }
      S._nextStructure = st;
      return o;
    }, { keepSel: false, after: () => { Object.assign(S, S._nextStructure); delete S._nextStructure; S.segSel = []; S.cursor = first; } });
  }
  function splitAt(pos) {
    if (!S.buf) return;
    const n = F.length(S.buf);
    let s = Math.round(pos);
    if (S.snapZero) s = AM.snapZero(S.buf.ch[0], s);
    if (s <= 0 || s >= n || S.splits.includes(s)) return;
    pushUndo();
    S.splits = [...S.splits, s].sort((x, y) => x - y);
    renderEdit();
  }
  function splitSelectionEdges() {
    if (!S.sel) return splitAt(play ? (playPos() || 0) * S.buf.sr : S.cursor);
    pushUndo();
    const n = F.length(S.buf);
    for (const v of S.sel) if (v > 0 && v < n && !S.splits.includes(v)) S.splits.push(v);
    S.splits.sort((x, y) => x - y);
    const segs = AM.segments(S.splits, n);
    S.segSel = [AM.segmentAt(segs, S.sel[0])];
    S.sel = null;
    renderEdit();
  }
  function moveSegment(from, to) {
    const n = F.length(S.buf);
    const segs = AM.segments(S.splits, n);
    if (from === to || from < 0 || from >= segs.length) return;
    const plan = AM.reorderPlan(segs, from, to);
    apply((b) => AM.concat(plan.order.map((i) => F.slice(b, segs[i][0], segs[i][1]))), {
      keepSel: false,
      after: () => { Object.assign(S, AM.reorderState(S, segs, plan)); S.segSel = [plan.order.indexOf(from)]; },
    });
  }
  function addMarker(pos, name = '') {
    pushUndo();
    S.markers = [...S.markers, { t: Math.round(pos), name }].sort((a, b) => a.t - b.t);
    renderEdit();
  }
  function addRegion() {
    const rg = S.sel || (S.segSel.length === 1 ? AM.segments(S.splits, F.length(S.buf))[S.segSel[0]] : null);
    if (!rg) return toast(t('as_need_sel'), 'info', 1600);
    askName(t('as_region_name'), `${t('as_region')} ${S.regions.length + 1}`, (name) => {
      pushUndo();
      S.regions = [...S.regions, { a: rg[0], z: rg[1], name, color: AM.REGION_COLORS[S.regions.length % AM.REGION_COLORS.length] }].sort((a, b) => a.a - b.a);
      renderEdit();
    });
  }
  function askName(title, value, done) {
    const inp = h('input', { class: 'text', value, maxlength: 60 });
    const ok = () => { const v = inp.value.trim(); d.close(); if (v) done(v); };
    inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); ok(); } });
    const d = modal({ title, cls: 'small', body: inp, footer: [btn(t('cancel'), null, () => d.close(), 'ghost'), btn(t('ok'), 'check', ok, 'primary')] });
    setTimeout(() => { inp.focus(); inp.select(); }, 30);
  }
  function removeMarker(i) { pushUndo(); S.markers = S.markers.filter((_, k) => k !== i); renderEdit(); }
  function removeRegion(i) { pushUndo(); S.regions = S.regions.filter((_, k) => k !== i); renderEdit(); }
  function clearMarks() {
    if (!S.markers.length && !S.regions.length) return;
    pushUndo(); S.markers = []; S.regions = []; renderEdit();
    toast(t('as_marks_cleared'), 'info', 5000, [{ label: t('undo'), onClick: undo }]);
  }
  function removeSplits() { if (!S.splits.length) return; pushUndo(); S.splits = []; S.segSel = []; renderEdit(); }

  const editOps = {
    cut: () => { const r = targetRanges(); if (!r.length) return; S.clip = AM.concat(r.map(([a, z]) => F.slice(S.buf, a, z))); removeRanges(r); },
    copy: () => { const r = targetRanges(); if (!r.length) return; S.clip = AM.concat(r.map(([a, z]) => F.slice(S.buf, a, z))); toast(t('copied'), 'ok', 1000); },
    paste: () => {
      if (!S.clip) return;
      const at = S.sel ? S.sel[0] : S.cursor; const clip = S.clip; const len = F.length(clip);
      apply((b) => {
        let o = b; let st = { splits: S.splits, markers: S.markers, regions: S.regions };
        if (S.sel) { o = F.cut(o, ...S.sel); st = AM.rippleState(st, ...S.sel); }
        o = F.insert(o, at, clip);
        S._nextStructure = { splits: [...AM.shiftPointsInsert(st.splits, at, len), at, at + len], markers: AM.shiftPointsInsert(st.markers, at, len, 't'), regions: AM.shiftRegionsInsert(st.regions, at, len) };
        return o;
      }, { keepSel: false, after: () => { Object.assign(S, S._nextStructure); delete S._nextStructure; S.sel = [at, at + len]; } });
    },
    del: () => removeRanges(targetRanges()),
    delGap: () => removeRanges(targetRanges(), { magnet: false }),
    crop: () => {
      const r = targetRanges(); if (!r.length) return;
      const [a, z] = [r[0][0], r[r.length - 1][1]];
      apply((b) => F.slice(b, a, z), { keepSel: false, after: () => {
        const st = AM.rippleState(AM.rippleState({ splits: S.splits, markers: S.markers, regions: S.regions }, z, F.length(S.undo[S.undo.length - 1].buf)), 0, a);
        Object.assign(S, st); S.splits = S.splits.filter((v) => v > 0); S.segSel = []; S.cursor = 0;
      } });
    },
    silence: () => { const r = targetRanges(); if (r.length) apply((b) => { let o = b; for (const [a, z] of r) o = F.silence(o, a, z); return o; }); },
    insertSilence: () => {
      const at = S.sel ? S.sel[0] : S.cursor; const len = S.buf.sr;
      apply((b) => F.insert(b, at, F.silenceClip(b.sr, 1, b.ch.length)), { keepSel: false, after: () => { S.splits = AM.shiftPointsInsert(S.splits, at, len); S.markers = AM.shiftPointsInsert(S.markers, at, len, 't'); S.regions = AM.shiftRegionsInsert(S.regions, at, len); } });
    },
    selectAll: () => { if (S.buf) { S.sel = [0, F.length(S.buf)]; S.segSel = []; renderEdit(); } },
  };
  const isMac = () => (app.info?.platform || navigator.platform || '').toLowerCase().startsWith('mac') || /darwin/i.test(app.info?.platform || '');
  const splitKey = () => (isMac() ? 'S · ⌘B' : 'S · Ctrl+B');

  function renderEdit() {
    stopEditLoop();
    if (!S.buf) {
      body.replaceChildren(h('div', { class: 'as-empty' },
        iconEl('waveform', 42),
        h('h3', {}, t('as_edit_empty')),
        h('p', { class: 'muted' }, t('as_edit_empty_hint')),
        h('div', { class: 'row gap-xs wrap center' },
          btn(t('as_open_file'), 'open', async () => { const [p] = await pickAudio({ multi: false }); if (p) loadFile(p); }, 'primary'),
          btn(t('as_open_whatsapp'), 'whatsapp', async () => { const [p] = await pickAudio({ whatsapp: true, multi: false }); if (p) loadFile(p); }),
          btn(t('as_tab_rec'), 'mic', () => setTab('rec'), 'ghost'))));
      return;
    }
    clampView();
    const pf = prefs();
    const b = S.buf;
    const N = F.length(b);
    const segs = AM.segments(S.splits, N);
    const nameIn = h('input', { class: 'text', value: S.name, placeholder: t('as_name'), oninput: (e) => { S.name = e.target.value; } });
    const info = h('div', { class: 'muted text-xs' }, `${F.fmtClock(F.duration(b))} · ${(b.sr / 1000).toFixed(1)} kHz · ${b.ch.length === 1 ? t('as_mono') : t('as_stereo')} · ${t('as_peak')} ${F.gainToDb(F.peak(b)).toFixed(1)} dBFS · ${t('as_segments_n', segs.length)}`);
    const wave = h('canvas', { class: 'as-wave', tabindex: 0 });
    const strip = h('div', { class: 'as-strip' });
    const over = h('canvas', { class: 'as-overview', height: 36 });
    const timeLbl = h('div', { class: 'as-time mono' });
    const playBtn = iconBtn('play', `${t('play')} (${t('as_space')})`, () => togglePlay(), 'lg');
    const tog = (key, icon, label) => { const el = btn(label, icon, () => { S[key] = !S[key]; el.classList.toggle('on', S[key]); if (key === 'loop' && play && S.sel) { stopPlayback(); togglePlay(); } }, `xs as-tog ${S[key] ? 'on' : ''}`); return el; };

    const fmts = h('select', { class: 'sel sm' });
    const qSel = h('select', { class: 'sel sm' });
    availableFormats().then((list) => {
      if (!list.find((f) => f.id === pf.format)) pf.format = list[0].id;
      fmts.replaceChildren(...list.map((f) => h('option', { value: f.id, selected: f.id === pf.format }, f.label)));
      fillQ();
    });
    const fillQ = () => {
      const f = FORMATS.find((x) => x.id === fmts.value) || FORMATS[4];
      qSel.hidden = !f.q;
      qSel.replaceChildren(...(f.q || []).map((q) => h('option', { value: q.v, selected: Number(pf.q) === q.v }, q.l)));
      if (f.q && !f.q.find((q) => q.v === Number(pf.q))) pf.q = f.q[0].v;
    };
    fmts.onchange = () => { pf.format = fmts.value; pf.q = null; fillQ(); savePrefs(); };
    qSel.onchange = () => { pf.q = Number(qSel.value); savePrefs(); };

    const doSave = async (ask) => {
      try {
        const sameFmt = S.path && FORMATS.find((f) => f.id === pf.format)?.ext === S.path.split('.').pop().toLowerCase();
        const d = await saveBuffer(output(), { fmt: pf.format, q: Number(pf.q) || undefined, name: S.name || 'audio', path: S.path, ask: ask || !sameFmt });
        if (d) { S.path = d; changed(d); toast(t('as_saved_to', baseName(d)), 'ok'); }
      } catch (e) { toast(e.message || String(e), 'error'); }
    };

    // Seleção precisa (início/fim/duração editáveis)
    const selIn = (which) => h('input', {
      class: 'text mono as-selin', placeholder: '0:00.000',
      value: S.sel ? AM.fmtPrecise(which === 'len' ? S.sel[1] - S.sel[0] : S.sel[which === 'a' ? 0 : 1], b.sr) : '',
      onchange: (e) => {
        const v = AM.parseClock(e.target.value, b.sr);
        if (v === null) { e.target.value = ''; return; }
        let [a, z] = S.sel || [S.cursor, S.cursor];
        if (which === 'a') a = v; else if (which === 'z') z = v; else z = a + v;
        a = Math.max(0, Math.min(N, a)); z = Math.max(0, Math.min(N, z));
        S.sel = z - a > 1 ? [Math.min(a, z), Math.max(a, z)] : null; S.segSel = [];
        renderEdit();
      },
    });
    const selRow = h('div', { class: 'as-selrow' },
      h('span', { class: 'small muted' }, t('as_sel_start')), selIn('a'),
      h('span', { class: 'small muted' }, t('as_sel_end')), selIn('z'),
      h('span', { class: 'small muted' }, t('as_sel_len')), selIn('len'),
      S.sel ? iconBtn('x', t('as_sel_clear'), () => { S.sel = null; renderEdit(); }, 'xs') : null,
      h('span', { class: 'grow' }),
      h('span', { class: 'small muted' }, S.sel || S.segSel.length ? '' : t('as_sel_hint2')));

    const fxGrid = h('div', { class: 'as-fx' }, EFFECTS().map((fx) => {
      const hasP = fx.ask || (FX_PARAMS[fx.id] || []).length;
      const el = h('div', { class: 'as-fx-item' },
        h('button', { class: 'as-fx-btn', type: 'button', onclick: () => runEffect(fx), title: fx.whole ? t('as_fx_whole') : t('as_fx_sel_hint') }, iconEl(fx.icon, 16), h('span', {}, fx.label)),
        hasP ? h('button', { class: 'as-fx-gear', type: 'button', title: t('as_fx_settings'), onclick: () => fxSettings(fx) }, iconEl('settings', 14)) : null);
      el.addEventListener('contextmenu', (e) => { e.preventDefault(); fxSettings(fx); });
      return el;
    }));

    const marks = (S.markers.length || S.regions.length) ? h('div', { class: 'as-marks' },
      h('div', { class: 'row gap-sm' }, iconEl('flag', 14), h('b', { class: 'grow small' }, t('as_marks_title')),
        btn(t('as_marks_clear'), 'trash', clearMarks, 'ghost xs')),
      h('div', { class: 'as-mark-list' },
        ...S.regions.map((r, i) => h('div', { class: 'as-mark-chip region', style: { '--rc': r.color } },
          h('button', { type: 'button', class: 'as-mark-go', title: t('as_region_select'), onclick: () => { S.sel = [r.a, r.z]; S.segSel = []; focusOn(r.a, r.z); renderEdit(); } },
            h('i', { class: 'dot' }), h('b', {}, r.name), h('small', { class: 'mono' }, `${AM.fmtPrecise(r.a, b.sr)}–${AM.fmtPrecise(r.z, b.sr)}`)),
          iconBtn('pen', t('as_rename'), () => askName(t('as_region_name'), r.name, (nm) => { pushUndo(); S.regions = S.regions.map((x, k) => (k === i ? { ...x, name: nm } : x)); renderEdit(); }), 'xs'),
          iconBtn('x', t('delete'), () => removeRegion(i), 'xs'))),
        ...S.markers.map((mk, i) => h('div', { class: 'as-mark-chip' },
          h('button', { type: 'button', class: 'as-mark-go', title: t('as_marker_go'), onclick: () => { S.cursor = mk.t; S.sel = null; focusOn(mk.t, mk.t); renderEdit(); } },
            iconEl('flag', 12), h('b', {}, mk.name || `${t('as_marker')} ${i + 1}`), h('small', { class: 'mono' }, AM.fmtPrecise(mk.t, b.sr))),
          iconBtn('pen', t('as_rename'), () => askName(t('as_marker_name'), mk.name || `${t('as_marker')} ${i + 1}`, (nm) => { pushUndo(); S.markers = S.markers.map((x, k) => (k === i ? { ...x, name: nm } : x)); renderEdit(); }), 'xs'),
          iconBtn('x', t('delete'), () => removeMarker(i), 'xs'))))) : null;

    body.replaceChildren(h('div', { class: 'as-edit' },
      h('div', { class: 'as-edit-top' },
        h('div', { class: 'grow min0' }, nameIn, info),
        labelIcons(iconBtn('open', t('as_open_file'), async () => { const [p] = await pickAudio({ multi: false }); if (p) loadFile(p); })),
        labelIcons(iconBtn('whatsapp', t('as_open_whatsapp'), async () => { const [p] = await pickAudio({ whatsapp: true, multi: false }); if (p) loadFile(p); })),
        btn(t('undo'), 'undo', undo, `sm ${S.undo.length ? '' : 'dim'}`, `${t('undo')} (${isMac() ? '⌘Z' : 'Ctrl+Z'})`),
        btn(t('redo'), 'redo', redo, `sm ${S.redo.length ? '' : 'dim'}`, `${t('redo')} (${isMac() ? '⇧⌘Z' : 'Ctrl+Y'})`)),
      h('div', { class: 'as-edit-ops' },
        btn(t('as_split'), 'scissors', () => splitSelectionEdges(), 'sm', `${t('as_split_hint')} (${splitKey()})`),
        btn(t('delete'), 'trash', editOps.del, 'sm', `${t('as_delete_hint')} (Del)`),
        btn(t('as_cut'), 'scissors', editOps.cut, 'sm ghost', isMac() ? '⌘X' : 'Ctrl+X'),
        btn(t('copy'), 'copy', editOps.copy, 'sm ghost', isMac() ? '⌘C' : 'Ctrl+C'),
        btn(t('paste'), 'paste', editOps.paste, 'sm ghost', isMac() ? '⌘V' : 'Ctrl+V'),
        btn(t('as_crop'), 'crop', editOps.crop, 'sm ghost'),
        btn(t('as_silence'), 'volume', editOps.silence, 'sm ghost'),
        btn(t('as_insert_silence'), 'plus', editOps.insertSilence, 'sm ghost'),
        btn(t('as_region_add'), 'tag', addRegion, 'sm ghost', `${t('as_region_hint')} (R)`),
        btn(t('as_marker'), 'flag', () => addMarker(play ? (playPos() || 0) * b.sr : S.sel ? S.sel[0] : S.cursor), 'sm ghost', `${t('as_marker_hint')} (M)`),
        S.splits.length ? btn(t('as_join_all'), 'link', removeSplits, 'sm ghost', t('as_join_all_hint')) : null),
      h('div', { class: 'as-wave-wrap' }, wave, strip, over),
      h('div', { class: 'as-edit-bar' },
        iconBtn('skipBack', `${t('as_to_start')} (Home)`, () => { S.cursor = 0; stopPlayback(); setPlayIcon(false); focusOn(0, 0); draw(); }),
        iconBtn('chevronLeft', t('as_back5'), () => nudge(-5)),
        playBtn,
        iconBtn('stop', t('as_stop'), () => { const was = play; stopPlayback(); setPlayIcon(false); if (was) S.cursor = S.sel ? S.sel[0] : S.cursor; draw(); }),
        iconBtn('chevronRight', t('as_fwd5'), () => nudge(5)),
        iconBtn('skipForward', `${t('as_to_end')} (End)`, () => { stopPlayback(); setPlayIcon(false); S.cursor = N; focusOn(N, N); draw(); }),
        tog('loop', 'repeat', t('as_loop')),
        tog('autoPreview', 'headphones', t('as_live_preview')),
        tog('magnet', 'magnet', t('as_magnet')),
        tog('snapZero', 'activity', t('as_snap_zero')),
        timeLbl,
        h('span', { class: 'grow' }),
        h('span', { class: 'small muted as-fades-lbl' }, `${t('as_fade_in')} ${(S.fadeIn / b.sr).toFixed(2)}s · ${t('as_fade_out')} ${(S.fadeOut / b.sr).toFixed(2)}s`),
        iconBtn('zoomOut', t('zoom_out'), () => zoom(2)),
        iconBtn('fit', t('as_zoom_fit'), () => { S.view = [0, N]; draw(); }),
        iconBtn('zoomIn', t('zoom_in'), () => zoom(0.5))),
      selRow,
      marks,
      fxGrid,
      h('div', { class: 'as-export' },
        h('b', {}, t('as_export')), fmts, qSel,
        btn(t('save'), 'save', () => doSave(false), 'primary sm'),
        btn(t('save_as'), 'download', () => doSave(true), 'sm'),
        btn(t('as_tab_transcribe'), 'type', () => setTab('transcribe'), 'sm ghost'),
        S.markers.length || S.splits.length ? btn(t('as_split_files'), 'columns', () => splitToFiles(), 'sm ghost', t('as_split_files_hint')) : null,
        P().ext ? btn(S.sel ? t('as_ext_sel') : t('as_ext'), 'plug', () => externalEdit(), 'sm ghost', t('as_ext_hint')) : null,
        S.path ? btn(t('wa_share'), 'whatsapp', () => import('./whatsapp.js').then((W) => W.shareFiles([S.path])), 'sm ghost') : null)));

    // --- desenho (cores fixas de alto contraste, independentes do tema) ---
    const css = getComputedStyle(document.body);
    const col = (v, d) => (css.getPropertyValue(v) || '').trim() || d;
    const accent = col('--accent', '#7aa2f7');
    const SEL_BG = 'rgba(12,18,40,.88)', SEL_WAVE = '#ffd60a', SEL_EDGE = '#ffd60a';
    const TOP = 18; // faixa superior para nomes de regiões/marcadores
    const W = () => wave.clientWidth || 800;
    const xToS = (x) => Math.round(S.view[0] + (x / W()) * (S.view[1] - S.view[0]));
    const sToX = (s) => ((s - S.view[0]) / (S.view[1] - S.view[0])) * W();
    function focusOn(a, z) {
      const span = S.view[1] - S.view[0];
      if (a >= S.view[0] && z <= S.view[1]) return;
      const c = (a + z) / 2;
      const na = Math.max(0, Math.min(N - span, Math.round(c - span / 2)));
      S.view = [na, na + span];
    }
    function draw() {
      const dpr = window.devicePixelRatio || 1;
      const w = W(), hh = wave.clientHeight || 220;
      if (wave.width !== Math.round(w * dpr) || wave.height !== Math.round(hh * dpr)) { wave.width = Math.round(w * dpr); wave.height = Math.round(hh * dpr); }
      const g = wave.getContext('2d');
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.clearRect(0, 0, w, hh);
      // regiões (faixas coloridas no topo e véu suave)
      for (const r of S.regions) {
        const x0 = sToX(r.a), x1 = sToX(r.z);
        if (x1 < 0 || x0 > w) continue;
        g.globalAlpha = 0.13; g.fillStyle = r.color; g.fillRect(x0, TOP, x1 - x0, hh - TOP);
        g.globalAlpha = 1; g.fillRect(x0, 0, Math.max(2, x1 - x0), TOP - 2);
        g.fillStyle = '#111'; g.font = '600 11px system-ui';
        g.save(); g.beginPath(); g.rect(x0, 0, Math.max(0, x1 - x0), TOP); g.clip(); g.fillText(r.name, Math.max(x0, 0) + 4, 12); g.restore();
      }
      // trechos marcados
      for (const i of S.segSel) { const sg = segs[i]; if (!sg) continue; const x0 = sToX(sg[0]), x1 = sToX(sg[1]); g.fillStyle = 'rgba(76,201,240,.22)'; g.fillRect(x0, TOP, x1 - x0, hh - TOP); }
      // seleção: fundo escuro + onda amarela (contraste máximo em qualquer tema)
      let sx0 = -1, sx1 = -1;
      if (S.sel) { sx0 = sToX(S.sel[0]); sx1 = sToX(S.sel[1]); g.fillStyle = SEL_BG; g.fillRect(sx0, TOP, Math.max(1, sx1 - sx0), hh - TOP); }
      const nch = b.ch.length, laneH = (hh - TOP) / nch;
      const outBuf = (S.fadeIn || S.fadeOut) ? output() : b;
      for (let c = 0; c < nch; c++) {
        const pk = F.peaks({ sr: b.sr, ch: [outBuf.ch[c]] }, S.view[0], S.view[1], Math.round(w));
        const mid = TOP + laneH * c + laneH / 2;
        for (let x = 0; x < w; x++) {
          const y0 = mid - pk[x * 2 + 1] * laneH * 0.47, y1 = mid - pk[x * 2] * laneH * 0.47;
          g.fillStyle = x >= sx0 && x <= sx1 ? SEL_WAVE : accent;
          g.fillRect(x, y0, 1, Math.max(1, y1 - y0));
        }
        g.fillStyle = 'rgba(127,127,127,.25)'; g.fillRect(0, mid, w, 1);
      }
      if (S.sel) {
        g.fillStyle = SEL_EDGE; g.fillRect(sx0 - 1, TOP, 2, hh - TOP); g.fillRect(sx1 - 1, TOP, 2, hh - TOP);
        g.fillRect(sx0 - 5, hh - 12, 10, 12); g.fillRect(sx1 - 5, hh - 12, 10, 12);
      }
      // divisões (cortes) tracejadas
      g.strokeStyle = col('--fg-bright', '#fff'); g.lineWidth = 1.5; g.setLineDash([5, 4]);
      for (const s of S.splits) { const x = sToX(s); if (x < 0 || x > w) continue; g.beginPath(); g.moveTo(x, TOP); g.lineTo(x, hh); g.stroke(); }
      g.setLineDash([]);
      // fades (curvas e alças arrastáveis)
      const fiX = sToX(S.fadeIn), foX = sToX(N - S.fadeOut);
      g.fillStyle = 'rgba(0,0,0,.28)';
      g.beginPath(); g.moveTo(sToX(0), TOP); for (let k = 0; k <= 24; k++) { const x = sToX(0) + (fiX - sToX(0)) * (k / 24); g.lineTo(x, TOP + (hh - TOP) * (1 - AM.fadeCurve(k / 24))); } g.lineTo(sToX(0), hh); g.closePath(); if (S.fadeIn) g.fill();
      g.beginPath(); g.moveTo(sToX(N), TOP); for (let k = 0; k <= 24; k++) { const x = sToX(N) - (sToX(N) - foX) * (k / 24); g.lineTo(x, TOP + (hh - TOP) * (1 - AM.fadeCurve(k / 24))); } g.lineTo(sToX(N), hh); g.closePath(); if (S.fadeOut) g.fill();
      const handle = (x, on) => { g.fillStyle = on ? '#ffd60a' : '#fff'; g.strokeStyle = '#111'; g.lineWidth = 1.5; g.beginPath(); g.rect(x - 6, TOP - 1, 12, 12); g.fill(); g.stroke(); };
      if (sToX(0) >= -6) handle(Math.max(6, fiX), S.fadeIn > 0);
      if (sToX(N) <= w + 6) handle(Math.min(w - 6, foX), S.fadeOut > 0);
      // grade de tempo
      const secs = (S.view[1] - S.view[0]) / b.sr;
      const step = [0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600].find((s) => secs / s <= w / 90) || 1200;
      g.fillStyle = col('--fg-dim', '#888'); g.font = '10px system-ui';
      for (let s = Math.ceil(S.view[0] / b.sr / step) * step; s * b.sr < S.view[1]; s += step) {
        const x = sToX(s * b.sr);
        g.fillRect(x, hh - 5, 1, 5);
        g.fillText(step < 0.1 ? `${s.toFixed(step < 0.05 ? 3 : 2)}s` : F.fmtClock(s, step < 1), x + 3, hh - 7);
      }
      // marcadores nomeados
      S.markers.forEach((mk, i) => {
        const x = sToX(mk.t); if (x < -2 || x > w + 2) return;
        g.fillStyle = '#ff9f1c'; g.fillRect(x - 1, TOP, 2, hh - TOP);
        g.beginPath(); g.moveTo(x, TOP); g.lineTo(x + 8, TOP + 5); g.lineTo(x, TOP + 10); g.closePath(); g.fill();
        g.font = '600 10px system-ui'; g.fillStyle = '#ff9f1c'; g.fillText(mk.name || String(i + 1), x + 10, TOP + 9);
      });
      const pos = playPos();
      const cur = pos !== null ? pos * b.sr : S.cursor;
      const cx = sToX(cur);
      g.fillStyle = '#ff3b30'; g.fillRect(cx - 1, 0, 2, hh);
      g.beginPath(); g.moveTo(cx - 7, 0); g.lineTo(cx + 7, 0); g.lineTo(cx + 7, 6); g.lineTo(cx, 13); g.lineTo(cx - 7, 6); g.closePath(); g.fill();
      timeLbl.textContent = `${AM.fmtPrecise(cur, b.sr)} / ${AM.fmtPrecise(N, b.sr)}`;
      // visão geral
      const ow = over.clientWidth || w;
      if (over.width !== ow) over.width = ow;
      const og = over.getContext('2d');
      og.clearRect(0, 0, ow, over.height);
      if (!over._pk || over._pkLen !== N || over._pkW !== ow) { over._pk = F.peaks(b, 0, N, ow); over._pkLen = N; over._pkW = ow; }
      og.fillStyle = 'rgba(127,127,127,.6)';
      for (let x = 0; x < ow; x++) { const y0 = 18 - over._pk[x * 2 + 1] * 17, y1 = 18 - over._pk[x * 2] * 17; og.fillRect(x, y0, 1, Math.max(1, y1 - y0)); }
      if (S.sel) { og.fillStyle = 'rgba(255,214,10,.45)'; og.fillRect((S.sel[0] / N) * ow, 0, Math.max(2, ((S.sel[1] - S.sel[0]) / N) * ow), over.height); }
      og.strokeStyle = accent; og.lineWidth = 2;
      og.strokeRect((S.view[0] / N) * ow + 1, 1, Math.max(4, ((S.view[1] - S.view[0]) / N) * ow - 2), over.height - 2);
      drawStrip();
    }
    // Faixa de trechos (blocos clicáveis e arrastáveis para reordenar com ímã)
    function drawStrip() {
      const w = W();
      strip.replaceChildren(...segs.map((sg, i) => {
        const x0 = sToX(sg[0]), x1 = sToX(sg[1]);
        if (x1 < 0 || x0 > w) return null;
        const el = h('div', {
          class: `as-seg ${S.segSel.includes(i) ? 'on' : ''}`,
          style: { left: `${Math.max(0, x0)}px`, width: `${Math.max(3, Math.min(w, x1) - Math.max(0, x0))}px` },
          title: `${t('as_segment')} ${i + 1} · ${AM.fmtPrecise(sg[1] - sg[0], b.sr)}`,
        }, h('span', {}, `${i + 1}`), h('small', { class: 'mono' }, AM.fmtPrecise(sg[1] - sg[0], b.sr)));
        el.addEventListener('pointerdown', (e) => segPointer(e, i, el));
        el.addEventListener('contextmenu', (e) => { e.preventDefault(); e.stopPropagation(); if (!S.segSel.includes(i)) { S.segSel = [i]; S.sel = null; draw(); } segMenu(e.clientX, e.clientY); });
        return el;
      }).filter(Boolean));
    }
    function segMenu(x, y) {
      contextMenu(x, y, [
        { label: t('as_play_segment'), icon: 'play', action: () => { const sg = segs[S.segSel[0]]; if (sg) playRange(sg[0], sg[1]); } },
        { label: t('delete'), icon: 'trash', action: editOps.del },
        { label: t('as_delete_gap'), icon: 'minus', action: editOps.delGap },
        { label: t('as_region_add'), icon: 'tag', action: addRegion },
        { label: t('as_select_range'), icon: 'maximize', action: () => { const r = targetRanges(); if (r.length) { S.sel = [r[0][0], r[r.length - 1][1]]; S.segSel = []; renderEdit(); } } },
        '-',
        { label: t('as_join_all'), icon: 'link', action: removeSplits },
      ]);
    }
    function segPointer(e, i, el) {
      if (e.button === 2) return;
      e.preventDefault();
      const x0 = e.clientX;
      let moving = false, ghost = null, target = i;
      const mv = (ev) => {
        if (!moving && Math.abs(ev.clientX - x0) > 6) { moving = true; ghost = h('div', { class: 'as-seg-ghost' }); strip.append(ghost); el.classList.add('drag'); }
        if (!moving) return;
        const r = strip.getBoundingClientRect();
        const s = xToS(ev.clientX - r.left);
        // ponto de encaixe mais próximo (ímã nas bordas dos trechos)
        let best = 0, bd = Infinity;
        segs.forEach((sg, k) => { for (const [edge, idx] of [[sg[0], k], [sg[1], k + 1]]) { const d = Math.abs(edge - s); if (d < bd) { bd = d; best = idx; } } });
        target = best;
        ghost.style.left = `${sToX(best === segs.length ? N : segs[best][0]) - 2}px`;
      };
      const up = () => {
        window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', up);
        if (moving) {
          ghost?.remove(); el.classList.remove('drag');
          const to = target > i ? target - 1 : target;
          if (to !== i) moveSegment(i, to);
          return;
        }
        if (e.ctrlKey || e.metaKey || e.shiftKey) S.segSel = S.segSel.includes(i) ? S.segSel.filter((k) => k !== i) : [...S.segSel, i];
        else S.segSel = S.segSel.length === 1 && S.segSel[0] === i ? [] : [i];
        S.sel = null;
        if (S.segSel.length === 1 && S.autoPreview) { const sg = segs[S.segSel[0]]; playRange(sg[0], sg[1]); }
        renderSelInfo(); draw();
      };
      window.addEventListener('pointermove', mv); window.addEventListener('pointerup', up);
    }
    function zoom(f, centerS) {
      const c = centerS ?? (S.sel ? (S.sel[0] + S.sel[1]) / 2 : S.cursor);
      const span = Math.max(64, Math.min(N, (S.view[1] - S.view[0]) * f));
      let a = Math.round(c - span / 2);
      a = Math.max(0, Math.min(N - span, a));
      S.view = [a, a + span];
      draw();
    }
    const setPlayIcon = (on) => playBtn.replaceChildren(iconEl(on ? 'pause' : 'play', 17));
    function nudge(secs) {
      const cur = play ? (playPos() || 0) * b.sr : S.cursor;
      S.cursor = Math.max(0, Math.min(N, Math.round(cur + secs * b.sr)));
      if (play && !play.loop) { stopPlayback(); playRange(S.cursor, null); }
      if (S.cursor < S.view[0] || S.cursor > S.view[1]) focusOn(S.cursor, S.cursor);
      draw();
    }
    // Agulha arrastável: o som acompanha a velocidade do arraste (como fita), para frente e para trás.
    let tape = null;
    function tapeStart(s) {
      const ctx = audioCtx();
      if (ctx.state === 'suspended') ctx.resume();
      const fwd = toAudioBuffer(output());
      let rev = null;
      const revBuf = () => {
        if (rev) return rev;
        rev = ctx.createBuffer(fwd.numberOfChannels, fwd.length, fwd.sampleRate);
        for (let c = 0; c < fwd.numberOfChannels; c++) { const src = fwd.getChannelData(c), dst = rev.getChannelData(c); for (let i = 0, n = src.length; i < n; i++) dst[n - 1 - i] = src[i]; }
        return rev;
      };
      const dur = fwd.duration;
      const st = { src: null, dir: 1, pos: s / b.sr, rate: 0, tCtx: ctx.currentTime, last: s / b.sr, tLast: performance.now(), idle: 0 };
      const begin = (sec, dir) => {
        try { st.src?.stop(); } catch { /* ok */ }
        const node = ctx.createBufferSource();
        node.buffer = dir > 0 ? fwd : revBuf();
        node.playbackRate.value = 0.0001;
        node.connect(ctx.destination);
        node.start(0, Math.max(0, Math.min(dur - 0.01, dir > 0 ? sec : dur - sec)));
        st.src = node; st.dir = dir; st.pos = sec; st.rate = 0; st.tCtx = ctx.currentTime;
      };
      begin(st.pos, 1);
      st.update = (sNow) => {
        const now = performance.now();
        const sec = sNow / b.sr;
        const dt = Math.max(1, now - st.tLast) / 1000;
        const v = (sec - st.last) / dt;
        // posição estimada da fonte (integra a velocidade aplicada)
        st.pos += st.dir * st.rate * (ctx.currentTime - st.tCtx); st.tCtx = ctx.currentTime;
        const dir = v < 0 ? -1 : 1;
        if (Math.abs(v) > 0.05 && (dir !== st.dir || Math.abs(st.pos - sec) > 0.2)) begin(sec, dir);
        st.rate = Math.min(4, Math.abs(v));
        try { st.src.playbackRate.setTargetAtTime(Math.max(0.0001, st.rate), ctx.currentTime, 0.02); } catch { /* ok */ }
        st.last = sec; st.tLast = now;
        clearTimeout(st.idle);
        st.idle = setTimeout(() => { st.rate = 0; try { st.src.playbackRate.setTargetAtTime(0.0001, ctx.currentTime, 0.03); } catch { /* ok */ } }, 90);
      };
      st.stop = () => { clearTimeout(st.idle); try { st.src?.stop(); } catch { /* ok */ } };
      return st;
    }
    function playRange(from, to, loop = S.loop) {
      playBuffer(output(), { from, to, loop: loop && to !== null, onEnd: () => setPlayIcon(false) });
      setPlayIcon(true);
    }
    function togglePlay() {
      if (play) { S.cursor = Math.round((playPos() || 0) * b.sr); stopPlayback(); setPlayIcon(false); draw(); return; }
      const sg = !S.sel && S.segSel.length === 1 ? segs[S.segSel[0]] : null;
      const from = S.sel ? S.sel[0] : sg ? sg[0] : S.cursor >= N - 10 ? 0 : S.cursor;
      const to = S.sel ? S.sel[1] : sg ? sg[1] : null;
      playRange(from, to);
    }
    // Atualiza o laço ao vivo enquanto as bordas são ajustadas.
    function liveLoopUpdate() {
      if (!play || !play.loop || !S.sel) return;
      try { play.src.loopStart = S.sel[0] / b.sr; play.src.loopEnd = S.sel[1] / b.sr; play.from = S.sel[0] / b.sr; play.end = S.sel[1] / b.sr; } catch { /* ok */ }
    }
    // "Scrub": toca um pedacinho ao arrastar as bordas para achar o ponto exato do corte.
    let lastScrub = 0;
    function scrub(s) {
      const now = performance.now();
      if (now - lastScrub < 90 || (play && play.loop)) return;
      lastScrub = now;
      playBuffer(output(), { from: Math.max(0, s - b.sr * 0.03), to: Math.min(N, s + b.sr * 0.09), onEnd: () => setPlayIcon(false) });
    }
    const snapTargets = () => [0, N, S.cursor, ...S.splits, ...S.markers.map((m) => m.t), ...S.regions.flatMap((r) => [r.a, r.z])];
    const magnetize = (s) => {
      const tol = ((S.view[1] - S.view[0]) / W()) * 7;
      let v = S.magnet ? AM.snapTo(s, snapTargets(), tol) : s;
      if (S.snapZero && v === s) v = AM.snapZero(b.ch[0], v);
      return Math.max(0, Math.min(N, v));
    };
    // seleção, bordas, fades e marcadores com o mouse / dedo
    let drag = null;
    wave.addEventListener('pointerdown', (e) => {
      if (e.button === 2) return;
      wave.focus({ preventScroll: true });
      try { wave.setPointerCapture(e.pointerId); } catch { /* ponteiro sintético */ }
      const r = wave.getBoundingClientRect();
      const x = e.clientX - r.left, y = e.clientY - r.top;
      const near = (sx) => Math.abs(sx - x) <= 8;
      const headS = play ? (playPos() || 0) * b.sr : S.cursor;
      if (near(sToX(headS)) && !(y <= TOP + 12 && (near(sToX(S.fadeIn)) || near(sToX(N - S.fadeOut))))) {
        if (play) { stopPlayback(); setPlayIcon(false); }
        S.cursor = Math.round(headS);
        tape = tapeStart(S.cursor);
        drag = { kind: 'head' };
        wave.style.cursor = 'grabbing';
        return;
      }
      if (y <= TOP + 12 && near(Math.max(6, sToX(S.fadeIn)))) { pushUndo(); drag = { kind: 'fadein' }; return; }
      if (y <= TOP + 12 && near(Math.min(W() - 6, sToX(N - S.fadeOut)))) { pushUndo(); drag = { kind: 'fadeout' }; return; }
      if (S.sel && near(sToX(S.sel[0]))) { drag = { kind: 'edge', which: 0 }; return; }
      if (S.sel && near(sToX(S.sel[1]))) { drag = { kind: 'edge', which: 1 }; return; }
      const mi = S.markers.findIndex((mk) => near(sToX(mk.t)) && y <= TOP + 14);
      if (mi >= 0) { pushUndo(); drag = { kind: 'marker', i: mi, moved: false }; return; }
      if (y < TOP) {
        const ri = S.regions.findIndex((rg) => x >= sToX(rg.a) && x <= sToX(rg.z));
        if (ri >= 0) { const rg = S.regions[ri]; S.sel = [rg.a, rg.z]; S.segSel = []; renderSelInfo(); draw(); return; }
      }
      drag = { kind: 'sel', x, s: magnetize(xToS(x)), moved: false };
    });
    wave.addEventListener('pointermove', (e) => {
      const r = wave.getBoundingClientRect();
      const x = Math.max(0, Math.min(r.width, e.clientX - r.left));
      if (!drag) {
        const y = e.clientY - r.top;
        const near = (sx) => Math.abs(sx - x) <= 8;
        if (near(sToX(play ? (playPos() || 0) * b.sr : S.cursor))) { wave.style.cursor = 'grab'; return; }
        wave.style.cursor = (y <= TOP + 12 && (near(sToX(S.fadeIn)) || near(sToX(N - S.fadeOut)))) || (S.sel && (near(sToX(S.sel[0])) || near(sToX(S.sel[1])))) ? 'ew-resize' : 'text';
        return;
      }
      const s = xToS(x);
      if (drag.kind === 'head') {
        S.cursor = Math.max(0, Math.min(N, s));
        tape?.update(S.cursor);
        // rola a visão quando a agulha chega na borda
        const span = S.view[1] - S.view[0];
        if (x > r.width - 12 && S.view[1] < N) { const a = Math.min(N - span, S.view[0] + span * 0.02); S.view = [a, a + span]; } else if (x < 12 && S.view[0] > 0) { const a = Math.max(0, S.view[0] - span * 0.02); S.view = [a, a + span]; }
        draw();
        return;
      }
      if (drag.kind === 'fadein') { S.fadeIn = Math.max(0, Math.min(N / 2, s)); draw(); updFadeLbl(); return; }
      if (drag.kind === 'fadeout') { S.fadeOut = Math.max(0, Math.min(N / 2, N - s)); draw(); updFadeLbl(); return; }
      if (drag.kind === 'marker') { drag.moved = true; S.markers[drag.i] = { ...S.markers[drag.i], t: magnetize(s) }; draw(); return; }
      if (drag.kind === 'edge') {
        const v = magnetize(s);
        const other = S.sel[1 - drag.which];
        S.sel = drag.which === 0 ? [Math.min(v, other - 1), other] : [S.sel[0], Math.max(v, S.sel[0] + 1)];
        liveLoopUpdate(); scrub(v); renderSelInfo(); draw();
        return;
      }
      if (Math.abs(x - drag.x) > 4) drag.moved = true;
      if (drag.moved) { const v = magnetize(s); S.sel = [Math.min(drag.s, v), Math.max(drag.s, v)]; S.segSel = []; liveLoopUpdate(); renderSelInfo(); draw(); }
    });
    wave.addEventListener('pointerup', () => {
      if (!drag) return;
      const d = drag; drag = null;
      if (d.kind === 'head') { tape?.stop(); tape = null; wave.style.cursor = 'grab'; renderSelInfo(); draw(); return; }
      if (d.kind === 'marker') { if (!d.moved) S.undo.pop(); S.markers.sort((p, q) => p.t - q.t); renderEdit(); return; }
      if (d.kind === 'fadein' || d.kind === 'fadeout') { renderEdit(); return; }
      if (d.kind === 'sel' && !d.moved) {
        S.sel = null; S.cursor = d.s;
        const segI = AM.segmentAt(segs, d.s);
        if (S.segSel.length && !S.segSel.includes(segI)) S.segSel = [];
        if (play) { stopPlayback(); togglePlay(); }
      } else if (S.sel && S.autoPreview && !(play && play.loop)) playRange(S.sel[0], S.sel[1]);
      renderSelInfo(); draw();
    });
    wave.addEventListener('dblclick', (e) => {
      const r = wave.getBoundingClientRect();
      const s = xToS(e.clientX - r.left);
      const sg = segs[AM.segmentAt(segs, s)];
      if (segs.length > 1 && sg) { S.sel = [sg[0], sg[1]]; S.segSel = []; renderSelInfo(); draw(); } else editOps.selectAll();
    });
    wave.addEventListener('wheel', (e) => {
      e.preventDefault();
      const r = wave.getBoundingClientRect();
      if (e.ctrlKey || e.metaKey) zoom(e.deltaY > 0 ? 1.25 : 0.8, xToS(e.clientX - r.left));
      else {
        const span = S.view[1] - S.view[0];
        const d = Math.round(((e.deltaX || e.deltaY) / r.width) * span);
        const a = Math.max(0, Math.min(N - span, S.view[0] + d));
        S.view = [a, a + span]; draw();
      }
    }, { passive: false });
    over.addEventListener('pointerdown', (e) => {
      const r = over.getBoundingClientRect();
      const go = (cx) => { const span = S.view[1] - S.view[0]; const c = ((cx - r.left) / r.width) * N; const a = Math.max(0, Math.min(N - span, Math.round(c - span / 2))); S.view = [a, a + span]; draw(); };
      go(e.clientX);
      const mv = (ev) => go(ev.clientX);
      const up = () => { window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', up); };
      window.addEventListener('pointermove', mv); window.addEventListener('pointerup', up);
    });
    wave.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      const r = wave.getBoundingClientRect();
      const s = xToS(e.clientX - r.left);
      const mi = S.markers.findIndex((mk) => Math.abs(sToX(mk.t) - (e.clientX - r.left)) <= 8);
      const ri = S.regions.findIndex((rg) => s >= rg.a && s <= rg.z);
      contextMenu(e.clientX, e.clientY, [
        { label: `${t('as_split')} (${splitKey()})`, icon: 'scissors', action: () => (S.sel ? splitSelectionEdges() : splitAt(s)) },
        { label: t('delete'), icon: 'trash', action: editOps.del },
        { label: t('as_delete_gap'), icon: 'minus', action: editOps.delGap },
        { label: t('as_cut'), icon: 'scissors', action: editOps.cut },
        { label: t('copy'), icon: 'copy', action: editOps.copy },
        { label: t('paste'), icon: 'paste', action: editOps.paste },
        { label: t('as_crop'), icon: 'crop', action: editOps.crop },
        { label: t('as_silence'), icon: 'volume', action: editOps.silence },
        { label: t('as_select_all'), icon: 'maximize', action: editOps.selectAll },
        '-',
        { label: t('as_region_add'), icon: 'tag', action: addRegion },
        { label: t('as_marker'), icon: 'flag', action: () => addMarker(S.sel ? S.sel[0] : s) },
        mi >= 0 ? { label: t('as_marker_delete'), icon: 'x', danger: true, action: () => removeMarker(mi) } : null,
        ri >= 0 ? { label: t('as_region_delete', S.regions[ri].name), icon: 'x', danger: true, action: () => removeRegion(ri) } : null,
        S.markers.length || S.regions.length ? { label: t('as_marks_clear'), icon: 'trash', danger: true, action: clearMarks } : null,
        '-',
        { label: t('as_effects'), icon: 'sparkles', sub: EFFECTS().map((fx) => ({ label: fx.label, icon: fx.icon, action: () => runEffect(fx) })) },
      ].filter(Boolean));
    });
    function updFadeLbl() {
      const el = body.querySelector('.as-fades-lbl');
      if (el) el.textContent = `${t('as_fade_in')} ${(S.fadeIn / b.sr).toFixed(2)}s · ${t('as_fade_out')} ${(S.fadeOut / b.sr).toFixed(2)}s`;
    }
    function renderSelInfo() {
      const ins = body.querySelectorAll('.as-selin');
      if (ins.length === 3) {
        ins[0].value = S.sel ? AM.fmtPrecise(S.sel[0], b.sr) : '';
        ins[1].value = S.sel ? AM.fmtPrecise(S.sel[1], b.sr) : '';
        ins[2].value = S.sel ? AM.fmtPrecise(S.sel[1] - S.sel[0], b.sr) : '';
      }
    }
    // Plugins externos (VST, AU, LV2…): o trecho vai para o programa de áudio do usuário
    // e volta sozinho quando ele salva o arquivo, substituindo o trecho (com Desfazer).
    async function externalEdit() {
      const KEY = 'gcp-ext-audio-app';
      let appPath = localStorage.getItem(KEY);
      if (appPath == null) {
        const choice = await new Promise((resolve) => {
          const md = modal({
            title: t('as_ext_title'),
            body: h('div', { class: 'col gap' }, h('p', {}, t('as_ext_intro')), h('p', { class: 'muted small' }, t('as_ext_how'))),
            footer: [
              btn(t('cancel'), '', () => { md.close(); resolve(null); }, 'ghost'),
              btn(t('as_ext_default'), 'external', () => { md.close(); resolve(''); }, 'ghost'),
              btn(t('as_ext_pick'), 'folder', async () => { const a = await P().ext.pickApp(); if (a) { md.close(); resolve(a); } }, 'primary'),
            ],
          });
        });
        if (choice == null) return;
        appPath = choice;
        localStorage.setItem(KEY, appPath);
      }
      stopPlayback();
      const range0 = S.sel ? [...S.sel] : null;
      const src = range0 ? F.slice(output(), range0[0], range0[1]) : output();
      const tmp = await P().ext.temp(`${S.name || 'audio'}${range0 ? '-trecho' : ''}`);
      await P().fs.write(tmp, F.encodeWav(src, 24));
      const st0 = await P().fs.stat(tmp).catch(() => null);
      const r = await P().ext.openWith(tmp, appPath || '');
      if (!r?.ok) { toast(t('as_ext_fail'), 'error', 6000, [{ label: t('as_ext_change'), onClick: () => { localStorage.removeItem(KEY); externalEdit(); } }]); return; }
      toast(t('as_ext_waiting'), 'info', 9000, [{ label: t('as_ext_change'), onClick: () => { localStorage.removeItem(KEY); toast(t('as_ext_changed'), 'info'); } }]);
      // Acompanha o arquivo: quando o programa salvar (e o tamanho parar de mudar), recarrega.
      let last = st0 ? `${st0.mtime}|${st0.size}` : '', stable = 0, stopped = false;
      const started = Date.now();
      const tick = async () => {
        if (stopped || !S.buf) return;
        if (Date.now() - started > 3 * 3600e3) return;
        const st = await P().fs.stat(tmp).catch(() => null);
        const sig = st ? `${st.mtime}|${st.size}` : '';
        if (st && sig !== (st0 ? `${st0.mtime}|${st0.size}` : '')) {
          if (sig === last) stable++; else { stable = 0; last = sig; }
          if (stable >= 1) {
            stopped = true;
            try {
              const back = await decodeFile(tmp);
              const clip = back.sr === S.buf.sr ? back : F.resample(back, S.buf.sr);
              apply((buf) => (range0 ? F.insert(F.cut(buf, range0[0], range0[1]), range0[0], clip) : F.matchChannels(clip, buf.ch.length)), {
                keepSel: false,
                after: () => { if (range0) S.sel = [range0[0], Math.min(range0[0] + F.length(clip), F.length(S.buf))]; },
              });
              toast(t('as_ext_back'), 'ok', 6000, [{ label: t('undo'), onClick: () => undo() }, { label: t('as_ext_again'), onClick: () => externalEdit() }]);
            } catch (err) { toast(err.message || String(err), 'error'); }
            return;
          }
        }
        setTimeout(tick, 1500);
      };
      setTimeout(tick, 1500);
      cleanups.push(() => { stopped = true; });
    }

    // Salva cada trecho (entre divisões e marcadores) como um arquivo separado.
    async function splitToFiles() {
      const cuts = [...new Set([0, ...S.splits, ...S.markers.map((mk) => mk.t), N])].sort((x, y) => x - y);
      const src = output();
      const parts = [];
      for (let i = 0; i < cuts.length - 1; i++) if (cuts[i + 1] - cuts[i] > b.sr * 0.2) parts.push(F.slice(src, cuts[i], cuts[i + 1]));
      if (!S.path && !app.info?.music) return toast(t('as_save_first'), 'warn');
      const dir = S.path ? dirOf(S.path) : `${app.info.music}${sep()}GCP Gravações`;
      let k = 0;
      for (const p of parts) { k++; const dest = `${dir}${sep()}${S.name || 'audio'} - ${String(k).padStart(2, '0')}.wav`; await P().fs.write(dest, F.encodeWav(p, 24)); changed(dest); }
      toast(t('as_split_done', parts.length), 'ok');
    }
    let loopRaf = 0;
    const loopDraw = () => { if (!wave.isConnected) return; if (play) draw(); loopRaf = requestAnimationFrame(loopDraw); };
    loopRaf = requestAnimationFrame(loopDraw);
    stopEditLoop = () => cancelAnimationFrame(loopRaf);
    requestAnimationFrame(draw);
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => draw()) : null;
    ro?.observe(wave);
    const prevStop = stopEditLoop;
    stopEditLoop = () => { prevStop(); ro?.disconnect(); };
    editKeys = (e) => {
      if (S.tab !== 'edit' || /INPUT|SELECT|TEXTAREA/.test(e.target.tagName) || document.querySelector('.modal-root .modal ~ .modal')) return;
      const mod = e.ctrlKey || e.metaKey, k = e.key.toLowerCase();
      const at = () => (play ? (playPos() || 0) * b.sr : S.cursor);
      if (k === ' ') { e.preventDefault(); togglePlay(); }
      else if (mod && k === 'z') { e.preventDefault(); if (e.shiftKey) redo(); else undo(); }
      else if (mod && k === 'y') { e.preventDefault(); redo(); }
      else if (mod && k === 'x') { e.preventDefault(); editOps.cut(); }
      else if (mod && k === 'c') { e.preventDefault(); editOps.copy(); }
      else if (mod && k === 'v') { e.preventDefault(); editOps.paste(); }
      else if (mod && k === 'a') { e.preventDefault(); editOps.selectAll(); }
      else if (mod && k === 's') { e.preventDefault(); doSave(e.shiftKey); }
      else if (mod && k === 'b') { e.preventDefault(); S.sel ? splitSelectionEdges() : splitAt(at()); }
      else if (!mod && k === 's') { e.preventDefault(); S.sel ? splitSelectionEdges() : splitAt(at()); }
      else if (k === 'delete' || k === 'backspace') { e.preventDefault(); if (e.shiftKey) editOps.delGap(); else editOps.del(); }
      else if (!mod && k === 'm') addMarker(S.sel && !play ? S.sel[0] : at());
      else if (!mod && k === 'r') addRegion();
      else if (!mod && k === 'l') { S.loop = !S.loop; renderEdit(); }
      else if (k === 'escape' && (S.sel || S.segSel.length)) { e.preventDefault(); e.stopPropagation(); S.sel = null; S.segSel = []; renderSelInfo(); draw(); }
      else if (k === '+' || k === '=') zoom(0.5);
      else if (k === '-') zoom(2);
      else if (k === 'home') { S.cursor = 0; draw(); }
      else if (k === 'end') { S.cursor = N; draw(); }
      else if (k === 'arrowleft' || k === 'arrowright') {
        e.preventDefault();
        const step = e.shiftKey ? b.sr : Math.max(1, Math.round((S.view[1] - S.view[0]) / 200));
        const dir = k === 'arrowleft' ? -1 : 1;
        if (S.sel && e.altKey) { S.sel = [S.sel[0], Math.max(S.sel[0] + 1, Math.min(N, S.sel[1] + dir * step))]; liveLoopUpdate(); renderSelInfo(); }
        else S.cursor = Math.max(0, Math.min(N, S.cursor + dir * step));
        focusOn(S.cursor, S.cursor); draw();
      }
    };
  }
  let stopEditLoop = () => {};
  let editKeys = null;
  const keyRouter = (e) => editKeys?.(e);
  document.addEventListener('keydown', keyRouter);
  cleanups.push(() => document.removeEventListener('keydown', keyRouter));
  cleanups.push(() => stopEditLoop());
  cleanups.push(() => { if (leaveRec) { leaveRec(); leaveRec = null; } });

  // ===== CONVERSOR =====
  function renderConvert() {
    const pf = prefs();
    const cv = (pf.conv ||= { format: 'mp3', q: 0, sr: 0, mono: false, normalize: false, denoise: false, highpass: false, keepTags: true, dest: '' });
    const list = h('div', { class: 'as-conv-list' });
    const fmts = h('select', { class: 'sel' });
    const qSel = h('select', { class: 'sel' });
    const fillQ = () => {
      const f = FORMATS.find((x) => x.id === cv.format) || FORMATS[0];
      qSel.hidden = !f.q;
      qSel.replaceChildren(...(f.q || []).map((q) => h('option', { value: q.v, selected: Number(cv.q) === q.v }, q.l)));
      if (f.q && !f.q.find((q) => q.v === Number(cv.q))) cv.q = f.q[0].v;
    };
    let native = false;
    availableFormats().then(async (l) => {
      native = await canConvert();
      if (!l.find((f) => f.id === cv.format)) cv.format = l[0].id;
      fmts.replaceChildren(...l.map((f) => h('option', { value: f.id, selected: f.id === cv.format }, f.label)));
      fillQ();
    });
    fmts.onchange = () => { cv.format = fmts.value; cv.q = null; fillQ(); savePrefs(); };
    qSel.onchange = () => { cv.q = Number(qSel.value); savePrefs(); };
    const srSel = h('select', { class: 'sel', onchange: (e) => { cv.sr = Number(e.target.value); savePrefs(); } },
      [[0, t('as_sr_keep')], [44100, '44.1 kHz'], [48000, '48 kHz'], [96000, '96 kHz'], [16000, `16 kHz (${t('as_voice')})`]].map(([v, l]) => h('option', { value: v, selected: Number(cv.sr) === v }, l)));
    const chk = (key, label) => h('label', { class: 'chk' }, h('input', { type: 'checkbox', checked: !!cv[key], onchange: (e) => { cv[key] = e.target.checked; savePrefs(); } }), h('span', {}, label));
    const destLbl = h('span', { class: 'muted text-sm ellipsis' }, cv.dest || t('as_dest_same'));
    const presets = h('div', { class: 'row gap-xs wrap' },
      btn(t('as_preset_wa_mp3'), 'whatsapp', () => setPreset({ format: 'mp3', q: 192, normalize: true, denoise: false, mono: false }), 'sm ghost'),
      btn(t('as_preset_voice'), 'mic', () => setPreset({ format: 'mp3', q: 128, normalize: true, denoise: true, highpass: true, mono: true }), 'sm ghost'),
      btn(t('as_preset_archive'), 'disc', () => setPreset({ format: 'flac', q: null, normalize: false, denoise: false, highpass: false, mono: false }), 'sm ghost'),
      btn(t('as_preset_send_wa'), 'send', () => setPreset({ format: 'opus', q: 48, normalize: true, denoise: true, highpass: true, mono: true }), 'sm ghost'));
    function setPreset(p) { Object.assign(cv, p); savePrefs(); renderConvert(); }

    const renderList = () => list.replaceChildren(...(S.convFiles.length ? S.convFiles.map((f, i) => h('div', { class: `as-conv-row ${f.state || ''}` },
      iconEl(f.state === 'done' ? 'checkCircle' : f.state === 'error' ? 'xCircle' : 'music', 16),
      h('div', { class: 'grow min0' }, h('div', { class: 'ellipsis' }, baseName(f.path)), h('div', { class: 'muted text-xs ellipsis' }, f.msg || dirOf(f.path))),
      f.state === 'run' ? h('progress', { max: 1, value: f.p || 0 }) : null,
      f.out ? iconBtn('waveform', t('as_tab_edit'), () => loadFile(f.out)) : null,
      f.out && P().fs.reveal ? iconBtn('folder', t('show_in_folder'), () => P().fs.reveal(f.out)) : null,
      f.state !== 'run' ? iconBtn('x', t('remove'), () => { S.convFiles.splice(i, 1); renderList(); }) : null))
      : [h('div', { class: 'as-empty sm' }, iconEl('zap', 32), h('p', { class: 'muted' }, t('as_conv_empty')))]));
    renderList();
    const add = async (wa) => { const l = await pickAudio({ whatsapp: wa }); for (const p of l) if (!S.convFiles.find((f) => f.path === p)) S.convFiles.push({ path: p }); renderList(); };

    let running = false;
    const runBtn = btn(t('as_convert_run'), 'zap', async () => {
      if (running || !S.convFiles.length) return;
      running = true; runBtn.disabled = true;
      const off = P().convert?.onProgress?.((d) => { const f = S.convFiles.find((x) => x.path === d.input); if (f) { f.p = d.p; renderList(); } });
      const fmt = FORMATS.find((x) => x.id === cv.format) || FORMATS[0];
      let ok = 0;
      for (const f of S.convFiles) {
        if (f.state === 'done') continue;
        f.state = 'run'; f.p = 0; f.msg = ''; renderList();
        try {
          const outBase = `${cv.dest || dirOf(f.path)}${sep()}${stem(f.path)}`;
          let out = `${outBase}.${fmt.ext}`;
          if (out === f.path || (await P().fs.exists?.(out))) out = `${outBase} (${fmt.label.split(' ')[0]}).${fmt.ext}`;
          if (native) {
            const r = await P().convert.run(f.path, { format: cv.format, output: out, duration: await mediaDuration(f.path), sampleRate: cv.sr || undefined, mono: cv.mono, normalize: cv.normalize, denoise: cv.denoise, highpass: cv.highpass, keepCover: cv.keepTags, ...convOpts(cv.format, Number(cv.q) || undefined) });
            if (!r?.ok) throw new Error(r?.error || 'erro');
            out = r.output;
          } else {
            let b = await decodeFile(f.path);
            if (cv.highpass) b = F.highpass(b, 80);
            if (cv.denoise) b = F.denoise(b, { amount: 0.8 });
            if (cv.mono) b = F.toMono(b);
            if (cv.sr && cv.sr !== b.sr) b = F.resample(b, cv.sr);
            if (cv.normalize) b = F.normalize(b, -1);
            out = await saveBuffer(b, { fmt: cv.format, q: Number(cv.q) || undefined, path: out, ask: false });
          }
          f.state = 'done'; f.out = out; f.msg = t('as_saved_to', baseName(out)); ok++;
          changed(out);
        } catch (err) { f.state = 'error'; f.msg = err.message || String(err); }
        renderList();
      }
      off?.();
      running = false; runBtn.disabled = false;
      toast(t('as_conv_done', ok), ok ? 'ok' : 'warn');
    }, 'primary');

    body.replaceChildren(h('div', { class: 'as-conv' },
      h('div', { class: 'row gap-xs wrap' },
        btn(t('as_add_files'), 'plus', () => add(false)),
        btn(t('as_open_whatsapp'), 'whatsapp', () => add(true)),
        S.buf ? btn(t('as_conv_current'), 'waveform', () => setTab('edit'), 'ghost') : null,
        h('span', { class: 'grow' }),
        S.convFiles.length ? btn(t('as_clear_list'), 'trash', () => { S.convFiles = []; renderList(); }, 'ghost sm') : null),
      list,
      h('div', { class: 'as-conv-opts' },
        h('div', { class: 'muted text-xs' }, t('as_presets')), presets,
        h('div', { class: 'as-conv-grid' },
          field(t('as_format'), fmts), field(t('as_quality'), qSel), field(t('as_samplerate'), srSel),
          field(t('as_dest'), h('div', { class: 'row gap-xs min0' }, destLbl,
            iconBtn('folder', t('as_dest_pick'), async () => { const [d] = (await P().fs.open({ title: t('as_dest'), folder: true })) || []; if (d) { cv.dest = typeof d === 'string' ? d : d.path; destLbl.textContent = cv.dest; savePrefs(); } }),
            iconBtn('x', t('as_dest_same'), () => { cv.dest = ''; destLbl.textContent = t('as_dest_same'); savePrefs(); })))),
        h('div', { class: 'row gap wrap' }, chk('normalize', t('as_opt_normalize')), chk('denoise', t('as_opt_denoise')), chk('highpass', t('as_opt_highpass')), chk('mono', t('as_mono')), chk('keepTags', t('as_opt_keep_tags'))),
        h('div', { class: 'row end' }, runBtn))));
  }

  // ===== TRANSCRIÇÃO =====
  function renderTranscribe() {
    const pf = prefs();
    const out = h('textarea', { class: 'as-tr-text', rows: 14, placeholder: t('as_tr_placeholder'), oninput: (e) => { S.trText = e.target.value; } }, S.trText || '');
    const langSel = h('select', { class: 'sel', onchange: (e) => { pf.lang = e.target.value; savePrefs(); } },
      [['', t('as_lang_auto')], ['pt', 'Português'], ['en', 'English'], ['es', 'Español'], ['fr', 'Français'], ['it', 'Italiano'], ['de', 'Deutsch']].map(([v, l]) => h('option', { value: v, selected: (pf.lang || '') === v }, l)));
    const provSel = h('select', { class: 'sel' });
    const tsChk = h('input', { type: 'checkbox', checked: pf.trTimestamps !== false, onchange: (e) => { pf.trTimestamps = e.target.checked; savePrefs(); if (S.trSegs) { S.trText = transcriptText(S.trSegs, pf.trTimestamps); out.value = S.trText; } } });
    const status = h('div', { class: 'muted text-sm' });
    transcribers().then((l) => {
      if (!l.length) { status.replaceChildren(iconEl('alert', 14), ' ', t('as_tr_no_key')); provSel.hidden = true; return; }
      provSel.replaceChildren(...l.map((x) => h('option', { value: x.id, selected: x.id === pf.trProvider }, x.id === 'gemini' ? 'Google Gemini' : x.id === 'groq' ? 'Groq (Whisper)' : 'OpenAI (Whisper)')));
      provSel.onchange = () => { pf.trProvider = provSel.value; savePrefs(); };
    });
    const src = h('div', { class: 'as-tr-src' });
    const renderSrc = () => src.replaceChildren(S.buf
      ? h('div', { class: 'row gap-xs' }, iconEl('waveform', 16), h('b', { class: 'ellipsis' }, S.name || t('as_untitled')), h('span', { class: 'muted text-xs' }, F.fmtClock(F.duration(S.buf), false)))
      : h('span', { class: 'muted' }, t('as_tr_no_source')),
    h('span', { class: 'grow' }),
    btn(t('as_open_file'), 'open', async () => { const [p] = await pickAudio({ multi: false }); if (p) { await loadFileQuiet(p); renderSrc(); } }, 'sm ghost'),
    btn(t('as_open_whatsapp'), 'whatsapp', async () => { const [p] = await pickAudio({ whatsapp: true, multi: false }); if (p) { await loadFileQuiet(p); renderSrc(); } }, 'sm ghost'),
    btn(t('as_tab_rec'), 'mic', () => setTab('rec'), 'sm ghost'));
    async function loadFileQuiet(p) {
      const bz = busy(t('as_loading'), baseName(p));
      try { setBuffer(await decodeFile(p), { name: stem(p), path: p }); } catch (e) { toast(e.message, 'error'); } finally { bz.done(); }
    }
    renderSrc();
    let ctrl = null;
    const goBtn = btn(t('as_tr_run'), 'type', async () => {
      if (!S.buf) return toast(t('as_tr_no_source'), 'warn');
      ctrl = new AbortController();
      const bz = busy(t('as_tr_running'), '', { onCancel: () => { ctrl.abort(); P().ai.abort?.(); } });
      try {
        const r = await transcribe(S.buf, { provider: provSel.value, lang: pf.lang || '', signal: ctrl.signal, onProgress: (p, i, n) => bz.progress?.(p, n > 1 ? t('as_tr_part', i, n) : '') });
        S.trSegs = r.segments;
        S.trText = transcriptText(r.segments, pf.trTimestamps !== false);
        out.value = S.trText;
        status.textContent = t('as_tr_done', r.segments.length);
        if (S.path && pf.trAutoSave !== false && !isAndroid()) {
          try { await P().fs.write(S.path.replace(/\.[^.\\/]+$/, '') + '.txt', new TextEncoder().encode(transcriptText(r.segments, true))); } catch { /* pasta sem escrita */ }
        }
      } catch (err) { if (!/cancel/i.test(err.message)) toast(err.message || String(err), 'error'); }
      finally { bz.done(); }
    }, 'primary');
    const saveText = async (srt) => {
      const text = srt ? transcriptSRT(S.trSegs || []) : out.value;
      if (!text.trim()) return;
      const ext = srt ? 'srt' : 'txt';
      const dir = S.path ? dirOf(S.path) : (app.info?.documents || app.info?.music || '');
      const dest = await P().fs.save({ title: t('save_as'), defaultPath: `${dir ? dir + sep() : ''}${S.name || 'transcricao'}.${ext}`, filters: [{ name: ext.toUpperCase(), extensions: [ext] }] });
      if (dest) { await P().fs.write(dest, new TextEncoder().encode(text)); toast(t('as_saved_to', baseName(dest)), 'ok'); }
    };
    const sumBox = h('div', { class: 'as-tr-sum', hidden: !S.trSum }, S.trSum || '');
    body.replaceChildren(h('div', { class: 'as-tr' },
      src,
      h('div', { class: 'as-conv-grid' }, field(t('as_lang'), langSel), field(t('as_tr_engine'), provSel),
        h('label', { class: 'chk' }, tsChk, h('span', {}, t('as_tr_timestamps')))),
      h('div', { class: 'row gap-xs wrap' }, goBtn, status),
      out,
      h('div', { class: 'row gap-xs wrap' },
        btn(t('copy'), 'copy', async () => { await P().clip.writeText(out.value); toast(t('copied'), 'ok'); }, 'sm'),
        btn(t('as_save_txt'), 'save', () => saveText(false), 'sm'),
        btn(t('as_save_srt'), 'file', () => saveText(true), 'sm ghost'),
        btn(t('wa_share'), 'whatsapp', () => { if (out.value.trim()) P().whatsapp?.({ text: out.value.slice(0, 6000) }); }, 'sm ghost'),
        btn(t('as_summarize'), 'sparkles', async () => {
          if (!out.value.trim()) return;
          const bz = busy(t('as_summarizing'));
          try { S.trSum = await summarize(out.value); sumBox.textContent = S.trSum; sumBox.hidden = false; }
          catch (e) { toast(e.message || String(e), 'error'); }
          finally { bz.done(); }
        }, 'sm ghost')),
      sumBox));
  }

  function render() {
    stopEditLoop();
    editKeys = null;
    if (leaveRec) { leaveRec(); leaveRec = null; }
    if (S.tab === 'rec') renderRec();
    else if (S.tab === 'edit') renderEdit();
    else if (S.tab === 'convert') renderConvert();
    else renderTranscribe();
  }

  if (files?.length) { S.convFiles = files.map((f) => ({ path: typeof f === 'string' ? f : f.path })); }
  if (file) loadFile(typeof file === 'string' ? file : file.path);
  else render();
  return m;
}

// Atalhos para outras telas (menu de contexto, assistente).
export const transcribeFile = (file) => openAudioStudio({ file, tab: 'transcribe' });
export const convertFiles = (files) => openAudioStudio({ files, tab: 'convert' });
