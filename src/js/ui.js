// Utilitários de interface: DOM, avisos, janelas modais, menu de contexto,
// indicador de trabalho em andamento.
import { icon } from './icons.js';
import { t } from './i18n.js';
import { describeError, errorDetails, logError } from './errors.js';

export const $ = (s, el = document) => el.querySelector(s);
export const $$ = (s, el = document) => [...el.querySelectorAll(s)];

// replaceChildren/append/prepend transformam null em texto "null"; a interface
// monta listas com itens opcionais, então os vazios são ignorados em todo o app.
if (typeof Element !== 'undefined') {
  for (const name of ['replaceChildren', 'append', 'prepend']) {
    const orig = Element.prototype[name];
    Element.prototype[name] = function (...nodes) { return orig.apply(this, nodes.flat(Infinity).filter((n) => n !== null && n !== undefined && n !== false)); };
  }
}

export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'html') el.innerHTML = v;
    // Variáveis CSS (--c) só entram com setProperty; Object.assign as ignora.
    else if (k === 'style' && typeof v === 'object') for (const [sk, sv] of Object.entries(v)) { if (sk.startsWith('--')) el.style.setProperty(sk, sv); else el.style[sk] = sv; }
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'dataset') Object.assign(el.dataset, v);
    else if (v === true) el.setAttribute(k, '');
    else el.setAttribute(k, v);
  }
  for (const c of children.flat(Infinity)) {
    if (c === null || c === undefined || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

export function iconEl(name, size = 18) {
  const s = document.createElement('span');
  s.className = 'icw';
  s.innerHTML = icon(name, size);
  return s;
}

export function btn(label, iconName, onClick, cls = '', title = '') {
  return h('button', { class: `btn ${cls}`, onclick: onClick, title: title || (iconName && !label ? '' : undefined), 'aria-label': title || label || undefined, type: 'button' },
    iconName ? iconEl(iconName, 16) : null, label ? h('span', {}, label) : null);
}

// Mostra o nome de cada botão-ícone ao lado do ícone (o atalho continua só na dica).
export function labelIcons(root) {
  (root.classList?.contains('ibtn') ? [root] : root.querySelectorAll('.ibtn')).forEach((b) => {
    if (b.querySelector('.ib-lbl')) return;
    const txt = String(b.title || '').replace(/\s*\([^)]*\)/g, '').trim();
    if (!txt) return;
    b.classList.add('labeled');
    b.append(h('span', { class: 'ib-lbl' }, txt));
  });
  return root;
}
export function iconBtn(iconName, title, onClick, cls = '') {
  const b = h('button', { class: `ibtn ${cls}`, onclick: onClick, title, 'aria-label': title, type: 'button' }, iconEl(iconName, 17));
  return b;
}

// ---------- avisos ----------
export function toast(msg, kind = 'info', ms = 3200, actions = []) {
  const root = $('#toasts');
  const el = h('div', { class: `toast ${kind}${actions.length ? ' has-acts' : ''}`, role: kind === 'error' ? 'alert' : 'status' }, iconEl(kind === 'error' ? 'alert' : kind === 'ok' ? 'checkCircle' : 'info', 16), h('span', { class: 'toast-msg' }, msg),
    actions.length ? h('span', { class: 'toast-acts' }, actions.map((a) => h('button', { class: 'toast-act', type: 'button', onclick: (e) => { e.stopPropagation(); a.onClick(); } }, a.label))) : null);
  // A mesma mensagem repetida substitui a anterior em vez de empilhar.
  for (const old of root.querySelectorAll('.toast')) if (old.dataset.msg === String(msg)) old.remove();
  el.dataset.msg = String(msg);
  root.append(el);
  requestAnimationFrame(() => el.classList.add('in'));
  // Parado sob o mouse: dá tempo de ler e de copiar os detalhes.
  let timer = 0;
  const arm = (t2) => { clearTimeout(timer); timer = setTimeout(() => { el.classList.remove('in'); setTimeout(() => el.remove(), 260); }, t2); };
  el.addEventListener('mouseenter', () => clearTimeout(timer));
  el.addEventListener('mouseleave', () => arm(1800));
  // No toque não há "passar o mouse": tocar no aviso segura ele por mais tempo.
  el.addEventListener('pointerdown', (e) => { if (e.pointerType !== 'mouse') arm(Math.max(ms, 8000)); });
  arm(ms);
  return el;
}

// Erro para quem usa o app: frase simples no idioma escolhido, código para o
// desenvolvedor e botão para copiar os detalhes técnicos.
export function showError(err, context = '') {
  if (isCancel(err) || /\baborted\b/.test(String(err?.message || err))) { toast(t('cancelled'), 'info'); return; }
  const e = describeError(err, context);
  logError(e, err);
  console.error(`[${e.code}]`, err);
  const text = context && e.text !== context ? `${context}: ${e.text.charAt(0).toLowerCase()}${e.text.slice(1)}` : e.text;
  toast(h('span', {}, text, h('small', { class: 'err-code' }, `${t('err_code')}: ${e.code}`)), 'error', 9000,
    [{ label: t('err_copy'), onClick: () => window.prisma.clip.writeText(errorDetails(e, err)).then(() => toast(t('err_copied'), 'ok')) }]);
}

// ---------- modais ----------
const stack = [];
export function modal({ title, kicker, body, wide = false, cls = '', onClose, footer }) {
  const root = $('#modal-root');
  const close = () => {
    const i = stack.indexOf(api);
    if (i >= 0) stack.splice(i, 1);
    wrap.classList.remove('in');
    setTimeout(() => wrap.remove(), 180);
    document.removeEventListener('keydown', onKey, true);
    onClose?.();
  };
  const onKey = (e) => { if (e.key === 'Escape' && stack[stack.length - 1] === api) { e.stopPropagation(); e.preventDefault(); close(); } };
  const card = h('div', { class: `modal ${wide ? 'wide' : ''} ${cls}`, role: 'dialog', 'aria-modal': 'true' },
    h('header', { class: 'modal-head' },
      h('div', {}, kicker ? h('div', { class: 'kicker' }, kicker) : null, title ? h('h2', {}, title) : null),
      iconBtn('x', t('close'), close, 'modal-x')),
    h('div', { class: 'modal-body' }, body),
    footer ? h('footer', { class: 'modal-foot' }, footer) : null);
  const wrap = h('div', { class: 'modal-wrap', onmousedown: (e) => { if (e.target === wrap) close(); } }, card);
  root.append(wrap);
  requestAnimationFrame(() => wrap.classList.add('in'));
  document.addEventListener('keydown', onKey, true);
  const api = { close, el: card, wrap };
  stack.push(api);
  setTimeout(() => card.querySelector('[autofocus]')?.focus(), 30);
  return api;
}
export const modalOpen = () => stack.length > 0;

export function confirmDialog(title, text, okLabel, danger = false) {
  return new Promise((resolve) => {
    let done = false;
    const finish = (v) => { if (done) return; done = true; m.close(); resolve(v); };
    const m = modal({
      title, body: h('p', { class: 'muted' }, text), cls: 'small',
      // Dispensar (Esc, fora da janela) responde "não": nada se perde.
      onClose: () => { if (!done) { done = true; resolve(false); } },
      footer: [btn(t('cancel'), null, () => finish(false), 'ghost'), btn(okLabel, null, () => finish(true), danger ? 'danger' : 'primary')],
    });
  });
}

export function choiceDialog(title, text, choices) {
  return new Promise((resolve) => {
    let done = false;
    const m = modal({
      title, body: h('p', { class: 'muted' }, text), cls: 'small',
      onClose: () => { if (!done) { done = true; resolve(null); } },
      footer: choices.map((c) => btn(c.label, null, () => { done = true; m.close(); resolve(c.value); }, c.cls || 'ghost')),
    });
  });
}

// ---------- menu de contexto ----------
export function contextMenu(x, y, items) {
  const root = $('#ctxmenu');
  root.innerHTML = '';
  // '-' separa grupos; { head } rotula um grupo; { sub: [...] } abre um submenu.
  const list = items.filter(Boolean).filter((it, i, a) => !(it === '-' && (i === 0 || a[i - 1] === '-' || i === a.length - 1)));
  const menu = h('div', { class: 'ctx', role: 'menu' }, list.map((it) => it === '-' ? h('div', { class: 'ctx-sep' }) : it.head ? h('div', { class: 'ctx-head' }, it.head) :
    h('button', { class: `ctx-item ${it.danger ? 'danger' : ''} ${it.sub ? 'has-sub' : ''}`, role: 'menuitem', disabled: it.disabled, title: it.title || '', onclick: (e) => {
      if (it.sub) { const r = e.currentTarget.getBoundingClientRect(); hide(); contextMenu(r.right - 6, r.top - 5, it.sub); return; }
      hide(); it.action();
    } },
      // color: bolinha no lugar do ícone (rótulos, catálogos); checked: marca de escolha.
      it.color && it.icon ? h('span', { class: 'ctx-cat', style: { color: it.color } }, iconEl(it.icon, 15)) : it.color ? h('i', { class: 'ctx-dot', style: { background: it.color } }) : iconEl(it.icon || 'chevronRight', 15), h('span', {}, it.label), it.checked ? iconEl('check', 14) : null, it.kbd ? h('kbd', {}, it.kbd) : null, it.sub ? iconEl('chevronRight', 13) : null)));
  root.append(menu);
  root.hidden = false;
  const r = menu.getBoundingClientRect();
  menu.style.left = `${Math.max(8, Math.min(x, innerWidth - r.width - 8))}px`;
  menu.style.top = `${Math.max(8, Math.min(y, innerHeight - r.height - 8))}px`;
  const buttons = () => [...menu.querySelectorAll('.ctx-item:not(:disabled)')];
  const hide = () => { root.hidden = true; root.innerHTML = ''; document.removeEventListener('mousedown', out, true); document.removeEventListener('keydown', key, true); };
  const out = (e) => { if (!menu.contains(e.target)) hide(); };
  // Teclado: setas andam, Enter escolhe, Esc fecha.
  const key = (e) => {
    const bs = buttons();
    const i = bs.indexOf(document.activeElement);
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); hide(); }
    else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); e.stopPropagation(); bs[(i + (e.key === 'ArrowDown' ? 1 : -1) + bs.length) % bs.length]?.focus(); }
  };
  setTimeout(() => { document.addEventListener('mousedown', out, true); document.addEventListener('keydown', key, true); }, 0);
  return hide;
}

// ---------- trabalho em andamento ----------
let busyDepth = 0;
const cancelStack = [];
// Tela de espera. Com opts.onCancel mostra "Cancelar" (e Esc cancela): o trabalho
// para na hora e a CPU é liberada.
// Caminho como o usuário reconhece: no Android, "Pictures/…" em vez de
// "/storage/emulated/0/Pictures/…", e só o nome para documentos do seletor.
export function shownPath(p) {
  if (!p || typeof p !== 'string') return p;
  if (p.startsWith('content://')) return p.slice(p.lastIndexOf('#/') + 2) || p;
  return p.replace(/^\/storage\/emulated\/\d+\//, '');
}

export function busy(msg, sub = '', opts = {}) {
  busyDepth++;
  const el = $('#busy');
  el.hidden = false;
  $('#busy-msg').textContent = msg;
  $('#busy-sub').textContent = sub;
  $('#busy-bar').style.width = '0%';
  $('#busy-bar').parentElement.classList.add('indeterminate');
  const entry = opts.onCancel ? { fn: opts.onCancel } : null;
  if (entry) cancelStack.push(entry);
  syncCancel();
  return {
    update(m, s) { if (m) $('#busy-msg').textContent = m; if (s !== undefined) $('#busy-sub').textContent = s; },
    progress(frac, s) {
      const bar = $('#busy-bar');
      bar.parentElement.classList.toggle('indeterminate', frac === null);
      if (frac !== null) bar.style.width = `${Math.round(frac * 100)}%`;
      if (s !== undefined) $('#busy-sub').textContent = s;
    },
    done() {
      if (entry) { const i = cancelStack.indexOf(entry); if (i >= 0) cancelStack.splice(i, 1); }
      busyDepth = Math.max(0, busyDepth - 1);
      if (!busyDepth) el.hidden = true;
      syncCancel();
    },
    close() { this.done(); },
  };
}
function syncCancel() {
  const b = $('#busy-cancel');
  if (!b) return;
  b.hidden = !cancelStack.length;
  b.disabled = false;
  b.replaceChildren(iconEl('x', 14), h('span', {}, `${t('cancel')} (Esc)`));
  b.onclick = () => cancelBusy();
}
export function isBusy() { return busyDepth > 0; }
// Cancela o trabalho em andamento (botão, Esc ou fechar a janela).
export function cancelBusy() {
  if (!cancelStack.length) return false;
  const b = $('#busy-cancel');
  if (b) b.disabled = true;
  $('#busy-sub').textContent = t('cancelling');
  for (const e of [...cancelStack].reverse()) { try { e.fn(); } catch { /* segue */ } }
  return true;
}
export const isCancel = (err) => /cancelled/.test(String(err?.message || err));

export function fmtBytes(n) {
  if (!n) return '0 B';
  const u = ['B', 'KB', 'MB', 'GB'];
  const i = Math.min(3, Math.floor(Math.log(n) / Math.log(1024)));
  return `${(n / 1024 ** i).toLocaleString(undefined, { maximumFractionDigits: i ? 1 : 0 })} ${u[i]}`;
}

export function slider({ label, min, max, step = 1, value, onInput, onChange, format, reset = 0 }) {
  const clamp = (n) => {
    const c = Math.min(max, Math.max(min, n));
    return step >= 1 ? Math.round(c / step) * step : Math.round(c * 1000) / 1000;
  };
  const fmtVal = (v) => (format ? format(v) : String(v));
  const val = h('output', {
    class: 'sl-val editable',
    title: t('slider_edit_hint'),
    tabindex: 0,
    role: 'button',
  }, fmtVal(value));
  const input = h('input', { type: 'range', min, max, step, value });
  const fill = () => {
    const p = ((input.value - min) / (max - min)) * 100;
    const z = ((Math.min(Math.max(reset, min), max) - min) / (max - min)) * 100;
    input.style.setProperty('--a', `${Math.min(p, z)}%`);
    input.style.setProperty('--b', `${Math.max(p, z)}%`);
  };
  const commitValue = (raw) => {
    const n = clamp(raw);
    input.value = String(n);
    val.textContent = fmtVal(n);
    fill();
    onInput?.(n);
    onChange?.(n);
  };

  // Edição direta do valor ao clicar no número (ex.: +10 → digitar 12.5 e Enter).
  const startInlineEdit = (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (val.querySelector('input')) return;
    const cur = +input.value;
    const num = h('input', {
      type: 'number',
      class: 'sl-edit',
      min,
      max,
      step,
      value: String(cur),
    });
    let closed = false;
    const finish = (apply) => {
      if (closed) return;
      closed = true;
      const parsed = parseFloat(String(num.value).replace(',', '.'));
      val.classList.remove('editing');
      if (apply && Number.isFinite(parsed)) commitValue(parsed);
      else val.textContent = fmtVal(+input.value);
    };
    num.addEventListener('keydown', (ke) => {
      ke.stopPropagation();
      if (ke.key === 'Enter') { ke.preventDefault(); finish(true); }
      else if (ke.key === 'Escape') { ke.preventDefault(); finish(false); }
    });
    num.addEventListener('blur', () => finish(true));
    num.addEventListener('click', (ce) => ce.stopPropagation());
    num.addEventListener('pointerdown', (pe) => pe.stopPropagation());
    val.classList.add('editing');
    val.replaceChildren(num);
    num.focus();
    num.select();
  };
  val.addEventListener('click', startInlineEdit);
  val.addEventListener('dblclick', (e) => e.stopPropagation());
  val.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') startInlineEdit(e); });

  // Proteção contra toque acidental no mobile/Android ao rolar a página verticalmente:
  // só libera o deslize quando o movimento é claramente horizontal (ou no mouse/caneta).
  let touchGuard = null;
  input.addEventListener('pointerdown', (e) => {
    if (e.pointerType !== 'touch') { touchGuard = null; return; }
    touchGuard = { x: e.clientX, y: e.clientY, start: +input.value, mode: 'pending' };
  }, { passive: true });
  input.addEventListener('pointermove', (e) => {
    if (!touchGuard || e.pointerType !== 'touch') return;
    const dx = Math.abs(e.clientX - touchGuard.x);
    const dy = Math.abs(e.clientY - touchGuard.y);
    if (touchGuard.mode === 'pending') {
      if (dy > 6 && dy > dx) {
        touchGuard.mode = 'scroll';
        if (+input.value !== touchGuard.start) {
          input.value = String(touchGuard.start);
          val.textContent = fmtVal(touchGuard.start);
          fill();
          onInput?.(touchGuard.start);
        }
      } else if (dx > 8 && dx > dy * 1.25) {
        touchGuard.mode = 'slide';
      }
    }
  }, { passive: true });
  const endTouch = () => {
    if (touchGuard && touchGuard.mode !== 'slide') {
      if (+input.value !== touchGuard.start) {
        input.value = String(touchGuard.start);
        val.textContent = fmtVal(touchGuard.start);
        fill();
        onInput?.(touchGuard.start);
      }
    }
    touchGuard = null;
  };
  input.addEventListener('pointerup', endTouch, { passive: true });
  input.addEventListener('pointercancel', endTouch, { passive: true });

  input.addEventListener('input', () => {
    if (touchGuard && touchGuard.mode === 'scroll') {
      input.value = String(touchGuard.start);
      return;
    }
    val.textContent = fmtVal(+input.value);
    fill();
    onInput?.(+input.value);
  });
  input.addEventListener('change', () => {
    if (touchGuard && touchGuard.mode === 'scroll') return;
    onChange?.(+input.value);
  });
  const row = h('label', { class: 'slider', ondblclick: (e) => { if (e.target.closest('.sl-val')) return; commitValue(reset); } },
    h('div', { class: 'sl-top' }, h('span', {}, label), val), input);
  fill();
  row.set = (v) => { input.value = v; if (!val.classList.contains('editing')) val.textContent = fmtVal(v); fill(); };
  row.input = input;
  return row;
}

export function segmented(options, value, onChange, cls = '') {
  const el = h('div', { class: `seg ${cls}`, role: 'tablist' });
  const render = (v) => {
    el.innerHTML = '';
    for (const o of options) {
      el.append(h('button', { class: `seg-btn ${o.value === v ? 'on' : ''}`, type: 'button', role: 'tab', 'aria-selected': String(o.value === v), title: o.title || '', onclick: () => { render(o.value); onChange(o.value); } },
        o.icon ? iconEl(o.icon, 15) : null, o.label ? h('span', {}, o.label) : null));
    }
  };
  render(value);
  el.set = render;
  return el;
}

export function select(options, value, onChange, cls = '') {
  const s = h('select', { class: `sel ${cls}`, onchange: (e) => onChange(e.target.value) }, options.map((o) => h('option', { value: o.value, selected: o.value === value }, o.label)));
  return s;
}

export function toggle(label, value, onChange, hint = '') {
  const input = h('input', { type: 'checkbox', checked: value, onchange: (e) => onChange(e.target.checked) });
  return h('label', { class: 'toggle' }, input, h('span', { class: 'tg-track' }, h('span', { class: 'tg-dot' })), h('span', { class: 'tg-label' }, label, hint ? h('small', {}, hint) : null));
}

export function colorRow(colors, value, onPick, allowCustom = true) {
  const row = h('div', { class: 'swatches' });
  const render = (v) => {
    row.innerHTML = '';
    for (const c of colors) row.append(h('button', { class: `sw ${c === v ? 'on' : ''}`, style: { '--c': c }, title: c, type: 'button', onclick: () => { render(c); onPick(c); } }));
    if (allowCustom) {
      const inp = h('input', { type: 'color', value: /^#[0-9a-f]{6}$/i.test(v) ? v : '#ff3b30', oninput: (e) => onPick(e.target.value), onchange: (e) => render(e.target.value) });
      row.append(h('label', { class: `sw custom ${colors.includes(v) ? '' : 'on'}`, title: t('custom_color'), style: { '--c': colors.includes(v) ? 'transparent' : v } }, inp, iconEl('pipette', 13)));
    }
  };
  render(value);
  row.set = render;
  return row;
}

export function field(label, input, hint) {
  return h('label', { class: 'field' }, h('span', { class: 'field-label' }, label), input, hint ? h('small', { class: 'hint' }, hint) : null);
}

// ---------- Voltar (botão físico, gesto do celular, Esc) ----------
// Telas internas registram como "voltar um passo". Vale enquanto o elemento estiver na tela.
const backStack = [];
export function onBack(el, fn) { backStack.push({ el, fn }); }
export function runBack() {
  for (let i = backStack.length - 1; i >= 0; i--) {
    const b = backStack[i];
    if (b.el && !b.el.isConnected) { backStack.splice(i, 1); continue; }
    backStack.splice(i, 1);
    if (b.fn() !== false) return true;
  }
  return false;
}

// ---------- Toque longo = botão direito ----------
// Em telas de toque (celular, tablet, monitor multitoque), segurar o dedo ~0,5 s sobre um item
// abre o mesmo menu de ações rápidas do botão direito do mouse, em todo o aplicativo.
(function installLongPress() {
  if (typeof window === 'undefined' || typeof document === 'undefined' || window.__gcpLongPress) return;
  window.__gcpLongPress = true;
  let timer = 0, sx = 0, sy = 0, target = null, fired = 0;
  const cancel = () => { clearTimeout(timer); timer = 0; target = null; };
  document.addEventListener('pointerdown', (e) => {
    if (e.pointerType !== 'touch' && e.pointerType !== 'pen') return;
    if (e.target.closest?.('input, textarea, select, [contenteditable], .no-longpress')) return;
    cancel();
    sx = e.clientX; sy = e.clientY; target = e.target;
    timer = setTimeout(() => {
      if (!target?.isConnected) return;
      fired = Date.now();
      navigator.vibrate?.(12);
      target.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: sx, clientY: sy, button: 2 }));
      timer = 0;
    }, 520);
  }, { passive: true });
  document.addEventListener('pointermove', (e) => { if (timer && Math.hypot(e.clientX - sx, e.clientY - sy) > 10) cancel(); }, { passive: true });
  document.addEventListener('pointerup', cancel, { passive: true });
  document.addEventListener('pointercancel', cancel, { passive: true });
  // Evita que o toque longo também "clique" no item ou abra o menu nativo em seguida.
  document.addEventListener('click', (e) => { if (Date.now() - fired < 650) { e.preventDefault(); e.stopPropagation(); } }, true);
  document.addEventListener('contextmenu', (e) => {
    if (!e.isTrusted) return;
    if (timer) { cancel(); fired = Date.now() - 400; return; } // o sistema já abriu o menu: não repete
    if (Date.now() - fired < 900) e.preventDefault();
  }, true);
}());
