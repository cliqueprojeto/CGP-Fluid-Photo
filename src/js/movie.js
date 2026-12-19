// Editor de Filmes: projetos com vários vídeos e fotos, linha do tempo magnética,
// transições, títulos animados, temas, música com abaixamento automático,
// narração, formatos 16:9 / 9:16 / 1:1 e exportação direta em vídeo.
import { h, iconEl, iconBtn, btn, modal, field, toast, contextMenu, segmented, slider, toggle, confirmDialog, onBack, labelIcons } from './ui.js';
// No Android vídeos e áudios tocam a partir de um Blob do arquivo (ver android.js).
function srcFor(el, path) {
  const P0 = window.prisma;
  if (!P0?.playURL) { el.src = P0.mediaURL(path); return; }
  P0.playURL(path).catch(() => P0.mediaURL(path)).then((url) => {
    el.src = url;
    el.load();
  });
}
import { t } from './i18n.js';
import { VIDEO_PRESETS, isVideo, isAudio, fmtTimecode } from './media.js';
import * as M from './movie-model.js';
import * as FX from './movie-fx.js';
import * as SND from './movie-sound.js';
import * as AN from './movie-analysis.js';
import { iconSVGDoc } from './icons.js';

FX.setIconSource(iconSVGDoc);

const P = () => window.prisma;
const STORE = 'gcp-movie-project';
const FONTS = { sans: 'system-ui, "Segoe UI", Roboto, Helvetica, Arial, sans-serif', serif: 'Georgia, "Times New Roman", serif', mono: '"Courier New", ui-monospace, monospace', round: '"Trebuchet MS", "Segoe UI", sans-serif' };
const BG = {
  night: ['#0f1029', '#2b1055', '#7597de'], sunset: ['#ff5f6d', '#ffc371'], ocean: ['#00c6ff', '#0072ff'], forest: ['#134e5e', '#71b280'],
  berry: ['#8e2de2', '#ff0080'], gold: ['#2a1c0e', '#c79a4b'], black: ['#000', '#000'], white: ['#f4f4f2', '#ffffff'],
};
const ICON_KIND = { video: 'film', photo: 'image', title: 'type' };
const SPEEDS = [0.25, 0.5, 1, 1.5, 2, 4];
const imageExt = /\.(jpe?g|png|webp|gif|bmp|avif|heic|heif|tiff?)$/i;

let S = null; // estado do editor aberto

const baseName = (p) => String(p || '').split(/[\\/]/).pop();
const kindOf = (it) => (isVideo(it.name || it.path) ? 'video' : isAudio(it.name || it.path) ? 'audio' : imageExt.test(it.name || it.path) ? 'photo' : '');
const fmtT = (s) => {
  s = Math.max(0, s || 0);
  const m = Math.floor(s / 60), r = s - m * 60;
  return `${String(m).padStart(2, '0')}:${r.toFixed(1).padStart(4, '0')}`;
};
const hash = (s) => { let x = 7; for (const ch of String(s)) x = (x * 31 + ch.charCodeAt(0)) >>> 0; return x; };

// ---------- Mídia: duração, imagens e miniaturas ----------
const metaCache = new Map();
function probe(path, tag = 'video') {
  if (metaCache.has(path)) return metaCache.get(path);
  const pr = new Promise((resolve) => {
    const el = document.createElement(tag);
    el.preload = 'metadata';
    el.muted = true;
    const done = (v) => { clearTimeout(tm); el.removeAttribute('src'); try { el.load(); } catch { /* ok */ } resolve(v); };
    const tm = setTimeout(() => done({ duration: 0, w: 0, h: 0 }), 10000);
    el.onloadedmetadata = () => done({ duration: Number.isFinite(el.duration) ? el.duration : 0, w: el.videoWidth || 0, h: el.videoHeight || 0 });
    el.onerror = () => done({ duration: 0, w: 0, h: 0 });
    srcFor(el, path);
  });
  metaCache.set(path, pr);
  return pr;
}

const bitmaps = new Map();
function loadBitmap(path) {
  if (bitmaps.has(path)) return bitmaps.get(path);
  const pr = (async () => {
    const bytes = await P().fs.read(path);
    let bmp = await createImageBitmap(new Blob([bytes]), { imageOrientation: 'from-image' });
    const k = 2560 / Math.max(bmp.width, bmp.height);
    if (k < 1) { const b2 = await createImageBitmap(bmp, { resizeWidth: Math.round(bmp.width * k), resizeHeight: Math.round(bmp.height * k), resizeQuality: 'high' }); bmp.close?.(); bmp = b2; }
    return bmp;
  })().catch(() => null);
  bitmaps.set(path, pr);
  pr.then((b) => {
    if (bitmaps.get(path) !== pr) { b?.close(); return; }
    if (b) bitmaps.set(`${path}#ready`, b);
    requestRender();
  });
  return pr;
}

// Miniaturas não devem manter fotos inteiras no cache de reprodução.
const thumbs = new Map();
const thumbQueue = [];
let activeThumbs = 0;
function drainThumbs() {
  while (activeThumbs < 2 && thumbQueue.length) {
    const { item, resolve } = thumbQueue.shift();
    activeThumbs++;
    makeThumb(item).catch(() => '').then(resolve).finally(() => {
      activeThumbs--;
      drainThumbs();
    });
  }
}
function thumbURL(item) {
  if (!item.path) return Promise.resolve('');
  if (!thumbs.has(item.path)) {
    thumbs.set(item.path, new Promise((resolve) => {
      thumbQueue.push({ item, resolve });
      drainThumbs();
    }));
  }
  return thumbs.get(item.path);
}
async function makeThumb(item) {
  let src;
  const video = kindOf(item) === 'video';
  try {
    if (video) {
      const v = src = document.createElement('video');
      v.muted = true; v.preload = 'auto'; v.crossOrigin = 'anonymous';
      const ready = await new Promise((resolve) => {
        const timer = setTimeout(() => resolve(false), 9000);
        const done = (ok) => { clearTimeout(timer); resolve(ok); };
        v.onloadedmetadata = () => {
          try { v.currentTime = Math.min(1, (v.duration || 2) * 0.2); } catch { done(false); }
        };
        v.onseeked = () => done(true);
        v.onerror = () => done(false);
        srcFor(v, item.path);
      });
      if (!ready) return '';
    } else {
      const bytes = await P().fs.read(item.path);
      src = await createImageBitmap(new Blob([bytes]), { imageOrientation: 'from-image', resizeHeight: 160 });
    }
    const sw = src.videoWidth || src.width, sh = src.videoHeight || src.height;
    const k = Math.min(160 / sh, 480 / sw);
    const cv = document.createElement('canvas');
    cv.width = Math.max(1, Math.round(sw * k)); cv.height = Math.max(1, Math.round(sh * k));
    cv.getContext('2d').drawImage(src, 0, 0, cv.width, cv.height);
    return cv.toDataURL('image/jpeg', 0.72);
  } finally {
    if (video && src) {
      src.onloadedmetadata = src.onseeked = src.onerror = null;
      src.removeAttribute('src'); src.load();
    } else src?.close();
  }
}

// ---------- Áudio (Web Audio: prévia e exportação usam a mesma mixagem) ----------
function audioCtx() {
  if (S.ac) return S.ac;
  try {
    const ac = new (window.AudioContext || window.webkitAudioContext)();
    const master = ac.createGain();
    const speaker = ac.createGain();
    master.connect(speaker);
    speaker.connect(ac.destination);
    S.ac = ac; S.master = master; S.speaker = speaker;
  } catch { S.ac = null; }
  return S.ac;
}
function routeEl(el) {
  const ac = audioCtx();
  if (!ac || el._gain) return;
  try {
    const src = ac.createMediaElementSource(el);
    const g = ac.createGain();
    src.connect(g); g.connect(S.master);
    el._gain = g;
  } catch { /* segue sem Web Audio */ }
}
function setGain(el, g) {
  if (el._gain) { el._gain.gain.value = g; el.volume = 1; } else el.volume = Math.min(1, Math.max(0, g));
}

function videoEl(c) {
  let el = S.vids.get(c.id);
  if (el && el._path === c.path) return el;
  el = document.createElement('video');
  el.crossOrigin = 'anonymous';
  el.preload = 'auto';
  el.playsInline = true;
  el._path = c.path;
  // O WebView pode entregar os metadados antes de disponibilizar o primeiro quadro.
  if (P().playURL) {
    el.addEventListener('loadedmetadata', () => {
      if (el.paused && !el.currentTime && el.duration > 0) el.currentTime = Math.min(0.001, el.duration / 2);
    }, { once: true });
    el.requestVideoFrameCallback?.(requestRender);
  }
  el.addEventListener('canplay', requestRender);
  srcFor(el, c.path);
  el.addEventListener('error', requestRender);
  el.addEventListener('seeked', requestRender);
  el.addEventListener('loadeddata', requestRender);
  routeEl(el);
  S.vids.set(c.id, el);
  return el;
}
function audioEl(a) {
  let el = S.auds.get(a.id);
  if (el && el._path === a.path) return el;
  el = new Audio();
  el.crossOrigin = 'anonymous';
  el.preload = 'auto';
  el._path = a.path;
  srcFor(el, a.path);
  routeEl(el);
  S.auds.set(a.id, el);
  return el;
}

// ---------- Desenho ----------
function canvas2(w, hh) { const c = document.createElement('canvas'); c.width = w; c.height = hh; return c; }
function layerCanvas(i, W, H) {
  let c = S.layers[i];
  if (!c) c = S.layers[i] = canvas2(W, H);
  if (c.width !== W || c.height !== H) { c.width = W; c.height = H; c._frameSource = null; }
  return c;
}

function lookFilter(c) {
  const id = c.look || S.p.look || 'none';
  const pre = VIDEO_PRESETS.find((x) => x.id === id)?.filter || '';
  const a = c.adj || {};
  const adj = [a.b ? `brightness(${1 + a.b / 100})` : '', a.c ? `contrast(${1 + a.c / 100})` : '', a.s ? `saturate(${1 + a.s / 100})` : ''].join(' ').trim();
  return `${pre} ${adj}`.trim() || 'none';
}

function trackAt(tr, st) {
  if (tr.length === 1 || st <= tr[0][0]) return [tr[0][1], tr[0][2]];
  for (let i = 1; i < tr.length; i++) {
    if (st <= tr[i][0]) {
      const a = tr[i - 1], b = tr[i], k = (st - a[0]) / Math.max(1e-3, b[0] - a[0]);
      return [a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];
    }
  }
  const l = tr[tr.length - 1];
  return [l[1], l[2]];
}
function drawSource(x, src, sw, sh, W, H, c, local, len) {
  if (!sw || !sh) return;
  // Girar 90°/270° troca largura e altura da fonte.
  const rot = ((c.rot || 0) % 360 + 360) % 360;
  if (rot === 90 || rot === 270) { const tmp = sw; sw = sh; sh = tmp; }
  const fitMode = c.fit === 'cover' || c.fit === 'contain' ? c.fit : (Math.abs(Math.log((sw / sh) / (W / H))) > 0.28 ? 'contain' : 'cover');
  let zoom = 1, dx = 0, dy = 0;
  if (c.kb && (c.kind === 'photo' || c.kind === 'video')) {
    const hs = hash(c.id + c.path);
    const prog = M.clamp(local / Math.max(0.1, len), 0, 1);
    const inward = hs % 2 === 0;
    zoom = inward ? 1.02 + 0.14 * prog : 1.16 - 0.14 * prog;
    const ang = ((hs >> 3) % 8) * (Math.PI / 4);
    dx = Math.cos(ang) * 0.035 * W * (prog - 0.5);
    dy = Math.sin(ang) * 0.035 * H * (prog - 0.5);
  }
  if (fitMode === 'contain') {
    // Fundo desfocado (vídeo vertical num filme deitado, e vice-versa).
    const small = S.blurC || (S.blurC = canvas2(48, 48));
    small.width = Math.max(8, Math.round(W / 24)); small.height = Math.max(8, Math.round(H / 24));
    const sx = small.getContext('2d');
    const kc = Math.max(small.width / sw, small.height / sh);
    sx.filter = 'none';
    sx.drawImage(src, (small.width - sw * kc) / 2, (small.height - sh * kc) / 2, sw * kc, sh * kc);
    x.save();
    x.filter = 'blur(6px) brightness(0.55) saturate(1.2)';
    x.imageSmoothingQuality = 'high';
    x.drawImage(small, -W * 0.06, -H * 0.06, W * 1.12, H * 1.12);
    x.restore();
  }
  zoom *= c.zoom || 1;
  dx += (c.panX || 0) * W; dy += (c.panY || 0) * H;
  const k = (fitMode === 'contain' ? Math.min(W / sw, H / sh) : Math.max(W / sw, H / sh)) * zoom;
  const dw = sw * k, dh = sh * k;
  // Reenquadramento automático: mantém o assunto no centro, sem mostrar bordas.
  if (c.follow && c.track?.length && fitMode === 'cover') {
    const [sx, sy] = trackAt(c.track, c.kind === 'video' ? M.sourceTime(c, local) : 0);
    const mx = Math.max(0, (dw - W) / 2), my = Math.max(0, (dh - H) / 2);
    dx += M.clamp((0.5 - sx) * dw, -mx, mx);
    dy += M.clamp((0.5 - sy) * dh, -my, my);
  }
  x.save();
  x.filter = lookFilter(c);
  x.imageSmoothingQuality = 'high';
  if (rot || c.flipH || c.flipV) {
    x.translate(W / 2 + dx, H / 2 + dy);
    x.rotate((rot * Math.PI) / 180);
    x.scale(c.flipH ? -1 : 1, c.flipV ? -1 : 1);
    const rw = rot === 90 || rot === 270 ? dh : dw, rh = rot === 90 || rot === 270 ? dw : dh;
    x.drawImage(src, -rw / 2, -rh / 2, rw, rh);
  } else x.drawImage(src, (W - dw) / 2 + dx, (H - dh) / 2 + dy, dw, dh);
  x.restore();
}

function titleBg(x, W, H, c, local) {
  const cols = BG[c.bg] || BG.night;
  const sh = (local * 0.06) % 1;
  const g = x.createLinearGradient(W * (0 - sh * 0.3), 0, W * (1 + sh * 0.3), H);
  cols.forEach((col, i) => g.addColorStop(cols.length === 1 ? 0 : i / (cols.length - 1), col));
  x.fillStyle = g;
  x.fillRect(0, 0, W, H);
  if (c.bg !== 'black' && c.bg !== 'white') {
    // brilho suave que se move
    const r = x.createRadialGradient(W * (0.3 + 0.4 * Math.sin(local * 0.5)), H * 0.35, 0, W * 0.5, H * 0.5, Math.max(W, H) * 0.7);
    r.addColorStop(0, 'rgba(255,255,255,.18)'); r.addColorStop(1, 'rgba(255,255,255,0)');
    x.fillStyle = r; x.fillRect(0, 0, W, H);
  }
}

function drawText(x, W, H, c, local, len) {
  const tx = c.text;
  if (!tx || !(tx.text || tx.sub)) return;
  const style = tx.style || 'clean';
  const fam = FONTS[S.p.font] || FONTS.sans;
  const base = Math.min(W, H) * (style === 'minimal' ? 0.055 : style === 'lower' ? 0.06 : 0.1);
  const a = M.ease(M.clamp(local / 0.7, 0, 1));
  const o = M.ease(M.clamp((len - local) / 0.5, 0, 1));
  const alpha = Math.min(a, o);
  const light = c.kind === 'title' && c.bg === 'white';
  const ink = light ? '#141414' : '#fff';
  const posY = tx.pos === 'top' ? H * 0.2 : tx.pos === 'bottom' ? H * 0.8 : H * 0.5;
  x.save();
  x.textAlign = 'center';
  x.textBaseline = 'middle';
  x.fillStyle = ink;
  const shadow = () => { if (!light) { x.shadowColor = 'rgba(0,0,0,.55)'; x.shadowBlur = base * 0.25; x.shadowOffsetY = base * 0.04; } };
  const main = String(tx.text || '');
  const sub = String(tx.sub || '');
  if (style === 'credits') {
    const lines = [main, '', ...sub.split(/\n|·|\|/).map((s) => s.trim())].filter((l, i) => l || i === 1);
    const lh = base * 0.75;
    const total = lines.length * lh + H;
    const y0 = H - (local / Math.max(0.5, len)) * total + H * 0.15;
    shadow();
    lines.forEach((l, i) => {
      x.font = `${i === 0 ? 800 : 400} ${i === 0 ? base * 0.8 : base * 0.45}px ${fam}`;
      x.globalAlpha = 1;
      x.fillText(l, W / 2, y0 + i * lh);
    });
    x.restore();
    return;
  }
  x.globalAlpha = alpha;
  if (style === 'lower') {
    x.textAlign = 'left';
    const pad = base * 0.5;
    x.font = `700 ${base}px ${fam}`;
    const w1 = x.measureText(main).width;
    x.font = `400 ${base * 0.55}px ${fam}`;
    const w2 = x.measureText(sub).width;
    const bw = Math.max(w1, w2) + pad * 2.4;
    const bh = base * (sub ? 2.1 : 1.5);
    const bx = W * 0.05 - (1 - a) * (bw + W * 0.05);
    const by = H * 0.78 - bh / 2;
    x.fillStyle = 'rgba(10,12,20,.72)';
    x.beginPath(); x.roundRect?.(bx, by, bw, bh, base * 0.2); x.fill();
    x.fillStyle = getAccent();
    x.fillRect(bx, by, base * 0.14, bh);
    x.fillStyle = '#fff';
    x.font = `700 ${base}px ${fam}`;
    x.fillText(main, bx + pad * 1.2, by + (sub ? bh * 0.36 : bh / 2));
    if (sub) { x.globalAlpha = alpha * 0.85; x.font = `400 ${base * 0.55}px ${fam}`; x.fillText(sub, bx + pad * 1.2, by + bh * 0.72); }
    x.restore();
    return;
  }
  let y = posY;
  if (style === 'clean') { y += (1 - a) * base * 0.6; shadow(); x.font = `700 ${base}px ${fam}`; }
  if (style === 'bold') {
    x.font = `900 ${base * 1.15}px ${fam}`;
    shadow();
    const txt = main.toUpperCase();
    const w = x.measureText(txt).width;
    const off = (1 - a) * W * 0.25;
    x.fillText(txt, W / 2 - off, y);
    x.shadowBlur = 0;
    x.fillStyle = getAccent();
    x.fillRect(W / 2 - (w / 2) * a, y + base * 0.72, w * a, base * 0.12);
    if (sub) { x.fillStyle = ink; x.font = `600 ${base * 0.42}px ${fam}`; x.fillText(sub.toUpperCase(), W / 2 + off, y + base * 1.25); }
    x.restore();
    return;
  }
  if (style === 'cinema') {
    x.font = `400 ${base * 0.95}px ${FONTS.serif}`;
    x.letterSpacing = `${base * (0.12 + 0.25 * a)}px`;
    shadow();
  }
  if (style === 'neon') {
    const flick = local < 0.6 ? (Math.sin(local * 60) > 0 ? 1 : 0.35) : 1;
    x.globalAlpha = alpha * flick;
    x.font = `800 ${base * 1.05}px ${fam}`;
    x.shadowColor = '#ff2bd6'; x.shadowBlur = base * 0.6;
    x.strokeStyle = '#ff7ae8'; x.lineWidth = base * 0.05;
    x.strokeText(main, W / 2, y);
    x.shadowColor = '#22e4ff';
    x.fillStyle = '#fff';
  }
  if (style === 'typewriter') {
    x.font = `500 ${base * 0.85}px ${FONTS.mono}`;
    const n = Math.floor(M.clamp(local / 1.4, 0, 1) * main.length);
    const shown = main.slice(0, n) + ((Math.floor(local * 2.5) % 2 === 0 && n < main.length + 1) ? '▍' : ' ');
    shadow();
    x.globalAlpha = o;
    x.fillText(shown, W / 2, y);
    if (sub && n >= main.length) { x.globalAlpha = o * M.clamp((local - 1.4) / 0.6, 0, 1); x.font = `400 ${base * 0.4}px ${FONTS.mono}`; x.fillText(sub, W / 2, y + base * 0.95); }
    x.restore();
    return;
  }
  if (style === 'minimal') {
    x.textAlign = 'left';
    x.font = `300 ${base}px ${fam}`;
    x.letterSpacing = `${base * 0.08}px`;
    shadow();
    x.fillText(main, W * 0.06, H * 0.86 - (sub ? base * 0.6 : 0));
    if (sub) { x.globalAlpha = alpha * 0.8; x.font = `400 ${base * 0.6}px ${fam}`; x.fillText(sub, W * 0.06, H * 0.86 + base * 0.25); }
    x.restore();
    return;
  }
  x.fillText(main, W / 2, y);
  if (sub) {
    x.shadowBlur = 0;
    x.letterSpacing = '0px';
    x.globalAlpha = alpha * 0.85;
    x.font = `400 ${base * 0.42}px ${style === 'cinema' ? FONTS.serif : fam}`;
    x.fillText(sub, W / 2, y + base * 0.95);
  }
  x.restore();
}

let accentCache = '';
function getAccent() {
  if (!accentCache) accentCache = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() || '#3b82f6';
  return accentCache;
}

function renderLayer(i, layer, W, H) {
  const cv = layerCanvas(i, W, H);
  const x = cv.getContext('2d');
  const c = layer.clip;
  const video = c.kind === 'video' ? videoEl(c) : null;
  // Um seek pode invalidar o quadro entre syncMedia e o desenho. Preserve
  // somente a camada deste clipe, sem misturar outros clipes ou os elementos.
  if (video && !video.error && cv._frameSource === video &&
      (video.seeking || video.readyState < 2 || !video.videoWidth)) return cv;
  cv._frameSource = null;
  x.globalAlpha = 1;
  x.filter = 'none';
  x.fillStyle = '#000';
  x.fillRect(0, 0, W, H);
  if (c.kind === 'title') titleBg(x, W, H, c, layer.local);
  else if (video) {
    const el = video;
    if (el.readyState >= 2 && el.videoWidth && !el.error) {
      cv._frameSource = el;
      drawSource(x, el, el.videoWidth, el.videoHeight, W, H, c, layer.local, layer.len);
    } else if (!S.export) {
      x.save();
      x.fillStyle = '#fff';
      x.font = Math.max(12, Math.round(H / 26)) + 'px sans-serif';
      x.textAlign = 'center';
      x.fillText(t(el.error ? 'mv_decode_failed' : 'vid_preparing'), W / 2, H / 2, W * 0.92);
      x.restore();
    }
  } else {
    const bmp = bitmaps.get(`${c.path}#ready`);
    if (bmp) drawSource(x, bmp, bmp.width, bmp.height, W, H, c, layer.local, layer.len); else loadBitmap(c.path);
  }
  drawText(x, W, H, c, layer.local, layer.len);
  return cv;
}

function composite(x, W, H, a, b, tr) {
  FX.drawTransition(x, W, H, a, b, tr.type, tr.eased);
}

function grainTile() {
  if (S.grainC) return S.grainC;
  const c = canvas2(128, 128);
  const x = c.getContext('2d');
  const d = x.createImageData(128, 128);
  for (let i = 0; i < d.data.length; i += 4) { const v = Math.random() * 255; d.data[i] = d.data[i + 1] = d.data[i + 2] = v; d.data[i + 3] = 40; }
  x.putImageData(d, 0, 0);
  S.grainC = c;
  return c;
}

function renderFrame(x, W, H, tt) {
  const p = S.p;
  const fr = M.frameAt(p, tt, S.L);
  x.save();
  x.globalAlpha = 1; x.filter = 'none';
  x.fillStyle = '#000';
  x.fillRect(0, 0, W, H);
  if (fr.layers.length === 1) x.drawImage(renderLayer(0, fr.layers[0], W, H), 0, 0);
  else if (fr.layers.length === 2) composite(x, W, H, renderLayer(0, fr.layers[0], W, H), renderLayer(1, fr.layers[1], W, H), fr.trans);
  if (p.vignette > 0) {
    const g = x.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.35, W / 2, H / 2, Math.hypot(W, H) / 2);
    g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(1, `rgba(0,0,0,${p.vignette})`);
    x.fillStyle = g; x.fillRect(0, 0, W, H);
  }
  if (p.grain > 0) {
    x.globalAlpha = p.grain;
    x.globalCompositeOperation = 'overlay';
    const pat = x.createPattern(grainTile(), 'repeat');
    const o = (Math.random() * 128) | 0;
    x.translate(-o, -o);
    x.fillStyle = pat; x.fillRect(0, 0, W + 128, H + 128);
    x.setTransform(1, 0, 0, 1, 0, 0);
    x.globalAlpha = 1; x.globalCompositeOperation = 'source-over';
  }
  if (p.letterbox) {
    const bar = Math.round(H * 0.1);
    x.fillStyle = '#000';
    x.fillRect(0, 0, W, bar); x.fillRect(0, H - bar, W, bar);
  }
  x.restore();
  // Elementos (textos, figurinhas, formas, desenhos, molduras) por cima de tudo.
  const boxes = [];
  // Barra de progresso "filme inteiro": sempre do início ao fim do filme, mesmo após mudanças.
  const totalLen = M.totalLength(p);
  for (const o of p.overlays || []) if (o.kind === 'progress' && o.whole === true && totalLen > 0) { o.start = 0; o.len = totalLen; }
  for (const o of FX.overlaysAt(p.overlays, tt)) {
    try {
      const b = FX.drawOverlay(x, W, H, o, tt - o.start, x.canvas, requestRender);
      if (b) boxes.push({ id: o.id, ...b });
    } catch (err) { console.warn('overlay', err); }
  }
  S.boxes = boxes;
  return fr;
}

// ---------- Sincronização de mídia com o relógio ----------
function syncMedia(tt, playing) {
  const fr = M.frameAt(S.p, tt, S.L);
  const active = new Set();
  let clipAudio = false;
  let speech = null;
  const anOf = (path) => AN.want(path, onAnalysis);
  fr.layers.forEach((ly, i) => {
    const c = ly.clip;
    if (c.kind !== 'video') return;
    active.add(c.id);
    const el = videoEl(c);
    const want = M.sourceTime(c, ly.local);
    const rate = M.clamp(c.speed || 1, 0.25, 4);
    if (el.playbackRate !== rate) el.playbackRate = rate;
    let g = M.clipGainAt(c, ly, fr.trans, fr.layers.length === 2 ? (i === 0 ? 'from' : 'to') : '') * ((S.p.master ?? 100) / 100);
    if (g > 0.01 && (S.p.duck || c.gate)) {
      const an = anOf(c.path);
      if (an) {
        if (c.gate) g *= M.clamp(AN.activityAt(an, want) * 1.2, 0, 1);
        if (S.p.duck) speech = Math.max(speech ?? 0, AN.speechAt(an, want));
      }
    }
    if (g > 0.01) clipAudio = true;
    setGain(el, g);
    if (playing) {
      if (el.paused) { if (Math.abs(el.currentTime - want) > 0.08) el.currentTime = want; el.play().catch(() => {}); } else if (Math.abs(el.currentTime - want) > 0.35) el.currentTime = want;
    } else {
      if (!el.paused) el.pause();
      if (Math.abs(el.currentTime - want) > 0.04 && !el.seeking) el.currentTime = want;
    }
  });
  // pré-carrega o próximo clipe para a troca ser instantânea
  for (const s of S.L) {
    if (s.clip.kind !== 'video' || active.has(s.clip.id)) continue;
    if (s.start > tt && s.start - tt < 2.5) {
      const el = videoEl(s.clip);
      const want = M.sourceTime(s.clip, 0);
      if (!el.paused) el.pause();
      if (Math.abs(el.currentTime - want) > 0.1 && !el.seeking) el.currentTime = want;
      setGain(el, 0);
      active.add(s.clip.id);
    }
  }
  for (const [id, el] of S.vids) if (!active.has(id) && !el.paused) el.pause();
  const voice = S.p.audio.some((a) => a.kind === 'voice' && tt >= a.start && tt < a.start + a.len);
  if (S.p.duck) {
    for (const a of S.p.audio) {
      if (a.kind !== 'voice' || tt < a.start || tt >= a.start + a.len) continue;
      const an = anOf(a.path);
      if (an) speech = Math.max(speech ?? 0, AN.speechAt(an, a.in + tt - a.start));
      else speech = 1;
    }
  }
  for (const a of S.p.audio) {
    const el = audioEl(a);
    const local = tt - a.start;
    const inside = local >= 0 && local < a.len;
    const an2 = a.gate && inside ? anOf(a.path) : null;
    setGain(el, M.audioGainAt(S.p, a, tt, { voice, clipAudio, speech, activity: an2 ? AN.activityAt(an2, a.in + local) : null }) * ((S.p.master ?? 100) / 100));
    if (playing && inside) {
      const want = a.in + local;
      if (el.paused) { el.currentTime = want; el.play().catch(() => {}); } else if (Math.abs(el.currentTime - want) > 0.3) el.currentTime = want;
    } else if (!el.paused) el.pause();
  }
  return fr;
}

function waitingForVideo(tt, now) {
  const fr = M.frameAt(S.p, tt, S.L);
  let waiting = false;
  for (const { clip } of fr.layers) {
    if (clip.kind !== 'video') continue;
    const el = videoEl(clip);
    if (el.error) return 'failed';
    if (el.seeking || el.readyState < 2 || !el.videoWidth) waiting = true;
  }
  if (!waiting) { S.waitSince = null; return 'ready'; }
  S.waitSince ??= now;
  return now - S.waitSince > 15000 ? 'failed' : 'waiting';
}

// ---------- Laço de reprodução ----------
let rafId = 0, renderQueued = false;
function requestRender() {
  if (!S || renderQueued || S.playing) return;
  renderQueued = true;
  requestAnimationFrame(() => { renderQueued = false; if (S && !S.playing) drawNow(); });
}
function drawNow() {
  const cv = S.canvas;
  const x = cv.getContext('2d');
  syncMedia(S.t, false);
  renderFrame(x, cv.width, cv.height, S.t);
  drawSelection(x);
  updateClock();
}
// Contorno do elemento selecionado (só na prévia, nunca na exportação).
function selBox() {
  const o = selOv();
  const b = o && S.boxes?.find((q) => q.id === o.id);
  return b && !b.full ? b : null;
}
const handleR = () => Math.max(6, S.canvas.width / 110);
// Pontos das alças no quadro: 4 cantos (escala) e um botão acima (girar).
function selHandles(b) {
  const r = handleR();
  const has = b.cx != null;
  const cx = has ? b.cx : b.x + b.w / 2, cy = has ? b.cy : b.y + b.h / 2;
  const lx = has ? b.lx : -b.w / 2, ly = has ? b.ly : -b.h / 2;
  const a = ((b.rot || 0) * Math.PI) / 180, co = Math.cos(a), si = Math.sin(a);
  const P2 = (u, v) => ({ x: cx + u * co - v * si, y: cy + u * si + v * co });
  return {
    cx, cy, lx, ly, a,
    corners: [P2(lx, ly), P2(lx + b.w, ly), P2(lx + b.w, ly + b.h), P2(lx, ly + b.h)],
    rotate: P2(lx + b.w / 2, ly - r * 4),
    top: P2(lx + b.w / 2, ly),
  };
}
function hitHandle(pt) {
  const b = selBox();
  if (!b) return null;
  const H = selHandles(b), r = handleR() * 1.9;
  if (Math.hypot(pt.x - H.rotate.x, pt.y - H.rotate.y) <= r) return { kind: 'rotate', H };
  const i = H.corners.findIndex((q) => Math.hypot(pt.x - q.x, pt.y - q.y) <= r);
  return i >= 0 ? { kind: 'scale', i, H } : null;
}
// Contorno e alças do elemento selecionado (só na prévia, nunca na exportação).
function drawSelection(x) {
  if (S.multi?.length > 1 || S.marquee) {
    x.save();
    x.lineWidth = Math.max(1.5, x.canvas.width / 480);
    x.strokeStyle = getAccent(); x.setLineDash([6, 4]);
    for (const m of selList()) {
      if (m.type !== 'ov') continue;
      const b = S.boxes?.find((q) => q.id === m.id);
      if (b && !b.full) x.strokeRect(b.x, b.y, b.w, b.h);
    }
    const q = S.marquee;
    if (q) { x.fillStyle = 'rgba(255,255,255,.12)'; x.strokeStyle = '#fff'; x.fillRect(Math.min(q.x0, q.x1), Math.min(q.y0, q.y1), Math.abs(q.x1 - q.x0), Math.abs(q.y1 - q.y0)); x.strokeRect(Math.min(q.x0, q.x1), Math.min(q.y0, q.y1), Math.abs(q.x1 - q.x0), Math.abs(q.y1 - q.y0)); }
    x.restore();
    if (S.multi?.length > 1) return;
  }
  const b = selBox();
  if (!b) return;
  const H = selHandles(b), r = handleR();
  x.save();
  x.lineWidth = Math.max(1.5, x.canvas.width / 480);
  x.shadowColor = 'rgba(0,0,0,.8)'; x.shadowBlur = 4;
  x.strokeStyle = '#fff';
  x.setLineDash([6, 4]);
  x.beginPath(); H.corners.forEach((q, i) => (i ? x.lineTo(q.x, q.y) : x.moveTo(q.x, q.y))); x.closePath(); x.stroke();
  x.setLineDash([]);
  x.beginPath(); x.moveTo(H.top.x, H.top.y); x.lineTo(H.rotate.x, H.rotate.y); x.stroke();
  x.fillStyle = '#fff';
  const acc = getAccent();
  for (const q of H.corners) { x.beginPath(); x.rect(q.x - r, q.y - r, r * 2, r * 2); x.fill(); x.strokeStyle = acc; x.stroke(); }
  x.beginPath(); x.arc(H.rotate.x, H.rotate.y, r * 1.1, 0, Math.PI * 2); x.fill(); x.strokeStyle = acc; x.stroke();
  x.restore();
}

function play() {
  if (!S || !S.p.clips.length) return;
  const total = M.totalLength(S.p);
  if (S.t >= total - 0.05) S.t = 0;
  audioCtx()?.resume?.();
  S.playing = true;
  S.waitSince = null;
  S.clock = { t0: S.t, at: null };
  S.ui.playBtn?.replaceChildren(iconEl('pause', 22));
  cancelAnimationFrame(rafId);
  const loop = (now) => {
    if (!S || !S.playing) return;
    // Montar o painel pode atrasar o primeiro frame. O relógio começa
    // quando a reprodução realmente entra no laço, sem pular para um seek.
    S.clock.at ??= now;
    let tt = S.clock.t0 + (now - S.clock.at) / 1000;
    const state = waitingForVideo(S.t, now);
    if (state === 'failed') {
      if (S.export) S.export.abort();
      else pause();
      toast(t('mv_decode_failed'), 'warn', 7000);
      return;
    }
    if (state === 'waiting') { S.clock = { t0: S.t, at: now }; tt = S.t; }
    S.t = tt;
    const end = S.export ? S.export.end : total;
    if (S.t >= end) { S.t = end; pause(); S.export?.finish(); return; }
    syncMedia(S.t, true);
    renderFrame(S.canvas.getContext('2d'), S.canvas.width, S.canvas.height, S.t);
    S.export?.progress(S.t / end);
    updateClock();
    rafId = requestAnimationFrame(loop);
  };
  rafId = requestAnimationFrame(loop);
}
function pause() {
  if (!S) return;
  S.playing = false;
  cancelAnimationFrame(rafId);
  for (const el of S.vids.values()) el.pause();
  for (const el of S.auds.values()) el.pause();
  S.ui.playBtn?.replaceChildren(iconEl('play', 22));
  requestRender();
}
const togglePlay = () => (S.playing ? pause() : play());
function seek(tt) {
  S.t = M.clamp(tt, 0, M.totalLength(S.p));
  if (S.playing) S.clock = { t0: S.t, at: performance.now() };
  else requestRender();
  updateClock();
}

function updateClock() {
  const total = M.totalLength(S.p);
  if (S.ui.clock) S.ui.clock.textContent = `${fmtT(S.t)} / ${fmtT(total)}`;
  if (S.ui.playhead) S.ui.playhead.style.transform = `translateX(${S.t * S.pps}px)`;
  if (S.playing && S.ui.tlScroll && !S.export) {
    const sc = S.ui.tlScroll, x = S.t * S.pps + 16;
    if (x > sc.scrollLeft + sc.clientWidth - 60) sc.scrollLeft = x - 80;
  }
}

// ---------- Projeto: alterações, desfazer, salvar ----------
function snapshot() { return JSON.stringify(S.p); }
function commit(fn, { quiet = false } = {}) {
  S.undo.push(snapshot());
  if (S.undo.length > 80) S.undo.shift();
  S.redo = [];
  fn?.(S.p);
  changed(quiet);
}
function changed(quiet) {
  S.L = M.layout(S.p);
  if (S.sel?.type === 'clip' && !S.p.clips.some((c) => c.id === S.sel.id)) S.sel = null;
  if (S.sel?.type === 'audio' && !S.p.audio.some((a) => a.id === S.sel.id)) S.sel = null;
  if (S.sel?.type === 'ov' && !(S.p.overlays || []).some((o) => o.id === S.sel.id)) S.sel = null;
  if (S.multi?.length) {
    const has = { clip: (id) => S.p.clips.some((c) => c.id === id), audio: (id) => S.p.audio.some((a) => a.id === id), ov: (id) => (S.p.overlays || []).some((o) => o.id === id) };
    S.multi = S.multi.filter((m) => has[m.type]?.(m.id));
    if (S.multi.length < 2) S.multi = [];
  }
  S.t = M.clamp(S.t, 0, M.totalLength(S.p));
  renderTimeline();
  if (!quiet) renderInspector();
  renderStageEmpty();
  requestRender();
  clearTimeout(S.saveTm);
  S.saveTm = setTimeout(() => { try { localStorage.setItem(STORE, snapshot()); } catch { /* cheio */ } }, 600);
}
function undo() {
  if (!S.undo.length) return;
  S.redo.push(snapshot());
  S.p = JSON.parse(S.undo.pop());
  changed();
  resizeStage();
}
function redo() {
  if (!S.redo.length) return;
  S.undo.push(snapshot());
  S.p = JSON.parse(S.redo.pop());
  changed();
  resizeStage();
}

const selClip = () => (S.sel?.type === 'clip' ? S.p.clips.find((c) => c.id === S.sel.id) : null);
const selAudio = () => (S.sel?.type === 'audio' ? S.p.audio.find((a) => a.id === S.sel.id) : null);
const selOv = () => (S.sel?.type === 'ov' ? (S.p.overlays || []).find((o) => o.id === S.sel.id) : null);
// ---------- seleção múltipla (Ctrl/Shift + clique, caixa de seleção, Ctrl+A) ----------
const sameSel = (m, type, id) => m && m.type === type && m.id === id;
function selList() {
  const l = [...(S.multi || [])];
  if (S.sel && !l.some((m) => sameSel(m, S.sel.type, S.sel.id))) l.push(S.sel);
  return l;
}
const isSel = (type, id) => sameSel(S.sel, type, id) || (S.multi || []).some((m) => sameSel(m, type, id));
function setSelection(list) {
  const uniq = list.filter((m, i) => list.findIndex((q) => sameSel(q, m.type, m.id)) === i);
  S.multi = uniq.length > 1 ? uniq : [];
  S.sel = uniq.at(-1) || null;
  renderTimeline(); renderInspector(); requestRender();
}
function toggleSel(type, id) {
  const l = selList();
  const i = l.findIndex((m) => sameSel(m, type, id));
  if (i >= 0) l.splice(i, 1); else l.push({ type, id });
  setSelection(l);
}
function selectAll() {
  setSelection([...S.p.clips.map((c) => ({ type: 'clip', id: c.id })), ...S.p.audio.map((a) => ({ type: 'audio', id: a.id })), ...(S.p.overlays || []).map((o) => ({ type: 'ov', id: o.id }))]);
}
function select(type, id) {
  S.multi = [];
  S.sel = type ? { type, id } : null;
  renderTimeline();
  renderInspector();
  if (S.narrow && type && S.side !== 'tl') setSide('insp');
}

async function makeClipFrom(it, opts = {}) {
  const kind = kindOf(it);
  if (kind === 'video') {
    const m = await probe(it.path);
    const c = M.makeClip({ kind, path: it.path, name: it.name || baseName(it.path), duration: m.duration || it.duration || 5 }, { trans: S?.p ? M.THEMES[S.p.theme]?.trans : undefined, ...opts });
    c.sw = m.w; c.sh = m.h;
    return c;
  }
  if (kind === 'photo') return M.makeClip({ kind, path: it.path, name: it.name || baseName(it.path) }, { trans: M.THEMES[S.p?.theme]?.trans, tdur: M.THEMES[S.p?.theme]?.tdur, ...opts });
  return null;
}

async function addItems(items, at = null) {
  const session = S;
  const list = items.filter((it) => ['video', 'photo'].includes(kindOf(it)));
  const auds = items.filter((it) => kindOf(it) === 'audio');
  if (!list.length && !auds.length) { toast(t('mv_nothing_to_add'), 'info'); return; }
  const clips = [];
  for (const it of list) {
    const c = await makeClipFrom(it);
    if (S !== session) return;
    if (c) clips.push(c);
  }
  const tracks = [];
  for (const a of auds) {
    tracks.push(await makeAudioFrom(a, 'music'));
    if (S !== session) return;
  }
  commit((p) => {
    let idx = at ?? (selClip() ? p.clips.indexOf(selClip()) + 1 : p.clips.length);
    for (const c of clips) p.clips.splice(idx++, 0, c);
    for (const a of tracks) { p.audio.push(a); M.fitAudio(p, a); }
  });
  if (clips.length) toast(t('mv_added_n', clips.length), 'ok', 1600);
  resizeStage();
}

async function makeAudioFrom(it, kind = 'music', start = 0) {
  const m = await probe(it.path, 'audio');
  const a = M.makeAudio({ path: it.path, name: it.name || baseName(it.path), duration: m.duration }, { kind, start, len: m.duration || 30 });
  return a;
}

function deleteSel() {
  const list = selList();
  if (list.length > 1) {
    const ids = (type) => new Set(list.filter((m) => m.type === type).map((m) => m.id));
    const cl = ids('clip'), au = ids('audio'), ov = ids('ov');
    commit((p) => {
      p.clips = p.clips.filter((x) => !cl.has(x.id));
      p.audio = p.audio.filter((x) => !au.has(x.id));
      p.overlays = (p.overlays || []).filter((x) => !ov.has(x.id));
    });
    S.multi = []; S.sel = null;
    renderTimeline(); renderInspector();
    toast(t('mv_deleted_n', list.length), 'ok', 4000, [{ label: t('undo'), onClick: undo }]);
    return;
  }
  const c = selClip(), a = selAudio(), o = selOv();
  if (o) commit((p) => { p.overlays = p.overlays.filter((x) => x.id !== o.id); });
  else if (c) commit((p) => { p.clips = p.clips.filter((x) => x.id !== c.id); });
  else if (a) commit((p) => { p.audio = p.audio.filter((x) => x.id !== a.id); });
}
function splitAudioAt(a, tt) {
  if (!a || tt <= a.start + 0.05 || tt >= a.start + a.len - 0.05) return false;
  commit((p) => {
    const live2 = p.audio.find((x) => x.id === a.id);
    const b = M.makeAudio({ path: live2.path, name: live2.name, duration: live2.srcDur }, { kind: live2.kind, start: tt, len: live2.start + live2.len - tt });
    Object.assign(b, { ...live2, id: b.id, start: tt, in: live2.in + (tt - live2.start), len: live2.start + live2.len - tt, fadeIn: 0 });
    live2.len = tt - live2.start; live2.fadeOut = 0;
    p.audio.splice(p.audio.indexOf(live2) + 1, 0, b);
  });
  return true;
}
function splitHere() {
  const a = selAudio();
  if (a) { if (!splitAudioAt(a, S.t)) toast(t('mv_split_edge'), 'info', 1800); return; }
  let idx = -1;
  commit((p) => { idx = M.splitAt(p, S.t); });
  if (idx < 0) { S.undo.pop(); toast(t('mv_split_edge'), 'info', 1800); return; }
  select('clip', S.p.clips[idx].id);
}

// ---------- Som: análise, forma de onda, silêncios, sincronia e ritmo ----------
function onAnalysis() { if (!S) return; requestRender(); renderTimelineSoon(); }
const autoWave = () => !!P()?.audio?.pcm; // no computador a análise é rápida; no celular, só sob pedido
function waveEl(path, from, len, wpx, hpx, force = false) {
  const an = AN.analyzed(path) || (force || autoWave() ? AN.want(path, onAnalysis) : null);
  if (!an || !an.wave) return null;
  const w = Math.max(4, Math.min(4000, Math.round(wpx))), hh = Math.max(8, hpx);
  const cv = canvas2(w, hh);
  cv.className = 'mv-wave';
  const x = cv.getContext('2d');
  const cols = an.wave.length, k = cols / an.dur;
  x.fillStyle = 'rgba(255,255,255,.55)';
  for (let px = 0; px < w; px++) {
    const sec = from + (px / w) * len;
    const v = an.wave[Math.min(cols - 1, Math.max(0, Math.floor(sec * k)))] || 0;
    const bh = Math.max(1, v * (hh - 2));
    x.fillRect(px, (hh - bh) / 2, 1, bh);
  }
  return cv;
}
async function busyAnalyze(path) {
  const tm = setTimeout(() => toast(t('mv_analyzing'), 'info', 4000), 400);
  try { return await AN.analyze(path); } catch { toast(t('mv_analyze_fail'), 'warn', 5000); return null; } finally { clearTimeout(tm); }
}
// Corta as pausas do clipe: vira vários clipes só com as partes com som (cortes secos).
async function removeSilences(c) {
  if (!c || c.kind !== 'video') return;
  const an = await busyAnalyze(c.path);
  if (!an || !S) return;
  const rs = AN.soundRanges(an, c.in || 0, c.out || an.dur);
  const kept = rs.reduce((s2, [a, b]) => s2 + b - a, 0);
  const before = (c.out || an.dur) - (c.in || 0);
  if (!rs.length || before - kept < 0.4) { toast(t('mv_no_silence'), 'info', 3500); return; }
  commit((p) => {
    const i = p.clips.findIndex((x) => x.id === c.id);
    if (i < 0) return;
    const orig = p.clips[i];
    const parts = rs.map(([a, b], k) => ({ ...JSON.parse(JSON.stringify(orig)), id: M.newId('c'), in: a, out: b, trans: k < rs.length - 1 ? { type: 'none', dur: orig.trans?.dur ?? 0.8 } : { ...orig.trans } }));
    p.clips.splice(i, 1, ...parts);
  });
  toast(t('mv_silence_removed', rs.length, fmtT(before - kept)), 'ok', 6000, [{ label: t('undo'), onClick: undo }]);
}
// Sincroniza um áudio gravado à parte (microfone, gravador) com o som do vídeo da câmera.
async function autoSync(a) {
  if (!a) return;
  const s0 = S.L.find((x) => x.clip.kind === 'video' && a.start < x.end && a.start + a.len > x.start) || S.L.find((x) => x.clip.kind === 'video');
  if (!s0) { toast(t('mv_sync_need_video'), 'info', 4000); return; }
  const [anV, anA] = await Promise.all([busyAnalyze(s0.clip.path), busyAnalyze(a.path)]);
  if (!anV || !anA || !S) return;
  const r = AN.syncOffset(anV, anA, Math.max(anV.dur, anA.dur));
  if (r.confidence < 0.08 || r.distinct < 1.15) { toast(t('mv_sync_fail'), 'warn', 6000); return; }
  const c = s0.clip, sp = c.speed || 1;
  // instante u do áudio = instante u + lag na fonte do vídeo
  commit((p) => {
    const live2 = p.audio.find((x) => x.id === a.id);
    let start = s0.start + ((live2.in || 0) + r.lag - (c.in || 0)) / sp;
    if (start < 0) { live2.in = (live2.in || 0) - start; live2.len = Math.max(0.5, live2.len + start); start = 0; }
    live2.start = Math.round(start * 1000) / 1000;
  });
  toast(t('mv_synced', `${r.lag >= 0 ? '+' : ''}${r.lag.toFixed(2)} s`), 'ok', 9000, [
    { label: t('mv_sync_mute_cam'), onClick: () => commit((p) => { const cc = p.clips.find((x) => x.id === c.id); if (cc) cc.muted = true; }) },
    { label: t('undo'), onClick: undo },
  ]);
}
// Cortes no ritmo: cada troca de clipe cai numa batida da música.
async function cutToBeat(a) {
  if (!a) return;
  const an = await busyAnalyze(a.path);
  if (!an || !S) return;
  const { bpm, beats } = AN.beats(an);
  if (!beats.length) { toast(t('mv_beat_fail'), 'warn', 5000); return; }
  const bt = beats.map((b) => a.start + (b - (a.in || 0))).filter((b) => b > a.start + 0.2 && b < a.start + a.len);
  if (!bt.length) { toast(t('mv_beat_fail'), 'warn', 5000); return; }
  commit((p) => {
    p.clips.forEach((c) => { if (c.trans && c.trans.type !== 'none') c.trans = { ...c.trans, dur: Math.min(c.trans.dur, 0.4) }; });
    let L = M.layout(p);
    for (let i = 0; i < p.clips.length - 1; i++) {
      const s2 = L[i], c = p.clips[i];
      const minLen = c.kind === 'video' ? 0.8 : 1;
      const target = bt.find((b) => b >= s2.start + minLen && b >= s2.end - 0.6 * (60 / bpm) * 2) ?? bt.find((b) => b >= s2.start + minLen);
      if (target == null) break;
      const td = M.transDur(p, i);
      const len = target - s2.start + td / 2;
      if (c.kind === 'video') {
        const maxOut = c.srcDur || c.out;
        c.out = Math.min(maxOut, (c.in || 0) + len * (c.speed || 1));
      } else c.dur = Math.max(0.5, len);
      L = M.layout(p);
    }
  });
  toast(t('mv_beat_done', bpm), 'ok', 6000, [{ label: t('undo'), onClick: undo }]);
}
async function beatMarkers(a) {
  const an = await busyAnalyze(a.path);
  if (!an || !S) return;
  const { beats } = AN.beats(an);
  const bt = beats.map((b) => a.start + (b - (a.in || 0))).filter((b) => b >= a.start && b < a.start + a.len);
  if (!bt.length) { toast(t('mv_beat_fail'), 'warn', 5000); return; }
  commit((p) => { p.markers = [...(p.markers || []).filter((m) => m.name !== '♪'), ...bt.filter((_, i) => i % 2 === 0).map((tt) => ({ t: Math.round(tt * 100) / 100, name: '♪', color: '#bf5af2' }))]; });
}
async function detachAudio(c) {
  const s0 = S.L.find((x) => x.clip.id === c.id);
  if (!s0) return;
  const a = await makeAudioFrom({ path: c.path, name: c.name }, 'voice', s0.start);
  a.in = c.in; a.len = s0.len;
  commit(() => { const cc = S.p.clips.find((x) => x.id === c.id); if (cc) cc.muted = true; S.p.audio.push(a); });
  select('audio', a.id);
}

// ---------- Interface ----------
export async function openMovieEditor(opts = {}) {
  if (S) closeMovie();
  const items = (opts.items || []).filter(Boolean);
  const pool = () => {
    const seen = new Set();
    const out = [];
    for (const it of [...items, ...(opts.hooks?.currentList?.() || [])]) {
      const k = kindOf(it);
      if (!k || seen.has(it.path)) continue;
      seen.add(it.path);
      out.push({ ...it, kind: k });
    }
    return out;
  };
  S = {
    p: M.newProject({ name: opts.name || '' }),
    hooks: opts.hooks || {},
    pool,
    t: 0, playing: false, sel: null, pps: 60,
    undo: [], redo: [], vids: new Map(), auds: new Map(), layers: [],
    ui: {}, side: opts.side || 'lib', libTab: 'media', narrow: window.innerWidth < 900,
    lay: loadLayout(), tool: 'select',
  };
  let resumed = false;
  if (!items.length) {
    try {
      const saved = M.sanitizeProject(JSON.parse(localStorage.getItem(STORE) || 'null'));
      if (saved && saved.clips.length) { S.p = saved; resumed = true; }
    } catch { /* sem projeto salvo */ }
  }
  S.L = M.layout(S.p);
  buildUI();
  if (items.length) {
    const media = items.filter((it) => ['video', 'photo'].includes(kindOf(it)));
    if (opts.magic && media.length) magicDialog(media);
    else {
      const session = S;
      await addItems(items);
      if (S !== session) return null;
    }
    S.undo = [];
  }
  if (resumed) toast(t('mv_resumed'), 'info', 5000, [{ label: t('mv_new_project'), onClick: () => newProjectAsk(true) }]);
  return S;
}

export function closeMovie() {
  if (!S) return;
  pause();
  try { localStorage.setItem(STORE, snapshot()); } catch { /* ok */ }
  for (const el of [...S.vids.values(), ...S.auds.values()]) { el.pause(); el.removeAttribute('src'); try { el.load(); } catch { /* ok */ } }
  try { S.ac?.close(); } catch { /* ok */ }
  window.removeEventListener('keydown', S.onKey, true);
  window.removeEventListener('resize', S.onResize);
  S.ro?.disconnect();
  S.thumbObserver?.disconnect();
  clearTimeout(S.qTm);
  for (const job of thumbQueue.splice(0)) job.resolve('');
  thumbs.clear();
  metaCache.clear();
  for (const bitmap of bitmaps.values()) bitmap?.close?.();
  bitmaps.clear();
  S.root.remove();
  S = null;
}
export const isMovieOpen = () => !!S;

async function newProjectAsk(force = false) {
  if (!force && S.p.clips.length && !(await confirmDialog(t('mv_new_project'), t('mv_new_confirm'), t('mv_new_project')))) return;
  commit((p) => { Object.assign(p, M.newProject()); });
  resizeStage();
}

function buildUI() {
  const root = h('div', { class: `mv side-${S.side}`, tabindex: -1 });
  S.root = root;
  S.canvas = h('canvas', { class: 'mv-canvas', width: 960, height: 540 });
  S.ui.playBtn = h('button', { class: 'mv-play no-longpress', type: 'button', title: `${t('mv_play')} (Espaço)`, onclick: togglePlay }, iconEl('play', 22));
  S.ui.clock = h('span', { class: 'mv-clock' }, '00:00.0 / 00:00.0');
  S.ui.name = h('input', { class: 'text mv-name', value: S.p.name, placeholder: t('mv_untitled'), oninput: (e) => { S.p.name = e.target.value; changed(true); } });
  S.ui.aspect = segmented(Object.keys(M.ASPECTS).map((k) => ({ value: k, label: k, title: t(`mv_aspect_${k.replace(':', '_')}`) })), S.p.aspect, (v) => { commit((p) => { p.aspect = v; }); resizeStage(); offerReframe(); }, 'mv-aspect');
  const top = h('header', { class: 'mv-top' },
    iconBtn('x', `${t('close')} (Esc)`, () => closeMovie(), 'mv-close'),
    h('div', { class: 'mv-brand' }, iconEl('film', 18), h('span', {}, t('mv_title'))),
    S.ui.name,
    h('div', { class: 'mv-top-mid' }, S.ui.aspect),
    h('div', { class: 'mv-top-right' },
      h('button', { class: 'btn ghost mv-layout-btn', type: 'button', title: t('mv_layout'), onclick: (e) => layoutMenu(e) }, iconEl('layout', 15), h('span', {}, t('mv_layout')), iconEl('chevronDown', 12)),
      iconBtn('undo', `${t('undo')} (Ctrl+Z)`, undo),
      iconBtn('redo', `${t('redo')} (Ctrl+Shift+Z)`, redo),
      btn(t('mv_magic'), 'sparkles', () => magicDialog(), 'ghost mv-magic-btn'),
      btn(t('mv_export'), 'download', () => exportDialog(), 'primary mv-export-btn')));
  S.ui.empty = h('div', { class: 'mv-empty' });
  S.ui.stageBox = h('div', { class: 'mv-stage-box' }, S.canvas, S.ui.empty);
  const stage = h('section', { class: 'mv-stage' },
    S.ui.stageBox,
    h('div', { class: 'mv-transport' },
      h('div', { class: 'mv-tr-left' }, S.ui.clock),
      h('div', { class: 'mv-tr-mid' },
        iconBtn('skipBack', t('mv_to_start'), () => seek(0)),
        iconBtn('chevronLeft', t('mv_prev_clip'), () => jumpClip(-1)),
        S.ui.playBtn,
        iconBtn('chevronRight', t('mv_next_clip'), () => jumpClip(1)),
        iconBtn('skipForward', t('mv_to_end'), () => seek(M.totalLength(S.p)))),
      h('div', { class: 'mv-tr-right' },
        S.ui.drawBtn = labelIcons(iconBtn('pen', t('mv_draw'), () => setDrawMode(!S.drawMode), 'mv-tool')),
        S.ui.keyBtn = labelIcons(iconBtn('keyboard', t('mv_keycap'), () => setKeyCap(!S.keyCap), 'mv-tool')),
        iconBtn('flag', `${t('mv_marker_add')} (M)`, () => addMarker()),
        labelIcons(iconBtn('camera', t('mv_snapshot'), snapshotFrame)),
        iconBtn('maximize', t('mv_fullscreen'), () => { if (document.fullscreenElement) document.exitFullscreen?.(); else S.ui.stageBox.requestFullscreen?.(); }))));
  S.ui.lib = h('aside', { class: 'mv-lib' });
  S.ui.insp = h('aside', { class: 'mv-insp' });
  S.ui.sideTabs = segmented([{ value: 'lib', label: t('mv_side_media'), icon: 'image' }, { value: 'insp', label: t('mv_side_adjust'), icon: 'sliders' }, { value: 'tl', label: t('mv_side_timeline'), icon: 'film' }], S.side, (v) => setSide(v), 'mv-side-tabs');
  const main = h('div', { class: 'mv-main' }, S.ui.lib, stage, S.ui.sideTabs, S.ui.insp, splitter('l'), splitter('r'));
  S.ui.tl = h('section', { class: 'mv-tl' });
  S.ui.tlSplit = splitter('tl');
  root.append(top, main, S.ui.tl);
  document.body.append(root);
  onBack(root, () => { if (S?.export) return; closeMovie(); });

  S.onKey = (e) => {
    if (!S || S.export) return;
    if (document.querySelector('#modal-root .modal, #ctxmenu .ctx')) return;
    if (e.target.closest?.('input, textarea, select, [contenteditable]')) { if (e.key === 'Escape') e.target.blur(); return; }
    const k = e.key.toLowerCase();
    const ctrl = e.ctrlKey || e.metaKey;
    if (S.keyCap && captureKey(e)) return;
    let handled = true;
    if (k === ' ') togglePlay();
    else if (k === 'm' && !ctrl) addMarker();
    else if (!ctrl && !e.altKey && TOOL_KEYS[k]) setTool(TOOL_KEYS[k]);
    else if (ctrl && k === 'z' && !e.shiftKey) undo();
    else if (ctrl && (k === 'y' || (k === 'z' && e.shiftKey))) redo();
    else if (ctrl && k === 'e') exportDialog();
    else if (ctrl && k === 'a') selectAll();
    else if (ctrl && k === 'd') { const c = selClip(); if (c) { let i = -1; commit((p) => { i = M.duplicateClip(p, p.clips.indexOf(c)); }); if (i >= 0) select('clip', S.p.clips[i].id); } }
    else if (k === 's' || k === 'b') splitHere();
    else if (k === 'delete' || k === 'backspace') deleteSel();
    else if (k === 'arrowleft') seek(S.t - (e.shiftKey ? 1 : 1 / 30));
    else if (k === 'arrowright') seek(S.t + (e.shiftKey ? 1 : 1 / 30));
    else if (k === 'arrowup') jumpClip(-1);
    else if (k === 'arrowdown') jumpClip(1);
    else if (k === 'home') seek(0);
    else if (k === 'end') seek(M.totalLength(S.p));
    else if (k === '+' || k === '=') zoomTl(1.25);
    else if (k === '-') zoomTl(0.8);
    else if (k === 'escape') { if (S.tool !== 'select') setTool('select'); else if (S.drawMode) setDrawMode(false); else if (S.sel) select(null); else closeMovie(); }
    else handled = false;
    if (handled) { e.preventDefault(); e.stopPropagation(); }
  };
  window.addEventListener('keydown', S.onKey, true);
  S.onResize = () => { const n = window.innerWidth < 900; if (n !== S.narrow) { S.narrow = n; setSide(S.side); } applyLayout(); };
  window.addEventListener('resize', S.onResize);
  S.ro = new ResizeObserver(() => resizeStage());
  S.ro.observe(stage);
  stageInteraction();

  // Arrastar arquivos para dentro do editor
  root.addEventListener('dragover', (e) => { if (e.dataTransfer?.types?.includes('Files') || e.dataTransfer?.types?.includes('text/gcp-path')) { e.preventDefault(); root.classList.add('drop'); } });
  root.addEventListener('dragleave', (e) => { if (e.target === root) root.classList.remove('drop'); });
  root.addEventListener('drop', (e) => {
    root.classList.remove('drop');
    const gp = e.dataTransfer.getData('text/gcp-path');
    if (gp || e.target.closest('.mv-tl')) return; // a linha do tempo trata
    const files = [...(e.dataTransfer.files || [])].map((f) => ({ path: P().filePath?.(f) || f.path, name: f.name })).filter((f) => f.path);
    if (files.length) { e.preventDefault(); addItems(files); }
  });

  renderLib();
  renderInspector();
  renderTimeline();
  renderStageEmpty();
  applyLayout();
  root.focus();
}

// ---------- Painéis: tamanho, lado e posição salvos ----------
const LAYOUT_KEY = 'gcp-movie-layout';
const LAYOUT_DEF = { lib: 300, insp: 310, tl: 0, swap: false, tlTop: false, hideLib: false, hideInsp: false };
function loadLayout() {
  try { return { ...LAYOUT_DEF, ...JSON.parse(localStorage.getItem(LAYOUT_KEY) || '{}') }; } catch { return { ...LAYOUT_DEF }; }
}
function saveLayout() { try { localStorage.setItem(LAYOUT_KEY, JSON.stringify(S.lay)); } catch { /* ok */ } }
function applyLayout() {
  if (!S) return;
  const L = S.lay, r = S.root;
  const maxW = Math.max(260, window.innerWidth * 0.45);
  L.lib = M.clamp(L.lib, 200, maxW); L.insp = M.clamp(L.insp, 220, maxW);
  const libW = L.hideLib ? 0 : L.lib, inspW = L.hideInsp ? 0 : L.insp;
  r.style.setProperty('--mv-lw', `${L.swap ? inspW : libW}px`);
  r.style.setProperty('--mv-rw', `${L.swap ? libW : inspW}px`);
  if (L.tl) r.style.setProperty('--mv-th', `${Math.round(M.clamp(L.tl, 110, window.innerHeight * 0.78))}px`); else r.style.removeProperty('--mv-th');
  for (const [cls, on] of [['swap', L.swap], ['tl-top', L.tlTop], ['tl-sized', !!L.tl], ['hide-lib', L.hideLib], ['hide-insp', L.hideInsp]]) r.classList.toggle(cls, !!on);
  requestAnimationFrame(() => resizeStage());
}
// Arrastar as divisórias muda o tamanho; arrastar até quase sumir recolhe; duplo clique recolhe/abre.
function splitter(kind) {
  const el = h('div', { class: `mv-split mv-split-${kind}`, title: t(kind === 'tl' ? 'mv_split_tl' : 'mv_split_side'), role: 'separator' });
  const keyOf = () => (kind === 'tl' ? 'tl' : (kind === 'l') !== !!S.lay.swap ? 'lib' : 'insp');
  el.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    try { el.setPointerCapture(e.pointerId); } catch { /* ok */ }
    const L = S.lay, key = keyOf();
    const hide = key === 'lib' ? 'hideLib' : key === 'insp' ? 'hideInsp' : null;
    const x0 = e.clientX, y0 = e.clientY;
    const v0 = key === 'tl' ? S.ui.tl.getBoundingClientRect().height : (L[hide] ? 0 : L[key]);
    let raw = v0;
    el.classList.add('on'); S.root.classList.add('resizing');
    const mv = (ev) => {
      if (key === 'tl') { L.tl = M.clamp(v0 + (L.tlTop ? 1 : -1) * (ev.clientY - y0), 110, window.innerHeight * 0.78); }
      else {
        raw = v0 + (kind === 'l' ? 1 : -1) * (ev.clientX - x0);
        L[hide] = raw < 120;
        if (!L[hide]) L[key] = raw;
      }
      applyLayout();
    };
    const up = () => {
      el.removeEventListener('pointermove', mv); el.removeEventListener('pointerup', up); el.removeEventListener('pointercancel', up);
      el.classList.remove('on'); S.root.classList.remove('resizing');
      if (hide && L[hide]) L[key] = Math.max(L[key], 260);
      saveLayout(); applyLayout(); renderTimeline();
    };
    el.addEventListener('pointermove', mv); el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up);
  });
  el.addEventListener('dblclick', () => {
    const key = keyOf();
    if (key === 'tl') S.lay.tl = 0;
    else { const hide = key === 'lib' ? 'hideLib' : 'hideInsp'; S.lay[hide] = !S.lay[hide]; }
    saveLayout(); applyLayout();
  });
  return el;
}
// Alça no topo de cada painel: arrastar para o outro lado troca os painéis de lugar.
function panelGrip(which) {
  const L = S.lay;
  const hideKey = which === 'lib' ? 'hideLib' : 'hideInsp';
  const el = h('div', { class: 'mv-grip', title: t('mv_grip_hint') },
    iconEl('grip', 14),
    h('span', { class: 'grow ellipsis' }, t(which === 'lib' ? 'mv_panel_lib' : 'mv_panel_insp')),
    iconBtn('columns', t('mv_lay_swap'), () => { L.swap = !L.swap; saveLayout(); applyLayout(); renderTimeline(); }, 'xs'),
    iconBtn('more', t('mv_layout'), (e) => layoutMenu(e), 'xs'),
    iconBtn('x', t('mv_grip_hide'), () => { L[hideKey] = true; saveLayout(); applyLayout(); toast(t('mv_grip_hidden'), 'info', 4000, [{ label: t('undo'), onClick: () => { L[hideKey] = false; saveLayout(); applyLayout(); } }]); }, 'xs'));
  el.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || e.target.closest('button') || S.narrow) return;
    e.preventDefault();
    const x0 = e.clientX, y0 = e.clientY;
    const panel = el.closest('aside');
    const onLeft = (which === 'lib') !== !!L.swap;
    let ghost = null, hint = null, target = onLeft ? 'left' : 'right';
    const mv = (ev) => {
      if (!ghost) {
        if (Math.hypot(ev.clientX - x0, ev.clientY - y0) < 6) return;
        const r = panel.getBoundingClientRect();
        ghost = h('div', { class: 'mv-grip-ghost', style: { width: `${Math.min(260, r.width)}px` } }, iconEl('grip', 14), t(which === 'lib' ? 'mv_panel_lib' : 'mv_panel_insp'));
        hint = h('div', { class: 'mv-drop-hint' });
        S.root.append(hint, ghost);
        S.root.classList.add('panel-dragging');
      }
      ghost.style.left = `${ev.clientX + 12}px`; ghost.style.top = `${ev.clientY + 8}px`;
      target = ev.clientX < window.innerWidth / 2 ? 'left' : 'right';
      // Destino: o lugar do outro painel (ou o próprio, se voltar para o mesmo lado).
      const other = (which === 'lib' ? S.ui.insp : S.ui.lib);
      const ref = ((target === 'left') !== onLeft && other.offsetParent ? other : panel).getBoundingClientRect();
      Object.assign(hint.style, { top: `${ref.top}px`, height: `${ref.height}px`, width: `${ref.width}px`, left: `${ref.left}px` });
    };
    const up = () => {
      window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', up);
      if (!ghost) return;
      ghost.remove(); hint.remove(); S.root.classList.remove('panel-dragging');
      if ((target === 'left') !== onLeft) { L.swap = !L.swap; saveLayout(); applyLayout(); renderTimeline(); }
    };
    window.addEventListener('pointermove', mv); window.addEventListener('pointerup', up); window.addEventListener('pointercancel', up);
  });
  el.addEventListener('dblclick', (e) => { if (e.target.closest('button')) return; L.swap = !L.swap; saveLayout(); applyLayout(); renderTimeline(); });
  return el;
}
function layoutMenu(e) {
  const L = S.lay;
  const set = (fn) => () => { fn(); saveLayout(); applyLayout(); renderTimeline(); };
  const r = e.currentTarget?.getBoundingClientRect?.();
  contextMenu(r ? r.left : e.clientX, r ? r.bottom + 4 : e.clientY, [
    { label: `${L.hideLib ? '' : '✓ '}${t('mv_lay_lib')}`, icon: 'sidebar', action: set(() => { L.hideLib = !L.hideLib; }) },
    { label: `${L.hideInsp ? '' : '✓ '}${t('mv_lay_insp')}`, icon: 'panelRight', action: set(() => { L.hideInsp = !L.hideInsp; }) },
    { label: t('mv_lay_swap'), icon: 'columns', action: set(() => { L.swap = !L.swap; }) },
    { label: L.tlTop ? t('mv_lay_tl_bottom') : t('mv_lay_tl_top'), icon: 'layers', action: set(() => { L.tlTop = !L.tlTop; }) },
    { label: t('mv_lay_tl_big'), icon: 'maximize', action: set(() => { L.tl = Math.round(window.innerHeight * 0.5); }) },
    '-',
    { label: t('mv_lay_reset'), icon: 'refresh', action: set(() => { Object.assign(L, LAYOUT_DEF); }) },
  ]);
}

// ---------- Ferramentas (V selecionar · H mover · C lâmina · P desenhar · T texto) ----------
const TOOLS = [['select', 'pointer', 'V'], ['hand', 'hand', 'H'], ['blade', 'scissors', 'C'], ['draw', 'pen', 'P'], ['text', 'type', 'T']];
const TOOL_KEYS = Object.fromEntries(TOOLS.map(([id, , k]) => [k.toLowerCase(), id]));
function setTool(id) {
  if (!S) return;
  const prev = S.tool;
  S.tool = id;
  if (id === 'draw' && !S.drawMode) setDrawMode(true);
  else if (id !== 'draw' && prev === 'draw' && S.drawMode) setDrawMode(false);
  for (const [tid] of TOOLS) S.root.classList.toggle(`tool-${tid}`, tid === id);
  S.root.querySelectorAll('.mv-toolbtn').forEach((b) => b.classList.toggle('on', b.dataset.tool === id));
  S.hinted = S.hinted || {};
  if (id !== prev && id !== 'select' && id !== 'draw' && !S.hinted[id]) { S.hinted[id] = 1; toast(t(`mv_tool_${id}_hint`), 'info', 2600); }
}
function toolButtons() {
  return h('div', { class: 'mv-tools' }, TOOLS.map(([id, ic, k]) => {
    const b = iconBtn(ic, `${t(`mv_tool_${id}`)} (${k})`, () => setTool(S.tool === id && id !== 'select' ? 'select' : id), `mv-toolbtn ${S.tool === id ? 'on' : ''}`);
    b.dataset.tool = id;
    return b;
  }));
}

function setSide(v) {
  S.side = v;
  S.root.classList.toggle('side-lib', v === 'lib');
  S.root.classList.toggle('side-insp', v === 'insp');
  S.root.classList.toggle('side-tl', v === 'tl');
  S.ui.sideTabs.set(v);
  requestAnimationFrame(() => resizeStage());
}

function resizeStage() {
  if (!S || S.export) return;
  const box = S.ui.stageBox;
  const holder = box.parentElement;
  const [aw, ah] = M.ASPECTS[S.p.aspect] || [16, 9];
  const availW = Math.max(120, holder.clientWidth - 16);
  const availH = Math.max(100, holder.clientHeight - (S.root.querySelector('.mv-transport')?.offsetHeight || 48) - 16);
  const k = Math.min(availW / aw, availH / ah);
  box.style.width = `${Math.floor(aw * k)}px`;
  box.style.height = `${Math.floor(ah * k)}px`;
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const base = Math.min(720, Math.round(Math.min(aw * k, ah * k) * dpr));
  const { w, h: hh } = M.outputSize(S.p.aspect, Math.max(180, base));
  if (S.canvas.width !== w || S.canvas.height !== hh) { S.canvas.width = w; S.canvas.height = hh; }
  S.ui.aspect?.set(S.p.aspect);
  requestRender();
}

function renderStageEmpty() {
  const e = S.ui.empty;
  if (S.p.clips.length) { e.hidden = true; return; }
  e.hidden = false;
  e.replaceChildren(
    h('div', { class: 'mv-empty-in' },
      h('div', { class: 'mv-empty-ico' }, iconEl('film', 40)),
      h('h3', {}, t('mv_empty_title')),
      h('p', {}, t('mv_empty_text')),
      h('div', { class: 'row gap' },
        btn(t('mv_magic'), 'sparkles', () => magicDialog(), 'primary'),
        btn(t('mv_add_files'), 'plus', () => pickFiles(), 'ghost'))));
}

async function pickFiles(kind = 'media') {
  const paths = await P().fs.open({ title: kind === 'audio' ? t('mv_add_music') : t('mv_add_files') });
  if (!paths?.length) return;
  const its = paths.map((p) => ({ path: p, name: baseName(p) }));
  if (kind === 'audio') {
    for (const it of its.filter((x) => kindOf(x) === 'audio')) {
      const a = await makeAudioFrom(it, 'music', 0);
      commit((p) => { p.audio.push(a); M.fitAudio(p, a); });
    }
  } else addItems(its);
}

function jumpClip(dir) {
  const L = S.L;
  if (!L.length) return;
  if (dir < 0) {
    const prev = [...L].reverse().find((s) => s.vStart < S.t - 0.05);
    seek(prev ? prev.vStart : 0);
  } else {
    const next = L.find((s) => s.vStart > S.t + 0.05);
    seek(next ? next.vStart : M.totalLength(S.p));
  }
  const i = M.clipIndexAt(S.p, S.t + 0.01, L);
  if (i >= 0) select('clip', S.p.clips[i].id);
}

// ---------- Biblioteca (lado esquerdo) ----------
const LIB_TABS = [
  { id: 'media', icon: 'image' }, { id: 'titles', icon: 'type' }, { id: 'elements', icon: 'sticker' }, { id: 'trans', icon: 'layers' },
  { id: 'audio', icon: 'music' }, { id: 'looks', icon: 'palette' }, { id: 'templates', icon: 'layout' }, { id: 'themes', icon: 'sparkles' },
];

function renderLib() {
  S.thumbObserver?.disconnect();
  const L = S.ui.lib;
  const tabs = h('div', { class: 'mv-lib-tabs' }, LIB_TABS.map((tb) => h('button', {
    class: `mv-lib-tab ${S.libTab === tb.id ? 'on' : ''}`, type: 'button', title: t(`mv_tab_${tb.id}`),
    onclick: () => { S.libTab = tb.id; renderLib(); },
  }, iconEl(tb.icon, 17), h('span', {}, t(`mv_tab_${tb.id}`)))));
  const body = h('div', { class: 'mv-lib-body' });
  L.replaceChildren(h('div', { class: 'mv-lib-top' }, panelGrip('lib'), tabs), body);
  ({ media: libMedia, titles: libTitles, elements: libElements, trans: libTrans, audio: libAudio, looks: libLooks, templates: libTemplates, themes: libThemes })[S.libTab]?.(body);
}

function libMedia(body) {
  const scope = S.libScope || 'here';
  const q = (S.libQuery || '').trim().toLowerCase();
  const all = scope === 'all' && S.hooks.allMedia ? S.hooks.allMedia().map((x) => ({ ...x, kind: kindOf(x) })) : S.pool();
  const seenP = new Set();
  const list = all.filter((x) => (x.kind === 'video' || x.kind === 'photo') && !seenP.has(x.path) && seenP.add(x.path) && (!q || `${x.name} ${x.path}`.toLowerCase().includes(q))).slice(0, 600);
  const search = h('input', { class: 'text mv-search', type: 'search', placeholder: t('mv_search_media'), value: S.libQuery || '',
    oninput: (e) => { S.libQuery = e.target.value; clearTimeout(S.qTm); S.qTm = setTimeout(() => { renderLib(); const i = S.ui.lib.querySelector('.mv-search'); if (i) { i.focus(); i.setSelectionRange(i.value.length, i.value.length); } }, 250); } });
  body.append(h('div', { class: 'mv-lib-find' }, search,
    S.hooks.allMedia ? segmented([{ value: 'here', label: t('mv_scope_here') }, { value: 'all', label: t('mv_scope_all') }], scope, (v) => { S.libScope = v; renderLib(); }, 'mv-scope') : null));
  const used = new Set(S.p.clips.map((c) => c.path));
  body.append(h('div', { class: 'mv-lib-head' },
    h('span', {}, t('mv_media_n', list.length)),
    h('div', { class: 'row gap' },
      list.length ? btn(t('mv_add_all'), 'plus', () => addItems(list.filter((x) => !used.has(x.path)).length ? list.filter((x) => !used.has(x.path)) : list), 'ghost sm') : null,
      iconBtn('folder', t('mv_add_files'), () => pickFiles()))));
  if (!list.length) { body.append(h('p', { class: 'muted small mv-pad' }, t('mv_media_hint'))); return; }
  const grid = h('div', { class: 'mv-media-grid' });
  const cards = new WeakMap();
  S.thumbObserver = new IntersectionObserver((entries, observer) => {
    for (const { target, isIntersecting } of entries) {
      if (!isIntersecting || !target.isConnected) continue;
      observer.unobserve(target);
      const { it, img } = cards.get(target);
      thumbURL(it).then((u) => { if (u && img.isConnected) img.src = u; });
    }
  }, { root: body, rootMargin: '160px' });
  for (const it of list) {
    const img = h('img', { alt: '', draggable: 'false' });
    const card = h('div', {
      class: `mv-media ${used.has(it.path) ? 'used' : ''}`, draggable: 'true', title: it.name,
      ondragstart: (e) => { e.dataTransfer.setData('text/gcp-path', it.path); e.dataTransfer.effectAllowed = 'copy'; },
      onclick: () => addItems([it]),
      oncontextmenu: (e) => { e.preventDefault(); contextMenu(e.clientX, e.clientY, [
        { label: t('mv_add_end'), icon: 'plus', action: () => addItems([it], S.p.clips.length) },
        { label: t('mv_add_at_playhead'), icon: 'scissors', action: () => { const i = M.clipIndexAt(S.p, S.t, S.L); addItems([it], i < 0 ? 0 : i + 1); } },
      ]); },
    }, img, h('span', { class: 'mv-media-badge' }, iconEl(it.kind === 'video' ? 'film' : 'image', 12)),
    used.has(it.path) ? h('span', { class: 'mv-media-used' }, iconEl('check', 12)) : null,
    h('span', { class: 'mv-media-add' }, iconEl('plus', 16)));
    grid.append(card);
    cards.set(card, { it, img });
    S.thumbObserver.observe(card);
  }
  body.append(grid);
}

function libTitles(body) {
  const c = selClip();
  body.append(h('p', { class: 'muted small mv-pad' }, t('mv_titles_hint')));
  const grid = h('div', { class: 'mv-card-grid' });
  for (const st of M.TITLE_STYLES) {
    grid.append(h('button', {
      class: `mv-style-card st-${st}`, type: 'button',
      onclick: () => {
        if (c && c.kind !== 'title') commit(() => { c.text = { text: c.text?.text || t('mv_title_sample'), sub: c.text?.sub || '', style: st, pos: st === 'lower' ? 'bottom' : (c.text?.pos || 'center') }; });
        else addTitleCard(st);
      },
    }, h('span', { class: 'mv-style-prev' }, h('b', {}, st === 'credits' ? t('mv_credits') : t('mv_title_sample')), h('i', {})), h('span', { class: 'mv-style-name' }, t(`mv_ts_${st}`))));
  }
  body.append(grid,
    h('div', { class: 'mv-lib-actions' },
      btn(t('mv_add_title_card'), 'plus', () => addTitleCard(M.THEMES[S.p.theme]?.title || 'clean'), 'ghost sm'),
      btn(t('mv_add_credits'), 'list', () => addTitleCard('credits', S.p.clips.length), 'ghost sm')));
  body.append(h('div', { class: 'mv-lib-sub' }, t('mv_text_presets')), h('p', { class: 'muted small mv-pad' }, t('mv_text_presets_hint')));
  const tg = h('div', { class: 'mv-el-grid text' });
  for (const pr of FX.TEXT_PRESETS) tg.append(previewCard(FX.makeOverlay('text', { preset: pr.id, x: 0.5, y: 0.5, animIn: 'none', loop: 'none' }), t(`mv_tp_${pr.id}`), () => addOverlay('text', { preset: pr.id })));
  body.append(tg);
}

function addTitleCard(style, at) {
  const th = M.THEMES[S.p.theme] || M.THEMES.simple;
  const c = M.makeClip({ kind: 'title', title: style === 'credits' ? (S.p.name || t('mv_credits')) : (S.p.name || t('mv_title_sample')), sub: '' }, { style, bg: th.bg, trans: th.trans, tdur: th.tdur, dur: style === 'credits' ? 5 : 3 });
  commit((p) => {
    const sel = selClip();
    const idx = at ?? (sel ? p.clips.indexOf(sel) + 1 : (S.t < 0.1 ? 0 : (M.clipIndexAt(p, S.t, S.L) + 1)));
    p.clips.splice(M.clamp(idx, 0, p.clips.length), 0, c);
  });
  select('clip', c.id);
  seek(S.L.find((s) => s.clip.id === c.id)?.start + 0.8 || 0);
}

function libTrans(body) {
  const c = selClip();
  const idx = c ? S.p.clips.indexOf(c) : -1;
  body.append(h('p', { class: 'muted small mv-pad' }, c ? t('mv_trans_hint_sel') : t('mv_trans_hint')));
  const apply = (tr) => {
    if (c && idx < S.p.clips.length - 1) commit(() => { c.trans = { ...c.trans, type: tr }; });
    else commit((p) => p.clips.forEach((x, i) => { if (i < p.clips.length - 1) x.trans = { ...x.trans, type: tr }; }));
    renderLib();
  };
  for (const [g, ids] of FX.TRANSITION_GROUPS) {
    body.append(h('div', { class: 'mv-lib-sub' }, t(`mv_trg_${g}`)));
    const grid = h('div', { class: 'mv-card-grid trans' });
    for (const tr of ids) {
      const cv = h('canvas', { class: 'mv-trans-cv', width: 128, height: 72 });
      const card = h('button', { class: `mv-trans-card live ${c?.trans?.type === tr ? 'on' : ''}`, type: 'button', title: t(`mv_tr_${tr}`), onclick: () => apply(tr) },
        h('span', { class: 'mv-trans-prev' }, cv), h('span', {}, t(`mv_tr_${tr}`)));
      transPreview(cv, tr, 0.5);
      let raf = 0;
      card.addEventListener('pointerenter', () => {
        cancelAnimationFrame(raf);
        const t0 = performance.now();
        const go = (now) => { if (!cv.isConnected) return; transPreview(cv, tr, Math.min(1, (((now - t0) / 1400) % 1.4))); raf = requestAnimationFrame(go); };
        raf = requestAnimationFrame(go);
      });
      card.addEventListener('pointerleave', () => { cancelAnimationFrame(raf); transPreview(cv, tr, 0.5); });
      grid.append(card);
    }
    body.append(grid);
  }
  body.append(h('div', { class: 'mv-lib-actions' },
    btn(t('mv_trans_all'), 'layers', () => { const tp = c?.trans?.type || 'cross'; commit((p) => p.clips.forEach((x, i) => { if (i < p.clips.length - 1) x.trans = { ...x.trans, type: tp, dur: c?.trans?.dur ?? x.trans.dur }; })); toast(t('mv_trans_applied'), 'ok', 1500); }, 'ghost sm'),
    btn(t('mv_trans_random'), 'shuffle', () => { const pool = FX.TRANSITION_IDS.filter((x) => x !== 'none'); commit((p) => p.clips.forEach((x, i) => { if (i < p.clips.length - 1) x.trans = { ...x.trans, type: pool[(Math.random() * pool.length) | 0] }; })); renderLib(); }, 'ghost sm')));
}

// Quadros de exemplo (A e B) para as prévias das transições.
let sampleAB = null;
function samples() {
  if (sampleAB) return sampleAB;
  const mk = (c1, c2, label) => {
    const c = canvas2(128, 72); const x = c.getContext('2d');
    const g = x.createLinearGradient(0, 0, 128, 72); g.addColorStop(0, c1); g.addColorStop(1, c2);
    x.fillStyle = g; x.fillRect(0, 0, 128, 72);
    x.fillStyle = 'rgba(255,255,255,.9)'; x.font = '800 30px system-ui, sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText(label, 64, 38);
    return c;
  };
  sampleAB = [mk('#2b5876', '#4e4376', 'A'), mk('#f7971e', '#ffd200', 'B')];
  return sampleAB;
}
function transPreview(cv, type, p) {
  const x = cv.getContext('2d');
  const [a, b] = samples();
  x.clearRect(0, 0, cv.width, cv.height);
  x.fillStyle = '#000'; x.fillRect(0, 0, cv.width, cv.height);
  try { FX.drawTransition(x, cv.width, cv.height, a, b, type, M.ease(M.clamp(p, 0, 1))); } catch { /* prévia */ }
}

function libAudio(body) {
  const list = S.pool().filter((x) => x.kind === 'audio');
  body.append(h('div', { class: 'mv-lib-head' }, h('span', {}, t('mv_music')),
    h('div', { class: 'row gap' },
      iconBtn('folder', t('mv_add_music'), () => pickFiles('audio')),
      S.hooks.openStudio ? iconBtn('mic', t('mv_narrate'), narrate) : null)));
  body.append(h('div', { class: 'mv-lib-actions' },
    S.hooks.openStudio ? btn(t('mv_narrate'), 'mic', narrate, 'ghost sm') : null,
    btn(t('mv_add_music'), 'music', () => pickFiles('audio'), 'ghost sm')));
  soundLibrary(body);
  if (!list.length) { body.append(h('p', { class: 'muted small mv-pad' }, t('mv_music_hint'))); return; }
  body.append(h('div', { class: 'mv-lib-sub' }, t('mv_your_music')));
  const ul = h('div', { class: 'mv-audio-list' });
  for (const it of list.slice(0, 300)) {
    ul.append(h('button', {
      class: 'mv-audio-row', type: 'button', title: it.name, draggable: 'true',
      ondragstart: (e) => { e.dataTransfer.setData('text/gcp-path', it.path); },
      onclick: async () => { const a = await makeAudioFrom(it, 'music', 0); commit((p) => { p.audio.push(a); M.fitAudio(p, a); }); select('audio', a.id); toast(t('mv_music_added'), 'ok', 1500); },
    }, iconEl('music', 15), h('span', { class: 'ellipsis min0' }, it.title || it.name.replace(/\.[^.]+$/, '')), iconEl('plus', 15)));
  }
  body.append(ul);
}

function narrate() {
  const at = S.t;
  pause();
  S.hooks.openStudio?.({ tab: 'rec', onSaved: async (dest) => {
    if (!S) return;
    const a = await makeAudioFrom({ path: dest, name: baseName(dest) }, 'voice', at);
    commit((p) => { p.audio.push(a); });
    select('audio', a.id);
    toast(t('mv_voice_added'), 'ok');
  } });
}

function libLooks(body) {
  const c = selClip();
  body.append(h('p', { class: 'muted small mv-pad' }, c ? t('mv_looks_hint_sel') : t('mv_looks_hint')));
  const grid = h('div', { class: 'mv-card-grid looks' });
  const ref = S.p.clips.find((x) => x.kind !== 'title');
  for (const pr of VIDEO_PRESETS) {
    const img = h('img', { alt: '', style: { filter: pr.filter || 'none' } });
    if (ref) thumbURL(ref).then((u) => { if (u) img.src = u; });
    const cur = c ? (c.look || '') : S.p.look;
    grid.append(h('button', {
      class: `mv-look ${cur === pr.id ? 'on' : ''}`, type: 'button',
      onclick: () => { commit(() => { if (c) c.look = pr.id; else S.p.look = pr.id; }); renderLib(); },
    }, h('span', { class: 'mv-look-img' }, ref ? img : h('i', { style: { filter: pr.filter || 'none' } })), h('span', {}, t(`vid_preset_${pr.id}`))));
  }
  body.append(grid);
  if (c) body.append(h('div', { class: 'mv-lib-actions' }, btn(t('mv_look_project'), 'refresh', () => { commit(() => { c.look = ''; }); renderLib(); }, 'ghost sm')));
}

function libThemes(body) {
  body.append(h('p', { class: 'muted small mv-pad' }, t('mv_themes_hint')));
  const grid = h('div', { class: 'mv-theme-grid' });
  for (const id of Object.keys(M.THEMES)) {
    const th = M.THEMES[id];
    const cols = BG[th.bg] || BG.night;
    grid.append(h('button', {
      class: `mv-theme ${S.p.theme === id ? 'on' : ''} ${th.bg === 'white' ? 'light' : ''}`, type: 'button',
      style: { '--g1': cols[0], '--g2': cols[cols.length - 1] },
      onclick: () => { commit((p) => M.applyTheme(p, id)); renderLib(); toast(t('mv_theme_applied', t(`mv_th_${id}`)), 'ok', 1500); },
    }, h('b', { style: { fontFamily: FONTS[th.font] } }, t(`mv_th_${id}`)), h('small', {}, t(`mv_th_${id}_d`))));
  }
  body.append(grid);
}

// ---------- Inspetor (lado direito) ----------
function renderInspector() {
  const I = S.ui.insp;
  const c = selClip(), a = selAudio(), o = selOv();
  if (S.multi?.length > 1) inspMulti(I);
  else if (o) inspOverlay(I, o);
  else if (c) inspClip(I, c);
  else if (a) inspAudio(I, a);
  else inspProject(I);
  if (!I.querySelector(':scope > .mv-grip')) I.prepend(panelGrip('insp'));
}

function inspMulti(I) {
  const l = selList();
  const n = (type) => l.filter((m) => m.type === type).length;
  const ovs = l.filter((m) => m.type === 'ov').map((m) => (S.p.overlays || []).find((o) => o.id === m.id)).filter(Boolean);
  I.replaceChildren(
    h('div', { class: 'mv-insp-head' }, h('span', { class: 'mv-kind k-ov' }, iconEl('layers', 16)),
      h('div', { class: 'min0 grow' }, h('b', {}, t('mv_sel_n', l.length)), h('small', { class: 'muted' }, [n('clip') ? t('mv_sel_clips', n('clip')) : '', n('audio') ? t('mv_sel_audio', n('audio')) : '', n('ov') ? t('mv_sel_ovs', n('ov')) : ''].filter(Boolean).join(' · '))),
      iconBtn('x', t('mv_deselect'), () => select(null))),
    section(t('mv_sel_actions'),
      h('p', { class: 'muted small' }, t('mv_sel_hint')),
      h('div', { class: 'mv-insp-actions' },
        ovs.length ? btn(t('mv_start_playhead'), 'clock', () => { const m0 = Math.min(...ovs.map((o) => o.start)); commit(() => { for (const o of ovs) o.start = Math.max(0, S.t + (o.start - m0)); }); }, 'ghost sm') : null,
        ovs.length ? btn(t('duplicate'), 'copy', () => { const cps = ovs.map((o) => ({ ...JSON.parse(JSON.stringify(o)), id: FX.ouid(), start: o.start + 0.5 })); commit((p) => { p.overlays.push(...cps); }); setSelection(cps.map((c) => ({ type: 'ov', id: c.id }))); }, 'ghost sm') : null,
        btn(t('mv_sel_delete', l.length), 'trash', deleteSel, 'sm danger'))));
}

function section(title, ...kids) { return h('div', { class: 'mv-sec' }, h('div', { class: 'mv-sec-t' }, title), ...kids); }
const live = (fn) => (v) => { fn(v); S.L = M.layout(S.p); requestRender(); renderTimeline(); updateClock(); };
const once = () => { S.undo.push(snapshot()); S.redo = []; };

function inspClip(I, c) {
  const idx = S.p.clips.indexOf(c);
  const s = S.L[idx];
  const head = h('div', { class: 'mv-insp-head' },
    h('span', { class: `mv-kind k-${c.kind}` }, iconEl(ICON_KIND[c.kind], 16)),
    h('div', { class: 'min0 grow' }, h('b', { class: 'ellipsis' }, c.kind === 'title' ? (c.text?.text || t('mv_title_card')) : c.name), h('small', { class: 'muted' }, `${t(`mv_kind_${c.kind}`)} · ${fmtT(s?.len)}`)),
    iconBtn('x', t('mv_deselect'), () => select(null)));
  const parts = [head];
  const sl = (o) => { const r = slider({ ...o, onInput: live(o.onInput) }); r.input.addEventListener('pointerdown', once, { once: false }); r.input.addEventListener('keydown', once); return r; };

  if (c.kind === 'video') {
    parts.push(section(t('mv_trim'),
      sl({ label: t('mv_in'), min: 0, max: Math.max(0.2, c.srcDur), step: 0.05, value: c.in, format: fmtT, onInput: (v) => { c.in = Math.min(v, c.out - 0.2); } }),
      sl({ label: t('mv_out'), min: 0, max: Math.max(0.2, c.srcDur), step: 0.05, value: c.out, reset: c.srcDur, format: fmtT, onInput: (v) => { c.out = Math.max(v, c.in + 0.2); } }),
      field(t('mv_speed'), segmented(SPEEDS.map((v) => ({ value: v, label: `${v}×` })), c.speed, (v) => commit(() => { c.speed = v; })))));
    parts.push(section(t('mv_sound'),
      sl({ label: t('mv_volume'), min: 0, max: 200, value: c.volume, reset: 100, format: (v) => `${v}%`, onInput: (v) => { c.volume = v; } }),
      toggle(t('mv_mute'), c.muted, (v) => commit(() => { c.muted = v; }, { quiet: true })),
      toggle(t('mv_gate'), !!c.gate, (v) => { commit(() => { c.gate = v; }, { quiet: true }); if (v) AN.want(c.path, onAnalysis); }, t('mv_gate_hint')),
      h('div', { class: 'mv-insp-actions' },
        btn(t('mv_detach_audio'), 'music', () => detachAudio(c), 'ghost sm'),
        btn(t('mv_remove_silence'), 'scissors', () => removeSilences(c), 'ghost sm'))));
  } else if (c.kind === 'photo') {
    parts.push(section(t('mv_duration'),
      sl({ label: t('mv_duration'), min: 0.5, max: 20, step: 0.1, value: c.dur, reset: 3.5, format: (v) => `${v.toFixed(1)} s`, onInput: (v) => { c.dur = v; } }),
      toggle(t('mv_kenburns'), c.kb, (v) => commit(() => { c.kb = v; }, { quiet: true }), t('mv_kenburns_hint'))));
  } else {
    const st = c.text || (c.text = { text: '', sub: '', style: 'clean', pos: 'center' });
    parts.push(section(t('mv_title_card'),
      field(t('mv_text'), h('input', { class: 'text', value: st.text, onfocus: once, oninput: (e) => live(() => { st.text = e.target.value; })() })),
      field(t('mv_subtext'), h('textarea', { class: 'text', rows: 2, onfocus: once, oninput: (e) => live(() => { st.sub = e.target.value; })() }, st.sub)),
      sl({ label: t('mv_duration'), min: 1, max: 20, step: 0.1, value: c.dur, reset: 3, format: (v) => `${v.toFixed(1)} s`, onInput: (v) => { c.dur = v; } }),
      field(t('mv_background'), h('div', { class: 'mv-bgs' }, M.TITLE_BGS.map((b) => h('button', {
        class: `mv-bg ${c.bg === b ? 'on' : ''}`, type: 'button', title: b, style: { background: `linear-gradient(135deg, ${BG[b].join(',')})` },
        onclick: () => commit(() => { c.bg = b; }),
      }))))));
  }

  if (c.kind !== 'title') {
    const st = c.text;
    parts.push(section(t('mv_overlay_text'),
      field(t('mv_text'), h('input', { class: 'text', value: st?.text || '', placeholder: t('mv_overlay_ph'), onfocus: once,
        oninput: (e) => live(() => { c.text = { style: 'clean', pos: 'bottom', sub: '', ...(c.text || {}), text: e.target.value }; })() })),
      st ? field(t('mv_subtext'), h('input', { class: 'text', value: st.sub || '', onfocus: once, oninput: (e) => live(() => { c.text.sub = e.target.value; })() })) : null,
      st ? field(t('mv_position'), segmented(['top', 'center', 'bottom'].map((v) => ({ value: v, label: t(`mv_pos_${v}`) })), st.pos || 'bottom', (v) => commit(() => { c.text.pos = v; }, { quiet: true }))) : null));
  }
  if (c.text) {
    parts.push(section(t('mv_text_style'), h('div', { class: 'mv-chips' }, M.TITLE_STYLES.map((stl) => h('button', {
      class: `chip ${c.text.style === stl ? 'on' : ''}`, type: 'button', onclick: () => commit(() => { c.text.style = stl; }),
    }, t(`mv_ts_${stl}`))))));
  }
  if (c.kind !== 'title') {
    parts.push(section(t('mv_look'),
      h('select', { class: 'sel', onchange: (e) => commit(() => { c.look = e.target.value; }, { quiet: true }) },
        h('option', { value: '', selected: !c.look }, t('mv_look_project')),
        VIDEO_PRESETS.map((pr) => h('option', { value: pr.id, selected: c.look === pr.id }, t(`vid_preset_${pr.id}`)))),
      sl({ label: t('adj_brightness'), min: -60, max: 60, value: c.adj.b, format: (v) => (v > 0 ? `+${v}` : `${v}`), onInput: (v) => { c.adj.b = v; } }),
      sl({ label: t('adj_contrast'), min: -60, max: 60, value: c.adj.c, format: (v) => (v > 0 ? `+${v}` : `${v}`), onInput: (v) => { c.adj.c = v; } }),
      sl({ label: t('adj_saturation'), min: -100, max: 100, value: c.adj.s, format: (v) => (v > 0 ? `+${v}` : `${v}`), onInput: (v) => { c.adj.s = v; } }),
      field(t('mv_framing'), segmented([{ value: 'auto', label: t('mv_fit_auto') }, { value: 'cover', label: t('mv_fit_cover') }, { value: 'contain', label: t('mv_fit_contain') }], c.fit || 'auto', (v) => commit(() => { c.fit = v; }, { quiet: true })))));
    parts.push(section(t('mv_geometry'),
      h('div', { class: 'mv-insp-actions' },
        btn(t('mv_rotate'), 'rotateCw', () => commit(() => { c.rot = ((c.rot || 0) + 90) % 360; }), 'ghost sm'),
        btn(t('mv_flip_h'), 'flipH', () => commit(() => { c.flipH = !c.flipH; }), `ghost sm ${c.flipH ? 'on' : ''}`),
        btn(t('mv_flip_v'), 'flipV', () => commit(() => { c.flipV = !c.flipV; }), `ghost sm ${c.flipV ? 'on' : ''}`)),
      sl({ label: t('mv_zoom_clip'), min: 1, max: 3, step: 0.01, value: c.zoom || 1, reset: 1, format: (v) => `${Math.round(v * 100)}%`, onInput: (v) => { c.zoom = v; } }),
      sl({ label: t('mv_pan_x'), min: -0.5, max: 0.5, step: 0.005, value: c.panX || 0, reset: 0, format: (v) => `${Math.round(v * 100)}`, onInput: (v) => { c.panX = v; } }),
      sl({ label: t('mv_pan_y'), min: -0.5, max: 0.5, step: 0.005, value: c.panY || 0, reset: 0, format: (v) => `${Math.round(v * 100)}`, onInput: (v) => { c.panY = v; } }),
      c.kind === 'video' ? toggle(t('mv_kenburns'), !!c.kb, (v) => commit(() => { c.kb = v; }, { quiet: true }), t('mv_kenburns_hint')) : null));
  }
  if (idx < S.p.clips.length - 1) {
    parts.push(section(t('mv_transition_next'),
      h('select', { class: 'sel', onchange: (e) => commit(() => { c.trans = { ...c.trans, type: e.target.value }; }) },
        FX.TRANSITION_GROUPS.map(([g, ids]) => h('optgroup', { label: t(`mv_trg_${g}`) }, ids.map((tr) => h('option', { value: tr, selected: c.trans.type === tr }, t(`mv_tr_${tr}`)))))),
      sl({ label: t('mv_duration'), min: 0.2, max: 2.5, step: 0.05, value: c.trans.dur, reset: 0.8, format: (v) => `${v.toFixed(2)} s`, onInput: (v) => { c.trans.dur = v; } })));
  }
  parts.push(h('div', { class: 'mv-insp-actions' },
    btn(t('mv_split'), 'scissors', splitHere, 'ghost sm'),
    btn(t('duplicate'), 'copy', () => { let i = -1; commit((p) => { i = M.duplicateClip(p, idx); }); if (i >= 0) select('clip', S.p.clips[i].id); }, 'ghost sm'),
    iconBtn('chevronLeft', t('mv_move_left'), () => { if (idx > 0) commit((p) => M.moveClip(p, idx, idx - 1)); }),
    iconBtn('chevronRight', t('mv_move_right'), () => { if (idx < S.p.clips.length - 1) commit((p) => M.moveClip(p, idx, idx + 1)); }),
    btn(t('delete'), 'trash', deleteSel, 'ghost sm danger')));
  I.replaceChildren(...parts.filter(Boolean));
}

function inspAudio(I, a) {
  const sl = (o) => { const r = slider({ ...o, onInput: live(o.onInput) }); r.input.addEventListener('pointerdown', once); return r; };
  I.replaceChildren(
    h('div', { class: 'mv-insp-head' },
      h('span', { class: `mv-kind k-${a.kind}` }, iconEl(a.kind === 'voice' ? 'mic' : a.kind === 'sfx' ? 'zap' : 'music', 16)),
      h('div', { class: 'min0 grow' }, h('b', { class: 'ellipsis' }, a.name), h('small', { class: 'muted' }, `${t(a.kind === 'voice' ? 'mv_voice' : a.kind === 'sfx' ? 'mv_sfx' : 'mv_music')} · ${fmtT(a.len)}`)),
      iconBtn('x', t('mv_deselect'), () => select(null))),
    section(t('mv_sound'),
      sl({ label: t('mv_volume'), min: 0, max: 150, value: a.volume, reset: 80, format: (v) => `${v}%`, onInput: (v) => { a.volume = v; } }),
      sl({ label: t('mv_fade_in'), min: 0, max: 8, step: 0.1, value: a.fadeIn, format: (v) => `${v.toFixed(1)} s`, onInput: (v) => { a.fadeIn = v; } }),
      sl({ label: t('mv_fade_out'), min: 0, max: 8, step: 0.1, value: a.fadeOut, format: (v) => `${v.toFixed(1)} s`, onInput: (v) => { a.fadeOut = v; } })),
    section(t('mv_placement'),
      sl({ label: t('mv_starts_at'), min: 0, max: Math.max(1, M.totalLength(S.p)), step: 0.1, value: a.start, format: fmtT, onInput: (v) => { a.start = v; } }),
      sl({ label: t('mv_song_from'), min: 0, max: Math.max(1, a.srcDur || 1), step: 0.1, value: a.in, format: fmtT, onInput: (v) => { a.in = v; if (a.srcDur) a.len = Math.min(a.len, a.srcDur - v); } }),
      h('div', { class: 'mv-insp-actions' },
        btn(t('mv_fit_movie'), 'maximize', () => commit((p) => { M.fitAudio(p, a); }), 'ghost sm'),
        btn(t('mv_split'), 'columns', splitHere, 'ghost sm'),
        btn(t('delete'), 'trash', deleteSel, 'ghost sm danger'))),
    section(t('mv_smart_audio'),
      toggle(t('mv_gate'), !!a.gate, (v) => { commit(() => { a.gate = v; }, { quiet: true }); if (v) AN.want(a.path, onAnalysis); }, t('mv_gate_hint')),
      h('div', { class: 'mv-insp-actions' },
        btn(t('mv_sync'), 'refresh', () => autoSync(a), 'ghost sm'),
        a.kind === 'music' ? btn(t('mv_beat_cut'), 'zap', () => cutToBeat(a), 'ghost sm') : null,
        a.kind === 'music' ? btn(t('mv_beat_marks'), 'flag', () => beatMarkers(a), 'ghost sm') : null),
      h('small', { class: 'muted' }, t('mv_sync_hint'))));
}

function inspProject(I) {
  const p = S.p;
  const total = M.totalLength(p);
  const counts = { video: 0, photo: 0, title: 0 };
  for (const c of p.clips) counts[c.kind]++;
  const sl = (o) => { const r = slider({ ...o, onInput: live(o.onInput) }); r.input.addEventListener('pointerdown', once); return r; };
  I.replaceChildren(
    h('div', { class: 'mv-insp-head' }, h('span', { class: 'mv-kind k-project' }, iconEl('film', 16)),
      h('div', { class: 'min0 grow' }, h('b', { class: 'ellipsis' }, p.name || t('mv_untitled')), h('small', { class: 'muted' }, `${fmtT(total)} · ${t('mv_stats', counts.video, counts.photo, counts.title)}`))),
    section(t('mv_look'),
      h('select', { class: 'sel', onchange: (e) => commit(() => { p.look = e.target.value; }, { quiet: true }) },
        VIDEO_PRESETS.map((pr) => h('option', { value: pr.id, selected: p.look === pr.id }, t(`vid_preset_${pr.id}`)))),
      field(t('mv_font'), segmented(Object.keys(FONTS).map((f) => ({ value: f, label: t(`mv_font_${f}`) })), p.font, (v) => commit(() => { p.font = v; }, { quiet: true }))),
      toggle(t('mv_letterbox'), p.letterbox, (v) => commit(() => { p.letterbox = v; }, { quiet: true }), t('mv_letterbox_hint')),
      sl({ label: t('adj_vignette'), min: 0, max: 0.8, step: 0.05, value: p.vignette, format: (v) => `${Math.round(v * 100)}%`, onInput: (v) => { p.vignette = v; } }),
      sl({ label: t('adj_grain'), min: 0, max: 0.6, step: 0.02, value: p.grain, format: (v) => `${Math.round(v * 100)}%`, onInput: (v) => { p.grain = v; } })),
    section(t('mv_sound'),
      sl({ label: t('mv_master'), min: 0, max: 150, value: p.master ?? 100, reset: 100, format: (v) => `${v}%`, onInput: (v) => { p.master = v; } }),
      toggle(t('mv_duck'), p.duck, (v) => commit(() => { p.duck = v; }, { quiet: true }), t('mv_duck_hint')),
      p.duck ? sl({ label: t('mv_duck_level'), min: 0.05, max: 0.8, step: 0.05, value: p.duckLevel ?? 0.25, reset: 0.25, format: (v) => `${Math.round(20 * Math.log10(v))} dB`, onInput: (v) => { p.duckLevel = v; } }) : null),
    section(t('mv_shortcuts'), h('div', { class: 'mv-keys' },
      ...[['Espaço', t('mv_play')], ['S', t('mv_split')], ['Del', t('delete')], ['← →', t('mv_frame_step')], ['↑ ↓', t('mv_clip_step')], ['+ −', t('mv_zoom')], ['Ctrl+D', t('duplicate')], ['Ctrl+E', t('mv_export')]]
        .map(([k, d]) => h('div', {}, h('kbd', {}, k), h('span', {}, d))))),
    h('div', { class: 'mv-insp-actions' }, btn(t('mv_new_project'), 'plus', () => newProjectAsk(), 'ghost sm')));
}

// ---------- Linha do tempo ----------
function zoomTl(f) {
  S.pps = M.clamp(S.pps * f, 8, 400);
  renderTimeline();
  updateClock();
}

function renderTimeline() {
  const T = S.ui.tl;
  if (!T) return;
  const total = M.totalLength(S.p);
  const keepScroll = S.ui.tlScroll?.scrollLeft || 0;
  const width = Math.max(total * S.pps + 240, (S.ui.tlScroll?.clientWidth || 600));
  const bar = h('div', { class: 'mv-tl-bar' },
    toolButtons(),
    h('span', { class: 'mv-tl-sep' }),
    iconBtn('columns', `${t('mv_split')} (S)`, splitHere),
    iconBtn('trash', `${t('delete')} (Del)`, deleteSel),
    iconBtn('type', t('mv_add_title_card'), () => addTitleCard(M.THEMES[S.p.theme]?.title || 'clean')),
    iconBtn('music', t('mv_add_music'), () => { S.libTab = 'audio'; renderLib(); if (S.narrow) setSide('lib'); }),
    iconBtn('sticker', t('mv_tab_elements'), () => { S.libTab = 'elements'; renderLib(); if (S.narrow) setSide('lib'); }),
    iconBtn('flag', `${t('mv_marker_add')} (M)`, () => addMarker()),
    S.hooks.openStudio ? iconBtn('mic', t('mv_narrate'), narrate) : null,
    h('span', { class: 'mv-tl-sep' }),
    iconBtn('wand', t('mv_auto_edit'), () => magicDialog(null, { auto: true })),
    iconBtn('target', t('mv_reframe'), (e) => reframeMenu(e)),
    h('span', { class: 'grow' }),
    h('span', { class: 'mv-tl-info muted small' }, t('mv_clips_n', S.p.clips.length)),
    iconBtn('zoomOut', t('mv_zoom_out'), () => zoomTl(0.8)),
    h('input', { type: 'range', class: 'mv-zoom', min: 8, max: 400, value: S.pps, oninput: (e) => { S.pps = +e.target.value; renderTimeline(); updateClock(); } }),
    iconBtn('zoomIn', t('mv_zoom_in'), () => zoomTl(1.25)),
    iconBtn('maximize', t('mv_zoom_fit'), () => { const w = (S.ui.tlScroll?.clientWidth || 600) - 60; S.pps = M.clamp(w / Math.max(1, total), 8, 400); renderTimeline(); updateClock(); }));
  // nomes visíveis nos botões da linha do tempo (menos os de zoom)
  const zoomBtns = [...bar.querySelectorAll(':scope > .ibtn')].slice(-3);
  bar.querySelectorAll(':scope > .mv-tools .ibtn, :scope > .ibtn').forEach((b) => { if (!zoomBtns.includes(b)) labelIcons(b); });

  const inner = h('div', { class: 'mv-tl-inner', style: { width: `${width}px` } });
  // régua
  const ruler = h('div', { class: 'mv-ruler' });
  const step = [0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300].find((s) => s * S.pps >= 70) || 600;
  for (let s = 0; s <= total + step * 3; s += step) ruler.append(h('span', { class: 'mv-tick', style: { left: `${s * S.pps}px` } }, fmtTimecode(s).replace(/^00:/, '')));
  const vtrack = h('div', { class: 'mv-track mv-vtrack' });
  for (const s of S.L) vtrack.append(clipBlock(s));
  for (const s of S.L) if (s.i < S.L.length - 1) vtrack.append(transBadge(s));
  if (!S.L.length) vtrack.append(h('div', { class: 'mv-track-empty' }, t('mv_drop_here')));
  const atrack = h('div', { class: 'mv-track mv-atrack' });
  const music = S.p.audio.filter((a) => a.kind !== 'voice' && a.kind !== 'sfx');
  const voice = S.p.audio.filter((a) => a.kind === 'voice');
  const sfx = S.p.audio.filter((a) => a.kind === 'sfx');
  for (const a of music) atrack.append(audioBlock(a));
  if (!music.length) atrack.append(h('button', { class: 'mv-track-empty btnlike', type: 'button', onclick: () => { S.libTab = 'audio'; renderLib(); if (S.narrow) setSide('lib'); } }, iconEl('music', 14), t('mv_music_track_hint')));
  const vctrack = voice.length ? h('div', { class: 'mv-track mv-voicetrack' }, voice.map(audioBlock)) : null;
  const sfxtrack = sfx.length ? h('div', { class: 'mv-track mv-voicetrack mv-sfxtrack' }, sfx.map(audioBlock)) : null;
  for (const m of (S.p.markers || [])) ruler.append(markerEl(m));
  const otrack = overlayTrack();
  S.ui.playhead = h('div', { class: 'mv-playhead' }, h('i', {}));
  inner.append(ruler, otrack, vtrack, atrack, vctrack, sfxtrack, S.ui.playhead);
  const scroll = h('div', { class: 'mv-tl-scroll' }, inner);
  S.ui.tlScroll = scroll;
  // agulha: clicar/arrastar na régua ou em área vazia
  const scrub = (e) => {
    const r = inner.getBoundingClientRect();
    seek((e.clientX - r.left) / S.pps);
  };
  inner.addEventListener('pointerdown', (e) => {
    if (e.button === 1 || (e.button === 0 && S.tool === 'hand')) {
      e.preventDefault();
      const x0 = e.clientX, y0 = e.clientY, sl = scroll.scrollLeft, st = scroll.scrollTop;
      const mv = (ev) => { scroll.scrollLeft = sl - (ev.clientX - x0); scroll.scrollTop = st - (ev.clientY - y0); };
      const up = () => { window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', up); };
      window.addEventListener('pointermove', mv); window.addEventListener('pointerup', up);
      return;
    }
    if (e.button !== 0 || e.target.closest('.mv-clip, .mv-aclip, .mv-oclip, .mv-marker, .mv-tbadge, button')) return;
    if (e.target.closest('.mv-track') && !e.target.closest('.mv-ruler') && S.tool === 'select') {
      // Área vazia das trilhas: clicar posiciona a agulha; arrastar desenha uma caixa e seleciona o que tocar.
      e.preventDefault();
      const r0 = inner.getBoundingClientRect();
      const x0 = e.clientX - r0.left, y0 = e.clientY - r0.top;
      const add = e.ctrlKey || e.metaKey || e.shiftKey;
      const base = add ? selList() : [];
      let box = null;
      const pick = (ev) => {
        const r = inner.getBoundingClientRect();
        const x1 = ev.clientX - r.left, y1 = ev.clientY - r.top;
        const L = Math.min(x0, x1), T = Math.min(y0, y1), Wd = Math.abs(x1 - x0), Hd = Math.abs(y1 - y0);
        Object.assign(box.style, { left: `${L}px`, top: `${T}px`, width: `${Wd}px`, height: `${Hd}px` });
        const hits = [];
        for (const b of inner.querySelectorAll('[data-sel]')) {
          const q = b.getBoundingClientRect();
          const bl = q.left - r.left, bt = q.top - r.top;
          if (bl < L + Wd && bl + q.width > L && bt < T + Hd && bt + q.height > T) { const [type, id] = b.dataset.sel.split(':'); hits.push({ type, id }); }
        }
        return hits;
      };
      let hits = [];
      const mv = (ev) => {
        if (!box) { if (Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) < 5) return; box = h('div', { class: 'mv-marquee' }); inner.append(box); }
        hits = pick(ev);
        for (const b of inner.querySelectorAll('[data-sel]')) b.classList.toggle('on', hits.some((m) => `${m.type}:${m.id}` === b.dataset.sel) || base.some((m) => `${m.type}:${m.id}` === b.dataset.sel));
      };
      const up = (ev) => {
        window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', up);
        if (!box) { scrub(ev); if (!add) select(null); return; }
        box.remove();
        setSelection([...base, ...hits]);
      };
      window.addEventListener('pointermove', mv);
      window.addEventListener('pointerup', up);
      return;
    }
    scrub(e);
    if (e.target.closest('.mv-track') && !e.target.closest('.mv-ruler')) select(null);
    const mv = (ev) => scrub(ev);
    const up = () => { window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', up); };
    window.addEventListener('pointermove', mv);
    window.addEventListener('pointerup', up);
  });
  scroll.addEventListener('wheel', (e) => {
    if (e.ctrlKey || e.metaKey) { e.preventDefault(); zoomTl(e.deltaY < 0 ? 1.15 : 0.87); } else if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) { scroll.scrollLeft += e.deltaY; e.preventDefault(); }
  }, { passive: false });
  // soltar mídia da biblioteca na linha do tempo
  scroll.addEventListener('dragover', (e) => { e.preventDefault(); scroll.classList.add('drop'); });
  scroll.addEventListener('dragleave', () => scroll.classList.remove('drop'));
  scroll.addEventListener('drop', (e) => {
    e.preventDefault();
    scroll.classList.remove('drop');
    const r = inner.getBoundingClientRect();
    const tt = (e.clientX - r.left) / S.pps;
    const idx = S.L.findIndex((s) => tt < (s.vStart + s.vEnd) / 2);
    const gp = e.dataTransfer.getData('text/gcp-path');
    const items = gp ? [S.pool().find((x) => x.path === gp) || { path: gp, name: baseName(gp) }] : [...(e.dataTransfer.files || [])].map((f) => ({ path: P().filePath?.(f) || f.path, name: f.name })).filter((f) => f.path);
    if (!items.length) return;
    if (items.every((it) => kindOf(it) === 'audio')) {
      (async () => { for (const it of items) { const a = await makeAudioFrom(it, 'music', Math.max(0, tt)); commit((p) => { p.audio.push(a); M.fitAudio(p, a); }); } })();
    } else addItems(items, idx < 0 ? S.p.clips.length : idx);
  });
  T.replaceChildren(S.ui.tlSplit, bar, scroll);
  scroll.scrollLeft = keepScroll;
  updateClock();
}

function clipBlock(s) {
  const c = s.clip;
  const on = isSel('clip', c.id);
  const w = Math.max(6, (s.vEnd - s.vStart) * S.pps);
  const el = h('div', {
    class: `mv-clip k-${c.kind} ${on ? 'on' : ''}`, 'data-id': c.id, 'data-sel': `clip:${c.id}`,
    style: { left: `${s.vStart * S.pps}px`, width: `${w}px` },
    title: `${c.kind === 'title' ? c.text?.text || '' : c.name} · ${fmtT(s.len)}`,
  });
  if (c.kind === 'title') el.style.background = `linear-gradient(135deg, ${(BG[c.bg] || BG.night).join(',')})`;
  else thumbURL(c).then((u) => { if (u) el.style.backgroundImage = `url("${u}")`; });
  el.append(
    h('span', { class: 'mv-clip-lbl' }, iconEl(ICON_KIND[c.kind], 12), h('span', { class: 'ellipsis' }, c.kind === 'title' ? (c.text?.text || t('mv_title_card')) : c.name)),
    h('span', { class: 'mv-clip-dur' }, `${s.len.toFixed(1)}s${c.speed && c.speed !== 1 ? ` · ${c.speed}×` : ''}`),
    c.text && c.kind !== 'title' ? h('span', { class: 'mv-clip-txt' }, iconEl('type', 11)) : null,
    c.kind === 'video' && (c.muted || c.volume === 0) ? h('span', { class: 'mv-clip-mute' }, iconEl('volumeX', 11)) : null,
    c.kind === 'video' && !c.muted ? waveEl(c.path, c.in || 0, (c.out || c.srcDur) - (c.in || 0), w, 14) : null,
    h('span', { class: 'mv-h l', 'data-edge': 'start' }), h('span', { class: 'mv-h r', 'data-edge': 'end' }));
  el.addEventListener('contextmenu', (e) => { e.preventDefault(); clipMenu(e, c); });
  el.addEventListener('dblclick', () => { seek(s.vStart + 0.01); select('clip', c.id); });
  el.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    if (S.tool === 'hand') return;
    e.stopPropagation();
    if (e.ctrlKey || e.metaKey || e.shiftKey) { toggleSel('clip', c.id); return; }
    if (S.tool === 'blade') { const r = el.parentElement.getBoundingClientRect(); select('clip', c.id); seek((e.clientX - r.left) / S.pps); splitHere(); return; }
    const edge = e.target.dataset?.edge;
    const x0 = e.clientX;
    if (S.sel?.id !== c.id) select('clip', c.id);
    if (edge) {
      // aparar borda
      once();
      const orig = JSON.stringify(c);
      const mv = (ev) => {
        const live2 = S.p.clips.find((x) => x.id === c.id);
        Object.assign(live2, JSON.parse(orig));
        M.trimClip(live2, edge, (ev.clientX - x0) / S.pps);
        S.L = M.layout(S.p);
        if (edge === 'start') { const s2 = S.L.find((x) => x.clip.id === c.id); S.t = s2.vStart + 0.01; } else { const s2 = S.L.find((x) => x.clip.id === c.id); S.t = Math.max(s2.start, s2.vEnd - 0.03); }
        renderTimeline(); requestRender();
      };
      const up = () => { window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', up); changed(); };
      window.addEventListener('pointermove', mv);
      window.addEventListener('pointerup', up);
      return;
    }
    // arrastar para reordenar
    let dragging = false, ghost = null, marker = null, target = -1;
    const from = S.p.clips.indexOf(c);
    const inner = el.parentElement.parentElement;
    const mv = (ev) => {
      if (!dragging && Math.abs(ev.clientX - x0) < 7) return;
      if (!dragging) {
        dragging = true;
        el.classList.add('dragging');
        ghost = el.cloneNode(true); ghost.classList.add('mv-ghost'); document.body.append(ghost);
        marker = h('div', { class: 'mv-insert' }); inner.append(marker);
      }
      const r = inner.getBoundingClientRect();
      const tt = (ev.clientX - r.left) / S.pps;
      target = S.L.findIndex((x) => tt < (x.vStart + x.vEnd) / 2);
      if (target < 0) target = S.L.length;
      const mx = target < S.L.length ? S.L[target].vStart : (S.L.at(-1)?.vEnd || 0);
      marker.style.left = `${mx * S.pps}px`;
      ghost.style.left = `${ev.clientX - 30}px`;
      ghost.style.top = `${r.top + 30}px`;
      const sc = S.ui.tlScroll;
      const sr = sc.getBoundingClientRect();
      if (ev.clientX > sr.right - 30) sc.scrollLeft += 12; else if (ev.clientX < sr.left + 30) sc.scrollLeft -= 12;
    };
    const up = () => {
      window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', up);
      ghost?.remove(); marker?.remove();
      if (dragging && target >= 0) {
        const to = target > from ? target - 1 : target;
        if (to !== from) commit((p) => M.moveClip(p, from, to)); else renderTimeline();
      } else if (!dragging) seek(M.clamp(S.t, s.start, s.end) === S.t && S.t >= s.vStart && S.t < s.vEnd ? S.t : s.vStart + 0.01);
    };
    window.addEventListener('pointermove', mv);
    window.addEventListener('pointerup', up);
  });
  return el;
}

function transBadge(s) {
  const c = s.clip;
  const type = c.trans?.type || 'none';
  const b = h('button', {
    class: `mv-tbadge ${type === 'none' ? 'none' : ''}`, type: 'button', title: `${t('mv_transition')}: ${t(`mv_tr_${type}`)}`,
    style: { left: `${s.vEnd * S.pps}px` },
    onclick: (e) => { e.stopPropagation(); transMenu(e, c); },
  }, iconEl(type === 'none' ? 'plus' : 'layers', 12));
  b.addEventListener('contextmenu', (e) => { e.preventDefault(); transMenu(e, c); });
  return b;
}

function transSubmenus(c) {
  return FX.TRANSITION_GROUPS.map(([g, ids]) => ({
    label: t(`mv_trg_${g}`), icon: 'layers',
    sub: ids.map((tr) => ({ label: `${c.trans.type === tr ? '✓ ' : ''}${t(`mv_tr_${tr}`)}`, action: () => commit(() => { c.trans = { ...c.trans, type: tr }; }) })),
  }));
}

function transMenu(e, c) {
  contextMenu(e.clientX, e.clientY, [
    ...transSubmenus(c),
    '-',
    { label: t('mv_duration'), icon: 'clock', sub: [0.3, 0.5, 0.8, 1, 1.5, 2].map((d) => ({ label: `${c.trans.dur === d ? '✓ ' : ''}${d} s`, action: () => commit(() => { c.trans = { ...c.trans, dur: d, type: c.trans.type === 'none' ? 'cross' : c.trans.type }; }) })) },
    { label: t('mv_trans_all'), icon: 'layers', action: () => commit((p) => p.clips.forEach((x, i) => { if (i < p.clips.length - 1) x.trans = { ...c.trans }; })) },
  ]);
}

function clipMenu(e, c) {
  const idx = S.p.clips.indexOf(c);
  select('clip', c.id);
  contextMenu(e.clientX, e.clientY, [
    { label: t('mv_split'), icon: 'scissors', action: splitHere },
    { label: t('duplicate'), icon: 'copy', action: () => { let i = -1; commit((p) => { i = M.duplicateClip(p, idx); }); if (i >= 0) select('clip', S.p.clips[i].id); } },
    c.kind !== 'title' ? { label: c.text ? t('mv_edit_text') : t('mv_add_text'), icon: 'type', action: () => { if (!c.text) commit(() => { c.text = { text: t('mv_title_sample'), sub: '', style: M.THEMES[S.p.theme]?.title || 'clean', pos: 'bottom' }; }); setSide('insp'); } } : null,
    c.kind === 'video' ? { label: t('mv_speed'), icon: 'zap', sub: SPEEDS.map((v) => ({ label: `${c.speed === v ? '✓ ' : ''}${v}×`, action: () => commit(() => { c.speed = v; }) })) } : null,
    c.kind === 'video' ? { label: c.muted ? t('mv_unmute') : t('mv_mute'), icon: c.muted ? 'volume' : 'volumeX', action: () => commit(() => { c.muted = !c.muted; }) } : null,
    c.kind === 'video' ? { label: t('mv_detach_audio'), icon: 'music', action: () => detachAudio(c) } : null,
    c.kind === 'video' ? { label: t('mv_remove_silence'), icon: 'scissors', action: () => removeSilences(c) } : null,
    c.kind !== 'title' ? { label: t('mv_look'), icon: 'palette', sub: VIDEO_PRESETS.map((pr) => ({ label: `${(c.look || '') === pr.id ? '✓ ' : ''}${t(`vid_preset_${pr.id}`)}`, action: () => commit(() => { c.look = pr.id; }) })) } : null,
    idx < S.p.clips.length - 1 ? { label: t('mv_transition'), icon: 'layers', sub: transSubmenus(c) } : null,
    '-',
    { label: t('mv_move_left'), icon: 'chevronLeft', action: () => { if (idx > 0) commit((p) => M.moveClip(p, idx, idx - 1)); } },
    { label: t('mv_move_right'), icon: 'chevronRight', action: () => { if (idx < S.p.clips.length - 1) commit((p) => M.moveClip(p, idx, idx + 1)); } },
    '-',
    { label: t('delete'), icon: 'trash', danger: true, action: deleteSel },
  ].filter(Boolean));
}

function audioBlock(a) {
  const on = isSel('audio', a.id);
  const el = h('div', {
    class: `mv-aclip k-${a.kind} ${on ? 'on' : ''}`, 'data-sel': `audio:${a.id}`, title: `${a.name} · ${fmtT(a.len)}`,
    style: { left: `${a.start * S.pps}px`, width: `${Math.max(8, a.len * S.pps)}px` },
  },
  h('span', { class: 'mv-aclip-fade in', style: { width: `${(a.fadeIn || 0) * S.pps}px` } }),
  h('span', { class: 'mv-aclip-fade out', style: { width: `${(a.fadeOut || 0) * S.pps}px` } }),
  waveEl(a.path, a.in || 0, a.len, Math.max(8, a.len * S.pps), 30, a.kind !== 'voice'),
  h('span', { class: 'mv-clip-lbl' }, iconEl(a.kind === 'voice' ? 'mic' : a.kind === 'sfx' ? 'zap' : 'music', 12), h('span', { class: 'ellipsis' }, a.name)),
  h('span', { class: 'mv-h l', 'data-edge': 'start' }), h('span', { class: 'mv-h r', 'data-edge': 'end' }));
  el.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    select('audio', a.id);
    contextMenu(e.clientX, e.clientY, [
      { label: t('mv_fit_movie'), icon: 'maximize', action: () => commit((p) => M.fitAudio(p, p.audio.find((x) => x.id === a.id))) },
      { label: t('mv_start_playhead'), icon: 'clock', action: () => commit(() => { a.start = S.t; }) },
      { label: t('mv_split'), icon: 'columns', action: () => { if (!splitAudioAt(a, S.t)) toast(t('mv_split_edge'), 'info', 1800); } },
      { label: t('mv_sync'), icon: 'refresh', action: () => autoSync(a) },
      a.kind === 'music' ? { label: t('mv_beat_cut'), icon: 'zap', action: () => cutToBeat(a) } : null,
      a.kind === 'music' ? { label: t('mv_beat_marks'), icon: 'flag', action: () => beatMarkers(a) } : null,
      '-',
      { label: t('delete'), icon: 'trash', danger: true, action: deleteSel },
    ].filter(Boolean));
  });
  el.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    if (S.tool === 'hand') return;
    e.stopPropagation();
    if (e.ctrlKey || e.metaKey || e.shiftKey) { toggleSel('audio', a.id); return; }
    if (S.tool === 'blade') { const r = el.parentElement.getBoundingClientRect(); select('audio', a.id); const tt = (e.clientX - r.left) / S.pps; seek(tt); splitAudioAt(a, tt); return; }
    if (S.sel?.id !== a.id) select('audio', a.id);
    const edge = e.target.dataset?.edge;
    const x0 = e.clientX;
    const o = { start: a.start, in: a.in, len: a.len };
    let moved = false;
    const mv = (ev) => {
      const d = (ev.clientX - x0) / S.pps;
      if (!moved && Math.abs(ev.clientX - x0) < 4) return;
      if (!moved) { moved = true; once(); }
      const live2 = S.p.audio.find((x) => x.id === a.id);
      if (!live2) return;
      if (edge === 'start') {
        const dd = M.clamp(d, -Math.min(o.in, o.start), o.len - 0.5);
        live2.start = o.start + dd; live2.in = o.in + dd; live2.len = o.len - dd;
      } else if (edge === 'end') {
        live2.len = M.clamp(o.len + d, 0.5, live2.srcDur ? live2.srcDur - live2.in : 3600);
      } else live2.start = Math.max(0, o.start + d);
      renderTimeline();
    };
    const up = () => { window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', up); if (moved) changed(); };
    window.addEventListener('pointermove', mv);
    window.addEventListener('pointerup', up);
  });
  return el;
}

// ---------- Progresso de tarefas longas (análises) ----------
function progressModal(title) {
  const bar = h('i', {});
  const label = h('small', { class: 'muted' }, '');
  const st = { cancelled: false };
  const m = modal({ title, body: h('div', { class: 'mv-prog' }, h('div', { class: 'mv-prog-bar' }, bar), label), footer: [btn(t('cancel'), '', () => { st.cancelled = true; m.close(); }, 'ghost')] });
  st.set = (k, txt) => { bar.style.width = `${Math.round(M.clamp(k, 0, 1) * 100)}%`; if (txt != null) label.textContent = txt; };
  st.close = () => m.close();
  return st;
}

// ---------- Reenquadrar seguindo o assunto (formatos de redes sociais) ----------
function offerReframe() {
  if (!S.p.clips.some((c) => c.kind === 'video' || c.kind === 'photo')) return;
  if (S.p.clips.every((c) => c.follow || c.kind === 'title')) { reframeAll(); return; }
  toast(t('mv_reframe_offer'), 'info', 9000, [{ label: t('mv_reframe_go'), onClick: () => reframeAll() }]);
}
function reframeMenu(e) {
  const r = e.currentTarget?.getBoundingClientRect?.();
  const fmts = [['9:16', 'mv_rf_vertical'], ['1:1', 'mv_rf_square'], ['4:5', 'mv_rf_feed'], ['16:9', 'mv_rf_wide']];
  contextMenu(r ? r.left : e.clientX, r ? r.top - 4 : e.clientY, [
    ...fmts.map(([a, k]) => ({ label: `${S.p.aspect === a ? '✓ ' : ''}${a} · ${t(k)}`, icon: 'target', action: () => reframeAll(a) })),
    '-',
    { label: t('mv_reframe_off'), icon: 'x', action: () => commit((p) => p.clips.forEach((c) => { c.follow = false; })) },
  ]);
}
async function reframeAll(aspect) {
  if (aspect && aspect !== S.p.aspect) { commit((p) => { p.aspect = aspect; }); resizeStage(); }
  const clips = S.p.clips.filter((c) => (c.kind === 'video' || c.kind === 'photo'));
  if (!clips.length) return;
  const prog = progressModal(t('mv_reframing'));
  const tracks = new Map();
  for (let i = 0; i < clips.length && !prog.cancelled; i++) {
    const c = clips[i];
    prog.set(i / clips.length, `${t('mv_analyzing')} ${i + 1}/${clips.length} · ${c.name}`);
    try {
      if (c.kind === 'video') {
        const end = c.out || c.srcDur || 0;
        const step = Math.max(0.25, (end - (c.in || 0)) / 80);
        const sc = await AN.scanVideo(c.path, c.in || 0, end, { step, onProgress: (k) => prog.set((i + k) / clips.length) });
        tracks.set(c.id, AN.smoothPath(sc.samples, 0.18).map((q) => [Math.round(q.t * 100) / 100, Math.round(q.x * 1000) / 1000, Math.round(q.y * 1000) / 1000]));
      } else {
        const bm = await loadBitmap(c.path);
        if (bm) { const r = AN.subjectOfImage(bm, bm.width, bm.height); tracks.set(c.id, [[0, Math.round(r.x * 1000) / 1000, Math.round(r.y * 1000) / 1000]]); }
      }
    } catch (err) { console.warn('reframe', err); }
  }
  prog.close();
  if (!tracks.size || !S) return;
  commit((p) => { for (const c of p.clips) if (tracks.has(c.id)) Object.assign(c, { track: tracks.get(c.id), follow: true, fit: 'cover', panX: 0, panY: 0 }); });
  toast(t('mv_reframed', tracks.size, S.p.aspect), 'ok', 6000, [{ label: t('undo'), onClick: undo }]);
}

// ---------- Filme mágico e Edição automática ----------
// Escolhe os melhores momentos dos vídeos, encaixa as fotos, aplica tema com transições
// variadas, música (da biblioteca ou trilha criada no aparelho), cortes no ritmo,
// abaixamento sob a fala e, se o formato mudar, reenquadra seguindo o assunto.
function magicDialog(items, opts = {}) {
  const fromTl = S.p.clips.filter((c) => c.kind === 'video' || c.kind === 'photo').map((c) => ({ path: c.path, name: c.name, kind: c.kind, duration: c.srcDur, in: c.in, out: c.out }));
  const pool = (items && items.length ? items : S.pool().filter((x) => x.kind === 'video' || x.kind === 'photo')).map((x) => ({ ...x, kind: kindOf(x) }));
  const st = {
    src: !items?.length && (opts.auto || fromTl.length) && fromTl.length ? 'timeline' : 'pool',
    title: S.p.name || '', subtitle: '', ending: t('mv_the_end'), theme: S.p.theme === 'simple' ? 'cinema' : S.p.theme, pace: 'medium', aspect: S.p.aspect,
    music: 'auto', length: 0, best: true, beat: true, silence: false, titles: !opts.auto, follow: true,
  };
  const media = () => (st.src === 'timeline' ? fromTl : pool);
  if (!fromTl.length && !pool.length) { toast(t('mv_magic_need'), 'info', 4000); return; }
  const dates = pool.map((x) => x.mtime || x.date).filter(Boolean).sort((a, b) => a - b);
  const fmtD = (d) => new Date(d).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
  const folder = baseName(String(media()[0]?.path || '').replace(/[\\/][^\\/]*$/, ''));
  if (!st.title) st.title = folder || t('mv_untitled');
  st.subtitle = dates.length ? (fmtD(dates[0]) === fmtD(dates.at(-1)) ? fmtD(dates[0]) : `${fmtD(dates[0])} – ${fmtD(dates.at(-1))}`) : '';
  const songs = S.pool().filter((x) => x.kind === 'audio');
  const themeGrid = h('div', { class: 'mv-theme-grid compact' });
  const drawThemes = () => themeGrid.replaceChildren(...Object.keys(M.THEMES).map((id) => {
    const th = M.THEMES[id]; const cols = BG[th.bg] || BG.night;
    return h('button', { class: `mv-theme ${st.theme === id ? 'on' : ''} ${th.bg === 'white' ? 'light' : ''}`, type: 'button', style: { '--g1': cols[0], '--g2': cols.at(-1) }, onclick: () => { st.theme = id; drawThemes(); } },
      h('b', { style: { fontFamily: FONTS[th.font] } }, t(`mv_th_${id}`)), h('small', {}, t(`mv_th_${id}_d`)));
  }));
  drawThemes();
  const count = h('small', { class: 'muted' });
  const upd = () => { count.textContent = t('mv_magic_count', media().length); };
  upd();
  const chk = (key, label, hint) => toggle(label, st[key], (v) => { st[key] = v; }, hint);
  const m = modal({
    title: opts.auto ? t('mv_auto_edit') : t('mv_magic'), kicker: opts.auto ? t('mv_auto_kicker') : t('mv_magic_kicker', media().length), wide: true, cls: 'mv-magic',
    body: h('div', { class: 'mv-magic-body' },
      fromTl.length && pool.length ? field(t('mv_magic_src'), h('div', { class: 'row gap' }, segmented([{ value: 'timeline', label: t('mv_magic_src_tl', fromTl.length) }, { value: 'pool', label: t('mv_magic_src_pool', pool.length) }], st.src, (v) => { st.src = v; upd(); }), count)) : count,
      h('div', { class: 'grid2' },
        field(t('mv_movie_title'), h('input', { class: 'text', value: st.title, placeholder: t('mv_untitled'), oninput: (e) => { st.title = e.target.value; } })),
        field(t('mv_movie_sub'), h('input', { class: 'text', value: st.subtitle, oninput: (e) => { st.subtitle = e.target.value; } }))),
      field(t('mv_theme'), themeGrid),
      h('div', { class: 'grid2' },
        field(t('mv_magic_len'), segmented([0, 30, 60, 180, 300, 600].map((v) => ({ value: v, label: v ? (v < 60 ? `${v} s` : `${v / 60} min`) : t('mv_len_auto') })), st.length, (v) => { st.length = v; })),
        field(t('mv_pace'), segmented(['fast', 'medium', 'slow'].map((v) => ({ value: v, label: t(`mv_pace_${v}`) })), st.pace, (v) => { st.pace = v; }))),
      h('div', { class: 'grid2' },
        field(t('mv_format'), segmented(Object.keys(M.ASPECTS).slice(0, 4).map((k) => ({ value: k, label: k })), st.aspect, (v) => { st.aspect = v; })),
        field(t('mv_music'), h('select', { class: 'sel', onchange: (e) => { st.music = e.target.value; } },
          h('option', { value: 'auto' }, t('mv_music_auto')),
          h('option', { value: '' }, t('mv_no_music')),
          songs.slice(0, 300).map((s2) => h('option', { value: s2.path }, s2.title || s2.name))))),
      h('div', { class: 'mv-magic-opts' },
        chk('best', t('mv_magic_best'), t('mv_magic_best_hint')),
        chk('beat', t('mv_beat_cut'), t('mv_magic_beat_hint')),
        chk('silence', t('mv_remove_silence'), t('mv_magic_silence_hint')),
        chk('follow', t('mv_reframe'), t('mv_magic_follow_hint')),
        chk('titles', t('mv_magic_titles'), '')),
      h('div', { class: 'grid2' },
        field(t('mv_ending'), h('input', { class: 'text', value: st.ending, oninput: (e) => { st.ending = e.target.value; } })), h('span'))),
    footer: [
      btn(t('cancel'), '', () => m.close(), 'ghost'),
      btn(opts.auto ? t('mv_auto_go') : t('mv_magic_go'), 'sparkles', () => { m.close(); runMagic(st, media()); }, 'primary'),
    ],
  });
}

async function runMagic(st, media) {
  const prog = progressModal(t('mv_magic_working'));
  try {
    const pace = st.pace;
    const segLen = pace === 'fast' ? 2.5 : pace === 'slow' ? 6.5 : 4;
    const photoDur = pace === 'fast' ? 2.2 : pace === 'slow' ? 4.5 : 3.2;
    const its = [];
    for (const it of media) {
      if (it.kind === 'video' && !it.duration) { const md = await probe(it.path); its.push({ ...it, duration: md.duration }); } else its.push({ ...it });
      its.at(-1).date = it.mtime || it.date || 0;
    }
    const vids = its.filter((x) => x.kind === 'video'), photos = its.filter((x) => x.kind === 'photo');
    // quanto tempo cada vídeo ganha
    const target = st.length || 0;
    const photoTotal = photos.length * photoDur;
    const vidBudget = target ? Math.max(segLen * vids.length, target - photoTotal) : 0;
    const totalSrc = vids.reduce((a, v) => a + Math.max(0.5, (v.out || v.duration || 0) - (v.in || 0)), 0) || 1;
    let pDur = photoDur;
    if (target && !vids.length && photos.length) pDur = M.clamp(target / photos.length, 1.2, 12);
    for (let i = 0; i < vids.length && !prog.cancelled; i++) {
      const v = vids[i];
      const from = v.in || 0, to = v.out || v.duration || 0;
      const srcLen = Math.max(0.5, to - from);
      const share = target ? (vidBudget * srcLen) / totalSrc : Math.min(srcLen, segLen * (pace === 'slow' ? 3 : 2));
      const n = Math.max(1, Math.round(share / segLen));
      prog.set(i / Math.max(1, vids.length) * 0.8, `${t('mv_analyzing')} ${i + 1}/${vids.length} · ${v.name}`);
      let segs = null;
      if (st.silence) {
        try { const an = await AN.analyze(v.path); segs = AN.soundRanges(an, from, to); } catch { /* segue */ }
      }
      if (st.best && srcLen > segLen * 1.3) {
        try {
          const hl = await AN.highlights(v.path, from, to, { segLen, count: n, onProgress: (k) => prog.set((i + k) / Math.max(1, vids.length) * 0.8) });
          // com pausas removidas: mantém só a parte com som de cada destaque
          segs = segs ? hl.flatMap(([a, b]) => segs.filter(([c, d]) => d > a && c < b).map(([c, d]) => [Math.max(a, c), Math.min(b, d)])).filter(([a, b]) => b - a > 0.6) : hl;
        } catch (err) { console.warn('highlights', err); }
      }
      if (!segs || !segs.length) segs = [[from, Math.min(to, from + (target ? Math.max(segLen, share) : Math.min(srcLen, segLen * 2)))]];
      v.segments = segs;
    }
    if (prog.cancelled) return;
    prog.set(0.85, t('mv_magic_building'));
    const sorted = st.src === 'timeline' ? its.map((x, i) => ({ ...x, date: i })) : its;
    const proj = M.magicMovie(sorted, { title: st.titles ? st.title : '', subtitle: st.subtitle, ending: st.titles ? st.ending : '', theme: st.theme, pace, aspect: st.aspect, photoDur: pDur });
    proj.name = st.title || S.p.name;
    proj.duck = true;
    // música: escolhida, automática (biblioteca ou trilha do tema) ou nenhuma
    let music = st.music;
    if (music === 'auto') {
      const th = M.THEMES[st.theme] || M.THEMES.simple;
      try {
        const dir = await soundDir();
        const sep = dir.includes('\\') && !dir.includes('/') ? '\\' : '/';
        const id = th.sound || 'pop';
        const dur = Math.min(600, Math.max(10, Math.ceil(M.totalLength(proj) + 2)));
        let file = `${dir}${sep}trilha-${id}-${dur}s.wav`;
        if (!(await P().fs.exists?.(file).catch(() => false))) {
          prog.set(0.9, t('mv_snd_making'));
          const buf = await SND.render('bed', id, dur);
          const dest = await P().fs.write(file, SND.toWav(buf));
          if (typeof dest === 'string' && dest) file = dest;
        }
        music = file;
      } catch (err) { console.warn('auto music', err); music = ''; }
    }
    if (music) { const a = await makeAudioFrom({ path: music, name: st.music === 'auto' ? t(`mv_bed_${(M.THEMES[st.theme] || {}).sound || 'pop'}`) : baseName(music) }, 'music', 0); proj.audio.push(a); M.fitAudio(proj, a); }
    const keepAudio = st.src === 'timeline' ? S.p.audio.filter((a) => a.kind !== 'music') : [];
    proj.audio.push(...keepAudio);
    proj.overlays = st.src === 'timeline' ? (S.p.overlays || []) : [];
    proj.markers = st.src === 'timeline' ? (S.p.markers || []) : [];
    commit((p) => { Object.assign(p, proj); });
    S.ui.name.value = S.p.name;
    S.t = 0; S.sel = null;
    resizeStage(); renderLib(); renderInspector();
    prog.close();
    const mus = S.p.audio.find((a) => a.kind === 'music');
    if (st.beat && mus) { S.undo.pop(); await cutToBeat(mus); }
    // formato diferente da maioria das mídias: acompanha o assunto
    if (st.follow) {
      const landscape = (M.ASPECTS[st.aspect] || [16, 9])[0] >= (M.ASPECTS[st.aspect] || [16, 9])[1];
      const metas = await Promise.all(S.p.clips.filter((c) => c.kind === 'video').slice(0, 6).map((c) => probe(c.path).catch(() => ({}))));
      const mism = metas.some((md) => md.w && md.h && (md.w >= md.h) !== landscape);
      if (mism) { S.undo.pop(); await reframeAll(); }
    }
    toast(t('mv_magic_done_n', S.p.clips.length, fmtT(M.totalLength(S.p))), 'ok', 7000, [{ label: t('undo'), onClick: undo }]);
    setTimeout(() => play(), 250);
  } catch (err) {
    console.error(err);
    toast(t('mv_magic_fail'), 'warn', 6000);
  } finally { prog.close(); }
}

// ---------- Exportar ----------
function recorderMimes() {
  const all = [
    { mime: 'video/mp4;codecs=avc1.640028,mp4a.40.2', ext: 'mp4' },
    { mime: 'video/mp4;codecs=avc1.42E01E,mp4a.40.2', ext: 'mp4' },
    { mime: 'video/mp4', ext: 'mp4' },
    { mime: 'video/webm;codecs=vp9,opus', ext: 'webm' },
    { mime: 'video/webm;codecs=vp8,opus', ext: 'webm' },
    { mime: 'video/webm', ext: 'webm' },
  ];
  return typeof MediaRecorder === 'undefined' ? [] : all.filter((c) => MediaRecorder.isTypeSupported(c.mime));
}

async function exportDialog() {
  if (!S.p.clips.length) { toast(t('mv_export_empty'), 'info'); return; }
  const mimes = recorderMimes();
  if (!mimes.length) { toast(t('vid_export_unsupported'), 'warn'); return; }
  pause();
  // No computador, o filme sai em MP4 H.264 (abre em qualquer aparelho).
  const universal = !!(await P().convert?.can?.().catch(() => false)) && !!P().convert?.movieMp4;
  const st = { res: 1080, fps: 30, quality: 'high', fmt: universal ? 'mp4' : mimes[0].ext, universal };
  const fmts = universal ? ['mp4', 'webm'] : [...new Set(mimes.map((m) => m.ext))];
  const total = M.totalLength(S.p);
  const info = h('div', { class: 'mv-exp-info muted small' });
  const upd = () => { const o = M.outputSize(S.p.aspect, st.res); const mb = ((bitrate(st) / 8) * total) / 1e6 + total * 0.02; info.textContent = `${o.w}×${o.h} · ${st.fps} fps · ${fmtT(total)} · ≈ ${mb.toFixed(0)} MB`; };
  upd();
  const m = modal({
    title: t('mv_export'), kicker: S.p.name || t('mv_untitled'),
    body: h('div', { class: 'col gap' },
      field(t('mv_resolution'), segmented([480, 720, 1080, 1440].map((v) => ({ value: v, label: `${v}p` })), st.res, (v) => { st.res = v; upd(); })),
      field(t('mv_fps'), segmented([24, 30, 60].map((v) => ({ value: v, label: `${v}` })), st.fps, (v) => { st.fps = v; upd(); })),
      field(t('mv_quality'), segmented(['normal', 'high', 'max'].map((v) => ({ value: v, label: t(`mv_q_${v}`) })), st.quality, (v) => { st.quality = v; upd(); })),
      fmts.length > 1 ? field(t('mv_file_format'), segmented(fmts.map((f) => ({ value: f, label: f === 'mp4' && universal ? t('mv_fmt_mp4') : f.toUpperCase() })), st.fmt, (v) => { st.fmt = v; })) : null,
      info,
      h('p', { class: 'muted small' }, t('mv_export_hint'))),
    footer: [btn(t('cancel'), '', () => m.close(), 'ghost'), btn(t('mv_export_go'), 'download', () => {
      m.close();
      const finish = st.universal && st.fmt === 'mp4';
      const rec = finish ? (mimes.find((x) => x.mime.includes('avc1')) || mimes.find((x) => x.ext === 'webm') || mimes[0]) : (mimes.find((x) => x.ext === st.fmt) || mimes[0]);
      runExport(st, rec, null, finish && !rec.mime.includes('avc1'));
    }, 'primary')],
  });
}
function bitrate(st) {
  const px = M.outputSize(S.p.aspect, st.res);
  const k = st.quality === 'max' ? 0.2 : st.quality === 'high' ? 0.12 : 0.07;
  return Math.round(px.w * px.h * st.fps * k);
}

async function runExport(st, mime, fixedDest, finishMp4 = false) {
  const safe = (S.p.name || t('mv_untitled')).replace(/[\\/:*?"<>|]+/g, '').trim() || 'filme';
  const firstPath = S.p.clips.find((c) => c.path)?.path || '';
  const dir = firstPath ? firstPath.replace(/[^/\\]+$/, '') : '';
  const outExt = finishMp4 ? 'mp4' : mime.ext;
  const dest = fixedDest || await P().fs.save({ title: t('mv_export'), defaultPath: `${dir}${safe}.${outExt}`, filters: [{ name: outExt.toUpperCase(), extensions: [outExt] }] });
  if (!dest) return;
  const out = M.outputSize(S.p.aspect, st.res);
  const prevW = S.canvas.width, prevH = S.canvas.height;
  S.canvas.width = out.w; S.canvas.height = out.h;
  const ac = audioCtx();
  await ac?.resume?.();
  const stream = S.canvas.captureStream(st.fps);
  let dst = null;
  if (ac) { dst = ac.createMediaStreamDestination(); S.master.connect(dst); for (const tr of dst.stream.getAudioTracks()) stream.addTrack(tr); S.speaker.gain.value = 0.0001; }
  for (const c of S.p.clips) if (c.kind === 'video') routeEl(videoEl(c));
  for (const a of S.p.audio) routeEl(audioEl(a));
  const chunks = [];
  const rec = new MediaRecorder(stream, { mimeType: mime.mime, videoBitsPerSecond: bitrate(st), audioBitsPerSecond: 192000 });
  rec.ondataavailable = (e) => { if (e.data?.size) chunks.push(e.data); };
  const stopped = new Promise((r) => { rec.onstop = r; });
  const total = M.totalLength(S.p);
  const ov = h('div', { class: 'mv-exporting' },
    h('div', { class: 'mv-exp-card' },
      h('div', { class: 'mv-exp-ico' }, iconEl('film', 26)),
      h('b', {}, t('mv_exporting')),
      h('small', { class: 'muted' }, `${out.w}×${out.h} · ${st.fps} fps · ${finishMp4 ? 'MP4 H.264' : mime.ext.toUpperCase()}`),
      h('div', { class: 'mv-exp-bar' }, h('i', {})),
      h('span', { class: 'mv-exp-pct' }, '0%'),
      btn(t('cancel'), 'x', () => { cancelled = true; S.export?.finish(); }, 'ghost sm')));
  let cancelled = false;
  S.root.append(ov);
  S.root.classList.add('is-exporting');
  const barI = ov.querySelector('.mv-exp-bar i'), pct = ov.querySelector('.mv-exp-pct');
  const started = performance.now();
  await new Promise((resolve) => {
    S.export = {
      end: total,
      progress: (f) => {
        barI.style.width = `${(f * 100).toFixed(1)}%`;
        const el = (performance.now() - started) / 1000;
        const rem = f > 0.02 ? el / f - el : 0;
        pct.textContent = `${Math.round(f * 100)}%${rem > 1 ? ` · ${t('mv_remaining', fmtT(rem).replace(/\.\d$/, ''))}` : ''}`;
      },
      abort: () => { cancelled = true; S.export.finish(); },
      finish: () => { if (!S.export) return; S.export = null; pause(); resolve(); },
    };
    S.t = 0;
    syncMedia(0, false);
    setTimeout(() => { rec.start(500); play(); }, 600);
  });
  try { if (rec.state !== 'inactive') rec.stop(); } catch { /* ok */ }
  await Promise.race([stopped, new Promise((r) => setTimeout(r, 5000))]);
  if (dst) { try { S.master.disconnect(dst); } catch { /* ok */ } S.speaker.gain.value = 1; }
  for (const tr of stream.getTracks()) { if (tr.kind === 'video') tr.stop(); }
  const cleanup = () => { ov.remove(); S.root.classList.remove('is-exporting'); S.canvas.width = prevW; S.canvas.height = prevH; resizeStage(); };
  if (cancelled) { cleanup(); toast(t('mv_export_cancelled'), 'info'); return; }
  try {
    const blob = new Blob(chunks, { type: mime.mime });
    const bytes = new Uint8Array(await blob.arrayBuffer());
    if (finishMp4) {
      ov.querySelector('b').textContent = t('mv_finishing');
      barI.style.width = '0%'; pct.textContent = '';
      const off = P().convert.onProgress?.((d) => { if (d?.input === dest) { barI.style.width = `${(d.p * 100).toFixed(1)}%`; pct.textContent = `${Math.round(d.p * 100)}%`; } });
      const r = await P().convert.movieMp4({ bytes, ext: mime.ext }, { output: dest, fps: st.fps, quality: st.quality, duration: total });
      off?.();
      if (!r?.ok) await P().fs.write(dest.replace(/\.mp4$/i, `.${mime.ext}`), bytes);
    } else await P().fs.write(dest, bytes);
    cleanup();
    toast(t('mv_export_ok'), 'ok', 6000, [
      { label: t('mv_show_file'), onClick: () => P().shell?.showItem?.(dest) || P().fs.reveal?.(dest) },
    ]);
    S.hooks.onSaved?.(dest);
  } catch (err) {
    cleanup();
    toast(err?.message || t('vid_export_fail'), 'error');
  }
}

async function snapshotFrame() {
  if (!S.p.clips.length) return;
  pause();
  const out = M.outputSize(S.p.aspect, 1080);
  const c = canvas2(out.w, out.h);
  renderFrame(c.getContext('2d'), out.w, out.h, S.t);
  const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.94));
  const firstPath = S.p.clips.find((x) => x.path)?.path || '';
  const dir = firstPath ? firstPath.replace(/[^/\\]+$/, '') : '';
  const dest = await P().fs.save({ title: t('mv_snapshot'), defaultPath: `${dir}${(S.p.name || 'quadro').replace(/[\\/:*?"<>|]+/g, '')}-${fmtT(S.t).replace(/[:.]/g, '')}.jpg`, filters: [{ name: 'JPEG', extensions: ['jpg'] }] });
  if (!dest) return;
  await P().fs.write(dest, new Uint8Array(await blob.arrayBuffer()));
  toast(t('mv_snapshot_ok'), 'ok');
  S.hooks.onSaved?.(dest);
}

// Para testes automatizados e o Assistente
export const movieState = () => S;
export const movieApi = { addOverlay, applyTemplate, addMarker, setDrawMode, setKeyCap, exportTo: (dest, st = { res: 480, fps: 30, quality: 'normal' }, finish = false) => runExport(st, finish ? recorderMimes().find((m) => m.ext === 'webm') : (recorderMimes().find((m) => dest.endsWith(m.ext)) || recorderMimes()[0]), dest, finish), play, pause, seek, splitHere, addItems, addTitleCard, commit, magicDialog, exportDialog, select, undo, redo, applyLayout, setTool, removeSilences, autoSync, cutToBeat, reframeAll, runMagic, addAudio: async (it, kind, start) => { const a = await makeAudioFrom(it, kind, start); commit((p) => { p.audio.push(a); }); return a; } };

// =====================================================================
// Elementos sobre o vídeo, modelos prontos, desenho, captura de teclas e marcadores
// =====================================================================
function addOverlay(kind, props = {}, { at = S.t, select: doSelect = true } = {}) {
  const clean = Object.fromEntries(Object.entries(props).filter(([, v]) => v !== undefined));
  const o = FX.makeOverlay(kind, clean, at);
  const total = M.totalLength(S.p);
  if (total > 0 && o.start + o.len > total && kind !== 'frame') o.start = Math.max(0, Math.min(o.start, total - 0.5));
  commit((p) => { (p.overlays || (p.overlays = [])).push(o); });
  if (doSelect) { S.sel = { type: 'ov', id: o.id }; renderTimeline(); renderInspector(); }
  requestRender();
  return o;
}

// Cartão com a prévia desenhada do próprio elemento.
function previewCard(o, label, onClick, cls = '') {
  const W = cls === 'tpl' ? 320 : 160, H = cls === 'tpl' ? 180 : 90;
  const cv = h('canvas', { class: 'mv-el-cv', width: W, height: H });
  const draw = (local) => {
    const x = cv.getContext('2d');
    x.clearRect(0, 0, W, H);
    const g = x.createLinearGradient(0, 0, W, H); g.addColorStop(0, '#2a2f45'); g.addColorStop(1, '#151826');
    x.fillStyle = g; x.fillRect(0, 0, W, H);
    try {
      // Modelo: todos os elementos ativos naquele instante; elemento solto: ele mesmo.
      if (Array.isArray(o)) for (const q of FX.overlaysAt(o, local)) FX.drawOverlay(x, W, H, q, local - q.start, cv, () => draw(local));
      else FX.drawOverlay(x, W, H, { ...o, start: 0, len: Math.max(o.len, 3) }, local, cv, () => draw(local));
    } catch { /* prévia */ }
  };
  const span = Array.isArray(o) ? Math.min(6, Math.max(3, ...o.map((q) => q.start + q.len))) : (o.len || 3);
  const rest = Array.isArray(o) ? Math.min(2.2, span * 0.4) : Math.min(1.2, span / 2);
  draw(rest);
  let raf = 0;
  const card = h('button', { class: `mv-el-card ${cls}`, type: 'button', title: label, onclick: onClick }, cv, label ? h('span', { class: 'ellipsis' }, label) : null);
  card.addEventListener('pointerenter', () => {
    const t0 = performance.now();
    const go = (now) => { if (!card.isConnected) return; draw(((now - t0) / 1000) % Math.max(2, span)); raf = requestAnimationFrame(go); };
    raf = requestAnimationFrame(go);
  });
  card.addEventListener('pointerleave', () => { cancelAnimationFrame(raf); draw(rest); });
  return card;
}

function libElements(body) {
  const sec = (title) => body.append(h('div', { class: 'mv-lib-sub' }, title));
  body.append(h('p', { class: 'muted small mv-pad' }, t('mv_el_hint')));
  // ferramentas
  body.append(h('div', { class: 'mv-lib-actions' },
    btn(t('mv_draw'), 'pen', () => setDrawMode(true), `ghost sm ${S.drawMode ? 'on' : ''}`),
    btn(t('mv_keycap'), 'keyboard', () => setKeyCap(true), `ghost sm ${S.keyCap ? 'on' : ''}`),
    btn(t('mv_el_progress'), 'activity', () => addOverlay('progress', { whole: true, len: Math.max(2, M.totalLength(S.p)) }, { at: 0 }), 'ghost sm')));
  if (S.drawMode) {
    // Pincel do desenho livre: cor e grossura do traço.
    const prevDot = h('span', { class: 'mv-brush-dot' });
    const upd = () => { const d = Math.max(3, Math.round((S.drawWidth || 0.012) * 600)); Object.assign(prevDot.style, { width: `${d}px`, height: `${d}px`, background: S.drawColor || '#ff3b30', opacity: S.drawMarker ? 0.45 : 1 }); };
    upd();
    body.append(h('div', { class: 'mv-brush mv-pad col gap-sm' },
      h('div', { class: 'row gap-sm' }, h('b', { class: 'grow small' }, t('mv_brush')), prevDot),
      field(t('mv_color'), h('input', { type: 'color', class: 'mv-color', value: S.drawColor || '#ff3b30', oninput: (e) => { S.drawColor = e.target.value; upd(); } })),
      slider({ label: t('mv_stroke'), min: 0.002, max: 0.08, step: 0.001, value: S.drawWidth || 0.012, format: (v) => `${Math.round(v * 1000)}`, onInput: (v) => { S.drawWidth = v; upd(); } }),
      toggle(t('mv_marker_pen'), !!S.drawMarker, (v) => { S.drawMarker = v; upd(); })));
  }
  sec(t('mv_el_emojis'));
  body.append(h('div', { class: 'mv-emoji-grid' }, FX.EMOJIS.map((em) => h('button', { class: 'mv-emoji', type: 'button', title: em, onclick: () => addOverlay('emoji', { emoji: em }) }, em))));
  sec(t('mv_el_icons'));
  body.append(h('div', { class: 'mv-icon-grid' }, FX.ICON_STICKERS.map((ic) => h('button', { class: 'mv-iconst', type: 'button', title: ic, onclick: () => addOverlay('icon', { icon: ic }) }, iconEl(ic, 20)))));
  sec(t('mv_el_cursors'));
  const cg = h('div', { class: 'mv-el-grid' });
  for (const pr of FX.CURSOR_PRESETS) {
    const { id, ...props } = pr;
    const demo = { ...props, x: props.kf ? undefined : 0.42, y: props.kf ? undefined : 0.42, size: 0.2, animIn: 'none', animOut: 'none', ...(props.kf ? { kf: props.kf.map((k) => ({ ...k })) } : {}) };
    cg.append(previewCard(FX.makeOverlay('cursor', Object.fromEntries(Object.entries(demo).filter(([, v]) => v !== undefined))), t(`mv_cur_${id}`), () => addOverlay('cursor', { ...props, kf: props.kf ? props.kf.map((k) => ({ ...k })) : [], clicks: props.clicks ? [...props.clicks] : [1] })));
  }
  body.append(cg);
  sec(t('mv_el_social'));
  const sg = h('div', { class: 'mv-el-grid' });
  for (const so of FX.SOCIAL) sg.append(previewCard(FX.makeOverlay('social', { social: so.id, y: 0.5, size: 0.16, loop: 'none', animIn: 'none' }), t(`mv_so_${so.id}`), () => addOverlay('social', { social: so.id, text: t(`mv_sox_${so.id}`) })));
  body.append(sg);
  sec(t('mv_el_shapes'));
  const shg = h('div', { class: 'mv-el-grid' });
  for (const sh of FX.SHAPES) shg.append(previewCard(FX.makeOverlay('shape', { shape: sh, w: 0.5, h: 0.45, animIn: 'none', color: sh === 'highlight' ? '#ffd60a' : '#ff3b30', fill: sh === 'speech' || sh === 'star' || sh === 'heart' || sh === 'burst' }), t(`mv_sh_${sh}`), () => addOverlay('shape', { shape: sh, color: sh === 'highlight' ? '#ffd60a' : '#ff3b30', fill: ['speech', 'star', 'heart', 'burst'].includes(sh), w: sh === 'line' || sh === 'arrow' ? 0.3 : 0.28, h: sh === 'line' || sh === 'arrow' ? 0.06 : 0.22 })));
  body.append(shg);
  sec(t('mv_el_frames'));
  const fg = h('div', { class: 'mv-el-grid' });
  const frText = (f) => (FX.FRAME_TEXT[f] ? { text: t(FX.FRAME_TEXT[f]), ...(f === 'breaking' ? { text2: t('mv_frt_breaking2'), text3: t('mv_frt_breaking3') } : {}) } : {});
  for (const f of FX.FRAMES) fg.append(previewCard(FX.makeOverlay('frame', { frame: f, animIn: 'none', ...frText(f) }), t(`mv_fr_${f}`), () => addOverlay('frame', { frame: f, len: Math.max(3, Math.min(8, M.totalLength(S.p) - S.t || 6)), ...frText(f) })));
  body.append(fg);
  sec(t('mv_el_keys'));
  body.append(h('div', { class: 'mv-chips' }, ['Ctrl + C', 'Ctrl + V', 'Ctrl + Z', 'Ctrl + S', 'Alt + Tab', '⌘ + Space', 'Ctrl + Shift + P', 'Enter', 'Esc'].map((k) => h('button', { class: 'chip', type: 'button', onclick: () => addOverlay('keys', { keys: k, len: 2 }) }, k))));
}

function libTemplates(body) {
  body.append(h('p', { class: 'muted small mv-pad' }, t('mv_tpl_hint')));
  const grid = h('div', { class: 'mv-el-grid tpl' });
  for (const cat of FX.TEMPLATE_CATS) {
    const tp = FX.templateFor(cat, { title: S.p.name || '' });
    const card = previewCard(tp.overlays, t(`mv_tpl_${cat}`), () => applyTemplate(cat), 'tpl');
    grid.append(card);
  }
  body.append(grid);
}

function applyTemplate(cat) {
  const tp = FX.templateFor(cat, { title: S.p.name || '' });
  const at = S.p.overlays?.length ? S.t : 0;
  const aspectBefore = S.p.aspect;
  commit((p) => {
    const pr = tp.project || {};
    for (const k of ['look', 'letterbox', 'vignette', 'grain']) if (pr[k] !== undefined) p[k] = pr[k];
    if (pr.aspect && !p.clips.length) p.aspect = pr.aspect;
    p.overlays = p.overlays || [];
    for (const o of tp.overlays) p.overlays.push({ ...o, id: FX.ouid(), start: o.start + at });
  });
  if (S.p.aspect !== aspectBefore) resizeStage();
  if (tp.project?.aspect && tp.project.aspect !== S.p.aspect) toast(t('mv_tpl_aspect', tp.project.aspect), 'info', 5000, [{ label: t('apply'), onClick: () => { commit((p) => { p.aspect = tp.project.aspect; }); resizeStage(); } }]);
  else toast(t('mv_tpl_applied', t(`mv_tpl_${cat}`)), 'ok', 6000, [
    ...(tp.sound && SND.BEDS.includes(tp.sound) ? [{ label: t('mv_add_bed'), onClick: () => addSound('bed', tp.sound) }] : []),
    { label: t('undo'), onClick: undo }]);
  seek(at);
}

// ---------- Inspetor do elemento ----------
const KF_KEYS = ['x', 'y', 'scale', 'rot', 'opacity'];
function ovLocal(o) { return M.clamp(S.t - o.start, 0, o.len); }
// Mudar posição/escala/rotação/opacidade: com quadros-chave (ou "animar automaticamente") grava no tempo atual.
function setOvProp(o, k, v) {
  if (KF_KEYS.includes(k) && (o.kf?.length || (S.autoKey !== false && ovLocal(o) > 0.05))) FX.setKeyframe(o, ovLocal(o), { [k]: v });
  else o[k] = v;
}
function inspOverlay(I, o) {
  const sl = (opt) => { const r = slider({ ...opt, onInput: (v) => { opt.onInput(v); requestRender(); renderTimelineSoon(); } }); r.input.addEventListener('pointerdown', once); r.input.addEventListener('keydown', once); return r; };
  const kv = FX.kfValues(o, ovLocal(o));
  const txt = (key, label, multi = false) => field(label, h(multi ? 'textarea' : 'input', { class: 'text', rows: multi ? 2 : undefined, value: o[key] || '', onfocus: once, oninput: (e) => { o[key] = e.target.value; requestRender(); changed(true); } }, multi ? (o[key] || '') : undefined));
  const color = (key, label) => field(label, h('input', { type: 'color', class: 'mv-color', value: /^#[0-9a-f]{6}$/i.test(o[key] || '') ? o[key] : '#ffffff', onfocus: once, oninput: (e) => { o[key] = e.target.value; requestRender(); }, onchange: () => changed(true) }));
  const pick = (key, label, list, prefix) => field(label, h('select', { class: 'sel', onchange: (e) => commit(() => { o[key] = e.target.value; }) }, list.map((v) => h('option', { value: v, selected: o[key] === v }, t(`${prefix}${v}`)))));
  const parts = [h('div', { class: 'mv-insp-head' },
    h('span', { class: 'mv-kind k-ov' }, o.kind === 'emoji' ? h('span', { class: 'mv-emo' }, o.emoji) : iconEl(OV_ICON[o.kind] || 'sticker', 16)),
    h('div', { class: 'min0 grow' }, h('b', { class: 'ellipsis' }, ovLabel(o)), h('small', { class: 'muted' }, `${t(`mv_ok_${o.kind}`)} · ${fmtT(o.start)} → ${fmtT(o.start + o.len)}`)),
    iconBtn('x', t('mv_deselect'), () => select(null)))];

  const content = [];
  if (o.kind === 'text') {
    content.push(txt('text', t('mv_text'), true));
    if ('sub' in o) content.push(txt('sub', t('mv_subtext')));
    if ('tag' in o) content.push(txt('tag', t('mv_tag')));
    if (o.style === 'counter') content.push(sl({ label: t('mv_count_to'), min: 0, max: 10000, step: 1, value: o.to ?? 100, onInput: (v) => { o.to = v; } }));
    if (o.style === 'timer') content.push(sl({ label: t('mv_count_from'), min: 1, max: 600, step: 1, value: o.from ?? 10, onInput: (v) => { o.from = v; } }));
    if (o.style === 'score') content.push(txt('text2', t('mv_team2')), txt('s1', t('mv_score1')), txt('s2', t('mv_score2')));
    content.push(pick('font', t('mv_font'), Object.keys(FX.FONTS), 'mv_font_'), color('color', t('mv_color')));
    if (o.accent) content.push(color('accent', t('mv_accent')));
    content.push(sl({ label: t('mv_size'), min: 0.02, max: 0.3, step: 0.005, value: o.size, format: (v) => `${Math.round(v * 100)}`, onInput: (v) => { o.size = v; } }));
  } else if (o.kind === 'emoji') {
    content.push(txt('emoji', t('mv_ok_emoji')), sl({ label: t('mv_size'), min: 0.04, max: 0.6, step: 0.01, value: o.size, format: (v) => `${Math.round(v * 100)}`, onInput: (v) => { o.size = v; } }));
  } else if (o.kind === 'icon') {
    content.push(field(t('mv_ok_icon'), h('div', { class: 'mv-icon-grid sm' }, FX.ICON_STICKERS.map((ic) => h('button', { class: `mv-iconst ${o.icon === ic ? 'on' : ''}`, type: 'button', onclick: () => commit(() => { o.icon = ic; }) }, iconEl(ic, 16))))),
      color('color', t('mv_color')), color('bg', t('mv_background')),
      sl({ label: t('mv_size'), min: 0.04, max: 0.5, step: 0.01, value: o.size, format: (v) => `${Math.round(v * 100)}`, onInput: (v) => { o.size = v; } }));
  } else if (o.kind === 'social') {
    content.push(pick('social', t('mv_ok_social'), FX.SOCIAL.map((x) => x.id), 'mv_so_'), txt('text', t('mv_text')),
      sl({ label: t('mv_size'), min: 0.03, max: 0.2, step: 0.005, value: o.size, format: (v) => `${Math.round(v * 100)}`, onInput: (v) => { o.size = v; } }));
  } else if (o.kind === 'shape') {
    content.push(pick('shape', t('mv_ok_shape'), FX.SHAPES, 'mv_sh_'), color('color', t('mv_color')),
      toggle(t('mv_fill'), !!o.fill, (v) => commit(() => { o.fill = v; }, { quiet: true })),
      ['rect', 'roundrect', 'ellipse', 'arrow', 'line', 'star'].includes(o.shape) ? sl({ label: t('mv_border_w'), min: 0.002, max: 0.06, step: 0.001, value: o.stroke ?? 0.012, format: (v) => `${Math.round(v * 1000)}`, onInput: (v) => { o.stroke = v; } }) : null,
      sl({ label: t('mv_width'), min: 0.02, max: 1, step: 0.01, value: o.w, format: (v) => `${Math.round(v * 100)}%`, onInput: (v) => { o.w = v; } }),
      sl({ label: t('mv_height'), min: 0.02, max: 1, step: 0.01, value: o.h, format: (v) => `${Math.round(v * 100)}%`, onInput: (v) => { o.h = v; } }));
  } else if (o.kind === 'keys') {
    content.push(txt('keys', t('mv_ok_keys')), sl({ label: t('mv_size'), min: 0.03, max: 0.2, step: 0.005, value: o.size, format: (v) => `${Math.round(v * 100)}`, onInput: (v) => { o.size = v; } }));
  } else if (o.kind === 'frame') {
    content.push(pick('frame', t('mv_ok_frame'), FX.FRAMES, 'mv_fr_'), color('color', t('mv_color')));
    if (o.frame in FX.FRAME_TEXT) content.push(txt('text', t('mv_text')));
    if (o.frame === 'breaking') content.push(txt('text2', t('mv_headline')), txt('text3', t('mv_ticker')));
  } else if (o.kind === 'draw') {
    content.push(color('color', t('mv_color')), sl({ label: t('mv_stroke'), min: 0.002, max: 0.08, step: 0.001, value: o.width, format: (v) => `${Math.round(v * 1000)}`, onInput: (v) => { o.width = v; } }),
      toggle(t('mv_marker_pen'), !!o.marker, (v) => commit(() => { o.marker = v; }, { quiet: true })));
  } else if (o.kind === 'progress') {
    content.push(
      toggle(t('mv_pg_whole'), o.whole === true, (v) => commit(() => { o.whole = v; if (!v) { o.start = S.t; o.len = Math.max(1, M.totalLength(S.p) - S.t); } }, { quiet: true }), t('mv_pg_whole_hint')),
      color('color', t('mv_color')), color('bg', t('mv_background')),
      sl({ label: t('mv_pg_thick'), min: 0.003, max: 0.1, step: 0.001, value: o.h, format: (v) => `${Math.round(v * 1000) / 10}%`, onInput: (v) => { o.h = v; } }),
      sl({ label: t('mv_pg_len'), min: 0.1, max: 1, step: 0.01, value: o.w ?? 1, format: (v) => `${Math.round(v * 100)}%`, onInput: (v) => { o.w = v; } }),
      field(t('mv_pg_pos'), segmented([{ value: 'top', label: t('mv_pg_top') }, { value: 'bottom', label: t('mv_pg_bottom') }, { value: 'center', label: t('mv_pg_center') }],
        o.y < 0.2 ? 'top' : o.y > 0.8 ? 'bottom' : 'center', (v) => commit(() => { const m = (o.h || 0.012) / 2 + (o.w < 1 ? 0.03 : 0.002); o.y = v === 'top' ? m : v === 'bottom' ? 1 - m : 0.5; }), 'sm')),
      sl({ label: 'Y', min: 0, max: 1, step: 0.005, value: o.y, format: (v) => `${Math.round(v * 100)}%`, onInput: (v) => { o.y = v; } }),
      toggle(t('mv_pg_round'), !!o.round, (v) => commit(() => { o.round = v; }, { quiet: true })),
      toggle(t('mv_pg_label'), !!o.label, (v) => commit(() => { o.label = v; }, { quiet: true })));
  } else if (o.kind === 'cursor') {
    const clicks = o.clicks || (o.clicks = []);
    content.push(pick('cursor', t('mv_ok_cursor'), FX.CURSORS, 'mv_curk_'),
      pick('click', t('mv_click_fx'), FX.CLICK_FX, 'mv_ck_'),
      toggle(t('mv_cur_halo_t'), !!o.halo, (v) => commit(() => { o.halo = v; }, { quiet: true })),
      color('accent', t('mv_click_color')),
      o.cursor !== 'arrowDark' && o.cursor !== 'touch' ? color('color', t('mv_color')) : null,
      sl({ label: t('mv_size'), min: 0.02, max: 0.2, step: 0.005, value: o.size, format: (v) => `${Math.round(v * 100)}`, onInput: (v) => { o.size = v; } }),
      field(t('mv_clicks_at'), h('input', { class: 'text', value: clicks.map((c) => c.toFixed(2)).join(', '), placeholder: '1.0, 2.5', onfocus: once,
        onchange: (e) => commit(() => { o.clicks = e.target.value.split(/[;,\s]+/).map(Number).filter((v) => Number.isFinite(v) && v >= 0).sort((a, b) => a - b); }) })),
      h('div', { class: 'mv-insp-actions' },
        btn(t('mv_click_here'), 'pointer', () => commit(() => { o.clicks = [...clicks.filter((c) => Math.abs(c - ovLocal(o)) > 0.1), Math.round(ovLocal(o) * 100) / 100].sort((a, b) => a - b); if (o.click === 'none') o.click = 'ripple'; }), 'ghost sm'),
        clicks.length ? btn(t('mv_click_sound'), 'volume', async () => { for (const c of clicks) { await addSound('sfx', 'click', { at: o.start + c, quiet: true }); if (o.click === 'double') await addSound('sfx', 'click', { at: o.start + c + 0.22, quiet: true }); } toast(t('mv_click_sound_ok', clicks.length), 'ok'); select('ov', o.id); }, 'ghost sm') : null,
        clicks.length ? iconBtn('trash', t('mv_clicks_clear'), () => commit(() => { o.clicks = []; })) : null));
  }
  if (content.length) parts.push(section(t(`mv_ok_${o.kind}`), ...content));

  const total = Math.max(1, M.totalLength(S.p));
  parts.push(section(t('mv_timing'),
    sl({ label: t('mv_starts_at'), min: 0, max: total, step: 0.05, value: o.start, format: fmtT, onInput: (v) => { o.start = v; } }),
    sl({ label: t('mv_duration'), min: 0.3, max: Math.max(30, total), step: 0.05, value: o.len, format: (v) => `${v.toFixed(1)} s`, onInput: (v) => { o.len = v; } }),
    h('div', { class: 'mv-insp-actions' },
      btn(t('mv_start_playhead'), 'clock', () => commit(() => { o.start = S.t; }), 'ghost sm'),
      btn(t('mv_until_end'), 'skipForward', () => commit(() => { o.len = Math.max(0.3, M.totalLength(S.p) - o.start); }), 'ghost sm'))));

  if (!['frame', 'progress'].includes(o.kind)) {
    parts.push(section(t('mv_transform'),
      toggle(t('mv_autokey'), S.autoKey !== false, (v) => { S.autoKey = v; }, t('mv_autokey_hint')),
      sl({ label: 'X', min: -0.2, max: 1.2, step: 0.005, value: kv.x, format: (v) => `${Math.round(v * 100)}%`, onInput: (v) => setOvProp(o, 'x', v) }),
      sl({ label: 'Y', min: -0.2, max: 1.2, step: 0.005, value: kv.y, format: (v) => `${Math.round(v * 100)}%`, onInput: (v) => setOvProp(o, 'y', v) }),
      sl({ label: t('mv_scale'), min: 0.1, max: 5, step: 0.01, value: kv.scale, reset: 1, format: (v) => `${Math.round(v * 100)}%`, onInput: (v) => setOvProp(o, 'scale', v) }),
      sl({ label: t('mv_rotation'), min: -180, max: 180, step: 1, value: kv.rot, reset: 0, format: (v) => `${Math.round(v)}°`, onInput: (v) => setOvProp(o, 'rot', v) }),
      sl({ label: t('mv_opacity'), min: 0, max: 1, step: 0.01, value: kv.opacity, reset: 1, format: (v) => `${Math.round(v * 100)}%`, onInput: (v) => setOvProp(o, 'opacity', v) }),
      h('div', { class: 'mv-kf-row' },
        h('small', { class: 'muted grow' }, t('mv_kf_n', (o.kf || []).length)),
        iconBtn('chevronLeft', t('mv_kf_prev'), () => { const k = (o.kf || []).filter((q) => q.t < ovLocal(o) - 0.02).pop(); if (k) seek(o.start + k.t); }),
        btn(t('mv_kf_add'), 'plus', () => commit(() => FX.setKeyframe(o, ovLocal(o), {})), 'ghost sm'),
        iconBtn('chevronRight', t('mv_kf_next'), () => { const k = (o.kf || []).find((q) => q.t > ovLocal(o) + 0.02); if (k) seek(o.start + k.t); }),
        (o.kf || []).length ? iconBtn('trash', t('mv_kf_clear'), () => commit(() => { const v = FX.kfValues(o, ovLocal(o)); Object.assign(o, v); o.kf = []; })) : null)));
  }
  parts.push(section(t('mv_animation'),
    pick('animIn', t('mv_anim_in'), FX.ANIMS_IN, 'mv_an_'),
    pick('animOut', t('mv_anim_out'), FX.ANIMS_OUT, 'mv_an_'),
    pick('loop', t('mv_anim_loop'), FX.ANIMS_LOOP, 'mv_an_')));
  parts.push(h('div', { class: 'mv-insp-actions' },
    btn(t('duplicate'), 'copy', () => { const c = { ...JSON.parse(JSON.stringify(o)), id: FX.ouid(), start: o.start + 0.5 }; commit((p) => { p.overlays.push(c); }); select('ov', c.id); }, 'ghost sm'),
    iconBtn('arrowUp', t('mv_bring_front'), () => commit((p) => { p.overlays = [...p.overlays.filter((x) => x.id !== o.id), o]; })),
    iconBtn('chevronDown', t('mv_send_back'), () => commit((p) => { p.overlays = [o, ...p.overlays.filter((x) => x.id !== o.id)]; })),
    btn(t('delete'), 'trash', deleteSel, 'ghost sm danger')));
  I.replaceChildren(...parts.filter(Boolean));
}
const OV_ICON = { cursor: 'pointer', text: 'type', icon: 'star', social: 'share', shape: 'square', keys: 'keyboard', draw: 'pen', frame: 'image', progress: 'activity' };
function ovLabel(o) {
  if (o.kind === 'text') return String(o.text || (o.preset ? t(`mv_tp_${o.preset}`) : t('mv_ok_text'))).split('\n')[0].slice(0, 40);
  if (o.kind === 'emoji') return o.emoji;
  if (o.kind === 'keys') return o.keys;
  if (o.kind === 'social') return t(`mv_so_${o.social}`);
  if (o.kind === 'shape') return t(`mv_sh_${o.shape}`);
  if (o.kind === 'frame') return t(`mv_fr_${o.frame}`);
  return t(`mv_ok_${o.kind}`);
}
let tlSoon = 0;
function renderTimelineSoon() { cancelAnimationFrame(tlSoon); tlSoon = requestAnimationFrame(() => { if (S) { renderTimeline(); changed(true); } }); }

// ---------- Trilha de elementos ----------
function overlayTrack() {
  const ovs = S.p.overlays || [];
  // faixas sem sobreposição
  const lanes = [];
  const laneOf = new Map();
  for (const o of [...ovs].sort((a, b) => a.start - b.start)) {
    let li = lanes.findIndex((end) => end <= o.start + 0.001);
    if (li < 0) { li = lanes.length; lanes.push(0); }
    lanes[li] = o.start + o.len;
    laneOf.set(o.id, li);
  }
  const track = h('div', { class: 'mv-track mv-otrack', style: { height: `${Math.max(1, lanes.length) * 24 + 4}px` } });
  if (!ovs.length) {
    track.append(h('button', { class: 'mv-track-empty btnlike', type: 'button', onclick: () => { S.libTab = 'elements'; renderLib(); if (S.narrow) setSide('lib'); } }, iconEl('sticker', 14), t('mv_el_track_hint')));
    return track;
  }
  for (const o of ovs) {
    const on = isSel('ov', o.id);
    const el = h('div', {
      class: `mv-oclip k-${o.kind} ${on ? 'on' : ''}`, 'data-sel': `ov:${o.id}`, title: `${ovLabel(o)} · ${fmtT(o.len)}`,
      style: { left: `${o.start * S.pps}px`, width: `${Math.max(10, o.len * S.pps)}px`, top: `${laneOf.get(o.id) * 24 + 2}px` },
    },
    h('span', { class: 'mv-clip-lbl' }, o.kind === 'emoji' ? h('span', {}, o.emoji) : iconEl(OV_ICON[o.kind] || 'sticker', 11), h('span', { class: 'ellipsis' }, ovLabel(o))),
    ...(o.kf || []).map((k) => h('i', { class: 'mv-kf-dot', style: { left: `${k.t * S.pps}px` } })),
    h('span', { class: 'mv-h l', 'data-edge': 'start' }), h('span', { class: 'mv-h r', 'data-edge': 'end' }));
    el.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      select('ov', o.id);
      contextMenu(e.clientX, e.clientY, [
        { label: t('duplicate'), icon: 'copy', action: () => { const c = { ...JSON.parse(JSON.stringify(o)), id: FX.ouid(), start: o.start + o.len }; commit((p) => { p.overlays.push(c); }); } },
        { label: t('mv_start_playhead'), icon: 'clock', action: () => commit(() => { o.start = S.t; }) },
        { label: t('mv_anim_in'), icon: 'sparkles', sub: FX.ANIMS_IN.map((a) => ({ label: `${o.animIn === a ? '✓ ' : ''}${t(`mv_an_${a}`)}`, action: () => commit(() => { o.animIn = a; }) })) },
        { label: t('mv_anim_loop'), icon: 'refresh', sub: FX.ANIMS_LOOP.map((a) => ({ label: `${o.loop === a ? '✓ ' : ''}${t(`mv_an_${a}`)}`, action: () => commit(() => { o.loop = a; }) })) },
        '-',
        { label: t('delete'), icon: 'trash', danger: true, action: deleteSel },
      ]);
    });
    el.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      e.stopPropagation();
      if (e.ctrlKey || e.metaKey || e.shiftKey) { toggleSel('ov', o.id); return; }
      if (S.sel?.id !== o.id) select('ov', o.id);
      const edge = e.target.dataset?.edge;
      const x0 = e.clientX;
      const st0 = { start: o.start, len: o.len };
      let moved = false;
      const mv = (ev) => {
        if (!moved && Math.abs(ev.clientX - x0) < 4) return;
        if (!moved) { moved = true; once(); }
        const d = (ev.clientX - x0) / S.pps;
        const cur = (S.p.overlays || []).find((x) => x.id === o.id);
        if (!cur) return;
        if (edge === 'start') { const dd = M.clamp(d, -st0.start, st0.len - 0.3); cur.start = st0.start + dd; cur.len = st0.len - dd; } else if (edge === 'end') cur.len = Math.max(0.3, st0.len + d);
        else cur.start = Math.max(0, st0.start + d);
        renderTimeline();
        requestRender();
      };
      const up = () => { window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', up); if (moved) changed(); else seek(Math.max(S.t, o.start)); };
      window.addEventListener('pointermove', mv);
      window.addEventListener('pointerup', up);
    });
    track.append(el);
  }
  return track;
}

// ---------- Marcadores com nome ----------
const MARK_COLORS = ['#ffd60a', '#ff3b30', '#34c759', '#0a84ff', '#bf5af2', '#ff9f0a'];
function addMarker(tt = S.t, name = '') {
  const n = (S.p.markers || []).length;
  commit((p) => { (p.markers || (p.markers = [])).push({ t: tt, name: name || t('mv_marker_n', n + 1), color: MARK_COLORS[n % MARK_COLORS.length] }); p.markers.sort((a, b) => a.t - b.t); }, { quiet: true });
  toast(t('mv_marker_added', fmtT(tt)), 'ok', 1500, [{ label: t('undo'), onClick: undo }]);
}
function markerEl(m) {
  const el = h('button', {
    class: 'mv-marker', type: 'button', title: `${m.name} · ${fmtT(m.t)}`,
    style: { left: `${m.t * S.pps}px`, '--mc': m.color || '#ffd60a' },
  }, h('i', {}), h('span', { class: 'ellipsis' }, m.name));
  const idx = () => S.p.markers.findIndex((x) => x.t === m.t && x.name === m.name);
  const rename = async () => {
    const inp = h('input', { class: 'text', value: m.name });
    const md = modal({ title: t('mv_marker_rename'), body: inp, footer: [btn(t('cancel'), '', () => md.close(), 'ghost'), btn(t('save'), 'check', () => { const i = idx(); if (i >= 0) commit((p) => { p.markers[i].name = inp.value.trim() || p.markers[i].name; }, { quiet: true }); md.close(); }, 'primary')] });
    setTimeout(() => { inp.focus(); inp.select(); }, 30);
    inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') md.footer?.querySelector?.('.primary')?.click(); });
  };
  el.addEventListener('click', (e) => { e.stopPropagation(); seek(m.t); });
  el.addEventListener('dblclick', (e) => { e.stopPropagation(); rename(); });
  el.addEventListener('contextmenu', (e) => {
    e.preventDefault(); e.stopPropagation();
    contextMenu(e.clientX, e.clientY, [
      { label: t('mv_marker_rename'), icon: 'pen', action: rename },
      { label: t('mv_marker_color'), icon: 'palette', sub: MARK_COLORS.map((c) => ({ label: c, color: c, action: () => { const i = idx(); if (i >= 0) commit((p) => { p.markers[i].color = c; }, { quiet: true }); } })) },
      { label: t('mv_marker_here'), icon: 'clock', action: () => { const i = idx(); if (i >= 0) commit((p) => { p.markers[i].t = S.t; p.markers.sort((a, b) => a.t - b.t); }, { quiet: true }); } },
      '-',
      { label: t('delete'), icon: 'trash', danger: true, action: () => { const i = idx(); if (i >= 0) { commit((p) => { p.markers.splice(i, 1); }, { quiet: true }); toast(t('mv_marker_deleted'), 'info', 3000, [{ label: t('undo'), onClick: undo }]); } } },
      { label: t('mv_marker_clear'), icon: 'x', danger: true, action: () => { commit((p) => { p.markers = []; }, { quiet: true }); toast(t('mv_marker_deleted'), 'info', 3000, [{ label: t('undo'), onClick: undo }]); } },
    ]);
  });
  return el;
}

// ---------- Palco: arrastar elementos, rolar para escalar, desenhar ----------
function stagePoint(e) {
  const r = S.canvas.getBoundingClientRect();
  return { x: ((e.clientX - r.left) / r.width) * S.canvas.width, y: ((e.clientY - r.top) / r.height) * S.canvas.height, W: S.canvas.width, H: S.canvas.height };
}
function hitOverlay(pt) {
  const bs = S.boxes || [];
  for (let i = bs.length - 1; i >= 0; i--) {
    const b = bs[i];
    if (b.full) continue;
    if (pt.x >= b.x && pt.x <= b.x + b.w && pt.y >= b.y && pt.y <= b.y + b.h) return b.id;
  }
  return null;
}
function stageInteraction() {
  const cv = S.canvas;
  cv.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || S.export) return;
    const pt = stagePoint(e);
    if (S.drawMode) { startDraw(e, pt); return; }
    if (S.tool === 'text') {
      e.preventDefault();
      addOverlay('text', { x: pt.x / pt.W, y: pt.y / pt.H });
      setTool('select');
      if (S.narrow) setSide('insp');
      return;
    }
    if (S.tool === 'hand') { panClip(e, pt); return; }
    const hh = hitHandle(pt);
    if (hh) { transformOverlay(e, pt, hh); return; }
    const id = hitOverlay(pt);
    const add = e.ctrlKey || e.metaKey || e.shiftKey;
    if (!id) {
      // Caixa de seleção na prévia: seleciona os elementos visíveis que ela tocar.
      e.preventDefault();
      try { cv.setPointerCapture(e.pointerId); } catch { /* ok */ }
      const base = add ? selList() : [];
      let dragging = false;
      const mvq = (ev) => {
        const p2 = stagePoint(ev);
        if (!dragging && Math.hypot(p2.x - pt.x, p2.y - pt.y) < 5) return;
        dragging = true;
        S.marquee = { x0: pt.x, y0: pt.y, x1: p2.x, y1: p2.y };
        drawNow();
      };
      const upq = () => {
        cv.removeEventListener('pointermove', mvq); cv.removeEventListener('pointerup', upq); cv.removeEventListener('pointercancel', upq);
        const m = S.marquee; S.marquee = null;
        if (!dragging || !m) { if (!add && (S.sel?.type === 'ov' || S.multi?.length)) select(null); else drawNow(); return; }
        const L = Math.min(m.x0, m.x1), R = Math.max(m.x0, m.x1), T = Math.min(m.y0, m.y1), B = Math.max(m.y0, m.y1);
        const hits = (S.boxes || []).filter((b) => !b.full && b.x < R && b.x + b.w > L && b.y < B && b.y + b.h > T).map((b) => ({ type: 'ov', id: b.id }));
        setSelection([...base, ...hits]);
      };
      cv.addEventListener('pointermove', mvq); cv.addEventListener('pointerup', upq); cv.addEventListener('pointercancel', upq);
      return;
    }
    if (S.playing) pause();
    e.preventDefault();
    if (add) { toggleSel('ov', id); return; }
    // Arrastar um dos elementos de uma seleção múltipla move todos juntos.
    const group = S.multi?.length > 1 && isSel('ov', id) ? selList().filter((m) => m.type === 'ov').map((m) => (S.p.overlays || []).find((q) => q.id === m.id)).filter(Boolean) : null;
    if (!group && S.sel?.id !== id) select('ov', id);
    const o = group ? (S.p.overlays || []).find((q) => q.id === id) : selOv();
    if (!o) return;
    try { cv.setPointerCapture(e.pointerId); } catch { /* ok */ }
    const v0 = FX.kfValues(o, ovLocal(o));
    const g0 = group ? group.map((q) => [q, FX.kfValues(q, ovLocal(q))]) : null;
    let moved = false;
    const mv = (ev) => {
      const p2 = stagePoint(ev);
      if (!moved && Math.hypot(p2.x - pt.x, p2.y - pt.y) < 3) return;
      if (!moved) { moved = true; once(); }
      const dx = (p2.x - pt.x) / pt.W, dy = (p2.y - pt.y) / pt.H;
      if (g0) for (const [q, v] of g0) { setOvProp(q, 'x', v.x + dx); setOvProp(q, 'y', v.y + dy); }
      else { setOvProp(o, 'x', v0.x + dx); setOvProp(o, 'y', v0.y + dy); }
      drawNow();
    };
    const up = () => { cv.removeEventListener('pointermove', mv); cv.removeEventListener('pointerup', up); cv.removeEventListener('pointercancel', up); if (moved) changed(); };
    cv.addEventListener('pointermove', mv);
    cv.addEventListener('pointerup', up);
    cv.addEventListener('pointercancel', up);
  });
  cv.addEventListener('wheel', (e) => {
    if (S.tool === 'hand' && !S.export) {
      const c = clipAtPlayhead();
      if (!c) return;
      e.preventDefault();
      if (!S.wheelTm) once();
      clearTimeout(S.wheelTm);
      S.wheelTm = setTimeout(() => { S.wheelTm = 0; changed(); }, 400);
      c.zoom = M.clamp((c.zoom || 1) * (e.deltaY > 0 ? 0.95 : 1.05), 1, 4);
      drawNow();
      return;
    }
    const o = selOv();
    if (!o || S.export) return;
    e.preventDefault();
    if (!S.wheelTm) once();
    clearTimeout(S.wheelTm);
    S.wheelTm = setTimeout(() => { S.wheelTm = 0; changed(); }, 400);
    const kv = FX.kfValues(o, ovLocal(o));
    if (e.shiftKey) setOvProp(o, 'rot', kv.rot + (e.deltaY > 0 ? 5 : -5));
    else setOvProp(o, 'scale', M.clamp(kv.scale * (e.deltaY > 0 ? 0.93 : 1.07), 0.1, 6));
    drawNow();
  }, { passive: false });
  // Cursor conforme o que está sob o mouse (alça, elemento ou vazio).
  cv.addEventListener('pointermove', (e) => {
    if (e.buttons || S.drawMode || S.tool !== 'select') return;
    const pt = stagePoint(e);
    const hh = hitHandle(pt);
    cv.style.cursor = hh ? (hh.kind === 'rotate' ? 'grab' : ((hh.i % 2 === 0) !== ((hh.H.a % Math.PI + Math.PI) % Math.PI > Math.PI / 2) ? 'nwse-resize' : 'nesw-resize')) : hitOverlay(pt) ? 'move' : '';
  });
  cv.addEventListener('dblclick', (e) => {
    const id = hitOverlay(stagePoint(e));
    if (id) { select('ov', id); if (S.narrow) setSide('insp'); }
  });
}

// Alças: cantos mudam o tamanho (a partir do centro), o botão de cima gira (Shift = passos de 15°).
// Com "animar automaticamente", cada mudança vira quadro-chave no tempo atual.
function transformOverlay(e, pt, hh) {
  const o = selOv();
  if (!o) return;
  e.preventDefault();
  if (S.playing) pause();
  const cv = S.canvas;
  try { cv.setPointerCapture(e.pointerId); } catch { /* ok */ }
  const v0 = FX.kfValues(o, ovLocal(o));
  const { cx, cy } = hh.H;
  const d0 = Math.max(4, Math.hypot(pt.x - cx, pt.y - cy));
  const a0 = Math.atan2(pt.y - cy, pt.x - cx);
  let moved = false;
  const mv = (ev) => {
    const p2 = stagePoint(ev);
    if (!moved) { moved = true; once(); }
    if (hh.kind === 'scale') setOvProp(o, 'scale', M.clamp(v0.scale * (Math.hypot(p2.x - cx, p2.y - cy) / d0), 0.05, 8));
    else {
      let r = v0.rot + ((Math.atan2(p2.y - cy, p2.x - cx) - a0) * 180) / Math.PI;
      if (ev.shiftKey) r = Math.round(r / 15) * 15;
      setOvProp(o, 'rot', Math.round(r * 10) / 10);
    }
    drawNow();
  };
  const up = () => { cv.removeEventListener('pointermove', mv); cv.removeEventListener('pointerup', up); cv.removeEventListener('pointercancel', up); if (moved) { changed(); renderInspector(); } };
  cv.addEventListener('pointermove', mv); cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
}

// Ferramenta Mover (H): arrasta o enquadramento do clipe na agulha; a roda do mouse dá zoom.
function clipAtPlayhead() {
  const s = S.L.find((x) => S.t >= x.vStart && S.t < x.vEnd) || S.L.at(-1);
  return s && s.clip.kind !== 'title' ? s.clip : null;
}
function panClip(e, pt) {
  const c = clipAtPlayhead();
  if (!c) return;
  e.preventDefault();
  if (S.playing) pause();
  if (selClip()?.id !== c.id) select('clip', c.id);
  const cv = S.canvas;
  try { cv.setPointerCapture(e.pointerId); } catch { /* ok */ }
  const x0 = c.panX || 0, y0 = c.panY || 0;
  let moved = false;
  const mv = (ev) => {
    const p2 = stagePoint(ev);
    if (!moved) { moved = true; once(); if (!c.zoom || c.zoom < 1.05) c.zoom = 1.25; }
    c.panX = M.clamp(x0 + (p2.x - pt.x) / pt.W, -1, 1);
    c.panY = M.clamp(y0 + (p2.y - pt.y) / pt.H, -1, 1);
    drawNow();
  };
  const up = () => { cv.removeEventListener('pointermove', mv); cv.removeEventListener('pointerup', up); cv.removeEventListener('pointercancel', up); if (moved) changed(); };
  cv.addEventListener('pointermove', mv); cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
}

function setDrawMode(on) {
  S.drawMode = !!on;
  if (!on && S.tool === 'draw') { S.tool = 'select'; S.root.classList.remove('tool-draw'); S.root.querySelectorAll('.mv-toolbtn').forEach((b) => b.classList.toggle('on', b.dataset.tool === 'select')); }
  if (on && S.tool !== 'draw') { S.tool = 'draw'; S.root.querySelectorAll('.mv-toolbtn').forEach((b) => b.classList.toggle('on', b.dataset.tool === 'draw')); }
  S.root.classList.toggle('drawing', S.drawMode);
  S.ui.drawBtn?.classList.toggle('on', S.drawMode);
  if (S.drawMode) { pause(); if (S.keyCap) setKeyCap(false); toast(t('mv_draw_hint'), 'info', 3500); }
  if (S.libTab === 'elements') renderLib();
}
function startDraw(e, pt) {
  e.preventDefault();
  const cv = S.canvas;
  try { cv.setPointerCapture(e.pointerId); } catch { /* ok */ }
  const pts = [[pt.x / pt.W, pt.y / pt.H]];
  const x = cv.getContext('2d');
  const U = Math.min(pt.W, pt.H);
  const col = S.drawColor || '#ff3b30';
  const mv = (ev) => {
    const p2 = stagePoint(ev);
    const last = pts[pts.length - 1];
    const q = [p2.x / p2.W, p2.y / p2.H];
    if (Math.hypot((q[0] - last[0]) * p2.W, (q[1] - last[1]) * p2.H) < 2) return;
    x.save(); x.strokeStyle = col; x.lineWidth = (S.drawWidth || 0.012) * U; x.lineCap = 'round';
    x.beginPath(); x.moveTo(last[0] * p2.W, last[1] * p2.H); x.lineTo(p2.x, p2.y); x.stroke(); x.restore();
    pts.push(q);
  };
  const up = () => {
    cv.removeEventListener('pointermove', mv); cv.removeEventListener('pointerup', up); cv.removeEventListener('pointercancel', up);
    if (pts.length < 2) { requestRender(); return; }
    const r4 = (v) => Math.round(v * 10000) / 10000;
    addOverlay('draw', { pts: pts.map(([a, b]) => [r4(a), r4(b)]), color: col, width: S.drawWidth || 0.012, marker: !!S.drawMarker, len: 4 });
  };
  cv.addEventListener('pointermove', mv);
  cv.addEventListener('pointerup', up);
  cv.addEventListener('pointercancel', up);
}

// Captura de atalhos: cada combinação pressionada vira um elemento "teclas" no tempo atual.
function setKeyCap(on) {
  S.keyCap = !!on;
  S.root.classList.toggle('keycap', S.keyCap);
  S.ui.keyBtn?.classList.toggle('on', S.keyCap);
  if (S.keyCap) { if (S.drawMode) setDrawMode(false); toast(t('mv_keycap_hint'), 'info', 5000); }
  if (S.libTab === 'elements') renderLib();
}
function captureKey(e) {
  const k = e.key;
  if (k === 'Escape') { setKeyCap(false); e.preventDefault(); e.stopPropagation(); return true; }
  if (['Control', 'Shift', 'Alt', 'Meta', 'AltGraph', 'CapsLock'].includes(k)) return true;
  const mac = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
  const parts = [];
  if (e.ctrlKey) parts.push(mac ? '⌃' : 'Ctrl');
  if (e.metaKey) parts.push(mac ? '⌘' : 'Win');
  if (e.altKey) parts.push(mac ? '⌥' : 'Alt');
  if (e.shiftKey && (k.length > 1 || parts.length)) parts.push(mac ? '⇧' : 'Shift');
  const names = { ' ': 'Space', ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→', Enter: 'Enter', Backspace: '⌫', Delete: 'Del', Tab: 'Tab' };
  parts.push(names[k] || (k.length === 1 ? k.toUpperCase() : k));
  e.preventDefault(); e.stopPropagation();
  const o = addOverlay('keys', { keys: parts.join(' + '), len: 1.6 }, { select: false });
  if (!S.playing) seek(Math.min(M.totalLength(S.p), o.start + 1.6));
  return true;
}

// ---------- Banco de sons (efeitos e trilhas criados no aparelho) ----------
async function soundDir() {
  const info = await P().info?.().catch(() => null) || {};
  const base = info.music || info.downloads || info.home || '';
  const sep = base.includes('\\') && !base.includes('/') ? '\\' : '/';
  return `${base.replace(/[\\/]+$/, '')}${sep}GCP-Fluid Sons`;
}
async function addSound(kind, id, opts = {}) {
  if (!S) return;
  const at = opts.at ?? S.t;
  const secs = kind === 'bed' ? Math.max(10, Math.min(600, Math.ceil(M.totalLength(S.p) || 30))) : 0;
  let busyT = toast(t('mv_snd_making'), 'info', 30000);
  try {
    const dir = await soundDir();
    const sep = dir.includes('\\') && !dir.includes('/') ? '\\' : '/';
    let path = `${dir}${sep}${kind === 'sfx' ? 'efeito' : 'trilha'}-${id}${secs ? `-${secs}s` : ''}.wav`;
    const have = await P().fs.exists?.(path).catch(() => false);
    if (!have) {
      const buf = await SND.render(kind === 'sfx' ? 'sfx' : 'bed', id, secs);
      const dest = await P().fs.write(path, SND.toWav(buf));
      if (typeof dest === 'string' && dest) path = dest;
    }
    const name = t(kind === 'sfx' ? `mv_sfx_${id}` : `mv_bed_${id}`);
    const a = await makeAudioFrom({ path, name }, kind === 'sfx' ? 'sfx' : 'music', kind === 'sfx' ? at : 0);
    if (kind === 'sfx') { a.volume = 100; a.fadeIn = 0; a.fadeOut = 0; a.len = SND.durationOf('sfx', id); }
    commit((p) => { p.audio.push(a); if (kind !== 'sfx') M.fitAudio(p, a); });
    busyT?.remove?.();
    if (opts.quiet) return a;
    select('audio', a.id);
    toast(t('mv_snd_added', name), 'ok', 2500, [{ label: t('undo'), onClick: undo }]);
  } catch (err) {
    busyT?.remove?.();
    toast(`${t('mv_snd_fail')} ${err?.message || ''}`, 'error');
  }
}
function soundLibrary(body) {
  const row = (kind, id) => h('div', { class: 'mv-snd-row' },
    iconBtn('play', t('mv_snd_preview'), () => SND.preview(kind === 'sfx' ? 'sfx' : 'bed', id).catch(() => {}), 'xs'),
    h('span', { class: 'grow ellipsis' }, t(kind === 'sfx' ? `mv_sfx_${id}` : `mv_bed_${id}`)),
    iconBtn('plus', kind === 'sfx' ? t('mv_snd_add_here') : t('mv_add_music'), () => addSound(kind, id), 'xs'));
  body.append(h('div', { class: 'mv-lib-sub' }, t('mv_beds')), h('p', { class: 'muted small mv-pad' }, t('mv_beds_hint')),
    h('div', { class: 'mv-snd-list' }, SND.BEDS.map((id) => row('bed', id))),
    h('div', { class: 'mv-lib-sub' }, t('mv_sfx_lib')), h('p', { class: 'muted small mv-pad' }, t('mv_sfx_hint')),
    h('div', { class: 'mv-snd-list grid' }, SND.SFX.map((id) => row('sfx', id))));
}
