// Motor de reprodução do player de músicas.
//
// Dois caminhos de áudio:
//  • "Disco" (buffer): o arquivo inteiro é decodificado e tocado pelo relógio de áudio.
//    Permite reprodução contínua de verdade (a próxima faixa é agendada para começar na
//    amostra exata em que a atual termina — discos ao vivo e álbuns conceituais emendam sem pausa)
//    e, no modo audiófilo, o contexto de áudio roda na MESMA taxa de amostragem do arquivo
//    (44,1 / 48 / 88,2 / 96 / 176,4 / 192 kHz), sem reamostragem pelo navegador.
//  • "Fluxo" (elemento de mídia): para arquivos enormes, andamento alterado (com tom preservado)
//    e aparelhos com pouca memória.
// Cadeia: fonte → [karaokê/tom] → [equalizador] → [normalização] → volume → analisador → saída.
// No modo audiófilo o equalizador e a normalização saem do caminho e o volume fica em 100%
// por padrão: o sinal chega à saída exatamente como está no arquivo.

const EQ_FREQS = [32, 64, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];
export const EQ_BANDS = EQ_FREQS;
export const EQ_PRESETS = {
  flat: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  bass: [6, 5, 4, 2, 0, 0, 0, 0, 1, 2],
  vocal: [-2, -2, -1, 0, 2, 4, 4, 3, 1, 0],
  rock: [4, 3, 2, 0, -1, -1, 1, 3, 4, 4],
  pop: [-1, 1, 2, 3, 2, 0, -1, 0, 1, 2],
  electronic: [5, 4, 2, 0, -1, 1, 0, 2, 4, 5],
  acoustic: [2, 2, 1, 1, 2, 2, 3, 3, 2, 1],
  jazz: [3, 2, 1, 2, -1, -1, 0, 1, 2, 3],
  classical: [3, 2, 1, 0, 0, 0, -1, 0, 2, 3],
  loudness: [5, 3, 0, 0, -1, 0, 0, 0, 3, 4],
};

const isAndroid = /Android/i.test(navigator.userAgent);
const BUFFER_LIMIT = (isAndroid ? 160 : 520) * 1024 * 1024; // memória máxima para um arquivo decodificado
const listeners = new Map();
function emit(ev, data) { for (const cb of listeners.get(ev) || []) { try { cb(data); } catch (e) { console.warn(e); } } }

const S = {
  ctx: null,
  ctxRate: 0,
  input: null,
  worklet: null,
  workletReady: null,
  eqNodes: [],
  rgGain: null,
  volGain: null,
  analyser: null,
  audio: null,
  mediaSrc: null,
  mode: 'none', // buffer | element
  cur: null, // { track, buffer, src, startAt, meta }
  next: null, // { track, buffer, src, scheduledAt, meta }
  pausedAt: 0,
  paused: true,
  token: 0,
  timer: 0,
  loading: false,
};

export const settings = {
  hifi: false,
  gapless: true,
  rg: 'off', // off | track | album
  sinkId: '',
  volume: 0.9,
  eqOn: false,
  eq: [...EQ_PRESETS.flat],
  eqPreset: 'flat',
  tempo: 1,
  karaoke: false,
  semitones: 0,
  kStrength: 0.95,
  kGuide: 0,
  kPreserve: 0.5,
  kMode: 'smart', // smart | max
};

export function on(ev, cb) {
  if (!listeners.has(ev)) listeners.set(ev, new Set());
  listeners.get(ev).add(cb);
  return () => listeners.get(ev).delete(cb);
}

export function loadSettings(saved) {
  if (!saved || typeof saved !== 'object') return;
  for (const k of Object.keys(settings)) if (saved[k] !== undefined) settings[k] = saved[k];
  if (!Array.isArray(settings.eq) || settings.eq.length !== EQ_FREQS.length) settings.eq = [...EQ_PRESETS.flat];
  settings.karaoke = false;
  settings.semitones = 0;
  settings.tempo = 1;
}

// ---------- Contexto e cadeia de áudio ----------
function teardownCtx() {
  try { S.cur?.src?.stop(); } catch { /* já parado */ }
  try { S.next?.src?.stop(); } catch { /* já parado */ }
  if (S.audio) { try { S.audio.pause(); } catch { /* nada */ } S.audio.removeAttribute('src'); S.audio = null; }
  S.mediaSrc = null;
  if (S.ctx) S.ctx.close().catch(() => {});
  S.ctx = null; S.worklet = null; S.workletReady = null; S.eqNodes = []; S.ctxRate = 0;
}

function ensureCtx(rate = 0) {
  const want = settings.hifi && rate ? rate : 0;
  if (S.ctx && (!want || S.ctxRate === want)) return S.ctx;
  teardownCtx();
  const AC = window.AudioContext || window.webkitAudioContext;
  let ctx;
  try { ctx = want ? new AC({ sampleRate: want, latencyHint: 'playback' }) : new AC({ latencyHint: 'playback' }); }
  catch { ctx = new AC(); }
  S.ctx = ctx;
  S.ctxRate = ctx.sampleRate;
  S.input = ctx.createGain();
  S.eqNodes = EQ_FREQS.map((f, i) => {
    const bq = ctx.createBiquadFilter();
    bq.type = i === 0 ? 'lowshelf' : i === EQ_FREQS.length - 1 ? 'highshelf' : 'peaking';
    bq.frequency.value = Math.min(f, ctx.sampleRate / 2 - 100);
    bq.Q.value = 1.0;
    return bq;
  });
  S.rgGain = ctx.createGain();
  S.volGain = ctx.createGain();
  S.analyser = ctx.createAnalyser();
  S.analyser.fftSize = 2048;
  S.analyser.smoothingTimeConstant = 0.78;
  if (settings.sinkId && ctx.setSinkId) ctx.setSinkId(settings.sinkId).catch(() => {});
  rewire();
  return ctx;
}

async function ensureWorklet() {
  if (S.worklet || !S.ctx?.audioWorklet) return S.worklet;
  if (!S.workletReady) {
    const ctx = S.ctx;
    S.workletReady = ctx.audioWorklet.addModule(new URL('./karaoke-worklet.js', import.meta.url))
      .then(() => {
        if (S.ctx !== ctx) return null;
        S.worklet = new AudioWorkletNode(ctx, 'gcp-karaoke', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2] });
        pushKaraokeParams();
        rewire();
        return S.worklet;
      })
      .catch((err) => { console.warn('karaoke worklet', err); return null; });
  }
  return S.workletReady;
}

function pushKaraokeParams() {
  S.worklet?.port.postMessage({ params: { karaoke: settings.karaoke, strength: settings.kStrength, guide: settings.kGuide, preserve: settings.kPreserve, mode: settings.kMode, semitones: settings.semitones } });
}

function processingActive() { return settings.karaoke || !!settings.semitones; }
function eqActive() { return settings.eqOn && !settings.hifi && settings.eq.some((v) => v); }

function rewire() {
  if (!S.ctx) return;
  const nodes = [S.input, S.worklet, ...S.eqNodes, S.rgGain, S.volGain, S.analyser];
  for (const n of nodes) { try { n?.disconnect(); } catch { /* sem conexões */ } }
  let chain = S.input;
  if (processingActive() && S.worklet) { chain.connect(S.worklet); chain = S.worklet; }
  if (eqActive()) {
    S.eqNodes.forEach((n, i) => { n.gain.value = settings.eq[i] || 0; chain.connect(n); chain = n; });
  }
  chain.connect(S.rgGain);
  S.rgGain.connect(S.volGain);
  S.volGain.connect(S.analyser);
  S.analyser.connect(S.ctx.destination);
  applyGains();
}

function rgFactor(meta) {
  if (settings.rg === 'off' || settings.hifi || !meta?.rg) return 1;
  const rg = meta.rg;
  const db = settings.rg === 'album' ? (rg.album ?? rg.track) : (rg.track ?? rg.album);
  if (!Number.isFinite(db)) return 1;
  let g = Math.pow(10, db / 20);
  const peak = settings.rg === 'album' ? (rg.albumPeak ?? rg.trackPeak) : (rg.trackPeak ?? rg.albumPeak);
  if (peak > 0) g = Math.min(g, 1 / peak);
  return g;
}

function applyGains() {
  if (!S.ctx) return;
  const t = S.ctx.currentTime;
  S.volGain.gain.setTargetAtTime(settings.volume, t, 0.015);
  S.rgGain.gain.setTargetAtTime(rgFactor(S.cur?.meta), t, 0.015);
}

// ---------- Carregamento ----------
async function fetchBytes(url) {
  const r = await fetch(url);
  if (!r.ok && r.status !== 206) throw new Error(`HTTP ${r.status}`);
  return r.arrayBuffer();
}

function useBufferFor(meta, size) {
  if (settings.tempo !== 1) return false;
  if (!settings.gapless && !settings.hifi) return false;
  const dur = meta?.tech?.duration || 0;
  const rate = meta?.tech?.sampleRate || 48000;
  const ch = Math.max(2, meta?.tech?.channels || 2);
  const est = dur ? dur * rate * ch * 4 : (size || 0) * 12;
  if (!dur && !size) return false;
  return est < BUFFER_LIMIT;
}

async function decode(url, ctx) {
  const ab = await fetchBytes(url);
  return ctx.decodeAudioData(ab);
}

function ensureElement() {
  if (S.audio && S.mediaSrc) return S.audio;
  const a = document.createElement('audio');
  a.crossOrigin = 'anonymous';
  a.preload = 'auto';
  a.preservesPitch = true;
  a.addEventListener('ended', () => { if (S.mode === 'element') emit('ended', S.cur?.track); });
  a.addEventListener('play', () => emit('state'));
  a.addEventListener('pause', () => emit('state'));
  a.addEventListener('error', () => { if (S.mode === 'element' && a.getAttribute('src')) emit('error', a.error?.message || 'media'); });
  S.audio = a;
  S.mediaSrc = S.ctx.createMediaElementSource(a);
  S.mediaSrc.connect(S.input);
  return a;
}

function stopSources() {
  S.token++;
  for (const x of [S.cur, S.next]) {
    if (x?.src) { try { x.src.onended = null; x.src.stop(); } catch { /* ok */ } try { x.src.disconnect(); } catch { /* ok */ } x.src = null; }
  }
  if (S.audio) { try { S.audio.pause(); } catch { /* ok */ } }
}

function startBufferAt(entry, offset, when = 0) {
  const ctx = S.ctx;
  const src = ctx.createBufferSource();
  src.buffer = entry.buffer;
  src.connect(S.input);
  const at = when || ctx.currentTime + 0.03;
  src.start(at, Math.max(0, Math.min(offset, entry.buffer.duration - 0.001)));
  entry.src = src;
  entry.startAt = at - offset;
  return src;
}

/**
 * Carrega e toca uma faixa. url = endereço do arquivo; meta = metadados (tech.sampleRate, rg…).
 */
export async function load(track, { url, meta, size = 0, startAt = 0, autoplay = true } = {}) {
  stopSources(); // invalida carregamentos anteriores (incrementa o token)
  const token = S.token;
  S.loading = true;
  emit('loading', true);
  S.next = null;
  const rate = meta?.tech?.sampleRate || 0;
  ensureCtx(rate);
  if (processingActive()) await ensureWorklet();
  const bufferMode = useBufferFor(meta, size);
  try {
    if (bufferMode) {
      let buffer;
      try { buffer = await decode(url, S.ctx); }
      catch (err) { console.warn('decode → fluxo', err); buffer = null; }
      if (token !== S.token) return false;
      if (buffer) {
        S.mode = 'buffer';
        S.cur = { track, buffer, meta, url, src: null, startAt: 0 };
        S.pausedAt = startAt;
        applyGains();
        if (autoplay) { await S.ctx.resume().catch(() => {}); startBufferAt(S.cur, startAt); S.paused = false; }
        else { S.paused = true; await S.ctx.suspend().catch(() => {}); startBufferAt(S.cur, startAt); }
        startTimer();
        S.loading = false;
        emit('loading', false);
        emit('state');
        emit('path');
        return true;
      }
    }
    S.mode = 'element';
    const a = ensureElement();
    S.cur = { track, buffer: null, meta, url, src: null, startAt: 0 };
    a.playbackRate = settings.tempo;
    a.src = url;
    applyGains();
    await new Promise((res) => {
      const done = () => { a.removeEventListener('loadedmetadata', done); a.removeEventListener('error', done); res(); };
      a.addEventListener('loadedmetadata', done);
      a.addEventListener('error', done);
    });
    if (token !== S.token) return false;
    if (startAt) { try { a.currentTime = startAt; } catch { /* ok */ } }
    await S.ctx.resume().catch(() => {});
    if (autoplay) { await a.play().catch((e) => emit('error', e?.message)); S.paused = false; } else S.paused = true;
    startTimer();
    return true;
  } finally {
    if (token === S.token) { S.loading = false; emit('loading', false); emit('state'); emit('path'); }
  }
}

/** Prepara a próxima faixa para emendar sem intervalo (modo disco). */
export async function preloadNext(track, { url, meta } = {}) {
  if (S.mode !== 'buffer' || !settings.gapless || !S.cur?.buffer) { S.next = null; return; }
  const rate = meta?.tech?.sampleRate || 0;
  if (settings.hifi && rate && rate !== S.ctxRate) { S.next = null; return; } // taxa diferente: troca de contexto no fim
  if (!useBufferFor(meta, 0)) { S.next = null; return; }
  if (S.next?.track?.path === track?.path && S.next.buffer) { scheduleNext(); return; }
  const token = S.token;
  const ctx = S.ctx;
  try {
    const buffer = await decode(url, ctx);
    if (token !== S.token || ctx !== S.ctx) return;
    S.next = { track, buffer, meta, url, src: null, startAt: 0 };
    scheduleNext();
  } catch { S.next = null; }
}

export function clearNext() {
  if (S.next?.src) { try { S.next.src.onended = null; S.next.src.stop(); } catch { /* ok */ } }
  S.next = null;
}

function scheduleNext() {
  if (!S.next || !S.cur?.src || S.paused || S.next.src) return;
  const endAt = S.cur.startAt + S.cur.buffer.duration;
  if (endAt - S.ctx.currentTime < 0.05) return;
  startBufferAt(S.next, 0, endAt);
}

function startTimer() {
  if (S.timer) return;
  S.timer = setInterval(tick, 100);
}

function tick() {
  if (!S.cur) return;
  if (S.mode === 'buffer' && S.ctx) {
    const now = S.ctx.currentTime;
    const end = S.cur.startAt + S.cur.buffer.duration;
    if (!S.paused && S.next?.src && now >= end - 0.005) {
      // Emenda feita pelo relógio de áudio: a próxima já está tocando.
      const prev = S.cur;
      S.cur = S.next;
      S.next = null;
      try { prev.src?.disconnect(); } catch { /* ok */ }
      applyGains();
      emit('advanced', S.cur.track);
      emit('path');
    } else if (!S.paused && !S.next?.src && now >= end) {
      S.paused = true;
      S.pausedAt = S.cur.buffer.duration;
      emit('ended', S.cur.track);
    }
  }
  emit('time', { current: currentTime(), duration: duration() });
}

// ---------- Transporte ----------
export function currentTime() {
  if (!S.cur) return 0;
  if (S.mode === 'buffer') {
    if (!S.ctx || !S.cur.src) return S.pausedAt;
    return Math.max(0, Math.min(S.cur.buffer.duration, S.ctx.currentTime - S.cur.startAt));
  }
  return S.audio?.currentTime || 0;
}
export function duration() {
  if (!S.cur) return 0;
  if (S.mode === 'buffer') return S.cur.buffer?.duration || 0;
  const d = S.audio?.duration;
  return Number.isFinite(d) ? d : (S.cur.meta?.tech?.duration || 0);
}
export const isPaused = () => (S.mode === 'element' ? (S.audio?.paused ?? true) : S.paused);
export const isLoading = () => S.loading;
export const hasTrack = () => !!S.cur;
export const currentPath = () => S.cur?.track?.path || null;

export async function play() {
  if (!S.cur) return;
  await S.ctx?.resume().catch(() => {});
  if (S.mode === 'element') { await S.audio.play().catch(() => {}); S.paused = false; }
  else {
    if (!S.cur.src || currentTime() >= S.cur.buffer.duration - 0.01) { stopSources(); startBufferAt(S.cur, S.pausedAt >= S.cur.buffer.duration - 0.01 ? 0 : S.pausedAt); }
    S.paused = false;
    scheduleNext();
  }
  emit('state');
}
export async function pause() {
  if (!S.cur) return;
  if (S.mode === 'element') S.audio.pause();
  else { S.pausedAt = currentTime(); await S.ctx?.suspend().catch(() => {}); S.paused = true; }
  emit('state');
}
export function toggle() { return isPaused() ? play() : pause(); }

export async function seek(sec) {
  if (!S.cur) return;
  const t = Math.max(0, Math.min(duration() - 0.05, Number(sec) || 0));
  if (S.mode === 'element') { try { S.audio.currentTime = t; } catch { /* ok */ } }
  else {
    const keepNext = S.next ? { ...S.next, src: null } : null;
    stopSources();
    S.next = keepNext;
    S.pausedAt = t;
    startBufferAt(S.cur, t);
    if (!S.paused) scheduleNext();
  }
  emit('time', { current: t, duration: duration() });
}

export function stop() {
  stopSources();
  S.cur = null;
  S.next = null;
  S.paused = true;
  if (S.audio) S.audio.removeAttribute('src');
  emit('state');
}

// ---------- Ajustes ----------
export function setVolume(v) { settings.volume = Math.max(0, Math.min(1, v)); applyGains(); }
export function setEQ(values, preset) {
  if (values) settings.eq = values.slice(0, EQ_FREQS.length);
  if (preset) settings.eqPreset = preset;
  if (S.eqNodes.length && eqActive()) S.eqNodes.forEach((n, i) => { n.gain.setTargetAtTime(settings.eq[i] || 0, S.ctx.currentTime, 0.02); });
  else rewire();
}
export function setEQEnabled(on) { settings.eqOn = !!on; rewire(); emit('path'); }
export function setReplayGain(mode) { settings.rg = mode; applyGains(); emit('path'); }
export async function setKaraoke(patch) {
  const before = processingActive();
  Object.assign(settings, patch || {});
  if (processingActive() && !S.worklet) await ensureWorklet();
  pushKaraokeParams();
  if (before !== processingActive()) rewire();
  emit('path');
}
export async function setTempo(rate) {
  settings.tempo = Math.max(0.5, Math.min(1.5, Number(rate) || 1));
  if (!S.cur) return;
  if (S.mode === 'element') { S.audio.playbackRate = settings.tempo; return; }
  if (settings.tempo !== 1) {
    // Andamento alterado exige o caminho de fluxo (preserva o tom).
    const at = currentTime();
    const { track, url, meta } = S.cur;
    const wasPaused = S.paused;
    await load(track, { url, meta, startAt: at, autoplay: !wasPaused });
  }
}

/** Alterna o modo audiófilo; recarrega a faixa atual na posição atual. */
export async function setHiFi(on) {
  settings.hifi = !!on;
  if (settings.hifi) settings.volume = Math.max(settings.volume, 1);
  if (!S.cur) { teardownCtx(); return; }
  const at = currentTime();
  const { track, url, meta } = S.cur;
  const wasPaused = isPaused();
  if (!settings.hifi) { teardownCtx(); }
  await load(track, { url, meta, startAt: at, autoplay: !wasPaused });
}
export async function setGapless(on) { settings.gapless = !!on; if (!on) clearNext(); }

export async function setOutputDevice(id) {
  settings.sinkId = id || '';
  try {
    if (S.ctx?.setSinkId) await S.ctx.setSinkId(settings.sinkId);
    return true;
  } catch (err) { console.warn('setSinkId', err); return false; }
}
export async function listOutputDevices() {
  try {
    const devs = await navigator.mediaDevices.enumerateDevices();
    return devs.filter((d) => d.kind === 'audiooutput' && d.deviceId !== 'default' && d.deviceId !== 'communications')
      .map((d, i) => ({ id: d.deviceId, label: d.label || `Saída ${i + 1}` }));
  } catch { return []; }
}

export function analyser() { return S.analyser; }

/** Descreve o caminho do sinal (para o painel técnico). */
export function signalPath() {
  const meta = S.cur?.meta;
  const fileRate = meta?.tech?.sampleRate || 0;
  const steps = [];
  if (settings.karaoke) steps.push('karaoke');
  if (settings.semitones) steps.push('key');
  if (settings.tempo !== 1) steps.push('tempo');
  if (eqActive()) steps.push('eq');
  if (rgFactor(meta) !== 1) steps.push('rg');
  if (settings.volume !== 1) steps.push('volume');
  const resampled = !!(fileRate && S.ctxRate && fileRate !== S.ctxRate);
  return {
    mode: S.mode,
    gaplessReady: !!S.next?.src,
    fileRate,
    ctxRate: S.ctxRate,
    resampled,
    steps,
    transparent: !resampled && !steps.length,
    bits: meta?.tech?.bitDepth || 0,
    channels: meta?.tech?.channels || 0,
    codec: meta?.tech?.codec || '',
  };
}
