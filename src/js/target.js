// Alvo das edições: a camada de imagem ativa ou, sem ela, a foto (Fundo).
// Com uma camada ativa, a IA, o assistente, as correções, os filtros e os
// ajustes leem e mudam só os pixels dela, no tamanho real da imagem da camada;
// a foto e as outras camadas ficam como estão. A camada ativa continua a mesma
// ao trocar de ferramenta, até escolher outra camada, o Fundo ou desmarcar.
import { app, emit, on } from './state.js';
import { makeCanvas, ctx2d, canvasData, cloneCanvas, dataToCanvas } from './doc.js';
import { ADJUST_DEFAULTS, applyAdjustments, isIdentity } from './adjust.js';
import { isImageLayer, rasterOf, rasterReady, primeRaster, newId } from './objects.js';

export { isImageLayer };

// Camada ativa (só camadas de imagem); some se for apagada ou se o documento mudar.
export function activeLayer(d = app.doc) {
  if (!d || !app.activeLayer) return null;
  const o = d.objects.find((x) => x.id === app.activeLayer);
  return isImageLayer(o) && !o.locked ? o : null;
}

// A seleção define a camada ativa: uma camada de imagem passa a ser o alvo;
// outro objeto, o Fundo ou clicar fora voltam para a foto.
export function syncActiveFromSelection() {
  const d = app.doc;
  const o = d && app.selected ? d.objects.find((x) => x.id === app.selected) : null;
  const next = isImageLayer(o) && !o.locked ? o.id : null;
  if (next !== app.activeLayer) { app.activeLayer = next; emit('target'); }
}
export function setActiveLayer(id) {
  if ((id || null) === (app.activeLayer || null)) return;
  app.activeLayer = id || null;
  emit('target');
}
on('selection', syncActiveFromSelection);

class LayerTarget {
  constructor(doc, o) {
    this.doc = doc;
    this.layer = o;
    this.isLayer = true;
    this.objects = [];
    this.collage = null;
  }
  get meta() { return { ...this.doc.meta, name: `${this.doc.meta.name}#${this.layer.id}` }; }
  get history() { return this.doc.history; }
  get future() { return this.doc.future; }
  get base() {
    const c = rasterOf(this.layer);
    if (!c) throw new Error('layer-loading');
    return c;
  }
  set base(c) { this.commit(c); }
  get width() { return this.base.width; }
  get height() { return this.base.height; }
  // Identifica a versão dos pixels (para caches); muda a cada alteração.
  get baseVersion() { return `${this.layer.id}:${this.layer.rev || 0}`; }
  set baseVersion(_v) { this.layer.rev = newId(); }
  get adjust() { return (this.layer.adjust ||= { ...ADJUST_DEFAULTS }); }
  set adjust(v) { this.layer.adjust = v; }
  get filter() { return this.layer.filter || 'none'; }
  set filter(v) { this.layer.filter = v; }
  get filterStrength() { return this.layer.filterStrength ?? 100; }
  set filterStrength(v) { this.layer.filterStrength = v; }
  get dirty() { return this.doc.dirty; }
  signature() { return this.doc.signature(); }
  checkpoint(label) { this.doc.checkpoint(label); }
  touch() { this.doc.touch(); }
  undo() { return this.doc.undo(); }
  redo() { return this.doc.redo(); }
  refresh() {}

  // Novos pixels para a camada. Se o tamanho muda, a camada mantém o centro e
  // a escala na tela (um recorte fica do tamanho do que sobrou).
  commit(canvas) {
    const o = this.layer;
    const old = rasterOf(o);
    if (old && (canvas.width !== old.width || canvas.height !== old.height)) {
      const sx = o.w / old.width, sy = o.h / old.height, cx = o.x + o.w / 2, cy = o.y + o.h / 2;
      o.w = canvas.width * sx; o.h = canvas.height * sy;
      o.x = cx - o.w / 2; o.y = cy - o.h / 2;
    }
    o.src = canvas.toDataURL('image/png');
    primeRaster(o.src, canvas);
    o.rev = newId();
    this.doc.touch();
  }
  setBase(canvas, label) { this.doc.checkpoint(label); this.commit(canvas); }
  // Pincéis desenham no canvas da camada; no fim do traço o PNG é gerado.
  flush() { this.commit(this.base); }

  // Girar, espelhar, endireitar ou recortar os pixels da camada: a imagem nova
  // fica no lugar da parte correspondente da antiga (matrix: antiga -> nova).
  transform(newCanvas, matrix, _rotDelta, label) {
    this.doc.checkpoint(label);
    const o = this.layer, old = this.base;
    const sx = o.w / old.width, sy = o.h / old.height;
    const [a, b, c, d, e, f] = matrix;
    const det = a * d - b * c || 1;
    const nx = newCanvas.width / 2 - e, ny = newCanvas.height / 2 - f;
    const px = (d * nx - c * ny) / det, py = (-b * nx + a * ny) / det;
    let dx = (px - old.width / 2) * sx * (o.flip ? -1 : 1), dy = (py - old.height / 2) * sy;
    if (o.rot) { const cs = Math.cos(o.rot), sn = Math.sin(o.rot); [dx, dy] = [dx * cs - dy * sn, dx * sn + dy * cs]; }
    const cx = o.x + o.w / 2 + dx, cy = o.y + o.h / 2 + dy;
    o.w = newCanvas.width * sx; o.h = newCanvas.height * sy;
    o.x = cx - o.w / 2; o.y = cy - o.h / 2;
    o.src = newCanvas.toDataURL('image/png');
    primeRaster(o.src, newCanvas);
    o.rev = newId();
    this.doc.touch();
  }

  // A camada com os próprios ajustes e filtro (o que a IA deve ver).
  render({ adjust = true } = {}) {
    const c = this.base;
    if (adjust && !isIdentity(this.adjust, this.filter)) return dataToCanvas(applyAdjustments(canvasData(c), this.adjust, this.filter, this.filterStrength, 1));
    return cloneCanvas(c);
  }
  preview() { return this.render(); }
  // Funde os ajustes da camada nos pixels dela.
  flatten(label) {
    const c = this.render();
    this.doc.checkpoint(label);
    this.layer.adjust = { ...ADJUST_DEFAULTS };
    this.layer.filter = 'none';
    this.commit(c);
  }
}

// O documento em que as edições acontecem: a camada ativa ou a própria foto.
export function target() {
  const d = app.doc;
  const o = activeLayer(d);
  if (!o || !rasterOf(o)) return d;
  return new LayerTarget(d, o);
}
// Espera a imagem da camada ativa carregar (logo depois de colar ou desfazer).
export async function targetReady() {
  const o = activeLayer();
  if (o) await rasterReady(o);
  return target();
}
export const editingLayer = () => !!activeLayer();

// ---------- coordenadas: foto <-> camada ----------
// Matriz dos pixels da camada para a foto (posição, escala, espelho e giro).
export function layerMatrix(o, lw, lh) {
  const sx = o.w / lw, sy = o.h / lh, cx = o.x + o.w / 2, cy = o.y + o.h / 2;
  let m = new DOMMatrix();
  if (o.rot) m = m.translate(cx, cy).rotate((o.rot * 180) / Math.PI).translate(-cx, -cy);
  return o.flip ? m.translate(o.x + o.w, o.y).scale(-sx, sy) : m.translate(o.x, o.y).scale(sx, sy);
}
function info() {
  const o = activeLayer();
  const c = o && rasterOf(o);
  return c ? { o, c, m: layerMatrix(o, c.width, c.height) } : null;
}
// Ponto da foto -> ponto do alvo.
export function toTarget(x, y) {
  const L = info();
  if (!L) return [x, y];
  const p = L.m.inverse().transformPoint(new DOMPoint(x, y));
  return [p.x, p.y];
}
// Ponto do alvo -> ponto da foto.
export function toDoc(x, y) {
  const L = info();
  if (!L) return [x, y];
  const p = L.m.transformPoint(new DOMPoint(x, y));
  return [p.x, p.y];
}
// Pixels do alvo por pixel da foto (para tamanho de pincel e raios).
export function targetScale() {
  const L = info();
  return L ? L.c.width / L.o.w : 1;
}
const bounds = (pts) => {
  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  const x = Math.min(...xs), y = Math.min(...ys);
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
};
// Caixa da foto -> caixa do alvo (e o contrário), pelos quatro cantos.
export function boxToTarget(b) {
  if (!info()) return b;
  return bounds([[b.x, b.y], [b.x + b.w, b.y], [b.x, b.y + b.h], [b.x + b.w, b.y + b.h]].map(([x, y]) => toTarget(x, y)));
}
export function boxToDoc(b) {
  if (!info()) return b;
  return bounds([[b.x, b.y], [b.x + b.w, b.y], [b.x, b.y + b.h], [b.x + b.w, b.y + b.h]].map(([x, y]) => toDoc(x, y)));
}

function alphaCanvas(mask, w, h) {
  const c = makeCanvas(w, h);
  const id = new ImageData(w, h);
  for (let p = 0; p < mask.length; p++) id.data[p * 4 + 3] = mask[p];
  ctx2d(c).putImageData(id, 0, 0);
  return c;
}
function readAlpha(c) {
  const d = canvasData(c).data;
  const out = new Uint8Array(c.width * c.height);
  for (let p = 0; p < out.length; p++) out[p] = d[p * 4 + 3];
  return out;
}
// Máscara da foto (tamanho da foto) -> máscara do alvo.
export function maskToTarget(mask) {
  const L = info();
  if (!L || !mask) return mask;
  const d = app.doc;
  const c = makeCanvas(L.c.width, L.c.height);
  const x = ctx2d(c);
  x.setTransform(L.m.inverse());
  x.drawImage(alphaCanvas(mask, d.width, d.height), 0, 0);
  return readAlpha(c);
}
// Máscara do alvo -> máscara da foto (para mostrar a seleção na tela).
export function maskToDoc(mask) {
  const L = info();
  if (!L || !mask) return mask;
  const d = app.doc;
  const c = makeCanvas(d.width, d.height);
  const x = ctx2d(c);
  x.setTransform(L.m);
  x.drawImage(alphaCanvas(mask, L.c.width, L.c.height), 0, 0);
  return readAlpha(c);
}
