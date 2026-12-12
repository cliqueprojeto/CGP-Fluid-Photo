// Operações de edição inteligente. Escolhem o melhor motor disponível (IA local,
// serviço dedicado ou modelo na nuvem) e sempre juntam o resultado só onde a
// máscara manda, para não alterar o resto da foto.
import { app, emit, saveSettings } from './state.js';
import { makeCanvas, ctx2d, canvasData, dataToCanvas, scaledCanvas, cloneCanvas } from './doc.js';
import { LocalAI } from './localai.js';
import * as AI from './ai.js';
import { signatureCutout, borderBackgroundMask, applyAlphaMask, featherMask, growMask, maskBounds, inpaintFast, compositeInMask, decontaminate, unionMask, maskArea, trimTransparent } from './removal.js';
import { busy, toast, choiceDialog } from './ui.js';
import { t } from './i18n.js';
import { requestRender, maskChanged, ensureMask } from './stage.js';
import { canvasBytes } from './export.js';
import { ADJUST_DEFAULTS } from './adjust.js';
import { pixelJob, cancelPixel } from './pixel.js';

// ---------- utilidades ----------
function maskToCanvas(mask, w, h) {
  const c = makeCanvas(w, h);
  const id = new ImageData(w, h);
  for (let p = 0; p < mask.length; p++) { id.data[p * 4 + 3] = mask[p]; }
  ctx2d(c).putImageData(id, 0, 0);
  return c;
}

export function resizeMask(mask, w, h, W, H) {
  if (w === W && h === H) return mask;
  const src = maskToCanvas(mask, w, h);
  const c = makeCanvas(W, H);
  const x = ctx2d(c);
  x.imageSmoothingQuality = 'high';
  x.drawImage(src, 0, 0, W, H);
  const d = x.getImageData(0, 0, W, H).data;
  const out = new Uint8Array(W * H);
  for (let p = 0; p < out.length; p++) out[p] = d[p * 4 + 3];
  return out;
}

// ---------- cancelamento ----------
// Cada operação guarda a "geração" de cancelamento ao começar; se o usuário
// cancelar, a geração muda, o trabalho em andamento é encerrado (processo nativo,
// worker, chamadas à nuvem) e a operação para no próximo passo.
let cancelGen = 0;
export function cancelAI() { cancelGen++; samKey = ''; LocalAI.cancel(); AI.abortAll(); cancelPixel(); }
const CANCEL = { onCancel: () => cancelAI() };
function guard() { const g = cancelGen; return () => { if (g !== cancelGen) throw new Error('cancelled'); }; }

function progressLabel(b, label) {
  return (p) => {
    if (p.stage === 'running') return b.progress(null, t('processing_local'));
    if (p.total) b.progress(p.loaded / p.total, `${label} · ${Math.round(p.loaded / 1048576)}/${Math.round(p.total / 1048576)} MB`);
  };
}

const hasKey = (pid) => !!app.keys[pid];
const CLOUD_IDS = ['gemini', 'openai', 'anthropic', 'openrouter', 'xai', 'mistral', 'groq', 'removebg', 'photoroom'];
export const cloudConfigured = () => CLOUD_IDS.some(hasKey);

// Onde a IA trabalha: com uma chave de nuvem configurada, a nuvem vem primeiro e
// nada é baixado; o processamento local só entra se for escolhido (aqui ou num
// motor específico) ou quando não há nuvem.
export function processing() {
  const p = app.settings.ai?.processing || 'auto';
  if (p === 'local' || p === 'cloud') return p;
  return cloudConfigured() ? 'cloud' : 'local';
}
export const isLocal = () => processing() === 'local';

export function aiRole(role) {
  const r = app.settings.ai?.[role];
  if (r?.provider && r?.model && (hasKey(r.provider) || r.provider === 'ollama')) return r;
  // Sem papel definido: usa o agente para visão.
  if (role === 'vision') { const a = app.settings.ai?.agent; if (a?.provider && (hasKey(a.provider) || a.provider === 'ollama')) return a; }
  if (role === 'edit') {
    for (const pid of ['gemini', 'openai']) {
      const m = app.settings.ai?.models?.[pid]?.edit?.[0];
      if (m && hasKey(pid)) return { provider: pid, model: m };
    }
  }
  return null;
}

// Modelo do Gemini que devolve máscaras de recorte (a família 2.5).
export function segModel() {
  if (!hasKey('gemini')) return null;
  const m = app.settings.ai?.models?.gemini;
  return m?.seg?.[0] || AI.segModels(m?.list || [])[0] || null;
}

function snapshotURL(canvas, max = 1536, mime = 'image/jpeg') {
  const c = Math.max(canvas.width, canvas.height) > max ? scaledCanvas(canvas, max) : canvas;
  return { dataURL: c.toDataURL(mime, 0.9), w: c.width, h: c.height };
}

// ---------- segmentação local ----------
async function localSegment(kind, b) {
  const d = app.doc;
  const check = guard();
  const small = Math.max(d.width, d.height) > 1600 ? scaledCanvas(d.base, 1600) : d.base;
  const m = await LocalAI.segment(kind, canvasData(small), progressLabel(b, t('downloading_model')));
  check();
  return resizeMask(m, small.width, small.height, d.width, d.height);
}

let samKey = '';
let samScale = 1;
export async function samPrepare(b) {
  const d = app.doc;
  const key = `${d.meta.name}|${d.baseVersion}|${d.width}x${d.height}`;
  if (samKey === key) return;
  const small = Math.max(d.width, d.height) > 1024 ? scaledCanvas(d.base, 1024) : d.base;
  samScale = small.width / d.width;
  await LocalAI.samEmbed(canvasData(small), key, b ? progressLabel(b, t('downloading_model')) : undefined);
  samKey = key;
}

export async function samSelect(points, labels, box) {
  const d = app.doc;
  const pts = points.map(([x, y]) => [x * samScale, y * samScale]);
  const bx = box ? { x: box.x * samScale, y: box.y * samScale, w: box.w * samScale, h: box.h * samScale } : null;
  const sw = Math.round(d.width * samScale), sh = Math.round(d.height * samScale);
  const m = await LocalAI.samMask(pts, labels, bx);
  return resizeMask(m, sw, sh, d.width, d.height).map((v) => (v > 127 ? 255 : 0));
}

// Máscara de uma caixa: SAM com pontos internos, ou a própria caixa.
async function boxMask(box, b) {
  const d = app.doc;
  if (isLocal()) {
    try {
      await samPrepare(b);
      const cx = box.x + box.w / 2, cy = box.y + box.h / 2;
      const m = await samSelect([[cx, cy]], [1], box);
      // Recorta ao redor da caixa (com folga) para o SAM não vazar para o fundo.
      const out = new Uint8Array(d.width * d.height);
      const pad = Math.max(box.w, box.h) * 0.08;
      const x0 = Math.max(0, Math.floor(box.x - pad)), y0 = Math.max(0, Math.floor(box.y - pad)), x1 = Math.min(d.width, Math.ceil(box.x + box.w + pad)), y1 = Math.min(d.height, Math.ceil(box.y + box.h + pad));
      for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) out[y * d.width + x] = m[y * d.width + x];
      if (maskArea(out) > box.w * box.h * 0.08) return out;
    } catch (err) { if (/cancelled/.test(err.message)) throw err; console.warn('sam', err); }
  }
  const out = new Uint8Array(d.width * d.height);
  for (let y = Math.max(0, Math.floor(box.y)); y < Math.min(d.height, box.y + box.h); y++) for (let x = Math.max(0, Math.floor(box.x)); x < Math.min(d.width, box.x + box.w); x++) out[y * d.width + x] = 255;
  return out;
}

// Máscara enviada pelo Gemini: PNG do tamanho da caixa.
async function geminiMask(det, d) {
  const url = det.mask.startsWith('data:') ? det.mask : `data:image/png;base64,${det.mask}`;
  const im = new Image();
  im.src = url;
  await im.decode();
  const bx = det.px;
  const c = makeCanvas(d.width, d.height);
  ctx2d(c).drawImage(im, bx.x, bx.y, bx.w, bx.h);
  const data = ctx2d(c).getImageData(0, 0, d.width, d.height).data;
  const out = new Uint8Array(d.width * d.height);
  for (let p = 0; p < out.length; p++) out[p] = data[p * 4];
  return out;
}

// ---------- detecção ----------
export async function detectObjects(query = '') {
  const seg = segModel();
  const role = seg ? { provider: 'gemini', model: seg } : aiRole('vision');
  if (!role) throw new Error(t('need_ai_vision'));
  const d = app.doc;
  const check = guard();
  const b = busy(t('detecting'), role.model, CANCEL);
  try {
    const img = snapshotURL(d.render({ objects: false }), 1280);
    const dets = await AI.detect({ provider: role.provider, model: role.model, image: img, query, masks: !!seg });
    check();
    app.detections = dets.map((x, i) => ({ ...x, id: i + 1, on: false, px: { x: x.box.x * d.width, y: x.box.y * d.height, w: x.box.w * d.width, h: x.box.h * d.height } }));
    requestRender();
    emit('detections');
    return app.detections.map((x) => ({ id: x.id, label: x.label, box: x.box }));
  } finally { b.done(); }
}

export async function masksForDetections(dets, b) {
  const d = app.doc;
  let mask = new Uint8Array(d.width * d.height);
  for (const det of dets) {
    let m = null;
    if (det.mask) { try { m = await geminiMask(det, d); } catch { m = null; } }
    if (!m || maskArea(m) < 16) m = await boxMask(det.px, b);
    mask = unionMask(mask, m);
  }
  return mask;
}

// ---------- preenchimento ----------
function cropRegion(d, mask, minSide = 256) {
  const bb = maskBounds(mask, d.width, d.height, 10);
  if (!bb) return null;
  // Contexto ao redor: o modelo precisa ver o entorno para continuar o fundo.
  const side = Math.max(minSide, Math.max(bb.w, bb.h) * 2.2);
  let x = Math.round(bb.x + bb.w / 2 - side / 2), y = Math.round(bb.y + bb.h / 2 - side / 2);
  let w = Math.round(side), h = Math.round(side);
  if (w > d.width) { w = d.width; x = 0; } else x = Math.max(0, Math.min(d.width - w, x));
  if (h > d.height) { h = d.height; y = 0; } else y = Math.max(0, Math.min(d.height - h, y));
  return { x, y, w, h };
}

function sub(canvas, r, W, H) {
  const c = makeCanvas(W ?? r.w, H ?? r.h);
  const x = ctx2d(c);
  x.imageSmoothingQuality = 'high';
  x.drawImage(canvas, r.x, r.y, r.w, r.h, 0, 0, c.width, c.height);
  return c;
}

function subMask(mask, mw, r, W, H) {
  const out = new Uint8Array(r.w * r.h);
  for (let y = 0; y < r.h; y++) out.set(mask.subarray((r.y + y) * mw + r.x, (r.y + y) * mw + r.x + r.w), y * r.w);
  return W ? resizeMask(out, r.w, r.h, W, H) : out;
}

function pasteRegion(base, patch, r) {
  const out = cloneCanvas(base);
  ctx2d(out).drawImage(patch, 0, 0, patch.width, patch.height, r.x, r.y, r.w, r.h);
  return out;
}

async function urlToCanvas(url, w, h) {
  const im = new Image();
  im.src = url;
  await im.decode();
  const c = makeCanvas(w, h);
  const x = ctx2d(c);
  x.imageSmoothingQuality = 'high';
  x.drawImage(im, 0, 0, w, h);
  return c;
}

export function fillEngine() {
  const pref = app.settings.ai?.fillEngine || 'auto';
  if (pref !== 'auto') return pref;
  if (processing() === 'cloud') return aiRole('edit') ? 'cloud' : 'ask';
  return 'lama';
}

// A nuvem configurada não faz esta tarefa: pergunta antes de baixar qualquer modelo.
async function askEngine(kind) {
  const st = await LocalAI.status().catch(() => ({}));
  const local = kind === 'bg' ? 'birefnet' : 'lama';
  if (st[local]) return local;
  const v = await choiceDialog(t(kind === 'bg' ? 'ask_bg_title' : 'ask_fill_title'), t(kind === 'bg' ? 'ask_bg_text' : 'ask_fill_text', MODEL_SIZE[local]), [
    { label: t('cancel'), value: null, cls: 'ghost' },
    { label: t(kind === 'bg' ? 'engine_border' : 'engine_fast'), value: kind === 'bg' ? 'border' : 'fast', cls: 'ghost' },
    { label: t('use_local_model', t(`engine_${local}`)), value: local, cls: 'primary' },
  ]);
  if (!v) throw new Error('cancelled');
  // Escolher o modelo local fica salvo como o motor desta tarefa.
  if (v === local) { app.settings.ai[kind === 'bg' ? 'bgEngine' : 'fillEngine'] = local; saveSettings(); }
  return v;
}
const MODEL_SIZE = { birefnet: 214, lama: 208, modnet: 26, sam: 40 };

// Remove o conteúdo da máscara preenchendo com o fundo.
export async function fillMask(mask, label = 'remove') {
  const d = app.doc;
  let engine = fillEngine();
  if (engine === 'ask') engine = await askEngine('fill');
  const check = guard();
  const hard = growMask(mask, d.width, d.height, Math.max(3, Math.round(Math.max(d.width, d.height) / 400)));
  const r = cropRegion(d, hard, engine === 'lama' ? 512 : 384);
  if (!r) throw new Error(t('mask_empty'));
  const b = busy(t('removing'), engine === 'cloud' ? aiRole('edit')?.model : t(`engine_${engine}`), CANCEL);
  try {
    let patchFull;
    const region = sub(d.base, r);
    const rmask = subMask(hard, d.width, r);
    if (engine === 'lama') {
      const S = 512;
      const crop = sub(d.base, r, S, S);
      const m = resizeMask(rmask, r.w, r.h, S, S).map((v) => (v > 40 ? 255 : 0));
      const out = await LocalAI.lama(canvasData(crop), m, progressLabel(b, t('downloading_model')));
      check();
      const res = dataToCanvas({ width: S, height: S, data: out });
      patchFull = makeCanvas(r.w, r.h);
      const px = ctx2d(patchFull);
      px.imageSmoothingQuality = 'high';
      px.drawImage(res, 0, 0, r.w, r.h);
    } else if (engine === 'cloud') {
      const role = aiRole('edit');
      if (!role) throw new Error(t('need_ai_edit'));
      const max = 1024;
      const k = Math.min(1, max / Math.max(r.w, r.h));
      const cw = Math.round(r.w * k), ch = Math.round(r.h * k);
      const crop = sub(d.base, r, cw, ch);
      const m = resizeMask(rmask, r.w, r.h, cw, ch);
      const overlay = cloneCanvas(crop);
      const ox = ctx2d(overlay);
      const mc = maskToCanvas(m.map((v) => (v > 40 ? 255 : 0)), cw, ch);
      const red = makeCanvas(cw, ch); const rx = ctx2d(red);
      rx.drawImage(mc, 0, 0); rx.globalCompositeOperation = 'source-in'; rx.fillStyle = 'rgba(255,0,0,0.85)'; rx.fillRect(0, 0, cw, ch);
      ox.drawImage(red, 0, 0);
      // Máscara no formato da OpenAI: transparente onde editar.
      const om = makeCanvas(cw, ch); const omx = ctx2d(om);
      omx.fillStyle = '#000'; omx.fillRect(0, 0, cw, ch); omx.globalCompositeOperation = 'destination-out'; omx.drawImage(mc, 0, 0);
      const url = await AI.cloudInpaint({ provider: role.provider, model: role.model, imageURL: crop.toDataURL('image/png'), maskURL: om.toDataURL('image/png'), overlayURL: overlay.toDataURL('image/png') });
      check();
      patchFull = await urlToCanvas(url, r.w, r.h);
    } else {
      patchFull = dataToCanvas(inpaintFast(canvasData(region), rmask));
    }
    check();
    // Junta só dentro da máscara (suavizada): o resto fica idêntico.
    const merged = compositeInMask(canvasData(region), canvasData(patchFull), rmask, Math.max(2, Math.round(Math.max(r.w, r.h) / 300)));
    const out = pasteRegion(d.base, dataToCanvas(merged), r);
    d.setBase(out, label);
    emit('doc-changed');
    requestRender();
  } finally { b.done(); }
}

// ---------- fundo ----------
export function bgEngine(subject) {
  const pref = app.settings.ai?.bgEngine || 'auto';
  if (pref !== 'auto') return pref;
  if (processing() === 'cloud') {
    if (hasKey('removebg')) return 'removebg';
    if (hasKey('photoroom')) return 'photoroom';
    if (segModel()) return 'gemini';
    return 'ask';
  }
  return subject === 'person' ? 'modnet' : 'birefnet';
}

const SUBJECT_QUERY = { person: 'the person or people', product: 'the main product or object', auto: 'the main foreground subject(s) (people, animals, products or objects in focus)' };

export async function removeBackground({ subject = 'auto', replace = null, feather = 1, clean = true, engine } = {}) {
  const d = app.doc;
  engine ||= bgEngine(subject);
  if (engine === 'ask') engine = await askEngine('bg');
  const check = guard();
  const b = busy(t('removing_bg'), engine === 'gemini' ? segModel() : t(`engine_${engine}`), CANCEL);
  try {
    let mask;
    if (engine === 'birefnet' || engine === 'modnet') mask = await localSegment(engine, b);
    else if (engine === 'removebg' || engine === 'photoroom') {
      const src = Math.max(d.width, d.height) > 4000 ? scaledCanvas(d.base, 4000) : d.base;
      const bytes = await AI.removeBgService(engine, await canvasBytes(src));
      check();
      const cut = await urlToCanvas(URL.createObjectURL(new Blob([bytes], { type: 'image/png' })), d.width, d.height);
      const cd = canvasData(cut).data;
      mask = new Uint8Array(d.width * d.height);
      for (let p = 0; p < mask.length; p++) mask[p] = cd[p * 4 + 3];
    } else if (engine === 'gemini') {
      const model = segModel() || aiRole('vision')?.model;
      const img = snapshotURL(d.base, 1280);
      const dets = await AI.detect({ provider: 'gemini', model, image: img, query: SUBJECT_QUERY[subject] || SUBJECT_QUERY.auto, masks: true });
      check();
      const px = dets.map((x) => ({ ...x, px: { x: x.box.x * d.width, y: x.box.y * d.height, w: x.box.w * d.width, h: x.box.h * d.height } }));
      mask = await masksForDetections(px, b);
      check();
      // A máscara da nuvem vem em baixa resolução: as bordas são ajustadas às da foto.
      b.update(t('refining_edges'));
      mask = await refineMask(d.base, mask);
      check();
    } else {
      mask = borderBackgroundMask(canvasData(d.base), app.settings.bgTolerance ?? 26).map((v) => 255 - v);
    }
    check();
    if (!mask || maskArea(mask, 60) < 32) throw new Error(t('nothing_found'));
    if (feather > 0) mask = featherMask(mask, d.width, d.height, feather);
    let img = applyAlphaMask(canvasData(d.base), mask, true);
    if (clean) img = decontaminate(img, 2);
    let out = dataToCanvas(img);
    if (replace) out = replaceBackground(out, replace, d.base);
    app.refineSource = d.base;
    d.setBase(out, 'remove-bg');
    emit('doc-changed');
    requestRender();
    return { ok: true, engine };
  } finally { b.done(); }
}

// Ajuste fino da máscara pelas bordas da foto (filtro guiado, num worker).
async function refineMask(canvas, mask) {
  const W = canvas.width, H = canvas.height;
  const k = Math.min(1, 1600 / Math.max(W, H));
  const small = k < 1 ? scaledCanvas(canvas, 1600) : canvas;
  const sm = k < 1 ? resizeMask(mask, W, H, small.width, small.height) : mask;
  const out = await pixelJob('guided', { img: canvasData(small), mask: sm, r: Math.max(4, Math.round(Math.max(small.width, small.height) / 220)), eps: 0.004 });
  return k < 1 ? resizeMask(out, small.width, small.height, W, H) : out;
}

export function replaceBackground(cut, how, original) {
  const c = makeCanvas(cut.width, cut.height);
  const x = ctx2d(c);
  if (how === 'blur' && original) { x.filter = `blur(${Math.max(8, Math.round(Math.max(c.width, c.height) / 80))}px)`; x.drawImage(original, 0, 0); x.filter = 'none'; }
  else if (how && how.startsWith('#')) { x.fillStyle = how; x.fillRect(0, 0, c.width, c.height); }
  else if (how === 'gradient') { const g = x.createLinearGradient(0, 0, c.width, c.height); g.addColorStop(0, '#e0e7ff'); g.addColorStop(1, '#fce7f3'); x.fillStyle = g; x.fillRect(0, 0, c.width, c.height); }
  x.drawImage(cut, 0, 0);
  return c;
}

// ---------- pessoas e objetos ----------
export async function removePeople(query = '') {
  const d = app.doc;
  let mask = null;
  const check = guard();
  if (segModel() || aiRole('vision')) {
    await detectObjects(query || 'people / persons');
    check();
    const people = app.detections;
    if (people.length) { const b = busy(t('selecting'), '', CANCEL); try { mask = await masksForDetections(people, b); } finally { b.done(); } }
  }
  if (!mask && isLocal()) {
    const b = busy(t('selecting'), t('engine_modnet'), CANCEL);
    try { mask = (await localSegment('modnet', b)).map((v) => (v > 90 ? 255 : 0)); } finally { b.done(); }
  }
  check();
  if (!mask || maskArea(mask) < 32) throw new Error(t(cloudConfigured() || isLocal() ? 'no_people' : 'need_ai_vision'));
  app.detections = [];
  await fillMask(growMask(mask, d.width, d.height, Math.max(4, Math.round(Math.max(d.width, d.height) / 250))), 'remove-people');
  return { ok: true };
}

export async function removeByQuery(query) {
  const d = app.doc;
  await detectObjects(query);
  if (!app.detections.length) throw new Error(t('nothing_found'));
  const b = busy(t('selecting'), '', CANCEL);
  let mask;
  try { mask = await masksForDetections(app.detections, b); } finally { b.done(); }
  app.detections = [];
  await fillMask(growMask(mask, d.width, d.height, Math.max(3, Math.round(Math.max(d.width, d.height) / 300))), 'remove-object');
}

export async function removeDetections(ids, boxesFrac) {
  const d = app.doc;
  let dets = app.detections.filter((x) => ids?.includes(x.id));
  if (boxesFrac?.length) dets = dets.concat(boxesFrac.map((bx) => ({ label: 'box', px: { x: bx.x * d.width, y: bx.y * d.height, w: bx.w * d.width, h: bx.h * d.height } })));
  if (!dets.length) throw new Error(t('nothing_selected'));
  const b = busy(t('selecting'), '', CANCEL);
  let mask;
  try { mask = await masksForDetections(dets, b); } finally { b.done(); }
  app.detections = app.detections.filter((x) => !dets.includes(x));
  await fillMask(growMask(mask, d.width, d.height, Math.max(3, Math.round(Math.max(d.width, d.height) / 300))), 'remove-object');
}

export async function keepOnly(query) {
  const d = app.doc;
  await detectObjects(query);
  if (!app.detections.length) throw new Error(t('nothing_found'));
  const b = busy(t('selecting'), '', CANCEL);
  let mask;
  try { mask = await masksForDetections(app.detections, b); } finally { b.done(); }
  app.detections = [];
  cutoutMask(featherMask(mask, d.width, d.height, 1), true);
}

// Aplica a máscara como transparência (manter ou apagar a seleção).
export function cutoutMask(mask, keep = true) {
  const d = app.doc;
  const out = dataToCanvas(decontaminate(applyAlphaMask(canvasData(d.base), mask, keep), 2));
  app.refineSource = d.base;
  d.setBase(out, keep ? 'keep-selection' : 'erase-selection');
  emit('doc-changed');
  requestRender();
}

export function signature(opts) {
  const d = app.doc;
  const img = signatureCutout(canvasData(app.signatureSource || d.base), opts);
  return dataToCanvas(img);
}

export function trimToContent() {
  const d = app.doc;
  const r = trimTransparent(canvasData(d.base), 4);
  if (!r || (r.w === d.width && r.h === d.height)) return false;
  const c = makeCanvas(r.w, r.h);
  ctx2d(c).drawImage(d.base, -r.x, -r.y);
  d.transform(c, [1, 0, 0, 1, -r.x, -r.y], 0, 'trim');
  emit('doc-changed');
  requestRender();
  return true;
}

// Pincéis de refinamento da transparência (apagar / restaurar do original).
let alphaWork = null;
export function alphaStroke({ phase, x, y, from }) {
  const d = app.doc;
  if (phase === 'down') {
    alphaWork = cloneCanvas(d.base);
    d.setBase(alphaWork, app.tool);
  }
  if (!alphaWork) return;
  const r = app.brush.size / 2;
  const pts = [];
  if (from) { const dist = Math.hypot(x - from[0], y - from[1]); const step = Math.max(1, r / 4); for (let s = step; s <= dist; s += step) pts.push([from[0] + ((x - from[0]) * s) / dist, from[1] + ((y - from[1]) * s) / dist]); }
  pts.push([x, y]);
  const cx = ctx2d(alphaWork);
  for (const [px, py] of pts) {
    if (phase === 'up') break;
    const g = cx.createRadialGradient(px, py, r * app.brush.hardness, px, py, r);
    g.addColorStop(0, 'rgba(0,0,0,1)'); g.addColorStop(1, 'rgba(0,0,0,0)');
    if (app.tool === 'alpha-erase') {
      cx.save(); cx.globalCompositeOperation = 'destination-out'; cx.fillStyle = g; cx.beginPath(); cx.arc(px, py, r, 0, Math.PI * 2); cx.fill(); cx.restore();
    } else if (app.refineSource) {
      const s = Math.ceil(r * 2) + 2;
      const tmp = makeCanvas(s, s); const tx = ctx2d(tmp);
      const g2 = tx.createRadialGradient(s / 2, s / 2, r * app.brush.hardness, s / 2, s / 2, r);
      g2.addColorStop(0, 'rgba(0,0,0,1)'); g2.addColorStop(1, 'rgba(0,0,0,0)');
      tx.fillStyle = g2; tx.fillRect(0, 0, s, s);
      tx.globalCompositeOperation = 'source-in';
      tx.drawImage(app.refineSource, px - s / 2, py - s / 2, s, s, 0, 0, s, s);
      cx.drawImage(tmp, px - s / 2, py - s / 2);
    }
  }
  d.baseVersion++; d.touch();
  if (phase === 'up') { alphaWork = null; emit('doc-changed'); }
  requestRender();
}

// Seleção por clique (SAM): pontos positivos/negativos sobre a máscara atual.
export async function samClick(x, y, positive, newObject) {
  const d = app.doc;
  ensureMask();
  if (newObject || !app.samPoints?.length) { app.samBase = app.mask.data.slice(); app.samPoints = []; }
  app.samPoints.push([x, y, positive ? 1 : 0]);
  const b = samKey ? null : busy(t('preparing_selection'), t('engine_sam'), CANCEL);
  try {
    await samPrepare(b);
    const m = await samSelect(app.samPoints.map((p) => [p[0], p[1]]), app.samPoints.map((p) => p[2]));
    app.mask.data = unionMask(app.samBase, m);
    maskChanged();
    emit('mask-updated');
  } catch (err) {
    app.samPoints.pop();
    if (/cancelled/.test(err.message)) toast(t('cancelled'), 'info'); else toast(`${t('local_ai_failed')}: ${err.message}`, 'error', 6000);
  } finally { b?.done(); }
}

export async function samBox(box) {
  ensureMask();
  const b = busy(t('selecting'), t('engine_sam'), CANCEL);
  try {
    const m = await boxMask(box, b);
    app.mask.data = unionMask(app.mask.data, m);
    app.samPoints = [];
    maskChanged();
    emit('mask-updated');
  } finally { b.done(); }
}

export async function cloudEditWhole(prompt) {
  const role = aiRole('edit');
  if (!role) throw new Error(t('need_ai_edit'));
  const d = app.doc;
  const check = guard();
  const b = busy(t('ai_editing'), role.model, CANCEL);
  try {
    const src = Math.max(d.width, d.height) > 1536 ? scaledCanvas(d.render({ objects: false }), 1536) : d.render({ objects: false });
    const url = await AI.cloudEdit({ provider: role.provider, model: role.model, imageURL: src.toDataURL('image/png'), prompt });
    check();
    const out = await urlToCanvas(url, d.width, d.height);
    d.setBase(out, 'ai-edit');
    // A imagem enviada já levava os ajustes: zera-os para não aplicar duas vezes.
    d.adjust = { ...ADJUST_DEFAULTS };
    d.filter = 'none';
    emit('doc-changed');
    requestRender();
  } finally { b.done(); }
}

export function snapshotForAI(max = 1024) {
  if (!app.doc) return null;
  return snapshotURL(app.doc.render(), max);
}
