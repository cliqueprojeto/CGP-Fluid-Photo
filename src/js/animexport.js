// Animação das camadas na tela e na saída: prévia ao vivo no editor, GIF,
// WebP animado (para o computador e a web) e figurinha animada do WhatsApp.
import { app, saveSettings } from './state.js';
import { t } from './i18n.js';
import { h, modal, btn, busy, toast, showError, segmented, field, iconEl, shownPath, slider } from './ui.js';
import { ctx2d, dataToCanvas, canvasData } from './doc.js';
import { applyAdjustments, isIdentity } from './adjust.js';
import { encodeVideo, videoSupport } from './video.js';
import { canvasBytes, flattenOn } from './export.js';
import { encodeGIF } from './gif.js';
import { muxAnimatedWebP, stickerDialog, sendToWhatsApp } from './whatsapp.js';
import { anyAnim, framePlan } from './anim.js';
import { requestRender } from './stage.js';

const P = window.prisma;

// Cena da animação: duração e um quadro em qualquer tempo, já com a foto
// ajustada pronta (os ajustes não são refeitos a cada quadro). Com um GIF
// aberto, cada quadro do GIF é ajustado uma vez e reaproveitado.
export function sceneOf(d, maxSide = 1080) {
  const scale = Math.min(1, maxSide / Math.max(d.width, d.height));
  const seconds = d.loopSeconds() || 2;
  const layers = anyAnim(d.objects);
  if (!d.anim) {
    const base = d.render({ objects: false });
    return { seconds, layers, frame: (tt) => d.renderAt(tt, { base, scale, loop: seconds }) };
  }
  const cache = new Map();
  const adjusted = (i) => {
    if (cache.has(i)) return cache.get(i);
    let c = d.frameBase(i, scale);
    if (!isIdentity(d.adjust, d.filter)) c = dataToCanvas(applyAdjustments(canvasData(c), d.adjust, d.filter, d.filterStrength, scale));
    cache.set(i, c);
    return c;
  };
  const delays = d.anim.delays;
  return {
    seconds, layers, delays,
    frame: (tt) => d.renderAt(tt, { base: () => adjusted(d.frameIndex(tt)), scale, loop: seconds }),
  };
}

// Plano de quadros de um ciclo: os tempos do próprio GIF quando só ele anima;
// senão, quadros iguais no ritmo pedido.
export function scenePlan(scene, fps) {
  if (scene.delays && !scene.layers) {
    const reps = Math.max(1, Math.round(scene.seconds / (scene.delays.reduce((a, b) => a + b, 0) / 1000)));
    const out = [];
    let t = 0;
    for (let k = 0; k < reps; k++) for (const ms of scene.delays) { out.push({ t: t / 1000, ms }); t += ms; }
    return out;
  }
  const { n, ms } = framePlan(scene.seconds, fps);
  return Array.from({ length: n }, (_, i) => ({ t: (i / n) * scene.seconds, ms }));
}

// ---------- prévia no editor ----------
let raf = 0;
export function animPreview(force) {
  const d = app.doc;
  const on = force ?? !app.animPlaying;
  cancelAnimationFrame(raf);
  if (on && !isAnimated(d)) { app.animPlaying = false; return false; }
  app.animPlaying = on;
  if (on) {
    const t0 = performance.now();
    const tick = () => {
      if (!app.animPlaying || !app.doc) return;
      const D = app.doc.loopSeconds() || 1;
      app.animTime = ((performance.now() - t0) / 1000) % D;
      requestRender();
      raf = requestAnimationFrame(tick);
    };
    tick();
  } else requestRender();
  app.hooks.renderPanel?.();
  app.hooks.renderAnimBar?.();
  return on;
}

export const isAnimated = (d) => !!(d && (d.anim || anyAnim(d.objects)));

const yieldUI = () => new Promise((r) => setTimeout(r, 0));

// Quadros da cena: canvases no tamanho pedido, com o tempo de cada um.
async function frames(scene, fps, onProgress) {
  const plan = scenePlan(scene, fps);
  const out = [];
  for (let i = 0; i < plan.length; i++) {
    out.push(scene.frame(plan[i].t));
    onProgress?.(i / plan.length);
    if (i % 4 === 3) await yieldUI();
  }
  return { list: out, delays: plan.map((p) => p.ms) };
}

// background: cor por trás (o WhatsApp transforma GIF em vídeo, e a
// transparência viraria preto).
export async function gifBytes(scene, fps, onProgress, background = null) {
  const { list, delays } = await frames(scene, fps, (k) => onProgress?.(k * 0.4));
  const data = list.map((c) => ctx2d(background ? flattenOn(c, background) : c).getImageData(0, 0, c.width, c.height));
  await yieldUI();
  onProgress?.(0.5);
  return encodeGIF(data, { width: list[0].width, height: list[0].height, delays });
}

export async function webpBytes(scene, fps, quality, onProgress) {
  const { list, delays } = await frames(scene, fps, (k) => onProgress?.(k * 0.5));
  const enc = [];
  for (let i = 0; i < list.length; i++) { enc.push(await canvasBytes(list[i], 'image/webp', quality)); onProgress?.(0.5 + (i / list.length) * 0.5); }
  return muxAnimatedWebP(enc, { width: list[0].width, height: list[0].height, durations: delays });
}

// Vídeo MP4: o ciclo se repete até pelo menos `seconds` (0 = um ciclo só).
export async function videoBytes(scene, fps, seconds, onProgress) {
  const plan = scenePlan(scene, fps);
  const loopS = plan.reduce((a, p) => a + p.ms, 0) / 1000;
  const loops = seconds ? Math.max(1, Math.ceil(seconds / loopS)) : 1;
  const first = scene.frame(0);
  return encodeVideo({ frameAt: (tt) => scene.frame(tt), plan, width: first.width, height: first.height, loops, onProgress });
}

const SIDES = [320, 480, 720, 1080];
const LENGTHS = [0, 5, 10, 15];

export async function animExportDialog(fmt) {
  const d = app.doc;
  if (!d) return;
  if (!isAnimated(d)) { toast(t('anim_none'), 'info', 5000); return; }
  const o = app.settings.animExport ||= { fmt: 'gif', side: 480, fps: 15, quality: 82, secs: 5 };
  o.secs ??= 5;
  if (fmt) o.fmt = fmt;
  const video = await videoSupport();
  if (o.fmt === 'video' && !video) o.fmt = 'gif';
  const name = (d.meta.name || 'animacao').replace(/\.[^.]+$/, '');
  // Prévia: a cena num canvas pequeno, tocando em loop.
  const pv = h('canvas', { width: 320, height: 320 });
  const box = h('div', { class: 'anim-preview checker' }, pv);
  const prevScene = sceneOf(d, 320);
  let stop = false;
  const t0 = performance.now();
  const loop = () => {
    if (stop) return;
    const c = prevScene.frame(((performance.now() - t0) / 1000) % prevScene.seconds);
    if (pv.width !== c.width || pv.height !== c.height) { pv.width = c.width; pv.height = c.height; }
    const x = pv.getContext('2d'); x.clearRect(0, 0, pv.width, pv.height); x.drawImage(c, 0, 0);
    setTimeout(() => requestAnimationFrame(loop), 1000 / 20);
  };
  loop();
  const info = h('p', { class: 'hint small' });
  const sizeOf = () => { const k = Math.min(1, o.side / Math.max(d.width, d.height)); return [Math.round(d.width * k), Math.round(d.height * k)]; };
  const exact = prevScene.delays && !prevScene.layers;
  const upd = () => {
    const [w, hh] = sizeOf();
    const n = scenePlan(prevScene, o.fps).length;
    const len = o.fmt === 'video' && o.secs ? Math.max(o.secs, prevScene.seconds) : prevScene.seconds;
    info.textContent = `${w} × ${hh} px · ${len.toFixed(1)} s · ${n} ${t('wa_frames')}${exact ? '' : ` · ${o.fps} ${t('wa_fps')}`}`;
  };
  const qRow = slider({ label: t('quality'), min: 40, max: 95, value: o.quality, format: (v) => `${v}%`, onChange: (v) => { o.quality = v; saveSettings(); } });
  const lenRow = field(t('anim_video_len'), segmented(LENGTHS.map((v) => ({ value: v, label: v ? `${v} s` : t('anim_one_loop') })), o.secs, (v) => { o.secs = v; saveSettings(); upd(); }, 'sm wrap'));
  const fpsRow = field(t('anim_fps'), segmented([10, 15, 20, 24].map((v) => ({ value: v, label: `${v}` })), o.fps, (v) => { o.fps = v; saveSettings(); upd(); }, 'sm wrap'));
  const sync = () => { qRow.hidden = o.fmt !== 'webp'; lenRow.hidden = o.fmt !== 'video'; fpsRow.hidden = exact; upd(); };
  const formats = [
    { value: 'gif', label: 'GIF' },
    video ? { value: 'video', label: t('anim_video'), icon: 'play' } : null,
    { value: 'webp', label: t('anim_webp') },
    { value: 'sticker', label: t('anim_sticker'), icon: 'whatsapp' },
  ].filter(Boolean);
  const body = h('div', { class: 'wa-sticker' }, box,
    h('div', { class: 'wa-side' },
      field(t('anim_format'), segmented(formats, o.fmt, (v) => { o.fmt = v; saveSettings(); sync(); }, 'sm wrap')),
      field(t('anim_size'), segmented(SIDES.map((v) => ({ value: v, label: `${v}` })), o.side, (v) => { o.side = v; saveSettings(); upd(); }, 'sm wrap')),
      fpsRow, lenRow, qRow, info,
      h('p', { class: 'hint small' }, iconEl('info', 12), ' ', t(d.anim ? 'anim_export_hint_gif' : 'anim_export_hint'))));
  sync();
  const render = async (side, b, forWhatsApp = false) => {
    const scene = sceneOf(d, side);
    if (o.fmt === 'video') return videoBytes(scene, o.fps, o.secs, (k) => b.progress?.(k));
    if (o.fmt === 'webp' && !forWhatsApp) return { bytes: await webpBytes(scene, o.fps, o.quality / 100, (k) => b.progress?.(k)), ext: 'webp' };
    return { bytes: await gifBytes(scene, o.fps, (k) => b.progress?.(k), forWhatsApp ? '#ffffff' : null), ext: 'gif' };
  };
  const go = async () => {
    if (o.fmt === 'sticker') { m.close(); stickerDialog(d.render(), name, sceneOf(d, 1024)); app.settings.waSticker = { ...(app.settings.waSticker || {}), kind: 'animated', anim: 'layers' }; return; }
    const ext = o.fmt === 'gif' ? 'gif' : o.fmt === 'video' ? video.ext : 'webp';
    const file = await P.fs.save({ title: t('save_as'), defaultPath: `${app.info.pictures}/GCP-Fluid Photo/${name}-animado.${ext}`, filters: [{ name: ext.toUpperCase(), extensions: [ext] }] });
    if (!file) return;
    const b = busy(t('anim_rendering'));
    try {
      const out = await render(o.side, b);
      const where = await P.fs.write(file, out.bytes);
      toast(t('saved_to', shownPath(typeof where === 'string' ? where : file)), 'ok', 5000);
    } catch (err) { showError(err); } finally { b.done(); }
  };
  // WhatsApp (ou outro app): vai como arquivo .gif (chega animado, como GIF)
  // ou como vídeo .mp4; nunca como imagem parada.
  const send = async (wa) => {
    const b = busy(t('anim_rendering'));
    try {
      const out = await render(Math.min(o.side, 720), b, true);
      const file = `${app.info.pictures}/GCP-Fluid Photo/WhatsApp/${name.replace(/[^\w-]+/g, '-')}-${Date.now()}.${out.ext}`;
      const where = await P.fs.write(file, out.bytes);
      const path = typeof where === 'string' ? where : file;
      b.done();
      if (wa) { m.close(); await sendToWhatsApp({ files: [path], preview: prevScene.frame(0), kind: out.ext === 'gif' ? 'gif' : 'video' }); }
      else if (P.share) await P.share({ files: [path], title: t('anim_share') });
      else await P.fs.reveal(path);
    } catch (err) { b.done(); showError(err); }
  };
  const m = modal({
    title: t('anim_export_title'), wide: true, body,
    onClose: () => { stop = true; },
    footer: [
      P.share ? btn(t('anim_share'), 'share', () => send(false), 'ghost') : null,
      btn(t('anim_send_wa'), 'whatsapp', () => send(true), 'ghost'),
      btn(t('anim_export_go'), 'download', go, 'primary'),
    ].filter(Boolean),
  });
}

// Salvar (Ctrl+S / Salvar como) de uma imagem animada em GIF ou WebP: mantém
// a animação, no tamanho real da imagem.
export async function animatedFileBytes(d, fmt, quality = 0.85) {
  const scene = sceneOf(d, Math.max(d.width, d.height));
  const fps = app.settings.animExport?.fps || 15;
  return fmt === 'webp' ? webpBytes(scene, fps, quality) : gifBytes(scene, fps);
}
