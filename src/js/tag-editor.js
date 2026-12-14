// Editor de tags, busca de álbum na internet, renomeador e diagnóstico de metadados.
// Regras de segurança: nada é alterado sem o usuário ver e confirmar; a busca na internet
// mostra a correspondência faixa a faixa antes de aplicar; as tags podem ser gravadas dentro
// dos arquivos (sem recomprimir o áudio) e as originais podem ser restauradas.
import * as M from './music.js';
import * as TW from './tag-writer.js';
import { discOrder, albumKey } from './music-library.js';
import { normText, qualityOf } from './audio-meta.js';
import { fmtDuration } from './media.js';
import * as Lib from './library.js';
import { t } from './i18n.js';
import { h, iconEl, iconBtn, btn, modal, field, toast, busy, segmented } from './ui.js';

const P = () => window.prisma;
const extOf = (n) => String(n || '').split('.').pop().toLowerCase();
const FIELDS = ['title', 'artist', 'albumArtist', 'album', 'year', 'genre', 'track', 'trackTotal', 'disc', 'composer', 'comment'];
const SMALL_WORDS = new Set(['a', 'o', 'as', 'os', 'e', 'de', 'da', 'do', 'das', 'dos', 'em', 'no', 'na', 'nos', 'nas', 'um', 'uma', 'por', 'pra', 'para', 'com', 'the', 'of', 'and', 'in', 'on', 'at', 'to', 'for', 'el', 'la', 'los', 'las', 'y', 'del', 'en']);

// ---------- Utilidades de texto ----------
export function titleCase(s) {
  return String(s || '').toLocaleLowerCase().replace(/(^|[\s([{"“'/-])([\p{L}\p{N}][\p{L}\p{N}'’]*)/gu, (m0, pre, word, off) => {
    if (off > 0 && SMALL_WORDS.has(word)) return pre + word;
    if (/^(ii|iii|iv|vi|vii|viii|ix|xi|dj|mc|tv|usa|uk)$/i.test(word)) return pre + word.toUpperCase();
    return pre + word.charAt(0).toLocaleUpperCase() + word.slice(1);
  });
}
const MOJIBAKE_RE = /Ã[\u0080-\u00bf¡-ÿ]|â€|Â[\u00a0-\u00bf]/;
export function fixMojibake(s) {
  const str = String(s || '');
  if (!MOJIBAKE_RE.test(str)) return str;
  try {
    const bytes = Uint8Array.from([...str].map((c) => c.charCodeAt(0) & 0xff));
    const out = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    return out;
  } catch { return str; }
}
const JUNK_RE = /\s*([([]\s*(official\s*(music\s*)?video|video\s*oficial|clipe\s*oficial|official\s*audio|audio\s*oficial|lyrics?|letra|hd|hq|4k|1080p|720p|visualizer|legendado|ao\s*vivo\s*oficial)\s*[)\]])|\s*[-|–]\s*(www\.)?[a-z0-9-]+\.(com|net|org|br|me|info)(\.br)?\b.*$|\s*(www\.)[^\s]+/gi;
export function stripJunk(s) { return String(s || '').replace(JUNK_RE, '').replace(/\s{2,}/g, ' ').replace(/^[\s\-_.]+|[\s\-_.]+$/g, '').trim(); }
const hasJunk = (s) => { JUNK_RE.lastIndex = 0; const r = JUNK_RE.test(String(s || '')); JUNK_RE.lastIndex = 0; return r; };
const badCase = (s) => { const str = String(s || ''); const letters = str.replace(/[^\p{L}]/gu, ''); return letters.length > 3 && (letters === letters.toUpperCase() || letters === letters.toLowerCase()); };

// ---------- Capa ----------
async function bytesFromSrc(src) {
  if (!src) return null;
  if (src.startsWith('data:')) {
    const b64 = src.slice(src.indexOf(',') + 1);
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  if (/^https:/.test(src) && P().fetchBytes) {
    const r = await P().fetchBytes(src).catch(() => null);
    if (r?.ok && r.bytes) return new Uint8Array(r.bytes);
  }
  try { const r = await fetch(src); return r.ok ? new Uint8Array(await r.arrayBuffer()) : null; } catch { return null; }
}
async function thumbFromBytes(bytes) {
  const url = URL.createObjectURL(new Blob([bytes]));
  try {
    const img = await new Promise((res, rej) => { const im = new Image(); im.onload = () => res(im); im.onerror = rej; im.src = url; });
    const s = Math.min(1, 360 / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement('canvas');
    c.width = Math.round(img.naturalWidth * s); c.height = Math.round(img.naturalHeight * s);
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', 0.86);
  } finally { URL.revokeObjectURL(url); }
}
// JPEG de até 1200 px para gravar no arquivo (capas enormes deixam o arquivo pesado).
async function normalizeCover(bytes) {
  const url = URL.createObjectURL(new Blob([bytes]));
  try {
    const img = await new Promise((res, rej) => { const im = new Image(); im.onload = () => res(im); im.onerror = rej; im.src = url; });
    if (Math.max(img.naturalWidth, img.naturalHeight) <= 1200 && bytes[0] === 0xff && bytes[1] === 0xd8) return bytes;
    const s = Math.min(1, 1200 / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement('canvas');
    c.width = Math.round(img.naturalWidth * s); c.height = Math.round(img.naturalHeight * s);
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.92));
    return new Uint8Array(await blob.arrayBuffer());
  } catch { return bytes; } finally { URL.revokeObjectURL(url); }
}

let canWriteCache = null;
export async function canWriteTags() {
  if (canWriteCache !== null) return canWriteCache;
  try { canWriteCache = !!(P().tags?.canWrite && await P().tags.canWrite()); } catch { canWriteCache = false; }
  // Sem o conversor (ex.: Android): MP3 e FLAC são gravados direto pelo app.
  if (!canWriteCache && P().fs?.write && P().fs?.read) canWriteCache = 'js';
  return canWriteCache;
}
// Grava as tags no próprio arquivo sem programas externos (MP3/FLAC).
async function writeTagsJS(path, tags, opts) {
  if (!TW.canWriteJS(path)) return { ok: false, reason: 'format' };
  const bytes = await P().fs.read(path);
  const out = TW.writeTagsBytes(path, bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes), tags, opts);
  if (!out) return { ok: false, reason: 'format' };
  const dest = await P().fs.write(path, out);
  // No Android, um local sem permissão de escrita vira cópia em outra pasta: não conta como gravado.
  return { ok: dest == null || dest === true || dest === path, js: true };
}

/**
 * Aplica alterações. changes: [{ item, patch }]. cover: { bytes } | { remove: true } | null.
 * Grava nos arquivos quando writeFiles; sempre atualiza a biblioteca.
 */
export async function applyChanges(changes, { writeFiles = false, cover = null, label = t('tag_saving') } = {}) {
  const list = changes.filter((c) => Object.keys(c.patch).length || cover);
  if (!list.length) return { saved: 0, failed: 0 };
  const b = busy(label, '', {});
  let saved = 0, failed = 0;
  let coverBytes = null, coverThumb = null;
  try {
    if (cover?.bytes) { coverBytes = await normalizeCover(cover.bytes); coverThumb = await thumbFromBytes(coverBytes); }
    for (let i = 0; i < list.length; i++) {
      const { item, patch } = list[i];
      const full = { ...patch };
      // título/artista/álbum preenchidos passam a contar como tags de verdade (somem do diagnóstico)
      if (['title', 'artist', 'album'].some((k) => patch[k])) full.fromTags = true;
      if (coverThumb) full.cover = coverThumb;
      if (cover?.remove) full.cover = '';
      let wrote = false;
      if (writeFiles) {
        const cur = { ...M.trackMeta(item), ...patch };
        const tags = {};
        for (const k of ['title', 'artist', 'albumArtist', 'album', 'year', 'genre', 'composer', 'comment']) if (k in patch) tags[k] = patch[k] ?? '';
        if ('track' in patch || 'trackTotal' in patch) tags.track = cur.track ? `${parseInt(cur.track, 10) || cur.track}${cur.trackTotal ? `/${cur.trackTotal}` : ''}` : '';
        if ('disc' in patch) tags.disc = cur.disc || '';
        const wopts = { coverBytes: coverBytes || undefined, removeCover: !!cover?.remove, keepMtime: true };
        try {
          if (P().tags?.write) {
            const r = await P().tags.write(item.path, tags, wopts);
            wrote = !!r?.ok;
            if (!wrote) console.warn('tags', item.path, r);
          }
        } catch (err) { console.warn('tags', err); }
        if (!wrote) {
          try { wrote = !!(await writeTagsJS(item.path, tags, wopts))?.ok; } catch (err) { console.warn('tags js', err); }
        }
        if (!wrote) failed++;
      }
      M.setTrackMeta(item.path, full, { persistOverride: !wrote });
      if (wrote) { const cur = M.musicDB().musicMeta[item.path]; if (cur) cur._overrides = null; }
      saved++;
      b.progress((i + 1) / list.length);
    }
  } finally {
    b.done();
    Lib.saveLib();
  }
  toast(t('tag_saved_n', saved), 'ok');
  if (failed) toast(t('tag_failed_n', failed), 'warn', 6000);
  M.renderBars();
  return { saved, failed };
}

// ---------- Editor de tags (uma ou várias faixas) ----------
export async function openTagEditor(items, { onSaved } = {}) {
  if (!items?.length) return;
  const b0 = busy(t('mus_loading_track'));
  try { await Promise.all(items.map((x) => M.ensureTrackMeta(x))); } finally { b0.done(); }
  const tracks = [...items].sort(discOrder);
  const one = tracks.length === 1;
  const metas = new Map(tracks.map((x) => [x.path, { ...M.trackMeta(x) }]));
  const writable = await canWriteTags();

  // Campos comuns: mostra o valor se for igual em todas; senão "vários valores".
  const common = {};
  for (const k of FIELDS) {
    const vals = new Set(tracks.map((x) => String(metas.get(x.path)[k] ?? '')));
    common[k] = vals.size === 1 ? [...vals][0] : null;
  }
  const dirty = new Set();
  const inputs = {};
  const mk = (k, opts2 = {}) => {
    const el = h('input', { class: 'text', value: common[k] ?? '', placeholder: common[k] === null ? t('tag_multiple') : '', list: opts2.list || null, oninput: () => dirty.add(k) });
    inputs[k] = el;
    return el;
  };
  // Sugestões de gêneros e artistas já usados na coleção
  const allMeta = Object.values(M.musicDB().musicMeta);
  const dl = (id, vals) => h('datalist', { id }, [...new Set(vals.filter(Boolean))].slice(0, 400).map((v) => h('option', { value: v })));
  const genreList = dl('tag-genres', allMeta.flatMap((x) => String(x.genre || '').split(/\s*[;/,]\s*/)));
  const artistList = dl('tag-artists', allMeta.map((x) => x.artist).concat(allMeta.map((x) => x.albumArtist)));

  // Capa
  let coverChange = null; // { bytes } | { remove: true }
  const firstCover = metas.get(tracks[0].path).cover || '';
  const sameCover = tracks.every((x) => (metas.get(x.path).cover || '') === firstCover);
  const coverImg = h('div', { class: 'tag-cover' });
  const showCover = (src) => coverImg.replaceChildren(src ? h('img', { src, alt: '' }) : h('span', { class: 'muted small' }, iconEl('disc', 40), common.album === null && !sameCover ? t('tag_multiple') : ''));
  showCover(sameCover ? firstCover : '');
  const pickCover = async () => {
    const files = await P().fs.open({ title: t('tag_cover_pick'), extensions: ['jpg', 'jpeg', 'png', 'webp'] });
    if (!files?.[0]) return;
    const bytes = await P().fs.read(files[0]);
    coverChange = { bytes };
    showCover(URL.createObjectURL(new Blob([bytes])));
  };
  const folderCov = async () => {
    const fc = await M.folderCover(M.dirOf(tracks[0].path));
    if (!fc) { toast(t('mus_cover_not_found'), 'info'); return; }
    const bytes = await P().fs.read(fc);
    coverChange = { bytes };
    showCover(URL.createObjectURL(new Blob([bytes])));
  };

  // Tabela de faixas (edição individual de nº, título e artista)
  const rows = tracks.map((tr) => {
    const m = metas.get(tr.path);
    const r = {
      tr,
      track: h('input', { class: 'text xs mono', value: m.track || '', size: 3 }),
      disc: h('input', { class: 'text xs mono', value: m.disc || '', size: 2 }),
      title: h('input', { class: 'text xs', value: m.title || '' }),
      artist: h('input', { class: 'text xs', value: m.artist || '', list: 'tag-artists' }),
    };
    return r;
  });
  const table = one ? null : h('div', { class: 'tag-table' },
    h('div', { class: 'tt-row tt-head' }, h('span', {}, t('tag_disc')), h('span', {}, '#'), h('span', {}, t('mus_field_title')), h('span', {}, t('mus_field_artist')), h('span', {}, t('mus_file'))),
    ...rows.map((r) => h('div', { class: 'tt-row' }, r.disc, r.track, r.title, r.artist, h('small', { class: 'muted ellipsis', title: r.tr.path }, r.tr.name))));

  const patternInp = h('input', { class: 'text sm', value: '{track} - {title}' });
  const tools = one ? null : h('div', { class: 'row gap-sm wrap' },
    btn(t('tag_auto_number'), 'hash', () => { rows.forEach((r, i) => { r.track.value = String(i + 1); }); if (!inputs.trackTotal.value) { inputs.trackTotal.value = String(rows.length); dirty.add('trackTotal'); } }, 'ghost xs'),
    btn(t('tag_case'), 'type', () => { rows.forEach((r) => { r.title.value = titleCase(r.title.value); r.artist.value = titleCase(r.artist.value); }); for (const k of ['album', 'artist', 'albumArtist']) if (inputs[k].value) { inputs[k].value = titleCase(inputs[k].value); dirty.add(k); } }, 'ghost xs'),
    btn(t('tag_trim'), 'wand', () => { rows.forEach((r) => { r.title.value = stripJunk(fixMojibake(r.title.value)); r.artist.value = stripJunk(fixMojibake(r.artist.value)); }); }, 'ghost xs'),
    h('span', { class: 'small muted' }, t('tag_from_filename_pattern')), patternInp,
    btn(t('tag_from_filename'), 'file', () => { rows.forEach((r) => { const v = parseFilename(r.tr.name, patternInp.value); if (v.title) r.title.value = v.title; if (v.artist) r.artist.value = v.artist; if (v.track) r.track.value = v.track; if (v.album) { inputs.album.value = v.album; dirty.add('album'); } }); }, 'ghost xs'));

  const writeChk = h('input', { type: 'checkbox', checked: writable, disabled: !writable });
  const tech = one ? (() => { const m = metas.get(tracks[0].path); const q = qualityOf(m.tech, extOf(tracks[0].name)); return h('small', { class: 'muted' }, [q.label, m.tech?.duration ? fmtDuration(m.tech.duration) : '', m.tech?.bitrate ? `${m.tech.bitrate} kbps` : ''].filter(Boolean).join(' · ')); })() : null;

  const body = h('div', { class: 'col gap tag-editor' },
    genreList, artistList,
    h('div', { class: 'tag-top' },
      h('div', { class: 'col gap-sm tag-cover-col' }, coverImg,
        btn(t('tag_cover_pick'), 'image', pickCover, 'ghost xs'),
        btn(t('tag_cover_from_folder'), 'folder', folderCov, 'ghost xs'),
        btn(t('tag_cover_remove'), 'trash', () => { coverChange = { remove: true }; showCover(''); }, 'ghost xs')),
      h('div', { class: 'tag-grid' },
        one ? field(t('mus_field_title'), mk('title')) : null,
        field(t('mus_field_artist'), mk('artist', { list: 'tag-artists' })),
        field(t('tag_album_artist'), mk('albumArtist', { list: 'tag-artists' })),
        field(t('mus_field_album'), mk('album')),
        h('div', { class: 'row gap-sm' }, field(t('mus_field_year'), mk('year')), field(t('mus_field_genre'), mk('genre', { list: 'tag-genres' }))),
        h('div', { class: 'row gap-sm' }, one ? field(t('mus_field_track'), mk('track')) : null, field(t('tag_tracks_total'), mk('trackTotal')), field(t('tag_disc'), mk('disc'))),
        field(t('tag_composer'), mk('composer')),
        field(t('tag_comment'), mk('comment')),
        tech)),
    tools,
    table,
    h('label', { class: 'switch-row' }, writeChk, h('span', { class: 'col' }, h('b', {}, t('tag_write_files')), h('small', { class: 'muted' }, writable ? t('tag_write_hint') : t('tag_write_unavailable')))));

  const save = async () => {
    const changes = tracks.map((tr, i) => {
      const m = metas.get(tr.path);
      const patch = {};
      for (const k of dirty) {
        const v = inputs[k].value.trim();
        if (common[k] === null && !v) continue; // "vários valores" sem digitar = manter
        if (String(m[k] ?? '') !== v) patch[k] = v;
      }
      if (!one) {
        const r = rows[i];
        for (const k of ['track', 'disc', 'title', 'artist']) {
          if (dirty.has(k) && k !== 'track' && k !== 'disc') continue;
          const v = r[k].value.trim();
          if (String(m[k] ?? '') !== v) patch[k] = v;
        }
      }
      return { item: tr, patch };
    });
    const res = await applyChanges(changes, { writeFiles: writeChk.checked, cover: coverChange });
    if (res.saved) { md.close(); onSaved?.(); }
  };
  const restore = async () => {
    const b = busy(t('tag_restore'));
    try {
      for (const tr of tracks) {
        const cur = M.musicDB().musicMeta[tr.path];
        if (cur) cur._overrides = null;
        await M.ensureTrackMeta(tr, { force: true });
      }
      Lib.saveLib();
    } finally { b.done(); }
    toast(t('tag_restored_n', tracks.length), 'ok');
    md.close();
    onSaved?.();
  };
  const md = modal({
    title: one ? t('tag_editor') : t('tag_editor_n', tracks.length),
    kicker: one ? tracks[0].name : (common.album || ''),
    wide: true,
    cls: 'tag-modal',
    body,
    footer: [
      btn(t('tag_restore'), 'undo', restore, 'ghost'),
      btn(t('tag_search_online'), 'globe', () => { md.close(); openAlbumSearch(tracks, { onSaved }); }, 'ghost'),
      btn(t('tag_renamer'), 'type', () => { md.close(); openRenamer(tracks, { onDone: onSaved }); }, 'ghost'),
      btn(t('cancel'), '', () => md.close(), 'ghost'),
      btn(t('save'), 'check', save, 'primary'),
    ],
  });
}

// "{track} - {artist} - {title}" aplicado ao nome do arquivo
export function parseFilename(name, pattern) {
  const stem = String(name || '').replace(/\.[^.]+$/, '');
  const keys = [];
  const re = String(pattern || '').replace(/[.*+?^$()|[\]\\]/g, '\\$&').replace(/\{(\w+)\}/g, (_, k) => { keys.push(k); return k === 'track' || k === 'disc' || k === 'year' ? '(\\d{1,4})' : '(.+?)'; });
  const m = new RegExp(`^\\s*${re}\\s*$`, 'i').exec(stem);
  if (!m) return {};
  const out = {};
  keys.forEach((k, i) => { out[k === 'albumartist' ? 'albumArtist' : k] = (m[i + 1] || '').replace(/_/g, ' ').trim(); });
  if (out.track) out.track = String(parseInt(out.track, 10));
  return out;
}

// Deduz artista/álbum/ano da pasta: "Artista - Álbum (1974)", "Artista/1974 - Álbum", "Artista/Álbum [1974]".
export function guessFromFolder(dir) {
  const parts = String(dir || '').split(/[/\\]/).filter(Boolean);
  let name = parts.pop() || '';
  let parent = parts.pop() || '';
  if (/^(cd|disc|disco|disk)\s*\d+$/i.test(name)) { name = parent; parent = parts.pop() || ''; }
  const year = (/(?:^|[\s([\-])((?:19|20)\d{2})(?:[\s)\]\-]|$)/.exec(name) || [])[1] || '';
  let clean = name.replace(/[([]\s*(?:19|20)\d{2}\s*[)\]]/g, '').replace(/^\s*(?:19|20)\d{2}\s*[-–.]\s*/, '').replace(/[_]+/g, ' ').replace(/\s*[([][^)\]]*(?:flac|mp3|320|24bit|web|cd|remaster)[^)\]]*[)\]]/gi, '').trim();
  let artist = '';
  const m = /^(.+?)\s+[-–]\s+(.+)$/.exec(clean);
  if (m) { artist = m[1].trim(); clean = m[2].trim(); }
  else if (parent && !/^(music|músicas|musicas|downloads|albums|álbuns|home|users|media|mnt)$/i.test(parent)) artist = parent;
  return { artist, album: clean, year };
}

// ---------- Busca de álbum na internet (com conferência faixa a faixa) ----------
async function fetchJSON(url) {
  try { const r = await P().fetchJSON(url); return r?.ok ? r.json : null; } catch { return null; }
}
function similarity(a, b) {
  const x = normText(a), y = normText(b);
  if (!x || !y) return 0;
  if (x === y) return 1;
  if (x.includes(y) || y.includes(x)) return 0.85;
  const A = new Set(x.split(' ')), B = new Set(y.split(' '));
  let inter = 0;
  for (const w of A) if (B.has(w)) inter++;
  return inter / Math.max(A.size, B.size);
}

async function searchMusicBrainz(artist, album) {
  const q = [album ? `release:"${album.replace(/"/g, '')}"` : '', artist ? `artist:"${artist.replace(/"/g, '')}"` : ''].filter(Boolean).join(' AND ');
  const json = await fetchJSON(`https://musicbrainz.org/ws/2/release/?query=${encodeURIComponent(q)}&fmt=json&limit=20`);
  return (json?.releases || []).map((r) => ({
    source: 'musicbrainz',
    id: r.id,
    title: r.title,
    artist: (r['artist-credit'] || []).map((a) => `${a.name}${a.joinphrase || ''}`).join('') || '',
    year: (r.date || '').slice(0, 4),
    country: r.country || '',
    tracks: r['track-count'] || (r.media || []).reduce((s, x) => s + (x['track-count'] || 0), 0),
    format: [...new Set((r.media || []).map((x) => x.format).filter(Boolean))].join(' + '),
    label: r['label-info']?.[0]?.label?.name || '',
    score: r.score || 0,
    cover: `https://coverartarchive.org/release/${r.id}/front-250`,
  }));
}
async function searchItunes(artist, album) {
  const term = encodeURIComponent([artist, album].filter(Boolean).join(' '));
  const lists = await Promise.all(['BR', 'US'].map((c) => fetchJSON(`https://itunes.apple.com/search?term=${term}&entity=album&limit=15&country=${c}`)));
  const seen = new Set();
  return lists.flatMap((json) => json?.results || []).filter((r) => !seen.has(r.collectionId) && seen.add(r.collectionId)).map((r) => ({
    source: 'itunes', id: String(r.collectionId), country: r.country || '', title: r.collectionName, artist: r.artistName, year: (r.releaseDate || '').slice(0, 4),
    tracks: r.trackCount || 0, format: 'Digital', label: r.copyright || '', genre: r.primaryGenreName || '',
    score: 0, cover: (r.artworkUrl100 || '').replace('100x100bb', '250x250bb'), coverBig: (r.artworkUrl100 || '').replace('100x100bb', '1400x1400bb'),
  }));
}
async function searchDeezer(artist, album) {
  const q = [artist ? `artist:"${artist.replace(/"/g, '')}"` : '', album ? `album:"${album.replace(/"/g, '')}"` : ''].filter(Boolean).join(' ');
  let json = await fetchJSON(`https://api.deezer.com/search/album?q=${encodeURIComponent(q)}&limit=15`);
  if (!json?.data?.length) json = await fetchJSON(`https://api.deezer.com/search/album?q=${encodeURIComponent([artist, album].filter(Boolean).join(' '))}&limit=15`);
  return (json?.data || []).map((r) => ({
    source: 'deezer', id: String(r.id), title: r.title, artist: r.artist?.name || '', year: '', country: '',
    tracks: r.nb_tracks || 0, format: r.record_type === 'single' ? 'Single' : r.record_type === 'ep' ? 'EP' : 'Digital', label: '', score: 0,
    cover: r.cover_medium || '', coverBig: r.cover_xl || r.cover_big || '',
  }));
}
// Acervo colaborativo de discos (opcional, com chave pessoal): ótimo para LPs, CDs e lançamentos raros.
async function catalogJSON(pathQ) {
  try { const r = await P().catalog?.(pathQ); return r?.ok ? r.json : null; } catch { return null; }
}
async function searchCatalog(artist, album) {
  if (!P().catalog) return [];
  const json = await catalogJSON(`/database/search?type=release&per_page=15${artist ? `&artist=${encodeURIComponent(artist)}` : ''}${album ? `&release_title=${encodeURIComponent(album)}` : ''}`);
  return (json?.results || []).map((r) => {
    const [a, ...rest] = String(r.title || '').split(' - ');
    return {
      source: 'catalog', id: String(r.id), title: rest.join(' - ') || r.title, artist: rest.length ? a : '', year: String(r.year || ''), country: r.country || '',
      tracks: 0, format: (r.format || []).slice(0, 2).join(' '), label: (r.label || [])[0] || '', genre: (r.style || r.genre || []).slice(0, 2).join('; '), score: 0,
      cover: r.thumb || '', coverBig: r.cover_image || '',
    };
  });
}
const SOURCE_NAMES = { musicbrainz: 'MusicBrainz', itunes: 'Apple Music', deezer: 'Deezer', catalog: () => t('tag_src_catalog') };
const sourceName = (s) => { const v = SOURCE_NAMES[s]; return typeof v === 'function' ? v() : v || s; };
const durSec = (s) => { const m = /^(\d+):(\d{2})(?::(\d{2}))?$/.exec(String(s || '').trim()); if (!m) return 0; return m[3] ? (+m[1]) * 3600 + (+m[2]) * 60 + (+m[3]) : (+m[1]) * 60 + (+m[2]); };

async function releaseDetails(rel) {
  if (rel.source === 'musicbrainz') {
    const json = await fetchJSON(`https://musicbrainz.org/ws/2/release/${rel.id}?inc=recordings+artist-credits+labels+genres+release-groups&fmt=json`);
    if (!json) return null;
    const artist = (json['artist-credit'] || []).map((a) => `${a.name}${a.joinphrase || ''}`).join('');
    const genres = (json.genres || json['release-group']?.genres || []).sort((a, b) => (b.count || 0) - (a.count || 0)).slice(0, 2).map((g) => titleCase(g.name));
    const tracks = [];
    const discTotal = (json.media || []).length;
    (json.media || []).forEach((md, di) => (md.tracks || []).forEach((tr) => tracks.push({
      disc: String(md.position || di + 1), discTotal: String(discTotal), track: String(tr.position || tr.number), trackTotal: String(md['track-count'] || md.tracks.length),
      title: tr.title, artist: (tr['artist-credit'] || []).map((a) => `${a.name}${a.joinphrase || ''}`).join('') || artist, duration: (tr.length || 0) / 1000,
    })));
    return { album: json.title, albumArtist: artist, year: (json.date || json['release-group']?.['first-release-date'] || '').slice(0, 4), genre: genres.join('; '), tracks, cover: `https://coverartarchive.org/release/${rel.id}/front-1200`, coverAlt: `https://coverartarchive.org/release/${rel.id}/front` };
  }
  if (rel.source === 'deezer') {
    const json = await fetchJSON(`https://api.deezer.com/album/${rel.id}`);
    if (!json || json.error) return null;
    let items = json.tracks?.data || [];
    // A lista resumida não traz o número do disco: busca faixa a faixa só quando há mais de um disco possível.
    const discTotal = 1;
    return {
      album: json.title, albumArtist: json.artist?.name || rel.artist, year: (json.release_date || '').slice(0, 4),
      genre: (json.genres?.data || []).slice(0, 2).map((g) => g.name).join('; '),
      tracks: items.map((x, i) => ({ disc: String(x.disk_number || 1), discTotal: String(discTotal), track: String(x.track_position || i + 1), trackTotal: String(json.nb_tracks || items.length), title: x.title, artist: x.artist?.name || json.artist?.name || '', duration: x.duration || 0 })),
      cover: json.cover_xl || rel.coverBig, coverAlt: json.cover_big || rel.cover,
    };
  }
  if (rel.source === 'catalog') {
    const json = await catalogJSON(`/releases/${rel.id}`);
    if (!json) return null;
    const artist = (json.artists || []).map((a) => `${a.name.replace(/\s\(\d+\)$/, '')}${a.join && a.join !== ',' ? ` ${a.join} ` : a.join === ',' ? ', ' : ''}`).join('').trim();
    const list = (json.tracklist || []).filter((x) => x.type_ === 'track');
    const tracks = [];
    let disc = 1, n = 0, lastSide = '';
    for (const x of list) {
      const pos = String(x.position || '');
      const dm = /^(\d+)[-.](\d+)$/.exec(pos);
      if (dm) { if (+dm[1] !== disc) { disc = +dm[1]; n = 0; } }
      else if (/^[A-Z]/.test(pos)) lastSide = pos[0];
      n++;
      tracks.push({ disc: String(disc), discTotal: '', track: String(n), trackTotal: '', title: x.title, artist: (x.artists || []).map((a) => a.name.replace(/\s\(\d+\)$/, '')).join(', ') || artist, duration: durSec(x.duration) });
    }
    const discTotal = String(Math.max(1, ...tracks.map((x) => +x.disc)));
    for (const tr of tracks) { tr.discTotal = discTotal; tr.trackTotal = String(tracks.filter((y) => y.disc === tr.disc).length); }
    void lastSide;
    const img = (json.images || []).find((i) => i.type === 'primary') || (json.images || [])[0];
    return { album: json.title, albumArtist: artist || rel.artist, year: String(json.year || rel.year || ''), genre: (json.styles?.length ? json.styles : json.genres || []).slice(0, 2).join('; '), tracks, cover: img?.uri || rel.coverBig, coverAlt: img?.uri150 || rel.cover };
  }
  const json = await fetchJSON(`https://itunes.apple.com/lookup?id=${rel.id}&entity=song${rel.country === 'USA' ? '&country=US' : rel.country === 'BRA' ? '&country=BR' : ''}`);
  const items = (json?.results || []).filter((x) => x.wrapperType === 'track');
  if (!items.length) return null;
  const discTotal = Math.max(...items.map((x) => x.discCount || 1));
  return {
    album: rel.title, albumArtist: rel.artist, year: rel.year, genre: rel.genre || items[0].primaryGenreName || '',
    tracks: items.map((x) => ({ disc: String(x.discNumber || 1), discTotal: String(discTotal), track: String(x.trackNumber), trackTotal: String(x.trackCount || items.length), title: x.trackName, artist: x.artistName, duration: (x.trackTimeMillis || 0) / 1000 })),
    cover: rel.coverBig, coverAlt: rel.cover,
  };
}

// Casa as faixas locais com as do lançamento (número do disco/faixa, título e duração).
export function matchTracks(locals, remote) {
  const pairs = [];
  for (let i = 0; i < locals.length; i++) {
    const m = locals[i].meta;
    const ln = parseInt(m.track, 10) || 0, ld = parseInt(m.disc, 10) || 1;
    for (let j = 0; j < remote.length; j++) {
      const r = remote[j];
      let sc = 0;
      const ts = Math.max(similarity(m.title, r.title), similarity(locals[i].name.replace(/\.[^.]+$/, '').replace(/^\d+[\s.\-_]+/, ''), r.title));
      sc += ts * 60;
      if (ln && ln === parseInt(r.track, 10) && ld === (parseInt(r.disc, 10) || 1)) sc += 30;
      const ldur = m.tech?.duration || 0;
      if (ldur && r.duration) { const d = Math.abs(ldur - r.duration); sc += d < 2 ? 20 : d < 6 ? 10 : d > 30 ? -25 : 0; }
      pairs.push({ i, j, sc });
    }
  }
  pairs.sort((a, b) => b.sc - a.sc);
  const usedL = new Set(), usedR = new Set(), out = new Array(locals.length).fill(null);
  for (const p of pairs) {
    if (usedL.has(p.i) || usedR.has(p.j) || p.sc < 38) continue;
    usedL.add(p.i); usedR.add(p.j);
    out[p.i] = { j: p.j, score: Math.min(100, Math.round(p.sc)) };
  }
  return out;
}

async function catalogKeyDialog(after) {
  let has = false;
  try { has = !!(await P().keys.status())?.catalog; } catch { /* sem chaves */ }
  const inp = h('input', { class: 'text', type: 'password', placeholder: has ? '••••••••' : t('tag_catalog_key_ph'), autocomplete: 'off' });
  const d = modal({
    title: t('tag_more_sources'),
    body: h('div', { class: 'col gap-sm' },
      h('p', { class: 'small' }, t('tag_catalog_key_text')),
      h('a', { href: '#', class: 'small', onclick: (e) => { e.preventDefault(); P().open?.('https://www.discogs.com/settings/developers'); } }, t('tag_catalog_key_get')),
      inp),
    footer: [
      has ? btn(t('remove'), 'trash', async () => { await P().keys.set('catalog', ''); d.close(); toast(t('tag_catalog_key_removed'), 'info'); }, 'ghost danger') : null,
      btn(t('cancel'), '', () => d.close(), 'ghost'),
      btn(t('save'), 'check', async () => { const v = inp.value.trim(); if (v) await P().keys.set('catalog', v); d.close(); if (v) { toast(t('tag_catalog_key_saved'), 'ok'); after?.(); } }, 'primary'),
    ].filter(Boolean),
  });
}

export async function openAlbumSearch(items, { onSaved } = {}) {
  if (!items?.length) return;
  await Promise.all(items.map((x) => M.ensureTrackMeta(x)));
  const tracks = [...items].sort(discOrder);
  const m0 = M.trackMeta(tracks[0]);
  const folderName = M.dirOf(tracks[0].path).split(/[/\\]/).pop() || '';
  const guess = guessFromFolder(M.dirOf(tracks[0].path));
  const artistInp = h('input', { class: 'text', value: m0.albumArtist || m0.artist || guess.artist || '', placeholder: t('mus_field_artist') });
  const albumInp = h('input', { class: 'text', value: m0.album || guess.album || '', placeholder: t('mus_field_album') });
  const listEl = h('div', { class: 'col gap-sm tag-rel-list' });
  const prevEl = h('div', { class: 'col gap-sm tag-rel-prev' }, h('p', { class: 'muted small' }, t('tag_match_preview')));
  const keepTitles = h('input', { type: 'checkbox' });
  const onlyEmpty = h('input', { type: 'checkbox' });
  const useCover = h('input', { type: 'checkbox', checked: true });
  const writable = await canWriteTags();
  const writeChk = h('input', { type: 'checkbox', checked: writable, disabled: !writable });
  let chosen = null;

  const showRelease = async (rel, rowEl) => {
    listEl.querySelectorAll('.tag-rel').forEach((r) => r.classList.remove('on'));
    rowEl.classList.add('on');
    prevEl.replaceChildren(h('p', { class: 'muted small' }, t('mus_searching')));
    const det = await releaseDetails(rel);
    if (!det) { prevEl.replaceChildren(h('p', { class: 'muted small' }, t('tag_search_none'))); return; }
    const locals = tracks.map((tr) => ({ name: tr.name, meta: M.trackMeta(tr) }));
    const match = matchTracks(locals, det.tracks);
    const ok = match.filter(Boolean).length;
    chosen = { rel, det, match };
    prevEl.replaceChildren(
      h('div', { class: 'row gap-sm' },
        rel.cover ? h('img', { class: 'tag-rel-cover', src: rel.cover, alt: '', onerror: (e) => e.target.remove() }) : null,
        h('div', { class: 'col' }, h('b', {}, det.album), h('small', { class: 'muted' }, [det.albumArtist, det.year, det.genre].filter(Boolean).join(' · ')),
          h('small', { class: ok < tracks.length ? 'warn-text' : 'ok-text' }, t('tag_match_tracks', ok, tracks.length)), ok < tracks.length * 0.6 ? h('small', { class: 'warn-text' }, t('tag_match_low')) : null)),
      h('div', { class: 'tag-match' }, tracks.map((tr, i) => {
        const mm = match[i];
        const r = mm ? det.tracks[mm.j] : null;
        return h('div', { class: `tm-row ${!r ? 'none' : mm.score < 60 ? 'low' : ''}` },
          h('small', { class: 'ellipsis', title: tr.name }, M.trackMeta(tr).title || tr.name),
          h('span', { class: 'muted' }, '→'),
          h('small', { class: 'ellipsis' }, r ? `${det.tracks.some((x) => x.disc !== '1') ? `${r.disc}.` : ''}${r.track} ${r.title}` : t('tag_unchanged')),
          r ? h('span', { class: 'mono small muted' }, `${mm.score}%`) : null);
      })));
  };

  const run = async () => {
    listEl.replaceChildren(h('p', { class: 'muted small' }, t('mus_searching')));
    const A = artistInp.value.trim(), B = albumInp.value.trim().replace(/\s*[([]\d{4}[)\]]\s*$/, '');
    const lists = await Promise.all([searchMusicBrainz(A, B), searchItunes(A, B), searchDeezer(A, B), searchCatalog(A, B)].map((p) => p.catch(() => [])));
    const n = tracks.length;
    const wantYear = (/(19|20)\d{2}/.exec(`${albumInp.value} ${folderName} ${m0.year || ''}`) || [])[0] || '';
    const rank = (r) => similarity(r.title, B) * 50 + similarity(r.artist, A) * 40 + (r.tracks === n ? 20 : Math.abs(r.tracks - n) <= 2 ? 8 : 0) + (r.source === 'musicbrainz' ? r.score / 20 : 0) + (wantYear && r.year === wantYear ? 12 : 0) + (r.source === 'catalog' ? 4 : 0);
    const all = lists.flat().filter((r) => similarity(r.title, B) > 0.2 || similarity(r.artist, A) > 0.5).sort((a, b) => rank(b) - rank(a)).slice(0, 40);
    if (!all.length) { listEl.replaceChildren(h('p', { class: 'muted small' }, t('tag_search_none'))); return; }
    listEl.replaceChildren(...all.map((r) => {
      const row = h('div', { class: 'tag-rel', onclick: () => showRelease(r, row) },
        r.cover ? h('img', { src: r.cover, alt: '', loading: 'lazy', onerror: (e) => e.target.replaceWith(h('span', { class: 'tag-rel-ph' }, iconEl('disc', 18))) }) : h('span', { class: 'tag-rel-ph' }, iconEl('disc', 18)),
        h('div', { class: 'grow ellipsis' }, h('b', { class: 'ellipsis' }, r.title), h('small', { class: 'muted ellipsis' }, [r.artist, r.year, r.country, r.format, r.tracks ? t('tag_tracks_n_release', r.tracks, sourceName(r.source)) : sourceName(r.source)].filter(Boolean).join(' · '))),
        r.tracks === n ? h('span', { class: 'badge ok' }, '✓') : null);
      return row;
    }));
    listEl.querySelector('.tag-rel')?.click();
  };
  for (const inp of [artistInp, albumInp]) inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') run(); });

  const apply = async () => {
    if (!chosen) return;
    const { det, match } = chosen;
    const empty = onlyEmpty.checked;
    const changes = tracks.map((tr, i) => {
      const cur = M.trackMeta(tr);
      const mm = match[i];
      const r = mm ? det.tracks[mm.j] : null;
      const want = { album: det.album, albumArtist: det.albumArtist, year: det.year, genre: det.genre };
      if (r) Object.assign(want, { track: r.track, trackTotal: r.trackTotal, disc: r.disc, artist: r.artist, ...(keepTitles.checked ? {} : { title: r.title }) });
      const patch = {};
      for (const [k, v] of Object.entries(want)) {
        if (!v) continue;
        if (empty && cur[k]) continue;
        if (String(cur[k] ?? '') !== String(v)) patch[k] = v;
      }
      return { item: tr, patch };
    });
    let cover = null;
    if (useCover.checked) {
      const bytes = await bytesFromSrc(det.cover) || await bytesFromSrc(det.coverAlt);
      if (bytes && bytes.length > 1000) cover = { bytes };
    }
    const res = await applyChanges(changes, { writeFiles: writeChk.checked, cover });
    if (res.saved) { md.close(); onSaved?.(); }
  };

  const md = modal({
    title: t('tag_search_online'),
    kicker: t('mus_tracks_n', tracks.length),
    wide: true,
    cls: 'tag-modal',
    body: h('div', { class: 'col gap' },
      h('div', { class: 'row gap-sm' }, artistInp, albumInp, btn(t('search'), 'search', run, 'primary sm')),
      h('div', { class: 'tag-search-grid' }, h('div', { class: 'col gap-xs' }, h('small', { class: 'muted' }, t('tag_search_results')), listEl), prevEl),
      h('div', { class: 'row gap wrap' },
        h('label', { class: 'chk' }, keepTitles, t('tag_keep_titles')),
        h('label', { class: 'chk' }, onlyEmpty, t('tag_only_empty')),
        h('label', { class: 'chk' }, useCover, t('tag_cover')),
        h('label', { class: 'chk', title: writable ? t('tag_write_hint') : t('tag_write_unavailable') }, writeChk, t('tag_write_files')),
        P().catalog ? btn(t('tag_more_sources'), 'plus', () => catalogKeyDialog(run), 'ghost xs', t('tag_more_sources_hint')) : null)),
    footer: [btn(t('cancel'), '', () => md.close(), 'ghost'), btn(t('tag_apply_release'), 'check', apply, 'primary')],
  });
  run();
}

// ---------- Renomeador ----------
const sanitize = (s) => String(s || '').replace(/[<>:"\\|?*\u0000-\u001f]/g, '').replace(/\s+/g, ' ').trim().replace(/[. ]+$/, '');
export function renderName(pattern, m, ext) {
  const pad = (v, n = 2) => { const x = parseInt(String(v || '').split('/')[0], 10); return Number.isFinite(x) ? String(x).padStart(n, '0') : ''; };
  const map = { artist: m.artist, albumartist: m.albumArtist || m.artist, album: m.album, year: (String(m.year || '').match(/\d{4}/) || [''])[0], track: pad(m.track), disc: pad(m.disc, 1), title: m.title, genre: String(m.genre || '').split(/[;/,]/)[0] };
  const parts = String(pattern || '').split('/').map((seg) => sanitize(seg.replace(/\{(\w+)\}/g, (_, k) => sanitize(map[k.toLowerCase()] || '')).replace(/^[\s\-–_.]+|[\s\-–_]+$/g, '').replace(/\s*-\s*-\s*/g, ' - ')));
  const clean = parts.filter(Boolean);
  if (!clean.length) return '';
  return `${clean.join('/')}.${ext}`;
}

export async function openRenamer(items, { onDone } = {}) {
  if (!items?.length) return;
  await Promise.all(items.map((x) => M.ensureTrackMeta(x)));
  const tracks = [...items].sort(discOrder);
  const patterns = ['{track} - {title}', '{track} - {artist} - {title}', '{artist} - {title}', '{disc}-{track} {title}', '{albumartist}/{year} - {album}/{track} - {title}'];
  const inp = h('input', { class: 'text', value: M.musicDB().musicPrefs?.renamePattern || patterns[0] });
  const list = h('div', { class: 'tag-rename-list' });
  let plan = [];
  const build = () => {
    const seen = new Set();
    plan = tracks.map((tr) => {
      const dir = M.dirOf(tr.path);
      const sep = tr.path.includes('\\') && !tr.path.includes('/') ? '\\' : '/';
      const name = renderName(inp.value, M.trackMeta(tr), extOf(tr.name));
      const to = name ? `${dir}${sep}${name.split('/').join(sep)}` : tr.path;
      const conflict = seen.has(to.toLowerCase());
      seen.add(to.toLowerCase());
      return { tr, to, same: to === tr.path, conflict, newName: name };
    });
    list.replaceChildren(...plan.map((p) => h('div', { class: `tr-row ${p.conflict ? 'bad' : p.same ? 'same' : ''}` },
      h('small', { class: 'ellipsis muted', title: p.tr.path }, p.tr.name), h('span', {}, '→'),
      h('small', { class: 'ellipsis' }, p.same ? t('tag_unchanged') : p.newName), p.conflict ? h('span', { class: 'badge warn' }, t('tag_rename_conflict')) : null)));
    goBtn.querySelector('span').textContent = t('tag_rename_apply', plan.filter((p) => !p.same && !p.conflict).length);
  };
  inp.addEventListener('input', build);
  const goBtn = btn(t('tag_rename_apply', 0), 'check', async () => {
    const todo = plan.filter((p) => !p.same && !p.conflict);
    if (!todo.length) return;
    const b = busy(t('tag_renamer'));
    let n = 0;
    const errors = [];
    try {
      for (let i = 0; i < todo.length; i++) {
        const p = todo[i];
        try {
          if (await P().fs.exists(p.to)) { errors.push(`${p.newName}: ${t('tag_rename_conflict')}`); continue; }
          await P().fs.move(p.tr.path, p.to);
          Lib.movePath(p.tr.path, p.to);
          n++;
        } catch (err) { errors.push(`${p.tr.name}: ${err?.message || err}`); }
        b.progress((i + 1) / todo.length);
      }
      const db = M.musicDB();
      db.musicPrefs = { ...(db.musicPrefs || {}), renamePattern: inp.value };
      Lib.saveLib();
    } finally { b.done(); }
    toast(t('tag_renamed_n', n), 'ok');
    if (errors.length) toast(errors.slice(0, 3).join('\n'), 'warn', 7000);
    md.close();
    onDone?.();
  }, 'primary');
  const md = modal({
    title: t('tag_renamer'),
    kicker: t('mus_tracks_n', tracks.length),
    wide: true,
    body: h('div', { class: 'col gap' },
      field(t('tag_rename_pattern'), inp, t('tag_rename_hint')),
      h('div', { class: 'row gap-xs wrap' }, patterns.map((p) => h('button', { class: 'chip sm', onclick: () => { inp.value = p; build(); } }, p))),
      h('small', { class: 'muted' }, t('tag_rename_preview')),
      list),
    footer: [btn(t('cancel'), '', () => md.close(), 'ghost'), goBtn],
  });
  build();
}

// ---------- Diagnóstico ----------
const ISSUE_ORDER = ['meta_mismatch', 'mojibake', 'no_title', 'no_artist', 'no_album', 'mixed_album', 'mixed_album_artist', 'mixed_year', 'dup_track', 'no_track', 'track_gap', 'junk', 'duplicate', 'no_cover', 'no_year', 'no_genre', 'case', 'low_bitrate'];
const HIGH = new Set(['meta_mismatch', 'mojibake', 'no_title', 'no_artist', 'no_album', 'mixed_album', 'dup_track', 'duplicate']);
const GENERIC = new Set(['music', 'musica', 'musicas', 'my music', 'downloads', 'download', 'audio', 'audios', 'mp3', 'flac', 'albums', 'albuns', 'desktop', 'documents', 'documentos', 'home', 'storage', 'emulated', '0', 'sdcard', 'media', 'mnt', 'volumes', 'users']);

export function scanIssues(tracks) {
  const issues = []; // { type, tracks:[item], fix?: () => changes }
  const add = (type, list, fix) => issues.push({ type, tracks: list, fix });
  const metas = new Map(tracks.map((x) => [x.path, M.trackMeta(x)]));
  for (const tr of tracks) {
    const m = metas.get(tr.path);
    if (!m.fromTags) add('no_title', [tr], () => ({ title: m.title }));
    if (!m.artist) add('no_artist', [tr]);
    if (!m.album) add('no_album', [tr]);
    if (!m.year) add('no_year', [tr]);
    if (!m.track) {
      const num = /^(\d{1,3})[\s.\-_)]/.exec(tr.name);
      add('no_track', [tr], num ? () => ({ track: String(parseInt(num[1], 10)) }) : null);
    }
    if (!m.cover) add('no_cover', [tr]);
    if (!m.genre) add('no_genre', [tr]);
    const fields = ['title', 'artist', 'album', 'albumArtist'];
    if (fields.some((k) => MOJIBAKE_RE.test(m[k] || ''))) add('mojibake', [tr], () => Object.fromEntries(fields.filter((k) => MOJIBAKE_RE.test(m[k] || '')).map((k) => [k, fixMojibake(m[k])])));
    if (['title', 'album'].some((k) => hasJunk(m[k]))) add('junk', [tr], () => Object.fromEntries(['title', 'album'].filter((k) => hasJunk(m[k])).map((k) => [k, stripJunk(m[k])])));
    if (['title', 'artist', 'album'].some((k) => badCase(m[k]))) add('case', [tr], () => Object.fromEntries(['title', 'artist', 'album'].filter((k) => badCase(m[k])).map((k) => [k, titleCase(m[k])])));
    const q = qualityOf(m.tech, extOf(tr.name));
    if (!q.lossless && m.tech?.bitrate && m.tech.bitrate < 128) add('low_bitrate', [tr]);
    // Metadados que não combinam com a pasta (sinal de busca automática errada no passado)
    const parts = tr.path.replace(/\\/g, '/').split('/').slice(-4, -1).map(normText).filter((x) => x && !GENERIC.has(x));
    if (m.album && m.artist && parts.length) {
      const pathWords = new Set(parts.join(' ').split(' ').filter((w) => w.length >= 4));
      const words = normText(`${m.album} ${m.artist} ${m.albumArtist || ''}`).split(' ').filter((w) => w.length >= 4);
      if (pathWords.size >= 2 && words.length && !words.some((w) => pathWords.has(w))) add('meta_mismatch', [tr]);
    }
  }
  // Por pasta / álbum
  const byDir = new Map();
  for (const tr of tracks) { const d = M.dirOf(tr.path); if (!byDir.has(d)) byDir.set(d, []); byDir.get(d).push(tr); }
  for (const [, list] of byDir) {
    if (list.length < 2) continue;
    const ms = list.map((x) => metas.get(x.path));
    const mode = (key) => { const c = new Map(); for (const m of ms) if (m[key]) c.set(m[key], (c.get(m[key]) || 0) + 1); return [...c.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || ''; };
    const albums = new Set(ms.map((m) => m.album).filter(Boolean));
    if (albums.size > 1) {
      const top = mode('album');
      const sameNorm = new Set([...albums].map(normText)).size === 1;
      add('mixed_album', list.filter((x) => metas.get(x.path).album && metas.get(x.path).album !== top), sameNorm ? () => ({ album: top }) : null);
    }
    const aas = new Set(ms.map((m) => m.albumArtist).filter(Boolean));
    if (aas.size > 1) { const top = mode('albumArtist'); add('mixed_album_artist', list.filter((x) => metas.get(x.path).albumArtist !== top), () => ({ albumArtist: top })); }
    const years = new Set(ms.map((m) => (String(m.year || '').match(/\d{4}/) || [''])[0]).filter(Boolean));
    if (years.size > 1 && albums.size <= 1) { const top = (String(mode('year')).match(/\d{4}/) || [''])[0]; add('mixed_year', list.filter((x) => !String(metas.get(x.path).year || '').startsWith(top)), () => ({ year: top })); }
    const nums = new Map();
    for (const x of list) { const m = metas.get(x.path); const k = `${parseInt(m.disc, 10) || 1}-${parseInt(m.track, 10) || 0}`; if (!m.track) continue; if (!nums.has(k)) nums.set(k, []); nums.get(k).push(x); }
    const dups = [...nums.values()].filter((v) => v.length > 1).flat();
    if (dups.length) add('dup_track', dups);
    const byDisc = new Map();
    for (const x of list) { const m = metas.get(x.path); const n = parseInt(m.track, 10); if (!n) continue; const d = parseInt(m.disc, 10) || 1; if (!byDisc.has(d)) byDisc.set(d, []); byDisc.get(d).push(n); }
    for (const [, ns] of byDisc) { const max = Math.max(...ns); if (max <= 60 && new Set(ns).size < max && ns.length >= 3) { add('track_gap', list); break; } }
  }
  // Duplicadas (mesmo artista + título + duração)
  const sig = new Map();
  for (const tr of tracks) {
    const m = metas.get(tr.path);
    if (!m.fromTags || !m.title) continue;
    const k = `${normText(m.artist)}|${normText(m.title)}|${Math.round((m.tech?.duration || 0) / 3)}`;
    if (!sig.has(k)) sig.set(k, []);
    sig.get(k).push(tr);
  }
  for (const [, v] of sig) if (v.length > 1) add('duplicate', v);
  // Agrupa por tipo
  const grouped = new Map();
  for (const is of issues) {
    if (!is.tracks.length) continue;
    if (!grouped.has(is.type)) grouped.set(is.type, []);
    grouped.get(is.type).push(is);
  }
  return ISSUE_ORDER.filter((k) => grouped.has(k)).map((k) => ({ type: k, high: HIGH.has(k), items: grouped.get(k) }));
}

const IGN_KEY = 'gcp-diag-ignore';
const loadIgn = () => { try { return new Set(JSON.parse(localStorage.getItem(IGN_KEY) || '[]')); } catch { return new Set(); } };
const saveIgn = (set) => { try { localStorage.setItem(IGN_KEY, JSON.stringify([...set].slice(-20000))); } catch { /* ok */ } };

export function renderDiagnostics(tracks, { onRefresh } = {}) {
  const root = h('div', { class: 'col gap diag' });
  let ign = loadIgn();
  const writeChk = h('input', { type: 'checkbox' });
  canWriteTags().then((ok) => { writeChk.checked = ok; writeChk.disabled = !ok; });
  const render = () => {
    const unindexed = tracks.filter((x) => !M.isIndexed(x)).length;
    // itens marcados como resolvidos/ignorados saem da lista
    const groups = scanIssues(tracks)
      .map((g) => ({ ...g, items: g.items.map((i) => ({ ...i, tracks: i.tracks.filter((x) => !ign.has(`${g.type}|${x.path}`)) })).filter((i) => i.tracks.length) }))
      .filter((g) => g.items.length);
    const hide = (type, list) => { for (const x of list) ign.add(`${type}|${x.path}`); saveIgn(ign); render(); };
    const affected = new Set(groups.flatMap((g) => g.items.flatMap((i) => i.tracks.map((x) => x.path))));
    const total = groups.reduce((s, g) => s + g.items.length, 0);
    const fixable = groups.flatMap((g) => g.items.filter((i) => i.fix));
    const fixAll = async (items) => {
      const changes = [];
      for (const is of items) {
        for (const tr of is.tracks) {
          const patch = is.fix?.();
          if (patch && Object.keys(patch).length) changes.push({ item: tr, patch });
        }
      }
      if (!changes.length) return;
      const merged = new Map();
      for (const c of changes) merged.set(c.item.path, { item: c.item, patch: { ...(merged.get(c.item.path)?.patch || {}), ...c.patch } });
      const res = await applyChanges([...merged.values()], { writeFiles: writeChk.checked });
      toast(t('diag_fixed_n', res.saved), 'ok');
      // reanalisa: o que foi corrigido sai da lista
      await Promise.all([...merged.values()].map((c) => M.ensureTrackMeta?.(c.item)).filter(Boolean)).catch(() => {});
      render();
      onRefresh?.();
    };
    root.replaceChildren(
      h('div', { class: 'diag-head' },
        h('div', { class: 'col' }, h('h3', {}, iconEl('stethoscope', 18), t('diag_title')), h('small', { class: 'muted' }, t('diag_desc'))),
        h('div', { class: 'row gap-sm wrap' },
          unindexed ? h('small', { class: 'muted' }, t('mus_indexing', tracks.length - unindexed, tracks.length)) : null,
          btn(t('diag_scan'), 'refresh', render, 'ghost sm'),
          total ? btn(t('diag_clear'), 'eyeOff', () => { for (const g of groups) for (const i of g.items) for (const x of i.tracks) ign.add(`${g.type}|${x.path}`); saveIgn(ign); render(); toast(t('diag_cleared'), 'ok', 5000, [{ label: t('diag_show_hidden'), onClick: () => { ign = new Set(); saveIgn(ign); render(); } }]); }, 'ghost sm', t('diag_clear_hint')) : null,
          ign.size ? btn(t('diag_show_hidden_n', ign.size), 'eye', () => { ign = new Set(); saveIgn(ign); render(); }, 'ghost sm') : null,
          fixable.length ? btn(t('diag_fix_all'), 'wand', () => fixAll(fixable), 'primary sm') : null,
          h('label', { class: 'chk small' }, writeChk, t('tag_write_files')))),
      total ? h('div', { class: 'diag-summary' }, h('b', {}, t('diag_found', total, affected.size)), h('div', { class: 'diag-bar' }, h('i', { style: { width: `${Math.round((1 - affected.size / Math.max(1, tracks.length)) * 100)}%` } })), h('small', { class: 'muted' }, `${Math.round((1 - affected.size / Math.max(1, tracks.length)) * 100)}% OK`))
        : h('div', { class: 'lib-empty' }, iconEl('checkCircle', 32), h('p', {}, t('diag_ok'))),
      ...groups.map((g) => {
        const all = [...new Map(g.items.flatMap((i) => i.tracks).map((x) => [x.path, x])).values()];
        const det = h('details', { class: `diag-group ${g.high ? 'high' : ''}` },
          h('summary', {},
            h('span', { class: `badge ${g.high ? 'warn' : ''}` }, g.high ? t('diag_severity_high') : t('diag_severity_low')),
            h('b', { class: 'grow' }, t(`diag_${g.type}`)),
            h('span', { class: 'muted small' }, t('mus_tracks_n', all.length)),
            g.items.some((i) => i.fix) ? btn(t('diag_fix'), 'wand', (e) => { e.preventDefault(); fixAll(g.items.filter((i) => i.fix)); }, 'ghost xs') : null,
            btn(t('diag_edit'), 'tags', (e) => { e.preventDefault(); openTagEditor(all, { onSaved: () => { render(); onRefresh?.(); } }); }, 'ghost xs'),
            btn(t('diag_done'), 'check', (e) => { e.preventDefault(); hide(g.type, all); }, 'ghost xs', t('diag_done_hint')),
            ['no_album', 'no_year', 'no_cover', 'no_genre', 'meta_mismatch', 'mixed_album'].includes(g.type) ? btn(t('tag_search_online'), 'globe', (e) => { e.preventDefault(); openAlbumSearch(all, { onSaved: () => { render(); onRefresh?.(); } }); }, 'ghost xs') : null),
          h('div', { class: 'diag-list' }, all.slice(0, 200).map((tr) => {
            const m = M.trackMeta(tr);
            return h('div', { class: 'diag-row' },
              h('span', { class: 'ellipsis' }, m.title || tr.name),
              h('small', { class: 'muted ellipsis' }, [m.artist, m.album].filter(Boolean).join(' · ')),
              h('small', { class: 'muted ellipsis', title: tr.path }, M.dirOf(tr.path).split(/[/\\]/).slice(-2).join('/')),
              iconBtn('play', t('mus_play_now'), () => M.playTrack(tr, [tr]), 'xs'),
              iconBtn('pen', t('diag_edit'), () => openTagEditor([tr], { onSaved: () => { render(); onRefresh?.(); } }), 'xs'),
              iconBtn('check', t('diag_done_hint'), () => hide(g.type, [tr]), 'xs'));
          }), all.length > 200 ? h('small', { class: 'muted' }, `+${all.length - 200}`) : null));
        return det;
      }));
  };
  if (tracks.some((x) => !M.isIndexed(x))) M.indexTracks(tracks, (d, n) => { if (d >= n && root.isConnected) render(); });
  render();
  return root;
}

export { albumKey, segmented };
