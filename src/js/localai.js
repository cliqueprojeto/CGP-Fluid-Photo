// Cliente do worker de IA local.
let worker = null;
let seq = 0;
const pending = new Map();

function ensure() {
  if (worker) return worker;
  worker = new Worker(new URL('./localai.worker.js', import.meta.url), { type: 'module' });
  worker.onmessage = (e) => {
    const { id, type } = e.data;
    const p = pending.get(id);
    if (!p) return;
    if (type === 'progress') p.onProgress?.(e.data);
    else if (type === 'done') { pending.delete(id); p.resolve(e.data.result); }
    else if (type === 'error') { pending.delete(id); p.reject(new Error(e.data.error)); }
  };
  worker.onerror = (e) => {
    for (const p of pending.values()) p.reject(new Error(e.message || 'worker'));
    pending.clear();
    worker = null;
  };
  return worker;
}

function call(msg, onProgress, transfer = []) {
  const id = ++seq;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject, onProgress });
    ensure().postMessage({ id, ...msg }, transfer);
  });
}

const plain = (img) => ({ width: img.width, height: img.height, data: img.data });

// ---------- motor nativo (processo principal) ----------
// BiRefNet e LaMa rodam no ONNX Runtime nativo quando existe: sem o teto de memória
// do WebAssembly e sem depender dos limites da GPU. A versão web fica de reserva.
const N = window.prisma?.native;
let nativeOK = null;
let reqSeq = 0;
const nativeProgress = new Map();
N?.onProgress((d) => nativeProgress.get(d.reqId)?.(d));

async function hasNative() {
  if (nativeOK === null) { try { nativeOK = !!(await N.status()).available; } catch { nativeOK = false; } }
  return nativeOK;
}
async function runNative(model, feeds, onProgress) {
  const reqId = ++reqSeq;
  nativeProgress.set(reqId, (d) => onProgress?.(d));
  try { return await N.run({ model, reqId, feeds }); }
  catch (err) { throw /cancelled/.test(err.message) ? new Error('cancelled') : err; }
  finally { nativeProgress.delete(reqId); }
}

function resizeRGBA(img, w, h) {
  const src = new OffscreenCanvas(img.width, img.height);
  src.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(img.data), img.width, img.height), 0, 0);
  const dst = new OffscreenCanvas(w, h);
  const ctx = dst.getContext('2d', { willReadFrequently: true });
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(src, 0, 0, w, h);
  return ctx.getImageData(0, 0, w, h).data;
}

function resizeGray(values, sw, sh, w, h) {
  const rgba = new Uint8ClampedArray(sw * sh * 4);
  for (let p = 0; p < sw * sh; p++) { const v = values[p]; rgba[p * 4] = v; rgba[p * 4 + 1] = v; rgba[p * 4 + 2] = v; rgba[p * 4 + 3] = 255; }
  const big = resizeRGBA({ width: sw, height: sh, data: rgba }, w, h);
  const out = new Uint8Array(w * h);
  for (let p = 0; p < out.length; p++) out[p] = big[p * 4];
  return out;
}

// BiRefNet: 1024×1024, normalização ImageNet, saída em logits.
async function birefnetNative(img, onProgress) {
  const S = 1024, P = S * S;
  const px = resizeRGBA(img, S, S);
  const mean = [0.485, 0.456, 0.406], std = [0.229, 0.224, 0.225];
  const x = new Float32Array(3 * P);
  for (let p = 0; p < P; p++) for (let c = 0; c < 3; c++) x[c * P + p] = (px[p * 4 + c] / 255 - mean[c]) / std[c];
  const r = await runNative('birefnet', { input_image: { data: x, dims: [1, 3, S, S] } }, onProgress);
  const outs = Object.values(r.outputs);
  const o = (r.outputs.output_image || outs[outs.length - 1]).data;
  const m = new Uint8Array(P);
  for (let p = 0; p < P; p++) m[p] = 255 / (1 + Math.exp(-o[p]));
  return resizeGray(m, S, S, img.width, img.height);
}

async function lamaNative(crop, mask, onProgress) {
  const S = 512, P = S * S;
  const im = new Float32Array(3 * P), mk = new Float32Array(P);
  for (let p = 0; p < P; p++) {
    im[p] = crop.data[p * 4] / 255; im[P + p] = crop.data[p * 4 + 1] / 255; im[2 * P + p] = crop.data[p * 4 + 2] / 255;
    mk[p] = mask[p] > 127 ? 1 : 0;
  }
  const r = await runNative('lama', { image: { data: im, dims: [1, 3, S, S] }, mask: { data: mk, dims: [1, 1, S, S] } }, onProgress);
  const o = Object.values(r.outputs)[0].data;
  let mx = 0;
  for (let i = 0; i < o.length; i += 97) if (o[i] > mx) mx = o[i];
  const k = mx <= 1.5 ? 255 : 1;
  const out = new Uint8ClampedArray(P * 4);
  for (let p = 0; p < P; p++) { out[p * 4] = o[p] * k; out[p * 4 + 1] = o[P + p] * k; out[p * 4 + 2] = o[2 * P + p] * k; out[p * 4 + 3] = 255; }
  return out;
}

// Cancelar: encerra o worker web e o processo nativo na hora, liberando a CPU.
// Quem esperava recebe o erro "cancelled"; o próximo uso recria tudo.
function cancelAll() {
  if (worker) {
    worker.terminate();
    worker = null;
    for (const p of pending.values()) p.reject(new Error('cancelled'));
    pending.clear();
  }
  N?.cancel?.();
}

export const LocalAI = {
  cancel: cancelAll,
  async status() {
    const web = await call({ type: 'status' });
    if (!(await hasNative())) return web;
    const nat = await N.status();
    return { ...web, native: true, birefnet: web.birefnet || nat.birefnet, lama: web.lama || nat.lama };
  },
  async clear() { if (await hasNative()) await N.clear(); return call({ type: 'clear' }); },
  async segment(model, img, onProgress) {
    if (model === 'birefnet' && (await hasNative())) return birefnetNative(img, onProgress);
    return call({ type: 'segment', model, img: plain(img) }, onProgress);
  },
  samEmbed: (img, key, onProgress) => call({ type: 'sam-embed', img: plain(img), key }, onProgress),
  samMask: (points, labels, box) => call({ type: 'sam-mask', points, labels, box }),
  async lama(crop, mask, onProgress) {
    if (await hasNative()) return lamaNative(crop, mask, onProgress);
    return call({ type: 'lama', crop: plain(crop), mask }, onProgress);
  },
};

export const MODEL_SIZES = { birefnet: 214, modnet: 26, sam: 40, lama: 208 };
