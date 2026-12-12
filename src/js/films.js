// Emulações de filmes fotográficos e efeitos especiais. Só dados: o processamento
// fica em adjust.js. Os nomes dos filmes são marcas dos fabricantes; os filtros
// são interpretações inspiradas no visual de cada emulsão.
//
// Campos: a (ajustes somados), curves {rgb, r, g, b} em pontos [x, y] de 0 a 1,
// matrix (mistura de canais 3×3), bw (pesos do preto e branco), split (tom de
// sombras/realces), invert, halation, leak, fx (efeitos de quadrinhos).

export const FILTER_CATS = ['essential', 'cinema', 'vintage', 'mono', 'film_neg', 'film_slide', 'film_bw', 'film_cine', 'instant', 'lomo', 'negative', 'comic'];

const S = (lo = 0.2, hi = 0.8) => [[0, 0], [0.25, 0.25 - lo * 0.25], [0.5, 0.5], [0.75, 0.75 + hi * 0.06], [1, 1]];

export const FILM_FILTERS = [
  // ---------- negativo colorido (C-41) ----------
  { id: 'portra160', cat: 'film_neg', name: 'Portra 160', a: { contrast: -10, saturation: -6, fade: 6, temperature: 6, grain: 8, highlights: -8 },
    curves: { rgb: [[0, 0.03], [0.25, 0.25], [0.5, 0.51], [0.75, 0.77], [1, 0.97]], r: [[0, 0], [0.5, 0.52], [1, 1]], b: [[0, 0.02], [0.5, 0.49], [1, 0.97]] } },
  { id: 'portra400', cat: 'film_neg', name: 'Portra 400', a: { contrast: -6, saturation: -4, vibrance: 6, fade: 8, temperature: 8, grain: 14, highlights: -10 },
    curves: { rgb: [[0, 0.05], [0.2, 0.21], [0.5, 0.52], [0.8, 0.81], [1, 0.96]], r: [[0, 0.01], [0.5, 0.53], [1, 1]], g: [[0, 0], [0.5, 0.505], [1, 0.99]], b: [[0, 0.04], [0.5, 0.48], [1, 0.94]] },
    matrix: [[1.02, 0, -0.02], [0.04, 0.94, 0.02], [0, 0.04, 0.96]] },
  { id: 'portra800', cat: 'film_neg', name: 'Portra 800', a: { contrast: 2, saturation: 6, fade: 6, temperature: 12, grain: 24, highlights: -8 },
    curves: { rgb: [[0, 0.04], [0.5, 0.52], [1, 0.97]], r: [[0, 0.02], [0.5, 0.54], [1, 1]], b: [[0, 0.03], [0.5, 0.47], [1, 0.93]] } },
  { id: 'ektar100', cat: 'film_neg', name: 'Ektar 100', a: { contrast: 14, saturation: 22, vibrance: 12, clarity: 8, temperature: -2, grain: 4 },
    curves: { rgb: S(0.16), r: [[0, 0], [0.5, 0.53], [1, 1]], b: [[0, 0.02], [0.5, 0.51], [1, 1]] }, matrix: [[1.06, -0.04, -0.02], [-0.02, 1.03, -0.01], [-0.02, -0.03, 1.05]] },
  { id: 'gold200', cat: 'film_neg', name: 'Gold 200', a: { temperature: 18, saturation: 8, contrast: 6, fade: 6, grain: 14 },
    curves: { r: [[0, 0.02], [0.5, 0.54], [1, 1]], g: [[0, 0.01], [0.5, 0.52], [1, 0.99]], b: [[0, 0.03], [0.5, 0.44], [1, 0.9]] } },
  { id: 'colorplus200', cat: 'film_neg', name: 'ColorPlus 200', a: { temperature: 14, saturation: -4, fade: 12, contrast: -4, grain: 18 },
    curves: { g: [[0, 0.02], [0.5, 0.52], [1, 0.98]], b: [[0, 0.04], [0.5, 0.45], [1, 0.88]] } },
  { id: 'ultramax400', cat: 'film_neg', name: 'UltraMax 400', a: { temperature: 12, saturation: 14, contrast: 12, grain: 18 },
    curves: { rgb: S(0.12), r: [[0, 0.01], [0.5, 0.54], [1, 1]], b: [[0, 0.02], [0.5, 0.47], [1, 0.95]] } },
  { id: 'superia400', cat: 'film_neg', name: 'Superia 400', a: { temperature: -4, tint: -8, saturation: 10, contrast: 8, grain: 16 },
    curves: { r: [[0, 0], [0.5, 0.49], [1, 1]], g: [[0, 0.03], [0.5, 0.52], [1, 1]], b: [[0, 0.05], [0.5, 0.5], [1, 0.97]] } },
  { id: 'pro400h', cat: 'film_neg', name: 'Pro 400H', a: { fade: 14, contrast: -12, saturation: -8, temperature: -6, highlights: -14, grain: 12 },
    curves: { r: [[0, 0.02], [0.5, 0.49], [1, 0.97]], g: [[0, 0.02], [0.5, 0.52], [1, 1]], b: [[0, 0.04], [0.5, 0.52], [1, 1]] } },
  { id: 'c200', cat: 'film_neg', name: 'Fujicolor C200', a: { tint: -6, temperature: -6, fade: 10, saturation: -4, grain: 14 },
    curves: { g: [[0, 0.03], [0.5, 0.52], [1, 1]], b: [[0, 0.04], [0.5, 0.5], [1, 0.97]] } },
  { id: 'agfavista', cat: 'film_neg', name: 'Vista 200', a: { temperature: 8, saturation: 18, contrast: 10, grain: 14 },
    curves: { rgb: S(0.1), r: [[0, 0.02], [0.5, 0.55], [1, 1]] } },
  { id: 'lomo800', cat: 'film_neg', name: 'Color 800', a: { saturation: 20, contrast: 14, temperature: 10, grain: 30, vignette: 18 }, curves: { rgb: S(0.18) } },

  // ---------- diapositivo (E-6 e K-14) ----------
  { id: 'kodachrome64', cat: 'film_slide', name: 'Kodachrome 64', a: { contrast: 22, saturation: 18, temperature: 6, blacks: -12, vignette: 8, grain: 6 },
    curves: { rgb: S(0.2), r: [[0, 0], [0.5, 0.53], [1, 1]], g: [[0, 0], [0.5, 0.49], [1, 0.98]], b: [[0, 0.03], [0.5, 0.47], [1, 0.95]] },
    matrix: [[1.08, -0.05, -0.03], [-0.02, 1.02, 0], [-0.02, -0.04, 1.06]] },
  { id: 'kodachrome25', cat: 'film_slide', name: 'Kodachrome 25', a: { contrast: 18, saturation: 14, temperature: 4, blacks: -10, grain: 3 },
    curves: { rgb: S(0.16), r: [[0, 0], [0.5, 0.52], [1, 1]], b: [[0, 0.02], [0.5, 0.48], [1, 0.96]] }, matrix: [[1.06, -0.04, -0.02], [-0.02, 1.02, 0], [-0.02, -0.03, 1.05]] },
  { id: 'ektachrome', cat: 'film_slide', name: 'Ektachrome E100', a: { contrast: 14, saturation: 12, vibrance: 8, temperature: -8, grain: 4 },
    curves: { rgb: S(0.14), b: [[0, 0.02], [0.5, 0.52], [1, 1]] } },
  { id: 'velvia50', cat: 'film_slide', name: 'Velvia 50', a: { contrast: 26, saturation: 38, vibrance: 10, blacks: -16, tint: 6, grain: 3 },
    curves: { rgb: S(0.24) }, matrix: [[1.06, -0.04, -0.02], [-0.05, 1.1, -0.05], [-0.02, -0.06, 1.08]] },
  { id: 'velvia100', cat: 'film_slide', name: 'Velvia 100', a: { contrast: 20, saturation: 28, vibrance: 8, blacks: -12, tint: 4, grain: 4 }, curves: { rgb: S(0.2) } },
  { id: 'provia100f', cat: 'film_slide', name: 'Provia 100F', a: { contrast: 12, saturation: 10, temperature: -2, grain: 3 }, curves: { rgb: S(0.12) } },
  { id: 'astia100f', cat: 'film_slide', name: 'Astia 100F', a: { contrast: -2, saturation: 2, temperature: 4, highlights: -10, grain: 3 } },
  { id: 'agfact', cat: 'film_slide', name: 'CT Precisa 100', a: { temperature: -16, saturation: 14, contrast: 10, grain: 6 },
    curves: { g: [[0, 0.01], [0.5, 0.51], [1, 1]], b: [[0, 0.04], [0.5, 0.54], [1, 1]] } },

  // ---------- preto e branco ----------
  { id: 'trix400', cat: 'film_bw', name: 'Tri-X 400', bw: [0.27, 0.62, 0.11], a: { contrast: 26, clarity: 14, grain: 34, blacks: -10 }, curves: { rgb: [[0, 0], [0.2, 0.13], [0.5, 0.5], [0.8, 0.88], [1, 1]] } },
  { id: 'tmax100', cat: 'film_bw', name: 'T-Max 100', bw: [0.3, 0.59, 0.11], a: { contrast: 10, grain: 6, sharpness: 12 } },
  { id: 'tmax3200', cat: 'film_bw', name: 'T-Max P3200', bw: [0.3, 0.6, 0.1], a: { contrast: 20, grain: 52, fade: 6 } },
  { id: 'hp5', cat: 'film_bw', name: 'HP5 Plus 400', bw: [0.28, 0.6, 0.12], a: { contrast: 12, grain: 28, fade: 4 } },
  { id: 'fp4', cat: 'film_bw', name: 'FP4 Plus 125', bw: [0.3, 0.6, 0.1], a: { contrast: 14, grain: 10 } },
  { id: 'delta3200', cat: 'film_bw', name: 'Delta 3200', bw: [0.3, 0.58, 0.12], a: { contrast: 8, grain: 50, fade: 10 } },
  { id: 'panf50', cat: 'film_bw', name: 'Pan F Plus 50', bw: [0.32, 0.58, 0.1], a: { contrast: 30, blacks: -16, grain: 4, clarity: 10 } },
  { id: 'xp2', cat: 'film_bw', name: 'XP2 Super', bw: [0.3, 0.59, 0.11], a: { contrast: -10, fade: 10, grain: 8 } },
  { id: 'sfx200', cat: 'film_bw', name: 'SFX 200', bw: [0.75, 0.3, -0.05], a: { contrast: 22, grain: 18 } },
  { id: 'acros100', cat: 'film_bw', name: 'Acros 100', bw: [0.36, 0.56, 0.08], a: { contrast: 16, sharpness: 14, grain: 6 } },
  { id: 'retro80s', cat: 'film_bw', name: 'Retro 80S', bw: [0.62, 0.4, -0.02], a: { contrast: 28, grain: 14 } },
  { id: 'cyanotype', cat: 'film_bw', bw: [0.3, 0.59, 0.11], a: { contrast: 8, fade: 6 }, split: ['#0b2a5c', '#d6e6ff', 0.62] },
  { id: 'platinum', cat: 'film_bw', bw: [0.3, 0.59, 0.11], a: { contrast: -4, fade: 8 }, split: ['#3b2a1e', '#f3e6cf', 0.4] },

  // ---------- cinema ----------
  { id: 'cinestill800t', cat: 'film_cine', name: 'CineStill 800T', a: { temperature: -22, tint: 4, contrast: 6, saturation: 4, fade: 6, grain: 22 }, halation: 0.6,
    curves: { g: [[0, 0.03], [0.5, 0.5], [1, 0.98]], b: [[0, 0.07], [0.5, 0.53], [1, 1]] } },
  { id: 'cinestill50d', cat: 'film_cine', name: 'CineStill 50D', a: { temperature: -6, contrast: 6, saturation: 6, grain: 6 }, halation: 0.3 },
  { id: 'vision500t', cat: 'film_cine', name: 'Vision3 500T', a: { temperature: -14, contrast: -4, saturation: -10, fade: 8, grain: 14 }, split: ['#0f5b66', '#f2b880', 0.18] },
  { id: 'vision250d', cat: 'film_cine', name: 'Vision3 250D', a: { contrast: -6, saturation: -4, fade: 6, grain: 8, highlights: -10 }, split: ['#1d5a63', '#f5c99a', 0.12] },
  { id: 'eterna', cat: 'film_cine', name: 'Eterna', a: { saturation: -22, contrast: -6, fade: 6, grain: 8 }, split: ['#1f5f5a', '#e6d3b3', 0.14] },
  { id: 'technicolor', cat: 'film_cine', a: { contrast: 12, saturation: 6 }, matrix: [[1.25, -0.15, -0.1], [-0.12, 1.2, -0.08], [-0.08, -0.15, 1.23]] },
  { id: 'technicolor2', cat: 'film_cine', a: { contrast: 10, saturation: 10 }, matrix: [[1, 0, 0], [0, 0.5, 0.5], [0, 0.5, 0.5]] },
  { id: 'bleachbypass', cat: 'film_cine', a: { saturation: -45, contrast: 34, clarity: 20, blacks: -8, highlights: 6 } },

  // ---------- instantâneos ----------
  { id: 'polaroid600', cat: 'instant', name: 'Polaroid 600', a: { fade: 18, contrast: -8, saturation: -6, temperature: 6, vignette: 14, highlights: -12 }, split: ['#2d6f8a', '#ffe8c2', 0.22] },
  { id: 'sx70', cat: 'instant', name: 'SX-70', a: { temperature: 16, fade: 22, saturation: -14, contrast: -10, vignette: 20 }, split: ['#5a3d6b', '#ffd79a', 0.2] },
  { id: 'instax', cat: 'instant', name: 'Instax Mini', a: { exposure: 8, contrast: 8, saturation: 8, temperature: -4, highlights: -6, fade: 6 } },
  { id: 'polaroidbw', cat: 'instant', bw: [0.3, 0.59, 0.11], a: { fade: 14, contrast: -6 }, split: ['#3a3a3a', '#f2ead8', 0.15] },

  // ---------- Lomo e experimentais ----------
  { id: 'lomolca', cat: 'lomo', name: 'LC-A', a: { saturation: 28, contrast: 22, vignette: 55, temperature: 6, grain: 12 } },
  { id: 'xpro', cat: 'lomo', a: { contrast: 18, saturation: 18, grain: 10 },
    curves: { r: [[0, 0], [0.25, 0.18], [0.75, 0.85], [1, 1]], g: [[0, 0], [0.25, 0.22], [0.75, 0.82], [1, 1]], b: [[0, 0.18], [1, 0.78]] } },
  { id: 'redscale', cat: 'lomo', a: { contrast: 10, grain: 20, vignette: 20 }, matrix: [[0.75, 0.25, 0.05], [0.42, 0.32, 0.04], [0.1, 0.1, 0.05]] },
  { id: 'lomopurple', cat: 'lomo', name: 'LomoChrome Purple', a: { contrast: 10, saturation: 14, grain: 14 }, matrix: [[0.8, 0.3, -0.1], [0.05, 0.25, 0.7], [0, 0.65, 0.35]] },
  { id: 'lomometropolis', cat: 'lomo', name: 'LomoChrome Metropolis', a: { saturation: -40, contrast: 24, temperature: 8, fade: 4, grain: 14 }, curves: { b: [[0, 0.02], [0.5, 0.47], [1, 0.92]] } },
  { id: 'lomoturquoise', cat: 'lomo', name: 'LomoChrome Turquoise', a: { contrast: 8, saturation: 6, grain: 14 }, matrix: [[-0.09, 0.6, 0.49], [0.71, -0.35, 0.64], [0.45, 0.45, 0.1]] },
  { id: 'aerochrome', cat: 'lomo', name: 'Aerochrome', a: { contrast: 12, saturation: 16 }, matrix: [[0.1, 0.95, -0.05], [0.85, 0.1, 0.05], [0, 0.15, 0.85]] },
  { id: 'diana', cat: 'lomo', name: 'Diana F+', a: { vignette: 60, saturation: 10, contrast: 12, fade: 10, temperature: 10, blur: 4, grain: 10 } },
  { id: 'holga', cat: 'lomo', name: 'Holga 120', a: { vignette: 70, contrast: 20, saturation: 14, fade: 6, grain: 16 } },
  { id: 'lightleak', cat: 'lomo', a: { saturation: 8, temperature: 8, fade: 6, grain: 8 }, leak: { color: [255, 120, 40], side: 'left', amount: 0.75 } },
  { id: 'lightleakrose', cat: 'lomo', a: { saturation: 6, fade: 8, grain: 8 }, leak: { color: [255, 70, 140], side: 'right', amount: 0.7 } },

  // ---------- negativo e laboratório ----------
  { id: 'negcolor', cat: 'negative', invert: 'color' },
  { id: 'negbw', cat: 'negative', invert: 'bw' },
  { id: 'solarize', cat: 'negative', a: { contrast: 10 }, curves: { rgb: [[0, 0], [0.45, 0.78], [0.7, 0.62], [1, 0.12]] } },

  // ---------- quadrinhos (HQ) ----------
  { id: 'comic', cat: 'comic', fx: 'comic', a: { saturation: 22, contrast: 10 } },
  { id: 'popart', cat: 'comic', fx: 'popart', a: { saturation: 40, contrast: 16 } },
  { id: 'manga', cat: 'comic', fx: 'manga', a: { contrast: 14 } },
  { id: 'halftone', cat: 'comic', fx: 'halftone', a: { saturation: 10 } },
  { id: 'ink', cat: 'comic', fx: 'ink' },
  { id: 'noirred', cat: 'comic', fx: 'noirred', a: { contrast: 30, clarity: 18 } },
  { id: 'cel', cat: 'comic', fx: 'cel', a: { saturation: 18, clarity: 10 } },
  { id: 'sketch', cat: 'comic', fx: 'sketch' },
  { id: 'retro', cat: 'comic', fx: 'retro', a: { contrast: 8 } },
  { id: 'risograph', cat: 'comic', fx: 'risograph' },
  { id: 'watercolor', cat: 'comic', fx: 'watercolor', a: { saturation: 12 } },
  { id: 'woodcut', cat: 'comic', fx: 'woodcut', a: { contrast: 12 } },
  { id: 'neon', cat: 'comic', fx: 'neon', a: { saturation: 30 } },
];

// Categoria dos filtros originais.
export const BASE_CATS = {
  none: 'essential', vivid: 'essential', luminous: 'essential', warm: 'essential', cool: 'essential', pastel: 'vintage', fade: 'essential', arctic: 'essential', rose: 'essential',
  cinema: 'cinema', teal: 'cinema', golden: 'cinema', drama: 'cinema',
  retro: 'vintage', film: 'vintage', vintage: 'vintage', sepia: 'vintage',
  mono: 'mono', noir: 'mono', silver: 'mono',
};
