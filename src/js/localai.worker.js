// IA local (offline depois do primeiro download). Roda num worker para a janela
// continuar fluida. Modelos abertos: BiRefNet-lite (MIT), MODNet (Apache-2.0),
// SlimSAM (Apache-2.0) e LaMa (Apache-2.0).
import { env, AutoModel, AutoProcessor, SamModel, RawImage, Tensor } from '../vendor/transformers.min.js';
import * as ort from '../vendor/ort.min.mjs';

env.allowLocalModels = false;
env.useBrowserCache = true;
const VENDOR = new URL('../vendor/', import.meta.url).href;
env.backends.onnx.wasm.wasmPaths = VENDOR;
// Metade dos núcleos (no máximo 6): a janela e o sistema continuam respondendo.
env.backends.onnx.wasm.numThreads = Math.max(1, Math.min(6, Math.floor((self.navigator.hardwareConcurrency || 4) / 2)));
ort.env.wasm.wasmPaths = VENDOR;
ort.env.wasm.numThreads = env.backends.onnx.wasm.numThreads;

const MODELS = {
  birefnet: 'onnx-community/BiRefNet_lite-ONNX',
  modnet: 'Xenova/modnet',
  sam: 'Xenova/slimsam-77-uniform',
};
const LAMA_URL = 'https://huggingface.co/Carve/LaMa-ONNX/resolve/main/lama_fp32.onnx';

const cache = {};
let gpu = null;

let f16 = false;
let storageLimit = 0;
// Buffers por shader que cada modelo exige na GPU. O BiRefNet concatena 17 tensores
// numa operação só; GPUs integradas costumam oferecer 8 a 10 e o WebGPU falharia
// em silêncio. Abaixo disso, o modelo roda na CPU.
const GPU_NEEDS = { birefnet: 17, modnet: 8, sam: 8 };
async function hasWebGPU() {
  if (gpu !== null) return gpu;
  try {
    const adapter = self.navigator.gpu && (await self.navigator.gpu.requestAdapter());
    gpu = !!adapter;
    // Sem shader-f16 o modelo em meia precisão não roda na GPU: usa fp32 nela.
    f16 = !!adapter && adapter.features.has('shader-f16');
    storageLimit = adapter?.limits?.maxStorageBuffersPerShaderStage || 0;
  } catch { gpu = false; }
  return gpu;
}

// Avisa a janela que o download acabou e o processamento começou.
function running(id) { self.postMessage({ id, type: 'progress', stage: 'running' }); }

function progressFor(id, model) {
  return (p) => {
    if (p.status === 'progress' && p.total) self.postMessage({ id, type: 'progress', model, loaded: p.loaded, total: p.total, file: p.file });
  };
}

async function loadSeg(kind, id) {
  if (cache[kind]) return cache[kind];
  const useGpu = (await hasWebGPU()) && storageLimit >= GPU_NEEDS[kind];
  const opts = { progress_callback: progressFor(id, kind), device: useGpu ? 'webgpu' : 'wasm' };
  if (kind === 'birefnet') opts.dtype = useGpu && f16 ? 'fp16' : 'fp32';
  if (kind === 'modnet') opts.dtype = 'fp32';
  // Na CPU, sem a reserva de memória do ONNX Runtime: o BiRefNet passaria dos 4 GB do WebAssembly.
  if (!useGpu) opts.session_options = { enableCpuMemArena: false, enableMemPattern: false };
  let model;
  try { model = await AutoModel.from_pretrained(MODELS[kind], opts); }
  catch (err) {
    if (!useGpu) throw err;
    // Algumas placas não aceitam todas as operações no WebGPU: cai para a CPU.
    opts.device = 'wasm'; if (kind === 'birefnet') opts.dtype = 'fp32';
    model = await AutoModel.from_pretrained(MODELS[kind], opts);
  }
  const processor = await AutoProcessor.from_pretrained(MODELS[kind]);
  cache[kind] = { model, processor, device: opts.device };
  return cache[kind];
}

function toRaw(img) { return new RawImage(new Uint8ClampedArray(img.data), img.width, img.height, 4); }

async function segment(kind, img, id) {
  const { model, processor } = await loadSeg(kind, id);
  running(id);
  const raw = toRaw(img).rgb();
  const { pixel_values } = await processor(raw);
  let out;
  if (kind === 'birefnet') {
    const res = await model({ input_image: pixel_values });
    out = (res.output_image || Object.values(res)[0])[0].sigmoid().mul(255).to('uint8');
  } else {
    const res = await model({ input: pixel_values });
    out = (res.output || Object.values(res)[0])[0].mul(255).to('uint8');
  }
  const mask = await RawImage.fromTensor(out).resize(img.width, img.height);
  const m = new Uint8Array(img.width * img.height);
  const ch = mask.channels;
  for (let p = 0; p < m.length; p++) m[p] = mask.data[p * ch];
  return m;
}

// ---------- SAM: seleção por clique ----------
let samState = null;
async function loadSam(id) {
  if (cache.sam) return cache.sam;
  const useGpu = await hasWebGPU();
  const model = await SamModel.from_pretrained(MODELS.sam, { dtype: 'fp32', device: useGpu ? 'webgpu' : 'wasm', progress_callback: progressFor(id, 'sam') })
    .catch(() => SamModel.from_pretrained(MODELS.sam, { dtype: 'q8', device: 'wasm', progress_callback: progressFor(id, 'sam') }));
  const processor = await AutoProcessor.from_pretrained(MODELS.sam);
  cache.sam = { model, processor };
  return cache.sam;
}

async function samEmbed(img, key, id) {
  const { model, processor } = await loadSam(id);
  running(id);
  if (samState?.key === key) return samState;
  const inputs = await processor(toRaw(img).rgb());
  const embeddings = await model.get_image_embeddings(inputs);
  samState = { key, inputs, embeddings, w: img.width, h: img.height };
  return samState;
}

async function samMask(points, labels, box) {
  const { model, processor } = cache.sam;
  const { inputs, embeddings, w, h } = samState;
  const [rh, rw] = inputs.reshaped_input_sizes[0];
  const pts = points.map(([x, y]) => [(x / w) * rw, (y / h) * rh]);
  const input_points = new Tensor('float32', pts.flat(), [1, 1, pts.length, 2]);
  const input_labels = new Tensor('int64', labels.map((l) => BigInt(l)), [1, 1, labels.length]);
  const outputs = await model({ ...embeddings, input_points, input_labels });
  const masks = await processor.post_process_masks(outputs.pred_masks, inputs.original_sizes, inputs.reshaped_input_sizes);
  const t = masks[0];
  const scores = outputs.iou_scores.data;
  const n = scores.length, size = w * h;
  // Escolhe a melhor das três máscaras: pela nota do modelo ou, havendo caixa
  // detectada, pela que mais coincide com ela.
  let best = 0, bestScore = -1;
  for (let k = 0; k < n; k++) {
    let s = scores[k];
    if (box) {
      let x0 = w, y0 = h, x1 = 0, y1 = 0, area = 0;
      for (let p = 0; p < size; p += 3) if (t.data[k * size + p]) { const x = p % w, y = (p / w) | 0; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; area++; }
      if (!area) continue;
      const ix = Math.max(0, Math.min(x1, box.x + box.w) - Math.max(x0, box.x)), iy = Math.max(0, Math.min(y1, box.y + box.h) - Math.max(y0, box.y));
      const inter = ix * iy, uni = (x1 - x0) * (y1 - y0) + box.w * box.h - inter;
      s = inter / Math.max(1, uni) + scores[k] * 0.2;
    }
    if (s > bestScore) { bestScore = s; best = k; }
  }
  const m = new Uint8Array(size);
  for (let p = 0; p < size; p++) m[p] = t.data[best * size + p] ? 255 : 0;
  return m;
}

// ---------- LaMa: preenchimento de alta qualidade ----------
async function fetchCached(url, id, model) {
  const c = await caches.open('gcp-prisma-models');
  let res = await c.match(url);
  if (!res) {
    const net = await fetch(url);
    if (!net.ok) throw new Error(`download ${net.status}`);
    const total = +net.headers.get('content-length') || 0;
    const reader = net.body.getReader();
    const chunks = [];
    let loaded = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value); loaded += value.length;
      self.postMessage({ id, type: 'progress', model, loaded, total });
    }
    const blob = new Blob(chunks);
    await c.put(url, new Response(blob));
    return new Uint8Array(await blob.arrayBuffer());
  }
  return new Uint8Array(await res.arrayBuffer());
}

async function loadLama(id) {
  if (cache.lama) return cache.lama;
  const bytes = await fetchCached(LAMA_URL, id, 'lama');
  let session;
  try { session = (await hasWebGPU()) ? await ort.InferenceSession.create(bytes, { executionProviders: ['webgpu', 'wasm'] }) : null; } catch { session = null; }
  if (!session) session = await ort.InferenceSession.create(bytes, { executionProviders: ['wasm'] });
  cache.lama = session;
  return session;
}

// Recebe um recorte 512×512 (RGBA) e a máscara correspondente.
async function lama(crop, mask, id) {
  const session = await loadLama(id);
  running(id);
  const S = 512, N = S * S;
  const im = new Float32Array(3 * N), mk = new Float32Array(N);
  for (let p = 0; p < N; p++) {
    im[p] = crop.data[p * 4] / 255; im[N + p] = crop.data[p * 4 + 1] / 255; im[2 * N + p] = crop.data[p * 4 + 2] / 255;
    mk[p] = mask[p] > 127 ? 1 : 0;
  }
  const names = session.inputNames;
  const feeds = {};
  feeds[names.find((n) => /image/i.test(n)) || names[0]] = new ort.Tensor('float32', im, [1, 3, S, S]);
  feeds[names.find((n) => /mask/i.test(n)) || names[1]] = new ort.Tensor('float32', mk, [1, 1, S, S]);
  const res = await session.run(feeds);
  const o = res[session.outputNames[0]].data;
  let mx = 0;
  for (let i = 0; i < o.length; i += 97) if (o[i] > mx) mx = o[i];
  const k = mx <= 1.5 ? 255 : 1;
  const out = new Uint8ClampedArray(N * 4);
  for (let p = 0; p < N; p++) { out[p * 4] = o[p] * k; out[p * 4 + 1] = o[N + p] * k; out[p * 4 + 2] = o[2 * N + p] * k; out[p * 4 + 3] = 255; }
  return out;
}

async function status() {
  const names = await caches.keys();
  let models = [];
  for (const n of names) {
    const c = await caches.open(n);
    const keys = await c.keys();
    models = models.concat(keys.map((r) => r.url));
  }
  const has = (s) => models.some((u) => u.includes(s));
  return { webgpu: await hasWebGPU(), birefnet: has('BiRefNet'), modnet: has('modnet'), sam: has('slimsam'), lama: has('LaMa') };
}

async function clear() {
  for (const n of await caches.keys()) await caches.delete(n);
  for (const k of Object.keys(cache)) delete cache[k];
  samState = null;
  return true;
}

self.onmessage = async (e) => {
  const { id, type } = e.data;
  try {
    let result;
    if (type === 'segment') result = await segment(e.data.model, e.data.img, id);
    else if (type === 'sam-embed') { await samEmbed(e.data.img, e.data.key, id); result = true; }
    else if (type === 'sam-mask') result = await samMask(e.data.points, e.data.labels, e.data.box);
    else if (type === 'lama') result = await lama(e.data.crop, e.data.mask, id);
    else if (type === 'status') result = await status();
    else if (type === 'clear') result = await clear();
    else throw new Error(`unknown ${type}`);
    self.postMessage({ id, type: 'done', result }, result instanceof Uint8Array || result instanceof Uint8ClampedArray ? [result.buffer] : []);
  } catch (err) {
    self.postMessage({ id, type: 'error', error: String(err?.message || err) });
  }
};
