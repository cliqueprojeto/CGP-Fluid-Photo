// Operações de edição inteligente. A IA trabalha na nuvem (Gemini, OpenAI,
// remove.bg, Photoroom); nada é baixado nem roda como IA no computador. Sem
// nuvem, o recorte simples e o preenchimento sensível ao conteúdo funcionam
// localmente, sem IA. O resultado entra só onde a máscara manda, para não
// alterar o resto da foto.
import { app, emit } from './state.js';
import { makeCanvas, ctx2d, canvasData, dataToCanvas, scaledCanvas, cloneCanvas } from './doc.js';
import * as AI from './ai.js';
import { refineBoxMask, localSegments, segmentAt } from './detect-local.js';
import { colorBandRefine } from './removal.js';
import { signatureCutout, borderBackgroundMask, applyAlphaMask, featherMask, growMask, maskBounds, inpaintFast, compositeInMask, decontaminate, unionMask, subtractMask, maskArea, trimTransparent, skyInBox } from './removal.js';
import { busy, toast } from './ui.js';
import { errorLine } from './errors.js';
import { t } from './i18n.js';
import { requestRender, maskChanged, ensureMask } from './stage.js';
import { canvasBytes } from './export.js';
import { ADJUST_DEFAULTS } from './adjust.js';
import { pixelJob, cancelPixel } from './pixel.js';
import { stampCanvas, stampSpacing } from './brush.js';
import * as R from './retouch.js';
import * as B from './beauty.js';
import { target, toTarget, toDoc, boxToTarget, boxToDoc, maskToDoc, targetScale } from './target.js';

// ---------- utilidades ----------
function maskToCanvas(mask, w, h) {
  const c = makeCanvas(w, h);
  const id = new ImageData(w, h);
  for (let p = 0; p < mask.length; p++) { id.data[p * 4 + 3] = mask[p]; }
  ctx2d(c).putImageData(id, 0, 0);
  return c;
}

export function mixImages(a, b, k) {
  const out = new Uint8ClampedArray(a.data.length);
  for (let i = 0; i < out.length; i++) out[i] = a.data[i] + (b.data[i] - a.data[i]) * k;
  return { width: a.width, height: a.height, data: out };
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
// cancelar, a geração muda, as chamadas à nuvem e o worker de pixels são
// encerrados e a operação para no próximo passo.
let cancelGen = 0;
export function cancelAI() { cancelGen++; AI.abortAll(); cancelPixel(); }
const CANCEL = { onCancel: () => cancelAI() };
function guard() { const g = cancelGen; return () => { if (g !== cancelGen) throw new Error('cancelled'); }; }
const isCancel = (err) => /cancel|abort/i.test(String(err?.message || err));

const hasKey = (pid) => !!app.keys[pid];
const CLOUD_IDS = ['gemini', 'openai', 'anthropic', 'openrouter', 'xai', 'mistral', 'groq', 'removebg', 'photoroom'];
export const cloudConfigured = () => CLOUD_IDS.some(hasKey);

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

const geminiIds = () => { const m = app.settings.ai?.models?.gemini; return [...(m?.seg || []), ...(m?.list || [])]; };
// Modelos do Gemini que traçam contornos, do melhor para o reserva.
export function segModels() {
  if (!hasKey('gemini')) return [];
  const all = AI.segModels(geminiIds());
  const pick = app.settings.ai?.seg?.provider === 'gemini' ? app.settings.ai.seg.model : null;
  return pick ? [pick, ...all.filter((m) => m !== pick)] : all;
}
export const segModel = () => segModels()[0] || null;
// Detecção só de caixas: um modelo rápido com visão.
export function detectRole() {
  if (hasKey('gemini')) { const m = AI.boxModels(geminiIds())[0]; if (m) return { provider: 'gemini', model: m }; }
  return aiRole('vision');
}

function snapshotURL(canvas, max = 1536, mime = 'image/jpeg') {
  const c = Math.max(canvas.width, canvas.height) > max ? scaledCanvas(canvas, max) : canvas;
  return { dataURL: c.toDataURL(mime, 0.9), w: c.width, h: c.height };
}

const pxBox = (box, f) => ({ x: f.x + box.x * f.w, y: f.y + box.y * f.h, w: box.w * f.w, h: box.h * f.h });
// Caixa com folga, dentro da foto.
function padBox(b, k, W, H, min = 48) {
  const px = Math.max(min, b.w * k), py = Math.max(min, b.h * k);
  const x = Math.max(0, Math.floor(b.x - px)), y = Math.max(0, Math.floor(b.y - py));
  return { x, y, w: Math.min(W, Math.ceil(b.x + b.w + px)) - x, h: Math.min(H, Math.ceil(b.y + b.h + py)) - y };
}
export function rectMask(b, W, H) {
  const out = new Uint8Array(W * H);
  for (let y = Math.max(0, Math.floor(b.y)); y < Math.min(H, b.y + b.h); y++) out.fill(255, y * W + Math.max(0, Math.floor(b.x)), y * W + Math.min(W, Math.ceil(b.x + b.w)));
  return out;
}

// Desenha o contorno devolvido pela nuvem numa máscara do tamanho da foto.
// frame: o retângulo da foto (px) que a imagem enviada mostrava. Só a área ao
// redor da caixa é desenhada: contornos soltos longe do objeto não entram.
async function shapeToMask(shape, frame, box, W, H) {
  const bx = pxBox(box, frame);
  const r = padBox(bx, 0.06, W, H, 12);
  if (r.w < 2 || r.h < 2) return null;
  const c = makeCanvas(r.w, r.h);
  const x = ctx2d(c);
  x.fillStyle = '#fff';
  if (shape.kind === 'png') {
    const im = new Image();
    im.src = shape.url;
    await im.decode();
    x.drawImage(im, bx.x - r.x, bx.y - r.y, bx.w, bx.h);
  } else {
    x.setTransform(frame.w / 1000, 0, 0, frame.h / 1000, frame.x - r.x, frame.y - r.y);
    if (shape.kind === 'path') x.fill(new Path2D(shape.d));
    else { x.beginPath(); shape.pts.forEach(([px, py], i) => (i ? x.lineTo(px, py) : x.moveTo(px, py))); x.closePath(); x.fill(); }
  }
  const data = x.getImageData(0, 0, r.w, r.h).data;
  const out = new Uint8Array(W * H);
  let any = 0;
  for (let yy = 0; yy < r.h; yy++) for (let xx = 0; xx < r.w; xx++) { const v = data[(yy * r.w + xx) * 4]; if (v) { out[(r.y + yy) * W + r.x + xx] = v; any++; } }
  return any > 16 ? out : null;
}

// Segmentação pela nuvem: contornos de objetos por texto, por um ponto ou de
// um recorte (region). Tenta o próximo modelo se o primeiro falhar.
export async function cloudSegment({ query = '', point = null, single = false, region = null, skip = 0 } = {}) {
  const d = target();
  const W = d.width, H = d.height;
  const models = segModels();
  if (!models.length) throw new Error(t('need_seg'));
  const frame = region || { x: 0, y: 0, w: W, h: H };
  const src = region ? sub(d.base, region) : d.base;
  const image = snapshotURL(src, 1280);
  const pt = point ? { x: (point.x - frame.x) / frame.w, y: (point.y - frame.y) / frame.h } : null;
  let items = null, lastErr = null;
  for (const model of models.slice(skip, skip + 3)) {
    try { items = await AI.segment({ model, image, query, point: pt, single }); break; } catch (err) { if (isCancel(err)) throw err; lastErr = err; console.warn('segment', model, err.message); }
  }
  if (!items) throw lastErr || new Error(t('nothing_found'));
  for (const it of items) {
    it.px = pxBox(it.box, frame);
    it.mask = it.shape ? await shapeToMask(it.shape, frame, it.box, W, H).catch(() => null) : null;
    it.outline = !!it.mask;
    if (!it.mask) it.mask = rectMask(it.px, W, H);
  }
  return items;
}
const unionAll = (items, W, H) => items.reduce((m, it) => unionMask(m, it.mask), new Uint8Array(W * H));

// Fração da caixa a que está dentro da caixa b.
function inside(a, b) {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x), h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  return w > 0 && h > 0 ? (w * h) / (a.w * a.h) : 0;
}

// Contorno de um objeto já localizado: recorta ao redor da caixa (com folga) e
// pede o contorno do recorte, que sai muito mais fiel que o da foto inteira.
async function cropSegment(det) {
  const d = target();
  const W = d.width, H = d.height;
  const region = padBox(det.px, 0.18, W, H);
  const lum = regionLuma(d.base, region);
  // O mesmo pedido às vezes volta com um contorno bom e às vezes torto: pede
  // dois em paralelo e fica com o que segue melhor as bordas reais da foto.
  // Contorno que enche a caixa inteira (o modelo desistindo, um retângulo)
  // ganha uma nova tentativa com o próximo modelo.
  let best = null;
  const attempt = async (skip) => {
    const runs = await Promise.allSettled([0, 1].map(() => cloudSegment({ query: det.label, single: true, region, skip })));
    for (const r of runs) {
      if (r.status === 'rejected') { if (isCancel(r.reason)) throw r.reason; console.warn('crop-segment', r.reason?.message); continue; }
      const it = r.value.filter((x) => x.outline).sort((a, b) => overlap(b.px, det.px) - overlap(a.px, det.px))[0];
      if (!it) continue;
      const fill = boxFill(it.mask, det.px, W);
      const score = edgeScore(it.mask, lum, region, W) - (fill > 0.9 ? 1 : 0);
      if (!best || score > best.score) best = { mask: it.mask, fill, score };
    }
  };
  await attempt(0);
  if ((!best || best.fill > 0.9) && segModels().length > 1) await attempt(1);
  if (best) return { label: det.label, px: det.px, mask: best.mask, outline: true };
  return { label: det.label, px: det.px, mask: rectMask(det.px, W, H), outline: false };
}

// Luminância do recorte (para medir bordas).
function regionLuma(canvas, r) {
  const c = makeCanvas(r.w, r.h);
  ctx2d(c).drawImage(canvas, r.x, r.y, r.w, r.h, 0, 0, r.w, r.h);
  const px = ctx2d(c).getImageData(0, 0, r.w, r.h).data;
  const l = new Float32Array(r.w * r.h);
  for (let i = 0; i < l.length; i++) l[i] = 0.299 * px[i * 4] + 0.587 * px[i * 4 + 1] + 0.114 * px[i * 4 + 2];
  return l;
}
// Quanto a borda da máscara cai sobre bordas da foto: média do gradiente nos
// pixels de contorno, dividida pela média do recorte (0 a ~3).
function edgeScore(mask, lum, r, W) {
  const w = r.w, h = r.h;
  const g = (x, y) => { const i = y * w + x; return Math.abs(lum[i + 1] - lum[i - 1]) + Math.abs(lum[i + w] - lum[i - w]); };
  let sum = 0, n = 0, all = 0, na = 0;
  for (let y = 1; y < h - 1; y += 1) for (let x = 1; x < w - 1; x += 1) {
    const gv = g(x, y);
    if ((x + y) % 3 === 0) { all += gv; na++; }
    const p = (r.y + y) * W + r.x + x;
    const on = mask[p] > 127;
    if (on !== (mask[p - 1] > 127) || on !== (mask[p - W] > 127)) {
      // O gradiente mais forte num raio de 2 px: o contorno da nuvem é aproximado.
      let mx = 0;
      for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) { const xx = x + dx, yy = y + dy; if (xx > 0 && yy > 0 && xx < w - 1 && yy < h - 1) mx = Math.max(mx, g(xx, yy)); }
      sum += mx; n++;
    }
  }
  if (!n || !na) return 0;
  return sum / n / Math.max(1, all / na);
}
// Fração da caixa coberta pela máscara.
function boxFill(mask, b, W) {
  let on = 0, n = 0;
  const x0 = Math.max(0, Math.floor(b.x)), x1 = Math.floor(b.x + b.w), y0 = Math.max(0, Math.floor(b.y)), y1 = Math.floor(b.y + b.h);
  for (let y = y0; y < y1; y += 2) for (let x = x0; x < x1; x += 2) { n++; if (mask[y * W + x] > 127) on++; }
  return n ? on / n : 0;
}

// "Assunto": havendo gente, só as pessoas; senão, o objeto mais destacado e
// os de tamanho parecido (não o hidrante e a lixeira ao lado da pessoa).
const PERSON_RE = /(?<!\p{L})(person|people|man|men|woman|women|boy|girl|child|children|kid|baby|bride|groom|pessoa|pessoas|homem|homens|mulher|mulheres|menino|menina|crian[çc]a|beb[êe]|noiv[oa]|persona|personas|hombre|mujer|ni[ñn][oa]|beb[ée])(?!\p{L})/iu;
function mainSubjects(list) {
  const people = list.filter((x) => PERSON_RE.test(x.label || ''));
  if (people.length) {
    // O que a pessoa segura ou veste (copo, bolsa, buquê, chapéu) faz parte do
    // assunto: objetos com boa parte dentro da caixa de alguém entram junto.
    const held = list.filter((x) => !people.includes(x) && people.some((p) => inside(x.px, padBox(p.px, 0.08, Infinity, Infinity, 0)) > 0.55 && x.px.w * x.px.h < p.px.w * p.px.h * 0.6));
    return [...people, ...held];
  }
  const top = list[0] ? list[0].px.w * list[0].px.h : 0;
  return list.filter((x) => x.px.w * x.px.h >= top * 0.4);
}

// Em duas etapas: caixas pela detecção rápida e um contorno por caixa, em
// paralelo. Sem detecção, contorna direto na foto inteira.
export async function segmentQuery(query, max = 8, { subject = false } = {}) {
  const d = target();
  const role = detectRole();
  let dets = null;
  if (role) {
    try { dets = await AI.detect({ provider: role.provider, model: role.model, image: snapshotURL(d.base, 1280), query }); } catch (err) { if (isCancel(err)) throw err; console.warn('detect', err.message); }
  }
  if (!dets?.length) return dets ? [] : cloudSegment({ query });
  const all = dets.map((x) => ({ label: x.label, px: pxBox(x.box, { x: 0, y: 0, w: d.width, h: d.height }) }))
    .filter((x) => x.px.w > 4 && x.px.h > 4).sort((a, b) => b.px.w * b.px.h - a.px.w * a.px.h);
  // Partes dentro de um objeto já listado (rosto, cabelo, casaco da pessoa)
  // saem: o contorno do todo já as inclui, e o contorno da parte, sozinho,
  // costuma vir grosseiro.
  const px = [];
  for (const it of all) if (!px.some((k) => inside(it.px, k.px) > 0.8)) px.push(it);
  return pool((subject ? mainSubjects(px) : px).slice(0, max), 3, cropSegment);
}

// Caixas de tudo o que há na foto (guardadas por versão da imagem): cada clique
// escolhe a menor caixa que contém o ponto e contorna só ela.
let boxCache = { key: '', dets: null };
async function allBoxes() {
  const d = target();
  const key = `${docKey(d)}|${d.baseVersion}`;
  if (boxCache.key === key) return boxCache.dets;
  const role = detectRole();
  if (!role) return null;
  const dets = await AI.detect({ provider: role.provider, model: role.model, image: snapshotURL(d.base, 1280), query: '' });
  boxCache = { key, dets: dets.map((x) => ({ label: x.label, px: pxBox(x.box, { x: 0, y: 0, w: d.width, h: d.height }) })) };
  return boxCache.dets;
}
export async function segmentPoint(x, y) {
  const d = target();
  let dets = null;
  try { dets = await allBoxes(); } catch (err) { if (isCancel(err)) throw err; }
  const minArea = d.width * d.height * 0.0015;
  const hit = (dets || []).filter((b) => x >= b.px.x && y >= b.px.y && x <= b.px.x + b.px.w && y <= b.px.y + b.px.h && b.px.w * b.px.h >= minArea)
    .sort((a, b) => a.px.w * a.px.h - b.px.w * b.px.h)[0];
  if (hit) { const r = await cropSegment(hit); if (r.outline) return r; }
  const items = await cloudSegment({ point: { x, y } });
  const at = Math.round(y) * d.width + Math.round(x);
  return items.filter((it) => it.outline).sort((a, b) => (b.mask[at] > 127) - (a.mask[at] > 127))[0] || null;
}

// ---------- detecção ----------
export async function detectObjects(query = '') {
  const role = detectRole();
  if (!role) throw new Error(t('need_ai_vision'));
  const d = target();
  const check = guard();
  const b = busy(t('detecting'), role.model, CANCEL);
  try {
    const img = snapshotURL(d.render({ objects: false }), 1280);
    const dets = await AI.detect({ provider: role.provider, model: role.model, image: img, query });
    check();
    // lpx: caixa nos pixels do alvo (camada ou foto); px: na foto, para a tela.
    app.detections = dets.map((x, i) => {
      const lpx = { x: x.box.x * d.width, y: x.box.y * d.height, w: x.box.w * d.width, h: x.box.h * d.height };
      return { ...x, id: i + 1, on: false, lpx, px: boxToDoc(lpx) };
    });
    requestRender();
    emit('detections');
    return app.detections.map((x) => ({ id: x.id, label: x.label, box: x.box }));
  } finally { b.done(); }
}

// Máscara de objetos detectados: cada um é recortado com folga e contornado
// pela nuvem em paralelo (mais detalhe que a foto inteira). Sem modelo de
// contorno, ou se a nuvem falhar, vale a caixa.
async function pool(items, n, fn) {
  const out = new Array(items.length);
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => { while (i < items.length) { const k = i++; out[k] = await fn(items[k], k); } }));
  return out;
}
export async function masksForDetections(dets) {
  const d = target();
  const W = d.width, H = d.height;
  const inT = dets.map((det) => ({ ...det, px: det.lpx || det.px }));
  const masks = await pool(inT, 3, async (det) => {
    if (det.lmask) return localDetMask(det);
    if (segModel()) {
      try { const r = await cropSegment(det); if (r?.mask && maskArea(r.mask) > 8) return r.mask; } catch (err) { if (isCancel(err)) throw err; }
    }
    return refinedBoxMask(det.px);
  });
  return masks.reduce((m, x) => unionMask(m, x), new Uint8Array(W * H));
}

// Imagem de trabalho (até ~1400 px) para os cálculos locais de contorno: a
// máscara volta na resolução do alvo.
function workImage(maxSide = 1400) {
  const d = target();
  const c = scaledCanvas(d.base, maxSide);
  return { img: canvasData(c), k: c.width / d.width, W: d.width, H: d.height };
}
// Caixa (da IA ou desenhada) → contorno do objeto pelas cores, sem nuvem.
export function refinedBoxMask(box) {
  const { img, k, W, H } = workImage();
  const m = refineBoxMask(img, { x: box.x * k, y: box.y * k, w: box.w * k, h: box.h * k });
  return resizeMask(m, img.width, img.height, W, H);
}
// Elemento do mapeamento local: a máscara pequena cresce e a borda é
// reclassificada pelas cores reais da foto, para seguir o contorno.
function localDetMask(det) {
  const { img, W, H } = workImage();
  let m = resizeMask(det.lmask.data, det.lmask.w, det.lmask.h, img.width, img.height);
  m = m.map((v) => (v > 127 ? 255 : 0));
  const band = Math.max(2, Math.round((img.width / det.lmask.w) * 1.5));
  try { m = colorBandRefine(img, m, band); } catch { /* fica a máscara ampliada */ }
  m = featherMask(m, img.width, img.height, 1);
  return resizeMask(m, img.width, img.height, W, H);
}

// Mapeia a foto (ou a camada ativa) em elementos, sem IA: cada um com a sua
// máscara, para tocar e marcar antes de remover.
export async function detectLocal() {
  const d = target();
  const b = busy(t('detecting'), t('det_local_engine'));
  try {
    await new Promise((r) => setTimeout(r, 30));
    const small = canvasData(scaledCanvas(d.base, 224));
    const segs = localSegments(small);
    app.detections = segs.map((s, i) => {
      const lpx = { x: s.box.x * d.width, y: s.box.y * d.height, w: s.box.w * d.width, h: s.box.h * d.height };
      return { id: i + 1, label: `${t('det_area')} ${t(`col_${s.color}`)}${s.bg ? ` · ${t('det_bg')}` : ''}`, box: s.box, on: false, lpx, px: boxToDoc(lpx), local: true, bg: s.bg, area: s.area, lmask: { data: s.mask, w: s.w, h: s.h } };
    });
    requestRender();
    emit('detections');
    return app.detections.map((x) => ({ id: x.id, label: x.label, box: x.box }));
  } finally { b.done(); }
}
// Elemento local sob um ponto da foto (coordenadas do alvo).
export function localDetectionAt(tx, ty) {
  const d = target();
  const segs = app.detections.filter((x) => x.lmask).map((x) => ({ ...x.lmask, mask: x.lmask.data, area: x.area, det: x }));
  return segmentAt(segs, tx / d.width, ty / d.height)?.det || null;
}
function overlap(a, b) {
  const iw = Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)), ih = Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
  return (iw * ih) / Math.max(1, a.w * a.h + b.w * b.h - iw * ih);
}

// ---------- preenchimento ----------
function cropRegion(d, mask, minSide = 256, factor = 2.2) {
  const bb = maskBounds(mask, d.width, d.height, 10);
  if (!bb) return null;
  // Contexto ao redor: o preenchimento precisa ver o entorno para continuar o fundo.
  const side = Math.max(minSide, Math.max(bb.w, bb.h) * factor);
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

// Motores de preenchimento: IA generativa na nuvem, sensível ao conteúdo
// (trechos da própria foto, sem IA) ou rápido (suavização).
export const FILL_ENGINES = ['auto', 'cloud', 'content', 'fast'];
export function fillEngine() {
  const pref = app.settings.ai?.fillEngine || 'auto';
  if (FILL_ENGINES.includes(pref) && pref !== 'auto') return pref;
  return aiRole('edit') ? 'cloud' : 'content';
}

async function fillCloud(d, r, rmask, check) {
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
  return urlToCanvas(url, r.w, r.h);
}

// Sensível ao conteúdo: no worker, com teto de tamanho (o resultado volta ampliado).
async function fillContent(d, r, rmask) {
  const k = Math.min(1, 1400 / Math.max(r.w, r.h));
  const cw = Math.round(r.w * k), ch = Math.round(r.h * k);
  const crop = sub(d.base, r, cw, ch);
  const m = resizeMask(rmask, r.w, r.h, cw, ch).map((v) => (v > 30 ? 255 : 0));
  const res = await pixelJob('contentAware', { img: canvasData(crop), mask: m, opts: { patch: Math.max(5, Math.min(9, Math.round(Math.max(cw, ch) / 120) | 1)) } });
  const c = dataToCanvas(res);
  if (k === 1) return c;
  const out = makeCanvas(r.w, r.h);
  const x = ctx2d(out);
  x.imageSmoothingQuality = 'high';
  x.drawImage(c, 0, 0, r.w, r.h);
  return out;
}

// Remove o conteúdo da máscara preenchendo com o fundo.
export async function fillMask(mask, label = 'remove', engineOverride, { strength = 1 } = {}) {
  const d = target();
  const auto = !engineOverride && (app.settings.ai?.fillEngine || 'auto') === 'auto';
  let engine = engineOverride || fillEngine();
  const check = guard();
  const hard = growMask(mask, d.width, d.height, Math.max(3, Math.round(Math.max(d.width, d.height) / 400)));
  const r = cropRegion(d, hard, 384, engine === 'content' ? 3 : 2.2);
  if (!r) throw new Error(t('mask_empty'));
  const b = busy(t('removing'), engine === 'cloud' ? aiRole('edit')?.model : t(`engine_${engine}`), CANCEL);
  try {
    let patchFull;
    const region = sub(d.base, r);
    const rmask = subMask(hard, d.width, r);
    if (engine === 'cloud') {
      try { patchFull = await fillCloud(d, r, rmask, check); } catch (err) {
        // No automático, uma falha da nuvem não deixa o trabalho pela metade.
        if (isCancel(err) || !auto) throw err;
        toast(`${t('cloud_failed_content')} ${errorLine(err)}`, 'info', 7000);
        engine = 'content';
        b.update(t('engine_content'));
      }
    }
    if (engine === 'content') patchFull = await fillContent(d, r, rmask);
    else if (engine !== 'cloud') patchFull = dataToCanvas(inpaintFast(canvasData(region), rmask));
    check();
    // Junta só dentro da máscara (suavizada): o resto fica idêntico.
    let merged = compositeInMask(canvasData(region), canvasData(patchFull), rmask, Math.max(2, Math.round(Math.max(r.w, r.h) / 300)));
    // Intensidade abaixo de 100%: o original aparece por baixo, na proporção.
    if (strength < 1) merged = mixImages(canvasData(region), merged, Math.max(0, strength));
    const out = pasteRegion(d.base, dataToCanvas(merged), r);
    d.setBase(out, label);
    emit('doc-changed');
    requestRender();
    return { ok: true, engine };
  } finally { b.done(); }
}

// ---------- fundo ----------
export const BG_ENGINES = ['auto', 'removebg', 'photoroom', 'gemini', 'border'];
export function bgEngine() {
  const pref = app.settings.ai?.bgEngine || 'auto';
  if (BG_ENGINES.includes(pref) && pref !== 'auto') return pref;
  if (hasKey('removebg')) return 'removebg';
  if (hasKey('photoroom')) return 'photoroom';
  if (segModel()) return 'gemini';
  return 'none';
}

const SUBJECT_QUERY = { person: 'the person or people', product: 'the main product or object', auto: 'the main foreground subject(s) (people, animals, products or objects in focus)' };

export async function removeBackground({ subject = 'auto', replace = null, feather = 1, clean = true, engine, invert = false } = {}) {
  const d = target();
  engine ||= bgEngine(subject);
  if (engine === 'none') throw new Error(t('need_bg_cloud'));
  const check = guard();
  const b = busy(t('removing_bg'), engine === 'gemini' ? segModel() : t(`engine_${engine}`), CANCEL);
  try {
    let mask;
    if (engine === 'removebg' || engine === 'photoroom') {
      const src = Math.max(d.width, d.height) > 4000 ? scaledCanvas(d.base, 4000) : d.base;
      const bytes = await AI.removeBgService(engine, await canvasBytes(src));
      check();
      const cut = await urlToCanvas(URL.createObjectURL(new Blob([bytes], { type: 'image/png' })), d.width, d.height);
      const cd = canvasData(cut).data;
      mask = new Uint8Array(d.width * d.height);
      for (let p = 0; p < mask.length; p++) mask[p] = cd[p * 4 + 3];
    } else if (engine === 'gemini') {
      const items = await segmentQuery(SUBJECT_QUERY[subject] || SUBJECT_QUERY.auto, 6, { subject: subject === 'auto' });
      check();
      if (!items.some((it) => it.outline)) throw new Error(t('nothing_found'));
      mask = unionAll(items.filter((it) => it.outline), d.width, d.height);
      // O contorno da nuvem é aproximado: as bordas são ajustadas às da foto.
      b.update(t('refining_edges'));
      mask = await refineMask(d.base, mask);
      check();
    } else {
      mask = borderBackgroundMask(canvasData(d.base), app.settings.bgTolerance ?? 26).map((v) => 255 - v);
    }
    check();
    if (!mask || maskArea(mask, 60) < 32) throw new Error(t('nothing_found'));
    // Inverter: some o assunto e fica o fundo.
    if (invert) mask = mask.map((v) => 255 - v);
    if (feather > 0) mask = featherMask(mask, d.width, d.height, feather);
    let img = applyAlphaMask(canvasData(d.base), mask, true);
    if (clean) img = decontaminate(img, 2);
    let out = dataToCanvas(img);
    if (replace) out = replaceBackground(out, replace, d.base);
    app.refineSource = d.base;
    d.setBase(out, invert ? 'remove-subject' : 'remove-bg');
    emit('doc-changed');
    requestRender();
    return { ok: true, engine };
  } finally { b.done(); }
}

// Ajuste fino da máscara pelas bordas da foto (filtro guiado, num worker).
// coarse: contorno aproximado (da nuvem), que antes passa pelo ajuste de cores
// numa faixa proporcional ao tamanho do objeto.
export async function refineMask(canvas, mask, { coarse = true } = {}) {
  const W = canvas.width, H = canvas.height;
  const k = Math.min(1, 1600 / Math.max(W, H));
  const small = k < 1 ? scaledCanvas(canvas, 1600) : canvas;
  const sm = k < 1 ? resizeMask(mask, W, H, small.width, small.height) : mask;
  const r = Math.max(4, Math.round(Math.max(small.width, small.height) / 220));
  const band = Math.max(4, Math.min(48, Math.round(Math.sqrt(maskArea(sm)) * 0.05)));
  const out = await pixelJob(coarse ? 'cloudRefine' : 'guided', { img: canvasData(small), mask: sm, r, eps: 0.004, band });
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
// Máscara dos objetos pedidos por texto: contorno direto na foto inteira quando
// há modelo de contorno; senão, as caixas de um modelo de visão.
async function maskForQuery(query) {
  const d = target();
  const check = guard();
  if (segModel()) {
    const b = busy(t('selecting'), segModel(), CANCEL);
    try {
      const items = await segmentQuery(query);
      check();
      return items.length ? unionAll(items, d.width, d.height) : null;
    } finally { b.done(); }
  }
  await detectObjects(query);
  check();
  if (!app.detections.length) return null;
  const m = await masksForDetections(app.detections);
  app.detections = [];
  return m;
}

export async function removePeople(query = '') {
  const d = target();
  if (!segModel() && !detectRole()) throw new Error(t('need_ai_vision'));
  const mask = await maskForQuery(query || 'every person (all people)');
  if (!mask || maskArea(mask) < 32) throw new Error(t('no_people'));
  app.detections = [];
  return fillMask(growMask(mask, d.width, d.height, Math.max(4, Math.round(Math.max(d.width, d.height) / 250))), 'remove-people');
}

export async function removeByQuery(query) {
  const d = target();
  if (!segModel() && !detectRole()) throw new Error(t('need_ai_vision'));
  const mask = await maskForQuery(query);
  if (!mask || maskArea(mask) < 16) throw new Error(t('nothing_found'));
  return fillMask(growMask(mask, d.width, d.height, Math.max(3, Math.round(Math.max(d.width, d.height) / 300))), 'remove-object');
}

export async function removeDetections(ids, boxesFrac) {
  const d = target();
  let dets = app.detections.filter((x) => ids?.includes(x.id));
  if (boxesFrac?.length) dets = dets.concat(boxesFrac.map((bx) => ({ label: 'object', lpx: { x: bx.x * d.width, y: bx.y * d.height, w: bx.w * d.width, h: bx.h * d.height } })));
  if (!dets.length) throw new Error(t('nothing_selected'));
  const b = busy(t('selecting'), segModel() || '', CANCEL);
  let mask;
  try { mask = await masksForDetections(dets); } finally { b.done(); }
  app.detections = app.detections.filter((x) => !dets.includes(x));
  return fillMask(growMask(mask, d.width, d.height, Math.max(3, Math.round(Math.max(d.width, d.height) / 300))), 'remove-object');
}

export async function keepOnly(query) {
  const d = target();
  if (!segModel() && !detectRole()) throw new Error(t('need_ai_vision'));
  let mask = await maskForQuery(query);
  if (!mask || maskArea(mask) < 16) throw new Error(t('nothing_found'));
  const b = busy(t('refining_edges'), '', CANCEL);
  try { mask = await refineMask(d.base, mask); } finally { b.done(); }
  cutoutMask(featherMask(mask, d.width, d.height, 1), true);
}

// Aplica a máscara como transparência (manter ou apagar a seleção).
export function cutoutMask(mask, keep = true, { strength = 1 } = {}) {
  const d = target();
  // Intensidade: com menos de 100%, o que sai fica só mais transparente.
  if (strength < 1) mask = keep ? mask.map((v) => 255 - Math.round((255 - v) * strength)) : mask.map((v) => Math.round(v * strength));
  const out = dataToCanvas(decontaminate(applyAlphaMask(canvasData(d.base), mask, keep), 2));
  app.refineSource = d.base;
  d.setBase(out, keep ? 'keep-selection' : 'erase-selection');
  emit('doc-changed');
  requestRender();
}

export function signature(opts) {
  const d = target();
  const img = signatureCutout(canvasData(app.signatureSource || d.base), opts);
  return dataToCanvas(img);
}

export function trimToContent() {
  const d = target();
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
let alphaSeed = 0;
export function alphaStroke(ev) {
  const d = target();
  // Coordenadas da tela (foto) -> pixels do alvo; o pincel acompanha a escala.
  const { phase } = ev;
  const [x, y] = toTarget(ev.x, ev.y);
  const from = ev.from ? toTarget(ev.from[0], ev.from[1]) : null;
  const ks = targetScale();
  const brush = ks === 1 ? app.brush : { ...app.brush, size: Math.max(1, app.brush.size * ks) };
  if (phase === 'down') {
    alphaWork = cloneCanvas(d.base);
    d.setBase(alphaWork, app.tool);
  }
  if (!alphaWork) return;
  const r = brush.size / 2;
  const pts = [];
  if (from) { const dist = Math.hypot(x - from[0], y - from[1]); const step = Math.max(1, Math.min(r / 4, stampSpacing(brush))); for (let s = step; s <= dist; s += step) pts.push([from[0] + ((x - from[0]) * s) / dist, from[1] + ((y - from[1]) * s) / dist]); }
  pts.push([x, y]);
  const cx = ctx2d(alphaWork);
  for (const [px, py] of pts) {
    if (phase === 'up') break;
    // Carimbo da ponta escolhida (redonda, quadrada, chata, spray, giz).
    const stamp = stampCanvas(brush, makeCanvas, (alphaSeed = (alphaSeed + 1) % 8));
    const s = stamp.width, ox = Math.round(px - s / 2), oy = Math.round(py - s / 2);
    if (app.tool === 'alpha-erase') {
      cx.save(); cx.globalCompositeOperation = 'destination-out'; cx.drawImage(stamp, ox, oy); cx.restore();
    } else if (app.refineSource) {
      const tmp = makeCanvas(s, s); const tx = ctx2d(tmp);
      tx.drawImage(stamp, 0, 0);
      tx.globalCompositeOperation = 'source-in';
      tx.drawImage(app.refineSource, ox, oy, s, s, 0, 0, s, s);
      cx.drawImage(tmp, ox, oy);
    }
  }
  d.baseVersion++; d.touch();
  if (phase === 'up') { alphaWork = null; d.flush?.(); emit('doc-changed'); }
  requestRender();
}

// Seleção por clique: a nuvem contorna o objeto sob o ponto. Clique normal
// soma à seleção; Alt ou botão direito tira o objeto dela.
export async function clickSelect(x, y, positive = true) {
  const d = target();
  ensureMask();
  if (!segModel()) throw new Error(t('need_seg'));
  const check = guard();
  app.samPoints = [[x, y, positive ? 1 : 0]];
  requestRender();
  const b = busy(t('selecting'), segModel(), CANCEL);
  try {
    const [tx, ty] = toTarget(x, y);
    if (tx < 0 || ty < 0 || tx >= d.width || ty >= d.height) throw new Error(t('outside_layer'));
    const hit = await segmentPoint(tx, ty);
    check();
    if (!hit) throw new Error(t('nothing_found'));
    b.update(t('refining_edges'));
    const m = maskToDoc((await refineMask(d.base, hit.mask)).map((v) => (v > 110 ? 255 : v < 40 ? 0 : v)));
    check();
    app.mask.data = positive ? unionMask(app.mask.data, m) : subtractMask(app.mask.data, m);
    maskChanged();
    emit('mask-updated');
    return { label: hit.label };
  } finally { app.samPoints = []; b.done(); requestRender(); }
}

// Caixa desenhada: a nuvem contorna o objeto dentro dela; sem nuvem (ou se não
// achar nada), a seleção é o próprio retângulo.
export async function boxSelect(boxDoc) {
  const d = target();
  ensureMask();
  const box = boxToTarget(boxDoc);
  let m = null;
  if (segModel() && box.w > 8 && box.h > 8) {
    const check = guard();
    const b = busy(t('selecting'), segModel(), CANCEL);
    try {
      const items = await cloudSegment({ single: true, region: padBox(box, 0.08, d.width, d.height, 16) });
      check();
      const hit = items.filter((it) => it.outline).sort((a, b2) => overlap(b2.px, box) - overlap(a.px, box))[0];
      if (hit) {
        b.update(t('refining_edges'));
        m = (await refineMask(d.base, hit.mask)).map((v) => (v > 110 ? 255 : v < 40 ? 0 : v));
        check();
        // Nada fora da caixa desenhada (com folga pequena).
        const lim = padBox(box, 0.03, d.width, d.height, 4);
        for (let y = 0; y < d.height; y++) {
          const inY = y >= lim.y && y < lim.y + lim.h;
          for (let x = 0; x < d.width; x++) if (!inY || x < lim.x || x >= lim.x + lim.w) m[y * d.width + x] = 0;
        }
        if (maskArea(m) < box.w * box.h * 0.03) m = null;
      }
    } catch (err) { if (isCancel(err)) throw err; toast(`${t('outline_failed')} ${errorLine(err)}`, 'info', 6000); } finally { b.done(); }
  }
  app.mask.data = unionMask(app.mask.data, m ? maskToDoc(m) : rectMask(boxDoc, app.doc.width, app.doc.height));
  maskChanged();
  emit('mask-updated');
  return { outline: !!m };
}

// ---------- máscaras da Revelação ----------
// Contornos da IA para as máscaras locais: assunto, céu, fundo, pessoas, um
// objeto (caixa ou clique) ou o que for descrito. Guardados em resolução
// reduzida (o peso é amostrado na hora de revelar).
const AI_MASK_QUERY = {
  subject: 'the main subject(s) of the photo (people, animals or objects in focus)',
  background: 'the main subject(s) of the photo (people, animals or objects in focus)',
  sky: 'the sky (every visible sky area, including sky seen between branches or buildings)',
  people: 'every person',
};
export const docKey = (d = target()) => `${d.meta?.name || ''}|${d.width}x${d.height}`;
export async function aiMask(spec) {
  const d = target();
  if (!segModel()) throw new Error(t('need_seg'));
  const check = guard();
  const W = d.width, H = d.height;
  const b = busy(t(`mask_ai_${spec.ai}`), segModel(), CANCEL);
  try {
    let items;
    // Céu: a caixa vem da nuvem (rápido) e o recorte fino é pela cor, local.
    if (spec.ai === 'sky' && detectRole()) {
      const role = detectRole();
      const dets = await AI.detect({ provider: role.provider, model: role.model, image: snapshotURL(d.base, 1280), query: 'sky' }).catch((err) => { if (isCancel(err)) throw err; return []; });
      check();
      if (dets.length) {
        const img = canvasData(d.base);
        // A caixa do céu costuma pegar só um trecho: a busca vai na largura toda,
        // do alto até o fim da caixa mais baixa (a cor e a textura limitam).
        const boxes = dets.map((x) => pxBox(x.box, { x: 0, y: 0, w: W, h: H }));
        const bottom = Math.max(...boxes.map((bx) => bx.y + bx.h));
        let m = skyInBox(img, { x: 0, y: 0, w: W, h: bottom });
        for (const bx of boxes) m = unionMask(m, skyInBox(img, bx));
        if (maskArea(m) > 64) {
          b.update(t('refining_edges'));
          m = await refineMask(d.base, m, { coarse: false });
          check();
          const k = Math.min(1, 1600 / Math.max(W, H));
          const rw = Math.max(1, Math.round(W * k)), rh = Math.max(1, Math.round(H * k));
          return { w: rw, h: rh, data: resizeMask(m, W, H, rw, rh), src: docKey(d), id: `r${Date.now().toString(36)}`, labels: ['sky'] };
        }
      }
    }
    if (spec.ai === 'object' && spec.box) items = await cloudSegment({ single: true, region: padBox(spec.box, 0.08, W, H, 16) });
    else if (spec.ai === 'object' && spec.point) { const hit = await segmentPoint(spec.point.x, spec.point.y); items = hit ? [hit] : []; }
    else items = await segmentQuery(spec.ai === 'describe' ? spec.query : AI_MASK_QUERY[spec.ai] || spec.query, 8, { subject: spec.ai === 'subject' || spec.ai === 'background' });
    check();
    let pick = items.filter((it) => it.outline);
    if (spec.ai === 'object' && spec.box) pick = pick.sort((a, c) => overlap(c.px, spec.box) - overlap(a.px, spec.box)).slice(0, 1);
    if (!pick.length) throw new Error(t('nothing_found'));
    b.update(t('refining_edges'));
    let m = await refineMask(d.base, unionAll(pick, W, H));
    check();
    if (spec.ai === 'background') m = m.map((v) => 255 - v);
    // Guarda no máximo 1600 px no lado maior.
    const k = Math.min(1, 1600 / Math.max(W, H));
    const rw = Math.max(1, Math.round(W * k)), rh = Math.max(1, Math.round(H * k));
    return { w: rw, h: rh, data: resizeMask(m, W, H, rw, rh), src: docKey(d), id: `r${Date.now().toString(36)}`, labels: pick.map((it) => it.label) };
  } finally { b.done(); }
}

export async function cloudEditWhole(prompt) {
  const role = aiRole('edit');
  if (!role) throw new Error(t('need_ai_edit'));
  const d = target();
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
  // Só o alvo: a camada ativa sozinha, ou a foto sem as camadas por cima.
  return snapshotURL(target().render({ objects: false }), max);
}

// ---------- retoques: trocar cor, céu, olhos vermelhos ----------
// Troca uma faixa de cor por outra. area (texto) limita a um objeto achado pela
// IA; sem from, usa o tom predominante (da área ou da foto).
export async function replaceColor({ from, to, tolerance, strength = 100, area = '' } = {}) {
  const d = target();
  const target = R.parseColor(to);
  if (!target) throw new Error(t('recolor_bad_to', String(to || '')));
  let mask = null;
  if (area && (segModel() || detectRole())) {
    mask = await maskForQuery(area);
    if (!mask || maskArea(mask) < 32) throw new Error(t('nothing_found'));
    mask = featherMask(mask, d.width, d.height, Math.max(2, Math.round(Math.max(d.width, d.height) / 500)));
  }
  const img = canvasData(d.base);
  let src = from ? R.parseColor(from) : R.dominantHue(img, mask);
  if (src && src.achromatic) src = R.dominantHue(img, mask);
  if (!src) throw new Error(t('recolor_bad_from', String(from || '')));
  const b = busy(t('recolor_working'));
  try {
    await new Promise((r) => setTimeout(r, 30));
    const res = R.replaceColor(img, { from: src, to: target, tolerance, strength: Math.max(0.05, Math.min(1, strength / 100)), mask });
    if (res.changed < Math.max(30, d.width * d.height * 0.0002)) throw new Error(t('recolor_none', t(`col_${src.name}`, src.name)));
    d.setBase(dataToCanvas(img), 'recolor');
    emit('doc-changed');
    requestRender();
    return { ok: true, from: src.name, to: target.hex, changed_pixels: res.changed };
  } finally { b.done(); }
}

// Máscara do céu (0..255, resolução da foto): IA quando há, senão pela cor.
export async function skyMask() {
  const d = target();
  const W = d.width, H = d.height;
  if (segModel()) {
    try { const m = await aiMask({ ai: 'sky' }); return resizeMask(m.data, m.w, m.h, W, H); } catch (err) { if (isCancel(err)) throw err; }
  }
  const b = busy(t('sky_finding'));
  try {
    let m = null;
    if (detectRole()) {
      const role = detectRole();
      const dets = await AI.detect({ provider: role.provider, model: role.model, image: snapshotURL(d.base, 1280), query: 'sky' }).catch((err) => { if (isCancel(err)) throw err; return []; });
      if (dets.length) {
        const bottom = Math.max(...dets.map((x) => (x.box.y + x.box.h) * H));
        m = skyInBox(canvasData(d.base), { x: 0, y: 0, w: W, h: bottom });
      }
    }
    if (!m || maskArea(m) < W * H * 0.01) m = skyInBox(canvasData(d.base), { x: 0, y: 0, w: W, h: Math.round(H * 0.8) });
    if (maskArea(m) < W * H * 0.01) throw new Error(t('sky_not_found'));
    b.update(t('refining_edges'));
    return await refineMask(d.base, m, { coarse: false });
  } finally { b.done(); }
}

// Desenha o céu (pronto ou foto) cobrindo a área do céu e compõe com a foto.
export function composeSkyCanvas(source, mask, sky, harmonize = 0.4) {
  const W = source.width, H = source.height;
  let bottom = 0;
  for (let y = H - 1; y >= 0 && !bottom; y--) { const row = y * W; for (let x = 0; x < W; x += 4) if (mask[row + x] > 128) { bottom = y + 1; break; } }
  const skyH = Math.max(8, Math.min(H, Math.round(bottom * 1.04) || H));
  const full = makeCanvas(W, H), fx = ctx2d(full);
  if (typeof sky === 'string') {
    // Desenha numa resolução moderada e amplia: o céu é liso, não perde nada.
    const k = Math.min(1, 1600 / Math.max(W, skyH));
    const c = R.drawSky(sky, Math.max(8, Math.round(W * k)), Math.max(8, Math.round(skyH * k)), makeCanvas, 7);
    fx.imageSmoothingQuality = 'high';
    fx.drawImage(c, 0, 0, W, skyH);
    if (skyH < H) fx.drawImage(c, 0, c.height - 1, c.width, 1, 0, skyH, W, H - skyH);
  } else {
    // Foto do usuário: cobre a largura e a altura do céu, alinhada pelo horizonte.
    const sw = sky.naturalWidth || sky.width, sh = sky.naturalHeight || sky.height;
    const k = Math.max(W / sw, skyH / sh);
    const dw = sw * k, dh = sh * k;
    fx.drawImage(sky, (W - dw) / 2, skyH - dh, dw, dh);
    if (skyH < H) fx.drawImage(full, 0, skyH - 1, W, 1, 0, skyH, W, H - skyH);
  }
  const out = R.composeSky(canvasData(source), canvasData(full), mask, { harmonize });
  return dataToCanvas(new ImageData(out.data, W, H));
}

// Troca o céu de uma vez (assistente): acha o céu e aplica o pronto pedido.
export async function replaceSky({ preset = 'blue', harmonize = 40 } = {}) {
  const d = target();
  const p = R.SKY_PRESETS.includes(preset) ? preset : 'blue';
  const mask = await skyMask();
  d.setBase(composeSkyCanvas(d.base, mask, p, harmonize / 100), 'sky');
  emit('doc-changed');
  requestRender();
  return { ok: true, preset: p };
}

// Olhos vermelhos: clique num olho (point) ou busca automática. A IA, quando
// há, acha os olhos; sem ela, a busca procura pares de pupilas vermelhas.
export async function fixRedEyes({ point = null, radius } = {}) {
  const d = target();
  const img = canvasData(d.base);
  let n = 0, eyes = 0;
  if (point) {
    const r = (radius || (app.redeyeSize ?? 40) / 2) * targetScale();
    const [px, py] = toTarget(point.x, point.y);
    n = R.fixRedEyeAt(img, px, py, r);
    eyes = n ? 1 : 0;
    if (!n) throw new Error(t('redeye_none_here'));
  } else {
    const b = busy(t('redeye_finding'));
    try {
      let boxes = R.findRedEyes(img);
      if (detectRole()) {
        const role = detectRole();
        const dets = await AI.detect({ provider: role.provider, model: role.model, image: snapshotURL(d.base, 1536), query: 'each eye (pupil and iris), one box per eye' }).catch((err) => { if (isCancel(err)) throw err; return []; });
        boxes = boxes.concat(dets.map((x) => pxBox(x.box, { x: 0, y: 0, w: d.width, h: d.height })));
      }
      for (const bx of boxes) { const k = R.fixRedEyeBox(img, bx); if (k) { n += k; eyes++; } }
    } finally { b.done(); }
    if (!n) throw new Error(t('redeye_none'));
  }
  d.setBase(dataToCanvas(img), 'red-eye');
  emit('doc-changed');
  requestRender();
  return { ok: true, eyes };
}

// ---------- correções de retrato ----------
// Rostos e corpos da foto: a IA acha os pontos (olhos, nariz, boca,
// sobrancelhas); sem ela, o rosto é estimado pela cor da pele. Guarda o
// resultado enquanto a foto só muda pelas próprias correções.
let faceCache = null;
// Foto centralizada num quadrado de 1000 px (fundo cinza neutro): pixels e a
// escala 0..1000 das respostas coincidem, sem ambiguidade.
function squareSnapshot(canvas) {
  const W = canvas.width, H = canvas.height, k = 1000 / Math.max(W, H);
  const c = makeCanvas(1000, 1000), x = ctx2d(c);
  x.fillStyle = '#808080'; x.fillRect(0, 0, 1000, 1000);
  x.imageSmoothingQuality = 'high';
  x.drawImage(canvas, (1000 - W * k) / 2, (1000 - H * k) / 2, W * k, H * k);
  return { dataURL: c.toDataURL('image/jpeg', 0.92), w: 1000, h: 1000 };
}
export async function faceLandmarks({ force = false } = {}) {
  const d = target();
  if (!force && faceCache && faceCache.base === d.base && faceCache.key === docKey(d)) return faceCache;
  const W = d.width, H = d.height;
  let res = null;
  const role = detectRole() || aiRole('vision');
  if (role) {
    const check = guard();
    const b = busy(t('rt_finding_faces'), role.model, CANCEL);
    try {
      const snap = squareSnapshot(d.base);
      const prompt = 'Find every human face in this image. Return ONLY JSON, no text: {"faces":[{"box_2d":[ymin,xmin,ymax,xmax],"left_eye":[y,x],"right_eye":[y,x],"eye_radius":r,"left_brow":[y,x],"right_brow":[y,x],"brow_width":w,"nose_top":[y,x],"nose_tip":[y,x],"nose_width":w,"mouth":[ymin,xmin,ymax,xmax],"chin":[y,x]}],"people":[[ymin,xmin,ymax,xmax]]}. Every value is an integer on a 0-1000 scale over this square image (0 = top/left edge, 1000 = bottom/right edge). Points are [y, x]. eye_radius (iris radius), brow_width and nose_width use the same scale. "left" means the left side of the image. Ignore the plain gray margins. people: one box per whole visible person (body).';
      const r = await AI.chat({ provider: role.provider, model: role.model, system: 'You are a precise face landmark detector. Output JSON only.', messages: [{ role: 'user', content: prompt, images: [snap.dataURL] }], maxTokens: 2000 });
      check();
      res = B.facesFromAI(r.text, W, H);
    } catch (err) { if (isCancel(err)) throw err; res = null; }
    finally { b.done(); }
  }
  if (!res || !res.faces.length) {
    // Sem IA (ou sem resposta): rosto estimado pela maior mancha de pele.
    const small = scaledCanvas(d.base, 900);
    const k = d.width / small.width;
    const g = B.guessFace(canvasData(small));
    const faces = g ? [B.faceFromBox({ x: g.box.x * k, y: g.box.y * k, w: g.box.w * k, h: g.box.h * k })] : [];
    res = { faces, people: res?.people || [] };
  }
  faceCache = { base: d.base, key: docKey(d), ...res };
  return faceCache;
}

// Recorta a região (com folga), processa e cola de volta: as correções
// trabalham só onde precisam, mesmo em fotos grandes.
function regionOf(img, box, pad = 0.35) {
  const W = img.width, H = img.height;
  if (!box || ![box.x, box.y, box.w, box.h].every(Number.isFinite)) return null;
  const x = Math.max(0, Math.min(W - 1, Math.floor(box.x - box.w * pad))), y = Math.max(0, Math.min(H - 1, Math.floor(box.y - box.h * pad)));
  const x1 = Math.max(x + 1, Math.min(W, Math.ceil(box.x + box.w * (1 + pad)))), y1 = Math.max(y + 1, Math.min(H, Math.ceil(box.y + box.h * (1 + pad))));
  const w = x1 - x, h = y1 - y;
  if (w < 4 || h < 4) return null;
  const data = new Uint8ClampedArray(w * h * 4);
  for (let r = 0; r < h; r++) data.set(img.data.subarray(((y + r) * W + x) * 4, ((y + r) * W + x + w) * 4), r * w * 4);
  return { x, y, img: { width: w, height: h, data } };
}
// Cola o recorte processado de volta; nada fora da foto (devolve se colou).
function pasteRegionData(img, reg, out) {
  if (!reg || !out || out.width !== reg.img.width || out.height !== reg.img.height) return false;
  const W = img.width, w = reg.img.width;
  for (let r = 0; r < reg.img.height && reg.y + r < img.height; r++) img.data.set(out.data.subarray(r * w * 4, (r + 1) * w * 4), ((reg.y + r) * W + reg.x) * 4);
  return true;
}
const shiftF = (f, dx, dy) => {
  const mv = (p) => (p ? { ...p, x: p.x - dx, y: p.y - dy, ...(p.top !== undefined ? { top: p.top - dy } : {}) } : p);
  return { ...f, box: mv(f.box), leftEye: mv(f.leftEye), rightEye: mv(f.rightEye), leftBrow: mv(f.leftBrow), rightBrow: mv(f.rightBrow), nose: mv(f.nose), mouth: mv(f.mouth), chin: mv(f.chin) };
};
// Pele do rosto: cor de pele dentro de uma elipse do rosto (fora dela, nada).
function faceSkinMask(img, f) {
  const m = B.skinMask(img);
  const cx = f.box.x + f.box.w / 2, cy = f.box.y + f.box.h * 0.52, rx = f.box.w * 0.62, ry = f.box.h * 0.66;
  for (let y = 0; y < img.height; y++) for (let x = 0; x < img.width; x++) {
    const e = ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2;
    const p = y * img.width + x;
    m[p] = e >= 1 ? 0 : Math.round(m[p] * Math.min(1, (1 - e) * 3));
  }
  // Fora sobrancelhas, narinas e boca: não são pele (nem manchas).
  const cut = (ex, ey, rx, ry) => {
    for (let y = Math.max(0, Math.floor(ey - ry)); y <= Math.min(img.height - 1, ey + ry); y++) for (let x = Math.max(0, Math.floor(ex - rx)); x <= Math.min(img.width - 1, ex + rx); x++) {
      const q = ((x - ex) / rx) ** 2 + ((y - ey) / ry) ** 2;
      if (q < 1) m[y * img.width + x] = Math.round(m[y * img.width + x] * Math.min(1, q * q));
    }
  };
  for (const b of [f.leftBrow, f.rightBrow]) cut(b.x, b.y, b.w * 0.62, b.h * 1.4 + 3);
  cut(f.nose.x, f.nose.y - f.nose.w * 0.05, f.nose.w * 0.75, f.nose.w * 0.42);
  cut(f.mouth.x + f.mouth.w / 2, f.mouth.y + f.mouth.h / 2, f.mouth.w * 0.62, f.mouth.h * 0.8);
  // Fora os olhos (não são pele para alisar).
  for (const e of [f.leftEye, f.rightEye]) for (let y = Math.floor(e.y - e.r * 1.4); y <= e.y + e.r * 1.4; y++) for (let x = Math.floor(e.x - e.r * 2); x <= e.x + e.r * 2; x++) {
    if (x < 0 || y < 0 || x >= img.width || y >= img.height) continue;
    const q = ((x - e.x) / (e.r * 2)) ** 2 + ((y - e.y) / (e.r * 1.4)) ** 2;
    if (q < 1) m[y * img.width + x] = Math.round(m[y * img.width + x] * q);
  }
  return m;
}

export const BEAUTY_FACE = ['beautify', 'smooth', 'pimples', 'spots', 'eyes_bright', 'eyes_big', 'dark_circles', 'eye_color', 'teeth', 'lips', 'brow_define', 'brow_lift', 'face_slim', 'face_long', 'nose_small', 'nose_long', 'nose_flat', 'nose_thin'];
// Aplica uma correção pronta em todos os rostos (ou na pele, ou nos corpos).
export async function beautyApply(kind, { amount = 0.5, color = null } = {}) {
  const d = target();
  const a = Math.max(0.05, Math.min(1, amount));
  const img = canvasData(d.base);
  const W = d.width, H = d.height;
  let changed = 0;
  if (kind === 'hair') {
    if (!segModel() && !detectRole()) throw new Error(t('rt_need_ai_hair'));
    const mask = await maskForQuery('hair on the head of every person');
    if (!mask || maskArea(mask) < 64) throw new Error(t('rt_no_hair'));
    const out = B.hairColor(img, mask, color || 'castanho', a);
    d.setBase(dataToCanvas(new ImageData(out.data, W, H)), 'rt-hair');
    if (faceCache) faceCache.base = d.base;
    emit('doc-changed'); requestRender();
    return { ok: true };
  }
  const { faces, people } = await faceLandmarks();
  const tone = kind.startsWith('tone_');
  if (!faces.length && (BEAUTY_FACE.includes(kind) || kind === 'slim' || kind === 'widen')) throw new Error(t('rt_no_face'));
  const b = busy(t(`rt_${kind}`, kind));
  try {
    await new Promise((r) => setTimeout(r, 20));
    if (tone) {
      // Tom de pele: rostos e corpos (ou a foto toda, se não houver rosto).
      const areas = faces.length ? [...faces.map((f) => f.box), ...people] : [{ x: 0, y: 0, w: W, h: H }];
      const P = { tone_light: { dl: a }, tone_tan: { dl: -0.6 * a, warm: 0.7 * a, ds: 0.25 * a }, tone_rosy: { warm: -0.25 * a, ds: 0.3 * a, dl: 0.1 * a }, tone_even: { red: a }, tone_warm: { warm: a }, tone_cool: { warm: -a } }[kind] || {};
      for (const box of areas) {
        const reg = regionOf(img, box, faces.length ? 0.6 : 0);
        if (!reg) continue;
        if (pasteRegionData(img, reg, B.skinTone(reg.img, B.skinMask(reg.img), P))) changed++;
      }
    } else if (kind === 'slim' || kind === 'widen') {
      const bodies = people.length ? people : faces.map((f) => ({ x: f.box.x + f.box.w / 2 - f.box.w * 1.4, y: f.box.y, w: f.box.w * 2.8, h: Math.max(8, Math.min(H - f.box.y, f.box.h * 7)) }));
      for (const bx of bodies) {
        const reg = regionOf(img, bx, 0.25);
        if (!reg) continue;
        const cx = bx.x + bx.w / 2 - reg.x, cy = bx.y + bx.h * 0.58 - reg.y;
        const out = B.warp(reg.img, [{ kind: 'squeeze', cx, cy, rx: bx.w * 0.7, ry: bx.h * 0.62, s: (kind === 'slim' ? 0.14 : -0.12) * a }]);
        if (pasteRegionData(img, reg, out)) changed++;
      }
    } else {
      for (const F of faces) {
        const reg = regionOf(img, F.box, 0.45);
        if (!reg) continue;
        const f = shiftF(F, reg.x, reg.y);
        const sc = Math.max(0.6, f.box.w / 220);
        let r = reg.img;
        const skin = () => faceSkinMask(r, f);
        const eyes = [f.leftEye, f.rightEye], brows = [f.leftBrow, f.rightBrow];
        const cx = f.box.x + f.box.w / 2;
        switch (kind) {
          case 'beautify':
            r = B.healSpots(r, B.findBlemishes(r, skin(), sc), sc);
            r = B.smoothSkin(r, skin(), 0.5 * a, sc);
            r = B.evenTone(r, skin(), 0.35 * a, sc);
            for (const e of eyes) { r = B.brightenEyes(r, e, 0.45 * a); r = B.darkCircles(r, e, 0.35 * a); }
            r = B.whitenTeeth(r, f.mouth, 0.4 * a);
            break;
          case 'smooth': r = B.smoothSkin(r, skin(), a, sc); break;
          case 'pimples': r = B.healSpots(r, B.findBlemishes(r, skin(), sc), sc); if (a > 0.6) r = B.healSpots(r, B.findBlemishes(r, skin(), sc * 1.3), sc * 1.3); break;
          case 'spots': r = B.evenTone(r, skin(), a, sc); r = B.healSpots(r, B.findBlemishes(r, skin(), sc * 1.6), sc * 1.6); break;
          case 'eyes_bright': for (const e of eyes) r = B.brightenEyes(r, e, a); break;
          case 'eyes_big': r = B.warp(r, eyes.map((e) => ({ kind: 'bloat', cx: e.x, cy: e.y, r: e.r * 2.6, s: 0.22 * a }))); break;
          case 'dark_circles': for (const e of eyes) r = B.darkCircles(r, e, a); break;
          case 'eye_color': for (const e of eyes) r = B.eyeColor(r, e, color || 'azul', Math.min(1, 0.45 + a * 0.55)); break;
          case 'teeth': r = B.whitenTeeth(r, f.mouth, a); break;
          case 'lips': r = B.lipColor(r, f.mouth, color || 'vermelho', a); break;
          case 'brow_define': for (const br of brows) r = B.browDefine(r, br, a); break;
          case 'brow_lift': r = B.warp(r, brows.map((br) => ({ kind: 'push', x: br.x, y: br.y + br.h, dx: 0, dy: -br.h * 1.1 * a, r: br.w * 0.75 }))); break;
          case 'face_slim': r = B.warp(r, [{ kind: 'squeeze', cx, cy: f.box.y + f.box.h * 0.72, rx: f.box.w * 0.62, ry: f.box.h * 0.45, s: 0.16 * a }]); break;
          case 'face_long': r = B.warp(r, [{ kind: 'stretch', cx, cy: f.box.y + f.box.h * 0.9, rx: f.box.w * 0.6, ry: f.box.h * 0.42, ay: f.nose.y, s: 0.12 * a }]); break;
          case 'nose_small': r = B.warp(r, [{ kind: 'bloat', cx: f.nose.x, cy: (f.nose.top + f.nose.y * 2) / 3, r: f.nose.w * 1.6, s: -0.3 * a }]); break;
          case 'nose_long': r = B.warp(r, [{ kind: 'stretch', cx: f.nose.x, cy: f.nose.y, rx: f.nose.w * 0.95, ry: Math.max(4, (f.nose.y - f.nose.top) * 0.75), ay: f.nose.top, s: 0.16 * a }]); break;
          case 'nose_flat': r = B.warp(r, [{ kind: 'squeeze', cx: f.nose.x, cy: f.nose.y, rx: f.nose.w * 1.1, ry: f.nose.w * 0.8, s: -0.14 * a }, { kind: 'stretch', cx: f.nose.x, cy: f.nose.y, rx: f.nose.w, ry: Math.max(4, (f.nose.y - f.nose.top) * 0.7), ay: f.nose.top, s: -0.12 * a }]); break;
          case 'nose_thin': r = B.warp(r, [{ kind: 'squeeze', cx: f.nose.x, cy: (f.nose.top + f.nose.y) / 2, rx: f.nose.w * 1.15, ry: Math.max(6, (f.nose.y - f.nose.top) * 0.9), s: 0.18 * a }]); break;
          default: throw new Error(`retouch ${kind}`);
        }
        if (pasteRegionData(img, reg, r)) changed++;
      }
    }
  } finally { b.done(); }
  if (!changed) throw new Error(t('rt_no_face'));
  d.setBase(dataToCanvas(new ImageData(img.data, W, H)), `rt-${kind}`);
  if (faceCache) faceCache.base = d.base;
  emit('doc-changed');
  requestRender();
  return { ok: true, faces: faces.length, estimated: faces.some((f) => f.estimated) };
}

// Pincéis manuais de correção: deformar, inflar, encolher, corretor e alisar.
let rtWork = null, rtLast = null;
export function retouchStroke(ev) {
  const d = target();
  const { phase } = ev;
  // Coordenadas da tela (foto) -> pixels do alvo (camada ativa ou foto).
  const [x, y] = toTarget(ev.x, ev.y);
  const from = ev.from ? toTarget(ev.from[0], ev.from[1]) : null;
  if (phase === 'down') { rtWork = cloneCanvas(d.base); d.setBase(rtWork, app.tool); rtLast = null; }
  if (!rtWork || phase === 'up') {
    const had = !!rtWork;
    rtWork = null;
    if (phase === 'up' && had) { d.flush?.(); if (faceCache) faceCache.base = d.base; emit('doc-changed'); }
    return;
  }
  const r = Math.max(2, (app.brush.size / 2) * targetScale());
  const k = (app.retouchStrength ?? 50) / 100;
  const tool = app.tool;
  // Inflar/encolher/corretor/alisar: um carimbo a cada 1/3 do raio.
  if (tool !== 'rt-push' && rtLast && Math.hypot(x - rtLast[0], y - rtLast[1]) < r / 3) return;
  const cx0 = tool === 'rt-push' && from ? from[0] : x, cy0 = tool === 'rt-push' && from ? from[1] : y;
  const pad = r + (from ? Math.hypot(x - from[0], y - from[1]) : 0) + 4;
  const bx = Math.max(0, Math.floor(cx0 - pad)), by = Math.max(0, Math.floor(cy0 - pad));
  const bw = Math.min(d.width, Math.ceil(cx0 + pad)) - bx, bh = Math.min(d.height, Math.ceil(cy0 + pad)) - by;
  if (bw < 2 || bh < 2) return;
  const ctx = ctx2d(rtWork);
  const id = ctx.getImageData(bx, by, bw, bh);
  const im = { width: bw, height: bh, data: id.data };
  let out = null;
  if (tool === 'rt-push') {
    if (!from) return;
    out = B.warp(im, [{ kind: 'push', x: from[0] - bx, y: from[1] - by, dx: (x - from[0]) * (0.5 + k * 0.6), dy: (y - from[1]) * (0.5 + k * 0.6), r }]);
  } else if (tool === 'rt-bloat' || tool === 'rt-pinch') {
    out = B.warp(im, [{ kind: 'bloat', cx: x - bx, cy: y - by, r, s: (tool === 'rt-bloat' ? 1 : -1) * (0.04 + 0.12 * k) }]);
  } else {
    const m = new Uint8Array(bw * bh);
    const hard = normalizeHard();
    for (let yy = 0; yy < bh; yy++) for (let xx = 0; xx < bw; xx++) {
      const dd = Math.hypot(xx + bx - x, yy + by - y) / r;
      if (dd < 1) m[yy * bw + xx] = Math.round(255 * (dd <= hard ? 1 : 1 - (dd - hard) / (1 - hard)));
    }
    const sc = Math.max(0.6, r / 30);
    out = tool === 'rt-heal' ? B.healSpots(im, m, sc) : B.smoothSkin(im, m, 0.35 + 0.6 * k, sc);
  }
  id.data.set(out.data);
  ctx.putImageData(id, bx, by);
  rtLast = [x, y];
  d.baseVersion++; d.touch();
  requestRender();
}
const normalizeHard = () => Math.max(0, Math.min(0.95, app.brush?.hardness ?? 0.5));
