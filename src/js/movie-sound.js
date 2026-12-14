// Banco de sons do Editor de Filmes: efeitos sonoros e trilhas de fundo sintetizados
// no próprio aparelho (sem arquivos externos, livres para qualquer uso). Gera WAV.

const SR = 44100;

export const SFX = ['whoosh', 'riser', 'pop', 'click', 'ding', 'chime', 'boing', 'impact', 'shutter', 'typing', 'notify', 'glitch', 'heartbeat', 'applause', 'drumroll', 'tada', 'laser', 'coin', 'fail', 'wind', 'swipe', 'bubble', 'alarm', 'thunder'];
export const BEDS = ['news', 'sports', 'education', 'pop', 'documentary', 'epic', 'horror', 'cartoon', 'travel', 'romantic', 'gaming', 'podcast', 'corporate', 'lofi', 'ambient', 'suspense'];

// ---------- utilidades ----------
const midi = (n) => 440 * Math.pow(2, (n - 69) / 12);
let noiseBuf = null;
function noise(ctx) {
  if (noiseBuf && noiseBuf.sampleRate === ctx.sampleRate) return noiseBuf;
  const b = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
  const d = b.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  noiseBuf = b;
  return b;
}
function env(ctx, t0, a, peak, d, end = 0.0001, dest) {
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), t0 + Math.max(0.002, a));
  g.gain.exponentialRampToValueAtTime(end, t0 + a + Math.max(0.01, d));
  g.connect(dest);
  return g;
}
function tone(ctx, dest, { type = 'sine', f, f2, t0, a = 0.005, d = 0.3, peak = 0.4, detune = 0, pan = 0 }) {
  const o = ctx.createOscillator();
  o.type = type;
  o.frequency.setValueAtTime(f, t0);
  if (f2) o.frequency.exponentialRampToValueAtTime(Math.max(1, f2), t0 + a + d);
  o.detune.value = detune;
  let out = dest;
  if (pan && ctx.createStereoPanner) { const p = ctx.createStereoPanner(); p.pan.value = pan; p.connect(dest); out = p; }
  const g = env(ctx, t0, a, peak, d, 0.0001, out);
  o.connect(g);
  o.start(t0);
  o.stop(t0 + a + d + 0.05);
  return o;
}
function hiss(ctx, dest, { t0, a = 0.003, d = 0.1, peak = 0.4, type = 'bandpass', f = 2000, f2, q = 1, rate = 1 }) {
  const s = ctx.createBufferSource();
  s.buffer = noise(ctx);
  s.playbackRate.value = rate;
  const fl = ctx.createBiquadFilter();
  fl.type = type; fl.Q.value = q;
  fl.frequency.setValueAtTime(f, t0);
  if (f2) fl.frequency.exponentialRampToValueAtTime(f2, t0 + a + d);
  const g = env(ctx, t0, a, peak, d, 0.0001, dest);
  s.connect(fl); fl.connect(g);
  s.start(t0, Math.random());
  s.stop(t0 + a + d + 0.05);
}
const kick = (ctx, dest, t0, v = 0.9) => tone(ctx, dest, { f: 150, f2: 40, t0, a: 0.002, d: 0.28, peak: v });
const snare = (ctx, dest, t0, v = 0.45) => { hiss(ctx, dest, { t0, d: 0.16, peak: v, f: 1800, q: 0.7 }); tone(ctx, dest, { f: 200, f2: 120, t0, d: 0.1, peak: v * 0.5, type: 'triangle' }); };
const hat = (ctx, dest, t0, v = 0.12, open = false) => hiss(ctx, dest, { t0, d: open ? 0.22 : 0.04, peak: v, type: 'highpass', f: 7000 });
const clap = (ctx, dest, t0, v = 0.35) => { for (let i = 0; i < 3; i++) hiss(ctx, dest, { t0: t0 + i * 0.011, d: i === 2 ? 0.14 : 0.02, peak: v, f: 1300, q: 1.4 }); };

// Reverberação simples (ruído decaindo) para dar espaço.
function reverb(ctx, seconds = 1.8, decay = 3) {
  const len = Math.floor(ctx.sampleRate * seconds);
  const b = ctx.createBuffer(2, len, ctx.sampleRate);
  for (let c = 0; c < 2; c++) { const d = b.getChannelData(c); for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, decay); }
  const cv = ctx.createConvolver(); cv.buffer = b;
  return cv;
}
function bus(ctx, wet = 0.25, revSec = 1.8) {
  const input = ctx.createGain();
  const comp = ctx.createDynamicsCompressor();
  comp.threshold.value = -14; comp.ratio.value = 3; comp.attack.value = 0.005; comp.release.value = 0.2;
  const master = ctx.createGain(); master.gain.value = 0.9;
  input.connect(comp);
  if (wet > 0) { const r = reverb(ctx, revSec); const w = ctx.createGain(); w.gain.value = wet; input.connect(r); r.connect(w); w.connect(comp); }
  comp.connect(master); master.connect(ctx.destination);
  return input;
}

// ---------- efeitos ----------
const SFX_DUR = { whoosh: 1, riser: 2.2, pop: 0.3, click: 0.15, ding: 1.6, chime: 1.8, boing: 0.9, impact: 2, shutter: 0.4, typing: 1.8, notify: 0.9, glitch: 0.8, heartbeat: 1.6, applause: 3, drumroll: 2.6, tada: 1.8, laser: 0.5, coin: 0.6, fail: 1.6, wind: 4, swipe: 0.5, bubble: 0.8, alarm: 2, thunder: 3.5 };
function sfxGraph(ctx, id) {
  const o = bus(ctx, ['ding', 'chime', 'tada', 'impact', 'thunder', 'riser'].includes(id) ? 0.3 : 0.1);
  const T = 0.01;
  switch (id) {
    case 'whoosh': hiss(ctx, o, { t0: T, a: 0.35, d: 0.5, peak: 0.8, f: 300, f2: 3500, q: 1.5 }); break;
    case 'riser': hiss(ctx, o, { t0: T, a: 1.9, d: 0.2, peak: 0.6, f: 200, f2: 9000, q: 2 }); tone(ctx, o, { type: 'sawtooth', f: 110, f2: 880, t0: T, a: 1.9, d: 0.2, peak: 0.12 }); break;
    case 'pop': tone(ctx, o, { f: 700, f2: 140, t0: T, d: 0.09, peak: 0.8 }); break;
    case 'click': hiss(ctx, o, { t0: T, d: 0.012, peak: 0.9, type: 'highpass', f: 3000 }); tone(ctx, o, { f: 2400, t0: T, d: 0.02, peak: 0.25, type: 'square' }); break;
    case 'ding': tone(ctx, o, { f: 1318, t0: T, d: 1.4, peak: 0.45 }); tone(ctx, o, { f: 2636, t0: T, d: 0.8, peak: 0.12 }); tone(ctx, o, { f: 3951, t0: T, d: 0.4, peak: 0.05 }); break;
    case 'chime': [72, 76, 79, 84].forEach((n, i) => tone(ctx, o, { f: midi(n), t0: T + i * 0.12, d: 1.2, peak: 0.3, pan: (i - 1.5) * 0.3 })); break;
    case 'boing': { const os = tone(ctx, o, { f: 180, f2: 420, t0: T, d: 0.7, peak: 0.6 }); const l = ctx.createOscillator(); l.frequency.value = 14; const lg = ctx.createGain(); lg.gain.value = 60; l.connect(lg); lg.connect(os.frequency); l.start(T); l.stop(T + 0.8); break; }
    case 'impact': tone(ctx, o, { f: 90, f2: 28, t0: T, d: 1.6, peak: 1 }); hiss(ctx, o, { t0: T, d: 0.9, peak: 0.6, type: 'lowpass', f: 1200, f2: 80 }); break;
    case 'shutter': hiss(ctx, o, { t0: T, d: 0.03, peak: 0.8, f: 2500 }); hiss(ctx, o, { t0: T + 0.12, d: 0.05, peak: 0.6, f: 1800 }); break;
    case 'typing': for (let i = 0, t = T; t < 1.6; i++) { hiss(ctx, o, { t0: t, d: 0.015, peak: 0.5 + Math.random() * 0.3, f: 2500 + Math.random() * 2500, q: 2 }); t += 0.06 + Math.random() * 0.12; } break;
    case 'notify': tone(ctx, o, { f: 880, t0: T, d: 0.25, peak: 0.4 }); tone(ctx, o, { f: 1320, t0: T + 0.14, d: 0.5, peak: 0.4 }); break;
    case 'glitch': for (let i = 0; i < 10; i++) tone(ctx, o, { type: 'square', f: 80 + Math.random() * 2000, t0: T + i * 0.06, d: 0.04, peak: 0.25 }); hiss(ctx, o, { t0: T + 0.2, d: 0.2, peak: 0.3, type: 'highpass', f: 4000 }); break;
    case 'heartbeat': [0, 0.22, 0.8, 1.02].forEach((d0, i) => tone(ctx, o, { f: 70, f2: 40, t0: T + d0, d: 0.18, peak: i % 2 ? 0.6 : 0.9 })); break;
    case 'applause': for (let i = 0; i < 260; i++) hiss(ctx, o, { t0: T + Math.random() * 2.6, d: 0.02 + Math.random() * 0.03, peak: 0.15 + Math.random() * 0.25, f: 900 + Math.random() * 2500, q: 1.2 }); break;
    case 'drumroll': { let t = T, gap = 0.09; while (t < 2.1) { snare(ctx, o, t, 0.18 + (t / 2.1) * 0.3); t += gap; gap = Math.max(0.035, gap * 0.96); } kick(ctx, o, 2.15, 1); hiss(ctx, o, { t0: 2.15, d: 0.4, peak: 0.4, type: 'highpass', f: 5000 }); break; }
    case 'tada': [60, 64, 67, 72].forEach((n) => { tone(ctx, o, { type: 'sawtooth', f: midi(n), t0: T, d: 0.12, peak: 0.12 }); tone(ctx, o, { type: 'sawtooth', f: midi(n), t0: T + 0.18, a: 0.02, d: 1.4, peak: 0.14 }); }); break;
    case 'laser': tone(ctx, o, { type: 'square', f: 1800, f2: 180, t0: T, d: 0.3, peak: 0.25 }); break;
    case 'coin': tone(ctx, o, { type: 'square', f: 988, t0: T, d: 0.08, peak: 0.2 }); tone(ctx, o, { type: 'square', f: 1319, t0: T + 0.08, d: 0.4, peak: 0.2 }); break;
    case 'fail': [63, 62, 61].forEach((n, i) => tone(ctx, o, { type: 'sawtooth', f: midi(n - 12), t0: T + i * 0.35, d: 0.3, peak: 0.2 })); tone(ctx, o, { type: 'sawtooth', f: midi(48), f2: midi(46), t0: T + 1.05, d: 0.5, peak: 0.2 }); break;
    case 'wind': hiss(ctx, o, { t0: T, a: 1.5, d: 2.3, peak: 0.5, type: 'bandpass', f: 400, f2: 900, q: 3, rate: 0.5 }); hiss(ctx, o, { t0: T + 0.8, a: 1, d: 2, peak: 0.3, type: 'bandpass', f: 700, f2: 300, q: 4, rate: 0.6 }); break;
    case 'swipe': hiss(ctx, o, { t0: T, a: 0.08, d: 0.2, peak: 0.6, f: 3000, f2: 900, q: 2 }); break;
    case 'bubble': for (let i = 0; i < 5; i++) tone(ctx, o, { f: 300 + i * 120, f2: 900 + i * 200, t0: T + i * 0.12, d: 0.08, peak: 0.35 }); break;
    case 'alarm': for (let i = 0; i < 8; i++) tone(ctx, o, { type: 'square', f: i % 2 ? 660 : 880, t0: T + i * 0.22, d: 0.2, peak: 0.15 }); break;
    case 'thunder': hiss(ctx, o, { t0: T, a: 0.05, d: 3.2, peak: 0.9, type: 'lowpass', f: 600, f2: 60, rate: 0.4 }); tone(ctx, o, { f: 55, f2: 30, t0: T, d: 2.5, peak: 0.6 }); break;
    default: break;
  }
}

// ---------- trilhas ----------
const PROG = { maj: [[0, 4, 7], [7, 11, 14], [9, 12, 16], [5, 9, 12]], min: [[9, 12, 16], [5, 9, 12], [0, 4, 7], [7, 11, 14]], epic: [[9, 12, 16], [5, 9, 12], [0, 4, 7], [7, 11, 14]], dark: [[0, 3, 7], [1, 5, 8], [0, 3, 7], [-1, 3, 6]] };
const STYLE = {
  news: { bpm: 120, prog: 'min', root: 57, drums: 'four', bass: 'pulse', lead: 'stab', pad: 0.05, wet: 0.2 },
  sports: { bpm: 140, prog: 'epic', root: 52, drums: 'rock', bass: 'eighth', lead: 'power', pad: 0.04, wet: 0.15 },
  education: { bpm: 108, prog: 'maj', root: 60, drums: 'light', bass: 'root', lead: 'pluck', pad: 0.06, wet: 0.25 },
  pop: { bpm: 118, prog: 'maj', root: 60, drums: 'pop', bass: 'eighth', lead: 'pluck', pad: 0.05, wet: 0.2 },
  documentary: { bpm: 70, prog: 'min', root: 50, drums: 'none', bass: 'long', lead: 'piano', pad: 0.12, wet: 0.45 },
  epic: { bpm: 90, prog: 'epic', root: 45, drums: 'taiko', bass: 'long', lead: 'brass', pad: 0.1, wet: 0.4 },
  horror: { bpm: 60, prog: 'dark', root: 38, drums: 'sparse', bass: 'drone', lead: 'cluster', pad: 0.1, wet: 0.6 },
  cartoon: { bpm: 150, prog: 'maj', root: 65, drums: 'bounce', bass: 'oompah', lead: 'square', pad: 0, wet: 0.1 },
  travel: { bpm: 100, prog: 'maj', root: 62, drums: 'shaker', bass: 'root', lead: 'uke', pad: 0.05, wet: 0.2 },
  romantic: { bpm: 72, prog: 'maj', root: 55, drums: 'none', bass: 'long', lead: 'piano', pad: 0.1, wet: 0.5 },
  gaming: { bpm: 130, prog: 'min', root: 57, drums: 'four', bass: 'chip', lead: 'chip', pad: 0, wet: 0.1 },
  podcast: { bpm: 88, prog: 'maj', root: 57, drums: 'lofi', bass: 'root', lead: 'piano', pad: 0.07, wet: 0.3 },
  corporate: { bpm: 112, prog: 'maj', root: 60, drums: 'light', bass: 'eighth', lead: 'pluck', pad: 0.07, wet: 0.25 },
  lofi: { bpm: 80, prog: 'min', root: 57, drums: 'lofi', bass: 'root', lead: 'piano', pad: 0.08, wet: 0.35, lp: 2200 },
  ambient: { bpm: 60, prog: 'maj', root: 48, drums: 'none', bass: 'none', lead: 'none', pad: 0.16, wet: 0.7 },
  suspense: { bpm: 96, prog: 'dark', root: 45, drums: 'tick', bass: 'pulse', lead: 'cluster', pad: 0.08, wet: 0.4 },
};
function bedGraph(ctx, id, dur) {
  const s = STYLE[id] || STYLE.pop;
  let o = bus(ctx, s.wet, 2.4);
  if (s.lp) { const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = s.lp; f.connect(o); o = f; }
  const beat = 60 / s.bpm;
  const bar = beat * 4;
  const prog = PROG[s.prog];
  const bars = Math.ceil(dur / bar);
  for (let b = 0; b < bars; b++) {
    const t0 = 0.02 + b * bar;
    const ch = prog[b % prog.length].map((n) => s.root + n);
    const last = b === bars - 1;
    // pad
    if (s.pad) ch.forEach((n, i) => { tone(ctx, o, { type: 'sawtooth', f: midi(n), t0, a: bar * 0.3, d: bar * 0.75, peak: s.pad * 0.5, detune: (i - 1) * 7, pan: (i - 1) * 0.4 }); tone(ctx, o, { type: 'triangle', f: midi(n + 12), t0, a: bar * 0.3, d: bar * 0.75, peak: s.pad * 0.6 }); });
    // baixo
    const bn = midi(ch[0] - 12);
    switch (s.bass) {
      case 'pulse': for (let i = 0; i < 8; i++) tone(ctx, o, { type: 'sawtooth', f: bn, t0: t0 + i * beat / 2, d: beat * 0.35, peak: 0.16 }); break;
      case 'eighth': for (let i = 0; i < 8; i++) tone(ctx, o, { type: 'triangle', f: i % 4 === 3 ? bn * 1.5 : bn, t0: t0 + i * beat / 2, d: beat * 0.4, peak: 0.3 }); break;
      case 'root': for (let i = 0; i < 4; i += 2) tone(ctx, o, { type: 'triangle', f: bn, t0: t0 + i * beat, d: beat * 1.6, peak: 0.3 }); break;
      case 'long': tone(ctx, o, { type: 'triangle', f: bn, t0, a: 0.1, d: bar * 0.95, peak: 0.3 }); break;
      case 'drone': tone(ctx, o, { type: 'sawtooth', f: bn / 2, t0, a: bar * 0.4, d: bar * 0.7, peak: 0.12 }); tone(ctx, o, { type: 'sine', f: bn / 2 * 1.06, t0, a: bar * 0.5, d: bar * 0.6, peak: 0.12 }); break;
      case 'oompah': for (let i = 0; i < 4; i++) tone(ctx, o, { type: 'triangle', f: i % 2 ? bn * 1.5 : bn, t0: t0 + i * beat, d: beat * 0.3, peak: 0.35 }); break;
      case 'chip': for (let i = 0; i < 8; i++) tone(ctx, o, { type: 'square', f: i % 2 ? bn * 2 : bn, t0: t0 + i * beat / 2, d: beat * 0.3, peak: 0.1 }); break;
      default: break;
    }
    // melodia / acompanhamento
    const arp = [...ch, ch[0] + 12, ch[1] + 12];
    switch (s.lead) {
      case 'pluck': for (let i = 0; i < 8; i++) tone(ctx, o, { type: 'triangle', f: midi(arp[(i * 2 + b) % arp.length] + 12), t0: t0 + i * beat / 2, d: beat * 0.6, peak: 0.12, pan: i % 2 ? 0.3 : -0.3 }); break;
      case 'uke': for (let i = 0; i < 8; i++) ch.forEach((n, k) => tone(ctx, o, { type: 'triangle', f: midi(n + 12), t0: t0 + i * beat / 2 + k * 0.012, d: beat * 0.4, peak: [0.1, 0.05, 0.08, 0.05, 0.1, 0.05, 0.08, 0.05][i] })); break;
      case 'piano': for (let i = 0; i < 4; i++) { const n = arp[(i + b) % arp.length] + 12; tone(ctx, o, { f: midi(n), t0: t0 + i * beat, d: beat * 2.2, peak: 0.16 }); tone(ctx, o, { f: midi(n) * 2, t0: t0 + i * beat, d: beat * 0.8, peak: 0.04 }); } break;
      case 'stab': [0, 1.5, 2.5].forEach((q) => ch.forEach((n) => tone(ctx, o, { type: 'sawtooth', f: midi(n + 12), t0: t0 + q * beat, d: beat * 0.25, peak: 0.06 }))); break;
      case 'power': ch.slice(0, 2).forEach((n) => { tone(ctx, o, { type: 'sawtooth', f: midi(n), t0, d: bar * 0.9, peak: 0.08, detune: -8 }); tone(ctx, o, { type: 'sawtooth', f: midi(n), t0, d: bar * 0.9, peak: 0.08, detune: 8 }); }); break;
      case 'brass': ch.forEach((n) => tone(ctx, o, { type: 'sawtooth', f: midi(n), t0: t0 + beat * 2, a: 0.15, d: beat * 1.8, peak: 0.07 })); break;
      case 'cluster': [0, 1, 6].forEach((d0, i) => tone(ctx, o, { type: 'sine', f: midi(ch[0] + 24 + d0), t0: t0 + i * beat * 1.3, a: beat, d: beat * 2, peak: 0.05 })); break;
      case 'square': for (let i = 0; i < 8; i++) if (i !== 3 && i !== 7) tone(ctx, o, { type: 'square', f: midi(arp[(i + b * 3) % arp.length] + 12), t0: t0 + i * beat / 2, d: beat * 0.3, peak: 0.06 }); break;
      case 'chip': for (let i = 0; i < 16; i++) tone(ctx, o, { type: 'square', f: midi(arp[i % arp.length] + 24), t0: t0 + i * beat / 4, d: beat * 0.2, peak: 0.04 }); break;
      default: break;
    }
    // bateria
    for (let i = 0; i < 4; i++) {
      const tb = t0 + i * beat;
      switch (s.drums) {
        case 'four': kick(ctx, o, tb); hat(ctx, o, tb + beat / 2); if (i % 2) clap(ctx, o, tb, 0.25); break;
        case 'rock': kick(ctx, o, tb); if (i === 2) kick(ctx, o, tb + beat / 2); if (i % 2) snare(ctx, o, tb, 0.5); hat(ctx, o, tb, 0.1); hat(ctx, o, tb + beat / 2, 0.08); break;
        case 'pop': if (i % 2 === 0) kick(ctx, o, tb, 0.8); if (i % 2) clap(ctx, o, tb, 0.3); hat(ctx, o, tb + beat / 2, 0.1); break;
        case 'light': if (i === 0 || i === 2) kick(ctx, o, tb, 0.5); hat(ctx, o, tb + beat / 2, 0.07); break;
        case 'lofi': if (i === 0 || i === 2) kick(ctx, o, tb, 0.6); if (i % 2) snare(ctx, o, tb, 0.2); hat(ctx, o, tb + beat * 0.55, 0.06); hat(ctx, o, tb, 0.05); break;
        case 'taiko': if (i === 0 || i === 3) { tone(ctx, o, { f: 90, f2: 45, t0: tb, d: 0.6, peak: 0.9 }); hiss(ctx, o, { t0: tb, d: 0.1, peak: 0.25, type: 'lowpass', f: 800 }); } break;
        case 'sparse': if (i === 0 && b % 2 === 0) tone(ctx, o, { f: 60, f2: 30, t0: tb, d: 1.2, peak: 0.7 }); break;
        case 'bounce': kick(ctx, o, tb, 0.5); hat(ctx, o, tb + beat / 2, 0.08); break;
        case 'shaker': for (let k = 0; k < 4; k++) hiss(ctx, o, { t0: tb + k * beat / 4, d: 0.05, peak: k % 2 ? 0.05 : 0.1, type: 'highpass', f: 5000 }); if (i === 0) kick(ctx, o, tb, 0.4); break;
        case 'tick': hat(ctx, o, tb, 0.08); hat(ctx, o, tb + beat / 2, 0.04); if (i === 0) kick(ctx, o, tb, 0.6); break;
        default: break;
      }
    }
    if (last) tone(ctx, o, { type: 'triangle', f: midi(s.root - 12), t0: t0 + bar, d: 2, peak: 0.3 });
  }
}

// ---------- renderização e WAV ----------
export function durationOf(kind, id, seconds) {
  if (kind === 'sfx') return SFX_DUR[id] || 1;
  const s = STYLE[id] || STYLE.pop;
  const bar = (60 / s.bpm) * 4;
  return Math.max(bar * 2, Math.ceil((seconds || 24) / bar) * bar) + 2;
}
export async function render(kind, id, seconds) {
  const dur = durationOf(kind, id, seconds);
  const ctx = new OfflineAudioContext(2, Math.ceil(SR * dur), SR);
  if (kind === 'sfx') sfxGraph(ctx, id); else bedGraph(ctx, id, dur - 2);
  return ctx.startRendering();
}
export function toWav(buf) {
  const ch = buf.numberOfChannels, n = buf.length;
  const out = new ArrayBuffer(44 + n * ch * 2);
  const dv = new DataView(out);
  const w = (o, s) => { for (let i = 0; i < s.length; i++) dv.setUint8(o + i, s.charCodeAt(i)); };
  w(0, 'RIFF'); dv.setUint32(4, 36 + n * ch * 2, true); w(8, 'WAVE'); w(12, 'fmt ');
  dv.setUint32(16, 16, true); dv.setUint16(20, 1, true); dv.setUint16(22, ch, true); dv.setUint32(24, buf.sampleRate, true);
  dv.setUint32(28, buf.sampleRate * ch * 2, true); dv.setUint16(32, ch * 2, true); dv.setUint16(34, 16, true); w(36, 'data'); dv.setUint32(40, n * ch * 2, true);
  const data = Array.from({ length: ch }, (_, c) => buf.getChannelData(c));
  let peak = 0;
  for (const d of data) for (let i = 0; i < n; i++) peak = Math.max(peak, Math.abs(d[i]));
  const g = peak > 0 ? Math.min(8, 0.89 / peak) : 1; // nível uniforme entre os sons
  let o = 44;
  for (let i = 0; i < n; i++) for (let c = 0; c < ch; c++) { const v = Math.max(-1, Math.min(1, data[c][i] * g)); dv.setInt16(o, v < 0 ? v * 0x8000 : v * 0x7fff, true); o += 2; }
  return new Uint8Array(out);
}

// Tocar uma prévia rápida (sem salvar).
let previewSrc = null, previewCtx = null;
export async function preview(kind, id) {
  stopPreview();
  const buf = await render(kind, id, kind === 'sfx' ? 0 : 10);
  previewCtx = previewCtx || new AudioContext();
  await previewCtx.resume?.();
  const s = previewCtx.createBufferSource();
  s.buffer = buf; s.connect(previewCtx.destination); s.start();
  previewSrc = s;
  return buf.duration;
}
export function stopPreview() { try { previewSrc?.stop(); } catch { /* já parou */ } previewSrc = null; }
