// Legendas e faixas de áudio dos vídeos:
// - legendas ao lado do arquivo (.srt/.vtt/.ass), embutidas no vídeo ou carregadas à mão;
// - busca na maior base de legendas (pelo hash do arquivo, para achar a versão exata, ou pelo nome);
// - escolha do áudio (dublado ou original) quando o vídeo tem mais de uma faixa.
import { t, lang } from './i18n.js';
import { h, iconEl, btn, modal, toast, contextMenu, field } from './ui.js';

const P = () => window.prisma;
export const hasVideoTools = () => !!P()?.video?.streams;

export function srtToVtt(text) {
  const body = String(text || '').replace(/^\uFEFF/, '').replace(/\r/g, '')
    .replace(/^\d+\s*\n(?=\d\d:\d\d)/gm, '')
    .replace(/(\d\d:\d\d:\d\d),(\d{3})/g, '$1.$2')
    .replace(/(\d\d:\d\d),(\d{3})/g, '$1.$2')
    .replace(/\{\\[^}]*\}/g, '');
  return body.trimStart().startsWith('WEBVTT') ? body : `WEBVTT\n\n${body.trim()}\n`;
}

const LANG_LABEL = { pt: 'Português', 'pt-BR': 'Português (BR)', 'pt-br': 'Português (BR)', 'pt-pt': 'Português (PT)', en: 'English', es: 'Español', fr: 'Français', it: 'Italiano', de: 'Deutsch', ja: '日本語', ko: '한국어', zh: '中文', ru: 'Русский' };
export const langLabel = (l) => LANG_LABEL[l] || (l ? l.toUpperCase() : t('vsub_lang_unknown'));

// Nome do arquivo → busca limpa (título, ano, temporada/episódio).
export function parseVideoName(name) {
  const stem = String(name || '').replace(/\.[^.]+$/, '');
  const se = /\bS(\d{1,2})[ ._-]?E(\d{1,3})\b/i.exec(stem) || /\b(\d{1,2})x(\d{2})\b/.exec(stem);
  const year = /\b(19[3-9]\d|20[0-4]\d)\b/.exec(stem)?.[1] || '';
  let title = stem.replace(/[._]+/g, ' ');
  const cut = title.search(/\b(S\d{1,2}[ ._-]?E\d{1,3}|\d{1,2}x\d{2}|19[3-9]\d|20[0-4]\d|2160p|1080p|720p|480p|4k|uhd|web[- ]?dl|webrip|bluray|brrip|hdrip|dvdrip|x26[45]|h ?26[45]|hevc|dual|dublado|legendado|nacional)\b/i);
  if (cut > 0) title = title.slice(0, cut);
  title = title.replace(/[[(].*?[\])]/g, '').replace(/\s{2,}/g, ' ').trim();
  return { title, year, season: se ? +se[1] : 0, episode: se ? +se[2] : 0 };
}

// Prefere o idioma do app (pt → pt-BR primeiro).
const preferredLangs = () => {
  const l = lang();
  return l === 'pt' ? ['pt-br', 'pt-pt', 'en'] : l === 'es' ? ['es', 'en', 'pt-br'] : ['en', 'pt-br', 'es'];
};

/**
 * Liga legendas e áudios a um <video>. Devolve botões para a barra do player.
 * opts.getPath() = caminho do vídeo original; opts.onSourceChange(url) troca a fonte mantendo o tempo.
 */
export function attachVideoExtras(video, item, { onSourceChange } = {}) {
  const S = { siblings: [], embedded: [], audio: [], audioN: 0, active: null, offset: 0, trackEl: null, blobUrl: '' };
  const ccBtn = btn(t('vsub_btn'), 'message', (e) => openSubMenu(e), 'ghost sm vid-cc');
  const audBtn = btn(t('vaud_btn'), 'headphones', (e) => openAudioMenu(e), 'ghost sm vid-aud');
  audBtn.hidden = true;
  ccBtn.hidden = !P()?.subs; // Android: sem acesso às pastas e ao motor de mídia

  const clearTrack = () => {
    if (S.trackEl) { S.trackEl.remove(); S.trackEl = null; }
    if (S.blobUrl) { URL.revokeObjectURL(S.blobUrl); S.blobUrl = ''; }
    for (const tt of video.textTracks || []) tt.mode = 'disabled';
  };
  const setVtt = (vtt, id, label, langCode) => {
    clearTrack();
    if (!vtt) return false;
    S.blobUrl = URL.createObjectURL(new Blob([vtt], { type: 'text/vtt' }));
    S.trackEl = h('track', { kind: 'subtitles', src: S.blobUrl, srclang: langCode || 'und', label: label || 'Legenda', default: true });
    video.append(S.trackEl);
    S.trackEl.addEventListener('load', () => { const tt = S.trackEl?.track; if (tt) { tt.mode = 'showing'; if (S.offset) shiftCues(S.offset); } });
    if (S.trackEl.track) S.trackEl.track.mode = 'showing';
    S.active = id;
    ccBtn.classList.add('on');
    return true;
  };
  const shiftCues = (delta) => {
    const tt = S.trackEl?.track;
    if (!tt?.cues) return;
    for (const c of tt.cues) { c.startTime = Math.max(0, c.startTime + delta); c.endTime = Math.max(0, c.endTime + delta); }
  };
  const useFile = async (sub) => {
    const isText = /\.(srt|vtt)$/i.test(sub.path);
    let vtt = null;
    if (isText) { const txt = await P().subs.read(sub.path); vtt = txt ? srtToVtt(txt) : null; }
    else vtt = await P().video?.extractSub?.(sub.path, 0); // .ass/.ssa convertidas pelo motor de mídia
    if (!setVtt(vtt, sub.path, `${langLabel(sub.lang)} · ${sub.name}`, sub.lang)) toast(t('vsub_fail'), 'warn');
  };
  const useEmbedded = async (s) => {
    toast(t('vsub_loading'), 'info', 2500);
    const vtt = await P().video.extractSub(item.path, s.index);
    if (!setVtt(vtt, `emb:${s.index}`, `${langLabel(s.lang)}${s.title ? ` · ${s.title}` : ''}`, s.lang)) toast(t('vsub_fail'), 'warn');
  };
  const off = () => { clearTrack(); S.active = null; ccBtn.classList.remove('on'); };

  async function load(autoPick = true) {
    if (!item?.path || !P()?.subs) return;
    const [sib, streams] = await Promise.all([P().subs.siblings(item.path).catch(() => []), P().video?.streams?.(item.path).catch(() => null)]);
    S.siblings = sib || [];
    S.embedded = (streams?.subs || []).filter((x) => x.text);
    S.audio = streams?.audio || [];
    audBtn.hidden = S.audio.length < 2;
    ccBtn.lastElementChild.textContent = S.siblings.length + S.embedded.length ? `${t('vsub_btn')} (${S.siblings.length + S.embedded.length})` : t('vsub_btn');
    if (!autoPick || S.active) return;
    // Liga sozinha a legenda no idioma do app, se houver ao lado do vídeo.
    const pref = preferredLangs();
    const pick = pref.map((l) => S.siblings.find((s) => (s.lang || '').toLowerCase() === l || (s.lang || '').toLowerCase().startsWith(l.slice(0, 2)) && !s.loose)).find(Boolean);
    if (pick) useFile(pick);
  }

  function openSubMenu(e) {
    const r = e.currentTarget.getBoundingClientRect();
    const items = [
      { label: t('vsub_off'), icon: 'x', checked: !S.active, action: off },
      ...(S.siblings.length ? ['-', ...S.siblings.map((s) => ({ label: `${langLabel(s.lang)} · ${s.name}`, icon: 'file', checked: S.active === s.path, action: () => useFile(s) }))] : []),
      ...(S.embedded.length ? ['-', ...S.embedded.map((s) => ({ label: `${t('vsub_embedded')}: ${langLabel(s.lang)}${s.title ? ` · ${s.title}` : ''}${s.forced ? ` (${t('vsub_forced')})` : ''}`, icon: 'film', checked: S.active === `emb:${s.index}`, action: () => useEmbedded(s) }))] : []),
      '-',
      { label: t('vsub_load_file'), icon: 'upload', action: async () => {
        const f = (await P().fs.open({ title: t('vsub_load_file'), extensions: ['srt', 'vtt', 'ass', 'ssa'], filterName: t('vsub_btn'), defaultPath: item.path.replace(/[\\/][^\\/]*$/, '') }))?.[0];
        if (f) useFile({ path: f, name: f.split(/[\\/]/).pop(), lang: '' });
      } },
      { label: t('vsub_search'), icon: 'search', action: () => openSubtitleSearch(item, { onSaved: async (p) => { await load(false); const s = S.siblings.find((x) => x.path === p) || { path: p, name: p.split(/[\\/]/).pop(), lang: '' }; useFile(s); } }) },
      ...(S.active ? ['-',
        { label: t('vsub_delay_minus'), icon: 'chevronLeft', action: () => { S.offset -= 0.5; shiftCues(-0.5); toast(t('vsub_delay_now', S.offset.toFixed(1)), 'info', 1500); } },
        { label: t('vsub_delay_plus'), icon: 'chevronRight', action: () => { S.offset += 0.5; shiftCues(0.5); toast(t('vsub_delay_now', S.offset.toFixed(1)), 'info', 1500); } }] : []),
    ];
    contextMenu(r.left, r.top - 8, items);
  }

  function openAudioMenu(e) {
    const r = e.currentTarget.getBoundingClientRect();
    contextMenu(r.left, r.top - 8, S.audio.map((a) => ({
      label: `${langLabel(a.lang)}${a.title ? ` · ${a.title}` : ''}${a.channels ? ` · ${a.channels}` : ''}${a.isDefault ? ` (${t('vaud_default')})` : ''}`,
      icon: 'headphones', checked: S.audioN === a.n,
      action: () => chooseAudio(a.n),
    })));
  }
  async function chooseAudio(n) {
    if (n === S.audioN) return;
    // 1) o próprio Chromium troca a faixa quando consegue
    const at = video.audioTracks;
    if (at && at.length > n) { for (let i = 0; i < at.length; i++) at[i].enabled = i === n; S.audioN = n; toast(t('vaud_switched'), 'ok', 1500); return; }
    // 2) senão, prepara uma cópia só com o áudio escolhido (sem recomprimir o vídeo)
    toast(t('vaud_preparing'), 'info', 8000);
    const res = n === 0 && S.audio[0]?.isDefault !== false ? { ok: true, path: item.path } : await P().video.audioVariant(item.path, n);
    if (!res?.ok) { toast(t('vaud_fail'), 'error'); return; }
    S.audioN = n;
    onSourceChange?.(P().mediaURL(res.path));
    toast(t('vaud_switched'), 'ok', 1500);
  }

  if (hasVideoTools()) load(true);
  return { ccBtn, audBtn, reload: () => load(false), dispose: clearTrack };
}

// ---------- Busca de legendas ----------
export async function openSubtitleSearch(item, { onSaved } = {}) {
  const info = parseVideoName(item.name);
  const qInp = h('input', { class: 'text grow', value: [info.title, info.year].filter(Boolean).join(' ') });
  const seInp = h('input', { class: 'text sm', style: { width: '90px', minWidth: '0', flex: 'none' }, placeholder: 'S01E02', value: info.season ? `S${String(info.season).padStart(2, '0')}E${String(info.episode).padStart(2, '0')}` : '' });
  const langs = new Set(preferredLangs().slice(0, 2));
  const LANGS = [['pt-br', 'Português (BR)'], ['pt-pt', 'Português (PT)'], ['en', 'English'], ['es', 'Español'], ['fr', 'Français'], ['it', 'Italiano'], ['de', 'Deutsch']];
  const chips = h('div', { class: 'row gap-xs wrap' }, LANGS.map(([v, l]) => {
    const c = h('button', { type: 'button', class: `chip sm ${langs.has(v) ? 'on' : ''}`, onclick: () => { if (langs.has(v)) langs.delete(v); else langs.add(v); c.classList.toggle('on'); } }, l);
    return c;
  }));
  const results = h('div', { class: 'sub-results' });
  const keyBox = h('div', { class: 'col gap-sm sub-key', hidden: true });
  const run = async () => {
    results.replaceChildren(h('div', { class: 'usb-empty' }, iconEl('loader', 20), h('p', { class: 'muted' }, t('vsub_searching'))));
    const se = /S(\d+)E(\d+)/i.exec(seInp.value || '');
    const r = await P().subs.search({ videoPath: item.path, query: qInp.value.trim(), langs: [...langs].join(','), season: se ? +se[1] : undefined, episode: se ? +se[2] : undefined });
    if (!r?.ok) {
      if (r?.error === 'no-key' || r?.error === 'bad-key') { showKey(r.error === 'bad-key'); results.replaceChildren(); return; }
      results.replaceChildren(h('p', { class: 'muted' }, t('vsub_search_fail', r?.error || '')));
      return;
    }
    const items = r.items.sort((a, b) => (b.exact - a.exact) || (b.downloads - a.downloads));
    if (!items.length) { results.replaceChildren(h('div', { class: 'usb-empty' }, iconEl('search', 20), h('p', { class: 'muted' }, t('vsub_none')))); return; }
    results.replaceChildren(...items.slice(0, 60).map((x) => h('div', { class: `sub-row ${x.exact ? 'exact' : ''}` },
      h('span', { class: 'q-badge' }, (x.lang || '?').toUpperCase()),
      h('div', { class: 'col grow', style: { minWidth: '0' } },
        h('b', { class: 'ellipsis', title: x.release || x.name }, x.release || x.name),
        h('small', { class: 'muted' }, [x.title, x.year, x.season ? `S${String(x.season).padStart(2, '0')}E${String(x.episode).padStart(2, '0')}` : '', t('vsub_downloads_n', x.downloads), x.fps ? `${x.fps} fps` : ''].filter(Boolean).join(' · '))),
      x.exact ? h('span', { class: 'badge ok', title: t('vsub_exact_hint') }, t('vsub_exact')) : null,
      x.hearing ? h('span', { class: 'badge', title: t('vsub_hi') }, 'CC') : null,
      x.machine ? h('span', { class: 'badge warn', title: t('vsub_machine') }, 'MT') : null,
      btn(t('vsub_use'), 'download', async (e) => {
        const b = e.currentTarget; b.disabled = true;
        const d = await P().subs.download({ id: x.id, videoPath: item.path, lang: x.lang });
        b.disabled = false;
        if (!d?.ok) { toast(t('vsub_dl_fail', d?.error || ''), 'error', 6000); return; }
        toast(t('vsub_saved'), 'ok');
        md.close();
        onSaved?.(d.path);
      }, 'primary sm'))));
  };
  function showKey(bad) {
    const inp = h('input', { class: 'text grow', placeholder: t('vsub_key_ph'), type: 'password', autocomplete: 'off' });
    keyBox.hidden = false;
    keyBox.replaceChildren(
      h('div', { class: 'callout' }, iconEl('key', 15), h('span', {}, bad ? t('vsub_key_bad') : t('vsub_key_need'))),
      h('ol', { class: 'small muted sub-steps' }, h('li', {}, t('vsub_key_s1'), ' ', h('a', { href: 'https://www.opensubtitles.com/consumers', target: '_blank', rel: 'noopener' }, 'opensubtitles.com/consumers')), h('li', {}, t('vsub_key_s2')), h('li', {}, t('vsub_key_s3'))),
      h('div', { class: 'row gap-sm' }, inp, btn(t('save'), 'check', async () => { if (!inp.value.trim()) return; await P().keys.set('opensubtitles', inp.value.trim()); keyBox.hidden = true; run(); }, 'primary sm')));
  }
  const md = modal({
    title: t('vsub_search_title'),
    kicker: item.name,
    wide: true,
    cls: 'sub-modal',
    body: h('div', { class: 'col gap' },
      h('div', { class: 'row gap-sm wrap' }, field(t('vsub_query'), qInp), field(t('vsub_episode'), seInp)),
      field(t('vsub_langs'), chips),
      h('div', { class: 'row gap-sm' }, btn(t('vsub_search_btn'), 'search', run, 'primary'), h('small', { class: 'muted grow' }, t('vsub_exact_hint'))),
      keyBox,
      results),
  });
  qInp.addEventListener('keydown', (e) => { if (e.key === 'Enter') run(); });
  run();
  return md;
}
