// Regras puras da apresentação (ordem, repetição e transições), sem DOM.
export const TRANSITIONS = ['fade', 'slide', 'push', 'zoom', 'kenburns', 'dissolve', 'flip', 'wipe', 'circle', 'cube', 'none', 'random'];
export const INTERVALS = [2, 3, 4, 5, 8, 10, 15, 20, 30];

// Escolhe a transição de fato usada (resolve "aleatória" sem repetir a anterior).
export function pickTransition(name, prev = '', rnd = Math.random) {
  if (name !== 'random') return TRANSITIONS.includes(name) ? name : 'fade';
  const pool = TRANSITIONS.filter((x) => x !== 'random' && x !== 'none' && x !== prev);
  return pool[Math.floor(rnd() * pool.length) % pool.length];
}

// Próximo índice, com repetição e ordem aleatória. Devolve -1 no fim.
export function stepIndex(pos, dir, n, loop) {
  const k = pos + dir;
  if (k >= 0 && k < n) return k;
  if (!loop) return -1;
  return (k + n) % n;
}

export function shuffled(n, first, rnd = Math.random) {
  const a = [...Array(n).keys()].filter((i) => i !== first);
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return [first, ...a];
}

