// Estado compartilhado entre os módulos da interface.
export const app = {
  info: {},
  settings: {},
  omarchy: null,
  rounding: 0,
  doc: null,
  // Biblioteca: fontes (pastas) e imagens.
  sources: [],
  images: [],
  source: 'all',
  index: -1,
  mode: 'gallery', // gallery | viewer | edit
  panel: 'adjust',
  tool: 'select',
  selected: null, // id do objeto selecionado
  draw: { color: '#ff3b30', width: 6, fill: '', opacity: 1, shadow: true, font: 'sans', size: 48, bold: true, bg: '', counter: 1, arrowHead: 'solid', arrowStyle: 'tapered', edge: '#ffffff', gloss: false, dash: false, strength: 16, radius: 8 },
  mask: null, // { data: Uint8Array, w, h }
  maskTool: 'sam',
  brush: { size: 40, hardness: 0.75 },
  detections: [],
  crop: null, // { rect, angle, aspect }
  refineSource: null,
  keys: {},
  hooks: {},
};

const listeners = {};
export function on(evt, fn) { (listeners[evt] ||= []).push(fn); return () => { const l = listeners[evt]; const i = l.indexOf(fn); if (i >= 0) l.splice(i, 1); }; }
export function emit(evt, data) { for (const fn of listeners[evt] || []) fn(data); }

let saveTimer = null;
export function saveSettings() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => window.prisma.settings.set(app.settings), 300);
}

export const DEFAULT_SETTINGS = {
  lang: 'auto',
  theme: 'omarchy',
  mode: 'auto',
  sources: [],
  recent: [],
  sidebar: true,
  filmstrip: true,
  thumbSize: 168,
  sort: 'date',
  ai: { pref: 'quality', agent: null, vision: null, edit: null, models: {}, bgEngine: 'auto', fillEngine: 'auto' },
  export: { format: 'png', quality: 92, scale: 100, suffix: '-editado', transparent: true, background: '#ffffff' },
  print: { paper: 'a4', layout: 'single', fit: 'fit', margin: 8, orientation: 'auto', color: 'color', copies: 1 },
  localAI: true,
  updates: true,
};
