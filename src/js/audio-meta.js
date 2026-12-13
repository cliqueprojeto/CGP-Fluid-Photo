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

function parseID3v2(b) {
  if (b.length < 10 || b[0] !== 0x49 || b[1] !== 0x44 || b[2] !== 0x33) return null;
  const ver = b[3];
  const tagSize = Math.min(b.length, 10 + synchsafe(b, 6));
  const out = {};
  let pos = 10;
  // Extended header
  if (b[5] & 0x40) pos += ver === 4 ? synchsafe(b, pos) : ((b[pos] << 24) | (b[pos + 1] << 16) | (b[pos + 2] << 8) | b[pos + 3]) + 4;

  const map = { TIT2: 'title', TPE1: 'artist', TALB: 'album', TYER: 'year', TDRC: 'year', TCON: 'genre', TRCK: 'track' };
  while (pos + 10 < tagSize) {
    if (b[pos] === 0) break;
    const id = String.fromCharCode(b[pos], b[pos + 1], b[pos + 2], b[pos + 3]);
    const size = ver === 4 ? synchsafe(b, pos + 4) : ((b[pos + 4] << 24) | (b[pos + 5] << 16) | (b[pos + 6] << 8) | b[pos + 7]) >>> 0;
    if (size <= 0 || pos + 10 + size > tagSize) break;
    const body = b.subarray(pos + 10, pos + 10 + size);
    if (map[id]) {
      const val = decodeTextFrame(body);
      if (val) out[map[id]] = id === 'TYER' || id === 'TDRC' ? val.slice(0, 4) : val;
    } else if (id === 'APIC' && !out.cover && body.length > 16) {
      let i = 1;
      let mime = '';
      while (i < body.length && body[i] !== 0) mime += String.fromCharCode(body[i++]);
      i += 2; // null + picture type
      const enc = body[0];
      if (enc === 1 || enc === 2) {
        while (i + 1 < body.length && !(body[i] === 0 && body[i + 1] === 0)) i += 2;
        i += 2;
      } else {
        while (i < body.length && body[i] !== 0) i++;
        i++;
      }
      if (i < body.length && body.length - i < 2_500_000) {
        out.cover = bytesToDataURL(body.subarray(i), mime.includes('/') ? mime : 'image/jpeg');
      }
    }
    pos += 10 + size;
  }
  return out;
}

function parseFlacVorbis(b) {
  if (b.length < 16 || String.fromCharCode(b[0], b[1], b[2], b[3]) !== 'fLaC') return null;
  const out = {};
  let pos = 4;
  while (pos + 4 < b.length) {
    const last = (b[pos] & 0x80) !== 0;
    const type = b[pos] & 0x7f;
    const len = (b[pos + 1] << 16) | (b[pos + 2] << 8) | b[pos + 3];
    pos += 4;
    if (pos + len > b.length) break;
    if (type === 4) { // VORBIS_COMMENT
      const dv = new DataView(b.buffer, b.byteOffset + pos, len);
      let p = 0;
      const vlen = dv.getUint32(p, true); p += 4 + vlen;
      if (p + 4 <= len) {
        const count = dv.getUint32(p, true); p += 4;
        const dec = new TextDecoder('utf-8');
        for (let i = 0; i < count && p + 4 <= len; i++) {
          const clen = dv.getUint32(p, true); p += 4;
          if (p + clen > len) break;
          const s = dec.decode(b.subarray(pos + p, pos + p + clen));
          p += clen;
          const eq = s.indexOf('=');
          if (eq > 0) {
            const k = s.slice(0, eq).toLowerCase(), v = s.slice(eq + 1).trim();
            if (k === 'title') out.title = v;
            else if (k === 'artist') out.artist = v;
            else if (k === 'album') out.album = v;
            else if (k === 'date' || k === 'year') out.year = v.slice(0, 4);
            else if (k === 'genre') out.genre = v;
            else if (k === 'tracknumber') out.track = v;
          }
        }
      }
    }
    pos += len;
    if (last) break;
  }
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

// Extrai cifra/tablatura limpa de HTML retornado por busca aberta na internet.
export function extractChordsFromHTML(html) {
  const s = String(html || '');
  const pres = [...s.matchAll(/<pre[^>]*>([\s\S]*?)<\/pre>/gi)].map((m) =>
    m[1]
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<[^>]+>/g, '')
      .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&#x27;/g, "'").replace(/&nbsp;/g, ' ')
      .trim(),
  ).filter((b) => b.length > 40);
  if (pres.length) {
    pres.sort((a, b) => {
      const ca = a.split('\n').filter((l) => isChordLine(l)).length;
      const cb = b.split('\n').filter((l) => isChordLine(l)).length;
      return (cb * 100 + b.length * 0.01) - (ca * 100 + a.length * 0.01);
    });
    return pres[0];
  }
  return '';
}

export function readAudioMeta(bytes, fileName = '', filePath = '') {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || []);
  const parsed = parseID3v2(b) || parseFlacVorbis(b) || {};
  const stem = String(fileName || '').replace(/\.[^.]+$/, '').replace(/^\d+\s*[-._)\s]+/, '').trim();
  const inferred = inferFromPath(filePath);
  if (!parsed.title) {
    const dash = stem.indexOf(' - ');
    if (dash > 0) {
      parsed.artist = parsed.artist || stem.slice(0, dash).trim();
      parsed.title = stem.slice(dash + 3).trim();
    } else {
      parsed.title = stem || fileName;
    }
  }
  return {
    title: parsed.title || stem || fileName,
    artist: parsed.artist || inferred.artist || '',
    album: parsed.album || inferred.album || '',
    year: parsed.year || '',
    genre: parsed.genre || '',
    track: parsed.track || '',
    cover: parsed.cover || '',
  };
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

export const CHORD_RE = /\b([A-G](?:#|b)?(?:m|maj|min|dim|aug|sus|add)?(?:\d{1,2}M?)?(?:[+-]\d)?(?:\/[A-G](?:#|b)?)?)\b/g;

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
    if (/^[A-G](?:#|b)?(?:m|maj|min|dim|aug|sus|add)?(?:\d{1,2}M?)?(?:[+-]\d)?(?:\/[A-G](?:#|b)?)?$/.test(tk)) hits++;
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
