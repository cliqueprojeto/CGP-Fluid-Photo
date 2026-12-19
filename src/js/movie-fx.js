// Editor de Filmes: transições, elementos sobre o vídeo (figurinhas, emojis, ícones, formas,
// textos prontos, botões de redes sociais, desfoque/pixelização, teclas, desenhos e molduras),
// animações com quadros-chave e modelos prontos por finalidade.
// Desenha apenas em contextos 2D recebidos; não depende do restante da interface.

const TAU = Math.PI * 2;
export const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
export const easeInOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const easeOutBack = (t) => { const c1 = 1.70158, c3 = c1 + 1; return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2); };
const easeOutElastic = (t) => (t === 0 || t === 1 ? t : Math.pow(2, -10 * t) * Math.sin((t * 10 - 0.75) * (TAU / 3)) + 1);
const lerp = (a, b, t) => a + (b - a) * t;
let uidN = 0;
export const ouid = () => `o${Date.now().toString(36)}${(uidN++).toString(36)}`;

// ======================= TRANSIÇÕES =======================
function star(x, cx, cy, r, n = 5, inner = 0.45) {
  x.beginPath();
  for (let i = 0; i < n * 2; i++) {
    const rr = i % 2 ? r * inner : r;
    const a = -Math.PI / 2 + (i * Math.PI) / n;
    x.lineTo(cx + Math.cos(a) * rr, cy + Math.sin(a) * rr);
  }
  x.closePath();
}
function heart(x, cx, cy, s) {
  x.beginPath();
  x.moveTo(cx, cy + s * 0.35);
  x.bezierCurveTo(cx - s * 1.1, cy - s * 0.35, cx - s * 0.45, cy - s * 1.05, cx, cy - s * 0.45);
  x.bezierCurveTo(cx + s * 0.45, cy - s * 1.05, cx + s * 1.1, cy - s * 0.35, cx, cy + s * 0.35);
  x.closePath();
}
const clipDraw = (x, b, path) => { x.save(); x.beginPath(); path(); x.clip(); x.drawImage(b, 0, 0); x.restore(); };
const rnd = (i) => { const s = Math.sin(i * 12.9898) * 43758.5453; return s - Math.floor(s); };

// Cada transição: (x, W, H, a, b, p) com p já suavizado (0→1).
const TR = {
  none: (x, W, H, a, b, p) => x.drawImage(p < 0.5 ? a : b, 0, 0),
  cross: (x, W, H, a, b, p) => { x.drawImage(a, 0, 0); x.globalAlpha = p; x.drawImage(b, 0, 0); },
  black: (x, W, H, a, b, p) => { x.fillStyle = '#000'; x.fillRect(0, 0, W, H); if (p < 0.5) { x.globalAlpha = 1 - p * 2; x.drawImage(a, 0, 0); } else { x.globalAlpha = p * 2 - 1; x.drawImage(b, 0, 0); } },
  white: (x, W, H, a, b, p) => { x.fillStyle = '#fff'; x.fillRect(0, 0, W, H); if (p < 0.5) { x.globalAlpha = 1 - p * 2; x.drawImage(a, 0, 0); } else { x.globalAlpha = p * 2 - 1; x.drawImage(b, 0, 0); } },
  flash: (x, W, H, a, b, p) => { x.drawImage(p < 0.5 ? a : b, 0, 0); x.globalAlpha = Math.max(0, 1 - Math.abs(p - 0.5) * 4); x.fillStyle = '#fff'; x.fillRect(0, 0, W, H); },
  slide: (x, W, H, a, b, p) => { x.drawImage(a, -p * W * 0.3, 0); x.shadowColor = 'rgba(0,0,0,.5)'; x.shadowBlur = 30; x.drawImage(b, (1 - p) * W, 0); },
  slideR: (x, W, H, a, b, p) => { x.drawImage(a, p * W * 0.3, 0); x.shadowColor = 'rgba(0,0,0,.5)'; x.shadowBlur = 30; x.drawImage(b, -(1 - p) * W, 0); },
  slideUp: (x, W, H, a, b, p) => { x.drawImage(a, 0, -p * H * 0.3); x.shadowColor = 'rgba(0,0,0,.5)'; x.shadowBlur = 30; x.drawImage(b, 0, (1 - p) * H); },
  slideDown: (x, W, H, a, b, p) => { x.drawImage(a, 0, p * H * 0.3); x.shadowColor = 'rgba(0,0,0,.5)'; x.shadowBlur = 30; x.drawImage(b, 0, -(1 - p) * H); },
  push: (x, W, H, a, b, p) => { x.drawImage(a, -p * W, 0); x.drawImage(b, (1 - p) * W, 0); },
  pushR: (x, W, H, a, b, p) => { x.drawImage(a, p * W, 0); x.drawImage(b, -(1 - p) * W, 0); },
  pushUp: (x, W, H, a, b, p) => { x.drawImage(a, 0, -p * H); x.drawImage(b, 0, (1 - p) * H); },
  pushDown: (x, W, H, a, b, p) => { x.drawImage(a, 0, p * H); x.drawImage(b, 0, -(1 - p) * H); },
  whip: (x, W, H, a, b, p) => {
    const bl = Math.round(Math.sin(p * Math.PI) * 22);
    x.filter = bl ? `blur(${bl}px)` : 'none';
    x.drawImage(a, -p * W, 0); x.drawImage(b, (1 - p) * W, 0);
  },
  wipe: (x, W, H, a, b, p) => { x.drawImage(a, 0, 0); clipDraw(x, b, () => x.rect(0, 0, W * p, H)); },
  wipeR: (x, W, H, a, b, p) => { x.drawImage(a, 0, 0); clipDraw(x, b, () => x.rect(W * (1 - p), 0, W * p, H)); },
  wipeUp: (x, W, H, a, b, p) => { x.drawImage(a, 0, 0); clipDraw(x, b, () => x.rect(0, H * (1 - p), W, H * p)); },
  wipeDown: (x, W, H, a, b, p) => { x.drawImage(a, 0, 0); clipDraw(x, b, () => x.rect(0, 0, W, H * p)); },
  wipeDiag: (x, W, H, a, b, p) => { x.drawImage(a, 0, 0); const d = (W + H) * p * 1.05; clipDraw(x, b, () => { x.moveTo(0, 0); x.lineTo(d, 0); x.lineTo(0, d); x.closePath(); }); },
  barnH: (x, W, H, a, b, p) => { x.drawImage(a, 0, 0); clipDraw(x, b, () => x.rect(W / 2 - (W / 2) * p, 0, W * p, H)); },
  barnV: (x, W, H, a, b, p) => { x.drawImage(a, 0, 0); clipDraw(x, b, () => x.rect(0, H / 2 - (H / 2) * p, W, H * p)); },
  doors: (x, W, H, a, b, p) => { x.drawImage(b, 0, 0); x.drawImage(a, 0, 0, W / 2, H, -p * W / 2, 0, W / 2, H); x.drawImage(a, W / 2, 0, W / 2, H, W / 2 + p * W / 2, 0, W / 2, H); },
  clock: (x, W, H, a, b, p) => { x.drawImage(a, 0, 0); clipDraw(x, b, () => { x.moveTo(W / 2, H / 2); x.arc(W / 2, H / 2, Math.hypot(W, H), -Math.PI / 2, -Math.PI / 2 + TAU * p); x.closePath(); }); },
  blinds: (x, W, H, a, b, p) => { x.drawImage(a, 0, 0); const n = 10, bh = H / n; clipDraw(x, b, () => { for (let i = 0; i < n; i++) x.rect(0, i * bh, W, bh * p); }); },
  blindsV: (x, W, H, a, b, p) => { x.drawImage(a, 0, 0); const n = 12, bw = W / n; clipDraw(x, b, () => { for (let i = 0; i < n; i++) x.rect(i * bw, 0, bw * p, H); }); },
  checker: (x, W, H, a, b, p) => {
    x.drawImage(a, 0, 0);
    const n = 8, cw = W / n, ch = H / Math.max(1, Math.round(n * H / W));
    clipDraw(x, b, () => { for (let cy = 0, r = 0; cy < H; cy += ch, r++) for (let cx = 0, c = 0; cx < W; cx += cw, c++) { const d = clamp(p * 2 - ((r + c) % 2) * 0.5, 0, 1); x.rect(cx, cy, cw * d, ch); } });
  },
  dissolve: (x, W, H, a, b, p) => {
    x.drawImage(a, 0, 0);
    const s = Math.max(8, Math.round(Math.min(W, H) / 22));
    clipDraw(x, b, () => { let i = 0; for (let cy = 0; cy < H; cy += s) for (let cx = 0; cx < W; cx += s) { if (rnd(i++) < p) x.rect(cx, cy, s + 0.5, s + 0.5); } });
  },
  circle: (x, W, H, a, b, p) => { x.drawImage(a, 0, 0); clipDraw(x, b, () => x.arc(W / 2, H / 2, Math.hypot(W, H) * 0.5 * p, 0, TAU)); },
  iris: (x, W, H, a, b, p) => {
    x.fillStyle = '#000'; x.fillRect(0, 0, W, H);
    const r = Math.hypot(W, H) * 0.5;
    if (p < 0.5) clipDraw(x, a, () => x.arc(W / 2, H / 2, r * (1 - p * 2), 0, TAU));
    else clipDraw(x, b, () => x.arc(W / 2, H / 2, r * (p * 2 - 1), 0, TAU));
  },
  square: (x, W, H, a, b, p) => { x.drawImage(a, 0, 0); const s = Math.max(W, H) * p; clipDraw(x, b, () => x.rect(W / 2 - s / 2, H / 2 - s / 2, s, s)); },
  diamond: (x, W, H, a, b, p) => { x.drawImage(a, 0, 0); const r = (W + H) * 0.55 * p; clipDraw(x, b, () => { x.moveTo(W / 2, H / 2 - r); x.lineTo(W / 2 + r, H / 2); x.lineTo(W / 2, H / 2 + r); x.lineTo(W / 2 - r, H / 2); x.closePath(); }); },
  heart: (x, W, H, a, b, p) => { x.drawImage(a, 0, 0); x.save(); heart(x, W / 2, H / 2 + H * 0.1 * p, Math.max(W, H) * 1.3 * p); x.clip(); x.drawImage(b, 0, 0); x.restore(); },
  star: (x, W, H, a, b, p) => { x.drawImage(a, 0, 0); x.save(); star(x, W / 2, H / 2, Math.max(W, H) * 1.4 * p); x.clip(); x.drawImage(b, 0, 0); x.restore(); },
  zoom: (x, W, H, a, b, p) => { const s1 = 1 + p * 0.5; x.drawImage(a, (W - W * s1) / 2, (H - H * s1) / 2, W * s1, H * s1); x.globalAlpha = p; const s2 = 0.85 + 0.15 * p; x.drawImage(b, (W - W * s2) / 2, (H - H * s2) / 2, W * s2, H * s2); },
  zoomOut: (x, W, H, a, b, p) => { const s2 = 1.5 - 0.5 * p; x.drawImage(a, 0, 0); x.globalAlpha = p; x.drawImage(b, (W - W * s2) / 2, (H - H * s2) / 2, W * s2, H * s2); },
  zoomBlur: (x, W, H, a, b, p) => {
    const k = Math.sin(p * Math.PI);
    const src = p < 0.5 ? a : b;
    for (let i = 0; i < 5; i++) { const s = 1 + k * 0.06 * i; x.globalAlpha = i ? 0.22 : 1; x.drawImage(src, (W - W * s) / 2, (H - H * s) / 2, W * s, H * s); }
  },
  blur: (x, W, H, a, b, p) => { x.filter = `blur(${Math.round(p * 18)}px)`; x.drawImage(a, 0, 0); x.filter = `blur(${Math.round((1 - p) * 18)}px)`; x.globalAlpha = p; x.drawImage(b, 0, 0); },
  spin: (x, W, H, a, b, p) => { x.fillStyle = '#000'; x.fillRect(0, 0, W, H); const ang = (p < 0.5 ? p : p - 1) * Math.PI * 0.5; const s = 1 + Math.sin(p * Math.PI) * 0.4; x.translate(W / 2, H / 2); x.rotate(ang); x.scale(s, s); x.drawImage(p < 0.5 ? a : b, -W / 2, -H / 2); },
  flip: (x, W, H, a, b, p) => { x.fillStyle = '#000'; x.fillRect(0, 0, W, H); const k = Math.abs(Math.cos(p * Math.PI)); x.translate(W / 2, 0); x.scale(Math.max(0.001, k), 1); x.drawImage(p < 0.5 ? a : b, -W / 2, 0); },
  cube: (x, W, H, a, b, p) => {
    x.fillStyle = '#000'; x.fillRect(0, 0, W, H);
    const wa = W * (1 - p), wb = W * p;
    x.drawImage(a, 0, 0, W, H, 0, H * 0.04 * p, wa, H * (1 - 0.08 * p));
    x.drawImage(b, 0, 0, W, H, wa, H * 0.04 * (1 - p), wb, H * (1 - 0.08 * (1 - p)));
  },
  glitch: (x, W, H, a, b, p) => {
    const src = p < 0.5 ? a : b;
    x.drawImage(src, 0, 0);
    const k = Math.sin(p * Math.PI);
    const n = 14;
    for (let i = 0; i < n; i++) {
      const y = rnd(i + Math.floor(p * 20) * 31) * H, hh = H * (0.01 + rnd(i * 7) * 0.06);
      const off = (rnd(i * 3 + Math.floor(p * 30)) - 0.5) * W * 0.25 * k;
      x.drawImage(rnd(i) < 0.5 ? a : b, 0, y, W, hh, off, y, W, hh);
    }
    x.globalCompositeOperation = 'screen'; x.globalAlpha = 0.35 * k;
    x.drawImage(src, W * 0.012 * k, 0); x.drawImage(src, -W * 0.012 * k, 0);
  },
  pixelate: (x, W, H, a, b, p) => {
    const k = Math.sin(p * Math.PI);
    const s = Math.max(1, Math.round(1 + k * 40));
    const t = PX.c || (PX.c = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(8, 8) : document.createElement('canvas'));
    t.width = Math.max(2, Math.round(W / s)); t.height = Math.max(2, Math.round(H / s));
    const tx = t.getContext('2d');
    tx.drawImage(p < 0.5 ? a : b, 0, 0, t.width, t.height);
    x.imageSmoothingEnabled = false;
    x.drawImage(t, 0, 0, W, H);
  },
  shake: (x, W, H, a, b, p) => { const k = Math.sin(p * Math.PI) * 0.05; x.translate((rnd(p * 99) - 0.5) * W * k, (rnd(p * 77) - 0.5) * H * k); x.drawImage(a, 0, 0); x.globalAlpha = p; x.drawImage(b, 0, 0); },
  burn: (x, W, H, a, b, p) => {
    x.drawImage(a, 0, 0); x.globalAlpha = p; x.drawImage(b, 0, 0); x.globalAlpha = 1;
    const k = Math.sin(p * Math.PI);
    const g = x.createRadialGradient(W * (0.2 + 0.6 * p), H * 0.5, 0, W * (0.2 + 0.6 * p), H * 0.5, Math.max(W, H) * 0.9);
    g.addColorStop(0, `rgba(255,200,120,${0.95 * k})`); g.addColorStop(0.4, `rgba(255,110,40,${0.6 * k})`); g.addColorStop(1, 'rgba(120,20,0,0)');
    x.globalCompositeOperation = 'screen'; x.fillStyle = g; x.fillRect(0, 0, W, H);
  },
  leak: (x, W, H, a, b, p) => {
    x.drawImage(a, 0, 0); x.globalAlpha = p; x.drawImage(b, 0, 0); x.globalAlpha = 1;
    const k = Math.sin(p * Math.PI);
    const g = x.createLinearGradient(W * (p - 0.5), 0, W * (p + 0.5), H);
    g.addColorStop(0, 'rgba(255,90,160,0)'); g.addColorStop(0.5, `rgba(255,170,90,${0.8 * k})`); g.addColorStop(1, 'rgba(255,240,180,0)');
    x.globalCompositeOperation = 'screen'; x.fillStyle = g; x.fillRect(0, 0, W, H);
  },
};
const PX = { c: null };
export const TRANSITION_GROUPS = [
  ['basic', ['none', 'cross', 'black', 'white', 'flash', 'blur']],
  ['move', ['slide', 'slideR', 'slideUp', 'slideDown', 'push', 'pushR', 'pushUp', 'pushDown', 'whip']],
  ['wipe', ['wipe', 'wipeR', 'wipeUp', 'wipeDown', 'wipeDiag', 'barnH', 'barnV', 'doors', 'clock', 'blinds', 'blindsV', 'checker', 'dissolve']],
  ['shape', ['circle', 'iris', 'square', 'diamond', 'heart', 'star']],
  ['dynamic', ['zoom', 'zoomOut', 'zoomBlur', 'spin', 'flip', 'cube', 'shake']],
  ['style', ['glitch', 'pixelate', 'burn', 'leak']],
];
export const TRANSITION_IDS = TRANSITION_GROUPS.flatMap((g) => g[1]);
export function drawTransition(x, W, H, a, b, type, p) {
  const fn = TR[type] || TR.cross;
  x.save();
  try { fn(x, W, H, a, b, p); } finally { x.restore(); }
}

// ======================= ELEMENTOS (overlays) =======================
export const EMOJIS = ('😀 😂 🤣 😍 🥰 😎 🤩 🥳 😮 😱 😭 😡 🤔 🙄 😴 🤯 🥶 🤗 😇 🤠 👍 👎 👏 🙌 🙏 💪 👀 ✌️ 🤞 👋 ❤️ 🧡 💛 💚 💙 💜 🖤 💔 💯 🔥 ✨ ⭐ 🌟 💥 💫 ⚡ 🎉 🎊 🎈 🎁 🏆 🥇 ⚽ 🏀 🎯 🎮 🎬 🎤 🎧 🎵 🎶 📸 📹 🎥 📺 💡 📌 📍 ✅ ❌ ⚠️ ❓ ❗ 💬 💭 🔔 📣 🚀 ✈️ 🚗 🏠 🌍 🌈 ☀️ 🌙 ⛄ 🌸 🌹 🍀 🍕 🍔 🍦 ☕ 🍺 🍷 🎂 💰 💸 💎 🛒 📚 ✏️ 🧠 💻 📱 ⏰ ⌛ 🔒 🔑 👑 💀 👻 🎃 🤖 👽 🐶 🐱 🦄 🐝 🦋').split(' ');
export const ICON_STICKERS = ['heart', 'star', 'check', 'x', 'arrowUp', 'arrowRight', 'zap', 'sparkles', 'music', 'camera', 'film', 'mic', 'bell', 'flag', 'mapPin', 'clock', 'calendar', 'user', 'users', 'home', 'search', 'share', 'download', 'link', 'mail', 'phone', 'globe', 'tag', 'gift', 'trophy', 'sun', 'moon', 'cloud', 'umbrella', 'coffee', 'cart', 'lock', 'key', 'info', 'alert', 'thumbsUp', 'play', 'pause', 'headphones', 'magnet', 'activity'];
export const SOCIAL = [
  { id: 'subscribe', label: 'INSCREVA-SE', icon: 'bell', bg: '#ff0033', fg: '#fff' },
  { id: 'like', label: 'CURTIR', icon: 'thumbsUp', bg: '#1877f2', fg: '#fff' },
  { id: 'share', label: 'COMPARTILHAR', icon: 'share', bg: '#00b894', fg: '#fff' },
  { id: 'follow', label: 'SEGUIR', icon: 'user', bg: '#e1306c', fg: '#fff' },
  { id: 'comment', label: 'COMENTE', icon: 'mail', bg: '#6c5ce7', fg: '#fff' },
  { id: 'save', label: 'SALVAR', icon: 'download', bg: '#111', fg: '#fff' },
  { id: 'link', label: 'LINK NA BIO', icon: 'link', bg: '#fff', fg: '#111' },
  { id: 'swipe', label: 'ARRASTE PARA CIMA', icon: 'arrowUp', bg: 'rgba(0,0,0,.55)', fg: '#fff' },
  { id: 'live', label: 'AO VIVO', icon: 'activity', bg: '#e11d48', fg: '#fff' },
  { id: 'new', label: 'NOVO VÍDEO', icon: 'play', bg: '#ffd60a', fg: '#111' },
  { id: 'handle', label: '@seuperfil', icon: 'user', bg: 'rgba(255,255,255,.92)', fg: '#111' },
  { id: 'hashtag', label: '#tendência', icon: 'tag', bg: 'rgba(0,0,0,.6)', fg: '#fff' },
];
// Cursores de mouse/toque com ou sem efeito de clique.
export const CURSORS = ['arrow', 'arrowDark', 'hand', 'touch'];
export const CLICK_FX = ['none', 'ripple', 'ring', 'double', 'right', 'tap'];
const kfPath = (a, b, t1) => [{ t: 0, x: a[0], y: a[1], scale: 1, rot: 0, opacity: 1 }, { t: t1, x: b[0], y: b[1], scale: 1, rot: 0, opacity: 1 }];
export const CURSOR_PRESETS = [
  { id: 'arrow', cursor: 'arrow', click: 'none', clicks: [] },
  { id: 'arrowDark', cursor: 'arrowDark', click: 'none', clicks: [] },
  { id: 'hand', cursor: 'hand', click: 'none', clicks: [] },
  { id: 'click', cursor: 'arrow', click: 'ripple' },
  { id: 'clickDark', cursor: 'arrowDark', click: 'ring' },
  { id: 'handClick', cursor: 'hand', click: 'ring' },
  { id: 'halo', cursor: 'arrow', click: 'ripple', halo: true },
  { id: 'double', cursor: 'arrow', click: 'double' },
  { id: 'right', cursor: 'arrow', click: 'right' },
  { id: 'touch', cursor: 'touch', click: 'tap' },
  { id: 'move', cursor: 'arrow', click: 'ripple', clicks: [1.4], kf: kfPath([0.28, 0.75], [0.58, 0.42], 1.1) },
  { id: 'moveHand', cursor: 'hand', click: 'ring', halo: true, clicks: [1.4], kf: kfPath([0.72, 0.8], [0.45, 0.45], 1.1) },
];
const CUR_ARROW = 'M0 0L0 16L3.8 12.4L6.4 18.3L9 17.2L6.5 11.4L11.6 11.4Z';
const CUR_HAND = 'M5 1.6C5 .7 5.7 0 6.5 0S8 .7 8 1.6V8.2c.3-.5.8-.8 1.4-.8.8 0 1.4.5 1.5 1.2.3-.4.8-.6 1.3-.6.8 0 1.5.6 1.5 1.4.3-.3.7-.4 1.1-.4.9 0 1.5.7 1.5 1.5V15c0 2.8-2.2 5-5 5H9.6c-1.6 0-3.1-.8-4-2.1L2.3 13.3c-.5-.7-.4-1.6.3-2.1.7-.5 1.6-.4 2.1.3L5 12V1.6z';
let curPaths = null;
function drawCursor(x, o, local, U) {
  const s = o.size * U;
  const acc = o.accent || '#ffd60a';
  const base = (o.clicks || []).flatMap((c) => (o.click === 'double' ? [c, c + 0.22] : [c]));
  const phases = base.map((c) => local - c).filter((d) => d >= 0 && d < 0.6);
  const pressed = phases.some((d) => d < 0.14);
  if (o.halo) { x.fillStyle = acc; x.globalAlpha *= 0.32; x.beginPath(); x.arc(0, 0, s * 0.62, 0, TAU); x.fill(); x.globalAlpha /= 0.32; }
  if (o.click !== 'none') {
    for (const d of phases) {
      const k = d / 0.6;
      const a0 = x.globalAlpha;
      if (o.click === 'ring' || o.click === 'tap') {
        x.globalAlpha = a0 * 0.55 * (1 - k); x.fillStyle = acc; x.beginPath(); x.arc(0, 0, s * (0.18 + k * 0.55), 0, TAU); x.fill();
      } else {
        x.strokeStyle = acc; x.lineWidth = s * 0.07;
        for (const off of [0, 0.25]) { const kk = clamp(k - off, 0, 1); if (kk <= 0 || kk >= 1) continue; x.globalAlpha = a0 * (1 - kk); x.beginPath(); x.arc(0, 0, s * (0.15 + kk * 0.85), 0, TAU); x.stroke(); }
      }
      x.globalAlpha = a0;
    }
  }
  x.save();
  if (pressed) x.scale(0.86, 0.86);
  x.shadowColor = 'rgba(0,0,0,.45)'; x.shadowBlur = s * 0.18; x.shadowOffsetY = s * 0.05;
  if (o.cursor === 'touch') {
    x.fillStyle = 'rgba(255,255,255,.6)'; x.beginPath(); x.arc(0, 0, s * 0.3, 0, TAU); x.fill();
    x.shadowColor = 'transparent'; x.strokeStyle = 'rgba(0,0,0,.35)'; x.lineWidth = s * 0.035; x.stroke();
  } else {
    if (!curPaths) curPaths = { arrow: new Path2D(CUR_ARROW), hand: new Path2D(CUR_HAND) };
    const hand = o.cursor === 'hand';
    const k = s / (hand ? 20 : 18.3);
    x.scale(k, k);
    if (hand) x.translate(-6.5, 0);
    const dark = o.cursor === 'arrowDark';
    x.fillStyle = dark ? '#111' : (o.color || '#ffffff'); x.fill(hand ? curPaths.hand : curPaths.arrow);
    x.shadowColor = 'transparent';
    x.strokeStyle = dark ? '#fff' : '#111'; x.lineWidth = 1.1; x.lineJoin = 'round'; x.stroke(hand ? curPaths.hand : curPaths.arrow);
  }
  x.restore();
  if (o.click === 'right' && phases.length) {
    // mouse com o botão direito aceso
    const mw = s * 0.42, mh = s * 0.62, mx = s * 0.75, my = s * 0.55;
    x.fillStyle = '#f8fafc'; roundRect(x, mx, my, mw, mh, mw / 2); x.fill();
    x.fillStyle = acc; x.beginPath(); x.moveTo(mx + mw / 2, my); x.lineTo(mx + mw / 2, my + mh * 0.42); x.lineTo(mx + mw, my + mh * 0.42); x.arcTo(mx + mw, my, mx + mw / 2, my, mw / 2); x.closePath(); x.fill();
    x.strokeStyle = '#111'; x.lineWidth = s * 0.03; roundRect(x, mx, my, mw, mh, mw / 2); x.stroke();
    x.beginPath(); x.moveTo(mx, my + mh * 0.42); x.lineTo(mx + mw, my + mh * 0.42); x.moveTo(mx + mw / 2, my); x.lineTo(mx + mw / 2, my + mh * 0.42); x.stroke();
  }
  return [-s * 0.6, -s * 0.6, s * 1.9, s * 1.9];
}

export const SHAPES = ['rect', 'roundrect', 'ellipse', 'arrow', 'line', 'highlight', 'spotlight', 'blur', 'pixelate', 'star', 'heart', 'burst', 'speech', 'check', 'cross'];
export const FRAMES = ['live', 'rec', 'breaking', 'cctv', 'call', 'story', 'binoculars', 'viewfinder', 'film', 'polaroid', 'border', 'tv', 'vhs', 'comic', 'cinema', 'phone', 'neonframe'];
// Molduras com texto editável e seu texto padrão (chave de tradução).
export const FRAME_TEXT = { live: 'mv_frt_live', rec: 'mv_frt_rec', breaking: 'mv_frt_breaking', cctv: 'mv_frt_cctv', call: 'mv_frt_call', story: 'mv_frt_story', polaroid: '', vhs: '' };
export const ANIMS_IN = ['none', 'fade', 'pop', 'slideUp', 'slideLeft', 'slideRight', 'zoom', 'bounce', 'spin', 'drop', 'typewriter', 'drawon', 'blur'];
export const ANIMS_OUT = ['none', 'fade', 'pop', 'slideDown', 'slideLeft', 'slideRight', 'zoom', 'spin'];
export const ANIMS_LOOP = ['none', 'pulse', 'float', 'shake', 'wiggle', 'spin', 'blink', 'glow', 'heartbeat'];

// Textos prontos para diversos propósitos.
export const TEXT_PRESETS = [
  { id: 'title', text: 'Título', size: 0.11, font: 'sans', weight: 800, color: '#ffffff', shadow: true, animIn: 'pop' },
  { id: 'subtitle', text: 'Subtítulo', size: 0.06, font: 'sans', weight: 500, color: '#ffffff', shadow: true, animIn: 'fade' },
  { id: 'caption', text: 'Legenda do vídeo aqui', size: 0.05, font: 'sans', weight: 600, color: '#ffffff', box: 'rgba(0,0,0,.65)', y: 0.86, animIn: 'fade' },
  { id: 'lower', text: 'Nome Sobrenome', sub: 'Cargo ou descrição', size: 0.055, style: 'lower', color: '#ffffff', accent: '#ff3b30', x: 0.3, y: 0.8, animIn: 'slideRight' },
  { id: 'breaking', text: 'Notícia em destaque agora', tag: 'URGENTE', size: 0.05, style: 'breaking', color: '#ffffff', accent: '#d90429', y: 0.82, x: 0.5, animIn: 'slideLeft' },
  { id: 'ticker', text: 'Últimas notícias • Acompanhe a cobertura completa • Mais informações a seguir •', size: 0.04, style: 'ticker', color: '#111', accent: '#ffd60a', y: 0.95, x: 0.5, animIn: 'none' },
  { id: 'quote', text: '“Uma frase marcante fica aqui.”', sub: '— Autor', size: 0.06, font: 'serif', weight: 500, color: '#ffffff', style: 'quote', animIn: 'fade' },
  { id: 'badge', text: 'AO VIVO', size: 0.04, style: 'badge', color: '#ffffff', accent: '#e11d48', x: 0.12, y: 0.1, animIn: 'pop', loop: 'blink' },
  { id: 'callout', text: 'Olhe aqui!', size: 0.05, style: 'callout', color: '#111', accent: '#ffd60a', animIn: 'pop', loop: 'float' },
  { id: 'step', text: 'Primeiro passo', num: '1', size: 0.055, style: 'step', color: '#ffffff', accent: '#3a86ff', x: 0.3, y: 0.2, animIn: 'slideRight' },
  { id: 'price', text: 'R$ 99,90', sub: 'OFERTA', size: 0.07, style: 'price', color: '#111', accent: '#ffd60a', animIn: 'pop', loop: 'pulse' },
  { id: 'counter', text: '0', to: 100, size: 0.14, style: 'counter', color: '#ffffff', weight: 900, shadow: true, animIn: 'none' },
  { id: 'timer', text: '10', from: 10, size: 0.12, style: 'timer', color: '#ffffff', weight: 900, shadow: true, animIn: 'none' },
  { id: 'score', text: 'CASA', text2: 'VISITA', s1: '2', s2: '1', size: 0.045, style: 'score', color: '#ffffff', accent: '#0f172a', x: 0.2, y: 0.08, animIn: 'slideDown' },
  { id: 'location', text: 'São Paulo, Brasil', size: 0.045, style: 'location', color: '#ffffff', accent: '#ff3b30', x: 0.22, y: 0.9, animIn: 'fade' },
  { id: 'date', text: '', size: 0.045, style: 'date', color: '#ffb703', font: 'mono', x: 0.82, y: 0.92, animIn: 'fade' },
  { id: 'comic', text: 'POW!', size: 0.13, style: 'comic', color: '#111', accent: '#ffd60a', font: 'round', weight: 900, animIn: 'bounce', loop: 'wiggle' },
  { id: 'neon', text: 'NEON', size: 0.1, style: 'neon', color: '#ff2bd6', weight: 700, animIn: 'fade', loop: 'glow' },
  { id: 'outline', text: 'CONTORNO', size: 0.1, style: 'outline', color: '#ffffff', weight: 900, animIn: 'zoom' },
  { id: 'typewriter', text: 'Era uma vez...', size: 0.06, font: 'mono', color: '#ffffff', animIn: 'typewriter', shadow: true },
  { id: 'glitch', text: 'GLITCH', size: 0.1, style: 'glitch', color: '#ffffff', weight: 900, animIn: 'none' },
  { id: 'horror', text: 'NÃO OLHE PARA TRÁS', size: 0.08, style: 'horror', color: '#c1121f', font: 'serif', weight: 700, animIn: 'fade', loop: 'shake' },
  { id: 'cinematic', text: 'C I N E M A', size: 0.07, style: 'cinematic', color: '#f1f1f1', font: 'serif', weight: 400, animIn: 'blur' },
  { id: 'handwritten', text: 'com carinho', size: 0.08, font: 'hand', color: '#ffffff', shadow: true, animIn: 'typewriter' },
  { id: 'hashtag', text: '#MeuVídeo', size: 0.06, style: 'tag', color: '#ffffff', accent: '#7c3aed', animIn: 'pop' },
  { id: 'mention', text: '@seuperfil', size: 0.055, style: 'tag', color: '#111', accent: '#ffffff', animIn: 'pop' },
  { id: 'chapter', text: 'Capítulo 1', sub: 'O começo', size: 0.075, style: 'chapter', color: '#ffffff', accent: '#ffffff', animIn: 'fade' },
  { id: 'credits', text: 'Direção\nSeu Nome\n\nEdição\nGCP-Fluid Mídia', size: 0.045, style: 'roll', color: '#ffffff', animIn: 'none' },
];
export const FONTS = { sans: 'system-ui, "Segoe UI", Roboto, Helvetica, Arial, sans-serif', serif: 'Georgia, "Times New Roman", serif', mono: '"Courier New", ui-monospace, monospace', round: '"Trebuchet MS", "Comic Sans MS", "Segoe UI", sans-serif', hand: '"Segoe Script", "Brush Script MT", "Comic Sans MS", cursive', impact: 'Impact, "Arial Black", sans-serif' };

export function makeOverlay(kind, props = {}, at = 0) {
  const base = { id: ouid(), kind, start: Math.max(0, at), len: 4, x: 0.5, y: 0.5, scale: 1, rot: 0, opacity: 1, kf: [], animIn: 'pop', animOut: 'fade', loop: 'none', inDur: 0.45, outDur: 0.35 };
  const dflt = {
    emoji: { emoji: '😀', size: 0.18 },
    icon: { icon: 'heart', color: '#ffffff', bg: '#ff3b30', size: 0.14 },
    social: { social: 'subscribe', size: 0.07, y: 0.82, loop: 'pulse' },
    text: { ...TEXT_PRESETS[0] },
    shape: { shape: 'rect', w: 0.3, h: 0.2, color: '#ffd60a', fill: false, stroke: 0.012, animIn: 'fade' },
    keys: { keys: 'Ctrl + C', size: 0.06, y: 0.85, animIn: 'pop' },
    draw: { pts: [], color: '#ff3b30', width: 0.012, animIn: 'drawon', len: 4 },
    frame: { frame: 'viewfinder', animIn: 'fade', len: 6 },
    progress: { color: '#ff3b30', y: 0.985, h: 0.015, w: 1, bg: '#ffffff', whole: true, animIn: 'none', animOut: 'none' },
    cursor: { cursor: 'arrow', click: 'ripple', clicks: [1], halo: false, size: 0.06, color: '#ffffff', accent: '#ffd60a', animIn: 'fade', animOut: 'fade', len: 3 },
  }[kind] || {};
  const o = { ...base, ...dflt, ...props };
  if (kind === 'text' && props.preset) Object.assign(o, TEXT_PRESETS.find((p) => p.id === props.preset) || {}, props);
  return o;
}

// Valores no tempo local (quadros-chave com suavização; sem quadros-chave usa os valores base).
const KF_KEYS = ['x', 'y', 'scale', 'rot', 'opacity'];
export function kfValues(o, local) {
  const v = { x: o.x, y: o.y, scale: o.scale, rot: o.rot, opacity: o.opacity };
  const kf = (o.kf || []).slice().sort((a, b) => a.t - b.t);
  if (!kf.length) return v;
  if (local <= kf[0].t) { for (const k of KF_KEYS) if (kf[0][k] !== undefined) v[k] = kf[0][k]; return v; }
  const last = kf[kf.length - 1];
  if (local >= last.t) { for (const k of KF_KEYS) if (last[k] !== undefined) v[k] = last[k]; return v; }
  for (let i = 0; i < kf.length - 1; i++) {
    const a = kf[i], b = kf[i + 1];
    if (local >= a.t && local <= b.t) {
      const e = easeInOut((local - a.t) / Math.max(1e-6, b.t - a.t));
      for (const k of KF_KEYS) v[k] = lerp(a[k] ?? v[k], b[k] ?? v[k], e);
      break;
    }
  }
  return v;
}
// Grava (ou atualiza) um quadro-chave no tempo local, com todos os valores atuais.
export function setKeyframe(o, local, vals) {
  const t = Math.round(local * 100) / 100;
  if (!o.kf) o.kf = [];
  if (!o.kf.length && (t > 0.05)) o.kf.push({ t: 0, x: o.x, y: o.y, scale: o.scale, rot: o.rot, opacity: o.opacity });
  const ex = o.kf.find((k) => Math.abs(k.t - t) < 0.08);
  const cur = kfValues(o, t);
  const k = { t, ...cur, ...vals };
  if (ex) Object.assign(ex, k); else o.kf.push(k);
  o.kf.sort((a, b) => a.t - b.t);
  return o;
}
export const overlaysAt = (ovs, tt) => (ovs || []).filter((o) => tt >= o.start && tt < o.start + o.len);

// Estado de animação de entrada/saída/repetição → transformação extra.
export function animState(o, local) {
  const st = { dx: 0, dy: 0, s: 1, r: 0, a: 1, reveal: 1, blur: 0 };
  const inD = Math.min(o.inDur || 0.45, o.len / 2), outD = Math.min(o.outDur || 0.35, o.len / 2);
  const pi = inD > 0 ? clamp(local / inD, 0, 1) : 1;
  const po = outD > 0 ? clamp((o.len - local) / outD, 0, 1) : 1;
  switch (o.animIn) {
    case 'fade': st.a *= pi; break;
    case 'pop': st.s *= pi < 1 ? Math.max(0.01, easeOutBack(pi)) : 1; st.a *= Math.min(1, pi * 3); break;
    case 'slideUp': st.dy += (1 - easeInOut(pi)) * 0.25; st.a *= pi; break;
    case 'slideLeft': st.dx += (1 - easeInOut(pi)) * 0.4; st.a *= pi; break;
    case 'slideRight': st.dx -= (1 - easeInOut(pi)) * 0.4; st.a *= pi; break;
    case 'zoom': st.s *= 0.3 + 0.7 * easeInOut(pi); st.a *= pi; break;
    case 'bounce': st.s *= pi < 1 ? Math.max(0.01, easeOutElastic(pi)) : 1; break;
    case 'spin': st.r += (1 - easeInOut(pi)) * -Math.PI; st.s *= Math.max(0.01, pi); break;
    case 'drop': st.dy -= (1 - easeOutBack(pi)) * 0.5; break;
    case 'blur': st.blur = (1 - pi) * 18; st.a *= pi; break;
    case 'typewriter': case 'drawon': st.reveal = clamp(local / Math.max(0.5, Math.min(o.len * 0.6, (o.text?.length || 20) * 0.07)), 0, 1); break;
    default: break;
  }
  switch (o.animOut) {
    case 'fade': st.a *= po; break;
    case 'pop': st.s *= po < 1 ? Math.max(0.01, po) : 1; st.a *= po; break;
    case 'slideDown': st.dy += (1 - po) * 0.25; st.a *= po; break;
    case 'slideLeft': st.dx -= (1 - po) * 0.4; st.a *= po; break;
    case 'slideRight': st.dx += (1 - po) * 0.4; st.a *= po; break;
    case 'zoom': st.s *= 1 + (1 - po) * 0.6; st.a *= po; break;
    case 'spin': st.r += (1 - po) * Math.PI; st.s *= Math.max(0.01, po); break;
    default: break;
  }
  const T = local;
  switch (o.loop) {
    case 'pulse': st.s *= 1 + 0.06 * Math.sin(T * TAU * 1.1); break;
    case 'float': st.dy += 0.012 * Math.sin(T * TAU * 0.6); break;
    case 'shake': st.dx += (rnd(Math.floor(T * 30)) - 0.5) * 0.012; st.dy += (rnd(Math.floor(T * 30) + 7) - 0.5) * 0.012; break;
    case 'wiggle': st.r += 0.09 * Math.sin(T * TAU * 2.2); break;
    case 'spin': st.r += T * TAU * 0.35; break;
    case 'blink': st.a *= Math.sin(T * TAU * 0.9) > -0.3 ? 1 : 0.15; break;
    case 'glow': st.glow = 0.6 + 0.4 * Math.sin(T * TAU * 0.8); break;
    case 'heartbeat': { const ph = (T * 1.2) % 1; st.s *= 1 + (ph < 0.12 ? Math.sin((ph / 0.12) * Math.PI) * 0.12 : ph < 0.28 ? Math.sin(((ph - 0.12) / 0.16) * Math.PI) * 0.08 : 0); break; }
    default: break;
  }
  return st;
}

// --- utilidades de desenho ---
function roundRect(x, X, Y, w, h, r) {
  r = Math.min(r, w / 2, h / 2);
  x.beginPath();
  x.moveTo(X + r, Y); x.arcTo(X + w, Y, X + w, Y + h, r); x.arcTo(X + w, Y + h, X, Y + h, r); x.arcTo(X, Y + h, X, Y, r); x.arcTo(X, Y, X + w, Y, r);
  x.closePath();
}
const iconImgs = new Map();
let iconDoc = null;
export function setIconSource(fn) { iconDoc = fn; }
function iconImage(name, color, onLoad) {
  const key = `${name}|${color}`;
  let e = iconImgs.get(key);
  if (!e && iconDoc && typeof Image !== 'undefined') {
    const img = new Image();
    e = { img, ok: false };
    img.onload = () => { e.ok = true; };
    img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(iconDoc(name, color, 2))}`;
    iconImgs.set(key, e);
  }
  if (e && !e.ok && onLoad) e.img.addEventListener('load', onLoad, { once: true });
  return e?.ok ? e.img : null;
}
const font = (o, px) => `${o.italic ? 'italic ' : ''}${o.weight || 700} ${Math.max(6, Math.round(px))}px ${FONTS[o.font] || FONTS.sans}`;
function spaced(x, text, X, Y, spacing) {
  if (!spacing) { x.fillText(text, X, Y); return; }
  const w = [...text].reduce((s, ch) => s + x.measureText(ch).width + spacing, -spacing);
  let cx = X - (x.textAlign === 'center' ? w / 2 : 0);
  const al = x.textAlign; x.textAlign = 'left';
  for (const ch of text) { x.fillText(ch, cx, Y); cx += x.measureText(ch).width + spacing; }
  x.textAlign = al;
}
function fmtDate() { const d = new Date(); const z = (n) => String(n).padStart(2, '0'); return `${z(d.getDate())}/${z(d.getMonth() + 1)}/${d.getFullYear()}  ${z(d.getHours())}:${z(d.getMinutes())}`; }

// Desenha um elemento; devolve a caixa (pixels do quadro) para seleção e arraste.
export function drawOverlay(x, W, H, o, local, frameCanvas, onAsset) {
  const st = animState(o, local);
  const kv = kfValues(o, local);
  const U = Math.min(W, H);
  const cx = (kv.x + st.dx) * W, cy = (kv.y + st.dy) * H;
  const sc = Math.max(0.01, kv.scale * st.s);
  const alpha = clamp(kv.opacity * st.a, 0, 1);
  if (alpha <= 0.002) return null;
  let box = null;
  x.save();
  x.globalAlpha = alpha;
  if (st.blur) x.filter = `blur(${st.blur.toFixed(1)}px)`;
  x.translate(cx, cy);
  x.rotate(kv.rot * Math.PI / 180 + st.r);
  x.scale(sc, sc);
  const K = o.kind;
  if (K === 'emoji') {
    const s = o.size * U;
    x.font = `${Math.round(s)}px "Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",sans-serif`;
    x.textAlign = 'center'; x.textBaseline = 'middle';
    if (st.glow) { x.shadowColor = 'rgba(255,255,255,.9)'; x.shadowBlur = 30 * st.glow; }
    x.fillText(o.emoji, 0, s * 0.04);
    box = [-s * 0.6, -s * 0.6, s * 1.2, s * 1.2];
  } else if (K === 'icon') {
    const s = o.size * U;
    if (o.bg && o.bg !== 'none') { x.fillStyle = o.bg; x.beginPath(); x.arc(0, 0, s * 0.62, 0, TAU); x.fill(); }
    const img = iconImage(o.icon, o.color || '#fff', onAsset);
    if (img) x.drawImage(img, -s * 0.38, -s * 0.38, s * 0.76, s * 0.76);
    box = [-s * 0.65, -s * 0.65, s * 1.3, s * 1.3];
  } else if (K === 'social') {
    const d = SOCIAL.find((q) => q.id === o.social) || SOCIAL[0];
    const label = o.text || d.label;
    const s = o.size * U;
    x.font = `800 ${Math.round(s * 0.5)}px ${FONTS.sans}`;
    const tw = x.measureText(label).width;
    const w = tw + s * 1.5, hh = s;
    x.shadowColor = 'rgba(0,0,0,.35)'; x.shadowBlur = s * 0.4; x.shadowOffsetY = s * 0.08;
    x.fillStyle = o.bg || d.bg; roundRect(x, -w / 2, -hh / 2, w, hh, hh / 2); x.fill();
    x.shadowColor = 'transparent';
    const img = iconImage(d.icon, o.fg || d.fg, onAsset);
    if (img) x.drawImage(img, -w / 2 + s * 0.28, -s * 0.28, s * 0.56, s * 0.56);
    x.fillStyle = o.fg || d.fg; x.textAlign = 'left'; x.textBaseline = 'middle';
    x.fillText(label, -w / 2 + s * 1.0, s * 0.03);
    if (o.social === 'subscribe' && local > o.inDur + 0.6 && local < o.inDur + 1.4) {
      // "clique" no botão
      const k = (local - o.inDur - 0.6) / 0.8;
      x.globalAlpha = alpha * (1 - k); x.strokeStyle = '#fff'; x.lineWidth = s * 0.06; roundRect(x, -w / 2 - k * s * 0.3, -hh / 2 - k * s * 0.3, w + k * s * 0.6, hh + k * s * 0.6, hh); x.stroke();
    }
    box = [-w / 2, -hh / 2, w, hh];
  } else if (K === 'cursor') {
    box = drawCursor(x, o, local, U);
  } else if (K === 'text') {
    box = drawTextOverlay(x, W, H, U, o, local, st);
  } else if (K === 'keys') {
    const s = o.size * U;
    const parts = String(o.keys || '').split(/\s*\+\s*/).filter(Boolean);
    x.font = `700 ${Math.round(s * 0.5)}px ${FONTS.sans}`;
    const ws = parts.map((p) => Math.max(s, x.measureText(p).width + s * 0.6));
    const gap = s * 0.45;
    const total = ws.reduce((a, b) => a + b, 0) + gap * (parts.length - 1);
    let px = -total / 2;
    parts.forEach((p, i) => {
      const press = clamp((local - 0.15 - i * 0.12) / 0.15, 0, 1);
      const dy = press < 1 ? -s * 0.08 * (1 - press) : 0;
      x.fillStyle = 'rgba(0,0,0,.45)'; roundRect(x, px, -s / 2 + s * 0.08, ws[i], s, s * 0.18); x.fill();
      x.fillStyle = '#f8fafc'; roundRect(x, px, -s / 2 + dy, ws[i], s, s * 0.18); x.fill();
      x.strokeStyle = '#cbd5e1'; x.lineWidth = s * 0.04; x.stroke();
      x.fillStyle = '#0f172a'; x.textAlign = 'center'; x.textBaseline = 'middle';
      x.fillText(p, px + ws[i] / 2, dy + s * 0.02);
      px += ws[i];
      if (i < parts.length - 1) { x.fillStyle = '#fff'; x.fillText('+', px + gap / 2, 0); px += gap; }
    });
    box = [-total / 2, -s / 2, total, s * 1.1];
  } else if (K === 'shape') {
    box = drawShape(x, W, H, U, o, local, st, frameCanvas, cx, cy, sc);
  } else if (K === 'draw') {
    const pts = o.pts || [];
    if (pts.length > 1) {
      x.setTransform(1, 0, 0, 1, 0, 0);
      x.globalAlpha = alpha;
      const n = Math.max(2, Math.round(pts.length * st.reveal));
      x.strokeStyle = o.color; x.lineWidth = o.width * U; x.lineCap = 'round'; x.lineJoin = 'round';
      if (o.marker) { x.globalAlpha = alpha * 0.4; x.lineWidth = o.width * U * 3.2; x.lineCap = 'butt'; }
      const offX = (kv.x - 0.5 + st.dx) * W, offY = (kv.y - 0.5 + st.dy) * H;
      x.beginPath();
      for (let i = 0; i < n; i++) { const [px, py] = pts[i]; if (i) x.lineTo(px * W + offX, py * H + offY); else x.moveTo(px * W + offX, py * H + offY); }
      x.stroke();
      let minX = 1, minY = 1, maxX = 0, maxY = 0;
      for (const [px, py] of pts) { minX = Math.min(minX, px); minY = Math.min(minY, py); maxX = Math.max(maxX, px); maxY = Math.max(maxY, py); }
      x.restore();
      return { x: minX * W + offX - 8, y: minY * H + offY - 8, w: (maxX - minX) * W + 16, h: (maxY - minY) * H + 16 };
    }
  } else if (K === 'frame') {
    x.setTransform(1, 0, 0, 1, 0, 0);
    x.globalAlpha = alpha;
    drawFrame(x, W, H, U, o, local);
    x.restore();
    return { x: 0, y: 0, w: W, h: H, full: true };
  } else if (K === 'progress') {
    x.setTransform(1, 0, 0, 1, 0, 0);
    x.globalAlpha = alpha;
    // Enche de 0 a 100% ao longo do elemento (no último quadro já mostra 100%).
    const pr = clamp(local / Math.max(0.05, o.len - 1 / 30), 0, 1);
    const hh = Math.max(2, o.h * H), bw = W * clamp(o.w ?? 1, 0.05, 1);
    const bx = clamp((o.x ?? 0.5) * W - bw / 2, 0, W - bw), y = clamp(o.y * H - hh / 2, 0, H - hh);
    const r = o.round ? hh / 2 : 0;
    x.fillStyle = o.bg && o.bg !== '#ffffff' ? o.bg : 'rgba(255,255,255,.25)';
    roundRect(x, bx, y, bw, hh, r); x.fill();
    if (pr > 0) { x.fillStyle = o.color; roundRect(x, bx, y, Math.max(o.round ? hh : 1, bw * pr), hh, r); x.fill(); }
    if (o.label) {
      const fs = Math.max(10, Math.min(hh * 0.8, U * 0.05));
      x.font = `800 ${Math.round(hh >= 14 ? fs : U * 0.03)}px ${FONTS.sans}`; x.textBaseline = 'middle';
      const txt = `${Math.round(pr * 100)}%`;
      if (hh >= 14) { x.fillStyle = '#fff'; x.textAlign = 'right'; x.shadowColor = 'rgba(0,0,0,.5)'; x.shadowBlur = 3; x.fillText(txt, bx + Math.max(x.measureText(txt).width + 8, bw * pr) - 6, y + hh / 2); }
      else { x.fillStyle = '#fff'; x.textAlign = 'center'; x.shadowColor = 'rgba(0,0,0,.6)'; x.shadowBlur = 4; const ly = y > H / 2 ? y - U * 0.025 : y + hh + U * 0.025; x.fillText(txt, clamp(bx + bw * pr, U * 0.04, W - U * 0.04), ly); }
    }
    x.restore();
    return { x: bx, y: y - 6, w: bw, h: hh + 12 };
  }
  x.restore();
  if (!box) return null;
  // caixa aproximada no quadro (sem rotação)
  const w = box[2] * sc, hgt = box[3] * sc;
  // cx/cy/rot/lx/ly: caixa girada para as alças de seleção (redimensionar e girar)
  return { x: cx + box[0] * sc, y: cy + box[1] * sc, w, h: hgt, cx, cy, rot: kv.rot + (st.r * 180) / Math.PI, lx: box[0] * sc, ly: box[1] * sc };
}

function drawTextOverlay(x, W, H, U, o, local, st) {
  const s = o.size * H;
  const lines = String(o.style === 'date' && !o.text ? fmtDate() : o.text || '').split('\n');
  const reveal = o.animIn === 'typewriter' ? st.reveal : 1;
  let shown = lines;
  if (reveal < 1) {
    const total = lines.join('\n').length;
    shown = lines.join('\n').slice(0, Math.round(total * reveal)).split('\n');
  }
  x.font = font(o, s);
  x.textAlign = 'center'; x.textBaseline = 'middle';
  const lh = s * 1.18;
  const widths = lines.map((l) => x.measureText(l).width);
  const mw = Math.max(s, ...widths);
  const th = lh * lines.length;
  const col = o.color || '#fff', acc = o.accent || '#ff3b30';
  const sty = o.style;
  const glow = st.glow || 0;
  if (sty === 'lower') {
    x.font = font({ ...o, weight: 800 }, s);
    const w1 = x.measureText(o.text || '').width;
    x.font = font({ ...o, weight: 500 }, s * 0.62);
    const w2 = x.measureText(o.sub || '').width;
    const w = Math.max(w1, w2) + s * 1.2, hh = s * 2.1;
    const rv = clamp(local / 0.5, 0, 1);
    x.fillStyle = acc; x.fillRect(-w / 2, -hh / 2, s * 0.22, hh);
    x.fillStyle = 'rgba(10,12,20,.82)'; x.fillRect(-w / 2 + s * 0.22, -hh / 2, (w - s * 0.22) * easeInOut(rv), hh);
    x.save(); x.beginPath(); x.rect(-w / 2, -hh / 2, w * easeInOut(rv), hh); x.clip();
    x.textAlign = 'left'; x.fillStyle = col;
    x.font = font({ ...o, weight: 800 }, s); x.fillText(o.text || '', -w / 2 + s * 0.6, -hh * 0.18);
    x.globalAlpha *= 0.85; x.font = font({ ...o, weight: 500 }, s * 0.62); x.fillText(o.sub || '', -w / 2 + s * 0.6, hh * 0.25);
    x.restore();
    return [-w / 2, -hh / 2, w, hh];
  }
  if (sty === 'breaking') {
    const tag = o.tag || 'URGENTE';
    x.font = font({ ...o, weight: 900 }, s * 0.8);
    const tw = x.measureText(tag).width + s;
    x.font = font({ ...o, weight: 700 }, s);
    const w = Math.max(W * 0.86, x.measureText(o.text).width + tw + s * 2), hh = s * 1.8;
    x.fillStyle = 'rgba(255,255,255,.96)'; x.fillRect(-w / 2, -hh / 2, w, hh);
    x.fillStyle = acc; x.fillRect(-w / 2, -hh / 2, tw, hh);
    x.fillStyle = '#fff'; x.textAlign = 'center'; x.font = font({ ...o, weight: 900 }, s * 0.8); x.fillText(tag, -w / 2 + tw / 2, 0);
    x.fillStyle = '#111'; x.textAlign = 'left'; x.font = font({ ...o, weight: 700 }, s); x.fillText(shown.join(' '), -w / 2 + tw + s * 0.6, s * 0.03);
    return [-w / 2, -hh / 2, w, hh];
  }
  if (sty === 'ticker') {
    const hh = s * 1.7, w = W * 1.02;
    x.fillStyle = acc; x.fillRect(-w / 2, -hh / 2, w, hh);
    x.save(); x.beginPath(); x.rect(-w / 2, -hh / 2, w, hh); x.clip();
    x.fillStyle = col; x.textAlign = 'left'; x.font = font({ ...o, weight: 700 }, s);
    const tw = x.measureText(`${o.text}   `).width;
    let off = w / 2 - ((local * W * 0.12) % (tw + w));
    x.fillText(`${o.text}   ${o.text}`, off, s * 0.04);
    x.restore();
    return [-w / 2, -hh / 2, w, hh];
  }
  if (sty === 'badge') {
    x.font = font({ ...o, weight: 900 }, s);
    const tw = x.measureText(o.text).width;
    const w = tw + s * 2.2, hh = s * 1.7;
    x.fillStyle = acc; roundRect(x, -w / 2, -hh / 2, w, hh, s * 0.3); x.fill();
    x.fillStyle = '#fff'; x.beginPath(); x.arc(-w / 2 + s * 0.75, 0, s * 0.28, 0, TAU); x.fill();
    x.textAlign = 'left'; x.fillText(o.text, -w / 2 + s * 1.3, s * 0.04);
    return [-w / 2, -hh / 2, w, hh];
  }
  if (sty === 'callout' || sty === 'tag' || sty === 'price') {
    const w = mw + s * 1.4, hh = th + s * (sty === 'price' ? 1.4 : 0.9);
    x.shadowColor = 'rgba(0,0,0,.35)'; x.shadowBlur = s * 0.5;
    x.fillStyle = acc; roundRect(x, -w / 2, -hh / 2, w, hh, sty === 'tag' ? hh / 2 : s * 0.3); x.fill();
    if (sty === 'callout') { x.beginPath(); x.moveTo(-s * 0.5, hh / 2 - 1); x.lineTo(0, hh / 2 + s * 0.7); x.lineTo(s * 0.5, hh / 2 - 1); x.fill(); }
    x.shadowColor = 'transparent';
    x.fillStyle = col;
    if (sty === 'price') { x.font = font({ ...o, weight: 800 }, s * 0.45); x.fillText(o.sub || '', 0, -hh / 2 + s * 0.55); x.font = font({ ...o, weight: 900 }, s); x.fillText(shown.join(' '), 0, s * 0.3); }
    else shown.forEach((l, i) => x.fillText(l, 0, (i - (lines.length - 1) / 2) * lh + s * 0.04));
    return [-w / 2, -hh / 2, w, hh + (sty === 'callout' ? s * 0.7 : 0)];
  }
  if (sty === 'step') {
    const r = s * 0.85;
    x.fillStyle = acc; x.beginPath(); x.arc(-mw / 2 - r * 1.3, 0, r, 0, TAU); x.fill();
    x.fillStyle = '#fff'; x.font = font({ ...o, weight: 900 }, s); x.fillText(o.num || '1', -mw / 2 - r * 1.3, s * 0.04);
    x.fillStyle = col; x.textAlign = 'left'; x.shadowColor = 'rgba(0,0,0,.6)'; x.shadowBlur = s * 0.3; x.font = font(o, s);
    x.fillText(shown.join(' '), -mw / 2, s * 0.04);
    return [-mw / 2 - r * 2.4, -r, mw + r * 2.4, r * 2];
  }
  if (sty === 'counter' || sty === 'timer') {
    const k = clamp(local / Math.max(0.2, o.len - 0.3), 0, 1);
    const val = sty === 'counter' ? Math.round((Number(o.from) || 0) + ((Number(o.to) || 100) - (Number(o.from) || 0)) * easeInOut(k)) : Math.max(0, Math.ceil((Number(o.from) || 10) - local));
    const txt = `${o.prefix || ''}${val.toLocaleString()}${o.suffix || ''}`;
    x.shadowColor = 'rgba(0,0,0,.6)'; x.shadowBlur = s * 0.25; x.fillStyle = col;
    x.fillText(txt, 0, 0);
    const w = x.measureText(txt).width;
    return [-w / 2, -s * 0.6, w, s * 1.2];
  }
  if (sty === 'score') {
    const cw = s * 4.2, hh = s * 1.6;
    x.font = font({ ...o, weight: 800 }, s * 0.8);
    x.fillStyle = acc; roundRect(x, -cw, -hh / 2, cw * 2, hh, s * 0.25); x.fill();
    x.fillStyle = '#fff'; x.fillRect(-s * 1.4, -hh / 2, s * 2.8, hh);
    x.fillStyle = col; x.textAlign = 'center';
    x.fillText(o.text || 'CASA', -cw / 2 - s * 0.6, s * 0.04); x.fillText(o.text2 || 'VISITA', cw / 2 + s * 0.6, s * 0.04);
    x.fillStyle = '#111'; x.font = font({ ...o, weight: 900 }, s); x.fillText(`${o.s1 ?? 0} - ${o.s2 ?? 0}`, 0, s * 0.05);
    return [-cw, -hh / 2, cw * 2, hh];
  }
  if (sty === 'location') {
    x.textAlign = 'left'; x.font = font({ ...o, weight: 700 }, s);
    const w = x.measureText(o.text).width + s * 1.8, hh = s * 1.6;
    x.fillStyle = 'rgba(0,0,0,.55)'; roundRect(x, -w / 2, -hh / 2, w, hh, hh / 2); x.fill();
    x.fillStyle = acc; x.beginPath(); x.arc(-w / 2 + s * 0.8, -s * 0.12, s * 0.32, Math.PI, 0); x.lineTo(-w / 2 + s * 0.8, s * 0.45); x.closePath(); x.fill();
    x.fillStyle = col; x.fillText(shown.join(' '), -w / 2 + s * 1.4, s * 0.04);
    return [-w / 2, -hh / 2, w, hh];
  }
  if (sty === 'comic') {
    const r = mw * 0.75 + s * 0.6;
    x.fillStyle = acc; star(x, 0, 0, r, 12, 0.72); x.fill();
    x.lineWidth = s * 0.08; x.strokeStyle = '#111'; x.stroke();
    x.lineJoin = 'round'; x.lineWidth = s * 0.16; x.strokeStyle = '#fff';
    x.strokeText(shown.join(' '), 0, s * 0.04);
    x.fillStyle = col; x.fillText(shown.join(' '), 0, s * 0.04);
    return [-r, -r * 0.8, r * 2, r * 1.6];
  }
  if (sty === 'quote' || sty === 'chapter') {
    x.shadowColor = 'rgba(0,0,0,.6)'; x.shadowBlur = s * 0.35; x.fillStyle = col;
    shown.forEach((l, i) => x.fillText(l, 0, (i - (lines.length - 1) / 2) * lh - (o.sub ? s * 0.4 : 0)));
    if (sty === 'chapter') { x.fillStyle = acc; x.fillRect(-mw / 2, th / 2 - s * 0.15, mw, Math.max(2, s * 0.05)); }
    if (o.sub) { x.font = font({ ...o, weight: 400, italic: sty === 'quote' }, s * 0.55); x.globalAlpha *= 0.85; x.fillText(o.sub, 0, th / 2 + s * 0.5); }
    return [-mw / 2, -th / 2 - s * 0.4, mw, th + s * 1.4];
  }
  if (sty === 'roll') {
    const total = th + H;
    const off = H / 2 - (local / Math.max(1, o.len)) * total + th / 2 + H * 0.5;
    x.fillStyle = col; x.shadowColor = 'rgba(0,0,0,.6)'; x.shadowBlur = s * 0.3;
    lines.forEach((l, i) => { x.font = font({ ...o, weight: i % 3 === 0 ? 400 : 700 }, s * (i % 3 === 0 ? 0.75 : 1)); x.fillText(l, 0, off - H / 2 + i * lh); });
    return [-mw / 2, -H / 2, mw, H];
  }
  // estilos de traço/brilho
  if (o.shadow || sty === 'horror') { x.shadowColor = 'rgba(0,0,0,.7)'; x.shadowBlur = s * 0.3; x.shadowOffsetY = s * 0.04; }
  if (o.box) {
    const w = mw + s * 0.9, hh = th + s * 0.5;
    x.shadowColor = 'transparent';
    x.fillStyle = o.box; roundRect(x, -w / 2, -hh / 2, w, hh, s * 0.25); x.fill();
  }
  const draw = (fn) => shown.forEach((l, i) => fn(l, 0, (i - (lines.length - 1) / 2) * lh + s * 0.04));
  if (sty === 'neon') {
    x.shadowColor = col; x.shadowBlur = s * (0.5 + 0.6 * (glow || 0.8)); x.fillStyle = '#fff';
    draw((l, X, Y) => x.fillText(l, X, Y)); x.shadowBlur = s * 0.2; x.fillStyle = col; x.globalAlpha *= 0.35; draw((l, X, Y) => x.fillText(l, X, Y));
  } else if (sty === 'outline') {
    x.lineJoin = 'round'; x.lineWidth = s * 0.08; x.strokeStyle = col; draw((l, X, Y) => x.strokeText(l, X, Y));
  } else if (sty === 'glitch') {
    const j = Math.floor(local * 12);
    x.globalCompositeOperation = 'lighter';
    x.fillStyle = 'rgba(255,0,80,.9)'; draw((l, X, Y) => x.fillText(l, X + (rnd(j) - 0.5) * s * 0.25, Y));
    x.fillStyle = 'rgba(0,220,255,.9)'; draw((l, X, Y) => x.fillText(l, X - (rnd(j + 3) - 0.5) * s * 0.25, Y));
    x.globalCompositeOperation = 'source-over'; x.fillStyle = col; draw((l, X, Y) => x.fillText(l, X, Y));
  } else if (sty === 'horror') {
    const fl = rnd(Math.floor(local * 14)) > 0.12 ? 1 : 0.25;
    x.globalAlpha *= fl; x.fillStyle = col; draw((l, X, Y) => x.fillText(l, X, Y));
  } else if (sty === 'cinematic') {
    x.fillStyle = col; shown.forEach((l, i) => spaced(x, l, 0, (i - (lines.length - 1) / 2) * lh, s * 0.35));
  } else {
    if (glow) { x.shadowColor = col; x.shadowBlur = s * glow; }
    x.fillStyle = col; draw((l, X, Y) => x.fillText(l, X, Y));
  }
  return [-mw / 2 - s * 0.4, -th / 2 - s * 0.2, mw + s * 0.8, th + s * 0.4];
}

function drawShape(x, W, H, U, o, local, st, frameCanvas, cx, cy, sc) {
  const w = o.w * W, hh = o.h * H;
  const lw = Math.max(1, (o.stroke || 0.012) * U);
  x.lineWidth = lw; x.strokeStyle = o.color; x.fillStyle = o.color; x.lineCap = 'round'; x.lineJoin = 'round';
  const sh = o.shape;
  const rv = o.animIn === 'drawon' ? st.reveal : 1;
  if (sh === 'blur' || sh === 'pixelate' || sh === 'spotlight') {
    // Efeitos que leem o próprio quadro (sem rotação, para ficar exato).
    x.setTransform(1, 0, 0, 1, 0, 0);
    const bw = w * sc, bh = hh * sc, bx = cx - bw / 2, by = cy - bh / 2;
    if (sh === 'spotlight') {
      x.fillStyle = `rgba(0,0,0,${0.62 * (o.dim ?? 1)})`;
      x.beginPath(); x.rect(0, 0, W, H); x.ellipse(cx, cy, Math.max(1, bw / 2), Math.max(1, bh / 2), 0, 0, TAU); x.fill('evenodd');
    } else if (frameCanvas && bw > 2 && bh > 2) {
      x.save();
      x.beginPath(); if (o.round) x.ellipse(cx, cy, bw / 2, bh / 2, 0, 0, TAU); else x.rect(bx, by, bw, bh); x.clip();
      if (sh === 'blur') { x.filter = `blur(${Math.round(Math.max(4, U * 0.02 * (o.amount || 1)))}px)`; x.drawImage(frameCanvas, 0, 0); }
      else {
        const px = Math.max(4, Math.round(U * 0.025 * (o.amount || 1)));
        const t = SH.c || (SH.c = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(8, 8) : document.createElement('canvas'));
        t.width = Math.max(1, Math.round(bw / px)); t.height = Math.max(1, Math.round(bh / px));
        t.getContext('2d').drawImage(frameCanvas, bx, by, bw, bh, 0, 0, t.width, t.height);
        x.imageSmoothingEnabled = false; x.drawImage(t, bx, by, bw, bh);
      }
      x.restore();
    }
    return null; // caixa calculada abaixo
  }
  if (sh === 'rect' || sh === 'roundrect' || sh === 'highlight') {
    if (sh === 'highlight') { x.globalAlpha *= 0.38; x.fillRect(-w / 2, -hh / 2, w * rv, hh); }
    else { roundRect(x, -w / 2, -hh / 2, w, hh, sh === 'roundrect' ? Math.min(w, hh) * 0.2 : 0); if (o.fill) x.fill(); else { x.setLineDash(rv < 1 ? [2 * (w + hh) * rv, 99999] : []); x.stroke(); } }
  } else if (sh === 'ellipse') {
    x.beginPath(); x.ellipse(0, 0, w / 2, hh / 2, 0, -Math.PI / 2, -Math.PI / 2 + TAU * rv); if (o.fill) x.fill(); else x.stroke();
  } else if (sh === 'arrow' || sh === 'line') {
    const L = w * rv;
    x.beginPath(); x.moveTo(-w / 2, 0); x.lineTo(-w / 2 + L, 0); x.lineWidth = lw * 1.4; x.stroke();
    if (sh === 'arrow' && rv > 0.7) { const hs = lw * 4; x.beginPath(); x.moveTo(-w / 2 + L, 0); x.lineTo(-w / 2 + L - hs, -hs * 0.7); x.lineTo(-w / 2 + L - hs, hs * 0.7); x.closePath(); x.fill(); }
    return [-w / 2, -lw * 4, w, lw * 8];
  } else if (sh === 'star') { star(x, 0, 0, Math.min(w, hh) / 2); if (o.fill !== false) x.fill(); else x.stroke(); }
  else if (sh === 'heart') { heart(x, 0, hh * 0.1, Math.min(w, hh) * 0.55); x.fill(); }
  else if (sh === 'burst') { star(x, 0, 0, Math.min(w, hh) / 2, 14, 0.7); x.fill(); }
  else if (sh === 'speech') { roundRect(x, -w / 2, -hh / 2, w, hh * 0.8, hh * 0.25); x.fill(); x.beginPath(); x.moveTo(-w * 0.2, hh * 0.28); x.lineTo(-w * 0.32, hh / 2); x.lineTo(-w * 0.02, hh * 0.28); x.fill(); }
  else if (sh === 'check' || sh === 'cross') {
    const r = Math.min(w, hh) / 2;
    x.fillStyle = sh === 'check' ? '#16a34a' : '#dc2626'; x.beginPath(); x.arc(0, 0, r, 0, TAU); x.fill();
    x.strokeStyle = '#fff'; x.lineWidth = r * 0.22; x.beginPath();
    if (sh === 'check') { x.moveTo(-r * 0.45, 0); x.lineTo(-r * 0.1, r * 0.35); x.lineTo(r * 0.5, -r * 0.35); } else { x.moveTo(-r * 0.4, -r * 0.4); x.lineTo(r * 0.4, r * 0.4); x.moveTo(r * 0.4, -r * 0.4); x.lineTo(-r * 0.4, r * 0.4); }
    x.stroke();
  }
  return [-w / 2, -hh / 2, w, hh];
}
const SH = { c: null };

function drawFrame(x, W, H, U, o, local) {
  const f = o.frame;
  const col = o.color || '#ffffff';
  if (f === 'viewfinder') {
    const m = U * 0.05, L = U * 0.08;
    x.strokeStyle = col; x.lineWidth = Math.max(2, U * 0.006);
    for (const [cx, cy, sx, sy] of [[m, m, 1, 1], [W - m, m, -1, 1], [m, H - m, 1, -1], [W - m, H - m, -1, -1]]) { x.beginPath(); x.moveTo(cx, cy + sy * L); x.lineTo(cx, cy); x.lineTo(cx + sx * L, cy); x.stroke(); }
    x.font = `700 ${Math.round(U * 0.04)}px ${FONTS.mono}`; x.fillStyle = col; x.textBaseline = 'middle';
    if (Math.sin(local * TAU * 0.8) > -0.2) { x.fillStyle = '#ff2d2d'; x.beginPath(); x.arc(m * 1.9, m * 1.9, U * 0.014, 0, TAU); x.fill(); }
    x.fillStyle = col; x.textAlign = 'left'; x.fillText('REC', m * 1.9 + U * 0.03, m * 1.9);
    const tc = (t) => { const z = (n) => String(Math.floor(n)).padStart(2, '0'); return `${z(t / 3600)}:${z((t / 60) % 60)}:${z(t % 60)}:${z((t * 30) % 30)}`; };
    x.textAlign = 'right'; x.fillText(tc(local + (o.tc0 || 0)), W - m * 1.9, m * 1.9);
    x.textAlign = 'left'; x.fillText('4K  60FPS', m * 1.9, H - m * 1.9);
    x.lineWidth = 1; x.globalAlpha *= 0.6; x.beginPath(); x.moveTo(W / 2 - U * 0.03, H / 2); x.lineTo(W / 2 + U * 0.03, H / 2); x.moveTo(W / 2, H / 2 - U * 0.03); x.lineTo(W / 2, H / 2 + U * 0.03); x.stroke();
  } else if (f === 'film') {
    const sw = U * 0.07;
    x.fillStyle = '#0b0b0b'; x.fillRect(0, 0, sw, H); x.fillRect(W - sw, 0, sw, H);
    x.fillStyle = '#e9e2d0';
    const hole = sw * 0.42, step = hole * 1.9, off = (local * 60) % step;
    for (let y = -step + off; y < H; y += step) { roundRect(x, sw * 0.29, y, hole, hole * 0.75, 2); x.fill(); roundRect(x, W - sw * 0.71, y, hole, hole * 0.75, 2); x.fill(); }
  } else if (f === 'polaroid') {
    const b = U * 0.05;
    x.fillStyle = '#f7f5ef';
    x.fillRect(0, 0, W, b); x.fillRect(0, 0, b, H); x.fillRect(W - b, 0, b, H); x.fillRect(0, H - b * 3.2, W, b * 3.2);
    if (o.text) { x.fillStyle = '#333'; x.font = `${Math.round(U * 0.05)}px ${FONTS.hand}`; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText(o.text, W / 2, H - b * 1.6); }
  } else if (f === 'border') {
    const b = U * 0.03;
    x.strokeStyle = col; x.lineWidth = b; roundRect(x, b / 2, b / 2, W - b, H - b, U * 0.04); x.stroke();
  } else if (f === 'live') {
    // Selo AO VIVO com ponto pulsando e contador de espectadores.
    const m = U * 0.045, s = U * 0.05;
    x.font = `800 ${Math.round(s * 0.62)}px ${FONTS.sans}`; x.textBaseline = 'middle'; x.textAlign = 'left';
    const label = o.text || 'AO VIVO';
    const tw = x.measureText(label).width;
    const bw = tw + s * 1.3;
    x.fillStyle = o.color && o.color !== '#ffffff' ? o.color : '#e11d48'; roundRect(x, m, m, bw, s, s * 0.18); x.fill();
    x.fillStyle = '#fff'; x.globalAlpha *= 0.55 + 0.45 * Math.abs(Math.sin(local * 3)); x.beginPath(); x.arc(m + s * 0.42, m + s / 2, s * 0.16, 0, TAU); x.fill(); x.globalAlpha = 1;
    x.fillText(label, m + s * 0.75, m + s / 2 + 1);
    const views = `👁 ${(1.2 + Math.floor(local * 3) * 0.1).toFixed(1)}K`;
    x.font = `700 ${Math.round(s * 0.55)}px ${FONTS.sans}`;
    const vw = x.measureText(views).width + s * 0.6;
    x.fillStyle = 'rgba(0,0,0,.55)'; roundRect(x, m + bw + s * 0.2, m, vw, s, s * 0.18); x.fill();
    x.fillStyle = '#fff'; x.fillText(views, m + bw + s * 0.5, m + s / 2 + 1);
  } else if (f === 'rec') {
    // GRAVANDO: borda vermelha pulsando, ponto piscando, tempo e bateria.
    const m = U * 0.04, s = U * 0.05;
    x.strokeStyle = `rgba(239,68,68,${0.55 + 0.35 * Math.abs(Math.sin(local * 2.5))})`; x.lineWidth = U * 0.012; x.strokeRect(U * 0.006, U * 0.006, W - U * 0.012, H - U * 0.012);
    x.font = `700 ${Math.round(s * 0.6)}px ${FONTS.mono}`; x.textBaseline = 'middle'; x.textAlign = 'left';
    if (Math.floor(local * 2) % 2 === 0) { x.fillStyle = '#ef4444'; x.beginPath(); x.arc(m + s * 0.3, m + s / 2, s * 0.22, 0, TAU); x.fill(); }
    x.fillStyle = '#fff'; x.shadowColor = '#000'; x.shadowBlur = 4;
    x.fillText(o.text || 'GRAVANDO', m + s * 0.75, m + s / 2);
    const z = (n) => String(Math.floor(n)).padStart(2, '0');
    x.textAlign = 'right'; x.fillText(`${z(local / 3600)}:${z((local / 60) % 60)}:${z(local % 60)}`, W - m - s * 1.4, m + s / 2);
    x.shadowBlur = 0; x.strokeStyle = '#fff'; x.lineWidth = s * 0.07; x.strokeRect(W - m - s * 1.1, m + s * 0.22, s, s * 0.56); x.fillStyle = '#fff'; x.fillRect(W - m - s * 1.05, m + s * 0.28, s * 0.7, s * 0.44); x.fillRect(W - m - s * 0.08, m + s * 0.38, s * 0.08, s * 0.24);
  } else if (f === 'breaking') {
    // Plantão / urgente: faixa inferior com selo e texto correndo.
    const bh = U * 0.075, y = H - bh * 1.9;
    const acc = o.color && o.color !== '#ffffff' ? o.color : '#dc2626';
    x.font = `900 ${Math.round(bh * 0.5)}px ${FONTS.sans}`; x.textBaseline = 'middle'; x.textAlign = 'left';
    const label = o.text || 'URGENTE';
    const lw = x.measureText(label).width + bh * 0.8;
    x.fillStyle = 'rgba(255,255,255,.96)'; x.fillRect(0, y, W, bh);
    x.fillStyle = '#0f172a'; x.fillRect(0, y + bh, W, bh * 0.7);
    x.fillStyle = acc; x.fillRect(0, y - bh * 0.15, lw, bh * 1.3);
    x.fillStyle = '#fff'; x.fillText(label, bh * 0.4, y + bh / 2);
    x.save(); x.beginPath(); x.rect(lw, y, W - lw, bh); x.clip();
    x.fillStyle = '#0f172a'; x.font = `800 ${Math.round(bh * 0.42)}px ${FONTS.sans}`; x.fillText(o.text2 || 'Acompanhe as últimas informações', lw + bh * 0.4, y + bh / 2); x.restore();
    x.save(); x.beginPath(); x.rect(0, y + bh, W, bh * 0.7); x.clip();
    const tick = `${o.text3 || 'Mais detalhes a qualquer momento'}   •   `;
    x.font = `600 ${Math.round(bh * 0.34)}px ${FONTS.sans}`; x.fillStyle = '#fff';
    const tw = Math.max(1, x.measureText(tick).width);
    for (let xx = -((local * U * 0.18) % tw); xx < W; xx += tw) x.fillText(tick, xx, y + bh * 1.35);
    x.restore();
  } else if (f === 'cctv') {
    // Câmera de segurança: tom esverdeado, linhas, nome da câmera e data/hora.
    x.fillStyle = 'rgba(20,60,30,.22)'; x.fillRect(0, 0, W, H);
    x.fillStyle = 'rgba(0,0,0,.16)'; for (let y = 0; y < H; y += 3) x.fillRect(0, y, W, 1);
    const g = x.createRadialGradient(W / 2, H / 2, U * 0.35, W / 2, H / 2, Math.hypot(W, H) * 0.6); g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(1, 'rgba(0,0,0,.7)'); x.fillStyle = g; x.fillRect(0, 0, W, H);
    const m = U * 0.045; x.font = `700 ${Math.round(U * 0.04)}px ${FONTS.mono}`; x.fillStyle = '#e5e7eb'; x.shadowColor = '#000'; x.shadowBlur = 3; x.textBaseline = 'top'; x.textAlign = 'left';
    x.fillText(o.text || 'CAM 01', m, m);
    x.textAlign = 'right'; const d = new Date(Date.UTC(2026, 0, 1, 3, 12, 0) + local * 1000); const z = (n) => String(n).padStart(2, '0');
    x.fillText(`${z(d.getUTCDate())}/${z(d.getUTCMonth() + 1)}/${d.getUTCFullYear()} ${z(d.getUTCHours())}:${z(d.getUTCMinutes())}:${z(d.getUTCSeconds())}`, W - m, m);
    x.textBaseline = 'bottom'; x.textAlign = 'left'; if (Math.floor(local * 1.5) % 2 === 0) x.fillText('● REC', m, H - m);
  } else if (f === 'call') {
    // Chamada de vídeo: cantos arredondados, nome, microfone e botões.
    const m = U * 0.035, s = U * 0.055;
    x.strokeStyle = '#22c55e'; x.lineWidth = U * 0.008; roundRect(x, m * 0.5, m * 0.5, W - m, H - m, U * 0.04); x.stroke();
    x.font = `700 ${Math.round(s * 0.5)}px ${FONTS.sans}`; x.textBaseline = 'middle'; x.textAlign = 'left';
    const name = o.text || 'Você'; const nw = x.measureText(name).width + s * 1.2;
    x.fillStyle = 'rgba(0,0,0,.6)'; roundRect(x, m * 1.5, H - m * 1.5 - s, nw, s, s * 0.25); x.fill();
    x.fillStyle = '#fff'; x.fillText(name, m * 1.5 + s * 0.85, H - m * 1.5 - s / 2);
    x.fillStyle = '#22c55e'; x.beginPath(); x.arc(m * 1.5 + s * 0.45, H - m * 1.5 - s / 2, s * 0.14 + s * 0.06 * Math.abs(Math.sin(local * 7)), 0, TAU); x.fill();
    const bx = W / 2, by = H - m * 1.5 - s * 0.6;
    [['#374151', -1.4], ['#374151', 0], ['#ef4444', 1.4]].forEach(([c, k]) => { x.fillStyle = c; x.beginPath(); x.arc(bx + k * s, by, s * 0.5, 0, TAU); x.fill(); });
    x.strokeStyle = '#fff'; x.lineWidth = s * 0.08; x.lineCap = 'round';
    x.beginPath(); x.moveTo(bx - 1.4 * s, by - s * 0.2); x.lineTo(bx - 1.4 * s, by + s * 0.05); x.stroke(); x.beginPath(); x.arc(bx - 1.4 * s, by, s * 0.18, 0.1 * Math.PI, 0.9 * Math.PI); x.stroke();
    x.strokeRect(bx - s * 0.22, by - s * 0.14, s * 0.32, s * 0.28); x.beginPath(); x.moveTo(bx + s * 0.1, by); x.lineTo(bx + s * 0.25, by - s * 0.1); x.lineTo(bx + s * 0.25, by + s * 0.1); x.closePath(); x.stroke();
    x.beginPath(); x.moveTo(bx + 1.4 * s - s * 0.22, by + s * 0.05); x.quadraticCurveTo(bx + 1.4 * s, by - s * 0.15, bx + 1.4 * s + s * 0.22, by + s * 0.05); x.stroke();
  } else if (f === 'story') {
    // Story: barras de progresso no topo, perfil e campo de mensagem.
    const m = U * 0.03, n = 3, gap = U * 0.008, bw = (W - m * 2 - gap * (n - 1)) / n, dur = Math.max(1, o.len || 6);
    const p = clamp(local / dur, 0, 1) * n;
    for (let i = 0; i < n; i++) { const bx = m + i * (bw + gap); x.fillStyle = 'rgba(255,255,255,.35)'; roundRect(x, bx, m, bw, U * 0.006, U * 0.003); x.fill(); x.fillStyle = '#fff'; roundRect(x, bx, m, bw * clamp(p - i, 0, 1), U * 0.006, U * 0.003); x.fill(); }
    const av = U * 0.05, ay = m * 2 + av / 2;
    const g = x.createLinearGradient(m, ay - av, m + av, ay + av); g.addColorStop(0, '#f59e0b'); g.addColorStop(1, '#db2777');
    x.fillStyle = g; x.beginPath(); x.arc(m + av / 2, ay, av / 2, 0, TAU); x.fill();
    x.fillStyle = '#fff'; x.font = `700 ${Math.round(U * 0.032)}px ${FONTS.sans}`; x.textBaseline = 'middle'; x.textAlign = 'left'; x.shadowColor = 'rgba(0,0,0,.5)'; x.shadowBlur = 4;
    x.fillText(o.text || '@seuperfil', m + av * 1.25, ay);
    x.shadowBlur = 0; x.strokeStyle = 'rgba(255,255,255,.8)'; x.lineWidth = U * 0.003; roundRect(x, m, H - m - U * 0.07, W - m * 2 - U * 0.1, U * 0.07, U * 0.035); x.stroke();
    heart(x, W - m - U * 0.045, H - m - U * 0.04, U * 0.028); x.stroke();
  } else if (f === 'binoculars') {
    // Binóculo: dois círculos de visão com o resto escuro.
    const r = Math.min(W * 0.27, H * 0.42);
    // Fora dos dois círculos = fora do A ∩ fora do B (recorte + preenchimento par-ímpar).
    const cA = W / 2 - r * 0.78, cB = W / 2 + r * 0.78;
    x.save();
    x.beginPath(); x.rect(0, 0, W, H); x.moveTo(cA + r, H / 2); x.arc(cA, H / 2, r, 0, TAU); x.clip('evenodd');
    x.fillStyle = 'rgba(0,0,0,.92)'; x.beginPath(); x.rect(0, 0, W, H); x.moveTo(cB + r, H / 2); x.arc(cB, H / 2, r, 0, TAU); x.fill('evenodd');
    x.restore();
  } else if (f === 'neonframe') {
    const b = U * 0.035;
    x.shadowColor = col === '#ffffff' ? '#00e5ff' : col; x.shadowBlur = U * 0.04 * (0.7 + 0.3 * Math.sin(local * 5));
    x.strokeStyle = col === '#ffffff' ? '#00e5ff' : col; x.lineWidth = U * 0.008; roundRect(x, b, b, W - b * 2, H - b * 2, U * 0.05); x.stroke();
  } else if (f === 'tv') {
    x.fillStyle = 'rgba(0,0,0,.18)';
    for (let y = (local * 40) % 4; y < H; y += 4) x.fillRect(0, y, W, 1.4);
    const g = x.createRadialGradient(W / 2, H / 2, U * 0.3, W / 2, H / 2, Math.hypot(W, H) * 0.55);
    g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(1, 'rgba(0,0,0,.85)');
    x.fillStyle = g; x.fillRect(0, 0, W, H);
  } else if (f === 'vhs') {
    x.fillStyle = 'rgba(255,255,255,.05)'; for (let y = 0; y < H; y += 3) x.fillRect(0, y, W, 1);
    const yb = (local * 0.15 % 1) * H; x.fillStyle = 'rgba(255,255,255,.08)'; x.fillRect(0, yb, W, U * 0.03);
    x.font = `700 ${Math.round(U * 0.045)}px ${FONTS.mono}`; x.fillStyle = '#f2f2f2'; x.shadowColor = '#000'; x.shadowBlur = 4; x.textBaseline = 'top';
    x.textAlign = 'left'; x.fillText('PLAY ▶', U * 0.05, U * 0.05);
    x.textAlign = 'right'; x.textBaseline = 'bottom'; x.fillText(o.text || 'JAN. 01 1998', W - U * 0.05, H - U * 0.05);
  } else if (f === 'comic') {
    const b = U * 0.025;
    x.strokeStyle = '#111'; x.lineWidth = b; x.strokeRect(b / 2, b / 2, W - b, H - b);
    x.fillStyle = 'rgba(0,0,0,.12)';
    for (let y = 0; y < H; y += U * 0.02) for (let xx = (y / (U * 0.02)) % 2 ? U * 0.01 : 0; xx < W; xx += U * 0.02) { const d = Math.min(xx, W - xx, y, H - y); if (d < U * 0.12) { x.beginPath(); x.arc(xx, y, U * 0.004 * (1 - d / (U * 0.12)) + 0.5, 0, TAU); x.fill(); } }
  } else if (f === 'cinema') {
    const bar = H * 0.12;
    x.fillStyle = '#000'; x.fillRect(0, 0, W, bar); x.fillRect(0, H - bar, W, bar);
  } else if (f === 'phone') {
    const b = U * 0.025;
    x.strokeStyle = '#111'; x.lineWidth = b * 2; roundRect(x, b, b, W - b * 2, H - b * 2, U * 0.08); x.stroke();
    x.fillStyle = '#111'; roundRect(x, W / 2 - U * 0.12, b * 0.6, U * 0.24, U * 0.04, U * 0.02); x.fill();
  }
}

// ======================= MODELOS PRONTOS =======================
export const TEMPLATE_CATS = ['news', 'sports', 'education', 'social', 'documentary', 'hollywood', 'horror', 'cartoon', 'travel', 'wedding', 'gaming', 'podcast', 'business', 'tutorial'];
// Cada modelo devolve elementos (com início relativo) e ajustes do projeto.
export function templateFor(cat, opts = {}) {
  const T = (kind, props, start = 0, len = 5) => makeOverlay(kind, { ...props, start, len });
  const title = opts.title || '';
  switch (cat) {
    case 'news': return { project: { look: 'none' }, sound: 'news', overlays: [
      T('text', { preset: 'badge', text: 'AO VIVO' }, 0, 8),
      T('text', { preset: 'breaking', text: title || 'Manchete principal do dia', tag: 'URGENTE' }, 0.4, 7),
      T('text', { preset: 'ticker' }, 0, 8),
      T('text', { preset: 'date', y: 0.08, x: 0.85, style: 'date', color: '#ffffff', font: 'mono' }, 0, 8),
    ] };
    case 'sports': return { project: { look: 'vivid' }, sound: 'sports', overlays: [
      T('text', { preset: 'score' }, 0, 8),
      T('text', { preset: 'comic', text: title || 'GOOOL!', accent: '#22c55e', color: '#ffffff', style: 'outline', size: 0.16, weight: 900, font: 'impact' }, 1, 2.5),
      T('emoji', { emoji: '⚽', x: 0.82, y: 0.25, loop: 'spin' }, 1, 2.5),
      T('text', { preset: 'timer', from: 10, x: 0.88, y: 0.1, size: 0.07 }, 0, 10),
    ] };
    case 'education': return { project: {}, sound: 'education', overlays: [
      T('text', { preset: 'chapter', text: title || 'Aula 1', sub: 'Introdução ao tema' }, 0, 3.5),
      T('text', { preset: 'step', text: 'Conceito principal', num: '1' }, 3.5, 4),
      T('text', { preset: 'step', text: 'Exemplo prático', num: '2', y: 0.32 }, 4.5, 3),
      T('shape', { shape: 'highlight', color: '#ffd60a', w: 0.35, h: 0.08, y: 0.6, animIn: 'drawon' }, 5, 2.5),
      T('progress', { color: '#3a86ff' }, 0, 8),
    ] };
    case 'social': return { project: { aspect: '9:16' }, sound: 'pop', overlays: [
      T('text', { preset: 'title', text: title || 'Você precisa ver isso!', y: 0.18, style: 'outline', size: 0.08 }, 0, 3),
      T('social', { social: 'like', y: 0.72 }, 1.2, 3),
      T('social', { social: 'subscribe', y: 0.82 }, 2, 4),
      T('social', { social: 'handle', x: 0.5, y: 0.92, loop: 'none' }, 0, 6),
      T('emoji', { emoji: '🔥', x: 0.82, y: 0.3, loop: 'float' }, 0.6, 3),
      T('progress', { color: '#ffffff', y: 0.005, h: 0.008 }, 0, 6),
    ] };
    case 'documentary': return { project: { letterbox: true, look: 'cinema', vignette: 0.3 }, sound: 'documentary', overlays: [
      T('text', { preset: 'cinematic', text: title || 'H I S T Ó R I A S', y: 0.45 }, 0, 4),
      T('text', { preset: 'lower', text: 'Entrevistado', sub: 'Especialista', accent: '#e9c46a' }, 4, 5),
      T('text', { preset: 'location', text: 'Local da gravação', accent: '#e9c46a' }, 4.5, 4),
      T('frame', { frame: 'viewfinder' }, 9, 3),
    ] };
    case 'hollywood': return { project: { letterbox: true, look: 'cinema', vignette: 0.45, grain: 0.2 }, sound: 'epic', overlays: [
      T('text', { text: 'UMA PRODUÇÃO', size: 0.035, style: 'cinematic', color: '#d4d4d4', font: 'serif', y: 0.5, animIn: 'fade', animOut: 'fade' }, 0, 3),
      T('text', { text: opts.studio || 'SEU ESTÚDIO', size: 0.06, style: 'cinematic', color: '#f5f5f5', font: 'serif', weight: 700, animIn: 'blur', animOut: 'fade' }, 3, 3.5),
      T('text', { text: (title || 'O FILME').toUpperCase(), size: 0.14, style: 'cinematic', color: '#f8e7b5', font: 'serif', weight: 700, animIn: 'zoom', animOut: 'fade', loop: 'glow', inDur: 1.6 }, 6.5, 5),
      T('text', { text: 'EM BREVE', size: 0.035, style: 'cinematic', color: '#bdbdbd', font: 'serif', y: 0.72, animIn: 'fade' }, 8.5, 3),
    ] };
    case 'horror': return { project: { look: 'bw', vignette: 0.7, grain: 0.35 }, sound: 'horror', overlays: [
      T('text', { preset: 'horror', text: title || 'NÃO OLHE PARA TRÁS' }, 0.5, 5),
      T('frame', { frame: 'tv' }, 0, 8),
      T('emoji', { emoji: '👻', x: 0.85, y: 0.75, size: 0.12, animIn: 'fade', loop: 'float', opacity: 0.7 }, 3, 3),
    ] };
    case 'cartoon': return { project: { look: 'vivid' }, sound: 'cartoon', overlays: [
      T('text', { preset: 'comic', text: title || 'POW!' }, 0, 2.2),
      T('frame', { frame: 'comic' }, 0, 6),
      T('shape', { shape: 'speech', color: '#ffffff', w: 0.32, h: 0.18, x: 0.72, y: 0.25, animIn: 'pop' }, 2.2, 3),
      T('text', { text: 'Oi!', size: 0.07, color: '#111', font: 'round', weight: 900, x: 0.72, y: 0.235, animIn: 'pop' }, 2.3, 2.9),
      T('emoji', { emoji: '⭐', x: 0.2, y: 0.2, loop: 'spin' }, 0.5, 3),
    ] };
    case 'travel': return { project: { look: 'warm' }, sound: 'travel', overlays: [
      T('text', { preset: 'location', text: title || 'Destino incrível' }, 0.5, 5),
      T('text', { preset: 'handwritten', text: 'Diário de viagem', y: 0.25 }, 0, 4),
      T('emoji', { emoji: '✈️', x: 0.15, y: 0.15, animIn: 'slideRight', loop: 'float' }, 0.3, 4),
      T('frame', { frame: 'polaroid', text: 'Memórias' }, 5, 4),
    ] };
    case 'wedding': return { project: { look: 'dream', vignette: 0.25 }, sound: 'romantic', overlays: [
      T('text', { text: title || 'Ana & João', size: 0.1, font: 'hand', color: '#fff8f0', shadow: true, animIn: 'typewriter', loop: 'glow' }, 0, 5),
      T('text', { text: 'Para sempre', size: 0.04, style: 'cinematic', color: '#ffe8d6', font: 'serif', y: 0.62, animIn: 'fade' }, 1.2, 3.8),
      T('emoji', { emoji: '💍', x: 0.5, y: 0.28, size: 0.12, animIn: 'pop', loop: 'heartbeat' }, 0.5, 4),
    ] };
    case 'gaming': return { project: { look: 'vivid' }, sound: 'gaming', overlays: [
      T('text', { preset: 'glitch', text: title || 'GAME ON' }, 0, 3),
      T('text', { preset: 'neon', text: 'LEVEL UP!', color: '#39ff14', y: 0.75, size: 0.08 }, 2.5, 3),
      T('frame', { frame: 'neonframe', color: '#a855f7' }, 0, 6),
      T('emoji', { emoji: '🎮', x: 0.85, y: 0.2, loop: 'wiggle' }, 0.5, 4),
    ] };
    case 'podcast': return { project: {}, sound: 'podcast', overlays: [
      T('text', { preset: 'lower', text: title || 'Nome do Podcast', sub: 'Episódio 1', accent: '#8b5cf6' }, 0.5, 6),
      T('emoji', { emoji: '🎙️', x: 0.88, y: 0.15, size: 0.12, loop: 'pulse' }, 0, 7),
      T('progress', { color: '#8b5cf6' }, 0, 7),
    ] };
    case 'business': return { project: { look: 'cool' }, sound: 'corporate', overlays: [
      T('text', { preset: 'title', text: title || 'Resultados do Trimestre', size: 0.08, animIn: 'slideUp' }, 0, 3.5),
      T('text', { preset: 'counter', text: '0', from: 0, to: 250, suffix: '%', y: 0.6, color: '#22c55e' }, 1, 3),
      T('shape', { shape: 'arrow', color: '#22c55e', w: 0.25, h: 0.05, x: 0.75, y: 0.62, rot: -25, animIn: 'drawon' }, 1.5, 2.5),
      T('text', { preset: 'lower', text: 'Apresentador', sub: 'Diretor', accent: '#0ea5e9' }, 4, 4),
    ] };
    case 'tutorial': return { project: {}, sound: 'education', overlays: [
      T('text', { preset: 'step', text: 'Abra o menu', num: '1' }, 0, 3),
      T('keys', { keys: 'Ctrl + Shift + P' }, 0.6, 2.4),
      T('shape', { shape: 'rect', color: '#ff3b30', w: 0.22, h: 0.14, x: 0.62, y: 0.45, animIn: 'drawon' }, 1, 2.5),
      T('shape', { shape: 'spotlight', w: 0.3, h: 0.25, x: 0.62, y: 0.45, animIn: 'fade' }, 3, 2.5),
      T('text', { preset: 'step', text: 'Escolha a opção', num: '2' }, 3, 3),
    ] };
    default: return { project: {}, overlays: [] };
  }
}
