// Atalhos de teclado personalizáveis.
// Cada ação tem atalhos padrão; o usuário pode gravar outra combinação ao vivo e
// voltar ao padrão (uma ação ou todas). Só as mudanças ficam salvas em
// settings.keymap, então atalhos novos de versões futuras chegam sozinhos.
//
// Formato de uma combinação: modificadores em ordem fixa e a tecla, separados por "+":
//   Mod (Ctrl no Windows e Linux, Cmd no Mac) · Ctrl (Control no Mac) · Meta · Alt · Shift · tecla
// Ex.: "Mod+Shift+S", "Alt+F", "F11", "?", "Space", "ArrowLeft".
import { app, saveSettings } from './state.js';
import { t } from './i18n.js';

export const IS_MAC = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/i.test(navigator.userAgentData?.platform || navigator.platform || navigator.userAgent || '');

const ALL = ['gallery', 'viewer', 'edit'];
const VE = ['viewer', 'edit'];
const ED = ['edit'];
// typing: vale também com o cursor num campo de texto (só combinações com Mod ou F1..F12).
export const ACTIONS = [
  { id: 'open', group: 'general', label: 'sc_open', keys: ['Mod+O'], modes: ALL, typing: true },
  { id: 'open_folder', group: 'general', label: 'sc_open_folder', keys: ['Mod+Shift+O'], modes: ALL, typing: true },
  { id: 'save', group: 'general', label: 'sc_save', keys: ['Mod+S'], modes: ALL, typing: true },
  { id: 'save_as', group: 'general', label: 'sc_save_as', keys: ['Mod+Shift+S'], modes: ALL, typing: true },
  { id: 'print', group: 'general', label: 'sc_print', keys: ['Mod+P'], modes: ALL, typing: true },
  { id: 'copy', group: 'general', label: 'sc_copy', keys: ['Mod+C'], modes: ALL },
  { id: 'undo', group: 'general', label: 'sc_undo', keys: ['Mod+Z'], modes: ALL },
  { id: 'redo', group: 'general', label: 'sc_redo', keys: ['Mod+Shift+Z', 'Mod+Y'], modes: ALL },
  { id: 'assistant', group: 'general', label: 'sc_assistant', keys: ['Mod+J'], modes: ALL, typing: true },
  { id: 'help', group: 'general', label: 'sc_help', keys: ['F1', '?'], modes: ALL, typing: true },
  { id: 'quit', group: 'general', label: 'sc_quit', keys: ['Mod+Q'], modes: ALL, typing: true },

  { id: 'gallery', group: 'view', label: 'sc_gallery', keys: ['G'], modes: ALL },
  { id: 'view', group: 'view', label: 'sc_view', keys: ['Enter'], modes: ['gallery'] },
  { id: 'edit', group: 'view', label: 'sc_edit', keys: ['E', 'Enter'], modes: ['viewer'] },
  { id: 'prev', group: 'view', label: 'sc_prev', keys: ['ArrowLeft'], modes: VE },
  { id: 'next', group: 'view', label: 'sc_next', keys: ['ArrowRight'], modes: VE },
  { id: 'nav_back', group: 'view', label: 'sc_nav_back', keys: ['Alt+ArrowLeft', 'BrowserBack'], modes: ALL },
  { id: 'nav_forward', group: 'view', label: 'sc_nav_forward', keys: ['Alt+ArrowRight', 'BrowserForward'], modes: ALL },
  { id: 'fullscreen', group: 'view', label: 'sc_full', keys: ['F11', 'F'], modes: ALL },
  { id: 'fit', group: 'view', label: 'sc_fit', keys: ['0', 'Mod+0'], modes: VE },
  { id: 'zoom100', group: 'view', label: 'sc_100', keys: ['1', 'Mod+1'], modes: VE },
  { id: 'zoom_in', group: 'view', label: 'sc_zoom_in', keys: ['+', '=', 'Mod++', 'Mod+='], modes: VE },
  { id: 'zoom_out', group: 'view', label: 'sc_zoom_out', keys: ['-', 'Mod+-'], modes: VE },
  { id: 'compare', group: 'view', label: 'sc_compare', keys: ['\\'], modes: VE },
  { id: 'slideshow', group: 'view', label: 'sc_slideshow', keys: ['Space'], modes: ['viewer'] },
  { id: 'info', group: 'view', label: 'sc_info', keys: ['I'], modes: ['viewer'] },
  { id: 'rotate', group: 'view', label: 'sc_rotate', keys: ['R'], modes: ['viewer'] },
  { id: 'trash', group: 'view', label: 'sc_trash', keys: ['Delete'], modes: ['viewer'] },

  ...[['select', 'V'], ['pan', 'H'], ['pen', 'P'], ['highlighter', 'M'], ['line', 'L'], ['arrow', 'A'], ['rect', 'R'], ['ellipse', 'E'], ['text', 'T'], ['counter', 'N'], ['blur', 'B'], ['pixelate', 'X'], ['spotlight', 'S'], ['pick', 'I']]
    .map(([tool, key]) => ({ id: `tool_${tool}`, group: 'edit', label: `tool_${tool}`, keys: [key], modes: ED, tool })),
  { id: 'crop', group: 'edit', label: 'sc_crop', keys: ['C'], modes: ED },
  { id: 'duplicate', group: 'edit', label: 'duplicate', keys: ['Mod+D'], modes: ED },

  { id: 'ba_side', group: 'develop', label: 'ba_side', keys: ['Y'], modes: ED },
  { id: 'ba_split', group: 'develop', label: 'ba_split', keys: ['Shift+Y'], modes: ED },
  { id: 'clip_view', group: 'develop', label: 'clip_view', keys: ['J'], modes: ED },
  { id: 'wb_picker', group: 'develop', label: 'wb_picker', keys: ['W'], modes: ED },
  { id: 'mask_overlay', group: 'develop', label: 'mask_overlay', keys: ['O'], modes: ED },
  { id: 'copy_settings', group: 'develop', label: 'copy_settings', keys: ['Mod+Shift+C'], modes: ED },
  { id: 'paste_settings', group: 'develop', label: 'paste_settings', keys: ['Mod+Shift+V'], modes: ED },

  { id: 'select_all', group: 'gallery', label: 'sc_select_all', keys: ['Mod+A'], modes: ['gallery'] },
  { id: 'flag_pick', group: 'gallery', label: 'lib_flag_pick', keys: ['P'], modes: ['gallery'] },
  { id: 'flag_reject', group: 'gallery', label: 'lib_flag_reject', keys: ['X'], modes: ['gallery'] },
  { id: 'flag_none', group: 'gallery', label: 'lib_flag_none', keys: ['U'], modes: ['gallery'] },
];

// Atalhos fixos (mouse, contexto ou faixas de teclas): aparecem na lista, sem gravar.
export const FIXED = [
  ['general', [['Mod+V', 'sc_paste']]],
  ['view', [['Alt+@wheel', 'sc_wheel_zoom'], ['Mod+@wheel / Shift+@wheel', 'sc_wheel_side'], ['@wheel', 'sc_wheel_pan'], ['@outside', 'sc_pan_outside'], ['Space+@drag', 'sc_pan'], ['@pinch', 'sc_pinch']]],
  ['edit', [['Delete', 'delete'], ['ArrowLeft ArrowUp ArrowRight ArrowDown', 'sc_nudge'], ['Shift', 'sc_shift'], ['Alt+@drag', 'sc_alt'], ['Enter', 'sc_apply'], ['Escape', 'sc_cancel'], ['[ ]', 'brush_size'], ['Shift+[ Shift+]', 'hardness']]],
  ['gallery', [['Shift+@click', 'sc_select_range'], ['Mod+@click', 'sc_select_toggle'], ['Escape', 'clear_selection'], ['0–5', 'sc_rate'], ['6–9', 'sc_label'], ['@drag', 'sc_drag_catalog']]],
  ['collage', [['Alt+@wheel', 'sc_cell_zoom'], ['@drag', 'sc_cell_pan']]],
];
export const GROUPS = ['general', 'view', 'edit', 'develop', 'gallery', 'collage'];

const byId = new Map(ACTIONS.map((a) => [a.id, a]));
export const action = (id) => byId.get(id);

const MODS = ['Control', 'Shift', 'Alt', 'AltGraph', 'Meta', 'OS', 'Super', 'Hyper', 'Fn'];
// Combinação a partir do evento. Letras e números pelo código físico quando o
// teclado ou o Alt/Option mudam o caractere; símbolos pelo caractere (o Shift já está nele).
export function comboFromEvent(e) {
  if (!e || MODS.includes(e.key) || e.isComposing) return null;
  // Option+letra no Mac pode virar tecla morta: vale a letra física.
  if ((e.key === 'Dead' || e.key === 'Unidentified') && !/^(Key[A-Z]|Digit\d)$/.test(e.code || '')) return null;
  const parts = [];
  if (IS_MAC ? e.metaKey : e.ctrlKey) parts.push('Mod');
  if (IS_MAC && e.ctrlKey) parts.push('Ctrl');
  if (!IS_MAC && e.metaKey) parts.push('Meta');
  if (e.altKey) parts.push('Alt');
  let key = e.key || '';
  const code = e.code || '';
  if (/^Key[A-Z]$/.test(code) && !/^[a-z]$/i.test(key)) key = code.slice(3);
  else if (/^Digit\d$/.test(code) && (e.altKey || e.shiftKey || e.ctrlKey || e.metaKey || !/^\d$/.test(key))) key = code.slice(5);
  else if (/^Numpad\d$/.test(code)) key = code.slice(6);
  if (key === ' ' || code === 'Space') key = 'Space';
  if (key === 'Del') key = 'Delete';
  if (key === 'Esc') key = 'Escape';
  if (key.length === 1) key = key.toUpperCase();
  // Shift conta nas letras, números e teclas com nome; nos símbolos ele já mudou o caractere.
  const named = key.length > 1 || /^[A-Z0-9]$/.test(key);
  if (e.shiftKey && named) parts.push('Shift');
  parts.push(key);
  return parts.join('+');
}

// Rótulo de uma combinação para a tela (⌘ ⌥ ⇧ no Mac).
const KEY_NAMES = { ArrowLeft: '←', ArrowRight: '→', ArrowUp: '↑', ArrowDown: '↓', Delete: 'Del', Escape: 'Esc', Backspace: '⌫', PageUp: 'PgUp', PageDown: 'PgDn' };
export function keyLabel(k) {
  if (k.startsWith('@')) return t(`key_${k.slice(1)}`);
  if (k === 'Space') return t('key_space');
  if (k === 'Mod') return IS_MAC ? '⌘' : 'Ctrl';
  if (k === 'Ctrl') return IS_MAC ? '⌃' : 'Ctrl';
  if (k === 'Alt') return IS_MAC ? '⌥' : 'Alt';
  if (k === 'Shift') return IS_MAC ? '⇧' : 'Shift';
  if (k === 'Meta') return IS_MAC ? '⌘' : 'Super';
  if (k === 'Enter') return IS_MAC ? '↩' : 'Enter';
  return KEY_NAMES[k] || k;
}
export function comboLabel(combo) {
  // "+" sozinho ou no fim ("Mod++") é a tecla de mais.
  const parts = combo === '+' ? ['+'] : combo.endsWith('++') ? [...combo.slice(0, -2).split('+'), '+'] : combo.split('+');
  return parts.map(keyLabel).join(IS_MAC ? '' : '+');
}

// ---------- atalhos atuais ----------
const custom = () => (app.settings.keymap ||= {});
export function bindings(id) {
  const c = app.settings.keymap?.[id];
  return Array.isArray(c) ? c : action(id)?.keys || [];
}
export const isCustom = (id) => Array.isArray(app.settings.keymap?.[id]);
const same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
export function setBindings(id, combos) {
  const a = action(id);
  if (!a) return;
  const list = [...new Set(combos.filter(Boolean))];
  if (same(list, a.keys)) delete custom()[id]; else custom()[id] = list;
  saveSettings();
}
export function resetBinding(id) { delete custom()[id]; saveSettings(); }
export function resetAll() { app.settings.keymap = {}; saveSettings(); }
export const customCount = () => Object.keys(app.settings.keymap || {}).filter((id) => byId.has(id)).length;

// Outras ações que usam a mesma combinação em algum modo em comum.
export function conflicts(id, combo) {
  const a = action(id);
  return ACTIONS.filter((b) => b.id !== id && b.modes.some((m) => a.modes.includes(m)) && bindings(b.id).includes(combo));
}

// Ações candidatas para uma combinação no modo atual, na ordem da lista.
export function matches(combo, mode, typing) {
  if (!combo) return [];
  if (typing && !(/(^|\+)(Mod|Ctrl|Meta)\+/.test(combo) || /^F\d{1,2}$/.test(combo))) return [];
  return ACTIONS.filter((a) => a.modes.includes(mode) && (!typing || a.typing) && bindings(a.id).includes(combo));
}

// Combinações que não podem virar atalho (o sistema ou o próprio app precisam delas).
export function reserved(combo) {
  if (combo === 'Escape') return 'key_reserved_esc';
  if (/^(Shift\+)?Tab$/.test(combo)) return 'key_reserved_tab';
  return null;
}

// Rótulo do primeiro atalho de uma ação, para dicas e menus ('' se não tiver).
export function kbd(id) {
  const b = bindings(id)[0];
  return b ? comboLabel(b) : '';
}
// "Texto (atalho)" para dicas de botão.
export const withKbd = (text, id) => { const k = kbd(id); return k ? `${text} (${k})` : text; };
