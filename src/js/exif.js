// Leitor de EXIF/TIFF em JS puro: câmera, lente, distância focal, abertura,
// orientação, e as imagens embutidas (prévias JPEG) de arquivos crus baseados
// em TIFF (DNG, CR2, NEF, ARW, ORF, RW2, PEF, SRW…). Nunca lança: devolve o que
// conseguiu ler.

const TAGS = {
  0x010f: 'Make', 0x0110: 'Model', 0x0112: 'Orientation', 0x0131: 'Software', 0x0132: 'DateTime',
  0x829a: 'ExposureTime', 0x829d: 'FNumber', 0x8827: 'ISO', 0x9003: 'DateTimeOriginal',
  0x920a: 'FocalLength', 0xa405: 'FocalLength35', 0xa433: 'LensMake', 0xa434: 'LensModel',
  0xc614: 'UniqueCameraModel', 0xfdea: 'LensModel', // 0xfdea: lente em alguns DNG
  0x0100: 'ImageWidth', 0x0101: 'ImageLength', 0x0103: 'Compression', 0x0106: 'Photometric', 0x00fe: 'NewSubfileType',
  0x0111: 'StripOffsets', 0x0117: 'StripByteCounts', 0x0201: 'JpegOffset', 0x0202: 'JpegLength',
  0x0102: 'BitsPerSample', 0x0115: 'SamplesPerPixel', 0x0144: 'TileOffsets', 0x0145: 'TileByteCounts',
};
const SIZES = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 6: 1, 7: 1, 8: 2, 9: 4, 10: 8, 11: 4, 12: 8, 13: 4 };

function readIFD(v, tiff, off, le, out, images, depth = 0) {
  if (depth > 6 || off <= 0 || off + 2 > v.byteLength) return 0;
  const n = v.getUint16(off, le);
  if (n > 1000) return 0;
  const ifd = {};
  for (let i = 0; i < n; i++) {
    const e = off + 2 + i * 12;
    if (e + 12 > v.byteLength) break;
    const tag = v.getUint16(e, le), type = v.getUint16(e + 2, le), count = v.getUint32(e + 4, le);
    const sz = (SIZES[type] || 1) * count;
    const at = sz <= 4 ? e + 8 : tiff + v.getUint32(e + 8, le);
    if (at < 0 || at + Math.min(sz, 64) > v.byteLength) continue;
    const val = () => {
      if (type === 2) { let s = ''; for (let k = 0; k < count && at + k < v.byteLength; k++) { const c = v.getUint8(at + k); if (!c) break; s += String.fromCharCode(c); } return s.trim(); }
      const one = (k) => {
        const p = at + k * SIZES[type];
        switch (type) {
          case 1: case 7: return v.getUint8(p);
          case 3: return v.getUint16(p, le);
          case 4: case 13: return v.getUint32(p, le);
          case 5: { const d = v.getUint32(p + 4, le); return d ? v.getUint32(p, le) / d : 0; }
          case 8: return v.getInt16(p, le);
          case 9: return v.getInt32(p, le);
          case 10: { const d = v.getInt32(p + 4, le); return d ? v.getInt32(p, le) / d : 0; }
          default: return 0;
        }
      };
      if (count === 1) return one(0);
      const arr = []; for (let k = 0; k < Math.min(count, 4096); k++) arr.push(one(k)); return arr;
    };
    if (tag === 0x8769 || tag === 0xa005) { readIFD(v, tiff, tiff + v.getUint32(e + 8, le), le, out, images, depth + 1); continue; } // EXIF / Interop
    if (tag === 0x8825) { readGpsIFD(v, tiff, tiff + v.getUint32(e + 8, le), le, out); continue; } // GPS IFD
    if (tag === 0x014a) { // SubIFDs (prévias e o cru em DNG/NEF)
      const subs = [].concat(val());
      for (const s of subs) readIFD(v, tiff, tiff + s, le, out, images, depth + 1);
      continue;
    }
    const name = TAGS[tag];
    if (!name) continue;
    const value = val();
    ifd[name] = value;
    if (!/^(ImageWidth|ImageLength|Compression|Photometric|NewSubfileType|StripOffsets|StripByteCounts|JpegOffset|JpegLength|BitsPerSample|SamplesPerPixel|TileOffsets|TileByteCounts)$/.test(name) && out[name] === undefined) out[name] = value;
  }
  images.push({ ...ifd, tiff });
  const next = off + 2 + n * 12;
  return next + 4 <= v.byteLength ? v.getUint32(next, le) : 0;
}

function readGpsIFD(v, tiff, off, le, out) {
  if (off <= 0 || off + 2 > v.byteLength) return;
  const n = v.getUint16(off, le);
  if (n > 200) return;
  let latRef = 'N', lonRef = 'E', lat = null, lon = null;
  const rat3 = (at) => {
    if (at < 0 || at + 24 > v.byteLength) return null;
    const r = (k) => { const d = v.getUint32(at + k * 8 + 4, le); return d ? v.getUint32(at + k * 8, le) / d : 0; };
    return r(0) + r(1) / 60 + r(2) / 3600;
  };
  for (let i = 0; i < n; i++) {
    const e = off + 2 + i * 12;
    if (e + 12 > v.byteLength) break;
    const tag = v.getUint16(e, le), type = v.getUint16(e + 2, le), count = v.getUint32(e + 4, le);
    if (tag === 1 && type === 2) latRef = String.fromCharCode(v.getUint8(e + 8)).toUpperCase();
    else if (tag === 3 && type === 2) lonRef = String.fromCharCode(v.getUint8(e + 8)).toUpperCase();
    else if (tag === 2 && type === 5 && count >= 3) lat = rat3(tiff + v.getUint32(e + 8, le));
    else if (tag === 4 && type === 5 && count >= 3) lon = rat3(tiff + v.getUint32(e + 8, le));
  }
  if (lat !== null && lon !== null && Number.isFinite(lat) && Number.isFinite(lon)) {
    if (latRef === 'S') lat = -Math.abs(lat);
    if (lonRef === 'W') lon = -Math.abs(lon);
    if (Math.abs(lat) <= 90 && Math.abs(lon) <= 180 && (lat !== 0 || lon !== 0)) {
      out.GPSLatitude = Math.round(lat * 1e5) / 1e5;
      out.GPSLongitude = Math.round(lon * 1e5) / 1e5;
    }
  }
}

function parseTIFF(v, tiff) {
  const bo = v.getUint16(tiff);
  const le = bo === 0x4949;
  if (!le && bo !== 0x4d4d) return null;
  const magic = v.getUint16(tiff + 2, le);
  if (magic !== 42 && magic !== 0x4f52 && magic !== 0x5352 && magic !== 0x55) return null; // TIFF, ORF, RW2
  const out = {}, images = [];
  let off = tiff + v.getUint32(tiff + 4, le), guard = 0;
  while (off > 0 && off < v.byteLength && guard++ < 8) { const nx = readIFD(v, tiff, off, le, out, images); off = nx ? tiff + nx : 0; }
  return { tags: out, images, le };
}

// EXIF de JPEG (APP1), TIFF/cru, ou nada.
export function readExif(bytes) {
  try {
    const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
    if (b[0] === 0xff && b[1] === 0xd8) {
      let p = 2;
      while (p + 4 < b.length) {
        if (b[p] !== 0xff) break;
        const m = b[p + 1], len = v.getUint16(p + 2);
        if (m === 0xe1 && b[p + 4] === 0x45 && b[p + 5] === 0x78 && b[p + 6] === 0x69 && b[p + 7] === 0x66) return clean(parseTIFF(v, p + 10)?.tags);
        if (m === 0xda) break;
        p += 2 + len;
      }
      return {};
    }
    const t = parseTIFF(v, 0);
    if (t) return clean(t.tags);
    // CR3 (ISO-BMFF): o EXIF fica em caixas CMT1 (câmera) e CMT2 (foto), cada uma um TIFF.
    if (String.fromCharCode(...b.subarray(4, 8)) === 'ftyp') {
      const tags = {};
      for (const box of ['CMT1', 'CMT2']) {
        const c = [...box].map((ch) => ch.charCodeAt(0));
        const lim = Math.min(b.length - 8, 1 << 20);
        for (let i = 4; i < lim; i++) {
          if (b[i] === c[0] && b[i + 1] === c[1] && b[i + 2] === c[2] && b[i + 3] === c[3]) {
            const r = parseTIFF(v, i + 4);
            if (r) for (const [k, val] of Object.entries(r.tags)) if (tags[k] === undefined) tags[k] = val;
            break;
          }
        }
      }
      return clean(tags);
    }
    // RAF (Fujifilm): cabeçalho próprio com um JPEG dentro, que tem o EXIF.
    if (String.fromCharCode(...b.subarray(0, 8)) === 'FUJIFILM') {
      const jo = v.getUint32(84), jl = v.getUint32(88);
      if (jo + jl <= b.length) return readExif(b.subarray(jo, jo + jl));
    }
    return {};
  } catch { return {}; }
}

function clean(t) {
  if (!t) return {};
  const o = { ...t };
  for (const k of ['Make', 'Model', 'LensModel', 'LensMake']) if (typeof o[k] === 'string') o[k] = o[k].replace(/\0/g, '').trim();
  if (Array.isArray(o.FocalLength)) o.FocalLength = o.FocalLength[0];
  if (Array.isArray(o.FNumber)) o.FNumber = o.FNumber[0];
  if (Array.isArray(o.ISO)) o.ISO = o.ISO[0];
  return o;
}

// Todas as imagens JPEG embutidas num arquivo cru, da maior para a menor.
export function embeddedJpegs(bytes) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const found = [];
  const add = (off, len) => { if (off > 0 && len > 1024 && off + len <= b.length && b[off] === 0xff && b[off + 1] === 0xd8) found.push({ off, len }); };
  try {
    const t = parseTIFF(v, 0);
    if (t) {
      for (const im of t.images) {
        if (im.JpegOffset && im.JpegLength) add(im.tiff + im.JpegOffset, im.JpegLength);
        // Prévia JPEG guardada como faixa (Compression 6 ou 7 com 8 bits, típica de DNG/NEF).
        if ((im.Compression === 6 || im.Compression === 7) && im.StripOffsets && im.StripByteCounts && [].concat(im.BitsPerSample || 8)[0] === 8 && im.Photometric !== 32803) {
          const so = [].concat(im.StripOffsets), sc = [].concat(im.StripByteCounts);
          if (so.length === 1) add(im.tiff + so[0], sc[0]);
        }
      }
    } else if (String.fromCharCode(...b.subarray(0, 8)) === 'FUJIFILM') {
      add(v.getUint32(84), v.getUint32(88));
    } else if (String.fromCharCode(...b.subarray(4, 8)) === 'ftyp') {
      // CR3 (ISO-BMFF): procura JPEGs completos dentro das caixas de prévia.
      scanJpegs(b, found);
    }
  } catch { /* lê o que der */ }
  if (!found.length) scanJpegs(b, found);
  found.sort((x, y) => y.len - x.len);
  return found.map((f) => b.subarray(f.off, f.off + f.len));
}

// Último recurso: procura marcadores de início e fim de JPEG.
function scanJpegs(b, found) {
  for (let i = 0; i < b.length - 4 && found.length < 6; i++) {
    if (b[i] === 0xff && b[i + 1] === 0xd8 && b[i + 2] === 0xff && (b[i + 3] & 0xf0) === 0xe0 || (b[i] === 0xff && b[i + 1] === 0xd8 && b[i + 2] === 0xff && b[i + 3] === 0xdb)) {
      for (let j = i + 4; j < b.length - 1; j++) {
        if (b[j] === 0xff && b[j + 1] === 0xd9) {
          if (j - i > 20000) { found.push({ off: i, len: j + 2 - i }); i = j; }
          break;
        }
      }
    }
  }
}

export const RAW_EXT = ['dng', 'cr2', 'cr3', 'crw', 'nef', 'nrw', 'arw', 'srf', 'sr2', 'raf', 'orf', 'rw2', 'pef', 'srw', 'x3f', '3fr', 'iiq', 'erf', 'kdc', 'mef', 'mos', 'mrw', 'rwl', 'raw'];
export const isRaw = (name) => RAW_EXT.includes(String(name || '').split('.').pop().toLowerCase());
