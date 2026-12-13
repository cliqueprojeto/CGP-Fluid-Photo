// Estúdio de Áudio: gravador de voz/notas (microfone, placa de som ou interface
// de áudio), editor com forma de onda e efeitos base, conversor e transcrição.
// Abre áudios do WhatsApp (opus/ogg/m4a/aac/amr) em todos os modos.
import * as F from './audio-fx.js';
import { app, saveSettings } from './state.js';
import { t } from './i18n.js';
import { h, iconEl, iconBtn, btn, toast, modal, field, segmented, slider, busy, contextMenu } from './ui.js';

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
    S.markers = markers || [];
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

  // ===== EDITOR =====
  function pushUndo() { S.undo.push({ buf: S.buf, sel: S.sel, markers: S.markers.slice() }); if (S.undo.length > 15) S.undo.shift(); S.redo = []; }
  function apply(fn, { keepSel = true } = {}) {
    if (!S.buf) return;
    stopPlayback();
    const [a, z] = S.sel || [undefined, undefined];
    const bz = busy(t('as_processing'));
    setTimeout(() => {
      try {
        const out = fn(S.buf, a, z);
        if (out) { pushUndo(); S.buf = out; if (!keepSel) S.sel = null; clampView(); }
      } catch (err) { toast(err.message || String(err), 'error'); }
      bz.done();
      renderEdit();
    }, 20);
  }
  function undo() { const u = S.undo.pop(); if (!u) return; S.redo.push({ buf: S.buf, sel: S.sel, markers: S.markers }); Object.assign(S, u); clampView(); renderEdit(); }
  function redo() { const u = S.redo.pop(); if (!u) return; S.undo.push({ buf: S.buf, sel: S.sel, markers: S.markers }); Object.assign(S, u); clampView(); renderEdit(); }
  function clampView() {
    const n = F.length(S.buf);
    if (!S.view || S.view[1] > n || S.view[1] - S.view[0] < 64) S.view = [0, n];
    S.cursor = Math.min(S.cursor, n);
    if (S.sel) { S.sel = [Math.min(S.sel[0], n), Math.min(S.sel[1], n)]; if (S.sel[1] - S.sel[0] < 2) S.sel = null; }
  }

  const EFFECTS = () => [
    { id: 'fadein', label: t('as_fx_fadein'), icon: 'arrowUp', run: (b, a, z) => F.fade(b, 'in', a ?? 0, z ?? Math.min(F.length(b), b.sr * 2)) },
    { id: 'fadeout', label: t('as_fx_fadeout'), icon: 'chevronDown', run: (b, a, z) => F.fade(b, 'out', a ?? Math.max(0, F.length(b) - b.sr * 2), z) },
    { id: 'normalize', label: t('as_fx_normalize'), icon: 'maximize', run: (b, a, z) => F.normalize(b, -1, a, z) },
    { id: 'gain', label: t('as_fx_gain'), icon: 'volume', ask: true },
    { id: 'denoise', label: t('as_fx_denoise'), icon: 'sparkles', run: (b, a, z) => F.denoise(b, { amount: 0.8, a, z }) },
    { id: 'voice', label: t('as_fx_voice'), icon: 'mic', run: (b, a, z) => F.voiceEnhance(b, a, z) },
    { id: 'hp', label: t('as_fx_highpass'), icon: 'sliders', run: (b, a, z) => F.highpass(b, 80, a, z) },
    { id: 'comp', label: t('as_fx_compressor'), icon: 'contrast', run: (b, a, z) => F.compress(b, { threshold: -20, ratio: 3, a, z }) },
    { id: 'gate', label: t('as_fx_gate'), icon: 'shield', run: (b, a, z) => F.noiseGate(b, { a, z }) },
    { id: 'trimsil', label: t('as_fx_trim_silence'), icon: 'scissors', whole: true, run: (b) => F.trimSilence(b) },
    { id: 'pauses', label: t('as_fx_pauses'), icon: 'zap', whole: true, run: (b) => F.shortenPauses(b) },
    { id: 'echo', label: t('as_fx_echo'), icon: 'repeat', run: (b, a, z) => F.echo(b, { a, z }) },
    { id: 'room', label: t('as_fx_room'), icon: 'home', run: (b, a, z) => F.reverb(b, { size: 0.35, mix: 0.18, a, z }) },
    { id: 'hall', label: t('as_fx_hall'), icon: 'theater', run: (b, a, z) => F.reverb(b, { size: 0.85, mix: 0.3, a, z }) },
    { id: 'phone', label: t('as_fx_phone'), icon: 'phone', run: (b, a, z) => F.telephone(b, a, z) },
    { id: 'bass', label: t('as_fx_bass'), icon: 'disc', run: (b, a, z) => F.bassBoost(b, a, z) },
    { id: 'reverse', label: t('as_fx_reverse'), icon: 'rotateCcw', run: (b, a, z) => F.reverse(b, a, z) },
    { id: 'mono', label: t('as_mono'), icon: 'minus', whole: true, run: (b) => F.toMono(b) },
    { id: 'stereo', label: t('as_stereo'), icon: 'columns', whole: true, run: (b) => F.toStereo(b) },
  ];
  function runEffect(fx) {
    if (fx.ask) return askGain();
    apply((b, a, z) => (fx.whole ? fx.run(b) : fx.run(b, a, z)), { keepSel: !fx.whole });
  }
  function askGain() {
    let db = 3;
    const mm = modal({
      title: t('as_fx_gain'), cls: 'small',
      body: slider({ label: t('as_gain'), min: -24, max: 24, step: 0.5, value: db, format: (v) => `${v > 0 ? '+' : ''}${v} dB`, onInput: (v) => { db = v; } }),
      footer: [btn(t('cancel'), null, () => mm.close(), 'ghost'), btn(t('apply'), 'check', () => { mm.close(); apply((b, a, z) => F.limit(F.gain(b, db, a, z), -0.1, a, z)); }, 'primary')],
    });
  }
  const editOps = {
    cut: () => { if (!S.sel) return; S.clip = F.slice(S.buf, ...S.sel); const s0 = S.sel[0]; apply((b) => F.cut(b, ...S.sel), { keepSel: false }); S.cursor = s0; },
    copy: () => { if (!S.sel) return; S.clip = F.slice(S.buf, ...S.sel); toast(t('copied'), 'ok', 1000); },
    paste: () => { if (!S.clip) return; const at = S.sel ? S.sel[0] : S.cursor; const clip = S.clip; apply((b) => (S.sel ? F.insert(F.cut(b, ...S.sel), at, clip) : F.insert(b, at, clip)), { keepSel: false }); },
    del: () => { if (!S.sel) return; const s0 = S.sel[0]; apply((b) => F.cut(b, ...S.sel), { keepSel: false }); S.cursor = s0; },
    crop: () => { if (!S.sel) return; apply((b) => F.slice(b, ...S.sel), { keepSel: false }); S.cursor = 0; },
    silence: () => { if (S.sel) apply((b, a, z) => F.silence(b, a, z)); },
    insertSilence: () => { const at = S.sel ? S.sel[0] : S.cursor; apply((b) => F.insert(b, at, F.silenceClip(b.sr, 1, b.ch.length)), { keepSel: false }); },
    selectAll: () => { if (S.buf) { S.sel = [0, F.length(S.buf)]; renderEdit(); } },
  };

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
    const nameIn = h('input', { class: 'text', value: S.name, placeholder: t('as_name'), oninput: (e) => { S.name = e.target.value; } });
    const info = h('div', { class: 'muted text-xs' }, `${F.fmtClock(F.duration(b))} · ${(b.sr / 1000).toFixed(1)} kHz · ${b.ch.length === 1 ? t('as_mono') : t('as_stereo')} · ${t('as_peak')} ${F.gainToDb(F.peak(b)).toFixed(1)} dBFS`);
    const wave = h('canvas', { class: 'as-wave', height: 200, tabindex: 0 });
    const over = h('canvas', { class: 'as-overview', height: 36 });
    const timeLbl = h('div', { class: 'as-time mono' });
    const playBtn = iconBtn('play', `${t('play')} (${t('as_space')})`, () => togglePlay(), 'lg');
    const loopBtn = iconBtn('repeat', t('as_loop'), () => { S.loop = !S.loop; loopBtn.classList.toggle('on', S.loop); }, S.loop ? 'on' : '');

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
        const d = await saveBuffer(S.buf, { fmt: pf.format, q: Number(pf.q) || undefined, name: S.name || 'audio', path: S.path, ask: ask || !sameFmt });
        if (d) { S.path = d; changed(d); toast(t('as_saved_to', baseName(d)), 'ok'); }
      } catch (e) { toast(e.message || String(e), 'error'); }
    };

    const fxGrid = h('div', { class: 'as-fx' }, EFFECTS().map((fx) => h('button', { class: 'as-fx-btn', type: 'button', onclick: () => runEffect(fx), title: fx.whole ? t('as_fx_whole') : t('as_fx_sel_hint') }, iconEl(fx.icon, 16), h('span', {}, fx.label))));

    body.replaceChildren(h('div', { class: 'as-edit' },
      h('div', { class: 'as-edit-top' },
        h('div', { class: 'grow min0' }, nameIn, info),
        iconBtn('open', t('as_open_file'), async () => { const [p] = await pickAudio({ multi: false }); if (p) loadFile(p); }),
        iconBtn('whatsapp', t('as_open_whatsapp'), async () => { const [p] = await pickAudio({ whatsapp: true, multi: false }); if (p) loadFile(p); }),
        iconBtn('undo', `${t('undo')} (Ctrl+Z)`, undo, S.undo.length ? '' : 'dim'),
        iconBtn('redo', `${t('redo')} (Ctrl+Shift+Z)`, redo, S.redo.length ? '' : 'dim')),
      h('div', { class: 'as-wave-wrap' }, wave, over),
      h('div', { class: 'as-edit-bar' },
        iconBtn('skipBack', t('as_to_start'), () => { S.cursor = 0; stopPlayback(); draw(); }),
        playBtn, loopBtn, timeLbl,
        h('span', { class: 'grow' }),
        iconBtn('zoomOut', t('zoom_out'), () => zoom(2)),
        iconBtn('fit', t('as_zoom_fit'), () => { S.view = [0, F.length(S.buf)]; draw(); }),
        iconBtn('zoomIn', t('zoom_in'), () => zoom(0.5))),
      h('div', { class: 'as-edit-ops' },
        btn(t('as_cut'), 'scissors', editOps.cut, 'sm ghost'),
        btn(t('copy'), 'copy', editOps.copy, 'sm ghost'),
        btn(t('paste'), 'paste', editOps.paste, 'sm ghost'),
        btn(t('delete'), 'trash', editOps.del, 'sm ghost'),
        btn(t('as_crop'), 'crop', editOps.crop, 'sm ghost'),
        btn(t('as_silence'), 'volume', editOps.silence, 'sm ghost'),
        btn(t('as_insert_silence'), 'plus', editOps.insertSilence, 'sm ghost')),
      h('div', { class: 'muted text-xs' }, S.sel ? t('as_sel_info', F.fmtClock(S.sel[0] / b.sr), F.fmtClock(S.sel[1] / b.sr), F.fmtClock((S.sel[1] - S.sel[0]) / b.sr)) : t('as_sel_hint')),
      fxGrid,
      h('div', { class: 'as-export' },
        h('b', {}, t('as_export')), fmts, qSel,
        btn(t('save'), 'save', () => doSave(false), 'primary sm'),
        btn(t('save_as'), 'download', () => doSave(true), 'sm'),
        btn(t('as_tab_transcribe'), 'type', () => setTab('transcribe'), 'sm ghost'),
        S.path ? btn(t('wa_share'), 'whatsapp', () => import('./whatsapp.js').then((W) => W.shareFiles([S.path])), 'sm ghost') : null)));

    // --- desenho ---
    const css = getComputedStyle(document.body);
    const col = (v, d) => (css.getPropertyValue(v) || '').trim() || d;
    const xToS = (x) => Math.round(S.view[0] + (x / wave.clientWidth) * (S.view[1] - S.view[0]));
    const sToX = (s) => ((s - S.view[0]) / (S.view[1] - S.view[0])) * wave.clientWidth;
    function draw() {
      const w = wave.clientWidth || 800, hh = wave.height;
      if (wave.width !== w) wave.width = w;
      const g = wave.getContext('2d');
      g.clearRect(0, 0, w, hh);
      if (S.sel) { const x0 = sToX(S.sel[0]), x1 = sToX(S.sel[1]); g.fillStyle = 'rgba(122,162,247,.22)'; g.fillRect(x0, 0, Math.max(1, x1 - x0), hh); }
      const nch = b.ch.length, laneH = hh / nch;
      const accent = col('--accent', '#7aa2f7');
      for (let c = 0; c < nch; c++) {
        const pk = F.peaks({ sr: b.sr, ch: [b.ch[c]] }, S.view[0], S.view[1], w);
        const mid = laneH * c + laneH / 2;
        g.fillStyle = accent;
        for (let x = 0; x < w; x++) {
          const y0 = mid - pk[x * 2 + 1] * laneH * 0.48, y1 = mid - pk[x * 2] * laneH * 0.48;
          g.fillRect(x, y0, 1, Math.max(1, y1 - y0));
        }
        g.fillStyle = 'rgba(127,127,127,.25)'; g.fillRect(0, mid, w, 1);
      }
      // grade de tempo
      const secs = (S.view[1] - S.view[0]) / b.sr;
      const step = [0.1, 0.25, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600].find((s) => secs / s <= w / 90) || 1200;
      g.fillStyle = col('--fg-dim', '#888'); g.font = '10px system-ui';
      for (let s = Math.ceil(S.view[0] / b.sr / step) * step; s * b.sr < S.view[1]; s += step) {
        const x = sToX(s * b.sr);
        g.fillRect(x, 0, 1, 5);
        g.fillText(F.fmtClock(s, step < 1), x + 3, 11);
      }
      for (const mk of S.markers) { const x = sToX(mk * b.sr); g.fillStyle = '#f5a524'; g.fillRect(x, 0, 2, hh); }
      const pos = playPos();
      const cur = pos !== null ? pos * b.sr : S.cursor;
      const cx = sToX(cur);
      g.fillStyle = col('--red', '#e5484d'); g.fillRect(cx, 0, 2, hh);
      timeLbl.textContent = `${F.fmtClock(cur / b.sr)} / ${F.fmtClock(F.duration(b))}`;
      // visão geral
      const ow = over.clientWidth || w;
      if (over.width !== ow) over.width = ow;
      const og = over.getContext('2d');
      og.clearRect(0, 0, ow, over.height);
      if (!over._pk || over._pkLen !== F.length(b) || over._pkW !== ow) { over._pk = F.peaks(b, 0, F.length(b), ow); over._pkLen = F.length(b); over._pkW = ow; }
      og.fillStyle = 'rgba(127,127,127,.6)';
      for (let x = 0; x < ow; x++) { const y0 = 18 - over._pk[x * 2 + 1] * 17, y1 = 18 - over._pk[x * 2] * 17; og.fillRect(x, y0, 1, Math.max(1, y1 - y0)); }
      const n = F.length(b);
      og.strokeStyle = accent; og.lineWidth = 2;
      og.strokeRect((S.view[0] / n) * ow + 1, 1, Math.max(4, ((S.view[1] - S.view[0]) / n) * ow - 2), over.height - 2);
    }
    function zoom(f, centerS) {
      const n = F.length(b);
      const c = centerS ?? (S.sel ? (S.sel[0] + S.sel[1]) / 2 : S.cursor);
      const span = Math.max(256, Math.min(n, (S.view[1] - S.view[0]) * f));
      let a = Math.round(c - span / 2);
      a = Math.max(0, Math.min(n - span, a));
      S.view = [a, a + span];
      draw();
    }
    function togglePlay() {
      if (play) { S.cursor = Math.round((playPos() || 0) * b.sr); stopPlayback(); playBtn.replaceChildren(iconEl('play', 17)); draw(); return; }
      const from = S.sel ? S.sel[0] : S.cursor >= F.length(b) - 10 ? 0 : S.cursor;
      playBuffer(b, { from, to: S.sel ? S.sel[1] : null, loop: S.loop && !!S.sel, onEnd: () => { playBtn.replaceChildren(iconEl('play', 17)); } });
      playBtn.replaceChildren(iconEl('pause', 17));
    }
    // seleção com o mouse / dedo
    let drag = null;
    wave.addEventListener('pointerdown', (e) => {
      if (e.button === 2) return;
      wave.setPointerCapture(e.pointerId);
      const r = wave.getBoundingClientRect();
      drag = { x: e.clientX - r.left, s: xToS(e.clientX - r.left), moved: false };
    });
    wave.addEventListener('pointermove', (e) => {
      if (!drag) return;
      const r = wave.getBoundingClientRect();
      const x = e.clientX - r.left;
      if (Math.abs(x - drag.x) > 4) drag.moved = true;
      if (drag.moved) { const s = xToS(Math.max(0, Math.min(r.width, x))); S.sel = [Math.min(drag.s, s), Math.max(drag.s, s)]; draw(); }
    });
    wave.addEventListener('pointerup', () => {
      if (!drag) return;
      if (!drag.moved) { S.sel = null; S.cursor = drag.s; if (play) { stopPlayback(); togglePlay(); } }
      drag = null;
      renderSelInfo();
      draw();
    });
    wave.addEventListener('dblclick', () => editOps.selectAll());
    wave.addEventListener('wheel', (e) => {
      e.preventDefault();
      const r = wave.getBoundingClientRect();
      if (e.ctrlKey || e.metaKey) zoom(e.deltaY > 0 ? 1.25 : 0.8, xToS(e.clientX - r.left));
      else {
        const n = F.length(b), span = S.view[1] - S.view[0];
        const d = Math.round(((e.deltaX || e.deltaY) / r.width) * span);
        const a = Math.max(0, Math.min(n - span, S.view[0] + d));
        S.view = [a, a + span]; draw();
      }
    }, { passive: false });
    over.addEventListener('pointerdown', (e) => {
      const r = over.getBoundingClientRect();
      const go = (cx) => { const n = F.length(b), span = S.view[1] - S.view[0]; const c = ((cx - r.left) / r.width) * n; const a = Math.max(0, Math.min(n - span, Math.round(c - span / 2))); S.view = [a, a + span]; draw(); };
      go(e.clientX);
      const mv = (ev) => go(ev.clientX);
      const up = () => { window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', up); };
      window.addEventListener('pointermove', mv); window.addEventListener('pointerup', up);
    });
    wave.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      contextMenu(e.clientX, e.clientY, [
        { label: t('as_cut'), icon: 'scissors', action: editOps.cut },
        { label: t('copy'), icon: 'copy', action: editOps.copy },
        { label: t('paste'), icon: 'paste', action: editOps.paste },
        { label: t('delete'), icon: 'trash', action: editOps.del },
        { label: t('as_crop'), icon: 'crop', action: editOps.crop },
        { label: t('as_silence'), icon: 'volume', action: editOps.silence },
        { label: t('as_select_all'), icon: 'maximize', action: editOps.selectAll },
        '-',
        { label: t('as_effects'), icon: 'sparkles', sub: EFFECTS().map((fx) => ({ label: fx.label, icon: fx.icon, action: () => runEffect(fx) })) },
        { label: t('as_marker'), icon: 'flag', action: () => { S.markers.push((S.sel ? S.sel[0] : S.cursor) / b.sr); draw(); } },
        S.markers.length ? { label: t('as_split_markers'), icon: 'columns', action: () => splitAtMarkers() } : null,
      ].filter(Boolean));
    });
    function renderSelInfo() {
      const el = body.querySelector('.as-edit > .muted.text-xs');
      if (el) el.textContent = S.sel ? t('as_sel_info', F.fmtClock(S.sel[0] / b.sr), F.fmtClock(S.sel[1] / b.sr), F.fmtClock((S.sel[1] - S.sel[0]) / b.sr)) : t('as_sel_hint');
    }
    async function splitAtMarkers() {
      const cuts = [0, ...S.markers.map((m2) => Math.round(m2 * b.sr)).sort((x, y) => x - y), F.length(b)];
      const parts = [];
      for (let i = 0; i < cuts.length - 1; i++) if (cuts[i + 1] - cuts[i] > b.sr * 0.2) parts.push(F.slice(b, cuts[i], cuts[i + 1]));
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
    editKeys = (e) => {
      if (S.tab !== 'edit' || /INPUT|SELECT|TEXTAREA/.test(e.target.tagName)) return;
      const mod = e.ctrlKey || e.metaKey, k = e.key.toLowerCase();
      if (k === ' ') { e.preventDefault(); togglePlay(); }
      else if (mod && k === 'z') { e.preventDefault(); if (e.shiftKey) redo(); else undo(); }
      else if (mod && k === 'y') { e.preventDefault(); redo(); }
      else if (mod && k === 'x') { e.preventDefault(); editOps.cut(); }
      else if (mod && k === 'c') { e.preventDefault(); editOps.copy(); }
      else if (mod && k === 'v') { e.preventDefault(); editOps.paste(); }
      else if (mod && k === 'a') { e.preventDefault(); editOps.selectAll(); }
      else if (mod && k === 's') { e.preventDefault(); doSave(e.shiftKey); }
      else if (k === 'delete' || k === 'backspace') { e.preventDefault(); editOps.del(); }
      else if (k === 'm') { S.markers.push((S.sel ? S.sel[0] : S.cursor) / b.sr); draw(); }
      else if (k === '+' || k === '=') zoom(0.5);
      else if (k === '-') zoom(2);
      else if (k === 'home') { S.cursor = 0; draw(); }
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
