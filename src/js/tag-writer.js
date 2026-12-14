// Gravação de tags direto nos bytes do arquivo (sem programas externos), para o Android e
// para computadores sem o conversor: MP3 (ID3v2.3) e FLAC (comentários Vorbis + capa).
// Recebe e devolve Uint8Array; não toca no áudio.

const enc = new TextEncoder();
const u32be = (n) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const u24be = (n) => [(n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const u32le = (n) => [n & 255, (n >>> 8) & 255, (n >>> 16) & 255, (n >>> 24) & 255];
const syncsafe = (n) => [(n >>> 21) & 127, (n >>> 14) & 127, (n >>> 7) & 127, n & 127];
const readSyncsafe = (b, o) => ((b[o] & 127) << 21) | ((b[o + 1] & 127) << 14) | ((b[o + 2] & 127) << 7) | (b[o + 3] & 127);
const concat = (parts) => {
  const n = parts.reduce((s, p) => s + p.length, 0);
  const out = new Uint8Array(n);
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
};
const isPng = (b) => b && b[0] === 0x89 && b[1] === 0x50;

export function kindOf(name, bytes) {
  const ext = String(name || '').split('.').pop().toLowerCase();
  if (bytes?.length > 4 && bytes[0] === 0x66 && bytes[1] === 0x4c && bytes[2] === 0x61 && bytes[3] === 0x43) return 'flac';
  if (ext === 'flac') return 'flac';
  if (ext === 'mp3') return 'mp3';
  return null;
}
export const canWriteJS = (name) => /\.(mp3|flac)$/i.test(String(name || ''));

// ---------------- MP3 / ID3v2.3 ----------------
const ID3_FRAMES = { title: 'TIT2', artist: 'TPE1', albumArtist: 'TPE2', album: 'TALB', year: 'TYER', genre: 'TCON', track: 'TRCK', disc: 'TPOS', composer: 'TCOM' };

function id3TextFrame(id, text) {
  // UTF-16 com BOM (compatível com ID3v2.3 em qualquer idioma)
  const s = String(text);
  const body = new Uint8Array(3 + s.length * 2 + 2);
  body[0] = 1; body[1] = 0xff; body[2] = 0xfe;
  for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); body[3 + i * 2] = c & 255; body[4 + i * 2] = c >>> 8; }
  return concat([enc.encode(id), new Uint8Array([...u32be(body.length), 0, 0]), body]);
}
function id3CommentFrame(text) {
  const s = String(text);
  const body = new Uint8Array(1 + 3 + 2 + 2 + 2 + s.length * 2);
  let o = 0;
  body[o++] = 1; body.set(enc.encode('por'), o); o += 3;
  body[o++] = 0xff; body[o++] = 0xfe; body[o++] = 0; body[o++] = 0; // descrição vazia
  body[o++] = 0xff; body[o++] = 0xfe;
  for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); body[o++] = c & 255; body[o++] = c >>> 8; }
  return concat([enc.encode('COMM'), new Uint8Array([...u32be(body.length), 0, 0]), body]);
}
function id3PictureFrame(img) {
  const mime = enc.encode(isPng(img) ? 'image/png' : 'image/jpeg');
  const body = concat([new Uint8Array([0]), mime, new Uint8Array([0, 3, 0]), img]);
  return concat([enc.encode('APIC'), new Uint8Array([...u32be(body.length), 0, 0]), body]);
}
// Lê os quadros existentes de uma tag ID3v2.3/2.4 para preservar o que não mudou.
function readId3Frames(b) {
  if (!(b[0] === 0x49 && b[1] === 0x44 && b[2] === 0x33)) return { frames: [], end: 0 };
  const ver = b[3];
  const flags = b[5];
  const size = readSyncsafe(b, 6);
  let end = 10 + size + (flags & 0x10 ? 10 : 0);
  const frames = [];
  if (ver < 3 || flags & 0x80) return { frames, end }; // versões antigas ou dessincronizadas: só substitui
  let o = 10;
  if (flags & 0x40) o += ver === 4 ? readSyncsafe(b, o) : ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) + 4;
  while (o + 10 <= 10 + size) {
    const id = String.fromCharCode(b[o], b[o + 1], b[o + 2], b[o + 3]);
    if (!/^[A-Z0-9]{4}$/.test(id)) break;
    const fs = ver === 4 ? readSyncsafe(b, o + 4) : ((b[o + 4] << 24) | (b[o + 5] << 16) | (b[o + 6] << 8) | b[o + 7]) >>> 0;
    if (fs <= 0 || o + 10 + fs > b.length) break;
    // Em v2.4 o tamanho é "syncsafe"; regravamos em v2.3 com o tamanho normal.
    const body = b.subarray(o + 10, o + 10 + fs);
    frames.push({ id, raw: concat([enc.encode(id), new Uint8Array([...u32be(fs), b[o + 8], b[o + 9]]), body]) });
    o += 10 + fs;
  }
  // tags v2.4 podem ter texto em UTF-8 (codificação 3), que a v2.3 não aceita: mantemos só quadros binários seguros
  if (ver === 4) return { frames: frames.filter((f) => !f.id.startsWith('T') && f.id !== 'COMM'), end };
  return { frames, end };
}
export function writeMp3(bytes, tags = {}, { coverBytes, removeCover = false } = {}) {
  const { frames, end } = readId3Frames(bytes);
  const replace = new Set();
  for (const k of Object.keys(tags)) if (ID3_FRAMES[k]) replace.add(ID3_FRAMES[k]);
  if ('comment' in tags) replace.add('COMM');
  if (coverBytes || removeCover) replace.add('APIC');
  if (replace.has('TYER')) { replace.add('TDRC'); replace.add('TDAT'); }
  const kept = frames.filter((f) => !replace.has(f.id)).map((f) => f.raw);
  const out = [];
  for (const [k, id] of Object.entries(ID3_FRAMES)) if (k in tags && String(tags[k] ?? '') !== '') out.push(id3TextFrame(id, tags[k]));
  if ('comment' in tags && tags.comment) out.push(id3CommentFrame(tags.comment));
  if (coverBytes?.length) out.push(id3PictureFrame(coverBytes));
  const body = concat([...kept, ...out]);
  const pad = new Uint8Array(1024);
  const size = body.length + pad.length;
  const header = new Uint8Array([0x49, 0x44, 0x33, 3, 0, 0, ...syncsafe(size)]);
  let audio = bytes.subarray(end);
  // remove ID3v1 antiga no fim (fica desatualizada)
  if (audio.length > 128 && audio[audio.length - 128] === 0x54 && audio[audio.length - 127] === 0x41 && audio[audio.length - 126] === 0x47) audio = audio.subarray(0, audio.length - 128);
  return concat([header, body, pad, audio]);
}

// ---------------- FLAC ----------------
const VORBIS = { title: 'TITLE', artist: 'ARTIST', albumArtist: 'ALBUMARTIST', album: 'ALBUM', year: 'DATE', genre: 'GENRE', composer: 'COMPOSER', comment: 'COMMENT' };
function parseFlac(b) {
  if (!(b[0] === 0x66 && b[1] === 0x4c && b[2] === 0x61 && b[3] === 0x43)) throw new Error('FLAC inválido');
  const blocks = [];
  let o = 4, last = false;
  while (!last && o + 4 <= b.length) {
    last = !!(b[o] & 0x80);
    const type = b[o] & 0x7f;
    const len = (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3];
    blocks.push({ type, data: b.subarray(o + 4, o + 4 + len) });
    o += 4 + len;
  }
  return { blocks, audio: b.subarray(o) };
}
function readVorbis(d) {
  const dv = new DataView(d.buffer, d.byteOffset, d.byteLength);
  const dec = new TextDecoder();
  let o = 0;
  const vlen = dv.getUint32(o, true); o += 4;
  const vendor = dec.decode(d.subarray(o, o + vlen)); o += vlen;
  const n = dv.getUint32(o, true); o += 4;
  const list = [];
  for (let i = 0; i < n && o + 4 <= d.length; i++) {
    const l = dv.getUint32(o, true); o += 4;
    list.push(dec.decode(d.subarray(o, o + l))); o += l;
  }
  return { vendor, list };
}
function vorbisBlock(vendor, list) {
  const parts = [new Uint8Array(u32le(enc.encode(vendor).length)), enc.encode(vendor), new Uint8Array(u32le(list.length))];
  for (const c of list) { const e = enc.encode(c); parts.push(new Uint8Array(u32le(e.length)), e); }
  return concat(parts);
}
function pictureBlock(img) {
  const mime = enc.encode(isPng(img) ? 'image/png' : 'image/jpeg');
  let w = 0, h = 0;
  if (isPng(img) && img.length > 24) { w = (img[16] << 24) | (img[17] << 16) | (img[18] << 8) | img[19]; h = (img[20] << 24) | (img[21] << 16) | (img[22] << 8) | img[23]; }
  return concat([new Uint8Array(u32be(3)), new Uint8Array(u32be(mime.length)), mime, new Uint8Array(u32be(0)), new Uint8Array([...u32be(w), ...u32be(h), ...u32be(24), ...u32be(0)]), new Uint8Array(u32be(img.length)), img]);
}
export function writeFlac(bytes, tags = {}, { coverBytes, removeCover = false } = {}) {
  const { blocks, audio } = parseFlac(bytes);
  const vb = blocks.find((b) => b.type === 4);
  const { vendor, list } = vb ? readVorbis(vb.data) : { vendor: 'GCP-Fluid', list: [] };
  const drop = new Set();
  for (const k of Object.keys(tags)) if (VORBIS[k]) drop.add(VORBIS[k]);
  if ('track' in tags) { drop.add('TRACKNUMBER'); drop.add('TRACKTOTAL'); drop.add('TOTALTRACKS'); }
  if ('disc' in tags) { drop.add('DISCNUMBER'); drop.add('DISCTOTAL'); drop.add('TOTALDISCS'); }
  if ('albumArtist' in tags) { drop.add('ALBUM ARTIST'); drop.add('ALBUM_ARTIST'); }
  const keep = list.filter((c) => !drop.has(c.split('=')[0].toUpperCase()));
  for (const [k, key] of Object.entries(VORBIS)) if (k in tags && String(tags[k] ?? '') !== '') keep.push(`${key}=${tags[k]}`);
  if ('track' in tags && tags.track) { const [n, tot] = String(tags.track).split('/'); keep.push(`TRACKNUMBER=${n}`); if (tot) keep.push(`TRACKTOTAL=${tot}`); }
  if ('disc' in tags && tags.disc) { const [n, tot] = String(tags.disc).split('/'); keep.push(`DISCNUMBER=${n}`); if (tot) keep.push(`DISCTOTAL=${tot}`); }
  const out = [];
  for (const b of blocks) {
    if (b.type === 4 || b.type === 1) continue; // comentários (regravados) e preenchimento
    if (b.type === 6 && (coverBytes || removeCover)) continue;
    out.push(b);
  }
  out.splice(1, 0, { type: 4, data: vorbisBlock(vendor, keep) });
  if (coverBytes?.length) out.push({ type: 6, data: pictureBlock(coverBytes) });
  out.push({ type: 1, data: new Uint8Array(4096) });
  const parts = [enc.encode('fLaC')];
  out.forEach((b, i) => {
    if (b.data.length >= 1 << 24) throw new Error('Bloco grande demais');
    parts.push(new Uint8Array([(i === out.length - 1 ? 0x80 : 0) | b.type, ...u24be(b.data.length)]), b.data);
  });
  parts.push(audio);
  return concat(parts);
}

export function writeTagsBytes(name, bytes, tags, opts) {
  const k = kindOf(name, bytes);
  if (k === 'flac') return writeFlac(bytes, tags, opts);
  if (k === 'mp3') return writeMp3(bytes, tags, opts);
  return null;
}

// Para testes: lê os comentários de um FLAC.
export function flacComments(bytes) {
  const vb = parseFlac(bytes).blocks.find((b) => b.type === 4);
  return vb ? readVorbis(vb.data).list : [];
}
