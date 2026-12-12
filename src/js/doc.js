// Documento aberto: imagem base (pixels), ajustes, filtro e objetos, com
// histórico de desfazer/refazer. A base nunca é alterada no lugar: cada operação
// gera um novo canvas, então o histórico só guarda referências.
import { ADJUST_DEFAULTS, applyAdjustments, isIdentity } from './adjust.js';
import { isRaw } from './exif.js';
import { drawAll, transformObject } from './objects.js';
import { frameAt, totalSeconds } from './animated.js';
import { loopSeconds } from './anim.js';

const PREVIEW_MAX = 2200;
const HISTORY_MAX = 60;

export function makeCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w));
  c.height = Math.max(1, Math.round(h));
  return c;
}

export function ctx2d(c) { return c.getContext('2d', { willReadFrequently: true }); }

export function canvasData(c) { return ctx2d(c).getImageData(0, 0, c.width, c.height); }

export function dataToCanvas(img) {
  const c = makeCanvas(img.width, img.height);
  const id = img instanceof ImageData ? img : new ImageData(new Uint8ClampedArray(img.data), img.width, img.height);
  ctx2d(c).putImageData(id, 0, 0);
  return c;
}

export function cloneCanvas(src) {
  const c = makeCanvas(src.width, src.height);
  ctx2d(c).drawImage(src, 0, 0);
  return c;
}

export function scaledCanvas(src, maxSide) {
  const k = Math.min(1, maxSide / Math.max(src.width, src.height));
  const c = makeCanvas(src.width * k, src.height * k);
  const x = ctx2d(c);
  x.imageSmoothingQuality = 'high';
  x.drawImage(src, 0, 0, c.width, c.height);
  return c;
}

const MIME = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', jfif: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', bmp: 'image/bmp', avif: 'image/avif', svg: 'image/svg+xml', ico: 'image/x-icon', tif: 'image/tiff', tiff: 'image/tiff', apng: 'image/apng' };
export function mimeFor(name) { return MIME[(name.split('.').pop() || '').toLowerCase()] || 'image/png'; }

export async function decodeBytes(bytes, name = 'image.png') {
  // Arquivo cru de câmera: revelado à parte (LibRaw em WebAssembly).
  if (isRaw(name)) return (await import('./raw.js')).decodeRaw(bytes);
  const type = mimeFor(name);
  const blob = new Blob([bytes], { type });
  if (type === 'image/tiff') {
    const c = decodeTIFF(bytes);
    if (c) return c;
  }
  try {
    const bmp = await createImageBitmap(blob, { imageOrientation: 'from-image', premultiplyAlpha: 'none', colorSpaceConversion: 'default' });
    const c = makeCanvas(bmp.width, bmp.height);
    ctx2d(c).drawImage(bmp, 0, 0);
    bmp.close?.();
    return c;
  } catch {
    // SVG e alguns ícones só abrem por <img>.
    const url = URL.createObjectURL(blob);
    try {
      const im = new Image();
      im.src = url;
      await im.decode();
      const w = im.naturalWidth || 1024, h = im.naturalHeight || 1024;
      const c = makeCanvas(w, h);
      ctx2d(c).drawImage(im, 0, 0, w, h);
      return c;
    } finally { URL.revokeObjectURL(url); }
  }
}

// TIFF sem compressão (o que este app exporta e o comum de scanners).
function decodeTIFF(bytes) {
  try {
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const le = dv.getUint16(0) === 0x4949;
    const u16 = (o) => dv.getUint16(o, le), u32 = (o) => dv.getUint32(o, le);
    const ifd = u32(4);
    const n = u16(ifd);
    const tags = {};
    for (let i = 0; i < n; i++) {
      const e = ifd + 2 + i * 12;
      const tag = u16(e), type = u16(e + 2), count = u32(e + 4);
      const val = type === 3 && count === 1 ? u16(e + 8) : u32(e + 8);
      tags[tag] = { type, count, val, off: e + 8 };
    }
    if (tags[259] && tags[259].val !== 1) return null;
    const w = tags[256].val, h = tags[257].val, spp = tags[277]?.val || 1;
    const read = (t) => {
      if (t.count === 1) return [t.val];
      const out = [];
      for (let i = 0; i < t.count; i++) out.push(t.type === 3 ? u16(t.val + i * 2) : u32(t.val + i * 4));
      return out;
    };
    const offs = read(tags[273]);
    const rows = tags[278]?.val || h;
    const c = makeCanvas(w, h);
    const id = new ImageData(w, h);
    let y = 0;
    for (const off of offs) {
      for (let r = 0; r < rows && y < h; r++, y++) {
        for (let x = 0; x < w; x++) {
          const s = off + (r * w + x) * spp, d = (y * w + x) * 4;
          const v = bytes[s];
          id.data[d] = v; id.data[d + 1] = spp >= 3 ? bytes[s + 1] : v; id.data[d + 2] = spp >= 3 ? bytes[s + 2] : v;
          id.data[d + 3] = spp === 4 ? bytes[s + 3] : 255;
        }
      }
    }
    ctx2d(c).putImageData(id, 0, 0);
    return c;
  } catch { return null; }
}

export class Doc {
  constructor(canvas, meta = {}) {
    this.base = canvas;
    this.meta = { name: meta.name || 'imagem.png', path: meta.path || null, size: meta.size || 0, mtime: meta.mtime || 0 };
    this.adjust = { ...ADJUST_DEFAULTS };
    this.filter = 'none';
    this.filterStrength = 100;
    this.objects = [];
    // Imagem animada (GIF, WebP, APNG): quadros originais, tempos em ms e a
    // referência do quadro 1. O que a edição muda na base (comparada à
    // referência) vale para todos os quadros.
    this.anim = null;
    // Colagem/página de HQ: a base é desenhada a partir desta descrição.
    this.collage = null;
    this.history = [];
    this.future = [];
    this.version = 0;
    this.baseVersion = 0;
    this._preview = null;
    this._previewKey = '';
    this.savedSig = this.signature();
  }

  get width() { return this.base.width; }
  get height() { return this.base.height; }

  snapshot(label = '') {
    this.refresh();
    return { label, base: this.base, anim: this.anim, objects: structuredClone(this.objects), adjust: structuredClone(this.adjust), filter: this.filter, filterStrength: this.filterStrength, collage: this.collage ? structuredClone(this.collage) : null };
  }

  // A colagem atualiza a base com atraso durante arrastos; isto garante a versão final.
  refresh() { if (this._stale && this._refresh) this._refresh(); }

  restore(s) {
    if (s.base !== this.base) this.baseVersion++;
    this.base = s.base;
    if (s.anim !== this.anim) { this.anim = s.anim || null; this._frameCache = null; }
    this.objects = structuredClone(s.objects);
    this.adjust = structuredClone(s.adjust);
    this.collage = s.collage ? structuredClone(s.collage) : null;
    this._stale = false;
    this.filter = s.filter;
    this.filterStrength = s.filterStrength;
    this.version++;
  }

  // Chame antes de mudar algo: guarda o estado atual para desfazer.
  checkpoint(label) {
    this.history.push(this.snapshot(label));
    if (this.history.length > HISTORY_MAX) this.history.shift();
    this.future = [];
  }

  undo() {
    if (!this.history.length) return false;
    this.future.push(this.snapshot());
    this.restore(this.history.pop());
    return true;
  }

  redo() {
    if (!this.future.length) return false;
    this.history.push(this.snapshot());
    this.restore(this.future.pop());
    return true;
  }

  setBase(canvas, label, { keepCollage = false } = {}) {
    this.checkpoint(label);
    if (!keepCollage) this.collage = null;
    this.base = canvas;
    this.baseVersion++;
    this.version++;
  }

  touch() { this.version++; }

  signature() {
    return JSON.stringify([this.baseVersion, this.objects, this.adjust, this.filter, this.filterStrength, this.collage]);
  }

  get dirty() { return this.signature() !== this.savedSig; }
  markSaved() { this.savedSig = this.signature(); }

  // Prévia reduzida com ajustes aplicados, em cache.
  // draft: lado máximo de uma prévia mais leve, usada enquanto um controle é arrastado.
  preview(draft = 0) {
    const key = `${this.baseVersion}|${JSON.stringify(this.adjust)}|${this.filter}|${this.filterStrength}`;
    if (draft && Math.max(this.width, this.height) > draft * 1.2 && !isIdentity(this.adjust, this.filter)) {
      if (!this._draft || this._draftV !== this.baseVersion || this._draftSide !== draft) {
        this._draft = scaledCanvas(this.base, draft); this._draftV = this.baseVersion; this._draftSide = draft;
      }
      if (this._draftPrev && this._draftKey === key) return this._draftPrev;
      const scale = this._draft.width / this.width;
      this._draftPrev = dataToCanvas(applyAdjustments(canvasData(this._draft), this.adjust, this.filter, this.filterStrength, scale));
      this._draftKey = key;
      return this._draftPrev;
    }
    if (this._preview && this._previewKey === key) return this._preview;
    if (!this._proxy || this._proxyVersion !== this.baseVersion) {
      this._proxy = Math.max(this.width, this.height) > PREVIEW_MAX ? scaledCanvas(this.base, PREVIEW_MAX) : this.base;
      this._proxyVersion = this.baseVersion;
    }
    const proxy = this._proxy;
    if (isIdentity(this.adjust, this.filter)) this._preview = proxy;
    else {
      const scale = proxy.width / this.width;
      this._preview = dataToCanvas(applyAdjustments(canvasData(proxy), this.adjust, this.filter, this.filterStrength, scale));
    }
    this._previewKey = key;
    return this._preview;
  }

  // Imagem final em resolução total.
  render({ objects = true, adjust = true } = {}) {
    this.refresh();
    let c = this.base;
    if (adjust && !isIdentity(this.adjust, this.filter)) c = dataToCanvas(applyAdjustments(canvasData(this.base), this.adjust, this.filter, this.filterStrength, 1));
    if (!objects || !this.objects.length) return c === this.base ? cloneCanvas(c) : c;
    const out = cloneCanvas(c);
    drawAll(ctx2d(out), this.objects, c, out.width, out.height);
    return out;
  }

  // Um quadro da animação das camadas no tempo t (s). A foto ajustada vem
  // pronta (base) para não refazer os ajustes a cada quadro; scale reduz.
  renderAt(t, { base = null, scale = 1, loop = 0 } = {}) {
    const src = typeof base === 'function' ? base(t) : (base || this.render({ objects: false }));
    const W = Math.max(1, Math.round(this.width * scale)), H = Math.max(1, Math.round(this.height * scale));
    const out = makeCanvas(W, H);
    const x = ctx2d(out);
    x.imageSmoothingQuality = 'high';
    x.drawImage(src, 0, 0, W, H);
    x.save(); x.scale(W / this.width, H / this.height);
    drawAll(x, this.objects, src, this.width, this.height, null, src.width / this.width, t, loop);
    x.restore();
    return out;
  }

  // Funde ajustes e objetos na base (antes de operações de IA, por exemplo).
  flatten(label) {
    const c = this.render();
    this.collage = null;
    this.checkpoint(label);
    if (this.anim) {
      const bake = (src) => { const tmp = new Doc(src); tmp.adjust = this.adjust; tmp.filter = this.filter; tmp.filterStrength = this.filterStrength; tmp.objects = this.objects; return tmp.render(); };
      const frames = this.anim.frames.map((f, i) => bake(this.frameBase(i)));
      this.anim = { frames, delays: this.anim.delays, ref: c };
      this._frameCache = null;
    }
    this.base = c;
    this.objects = [];
    this.adjust = { ...ADJUST_DEFAULTS };
    this.filter = 'none';
    this.baseVersion++;
    this.version++;
  }

  // ---------- animação da imagem (GIF e afins) ----------
  // Aplica a mesma transformação (desenho com a matriz) a todos os quadros.
  // A base que acompanha a referência continua sendo a referência.
  mapFrames(w, h, setup, newBase) {
    const A = this.anim;
    const map = (src) => { const c = makeCanvas(w, h); const x = ctx2d(c); x.imageSmoothingQuality = 'high'; setup(x, src); x.drawImage(src, 0, 0); return c; };
    const sameRef = A.ref === this.base;
    this.anim = { frames: A.frames.map(map), delays: A.delays, ref: sameRef ? newBase : map(A.ref) };
    this._frameCache = null;
  }

  // Duração de um ciclo: a do GIF, repetida o bastante para as camadas
  // animadas fecharem o próprio ciclo.
  loopSeconds() {
    const L = loopSeconds(this.objects);
    if (!this.anim) return L;
    const g = totalSeconds(this.anim.delays) || 0.1;
    return L ? g * Math.max(1, Math.round(L / g)) : g;
  }
  frameIndex(t) { return this.anim ? frameAt(this.anim.delays, t) : 0; }

  // O que mudou na base em relação ao quadro de referência: uma máscara (onde
  // mudou) e os pixels novos. Calculado uma vez por versão da base.
  frameDelta() {
    const A = this.anim;
    if (!A || A.ref === this.base) return null;
    if (this._delta && this._delta.base === this.base && this._delta.ref === A.ref) return this._delta.v;
    let v = null;
    if (A.ref.width === this.width && A.ref.height === this.height) {
      const a = canvasData(this.base), b = canvasData(A.ref);
      const W = this.width, H = this.height;
      const clear = new ImageData(W, H), patch = new ImageData(W, H);
      let any = false;
      for (let p = 0; p < a.data.length; p += 4) {
        if (Math.abs(a.data[p] - b.data[p]) + Math.abs(a.data[p + 1] - b.data[p + 1]) + Math.abs(a.data[p + 2] - b.data[p + 2]) + Math.abs(a.data[p + 3] - b.data[p + 3]) > 3) {
          any = true;
          clear.data[p + 3] = 255;
          patch.data[p] = a.data[p]; patch.data[p + 1] = a.data[p + 1]; patch.data[p + 2] = a.data[p + 2]; patch.data[p + 3] = a.data[p + 3];
        }
      }
      if (any) v = { clear: dataToCanvas(clear), patch: dataToCanvas(patch) };
    }
    this._delta = { base: this.base, ref: A.ref, v };
    return v;
  }

  // Quadro i com as edições da base aplicadas, na escala pedida (sem ajustes).
  frameBase(i, scale = 1) {
    const A = this.anim;
    const src = A.frames[Math.max(0, Math.min(A.frames.length - 1, i))];
    const W = Math.max(1, Math.round(this.width * scale)), H = Math.max(1, Math.round(this.height * scale));
    const out = makeCanvas(W, H);
    const x = ctx2d(out);
    x.imageSmoothingQuality = 'high';
    x.drawImage(src, 0, 0, W, H);
    const dl = this.frameDelta();
    if (dl) {
      x.globalCompositeOperation = 'destination-out'; x.drawImage(dl.clear, 0, 0, W, H);
      x.globalCompositeOperation = 'source-over'; x.drawImage(dl.patch, 0, 0, W, H);
    }
    return out;
  }

  // Prévia do quadro i (com ajustes), em cache enquanto nada muda.
  previewFrame(i) {
    const key = `${this.baseVersion}|${JSON.stringify(this.adjust)}|${this.filter}|${this.filterStrength}`;
    if (!this._frameCache || this._frameCache.key !== key || this._frameCache.anim !== this.anim) this._frameCache = { key, anim: this.anim, map: new Map() };
    const m = this._frameCache.map;
    if (m.has(i)) return m.get(i);
    const scale = Math.min(1, 1400 / Math.max(this.width, this.height));
    let c = this.frameBase(i, scale);
    if (!isIdentity(this.adjust, this.filter)) c = dataToCanvas(applyAdjustments(canvasData(c), this.adjust, this.filter, this.filterStrength, scale));
    m.set(i, c);
    return c;
  }

  // Transformação geométrica da base e dos objetos juntos.
  transform(newCanvas, matrix, rotDelta, label) {
    this.checkpoint(label);
    if (this.anim) this.mapFrames(newCanvas.width, newCanvas.height, (x) => x.setTransform(...matrix), newCanvas);
    this.base = newCanvas;
    // Girar ou recortar a página transforma a colagem em imagem comum.
    this.collage = null;
    for (const o of this.objects) transformObject(o, matrix, rotDelta);
    this.baseVersion++;
    this.version++;
  }
}

// Rotação 90°, espelhamentos e o recorte com endireitamento.
export function rotate90(doc, dir) {
  const w = doc.width, h = doc.height;
  const c = makeCanvas(h, w);
  const x = ctx2d(c);
  x.translate(h / 2, w / 2);
  x.rotate((dir * Math.PI) / 2);
  x.drawImage(doc.base, -w / 2, -h / 2);
  const m = dir > 0 ? [0, 1, -1, 0, h, 0] : [0, -1, 1, 0, 0, w];
  doc.transform(c, m, (dir * Math.PI) / 2, dir > 0 ? 'rotate-cw' : 'rotate-ccw');
}

export function flip(doc, horizontal) {
  const w = doc.width, h = doc.height;
  const c = makeCanvas(w, h);
  const x = ctx2d(c);
  if (horizontal) { x.translate(w, 0); x.scale(-1, 1); } else { x.translate(0, h); x.scale(1, -1); }
  x.drawImage(doc.base, 0, 0);
  const m = horizontal ? [-1, 0, 0, 1, w, 0] : [1, 0, 0, -1, 0, h];
  doc.transform(c, m, 0, horizontal ? 'flip-h' : 'flip-v');
}

// Recorte em coordenadas do espaço girado (angle em graus) e espelhamento opcional.
export function cropRotate(doc, rect, angleDeg) {
  const a = (angleDeg * Math.PI) / 180;
  const W = doc.width, H = doc.height;
  const c = makeCanvas(rect.w, rect.h);
  const x = ctx2d(c);
  x.imageSmoothingQuality = 'high';
  x.translate(-rect.x, -rect.y);
  x.translate(W / 2, H / 2);
  x.rotate(a);
  x.drawImage(doc.base, -W / 2, -H / 2);
  // Matriz: imagem -> recorte.
  const cos = Math.cos(a), sin = Math.sin(a);
  const e = W / 2 - rect.x - (cos * W / 2 - sin * H / 2);
  const f = H / 2 - rect.y - (sin * W / 2 + cos * H / 2);
  doc.transform(c, [cos, sin, -sin, cos, e, f], a, 'crop');
}

// Maior retângulo (com a proporção da imagem) que cabe depois de girar.
export function inscribedRect(W, H, angleDeg) {
  const a = Math.abs((angleDeg * Math.PI) / 180) % Math.PI;
  const sin = Math.abs(Math.sin(a)), cos = Math.abs(Math.cos(a));
  const k = Math.min(W / (W * cos + H * sin), H / (W * sin + H * cos));
  const w = W * k, h = H * k;
  return { x: (W - w) / 2, y: (H - h) / 2, w, h };
}

export function resizeDoc(doc, w, h) {
  const c = makeCanvas(w, h);
  const x = ctx2d(c);
  x.imageSmoothingQuality = 'high';
  // Reduções grandes em etapas: menos serrilhado.
  let src = doc.base;
  while (src.width / 2 > w && src.height / 2 > h) {
    const half = makeCanvas(src.width / 2, src.height / 2);
    const hx = ctx2d(half); hx.imageSmoothingQuality = 'high';
    hx.drawImage(src, 0, 0, half.width, half.height);
    src = half;
  }
  x.drawImage(src, 0, 0, w, h);
  const sx = w / doc.width, sy = h / doc.height;
  doc.checkpoint('resize');
  if (doc.anim) doc.mapFrames(c.width, c.height, (fx, src) => fx.scale(c.width / src.width, c.height / src.height), c);
  doc.base = c;
  for (const o of doc.objects) {
    transformObject(o, [sx, 0, 0, sy, 0, 0], 0);
    if (o.w !== undefined && o.type !== 'counter') { const cx = o.x + o.w / 2, cy = o.y + o.h / 2; o.w *= sx; o.h *= sy; o.x = cx - o.w / 2; o.y = cy - o.h / 2; }
    if (o.size) o.size *= sy;
    if (o.width) o.width *= Math.sqrt(sx * sy);
    if (o.r) o.r *= Math.sqrt(sx * sy);
  }
  doc.baseVersion++;
  doc.version++;
}
