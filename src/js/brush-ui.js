// Escolha de ponta e tamanho do pincel, no estilo dos editores profissionais:
// grade de pontas com prévia, tamanhos rápidos e controles finos. Serve aos
// pincéis de pixels (máscara, borracha mágica, refino) e à caneta de Desenhar.
import { app, saveSettings } from './state.js';
import { t } from './i18n.js';
import { h, slider } from './ui.js';
import { makeCanvas } from './doc.js';
import { PIXEL_TIPS, PEN_TIPS, QUICK_SIZES, PEN_SIZES, normBrush, stampCanvas, strokePen } from './brush.js';
import { requestRender } from './stage.js';

const PREVIEW = [[6, 30], [14, 18], [24, 12], [34, 18], [42, 28], [50, 32], [58, 24], [66, 12]];

function tipPreview(kind, tip, color) {
  const c = makeCanvas(72, 40);
  const x = c.getContext('2d');
  if (kind === 'pixel') {
    const st = stampCanvas({ tip, size: 30, hardness: tip === 'soft' ? 0.1 : 0.85, flow: 1, angle: 35 }, makeCanvas, 3);
    const tmp = makeCanvas(st.width, st.height), tx = tmp.getContext('2d');
    tx.drawImage(st, 0, 0); tx.globalCompositeOperation = 'source-in'; tx.fillStyle = color; tx.fillRect(0, 0, tmp.width, tmp.height);
    x.drawImage(tmp, 36 - tmp.width / 2, 20 - tmp.height / 2);
  } else {
    x.strokeStyle = color; x.lineWidth = tip === 'pencil' ? 4 : 6; x.lineCap = 'round'; x.lineJoin = 'round';
    strokePen(x, { tip, width: tip === 'spray' ? 5 : 6, color, opacity: 1, id: `pv-${tip}`, points: PREVIEW });
  }
  return c;
}

// Ponta, tamanho e controles finos de um pincel de pixels (app.brush).
export function brushControls({ onChange } = {}) {
  const b = (app.brush = normBrush(app.brush));
  const fg = getComputedStyle(document.body).getPropertyValue('--fg-bright').trim() || '#fff';
  const save = () => { app.settings.brush = { ...app.brush }; saveSettings(); requestRender(); onChange?.(); };
  const maxSize = Math.max(400, Math.round(Math.max(app.doc?.width || 0, app.doc?.height || 0) / 3));
  const box = h('div', { class: 'brush-ctl' });
  const render = () => {
    box.innerHTML = '';
    box.append(
      h('div', { class: 'tip-grid', role: 'listbox', 'aria-label': t('brush_tip') }, PIXEL_TIPS.map((id) => h('button', {
        class: `tip ${b.tip === id ? 'on' : ''}`, type: 'button', title: t(`tip_${id}`), 'aria-selected': String(b.tip === id),
        onclick: () => { b.tip = id; if (id === 'soft' && b.hardness > 0.3) b.hardness = 0.1; if (id === 'round' && b.hardness < 0.3) b.hardness = 0.8; save(); render(); },
      }, tipPreview('pixel', id, fg), h('span', {}, t(`tip_${id}`))))),
      h('div', { class: 'size-chips' }, QUICK_SIZES.filter((v) => v <= maxSize).map((v) => h('button', { class: `chip ${Math.round(b.size) === v ? 'on' : ''}`, type: 'button', title: `${t('brush_size')}: ${v}px`, onclick: () => { b.size = v; save(); render(); } }, String(v)))),
      slider({ label: t('brush_size'), min: 1, max: maxSize, value: Math.round(b.size), format: (v) => `${v}px`, reset: 40, onInput: (v) => { b.size = v; requestRender(); }, onChange: save }),
      b.tip === 'spray' ? null : slider({ label: t('hardness'), min: 0, max: 100, value: Math.round(b.hardness * 100), format: (v) => `${v}%`, reset: 75, onInput: (v) => { b.hardness = v / 100; requestRender(); }, onChange: save }),
      slider({ label: t('brush_flow'), min: 5, max: 100, value: Math.round(b.flow * 100), format: (v) => `${v}%`, reset: 100, onInput: (v) => { b.flow = v / 100; }, onChange: save }),
      b.tip === 'flat' ? slider({ label: t('brush_angle'), min: -90, max: 90, value: Math.round(b.angle), format: (v) => `${v}°`, reset: 35, onInput: (v) => { b.angle = v; requestRender(); }, onChange: save }) : null,
      h('p', { class: 'hint small' }, t('brush_keys')));
  };
  render();
  return box;
}

// Ponta e espessura da caneta (app.draw.tip / app.draw.width, em pixels de tela).
export function penControls({ value, width, onTip, onWidth }) {
  const fg = getComputedStyle(document.body).getPropertyValue('--fg-bright').trim() || '#fff';
  const box = h('div', { class: 'brush-ctl' });
  let tip = PEN_TIPS.includes(value) ? value : 'round';
  let w = width;
  const render = () => {
    box.innerHTML = '';
    box.append(
      h('div', { class: 'tip-grid pen', role: 'listbox', 'aria-label': t('brush_tip') }, PEN_TIPS.map((id) => h('button', {
        class: `tip ${tip === id ? 'on' : ''}`, type: 'button', title: t(`pen_${id}`), 'aria-selected': String(tip === id),
        onclick: () => { tip = id; onTip(id); render(); },
      }, tipPreview('pen', id, fg), h('span', {}, t(`pen_${id}`))))),
      h('div', { class: 'size-chips' }, PEN_SIZES.map((v) => h('button', { class: `chip ${w === v ? 'on' : ''}`, type: 'button', onclick: () => { w = v; onWidth(v, true); render(); } }, String(v)))),
      slider({ label: t('thickness'), min: 1, max: 120, value: w, format: (v) => `${v}px`, reset: 4, onInput: (v) => { w = v; onWidth(v, false); }, onChange: (v) => onWidth(v, true) }),
      h('p', { class: 'hint small' }, t('brush_keys_pen')));
  };
  render();
  return box;
}

// Teclas [ e ]: tamanho; com Shift, dureza. Devolve true se tratou a tecla.
export function brushKey(e, target) {
  if (e.key !== '[' && e.key !== ']' && e.code !== 'BracketLeft' && e.code !== 'BracketRight') return false;
  const up = e.key === ']' || e.code === 'BracketRight';
  if (target === 'pen') {
    const s = app.draw;
    s.width = Math.max(1, Math.min(120, Math.round(s.width * (up ? 1.2 : 1 / 1.2)) + (up ? 1 : -1) * (s.width < 6 ? 1 : 0)));
    return true;
  }
  const b = (app.brush = normBrush(app.brush));
  if (e.shiftKey) b.hardness = Math.max(0, Math.min(1, Math.round((b.hardness + (up ? 0.1 : -0.1)) * 10) / 10));
  else b.size = Math.max(1, Math.round(b.size * (up ? 1.18 : 1 / 1.18)) + (b.size < 8 ? (up ? 1 : -1) : 0));
  app.settings.brush = { ...b };
  saveSettings();
  requestRender();
  return true;
}
