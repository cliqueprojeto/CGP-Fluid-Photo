// Rede P2P de músicas: busca entre usuários, filtros de qualidade e downloads com progresso.
import { t } from './i18n.js';
import { h, btn, iconBtn, iconEl, toast, segmented, select, fmtBytes } from './ui.js';

const st = {
  status: null,
  query: '',
  token: 0,
  results: [],
  fmt: 'all',      // all | lossless | mp3
  freeOnly: false,
  sort: 'quality', // quality | speed | size | name
  transfers: new Map(),
  busyLogin: false,
  showAccount: false,
  sub: null,
};
const LOSSLESS = new Set(['flac', 'wav', 'aiff', 'aif', 'alac', 'ape', 'wv', 'dsf', 'dff']);
const base = (f) => String(f).split(/[\\/]/).pop();
const folderOf = (f) => String(f).split(/[\\/]/).slice(-2, -1)[0] || '';
const fmtDur = (s) => (s ? `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}` : '');
const qualityLabel = (r) => {
  const e = r.ext.toUpperCase();
  if (LOSSLESS.has(r.ext)) return `${e}${r.bitDepth ? ` ${r.bitDepth}` : ''}${r.sampleRate ? `/${Math.round(r.sampleRate / 100) / 10}` : ''}`;
  return `${e}${r.bitrate ? ` ${r.bitrate}${r.vbr ? ' VBR' : ''}` : ''}`;
};
const qualityScore = (r) => (LOSSLESS.has(r.ext) ? 2000 + (r.bitDepth || 16) * 10 + (r.sampleRate || 44100) / 1000 : r.bitrate || 128);

let unsub = null;
let rerender = null;
let timer = 0;
const soon = () => { clearTimeout(timer); timer = setTimeout(() => rerender?.(), 250); };

function ensureEvents(P) {
  if (unsub || !P.p2p?.onEvent) return;
  unsub = P.p2p.onEvent(({ type, data }) => {
    if (type === 'status') { st.status = { ...st.status, ...data }; soon(); }
    else if (type === 'results' && data.token === st.token) { st.results.push(...data.hits); soon(); }
    else if (type === 'transfer') {
      const prev = st.transfers.get(data.id);
      st.transfers.set(data.id, data);
      if (data.state === 'done' && prev?.state !== 'done') { toast(t('p2p_done', data.name), 'ok', 5000); st.onDone?.(data.path); }
      soon();
    } else if (type === 'error' && data === 'relogged') toast(t('p2p_relogged'), 'info', 6000);
  });
}

export function renderP2P({ onRefresh, onMediaAdded, onOpenMedia }) {
  const P = window.prisma;
  if (!P?.p2p) {
    return h('div', { class: 'lib-empty' }, iconEl('globe', 32), h('p', {}, t('p2p_desktop_only')));
  }
  st.onDone = onMediaAdded;
  ensureEvents(P);
  const root = h('div', { class: 'col gap p2p' });
  rerender = () => { if (root.isConnected) root.replaceChildren(...build()); };
  if (!st.status) P.p2p.status().then((s) => { st.status = s; for (const tr of s.transfers || []) st.transfers.set(tr.id, tr); rerender(); });

  const login = async (auto, user, pass) => {
    st.busyLogin = true; rerender();
    const r = await P.p2p.login(user, pass, { auto });
    st.busyLogin = false;
    st.status = await P.p2p.status();
    if (!r?.ok) toast(r?.error === 'INVALIDPASS' ? t('p2p_bad_pass') : r?.error === 'no-account' ? t('p2p_need_account') : `${t('p2p_login_fail')}: ${r?.error || ''}`, 'error', 6000);
    else st.showAccount = false;
    rerender();
  };

  const doSearch = async () => {
    const q = st.query.trim();
    if (q.length < 3) { toast(t('p2p_short_query'), 'info'); return; }
    st.results = [];
    const r = await P.p2p.search(q);
    if (!r?.ok) { toast(t('p2p_offline'), 'info'); return; }
    st.token = r.token;
    st.searchedAt = Date.now();
    rerender();
    setTimeout(soon, 6000);
  };

  const download = async (r) => {
    const tr = await P.p2p.download({ user: r.user, file: r.file, size: r.size });
    if (tr?.id) st.transfers.set(tr.id, tr);
    toast(t('p2p_queued', base(r.file)), 'ok');
    rerender();
  };

  function accountCard() {
    const s = st.status || {};
    const online = s.state === 'online';
    const userInp = h('input', { class: 'text', placeholder: t('p2p_user'), value: s.savedUser || '', autocomplete: 'off' });
    const passInp = h('input', { class: 'text', type: 'password', placeholder: t('p2p_pass'), autocomplete: 'new-password' });
    return h('div', { class: 'sto-card col gap-sm' },
      h('div', { class: 'row gap-sm wrap' },
        iconEl('globe', 18),
        h('b', { class: 'grow' }, t('p2p_title')),
        h('span', { class: `badge ${online ? 'ok' : ''}` }, online ? `${t('p2p_online')} · ${s.user}` : s.state === 'connecting' || st.busyLogin ? t('p2p_connecting') : t('p2p_offline_badge')),
        online ? btn(t('p2p_logout'), 'x', async () => { await P.p2p.logout(); st.status = await P.p2p.status(); rerender(); }, 'ghost xs') : null,
        !online ? btn(s.hasAccount ? t('p2p_connect') : t('p2p_connect_auto'), 'zap', () => login(true), 'primary sm') : null,
        btn(t('p2p_account'), 'user', () => { st.showAccount = !st.showAccount; rerender(); }, 'ghost xs')),
      h('p', { class: 'muted small' }, t('p2p_intro')),
      st.showAccount ? h('div', { class: 'col gap-sm' },
        h('small', { class: 'muted' }, t('p2p_account_hint')),
        h('div', { class: 'row gap-sm wrap' }, userInp, passInp,
          btn(t('p2p_use_account'), 'check', () => login(false, userInp.value, passInp.value), 'sm'),
          s.hasAccount ? btn(t('p2p_forget'), 'trash', async () => { await P.p2p.forget(); st.status = await P.p2p.status(); rerender(); }, 'ghost sm danger') : null)) : null);
  }

  function searchCard() {
    const online = st.status?.state === 'online';
    const inp = h('input', { class: 'text grow', placeholder: t('p2p_search_ph'), value: st.query, oninput: (e) => { st.query = e.target.value; }, onkeydown: (e) => { if (e.key === 'Enter') doSearch(); } });
    return h('div', { class: 'row gap-sm' }, inp, btn(t('p2p_search'), 'search', doSearch, `primary ${online ? '' : 'disabled'}`));
  }

  function resultsCard() {
    if (!st.token) return null;
    let list = st.results.filter((r) => (st.fmt === 'lossless' ? LOSSLESS.has(r.ext) : st.fmt === 'mp3' ? r.ext === 'mp3' : true) && (!st.freeOnly || r.free));
    const cmp = {
      quality: (a, b) => qualityScore(b) - qualityScore(a) || (b.free - a.free) || b.speed - a.speed,
      speed: (a, b) => (b.free - a.free) || b.speed - a.speed,
      size: (a, b) => b.size - a.size,
      name: (a, b) => base(a.file).localeCompare(base(b.file)),
    }[st.sort];
    list = list.slice().sort(cmp).slice(0, 400);
    const waiting = Date.now() - (st.searchedAt || 0) < 6000;
    const users = new Set(st.results.map((r) => r.user)).size;
    return h('div', { class: 'col gap-sm' },
      h('div', { class: 'row gap-sm wrap' },
        h('b', { class: 'grow' }, t('p2p_results_n', st.results.length, users)),
        segmented([{ value: 'all', label: t('p2p_fmt_all') }, { value: 'lossless', label: t('p2p_fmt_lossless') }, { value: 'mp3', label: 'MP3' }], st.fmt, (v) => { st.fmt = v; rerender(); }, 'sm'),
        btn(t('p2p_free_only'), 'check', () => { st.freeOnly = !st.freeOnly; rerender(); }, `${st.freeOnly ? 'primary' : 'ghost'} xs`),
        select([{ value: 'quality', label: t('p2p_sort_quality') }, { value: 'speed', label: t('p2p_sort_speed') }, { value: 'size', label: t('p2p_sort_size') }, { value: 'name', label: t('p2p_sort_name') }], st.sort, (v) => { st.sort = v; rerender(); }, 'xs')),
      !list.length ? h('div', { class: 'lib-empty' }, iconEl(waiting ? 'refresh' : 'search', 26), h('p', {}, waiting ? t('p2p_waiting') : t('p2p_no_results'))) : null,
      list.length ? h('div', { class: 'p2p-list' }, list.map((r) => h('div', { class: 'p2p-row' },
        h('div', { class: 'p2p-name' }, h('b', { class: 'ellipsis' }, base(r.file)), h('small', { class: 'muted ellipsis' }, `${folderOf(r.file)} · ${r.user}`)),
        h('span', { class: `q-badge ${LOSSLESS.has(r.ext) ? 'lossless' : ''}` }, qualityLabel(r)),
        h('small', { class: 'muted' }, fmtDur(r.duration)),
        h('small', { class: 'muted' }, fmtBytes(r.size)),
        h('small', { class: r.free ? 'ok-text' : 'muted', title: r.free ? t('p2p_free_slot') : t('p2p_queue_n', r.queue) }, r.free ? t('p2p_free') : t('p2p_queue_n', r.queue)),
        h('small', { class: 'muted' }, r.speed ? `${fmtBytes(r.speed)}/s` : ''),
        h('div', { class: 'row gap-xs' },
          iconBtn('download', t('p2p_download'), () => download(r), 'xs primary'),
          iconBtn('folder', t('p2p_download_folder'), () => {
            const dir = r.file.replace(/[\\/][^\\/]+$/, '');
            const all = st.results.filter((x) => x.user === r.user && x.file.startsWith(dir) && !/[\\/]/.test(x.file.slice(dir.length + 1)));
            all.forEach(download);
          }, 'xs'))))) : null);
  }

  function transfersCard() {
    const list = [...st.transfers.values()].reverse();
    if (!list.length) return null;
    const label = { connecting: t('p2p_st_connecting'), queued: t('p2p_st_queued'), starting: t('p2p_st_starting'), downloading: t('p2p_st_downloading'), done: t('p2p_st_done'), error: t('p2p_st_error'), cancelled: t('p2p_st_cancelled') };
    return h('div', { class: 'sto-card col gap-sm' },
      h('div', { class: 'row gap-sm' }, iconEl('download', 16), h('b', { class: 'grow' }, t('p2p_downloads')),
        st.status?.dir ? h('small', { class: 'muted ellipsis' }, st.status.dir) : null,
        btn(t('p2p_clear_done'), 'trash', async () => { await P.p2p.clear(); for (const [id, x] of st.transfers) if (['done', 'error', 'cancelled'].includes(x.state)) st.transfers.delete(id); rerender(); }, 'ghost xs')),
      ...list.map((x) => {
        const pct = x.size ? Math.min(100, Math.round((x.done / x.size) * 100)) : 0;
        return h('div', { class: 'p2p-tr' },
          h('div', { class: 'grow col' },
            h('div', { class: 'row gap-sm' }, h('b', { class: 'ellipsis grow' }, x.name), h('small', { class: 'muted' }, `${label[x.state] || x.state}${x.state === 'queued' && x.place ? ` · ${t('p2p_place', x.place)}` : ''}${x.state === 'downloading' && x.speed ? ` · ${fmtBytes(x.speed)}/s` : ''}${x.error ? ` · ${x.error}` : ''}`)),
            h('div', { class: 'p2p-bar' }, h('div', { style: { width: `${pct}%` } }))),
          x.state === 'done' ? iconBtn('play', t('p2p_play'), () => onOpenMedia?.(x.path, 'audio'), 'xs') : null,
          x.state === 'error' ? iconBtn('refresh', t('p2p_retry'), async () => { const n = await P.p2p.retry(x.id); st.transfers.delete(x.id); if (n?.id) st.transfers.set(n.id, n); rerender(); }, 'xs') : null,
          !['done', 'error', 'cancelled'].includes(x.state) ? iconBtn('x', t('cancel'), () => P.p2p.cancel(x.id), 'xs') : null);
      }));
  }

  const build = () => [accountCard(), searchCard(), transfersCard(), resultsCard(), h('small', { class: 'muted' }, t('p2p_legal'))].filter(Boolean);
  root.replaceChildren(...build());
  return root;
}
