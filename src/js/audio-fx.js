// Processamento de áudio do Estúdio (sem dependências): edição, efeitos base,
// limpeza de voz e codificação WAV. Trabalha com { sr, ch: Float32Array[] }.
import { fftInPlace } from './karaoke-dsp.js';

export const dbToGain = (db) => Math.pow(10, db / 20);
export const gainToDb = (g) => (g > 0 ? 20 * Math.log10(g) : -Infinity);
export const length = (b) => (b.ch[0] ? b.ch[0].length : 0);
export const duration = (b) => length(b) / b.sr;
export const clone = (b) => ({ sr: b.sr, ch: b.ch.map((c) => c.slice()) });
export const fromAudioBuffer = (ab) => ({ sr: ab.sampleRate, ch: Array.from({ length: Math.min(2, ab.numberOfChannels) }, (_, i) => ab.getChannelData(i).slice()) });

function range(b, a, z) {
  const n = length(b);
  const s = Math.max(0, Math.min(n, Math.round(a ?? 0)));
  const e = Math.max(s, Math.min(n, Math.round(z ?? n)));
  return [s, e];
}
// Aplica fn(canalOriginal, início, fim) só no trecho [a, z) (ou no áudio todo).
function onRange(b, a, z, fn) {
  const [s, e] = range(b, a, z);
  const out = clone(b);
  out.ch.forEach((c, i) => fn(c, s, e, i));
  return out;
}

// ---------- edição ----------
export function slice(b, a, z) { const [s, e] = range(b, a, z); return { sr: b.sr, ch: b.ch.map((c) => c.slice(s, e)) }; }
export function cut(b, a, z) {
  const [s, e] = range(b, a, z);
  return { sr: b.sr, ch: b.ch.map((c) => { const o = new Float32Array(c.length - (e - s)); o.set(c.subarray(0, s)); o.set(c.subarray(e), s); return o; }) };
}
export function insert(b, at, clip) {
  const [s] = range(b, at, at);
  const src = matchChannels(clip, b.ch.length);
  return {
    sr: b.sr,
    ch: b.ch.map((c, i) => { const ins = src.ch[i]; const o = new Float32Array(c.length + ins.length); o.set(c.subarray(0, s)); o.set(ins, s); o.set(c.subarray(s), s + ins.length); return o; }),
  };
}
export function silenceClip(sr, seconds, channels = 1) { return { sr, ch: Array.from({ length: channels }, () => new Float32Array(Math.round(sr * seconds))) }; }
export function append(b, clip) { return insert(b, length(b), clip); }
export function silence(b, a, z) { return onRange(b, a, z, (c, s, e) => c.fill(0, s, e)); }
export function reverse(b, a, z) { return onRange(b, a, z, (c, s, e) => c.subarray(s, e).reverse()); }
export function gain(b, db, a, z) { const g = dbToGain(db); return onRange(b, a, z, (c, s, e) => { for (let i = s; i < e; i++) c[i] *= g; }); }

// Curva de fade com potência constante (soa natural na voz e na música).
export function fade(b, kind, a, z) {
  return onRange(b, a, z, (c, s, e) => {
    const n = Math.max(1, e - s);
    for (let i = s; i < e; i++) {
      const x = (i - s) / n;
      c[i] *= kind === 'in' ? Math.sin(x * Math.PI / 2) : Math.cos(x * Math.PI / 2);
    }
  });
}

export function peak(b, a, z) {
  const [s, e] = range(b, a, z);
  let p = 0;
  for (const c of b.ch) for (let i = s; i < e; i++) { const v = c[i] < 0 ? -c[i] : c[i]; if (v > p) p = v; }
  return p;
}
export function rms(b, a, z) {
  const [s, e] = range(b, a, z);
  let sum = 0, n = 0;
  for (const c of b.ch) for (let i = s; i < e; i++) { sum += c[i] * c[i]; n++; }
  return n ? Math.sqrt(sum / n) : 0;
}
export function normalize(b, targetDb = -1, a, z) {
  const p = peak(b, a, z);
  if (p < 1e-6) return clone(b);
  return gain(b, targetDb - gainToDb(p), a, z);
}

export function matchChannels(b, n) {
  if (b.ch.length === n) return b;
  if (n === 1) return toMono(b);
  return { sr: b.sr, ch: [b.ch[0].slice(), b.ch[0].slice()] };
}
export function toMono(b) {
  if (b.ch.length === 1) return clone(b);
  const n = length(b);
  const o = new Float32Array(n);
  for (let i = 0; i < n; i++) o[i] = (b.ch[0][i] + b.ch[1][i]) * 0.5;
  return { sr: b.sr, ch: [o] };
}
export const toStereo = (b) => matchChannels(b, 2);

// ---------- filtros (biquad do "Audio EQ Cookbook") ----------
function biquad(type, f, sr, q = 0.707, db = 0) {
  const w = 2 * Math.PI * Math.min(f, sr * 0.49) / sr;
  const cw = Math.cos(w), sw = Math.sin(w), al = sw / (2 * q), A = Math.pow(10, db / 40);
  let b0, b1, b2, a0, a1, a2;
  if (type === 'highpass') { b0 = (1 + cw) / 2; b1 = -(1 + cw); b2 = (1 + cw) / 2; a0 = 1 + al; a1 = -2 * cw; a2 = 1 - al; }
  else if (type === 'lowpass') { b0 = (1 - cw) / 2; b1 = 1 - cw; b2 = (1 - cw) / 2; a0 = 1 + al; a1 = -2 * cw; a2 = 1 - al; }
  else if (type === 'peaking') { b0 = 1 + al * A; b1 = -2 * cw; b2 = 1 - al * A; a0 = 1 + al / A; a1 = -2 * cw; a2 = 1 - al / A; }
  else if (type === 'lowshelf' || type === 'highshelf') {
    const sA = 2 * Math.sqrt(A) * al, s = type === 'lowshelf' ? 1 : -1;
    b0 = A * ((A + 1) - s * (A - 1) * cw + sA); b1 = s * 2 * A * ((A - 1) - s * (A + 1) * cw); b2 = A * ((A + 1) - s * (A - 1) * cw - sA);
    a0 = (A + 1) + s * (A - 1) * cw + sA; a1 = -s * 2 * ((A - 1) + s * (A + 1) * cw); a2 = (A + 1) + s * (A - 1) * cw - sA;
  }
  return [b0 / a0, b1 / a0, b2 / a0, a1 / a0, a2 / a0];
}
function runBiquad(c, s, e, k) {
  const [b0, b1, b2, a1, a2] = k;
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = s; i < e; i++) {
    const x = c[i];
    const y = b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
    x2 = x1; x1 = x; y2 = y1; y1 = y;
    c[i] = y;
  }
}
export function filter(b, type, freq, { q, db, a, z } = {}) {
  const k = biquad(type, freq, b.sr, q ?? 0.707, db ?? 0);
  return onRange(b, a, z, (c, s, e) => runBiquad(c, s, e, k));
}
export const highpass = (b, f = 80, a, z) => filter(b, 'highpass', f, { a, z });
export const lowpass = (b, f = 12000, a, z) => filter(b, 'lowpass', f, { a, z });

// ---------- dinâmica ----------
// Compressor com detector RMS ligado ao estéreo (não desloca a imagem) e ganho de compensação.
export function compress(b, { threshold = -20, ratio = 3, attack = 0.008, release = 0.15, makeup = 'auto', a, z } = {}) {
  const [s, e] = range(b, a, z);
  const out = clone(b);
  const at = Math.exp(-1 / (attack * b.sr)), rt = Math.exp(-1 / (release * b.sr));
  let env = 0;
  const mk = makeup === 'auto' ? Math.max(0, (-threshold) * (1 - 1 / ratio) * 0.5) : makeup;
  const g0 = dbToGain(mk);
  for (let i = s; i < e; i++) {
    let p = 0;
    for (const c of out.ch) { const v = c[i] * c[i]; if (v > p) p = v; }
    const coef = p > env ? at : rt;
    env = coef * env + (1 - coef) * p;
    const lvl = 10 * Math.log10(env + 1e-12);
    const over = lvl - threshold;
    const red = over > 0 ? over * (1 - 1 / ratio) : 0;
    const g = dbToGain(-red) * g0;
    for (const c of out.ch) c[i] *= g;
  }
  return limit(out, -0.3, a, z);
}
// Limitador simples (look-ahead curto) para nunca estourar.
export function limit(b, ceilingDb = -0.3, a, z) {
  const ceil = dbToGain(ceilingDb);
  const [s, e] = range(b, a, z);
  const out = clone(b);
  const look = Math.round(b.sr * 0.002), rel = Math.exp(-1 / (0.08 * b.sr));
  let g = 1;
  for (let i = s; i < e; i++) {
    let p = 0;
    const end = Math.min(e, i + look);
    for (const c of out.ch) for (let j = i; j < end; j += 4) { const v = Math.abs(c[j]); if (v > p) p = v; }
    const want = p > ceil ? ceil / p : 1;
    g = want < g ? want : rel * g + (1 - rel) * want;
    for (const c of out.ch) { let v = c[i] * g; if (v > ceil) v = ceil; else if (v < -ceil) v = -ceil; c[i] = v; }
  }
  return out;
}
// Nível de ruído de fundo (dBFS): percentil baixo dos picos em janelas de 20 ms.
export function noiseFloorDb(b, a, z) {
  const [s, e] = range(b, a, z);
  const w = Math.max(1, Math.round(b.sr * 0.02)), vals = [];
  for (let i = s; i < e; i += w) {
    let p = 0;
    for (const c of b.ch) for (let j = i; j < Math.min(e, i + w); j++) { const v = Math.abs(c[j]); if (v > p) p = v; }
    vals.push(p);
  }
  vals.sort((x, y) => x - y);
  return gainToDb(vals[Math.floor(vals.length * 0.1)] || 1e-6);
}
export function noiseGate(b, { threshold = 'auto', attack = 0.005, release = 0.12, floor = -30, a, z } = {}) {
  const [s, e] = range(b, a, z);
  const out = clone(b);
  if (threshold === 'auto') threshold = Math.min(-20, noiseFloorDb(b, a, z) + 8);
  const at = Math.exp(-1 / (attack * b.sr)), rt = Math.exp(-1 / (release * b.sr));
  const th = dbToGain(threshold), fl = dbToGain(floor);
  let env = 0, g = fl;
  for (let i = s; i < e; i++) {
    let p = 0;
    for (const c of out.ch) { const v = Math.abs(c[i]); if (v > p) p = v; }
    env = p > env ? p : rt * env + (1 - rt) * p;
    const want = env > th ? 1 : fl;
    g = want > g ? at * g + (1 - at) * want : rt * g + (1 - rt) * want;
    for (const c of out.ch) c[i] *= g;
  }
  return out;
}

// ---------- limpeza de ruído (espectral) ----------
// Estima o ruído de fundo por faixa de frequência (percentil baixo do espectro ao
// longo do tempo) e reduz o que estiver perto dele. Bom para chiado, ventilador
// e o ruído típico de áudios de WhatsApp.
export function denoise(b, { amount = 0.8, a, z } = {}) {
  const [s, e] = range(b, a, z);
  const out = clone(b);
  const N = 2048, hop = N / 4, half = N / 2;
  const win = new Float32Array(N);
  for (let i = 0; i < N; i++) win[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / N);
  const re = new Float32Array(N), im = new Float32Array(N);
  for (const c of out.ch) {
    const src = c.slice(s, e);
    const len = src.length;
    if (len < N) continue;
    const frames = Math.floor((len - N) / hop) + 1;
    // 1) perfil do ruído: 10º percentil da magnitude de cada faixa
    const stride = Math.max(1, Math.floor(frames / 400));
    const mags = [];
    for (let f = 0; f < frames; f += stride) {
      for (let i = 0; i < N; i++) { re[i] = src[f * hop + i] * win[i]; im[i] = 0; }
      fftInPlace(re, im);
      const m = new Float32Array(half + 1);
      for (let k = 0; k <= half; k++) m[k] = Math.hypot(re[k], im[k]);
      mags.push(m);
    }
    const noise = new Float32Array(half + 1);
    const col = new Float32Array(mags.length);
    for (let k = 0; k <= half; k++) {
      for (let f = 0; f < mags.length; f++) col[f] = mags[f][k];
      col.sort();
      noise[k] = col[Math.floor(col.length * 0.1)] || 0;
    }
    // 2) máscara suave (subtração espectral com piso) e suavização no tempo
    const acc = new Float32Array(len), wsum = new Float32Array(len);
    const prev = new Float32Array(half + 1).fill(1);
    const over = 1.5 + amount * 2, floorG = Math.max(0.05, 0.35 - amount * 0.3);
    for (let f = 0; f < frames; f++) {
      const o = f * hop;
      for (let i = 0; i < N; i++) { re[i] = src[o + i] * win[i]; im[i] = 0; }
      fftInPlace(re, im);
      for (let k = 0; k <= half; k++) {
        const m = Math.hypot(re[k], im[k]) + 1e-12;
        let g = Math.max(floorG, 1 - (over * noise[k]) / m);
        g = 0.6 * g + 0.4 * prev[k];
        prev[k] = g;
        re[k] *= g; im[k] *= g;
        if (k > 0 && k < half) { re[N - k] = re[k]; im[N - k] = -im[k]; }
      }
      fftInPlace(re, im, true);
      for (let i = 0; i < N; i++) { acc[o + i] += re[i] * win[i]; wsum[o + i] += win[i] * win[i]; }
    }
    for (let i = 0; i < len; i++) c[s + i] = wsum[i] > 1e-3 ? acc[i] / wsum[i] : src[i] * (wsum[i] > 0 ? 1 : floorG);
  }
  return out;
}

// ---------- cor e espaço ----------
export function voiceEnhance(b, a, z) {
  let o = filter(b, 'highpass', 85, { q: 0.707, a, z });
  o = filter(o, 'peaking', 250, { q: 1, db: -2.5, a, z });
  o = filter(o, 'peaking', 3200, { q: 0.9, db: 3, a, z });
  o = filter(o, 'highshelf', 10000, { q: 0.707, db: 1.5, a, z });
  o = compress(o, { threshold: -22, ratio: 3, a, z });
  return normalize(o, -1, a, z);
}
export const telephone = (b, a, z) => filter(filter(b, 'highpass', 400, { a, z }), 'lowpass', 3200, { a, z });
export const bassBoost = (b, a, z) => limit(filter(b, 'lowshelf', 120, { db: 5, a, z }), -0.3, a, z);

export function echo(b, { delay = 0.32, feedback = 0.35, mix = 0.35, a, z } = {}) {
  return onRange(b, a, z, (c, s, e) => {
    const d = Math.max(1, Math.round(delay * b.sr));
    const line = new Float32Array(d);
    let p = 0;
    for (let i = s; i < e; i++) {
      const dry = c[i], wet = line[p];
      line[p] = dry + wet * feedback;
      p = (p + 1) % d;
      c[i] = dry * (1 - mix * 0.5) + wet * mix;
    }
  });
}
// Reverberação tipo Freeverb (8 pentes + 4 passa-tudo), "size" de sala pequena a salão.
export function reverb(b, { size = 0.6, damp = 0.4, mix = 0.25, a, z } = {}) {
  const k = b.sr / 44100;
  const combs = [1116, 1188, 1277, 1356, 1422, 1491, 1557, 1617].map((n) => Math.round(n * k));
  const aps = [556, 441, 341, 225].map((n) => Math.round(n * k));
  const fb = 0.7 + size * 0.28;
  return onRange(b, a, z, (c, s, e, ci) => {
    const spread = ci ? Math.round(23 * k) : 0;
    const cb = combs.map((n) => ({ buf: new Float32Array(n + spread), p: 0, f: 0 }));
    const ab = aps.map((n) => ({ buf: new Float32Array(n + spread), p: 0 }));
    for (let i = s; i < e; i++) {
      const x = c[i] * 0.015;
      let y = 0;
      for (const m of cb) {
        const o = m.buf[m.p];
        m.f = o * (1 - damp) + m.f * damp;
        m.buf[m.p] = x + m.f * fb;
        m.p = (m.p + 1) % m.buf.length;
        y += o;
      }
      for (const m of ab) {
        const o = m.buf[m.p];
        m.buf[m.p] = y + o * 0.5;
        m.p = (m.p + 1) % m.buf.length;
        y = o - y;
      }
      c[i] = c[i] * (1 - mix * 0.6) + y * mix * 3;
    }
  });
}

// ---------- silêncios ----------
// Regiões de silêncio (em amostras) abaixo de thresholdDb por pelo menos minSec.
export function findSilences(b, { thresholdDb = -42, minSec = 0.6 } = {}) {
  const n = length(b), w = Math.round(b.sr * 0.02), th = dbToGain(thresholdDb);
  const out = [];
  let start = -1;
  for (let i = 0; i < n; i += w) {
    let p = 0;
    for (const c of b.ch) for (let j = i; j < Math.min(n, i + w); j++) { const v = Math.abs(c[j]); if (v > p) p = v; }
    if (p < th) { if (start < 0) start = i; }
    else if (start >= 0) { if (i - start >= minSec * b.sr) out.push([start, i]); start = -1; }
  }
  if (start >= 0 && n - start >= minSec * b.sr) out.push([start, n]);
  return out;
}
// Corta o silêncio do começo e do fim.
export function trimSilence(b, thresholdDb = -45) {
  const sil = findSilences(b, { thresholdDb, minSec: 0.05 });
  const n = length(b);
  let s = 0, e = n;
  const pad = Math.round(b.sr * 0.08);
  if (sil[0] && sil[0][0] === 0) s = Math.max(0, sil[0][1] - pad);
  const last = sil[sil.length - 1];
  if (last && last[1] >= n - Math.round(b.sr * 0.02)) e = Math.min(n, last[0] + pad);
  return e > s ? slice(b, s, e) : clone(b);
}
// Encurta pausas longas (mantém "keep" segundos de cada uma), com micro-fades.
export function shortenPauses(b, { thresholdDb = -42, minSec = 0.9, keep = 0.35 } = {}) {
  const sil = findSilences(b, { thresholdDb, minSec });
  if (!sil.length) return clone(b);
  const half = Math.round(keep * b.sr / 2);
  let out = clone(b);
  for (let i = sil.length - 1; i >= 0; i--) {
    const [s, e] = sil[i];
    const a = s + half, z = e - half;
    if (z > a) out = cut(out, a, z);
  }
  return out;
}

// ---------- conversões ----------
// Reamostragem com interpolação sinc janelada (boa para voz e transcrição).
export function resample(b, sr2) {
  if (b.sr === sr2) return clone(b);
  const ratio = sr2 / b.sr, n2 = Math.floor(length(b) * ratio);
  const cutoff = Math.min(1, ratio) * 0.95, taps = 16;
  return {
    sr: sr2,
    ch: b.ch.map((c) => {
      const o = new Float32Array(n2);
      for (let i = 0; i < n2; i++) {
        const x = i / ratio, x0 = Math.floor(x);
        let acc = 0, ws = 0;
        for (let k = x0 - taps + 1; k <= x0 + taps; k++) {
          if (k < 0 || k >= c.length) continue;
          const d = (x - k) * cutoff;
          const sinc = d === 0 ? 1 : Math.sin(Math.PI * d) / (Math.PI * d);
          const wv = 0.5 + 0.5 * Math.cos(Math.PI * (x - k) / taps);
          const wgt = sinc * wv;
          acc += c[k] * wgt; ws += wgt;
        }
        o[i] = ws ? acc / ws : 0;
      }
      return o;
    }),
  };
}

export function encodeWav(b, bits = 16) {
  const nc = b.ch.length, n = length(b), bytes = bits / 8;
  const fmt = bits === 32 ? 3 : 1;
  const buf = new ArrayBuffer(44 + n * nc * bytes);
  const v = new DataView(buf);
  const w = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  w(0, 'RIFF'); v.setUint32(4, 36 + n * nc * bytes, true); w(8, 'WAVE'); w(12, 'fmt ');
  v.setUint32(16, 16, true); v.setUint16(20, fmt, true); v.setUint16(22, nc, true); v.setUint32(24, b.sr, true);
  v.setUint32(28, b.sr * nc * bytes, true); v.setUint16(32, nc * bytes, true); v.setUint16(34, bits, true);
  w(36, 'data'); v.setUint32(40, n * nc * bytes, true);
  let o = 44;
  // Pontilhamento TPDF leve ao reduzir para 16 bits.
  const dither = bits === 16 ? 1 / 32768 : 0;
  for (let i = 0; i < n; i++) {
    for (let c = 0; c < nc; c++) {
      let x = b.ch[c][i];
      if (bits === 32) { v.setFloat32(o, x, true); o += 4; continue; }
      if (dither) x += (Math.random() - Math.random()) * dither;
      x = x < -1 ? -1 : x > 1 ? 1 : x;
      if (bits === 24) { const s = Math.round(x * 8388607); v.setUint8(o, s & 255); v.setUint8(o + 1, (s >> 8) & 255); v.setUint8(o + 2, (s >> 16) & 255); o += 3; }
      else { v.setInt16(o, Math.round(x * 32767), true); o += 2; }
    }
  }
  return new Uint8Array(buf);
}

// Pares (mín, máx) por coluna para desenhar a forma de onda.
export function peaks(b, from, to, columns) {
  const out = new Float32Array(columns * 2);
  const n = length(b);
  const span = (to - from) / columns;
  for (let x = 0; x < columns; x++) {
    const s = Math.max(0, Math.floor(from + x * span)), e = Math.min(n, Math.max(s + 1, Math.floor(from + (x + 1) * span)));
    let mn = 0, mx = 0;
    const step = Math.max(1, Math.floor((e - s) / 400));
    for (const c of b.ch) for (let i = s; i < e; i += step) { const v = c[i]; if (v < mn) mn = v; if (v > mx) mx = v; }
    out[x * 2] = mn; out[x * 2 + 1] = mx;
  }
  return out;
}

export const fmtClock = (sec, cs = true) => {
  const s = Math.max(0, sec);
  const hh = Math.floor(s / 3600), mm = Math.floor(s / 60) % 60, ss = Math.floor(s) % 60, c = Math.floor((s % 1) * 100);
  const base = `${hh ? `${hh}:` : ''}${String(mm).padStart(hh ? 2 : 1, '0')}:${String(ss).padStart(2, '0')}`;
  return cs ? `${base}.${String(c).padStart(2, '0')}` : base;
};
