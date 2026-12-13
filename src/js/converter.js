// Conversor de arquivos de mídia (Imagens, Áudios e Vídeos) e Organizador de Pastas
// por Artista/Álbum ou Ano/Mês. 100% local, sem alterar os arquivos originais.
import { isAudio, isVideo } from './media.js';
import { readAudioMeta } from './audio-meta.js';
import { decodeBytes } from './doc.js';
import { encode } from './export.js';
import { t, tn } from './i18n.js';
import { h, iconEl, btn, modal, select, field, toast, busy, fmtBytes, segmented } from './ui.js';

// Codificador WAV PCM 16-bit puro (para converter qualquer áudio ou extrair áudio de vídeo).
export function encodeWavPCM16(audioBuffer) {
  const numCh = Math.min(2, audioBuffer.numberOfChannels || 1);
  const sampleRate = audioBuffer.sampleRate || 44100;
  const len = audioBuffer.length;
  const dataBytes = len * numCh * 2;
  const buf = new ArrayBuffer(44 + dataBytes);
  const v = new DataView(buf);
  const str = (off, s) => { for (let i = 0; i < s.length; i++) v.setUint8(off + i, s.charCodeAt(i)); };
  str(0, 'RIFF'); v.setUint32(4, 36 + dataBytes, true); str(8, 'WAVE');
  str(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, numCh, true);
  v.setUint32(24, sampleRate, true); v.setUint32(28, sampleRate * numCh * 2, true);
  v.setUint16(32, numCh * 2, true); v.setUint16(34, 16, true);
  str(36, 'data'); v.setUint32(40, dataBytes, true);
  const channels = Array.from({ length: numCh }, (_, c) => audioBuffer.getChannelData(c));
  let off = 44;
  for (let i = 0; i < len; i++) {
    for (let c = 0; c < numCh; c++) {
      const s = Math.max(-1, Math.min(1, channels[c][i]));
      v.setInt16(off, s < 0 ? s * 0x8000 : s * 0x7fff, true);
      off += 2;
    }
  }
  return new Uint8Array(buf);
}

async function convertAudioFile(item, format) {
  const P = window.prisma;
  const bytes = await P.fs.read(item.path);
  const ctx = new (window.AudioContext || window.webkitAudioContext)();
  try {
    const ab = await ctx.decodeAudioData(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
    if (format === 'wav') return encodeWavPCM16(ab);
    // WebM/Opus ou OGG via MediaRecorder + MediaStreamDestination
    const mime = format === 'ogg' && MediaRecorder.isTypeSupported('audio/ogg;codecs=opus')
      ? 'audio/ogg;codecs=opus' : 'audio/webm;codecs=opus';
    const dest = ctx.createMediaStreamDestination();
    const src = ctx.createBufferSource();
    src.buffer = ab;
    src.connect(dest);
    const chunks = [];
    const rec = new MediaRecorder(dest.stream, { mimeType: mime, audioBitsPerSecond: 192000 });
    rec.ondataavailable = (e) => { if (e.data?.size) chunks.push(e.data); };
    const done = new Promise((res) => { rec.onstop = res; });
    rec.start(200);
    src.start(0);
    await new Promise((res) => { src.onended = res; });
    if (rec.state !== 'inactive') rec.stop();
    await done;
    return new Uint8Array(await new Blob(chunks, { type: mime }).arrayBuffer());
  } finally {
    ctx.close().catch(() => {});
  }
}

// Abre a janela do Conversor de Mídia (Imagens, Áudios e Extração de Áudio de Vídeos).
export function openConverterDialog(items = []) {
  const P = window.prisma;
  let list = [...items];
  const st = { imgFmt: 'webp', imgQuality: 90, audFmt: 'wav' };
  const body = h('div', { class: 'col gap' });

  const render = () => {
    const imgs = list.filter((x) => !isAudio(x.name) && !isVideo(x.name));
    const auds = list.filter((x) => isAudio(x.name) || isVideo(x.name));
    body.replaceChildren(
      h('div', { class: 'row gap wrap' },
        h('span', { class: 'grow muted small' }, list.length ? tn('n_images', list.length) : t('conv_empty')),
        btn(t('conv_pick_files'), 'open', async () => {
          const picked = await P.fs.open({ title: t('conv_pick_files') });
          if (!picked?.length) return;
          for (const p of picked) {
            if (!list.some((x) => x.path === p)) {
              const s = await P.fs.stat(p).catch(() => ({ size: 0, mtime: Date.now() }));
              list.push({ path: p, name: p.split(/[/\\]/).pop(), size: s.size, mtime: s.mtime });
            }
          }
          render();
        }, 'ghost sm')),
      imgs.length ? h('div', { class: 'sto-card' },
        h('h4', {}, `${t('media_type_photo')} (${imgs.length})`),
        field(t('format'), select([
          { value: 'webp', label: 'WebP (leve e moderno)' },
          { value: 'jpg', label: 'JPEG (.jpg)' },
          { value: 'png', label: 'PNG (sem perda)' },
          { value: 'bmp', label: 'BMP' },
          { value: 'gif', label: 'GIF' },
        ], st.imgFmt, (v) => { st.imgFmt = v; })),
        btn(t('conv_run_images', imgs.length, st.imgFmt.toUpperCase()), 'zap', async () => {
          const b = busy(t('conv_converting'), '', { cancelable: true });
          let ok = 0;
          try {
            for (let i = 0; i < imgs.length; i++) {
              if (b.cancelled?.()) break;
              const it = imgs[i];
              b.progress?.(i / imgs.length, it.name);
              const bytes = await P.fs.read(it.path);
              const canvas = await decodeBytes(bytes, it.name);
              const out = await encode(canvas, st.imgFmt, { quality: st.imgQuality / 100 });
              const outPath = it.path.replace(/\.[^.]+$/, `-conv.${st.imgFmt}`);
              await P.fs.write(outPath, out);
              ok++;
            }
            toast(t('conv_done', ok), 'ok', 5000);
          } catch (err) { toast(`${t('save_failed')}: ${err?.message || err}`, 'error', 6000); }
          finally { b.done(); }
        }, 'primary sm')) : null,
      auds.length ? h('div', { class: 'sto-card' },
        h('h4', {}, `${t('media_type_audio')} / ${t('media_type_video')} (${auds.length})`),
        field(t('format'), select([
          { value: 'wav', label: 'WAV PCM 16-bit (sem perda)' },
          { value: 'webm', label: 'WebM / Opus (compacto)' },
          { value: 'ogg', label: 'OGG / Opus' },
        ], st.audFmt, (v) => { st.audFmt = v; })),
        btn(t('conv_run_audio', auds.length, st.audFmt.toUpperCase()), 'zap', async () => {
          const b = busy(t('conv_converting'), '', { cancelable: true });
          let ok = 0;
          try {
            for (let i = 0; i < auds.length; i++) {
              if (b.cancelled?.()) break;
              const it = auds[i];
              b.progress?.(i / auds.length, it.name);
              const out = await convertAudioFile(it, st.audFmt);
              const outPath = it.path.replace(/\.[^.]+$/, `-conv.${st.audFmt}`);
              await P.fs.write(outPath, out);
              ok++;
            }
            toast(t('conv_done', ok), 'ok', 5000);
          } catch (err) { toast(`${t('save_failed')}: ${err?.message || err}`, 'error', 6000); }
          finally { b.done(); }
        }, 'primary sm')) : null);
  };
  render();
  modal({ title: t('conv_title'), kicker: 'GCP-Fluid Mídia', body });
}

// ---------- Organizador de Pastas (por Artista/Álbum ou Ano/Mês) ----------
const safeSeg = (s) => String(s || '').replace(/[<>:"/\\|?*\0]/g, '_').replace(/\s+/g, ' ').trim().slice(0, 60) || 'Outros';

export function buildOrganizePlan(items, baseDir, pattern = 'artist_album', metaLookup = {}) {
  const sep = baseDir.includes('\\') ? '\\' : '/';
  const root = baseDir.replace(/[/\\]+$/, '');
  return items.map((it) => {
    let sub = [];
    if (pattern === 'artist_album') {
      const m = metaLookup[it.path] || {};
      sub = [safeSeg(m.artist || 'Artista Desconhecido'), safeSeg(m.album || 'Sem Álbum')];
    } else if (pattern === 'year_month') {
      const d = new Date(it.mtime || 0);
      sub = [String(d.getFullYear()), String(d.getMonth() + 1).padStart(2, '0')];
    } else {
      sub = [isAudio(it.name) ? 'Musicas' : isVideo(it.name) ? 'Videos' : 'Fotos'];
    }
    return { from: it.path, to: [root, ...sub, it.name].join(sep), name: it.name, folder: sub.join('/') };
  });
}

export function openFolderOrganizer(items, { onDone } = {}) {
  const P = window.prisma;
  if (!P.fs.move || !P.fs.copy) { toast(t('org_desktop_only'), 'info'); return; }
  const st = { pattern: 'artist_album', action: 'copy', targetDir: '', plan: [] };
  const body = h('div', { class: 'col gap' });

  const rebuild = async () => {
    if (!st.targetDir) { st.plan = []; render(); return; }
    const lookup = {};
    if (st.pattern === 'artist_album') {
      for (const it of items.slice(0, 200)) {
        if (!isAudio(it.name)) continue;
        try {
          const head = P.fs.readHead ? await P.fs.readHead(it.path, 65536) : await P.fs.read(it.path);
          lookup[it.path] = readAudioMeta(head, it.name);
        } catch { lookup[it.path] = readAudioMeta(null, it.name); }
      }
    }
    st.plan = buildOrganizePlan(items, st.targetDir, st.pattern, lookup);
    render();
  };

  const render = () => {
    body.replaceChildren(
      h('p', { class: 'muted small' }, t('org_hint', items.length)),
      field(t('org_pattern'), segmented([
        { value: 'artist_album', label: t('org_pat_artist') },
        { value: 'year_month', label: t('org_pat_date') },
        { value: 'type', label: t('org_pat_type') },
      ], st.pattern, (v) => { st.pattern = v; rebuild(); }, 'sm')),
      field(t('org_mode'), segmented([
        { value: 'copy', label: t('org_copy') },
        { value: 'move', label: t('org_move') },
      ], st.action, (v) => { st.action = v; render(); }, 'sm')),
      h('div', { class: 'row gap-sm' },
        btn(st.targetDir ? st.targetDir : t('org_pick_dest'), 'folder', async () => {
          const dirs = await P.fs.open({ title: t('org_pick_dest'), folder: true });
          if (dirs?.[0]) { st.targetDir = dirs[0]; await rebuild(); }
        }, 'ghost sm grow')),
      st.plan.length ? h('div', { class: 'org-preview' },
        st.plan.slice(0, 12).map((p) => h('div', { class: 'org-row mono small' }, h('span', { class: 'ellipsis' }, p.name), iconEl('arrowRight', 12), h('b', { class: 'ellipsis' }, p.folder))),
        st.plan.length > 12 ? h('small', { class: 'muted' }, `+ ${st.plan.length - 12}…`) : null) : null,
      st.plan.length ? btn(t('org_apply', st.plan.length), 'check', async () => {
        const b = busy(t('org_running'), '', { cancelable: true });
        let ok = 0;
        try {
          for (let i = 0; i < st.plan.length; i++) {
            if (b.cancelled?.()) break;
            const p = st.plan[i];
            if (p.from === p.to) continue;
            b.progress?.(i / st.plan.length, p.name);
            if (st.action === 'move') await P.fs.move(p.from, p.to);
            else await P.fs.copy(p.from, p.to);
            ok++;
          }
          toast(t('org_done', ok), 'ok', 5000);
          m.close();
          onDone?.();
        } catch (err) { toast(`${t('save_failed')}: ${err?.message || err}`, 'error', 6000); }
        finally { b.done(); }
      }, 'primary') : null);
  };
  const m = modal({ title: t('org_title'), kicker: 'GCP-Fluid Mídia', body });
  render();
}
