// Modo apresentação: tela cheia própria, com barra de controles (anterior,
// tocar/pausar, próxima, tempo por foto, transição, repetir, aleatório, tela
// cheia e sair), barra de progresso do slide e várias transições.
// Funciona com mouse, teclado e toque: tocar mostra/esconde os controles,
// deslizar para os lados troca a foto e deslizar para baixo sai.
import { app, saveSettings } from './state.js';
import { t } from './i18n.js';
import { h, iconEl } from './ui.js';
import { decodeBytes } from './doc.js';

import { TRANSITIONS, INTERVALS, pickTransition, stepIndex, shuffled } from './slideplan.js';

export { TRANSITIONS, INTERVALS };
const DUR = 700; // ms da transição

let live = null;
export const slideshowOpen = () => !!live;
export const closeSlideshow = () => live?.exit();

// items: [{ path, name }]; start: índice inicial. onExit(i) recebe a última foto mostrada.
export function openSlideshow({ items, start = 0, onExit } = {}) {
  if (live || !items?.length) return;
  const S = app.settings;
  const cfg = {
    interval: INTERVALS.includes(S.slideInterval) ? S.slideInterval : 4,
    transition: TRANSITIONS.includes(S.slideTransition) ? S.slideTransition : 'fade',
    loop: S.slideLoop ?? true,
    shuffle: !!S.slideShuffle,
  };
  const n = items.length;
  let order = cfg.shuffle ? shuffled(n, start) : [...Array(n).keys()];
  let pos = order.indexOf(start);
  let playing = n > 1;
  let touchUI = !window.matchMedia('(pointer: fine)').matches;
  let elapsed = 0, last = performance.now(), raf = 0, hideT = 0, busyLoad = false, lastTr = '';
  const cache = new Map();

  const P = window.prisma;
  const fitCanvas = (c) => {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const W = innerWidth * dpr, H = innerHeight * dpr;
    const s = Math.min(1, Math.max(W / c.width, H / c.height) * 1.15);
    if (s >= 0.999) return c;
    const o = document.createElement('canvas');
    o.width = Math.max(1, Math.round(c.width * s)); o.height = Math.max(1, Math.round(c.height * s));
    const x = o.getContext('2d'); x.imageSmoothingQuality = 'high'; x.drawImage(c, 0, 0, o.width, o.height);
    return o;
  };
  const load = (i) => {
    if (!cache.has(i)) {
      const it = items[i];
      cache.set(i, P.fs.read(it.path).then((b) => decodeBytes(b, it.name)).then(fitCanvas).catch(() => null));
      if (cache.size > 6) for (const k of cache.keys()) { if (k !== i && cache.size > 6) cache.delete(k); }
    }
    return cache.get(i);
  };

  // Estrutura
  const stage = h('div', { class: 'ss-stage' });
  const bar = h('div', { class: 'ss-progress' }, h('i'));
  const counter = h('span', { class: 'ss-count' });
  const title = h('span', { class: 'ss-title ellipsis' });
  const playBtn = h('button', { class: 'ss-btn ss-play', title: t('ss_pause'), onclick: () => setPlaying(!playing) });
  const ib = (icon, label, fn, cls = '') => h('button', { class: `ss-btn ${cls}`, title: label, 'aria-label': label, onclick: fn }, iconEl(icon, 20));
  const sel = (opts, val, fn, label) => h('label', { class: 'ss-sel', title: label },
    h('select', { 'aria-label': label, onchange: (e) => fn(e.target.value) }, opts.map((o) => h('option', { value: o.value, selected: String(o.value) === String(val) }, o.label))));
  const loopBtn = ib('repeat', t('ss_loop'), () => { cfg.loop = !cfg.loop; save(); sync(); }, 'ss-toggle');
  const shufBtn = ib('shuffle', t('ss_shuffle'), () => {
    cfg.shuffle = !cfg.shuffle; save();
    const cur = order[pos]; order = cfg.shuffle ? shuffled(n, cur) : [...Array(n).keys()]; pos = order.indexOf(cur); sync(); preload();
  }, 'ss-toggle');
  const fsBtn = ib('maximize', t('ss_fullscreen'), () => toggleFS());
  const top = h('div', { class: 'ss-top' }, title, counter, ib('x', t('ss_exit'), () => exit(), 'ss-exit'));
  const controls = h('div', { class: 'ss-controls' },
    h('div', { class: 'ss-row' },
      h('div', { class: 'ss-main' },
        ib('chevronLeft', t('previous'), () => go(-1, true)),
        playBtn,
        ib('chevronRight', t('next'), () => go(1, true)),
        ib('stop', t('ss_stop'), () => exit(), 'ss-stop')),
      h('div', { class: 'ss-opts' },
        h('span', { class: 'ss-opt' }, iconEl('clock', 16), sel(INTERVALS.map((s) => ({ value: s, label: `${s} s` })), cfg.interval, (v) => { cfg.interval = +v; save(); }, t('ss_interval'))),
        h('span', { class: 'ss-opt' }, iconEl('film', 16), sel(TRANSITIONS.map((x) => ({ value: x, label: t(`ss_tr_${x}`) })), cfg.transition, (v) => { cfg.transition = v; save(); }, t('ss_transition'))),
        loopBtn, shufBtn, fsBtn)));
  const root = h('div', { class: 'ss-root ss-ui', role: 'dialog', 'aria-label': t('slideshow'), tabindex: '-1' }, stage, top, controls, bar);
  document.body.append(root);
  if (touchUI && !S.slideHintSeen) {
    const hint = h('div', { class: 'ss-hint' }, t('ss_hint'));
    root.append(hint);
    setTimeout(() => hint.remove(), 5000);
    S.slideHintSeen = true; saveSettings();
  }
  root.focus();

  function save() { Object.assign(app.settings, { slideInterval: cfg.interval, slideTransition: cfg.transition, slideLoop: cfg.loop, slideShuffle: cfg.shuffle }); saveSettings(); }
  function sync() {
    const it = items[order[pos]];
    counter.textContent = `${pos + 1} / ${n}`;
    title.textContent = it?.name || '';
    playBtn.replaceChildren(iconEl(playing ? 'pause' : 'play', 26));
    playBtn.title = playing ? t('ss_pause') : t('ss_play');
    playBtn.setAttribute('aria-label', playBtn.title);
    root.classList.toggle('ss-paused', !playing);
    loopBtn.classList.toggle('on', cfg.loop); loopBtn.setAttribute('aria-pressed', cfg.loop);
    shufBtn.classList.toggle('on', cfg.shuffle); shufBtn.setAttribute('aria-pressed', cfg.shuffle);
  }
  function setPlaying(v) {
    playing = v && n > 1;
    last = performance.now();
    sync(); poke();
  }
  function preload() { for (const d of [1, -1]) { const k = stepIndex(pos, d, n, true); if (k >= 0) load(order[k]); } }

  // Mostra a foto de índice "pos" com a transição escolhida.
  async function show(dir = 1, instant = false) {
    busyLoad = true;
    const c = await load(order[pos]);
    busyLoad = false;
    if (!live) return;
    const slide = h('div', { class: 'ss-slide' });
    if (c) { c.classList.add('ss-img'); slide.append(c.parentNode ? cloneCanvas(c) : c); } else slide.append(h('div', { class: 'ss-err' }, iconEl('alert', 28), items[order[pos]]?.name || ''));
    const tr = instant ? 'none' : pickTransition(cfg.transition, lastTr);
    lastTr = tr;
    const old = [...stage.children];
    slide.style.setProperty('--dir', dir < 0 ? -1 : 1);
    slide.classList.add(`in-${tr}`);
    if (tr === 'kenburns') slide.style.setProperty('--kb', `${cfg.interval + DUR / 1000}s`);
    for (const o of old) { o.style.setProperty('--dir', dir < 0 ? -1 : 1); o.classList.add(`out-${tr}`); setTimeout(() => o.remove(), tr === 'none' ? 0 : DUR + 50); }
    stage.append(slide);
    elapsed = 0; last = performance.now();
    sync(); preload();
  }
  function cloneCanvas(c) { const o = document.createElement('canvas'); o.width = c.width; o.height = c.height; o.getContext('2d').drawImage(c, 0, 0); o.className = 'ss-img'; return o; }

  function go(dir, manual = false) {
    if (busyLoad) return;
    const k = stepIndex(pos, dir, n, cfg.loop || manual);
    if (k < 0) { setPlaying(false); return; }
    pos = k;
    show(dir);
    if (manual && root.classList.contains('ss-ui')) poke();
  }

  function tick(now) {
    raf = requestAnimationFrame(tick);
    if (!playing || busyLoad || document.hidden) { last = now; return; }
    elapsed += now - last; last = now;
    const total = cfg.interval * 1000;
    bar.firstChild.style.transform = `scaleX(${Math.min(1, elapsed / total)})`;
    if (elapsed >= total) go(1);
  }

  // Controles somem sozinhos enquanto toca; voltam com mouse, toque ou tecla.
  function poke() {
    root.classList.add('ss-ui');
    clearTimeout(hideT);
    // Tocando: some em 2,8 s. Pausado: no celular some em 5 s (a foto fica
    // limpa e um toque traz tudo de volta); no computador fica à mostra.
    const ms = playing ? 2800 : (touchUI ? 5000 : 0);
    if (ms) hideT = setTimeout(() => { if (!controls.contains(document.activeElement) || touchUI) { if (!controls.matches(':hover') || touchUI) root.classList.remove('ss-ui'); } }, ms);
  }
  function toggleFS() {
    if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {});
    else root.requestFullscreen?.().catch(() => {});
  }

  const onKey = (e) => {
    if (e.target.tagName === 'SELECT' && !['Escape', ' '].includes(e.key)) return;
    const k = e.key;
    const map = {
      ' ': () => setPlaying(!playing), k: () => setPlaying(!playing), Enter: () => setPlaying(!playing),
      ArrowRight: () => go(1, true), PageDown: () => go(1, true), ArrowLeft: () => go(-1, true), PageUp: () => go(-1, true),
      Home: () => { pos = 0; show(-1); }, End: () => { pos = n - 1; show(1); },
      Escape: () => exit(), f: () => toggleFS(), F: () => toggleFS(),
      '+': () => bump(1), '=': () => bump(1), '-': () => bump(-1),
      t: () => { cfg.transition = TRANSITIONS[(TRANSITIONS.indexOf(cfg.transition) + 1) % TRANSITIONS.length]; save(); controls.querySelectorAll('select')[1].value = cfg.transition; },
    };
    const fn = map[k];
    if (!fn) return;
    e.preventDefault(); e.stopPropagation();
    fn(); poke();
  };
  function bump(d) {
    const i = Math.max(0, Math.min(INTERVALS.length - 1, INTERVALS.indexOf(cfg.interval) + d));
    cfg.interval = INTERVALS[i]; save();
    controls.querySelector('select').value = String(cfg.interval);
  }

  // Toque e mouse no palco
  let sx = 0, sy = 0, st = 0, sid = null;
  root.addEventListener('pointerdown', (e) => { touchUI = e.pointerType !== 'mouse'; }, true);
  stage.addEventListener('pointerdown', (e) => { sid = e.pointerId; sx = e.clientX; sy = e.clientY; st = performance.now(); });
  stage.addEventListener('pointerup', (e) => {
    if (e.pointerId !== sid) return;
    sid = null;
    const dx = e.clientX - sx, dy = e.clientY - sy, ax = Math.abs(dx), ay = Math.abs(dy);
    if (ax > 50 && ax > ay * 1.3) return go(dx < 0 ? 1 : -1, true);
    if (dy > 90 && ay > ax * 1.3) return exit();
    if (ax < 12 && ay < 12 && performance.now() - st < 400) {
      if (e.pointerType === 'mouse') { setPlaying(!playing); return; }
      // Toque: mostra/esconde os controles; nas bordas, troca a foto.
      const w = innerWidth;
      if (e.clientX < w * 0.18) return go(-1, true);
      if (e.clientX > w * 0.82) return go(1, true);
      if (root.classList.contains('ss-ui')) { root.classList.remove('ss-ui'); clearTimeout(hideT); } else poke();
    }
  });
  stage.addEventListener('dblclick', (e) => { e.preventDefault(); toggleFS(); });
  controls.addEventListener('pointerdown', () => poke());
  top.addEventListener('pointerdown', () => poke());
  controls.addEventListener('change', () => poke());
  root.addEventListener('pointermove', (e) => { if (e.pointerType === 'mouse') poke(); });
  root.addEventListener('wheel', (e) => { e.preventDefault(); if (Math.abs(e.deltaY) > 20) go(e.deltaY > 0 ? 1 : -1, true); }, { passive: false });
  const onVis = () => { last = performance.now(); };
  const onFS = () => { fsBtn.replaceChildren(iconEl(document.fullscreenElement ? 'fit' : 'maximize', 20)); fsBtn.classList.toggle('on', !!document.fullscreenElement); };
  const onResize = () => cache.clear();
  window.addEventListener('keydown', onKey, true);
  document.addEventListener('visibilitychange', onVis);
  document.addEventListener('fullscreenchange', onFS);
  window.addEventListener('resize', onResize);

  function exit() {
    if (!live) return;
    live = null;
    cancelAnimationFrame(raf); clearTimeout(hideT);
    window.removeEventListener('keydown', onKey, true);
    document.removeEventListener('visibilitychange', onVis);
    document.removeEventListener('fullscreenchange', onFS);
    window.removeEventListener('resize', onResize);
    if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {});
    root.classList.add('ss-leaving');
    setTimeout(() => root.remove(), 200);
    onExit?.(order[pos]);
  }

  live = { exit, toggle: () => setPlaying(!playing) };
  if (!document.fullscreenElement && window.matchMedia('(pointer: fine)').matches) root.requestFullscreen?.().catch(() => {});
  onFS();
  sync();
  show(1, true);
  poke();
  raf = requestAnimationFrame(tick);
  return live;
}
