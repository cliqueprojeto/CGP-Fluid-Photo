// Codificadores de exportação. PNG, JPEG e WebP pelo próprio navegador; BMP,
// TIFF, ICO e SVG montados aqui; PDF pelo processo principal.
import { makeCanvas, ctx2d } from './doc.js';

export const FORMATS = [
  { id: 'png', ext: 'png', mime: 'image/png', alpha: true },
  { id: 'jpg', ext: 'jpg', mime: 'image/jpeg', quality: true },
  { id: 'webp', ext: 'webp', mime: 'image/webp', alpha: true, quality: true },
  { id: 'gif', ext: 'gif', mime: 'image/gif', alpha: true },
  { id: 'avif', ext: 'avif', mime: 'image/avif', alpha: true, quality: true, maybe: true },
  { id: 'bmp', ext: 'bmp', mime: 'image/bmp' },
  { id: 'tiff', ext: 'tiff', mime: 'image/tiff', alpha: true },
  { id: 'ico', ext: 'ico', mime: 'image/x-icon', alpha: true },
  { id: 'svg', ext: 'svg', mime: 'image/svg+xml', alpha: true },
  { id: 'pdf', ext: 'pdf', mime: 'application/pdf' },
];

export function canvasBlob(c, mime, quality) {
  return new Promise((resolve, reject) => c.toBlob((b) => (b ? resolve(b) : reject(new Error('encode'))), mime, quality));
}

export async function canvasBytes(c, mime = 'image/png', quality) {
  const b = await canvasBlob(c, mime, quality);
  return new Uint8Array(await b.arrayBuffer());
}

export function flattenOn(c, color = '#ffffff') {
  const o = makeCanvas(c.width, c.height);
  const x = ctx2d(o);
  x.fillStyle = color;
  x.fillRect(0, 0, o.width, o.height);
  x.drawImage(c, 0, 0);
  return o;
}

function encodeBMP(c) {
  const { width: w, height: h } = c;
  const d = ctx2d(c).getImageData(0, 0, w, h).data;
  const row = Math.ceil((w * 3) / 4) * 4;
  const size = 54 + row * h;
  const buf = new ArrayBuffer(size);
  const v = new DataView(buf);
  const b = new Uint8Array(buf);
  b[0] = 0x42; b[1] = 0x4d;
  v.setUint32(2, size, true); v.setUint32(10, 54, true); v.setUint32(14, 40, true);
  v.setInt32(18, w, true); v.setInt32(22, h, true); v.setUint16(26, 1, true); v.setUint16(28, 24, true);
  v.setUint32(34, row * h, true); v.setInt32(38, 2835, true); v.setInt32(42, 2835, true);
  for (let y = 0; y < h; y++) {
    const off = 54 + (h - 1 - y) * row;
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      b[off + x * 3] = d[i + 2]; b[off + x * 3 + 1] = d[i + 1]; b[off + x * 3 + 2] = d[i];
    }
  }
  return b;
}

// TIFF RGBA sem compressão, uma faixa.
function encodeTIFF(c) {
  const { width: w, height: h } = c;
  const d = ctx2d(c).getImageData(0, 0, w, h).data;
  const entries = 12;
  const ifdOff = 8;
  const ifdSize = 2 + entries * 12 + 4;
  const bpsOff = ifdOff + ifdSize;
  const resOff = bpsOff + 8;
  const dataOff = resOff + 16;
  const size = dataOff + w * h * 4;
  const buf = new ArrayBuffer(size);
  const v = new DataView(buf);
  const b = new Uint8Array(buf);
  b[0] = 0x49; b[1] = 0x49; v.setUint16(2, 42, true); v.setUint32(4, ifdOff, true);
  v.setUint16(ifdOff, entries, true);
  let p = ifdOff + 2;
  const tag = (id, type, count, value) => {
    v.setUint16(p, id, true); v.setUint16(p + 2, type, true); v.setUint32(p + 4, count, true);
    if (type === 3 && count === 1) v.setUint16(p + 8, value, true); else v.setUint32(p + 8, value, true);
    p += 12;
  };
  tag(256, 4, 1, w); tag(257, 4, 1, h); tag(258, 3, 4, bpsOff); tag(259, 3, 1, 1); tag(262, 3, 1, 2);
  tag(273, 4, 1, dataOff); tag(277, 3, 1, 4); tag(278, 4, 1, h); tag(279, 4, 1, w * h * 4);
  tag(282, 5, 1, resOff); tag(283, 5, 1, resOff + 8); tag(338, 3, 1, 2);
  v.setUint32(p, 0, true);
  for (let i = 0; i < 4; i++) v.setUint16(bpsOff + i * 2, 8, true);
  v.setUint32(resOff, 300, true); v.setUint32(resOff + 4, 1, true); v.setUint32(resOff + 8, 300, true); v.setUint32(resOff + 12, 1, true);
  b.set(d, dataOff);
  return b;
}

async function encodeICO(c) {
  const sizes = [16, 24, 32, 48, 64, 128, 256];
  const pngs = [];
  for (const s of sizes) {
    const t = makeCanvas(s, s);
    const x = ctx2d(t);
    x.imageSmoothingQuality = 'high';
    const k = Math.min(s / c.width, s / c.height);
    const w = c.width * k, hh = c.height * k;
    x.drawImage(c, (s - w) / 2, (s - hh) / 2, w, hh);
    pngs.push(await canvasBytes(t));
  }
  const head = 6 + 16 * sizes.length;
  const total = head + pngs.reduce((a, p) => a + p.length, 0);
  const b = new Uint8Array(total);
  const v = new DataView(b.buffer);
  v.setUint16(2, 1, true); v.setUint16(4, sizes.length, true);
  let off = head;
  sizes.forEach((s, i) => {
    const e = 6 + i * 16;
    b[e] = s >= 256 ? 0 : s; b[e + 1] = s >= 256 ? 0 : s;
    v.setUint16(e + 4, 1, true); v.setUint16(e + 6, 32, true);
    v.setUint32(e + 8, pngs[i].length, true); v.setUint32(e + 12, off, true);
    b.set(pngs[i], off); off += pngs[i].length;
  });
  return b;
}

async function encodeSVG(c) {
  const png = await canvasBytes(c);
  let bin = '';
  for (let i = 0; i < png.length; i += 0x8000) bin += String.fromCharCode(...png.subarray(i, i + 0x8000));
  const svg = `<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${c.width}" height="${c.height}" viewBox="0 0 ${c.width} ${c.height}"><image width="${c.width}" height="${c.height}" xlink:href="data:image/png;base64,${btoa(bin)}"/></svg>`;
  return new TextEncoder().encode(svg);
}

export async function encode(c, fmt, { quality = 0.92, background = '#ffffff' } = {}) {
  const f = FORMATS.find((x) => x.id === fmt) || FORMATS[0];
  if (!f.alpha) c = flattenOn(c, background);
  switch (f.id) {
    case 'gif': { const { encodeGIF } = await import('./gif.js'); return encodeGIF([ctx2d(c).getImageData(0, 0, c.width, c.height)], { width: c.width, height: c.height, delays: [100] }); }
    case 'bmp': return encodeBMP(c);
    case 'tiff': return encodeTIFF(c);
    case 'ico': return encodeICO(c);
    case 'svg': return encodeSVG(c);
    case 'pdf': throw new Error('pdf-via-print');
    default: {
      const bytes = await canvasBytes(c, f.mime, f.quality ? quality : undefined);
      // Se o navegador não codifica o formato (AVIF), ele devolve PNG.
      if (f.id === 'avif' && !(bytes[4] === 0x66 && bytes[5] === 0x74)) throw new Error('avif-unsupported');
      return bytes;
    }
  }
}

export function dataURLFromCanvas(c, mime = 'image/png', q) { return c.toDataURL(mime, q); }
