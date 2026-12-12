// Imagens animadas (GIF, WebP animado e APNG): detecção pelos bytes e leitura
// de todos os quadros, para ver tocando, editar e salvar sem perder a animação.
import { decodeGIF } from './gif.js';

const ascii = (u8, o, n) => String.fromCharCode(...u8.subarray(o, o + n));

// Conta quadros sem decodificar (só a estrutura do arquivo).
export function animatedKind(u8) {
  if (!u8 || u8.length < 16) return null;
  const head = ascii(u8, 0, 6);
  if (head === 'GIF89a' || head === 'GIF87a') return gifFrameCount(u8) > 1 ? 'gif' : null;
  if (ascii(u8, 0, 4) === 'RIFF' && ascii(u8, 8, 4) === 'WEBP' && ascii(u8, 12, 4) === 'VP8X') return u8[20] & 0x02 ? 'webp' : null;
  if (u8[0] === 0x89 && ascii(u8, 1, 3) === 'PNG') {
    // APNG: um bloco acTL antes do primeiro IDAT.
    let o = 8;
    while (o + 8 <= u8.length) {
      const n = (u8[o] << 24 | u8[o + 1] << 16 | u8[o + 2] << 8 | u8[o + 3]) >>> 0;
      const id = ascii(u8, o + 4, 4);
      if (id === 'acTL') return 'apng';
      if (id === 'IDAT') return null;
      o += 12 + n;
    }
  }
  return null;
}

function gifFrameCount(u8) {
  let o = 13;
  if (u8[10] & 0x80) o += 3 * (2 << (u8[10] & 7));
  let n = 0;
  while (o < u8.length) {
    const b = u8[o++];
    if (b === 0x3b) break;
    if (b === 0x21) { o++; while (o < u8.length && u8[o]) o += u8[o] + 1; o++; }
    else if (b === 0x2c) {
      if (++n > 1) return n;
      const f = u8[o + 8]; o += 9;
      if (f & 0x80) o += 3 * (2 << (f & 7));
      o++;
      while (o < u8.length && u8[o]) o += u8[o] + 1;
      o++;
    } else break;
  }
  return n;
}

// Limite de memória dos quadros (RGBA): acima disso, pula quadros somando os tempos.
const MAX_BYTES = 640 * 1024 * 1024;

export function thinFrames(list, w, h, maxBytes = MAX_BYTES) {
  const per = w * h * 4;
  const keep = Math.max(1, Math.floor(maxBytes / per));
  if (list.length <= keep) return list;
  const step = Math.ceil(list.length / keep);
  const out = [];
  for (let i = 0; i < list.length; i += step) {
    let delay = 0;
    for (let k = i; k < Math.min(list.length, i + step); k++) delay += list[k].delay;
    out.push({ ...list[i], delay });
  }
  return out;
}

const toCanvas = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };

// Quadros como canvases: { frames: [canvas], delays: [ms] }.
export async function decodeAnimated(bytes, kind) {
  const type = kind === 'gif' ? 'image/gif' : kind === 'webp' ? 'image/webp' : 'image/png';
  // O decodificador do navegador (rápido, cobre WebP e APNG).
  if (typeof ImageDecoder !== 'undefined' && (await ImageDecoder.isTypeSupported(type).catch(() => false))) {
    try {
      const dec = new ImageDecoder({ data: bytes, type, preferAnimation: true });
      await dec.tracks.ready;
      const track = dec.tracks.selectedTrack;
      await dec.completed;
      const n = track?.frameCount || 1;
      const list = [];
      for (let i = 0; i < n; i++) {
        const { image } = await dec.decode({ frameIndex: i });
        const w = image.displayWidth, h = image.displayHeight;
        if (i === 0 && n * w * h * 4 > MAX_BYTES * 1.5) { image.close(); throw new Error('too-big'); }
        const c = toCanvas(w, h);
        c.getContext('2d').drawImage(image, 0, 0);
        const ms = image.duration ? image.duration / 1000 : 100;
        image.close();
        list.push({ canvas: c, delay: ms <= 10 ? 100 : ms });
      }
      dec.close();
      if (list.length > 1) {
        const thin = thinFrames(list, list[0].canvas.width, list[0].canvas.height);
        return { frames: thin.map((f) => f.canvas), delays: thin.map((f) => f.delay) };
      }
    } catch (err) { if (kind !== 'gif') throw err; }
  }
  if (kind !== 'gif') throw new Error('anim-unsupported');
  const g = decodeGIF(bytes);
  const thin = thinFrames(g.frames, g.width, g.height);
  return {
    frames: thin.map((f) => { const c = toCanvas(g.width, g.height); c.getContext('2d').putImageData(new ImageData(f.data, g.width, g.height), 0, 0); return c; }),
    delays: thin.map((f) => f.delay),
  };
}

// Índice do quadro no tempo t (s), dados os tempos em ms.
export function frameAt(delays, t) {
  const total = delays.reduce((a, b) => a + b, 0);
  if (!total) return 0;
  let ms = ((t * 1000) % total + total) % total;
  for (let i = 0; i < delays.length; i++) { if (ms < delays[i]) return i; ms -= delays[i]; }
  return delays.length - 1;
}
export const totalSeconds = (delays) => delays.reduce((a, b) => a + b, 0) / 1000;
