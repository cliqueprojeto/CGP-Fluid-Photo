// Modelo do Editor de Filmes: projeto, linha do tempo magnética, transições,
// trilhas de música/narração e o "Filme mágico". Funções puras (testáveis em Node).

export const ASPECTS = {
  '16:9': [16, 9],
  '9:16': [9, 16],
  '1:1': [1, 1],
  '4:5': [4, 5],
  '21:9': [21, 9],
};

import { TRANSITION_IDS } from './movie-fx.js';

export const TRANSITIONS = TRANSITION_IDS;
export const TITLE_STYLES = ['clean', 'bold', 'cinema', 'lower', 'neon', 'typewriter', 'minimal', 'credits'];
export const TITLE_BGS = ['night', 'sunset', 'ocean', 'forest', 'berry', 'gold', 'black', 'white'];

// Temas: aparência + transições + títulos + acabamento, num toque.
export const THEMES = {
  simple: { look: 'none', trans: 'cross', tdur: 0.7, title: 'clean', bg: 'night', letterbox: false, vignette: 0, grain: 0, font: 'sans', sound: 'pop' },
  cinema: { look: 'cinema', trans: 'cross', tdur: 1.1, title: 'cinema', bg: 'black', letterbox: true, vignette: 0.35, grain: 0.12, font: 'serif', sound: 'epic' },
  memories: { look: 'retro', trans: 'cross', tdur: 1.2, title: 'typewriter', bg: 'gold', letterbox: false, vignette: 0.45, grain: 0.22, font: 'mono', sound: 'lofi' },
  travel: { look: 'vivid', trans: 'push', tdur: 0.6, title: 'bold', bg: 'ocean', letterbox: false, vignette: 0.15, grain: 0, font: 'sans', sound: 'travel', mix: ['push', 'whip', 'slide', 'zoom'] },
  party: { look: 'neon', trans: 'zoom', tdur: 0.4, title: 'neon', bg: 'berry', letterbox: false, vignette: 0.2, grain: 0, font: 'sans', sound: 'pop', mix: ['zoom', 'flash', 'glitch', 'spin'] },
  classic: { look: 'bw', trans: 'black', tdur: 0.9, title: 'cinema', bg: 'black', letterbox: true, vignette: 0.5, grain: 0.3, font: 'serif', sound: 'documentary' },
  minimal: { look: 'cool', trans: 'wipe', tdur: 0.5, title: 'minimal', bg: 'white', letterbox: false, vignette: 0, grain: 0, font: 'sans', sound: 'ambient' },
  wedding: { look: 'dream', trans: 'cross', tdur: 1.3, title: 'cinema', bg: 'sunset', letterbox: false, vignette: 0.3, grain: 0.05, font: 'serif', sound: 'romantic', mix: ['cross', 'leak', 'heart', 'cross'] },
  sports: { look: 'vivid', trans: 'whip', tdur: 0.35, title: 'bold', bg: 'berry', letterbox: false, vignette: 0.1, grain: 0, font: 'sans', sound: 'sports', mix: ['whip', 'zoomBlur', 'flash', 'shake'] },
  documentary: { look: 'teal', trans: 'cross', tdur: 1, title: 'lower', bg: 'black', letterbox: true, vignette: 0.25, grain: 0.08, font: 'serif', sound: 'documentary' },
  nature: { look: 'warm', trans: 'cross', tdur: 1.4, title: 'minimal', bg: 'forest', letterbox: false, vignette: 0.2, grain: 0.04, font: 'sans', sound: 'ambient', mix: ['cross', 'blur', 'dissolve'] },
  kids: { look: 'vivid', trans: 'heart', tdur: 0.6, title: 'bold', bg: 'sunset', letterbox: false, vignette: 0, grain: 0, font: 'round', sound: 'cartoon', mix: ['heart', 'star', 'circle', 'slideUp'] },
  vintage: { look: 'sepia', trans: 'burn', tdur: 0.9, title: 'typewriter', bg: 'gold', letterbox: false, vignette: 0.5, grain: 0.35, font: 'mono', sound: 'lofi' },
  social: { look: 'vivid', trans: 'zoom', tdur: 0.3, title: 'neon', bg: 'berry', letterbox: false, vignette: 0.1, grain: 0, font: 'sans', sound: 'pop', mix: ['zoom', 'whip', 'glitch', 'slideUp', 'pushUp'] },
  epic: { look: 'drama', trans: 'black', tdur: 1, title: 'cinema', bg: 'black', letterbox: true, vignette: 0.4, grain: 0.15, font: 'serif', sound: 'epic', mix: ['black', 'flash', 'zoomBlur'] },
  horror: { look: 'drama', trans: 'glitch', tdur: 0.6, title: 'typewriter', bg: 'black', letterbox: true, vignette: 0.6, grain: 0.3, font: 'mono', sound: 'horror', mix: ['glitch', 'black', 'flash', 'shake'] },
  corporate: { look: 'cool', trans: 'slide', tdur: 0.6, title: 'lower', bg: 'ocean', letterbox: false, vignette: 0, grain: 0, font: 'sans', sound: 'corporate', mix: ['slide', 'push', 'wipe'] },
};

let seq = 1;
const uid = (p) => `${p}${Date.now().toString(36)}${(seq++).toString(36)}`;

export const newId = (p = 'c') => uid(p);
export const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
export const ease = (p) => (p < 0.5 ? 2 * p * p : 1 - ((-2 * p + 2) ** 2) / 2);

export function newProject(opts = {}) {
  return {
    v: 1,
    id: uid('p'),
    name: opts.name || '',
    aspect: opts.aspect || '16:9',
    theme: opts.theme || 'simple',
    look: 'none',
    letterbox: false,
    vignette: 0,
    grain: 0,
    font: 'sans',
    clips: [],
    audio: [],
    overlays: [],
    markers: [],
    duck: true,
    master: 100,
  };
}

export function makeClip(src = {}, opts = {}) {
  const kind = src.kind || (src.title ? 'title' : 'photo');
  const c = {
    id: uid('c'),
    kind,
    path: src.path || '',
    name: src.name || '',
    srcDur: Number(src.duration) || 0,
    in: 0,
    out: Number(src.duration) || 0,
    dur: kind === 'video' ? 0 : (opts.dur || (kind === 'title' ? 3 : 3.5)),
    speed: 1,
    volume: 100,
    muted: false,
    look: '',
    adj: { b: 0, c: 0, s: 0 },
    kb: kind === 'photo',
    fit: 'auto',
    text: null,
    bg: opts.bg || 'night',
    trans: { type: opts.trans || 'cross', dur: opts.tdur ?? 0.8 },
  };
  if (kind === 'video' && opts.maxLen && c.srcDur > opts.maxLen) {
    // Melhor trecho padrão: o meio do vídeo (evita o começo trêmulo e o fim).
    const mid = c.srcDur / 2;
    c.in = Math.max(0, mid - opts.maxLen / 2);
    c.out = Math.min(c.srcDur, c.in + opts.maxLen);
  }
  if (kind === 'title') c.text = { text: src.title || '', sub: src.sub || '', style: opts.style || 'clean', pos: 'center' };
  return c;
}

export function clipLen(c) {
  if (!c) return 0;
  if (c.kind === 'video') return Math.max(0.1, ((c.out || c.srcDur || 0.1) - (c.in || 0)) / (c.speed || 1));
  return Math.max(0.3, Number(c.dur) || 3);
}

/** Duração efetiva da transição entre o clipe i e o i+1 (0 se não houver). */
export function transDur(p, i) {
  const a = p.clips[i], b = p.clips[i + 1];
  if (!a || !b || !a.trans || a.trans.type === 'none') return 0;
  return clamp(Number(a.trans.dur) || 0, 0, Math.min(clipLen(a), clipLen(b)) * 0.45);
}

/** Posição de cada clipe na linha do tempo (transições sobrepõem clipes vizinhos). */
export function layout(p) {
  const out = [];
  let t = 0;
  for (let i = 0; i < p.clips.length; i++) {
    const c = p.clips[i];
    const len = clipLen(c);
    const start = t;
    const end = start + len;
    const tdIn = i > 0 ? transDur(p, i - 1) : 0;
    const tdOut = transDur(p, i);
    out.push({ i, clip: c, start, end, len, tdIn, tdOut, vStart: start + tdIn / 2, vEnd: end - tdOut / 2 });
    t = end - tdOut;
  }
  return out;
}

export function totalLength(p) {
  const L = layout(p);
  return L.length ? L[L.length - 1].end : 0;
}

/**
 * O que aparece no instante t: 1 camada, ou 2 durante uma transição
 * (from = clipe que sai, to = clipe que entra, prog 0..1).
 */
export function frameAt(p, t, L = layout(p)) {
  if (!L.length) return { layers: [], trans: null };
  t = clamp(t, 0, L[L.length - 1].end - 1e-6);
  const act = L.filter((s) => t >= s.start && t < s.end);
  const layers = act.map((s) => ({ ...s, local: t - s.start }));
  if (layers.length >= 2) {
    const [a, b] = layers;
    const td = a.tdOut || 1e-6;
    const prog = clamp((t - b.start) / td, 0, 1);
    return { layers: [a, b], trans: { type: a.clip.trans.type, prog, eased: ease(prog) } };
  }
  return { layers: layers.slice(0, 1), trans: null };
}

/** Índice do clipe "principal" no instante t (o que a agulha está sobre). */
export function clipIndexAt(p, t, L = layout(p)) {
  for (const s of L) if (t >= s.vStart && t < s.vEnd) return s.i;
  return L.length ? (t >= L[L.length - 1].vEnd ? L.length - 1 : 0) : -1;
}

/** Tempo de origem (no arquivo de vídeo) para um tempo local do clipe. */
export function sourceTime(c, local) {
  return clamp((c.in || 0) + local * (c.speed || 1), 0, Math.max(0, (c.srcDur || c.out || 0) - 0.03));
}

/** Divide o clipe sob a agulha. Retorna o índice do novo clipe ou -1. */
export function splitAt(p, t) {
  const L = layout(p);
  const i = clipIndexAt(p, t, L);
  if (i < 0) return -1;
  const s = L[i];
  const local = t - s.start;
  if (local < 0.25 || s.len - local < 0.25) return -1;
  const a = p.clips[i];
  const b = JSON.parse(JSON.stringify(a));
  b.id = uid('c');
  if (a.kind === 'video') {
    const cut = (a.in || 0) + local * (a.speed || 1);
    a.out = cut;
    b.in = cut;
  } else {
    b.dur = a.dur - local;
    a.dur = local;
    if (b.text && a.text) b.text = { ...a.text };
  }
  a.trans = { type: 'none', dur: a.trans?.dur ?? 0.8 };
  p.clips.splice(i + 1, 0, b);
  return i + 1;
}

export function moveClip(p, from, to) {
  if (from === to || from < 0 || from >= p.clips.length) return;
  const [c] = p.clips.splice(from, 1);
  p.clips.splice(clamp(to, 0, p.clips.length), 0, c);
}

export function duplicateClip(p, i) {
  const c = p.clips[i];
  if (!c) return -1;
  const d = JSON.parse(JSON.stringify(c));
  d.id = uid('c');
  p.clips.splice(i + 1, 0, d);
  return i + 1;
}

/** Ajusta a borda de um clipe (aparar). delta em segundos de linha do tempo. */
export function trimClip(c, edge, delta) {
  if (c.kind === 'video') {
    const d = delta * (c.speed || 1);
    const max = c.srcDur || c.out || 0;
    if (edge === 'start') c.in = clamp((c.in || 0) + d, 0, (c.out || max) - 0.2);
    else c.out = clamp((c.out || max) + d, (c.in || 0) + 0.2, max);
  } else {
    c.dur = clamp((Number(c.dur) || 3) + (edge === 'start' ? -delta : delta), 0.4, 120);
  }
}

export function applyTheme(p, id) {
  const th = THEMES[id] || THEMES.simple;
  p.theme = id;
  p.look = th.look;
  p.letterbox = th.letterbox;
  p.vignette = th.vignette;
  p.grain = th.grain;
  p.font = th.font;
  p.clips.forEach((c, i) => {
    c.trans = { type: th.mix ? th.mix[i % th.mix.length] : th.trans, dur: th.tdur };
    if (c.kind === 'title') { c.bg = th.bg; if (c.text) c.text.style = c.text.style === 'credits' ? 'credits' : th.title; }
    else if (c.text) c.text.style = th.title;
  });
}

// ---------- Trilhas de áudio (música e narração) ----------
export function makeAudio(src = {}, opts = {}) {
  return {
    id: uid('a'),
    kind: opts.kind || 'music',
    path: src.path || '',
    name: src.name || '',
    srcDur: Number(src.duration) || 0,
    start: Math.max(0, opts.start || 0),
    in: 0,
    len: Number(opts.len) || Number(src.duration) || 30,
    volume: opts.kind === 'voice' ? 100 : 80,
    fadeIn: opts.kind === 'voice' ? 0 : 1.5,
    fadeOut: opts.kind === 'voice' ? 0 : 2.5,
  };
}

/** Faz a música caber no filme (corta no fim com fade). */
export function fitAudio(p, a) {
  const total = totalLength(p);
  const avail = a.srcDur ? a.srcDur - a.in : Infinity;
  a.len = Math.max(0.5, Math.min(avail, total - a.start));
}

/** Ganho (0..1) de uma trilha no instante t, com fades e abaixamento automático. */
export function audioGainAt(p, a, t, ctx = {}) {
  const local = t - a.start;
  if (local < 0 || local >= a.len) return 0;
  let g = (a.volume ?? 80) / 100;
  if (a.fadeIn > 0 && local < a.fadeIn) g *= local / a.fadeIn;
  if (a.fadeOut > 0 && a.len - local < a.fadeOut) g *= (a.len - local) / a.fadeOut;
  if (a.kind === 'music' && p.duck) {
    const lvl = clamp(p.duckLevel ?? 0.25, 0.05, 0.9);
    // com análise: abaixa só enquanto alguém fala (0..1, já suavizado)
    if (ctx.speech != null) g *= 1 - (1 - lvl) * clamp(ctx.speech, 0, 1);
    else if (ctx.voice) g *= lvl;
    else if (ctx.clipAudio) g *= Math.min(1, lvl * 1.6);
  }
  if (a.gate && ctx.activity != null) g *= clamp(ctx.activity * 1.2, 0, 1);
  return clamp(g, 0, 1);
}

/** Ganho do som original de um clipe (com cruzamento suave nas transições). */
export function clipGainAt(c, layer, trans, role) {
  if (!c || c.kind !== 'video' || c.muted) return 0;
  let g = (c.volume ?? 100) / 100;
  if (trans) g *= role === 'from' ? 1 - trans.prog : trans.prog;
  return clamp(g, 0, 2);
}

// ---------- Filme mágico ----------
/**
 * Monta um filme a partir de fotos e vídeos: ordem cronológica, trechos
 * curtos dos vídeos, Ken Burns nas fotos, abertura e encerramento.
 */
export function magicMovie(items, opts = {}) {
  const p = newProject({ aspect: opts.aspect, theme: opts.theme || 'cinema', name: opts.title || '' });
  const th = THEMES[p.theme] || THEMES.simple;
  const sorted = [...items].filter((x) => x && (x.kind === 'video' || x.kind === 'photo'))
    .sort((a, b) => (Number(a.date) || 0) - (Number(b.date) || 0));
  const pace = opts.pace || 'medium';
  const photoDur = pace === 'fast' ? 2.2 : pace === 'slow' ? 4.5 : 3.2;
  const vidMax = pace === 'fast' ? 4 : pace === 'slow' ? 10 : 6;
  if (opts.title !== '' && opts.title != null) {
    p.clips.push(makeClip({ kind: 'title', title: opts.title, sub: opts.subtitle || '' }, { style: th.title, bg: th.bg, dur: 3.5, trans: th.trans, tdur: th.tdur }));
  }
  for (const it of sorted) {
    // vídeos com melhores momentos já escolhidos viram um clipe por trecho
    if (it.kind === 'video' && Array.isArray(it.segments) && it.segments.length) {
      for (const [a, b] of it.segments) {
        const c = makeClip(it, { trans: th.trans, tdur: th.tdur });
        c.in = a; c.out = b;
        p.clips.push(c);
      }
      continue;
    }
    const c = makeClip(it, { dur: it.kind === 'photo' ? (opts.photoDur || photoDur) : photoDur, maxLen: vidMax, trans: th.trans, tdur: th.tdur });
    p.clips.push(c);
  }
  if (opts.ending) {
    p.clips.push(makeClip({ kind: 'title', title: opts.ending, sub: opts.endingSub || '' }, { style: 'credits', bg: th.bg, dur: 4.5, trans: th.trans, tdur: th.tdur }));
  }
  applyTheme(p, p.theme);
  if (p.clips.length) p.clips[p.clips.length - 1].trans = { type: 'none', dur: th.tdur };
  return p;
}

/** Limpa referências inválidas ao carregar um projeto salvo. */
export function sanitizeProject(raw) {
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.clips)) return null;
  const p = { ...newProject(), ...raw };
  p.clips = raw.clips.filter((c) => c && (c.kind === 'title' || c.path)).map((c) => ({ ...makeClip({ kind: c.kind }), ...c, adj: { b: 0, c: 0, s: 0, ...(c.adj || {}) }, trans: { type: 'cross', dur: 0.8, ...(c.trans || {}) } }));
  p.audio = (Array.isArray(raw.audio) ? raw.audio : []).filter((a) => a && a.path);
  p.overlays = (Array.isArray(raw.overlays) ? raw.overlays : []).filter((o) => o && o.id && o.kind && Number.isFinite(o.start) && o.len > 0);
  p.markers = (Array.isArray(raw.markers) ? raw.markers : []).filter((m) => m && Number.isFinite(m.t)).map((m) => ({ t: m.t, name: String(m.name || ''), color: m.color || '' }));
  if (!ASPECTS[p.aspect]) p.aspect = '16:9';
  return p;
}

/** Tamanho de saída para uma altura-base (ex.: 720, 1080), sempre par. */
export function outputSize(aspect, base = 1080) {
  const [aw, ah] = ASPECTS[aspect] || ASPECTS['16:9'];
  const even = (n) => Math.max(2, Math.round(n / 2) * 2);
  if (aw >= ah) return { w: even((base * aw) / ah), h: even(base) };
  return { w: even(base), h: even((base * ah) / aw) };
}
