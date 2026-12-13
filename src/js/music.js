// Central de Músicas & Player Premium do GCP-Fluid Mídia:
// - Player persistente + Tela expandida com espectro de áudio e equalizador 5 bandas
// - Modo Karaokê em tempo real (remoção vocal Mid/Side preservando graves)
// - Letras sincronizadas (LRCLIB) estilo Spotify + Tradução ao vivo
// - Cifras e Tablaturas estilo Cifra Club (dicionário de acordes SVG, transposição e rolagem automática)
// - Capas online (iTunes Search), edição de metadados e Playlists
import { readAudioMeta, parseLRC, CHORD_RE, isChordLine, transposeChordSheet, chordSVG } from './audio-meta.js';
import { fmtDuration, isAudio } from './media.js';
import * as Lib from './library.js';
import { t, tn, lang } from './i18n.js';
import { h, $, iconEl, iconBtn, btn, modal, field, toast, slider, segmented } from './ui.js';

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
  return db.musicMeta[item.path] || readAudioMeta(null, item.name);
}
export async function ensureTrackMeta(item) {
  const db = musicDB();
  if (db.musicMeta[item.path]) return db.musicMeta[item.path];
  try {
    const P = window.prisma;
    const head = P.fs.readHead ? await P.fs.readHead(item.path, 131072) : await P.fs.read(item.path);
    const parsed = readAudioMeta(head, item.name);
    db.musicMeta[item.path] = parsed;
    Lib.saveLib();
    return parsed;
  } catch {
    return readAudioMeta(null, item.name);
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

// ---------- Motor de Áudio (Web Audio API: EQ 5 bandas + Karaokê Mid/Side + Analyser) ----------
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
  karaokeStrength: 100, // 0..100
  eq: [0, 0, 0, 0, 0],
  eqPreset: 'flat',
  expanded: false,
  tab: 'lyrics', // lyrics | chords | eq
  lyricView: 'sync', // sync | full
  showTranslation: false,
  chordTranspose: 0,
  autoScroll: false,
  scrollSpeed: 28, // px/sec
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

    // Caminho Dry (normal)
    const dryGain = ctx.createGain();
    dryGain.gain.value = 1;
    chain.connect(dryGain);

    // Caminho Karaokê em tempo real (Mid/Side cancelamento vocal + preservação de sub-graves < 160 Hz)
    const karaokeGain = ctx.createGain();
    karaokeGain.gain.value = 0;

    // 1) Preserva graves (baixo/bumbo) abaixo de 160 Hz
    const bassLP = ctx.createBiquadFilter();
    bassLP.type = 'lowpass';
    bassLP.frequency.value = 160;
    const bassGain = ctx.createGain();
    bassGain.gain.value = 0.85;
    chain.connect(bassLP);
    bassLP.connect(bassGain);
    bassGain.connect(karaokeGain);

    // 2) Extrai Side (L - R) na faixa vocal (>= 160 Hz) para remover voz central
    const vocalHP = ctx.createBiquadFilter();
    vocalHP.type = 'highpass';
    vocalHP.frequency.value = 160;
    const splitter = ctx.createChannelSplitter(2);
    const invR = ctx.createGain();
    invR.gain.value = -1;
    const sideSum = ctx.createGain();
    sideSum.gain.value = 1.15;
    chain.connect(vocalHP);
    vocalHP.connect(splitter);
    splitter.connect(sideSum, 0);
    splitter.connect(invR, 1);
    invR.connect(sideSum);
    sideSum.connect(karaokeGain);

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
    const k = player.karaoke ? Math.max(0, Math.min(1, player.karaokeStrength / 100)) : 0;
    player.dryGain.gain.value = 1 - k * 0.92;
    player.karaokeGain.gain.value = k;
  }
  for (let i = 0; i < player.eqNodes.length; i++) {
    player.eqNodes[i].gain.value = player.eq[i] || 0;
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
  player.audio.src = window.prisma.mediaURL(tr.path);
  player.audio.volume = player.volume;
  applyAudioDSP();
  player.audio.play().catch(() => {});
  renderBars();
  if (player.expanded) renderOverlay();
  // Busca letra/capa em segundo plano se ainda não houver.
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

// ---------- Busca online de Capas (iTunes), Letras Sincronizadas (LRCLIB) e Tradução ----------
async function fetchJSON(url) {
  try {
    const r = await window.prisma.fetchJSON(url);
    return r?.ok ? r.json : null;
  } catch { return null; }
}

export async function downloadCoverOnline(item, { quiet = false } = {}) {
  const m = await ensureTrackMeta(item);
  const q = [m.artist, m.title].filter(Boolean).join(' ') || item.name.replace(/\.[^.]+$/, '');
  const json = await fetchJSON(`https://itunes.apple.com/search?term=${encodeURIComponent(q)}&entity=song&limit=3`);
  const hit = json?.results?.[0];
  if (!hit?.artworkUrl100) {
    if (!quiet) toast(t('mus_cover_not_found'), 'info');
    return false;
  }
  const cover = hit.artworkUrl100.replace('100x100bb', '600x600bb');
  const db = musicDB();
  db.musicMeta[item.path] = {
    ...m,
    cover,
    artist: m.artist || hit.artistName || '',
    album: m.album || hit.collectionName || '',
    year: m.year || (hit.releaseDate ? hit.releaseDate.slice(0, 4) : ''),
    genre: m.genre || hit.primaryGenreName || '',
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

export async function fetchLyricsOnline(item, { quiet = false } = {}) {
  const m = await ensureTrackMeta(item);
  const q = [m.artist, m.title].filter(Boolean).join(' ') || item.name.replace(/\.[^.]+$/, '');
  const list = await fetchJSON(`https://lrclib.net/api/search?q=${encodeURIComponent(q)}`);
  const hit = Array.isArray(list) ? (list.find((x) => x.syncedLyrics) || list.find((x) => x.plainLyrics)) : null;
  if (!hit) {
    if (!quiet) toast(t('mus_lyrics_not_found'), 'info');
    return null;
  }
  const db = musicDB();
  db.lyrics[item.path] = {
    synced: hit.syncedLyrics || '',
    plain: hit.plainLyrics || '',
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

async function translateLyrics(item) {
  const db = musicDB();
  const entry = db.lyrics[item.path];
  if (!entry || (!entry.synced && !entry.plain)) {
    toast(t('mus_lyrics_not_found'), 'info');
    return;
  }
  const targetLang = lang();
  if (entry.translations?.[targetLang]) {
    player.showTranslation = true;
    renderOverlay();
    return;
  }
  const lines = entry.synced ? parseLRC(entry.synced).map((x) => x.text) : entry.plain.split(/\r?\n/).filter(Boolean);
  if (!lines.length) return;
  toast(t('mus_translating'), 'info', 2500);
  const translated = [];
  // Traduz em blocos de 8 linhas para ser rápido e leve.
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
      btn(t('mus_karaoke'), 'mic', () => { player.karaoke = !player.karaoke; applyAudioDSP(); renderBars(); if (player.expanded) renderOverlay(); }, `${player.karaoke ? 'primary' : 'ghost'} xs`),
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

  // Destaque sincronizado estilo Spotify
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

  const viz = h('canvas', { class: 'ov-viz', width: 320, height: 56 });
  startVisualizer(viz);

  // Coluna esquerda: capa, visualizador, controles, modo Karaokê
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
        h('b', { class: 'grow' }, t('mus_karaoke_mode')),
        btn(player.karaoke ? t('mus_karaoke_on') : t('mus_karaoke_off'), 'mic', () => {
          player.karaoke = !player.karaoke;
          applyAudioDSP();
          renderBars();
          renderOverlay();
        }, `${player.karaoke ? 'primary' : 'ghost'} xs`)),
      player.karaoke ? slider({
        label: t('mus_vocal_cut'), min: 0, max: 100, value: player.karaokeStrength, reset: 100, format: (v) => `${v}%`,
        onInput: (v) => { player.karaokeStrength = v; applyAudioDSP(); },
      }) : h('small', { class: 'muted' }, t('mus_karaoke_hint'))),
    h('div', { class: 'row gap-sm wrap center' },
      btn(t('mus_fetch_cover'), 'image', () => downloadCoverOnline(tr), 'ghost xs'),
      btn(t('mus_edit_meta'), 'pen', () => openTrackMetaDialog(tr, () => { renderBars(); renderOverlay(); }), 'ghost xs')));

  // Coluna direita: Letras & Karaokê (Spotify) | Cifra & Tablatura (Cifra Club) | EQ & Fila
  let rightBody;
  if (player.tab === 'lyrics') {
    const transArr = lyr?.translations?.[lang()] || null;
    const syncedLines = lyr?.synced ? parseLRC(lyr.synced) : [];
    const plainLines = !syncedLines.length && lyr?.plain ? lyr.plain.split(/\r?\n/) : [];
    rightBody = h('div', { class: 'ov-pane' },
      h('div', { class: 'row gap-sm wrap' },
        btn(t('mus_fetch_lyrics'), 'search', () => fetchLyricsOnline(tr), 'ghost xs'),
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

    const searchQ = encodeURIComponent(`${m.artist} ${m.title} cifra`.trim());
    rightBody = h('div', { class: 'ov-pane' },
      h('div', { class: 'row gap-sm wrap' },
        btn(t('mus_search_cifra'), 'external', () => window.prisma.open(`https://www.cifraclub.com.br/?q=${searchQ}`), 'ghost xs'),
        btn(t('mus_import_cifra'), 'upload', async () => {
          const files = await window.prisma.fs.open({ title: t('mus_import_cifra'), extensions: ['txt', 'pro', 'cho', 'crd'] });
          if (!files?.[0]) return;
          const bytes = await window.prisma.fs.read(files[0]);
          db.chords[tr.path] = new TextDecoder('utf-8').decode(bytes);
          Lib.saveLib();
          renderOverlay();
        }, 'ghost xs'),
        btn(t('mus_paste_cifra'), 'pen', () => openChordEditor(tr, () => renderOverlay()), 'primary xs')),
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
        h('div', { class: 'queue-list' }, player.queue.slice(0, 40).map((qItem, qi) => {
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
      btn(t('mus_fetch_cover'), 'image', async () => { await downloadCoverOnline(item); m.close(); onSaved?.(); }, 'ghost'),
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

// ---------- Tela da Central de Músicas na Galeria ----------
let musSub = 'tracks'; // tracks | playlists
let activePl = null;

export function renderMusicLibrary(allItems, { onRefresh, onOpenOrganizer, onOpenConverter, onRemoveFromLib, onTrash }) {
  const tracks = allItems.filter((x) => isAudio(x.name));
  const pls = playlists();
  const visible = musSub === 'playlists' && activePl
    ? tracks.filter((x) => (pls.find((p) => p.id === activePl)?.paths || []).includes(x.path))
    : tracks;

  const head = h('div', { class: 'row gap wrap mus-head' },
    segmented([
      { value: 'tracks', label: `${t('media_type_audio')} (${tracks.length})`, icon: 'music' },
      { value: 'playlists', label: `${t('mus_playlists')} (${pls.length})`, icon: 'list' },
    ], musSub, (v) => { musSub = v; activePl = null; onRefresh(); }),
    h('span', { class: 'grow' }),
    tracks.length ? btn(t('mus_play_all'), 'play', () => playTrack(visible[0] || tracks[0], visible.length ? visible : tracks), 'primary sm') : null,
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

  if (musSub === 'playlists' && !activePl) {
    const grid = pls.length ? h('div', { class: 'people-grid' }, pls.map((pl) =>
      h('div', { class: 'ppl-card', onclick: () => { activePl = pl.id; onRefresh(); } },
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
        h('small', { class: 'muted ellipsis' }, [m.artist, m.album].filter(Boolean).join(' · ') || tr.name)),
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
    activePl ? btn(t('sc_nav_back'), 'chevronLeft', () => { activePl = null; onRefresh(); }, 'ghost xs') : null,
    rows);
}
