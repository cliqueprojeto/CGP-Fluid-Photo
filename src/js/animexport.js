// Animação das camadas na tela e na saída: prévia ao vivo no editor, GIF,
// WebP animado (para o computador e a web) e figurinha animada do WhatsApp.
import { app, saveSettings } from './state.js';
import { t } from './i18n.js';
import { h, modal, btn, busy, toast, showError, segmented, field, iconEl, shownPath, slider } from './ui.js';
import { ctx2d } from './doc.js';
import { canvasBytes } from './export.js';
import { encodeGIF } from './gif.js';
import { muxAnimatedWebP, stickerDialog, sendToWhatsApp } from './whatsapp.js';
import { loopSeconds, anyAnim, framePlan } from './anim.js';
import { requestRender } from './stage.js';

const P = window.prisma;

// Cena da animação: duração e um quadro em qualquer tempo, já com a foto
// ajustada pronta (os ajustes não são refeitos a cada quadro).
export function sceneOf(d, maxSide = 1080) {
  const base = d.render({ objects: false });
  const scale = Math.min(1, maxSide / Math.max(d.width, d.height));
  return { seconds: loopSeconds(d.objects) || 2, frame: (tt) => d.renderAt(tt, { base, scale }) };
}

// ---------- prévia no editor ----------
let raf = 0;
export function animPreview(force) {
  const d = app.doc;
  const on = force ?? !app.animPlaying;
  cancelAnimationFrame(raf);
  if (on && !anyAnim(d?.objects)) { app.animPlaying = false; return false; }
  app.animPlaying = on;
  if (on) {
    const t0 = performance.now();
    const tick = () => {
      if (!app.animPlaying || !app.doc) return;
      const D = loopSeconds(app.doc.objects) || 1;
      app.animTime = ((performance.now() - t0) / 1000) % D;
      requestRender();
      raf = requestAnimationFrame(tick);
    };
    tick();
  } else requestRender();
  app.hooks.renderPanel?.();
  return on;
}

const yieldUI = () => new Promise((r) => setTimeout(r, 0));

// Quadros da cena: canvases no tamanho pedido.
async function frames(scene, fps, onProgress) {
  const { n, ms } = framePlan(scene.seconds, fps);
  const out = [];
  for (let i = 0; i < n; i++) {
    out.push(scene.frame((i / n) * scene.seconds));
    onProgress?.(i / n);
    if (i % 4 === 3) await yieldUI();
  }
  return { list: out, ms };
}

export async function gifBytes(scene, fps, onProgress) {
  const { list, ms } = await frames(scene, fps, (k) => onProgress?.(k * 0.4));
  const data = list.map((c) => ctx2d(c).getImageData(0, 0, c.width, c.height));
  await yieldUI();
  onProgress?.(0.5);
  return encodeGIF(data, { width: list[0].width, height: list[0].height, delays: list.map(() => ms) });
}

export async function webpBytes(scene, fps, quality, onProgress) {
  const { list, ms } = await frames(scene, fps, (k) => onProgress?.(k * 0.5));
  const enc = [];
  for (let i = 0; i < list.length; i++) { enc.push(await canvasBytes(list[i], 'image/webp', quality)); onProgress?.(0.5 + (i / list.length) * 0.5); }
  return muxAnimatedWebP(enc, { width: list[0].width, height: list[0].height, durations: list.map(() => ms) });
}

const SIDES = [320, 480, 720, 1080];

export async function animExportDialog(fmt) {
  const d = app.doc;
  if (!d) return;
  if (!anyAnim(d.objects)) { toast(t('anim_none'), 'info', 5000); return; }
  const o = app.settings.animExport ||= { fmt: 'gif', side: 480, fps: 15, quality: 82 };
  if (fmt) o.fmt = fmt;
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
  const upd = () => { const [w, hh] = sizeOf(); const { n } = framePlan(prevScene.seconds, o.fps); info.textContent = `${w} × ${hh} px · ${prevScene.seconds.toFixed(1)} s · ${n} ${t('wa_frames')} · ${o.fps} ${t('wa_fps')}`; };
  upd();
  const qRow = slider({ label: t('quality'), min: 40, max: 95, value: o.quality, format: (v) => `${v}%`, onChange: (v) => { o.quality = v; saveSettings(); } });
  const body = h('div', { class: 'wa-sticker' }, box,
    h('div', { class: 'wa-side' },
      field(t('anim_format'), segmented([{ value: 'gif', label: 'GIF' }, { value: 'webp', label: t('anim_webp') }, { value: 'sticker', label: t('anim_sticker'), icon: 'whatsapp' }], o.fmt, (v) => { o.fmt = v; saveSettings(); qRow.hidden = v !== 'webp'; }, 'sm wrap')),
      field(t('anim_size'), segmented(SIDES.map((v) => ({ value: v, label: `${v}` })), o.side, (v) => { o.side = v; saveSettings(); upd(); }, 'sm wrap')),
      field(t('anim_fps'), segmented([10, 15, 20, 24].map((v) => ({ value: v, label: `${v}` })), o.fps, (v) => { o.fps = v; saveSettings(); upd(); }, 'sm wrap')),
      qRow, info,
      h('p', { class: 'hint small' }, iconEl('info', 12), ' ', t('anim_export_hint'))));
  qRow.hidden = o.fmt !== 'webp';
  const go = async () => {
    if (o.fmt === 'sticker') { m.close(); stickerDialog(d.render(), name, sceneOf(d, 1024)); app.settings.waSticker = { ...(app.settings.waSticker || {}), kind: 'animated', anim: 'layers' }; return; }
    const ext = o.fmt === 'gif' ? 'gif' : 'webp';
    const file = await P.fs.save({ title: t('save_as'), defaultPath: `${app.info.pictures}/GCP-Fluid Photo/${name}-animado.${ext}`, filters: [{ name: ext.toUpperCase(), extensions: [ext] }] });
    if (!file) return;
    const b = busy(t('anim_rendering'));
    try {
      const scene = sceneOf(d, o.side);
      const bytes = o.fmt === 'gif' ? await gifBytes(scene, o.fps, (k) => b.progress?.(k)) : await webpBytes(scene, o.fps, o.quality / 100, (k) => b.progress?.(k));
      const where = await P.fs.write(file, bytes);
      toast(t('saved_to', shownPath(typeof where === 'string' ? where : file)), 'ok', 5000);
    } catch (err) { showError(err); } finally { b.done(); }
  };
  // GIF direto no WhatsApp (ou em outro app): vai como arquivo .gif, então chega animado.
  const sendGif = async (wa) => {
    const b = busy(t('anim_rendering'));
    try {
      const bytes = await gifBytes(sceneOf(d, Math.min(o.side, 720)), o.fps, (k) => b.progress?.(k));
      const file = `${app.info.pictures}/GCP-Fluid Photo/WhatsApp/${name.replace(/[^\w-]+/g, '-')}-${Date.now()}.gif`;
      const where = await P.fs.write(file, bytes);
      const path = typeof where === 'string' ? where : file;
      b.done();
      if (wa) { m.close(); await sendToWhatsApp({ files: [path], preview: prevScene.frame(0) }); }
      else if (P.share) await P.share({ files: [path], title: t('anim_share') });
      else await P.fs.reveal(path);
    } catch (err) { b.done(); showError(err); }
  };
  const m = modal({
    title: t('anim_export_title'), wide: true, body,
    onClose: () => { stop = true; },
    footer: [
      P.share ? btn(t('anim_share'), 'share', () => sendGif(false), 'ghost') : null,
      btn(t('anim_send_wa'), 'whatsapp', () => sendGif(true), 'ghost'),
      btn(t('anim_export_go'), 'download', go, 'primary'),
    ].filter(Boolean),
  });
}
