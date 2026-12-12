// Arquivos crus de câmera (DNG, CR2, CR3, NEF, ARW, RAF, ORF, RW2…): revela com
// o LibRaw em WebAssembly (num Worker, sem travar a tela). Se o formato não for
// suportado, usa a maior prévia JPEG embutida no arquivo e avisa.
import { makeCanvas, ctx2d } from './doc.js';
import { embeddedJpegs, readExif, isRaw } from './exif.js';

export { isRaw };

let LibRawMod = null;
async function libraw() {
  if (!LibRawMod) LibRawMod = (await import('../vendor/libraw/index.js')).default;
  return new LibRawMod();
}

async function jpegToCanvas(bytes) {
  const bmp = await createImageBitmap(new Blob([bytes], { type: 'image/jpeg' }), { imageOrientation: 'from-image' });
  const c = makeCanvas(bmp.width, bmp.height);
  ctx2d(c).drawImage(bmp, 0, 0);
  bmp.close?.();
  return c;
}

// Miniatura rápida: a primeira prévia embutida que abrir (da menor que ainda
// tenha boa resolução para a maior); sem nenhuma, revela em meia resolução.
export async function rawThumbCanvas(bytes) {
  const j = embeddedJpegs(bytes).slice().sort((a, b) => a.length - b.length);
  const order = [...j.filter((x) => x.length >= 60000), ...j.filter((x) => x.length < 60000).reverse()];
  for (const x of order) { try { const c = await jpegToCanvas(x); if (c.width >= 160) return c; } catch { /* próxima */ } }
  return decodeRaw(bytes, { half: true });
}

// Revela o arquivo. Devolve um canvas com .rawInfo = { preview, exif, size }.
export async function decodeRaw(bytes, { half = false } = {}) {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const exif = readExif(u8);
  let raw = null;
  try {
    raw = await libraw();
    await raw.open(new Uint8Array(u8), { useCameraWb: true, outputBps: 8, outputColor: 1, userQual: 3, halfSize: half, highlight: 0 });
    const im = await raw.imageData();
    if (im && im.width && im.height && im.data) {
      const { width: w, height: h, colors } = im;
      const src = im.data;
      const c = makeCanvas(w, h);
      const x = ctx2d(c);
      const id = x.createImageData(w, h);
      const d = id.data;
      const ch = colors || 3;
      const shift = im.bits > 8 ? 8 : 0;
      for (let p = 0, s = 0, q = 0; p < w * h; p++, s += ch, q += 4) {
        if (ch >= 3) { d[q] = src[s] >> shift; d[q + 1] = src[s + 1] >> shift; d[q + 2] = src[s + 2] >> shift; } else { d[q] = d[q + 1] = d[q + 2] = src[s] >> shift; }
        d[q + 3] = 255;
      }
      x.putImageData(id, 0, 0);
      c.rawInfo = { preview: false, exif };
      return c;
    }
  } catch { /* formato não suportado pelo LibRaw: tenta a prévia */ }
  finally { try { raw?.dispose?.(); } catch { /* já fechado */ } }
  const jpegs = embeddedJpegs(u8);
  for (const j of jpegs) {
    try { const c = await jpegToCanvas(j); c.rawInfo = { preview: true, exif }; return c; } catch { /* próxima */ }
  }
  throw new Error('RAW: unsupported or damaged file');
}
