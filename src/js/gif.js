// GIF animado, sem bibliotecas: paleta de 256 cores (corte mediano sobre
// amostras de vários quadros), pontilhado ordenado (igual em todos os quadros,
// então o fundo parado não "ferve"), transparência de 1 bit e quadros que só
// regravam o que mudou (o resto fica transparente sobre o quadro anterior).
//
// encodeGIF(frames, { width, height, delays, loop }) → Uint8Array
//   frames: ImageData (ou { data, width, height }) de cada quadro
//   delays: duração de cada quadro em ms (o GIF guarda em centésimos)

const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5].map((v) => (v / 16 - 0.5));

// ---------- paleta ----------
export function medianCut(samples, maxColors = 255) {
  // samples: Uint8Array RGB RGB ...
  const n = samples.length / 3;
  if (!n) return [[0, 0, 0]];
  const idx = new Uint32Array(n);
  for (let i = 0; i < n; i++) idx[i] = i;
  const boxes = [{ lo: 0, hi: n }];
  const range = (b) => {
    let r0 = 255, r1 = 0, g0 = 255, g1 = 0, b0 = 255, b1 = 0;
    for (let i = b.lo; i < b.hi; i++) {
      const p = idx[i] * 3, r = samples[p], g = samples[p + 1], bb = samples[p + 2];
      if (r < r0) r0 = r; if (r > r1) r1 = r; if (g < g0) g0 = g; if (g > g1) g1 = g; if (bb < b0) b0 = bb; if (bb > b1) b1 = bb;
    }
    // Verde pesa mais (o olho vê mais diferença nele).
    const dr = (r1 - r0) * 1.0, dg = (g1 - g0) * 1.2, db = (b1 - b0) * 0.8;
    b.ch = dr >= dg && dr >= db ? 0 : dg >= db ? 1 : 2;
    b.score = Math.max(dr, dg, db) * Math.sqrt(b.hi - b.lo);
    return b;
  };
  range(boxes[0]);
  while (boxes.length < maxColors) {
    let bi = -1, best = 0;
    for (let i = 0; i < boxes.length; i++) if (boxes[i].hi - boxes[i].lo > 1 && boxes[i].score > best) { best = boxes[i].score; bi = i; }
    if (bi < 0) break;
    const b = boxes[bi];
    const ch = b.ch;
    const sub = Array.from(idx.subarray(b.lo, b.hi)).sort((x, y) => samples[x * 3 + ch] - samples[y * 3 + ch]);
    idx.set(sub, b.lo);
    const mid = b.lo + (sub.length >> 1);
    boxes.splice(bi, 1, range({ lo: b.lo, hi: mid }), range({ lo: mid, hi: b.hi }));
  }
  return boxes.map((b) => {
    let r = 0, g = 0, bb = 0;
    for (let i = b.lo; i < b.hi; i++) { const p = idx[i] * 3; r += samples[p]; g += samples[p + 1]; bb += samples[p + 2]; }
    const k = b.hi - b.lo || 1;
    return [Math.round(r / k), Math.round(g / k), Math.round(bb / k)];
  });
}

// Mapa de cor (5 bits por canal) → índice da paleta mais próxima, preenchido sob demanda.
function nearestMap(pal) {
  const cache = new Int16Array(32768).fill(-1);
  return (r, g, b) => {
    const key = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);
    let v = cache[key];
    if (v >= 0) return v;
    const R = (r & 0xf8) | 4, G = (g & 0xf8) | 4, B = (b & 0xf8) | 4;
    let best = 0, bd = Infinity;
    for (let i = 0; i < pal.length; i++) {
      const c = pal[i];
      const d = (c[0] - R) ** 2 * 3 + (c[1] - G) ** 2 * 4 + (c[2] - B) ** 2 * 2;
      if (d < bd) { bd = d; best = i; }
    }
    cache[key] = best;
    return best;
  };
}

// ---------- LZW ----------
function lzw(indices, minCode) {
  const out = [];
  let cur = 0, bits = 0;
  const clear = 1 << minCode, eoi = clear + 1;
  let size = minCode + 1, next = eoi + 1;
  let dict = new Map();
  const emit = (code) => {
    cur |= code << bits; bits += size;
    while (bits >= 8) { out.push(cur & 255); cur >>>= 8; bits -= 8; }
  };
  emit(clear);
  let w = indices[0];
  for (let i = 1; i < indices.length; i++) {
    const k = indices[i];
    const key = (w << 8) | k;
    const hit = dict.get(key);
    if (hit !== undefined) { w = hit; continue; }
    emit(w);
    if (next < 4096) {
      dict.set(key, next++);
      if (next > (1 << size) && size < 12) size++;
    } else {
      emit(clear);
      dict = new Map(); size = minCode + 1; next = eoi + 1;
    }
    w = k;
  }
  emit(w);
  emit(eoi);
  if (bits > 0) out.push(cur & 255);
  return out;
}

// ---------- arquivo ----------
export function encodeGIF(frames, { width, height, delays = [], loop = 0, dither = true } = {}) {
  const W = width, H = height, N = W * H;
  // Amostras para a paleta: até ~90 mil pixels de até 6 quadros espalhados.
  let alphaUsed = false;
  const pick = frames.length <= 6 ? frames : Array.from({ length: 6 }, (_, i) => frames[Math.round((i * (frames.length - 1)) / 5)]);
  const step = Math.max(1, Math.floor((N * pick.length) / 90000));
  const samp = [];
  for (const f of pick) for (let p = 0; p < N; p += step) {
    const d = f.data;
    if (d[p * 4 + 3] < 128) { alphaUsed = true; continue; }
    samp.push(d[p * 4], d[p * 4 + 1], d[p * 4 + 2]);
  }
  for (const f of frames) { if (alphaUsed) break; for (let p = 3; p < f.data.length; p += 4 * 17) if (f.data[p] < 128) { alphaUsed = true; break; } }
  // Um índice fica reservado para o transparente (alfa e "não mudou").
  const pal = medianCut(Uint8Array.from(samp), 255);
  while (pal.length < 256) pal.push([0, 0, 0]);
  const TR = 255;
  const near = nearestMap(pal.slice(0, 255));
  const bytes = [];
  const str = (s) => { for (let i = 0; i < s.length; i++) bytes.push(s.charCodeAt(i)); };
  const u16 = (v) => bytes.push(v & 255, (v >> 8) & 255);
  str('GIF89a');
  u16(W); u16(H);
  bytes.push(0xf7, 0, 0); // paleta global de 256 cores
  for (const c of pal) bytes.push(c[0], c[1], c[2]);
  // Repetição infinita (NETSCAPE2.0).
  bytes.push(0x21, 0xff, 0x0b); str('NETSCAPE2.0'); bytes.push(3, 1); u16(loop); bytes.push(0);

  let prev = null;
  for (let fi = 0; fi < frames.length; fi++) {
    const d = frames[fi].data;
    const ind = new Uint8Array(N);
    for (let y = 0, p = 0; y < H; y++) {
      for (let x = 0; x < W; x++, p++) {
        if (d[p * 4 + 3] < 128) { ind[p] = TR; continue; }
        const t = dither ? BAYER[((y & 3) << 2) | (x & 3)] * 14 : 0;
        const r = Math.max(0, Math.min(255, d[p * 4] + t)), g = Math.max(0, Math.min(255, d[p * 4 + 1] + t)), b = Math.max(0, Math.min(255, d[p * 4 + 2] + t));
        ind[p] = near(r, g, b);
      }
    }
    // Só a área que mudou desde o quadro anterior (o resto fica transparente).
    let x0 = 0, y0 = 0, x1 = W - 1, y1 = H - 1, sub = ind, disposal = alphaUsed ? 2 : 1;
    if (prev && !alphaUsed) {
      x0 = W; y0 = H; x1 = -1; y1 = -1;
      for (let y = 0, p = 0; y < H; y++) for (let x = 0; x < W; x++, p++) if (ind[p] !== prev[p]) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
      if (x1 < 0) { x0 = 0; y0 = 0; x1 = 0; y1 = 0; }
      const sw = x1 - x0 + 1, sh = y1 - y0 + 1;
      sub = new Uint8Array(sw * sh);
      for (let y = 0; y < sh; y++) for (let x = 0; x < sw; x++) { const p = (y0 + y) * W + x0 + x; sub[y * sw + x] = ind[p] === prev[p] ? TR : ind[p]; }
    }
    const delay = Math.max(2, Math.round((delays[fi] ?? 100) / 10));
    // Controle do quadro: transparente ligado, descarte conforme o caso.
    bytes.push(0x21, 0xf9, 4, (disposal << 2) | 1); u16(delay); bytes.push(TR, 0);
    bytes.push(0x2c); u16(x0); u16(y0); u16(x1 - x0 + 1); u16(y1 - y0 + 1); bytes.push(0);
    const minCode = 8;
    bytes.push(minCode);
    const data = lzw(sub, minCode);
    for (let i = 0; i < data.length; i += 255) {
      const n = Math.min(255, data.length - i);
      bytes.push(n);
      for (let k = 0; k < n; k++) bytes.push(data[i + k]);
    }
    bytes.push(0);
    prev = ind;
  }
  bytes.push(0x3b);
  return Uint8Array.from(bytes);
}

// Leitura mínima (para os testes): tamanho, número de quadros e atrasos.
export function gifInfo(u8) {
  const sig = String.fromCharCode(...u8.subarray(0, 6));
  if (sig !== 'GIF89a' && sig !== 'GIF87a') return null;
  const W = u8[6] | (u8[7] << 8), H = u8[8] | (u8[9] << 8);
  let o = 13;
  if (u8[10] & 0x80) o += 3 * (2 << (u8[10] & 7));
  const delays = [];
  let frames = 0, loop = null;
  while (o < u8.length) {
    const b = u8[o++];
    if (b === 0x3b) break;
    if (b === 0x21) {
      const label = u8[o++];
      if (label === 0xf9) delays.push((u8[o + 2] | (u8[o + 3] << 8)) * 10);
      if (label === 0xff && String.fromCharCode(...u8.subarray(o + 1, o + 12)) === 'NETSCAPE2.0') loop = u8[o + 14] | (u8[o + 15] << 8);
      while (u8[o]) o += u8[o] + 1;
      o++;
    } else if (b === 0x2c) {
      frames++;
      const flags = u8[o + 8];
      o += 9;
      if (flags & 0x80) o += 3 * (2 << (flags & 7));
      o++; // tamanho mínimo do código
      while (u8[o]) o += u8[o] + 1;
      o++;
    } else return null;
  }
  return { width: W, height: H, frames, delays, loop };
}

// Decodificação completa de um quadro LZW (para testes de ida e volta).
export function lzwDecode(data, minCode, count) {
  const clear = 1 << minCode, eoi = clear + 1;
  let size = minCode + 1, dict = [], next = eoi + 1;
  const reset = () => { dict = []; for (let i = 0; i < clear; i++) dict[i] = [i]; size = minCode + 1; next = eoi + 1; };
  reset();
  const out = [];
  let bitPos = 0, prev = null;
  const read = () => { let v = 0; for (let i = 0; i < size; i++, bitPos++) v |= ((data[bitPos >> 3] >> (bitPos & 7)) & 1) << i; return v; };
  while (out.length < count && bitPos < data.length * 8) {
    const code = read();
    if (code === clear) { reset(); prev = null; continue; }
    if (code === eoi) break;
    let entry;
    if (code < next && dict[code]) entry = dict[code];
    else if (prev) entry = [...prev, prev[0]];
    else break;
    out.push(...entry);
    if (prev && next < 4096) { dict[next++] = [...prev, entry[0]]; if (next === (1 << size) && size < 12) size++; }
    prev = entry;
  }
  return out;
}

// ---------- leitura completa (abrir GIF animado) ----------
// Devolve os quadros já compostos (RGBA do tamanho da tela do GIF), com o
// tempo de cada um em ms. Respeita paleta local, entrelaçamento,
// transparência e os modos de descarte 0–3.
export function decodeGIF(u8, { maxFrames = 1000 } = {}) {
  const sig = String.fromCharCode(...u8.subarray(0, 6));
  if (sig !== 'GIF89a' && sig !== 'GIF87a') throw new Error('not-gif');
  const W = u8[6] | (u8[7] << 8), H = u8[8] | (u8[9] << 8);
  if (!W || !H) throw new Error('gif-size');
  let o = 13;
  let gct = null;
  const gFlags = u8[10];
  if (gFlags & 0x80) { const n = 2 << (gFlags & 7); gct = u8.subarray(o, o + 3 * n); o += 3 * n; }
  const canvas = new Uint8ClampedArray(W * H * 4);
  const frames = [];
  let loop = null;
  let gce = { delay: 0, trans: -1, disposal: 0 };
  const subBlocks = () => {
    let len = 0, p = o;
    while (p < u8.length && u8[p]) { len += u8[p]; p += u8[p] + 1; }
    const out = new Uint8Array(len);
    let k = 0;
    while (o < u8.length && u8[o]) { const n = u8[o]; out.set(u8.subarray(o + 1, o + 1 + n), k); k += n; o += n + 1; }
    o++;
    return out;
  };
  while (o < u8.length && frames.length < maxFrames) {
    const b = u8[o++];
    if (b === 0x3b) break;
    if (b === 0x21) {
      const label = u8[o++];
      if (label === 0xf9 && u8[o] >= 4) {
        const f = u8[o + 1];
        gce = { disposal: (f >> 2) & 7, trans: f & 1 ? u8[o + 4] : -1, delay: (u8[o + 2] | (u8[o + 3] << 8)) * 10 };
        o += u8[o] + 1;
        while (u8[o]) o += u8[o] + 1;
        o++;
      } else if (label === 0xff && String.fromCharCode(...u8.subarray(o + 1, o + 12)) === 'NETSCAPE2.0') {
        loop = u8[o + 14] | (u8[o + 15] << 8);
        while (u8[o]) o += u8[o] + 1;
        o++;
      } else { while (o < u8.length && u8[o]) o += u8[o] + 1; o++; }
    } else if (b === 0x2c) {
      const fx = u8[o] | (u8[o + 1] << 8), fy = u8[o + 2] | (u8[o + 3] << 8);
      const fw = u8[o + 4] | (u8[o + 5] << 8), fh = u8[o + 6] | (u8[o + 7] << 8);
      const flags = u8[o + 8];
      o += 9;
      let pal = gct;
      if (flags & 0x80) { const n = 2 << (flags & 7); pal = u8.subarray(o, o + 3 * n); o += 3 * n; }
      const interlaced = !!(flags & 0x40);
      const minCode = u8[o++];
      const data = subBlocks();
      const idx = lzwDecode(data, minCode, fw * fh);
      // Descarte 3: guarda a tela para voltar depois deste quadro.
      const keep = gce.disposal === 3 ? canvas.slice() : null;
      const rows = interlaced ? interlaceRows(fh) : null;
      for (let r = 0; r < fh; r++) {
        const y = fy + (rows ? rows[r] : r);
        if (y >= H) continue;
        for (let x = 0; x < fw; x++) {
          const k = r * fw + x;
          if (k >= idx.length) break;
          const ci = idx[k];
          if (ci === gce.trans || !pal || ci * 3 + 2 >= pal.length) continue;
          const X = fx + x;
          if (X >= W) continue;
          const p = (y * W + X) * 4;
          canvas[p] = pal[ci * 3]; canvas[p + 1] = pal[ci * 3 + 1]; canvas[p + 2] = pal[ci * 3 + 2]; canvas[p + 3] = 255;
        }
      }
      // Navegadores tratam atrasos de 0–10 ms como 100 ms.
      frames.push({ data: canvas.slice(), delay: gce.delay <= 10 ? 100 : gce.delay });
      if (gce.disposal === 2) {
        for (let y = fy; y < Math.min(H, fy + fh); y++) canvas.fill(0, (y * W + fx) * 4, (y * W + Math.min(W, fx + fw)) * 4);
      } else if (keep) canvas.set(keep);
      gce = { delay: 0, trans: -1, disposal: 0 };
    } else break;
  }
  if (!frames.length) throw new Error('gif-empty');
  return { width: W, height: H, frames, loop };
}

function interlaceRows(h) {
  const rows = [];
  for (const [start, step] of [[0, 8], [4, 8], [2, 4], [1, 2]]) for (let y = start; y < h; y += step) rows.push(y);
  return rows;
}
