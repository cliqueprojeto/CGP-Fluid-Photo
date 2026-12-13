// Central de Músicas & Player Premium do GCP-Fluid Mídia:
// - Biblioteca organizada por Faixas, Pastas (de origem), Artistas, Álbuns e Playlists
// - Auto-preenchimento inteligente de metadados e capas com correspondência rigorosa
// - Player persistente + Tela expandida com espectro de áudio e equalizador 5 bandas
// - Modo Karaokê HD: pré-processamento espectral local (STFT) + suporte IA local (HTDemucs) + tempo real 3 bandas
// - Busca inteligente in-app de Letras sincronizadas (LRCLIB + Lyrics.ovh) + Tradução ao vivo
// - Busca inteligente in-app de Cifras e Tablaturas na internet aberta + Dicionário SVG + Transposição + Auto-scroll
import { readAudioMeta, parseLRC, CHORD_RE, isChordLine, transposeChordSheet, chordSVG, scoreTrackMatch, extractChordsFromHTML } from './audio-meta.js';
import { processKaraokeLocal } from './vocal-engine.js';
import { fmtDuration, isAudio } from './media.js';
import * as Lib from './library.js';
import { t, tn, lang } from './i18n.js';
import { h, $, iconEl, iconBtn, btn, modal, field, toast, busy, slider, segmented } from './ui.js';

const uid = () => Math.random().toString(36).slice(2, 10);

// ---------- Armazenamento de Metadados, Letras, Cifras e Playlists ----------
export function musicDB() {
  const l = Lib.lib();
  l.musicMeta ||= {};
  l.lyrics ||= {};
  l.chords ||= {};
  l.playlists ||= [];
  return l;
}
export function trackMeta(item) {
  const db = musicDB();
  return db.musicMeta[item.path] || readAudioMeta(null, item.name, item.path);
}
export async function ensureTrackMeta(item) {
  const db = musicDB();
  if (db.musicMeta[item.path]) return db.musicMeta[item.path];
  try {
    const P = window.prisma;
    const head = P.fs.readHead ? await P.fs.readHead(item.path, 131072) : await P.fs.read(item.path);
    const parsed = readAudioMeta(head, item.name, item.path);
    db.musicMeta[item.path] = parsed;
    Lib.saveLib();
    return parsed;
  } catch {
    return readAudioMeta(null, item.name, item.path);
  }
}

export const playlists = () => musicDB().playlists;
export function createPlaylist(name, paths = []) {
  const pl = { id: uid(), name: String(name || '').trim().slice(0, 60) || 'Playlist', paths: [...new Set(paths)], created: Date.now() };
  playlists().push(pl);
  Lib.saveLib();
  return pl;
}
export function addToPlaylist(id, paths) {
  const pl = playlists().find((p) => p.id === id);
  if (!pl) return 0;
  const set = new Set(pl.paths);
  let n = 0;
  for (const p of paths) if (!set.has(p)) { set.add(p); n++; }
  pl.paths = [...set];
  Lib.saveLib();
  return n;
}
export function deletePlaylist(id) {
  const db = musicDB();
  db.playlists = db.playlists.filter((p) => p.id !== id);
  Lib.saveLib();
}

// ---------- Cache de faixas instrumentais pré-processadas (STFT Local / IA HTDemucs) ----------
// path -> { url, mode: 'stft' | 'ai', wavBytes?: Uint8Array, filePath?: string }
const karaokeCache = new Map();

// ---------- Motor de Áudio (Web Audio API: EQ 5 bandas + Karaokê 3 bandas estéreo + Analyser) ----------
const EQ_FREQS = [60, 230, 910, 3600, 14000];
export const EQ_PRESETS = {
  flat: [0, 0, 0, 0, 0],
  bass: [7, 4, 0, 1, 2],
  vocal: [-2, 1, 5, 4, 1],
  rock: [5, 2, -1, 3, 5],
  pop: [2, 3, 2, 1, 3],
  electronic: [6, 3, 0, 3, 6],
  acoustic: [3, 1, 2, 3, 2],
};

const player = {
  audio: null,
  ctx: null,
  eqNodes: [],
  analyser: null,
  dryGain: null,
  karaokeGain: null,
  queue: [],
  index: -1,
  shuffle: false,
  repeat: 'off', // off | all | one
  volume: 0.9,
  karaoke: false,
  karaokeStrength: 95, // 0..100
  usingStem: false, // true quando o <audio> está tocando o WAV instrumental pré-processado
  eq: [0, 0, 0, 0, 0],
  eqPreset: 'flat',
  expanded: false,
  tab: 'lyrics', // lyrics | chords | eq
  lyricView: 'sync', // sync | full
  showTranslation: false,
  chordTranspose: 0,
  autoScroll: false,
  scrollSpeed: 28,
  scrollRaf: 0,
  vizRaf: 0,
};

function ensureAudioEngine() {
  if (player.audio) return;
  const a = document.createElement('audio');
  a.crossOrigin = 'anonymous';
  a.preload = 'auto';
  a.volume = player.volume;
  a.addEventListener('timeupdate', onTimeUpdate);
  a.addEventListener('play', renderBars);
  a.addEventListener('pause', renderBars);
  a.addEventListener('ended', onTrackEnded);
  player.audio = a;
}

function ensureWebAudioGraph() {
  if (player.ctx || !player.audio) return;
  try {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    const ctx = new AC();
    const src = ctx.createMediaElementSource(player.audio);

    // Equalizador 5 bandas
    const eqNodes = EQ_FREQS.map((f, i) => {
      const bq = ctx.createBiquadFilter();
      bq.type = i === 0 ? 'lowshelf' : i === EQ_FREQS.length - 1 ? 'highshelf' : 'peaking';
      bq.frequency.value = f;
      bq.Q.value = 1.1;
      bq.gain.value = player.eq[i] || 0;
      return bq;
    });
    let chain = src;
    for (const n of eqNodes) { chain.connect(n); chain = n; }

    // Caminho Dry (normal / quando tocando stem pré-processado)
    const dryGain = ctx.createGain();
    dryGain.gain.value = 1;
    chain.connect(dryGain);

    // Caminho Karaokê em tempo real 3 bandas (preserva graves <190Hz e agudos >5.5kHz em estéreo real!)
    const karaokeGain = ctx.createGain();
    karaokeGain.gain.value = 0;

    // Banda 1: Graves (< 190 Hz) intactos em estéreo
    const lowLP = ctx.createBiquadFilter();
    lowLP.type = 'lowpass';
    lowLP.frequency.value = 190;
    chain.connect(lowLP);
    lowLP.connect(karaokeGain);

    // Banda 3: Agudos (> 5500 Hz — pratos/chimbal/brilho) intactos em estéreo
    const highHP = ctx.createBiquadFilter();
    highHP.type = 'highpass';
    highHP.frequency.value = 5500;
    const highGain = ctx.createGain();
    highGain.gain.value = 0.85;
    chain.connect(highHP);
    highHP.connect(highGain);
    highGain.connect(karaokeGain);

    // Banda 2: Faixa vocal (190 Hz – 5500 Hz) com subtração estéreo preservando canais L e R separados!
    const midHP = ctx.createBiquadFilter();
    midHP.type = 'highpass';
    midHP.frequency.value = 190;
    const midLP = ctx.createBiquadFilter();
    midLP.type = 'lowpass';
    midLP.frequency.value = 5500;
    chain.connect(midHP);
    midHP.connect(midLP);

    const split = ctx.createChannelSplitter(2);
    const merge = ctx.createChannelMerger(2);
    const lPos = ctx.createGain(); lPos.gain.value = 1;
    const rNeg = ctx.createGain(); rNeg.gain.value = -0.95;
    const rPos = ctx.createGain(); rPos.gain.value = 1;
    const lNeg = ctx.createGain(); lNeg.gain.value = -0.95;
    midLP.connect(split);
    // Canal esquerdo = L - 0.95*R (mantém instrumentos da esquerda)
    split.connect(lPos, 0);
    split.connect(rNeg, 1);
    lPos.connect(merge, 0, 0);
    rNeg.connect(merge, 0, 0);
    // Canal direito = R - 0.95*L (mantém instrumentos da direita)
    split.connect(rPos, 1);
    split.connect(lNeg, 0);
    rPos.connect(merge, 0, 1);
    lNeg.connect(merge, 0, 1);
    merge.connect(karaokeGain);

    const analyser = ctx.createAnalyser();
    analyser.fftSize = 128;
    dryGain.connect(analyser);
    karaokeGain.connect(analyser);
    analyser.connect(ctx.destination);

    player.ctx = ctx;
    player.eqNodes = eqNodes;
    player.dryGain = dryGain;
    player.karaokeGain = karaokeGain;
    player.analyser = analyser;
    applyAudioDSP();
  } catch (err) {
    console.warn('WebAudio DSP:', err);
  }
}

function applyAudioDSP() {
  if (player.ctx && player.ctx.state === 'suspended') player.ctx.resume().catch(() => {});
  if (player.dryGain && player.karaokeGain) {
    // Se estiver tocando o stem pré-processado (HD/IA), usa 100% dry (já é o instrumental limpo!)
    const useRealtime = player.karaoke && !player.usingStem;
    const k = useRealtime ? Math.max(0, Math.min(1, player.karaokeStrength / 100)) : 0;
    player.dryGain.gain.value = 1 - k * 0.92;
    player.karaokeGain.gain.value = k;
  }
  for (let i = 0; i < player.eqNodes.length; i++) {
    player.eqNodes[i].gain.value = player.eq[i] || 0;
  }
}

// Alterna o <audio> entre o arquivo original e o stem instrumental pré-processado no mesmo segundo exato!
function syncAudioSource(tr) {
  if (!tr || !player.audio) return;
  const cached = karaokeCache.get(tr.path);
  const wantStem = player.karaoke && !!cached;
  const targetUrl = wantStem ? cached.url : window.prisma.mediaURL(tr.path);
  const currentSrc = player.audio.getAttribute('data-src-url') || '';
  player.usingStem = wantStem;
  if (currentSrc !== targetUrl) {
    const pos = player.audio.currentTime || 0;
    const wasPlaying = !player.audio.paused;
    player.audio.setAttribute('data-src-url', targetUrl);
    player.audio.src = targetUrl;
    const restore = () => {
      try { if (pos > 0.05) player.audio.currentTime = pos; } catch { /* segue */ }
      if (wasPlaying) player.audio.play().catch(() => {});
      player.audio.removeEventListener('loadedmetadata', restore);
    };
    player.audio.addEventListener('loadedmetadata', restore);
    player.audio.load();
  }
  applyAudioDSP();
}

export async function runKaraokeHD(tr, useAI = false) {
  if (!tr) return;
  const b = busy(
    useAI ? t('mus_karaoke_ai_running') : t('mus_karaoke_hd_running'),
    trackMeta(tr).title,
  );
  try {
    if (useAI && window.prisma.audio?.separateAI) {
      const res = await window.prisma.audio.separateAI(tr.path);
      if (res?.ok && res.instrumental) {
        karaokeCache.set(tr.path, { url: window.prisma.mediaURL(res.instrumental), mode: 'ai', filePath: res.instrumental });
        player.karaoke = true;
        syncAudioSource(tr);
        toast(t('mus_karaoke_hd_ready'), 'ok');
        renderBars();
        if (player.expanded) renderOverlay();
        return;
      }
      if (res?.reason === 'not-installed') {
        toast(t('mus_karaoke_ai_fallback'), 'info', 4500);
      }
    }
    const res = await processKaraokeLocal(tr.path, {
      strength: Math.max(0.7, (player.karaokeStrength || 95) / 100),
      onProgress: (p) => b.progress(p),
    });
    karaokeCache.set(tr.path, { url: res.url, mode: 'stft', wavBytes: res.wavBytes });
    player.karaoke = true;
    syncAudioSource(tr);
    toast(t('mus_karaoke_hd_ready'), 'ok');
    renderBars();
    if (player.expanded) renderOverlay();
  } catch (err) {
    toast(err?.message || t('mus_karaoke_fail'), 'err');
  } finally {
    b.close();
  }
}

export function currentTrack() {
  return player.index >= 0 && player.index < player.queue.length ? player.queue[player.index] : null;
}

export async function playTrack(item, queue = null) {
  ensureAudioEngine();
  ensureWebAudioGraph();
  if (Array.isArray(queue) && queue.length) {
    player.queue = queue;
    player.index = Math.max(0, queue.findIndex((x) => x.path === item.path));
  } else {
    const idx = player.queue.findIndex((x) => x.path === item.path);
    if (idx >= 0) player.index = idx;
    else { player.queue = [item]; player.index = 0; }
  }
  const tr = currentTrack();
  if (!tr) return;
  await ensureTrackMeta(tr);
  player.chordTranspose = 0;
  const cached = karaokeCache.get(tr.path);
  const wantStem = player.karaoke && !!cached;
  player.usingStem = wantStem;
  const targetUrl = wantStem ? cached.url : window.prisma.mediaURL(tr.path);
  player.audio.setAttribute('data-src-url', targetUrl);
  player.audio.src = targetUrl;
  player.audio.volume = player.volume;
  applyAudioDSP();
  player.audio.play().catch(() => {});
  renderBars();
  if (player.expanded) renderOverlay();
  autoFetchCoverIfMissing(tr);
  autoFetchLyricsIfMissing(tr);
}

export function toggleMusicPlay() {
  if (!player.audio || !currentTrack()) return;
  ensureWebAudioGraph();
  applyAudioDSP();
  if (player.audio.paused) player.audio.play().catch(() => {});
  else player.audio.pause();
  renderBars();
}

export function stepTrack(dir = 1) {
  if (!player.queue.length) return;
  if (player.shuffle && player.queue.length > 1) {
    let nxt = player.index;
    while (nxt === player.index) nxt = Math.floor(Math.random() * player.queue.length);
    player.index = nxt;
  } else {
    player.index = (player.index + dir + player.queue.length) % player.queue.length;
  }
  playTrack(player.queue[player.index], player.queue);
}

function onTrackEnded() {
  if (player.repeat === 'one') {
    player.audio.currentTime = 0;
    player.audio.play().catch(() => {});
    return;
  }
  if (player.index + 1 < player.queue.length || player.repeat === 'all' || player.shuffle) {
    stepTrack(1);
  } else {
    renderBars();
  }
}

// ---------- Busca online inteligente com validação rigorosa (Capas, Metadados, Letras, Cifras) ----------
async function fetchJSON(url) {
  try {
    const r = await window.prisma.fetchJSON(url);
    return r?.ok ? r.json : null;
  } catch { return null; }
}

export async function downloadCoverOnline(item, { quiet = false, overwriteMeta = false } = {}) {
  const m = await ensureTrackMeta(item);
  const dur = currentTrack()?.path === item.path && Number.isFinite(player.audio?.duration) ? player.audio.duration : (item.duration || 0);
  const q = [m.artist, m.title].filter(Boolean).join(' ') || item.name.replace(/\.[^.]+$/, '');
  const json = await fetchJSON(`https://itunes.apple.com/search?term=${encodeURIComponent(q)}&entity=song&limit=10`);
  const candidates = (json?.results || []).map((r) => ({
    raw: r,
    title: r.trackName || '',
    artist: r.artistName || '',
    album: r.collectionName || '',
    year: r.releaseDate ? r.releaseDate.slice(0, 4) : '',
    genre: r.primaryGenreName || '',
    duration: r.trackTimeMillis ? r.trackTimeMillis / 1000 : 0,
    cover: r.artworkUrl100 ? r.artworkUrl100.replace('100x100bb', '600x600bb') : '',
  }));

  // Pontua cada candidato e só aceita se realmente corresponder à música e ao artista!
  let best = null, bestScore = 0;
  for (const c of candidates) {
    const sc = scoreTrackMatch({ title: m.title, artist: m.artist, duration: dur }, c);
    if (sc > bestScore) { bestScore = sc; best = c; }
  }

  // Limite mínimo de confiança: 52 (quando há artista, exige artista compatível!)
  if (!best || bestScore < 52 || !best.cover) {
    if (!quiet) toast(t('mus_cover_not_found'), 'info');
    return false;
  }

  const db = musicDB();
  db.musicMeta[item.path] = {
    ...m,
    cover: best.cover,
    title: overwriteMeta && best.title ? best.title : m.title,
    artist: (overwriteMeta ? best.artist : m.artist) || best.artist || '',
    album: (overwriteMeta ? best.album : m.album) || best.album || '',
    year: (overwriteMeta ? best.year : m.year) || best.year || '',
    genre: (overwriteMeta ? best.genre : m.genre) || best.genre || '',
  };
  Lib.saveLib();
  if (!quiet) toast(t('mus_cover_ok'), 'ok');
  renderBars();
  if (player.expanded) renderOverlay();
  return true;
}

async function autoFetchCoverIfMissing(item) {
  const m = trackMeta(item);
  if (!m.cover) downloadCoverOnline(item, { quiet: true }).catch(() => {});
}

// Busca inteligente de letras (LRCLIB com ranking rigoroso + fallback Lyrics.ovh)
export async function searchLyricsCandidates(query, localMeta = {}) {
  const results = [];
  const list = await fetchJSON(`https://lrclib.net/api/search?q=${encodeURIComponent(query)}`);
  if (Array.isArray(list)) {
    for (const x of list) {
      if (!x.syncedLyrics && !x.plainLyrics) continue;
      const sc = localMeta.title
        ? scoreTrackMatch(localMeta, { title: x.trackName || '', artist: x.artistName || '', duration: x.duration || 0 })
        : 60;
      results.push({
        source: 'LRCLIB',
        title: x.trackName || query,
        artist: x.artistName || '',
        album: x.albumName || '',
        duration: x.duration || 0,
        synced: x.syncedLyrics || '',
        plain: x.plainLyrics || '',
        score: sc + (x.syncedLyrics ? 12 : 0),
      });
    }
  }
  if (localMeta.artist && localMeta.title && !results.length) {
    const ovh = await fetchJSON(`https://api.lyrics.ovh/v1/${encodeURIComponent(localMeta.artist)}/${encodeURIComponent(localMeta.title)}`);
    if (ovh?.lyrics) {
      results.push({
        source: 'Lyrics.ovh',
        title: localMeta.title,
        artist: localMeta.artist,
        album: '',
        duration: 0,
        synced: '',
        plain: ovh.lyrics.trim(),
        score: 70,
      });
    }
  }
  return results.sort((a, b) => b.score - a.score);
}

export async function fetchLyricsOnline(item, { quiet = false } = {}) {
  const m = await ensureTrackMeta(item);
  const dur = currentTrack()?.path === item.path && Number.isFinite(player.audio?.duration) ? player.audio.duration : (item.duration || 0);
  const q = [m.artist, m.title].filter(Boolean).join(' ') || item.name.replace(/\.[^.]+$/, '');
  const cands = await searchLyricsCandidates(q, { title: m.title, artist: m.artist, duration: dur });
  const hit = cands.find((c) => c.score >= 52);
  if (!hit) {
    if (!quiet) toast(t('mus_lyrics_not_found'), 'info');
    return null;
  }
  const db = musicDB();
  db.lyrics[item.path] = {
    synced: hit.synced || '',
    plain: hit.plain || '',
    translations: db.lyrics[item.path]?.translations || {},
  };
  Lib.saveLib();
  if (!quiet) toast(t('mus_lyrics_ok'), 'ok');
  if (player.expanded) renderOverlay();
  return db.lyrics[item.path];
}

async function autoFetchLyricsIfMissing(item) {
  const db = musicDB();
  if (!db.lyrics[item.path]) fetchLyricsOnline(item, { quiet: true }).catch(() => {});
}

// Modal de busca inteligente de Letras dentro do próprio app
function openLyricsSearchDialog(item, onImported) {
  const m = trackMeta(item);
  const inp = h('input', { class: 'text grow', value: [m.artist, m.title].filter(Boolean).join(' '), placeholder: t('mus_search_ph') });
  const listEl = h('div', { class: 'col gap-sm mus-search-list' });
  const runSearch = async () => {
    const q = inp.value.trim();
    if (!q) return;
    listEl.replaceChildren(h('p', { class: 'muted small' }, t('mus_searching')));
    const dur = currentTrack()?.path === item.path && Number.isFinite(player.audio?.duration) ? player.audio.duration : 0;
    const cands = await searchLyricsCandidates(q, { title: m.title, artist: m.artist, duration: dur });
    if (!cands.length) {
      listEl.replaceChildren(h('p', { class: 'muted small' }, t('mus_lyrics_not_found')));
      return;
    }
    listEl.replaceChildren(...cands.slice(0, 10).map((c) =>
      h('div', { class: 'mus-search-row' },
        h('div', { class: 'grow ellipsis' },
          h('b', { class: 'ellipsis' }, c.title),
          h('small', { class: 'muted ellipsis' }, [c.artist, c.album, c.duration ? fmtDuration(c.duration) : '', c.source].filter(Boolean).join(' · '))),
        h('span', { class: 'badge' }, c.synced ? t('mus_lyr_sync') : t('mus_lyr_full')),
        btn(t('mus_import_btn'), 'download', () => {
          const db = musicDB();
          db.lyrics[item.path] = { synced: c.synced, plain: c.plain, translations: {} };
          Lib.saveLib();
          md.close();
          toast(t('mus_lyrics_ok'), 'ok');
          onImported?.();
        }, 'primary xs'))));
  };
  inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') runSearch(); });
  const md = modal({
    title: t('mus_fetch_lyrics'),
    kicker: `${m.title}${m.artist ? ` · ${m.artist}` : ''}`,
    wide: true,
    body: h('div', { class: 'col gap' },
      h('div', { class: 'row gap-sm' }, inp, btn(t('search'), 'search', runSearch, 'primary sm')),
      listEl),
    footer: [btn(t('close'), '', () => md.close(), 'ghost')],
  });
  runSearch();
}

// Modal de busca inteligente de Cifras & Tablaturas na internet aberta (100% dentro do player!)
function openChordSearchDialog(item, onImported) {
  const m = trackMeta(item);
  const inp = h('input', { class: 'text grow', value: [m.artist, m.title, 'chords cifra'].filter(Boolean).join(' '), placeholder: t('mus_search_ph') });
  const listEl = h('div', { class: 'col gap-sm mus-search-list' });

  const importFromURL = async (url, title) => {
    toast(t('mus_importing_chord'), 'info', 2500);
    const res = await window.prisma.fetchPage?.(url);
    const extracted = res?.ok ? extractChordsFromHTML(res.text) : '';
    if (!extracted) {
      toast(t('mus_chord_extract_fail'), 'warn', 4000);
      return;
    }
    const db = musicDB();
    db.chords[item.path] = extracted;
    Lib.saveLib();
    md.close();
    toast(`${t('mus_chord_imported')}: ${title}`, 'ok');
    onImported?.();
  };

  const runSearch = async () => {
    const q = inp.value.trim();
    if (!q) return;
    listEl.replaceChildren(h('p', { class: 'muted small' }, t('mus_searching')));
    const res = await window.prisma.webSearch?.(q);
    const hits = res?.ok ? (res.results || []) : [];
    if (!hits.length) {
      listEl.replaceChildren(h('p', { class: 'muted small' }, t('mus_no_results')));
      return;
    }
    listEl.replaceChildren(...hits.map((hit) =>
      h('div', { class: 'mus-search-row' },
        h('div', { class: 'grow ellipsis' },
          h('b', { class: 'ellipsis' }, hit.title),
          h('small', { class: 'muted ellipsis' }, hit.host || hit.url)),
        btn(t('mus_import_btn'), 'download', () => importFromURL(hit.url, hit.title), 'primary xs'))));
  };

  inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') runSearch(); });
  const md = modal({
    title: t('mus_search_cifra'),
    kicker: `${m.title}${m.artist ? ` · ${m.artist}` : ''}`,
    wide: true,
    body: h('div', { class: 'col gap' },
      h('div', { class: 'row gap-sm' }, inp, btn(t('search'), 'search', runSearch, 'primary sm')),
      listEl),
    footer: [
      btn(t('mus_paste_cifra'), 'pen', () => { md.close(); openChordEditor(item, onImported); }, 'ghost'),
      btn(t('close'), '', () => md.close(), 'ghost'),
    ],
  });
  runSearch();
}

async function translateLyrics(item) {
  const db = musicDB();
  const entry = db.lyrics[item.path];
  if (!entry || (!entry.synced && !entry.plain)) {
    toast(t('mus_lyrics_not_found'), 'info');
    return;
  }
  const targetLang = lang();
  if (entry.translations?.[targetLang]) {
    player.showTranslation = !player.showTranslation;
    renderOverlay();
    return;
  }
  const lines = entry.synced ? parseLRC(entry.synced).map((x) => x.text) : entry.plain.split(/\r?\n/).filter(Boolean);
  if (!lines.length) return;
  toast(t('mus_translating'), 'info', 2500);
  const translated = [];
  for (let i = 0; i < lines.length; i += 8) {
    const chunk = lines.slice(i, i + 8);
    const joined = chunk.join('\n');
    const pair = `autodetect|${targetLang}`;
    const res = await fetchJSON(`https://api.mymemory.translated.net/get?q=${encodeURIComponent(joined)}&langpair=${encodeURIComponent(pair)}`);
    const txt = res?.responseData?.translatedText || joined;
    const parts = txt.split('\n');
    for (let k = 0; k < chunk.length; k++) translated.push(parts[k] || chunk[k]);
  }
  entry.translations ||= {};
  entry.translations[targetLang] = translated;
  Lib.saveLib();
  player.showTranslation = true;
  toast(t('mus_translated_ok'), 'ok');
  if (player.expanded) renderOverlay();
}

// ---------- Mini-Player Persistente (#music-bar) ----------
let barProg = null, barTime = null;
function renderBars() {
  const bar = $('#music-bar');
  if (!bar) return;
  const tr = currentTrack();
  if (!tr || !player.audio) { bar.hidden = true; return; }
  const m = trackMeta(tr);
  const paused = player.audio.paused;
  const hasStem = karaokeCache.has(tr.path);
  barProg = h('input', {
    type: 'range', class: 'mb-seek', min: 0, max: 1000,
    value: player.audio.duration ? Math.round((player.audio.currentTime / player.audio.duration) * 1000) : 0,
    oninput: (e) => { if (player.audio.duration) player.audio.currentTime = (+e.target.value / 1000) * player.audio.duration; },
  });
  barTime = h('span', { class: 'mono small muted' }, `${fmtDuration(player.audio.currentTime)} / ${fmtDuration(player.audio.duration)}`);

  bar.replaceChildren(
    h('div', { class: 'mb-track', onclick: () => openExpandedPlayer() },
      m.cover ? h('img', { class: 'mb-cover', src: m.cover, alt: '' }) : h('span', { class: 'mb-cover empty' }, iconEl('music', 18)),
      h('div', { class: 'mb-meta' },
        h('b', { class: 'ellipsis' }, m.title),
        h('small', { class: 'muted ellipsis' }, m.artist || tr.name))),
    h('div', { class: 'mb-center' },
      h('div', { class: 'row gap-sm center' },
        iconBtn('shuffle', t('mus_shuffle'), () => { player.shuffle = !player.shuffle; renderBars(); }, `xs ${player.shuffle ? 'on' : ''}`),
        iconBtn('chevronLeft', t('previous'), () => stepTrack(-1), 'sm'),
        h('button', { class: 'btn primary sm mb-play', onclick: () => toggleMusicPlay() }, iconEl(paused ? 'play' : 'pause', 16)),
        iconBtn('chevronRight', t('next'), () => stepTrack(1), 'sm'),
        iconBtn('repeat', t('mus_repeat'), () => { player.repeat = player.repeat === 'off' ? 'all' : player.repeat === 'all' ? 'one' : 'off'; renderBars(); }, `xs ${player.repeat !== 'off' ? 'on' : ''}`)),
      h('div', { class: 'row gap-sm mb-prog-row' }, barProg, barTime)),
    h('div', { class: 'mb-right' },
      btn(hasStem && player.karaoke ? `${t('mus_karaoke')} HD` : t('mus_karaoke'), 'mic', () => {
        player.karaoke = !player.karaoke;
        syncAudioSource(tr);
        renderBars();
        if (player.expanded) renderOverlay();
      }, `${player.karaoke ? 'primary' : 'ghost'} xs`),
      btn(t('mus_chords'), 'music', () => { player.tab = 'chords'; openExpandedPlayer(); }, 'ghost xs'),
      h('input', { type: 'range', class: 'mb-vol', min: 0, max: 100, value: Math.round(player.volume * 100), title: t('vid_volume'), oninput: (e) => { player.volume = +e.target.value / 100; player.audio.volume = player.volume; } }),
      iconBtn('maximize', t('mus_expand'), () => openExpandedPlayer(), 'sm'),
      iconBtn('x', t('close'), () => { player.audio.pause(); player.queue = []; player.index = -1; closeExpandedPlayer(); renderBars(); }, 'xs')));
  bar.hidden = false;
}

// ---------- Player Expandido Premium (#music-overlay) ----------
let activeLyricIdx = -1;
function onTimeUpdate() {
  if (!player.audio) return;
  const cur = player.audio.currentTime || 0;
  const dur = player.audio.duration || 0;
  if (barProg && dur) barProg.value = Math.round((cur / dur) * 1000);
  if (barTime) barTime.textContent = `${fmtDuration(cur)} / ${fmtDuration(dur)}`;
  if (!player.expanded) return;
  const ovProg = $('#music-overlay .ov-seek');
  const ovTime = $('#music-overlay .ov-time');
  if (ovProg && dur) ovProg.value = Math.round((cur / dur) * 1000);
  if (ovTime) ovTime.textContent = `${fmtDuration(cur)} / ${fmtDuration(dur)}`;

  const tr = currentTrack();
  if (tr && player.tab === 'lyrics') {
    const entry = musicDB().lyrics[tr.path];
    if (entry?.synced) {
      const lines = parseLRC(entry.synced);
      let idx = -1;
      for (let i = 0; i < lines.length; i++) if (cur >= lines[i].time - 0.15) idx = i; else break;
      if (idx !== activeLyricIdx) {
        activeLyricIdx = idx;
        const els = $('#music-overlay')?.querySelectorAll('.lyr-line');
        if (els) {
          els.forEach((el, k) => {
            el.classList.toggle('active', k === idx);
            el.classList.toggle('past', k < idx);
          });
          if (idx >= 0 && player.lyricView === 'sync') els[idx]?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
      }
    }
  }
}

export function openExpandedPlayer() {
  if (!currentTrack()) return;
  player.expanded = true;
  renderOverlay();
}

export function closeExpandedPlayer() {
  player.expanded = false;
  stopChordAutoScroll();
  if (player.vizRaf) { cancelAnimationFrame(player.vizRaf); player.vizRaf = 0; }
  const ov = $('#music-overlay');
  if (ov) { ov.replaceChildren(); ov.hidden = true; }
}

function stopChordAutoScroll() {
  player.autoScroll = false;
  if (player.scrollRaf) { cancelAnimationFrame(player.scrollRaf); player.scrollRaf = 0; }
}

function startChordAutoScroll(box) {
  stopChordAutoScroll();
  player.autoScroll = true;
  let last = performance.now();
  const step = (now) => {
    if (!player.autoScroll || !box.isConnected) return;
    const dt = (now - last) / 1000;
    last = now;
    box.scrollTop += player.scrollSpeed * dt;
    player.scrollRaf = requestAnimationFrame(step);
  };
  player.scrollRaf = requestAnimationFrame(step);
}

function showChordPopover(chordName) {
  const svg = chordSVG(chordName);
  modal({
    title: `${t('mus_chord_dict')} · ${chordName}`,
    cls: 'small',
    body: svg
      ? h('div', { class: 'col center gap', html: svg })
      : h('p', { class: 'muted' }, t('mus_chord_unknown', chordName)),
  });
}

function renderChordSheetDOM(rawText, semis) {
  const transposed = transposeChordSheet(rawText, semis);
  const used = new Set();
  const lines = transposed.split(/\r?\n/).map((line) => {
    if (!isChordLine(line)) return h('div', { class: 'cs-line' }, line || '\u00a0');
    const frag = document.createDocumentFragment();
    let last = 0;
    CHORD_RE.lastIndex = 0;
    let m;
    while ((m = CHORD_RE.exec(line))) {
      if (m.index > last) frag.append(document.createTextNode(line.slice(last, m.index)));
      const name = m[1];
      used.add(name);
      frag.append(h('button', {
        class: 'cs-chord', type: 'button',
        title: `${name} — ${t('mus_chord_click')}`,
        onclick: () => showChordPopover(name),
      }, name));
      last = m.index + name.length;
    }
    if (last < line.length) frag.append(document.createTextNode(line.slice(last)));
    return h('div', { class: 'cs-line chords' }, frag);
  });
  const dictRow = used.size ? h('div', { class: 'cs-dict-row' },
    [...used].slice(0, 16).map((ch) => {
      const svg = chordSVG(ch);
      return svg ? h('div', { class: 'cs-dict-card', html: svg }) : null;
    })) : null;
  return { linesEl: h('div', { class: 'cs-sheet mono' }, lines), dictRow };
}

function startVisualizer(canvas) {
  if (player.vizRaf) cancelAnimationFrame(player.vizRaf);
  const draw = () => {
    if (!player.expanded || !canvas.isConnected) return;
    const x = canvas.getContext('2d');
    const w = canvas.width, h0 = canvas.height;
    x.clearRect(0, 0, w, h0);
    if (player.analyser) {
      const data = new Uint8Array(player.analyser.frequencyBinCount);
      player.analyser.getByteFrequencyData(data);
      const bars = Math.min(36, data.length);
      const bw = w / bars;
      const accent = getComputedStyle(document.body).getPropertyValue('--accent').trim() || '#4dabf7';
      x.fillStyle = accent;
      for (let i = 0; i < bars; i++) {
        const val = data[i] / 255;
        const bh = Math.max(3, val * (h0 - 4));
        x.globalAlpha = 0.35 + val * 0.65;
        x.fillRect(i * bw + 2, h0 - bh, Math.max(2, bw - 4), bh);
      }
      x.globalAlpha = 1;
    }
    player.vizRaf = requestAnimationFrame(draw);
  };
  player.vizRaf = requestAnimationFrame(draw);
}

function renderOverlay() {
  const ov = $('#music-overlay');
  const tr = currentTrack();
  if (!ov || !tr || !player.expanded) return;
  stopChordAutoScroll();
  const m = trackMeta(tr);
  const db = musicDB();
  const lyr = db.lyrics[tr.path];
  const chordTxt = db.chords[tr.path] || '';
  const dur = player.audio?.duration || 0;
  const cur = player.audio?.currentTime || 0;
  const stem = karaokeCache.get(tr.path);

  const viz = h('canvas', { class: 'ov-viz', width: 320, height: 56 });
  startVisualizer(viz);

  // Coluna esquerda: capa, visualizador, controles, motor Karaokê HD / IA
  const left = h('div', { class: 'ov-left' },
    h('div', { class: 'ov-cover-wrap' },
      m.cover ? h('img', { class: 'ov-cover', src: m.cover, alt: '' }) : h('div', { class: 'ov-cover empty' }, iconEl('music', 56))),
    h('div', { class: 'ov-title-block' },
      h('h2', {}, m.title),
      h('p', { class: 'muted' }, [m.artist, m.album, m.year].filter(Boolean).join(' · ') || tr.name)),
    viz,
    h('div', { class: 'row gap-sm' },
      h('input', {
        type: 'range', class: 'ov-seek grow', min: 0, max: 1000,
        value: dur ? Math.round((cur / dur) * 1000) : 0,
        oninput: (e) => { if (player.audio.duration) player.audio.currentTime = (+e.target.value / 1000) * player.audio.duration; },
      }),
      h('span', { class: 'ov-time mono small muted' }, `${fmtDuration(cur)} / ${fmtDuration(dur)}`)),
    h('div', { class: 'row gap center' },
      iconBtn('shuffle', t('mus_shuffle'), () => { player.shuffle = !player.shuffle; renderOverlay(); }, player.shuffle ? 'on' : ''),
      iconBtn('chevronLeft', t('previous'), () => stepTrack(-1)),
      h('button', { class: 'btn primary lg ov-play', onclick: () => { toggleMusicPlay(); renderOverlay(); } }, iconEl(player.audio.paused ? 'play' : 'pause', 22)),
      iconBtn('chevronRight', t('next'), () => stepTrack(1)),
      iconBtn('repeat', t('mus_repeat'), () => { player.repeat = player.repeat === 'off' ? 'all' : player.repeat === 'all' ? 'one' : 'off'; renderOverlay(); }, player.repeat !== 'off' ? 'on' : '')),
    h('div', { class: 'sto-card karaoke-box' },
      h('div', { class: 'row gap-sm' },
        iconEl('mic', 16),
        h('b', { class: 'grow' }, stem ? `${t('mus_karaoke_mode')} (${stem.mode === 'ai' ? 'IA' : 'HD'})` : t('mus_karaoke_mode')),
        btn(player.karaoke ? t('mus_karaoke_on') : t('mus_karaoke_off'), 'mic', () => {
          player.karaoke = !player.karaoke;
          syncAudioSource(tr);
          renderBars();
          renderOverlay();
        }, `${player.karaoke ? 'primary' : 'ghost'} xs`)),
      h('div', { class: 'row gap-sm wrap' },
        btn(stem ? t('mus_karaoke_reprocess') : t('mus_karaoke_hd_btn'), 'sparkles', () => runKaraokeHD(tr, false), 'primary xs'),
        window.prisma.audio?.separateAI ? btn(t('mus_karaoke_ai_btn'), 'zap', () => runKaraokeHD(tr, true), 'ghost xs') : null,
        stem?.wavBytes ? btn(t('save'), 'download', async () => {
          const dest = await window.prisma.fs.save({ title: t('save'), defaultPath: tr.path.replace(/\.[^.]+$/, '-karaoke.wav'), filters: [{ name: 'WAV', extensions: ['wav'] }] });
          if (dest) { await window.prisma.fs.write(dest, stem.wavBytes); toast(t('saved'), 'ok'); }
        }, 'ghost xs') : null),
      player.karaoke && !stem ? slider({
        label: t('mus_vocal_cut'), min: 0, max: 100, value: player.karaokeStrength, reset: 95, format: (v) => `${v}%`,
        onInput: (v) => { player.karaokeStrength = v; applyAudioDSP(); },
      }) : h('small', { class: 'muted' }, stem ? t('mus_karaoke_hd_active') : t('mus_karaoke_hint'))),
    h('div', { class: 'row gap-sm wrap center' },
      btn(t('mus_fetch_cover'), 'image', () => downloadCoverOnline(tr, { overwriteMeta: true }), 'ghost xs'),
      btn(t('mus_edit_meta'), 'pen', () => openTrackMetaDialog(tr, () => { renderBars(); renderOverlay(); }), 'ghost xs')));

  // Coluna direita: Letras & Karaokê | Cifra & Tablatura | EQ & Fila
  let rightBody;
  if (player.tab === 'lyrics') {
    const transArr = lyr?.translations?.[lang()] || null;
    const syncedLines = lyr?.synced ? parseLRC(lyr.synced) : [];
    const plainLines = !syncedLines.length && lyr?.plain ? lyr.plain.split(/\r?\n/) : [];
    rightBody = h('div', { class: 'ov-pane' },
      h('div', { class: 'row gap-sm wrap' },
        btn(t('mus_fetch_lyrics'), 'search', () => openLyricsSearchDialog(tr, () => renderOverlay()), 'primary xs'),
        btn(t('mus_translate'), 'globe', () => translateLyrics(tr), `${player.showTranslation && transArr ? 'primary' : 'ghost'} xs`),
        syncedLines.length ? segmented([
          { value: 'sync', label: t('mus_lyr_sync') },
          { value: 'full', label: t('mus_lyr_full') },
        ], player.lyricView, (v) => { player.lyricView = v; renderOverlay(); }, 'sm') : null),
      syncedLines.length ? h('div', { class: `lyr-box ${player.lyricView}` }, syncedLines.map((ln, idx) =>
        h('button', {
          class: `lyr-line ${idx === activeLyricIdx ? 'active' : idx < activeLyricIdx ? 'past' : ''}`,
          onclick: () => { player.audio.currentTime = ln.time; },
        },
          h('span', { class: 'lyr-orig' }, ln.text),
          player.showTranslation && transArr?.[idx] ? h('small', { class: 'lyr-tr' }, transArr[idx]) : null))) :
      plainLines.length ? h('div', { class: 'lyr-box full' }, plainLines.map((ln, idx) =>
        h('div', { class: 'lyr-line static' },
          h('span', { class: 'lyr-orig' }, ln || '\u00a0'),
          player.showTranslation && transArr?.[idx] ? h('small', { class: 'lyr-tr' }, transArr[idx]) : null))) :
      h('div', { class: 'lib-empty' }, iconEl('mic', 28), h('p', {}, t('mus_lyrics_empty'))));
  } else if (player.tab === 'chords') {
    const sheetWrap = h('div', { class: 'cs-scroll' });
    const { linesEl, dictRow } = chordTxt ? renderChordSheetDOM(chordTxt, player.chordTranspose) : { linesEl: null, dictRow: null };
    if (linesEl) sheetWrap.append(dictRow, linesEl);
    else sheetWrap.append(h('div', { class: 'lib-empty' }, iconEl('music', 28), h('p', {}, t('mus_chords_empty'))));

    const autoBtn = btn(t('mus_autoscroll'), 'play', () => {
      if (player.autoScroll) { stopChordAutoScroll(); autoBtn.classList.remove('primary'); autoBtn.classList.add('ghost'); }
      else { startChordAutoScroll(sheetWrap); autoBtn.classList.add('primary'); autoBtn.classList.remove('ghost'); }
    }, 'ghost xs');

    rightBody = h('div', { class: 'ov-pane' },
      h('div', { class: 'row gap-sm wrap' },
        btn(t('mus_search_cifra'), 'search', () => openChordSearchDialog(tr, () => renderOverlay()), 'primary xs'),
        btn(t('mus_import_cifra'), 'upload', async () => {
          const files = await window.prisma.fs.open({ title: t('mus_import_cifra'), extensions: ['txt', 'pro', 'cho', 'crd'] });
          if (!files?.[0]) return;
          const bytes = await window.prisma.fs.read(files[0]);
          db.chords[tr.path] = new TextDecoder('utf-8').decode(bytes);
          Lib.saveLib();
          renderOverlay();
        }, 'ghost xs'),
        btn(t('mus_paste_cifra'), 'pen', () => openChordEditor(tr, () => renderOverlay()), 'ghost xs')),
      chordTxt ? h('div', { class: 'row gap-sm wrap cs-tools' },
        h('span', { class: 'small muted' }, t('mus_transpose')),
        iconBtn('minus', '-1', () => { player.chordTranspose--; renderOverlay(); }, 'xs'),
        h('span', { class: 'badge' }, player.chordTranspose > 0 ? `+${player.chordTranspose}` : String(player.chordTranspose)),
        iconBtn('plus', '+1', () => { player.chordTranspose++; renderOverlay(); }, 'xs'),
        autoBtn,
        h('input', { type: 'range', min: 10, max: 120, value: player.scrollSpeed, title: t('mus_scroll_speed'), oninput: (e) => { player.scrollSpeed = +e.target.value; } })) : null,
      sheetWrap);
  } else {
    rightBody = h('div', { class: 'ov-pane' },
      h('div', { class: 'sto-card' },
        h('h4', {}, t('mus_eq')),
        h('div', { class: 'vid-presets' }, Object.keys(EQ_PRESETS).map((id) =>
          h('button', {
            class: `chip sm ${player.eqPreset === id ? 'on' : ''}`,
            onclick: () => { player.eqPreset = id; player.eq = [...EQ_PRESETS[id]]; applyAudioDSP(); renderOverlay(); },
          }, t(`mus_eq_${id}`)))),
        h('div', { class: 'col gap-sm' }, EQ_FREQS.map((f, i) => slider({
          label: f >= 1000 ? `${(f / 1000).toFixed(1)} kHz` : `${f} Hz`,
          min: -12, max: 12, value: player.eq[i] || 0, reset: 0, format: (v) => `${v > 0 ? '+' : ''}${v} dB`,
          onInput: (v) => { player.eq[i] = v; player.eqPreset = 'custom'; applyAudioDSP(); },
        })))),
      h('div', { class: 'sto-card' },
        h('h4', {}, `${t('mus_queue')} (${player.queue.length})`),
        h('div', { class: 'queue-list' }, player.queue.slice(0, 60).map((qItem, qi) => {
          const qm = trackMeta(qItem);
          return h('button', { class: `queue-row ${qi === player.index ? 'on' : ''}`, onclick: () => playTrack(qItem, player.queue) },
            h('span', { class: 'mono small muted' }, String(qi + 1).padStart(2, '0')),
            h('b', { class: 'grow ellipsis' }, qm.title),
            h('small', { class: 'muted ellipsis' }, qm.artist || ''));
        }))));
  }

  const right = h('div', { class: 'ov-right' },
    h('div', { class: 'row gap-sm ov-tabs' },
      segmented([
        { value: 'lyrics', label: t('mus_tab_lyrics'), icon: 'mic' },
        { value: 'chords', label: t('mus_tab_chords'), icon: 'music' },
        { value: 'eq', label: t('mus_tab_eq'), icon: 'sliders' },
      ], player.tab, (v) => { player.tab = v; renderOverlay(); }),
      h('span', { class: 'grow' }),
      iconBtn('x', t('close'), () => closeExpandedPlayer(), 'sm')),
    rightBody);

  ov.replaceChildren(
    m.cover ? h('div', { class: 'ov-bg', style: { backgroundImage: `url("${m.cover.replace(/"/g, '%22')}")` } }) : null,
    h('div', { class: 'ov-card' }, left, right));
  ov.hidden = false;
}

function openChordEditor(item, onSaved) {
  const db = musicDB();
  const ta = h('textarea', { class: 'text mono', rows: 14, placeholder: t('mus_cifra_ph') }, db.chords[item.path] || '');
  const m = modal({
    title: t('mus_paste_cifra'),
    wide: true,
    body: h('div', { class: 'col gap' }, h('p', { class: 'muted small' }, t('mus_cifra_hint')), ta),
    footer: [
      btn(t('cancel'), '', () => m.close(), 'ghost'),
      btn(t('save'), 'check', () => { db.chords[item.path] = ta.value; Lib.saveLib(); m.close(); onSaved?.(); }, 'primary'),
    ],
  });
}

export function openTrackMetaDialog(item, onSaved) {
  const m0 = trackMeta(item);
  const fTitle = h('input', { class: 'text', value: m0.title || '' });
  const fArtist = h('input', { class: 'text', value: m0.artist || '' });
  const fAlbum = h('input', { class: 'text', value: m0.album || '' });
  const fYear = h('input', { class: 'text', value: m0.year || '' });
  const fGenre = h('input', { class: 'text', value: m0.genre || '' });
  const fTrack = h('input', { class: 'text', value: m0.track || '' });
  const m = modal({
    title: t('mus_edit_meta'),
    kicker: item.name,
    body: h('div', { class: 'col gap-sm' },
      field(t('mus_field_title'), fTitle),
      field(t('mus_field_artist'), fArtist),
      field(t('mus_field_album'), fAlbum),
      h('div', { class: 'row gap-sm' }, field(t('mus_field_year'), fYear), field(t('mus_field_track'), fTrack)),
      field(t('mus_field_genre'), fGenre)),
    footer: [
      btn(t('mus_auto_meta_btn'), 'sparkles', async () => {
        // Usa os campos digitados como base para buscar na internet
        musicDB().musicMeta[item.path] = { ...m0, title: fTitle.value.trim() || m0.title, artist: fArtist.value.trim() };
        const ok = await downloadCoverOnline(item, { overwriteMeta: true });
        if (ok) { m.close(); onSaved?.(); }
      }, 'ghost'),
      btn(t('save'), 'check', () => {
        musicDB().musicMeta[item.path] = {
          ...m0,
          title: fTitle.value.trim() || m0.title,
          artist: fArtist.value.trim(),
          album: fAlbum.value.trim(),
          year: fYear.value.trim(),
          genre: fGenre.value.trim(),
          track: fTrack.value.trim(),
        };
        Lib.saveLib();
        m.close();
        toast(t('saved'), 'ok');
        onSaved?.();
      }, 'primary'),
    ],
  });
}

// ---------- Tela da Central de Músicas (Faixas | Pastas | Artistas | Álbuns | Playlists) ----------
let musSub = 'tracks'; // tracks | folders | artists | albums | playlists
let activeGroup = null;

function folderOf(filePath) {
  const clean = String(filePath || '').replace(/\\/g, '/');
  const i = clean.lastIndexOf('/');
  return i > 0 ? clean.slice(0, i) : clean;
}
function folderLabel(dirPath) {
  const parts = String(dirPath || '').split('/').filter(Boolean);
  return parts[parts.length - 1] || dirPath || 'Pasta';
}

export function renderMusicLibrary(allItems, { onRefresh, onOpenOrganizer, onOpenConverter, onRemoveFromLib, onTrash }) {
  const tracks = allItems.filter((x) => isAudio(x.name));
  const pls = playlists();

  // Pré-leitura silenciosa dos metadados locais das primeiras 40 faixas ainda não indexadas
  const unindexed = tracks.filter((tr) => !musicDB().musicMeta[tr.path]).slice(0, 40);
  if (unindexed.length) {
    Promise.all(unindexed.map((tr) => ensureTrackMeta(tr))).then(() => onRefresh?.()).catch(() => {});
  }

  const autoEnrichAll = async () => {
    const b = busy(t('mus_auto_enrich'), `${tracks.length} ${t('media_type_audio')}`, { cancelable: true });
    let ok = 0;
    try {
      for (let i = 0; i < tracks.length; i++) {
        if (b.cancelled?.()) break;
        const tr = tracks[i];
        await ensureTrackMeta(tr);
        const m = trackMeta(tr);
        if (!m.cover || !m.album || !m.year) {
          if (await downloadCoverOnline(tr, { quiet: true, overwriteMeta: false })) ok++;
        }
        b.progress((i + 1) / Math.max(1, tracks.length));
      }
      toast(t('mus_enrich_done', ok), 'ok');
      onRefresh();
    } finally { b.close(); }
  };

  // Agrupamento dinâmico por Pastas, Artistas ou Álbuns
  const buildGroups = (kind) => {
    const map = new Map();
    for (const tr of tracks) {
      const m = trackMeta(tr);
      let key, label, sub;
      if (kind === 'folders') { key = folderOf(tr.path); label = folderLabel(key); sub = key; }
      else if (kind === 'artists') { key = m.artist || t('mus_unknown_artist'); label = key; sub = ''; }
      else { key = m.album || t('mus_unknown_album'); label = key; sub = m.artist || ''; }
      if (!map.has(key)) map.set(key, { key, label, sub, cover: m.cover || '', tracks: [] });
      const g = map.get(key);
      if (!g.cover && m.cover) g.cover = m.cover;
      g.tracks.push(tr);
    }
    return [...map.values()].sort((a, b) => a.label.localeCompare(b.label));
  };

  let visible = tracks;
  if (activeGroup) {
    if (musSub === 'playlists') {
      const pl = pls.find((p) => p.id === activeGroup);
      visible = tracks.filter((x) => (pl?.paths || []).includes(x.path));
    } else if (musSub === 'folders') {
      visible = tracks.filter((x) => folderOf(x.path) === activeGroup);
    } else if (musSub === 'artists') {
      visible = tracks.filter((x) => (trackMeta(x).artist || t('mus_unknown_artist')) === activeGroup);
    } else if (musSub === 'albums') {
      visible = tracks.filter((x) => (trackMeta(x).album || t('mus_unknown_album')) === activeGroup);
    }
  }

  const head = h('div', { class: 'row gap wrap mus-head' },
    segmented([
      { value: 'tracks', label: `${t('mus_sub_tracks')} (${tracks.length})`, icon: 'music' },
      { value: 'folders', label: t('mus_sub_folders'), icon: 'folder' },
      { value: 'artists', label: t('mus_sub_artists'), icon: 'user' },
      { value: 'albums', label: t('mus_sub_albums'), icon: 'layers' },
      { value: 'playlists', label: `${t('mus_playlists')} (${pls.length})`, icon: 'list' },
    ], musSub, (v) => { musSub = v; activeGroup = null; onRefresh(); }),
    h('span', { class: 'grow' }),
    tracks.length ? btn(t('mus_play_all'), 'play', () => playTrack(visible[0] || tracks[0], visible.length ? visible : tracks), 'primary sm') : null,
    tracks.length ? btn(t('mus_auto_enrich'), 'sparkles', autoEnrichAll, 'ghost sm') : null,
    btn(t('mus_new_playlist'), 'plus', () => {
      const inp = h('input', { class: 'text', placeholder: t('mus_playlist_name') });
      const m = modal({
        title: t('mus_new_playlist'),
        body: field(t('mus_playlist_name'), inp),
        footer: [btn(t('cancel'), '', () => m.close(), 'ghost'), btn(t('lib_create'), 'check', () => { if (!inp.value.trim()) return; createPlaylist(inp.value.trim()); m.close(); onRefresh(); }, 'primary')],
      });
    }, 'ghost sm'),
    tracks.length ? btn(t('org_title'), 'folder', () => onOpenOrganizer?.(tracks), 'ghost sm') : null,
    tracks.length ? btn(t('conv_title'), 'zap', () => onOpenConverter?.(tracks), 'ghost sm') : null);

  // Telas de cartões (Pastas / Artistas / Álbuns / Playlists) quando nenhum grupo específico está aberto
  if (!activeGroup && (musSub === 'folders' || musSub === 'artists' || musSub === 'albums')) {
    const groups = buildGroups(musSub);
    const grid = groups.length ? h('div', { class: 'people-grid' }, groups.map((g) =>
      h('div', { class: 'ppl-card', onclick: () => { activeGroup = g.key; onRefresh(); } },
        g.cover
          ? h('img', { class: 'ppl-avatar', src: g.cover, alt: '', style: { objectFit: 'cover' } })
          : h('div', { class: 'ppl-avatar' }, iconEl(musSub === 'folders' ? 'folder' : musSub === 'artists' ? 'user' : 'music', 30)),
        h('b', { class: 'ellipsis', title: g.label }, g.label),
        h('small', { class: 'muted ellipsis', title: g.sub }, `${g.tracks.length} ${t('mus_sub_tracks').toLowerCase()}`),
        h('div', { class: 'ppl-acts', onclick: (e) => e.stopPropagation() },
          iconBtn('play', t('mus_play_all'), () => playTrack(g.tracks[0], g.tracks), 'xs')))))
      : h('div', { class: 'lib-empty' }, iconEl('music', 32), h('p', {}, t('mus_empty')));
    return h('div', { class: 'col gap' }, head, grid);
  }

  if (musSub === 'playlists' && !activeGroup) {
    const grid = pls.length ? h('div', { class: 'people-grid' }, pls.map((pl) =>
      h('div', { class: 'ppl-card', onclick: () => { activeGroup = pl.id; onRefresh(); } },
        h('div', { class: 'ppl-avatar' }, iconEl('music', 32)),
        h('b', { class: 'ellipsis' }, pl.name),
        h('small', { class: 'muted' }, tn('n_images', pl.paths.length)),
        h('div', { class: 'ppl-acts', onclick: (e) => e.stopPropagation() },
          iconBtn('trash', t('delete'), () => { deletePlaylist(pl.id); onRefresh(); }, 'xs danger')))))
      : h('div', { class: 'lib-empty' }, iconEl('music', 30), h('p', {}, t('mus_no_playlists')));
    return h('div', { class: 'col gap' }, head, grid);
  }

  if (!visible.length) {
    return h('div', { class: 'col gap' }, head, h('div', { class: 'lib-empty' }, iconEl('music', 32), h('p', {}, t('mus_empty'))));
  }

  const cur = currentTrack();
  const rows = h('div', { class: 'mus-list' }, visible.map((tr) => {
    const m = trackMeta(tr);
    const playing = cur?.path === tr.path;
    return h('div', { class: `mus-row ${playing ? 'on' : ''}`, onclick: () => playTrack(tr, visible) },
      m.cover ? h('img', { class: 'mus-thumb', src: m.cover, alt: '' }) : h('span', { class: 'mus-thumb empty' }, iconEl('music', 18)),
      h('div', { class: 'grow ellipsis' },
        h('b', { class: 'ellipsis' }, m.title),
        h('small', { class: 'muted ellipsis' }, [m.artist, m.album, folderLabel(folderOf(tr.path))].filter(Boolean).join(' · ') || tr.name)),
      h('span', { class: 'badge' }, tr.name.split('.').pop().toUpperCase()),
      h('div', { class: 'row gap-sm', onclick: (e) => e.stopPropagation() },
        iconBtn('pen', t('mus_edit_meta'), () => openTrackMetaDialog(tr, onRefresh), 'xs'),
        pls.length ? iconBtn('plus', t('mus_add_playlist'), () => {
          const sel = h('select', { class: 'sel' }, pls.map((p) => h('option', { value: p.id }, p.name)));
          const md = modal({
            title: t('mus_add_playlist'),
            body: sel,
            footer: [btn(t('cancel'), '', () => md.close(), 'ghost'), btn(t('save'), 'check', () => { addToPlaylist(sel.value, [tr.path]); md.close(); toast(t('saved'), 'ok'); onRefresh(); }, 'primary')],
          });
        }, 'xs') : null,
        iconBtn('x', t('lib_remove_only'), () => onRemoveFromLib?.([tr.path]), 'xs'),
        iconBtn('trash', t('move_to_trash'), () => onTrash?.([tr.path]), 'xs danger')));
  }));

  return h('div', { class: 'col gap' },
    head,
    activeGroup ? h('div', { class: 'row gap-sm' },
      btn(t('sc_nav_back'), 'chevronLeft', () => { activeGroup = null; onRefresh(); }, 'ghost xs'),
      h('b', {}, musSub === 'folders' ? folderLabel(activeGroup) : musSub === 'playlists' ? (pls.find((p) => p.id === activeGroup)?.name || '') : activeGroup)) : null,
    rows);
}
