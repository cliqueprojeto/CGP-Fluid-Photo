// Vídeo MP4 (H.264) a partir dos quadros da animação: o codificador do
// navegador (WebCodecs) comprime e o arquivo MP4 é montado aqui, com o índice
// no começo (abre rápido e o WhatsApp aceita). Sem WebCodecs, grava em tempo
// real com o MediaRecorder (MP4 ou WebM, o que o sistema tiver).

// ---------- MP4 ----------
const enc = new TextEncoder();
function box(type, ...parts) {
  const body = concat(parts);
  const out = new Uint8Array(8 + body.length);
  new DataView(out.buffer).setUint32(0, out.length);
  out.set(enc.encode(type), 4);
  out.set(body, 8);
  return out;
}
const full = (type, version, flags, ...parts) => box(type, u8([version, (flags >> 16) & 255, (flags >> 8) & 255, flags & 255]), ...parts);
function concat(parts) {
  const list = parts.filter(Boolean).map((p) => (p instanceof Uint8Array ? p : u8(p)));
  const n = list.reduce((a, p) => a + p.length, 0);
  const out = new Uint8Array(n);
  let o = 0;
  for (const p of list) { out.set(p, o); o += p.length; }
  return out;
}
const u8 = (a) => Uint8Array.from(a);
const u16 = (v) => u8([(v >> 8) & 255, v & 255]);
const u32 = (v) => u8([(v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255]);
const zeros = (n) => new Uint8Array(n);
const MATRIX = concat([u32(0x10000), u32(0), u32(0), u32(0), u32(0x10000), u32(0), u32(0), u32(0), u32(0x40000000)]);

/**
 * Monta um MP4 de uma faixa de vídeo H.264.
 * samples: [{ data: Uint8Array (NALs com tamanho de 4 bytes), duration (µs), key }]
 * avcC: a configuração do codificador (decoderConfig.description).
 */
export function muxMP4({ width, height, avcC, samples, timescale = 90000 }) {
  const durs = samples.map((s) => Math.max(1, Math.round((s.duration * timescale) / 1e6)));
  const total = durs.reduce((a, b) => a + b, 0);
  const ms = Math.round((total / timescale) * 1000);
  const stts = [];
  for (const d of durs) { const last = stts[stts.length - 1]; if (last && last[1] === d) last[0]++; else stts.push([1, d]); }
  const keys = samples.map((s, i) => (s.key ? i + 1 : 0)).filter(Boolean);
  const ftyp = box('ftyp', enc.encode('isom'), u32(512), enc.encode('isomiso2avc1mp41'));
  const moovWith = (offset) => box('moov',
    full('mvhd', 0, 0, u32(0), u32(0), u32(1000), u32(ms), u32(0x10000), u16(0x100), zeros(10), MATRIX, zeros(24), u32(2)),
    box('trak',
      full('tkhd', 0, 3, u32(0), u32(0), u32(1), u32(0), u32(ms), zeros(8), u16(0), u16(0), u16(0), u16(0), MATRIX, u32(width << 16), u32(height << 16)),
      box('mdia',
        full('mdhd', 0, 0, u32(0), u32(0), u32(timescale), u32(total), u16(0x55c4), u16(0)),
        full('hdlr', 0, 0, u32(0), enc.encode('vide'), zeros(12), enc.encode('VideoHandler\0')),
        box('minf',
          full('vmhd', 0, 1, zeros(8)),
          box('dinf', full('dref', 0, 0, u32(1), full('url ', 0, 1))),
          box('stbl',
            full('stsd', 0, 0, u32(1), box('avc1', zeros(6), u16(1), zeros(16), u16(width), u16(height), u32(0x480000), u32(0x480000), u32(0), u16(1), zeros(32), u16(0x18), u16(0xffff), box('avcC', avcC))),
            full('stts', 0, 0, u32(stts.length), ...stts.flatMap(([n, d]) => [u32(n), u32(d)])),
            full('stss', 0, 0, u32(keys.length), ...keys.map(u32)),
            full('stsc', 0, 0, u32(1), u32(1), u32(samples.length), u32(1)),
            full('stsz', 0, 0, u32(0), u32(samples.length), ...samples.map((s) => u32(s.data.length))),
            full('stco', 0, 0, u32(1), u32(offset)))))));
  const probe = moovWith(0);
  const offset = ftyp.length + probe.length + 8;
  const moov = moovWith(offset);
  const dataLen = samples.reduce((a, s) => a + s.data.length, 0);
  const out = new Uint8Array(offset + dataLen);
  out.set(ftyp, 0);
  out.set(moov, ftyp.length);
  new DataView(out.buffer).setUint32(ftyp.length + moov.length, 8 + dataLen);
  out.set(enc.encode('mdat'), ftyp.length + moov.length + 4);
  let o = offset;
  for (const s of samples) { out.set(s.data, o); o += s.data.length; }
  return out;
}

// Leitura mínima do MP4 (para os testes): caixas e o índice de amostras.
export function mp4Info(u) {
  const dv = new DataView(u.buffer, u.byteOffset, u.byteLength);
  const find = (start, end, path) => {
    let o = start;
    while (o + 8 <= end) {
      const size = dv.getUint32(o), type = String.fromCharCode(...u.subarray(o + 4, o + 8));
      if (type === path[0]) return path.length === 1 ? { o, size } : find(o + 8 + (type === 'stsd' ? 8 : 0), o + size, path.slice(1));
      if (size < 8) return null;
      o += size;
    }
    return null;
  };
  const top = [];
  for (let o = 0; o + 8 <= u.length;) { const size = dv.getUint32(o); top.push(String.fromCharCode(...u.subarray(o + 4, o + 8))); if (size < 8) break; o += size; }
  const stbl = ['moov', 'trak', 'mdia', 'minf', 'stbl'];
  const stsz = find(0, u.length, [...stbl, 'stsz']);
  const mdhd = find(0, u.length, ['moov', 'trak', 'mdia', 'mdhd']);
  const tkhd = find(0, u.length, ['moov', 'trak', 'tkhd']);
  const stco = find(0, u.length, [...stbl, 'stco']);
  return {
    top,
    samples: stsz ? dv.getUint32(stsz.o + 16) : 0,
    timescale: mdhd ? dv.getUint32(mdhd.o + 20) : 0,
    duration: mdhd ? dv.getUint32(mdhd.o + 24) : 0,
    width: tkhd ? dv.getUint32(tkhd.o + 84) >>> 16 : 0,
    height: tkhd ? dv.getUint32(tkhd.o + 88) >>> 16 : 0,
    chunkOffset: stco ? dv.getUint32(stco.o + 16) : 0,
  };
}

// ---------- codificação ----------
const even = (v) => Math.max(2, Math.round(v / 2) * 2);
const CODECS = ['avc1.640028', 'avc1.4d0028', 'avc1.42002a', 'avc1.42001f'];

export async function videoSupport() {
  if (typeof VideoEncoder !== 'undefined') {
    for (const codec of CODECS) {
      try { if ((await VideoEncoder.isConfigSupported({ codec, width: 640, height: 480, bitrate: 2e6, framerate: 24, avc: { format: 'avc' } })).supported) return { kind: 'webcodecs', ext: 'mp4' }; } catch { /* tenta o próximo */ }
    }
  }
  if (typeof MediaRecorder !== 'undefined') {
    for (const [mime, ext] of [['video/mp4;codecs=avc1', 'mp4'], ['video/mp4', 'mp4'], ['video/webm;codecs=vp9', 'webm'], ['video/webm', 'webm']]) if (MediaRecorder.isTypeSupported(mime)) return { kind: 'recorder', mime, ext };
  }
  return null;
}

/**
 * Vídeo da cena: frameAt(t) → canvas; plan = [{ t, ms }] de um ciclo; o ciclo
 * se repete `loops` vezes (cada ciclo começa num quadro-chave, então os
 * ciclos seguintes reaproveitam o mesmo trecho codificado).
 * Devolve { bytes, ext, mime }.
 */
export async function encodeVideo({ frameAt, plan, width, height, loops = 1, background = '#ffffff', onProgress }) {
  const sup = await videoSupport();
  if (!sup) throw new Error('video-unsupported');
  const W = even(width), H = even(height);
  const canvas = document.createElement('canvas');
  canvas.width = W; canvas.height = H;
  const x = canvas.getContext('2d');
  const paint = (src) => { x.fillStyle = background; x.fillRect(0, 0, W, H); x.drawImage(src, 0, 0, W, H); };
  if (sup.kind === 'recorder') return recordRealtime({ sup, canvas, paint, frameAt, plan, loops, onProgress });

  const fps = plan.length / Math.max(0.05, plan.reduce((a, p) => a + p.ms, 0) / 1000);
  let config = null;
  for (const codec of CODECS) {
    const c = { codec, width: W, height: H, bitrate: Math.round(Math.min(12e6, Math.max(1.5e6, W * H * Math.max(fps, 10) * 0.16))), framerate: Math.round(fps) || 24, avc: { format: 'avc' } };
    try { if ((await VideoEncoder.isConfigSupported(c)).supported) { config = c; break; } } catch { /* próximo */ }
  }
  if (!config) throw new Error('video-unsupported');
  const chunks = [];
  let avcC = null, failure = null;
  const encoder = new VideoEncoder({
    output: (chunk, meta) => {
      if (meta?.decoderConfig?.description && !avcC) avcC = new Uint8Array(meta.decoderConfig.description instanceof ArrayBuffer ? meta.decoderConfig.description : meta.decoderConfig.description.buffer.slice(0));
      const data = new Uint8Array(chunk.byteLength);
      chunk.copyTo(data);
      chunks.push({ data, timestamp: chunk.timestamp, key: chunk.type === 'key' });
    },
    error: (e) => { failure = e; },
  });
  encoder.configure(config);
  let ts = 0;
  const keyEvery = Math.max(1, Math.round(fps * 2));
  for (let i = 0; i < plan.length; i++) {
    if (failure) throw failure;
    paint(frameAt(plan[i].t));
    const dur = Math.round(plan[i].ms * 1000);
    const frame = new VideoFrame(canvas, { timestamp: ts, duration: dur });
    encoder.encode(frame, { keyFrame: i === 0 || i % keyEvery === 0 });
    frame.close();
    ts += dur;
    onProgress?.((i + 1) / plan.length);
    // Não deixa a fila do codificador crescer demais.
    while (encoder.encodeQueueSize > 4) await new Promise((r) => setTimeout(r, 4));
    if (i % 3 === 2) await new Promise((r) => setTimeout(r, 0));
  }
  await encoder.flush();
  encoder.close();
  if (failure) throw failure;
  if (!avcC || !chunks.length) throw new Error('video-encode');
  chunks.sort((a, b) => a.timestamp - b.timestamp);
  const one = chunks.map((c, i) => ({ data: c.data, key: c.key, duration: Math.round(plan[Math.min(i, plan.length - 1)].ms * 1000) }));
  const samples = [];
  for (let k = 0; k < Math.max(1, loops); k++) samples.push(...one);
  return { bytes: muxMP4({ width: W, height: H, avcC, samples }), ext: 'mp4', mime: 'video/mp4' };
}

// Sem WebCodecs: toca a cena num canvas e grava em tempo real.
async function recordRealtime({ sup, canvas, paint, frameAt, plan, loops, onProgress }) {
  const stream = canvas.captureStream(30);
  const rec = new MediaRecorder(stream, { mimeType: sup.mime, videoBitsPerSecond: 6e6 });
  const parts = [];
  rec.ondataavailable = (e) => { if (e.data?.size) parts.push(e.data); };
  const done = new Promise((r) => { rec.onstop = r; });
  const total = plan.length * Math.max(1, loops);
  paint(frameAt(plan[0].t));
  rec.start(250);
  let n = 0;
  for (let k = 0; k < Math.max(1, loops); k++) {
    for (const p of plan) {
      paint(frameAt(p.t));
      onProgress?.(++n / total);
      await new Promise((r) => setTimeout(r, p.ms));
    }
  }
  rec.stop();
  await done;
  stream.getTracks().forEach((tr) => tr.stop());
  const blob = new Blob(parts, { type: sup.mime.split(';')[0] });
  return { bytes: new Uint8Array(await blob.arrayBuffer()), ext: sup.ext, mime: sup.mime.split(';')[0] };
}
