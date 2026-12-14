// Leitor de metadados de áudio em JS puro (ID3v2, ID3v1, FLAC Vorbis Comments, MP4/M4A),
// parser de letras sincronizadas (LRC), transposição de cifras e dicionário de acordes SVG
// estilo Cifra Club.

// ---------- Metadados de Áudio ----------
function synchsafe(b, off) {
  return ((b[off] & 0x7f) << 21) | ((b[off + 1] & 0x7f) << 14) | ((b[off + 2] & 0x7f) << 7) | (b[off + 3] & 0x7f);
}

function decodeTextFrame(bytes) {
  if (!bytes || !bytes.length) return '';
  const enc = bytes[0];
  const data = bytes.subarray(1);
  try {
    if (enc === 0) return new TextDecoder('iso-8859-1').decode(data).replace(/\0+$/, '').trim();
    if (enc === 1 || enc === 2) {
      const le = data[0] === 0xff && data[1] === 0xfe;
      const start = (data[0] === 0xff && data[1] === 0xfe) || (data[0] === 0xfe && data[1] === 0xff) ? 2 : 0;
      return new TextDecoder(le ? 'utf-16le' : 'utf-16be').decode(data.subarray(start)).replace(/\0+$/, '').trim();
    }
    return new TextDecoder('utf-8').decode(data).replace(/\0+$/, '').trim();
  } catch {
    return new TextDecoder('utf-8', { fatal: false }).decode(data).replace(/\0+$/, '').trim();
  }
}

function bytesToDataURL(bytes, mime = 'image/jpeg') {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return `data:${mime || 'image/jpeg'};base64,${btoa(s)}`;
}

const ID3_MAP = {
  TIT2: 'title', TPE1: 'artist', TALB: 'album', TPE2: 'albumArtist', TYER: 'year', TDRC: 'year', TDOR: 'origYear', TORY: 'origYear',
  TCON: 'genre', TRCK: 'track', TPOS: 'disc', TCOM: 'composer', TEXT: 'lyricist', TPUB: 'publisher', TBPM: 'bpm', TSRC: 'isrc', TCMP: 'compilation',
  // ID3v2.2 (3 letras)
  TT2: 'title', TP1: 'artist', TAL: 'album', TP2: 'albumArtist', TYE: 'year', TCO: 'genre', TRK: 'track', TPA: 'disc', TCM: 'composer',
};
const ID3_GENRES = ['Blues', 'Classic Rock', 'Country', 'Dance', 'Disco', 'Funk', 'Grunge', 'Hip-Hop', 'Jazz', 'Metal', 'New Age', 'Oldies', 'Other', 'Pop', 'R&B', 'Rap', 'Reggae', 'Rock', 'Techno', 'Industrial', 'Alternative', 'Ska', 'Death Metal', 'Pranks', 'Soundtrack', 'Euro-Techno', 'Ambient', 'Trip-Hop', 'Vocal', 'Jazz+Funk', 'Fusion', 'Trance', 'Classical', 'Instrumental', 'Acid', 'House', 'Game', 'Sound Clip', 'Gospel', 'Noise', 'Alternative Rock', 'Bass', 'Soul', 'Punk', 'Space', 'Meditative', 'Instrumental Pop', 'Instrumental Rock', 'Ethnic', 'Gothic', 'Darkwave', 'Techno-Industrial', 'Electronic', 'Pop-Folk', 'Eurodance', 'Dream', 'Southern Rock', 'Comedy', 'Cult', 'Gangsta', 'Top 40', 'Christian Rap', 'Pop/Funk', 'Jungle', 'Native American', 'Cabaret', 'New Wave', 'Psychedelic', 'Rave', 'Showtunes', 'Trailer', 'Lo-Fi', 'Tribal', 'Acid Punk', 'Acid Jazz', 'Polka', 'Retro', 'Musical', 'Rock & Roll', 'Hard Rock'];

function cleanGenre(g) {
  const v = String(g || '').trim();
  const m = /^\((\d+)\)(.*)$/.exec(v) || /^(\d+)$/.exec(v);
  if (m) return (m[2] && m[2].trim()) || ID3_GENRES[Number(m[1])] || v;
  return v;
}

function setRG(out, key, value) {
  const k = String(key || '').toLowerCase();
  const num = parseFloat(String(value || '').replace(',', '.'));
  if (!Number.isFinite(num)) return;
  if (k === 'replaygain_track_gain') out.rgTrack = num;
  else if (k === 'replaygain_album_gain') out.rgAlbum = num;
  else if (k === 'replaygain_track_peak') out.rgTrackPeak = num;
  else if (k === 'replaygain_album_peak') out.rgAlbumPeak = num;
}

function parseID3v2(b) {
  if (b.length < 10 || b[0] !== 0x49 || b[1] !== 0x44 || b[2] !== 0x33) return null;
  const ver = b[3];
  const tagEnd = 10 + synchsafe(b, 6) + ((b[5] & 0x10) ? 10 : 0);
  const tagSize = Math.min(b.length, tagEnd);
  const out = { _tagEnd: tagEnd };
  let pos = 10;
  if (b[5] & 0x40) pos += ver === 4 ? synchsafe(b, pos) : ((b[pos] << 24) | (b[pos + 1] << 16) | (b[pos + 2] << 8) | b[pos + 3]) + 4;
  const idLen = ver === 2 ? 3 : 4;
  const hdrLen = ver === 2 ? 6 : 10;
  while (pos + hdrLen < tagSize) {
    if (b[pos] === 0) break;
    const id = String.fromCharCode(...b.subarray(pos, pos + idLen));
    let size;
    if (ver === 2) size = (b[pos + 3] << 16) | (b[pos + 4] << 8) | b[pos + 5];
    else if (ver === 4) size = synchsafe(b, pos + 4);
    else size = ((b[pos + 4] << 24) | (b[pos + 5] << 16) | (b[pos + 6] << 8) | b[pos + 7]) >>> 0;
    if (size <= 0 || pos + hdrLen + size > tagSize) break;
    const body = b.subarray(pos + hdrLen, pos + hdrLen + size);
    if (ID3_MAP[id]) {
      const val = decodeTextFrame(body);
      const key = ID3_MAP[id];
      if (val && !out[key]) out[key] = key === 'year' || key === 'origYear' ? val.slice(0, 4) : key === 'genre' ? cleanGenre(val) : val;
    } else if ((id === 'TXXX' || id === 'TXX') && body.length > 2) {
      const txt = decodeTextFrame(body);
      // descrição \0 valor
      const raw = body[0] === 1 || body[0] === 2 ? new TextDecoder(body[0] === 2 ? 'utf-16be' : 'utf-16').decode(body.subarray(1)) : new TextDecoder(body[0] === 0 ? 'iso-8859-1' : 'utf-8').decode(body.subarray(1));
      const parts = raw.split('\0').filter((x) => x !== '');
      if (parts.length >= 2) {
        const desc = parts[0].toLowerCase();
        setRG(out, desc, parts[1]);
        if (desc === 'album artist' || desc === 'albumartist') out.albumArtist ||= parts[1];
      } else if (txt) { /* sem descrição */ }
    } else if ((id === 'APIC' || id === 'PIC') && !out.cover && body.length > 16) {
      const enc = body[0];
      let i = 1;
      let mime = '';
      if (id === 'PIC') { mime = `image/${String.fromCharCode(body[1], body[2], body[3]).toLowerCase().replace('jpg', 'jpeg')}`; i = 4; }
      else { while (i < body.length && body[i] !== 0) mime += String.fromCharCode(body[i++]); i++; }
      i++; // tipo da imagem
      if (enc === 1 || enc === 2) { while (i + 1 < body.length && !(body[i] === 0 && body[i + 1] === 0)) i += 2; i += 2; }
      else { while (i < body.length && body[i] !== 0) i++; i++; }
      if (i < body.length && body.length - i < 6_000_000) out.cover = bytesToDataURL(body.subarray(i), mime.includes('/') ? mime : 'image/jpeg');
    } else if ((id === 'USLT' || id === 'ULT') && !out.lyrics && body.length > 5) {
      const enc = body[0];
      let i = 4;
      if (enc === 1 || enc === 2) { while (i + 1 < body.length && !(body[i] === 0 && body[i + 1] === 0)) i += 2; i += 2; }
      else { while (i < body.length && body[i] !== 0) i++; i++; }
      try { out.lyrics = new TextDecoder(enc === 0 ? 'iso-8859-1' : enc === 3 ? 'utf-8' : enc === 2 ? 'utf-16be' : 'utf-16').decode(body.subarray(i)).replace(/\0+$/, '').trim(); } catch { /* segue */ }
    }
    pos += hdrLen + size;
  }
  return out;
}

function vorbisComments(b, start, len, out) {
  const dv = new DataView(b.buffer, b.byteOffset + start, Math.min(len, b.length - start));
  let p = 0;
  const vlen = dv.getUint32(p, true); p += 4 + vlen;
  if (p + 4 > dv.byteLength) return;
  const count = dv.getUint32(p, true); p += 4;
  const dec = new TextDecoder('utf-8');
  for (let i = 0; i < count && p + 4 <= dv.byteLength; i++) {
    const clen = dv.getUint32(p, true); p += 4;
    if (p + clen > dv.byteLength) break;
    const str = dec.decode(b.subarray(start + p, start + p + clen));
    p += clen;
    const eq = str.indexOf('=');
    if (eq <= 0) continue;
    const k = str.slice(0, eq).toLowerCase(), v = str.slice(eq + 1).trim();
    if (!v) continue;
    const map = { title: 'title', artist: 'artist', album: 'album', albumartist: 'albumArtist', 'album artist': 'albumArtist', 'album_artist': 'albumArtist', genre: 'genre', tracknumber: 'track', discnumber: 'disc', composer: 'composer', lyricist: 'lyricist', organization: 'publisher', label: 'publisher', bpm: 'bpm', isrc: 'isrc', comment: 'comment', description: 'comment', originaldate: 'origYear', originalyear: 'origYear', lyrics: 'lyrics', unsyncedlyrics: 'lyrics' };
    if (k === 'date' || k === 'year') out.year ||= v.slice(0, 4);
    else if (k === 'totaltracks' || k === 'tracktotal') out.trackTotal = v;
    else if (k === 'totaldiscs' || k === 'disctotal') out.discTotal = v;
    else if (k.startsWith('replaygain_')) setRG(out, k, v);
    else if (k === 'metadata_block_picture' && !out.cover) {
      try {
        const bin = Uint8Array.from(atob(v), (c) => c.charCodeAt(0));
        const pic = parseFlacPicture(bin, 0, bin.length);
        if (pic) out.cover = pic;
      } catch { /* segue */ }
    } else if (map[k]) {
      const key = map[k];
      if (!out[key]) out[key] = key === 'origYear' ? v.slice(0, 4) : v;
    }
  }
}

function parseFlacPicture(b, start, len) {
  try {
    const dv = new DataView(b.buffer, b.byteOffset + start, len);
    let p = 4; // tipo
    const mlen = dv.getUint32(p); p += 4;
    const mime = new TextDecoder().decode(b.subarray(start + p, start + p + mlen)); p += mlen;
    const dlen = dv.getUint32(p); p += 4 + dlen + 16;
    const plen = dv.getUint32(p); p += 4;
    if (p + plen > len || plen < 50) return '';
    return bytesToDataURL(b.subarray(start + p, start + p + plen), mime || 'image/jpeg');
  } catch { return ''; }
}

function parseFlac(b) {
  if (b.length < 42 || String.fromCharCode(b[0], b[1], b[2], b[3]) !== 'fLaC') return null;
  const out = {};
  let pos = 4;
  while (pos + 4 <= b.length) {
    const last = (b[pos] & 0x80) !== 0;
    const type = b[pos] & 0x7f;
    const len = (b[pos + 1] << 16) | (b[pos + 2] << 8) | b[pos + 3];
    pos += 4;
    if (type === 0 && pos + 18 <= b.length) {
      const sr = (b[pos + 10] << 12) | (b[pos + 11] << 4) | (b[pos + 12] >> 4);
      const ch = ((b[pos + 12] >> 1) & 7) + 1;
      const bits = (((b[pos + 12] & 1) << 4) | (b[pos + 13] >> 4)) + 1;
      const total = (b[pos + 13] & 0x0f) * 2 ** 32 + ((b[pos + 14] << 24) >>> 0) + (b[pos + 15] << 16) + (b[pos + 16] << 8) + b[pos + 17];
      out.tech = { codec: 'FLAC', lossless: true, sampleRate: sr, bitDepth: bits, channels: ch, duration: sr ? total / sr : 0 };
    }
    if (pos + len > b.length) { out._need = pos + len + 4; break; }
    if (type === 4) vorbisComments(b, pos, len, out);
    else if (type === 6 && !out.cover) out.cover = parseFlacPicture(b, pos, len);
    pos += len;
    if (last) { out._audioStart = pos; break; }
  }
  return out;
}

// MP4 / M4A / ALAC: percorre os átomos até moov/udta/meta/ilst e lê mdhd/stsd.
function parseMP4(b, { noFtyp = false } = {}) {
  if (!noFtyp && (b.length < 16 || String.fromCharCode(b[4], b[5], b[6], b[7]) !== 'ftyp')) return null;
  const out = {};
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const str = (p, n) => String.fromCharCode(...b.subarray(p, p + n));
  const ILST = { '\xa9nam': 'title', '\xa9ART': 'artist', '\xa9alb': 'album', aART: 'albumArtist', '\xa9day': 'year', '\xa9gen': 'genre', '\xa9wrt': 'composer', '\xa9cmt': 'comment', '\xa9lyr': 'lyrics', tmpo: 'bpm' };
  const walk = (start, end, depth) => {
    let p = start;
    while (p + 8 <= end && depth < 12) {
      let size = dv.getUint32(p);
      const type = str(p + 4, 4);
      let hdr = 8;
      if (size === 1 && p + 16 <= end) { size = Number(dv.getBigUint64(p + 8)); hdr = 16; }
      if (size === 0) size = end - p;
      if (size < 8) break;
      // Índice (moov) depois do áudio: avisa onde ele começa para ler só o fim do arquivo.
      if (depth === 0 && type === 'mdat' && p + size >= b.length) { out._tailOffset = p + size; break; }
      const body = p + hdr, stop = Math.min(end, p + size);
      if (['moov', 'udta', 'trak', 'mdia', 'minf', 'stbl', 'ilst'].includes(type)) walk(body, stop, depth + 1);
      else if (type === 'meta') walk(body + 4, stop, depth + 1);
      else if (type === 'mdhd' && body + 24 <= stop) {
        const v = b[body];
        const ts = v === 1 ? dv.getUint32(body + 20) : dv.getUint32(body + 12);
        const du = v === 1 ? Number(dv.getBigUint64(body + 24)) : dv.getUint32(body + 16);
        out.tech ||= {};
        if (ts && !out.tech.duration) out.tech.duration = du / ts;
      } else if (type === 'stsd' && body + 16 + 36 <= stop) {
        const entry = body + 8;
        const fmt = str(entry + 4, 4);
        out.tech ||= {};
        out.tech.codec = fmt === 'alac' ? 'ALAC' : fmt === 'mp4a' ? 'AAC' : fmt === 'fLaC' ? 'FLAC' : fmt === 'Opus' ? 'Opus' : fmt;
        out.tech.lossless = fmt === 'alac' || fmt === 'fLaC';
        out.tech.channels = dv.getUint16(entry + 24);
        out.tech.bitDepth = dv.getUint16(entry + 26);
        out.tech.sampleRate = dv.getUint32(entry + 32) >>> 16;
        if (fmt === 'alac' && entry + 36 + 36 <= stop) {
          // A caixa "alac" interna traz a taxa e os bits reais (pode passar de 65 kHz).
          const a = entry + 36;
          if (str(a + 4, 4) === 'alac') { out.tech.bitDepth = b[a + 17]; out.tech.sampleRate = dv.getUint32(a + 32); }
        }
        if (!out.tech.lossless) out.tech.bitDepth = 0;
      } else if (ILST[type] || type === 'trkn' || type === 'disk' || type === 'covr' || type === 'gnre' || type === '----') {
        // átomo "data" dentro
        let q = body;
        let mean = '', name = '';
        while (q + 16 <= stop) {
          const ds = dv.getUint32(q);
          const dt = str(q + 4, 4);
          if (ds < 8) break;
          if (dt === 'mean') mean = str(q + 12, ds - 12);
          else if (dt === 'name') name = str(q + 12, ds - 12);
          else if (dt === 'data') {
            const d = b.subarray(q + 16, q + ds);
            if (type === 'covr' && !out.cover) out.cover = bytesToDataURL(d, d[0] === 0x89 ? 'image/png' : 'image/jpeg');
            else if (type === 'trkn' && d.length >= 6) { out.track = String((d[2] << 8) | d[3] || ''); out.trackTotal = String((d[4] << 8) | d[5] || ''); }
            else if (type === 'disk' && d.length >= 6) { out.disc = String((d[2] << 8) | d[3] || ''); out.discTotal = String((d[4] << 8) | d[5] || ''); }
            else if (type === 'gnre' && d.length >= 2) out.genre ||= ID3_GENRES[((d[0] << 8) | d[1]) - 1] || '';
            else if (type === 'tmpo' && d.length >= 2) out.bpm = String((d[0] << 8) | d[1]);
            else if (type === '----') { if (/replaygain/i.test(name)) setRG(out, name, new TextDecoder().decode(d)); }
            else if (ILST[type]) {
              const v = new TextDecoder('utf-8').decode(d).trim();
              if (v && !out[ILST[type]]) out[ILST[type]] = ILST[type] === 'year' ? v.slice(0, 4) : v;
            }
          }
          q += ds;
        }
        void mean;
      }
      p += size;
    }
  };
  walk(0, b.length, 0);
  return out;
}

// WAV / AIFF: formato e duração.
function parseWav(b, fileSize) {
  if (b.length < 44 || String.fromCharCode(b[0], b[1], b[2], b[3]) !== 'RIFF' || String.fromCharCode(b[8], b[9], b[10], b[11]) !== 'WAVE') return null;
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let p = 12;
  const out = {};
  let byteRate = 0;
  while (p + 8 <= b.length) {
    const id = String.fromCharCode(b[p], b[p + 1], b[p + 2], b[p + 3]);
    const size = dv.getUint32(p + 4, true);
    if (id === 'fmt ' && p + 24 <= b.length) {
      const fmt = dv.getUint16(p + 8, true);
      out.tech = { codec: fmt === 3 ? 'PCM float' : fmt === 0xfffe ? 'PCM' : 'PCM', lossless: true, channels: dv.getUint16(p + 10, true), sampleRate: dv.getUint32(p + 12, true), bitDepth: dv.getUint16(p + 22, true) };
      byteRate = dv.getUint32(p + 16, true);
    } else if (id === 'data') {
      if (out.tech && byteRate) out.tech.duration = (size || (fileSize - p - 8)) / byteRate;
      break;
    } else if (id === 'LIST' && p + 12 <= b.length && String.fromCharCode(b[p + 8], b[p + 9], b[p + 10], b[p + 11]) === 'INFO') {
      let q = p + 12;
      const map = { INAM: 'title', IART: 'artist', IPRD: 'album', ICRD: 'year', IGNR: 'genre', ITRK: 'track', IPRT: 'track', ICMT: 'comment' };
      while (q + 8 <= p + 8 + size && q + 8 <= b.length) {
        const k = String.fromCharCode(b[q], b[q + 1], b[q + 2], b[q + 3]);
        const n = dv.getUint32(q + 4, true);
        if (map[k]) out[map[k]] = new TextDecoder('utf-8').decode(b.subarray(q + 8, q + 8 + n)).replace(/\0+$/, '').trim();
        q += 8 + n + (n & 1);
      }
    }
    p += 8 + size + (size & 1);
  }
  if (out.year) out.year = out.year.slice(0, 4);
  return out;
}

// MP3: primeiro quadro após a tag (taxa, canais) e cabeçalho Xing/VBRI/LAME para a duração.
const MP3_BR = { V1L3: [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320], V2L3: [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160] };
function parseMp3Tech(b, start, fileSize) {
  for (let i = start; i + 4 < b.length && i < start + 65536; i++) {
    if (b[i] !== 0xff || (b[i + 1] & 0xe0) !== 0xe0) continue;
    const verBits = (b[i + 1] >> 3) & 3, layer = (b[i + 1] >> 1) & 3;
    const brIdx = b[i + 2] >> 4, srIdx = (b[i + 2] >> 2) & 3;
    if (verBits === 1 || layer !== 1 || brIdx === 0 || brIdx === 15 || srIdx === 3) continue;
    const v1 = verBits === 3;
    const sr = [[44100, 48000, 32000], [22050, 24000, 16000], [11025, 12000, 8000]][verBits === 3 ? 0 : verBits === 2 ? 1 : 2][srIdx];
    const br = (v1 ? MP3_BR.V1L3 : MP3_BR.V2L3)[brIdx];
    const mono = (b[i + 3] >> 6) === 3;
    const spf = v1 ? 1152 : 576;
    const side = v1 ? (mono ? 17 : 32) : (mono ? 9 : 17);
    const x = i + 4 + side;
    const tag = String.fromCharCode(b[x], b[x + 1], b[x + 2], b[x + 3]);
    let duration = 0, vbr = false, bitrate = br;
    if ((tag === 'Xing' || tag === 'Info') && x + 12 < b.length) {
      const flags = (b[x + 4] << 24) | (b[x + 5] << 16) | (b[x + 6] << 8) | b[x + 7];
      if (flags & 1) {
        const frames = ((b[x + 8] << 24) | (b[x + 9] << 16) | (b[x + 10] << 8) | b[x + 11]) >>> 0;
        duration = (frames * spf) / sr;
        vbr = tag === 'Xing';
        if (duration > 0 && fileSize) bitrate = Math.round(((fileSize - start) * 8) / duration / 1000);
      }
    }
    if (!duration && fileSize && br) duration = ((fileSize - start) * 8) / (br * 1000);
    return { codec: 'MP3', lossless: false, sampleRate: sr, channels: mono ? 1 : 2, bitDepth: 0, bitrate, vbr, duration };
  }
  return null;
}

function parseOgg(b) {
  if (b.length < 64 || String.fromCharCode(b[0], b[1], b[2], b[3]) !== 'OggS') return null;
  const out = {};
  const hay = new TextDecoder('latin1').decode(b.subarray(0, Math.min(b.length, 200000)));
  const op = hay.indexOf('OpusHead');
  const vb = hay.indexOf('\x01vorbis');
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  if (op >= 0) out.tech = { codec: 'Opus', lossless: false, channels: b[op + 9], sampleRate: dv.getUint32(op + 12, true) || 48000, bitDepth: 0 };
  else if (vb >= 0) out.tech = { codec: 'Vorbis', lossless: false, channels: b[vb + 11], sampleRate: dv.getUint32(vb + 12, true), bitDepth: 0, bitrate: Math.round(dv.getInt32(vb + 20, true) / 1000) || 0 };
  const ct = hay.indexOf('OpusTags');
  const cv = hay.indexOf('\x03vorbis');
  if (ct >= 0) vorbisComments(b, ct + 8, b.length - ct - 8, out);
  else if (cv >= 0) vorbisComments(b, cv + 7, b.length - cv - 7, out);
  return out;
}

// Lê tags e dados técnicos do começo do arquivo. Devolve também quantos bytes faltam
// ler quando a tag é maior que o pedaço (capas grandes) ou quando o MP4 guarda o índice no fim.
export function parseAudioBytes(bytes, fileSize = 0, tail = null) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || []);
  let out = parseFlac(b) || parseMP4(b) || parseWav(b, fileSize) || parseOgg(b);
  if (out && tail && out._tailOffset !== undefined) {
    const t2 = parseMP4(tail instanceof Uint8Array ? tail : new Uint8Array(tail), { noFtyp: true });
    out = { ...out, ...t2, tech: { ...(out.tech || {}), ...(t2.tech || {}) } };
    delete out._tailOffset;
  }
  if (!out) {
    const id3 = parseID3v2(b);
    out = id3 || {};
    const start = id3?._tagEnd || 0;
    if (start + 4 <= b.length) {
      const tech = parseMp3Tech(b, start, fileSize);
      if (tech) out.tech = tech;
      else if (b.length > start + 12 && String.fromCharCode(b[start], b[start + 1], b[start + 2], b[start + 3]) === 'fLaC') {
        const fl = parseFlac(b.subarray(start));
        if (fl) out = { ...fl, ...Object.fromEntries(Object.entries(out).filter(([, v]) => v)) };
      }
    } else if (id3) out._need = start + 8192;
  }
  if (out.tech && !out.tech.bitrate && out.tech.duration && fileSize) out.tech.bitrate = Math.round((fileSize * 8) / out.tech.duration / 1000);
  return out;
}

// Extrai metadados de um arquivo de áudio (com fallback inteligente pelo nome e pelas pastas pai).
const GENERIC_DIRS = new Set(['music', 'musicas', 'músicas', 'downloads', 'download', 'audio', 'áudio', 'desktop', 'documents', 'documentos', 'home', 'users', 'user', 'storage', 'emulated', '0', 'sdcard', 'media']);

export function inferFromPath(filePath = '') {
  const parts = String(filePath || '').replace(/\\/g, '/').split('/').filter(Boolean);
  if (parts.length < 2) return { artist: '', album: '', folder: '' };
  const folder = parts[parts.length - 2] || '';
  const parent = parts.length >= 3 ? parts[parts.length - 3] : '';
  const cleanDir = (d) => (d && !GENERIC_DIRS.has(d.toLowerCase()) ? d.replace(/^\(\d{4}\)\s*/, '').trim() : '');
  const f1 = cleanDir(folder);
  const f2 = cleanDir(parent);
  if (f1.includes(' - ')) {
    const [a, al] = f1.split(' - ');
    return { artist: a.trim(), album: al.trim(), folder: f1 };
  }
  if (f2 && f1) return { artist: f2, album: f1, folder: f1 };
  return { artist: f1, album: '', folder: f1 };
}

export function normText(s) {
  return String(s || '')
    .toLowerCase()
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/\([^)]*\)|\[[^\]]*\]/g, ' ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function tokenOverlap(a, b) {
  const ta = new Set(normText(a).split(' ').filter((w) => w.length > 1));
  const tb = new Set(normText(b).split(' ').filter((w) => w.length > 1));
  if (!ta.size || !tb.size) return 0;
  let hit = 0;
  for (const w of ta) if (tb.has(w)) hit++;
  return hit / Math.max(ta.size, tb.size);
}

// Pontua correspondência (0..100) entre a música local e um candidato da internet (título + artista + duração).
export function scoreTrackMatch(local, cand) {
  const tLocal = normText(local.title);
  const tCand = normText(cand.title);
  if (!tLocal || !tCand) return 0;
  let titleScore = 0;
  if (tLocal === tCand) titleScore = 55;
  else if (tCand.includes(tLocal) || tLocal.includes(tCand)) titleScore = 44;
  else titleScore = Math.round(tokenOverlap(tLocal, tCand) * 45);
  if (titleScore < 20) return 0;

  let artistScore = 0;
  const aLocal = normText(local.artist);
  const aCand = normText(cand.artist);
  if (aLocal) {
    if (aLocal === aCand) artistScore = 35;
    else if (aCand.includes(aLocal) || aLocal.includes(aCand)) artistScore = 28;
    else {
      const ov = tokenOverlap(aLocal, aCand);
      if (ov < 0.34) return 0; // Artista totalmente diferente -> rejeita!
      artistScore = Math.round(ov * 30);
    }
  } else {
    artistScore = 10;
  }

  let durScore = 0;
  if (local.duration > 10 && cand.duration > 10) {
    const diff = Math.abs(local.duration - cand.duration);
    if (diff <= 4) durScore = 10;
    else if (diff <= 10) durScore = 6;
    else if (diff > 35) durScore = -18;
  }
  return Math.max(0, titleScore + artistScore + durScore);
}

// ---------- Cifras: extração de páginas públicas ----------
export function decodeEntities(str) {
  return String(str || '')
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&nbsp;/g, ' ').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
}

function htmlBlockToText(block) {
  return decodeEntities(String(block || '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|h\d)>/gi, '\n')
    .replace(/<[^>]+>/g, ''))
    .replace(/\r/g, '')
    .replace(/[ \t]+$/gm, '')
    .replace(/\n{4,}/g, '\n\n\n')
    .trim();
}

// Formato de tablaturas com marcações [ch]C[/ch] e [tab]…[/tab].
export function cleanBracketChords(text) {
  return String(text || '')
    .replace(/\[ch\]([^[]*)\[\/ch\]/g, '$1')
    .replace(/\[\/?tab\]/g, '')
    .replace(/\r/g, '')
    .trim();
}

export function chordSheetScore(text) {
  const lines = String(text || '').split('\n');
  const chordLines = lines.filter((l) => isChordLine(l)).length;
  return chordLines * 100 + Math.min(lines.length, 200);
}

// Extrai cifra/tablatura limpa de HTML (vários formatos de sites de cifras).
export function extractChordsFromHTML(html) {
  const s = String(html || '');
  const cands = [];
  // Dados embutidos em JSON (sites que montam a cifra em JavaScript).
  const store = /class="js-store"[^>]*data-content="([^"]+)"/.exec(s);
  if (store) {
    try {
      const data = JSON.parse(decodeEntities(store[1]));
      const c = data?.store?.page?.data?.tab_view?.wiki_tab?.content;
      if (c) cands.push(cleanBracketChords(c));
    } catch { /* segue */ }
  }
  for (const m of s.matchAll(/"content"\s*:\s*"((?:[^"\\]|\\.){80,})"/g)) {
    try {
      const txt = JSON.parse(`"${m[1]}"`);
      if (/\[ch\]/.test(txt)) cands.push(cleanBracketChords(txt));
    } catch { /* segue */ }
  }
  for (const m of s.matchAll(/<pre[^>]*>([\s\S]*?)<\/pre>/gi)) cands.push(htmlBlockToText(m[1]));
  // Alguns sites usam <div class="cifra"> com <b> nos acordes.
  for (const m of s.matchAll(/<div[^>]+class="[^"]*(?:cifra|chord-sheet|chordpro|letra-cifra)[^"]*"[^>]*>([\s\S]{80,}?)<\/div>\s*<\/div>/gi)) cands.push(htmlBlockToText(m[1]));
  const good = cands.map((c) => c.trim()).filter((c) => c.length > 40 && c.split('\n').some((l) => isChordLine(l)));
  if (!good.length) return '';
  good.sort((a, b) => chordSheetScore(b) - chordSheetScore(a));
  return good[0];
}

// Sites conhecidos que publicam cifras em texto (os demais aparecem depois na lista).
export const CHORD_TEXT_HOSTS = ['cifraclub.com.br', 'cifras.com.br', 'bananacifras.com', 'e-chords.com', 'ultimate-guitar.com', 'tabs.ultimate-guitar.com', 'cifrasclub.com.br', 'superpartituras.com.br', 'chordie.com', 'guitaretab.com', 'azchords.com', 'letras.mus.br'];
export const CHORD_AUDIO_HOSTS = ['chordify.net', 'chordu.com', 'youtube.com', 'spotify.com'];

export function slugify(str) {
  return String(str || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/&/g, 'e').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}

// Endereços diretos prováveis (artista/música) para sites de cifra com URL previsível.
export function directChordURLs(artist, title) {
  const a = slugify(artist), tt = slugify(String(title || '').replace(/\([^)]*\)|\[[^\]]*\]/g, ''));
  if (!a || !tt) return [];
  return [
    { url: `https://www.cifraclub.com.br/${a}/${tt}/`, host: 'cifraclub.com.br' },
    { url: `https://www.cifras.com.br/cifra/${a}/${tt}`, host: 'cifras.com.br' },
  ];
}

export function rankChordResults(results) {
  const rank = (r) => {
    const host = String(r.host || '').replace(/^www\./, '');
    if (CHORD_AUDIO_HOSTS.some((x) => host.endsWith(x))) return 2;
    if (CHORD_TEXT_HOSTS.some((x) => host.endsWith(x))) return 0;
    return 1;
  };
  return [...results].map((r, i) => ({ ...r, textSite: rank(r) === 0, audioOnly: rank(r) === 2, _i: i }))
    .sort((a, b) => rank(a) - rank(b) || a._i - b._i);
}

// Onde ler o restante quando o começo do arquivo não basta (null = nada mais a ler).
export function metaNeedsMore(bytes, fileSize = 0) {
  if (!bytes) return null;
  const out = parseAudioBytes(bytes, fileSize);
  if (out._tailOffset !== undefined && out._tailOffset < fileSize) return { tailOffset: out._tailOffset };
  if (out._need && out._need > bytes.length) return { head: Math.min(out._need, 16 * 1024 * 1024) };
  return null;
}

export function readAudioMeta(bytes, fileName = '', filePath = '', fileSize = 0, tail = null) {
  const parsed = bytes ? parseAudioBytes(bytes, fileSize, tail) : {};
  const stem = String(fileName || '').replace(/\.[^.]+$/, '').replace(/^\d+\s*[-._)\s]+/, '').trim();
  const inferred = inferFromPath(filePath);
  const fromTags = !!(parsed.title || parsed.artist || parsed.album);
  if (!parsed.title) {
    const dash = stem.indexOf(' - ');
    if (dash > 0) {
      parsed.artist = parsed.artist || stem.slice(0, dash).trim();
      parsed.title = stem.slice(dash + 3).trim();
    } else {
      parsed.title = stem || fileName;
    }
  }
  const trackFromName = /^(\d{1,3})\s*[-._)\s]/.exec(String(fileName || ''))?.[1] || '';
  return {
    title: parsed.title || stem || fileName,
    artist: parsed.artist || inferred.artist || '',
    album: parsed.album || inferred.album || '',
    albumArtist: parsed.albumArtist || '',
    year: parsed.year || '',
    genre: parsed.genre || '',
    track: String(parsed.track || trackFromName || '').replace(/\/.*$/, ''),
    trackTotal: parsed.trackTotal || (String(parsed.track || '').includes('/') ? String(parsed.track).split('/')[1] : ''),
    disc: String(parsed.disc || '').replace(/\/.*$/, ''),
    composer: parsed.composer || '',
    comment: parsed.comment || '',
    cover: parsed.cover || '',
    lyrics: parsed.lyrics || '',
    rg: (parsed.rgTrack !== undefined || parsed.rgAlbum !== undefined) ? { track: parsed.rgTrack, album: parsed.rgAlbum, trackPeak: parsed.rgTrackPeak, albumPeak: parsed.rgAlbumPeak } : null,
    tech: parsed.tech || null,
    fromTags,
  };
}

// Qualidade resumida para badges e filtros.
export function qualityOf(tech, ext = '') {
  const e = String(ext || '').toLowerCase();
  const lossless = tech?.lossless ?? ['flac', 'wav', 'aiff', 'aif', 'alac', 'ape', 'wv'].includes(e);
  const sr = tech?.sampleRate || 0, bits = tech?.bitDepth || 0;
  const hires = lossless && (sr > 48000 || bits > 16);
  let label = (tech?.codec || e || '').toUpperCase();
  if (lossless && bits && sr) label = `${label} ${bits}/${sr % 1000 ? (sr / 1000).toFixed(1) : sr / 1000}`;
  else if (!lossless && tech?.bitrate) label = `${label} ${tech.bitrate}k`;
  const score = hires ? 3 : lossless ? 2 : (tech?.bitrate || 0) >= 256 ? 1 : 0;
  return { lossless, hires, label: label.trim(), score };
}

// ---------- Parser de Letras Sincronizadas (LRC) ----------
export function parseLRC(text) {
  if (!text) return [];
  const lines = [];
  const re = /\[(\d{1,2}):(\d{2})(?:[.:](\d{1,3}))?\]/g;
  for (const raw of String(text).split(/\r?\n/)) {
    const stamps = [];
    let m;
    re.lastIndex = 0;
    while ((m = re.exec(raw))) {
      const min = parseInt(m[1], 10) || 0;
      const sec = parseInt(m[2], 10) || 0;
      const msStr = (m[3] || '0').padEnd(3, '0').slice(0, 3);
      stamps.push(min * 60 + sec + parseInt(msStr, 10) / 1000);
    }
    const lyric = raw.replace(re, '').trim();
    if (stamps.length && lyric) {
      for (const time of stamps) lines.push({ time, text: lyric });
    }
  }
  return lines.sort((a, b) => a.time - b.time);
}

// ---------- Dicionário de Acordes (Cifra Club) + Transposição ----------
const NOTES_SHARP = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const FLAT_TO_SHARP = { Db: 'C#', Eb: 'D#', Gb: 'F#', Ab: 'G#', Bb: 'A#' };

const CHORD_CORE = String.raw`[A-G](?:#|b)?(?:maj|min|mi|m|dim|aug|sus|add|º|°|ø|\+)?(?:\d{1,2}M?)?(?:(?:sus|add|maj)?(?:[#b+-]?\d{1,2})|M|\+)*(?:\((?:[#b+-]?\d{1,2}M?[,/ ]?)+\))?(?:\/[A-G](?:#|b)?)?`;
export const CHORD_RE = new RegExp(`(?<![\\w#])(${CHORD_CORE})(?![\\w#(])`, 'g');
const CHORD_TOKEN_RE = new RegExp(`^${CHORD_CORE}$`);

// Posições das 6 cordas (E A D G B e): -1 = abafada (X), 0 = solta (O), >0 = casa.
export const CHORD_DB = {
  C: [-1, 3, 2, 0, 1, 0], Cm: [-1, 3, 5, 5, 4, 3], C7: [-1, 3, 2, 3, 1, 0], C7M: [-1, 3, 2, 0, 0, 0], Cmaj7: [-1, 3, 2, 0, 0, 0], Cadd9: [-1, 3, 2, 0, 3, 0],
  'C#': [-1, 4, 6, 6, 6, 4], 'C#m': [-1, 4, 6, 6, 5, 4], 'C#m7': [-1, 4, 6, 4, 5, 4],
  D: [-1, -1, 0, 2, 3, 2], Dm: [-1, -1, 0, 2, 3, 1], D7: [-1, -1, 0, 2, 1, 2], Dm7: [-1, -1, 0, 2, 1, 1], D7M: [-1, -1, 0, 2, 2, 2], Dsus4: [-1, -1, 0, 2, 3, 3],
  'D#': [-1, 6, 8, 8, 8, 6], 'D#m': [-1, 6, 8, 8, 7, 6],
  E: [0, 2, 2, 1, 0, 0], Em: [0, 2, 2, 0, 0, 0], E7: [0, 2, 0, 1, 0, 0], Em7: [0, 2, 2, 0, 3, 0], E7M: [0, 2, 1, 1, 0, 0],
  F: [1, 3, 3, 2, 1, 1], Fm: [1, 3, 3, 1, 1, 1], F7: [1, 3, 1, 2, 1, 1], F7M: [-1, -1, 3, 2, 1, 0], Fmaj7: [-1, -1, 3, 2, 1, 0],
  'F#': [2, 4, 4, 3, 2, 2], 'F#m': [2, 4, 4, 2, 2, 2], 'F#m7': [2, 4, 2, 2, 2, 2], 'F#7': [2, 4, 2, 3, 2, 2],
  G: [3, 2, 0, 0, 0, 3], Gm: [3, 5, 5, 3, 3, 3], G7: [3, 2, 0, 0, 0, 1], G7M: [3, 2, 0, 0, 0, 2],
  'G#': [4, 6, 6, 5, 4, 4], 'G#m': [4, 6, 6, 4, 4, 4], 'G#m7': [4, 6, 4, 4, 4, 4],
  A: [-1, 0, 2, 2, 2, 0], Am: [-1, 0, 2, 2, 1, 0], A7: [-1, 0, 2, 0, 2, 0], Am7: [-1, 0, 2, 0, 1, 0], A7M: [-1, 0, 2, 1, 2, 0], Asus4: [-1, 0, 2, 2, 3, 0],
  'A#': [-1, 1, 3, 3, 3, 1], 'A#m': [-1, 1, 3, 3, 2, 1],
  B: [-1, 2, 4, 4, 4, 2], Bm: [-1, 2, 4, 4, 3, 2], B7: [-1, 2, 1, 2, 0, 2], Bm7: [-1, 2, 4, 2, 3, 2],
};

function normNote(n) { return FLAT_TO_SHARP[n] || n; }

export function transposeChord(chord, semis) {
  if (!semis) return chord;
  return chord.replace(/[A-G](?:#|b)?/g, (note) => {
    const idx = NOTES_SHARP.indexOf(normNote(note));
    if (idx < 0) return note;
    return NOTES_SHARP[(idx + semis % 12 + 12) % 12];
  });
}

export function isChordLine(line) {
  const tokens = line.trim().split(/\s+/).filter(Boolean);
  if (!tokens.length) return false;
  let hits = 0;
  for (const tk of tokens) {
    if (CHORD_TOKEN_RE.test(tk)) hits++;
  }
  return hits > 0 && hits / tokens.length >= 0.6;
}

export function transposeChordSheet(text, semis) {
  if (!semis) return text;
  return String(text || '').split(/\r?\n/).map((line) => (isChordLine(line) ? line.replace(CHORD_RE, (c) => transposeChord(c, semis)) : line)).join('\n');
}

export function lookupChord(name) {
  const base = String(name || '').split('/')[0];
  const m = /^([A-G](?:#|b)?)(.*)$/.exec(base);
  if (!m) return null;
  const key = `${normNote(m[1])}${m[2]}`;
  return CHORD_DB[key] || CHORD_DB[normNote(m[1]) + (m[2].startsWith('m') && !m[2].startsWith('maj') ? 'm' : '')] || CHORD_DB[normNote(m[1])] || null;
}

export function chordSVG(name) {
  const frets = lookupChord(name);
  if (!frets) return '';
  const active = frets.filter((f) => f > 0);
  const minF = active.length ? Math.min(...active) : 1;
  const maxF = active.length ? Math.max(...active) : 4;
  const baseFret = maxF > 4 ? minF : 1;
  let svg = `<svg viewBox="0 0 110 126" width="110" height="126" xmlns="http://www.w3.org/2000/svg" class="chord-svg">`;
  svg += `<text x="55" y="15" text-anchor="middle" fill="currentColor" font-size="13" font-weight="800">${name}</text>`;
  if (baseFret > 1) svg += `<text x="8" y="44" fill="currentColor" font-size="10" opacity="0.7">${baseFret}ª</text>`;
  else svg += `<line x1="20" y1="30" x2="95" y2="30" stroke="currentColor" stroke-width="3"/>`;
  for (let f = 0; f <= 4; f++) svg += `<line x1="20" y1="${30 + f * 20}" x2="95" y2="${30 + f * 20}" stroke="currentColor" stroke-opacity="0.35" stroke-width="1"/>`;
  for (let s = 0; s < 6; s++) {
    const x = 20 + s * 15;
    svg += `<line x1="${x}" y1="30" x2="${x}" y2="110" stroke="currentColor" stroke-opacity="0.55" stroke-width="1"/>`;
    const v = frets[s];
    if (v === -1) svg += `<text x="${x}" y="26" text-anchor="middle" fill="currentColor" font-size="9" opacity="0.6">×</text>`;
    else if (v === 0) svg += `<circle cx="${x}" cy="23" r="3" fill="none" stroke="currentColor" stroke-width="1.2"/>`;
    else {
      const rel = v - baseFret + 1;
      if (rel >= 1 && rel <= 4) svg += `<circle cx="${x}" cy="${30 + (rel - 0.5) * 20}" r="5.5" fill="var(--accent, #4dabf7)"/>`;
    }
  }
  svg += `</svg>`;
  return svg;
}
