// Toque: menu do "botão direito" só com o dedo parado por um tempo e gestos
// de voltar e avançar.
//
// O Android abre o menu de contexto do WebView com ~400 ms de dedo na tela, e
// isso acontecia ao selecionar elementos. Aqui o menu nativo do toque é
// ignorado e o app abre o seu próprio menu depois de LONG_MS com o dedo parado
// (um anel mostra o tempo enchendo; o aparelho vibra de leve ao abrir).
//
// Gestos: deslizar na barra superior (para a direita volta, para a esquerda
// avança) ou deslizar com dois dedos fora da foto. O gesto de voltar do sistema
// (borda da tela ou botão) continua valendo e chega por window.__gcpBack.
export const LONG_MS = 650;
const MOVE_TOL = 12;
const RING_DELAY = 180;

let press = null;
let suppressClickUntil = 0;
let ring = null;
let lastTouchAt = 0;

export const pure = {
  // Decide se um deslize horizontal é gesto de navegação: retorna -1 (voltar),
  // 1 (avançar) ou 0. dx/dy em px, ms = duração, width = largura da tela.
  swipeDir(dx, dy, ms, width = 400) {
    const min = Math.max(56, Math.min(120, width * 0.18));
    if (Math.abs(dx) < min) return 0;
    if (Math.abs(dx) < Math.abs(dy) * 1.6) return 0;
    if (ms > 900) return 0;
    return dx > 0 ? -1 : 1;
  },
  // O dedo continua "parado" enquanto não se afastar mais que tol.
  still(x0, y0, x, y, tol = MOVE_TOL) { return Math.hypot(x - x0, y - y0) <= tol; },
};

function showRing(x, y) {
  if (!ring) { ring = document.createElement('div'); ring.className = 'lp-ring'; }
  ring.style.left = `${x}px`; ring.style.top = `${y}px`;
  ring.style.setProperty('--p', '0%');
  document.body.append(ring);
}
function hideRing() { ring?.remove(); }

function cancelPress() {
  if (!press) return;
  clearTimeout(press.timer); clearTimeout(press.ringTimer); cancelAnimationFrame(press.raf);
  press = null;
  hideRing();
}

function firePress() {
  const p = press;
  if (!p) return;
  press = null;
  hideRing();
  navigator.vibrate?.(14);
  const ev = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: p.x, clientY: p.y, button: 2, buttons: 0 });
  ev.__gcpLong = true;
  ev.__touch = true;
  // O dedo ainda está na tela: o clique que viria ao soltar não deve valer.
  suppressClickUntil = performance.now() + 700;
  (p.target?.isConnected ? p.target : document.elementFromPoint(p.x, p.y) || document.body).dispatchEvent(ev);
}

function animateRing(p) {
  const tick = () => {
    if (press !== p) return;
    const k = Math.min(1, (performance.now() - p.t - RING_DELAY) / (LONG_MS - RING_DELAY));
    ring?.style.setProperty('--p', `${Math.round(k * 100)}%`);
    if (k < 1) p.raf = requestAnimationFrame(tick);
  };
  p.raf = requestAnimationFrame(tick);
}

// ---------- gestos de navegação ----------
let swipe = null;
let arrow = null;
function arrowEl() {
  if (!arrow) {
    arrow = document.createElement('div');
    arrow.className = 'nav-gesture';
    arrow.innerHTML = '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M15 18l-6-6 6-6"/></svg>';
  }
  return arrow;
}
function showArrow(dir, k) {
  const a = arrowEl();
  if (!a.isConnected) document.body.append(a);
  a.style.left = dir < 0 ? `${8 + k * 24}px` : 'auto';
  a.style.right = dir > 0 ? `${8 + k * 24}px` : 'auto';
  a.style.transform = dir > 0 ? 'scaleX(-1)' : 'none';
  a.style.opacity = String(Math.min(1, k * 1.4));
  a.classList.toggle('ready', k >= 1);
}
function hideArrow() { if (arrow) { arrow.style.opacity = '0'; setTimeout(() => arrow?.remove(), 150); } }

const isNavZone = (el) => !!el?.closest?.('#topbar') && !el.closest('input, textarea, select, .seg, .zoom-range, [contenteditable]');
const isTwoFingerZone = (el) => !!el && !el.closest?.('.ss-root, #stage-wrap, canvas, input[type=range], .modal, .ctx, .wa-preview, .anim-preview');

export function initTouch({ back, forward } = {}) {
  initTouchSliders();
  const coarse = () => lastTouchAt && performance.now() - lastTouchAt < 1500;

  document.addEventListener('pointerdown', (e) => {
    if (e.pointerType !== 'touch') return;
    lastTouchAt = performance.now();
    if (press) { cancelPress(); return; } // segundo dedo: não é toque longo
    const el = e.target;
    if (el?.closest?.('.ss-root')) return; // a apresentação trata o próprio toque
    // Campos de texto têm o menu do sistema (copiar, colar).
    if (el?.closest?.('input, textarea, [contenteditable], .no-longpress')) return;
    const p = { x: e.clientX, y: e.clientY, t: performance.now(), id: e.pointerId, target: el };
    p.timer = setTimeout(firePress, LONG_MS);
    p.ringTimer = setTimeout(() => { if (press === p) { showRing(p.x, p.y); animateRing(p); } }, RING_DELAY);
    press = p;
  }, true);
  document.addEventListener('pointermove', (e) => {
    if (press && e.pointerId === press.id && !pure.still(press.x, press.y, e.clientX, e.clientY)) cancelPress();
  }, true);
  const up = (e) => { if (press && e.pointerId === press.id) cancelPress(); };
  document.addEventListener('pointerup', up, true);
  document.addEventListener('pointercancel', up, true);
  window.addEventListener('blur', cancelPress);
  window.addEventListener('scroll', cancelPress, true);

  // O menu nativo do toque (rápido demais) não abre nada: só o nosso, depois do tempo.
  document.addEventListener('contextmenu', (e) => {
    if (e.__gcpLong) return;
    // Mouse e caneta com botão de verdade (Chromebook, tablet com mouse): passam.
    if (e.pointerType === 'mouse' || e.pointerType === 'pen') return;
    if (e.pointerType === 'touch' || e.sourceCapabilities?.firesTouchEvents || coarse()) { e.preventDefault(); e.stopImmediatePropagation(); }
  }, true);
  document.addEventListener('click', (e) => {
    if (performance.now() < suppressClickUntil) { e.preventDefault(); e.stopImmediatePropagation(); suppressClickUntil = 0; }
  }, true);

  // Botões de voltar e avançar do mouse (Chromebook, desktop).
  window.addEventListener('mouseup', (e) => {
    if (e.button === 3 && back) { e.preventDefault(); back(); }
    if (e.button === 4 && forward) { e.preventDefault(); forward(); }
  });

  // Deslizar na barra superior (um dedo) ou com dois dedos fora da foto.
  const fingers = new Map();
  document.addEventListener('pointerdown', (e) => {
    if (e.pointerType !== 'touch') return;
    fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (fingers.size === 1 && isNavZone(e.target)) swipe = { x: e.clientX, y: e.clientY, t: performance.now(), n: 1, id: e.pointerId };
    else if (fingers.size === 2 && isTwoFingerZone(e.target)) {
      const pts = [...fingers.values()];
      swipe = { x: (pts[0].x + pts[1].x) / 2, y: (pts[0].y + pts[1].y) / 2, t: performance.now(), n: 2 };
    } else if (fingers.size > 2) swipe = null;
  }, true);
  const centre = () => { const pts = [...fingers.values()]; return { x: pts.reduce((a, p) => a + p.x, 0) / pts.length, y: pts.reduce((a, p) => a + p.y, 0) / pts.length }; };
  document.addEventListener('pointermove', (e) => {
    if (!fingers.has(e.pointerId)) return;
    fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (!swipe || fingers.size !== swipe.n) return;
    const c = centre();
    const dx = c.x - swipe.x, dy = c.y - swipe.y;
    if (Math.abs(dx) > 16 && Math.abs(dx) > Math.abs(dy) * 1.3) {
      const min = Math.max(56, Math.min(120, window.innerWidth * 0.18));
      showArrow(dx > 0 ? -1 : 1, Math.min(1, Math.abs(dx) / min));
      swipe.moved = true;
    }
  }, true);
  const end = (e) => {
    if (!fingers.has(e.pointerId)) return;
    const c = centre();
    fingers.delete(e.pointerId);
    if (!swipe) return;
    const s = swipe;
    swipe = null;
    hideArrow();
    const dir = pure.swipeDir(c.x - s.x, c.y - s.y, performance.now() - s.t, window.innerWidth);
    if (!dir || !s.moved) return;
    suppressClickUntil = performance.now() + 400;
    navigator.vibrate?.(8);
    if (dir < 0) back?.(); else forward?.();
  };
  document.addEventListener('pointerup', end, true);
  document.addEventListener('pointercancel', (e) => { fingers.delete(e.pointerId); swipe = null; hideArrow(); }, true);
}

// ---------- controles deslizantes no toque ----------
// No celular, rolar o painel com o dedo não pode mexer nos controles. O
// controle ignora o toque (CSS) e quem decide é o gesto: deslizar na
// horizontal ajusta (a partir do valor atual, sem pular), na vertical rola a
// página, e um toque simples fora da bolinha leva o valor até ali.
export const sliderPure = {
  // 'drag', 'scroll' ou '' (ainda indeciso), pelo deslocamento do dedo.
  intent(dx, dy) {
    const ax = Math.abs(dx), ay = Math.abs(dy);
    if (ay > 9 && ay >= ax * 0.9) return 'scroll';
    if (ax > 8 && ax > ay * 1.3) return 'drag';
    return '';
  },
  // Valor depois de arrastar dx px num trilho de largura w (relativo ao inicial).
  dragValue(v0, dx, w, min, max, step) {
    const v = v0 + (dx / Math.max(1, w)) * (max - min);
    const st = step > 0 ? step : 1;
    const snapped = Math.round((v - min) / st) * st + min;
    return Math.min(max, Math.max(min, +snapped.toFixed(6)));
  },
};

function rangeAt(x, y) {
  let best = null, bd = Infinity;
  for (const r of document.querySelectorAll('input[type=range]')) {
    if (r.disabled) continue;
    const b = r.getBoundingClientRect();
    if (!b.width || x < b.left - 6 || x > b.right + 6 || y < b.top - 16 || y > b.bottom + 16) continue;
    const d = Math.abs(y - (b.top + b.height / 2));
    if (d < bd) { bd = d; best = r; }
  }
  return best;
}

function initTouchSliders() {
  const root = document.documentElement;
  const mark = () => root.classList.add('coarse');
  if (root.classList.contains('android') || window.matchMedia?.('(pointer: coarse)').matches) mark();
  let g = null;
  const fire = (inp, type) => inp.dispatchEvent(new Event(type, { bubbles: true }));
  document.addEventListener('pointerdown', (e) => {
    if (e.pointerType !== 'touch') return;
    mark();
    if (e.target?.closest?.('.ss-root')) return;
    const inp = rangeAt(e.clientX, e.clientY);
    if (!inp) return;
    g = { inp, id: e.pointerId, x0: e.clientX, y0: e.clientY, v0: +inp.value, t0: performance.now(), mode: '' };
  }, true);
  document.addEventListener('pointermove', (e) => {
    if (!g || e.pointerId !== g.id) return;
    const dx = e.clientX - g.x0, dy = e.clientY - g.y0;
    if (!g.mode) g.mode = sliderPure.intent(dx, dy);
    if (g.mode !== 'drag') return;
    const b = g.inp.getBoundingClientRect();
    const v = sliderPure.dragValue(g.v0, dx, b.width, +g.inp.min || 0, +g.inp.max || 100, +g.inp.step || 1);
    if (+g.inp.value !== v) { g.inp.value = v; fire(g.inp, 'input'); }
    g.moved = true;
  }, true);
  const end = (e, cancel) => {
    if (!g || e.pointerId !== g.id) return;
    const gg = g; g = null;
    if (gg.mode === 'drag') { if (gg.moved) fire(gg.inp, 'change'); return; }
    if (cancel || gg.mode === 'scroll' || performance.now() - gg.t0 > 450) return;
    // Toque simples: leva o valor até o ponto tocado (na bolinha, nada muda).
    const inp = gg.inp, b = inp.getBoundingClientRect();
    const min = +inp.min || 0, max = +inp.max || 100;
    const thumbX = b.left + ((+inp.value - min) / (max - min || 1)) * b.width;
    if (Math.abs(e.clientX - thumbX) < 18) return;
    const v = sliderPure.dragValue(min, e.clientX - b.left, b.width, min, max, +inp.step || 1);
    if (+inp.value !== v) { inp.value = v; fire(inp, 'input'); fire(inp, 'change'); }
  };
  document.addEventListener('pointerup', (e) => end(e, false), true);
  document.addEventListener('pointercancel', (e) => end(e, true), true);
}
