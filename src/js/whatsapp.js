// WhatsApp: figurinhas no formato que o app aceita e envio rápido de fotos.
//
// Figurinha estática: WebP 512×512, fundo transparente, até 100 KB, com 16 px
// de margem. Animada: WebP animado 512×512, até 500 KB, até 10 s, quadros de
// pelo menos 8 ms. Pacote: 3 a 30 figurinhas, todas estáticas ou todas
// animadas, com ícone PNG 96×96 (até 50 KB). O pacote sai como .wastickers
// (zip com title.txt, author.txt, o ícone e as figurinhas), que os apps de
// figurinhas do celular importam.
//
// O Chromium só codifica WebP de um quadro: a animação é montada aqui,
// quadro a quadro, no contêiner RIFF (VP8X + ANIM + ANMF).
import { app, saveSettings } from './state.js';
import { t } from './i18n.js';
import { h, iconEl, btn, toast, modal, toggle, busy, field, segmented, showError } from './ui.js';
import { makeCanvas, ctx2d, canvasData } from './doc.js';
import { canvasBytes } from './export.js';
import { trimTransparent } from './removal.js';
import { zipStore } from './zip.js';
import { encodeGIF } from './gif.js';
import { decodeAnimated } from './animated.js';

const P = window.prisma;
// Limites em bytes decimais (100 KB = 100 000): a folga evita recusa no envio.
export const WA = { size: 512, margin: 16, staticMax: 100_000, animMax: 500_000, maxSeconds: 10, minFrameMs: 8, trayMax: 50_000, packMin: 3, packMax: 30 };

const baseDir = () => `${app.info.pictures}/GCP-Fluid Photo`;
const shareDir = () => `${baseDir()}/WhatsApp`;
const packsDir = () => `${baseDir()}/Figurinhas`;
const stamp = () => new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
const slug = (s) => String(s || 'pacote').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^\w-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'pacote';

// ---------- figurinha estática ----------
// Recorta as sobras transparentes, encaixa no quadrado com margem e, se
// pedido, desenha o contorno branco de figurinha recortada.
export function stickerArt(src, { outline = true, trim = true, fill = 1 } = {}) {
  let s = src;
  if (trim) {
    const b = trimTransparent(canvasData(src));
    if (b && (b.w < src.width || b.h < src.height)) { const c = makeCanvas(b.w, b.h); ctx2d(c).drawImage(src, b.x, b.y, b.w, b.h, 0, 0, b.w, b.h); s = c; }
  }
  const S = WA.size, ol = outline ? 9 : 0;
  const box = (S - WA.margin * 2 - ol * 2) * fill;
  const k = Math.min(box / s.width, box / s.height);
  const w = Math.max(1, Math.round(s.width * k)), hh = Math.max(1, Math.round(s.height * k));
  const out = makeCanvas(S, S);
  const x = ctx2d(out);
  x.imageSmoothingQuality = 'high';
  const ox = Math.round((S - w) / 2), oy = Math.round((S - hh) / 2);
  if (outline) {
    const sil = makeCanvas(w, hh);
    const sx = ctx2d(sil);
    sx.drawImage(s, 0, 0, w, hh);
    sx.globalCompositeOperation = 'source-in';
    sx.fillStyle = '#ffffff';
    sx.fillRect(0, 0, w, hh);
    x.save();
    x.shadowColor = 'rgba(0,0,0,0.28)'; x.shadowBlur = 6; x.shadowOffsetY = 2;
    for (let a = 0; a < 32; a++) { const ang = (a / 32) * Math.PI * 2; x.drawImage(sil, ox + Math.cos(ang) * ol, oy + Math.sin(ang) * ol); }
    x.restore();
    for (let a = 0; a < 16; a++) { const ang = (a / 16) * Math.PI * 2; x.drawImage(sil, ox + Math.cos(ang) * ol * 0.5, oy + Math.sin(ang) * ol * 0.5); }
  }
  x.drawImage(s, ox, oy, w, hh);
  return out;
}

// WebP no menor tamanho que ainda caiba no limite.
async function webpUnder(c, max, q0 = 0.92) {
  let q = q0, bytes = null;
  while (q >= 0.3) {
    bytes = await canvasBytes(c, 'image/webp', q);
    if (bytes.length <= max) return { bytes, quality: q };
    q -= 0.08;
  }
  return { bytes, quality: q, over: bytes.length > max };
}

export async function staticSticker(src, opts) {
  const c = stickerArt(src, opts);
  const r = await webpUnder(c, WA.staticMax);
  return { canvas: c, ...r, animated: false };
}

// ---------- figurinha animada ----------
// Cada animação devolve, para t de 0 a 1 (um ciclo), escala, giro, deslocamento
// (fração do quadro) e opacidade. Ciclos fechados: o loop não dá pulo.
const TAU = Math.PI * 2;
const ease = (v) => 0.5 - 0.5 * Math.cos(v * Math.PI);
export const ANIMS = {
  pulse: { secs: 1.2, f: (p) => ({ s: 0.9 + 0.1 * ease(0.5 - 0.5 * Math.cos(p * TAU)) }) },
  heartbeat: { secs: 1.1, f: (p) => { const b = (c, w) => Math.max(0, 1 - Math.abs(p - c) / w); return { s: 0.88 + 0.12 * Math.max(b(0.12, 0.1), b(0.34, 0.1) * 0.8) }; } },
  bounce: { secs: 1, f: (p) => { const y = Math.abs(Math.sin(p * Math.PI)); const squash = p < 0.08 || p > 0.92 ? 0.06 : 0; return { s: 0.86, dy: -0.12 * y + 0.06, sx: 1 + squash, sy: 1 - squash }; } },
  wiggle: { secs: 0.8, f: (p) => ({ s: 0.9, r: 0.14 * Math.sin(p * TAU * 2) }) },
  swing: { secs: 1.4, f: (p) => ({ s: 0.88, r: 0.22 * Math.sin(p * TAU), pivot: -0.42 }) },
  shake: { secs: 0.6, f: (p) => ({ s: 0.9, dx: 0.035 * Math.sin(p * TAU * 4), dy: 0.02 * Math.sin(p * TAU * 3 + 1) }) },
  spin: { secs: 1.6, f: (p) => ({ s: 0.8, r: p * TAU }) },
  float: { secs: 2, f: (p) => ({ s: 0.88, dy: 0.05 * Math.sin(p * TAU), r: 0.04 * Math.sin(p * TAU + 1) }) },
  jelly: { secs: 1, f: (p) => { const v = Math.sin(p * TAU) * Math.exp(-((p * 3) % 1) * 0.5); return { s: 0.88, sx: 1 + 0.1 * v, sy: 1 - 0.1 * v }; } },
  blink: { secs: 1.2, f: (p) => ({ s: 0.92, a: p % 0.5 < 0.36 ? 1 : 0.15 }) },
  zoom: { secs: 1.6, f: (p) => ({ s: p < 0.4 ? 0.3 + 0.7 * ease(p / 0.4) : 1, a: Math.min(1, p / 0.15) }) },
};
export const ANIM_IDS = Object.keys(ANIMS);

function drawFrame(ctx, art, m) {
  const S = WA.size;
  ctx.clearRect(0, 0, S, S);
  ctx.save();
  ctx.globalAlpha = m.a ?? 1;
  const piv = (m.pivot || 0) * S;
  ctx.translate(S / 2 + (m.dx || 0) * S, S / 2 + (m.dy || 0) * S + piv);
  ctx.rotate(m.r || 0);
  ctx.scale((m.s ?? 1) * (m.sx ?? 1), (m.s ?? 1) * (m.sy ?? 1));
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(art, -S / 2, -S / 2 - piv);
  ctx.restore();
}

// Quadros WebP → um WebP animado. Cada quadro inteiro substitui o anterior
// (sem mistura, descarte para o fundo), então a transparência fica correta.
function riffChunks(bytes) {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const out = [];
  let o = 12;
  while (o + 8 <= bytes.length) {
    const id = String.fromCharCode(bytes[o], bytes[o + 1], bytes[o + 2], bytes[o + 3]);
    const size = v.getUint32(o + 4, true);
    out.push({ id, data: bytes.subarray(o + 8, o + 8 + size) });
    o += 8 + size + (size & 1);
  }
  return out;
}
function chunk(id, data) {
  const pad = data.length & 1;
  const b = new Uint8Array(8 + data.length + pad);
  for (let i = 0; i < 4; i++) b[i] = id.charCodeAt(i);
  new DataView(b.buffer).setUint32(4, data.length, true);
  b.set(data, 8);
  return b;
}
const u24 = (b, o, v) => { b[o] = v & 255; b[o + 1] = (v >> 8) & 255; b[o + 2] = (v >> 16) & 255; };
const concat = (parts) => { const n = parts.reduce((a, p) => a + p.length, 0); const o = new Uint8Array(n); let i = 0; for (const p of parts) { o.set(p, i); i += p.length; } return o; };

export function muxAnimatedWebP(frames, { width, height, durations, loop = 0 }) {
  const vp8x = new Uint8Array(10);
  vp8x[0] = 0x10 | 0x02; // alfa + animação
  u24(vp8x, 4, width - 1); u24(vp8x, 7, height - 1);
  const anim = new Uint8Array(6); // fundo transparente, loop infinito
  anim[4] = loop & 255; anim[5] = (loop >> 8) & 255;
  const parts = [chunk('VP8X', vp8x), chunk('ANIM', anim)];
  frames.forEach((f, i) => {
    const sub = riffChunks(f).filter((c) => c.id === 'ALPH' || c.id === 'VP8 ' || c.id === 'VP8L');
    const head = new Uint8Array(16);
    u24(head, 0, 0); u24(head, 3, 0); u24(head, 6, width - 1); u24(head, 9, height - 1);
    u24(head, 12, Math.max(WA.minFrameMs, Math.round(durations[i])));
    head[15] = 0b11; // não mistura; descarta para o fundo
    parts.push(chunk('ANMF', concat([head, ...sub.map((c) => chunk(c.id, c.data))])));
  });
  const body = concat(parts);
  const riff = new Uint8Array(12 + body.length);
  riff.set([82, 73, 70, 70]); new DataView(riff.buffer).setUint32(4, 4 + body.length, true); riff.set([87, 69, 66, 80], 8);
  riff.set(body, 12);
  return riff;
}

// Monta a figurinha animada dentro do limite: começa a 15 qps e qualidade
// alta; se passar de 500 KB, alterna menos quadros por segundo e menos
// qualidade, sem cair direto na qualidade mais baixa.
export async function animatedSticker(src, { anim = 'pulse', speed = 1, outline = true, trim = true, onProgress } = {}) {
  const A = ANIMS[anim] || ANIMS.pulse;
  const art = stickerArt(src, { outline, trim });
  const secs = Math.min(WA.maxSeconds, A.secs / Math.max(0.25, speed));
  const c = makeCanvas(WA.size, WA.size);
  const x = ctx2d(c);
  let best = null;
  const cache = new Map();
  const framesAt = (fps) => {
    if (cache.has(fps)) return cache.get(fps);
    const n = Math.max(2, Math.round(secs * fps));
    const canv = [];
    for (let i = 0; i < n; i++) { drawFrame(x, art, A.f(i / n)); const fc = makeCanvas(WA.size, WA.size); ctx2d(fc).drawImage(c, 0, 0); canv.push(fc); }
    cache.set(fps, canv);
    return canv;
  };
  for (const [fps, q] of [[15, 0.8], [12, 0.8], [15, 0.65], [12, 0.65], [10, 0.65], [10, 0.5], [8, 0.5], [8, 0.38]]) {
    onProgress?.(fps, q);
    const canv = framesAt(fps);
    const frames = [];
    for (const fc of canv) frames.push(await canvasBytes(fc, 'image/webp', q));
    const bytes = muxAnimatedWebP(frames, { width: WA.size, height: WA.size, durations: frames.map(() => 1000 / fps) });
    best = { bytes, fps, quality: q, frames: canv.length, seconds: secs, canvas: canv[0] };
    if (bytes.length <= WA.animMax) return { ...best, animated: true };
  }
  return { ...best, animated: true, over: true };
}

// Figurinha animada das camadas animadas (texto, formas, imagens que se mexem):
// a mesma caixa de recorte vale para todos os quadros, então nada "pula".
// scene: { seconds, frame(t) → canvas do quadro no tempo t }
export function unionBounds(boxes) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const b of boxes) if (b) { x0 = Math.min(x0, b.x); y0 = Math.min(y0, b.y); x1 = Math.max(x1, b.x + b.w); y1 = Math.max(y1, b.y + b.h); }
  return x1 > x0 ? { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } : null;
}
export async function layersSticker(scene, { outline = true, trim = true, onProgress } = {}) {
  const secs = Math.min(WA.maxSeconds, Math.max(0.5, scene.seconds || 1));
  const cache = new Map();
  const framesAt = (fps) => {
    if (cache.has(fps)) return cache.get(fps);
    const n = Math.max(2, Math.round(secs * fps));
    const raw = [];
    for (let i = 0; i < n; i++) raw.push(scene.frame((i / n) * secs));
    let box = null;
    if (trim) box = unionBounds(raw.map((c) => trimTransparent(canvasData(c))));
    const out = raw.map((c) => {
      let src = c;
      if (box && (box.w < c.width || box.h < c.height)) { src = makeCanvas(box.w, box.h); ctx2d(src).drawImage(c, box.x, box.y, box.w, box.h, 0, 0, box.w, box.h); }
      return stickerArt(src, { outline, trim: false });
    });
    cache.set(fps, out);
    return out;
  };
  let best = null;
  for (const [fps, q] of [[15, 0.8], [12, 0.75], [10, 0.65], [10, 0.5], [8, 0.45], [6, 0.4], [5, 0.32]]) {
    onProgress?.(fps, q);
    const canv = framesAt(fps);
    const frames = [];
    for (const fc of canv) frames.push(await canvasBytes(fc, 'image/webp', q));
    const bytes = muxAnimatedWebP(frames, { width: WA.size, height: WA.size, durations: frames.map(() => (secs * 1000) / canv.length) });
    best = { bytes, fps, quality: q, frames: canv.length, seconds: secs, canvas: canv[0] };
    if (bytes.length <= WA.animMax) return { ...best, animated: true };
  }
  return { ...best, animated: true, over: true };
}

// Ícone do pacote: PNG 96×96 até 50 KB.
async function trayIcon(canvas) {
  const c = makeCanvas(96, 96);
  const x = ctx2d(c);
  x.imageSmoothingQuality = 'high';
  x.drawImage(canvas, 0, 0, 96, 96);
  return canvasBytes(c, 'image/png');
}

// ---------- pacote ----------
function pack() {
  app.settings.waPack ||= { name: t('wa_pack_default'), author: '', kind: 'static', items: [] };
  return app.settings.waPack;
}
async function savePackItem(st) {
  const pk = pack();
  if (pk.items.length && pk.kind !== (st.animated ? 'animated' : 'static')) throw new Error(t('wa_pack_mixed'));
  if (pk.items.length >= WA.packMax) throw new Error(t('wa_pack_full'));
  pk.kind = st.animated ? 'animated' : 'static';
  const file = `${packsDir()}/${slug(pk.name)}/${stamp()}-${pk.items.length + 1}.webp`;
  await P.fs.write(file, st.bytes);
  const tfile = file.replace(/\.webp$/, '.tray.png');
  await P.fs.write(tfile, await trayIcon(st.canvas));
  pk.items.push({ file, tray: tfile });
  saveSettings();
  return file;
}

export async function exportPack() {
  const pk = pack();
  const alive = [];
  for (const it of pk.items) if (await P.fs.exists(it.file)) alive.push(it);
  pk.items = alive;
  if (alive.length < WA.packMin) { toast(t('wa_pack_min'), 'error'); return null; }
  const file = await P.fs.save({ title: t('wa_pack_export'), defaultPath: `${packsDir()}/${slug(pk.name)}.wastickers`, filters: [{ name: 'WhatsApp stickers', extensions: ['wastickers'] }] });
  if (!file) return null;
  const enc = new TextEncoder();
  const entries = [
    { name: 'title.txt', data: enc.encode(pk.name || t('wa_pack_default')) },
    { name: 'author.txt', data: enc.encode(pk.author || 'GCP-Fluid Photo') },
    { name: 'tray.png', data: new Uint8Array(await P.fs.read(alive[0].tray)) },
  ];
  for (let i = 0; i < alive.length; i++) entries.push({ name: `${String(i + 1).padStart(2, '0')}.webp`, data: new Uint8Array(await P.fs.read(alive[i].file)) });
  await P.fs.write(file, zipStore(entries));
  toast(t('wa_pack_saved'), 'ok');
  return file;
}

// ---------- adicionar ao WhatsApp (Android) ----------
// O WhatsApp só aceita figurinhas em pacotes de 3 a 30, pelo provedor do app.
// Com uma figurinha só, o pacote é completado com variações dela.
export const canAddToWhatsApp = () => !!P.waAddPack;
const EMOJIS = ['😀', '❤️', '👍', '😂', '🔥', '🎉', '😍', '👏', '🙏', '😎'];
export async function addPackToWhatsApp({ name, animated, stickers, tray }) {
  if (!P.waAddPack) throw new Error(t('wa_add_android_only'));
  const id = `gcp_${animated ? 'anim' : 'static'}_${slug(name)}`.slice(0, 100);
  try {
    const r = await P.waAddPack({
      pack: { id, name: name || t('wa_pack_default'), publisher: 'GCP-Fluid Photo', animated: !!animated, version: Date.now() },
      tray, stickers, emojis: stickers.map((_, i) => EMOJIS[i % EMOJIS.length]),
    });
    if (r?.ok) { toast(t('wa_added'), 'ok', 5000); return true; }
    if (r?.error) throw new Error(t('wa_rejected', r.error));
    toast(t('cancelled'), 'info');
    return false;
  } catch (err) {
    if (/whatsapp-missing/.test(err.message)) throw new Error(t('wa_missing'));
    throw err;
  }
}

// Variações para completar o pacote: espelhada e inclinada (estática) ou
// outras animações (animada).
function tilted(src, deg) {
  const a = (deg * Math.PI) / 180, c = Math.abs(Math.cos(a)), s2 = Math.abs(Math.sin(a));
  const w = Math.ceil(src.width * c + src.height * s2), hh = Math.ceil(src.width * s2 + src.height * c);
  const out = makeCanvas(w, hh);
  const x = ctx2d(out);
  x.translate(w / 2, hh / 2); x.rotate(a); x.drawImage(src, -src.width / 2, -src.height / 2);
  return out;
}
function mirrored(src) {
  const out = makeCanvas(src.width, src.height);
  const x = ctx2d(out);
  x.translate(src.width, 0); x.scale(-1, 1); x.drawImage(src, 0, 0);
  return out;
}
export async function quickPack(result, src, o, scene) {
  const list = [result.bytes];
  if (!result.animated) {
    for (const v of [mirrored(src), tilted(src, -9)]) list.push((await staticSticker(v, o)).bytes);
  } else {
    const pool = ['pulse', 'bounce', 'wiggle', 'float', 'heartbeat', 'jelly'].filter((id) => id !== o.anim);
    const still = scene ? scene.frame(0) : src;
    for (const id of pool.slice(0, 2)) list.push((await animatedSticker(still, { ...o, anim: id })).bytes);
  }
  return list;
}

// ---------- envio ----------
// Copia (imagem ou arquivo), abre o WhatsApp e mostra a miniatura para
// arrastar direto para a conversa.
async function iconFrom(canvas) {
  const c = makeCanvas(96, 96 * (canvas.height / canvas.width) || 96);
  ctx2d(c).drawImage(canvas, 0, 0, c.width, c.height);
  return canvasBytes(c, 'image/png');
}
export async function sendToWhatsApp({ files, preview, imageBytes, sticker = false, kind = '' }) {
  // Android: entrega direto ao WhatsApp (ou à folha de compartilhar, se ele não estiver instalado).
  if (P.android) {
    try { await P.whatsapp({ files: files?.length ? files : undefined, bytes: files?.length ? undefined : imageBytes }); } catch (err) { showError(err); }
    return null;
  }
  try {
    if (imageBytes) await P.clip.writeImage(imageBytes);
    else await P.clip.writeFiles(files);
  } catch (err) { console.warn('clip', err); }
  const icon = preview ? await iconFrom(preview) : null;
  const how = await P.whatsapp({}).catch(() => ({ via: 'web' }));
  const tile = h('div', { class: `wa-drag ${sticker ? 'sticker' : ''}`, draggable: 'true', title: t('wa_drag_hint') });
  if (preview) { const im = h('img', { alt: '', draggable: 'false' }); im.src = (sticker || kind === 'gif') && files?.[0] ? URL.createObjectURL(new Blob([await P.fs.read(files[0])], { type: kind === 'gif' ? 'image/gif' : 'image/webp' })) : preview.toDataURL('image/png'); tile.append(im); }
  if (kind) tile.append(h('span', { class: 'anim-badge' }, kind === 'gif' ? 'GIF' : iconEl('play', 14)));
  else tile.append(iconEl('images', 40));
  if (files?.length > 1) tile.append(h('span', { class: 'wa-count' }, String(files.length)));
  tile.addEventListener('dragstart', (e) => { e.preventDefault(); if (files?.length) P.startDrag(files, icon); });
  const m = modal({
    title: t('wa_send_title'),
    body: h('div', { class: 'wa-send' },
      tile,
      h('ol', { class: 'wa-steps' },
        h('li', {}, t(how.via === 'app' ? 'wa_step_open_app' : 'wa_step_open_web')),
        h('li', {}, t(imageBytes ? 'wa_step_paste_image' : sticker ? 'wa_step_paste_sticker' : 'wa_step_paste_files')),
        h('li', {}, t('wa_step_drag'))),
      h('p', { class: 'hint small' }, t(kind === 'gif' ? 'wa_gif_note' : kind === 'video' ? 'wa_video_note' : sticker ? 'wa_sticker_note' : 'wa_photo_note'))),
    footer: [
      files?.length ? btn(t('show_in_folder'), 'folder', () => P.fs.reveal(files[0]), 'ghost') : null,
      btn(t('wa_copy_again'), 'copy', async () => { if (imageBytes) await P.clip.writeImage(imageBytes); else await P.clip.writeFiles(files); toast(t('copied_image'), 'ok'); }, 'ghost'),
      btn(t('wa_open'), 'external', () => P.whatsapp({}), 'primary'),
    ].filter(Boolean),
  });
  return m;
}

// Foto atual: JPEG na pasta do WhatsApp (o original não muda) e a imagem
// copiada para colar na conversa.
export async function shareImage(canvas, name = 'foto') {
  const b = busy(t('wa_preparing'));
  try {
    const bytes = await canvasBytes(canvas, 'image/jpeg', 0.9);
    const file = `${shareDir()}/${slug(name.replace(/\.[^.]+$/, ''))}-${stamp()}.jpg`;
    await P.fs.write(file, bytes);
    const png = await canvasBytes(canvas, 'image/png');
    b.done();
    return sendToWhatsApp({ files: [file], preview: canvas, imageBytes: png });
  } catch (err) { b.done(); showError(err); return null; }
}

// Fotos da galeria: vão os próprios arquivos (copiados como arquivos).
export async function shareFiles(paths, preview) {
  return sendToWhatsApp({ files: paths, preview });
}

// Figurinha animada (WebP) → GIF com fundo branco, para enviar como GIF.
export async function webpToGif(bytes, background = '#ffffff') {
  const { frames, delays } = await decodeAnimated(bytes, 'webp');
  const data = frames.map((c) => { const f = makeCanvas(c.width, c.height); const x = ctx2d(f); x.fillStyle = background; x.fillRect(0, 0, f.width, f.height); x.drawImage(c, 0, 0); return x.getImageData(0, 0, f.width, f.height); });
  return encodeGIF(data, { width: frames[0].width, height: frames[0].height, delays });
}

// ---------- diálogo da figurinha ----------
// scene (opcional): animação das camadas da foto, que vira a opção "Camadas".
export async function stickerDialog(src, name = 'figurinha', scene = null) {
  if (!src) return;
  const o = app.settings.waSticker ||= { kind: 'static', anim: 'pulse', speed: 1, outline: true, trim: true };
  // Com camadas animadas na foto, a figurinha já abre animada com elas.
  if (scene && o.preferLayers !== false) { o.kind = 'animated'; o.anim = 'layers'; }
  if (!scene && o.anim === 'layers') o.anim = 'pulse';
  let result = null, job = 0;
  const stage = h('div', { class: 'wa-preview checker' });
  const info = h('div', { class: 'wa-info small' });
  const animRow = h('div', { class: 'chips wa-anims' });
  const build = async () => {
    const my = ++job;
    stage.classList.add('loading');
    info.textContent = t('wa_preparing');
    try {
      const r = o.kind === 'animated' ? (o.anim === 'layers' && scene ? await layersSticker(scene, o) : await animatedSticker(src, o)) : await staticSticker(src, o);
      if (my !== job) return;
      result = r;
      const url = URL.createObjectURL(new Blob([r.bytes], { type: 'image/webp' }));
      stage.replaceChildren(h('img', { src: url, alt: '' }));
      const kb = (r.bytes.length / 1000).toFixed(0);
      const max = (o.kind === 'animated' ? WA.animMax : WA.staticMax) / 1000;
      info.replaceChildren(
        h('span', { class: r.over ? 'bad' : 'good' }, iconEl(r.over ? 'alert' : 'checkCircle', 13), ` ${kb} KB / ${max} KB`),
        h('span', {}, ' · 512 × 512 · WebP'),
        r.animated ? h('span', {}, ` · ${r.frames} ${t('wa_frames')} · ${r.fps} ${t('wa_fps')} · ${r.seconds.toFixed(1)} s`) : null);
    } catch (err) { info.textContent = String(err.message || err); }
    finally { if (my === job) stage.classList.remove('loading'); }
  };
  const renderAnims = () => {
    const ids = scene ? ['layers', ...ANIM_IDS] : ANIM_IDS;
    animRow.replaceChildren(...ids.map((id) => h('button', { class: `chip ${o.anim === id ? 'on' : ''}`, onclick: () => { o.anim = id; o.preferLayers = id === 'layers'; saveSettings(); renderAnims(); build(); } }, id === 'layers' ? iconEl('layers', 12) : null, t(`wa_anim_${id}`))));
    animRow.hidden = o.kind !== 'animated';
    speedRow.hidden = o.kind !== 'animated' || o.anim === 'layers';
  };
  const speedRow = field(t('wa_speed'), segmented([0.5, 1, 1.5, 2].map((v) => ({ value: v, label: `${v}×` })), o.speed, (v) => { o.speed = v; saveSettings(); build(); }, 'sm'));
  const body = h('div', { class: 'wa-sticker' },
    stage,
    h('div', { class: 'wa-side' },
      field(t('wa_kind'), segmented([{ value: 'static', label: t('wa_static'), icon: 'image' }, { value: 'animated', label: t('wa_animated'), icon: 'play' }], o.kind, (v) => { o.kind = v; if (v === 'animated' && scene && o.preferLayers !== false) o.anim = 'layers'; saveSettings(); renderAnims(); build(); }, 'sm')),
      animRow, speedRow,
      toggle(t('wa_outline'), o.outline, (v) => { o.outline = v; saveSettings(); build(); }),
      toggle(t('wa_trim'), o.trim, (v) => { o.trim = v; saveSettings(); build(); }, t('wa_trim_hint')),
      info,
      h('p', { class: 'hint small' }, t('wa_spec'))));
  renderAnims();
  const save = async () => {
    if (!result) return null;
    const file = await P.fs.save({ title: t('save_as'), defaultPath: `${shareDir()}/${slug(name)}-${o.kind === 'animated' ? o.anim : 'figurinha'}.webp`, filters: [{ name: 'WebP', extensions: ['webp'] }] });
    if (!file) return null;
    await P.fs.write(file, result.bytes);
    toast(t('saved'), 'ok');
    return file;
  };
  const m = modal({
    title: t('wa_sticker_title'), wide: true, body,
    footer: [
      btn(`${t('wa_pack_add')} (${pack().items.length}/${WA.packMax})`, 'plus', async (e) => {
        const label = e.currentTarget.querySelector('span');
        try { await savePackItem(result); if (label) label.textContent = `${t('wa_pack_add')} (${pack().items.length}/${WA.packMax})`; toast(t('wa_pack_added'), 'ok'); } catch (err) { showError(err); }
      }, 'ghost'),
      btn(t('wa_pack'), 'layers', () => packDialog(), 'ghost'),
      btn(t('save_as'), 'save', () => save(), 'ghost'),
      btn(t('wa_send'), 'whatsapp', async () => {
        if (!result) return;
        // Animada: vai como GIF (o WhatsApp mostra animado); WebP enviado como
        // arquivo chega parado. A figurinha de verdade entra por "Adicionar".
        if (result.animated) {
          const b = busy(t('wa_preparing'));
          try {
            const gif = await webpToGif(result.bytes);
            const file = `${shareDir()}/${slug(name)}-${stamp()}.gif`;
            const where = await P.fs.write(file, gif);
            b.done();
            m.close();
            sendToWhatsApp({ files: [typeof where === 'string' ? where : file], preview: result.canvas, kind: 'gif' });
          } catch (err) { b.done(); showError(err); }
          return;
        }
        const file = `${shareDir()}/${slug(name)}-${stamp()}.webp`;
        await P.fs.write(file, result.bytes);
        m.close();
        sendToWhatsApp({ files: [file], preview: result.canvas, sticker: true });
      }, canAddToWhatsApp() ? 'ghost' : 'primary'),
      canAddToWhatsApp() ? btn(t('wa_add'), 'whatsapp', async () => {
        if (!result) return;
        const b = busy(t('wa_preparing'));
        try {
          const stickers = await quickPack(result, src, o, scene);
          b.done();
          await addPackToWhatsApp({ name: `${t('wa_pack_default')} · ${name}`.slice(0, 120), animated: !!result.animated, stickers, tray: await trayIcon(result.canvas) });
        } catch (err) { b.done(); showError(err); }
      }, 'primary') : null,
    ].filter(Boolean),
  });
  build();
}

export async function packDialog() {
  const pk = pack();
  const grid = h('div', { class: 'wa-pack-grid' });
  const count = h('span', { class: 'muted small' });
  const render = async () => {
    const alive = [];
    for (const it of pk.items) if (await P.fs.exists(it.file)) alive.push(it);
    pk.items = alive;
    saveSettings();
    count.textContent = `${alive.length}/${WA.packMax} · ${t(pk.kind === 'animated' ? 'wa_animated' : 'wa_static')} · ${t('wa_pack_rule')}`;
    grid.replaceChildren(...await Promise.all(alive.map(async (it, i) => {
      const url = URL.createObjectURL(new Blob([await P.fs.read(it.file)], { type: 'image/webp' }));
      return h('div', { class: 'wa-pack-item checker' }, h('img', { src: url, alt: '' }),
        h('button', { class: 'ibtn sm', title: t('remove'), onclick: () => { pk.items.splice(i, 1); render(); } }, iconEl('x', 13)));
    })));
    if (!alive.length) grid.append(h('p', { class: 'muted' }, t('wa_pack_empty')));
  };
  const nameIn = h('input', { class: 'text', value: pk.name, maxlength: 128, oninput: (e) => { pk.name = e.target.value; saveSettings(); } });
  const authorIn = h('input', { class: 'text', value: pk.author, maxlength: 128, placeholder: t('wa_pack_author_ph'), oninput: (e) => { pk.author = e.target.value; saveSettings(); } });
  modal({
    title: t('wa_pack'), wide: true,
    body: h('div', { class: 'wa-pack' }, h('div', { class: 'row gap' }, field(t('wa_pack_name'), nameIn), field(t('wa_pack_author'), authorIn)), count, grid, h('p', { class: 'hint small' }, t('wa_pack_hint'))),
    footer: [
      btn(t('wa_pack_clear'), 'trash', () => { pk.items = []; pk.kind = 'static'; render(); }, 'ghost'),
      btn(t('wa_pack_export'), 'download', () => exportPack(), canAddToWhatsApp() ? 'ghost' : 'primary'),
      canAddToWhatsApp() ? btn(t('wa_add'), 'whatsapp', async () => {
        const alive = [];
        for (const it of pk.items) if (await P.fs.exists(it.file)) alive.push(it);
        if (alive.length < WA.packMin) { toast(t('wa_pack_min'), 'error'); return; }
        try {
          const stickers = [];
          for (const it of alive) stickers.push(new Uint8Array(await P.fs.read(it.file)));
          await addPackToWhatsApp({ name: pk.name, animated: pk.kind === 'animated', stickers, tray: new Uint8Array(await P.fs.read(alive[0].tray)) });
        } catch (err) { showError(err); }
      }, 'primary') : null,
    ].filter(Boolean),
  });
  render();
}
