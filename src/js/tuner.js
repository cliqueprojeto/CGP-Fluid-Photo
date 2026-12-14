// Afinador por cordas: escuta o microfone, mostra nota, cents e corda; toca o som de referência
// de cada corda (violão, guitarra ou diapasão) sintetizado na hora, sem arquivos.
import { t } from './i18n.js';
import { h, iconEl, btn, modal, toast } from './ui.js';

const NOTES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const FLAT = { Db: 'C#', Eb: 'D#', Gb: 'F#', Ab: 'G#', Bb: 'A#' };
export const midiOf = (n) => {
  const m = /^([A-G](?:#|b)?)(-?\d)$/.exec(n);
  if (!m) return 69;
  const name = FLAT[m[1]] || m[1];
  return NOTES.indexOf(name) + (Number(m[2]) + 1) * 12;
};
export const freqOf = (midi, a4 = 440) => a4 * 2 ** ((midi - 69) / 12);
const nameOf = (midi) => `${NOTES[((midi % 12) + 12) % 12]}${Math.floor(midi / 12) - 1}`;

// Instrumentos e afinações (cordas da mais grave para a mais aguda).
export const INSTRUMENTS = {
  guitar: { tunings: {
    standard: ['E2', 'A2', 'D3', 'G3', 'B3', 'E4'],
    dropD: ['D2', 'A2', 'D3', 'G3', 'B3', 'E4'],
    halfDown: ['Eb2', 'Ab2', 'Db3', 'Gb3', 'Bb3', 'Eb4'],
    fullDown: ['D2', 'G2', 'C3', 'F3', 'A3', 'D4'],
    dadgad: ['D2', 'A2', 'D3', 'G3', 'A3', 'D4'],
    openG: ['D2', 'G2', 'D3', 'G3', 'B3', 'D4'],
    openE: ['E2', 'B2', 'E3', 'G#3', 'B3', 'E4'],
  } },
  bass: { tunings: { standard: ['E1', 'A1', 'D2', 'G2'], five: ['B0', 'E1', 'A1', 'D2', 'G2'], dropD: ['D1', 'A1', 'D2', 'G2'] } },
  ukulele: { tunings: { standard: ['G4', 'C4', 'E4', 'A4'], low: ['G3', 'C4', 'E4', 'A4'] } },
  cavaquinho: { tunings: { standard: ['D4', 'G4', 'B4', 'D5'], dgbe: ['D4', 'G4', 'B4', 'E5'] } },
  violin: { tunings: { standard: ['G3', 'D4', 'A4', 'E5'] } },
};
export const SOUNDS = ['acoustic', 'electric', 'fork'];

// ---------- detecção de altura (autocorrelação normalizada, estilo McLeod) ----------
export function detectPitch(buf, sr) {
  const n = buf.length;
  // remove o nível contínuo (DC) para os cruzamentos por zero funcionarem
  let mean = 0;
  for (let i = 0; i < n; i++) mean += buf[i];
  mean /= n;
  if (Math.abs(mean) > 1e-6) { const c = new Float32Array(n); for (let i = 0; i < n; i++) c[i] = buf[i] - mean; buf = c; }
  let rms = 0;
  for (let i = 0; i < n; i++) rms += buf[i] * buf[i];
  rms = Math.sqrt(rms / n);
  if (rms < 0.006) return { freq: 0, clarity: 0, rms };
  const minLag = Math.floor(sr / 1400), maxLag = Math.min(Math.floor(sr / 28), Math.floor(n / 2));
  const nsdf = new Float32Array(maxLag + 2);
  for (let lag = minLag; lag <= maxLag + 1; lag++) {
    let acf = 0, m = 0;
    for (let i = 0, e = n - lag; i < e; i++) { const a = buf[i], b = buf[i + lag]; acf += a * b; m += a * a + b * b; }
    nsdf[lag] = m > 0 ? (2 * acf) / m : 0;
  }
  // picos positivos entre cruzamentos por zero; escolhe o primeiro ≥ 0,9 × maior pico
  const peaks = [];
  let lag = minLag;
  while (lag <= maxLag && nsdf[lag] > 0) lag++;
  for (; lag <= maxLag; lag++) {
    if (nsdf[lag] > 0 && nsdf[lag] >= nsdf[lag - 1] && nsdf[lag] >= nsdf[lag + 1]) {
      let best = lag;
      while (lag <= maxLag && nsdf[lag] > 0) { if (nsdf[lag] > nsdf[best]) best = lag; lag++; }
      peaks.push(best);
    }
  }
  if (!peaks.length) return { freq: 0, clarity: 0, rms };
  const top = Math.max(...peaks.map((p) => nsdf[p]));
  const p = peaks.find((q) => nsdf[q] >= top * 0.9);
  const a = nsdf[p - 1], b = nsdf[p], c = nsdf[p + 1];
  const den = a - 2 * b + c;
  const shift = den ? (0.5 * (a - c)) / den : 0;
  return { freq: sr / (p + shift), clarity: b, rms };
}

// ---------- sons de referência ----------
// Corda dedilhada (Karplus-Strong com atraso fracionário: afinação exata) e diapasão.
export function renderTone(kind, freq, sr = 48000) {
  const dur = kind === 'fork' ? 4 : kind === 'electric' ? 3.5 : 3;
  const len = Math.floor(sr * dur);
  const y = new Float32Array(len);
  if (kind === 'fork') {
    for (let i = 0; i < len; i++) {
      const tt = i / sr;
      const env = Math.min(1, tt / 0.004) * Math.exp(-tt * 0.9);
      const clang = Math.exp(-tt * 28) * 0.12 * Math.sin(2 * Math.PI * freq * 6.27 * tt);
      y[i] = 0.55 * env * Math.sin(2 * Math.PI * freq * tt) + clang;
    }
    return y;
  }
  const D = sr / freq - 0.5; // o filtro de média soma meio período de amostra
  const P = Math.max(2, Math.ceil(D) + 2);
  const decay = kind === 'electric' ? 0.9985 : 0.9965 - Math.min(0.004, freq / 400000);
  // excitação: ruído suavizado (violão: mais macio; guitarra: mais brilhante)
  let s = 0x1234567;
  const rnd = () => { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; return ((s >>> 0) / 4294967296) * 2 - 1; };
  const smooth = kind === 'electric' ? 0.25 : 0.6;
  let prev = 0;
  for (let i = 0; i < P; i++) { const r = rnd(); prev = prev * smooth + r * (1 - smooth); y[i] = prev * 0.8; }
  const Y = (x) => { const i = Math.floor(x); const f = x - i; return i < 0 ? 0 : (1 - f) * y[i] + f * y[i + 1]; };
  for (let n = P; n < len; n++) y[n] = decay * 0.5 * (Y(n - D) + Y(n - D - 1));
  // sem nível contínuo (DC); violão: timbre mais quente; guitarra: saturação suave
  let px = 0, py = 0;
  for (let n = 0; n < len; n++) { const v = y[n] - px + 0.995 * py; px = y[n]; py = v; y[n] = v; }
  if (kind === 'electric') for (let n = 0; n < len; n++) y[n] = Math.tanh(y[n] * 2.2) * 0.6;
  else { let lp = 0; const k = Math.min(0.9, 0.25 + 2600 / sr); for (let n = 0; n < len; n++) { lp += (y[n] - lp) * k; y[n] = y[n] * 0.35 + lp * 0.65; } }
  // fade final e normalização
  let mx = 0;
  for (let n = 0; n < len; n++) mx = Math.max(mx, Math.abs(y[n]));
  const g = mx ? 0.7 / mx : 1;
  for (let n = 0; n < len; n++) y[n] *= g * Math.min(1, (len - n) / (sr * 0.2));
  return y;
}

let ctx = null;
let current = null;
function playTone(kind, freq) {
  ctx = ctx || new (window.AudioContext || window.webkitAudioContext)();
  ctx.resume?.();
  try { current?.stop(); } catch { /* ok */ }
  const data = renderTone(kind, freq, ctx.sampleRate);
  const b = ctx.createBuffer(1, data.length, ctx.sampleRate);
  b.copyToChannel(data, 0);
  const src = ctx.createBufferSource();
  src.buffer = b;
  src.connect(ctx.destination);
  src.start();
  current = src;
}

// ---------- janela ----------
const PREF = 'gcp-tuner';
const loadPrefs = () => { try { return { inst: 'guitar', tuning: 'standard', a4: 440, sound: 'acoustic', auto: true, ...JSON.parse(localStorage.getItem(PREF) || '{}') }; } catch { return { inst: 'guitar', tuning: 'standard', a4: 440, sound: 'acoustic', auto: true }; } };

export function openTuner({ onStart } = {}) {
  const pr = loadPrefs();
  if (!INSTRUMENTS[pr.inst]) pr.inst = 'guitar';
  if (!INSTRUMENTS[pr.inst].tunings[pr.tuning]) pr.tuning = 'standard';
  const save = () => { try { localStorage.setItem(PREF, JSON.stringify(pr)); } catch { /* ok */ } };
  let stream = null, actx = null, an = null, raf = 0, target = 0, tuned = new Set(), hold = { i: -1, since: 0 };
  const hist = [];

  const strings = () => INSTRUMENTS[pr.inst].tunings[pr.tuning].map((n) => midiOf(n));
  const noteEl = h('div', { class: 'tun-note' }, '—');
  const centsEl = h('div', { class: 'tun-cents muted' }, t('tun_play_string'));
  const hzEl = h('div', { class: 'tun-hz muted small' }, '');
  const gauge = h('canvas', { class: 'tun-gauge', width: 520, height: 230 });
  const strRow = h('div', { class: 'tun-strings' });
  const micBtn = btn(t('tun_start'), 'mic', () => (stream ? stop() : start()), 'primary sm');
  const sel = (opts, val, on) => h('select', { class: 'sel sm', onchange: (e) => on(e.target.value) }, opts.map(([v, l]) => h('option', { value: v, selected: v === val }, l)));

  const drawGauge = (cents, active) => {
    const x = gauge.getContext('2d'), W = gauge.width, H = gauge.height, cx = W / 2, cy = H - 20, R = H - 45;
    x.clearRect(0, 0, W, H);
    x.lineCap = 'round';
    for (let c = -50; c <= 50; c += 5) {
      const a = Math.PI * (1 + (c + 50) / 100);
      const big = c % 25 === 0;
      x.strokeStyle = Math.abs(c) <= 5 ? '#22c55e' : 'rgba(150,160,180,.55)';
      x.lineWidth = big ? 4 : 2;
      x.beginPath(); x.moveTo(cx + Math.cos(a) * (R - (big ? 22 : 12)), cy + Math.sin(a) * (R - (big ? 22 : 12))); x.lineTo(cx + Math.cos(a) * R, cy + Math.sin(a) * R); x.stroke();
    }
    x.fillStyle = 'rgba(150,160,180,.8)'; x.font = '600 15px system-ui'; x.textAlign = 'center';
    x.fillText('-50', cx - R + 16, cy - 4); x.fillText('+50', cx + R - 16, cy - 4); x.fillText('0', cx, cy - R + 40);
    if (!active) return;
    const cc = Math.max(-50, Math.min(50, cents));
    const a = Math.PI * (1 + (cc + 50) / 100);
    const ok = Math.abs(cents) <= 5;
    x.strokeStyle = ok ? '#22c55e' : Math.abs(cents) <= 15 ? '#facc15' : '#ef4444';
    x.lineWidth = 6;
    x.beginPath(); x.moveTo(cx, cy); x.lineTo(cx + Math.cos(a) * (R - 6), cy + Math.sin(a) * (R - 6)); x.stroke();
    x.fillStyle = x.strokeStyle; x.beginPath(); x.arc(cx, cy, 10, 0, Math.PI * 2); x.fill();
  };

  const renderStrings = (activeIdx = -1) => {
    const list = strings();
    strRow.replaceChildren(...list.map((m, i) => h('button', {
      class: `tun-str ${i === target - 1 ? 'target' : ''} ${i === activeIdx ? 'on' : ''} ${tuned.has(i) ? 'ok' : ''}`, type: 'button',
      title: `${t('tun_string_n', list.length - i)} · ${freqOf(m, pr.a4).toFixed(1)} Hz — ${t('tun_click_ref')}`,
      onclick: () => { target = pr.auto ? 0 : i + 1; playTone(pr.sound, freqOf(m, pr.a4)); renderStrings(i); },
    }, h('small', { class: 'muted' }, `${list.length - i}ª`), h('b', {}, nameOf(m).replace(/-?\d+$/, '')), tuned.has(i) ? iconEl('check', 12) : h('small', { class: 'muted' }, nameOf(m).replace(/^\D+/, '')))));
  };

  const tick = () => {
    raf = requestAnimationFrame(tick);
    if (!an) return;
    const buf = new Float32Array(an.fftSize);
    an.getFloatTimeDomainData(buf);
    const r = detectPitch(buf, actx.sampleRate);
    if (!r.freq || r.clarity < 0.82 || r.freq < 25 || r.freq > 1500) {
      if (hist.length) hist.shift();
      if (!hist.length) { drawGauge(0, false); centsEl.textContent = t('tun_play_string'); noteEl.classList.remove('ok'); }
      return;
    }
    hist.push(r.freq); if (hist.length > 5) hist.shift();
    const f = hist.slice().sort((a, b) => a - b)[Math.floor(hist.length / 2)];
    const list = strings();
    // corda alvo: escolhida (manual) ou a mais próxima (automático)
    let idx = target - 1;
    if (pr.auto || idx < 0) {
      let best = 1e9;
      list.forEach((m, i) => { const d = Math.abs(1200 * Math.log2(f / freqOf(m, pr.a4))); if (d < best) { best = d; idx = i; } });
    }
    const nearest = Math.round(69 + 12 * Math.log2(f / pr.a4));
    // Longe de qualquer corda (automático): vira afinador cromático pela nota mais próxima.
    const chromatic = pr.auto && Math.abs(1200 * Math.log2(f / freqOf(list[idx], pr.a4))) > 150;
    const tm = chromatic ? nearest : list[idx];
    const cents = 1200 * Math.log2(f / freqOf(tm, pr.a4));
    if (chromatic) idx = -1;
    noteEl.textContent = nameOf(nearest).replace(/-?\d+$/, '');
    noteEl.classList.toggle('ok', Math.abs(cents) <= 5);
    centsEl.textContent = Math.abs(cents) <= 5 ? t('tun_in_tune') : cents < 0 ? t('tun_tighten', Math.round(-cents)) : t('tun_loosen', Math.round(cents));
    hzEl.textContent = `${f.toFixed(1)} Hz · ${chromatic ? `${t('tun_chromatic')} (${nameOf(tm)})` : `${t('tun_string_n', list.length - idx)} (${nameOf(tm)})`} · ${cents > 0 ? '+' : ''}${cents.toFixed(0)} ¢`;
    drawGauge(cents, true);
    const now = performance.now();
    if (idx < 0) { if (strRow.querySelector('.on')) renderStrings(-1); return; }
    if (Math.abs(cents) <= 5) { if (hold.i !== idx) hold = { i: idx, since: now }; else if (now - hold.since > 700 && !tuned.has(idx)) { tuned.add(idx); renderStrings(idx); return; } }
    else hold = { i: -1, since: 0 };
    if (strRow.querySelector('.on') !== strRow.children[idx]) renderStrings(idx);
  };

  const start = async () => {
    try {
      onStart?.();
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
      actx = new (window.AudioContext || window.webkitAudioContext)();
      const src = actx.createMediaStreamSource(stream);
      const hp = actx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 25;
      an = actx.createAnalyser(); an.fftSize = 4096;
      src.connect(hp).connect(an);
      micBtn.lastElementChild.textContent = t('tun_stop');
      micBtn.classList.remove('primary');
      raf = requestAnimationFrame(tick);
    } catch (err) {
      stream = null;
      toast(t('tun_mic_fail'), 'error', 6000);
    }
  };
  const stop = () => {
    cancelAnimationFrame(raf);
    stream?.getTracks().forEach((tr) => tr.stop());
    stream = null; an = null;
    actx?.close?.(); actx = null;
    micBtn.lastElementChild.textContent = t('tun_start');
    micBtn.classList.add('primary');
    drawGauge(0, false);
  };

  const tuningSel = () => sel(Object.keys(INSTRUMENTS[pr.inst].tunings).map((k) => [k, `${t(`tun_t_${k}`)} · ${INSTRUMENTS[pr.inst].tunings[k].map((n) => n.replace(/-?\d+$/, '')).join(' ')}`]), pr.tuning, (v) => { pr.tuning = v; tuned.clear(); target = 0; save(); renderStrings(); });
  let tuningBox = h('span', {}, tuningSel());
  const instSel = sel(Object.keys(INSTRUMENTS).map((k) => [k, t(`tun_i_${k}`)]), pr.inst, (v) => {
    pr.inst = v; pr.tuning = 'standard'; tuned.clear(); target = 0; save();
    tuningBox.replaceChildren(tuningSel()); renderStrings();
  });
  const soundSel = sel(SOUNDS.map((k) => [k, t(`tun_s_${k}`)]), pr.sound, (v) => { pr.sound = v; save(); });
  const a4 = h('input', { class: 'text sm tun-a4', style: { width: '80px', minWidth: '0', flex: 'none' }, type: 'number', min: 415, max: 466, step: 1, value: pr.a4, onchange: (e) => { pr.a4 = Math.max(415, Math.min(466, +e.target.value || 440)); e.target.value = pr.a4; save(); renderStrings(); } });
  const autoBtn = btn(t('tun_auto'), 'zap', () => { pr.auto = !pr.auto; target = 0; save(); autoBtn.classList.toggle('primary', pr.auto); autoBtn.classList.toggle('ghost', !pr.auto); renderStrings(); }, `${pr.auto ? 'primary' : 'ghost'} xs`, t('tun_auto_hint'));

  const body = h('div', { class: 'tun col gap' },
    h('div', { class: 'row gap-sm wrap tun-opts' },
      h('label', { class: 'small muted' }, t('tun_instrument')), instSel,
      h('label', { class: 'small muted' }, t('tun_tuning')), tuningBox),
    h('div', { class: 'tun-display' }, gauge, h('div', { class: 'tun-read' }, noteEl, centsEl, hzEl)),
    strRow,
    h('div', { class: 'row gap-sm wrap tun-opts' },
      micBtn, autoBtn,
      h('span', { class: 'grow' }),
      h('label', { class: 'small muted' }, t('tun_ref_sound')), soundSel,
      h('label', { class: 'small muted' }, 'A4 (Hz)'), a4,
      btn('A4', 'volume', () => playTone(pr.sound, pr.a4), 'ghost xs', t('tun_play_a4'))),
    h('small', { class: 'muted' }, t('tun_hint')));
  renderStrings();
  drawGauge(0, false);
  modal({ title: t('tun_title'), body, cls: 'tun-modal', onClose: () => { stop(); try { current?.stop(); } catch { /* ok */ } } });
  start();
}
