// Baixar & Separar (GCP-Fluid Mídia):
// 1) Baixar vídeos e músicas de links públicos com escolha de resolução, formato, legendas
//    (SRT / embutidas), áudio original sem recompressão e playlists inteiras. O motor vem
//    embutido no app (desktop) ou é nativo (Android): nada para instalar.
// 2) Separar voz e instrumentos: separação local de alta precisão (offline) e IA local opcional,
//    mixer ao vivo de voz × instrumental e exportação em WAV.
import { t } from './i18n.js';
import { h, iconEl, btn, toast, busy, slider, segmented } from './ui.js';
import { fmtDuration, isAudio, isVideo } from './media.js';
import { processKaraokeLocal, mixRebalanceWAV } from './vocal-engine.js';

const st = {
  tab: 'download', // download | rebalance
  status: null,
  url: '',
  inspecting: false,
  info: null,
  mode: 'video', // video | audio
  resolution: 1080,
  videoFormat: 'mp4',
  audioFormat: 'best',
  batch: null, // { index, total, ok }
  selectedSubs: [], // [{ language, automatic }]
  embedSubs: true,
  destDir: '',
  downloading: false,
  prog: null,
  history: [],
  // Rebalance Studio
  rebFile: '',
  rebName: '',
  rebResult: null, // { url, vocalsUrl, wavBytes, vocalsWavBytes, left, right, vocalsLeft, vocalsRight, sampleRate }
  rebInstVol: 100,
  rebVocVol: 0,
  rebMode: 'smart',
  rebPlaying: false,
  rebInstAudio: null,
  rebVocAudio: null,
};

let unsubProg = null;

function stopRebalanceAudio() {
  try { st.rebInstAudio?.pause(); } catch { /* segue */ }
  try { st.rebVocAudio?.pause(); } catch { /* segue */ }
  st.rebPlaying = false;
}

export function renderYTStudio(allItems, { onRefresh, onOpenMedia, onMediaAdded }) {
  const P = window.prisma;
  const hasDesktopYT = !!P?.yt?.inspect;
  const isAndroid = !!P?.android;

  if (hasDesktopYT && !st.status) {
    P.yt.status().then((s) => {
      st.status = s;
      if (!st.destDir) st.destDir = st.mode === 'audio' ? s.musicDir : s.videosDir;
      onRefresh();
    }).catch(() => {});
  }

  if (hasDesktopYT && !unsubProg && P.yt.onProgress) {
    unsubProg = P.yt.onProgress((p) => {
      st.prog = p;
      const bar = document.querySelector('#yt-prog-fill');
      const txt = document.querySelector('#yt-prog-text');
      if (bar) bar.style.width = `${Math.round((p.pct || 0) * 100)}%`;
      if (txt) {
        const pct = `${Math.round((p.pct || 0) * 100)}%`;
        txt.textContent = p.phase ? `${pct} · ${p.phase}` : [pct, p.size, p.speed, p.eta ? `ETA ${p.eta}` : ''].filter(Boolean).join(' · ');
      }
    });
  }

  const header = h('div', { class: 'row gap wrap mus-head' },
    segmented([
      { value: 'download', label: t('yt_tab_download'), icon: 'download' },
      { value: 'rebalance', label: t('yt_tab_rebalance'), icon: 'sliders' },
      ...(P?.p2p ? [{ value: 'p2p', label: t('p2p_tab'), icon: 'globe' }] : []),
    ], st.tab, (v) => { st.tab = v; stopRebalanceAudio(); onRefresh(); }),
    h('span', { class: 'grow' }),
    st.status ? h('div', { class: 'row gap-sm' },
      h('span', { class: `badge ${st.status.ytdlp ? 'ok' : ''}`, title: st.status.ytdlpVersion || '' }, st.status.ytdlp ? `${t('yt_engine_ok')}${st.status.ytdlpVersion ? ` · ${st.status.ytdlpVersion}` : ''}` : t('yt_engine_off')),
      st.status.ffmpeg ? h('span', { class: 'badge ok' }, t('yt_converter_ok')) : null,
      st.status.ytdlp && P.yt.update ? btn(t('yt_engine_update'), 'refresh', async () => {
        const b = busy(t('yt_engine_update'), '');
        try {
          const r = await P.yt.update();
          st.status = await P.yt.status();
          toast(r?.after && r.after !== r.before ? t('yt_engine_updated', r.after) : t('yt_engine_current'), 'ok');
          onRefresh();
        } finally { b.done(); }
      }, 'ghost xs') : null) : null);

  if (st.tab === 'p2p') {
    const holder = h('div', { class: 'col gap' }, header, h('p', { class: 'muted small' }, t('p2p_loading')));
    import('./p2p-ui.js').then((M) => holder.replaceChildren(header, M.renderP2P({ onRefresh, onMediaAdded, onOpenMedia })));
    return holder;
  }

  if (st.tab === 'download') {
    if (!hasDesktopYT) {
      return h('div', { class: 'col gap' }, header,
        h('div', { class: 'lib-empty' }, iconEl('download', 32), h('p', {}, t('yt_engine_off'))));
    }

    const installBanner = st.status && !st.status.ytdlp ? h('div', { class: 'sto-card row gap wrap' },
      iconEl('download', 20),
      h('div', { class: 'grow' },
        h('b', {}, t('yt_install_title')),
        h('p', { class: 'muted small' }, t('yt_install_hint'))),
      btn(t('yt_install_btn'), 'download', async () => {
        const b = busy(t('yt_installing'), '');
        try {
          const r = await P.yt.installYtDlp();
          if (r?.ok) {
            st.status = await P.yt.status();
            toast(t('yt_install_ok'), 'ok');
            onRefresh();
          } else {
            toast(r?.error || t('yt_install_fail'), 'err', 5000);
          }
        } finally { b.done(); }
      }, 'primary sm')) : null;

    const urlInp = h('input', {
      class: 'text grow',
      value: st.url,
      placeholder: t('yt_url_ph'),
      oninput: (e) => { st.url = e.target.value; },
      onkeydown: (e) => { if (e.key === 'Enter') inspectNow(); },
    });

    const inspectNow = async (overrideUrl) => {
      const target = (overrideUrl || st.url || '').trim();
      if (!target) return;
      st.url = target;
      st.inspecting = true;
      st.info = null;
      st.selectedSubs = [];
      onRefresh();
      const res = await P.yt.inspect(target);
      st.inspecting = false;
      if (!res?.ok) {
        toast(res?.error || t('yt_inspect_fail'), 'err', 5000);
        onRefresh();
        return;
      }
      st.info = res;
      if (res.resolutions?.length && !res.resolutions.includes(st.resolution)) {
        st.resolution = res.resolutions[0];
      }
      onRefresh();
    };

    const downloadAll = async () => {
      if (!st.info?.playlist?.length || st.downloading) return;
      const list = st.info.playlist;
      st.downloading = true;
      st.batch = { index: 0, total: list.length, ok: 0 };
      onRefresh();
      const dest = st.destDir || (st.mode === 'audio' ? st.status?.musicDir : st.status?.videosDir) || '';
      for (let i = 0; i < list.length && st.downloading; i++) {
        st.batch.index = i + 1;
        st.prog = { pct: 0, phase: t('yt_playlist_progress', i + 1, list.length) };
        onRefresh();
        const res = await P.yt.download({ url: list[i].url, mode: st.mode, resolution: st.resolution, videoFormat: st.videoFormat, audioFormat: st.audioFormat, subtitles: [], dest });
        if (res?.cancelled) break;
        if (res?.ok && res.file) {
          st.batch.ok++;
          st.history.unshift({ title: list[i].title, file: res.file, mode: st.mode, dir: res.dir, time: Date.now() });
          onMediaAdded?.(res.file, st.mode);
        }
      }
      toast(t('yt_playlist_done', st.batch.ok), 'ok', 5000);
      st.downloading = false;
      st.batch = null;
      onRefresh();
    };

    const startDownload = async () => {
      if (!st.info || st.downloading) return;
      st.downloading = true;
      st.prog = { pct: 0 };
      onRefresh();
      const dest = st.destDir || (st.mode === 'audio' ? st.status?.musicDir : st.status?.videosDir) || '';
      const res = await P.yt.download({
        url: st.info.url,
        mode: st.mode,
        resolution: st.resolution,
        videoFormat: st.videoFormat,
        audioFormat: st.audioFormat,
        subtitles: st.selectedSubs,
        embedSubs: st.embedSubs,
        dest,
      });
      st.downloading = false;
      if (res?.cancelled) {
        toast(t('yt_cancelled'), 'info');
      } else if (!res?.ok) {
        toast(res?.error || t('yt_download_fail'), 'err', 6000);
      } else {
        toast(t('yt_download_ok'), 'ok', 4000);
        if (res.file) {
          st.history.unshift({
            title: st.info.title,
            file: res.file,
            mode: st.mode,
            dir: res.dir,
            time: Date.now(),
          });
          onMediaAdded?.(res.file, st.mode);
        }
      }
      onRefresh();
    };

    const urlCard = h('div', { class: 'sto-card col gap-sm' },
      h('div', { class: 'row gap-sm wrap' },
        urlInp,
        btn(st.inspecting ? t('yt_inspecting') : t('yt_inspect_btn'), 'search', () => inspectNow(), `primary sm ${st.inspecting ? 'disabled' : ''}`)));

    let previewCard = null;
    if (st.info?.isPlaylist) {
      previewCard = h('div', { class: 'sto-card col gap-sm' },
        h('div', { class: 'row gap-sm wrap' },
          h('h4', { class: 'grow', style: { margin: 0 } }, `${t('yt_playlist_found')}: ${st.info.title} (${st.info.playlist.length})`),
          segmented([
            { value: 'video', label: t('yt_mode_video'), icon: 'film' },
            { value: 'audio', label: t('yt_mode_audio'), icon: 'music' },
          ], st.mode, (v) => { st.mode = v; if (st.status) st.destDir = v === 'audio' ? st.status.musicDir : st.status.videosDir; onRefresh(); }, 'sm'),
          st.downloading
            ? btn(t('cancel'), 'x', () => { st.downloading = false; P.yt.cancel(); }, 'ghost sm danger')
            : btn(t('yt_download_all'), 'download', downloadAll, 'primary sm')),
        st.downloading ? h('div', { class: 'col gap-sm' },
          h('div', { class: 'yt-prog-bar' }, h('div', { id: 'yt-prog-fill', class: 'yt-prog-fill', style: { width: `${Math.round((st.prog?.pct || 0) * 100)}%` } })),
          h('small', { id: 'yt-prog-text', class: 'mono muted' }, st.batch ? t('yt_playlist_progress', st.batch.index, st.batch.total) : '')) : null,
        h('div', { class: 'mus-list' }, st.info.playlist.map((entry, idx) =>
          h('div', { class: 'mus-row', onclick: () => inspectNow(entry.url) },
            h('span', { class: 'mono small muted' }, String(idx + 1).padStart(2, '0')),
            h('b', { class: 'grow ellipsis' }, entry.title),
            entry.duration ? h('span', { class: 'badge' }, fmtDuration(entry.duration)) : null,
            btn(t('yt_select_video'), 'chevronRight', () => inspectNow(entry.url), 'ghost xs')))));
    } else if (st.info) {
      const info = st.info;
      const resList = info.resolutions?.length ? info.resolutions : [1080, 720, 480, 360];
      const isSubOn = (s) => st.selectedSubs.some((x) => x.language === s.language && x.automatic === s.automatic);
      const toggleSub = (s) => {
        if (isSubOn(s)) st.selectedSubs = st.selectedSubs.filter((x) => !(x.language === s.language && x.automatic === s.automatic));
        else st.selectedSubs.push({ language: s.language, automatic: s.automatic });
        onRefresh();
      };

      const curDest = st.destDir || (st.mode === 'audio' ? st.status?.musicDir : st.status?.videosDir) || '';

      previewCard = h('div', { class: 'sto-card col gap' },
        h('div', { class: 'yt-preview-head' },
          info.thumbnail ? h('img', { class: 'yt-thumb', src: info.thumbnail, alt: '' }) : null,
          h('div', { class: 'col gap-sm grow' },
            h('h3', { style: { margin: 0 } }, info.title),
            h('p', { class: 'muted small', style: { margin: 0 } }, [info.uploader, info.duration ? fmtDuration(info.duration) : ''].filter(Boolean).join(' · ')),
            segmented([
              { value: 'video', label: t('yt_mode_video'), icon: 'film' },
              { value: 'audio', label: t('yt_mode_audio'), icon: 'music' },
            ], st.mode, (v) => {
              st.mode = v;
              if (st.status) st.destDir = v === 'audio' ? st.status.musicDir : st.status.videosDir;
              onRefresh();
            }, 'sm'))),
        st.mode === 'video' ? h('div', { class: 'row gap wrap' },
          h('div', { class: 'col gap-sm' },
            h('span', { class: 'small muted' }, t('yt_resolution')),
            h('div', { class: 'vid-presets' },
              h('button', { class: `chip sm ${st.resolution === 0 ? 'on' : ''}`, onclick: () => { st.resolution = 0; onRefresh(); } }, t('yt_best')),
              resList.slice(0, 6).map((r) => h('button', { class: `chip sm ${st.resolution === r ? 'on' : ''}`, onclick: () => { st.resolution = r; onRefresh(); } }, `${r}p`)))),
          h('div', { class: 'col gap-sm' },
            h('span', { class: 'small muted' }, t('yt_format')),
            h('div', { class: 'vid-presets' }, (isAndroid ? ['mp4'] : ['mp4', 'mkv', 'webm']).map((f) =>
              h('button', { class: `chip sm ${st.videoFormat === f ? 'on' : ''}`, onclick: () => { st.videoFormat = f; onRefresh(); } }, f.toUpperCase()))))) :
        h('div', { class: 'col gap-sm' },
          h('span', { class: 'small muted' }, t('yt_audio_format')),
          h('div', { class: 'vid-presets' }, (isAndroid || !st.status?.ffmpeg ? ['best'] : ['best', 'flac', 'wav', 'm4a', 'mp3', 'opus']).map((f) =>
            h('button', { class: `chip sm ${st.audioFormat === f ? 'on' : ''}`, title: f === 'best' ? t('yt_audio_best_hint') : '', onclick: () => { st.audioFormat = f; onRefresh(); } }, f === 'best' ? t('yt_audio_best') : f.toUpperCase()))),
          info.audioInfo ? h('small', { class: 'muted' }, [info.audioInfo.codec, info.audioInfo.abr ? `${info.audioInfo.abr} kbps` : '', info.audioInfo.asr ? `${(info.audioInfo.asr / 1000).toFixed(1)} kHz` : ''].filter(Boolean).join(' · ')) : null),
        info.subtitles?.length ? h('div', { class: 'col gap-sm' },
          h('div', { class: 'row gap-sm wrap' },
            h('b', { class: 'small' }, `${t('yt_subtitles')} (${st.selectedSubs.length})`),
            st.mode === 'video' ? h('label', { class: 'row gap-sm small muted', style: { cursor: 'pointer' } },
              h('input', { type: 'checkbox', checked: st.embedSubs, onchange: (e) => { st.embedSubs = e.target.checked; } }),
              t('yt_embed_subs')) : null),
          h('div', { class: 'yt-subs-grid' }, info.subtitles.slice(0, 24).map((s) =>
            h('button', {
              class: `chip sm ${isSubOn(s) ? 'on' : ''}`,
              onclick: () => toggleSub(s),
            }, `${s.language}${s.automatic ? ' (Auto)' : ''}`)))) : null,
        h('div', { class: 'row gap-sm wrap' },
          h('span', { class: 'small muted ellipsis grow' }, `${t('yt_dest_dir')}: ${curDest}`),
          btn(t('yt_change_dir'), 'folder', async () => {
            const dirs = await P.fs.open({ title: t('yt_dest_dir'), folder: true, defaultPath: curDest });
            if (dirs?.[0]) { st.destDir = dirs[0]; onRefresh(); }
          }, 'ghost xs'),
          st.downloading
            ? btn(t('cancel'), 'x', () => P.yt.cancel(), 'ghost sm danger')
            : btn(st.mode === 'audio' ? t('yt_download_audio') : t('yt_download_video'), 'download', startDownload, 'primary sm')),
        st.downloading ? h('div', { class: 'col gap-sm' },
          h('div', { class: 'yt-prog-bar' }, h('div', { id: 'yt-prog-fill', class: 'yt-prog-fill', style: { width: `${Math.round((st.prog?.pct || 0) * 100)}%` } })),
          h('small', { id: 'yt-prog-text', class: 'mono muted' }, `${Math.round((st.prog?.pct || 0) * 100)}%`)) : null);
    }

    const histCard = st.history.length ? h('div', { class: 'sto-card col gap-sm' },
      h('div', { class: 'row gap-sm' },
        h('h4', { class: 'grow' }, t('yt_recent_downloads')),
        btn(t('yt_clear_list'), 'trash', () => {
          const prev = st.history.slice();
          st.history = []; onRefresh();
          toast(t('yt_list_cleared'), 'info', 6000, [{ label: t('undo'), onClick: () => { st.history = prev; onRefresh(); } }]);
        }, 'ghost xs', t('yt_clear_list_hint'))),
      h('div', { class: 'mus-list' }, st.history.slice(0, 12).map((item) =>
        h('div', { class: 'mus-row' },
          iconEl(item.mode === 'audio' ? 'music' : 'film', 18),
          h('div', { class: 'grow ellipsis' },
            h('b', { class: 'ellipsis' }, item.title),
            h('small', { class: 'muted ellipsis' }, item.file)),
          btn(t('yt_open_media'), 'play', () => onOpenMedia?.(item.file, item.mode), 'primary xs'),
          btn(t('reveal_in_folder'), 'folder', () => P.fs.reveal?.(item.file), 'ghost xs'),
          btn('', 'x', () => {
            const prev = st.history.slice();
            st.history = st.history.filter((x) => x !== item); onRefresh();
            toast(t('yt_list_item_removed'), 'info', 5000, [{ label: t('undo'), onClick: () => { st.history = prev; onRefresh(); } }]);
          }, 'ghost xs', t('yt_remove_from_list')))))) : null;

    const androidNote = isAndroid ? h('small', { class: 'muted' }, t('yt_android_note')) : null;
    return h('div', { class: 'col gap' }, header, installBanner, urlCard, androidNote, previewCard, histCard);
  }

  // ---------- Aba 2: Estúdio Rebalance (Separação Voz/Instrumental + Mixer ao Vivo) ----------
  const mediaItems = allItems.filter((x) => isAudio(x.name) || isVideo(x.name));

  const runLocalRebalance = async () => {
    if (!st.rebFile) { toast(t('yt_pick_file_first'), 'info'); return; }
    stopRebalanceAudio();
    const b = busy(t('yt_rebalancing'), st.rebName);
    try {
      const res = await processKaraokeLocal(st.rebFile, {
        strength: 0.97,
        mode: st.rebMode,
        onProgress: (p) => b.progress(p),
      });
      st.rebResult = res;
      st.rebInstVol = 100;
      st.rebVocVol = 0;
      toast(t('yt_rebalance_ready'), 'ok');
      onRefresh();
    } catch (err) {
      toast(err?.message || t('mus_karaoke_fail'), 'err');
    } finally { b.done(); }
  };

  const runAI4Stems = async () => {
    if (!st.rebFile) { toast(t('yt_pick_file_first'), 'info'); return; }
    const destDirs = await P.fs.open({ title: t('yt_dest_dir'), folder: true, defaultPath: st.status?.musicDir });
    if (!destDirs?.[0]) return;
    const b = busy(t('mus_karaoke_ai_running'), st.rebName);
    try {
      const r = await P.audio.separateAI(st.rebFile, { mode: 'stems', dest: destDirs[0] });
      if (r?.ok) {
        toast(t('yt_stems_saved'), 'ok', 5000);
        if (r.dir) P.fs.reveal?.(r.dir);
      } else {
        toast(t('mus_karaoke_ai_fallback'), 'info', 4500);
      }
    } finally { b.done(); }
  };

  const toggleRebalancePreview = () => {
    if (!st.rebResult) return;
    if (st.rebPlaying) {
      stopRebalanceAudio();
      onRefresh();
      return;
    }
    if (!st.rebInstAudio || st.rebInstAudio.src !== st.rebResult.url) {
      st.rebInstAudio = new Audio(st.rebResult.url);
      st.rebVocAudio = new Audio(st.rebResult.vocalsUrl);
      st.rebInstAudio.onended = () => { stopRebalanceAudio(); onRefresh(); };
    }
    st.rebInstAudio.currentTime = 0;
    st.rebVocAudio.currentTime = 0;
    st.rebInstAudio.volume = Math.min(1, st.rebInstVol / 100);
    st.rebVocAudio.volume = Math.min(1, st.rebVocVol / 100);
    st.rebInstAudio.play().catch(() => {});
    st.rebVocAudio.play().catch(() => {});
    st.rebPlaying = true;
    onRefresh();
  };

  const saveRebalanceMix = async (kind = 'mix') => {
    if (!st.rebResult) return;
    const stem = (st.rebName || 'audio').replace(/\.[^.]+$/, '');
    const suffix = kind === 'inst' ? 'instrumental' : kind === 'voc' ? 'voz' : 'rebalance';
    const dest = await P.fs.save({
      title: t('save'),
      defaultPath: st.rebFile.replace(/[^/\\]+$/, `${stem}-${suffix}.wav`),
      filters: [{ name: 'WAV', extensions: ['wav'] }],
    });
    if (!dest) return;
    let bytes;
    if (kind === 'inst') bytes = st.rebResult.wavBytes;
    else if (kind === 'voc') bytes = st.rebResult.vocalsWavBytes;
    else bytes = mixRebalanceWAV(
      st.rebResult.left, st.rebResult.right,
      st.rebResult.vocalsLeft, st.rebResult.vocalsRight,
      st.rebResult.sampleRate,
      st.rebInstVol / 100, st.rebVocVol / 100,
    );
    await P.fs.write(dest, bytes);
    toast(t('saved'), 'ok');
    onMediaAdded?.(dest, 'audio');
  };

  const pickCard = h('div', { class: 'sto-card col gap-sm' },
    h('h4', {}, t('yt_rebalance_title')),
    h('p', { class: 'muted small' }, t('yt_rebalance_desc')),
    h('div', { class: 'row gap-sm wrap' },
      mediaItems.length ? h('select', {
        class: 'select grow',
        onchange: (e) => {
          const it = mediaItems.find((x) => x.path === e.target.value);
          if (it) { st.rebFile = it.path; st.rebName = it.name; st.rebResult = null; stopRebalanceAudio(); onRefresh(); }
        },
      },
        h('option', { value: '' }, t('yt_choose_from_lib')),
        mediaItems.slice(0, 120).map((it) => h('option', { value: it.path, selected: it.path === st.rebFile }, it.name))) : null,
      btn(t('conv_pick_files'), 'folder', async () => {
        const files = await P.fs.open({ title: t('yt_rebalance_title'), extensions: ['mp3', 'wav', 'flac', 'm4a', 'ogg', 'opus', 'mp4', 'webm', 'mkv', 'mov'] });
        if (files?.[0]) {
          st.rebFile = files[0];
          st.rebName = files[0].split(/[/\\]/).pop();
          st.rebResult = null;
          stopRebalanceAudio();
          onRefresh();
        }
      }, 'ghost sm')),
    st.rebFile ? h('div', { class: 'row gap-sm wrap' },
      h('span', { class: 'small muted' }, t('mus_karaoke_method')),
      segmented([{ value: 'smart', label: t('mus_karaoke_smart'), title: t('mus_karaoke_smart_hint') }, { value: 'max', label: t('mus_karaoke_max'), title: t('mus_karaoke_max_hint') }], st.rebMode, (v) => { st.rebMode = v; }, 'xs'),
      btn(t('yt_run_rebalance_local'), 'sparkles', runLocalRebalance, 'primary sm'),
      st.status?.demucs ? btn(t('yt_run_4stems_ai'), 'zap', runAI4Stems, 'ghost sm') : null) : null);

  const mixerCard = st.rebResult ? h('div', { class: 'sto-card col gap' },
    h('div', { class: 'row gap-sm wrap' },
      h('h4', { class: 'grow', style: { margin: 0 } }, `${t('yt_mixer_title')} · ${st.rebName}`),
      btn(st.rebPlaying ? t('pause') : t('yt_preview_mix'), st.rebPlaying ? 'pause' : 'play', toggleRebalancePreview, 'primary sm')),
    h('div', { class: 'vid-presets' },
      h('button', { class: 'chip sm', onclick: () => { st.rebInstVol = 100; st.rebVocVol = 0; if (st.rebInstAudio) st.rebInstAudio.volume = 1; if (st.rebVocAudio) st.rebVocAudio.volume = 0; onRefresh(); } }, t('yt_preset_karaoke')),
      h('button', { class: 'chip sm', onclick: () => { st.rebInstVol = 0; st.rebVocVol = 100; if (st.rebInstAudio) st.rebInstAudio.volume = 0; if (st.rebVocAudio) st.rebVocAudio.volume = 1; onRefresh(); } }, t('yt_preset_acapella')),
      h('button', { class: 'chip sm', onclick: () => { st.rebInstVol = 75; st.rebVocVol = 130; if (st.rebInstAudio) st.rebInstAudio.volume = 0.75; if (st.rebVocAudio) st.rebVocAudio.volume = 1; onRefresh(); } }, t('yt_preset_vocal_boost')),
      h('button', { class: 'chip sm', onclick: () => { st.rebInstVol = 100; st.rebVocVol = 100; if (st.rebInstAudio) st.rebInstAudio.volume = 1; if (st.rebVocAudio) st.rebVocAudio.volume = 1; onRefresh(); } }, t('yt_preset_original'))),
    slider({
      label: t('yt_vol_inst'), min: 0, max: 150, value: st.rebInstVol, reset: 100, format: (v) => `${v}%`,
      onInput: (v) => { st.rebInstVol = v; if (st.rebInstAudio) st.rebInstAudio.volume = Math.min(1, v / 100); },
    }),
    slider({
      label: t('yt_vol_voc'), min: 0, max: 150, value: st.rebVocVol, reset: 0, format: (v) => `${v}%`,
      onInput: (v) => { st.rebVocVol = v; if (st.rebVocAudio) st.rebVocAudio.volume = Math.min(1, v / 100); },
    }),
    h('div', { class: 'row gap-sm wrap' },
      btn(t('yt_save_mix'), 'download', () => saveRebalanceMix('mix'), 'primary sm'),
      btn(t('yt_save_inst'), 'music', () => saveRebalanceMix('inst'), 'ghost sm'),
      btn(t('yt_save_voc'), 'mic', () => saveRebalanceMix('voc'), 'ghost sm'))) : null;

  return h('div', { class: 'col gap' }, header, pickCard, mixerCard);
}
