// Animação das camadas: cada objeto (texto, forma, seta, figurinha, imagem)
// pode ter uma animação própria, e a foto com as camadas vira GIF, WebP
// animado ou figurinha animada do WhatsApp.
//
// Cada animação devolve, para p de 0 a 1 (um ciclo), escala (s, sx, sy),
// giro (r), deslocamento (dx, dy em frações do tamanho do objeto), opacidade
// (a), revelação (reveal, de 0 a 1: texto letra a letra, seta crescendo) e
// matiz (hue, em graus). Ciclos fechados: o loop não dá pulo.
const TAU = Math.PI * 2;
const ease = (v) => 0.5 - 0.5 * Math.cos(Math.min(1, Math.max(0, v)) * Math.PI);
const easeOutBack = (v) => { const c = 1.7; const x = Math.min(1, Math.max(0, v)) - 1; return 1 + (c + 1) * x * x * x + c * x * x; };
const clamp01 = (v) => Math.min(1, Math.max(0, v));

// Entrada, pausa e saída suave dentro do mesmo ciclo.
const inHoldOut = (p, inn = 0.3, out = 0.12) => (p < inn ? p / inn : p > 1 - out ? (1 - p) / out : 1);

export const OBJ_ANIMS = {
  pulse: { secs: 1.2, f: (p) => ({ s: 1 + 0.08 * ease(0.5 - 0.5 * Math.cos(p * TAU)) }) },
  heartbeat: { secs: 1.1, f: (p) => { const b = (c, w) => Math.max(0, 1 - Math.abs(p - c) / w); return { s: 1 + 0.14 * Math.max(b(0.12, 0.1), b(0.34, 0.1) * 0.8) }; } },
  bounce: { secs: 1, f: (p) => { const y = Math.abs(Math.sin(p * Math.PI)); const sq = p < 0.08 || p > 0.92 ? 0.07 : 0; return { dy: -0.28 * y, sx: 1 + sq, sy: 1 - sq }; } },
  wiggle: { secs: 0.8, f: (p) => ({ r: 0.14 * Math.sin(p * TAU * 2) }) },
  swing: { secs: 1.4, f: (p) => ({ r: 0.22 * Math.sin(p * TAU), pivot: -0.5 }) },
  shake: { secs: 0.6, f: (p) => ({ dx: 0.05 * Math.sin(p * TAU * 4), dy: 0.025 * Math.sin(p * TAU * 3 + 1) }) },
  spin: { secs: 1.6, f: (p) => ({ r: p * TAU }) },
  float: { secs: 2, f: (p) => ({ dy: 0.1 * Math.sin(p * TAU), r: 0.04 * Math.sin(p * TAU + 1) }) },
  jelly: { secs: 1, f: (p) => { const v = Math.sin(p * TAU) * Math.exp(-((p * 3) % 1) * 0.5); return { sx: 1 + 0.12 * v, sy: 1 - 0.12 * v }; } },
  blink: { secs: 1.2, f: (p) => ({ a: p % 0.5 < 0.36 ? 1 : 0.1 }) },
  fade: { secs: 2, f: (p) => ({ a: 0.08 + 0.92 * ease(0.5 - 0.5 * Math.cos(p * TAU)) }) },
  pop: { secs: 2, f: (p) => { const k = p < 0.22 ? easeOutBack(p / 0.22) : 1; return { s: Math.max(0.001, k), a: p > 0.9 ? (1 - p) / 0.1 : clamp01(p / 0.08) }; } },
  zoom: { secs: 1.6, f: (p) => ({ s: p < 0.4 ? 0.3 + 0.7 * ease(p / 0.4) : 1, a: Math.min(1, p / 0.15) }) },
  slide: { secs: 2.4, f: (p) => { const k = inHoldOut(p); return { dx: -(1 - ease(Math.min(1, p / 0.3))) * 1.2, a: k }; } },
  rise: { secs: 2.4, f: (p) => { const k = inHoldOut(p); return { dy: (1 - ease(Math.min(1, p / 0.3))) * 0.9, a: k }; } },
  typewriter: { secs: 3, f: (p) => ({ reveal: clamp01(p / 0.6), a: p > 0.9 ? (1 - p) / 0.1 : 1 }) },
  draw: { secs: 2.4, f: (p) => ({ reveal: ease(clamp01(p / 0.5)), a: p > 0.9 ? (1 - p) / 0.1 : 1 }) },
  rainbow: { secs: 2.4, f: (p) => ({ hue: Math.round(p * 360) }) },
  neon: { secs: 1.6, f: (p) => { const flick = (p > 0.1 && p < 0.13) || (p > 0.5 && p < 0.52) ? 0.25 : 1; return { a: flick, glow: 0.6 + 0.4 * Math.sin(p * TAU) }; } },
};
export const OBJ_ANIM_IDS = Object.keys(OBJ_ANIMS);
// Animações que combinam mais com cada tipo (aparecem primeiro na lista).
export const ANIM_SUGGEST = {
  text: ['typewriter', 'pop', 'slide', 'rise', 'neon', 'rainbow', 'pulse', 'bounce', 'wiggle', 'fade'],
  arrow: ['draw', 'pulse', 'shake', 'float', 'blink', 'fade'],
  line: ['draw', 'pulse', 'blink', 'fade'],
};

export const MAX_SECONDS = 10;

export function hasAnim(o) { return !!(o && !o.hidden && o.anim?.type && OBJ_ANIMS[o.anim.type]); }
export function anyAnim(objects) { return (objects || []).some(hasAnim); }

export function objPeriod(o) {
  const A = hasAnim(o) ? OBJ_ANIMS[o.anim.type] : null;
  return A ? A.secs / Math.max(0.25, o.anim.speed || 1) : 0;
}

// Duração do loop: o ciclo mais longo (limitado a 10 s). Os outros ciclos são
// ajustados para caber um número inteiro de vezes, para o loop fechar.
export function loopSeconds(objects) {
  let D = 0;
  for (const o of objects || []) D = Math.max(D, objPeriod(o));
  return Math.min(MAX_SECONDS, D || 0);
}
export function periodIn(o, D) {
  const p = objPeriod(o);
  if (!p || !D) return 0;
  return D / Math.max(1, Math.round(D / p));
}

// Estado da animação do objeto no tempo t (segundos), ou null se não anima.
export function animState(o, t, D) {
  if (!hasAnim(o)) return null;
  const per = periodIn(o, D || loopSeconds([o])) || objPeriod(o);
  if (!per) return null;
  let p = (t / per + (o.anim.delay || 0)) % 1;
  if (p < 0) p += 1;
  return OBJ_ANIMS[o.anim.type].f(p, o);
}

// Quantos quadros e qual intervalo para a duração dada.
export function framePlan(D, fps) {
  const n = Math.max(2, Math.round(D * fps));
  return { n, ms: (D * 1000) / n };
}
