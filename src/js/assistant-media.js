// Assistente em todos os contextos: galeria, seleção, músicas, vídeos, pessoas,
// áudio e ferramentas. Ferramentas focadas no que está selecionado (ou na tela).
import { app } from './state.js';
import * as Lib from './library.js';
import { mediaKind } from './media.js';

const P = () => window.prisma;
const H = () => app.hooks || {};
const norm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const KINDS = ['photo', 'video', 'audio', 'raw', 'gif', 'screenshot'];

function visible() { return H().currentList?.() || app.images || []; }
function allItems() { return (app.sources || []).flatMap((s) => s.items || []); }
function selected() {
  const set = app.gsel || new Set();
  if (!set.size) return [];
  const by = new Map(allItems().map((x) => [x.path, x]));
  return [...set].map((p) => by.get(p)).filter(Boolean);
}
async function musicMod() { return import('./music.js'); }

function describe(x) {
  const m = Lib.meta(x.path) || {};
  const out = { name: x.name, kind: mediaKind(x), path: x.path };
  if (m.rating) out.rating = m.rating;
  if (m.flag) out.flag = m.flag;
  if (m.label) out.label = m.label;
  return out;
}
function describeTrack(M, x) {
  const t = M.trackMeta(x) || {};
  return { name: x.name, path: x.path, title: t.title, artist: t.artist, album: t.album, year: t.year, genre: t.genre, track: t.track, duration: Math.round(t.tech?.duration || 0) || undefined };
}

// Escolhe os itens alvo: "selection" (padrão quando há seleção), "visible" ou um texto.
async function pick({ target = '', query = '', kind = '', limit = 500 } = {}) {
  let list;
  if (target === 'all') list = allItems();
  else if (target === 'visible') list = visible();
  else if (target === 'playing') { const M = await musicMod(); const c = M.currentTrack(); list = c ? [c] : []; }
  else list = selected().length && !query ? selected() : (query ? allItems() : visible());
  if (kind && KINDS.includes(kind)) list = list.filter((x) => mediaKind(x) === kind);
  if (query) {
    const words = norm(query).split(/\s+/).filter(Boolean);
    const M = list.some((x) => mediaKind(x) === 'audio') ? await musicMod() : null;
    list = list.filter((x) => {
      let hay = norm(x.path);
      if (M && mediaKind(x) === 'audio') { const t = M.trackMeta(x) || {}; hay += ` ${norm([t.title, t.artist, t.album, t.albumArtist, t.genre, t.year].join(' '))}`; }
      const lm = Lib.meta(x.path) || {};
      hay += ` ${norm(lm.label)} ${norm(lm.flag)}`;
      return words.every((w) => hay.includes(w));
    });
  }
  const seen = new Set();
  return list.filter((x) => (seen.has(x.path) ? false : seen.add(x.path))).slice(0, limit);
}

const TARGET = { type: 'string', enum: ['selection', 'visible', 'all', 'playing'], description: 'Which items: the current selection (default when something is selected), what is visible on screen, the whole library, or the track playing now.' };
const QUERY = { type: 'string', description: 'Optional search words (file name, folder, title, artist, album, genre, year).' };
const KIND = { type: 'string', enum: KINDS, description: 'Optional media type filter.' };

export const MEDIA_TOOLS = [
  { name: 'get_context', description: 'What the user is looking at now: section, number of visible and selected items (with a sample), media types, and the music player (track, queue, karaoke). Call it first when the request refers to "this", "these", "selected" or the current screen.', parameters: { type: 'object', properties: {} } },
  { name: 'find_media', description: 'Search the library and return matching items (name, type, path, rating, flags; tracks include title/artist/album).', parameters: { type: 'object', properties: { query: QUERY, kind: KIND, target: TARGET, limit: { type: 'number' } } } },
  { name: 'select_media', description: 'Select items in the gallery (replaces the selection, or adds with add=true). Use before actions on "these" items or to show the user what was found.', parameters: { type: 'object', properties: { query: QUERY, kind: KIND, paths: { type: 'array', items: { type: 'string' } }, add: { type: 'boolean' }, clear: { type: 'boolean' } } } },
  { name: 'go_to', description: 'Open a section of the app.', parameters: { type: 'object', properties: { section: { type: 'string', enum: ['all', 'recent', 'photos', 'videos', 'audio', 'music', 'people', 'map', 'days', 'storage', 'download'] } }, required: ['section'] } },
  { name: 'filter_view', description: 'Filter the gallery on screen by text, media type, minimum stars, flag or color label. Empty values clear that filter.', parameters: { type: 'object', properties: { text: { type: 'string' }, kind: { type: 'string', enum: ['', ...KINDS] }, rating: { type: 'number' }, flag: { type: 'string', enum: ['', 'pick', 'reject', 'unflagged'] }, label: { type: 'string', enum: ['', ...Lib.LABELS.map((l) => l.id)] } } } },
  { name: 'mark_media', description: 'Rate (0-5 stars), flag (pick = favorite / reject / none) or color-label items.', parameters: { type: 'object', properties: { target: TARGET, query: QUERY, kind: KIND, rating: { type: 'number' }, flag: { type: 'string', enum: ['pick', 'reject', 'none'] }, label: { type: 'string', enum: ['none', ...Lib.LABELS.map((l) => l.id)] } } } },
  { name: 'music_play', description: 'Play music: the selection, a search (artist, album, genre, title, year) or everything. Album tracks play in disc order. shuffle=true mixes.', parameters: { type: 'object', properties: { target: TARGET, query: QUERY, shuffle: { type: 'boolean' } } } },
  { name: 'music_control', description: 'Control the player: play, pause, toggle, next, previous, stop, volume (0-100), shuffle on/off, repeat (off/all/one), expand (open the big player with lyrics and chords).', parameters: { type: 'object', properties: { action: { type: 'string', enum: ['play', 'pause', 'toggle', 'next', 'previous', 'stop', 'volume', 'shuffle', 'repeat', 'expand'] }, value: { type: 'string', description: 'volume 0-100, shuffle on/off, repeat off/all/one' } }, required: ['action'] } },
  { name: 'music_queue', description: 'Add tracks to the play queue (next=true plays them right after the current track).', parameters: { type: 'object', properties: { target: TARGET, query: QUERY, next: { type: 'boolean' } } } },
  { name: 'music_playlist', description: 'Create a playlist (or add to an existing one with the same name) from the selection or a search.', parameters: { type: 'object', properties: { name: { type: 'string' }, target: TARGET, query: QUERY }, required: ['name'] } },
  { name: 'music_sound', description: 'Sound settings: karaoke (remove voice, strength 0-100), key change in semitones (-6..6), equalizer preset, Hi-Fi (original sample rate) and gapless.', parameters: { type: 'object', properties: { karaoke: { type: 'boolean' }, strength: { type: 'number' }, semitones: { type: 'number' }, eq: { type: 'string', enum: ['off', 'flat', 'bass', 'vocal', 'rock', 'pop', 'electronic', 'acoustic', 'jazz', 'classical', 'loudness'] }, hifi: { type: 'boolean' }, gapless: { type: 'boolean' } } } },
  { name: 'edit_music_tags', description: 'Change music metadata (title, artist, album artist, album, year, genre, track, disc, composer) of the selected or found tracks. Only include fields to change. write_files=true also writes the tags inside the files.', parameters: { type: 'object', properties: { target: TARGET, query: QUERY, title: { type: 'string' }, artist: { type: 'string' }, albumArtist: { type: 'string' }, album: { type: 'string' }, year: { type: 'string' }, genre: { type: 'string' }, track: { type: 'string' }, disc: { type: 'string' }, composer: { type: 'string' }, write_files: { type: 'boolean' } } } },
  { name: 'open_tool', description: 'Open a tool on the selection/search: tag_editor, album_search (find album info online), renamer, diagnostics (metadata problems), converter (images/videos/audio), audio_studio (record voice, edit audio, effects), transcribe (audio to text, WhatsApp audios), audio_convert, usb_import, organizer (organize folders), collage, video_editor (movie editor: photos+videos+music, titles, transitions, themes; magic=true builds an automatic movie), downloader, people, print, whatsapp (share), lyrics, chords.', parameters: { type: 'object', properties: { tool: { type: 'string', enum: ['tag_editor', 'album_search', 'renamer', 'diagnostics', 'converter', 'audio_studio', 'transcribe', 'audio_convert', 'usb_import', 'organizer', 'collage', 'video_editor', 'movie', 'downloader', 'people', 'print', 'whatsapp', 'lyrics', 'chords'] }, target: TARGET, query: QUERY, kind: KIND, magic: { type: 'boolean', description: 'video_editor only: build an automatic movie (titles, transitions, theme).' } }, required: ['tool'] } },
  { name: 'copy_media', description: 'Copy the selected/found files to the clipboard (to paste in another app or folder), or their names as text.', parameters: { type: 'object', properties: { target: TARGET, query: QUERY, as_text: { type: 'boolean' } } } },
  { name: 'open_media', description: 'Open one item in the viewer (photo/video) or editor.', parameters: { type: 'object', properties: { query: QUERY, path: { type: 'string' }, edit: { type: 'boolean' } } } },
];
export const MEDIA_TOOL_NAMES = new Set(MEDIA_TOOLS.map((x) => x.name));

export function mediaSystem(lang) {
  const names = { pt: 'Portuguese (Brazil)', en: 'English', es: 'Spanish' };
  return `You are the built-in assistant of GCP-Fluid Mídia, a media hub for photos, videos, music and audio. You can operate the whole app with tools: find and select media, filter the gallery, rate/flag/label, play music (queue, playlists, karaoke, equalizer, Hi-Fi), edit music tags, convert, record/edit/transcribe audio (including WhatsApp audios), import from USB drives, organize folders, collages, video editing, sharing and navigation.
Rules:
- Focus on what the user selected. When items are selected, "this", "these", "them" mean the selection (target "selection"). With nothing selected, use what is on screen ("visible") or search with query.
- Call get_context first when you are not sure what is on screen or selected.
- Act, don't just describe: carry out requests with tools and confirm briefly with numbers (e.g. "12 tracks rated 5 stars").
- Chain tools to automate multi-step requests (e.g. find → select → mark → playlist).
- Never delete files. For irreversible changes to files (writing tags into files, renaming) say what will change; tags written to files can be restored in the tag editor.
- Music metadata: do not invent information. Use album_search to fetch real album data online.
- Reply in ${names[lang] || 'the user language'}, short, friendly and without technical jargon. A result with "ok": false means it failed: say so plainly.`;
}

export async function getContext() {
  const vis = visible();
  const sel = selected();
  const count = (l) => l.reduce((o, x) => { const k = mediaKind(x); o[k] = (o[k] || 0) + 1; return o; }, {});
  const out = {
    section: app.source, mode: app.mode,
    open_file: app.doc?.meta?.name || null,
    visible: { total: vis.length, by_type: count(vis), sample: vis.slice(0, 12).map(describe) },
    selected: { total: sel.length, by_type: count(sel), items: sel.slice(0, 40).map(describe) },
    filter: app.libFilter,
  };
  try {
    const M = await musicMod();
    const cur = M.currentTrack?.();
    if (cur) {
      out.player = { now: describeTrack(M, cur), queue_length: M.player?.queue?.length || undefined };
      if (sel.some((x) => mediaKind(x) === 'audio')) out.selected.tracks = sel.filter((x) => mediaKind(x) === 'audio').slice(0, 40).map((x) => describeTrack(M, x));
    }
  } catch { /* sem player */ }
  return out;
}

const SECTIONS = { all: 'all', recent: 'recent', photos: 'media:photo', videos: 'media:video', audio: 'media:audio', music: 'view:music', people: 'view:people', map: 'view:map', days: 'time:days', storage: 'view:storage', download: 'view:yt' };

export async function execMediaTool(name, args = {}) {
  const hooks = H();
  switch (name) {
    case 'get_context': return getContext();
    case 'find_media': {
      const list = await pick({ ...args, limit: Math.min(200, args.limit || 60) });
      const M = list.some((x) => mediaKind(x) === 'audio') ? await musicMod() : null;
      return { ok: true, count: list.length, items: list.map((x) => (M && mediaKind(x) === 'audio' ? { ...describe(x), ...describeTrack(M, x) } : describe(x))) };
    }
    case 'select_media': {
      if (args.clear) { app.gsel.clear(); hooks.renderGallery?.(); return { ok: true, selected: 0 }; }
      let list;
      if (args.paths?.length) { const set = new Set(args.paths); list = allItems().filter((x) => set.has(x.path)); }
      else list = await pick({ query: args.query, kind: args.kind, target: args.query ? 'all' : 'visible' });
      if (!args.add) app.gsel.clear();
      for (const x of list) app.gsel.add(x.path);
      hooks.renderGallery?.();
      return { ok: true, selected: app.gsel.size };
    }
    case 'go_to': {
      const id = SECTIONS[args.section];
      if (!id) return { ok: false, error: 'section' };
      await hooks.selectSource?.(id);
      return { ok: true, section: args.section };
    }
    case 'filter_view': {
      const f = { ...(app.libFilter || Lib.EMPTY_FILTER) };
      for (const k of ['text', 'kind', 'rating', 'flag', 'label']) if (args[k] !== undefined) f[k] = args[k];
      app.libFilter = f;
      if (app.mode !== 'gallery') hooks.setMode?.('gallery');
      hooks.renderGallery?.();
      return { ok: true, visible: visible().length };
    }
    case 'mark_media': {
      const list = await pick(args);
      if (!list.length) return { ok: false, error: 'No items matched.' };
      const patch = {};
      if (args.rating !== undefined) patch.rating = Math.max(0, Math.min(5, Math.round(args.rating)));
      if (args.flag) patch.flag = args.flag === 'none' ? null : args.flag;
      if (args.label) patch.label = args.label === 'none' ? null : args.label;
      Lib.setMeta(list.map((x) => x.path), patch);
      hooks.renderGallery?.();
      return { ok: true, changed: list.length };
    }
    case 'music_play': {
      const M = await musicMod();
      const list = (await pick({ ...args, kind: 'audio', target: args.target || (args.query ? 'all' : '') })).filter((x) => mediaKind(x) === 'audio');
      if (!list.length) return { ok: false, error: 'No tracks matched.' };
      const ordered = sortTracks(M, list);
      if (args.shuffle) await M.playShuffled(ordered); else await M.playTrack(ordered[0], ordered);
      return { ok: true, playing: describeTrack(M, ordered[0]), queued: ordered.length };
    }
    case 'music_control': {
      const M = await musicMod();
      const E = await import('./music-engine.js');
      const a = args.action, v = String(args.value ?? '');
      if (a === 'play') { if (E.isPaused()) M.toggleMusicPlay(); }
      else if (a === 'pause') { if (!E.isPaused()) M.toggleMusicPlay(); }
      else if (a === 'toggle') M.toggleMusicPlay();
      else if (a === 'next') M.stepTrack(1);
      else if (a === 'previous') M.stepTrack(-1);
      else if (a === 'stop') M.stopPlayer();
      else if (a === 'volume') E.setVolume(Math.max(0, Math.min(100, Number(v) || 0)) / 100);
      else if (a === 'shuffle') { if ((v !== 'off') !== !!M.player?.shuffle) M.toggleShuffle?.(); }
      else if (a === 'repeat') { for (let i = 0; i < 3 && (M.player?.repeat || 'off') !== (v || 'all'); i++) M.cycleRepeat?.(); }
      else if (a === 'expand') M.openExpandedPlayer();
      return { ok: true };
    }
    case 'music_queue': {
      const M = await musicMod();
      const list = sortTracks(M, (await pick({ ...args, kind: 'audio', target: args.target || (args.query ? 'all' : '') })).filter((x) => mediaKind(x) === 'audio'));
      if (!list.length) return { ok: false, error: 'No tracks matched.' };
      if (args.next) M.playNext(list); else M.addToQueue(list);
      return { ok: true, added: list.length };
    }
    case 'music_playlist': {
      const M = await musicMod();
      const list = sortTracks(M, (await pick({ ...args, kind: 'audio', target: args.target || (args.query ? 'all' : '') })).filter((x) => mediaKind(x) === 'audio'));
      const name0 = String(args.name || '').trim();
      if (!name0) return { ok: false, error: 'name' };
      const db = M.musicDB();
      const ex = (db.playlists || []).find((p) => norm(p.name) === norm(name0));
      if (ex) M.addToPlaylist(ex.id, list.map((x) => x.path)); else M.createPlaylist(name0, list.map((x) => x.path));
      return { ok: true, playlist: name0, tracks: list.length, existing: !!ex };
    }
    case 'music_sound': {
      const M = await musicMod();
      const E = await import('./music-engine.js');
      if (args.strength !== undefined) E.settings.kStrength = Math.max(0, Math.min(1, args.strength / 100));
      if (args.karaoke !== undefined) await M.setKaraokeOn(!!args.karaoke);
      if (args.semitones !== undefined) E.setKaraoke?.({ semitones: Math.max(-6, Math.min(6, Math.round(args.semitones))) });
      if (args.eq) { if (args.eq === 'off') E.setEQEnabled(false); else { E.setEQ([...E.EQ_PRESETS[args.eq]], args.eq); E.setEQEnabled(true); } }
      if (args.hifi !== undefined) E.setHiFi?.(!!args.hifi);
      if (args.gapless !== undefined) E.setGapless?.(!!args.gapless);
      M.saveSoon?.();
      return { ok: true, path: E.signalPath?.() };
    }
    case 'edit_music_tags': {
      const list = (await pick(args)).filter((x) => mediaKind(x) === 'audio');
      if (!list.length) return { ok: false, error: 'No tracks matched.' };
      const patch = {};
      for (const k of ['title', 'artist', 'albumArtist', 'album', 'year', 'genre', 'track', 'disc', 'composer']) if (args[k] !== undefined && args[k] !== null) patch[k] = String(args[k]);
      if (patch.title && list.length > 1) delete patch.title;
      const TE = await import('./tag-editor.js');
      await TE.applyChanges(list.map((x) => ({ item: x, patch })), { writeFiles: !!args.write_files });
      hooks.renderGallery?.();
      return { ok: true, changed: list.length, fields: Object.keys(patch) };
    }
    case 'open_tool': return openTool(args);
    case 'copy_media': {
      const list = await pick(args);
      if (!list.length) return { ok: false, error: 'No items matched.' };
      if (args.as_text) await P().clip.writeText(list.map((x) => x.name).join('\n'));
      else await P().clip.writeFiles(list.map((x) => x.path));
      return { ok: true, copied: list.length };
    }
    case 'open_media': {
      let it = args.path ? allItems().find((x) => x.path === args.path) : null;
      if (!it) it = (await pick({ query: args.query, target: args.query ? 'all' : '' }))[0];
      if (!it) return { ok: false, error: 'Not found.' };
      if (mediaKind(it) === 'audio') { const M = await musicMod(); await M.playTrack(it, [it]); return { ok: true, playing: it.name }; }
      await hooks.openTargets?.([{ type: 'file', path: it.path }]);
      if (args.edit) hooks.setMode?.('edit');
      return { ok: true, opened: it.name };
    }
    default: return { ok: false, error: `unknown tool ${name}` };
  }
}

function sortTracks(M, list) {
  const coll = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
  return [...list].sort((a, b) => {
    const x = M.trackMeta(a) || {}, y = M.trackMeta(b) || {};
    return coll.compare(x.albumArtist || x.artist || '', y.albumArtist || y.artist || '') || coll.compare(x.album || '', y.album || '')
      || (parseInt(x.disc, 10) || 1) - (parseInt(y.disc, 10) || 1) || (parseInt(x.track, 10) || 0) - (parseInt(y.track, 10) || 0) || coll.compare(a.path, b.path);
  });
}

async function openTool(args) {
  const hooks = H();
  const list = await pick(args);
  const audio = list.filter((x) => mediaKind(x) === 'audio');
  const done = (extra = {}) => ({ ok: true, items: list.length, ...extra });
  switch (args.tool) {
    case 'tag_editor': { if (!audio.length) return { ok: false, error: 'Select tracks first.' }; const TE = await import('./tag-editor.js'); TE.openTagEditor(audio, { onSaved: () => hooks.renderGallery?.() }); return done(); }
    case 'album_search': { if (!audio.length) return { ok: false, error: 'Select tracks first.' }; const TE = await import('./tag-editor.js'); TE.openAlbumSearch(audio, { onSaved: () => hooks.renderGallery?.() }); return done(); }
    case 'renamer': { if (!audio.length) return { ok: false, error: 'Select tracks first.' }; const TE = await import('./tag-editor.js'); TE.openRenamer(audio, { onDone: () => hooks.refreshSources?.() }); return done(); }
    case 'diagnostics': { window.dispatchEvent(new CustomEvent('gcp-music-tab', { detail: 'diagnose' })); await hooks.selectSource?.('view:music'); return done(); }
    case 'converter': { const C = await import('./converter.js'); C.openConverterDialog(list); return done(); }
    case 'audio_convert': { const A = await import('./audio-studio.js'); A.openAudioStudio({ files: audio, tab: 'convert', onSaved: hooks.onMediaSaved }); return done(); }
    case 'audio_studio': { const A = await import('./audio-studio.js'); A.openAudioStudio({ file: audio[0]?.path || null, onSaved: hooks.onMediaSaved }); return done(); }
    case 'transcribe': { const A = await import('./audio-studio.js'); A.openAudioStudio({ file: audio[0]?.path || null, tab: 'transcribe', onSaved: hooks.onMediaSaved }); return done(); }
    case 'usb_import': { const U = await import('./usb-import.js'); U.openUSBImport({ kind: args.kind || '', onDone: () => hooks.refreshSources?.() }); return done(); }
    case 'organizer': { const C = await import('./converter.js'); C.openFolderOrganizer(audio.length ? audio : list, { onDone: () => hooks.refreshSources?.() }); return done(); }
    case 'collage': hooks.newCollage?.(); return done();
    case 'video_editor': case 'movie': {
      if (hooks.openMovie) { await hooks.openMovie(list.slice(0, 300), { magic: args.magic === true }); return done(); }
      const v = list.find((x) => mediaKind(x) === 'video'); if (!v) return { ok: false, error: 'Select a video first.' }; await hooks.openTargets?.([{ type: 'file', path: v.path }]); hooks.setMode?.('edit'); return done();
    }
    case 'downloader': await hooks.selectSource?.('view:yt'); return done();
    case 'people': await hooks.selectSource?.('view:people'); return done();
    case 'print': hooks.printGallery?.(); return done();
    case 'whatsapp': { const W = await import('./whatsapp.js'); await W.shareFiles(list.map((x) => x.path)); return done(); }
    case 'lyrics': case 'chords': { const M = await musicMod(); if (audio[0]) await M.playTrack(audio[0], audio); if (M.player) M.player.tab = args.tool; M.openExpandedPlayer(); return done(); }
    default: return { ok: false, error: 'tool' };
  }
}
