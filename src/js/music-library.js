// Biblioteca de músicas: visualizações, busca, filtros e ordenação pensados para música.
// mode 'center'  → Coleções › Músicas & Player (central completa com abas)
// mode 'gallery' → Tipos de mídia › Músicas (galeria como Fotos/Vídeos, adaptada a música)
import * as M from './music.js';
import { fmtDuration, isAudio } from './media.js';
import * as Lib from './library.js';
import { normText } from './audio-meta.js';
import { t, tn } from './i18n.js';
import { h, iconEl, iconBtn, btn, toast, segmented, contextMenu, modal, field, onBack } from './ui.js';

const P = () => window.prisma;
const extOf = (n) => String(n || '').split('.').pop().toLowerCase();
const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

const DEFAULT_STATE = {
  sub: 'tracks', view: 'list', gview: 'covers', gmode: 'covers', sort: 'artist', dir: 1,
  f: { text: '', year: '', genre: '', format: '', quality: '', rating: 0, flag: '', label: '' },
};
let S = null;
function st() {
  if (S) return S;
  const saved = M.musicDB().musicPrefs?.lib || {};
  S = { ...DEFAULT_STATE, ...saved, f: { ...DEFAULT_STATE.f, ...(saved.f || {}), text: '' }, group: null, folder: null };
  return S;
}
function persist() {
  const db = M.musicDB();
  const { sub, view, gview, gmode, sort, dir, f } = st();
  db.musicPrefs = { ...(db.musicPrefs || {}), lib: { sub, view, gview, gmode, sort, dir, f: { ...f, text: '' } } };
  M.saveSoon();
}
const sel = new Set();
let lastClicked = -1;

// ---------- Utilidades ----------
const trackNo = (m) => parseInt(String(m.track || '').split('/')[0], 10) || 0;
const discNo = (m) => parseInt(String(m.disc || '').split('/')[0], 10) || 1;
export function albumKey(tr, m = M.trackMeta(tr)) {
  if (!m.album) return `__dir|${M.dirOf(tr.path)}`;
  return `${normText(m.album)}|${m.albumArtist ? normText(m.albumArtist) : M.dirOf(tr.path)}`;
}
const artistOf = (m) => m.albumArtist || m.artist || '';
const yearOf = (m) => (String(m.year || '').match(/\d{4}/) || [''])[0];
const genresOf = (m) => String(m.genre || '').split(/\s*[;/,]\s*|\s+\/\s+/).map((x) => x.trim()).filter(Boolean);

// Ordem exata do disco: disco → faixa → nome do arquivo.
export function discOrder(a, b) {
  const ma = M.trackMeta(a), mb = M.trackMeta(b);
  return discNo(ma) - discNo(mb) || trackNo(ma) - trackNo(mb) || collator.compare(a.path, b.path);
}

function sorter(sort, dir) {
  const k = (tr) => M.trackMeta(tr);
  const cmp = {
    title: (a, b) => collator.compare(k(a).title || '', k(b).title || ''),
    artist: (a, b) => collator.compare(artistOf(k(a)), artistOf(k(b))) || collator.compare(yearOf(k(a)), yearOf(k(b))) || collator.compare(k(a).album || '', k(b).album || '') || discOrder(a, b),
    album: (a, b) => collator.compare(k(a).album || '', k(b).album || '') || discOrder(a, b),
    year: (a, b) => collator.compare(yearOf(k(a)), yearOf(k(b))) || collator.compare(k(a).album || '', k(b).album || '') || discOrder(a, b),
    track: (a, b) => discOrder(a, b),
    duration: (a, b) => (k(a).tech?.duration || 0) - (k(b).tech?.duration || 0),
    added: (a, b) => (a.mtime || 0) - (b.mtime || 0),
    plays: (a, b) => M.stats(a.path).plays - M.stats(b.path).plays || M.stats(a.path).last - M.stats(b.path).last,
    rating: (a, b) => (Lib.meta(a.path).rating || 0) - (Lib.meta(b.path).rating || 0),
    quality: (a, b) => M.quality(a).score - M.quality(b).score || (k(a).tech?.sampleRate || 0) - (k(b).tech?.sampleRate || 0),
    folder: (a, b) => collator.compare(M.dirOf(a.path), M.dirOf(b.path)) || discOrder(a, b),
    genre: (a, b) => collator.compare(k(a).genre || '', k(b).genre || ''),
  }[sort] || ((a, b) => discOrder(a, b));
  return (a, b) => cmp(a, b) * dir;
}

function passes(tr, f) {
  const m = M.trackMeta(tr);
  if (f.text) {
    const q = normText(f.text);
    const hay = normText([m.title, m.artist, m.albumArtist, m.album, m.genre, m.year, m.composer, tr.name].join(' '));
    if (!q.split(' ').every((w) => hay.includes(w))) return false;
  }
  if (f.year) {
    const y = yearOf(m);
    if (f.year.endsWith('s')) { if (!y || `${y.slice(0, 3)}0s` !== f.year) return false; }
    else if (f.year === '-') { if (y) return false; }
    else if (y !== f.year) return false;
  }
  if (f.genre) {
    const g = genresOf(m).map(normText);
    if (f.genre === '-' ? g.length : !g.includes(normText(f.genre))) return false;
  }
  if (f.format && extOf(tr.name) !== f.format) return false;
  if (f.quality) {
    const q = M.quality(tr);
    if (f.quality === 'hires' && !q.hires) return false;
    if (f.quality === 'lossless' && !q.lossless) return false;
    if (f.quality === 'lossy' && q.lossless) return false;
  }
  if (f.rating || f.flag || f.label) {
    const lm = Lib.meta(tr.path);
    if (f.rating && (lm.rating || 0) < f.rating) return false;
    if (f.flag === 'pick' && lm.flag !== 'pick') return false;
    if (f.flag === 'reject' && lm.flag !== 'reject') return false;
    if (f.flag === 'unflagged' && lm.flag) return false;
    if (f.label && lm.label !== f.label) return false;
  }
  return true;
}
const filterActive = (f) => !!(f.text || f.year || f.genre || f.format || f.quality || f.rating || f.flag || f.label);

function totalTime(list) { return list.reduce((s, x) => s + (M.trackMeta(x).tech?.duration || 0), 0); }
function fmtLong(sec) {
  if (sec < 600) return fmtDuration(sec);
  const hh = Math.floor(sec / 3600), mm = Math.round((sec % 3600) / 60);
  return hh ? `${hh} h ${mm} min` : `${mm} min`;
}

// Faixa atual destacada na lista sem redesenhar a biblioteca inteira.
if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  // Abrir direto numa aba (Assistente, atalhos): vale na próxima renderização.
  window.addEventListener('gcp-music-tab', (e) => { const s = st(); s.sub = e.detail; s.group = null; s.folder = null; persist(); });
  window.addEventListener('gcp-music-track', (e) => {
    const p = e.detail?.path;
    for (const r of document.querySelectorAll('.mus-row[data-path]')) r.classList.toggle('on', r.dataset.path === p);
  });
}

function coverEl(src, cls = 'mus-thumb', size = 18) {
  return src ? h('img', { class: cls, src, alt: '', loading: 'lazy', draggable: 'false' }) : h('span', { class: `${cls} empty` }, iconEl('disc', size));
}

function stars(paths, value, after) {
  return h('span', { class: 'lib-stars mus-stars', onclick: (e) => e.stopPropagation() }, [1, 2, 3, 4, 5].map((n) =>
    h('button', { class: `star ${value >= n ? 'on' : ''}`, title: `${n}★`, onclick: () => { Lib.setMeta(paths, { rating: value === n ? 0 : n }); after?.(); } }, '★')));
}

// ---------- Mover faixas para outro álbum (uma ou várias) ----------
export async function moveToAlbum(items, ctx, target = null) {
  if (!items?.length) return;
  const T = await import('./tag-editor.js');
  const albums = (ctx.albums?.() || []).filter((g) => g.album);
  const canWrite = await T.canWriteTags().catch(() => false);
  const apply = async (g, name, { useInfo = true, writeFiles = canWrite } = {}) => {
    const album = (g?.album || name || '').trim();
    if (!album) return;
    const changes = items.map((item) => {
      const cur = M.trackMeta(item);
      const patch = {};
      if (cur.album !== album) patch.album = album;
      if (g && useInfo) {
        const aa = M.trackMeta(g.tracks[0]).albumArtist || (g.artists?.size === 1 ? [...g.artists][0] : '');
        if (aa && cur.albumArtist !== aa) patch.albumArtist = aa;
        if (g.year && cur.year !== g.year) patch.year = g.year;
        if (g.cover && !cur.cover) patch.cover = g.cover;
      }
      return { item, patch };
    });
    const r = await T.applyChanges(changes, { writeFiles, label: t('mus_move_album_saving') });
    if (r.saved) toast(t('mus_moved_to_album', r.saved, album), 'ok');
    ctx.refresh?.();
  };
  if (target) { await apply(target); return; }
  const listId = `alb-${Math.random().toString(36).slice(2)}`;
  const inp = h('input', { class: 'text', list: listId, placeholder: t('mus_move_album_ph'), value: '' });
  const dl = h('datalist', { id: listId }, albums.map((g) => h('option', { value: g.album }, [g.artist, g.year].filter(Boolean).join(' · '))));
  let useInfo = true, writeFiles = canWrite;
  const grid = h('div', { class: 'mv-alb-grid' }, albums.slice(0, 60).map((g) => h('button', { type: 'button', class: 'mv-alb', onclick: (e) => { inp.value = g.album; for (const b of grid.children) b.classList.toggle('on', b === e.currentTarget); } },
    g.cover ? h('img', { src: g.cover, alt: '' }) : h('span', { class: 'mv-alb-ph' }, iconEl('disc', 18)),
    h('b', { class: 'ellipsis' }, g.album), h('small', { class: 'muted ellipsis' }, [g.artist, g.year].filter(Boolean).join(' · ')))));
  const md = modal({
    title: t('mus_move_album_n', items.length),
    body: h('div', { class: 'col gap' },
      field(t('mus_move_album_to'), h('div', {}, inp, dl)),
      albums.length ? h('small', { class: 'muted upper' }, t('mus_move_album_pick')) : null,
      albums.length ? grid : null,
      h('label', { class: 'switch-row' }, h('input', { type: 'checkbox', checked: useInfo, onchange: (e) => { useInfo = e.target.checked; } }), h('span', {}, t('mus_move_album_info'))),
      h('label', { class: 'switch-row' }, h('input', { type: 'checkbox', checked: writeFiles, disabled: !canWrite, onchange: (e) => { writeFiles = e.target.checked; } }), h('span', {}, t('mus_move_album_write')))),
    footer: [btn(t('cancel'), '', () => md.close(), 'ghost'), btn(t('mus_move_album'), 'disc', async () => {
      const name = inp.value.trim();
      if (!name) { inp.focus(); return; }
      md.close();
      const g = albums.find((x) => x.album.toLowerCase() === name.toLowerCase());
      await apply(g || null, name, { useInfo, writeFiles });
    }, 'primary')],
  });
  setTimeout(() => inp.focus(), 50);
}

// ---------- Menu de contexto de faixas ----------
export function trackMenu(items, ctx) {
  const paths = items.map((x) => x.path);
  const lm = Lib.meta(paths[0]);
  const one = items.length === 1;
  const m = one ? M.trackMeta(items[0]) : null;
  return [
    { label: t('mus_play_now'), icon: 'play', action: () => M.playTrack(items[0], items.length > 1 ? items : ctx.list) },
    { label: t('mus_play_next'), icon: 'skipForward', action: () => M.playNext(items) },
    { label: t('mus_add_queue'), icon: 'list', action: () => M.addToQueue(items) },
    { label: t('mus_add_playlist'), icon: 'plus', sub: M.playlistMenu(paths, ctx.refresh) },
    '-',
    { label: M.isFavorite(paths[0]) ? t('mus_unfavorite') : t('mus_favorite'), icon: 'heart', action: () => { M.toggleFavorite(paths); ctx.refresh(); } },
    { label: t('mus_rate'), icon: 'star', sub: [0, 1, 2, 3, 4, 5].map((n) => ({ label: n ? '★'.repeat(n) : t('lib_no_rating'), icon: 'star', checked: (lm.rating || 0) === n, action: () => { Lib.setMeta(paths, { rating: n }); ctx.refresh(); } })) },
    { label: t('mus_color_label'), icon: 'tag', sub: [...Lib.LABELS.map((l) => ({ label: t(`lib_label_${l.id}`), color: l.hex, checked: lm.label === l.id, action: () => { Lib.setMeta(paths, { label: lm.label === l.id ? null : l.id }); ctx.refresh(); } })), { label: t('lib_label_none'), icon: 'x', action: () => { Lib.setMeta(paths, { label: null }); ctx.refresh(); } }] },
    '-',
    { label: one ? t('tag_editor') : t('tag_editor_n', items.length), icon: 'tags', action: () => import('./tag-editor.js').then((T) => T.openTagEditor(items, { onSaved: ctx.refresh })) },
    { label: t('tag_search_online'), icon: 'globe', action: () => import('./tag-editor.js').then((T) => T.openAlbumSearch(items, { onSaved: ctx.refresh })) },
    { label: t('tag_renamer'), icon: 'type', action: () => import('./tag-editor.js').then((T) => T.openRenamer(items, { onDone: ctx.reload })) },
    { label: one ? t('mus_move_album') : t('mus_move_album_n', items.length), icon: 'disc', action: () => moveToAlbum(items, ctx) },
    { label: t('usb_send'), icon: 'usb', action: () => import('./usb-import.js').then((U) => U.openUSBSend(items)) },
    one && m?.album ? { label: t('mus_open_album'), icon: 'disc', action: () => { st().sub = 'albums'; st().group = albumKey(items[0]); ctx.refresh(); } } : null,
    one && artistOf(m) ? { label: t('mus_open_artist'), icon: 'user', action: () => { st().sub = 'artists'; st().group = normText(artistOf(m)); ctx.refresh(); } } : null,
    ctx.playlist ? { label: t('mus_playlist_remove_track'), icon: 'x', action: () => { M.removeFromPlaylist(ctx.playlist, paths); ctx.refresh(); } } : null,
    '-',
    { label: t('mus_copy_files'), icon: 'copy', action: async () => { try { await P().clip.writeFiles(paths); toast(t('mus_copied_files', paths.length), 'ok'); } catch { toast(t('mus_copy_fail'), 'error'); } } },
    one ? { label: t('mus_copy_info'), icon: 'type', action: async () => { await P().clip.writeText([m.artist, m.title].filter(Boolean).join(' — ') + (m.album ? ` (${m.album}${m.year ? `, ${m.year}` : ''})` : '')); toast(t('copied'), 'ok'); } } : null,
    { label: t('wa_share'), icon: 'whatsapp', action: () => import('./whatsapp.js').then((W) => W.shareFiles(paths)) },
    { label: t('audio_studio_edit'), icon: 'waveform', action: () => import('./audio-studio.js').then((A) => A.openAudioStudio({ file: items[0], onSaved: ctx.reload })) },
    { label: t('conv_title'), icon: 'zap', action: () => ctx.opts.onOpenConverter?.(items) },
    one && P().fs.reveal ? { label: t('show_in_folder'), icon: 'folder', action: () => P().fs.reveal(items[0].path) } : null,
    { label: t('lib_remove_only'), icon: 'x', action: () => ctx.opts.onRemoveFromLib?.(paths) },
    { label: t('move_to_trash'), icon: 'trash', danger: true, action: () => ctx.opts.onTrash?.(paths) },
  ];
}

// ---------- Tela principal ----------
export function renderMusicLibrary(allItems, opts = {}) {
  const s = st();
  const mode = opts.mode || 'center';
  const tracksAll = allItems.filter((x) => isAudio(x.name));
  const root = h('div', { class: `col gap mus-lib mode-${mode}` });
  const refresh = () => { const n = renderMusicLibrary(allItems, opts); root.replaceWith(n); };
  const reload = () => opts.onRefresh?.();

  // Leitura das tags em segundo plano (atualiza a tela aos poucos)
  if (tracksAll.some((tr) => !M.isIndexed(tr))) {
    M.indexTracks(tracksAll, (done, total) => {
      const el = root.querySelector('.mus-indexing');
      if (el) el.textContent = t('mus_indexing', done, total);
      if (done >= total) setTimeout(() => { if (root.isConnected) refresh(); }, 200);
    });
  }
  const indexingLine = tracksAll.some((tr) => !M.isIndexed(tr)) ? h('small', { class: 'muted mus-indexing' }, t('mus_indexing', tracksAll.filter(M.isIndexed).length, tracksAll.length)) : null;

  const ctx = { list: [], refresh, reload, opts, playlist: null };
  const visibleTracks = tracksAll.filter((tr) => passes(tr, s.f));

  // Cabeçalho com números da coleção e ações principais
  const albumsCount = new Set(tracksAll.map((tr) => albumKey(tr))).size;
  const lossless = tracksAll.filter((x) => M.quality(x).lossless).length;
  const headStats = h('div', { class: 'mus-stats' },
    h('span', {}, iconEl('music', 14), t('mus_tracks_n', tracksAll.length)),
    h('span', {}, iconEl('disc', 14), t('mus_albums_n', albumsCount)),
    h('span', {}, iconEl('clock', 14), fmtLong(totalTime(tracksAll))),
    lossless ? h('span', {}, iconEl('waveform', 14), `${lossless} ${t('mus_lossless').toLowerCase()}`) : null,
    indexingLine);

  const actions = h('div', { class: 'row gap-sm wrap mus-actions' },
    tracksAll.length ? btn(t('mus_play_all'), 'play', () => { const l = currentList(); if (l.length) M.playTrack(l[0], l); }, 'primary sm') : null,
    tracksAll.length ? btn(t('mus_shuffle_all'), 'shuffle', () => M.playShuffled(currentList()), 'ghost sm') : null,
    btn(t('usb_short'), 'usb', () => import('./usb-import.js').then((U) => U.openUSBImport({ onDone: opts.onImported || reload, kind: 'audio' })), 'ghost sm', t('usb_import')),
    btn(t('audio_studio_short'), 'mic', () => import('./audio-studio.js').then((A) => A.openAudioStudio({ onSaved: opts.onImported || reload })), 'ghost sm', t('audio_studio')),
    tracksAll.length ? btn(t('org_title'), 'folder', () => opts.onOpenOrganizer?.(tracksAll), 'ghost sm') : null,
    tracksAll.length ? btn(t('conv_title'), 'zap', () => opts.onOpenConverter?.(sel.size ? tracksAll.filter((x) => sel.has(x.path)) : tracksAll), 'ghost sm') : null);

  // Abas da central
  const subs = [
    { value: 'tracks', label: t('mus_sub_tracks'), icon: 'music' },
    { value: 'albums', label: t('mus_sub_albums'), icon: 'disc' },
    { value: 'artists', label: t('mus_sub_artists'), icon: 'user' },
    { value: 'genres', label: t('mus_sub_genres'), icon: 'tag' },
    { value: 'years', label: t('mus_sub_years'), icon: 'calendar' },
    { value: 'folders', label: t('mus_sub_folders'), icon: 'folder' },
    { value: 'playlists', label: t('mus_playlists'), icon: 'list' },
    { value: 'diagnose', label: t('mus_sub_diagnose'), icon: 'stethoscope' },
  ];
  if (mode === 'gallery' && !['tracks', 'albums'].includes(s.sub)) s.sub = 'tracks';
  const tabs = mode === 'center'
    ? segmented(subs, s.sub, (v) => { s.sub = v; s.group = null; s.folder = null; sel.clear(); persist(); refresh(); }, 'mus-tabs')
    : null;

  function currentList() { return ctx.list.length ? ctx.list : visibleTracks; }

  // Barra de ferramentas: visualização, ordenação, filtros e busca
  const viewKey = mode === 'gallery' ? 'gview' : 'view';
  // Nas abas de grupos (álbuns, artistas, gêneros, anos, pastas) os botões mudam a forma dos cartões.
  const modeKey = s.sub === 'tracks' || (s.group && s.sub !== 'artists') ? viewKey : 'gmode';
  if (!s.gmode) s.gmode = 'covers';
  const toolbar = () => {
    const years = [...new Set(tracksAll.map((x) => yearOf(M.trackMeta(x))).filter(Boolean))].sort().reverse();
    const decades = [...new Set(years.map((y) => `${y.slice(0, 3)}0s`))];
    const genres = [...new Set(tracksAll.flatMap((x) => genresOf(M.trackMeta(x))))].sort(collator.compare);
    const formats = [...new Set(tracksAll.map((x) => extOf(x.name)))].sort();
    const f = s.f;
    const setF = (patch) => { Object.assign(f, patch); persist(); refresh(); };
    const search = h('input', { class: 'text mus-search', type: 'search', placeholder: t('mus_search_ph'), value: f.text,
      oninput: (e) => { clearTimeout(toolbar.timer); const v = e.target.value; toolbar.timer = setTimeout(() => { f.text = v; const pos = e.target.selectionStart; refresh(); const n = document.querySelector('.mus-lib .mus-search'); n?.focus(); n?.setSelectionRange(pos, pos); }, 200); } });
    const select = (value, options, onChange, title) => h('select', { class: `sel sm ${value ? 'on' : ''}`, title, onchange: (e) => onChange(e.target.value) }, options.map(([v, l]) => h('option', { value: v, selected: v === value }, l)));
    return h('div', { class: 'mus-toolbar' },
      h('div', { class: 'row gap-sm wrap' },
        segmented([
          { value: 'list', icon: 'list', title: t('mus_view_list') },
          { value: 'table', icon: 'justified', title: t('mus_view_table') },
          { value: 'covers', icon: 'grid', title: t('mus_view_covers') },
          { value: 'compact', icon: 'menu', title: t('mus_view_compact') },
        ], s[modeKey], (v) => { s[modeKey] = v; persist(); refresh(); }, 'icon-seg'),
        select(s.sort, [['artist', t('mus_sort_artist')], ['album', t('mus_sort_album')], ['title', t('mus_sort_title')], ['year', t('mus_sort_year')], ['track', t('mus_sort_track')], ['folder', t('mus_sort_folder')], ['genre', t('mus_col_genre')], ['duration', t('mus_sort_duration')], ['added', t('mus_sort_added')], ['plays', t('mus_sort_plays')], ['rating', t('mus_sort_rating')], ['quality', t('mus_sort_quality')]], (v) => { s.sort = v; persist(); refresh(); }, t('sort_by')),
        iconBtn(s.dir > 0 ? 'arrowUp' : 'chevronDown', t('sort_dir'), () => { s.dir = -s.dir; persist(); refresh(); }, 'sm'),
        h('span', { class: 'grow' }),
        actions),
      h('div', { class: `lib-filter mus-filter ${filterActive(f) ? 'active' : ''}` },
        iconEl('search', 14), search,
        select(f.year, [['', t('mus_filter_all_years')], ...decades.map((d) => [d, t('mus_filter_decade', d.slice(0, 4))]), ...years.map((y) => [y, y]), ['-', t('mus_unknown_year')]], (v) => setF({ year: v }), t('mus_col_year')),
        select(f.genre, [['', t('mus_filter_all_genres')], ...genres.map((g) => [g, g]), ['-', t('mus_unknown_genre')]], (v) => setF({ genre: v }), t('mus_col_genre')),
        select(f.format, [['', t('mus_filter_all_formats')], ...formats.map((x) => [x, x.toUpperCase()])], (v) => setF({ format: v }), t('mus_col_quality')),
        select(f.quality, [['', t('mus_col_quality')], ['hires', t('mus_filter_hires')], ['lossless', t('mus_filter_lossless')], ['lossy', t('mus_lossy')]], (v) => setF({ quality: v })),
        h('div', { class: 'lib-stars', title: t('lib_filter_stars') }, [1, 2, 3, 4, 5].map((n) => h('button', { class: `star ${f.rating >= n ? 'on' : ''}`, onclick: () => setF({ rating: f.rating === n ? 0 : n }) }, '★'))),
        segmented([{ value: '', label: t('lib_all') }, { value: 'pick', icon: 'heart', title: t('mus_favorites') }, { value: 'unflagged', label: '—', title: t('lib_unflagged') }, { value: 'reject', icon: 'xCircle', title: t('lib_flag_reject') }], f.flag, (v) => setF({ flag: v }), 'sm'),
        h('div', { class: 'lib-labels' }, Lib.LABELS.map((l) => h('button', { class: `lab ${f.label === l.id ? 'on' : ''}`, style: { background: l.hex }, title: t(`lib_label_${l.id}`), onclick: () => setF({ label: f.label === l.id ? '' : l.id }) }))),
        filterActive(f) ? btn(t('lib_filter_clear'), 'x', () => { s.f = { ...DEFAULT_STATE.f }; persist(); refresh(); }, 'ghost xs') : null));
  };

  const selBar = () => {
    if (!sel.size) return null;
    const items = tracksAll.filter((x) => sel.has(x.path));
    return h('div', { class: 'mus-selbar' },
      h('b', {}, t('mus_selected_n', items.length)),
      btn(t('mus_play_now'), 'play', () => M.playTrack(items[0], items), 'primary xs'),
      btn(t('mus_play_next'), 'skipForward', () => M.playNext(items), 'ghost xs'),
      btn(t('mus_add_queue'), 'list', () => M.addToQueue(items), 'ghost xs'),
      btn(t('mus_add_playlist'), 'plus', (e) => { const r = e.currentTarget.getBoundingClientRect(); contextMenu(r.left, r.bottom + 4, M.playlistMenu(items.map((x) => x.path), refresh)); }, 'ghost xs'),
      btn(t('tag_editor'), 'tags', () => import('./tag-editor.js').then((T) => T.openTagEditor(items, { onSaved: refresh })), 'ghost xs'),
      btn(t('tag_search_online'), 'globe', () => import('./tag-editor.js').then((T) => T.openAlbumSearch(items, { onSaved: refresh })), 'ghost xs'),
      btn(t('tag_renamer'), 'type', () => import('./tag-editor.js').then((T) => T.openRenamer(items, { onDone: reload })), 'ghost xs'),
      btn(t('mus_move_album'), 'disc', () => moveToAlbum(items, ctx), 'ghost xs'),
      btn(t('usb_send'), 'usb', () => import('./usb-import.js').then((U) => U.openUSBSend(items)), 'ghost xs'),
      stars(items.map((x) => x.path), 0, refresh),
      iconBtn('heart', t('mus_favorite'), () => { M.toggleFavorite(items.map((x) => x.path)); refresh(); }, 'xs'),
      iconBtn('copy', t('mus_copy_files'), async () => { await P().clip.writeFiles(items.map((x) => x.path)); toast(t('mus_copied_files', items.length), 'ok'); }, 'xs'),
      iconBtn('whatsapp', t('wa_share'), () => import('./whatsapp.js').then((W) => W.shareFiles(items.map((x) => x.path))), 'xs'),
      iconBtn('more', t('more'), (e) => contextMenu(e.clientX, e.clientY, trackMenu(items, ctx)), 'xs'),
      h('span', { class: 'grow' }),
      btn(t('mus_select_all'), 'check', () => { for (const x of currentList()) sel.add(x.path); refresh(); }, 'ghost xs'),
      btn(t('mus_clear_sel'), 'x', () => { sel.clear(); refresh(); }, 'ghost xs'));
  };

  // Voltar bem visível (também com Esc / botão voltar do mouse, via histórico de navegação)
  const backBtn = () => btn(t('sc_nav_back'), 'chevronLeft', () => { s.group = null; refresh(); }, 'sm mus-back', t('sc_nav_back'));
  // ---------- Lista de faixas ----------
  const trackList = (list, { viewMode = s[viewKey], showAlbum = true, numbered = false, playlist = null } = {}) => {
    ctx.list = list;
    ctx.playlist = playlist;
    if (!list.length) return h('div', { class: 'lib-empty' }, iconEl('music', 32), h('p', {}, tracksAll.length ? t('mus_filter_empty') : t('mus_empty')));
    const cur = M.currentTrack();
    const onRowClick = (e, tr, i) => {
      if (e.target.closest('button, input, select')) return;
      if (e.ctrlKey || e.metaKey) { if (sel.has(tr.path)) sel.delete(tr.path); else sel.add(tr.path); lastClicked = i; refresh(); return; }
      if (e.shiftKey && lastClicked >= 0) { const [a, b] = [Math.min(lastClicked, i), Math.max(lastClicked, i)]; for (let k = a; k <= b; k++) sel.add(list[k].path); refresh(); return; }
      if (sel.size) { if (sel.has(tr.path)) sel.delete(tr.path); else sel.add(tr.path); lastClicked = i; refresh(); return; }
      lastClicked = i;
      M.playTrack(tr, list);
    };
    const onCtx = (e, tr) => {
      e.preventDefault();
      const items = sel.has(tr.path) ? list.filter((x) => sel.has(x.path)) : [tr];
      contextMenu(e.clientX, e.clientY, trackMenu(items, ctx));
    };
    const check = (tr) => h('input', { type: 'checkbox', class: 'mus-check', checked: sel.has(tr.path), onclick: (e) => e.stopPropagation(), onchange: (e) => { if (e.target.checked) sel.add(tr.path); else sel.delete(tr.path); refresh(); } });
    const drag = (tr) => ({ draggable: 'true', ondragstart: (e) => { const paths = sel.has(tr.path) ? [...sel] : [tr.path]; e.dataTransfer.setData('text/gcp-paths', JSON.stringify(paths)); e.dataTransfer.effectAllowed = 'copy'; } });

    if (viewMode === 'covers') {
      return h('div', { class: 'mus-cover-grid' }, list.map((tr, i) => {
        const m = M.trackMeta(tr);
        return h('div', { class: `mus-card ${cur?.path === tr.path ? 'on' : ''} ${sel.has(tr.path) ? 'picked' : ''}`, ...drag(tr), onclick: (e) => onRowClick(e, tr, i), oncontextmenu: (e) => onCtx(e, tr) },
          h('div', { class: 'mus-card-art' }, coverEl(m.cover, 'mus-card-img', 34),
            h('button', { class: 'mus-card-play', title: t('mus_play_now'), onclick: (e) => { e.stopPropagation(); M.playTrack(tr, list); } }, iconEl(cur?.path === tr.path && M.isPlaying() ? 'pause' : 'play', 18)),
            check(tr), M.qualityBadge(tr, 'xs corner')),
          h('b', { class: 'ellipsis', title: m.title }, m.title),
          h('small', { class: 'muted ellipsis' }, artistOf(m) || m.artist || '—'),
          h('div', { class: 'row gap-xs mus-card-foot' }, stars([tr.path], Lib.meta(tr.path).rating || 0, refresh), M.isFavorite(tr.path) ? iconEl('heart', 12) : null));
      }));
    }
    if (viewMode === 'table') {
      const colSort = (key, label) => h('button', { class: `th ${s.sort === key ? 'on' : ''}`, onclick: () => { if (s.sort === key) s.dir = -s.dir; else { s.sort = key; s.dir = 1; } persist(); refresh(); } }, label, s.sort === key ? (s.dir > 0 ? ' ▲' : ' ▼') : '');
      return h('div', { class: 'mus-table' },
        h('div', { class: 'mt-row mt-head' }, h('span', {}), colSort('track', '#'), colSort('title', t('mus_col_title')), colSort('artist', t('mus_col_artist')), colSort('album', t('mus_col_album')), colSort('year', t('mus_col_year')), colSort('genre', t('mus_col_genre')), colSort('duration', t('mus_col_time')), colSort('quality', t('mus_col_quality')), colSort('rating', t('mus_col_rating')), colSort('plays', '▶')),
        ...list.map((tr, i) => {
          const m = M.trackMeta(tr);
          return h('div', { class: `mt-row ${cur?.path === tr.path ? 'on' : ''} ${sel.has(tr.path) ? 'picked' : ''}`, ...drag(tr), onclick: (e) => onRowClick(e, tr, i), oncontextmenu: (e) => onCtx(e, tr) },
            check(tr),
            h('span', { class: 'mono small muted' }, cur?.path === tr.path ? iconEl(M.isPlaying() ? 'play' : 'pause', 12) : (m.track ? String(trackNo(m)) : '')),
            h('span', { class: 'ellipsis' }, M.isFavorite(tr.path) ? h('i', { class: 'fav-dot' }, '♥ ') : null, m.title),
            h('span', { class: 'ellipsis muted' }, m.artist),
            h('span', { class: 'ellipsis muted' }, m.album),
            h('span', { class: 'muted small' }, yearOf(m)),
            h('span', { class: 'ellipsis muted small' }, m.genre),
            h('span', { class: 'mono small muted' }, m.tech?.duration ? fmtDuration(m.tech.duration) : ''),
            h('span', {}, M.qualityBadge(tr, 'xs')),
            stars([tr.path], Lib.meta(tr.path).rating || 0, refresh),
            h('span', { class: 'mono small muted' }, String(M.stats(tr.path).plays || '')));
        }));
    }
    const compact = viewMode === 'compact';
    return h('div', { class: `mus-list ${compact ? 'compact' : ''}` }, list.map((tr, i) => {
      const m = M.trackMeta(tr);
      const playing = cur?.path === tr.path;
      const lm = Lib.meta(tr.path);
      return h('div', { class: `mus-row ${playing ? 'on' : ''} ${sel.has(tr.path) ? 'picked' : ''} ${lm.flag === 'reject' ? 'rejected' : ''}`, 'data-path': tr.path, ...drag(tr), onclick: (e) => onRowClick(e, tr, i), oncontextmenu: (e) => onCtx(e, tr) },
        check(tr),
        numbered ? h('span', { class: 'mono small muted mus-num' }, playing ? iconEl(M.isPlaying() ? 'play' : 'pause', 12) : String(trackNo(m) || i + 1)) : null,
        compact ? null : h('span', { class: 'mus-thumb-wrap' }, coverEl(m.cover), h('span', { class: 'mus-thumb-play' }, iconEl(playing && M.isPlaying() ? 'pause' : 'play', 16))),
        h('div', { class: 'grow ellipsis mus-row-meta' },
          h('b', { class: 'ellipsis' }, m.title),
          h('small', { class: 'muted ellipsis' }, [m.artist, showAlbum ? m.album : '', showAlbum ? yearOf(m) : ''].filter(Boolean).join(' · ') || tr.name)),
        lm.label ? h('i', { class: 'tm-label', style: { background: Lib.LABELS.find((l) => l.id === lm.label)?.hex } }) : null,
        M.qualityBadge(tr, 'xs'),
        h('span', { class: 'mono small muted mus-dur' }, m.tech?.duration ? fmtDuration(m.tech.duration) : ''),
        compact ? null : stars([tr.path], lm.rating || 0, refresh),
        iconBtn('heart', t('mus_favorite'), () => { M.toggleFavorite([tr.path]); refresh(); }, `xs mus-fav ${M.isFavorite(tr.path) ? 'on' : ''}`),
        iconBtn('more', t('more'), (e) => { e.stopPropagation(); onCtx(e, tr); }, 'xs'));
    }));
  };

  // ---------- Álbuns ----------
  const buildAlbums = (list) => {
    const map = new Map();
    for (const tr of list) {
      const m = M.trackMeta(tr);
      const key = albumKey(tr, m);
      if (!map.has(key)) map.set(key, { key, album: m.album || M.dirOf(tr.path).split(/[/\\]/).pop(), artist: artistOf(m), year: yearOf(m), cover: m.cover || '', tracks: [], artists: new Set() });
      const g = map.get(key);
      if (!g.cover && m.cover) g.cover = m.cover;
      if (!g.year && yearOf(m)) g.year = yearOf(m);
      if (m.artist) g.artists.add(m.artist);
      g.tracks.push(tr);
    }
    for (const g of map.values()) {
      g.tracks.sort(discOrder);
      if (!g.artist) g.artist = g.artists.size > 1 ? t('mus_various') : [...g.artists][0] || '';
    }
    const arr = [...map.values()];
    const by = s.sort === 'year' ? (a, b) => collator.compare(a.year, b.year) || collator.compare(a.album, b.album)
      : s.sort === 'album' || s.sort === 'title' ? (a, b) => collator.compare(a.album, b.album)
        : s.sort === 'added' ? (a, b) => Math.max(...a.tracks.map((x) => x.mtime || 0)) - Math.max(...b.tracks.map((x) => x.mtime || 0))
          : (a, b) => collator.compare(a.artist, b.artist) || collator.compare(a.year, b.year) || collator.compare(a.album, b.album);
    return arr.sort((a, b) => by(a, b) * s.dir);
  };
  const albumGrid = (albums) => albums.length ? h('div', { class: 'mus-album-grid' }, albums.map((g) =>
    h('div', { class: 'mus-album', title: t('mus_drop_album_hint'), onclick: () => { s.group = g.key; refresh(); }, oncontextmenu: (e) => { e.preventDefault(); contextMenu(e.clientX, e.clientY, trackMenu(g.tracks, ctx)); },
      ondragover: (e) => { if ([...e.dataTransfer.types].includes('text/gcp-paths')) { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; e.currentTarget.classList.add('drop'); } },
      ondragleave: (e) => e.currentTarget.classList.remove('drop'),
      ondrop: (e) => {
        e.currentTarget.classList.remove('drop');
        let paths = [];
        try { paths = JSON.parse(e.dataTransfer.getData('text/gcp-paths') || '[]'); } catch { paths = []; }
        const byPath = new Map(tracksAll.map((x) => [x.path, x]));
        const items = paths.map((p) => byPath.get(p)).filter((x) => x && albumKey(x) !== g.key);
        if (!items.length) return;
        e.preventDefault();
        confirmMove(items, g);
      } },
      h('div', { class: 'mus-card-art' }, coverEl(g.cover, 'mus-card-img', 40),
        h('button', { class: 'mus-card-play', title: t('mus_album_play'), onclick: (e) => { e.stopPropagation(); M.playTrack(g.tracks[0], g.tracks); } }, iconEl('play', 20))),
      h('b', { class: 'ellipsis', title: g.album }, g.album),
      h('small', { class: 'muted ellipsis' }, [g.artist, g.year].filter(Boolean).join(' · ')),
      h('small', { class: 'muted' }, t('mus_tracks_n', g.tracks.length)))))
    : h('div', { class: 'lib-empty' }, iconEl('disc', 32), h('p', {}, t('mus_empty')));

  ctx.albums = () => buildAlbums(tracksAll);
  const confirmMove = (items, g) => {
    const md = modal({
      title: t('mus_move_album_n', items.length),
      body: h('p', {}, t('mus_move_album_confirm', items.length, g.album)),
      footer: [btn(t('cancel'), '', () => md.close(), 'ghost'), btn(t('mus_move_album'), 'disc', () => { md.close(); moveToAlbum(items, ctx, g); }, 'primary')],
    });
  };
  const albumPage = (g) => {
    const first = M.trackMeta(g.tracks[0]);
    const discs = new Map();
    for (const tr of g.tracks) { const d = discNo(M.trackMeta(tr)); if (!discs.has(d)) discs.set(d, []); discs.get(d).push(tr); }
    const quals = [...new Set(g.tracks.map((x) => M.quality(x).label))].join(' · ');
    const genres = [...new Set(g.tracks.flatMap((x) => genresOf(M.trackMeta(x))))].join(', ');
    return h('div', { class: 'col gap' },
      h('div', { class: 'mus-album-head' },
        coverEl(g.cover, 'mus-album-cover', 60),
        h('div', { class: 'col gap-sm grow' },
          h('small', { class: 'muted upper' }, t('mus_field_album')),
          h('h2', {}, g.album),
          h('div', { class: 'row gap-sm wrap' },
            g.artist ? h('button', { class: 'link', onclick: () => { s.sub = 'artists'; s.group = normText(g.artist); refresh(); } }, g.artist) : null,
            g.year ? h('span', { class: 'muted' }, g.year) : null,
            genres ? h('span', { class: 'muted' }, genres) : null,
            h('span', { class: 'muted' }, `${t('mus_tracks_n', g.tracks.length)} · ${fmtLong(totalTime(g.tracks))}`),
            quals ? h('span', { class: 'q-badge' }, quals) : null),
          first.albumArtist && g.artists.size > 1 ? h('small', { class: 'muted' }, [...g.artists].slice(0, 6).join(', ')) : null,
          h('div', { class: 'row gap-sm wrap' },
            btn(t('mus_album_play'), 'play', () => M.playTrack(g.tracks[0], g.tracks), 'primary sm'),
            btn(t('mus_shuffle'), 'shuffle', () => M.playShuffled(g.tracks), 'ghost sm'),
            btn(t('mus_play_next'), 'skipForward', () => M.playNext(g.tracks), 'ghost sm'),
            btn(t('mus_add_queue'), 'list', () => M.addToQueue(g.tracks), 'ghost sm'),
            btn(t('mus_add_playlist'), 'plus', (e) => { const r = e.currentTarget.getBoundingClientRect(); contextMenu(r.left, r.bottom + 4, M.playlistMenu(g.tracks.map((x) => x.path), refresh)); }, 'ghost sm'),
            btn(t('tag_editor'), 'tags', () => import('./tag-editor.js').then((T) => T.openTagEditor(g.tracks, { onSaved: refresh })), 'sm', t('mus_album_edit')),
            btn(t('tag_search_online'), 'globe', () => import('./tag-editor.js').then((T) => T.openAlbumSearch(g.tracks, { onSaved: refresh })), 'ghost sm'),
            btn(t('usb_send'), 'usb', () => import('./usb-import.js').then((U) => U.openUSBSend(g.tracks)), 'ghost sm')))),
      ...[...discs.entries()].sort((a, b) => a[0] - b[0]).map(([d, list]) => h('div', { class: 'col gap-sm' },
        discs.size > 1 ? h('h4', { class: 'mus-disc-h' }, iconEl('disc', 14), t('mus_disc', d)) : null,
        trackList(list, { viewMode: s[viewKey] || 'list', showAlbum: false, numbered: true }))),
      h('small', { class: 'muted' }, t('mus_album_order_hint')));
  };

  // ---------- Artistas ----------
  const buildArtists = (list) => {
    const map = new Map();
    for (const tr of list) {
      const m = M.trackMeta(tr);
      const names = new Set([artistOf(m) || t('mus_unknown_artist')]);
      for (const name of names) {
        const key = normText(name);
        if (!map.has(key)) map.set(key, { key, name, cover: '', tracks: [], albums: new Set() });
        const g = map.get(key);
        if (!g.cover && m.cover) g.cover = m.cover;
        g.tracks.push(tr);
        g.albums.add(albumKey(tr, m));
      }
    }
    return [...map.values()].sort((a, b) => collator.compare(a.name, b.name) * s.dir);
  };

  // ---------- Pastas (estrutura original do computador) ----------
  const folderView = () => {
    const sep = (p) => (p.includes('\\') && !p.includes('/') ? '\\' : '/');
    const roots = (opts.roots || []).filter((r) => tracksAll.some((x) => x.path.startsWith(r)));
    const cur = s.folder;
    if (!cur) {
      const rootCards = roots.length ? roots : [...new Set(tracksAll.map((x) => M.dirOf(x.path)))];
      return h('div', { class: 'col gap' },
        h('h4', {}, t('mus_folder_root')),
        h('div', { class: 'mus-folder-grid' }, rootCards.map((r) => folderCard(r, r))));
    }
    const prefix = cur.endsWith(sep(cur)) ? cur : cur + sep(cur);
    const inside = visibleTracks.filter((x) => x.path.startsWith(prefix));
    const direct = inside.filter((x) => M.dirOf(x.path) === cur).sort(discOrder);
    const subs = [...new Set(inside.filter((x) => M.dirOf(x.path) !== cur).map((x) => prefix + x.path.slice(prefix.length).split(/[/\\]/)[0]))].sort(collator.compare);
    const rootOf = roots.find((r) => cur.startsWith(r)) || '';
    const crumbs = [];
    let acc = rootOf || cur;
    crumbs.push(acc);
    if (rootOf) for (const part of cur.slice(rootOf.length).split(/[/\\]/).filter(Boolean)) { acc = acc + sep(cur) + part; crumbs.push(acc); }
    const allSorted = [...inside].sort((a, b) => collator.compare(a.path, b.path));
    return h('div', { class: 'col gap' },
      h('div', { class: 'row gap-xs wrap mus-crumbs' },
        btn(t('mus_folder_root'), 'home', () => { s.folder = null; refresh(); }, 'ghost xs'),
        ...crumbs.map((c) => [h('span', { class: 'muted' }, '›'), btn(c.split(/[/\\]/).pop() || c, '', () => { s.folder = c; refresh(); }, `ghost xs ${c === cur ? 'on' : ''}`)]).flat()),
      h('div', { class: 'row gap-sm wrap' },
        allSorted.length ? btn(t('mus_folder_play'), 'play', () => M.playTrack(allSorted[0], allSorted), 'primary sm') : null,
        allSorted.length ? btn(t('mus_add_queue'), 'list', () => M.addToQueue(allSorted), 'ghost sm') : null,
        subs.length ? h('small', { class: 'muted' }, t('mus_folder_subfolders', subs.length)) : null,
        h('small', { class: 'muted' }, t('mus_tracks_n', inside.length))),
      subs.length ? h('div', { class: 'mus-folder-grid' }, subs.map((d) => folderCard(d, d.split(/[/\\]/).pop()))) : null,
      direct.length ? trackList(direct, { numbered: true }) : null);
  };
  const folderCard = (dir, label) => {
    const prefix = dir.endsWith('/') || dir.endsWith('\\') ? dir : dir + (dir.includes('\\') && !dir.includes('/') ? '\\' : '/');
    const inside = tracksAll.filter((x) => x.path.startsWith(prefix) || M.dirOf(x.path) === dir);
    const cover = inside.map((x) => M.trackMeta(x).cover).find(Boolean);
    return h('div', { class: 'mus-folder', title: dir, onclick: () => { s.folder = dir; refresh(); } },
      h('div', { class: 'mus-folder-art' }, cover ? h('img', { src: cover, alt: '', loading: 'lazy' }) : null, h('span', { class: 'mus-folder-ic' }, iconEl('folder', 20))),
      h('b', { class: 'ellipsis' }, label),
      h('small', { class: 'muted' }, t('mus_tracks_n', inside.length)),
      h('button', { class: 'mus-card-play', title: t('mus_folder_play'), onclick: (e) => { e.stopPropagation(); const l = [...inside].sort((a, b) => collator.compare(a.path, b.path)); if (l.length) M.playTrack(l[0], l); } }, iconEl('play', 16)));
  };

  // ---------- Gêneros e anos ----------
  const chipsGroup = (groups, kind) => groups.length ? h('div', { class: 'mus-chip-grid' }, groups.map((g) =>
    h('div', { class: 'mus-chip-card', onclick: () => { s.group = g.key; refresh(); } },
      h('div', { class: 'mus-chip-covers' }, g.covers.slice(0, 4).map((c) => h('img', { src: c, alt: '', loading: 'lazy' }))),
      h('b', { class: 'ellipsis' }, g.label),
      h('small', { class: 'muted' }, `${t('mus_tracks_n', g.tracks.length)}${kind === 'years' ? '' : ` · ${t('mus_albums_n', new Set(g.tracks.map((x) => albumKey(x))).size)}`}`),
      h('button', { class: 'mus-card-play', title: t('mus_play_all'), onclick: (e) => { e.stopPropagation(); const l = [...g.tracks].sort(sorter('artist', 1)); M.playTrack(l[0], l); } }, iconEl('play', 16)))))
    : h('div', { class: 'lib-empty' }, h('p', {}, t('mus_empty')));
  const groupBy = (list, keysOf, labelOf) => {
    const map = new Map();
    for (const tr of list) {
      const m = M.trackMeta(tr);
      for (const k of keysOf(m)) {
        if (!map.has(k)) map.set(k, { key: k, label: labelOf(k), tracks: [], covers: [] });
        const g = map.get(k);
        g.tracks.push(tr);
        if (m.cover && g.covers.length < 4 && !g.covers.includes(m.cover)) g.covers.push(m.cover);
      }
    }
    return [...map.values()];
  };

  // ---------- Playlists ----------
  const smartLists = () => {
    const recent = [...tracksAll].sort((a, b) => (b.mtime || 0) - (a.mtime || 0)).slice(0, 100);
    return [
      { id: 'smart:fav', name: t('mus_favorites'), icon: 'heart', tracks: tracksAll.filter((x) => M.isFavorite(x.path)) },
      { id: 'smart:top', name: t('mus_most_played'), icon: 'trophy', tracks: tracksAll.filter((x) => M.stats(x.path).plays).sort((a, b) => M.stats(b.path).plays - M.stats(a.path).plays).slice(0, 100) },
      { id: 'smart:recent', name: t('mus_recently_added'), icon: 'clock', tracks: recent },
      { id: 'smart:never', name: t('mus_never_played'), icon: 'eyeOff', tracks: tracksAll.filter((x) => !M.stats(x.path).plays) },
      { id: 'smart:5', name: t('mus_top_rated'), icon: 'star', tracks: tracksAll.filter((x) => (Lib.meta(x.path).rating || 0) >= 4).sort(sorter('rating', -1)) },
      { id: 'smart:hires', name: t('mus_hires'), icon: 'waveform', tracks: tracksAll.filter((x) => M.quality(x).hires) },
    ];
  };
  const playlistsView = () => {
    const pls = M.playlists();
    const byPath = new Map(tracksAll.map((x) => [x.path, x]));
    if (s.group) {
      const smart = smartLists().find((x) => x.id === s.group);
      const pl = pls.find((x) => x.id === s.group);
      const list = smart ? smart.tracks : (pl?.paths || []).map((p) => byPath.get(p)).filter(Boolean);
      return h('div', { class: 'col gap' },
        h('div', { class: 'row gap-sm wrap mus-back-bar' },
          backBtn(),
          h('h3', { class: 'grow' }, smart ? smart.name : pl?.name || ''),
          list.length ? btn(t('mus_play_all'), 'play', () => M.playTrack(list[0], list), 'primary sm') : null,
          list.length ? btn(t('mus_add_queue'), 'list', () => M.addToQueue(list), 'ghost sm') : null,
          ...tagBtns(list),
          pl ? btn(t('mus_playlist_rename'), 'pen', () => {
            const inp = h('input', { class: 'text', value: pl.name });
            const md = modal({ title: t('mus_playlist_rename'), body: field(t('mus_playlist_name'), inp), footer: [btn(t('cancel'), '', () => md.close(), 'ghost'), btn(t('save'), 'check', () => { M.renamePlaylist(pl.id, inp.value); md.close(); refresh(); }, 'primary')] });
          }, 'ghost sm') : null,
          pl || smart ? btn(t('mus_playlist_export'), 'download', async () => {
            const name = (pl || smart).name;
            const dest = await P().fs.save({ title: t('mus_playlist_export'), defaultPath: `${name}.m3u8`, filters: [{ name: 'M3U', extensions: ['m3u8', 'm3u'] }] });
            if (dest) { await P().fs.write(dest, new TextEncoder().encode(M.playlistM3U({ name, paths: list.map((x) => x.path) }, tracksAll))); toast(t('saved'), 'ok'); }
          }, 'ghost sm') : null,
          pl ? btn(t('delete'), 'trash', () => { M.deletePlaylist(pl.id); s.group = null; refresh(); }, 'ghost sm danger') : null),
        trackList(list, { playlist: pl ? pl.id : null }));
    }
    const card = (x, icon, count, cover, onDel) => h('div', { class: 'mus-chip-card', onclick: () => { s.group = x.id; refresh(); } },
      h('div', { class: 'mus-chip-covers pl' }, cover.length ? cover.slice(0, 4).map((c) => h('img', { src: c, alt: '' })) : iconEl(icon, 28)),
      h('b', { class: 'ellipsis' }, x.name),
      h('small', { class: 'muted' }, t('mus_tracks_n', count)),
      onDel ? iconBtn('trash', t('delete'), (e) => { e.stopPropagation(); onDel(); }, 'xs danger mus-chip-del') : null);
    const covers = (list) => [...new Set(list.map((x) => M.trackMeta(x).cover).filter(Boolean))].slice(0, 4);
    return h('div', { class: 'col gap' },
      h('div', { class: 'row gap-sm wrap' },
        h('h4', { class: 'grow' }, t('mus_playlists')),
        btn(t('mus_new_playlist'), 'plus', () => M.askPlaylistName([...sel], refresh), 'primary sm'),
        btn(t('mus_playlist_import'), 'upload', async () => {
          const files = await P().fs.open({ title: t('mus_playlist_import'), extensions: ['m3u', 'm3u8'] });
          if (!files?.[0]) return;
          const text = new TextDecoder('utf-8').decode(await P().fs.read(files[0]));
          const paths = M.parseM3U(text, M.dirOf(files[0])).filter((p) => byPath.has(p));
          const name = files[0].split(/[/\\]/).pop().replace(/\.[^.]+$/, '');
          M.createPlaylist(name, paths);
          toast(t('mus_playlist_imported', paths.length), 'ok');
          refresh();
        }, 'ghost sm')),
      pls.length ? h('div', { class: 'mus-chip-grid' }, pls.map((pl) => { const list = pl.paths.map((p) => byPath.get(p)).filter(Boolean); return card(pl, 'list', list.length, covers(list), () => { M.deletePlaylist(pl.id); refresh(); }); }))
        : h('p', { class: 'muted small' }, t('mus_no_playlists')),
      h('h4', {}, t('mus_smart_lists')),
      h('div', { class: 'mus-chip-grid' }, smartLists().map((x) => card(x, x.icon, x.tracks.length, covers(x.tracks)))));
  };

  // ---------- Corpo conforme a aba ----------
  let body;
  const tagBtns = (list) => (list?.length ? [
    btn(t('tag_editor'), 'tags', () => import('./tag-editor.js').then((T) => T.openTagEditor(list, { onSaved: refresh })), 'ghost sm', t('tag_editor_n', list.length)),
    btn(t('tag_search_online'), 'globe', () => import('./tag-editor.js').then((T) => T.openAlbumSearch(list, { onSaved: refresh })), 'ghost sm'),
  ] : []);
  const back = (label, list) => h('div', { class: 'row gap-sm wrap mus-back-bar' }, backBtn(), h('b', { class: 'grow mus-crumb' }, label), ...tagBtns(list));
  const sorted = [...visibleTracks].sort(sorter(s.sort, s.dir));
  if (s.sub === 'tracks') body = trackList(sorted);
  else if (s.sub === 'albums') {
    const albums = buildAlbums(visibleTracks);
    const g = s.group && albums.find((x) => x.key === s.group);
    body = g ? h('div', { class: 'col gap' }, back(t('mus_sub_albums')), albumPage(g)) : albumGrid(albums);
  } else if (s.sub === 'artists') {
    const artists = buildArtists(visibleTracks);
    const g = s.group && artists.find((x) => x.key === s.group);
    if (g) {
      const albums = buildAlbums(g.tracks);
      body = h('div', { class: 'col gap' }, back(g.name, g.tracks),
        h('div', { class: 'row gap-sm wrap' }, btn(t('mus_play_all'), 'play', () => { const l = [...g.tracks].sort(sorter('year', 1)); M.playTrack(l[0], l); }, 'primary sm'), btn(t('mus_add_queue'), 'list', () => M.addToQueue(g.tracks), 'ghost sm'), h('small', { class: 'muted' }, `${t('mus_albums_n', albums.length)} · ${t('mus_tracks_n', g.tracks.length)}`)),
        albumGrid(albums));
    } else {
      body = artists.length ? h('div', { class: 'mus-artist-grid' }, artists.map((a) => h('div', { class: 'mus-artist', onclick: () => { s.group = a.key; refresh(); } },
        a.cover ? h('img', { class: 'mus-artist-img', src: a.cover, alt: '', loading: 'lazy' }) : h('span', { class: 'mus-artist-img empty' }, (a.name[0] || '?').toUpperCase()),
        h('b', { class: 'ellipsis' }, a.name),
        h('small', { class: 'muted' }, `${t('mus_albums_n', a.albums.size)} · ${t('mus_tracks_n', a.tracks.length)}`)))) : h('div', { class: 'lib-empty' }, h('p', {}, t('mus_empty')));
    }
  } else if (s.sub === 'genres') {
    const groups = groupBy(visibleTracks, (m) => (genresOf(m).length ? genresOf(m) : ['-']), (k) => (k === '-' ? t('mus_unknown_genre') : k)).sort((a, b) => b.tracks.length - a.tracks.length);
    const g = s.group && groups.find((x) => x.key === s.group);
    body = g ? h('div', { class: 'col gap' }, back(g.label, g.tracks), albumGrid(buildAlbums(g.tracks)), trackList([...g.tracks].sort(sorter(s.sort, s.dir)))) : chipsGroup(groups, 'genres');
  } else if (s.sub === 'years') {
    const groups = groupBy(visibleTracks, (m) => [yearOf(m) ? `${yearOf(m).slice(0, 3)}0s` : '-'], (k) => (k === '-' ? t('mus_unknown_year') : t('mus_filter_decade', k.slice(0, 4)))).sort((a, b) => collator.compare(b.key, a.key));
    const g = s.group && groups.find((x) => x.key === s.group);
    if (g) {
      const byYear = groupBy(g.tracks, (m) => [yearOf(m) || '-'], (k) => (k === '-' ? t('mus_unknown_year') : k)).sort((a, b) => collator.compare(a.key, b.key));
      body = h('div', { class: 'col gap' }, back(g.label, g.tracks), ...byYear.map((y) => h('div', { class: 'col gap-sm' }, h('h4', { class: 'mus-disc-h' }, iconEl('calendar', 14), y.label, h('small', { class: 'muted' }, ` · ${t('mus_tracks_n', y.tracks.length)}`)), albumGrid(buildAlbums(y.tracks)))));
    } else body = chipsGroup(groups, 'years');
  } else if (s.sub === 'folders') body = folderView();
  else if (s.sub === 'playlists') body = playlistsView();
  else if (s.sub === 'diagnose') {
    body = h('div', { class: 'col gap' }, h('p', { class: 'muted' }, t('diag_desc')));
    import('./tag-editor.js').then((T) => { if (body.isConnected || true) body.replaceChildren(T.renderDiagnostics(tracksAll, { onRefresh: refresh })); });
  }

  // O "Voltar" sobe para o topo da tela, fixo e destacado (não fica escondido abaixo dos filtros).
  const backBar = body?.querySelector?.(':scope > .mus-back-bar');
  if (backBar) { backBar.remove(); root.append(backBar); }
  root.append(
    mode === 'gallery' ? h('div', { class: 'row gap-sm wrap mus-gal-head' }, segmented([{ value: 'tracks', label: t('mus_sub_tracks'), icon: 'music' }, { value: 'albums', label: t('mus_sub_albums'), icon: 'disc' }], s.sub, (v) => { s.sub = v; s.group = null; persist(); refresh(); }, 'sm'), headStats) : h('div', { class: 'col gap-sm' }, headStats, tabs),
    s.sub !== 'diagnose' && s.sub !== 'playlists' ? toolbar() : h('div', { class: 'row gap-sm wrap' }, h('span', { class: 'grow' }), actions),
    selBar(),
    h('div', { class: `mus-body gm-${s.gmode || 'covers'}` }, body));
  // Voltar (gesto/botão do celular): sai do álbum/artista/playlist ou sobe uma pasta.
  if (s.group) onBack(root, () => { s.group = null; refresh(); });
  else if (s.folder) onBack(root, () => {
    const up = s.folder.replace(/[\\/][^\\/]*$/, '');
    s.folder = (opts.roots || []).some((r) => s.folder === r) || !up || up === s.folder ? null : up;
    refresh();
  });
  return root;
}
