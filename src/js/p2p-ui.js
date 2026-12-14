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
  view: 'tracks',  // tracks | albums | browse
  openAlbums: new Set(),
  browse: null,    // { user, loading, error, dirs, path: [segmentos] }
  browseUser: '',
  transfers: new Map(),
  busyLogin: false,
  showAccount: false,
  sub: null,
};
const LOSSLESS = new Set(['flac', 'wav', 'aiff', 'aif', 'alac', 'ape', 'wv', 'dsf', 'dff']);
const base = (f) => String(f).split(/[\\/]/).pop();
const folderOf = (f) => String(f).split(/[\\/]/).slice(-2, -1)[0] || '';
const segs = (p) => String(p).split(/[\\/]/).filter(Boolean);
const sepOf = (p) => (String(p).includes('\\') ? '\\' : '/');
const isAudio = (r) => !/^(jpe?g|png|webp|gif|bmp)$/.test(r.ext);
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

  const download = async (r, sub, quiet) => {
    const tr = await P.p2p.download({ user: r.user, file: r.file, size: r.size }, sub || '');
    if (tr?.id) st.transfers.set(tr.id, tr);
    if (!quiet) toast(t('p2p_queued', base(r.file)), 'ok');
    rerender();
  };
  // Baixa vários arquivos numa subpasta própria (álbum), mantendo subpastas quando houver.
  const downloadMany = (items, sub) => {
    if (!items.length) return;
    items.forEach((r) => download(r, r.sub ? `${sub}/${r.sub}` : sub, true));
    toast(t('p2p_album_queued', items.length, sub || ''), 'ok', 5000);
  };
  const albumName = (dir) => { const sg = segs(dir); const last = sg.at(-1) || ''; return /^(cd|disc|disco|disk)\s*\d+$/i.test(last) && sg.length > 1 ? `${sg.at(-2)}/${last}` : last; };

  // ---------- explorar pastas de um usuário ----------
  const explore = async (user, file, fresh) => {
    const want = file ? segs(file).slice(0, -1) : null;
    st.view = 'browse';
    st.browse = { user, loading: true, dirs: st.browse?.user === user ? st.browse.dirs : null, path: want || [] };
    rerender();
    const r = await P.p2p.browse(user, fresh);
    if (st.browse?.user !== user) return;
    if (!r?.ok) { st.browse = { ...st.browse, loading: false, error: r?.error || 'fail' }; rerender(); return; }
    st.browse = { ...st.browse, loading: false, error: '', dirs: r.dirs, tree: buildTree(r.dirs) };
    // Caminho pedido inexistente: sobe até a parte que existe; sem caminho, abre direto onde há conteúdo.
    let node = st.browse.tree; const ok = [];
    for (const sgm of st.browse.path) { const n = node.kids.get(sgm); if (!n) break; ok.push(sgm); node = n; }
    if (!want) while (node.kids.size === 1 && !node.files.length) { const [k, n] = [...node.kids][0]; ok.push(k); node = n; }
    st.browse.path = ok;
    rerender();
  };
  function buildTree(dirs) {
    const root = { kids: new Map(), files: [], dir: '', count: 0, size: 0 };
    for (const d of dirs) {
      let node = root; const sg = segs(d.dir); const sep = sepOf(d.dir);
      sg.forEach((x, i) => {
        if (!node.kids.has(x)) node.kids.set(x, { kids: new Map(), files: [], dir: sg.slice(0, i + 1).join(sep), count: 0, size: 0 });
        node = node.kids.get(x);
      });
      node.dir = d.dir;
      node.files = d.files.map((f) => ({ ...f, file: `${d.dir}${sep}${f.name}` }));
    }
    const sum = (n) => { n.count = n.files.filter(isAudio).length; n.size = n.files.reduce((a, f) => a + f.size, 0); for (const k of n.kids.values()) { sum(k); n.count += k.count; n.size += k.size; } };
    sum(root);
    return root;
  }
  const collect = (node, rel = '') => [
    ...node.files.map((f) => ({ ...f, user: st.browse.user, sub: rel })),
    ...[...node.kids].flatMap(([k, n]) => collect(n, rel ? `${rel}/${k}` : k)),
  ];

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

  const trackRow = (r) => h('div', { class: 'p2p-row' },
    h('div', { class: 'p2p-name' }, h('b', { class: 'ellipsis' }, base(r.file)), h('small', { class: 'muted ellipsis' }, `${folderOf(r.file)} · ${r.user}`)),
    h('span', { class: `q-badge ${LOSSLESS.has(r.ext) ? 'lossless' : ''}` }, qualityLabel(r)),
    h('small', { class: 'muted' }, fmtDur(r.duration)),
    h('small', { class: 'muted' }, fmtBytes(r.size)),
    h('small', { class: r.free ? 'ok-text' : 'muted', title: r.free ? t('p2p_free_slot') : t('p2p_queue_n', r.queue) }, r.free ? t('p2p_free') : t('p2p_queue_n', r.queue)),
    h('small', { class: 'muted' }, r.speed ? `${fmtBytes(r.speed)}/s` : ''),
    h('div', { class: 'row gap-xs' },
      iconBtn('download', t('p2p_download'), () => download(r), 'xs primary'),
      iconBtn('disc', t('p2p_download_folder'), () => {
        const dir = r.file.replace(/[\\/][^\\/]+$/, '');
        downloadMany(st.results.filter((x) => x.user === r.user && x.file.startsWith(dir) && !/[\\/]/.test(x.file.slice(dir.length + 1))), albumName(dir));
      }, 'xs'),
      iconBtn('folder', t('p2p_explore'), () => explore(r.user, r.file), 'xs')));

  function groupAlbums(list) {
    const m = new Map();
    for (const r of list) {
      const dir = r.file.replace(/[\\/][^\\/]+$/, '');
      const k = `${r.user}\u0000${dir}`;
      if (!m.has(k)) m.set(k, { key: k, user: r.user, dir, tracks: [], free: r.free, queue: r.queue, speed: r.speed });
      m.get(k).tracks.push(r);
    }
    return [...m.values()].map((a) => {
      a.size = a.tracks.reduce((x, r) => x + r.size, 0);
      a.best = a.tracks.slice().sort((x, y) => qualityScore(y) - qualityScore(x))[0];
      a.tracks.sort((x, y) => base(x.file).localeCompare(base(y.file), undefined, { numeric: true }));
      return a;
    });
  }

  function albumsView(list) {
    const cmp = {
      quality: (a, b) => qualityScore(b.best) - qualityScore(a.best) || b.tracks.length - a.tracks.length || (b.free - a.free) || b.speed - a.speed,
      speed: (a, b) => (b.free - a.free) || b.speed - a.speed,
      size: (a, b) => b.size - a.size,
      name: (a, b) => albumName(a.dir).localeCompare(albumName(b.dir)),
    }[st.sort];
    const albums = groupAlbums(list).sort(cmp).slice(0, 200);
    return h('div', { class: 'p2p-list' }, albums.map((a) => {
      const open = st.openAlbums.has(a.key);
      const sg = segs(a.dir);
      return h('div', { class: `p2p-album ${open ? 'open' : ''}` },
        h('div', { class: 'p2p-row p2p-arow', onclick: (e) => { if (e.target.closest('button')) return; open ? st.openAlbums.delete(a.key) : st.openAlbums.add(a.key); rerender(); } },
          h('div', { class: 'row gap-sm', style: { minWidth: 0 } },
            iconEl(open ? 'chevronDown' : 'chevronRight', 14),
            h('div', { class: 'p2p-cover' }, iconEl('disc', 18)),
            h('div', { class: 'p2p-name' }, h('b', { class: 'ellipsis' }, albumName(a.dir)), h('small', { class: 'muted ellipsis' }, `${sg.slice(-3, -1).join(' › ')}${sg.length > 1 ? ' · ' : ''}${a.user}`))),
          h('span', { class: `q-badge ${LOSSLESS.has(a.best.ext) ? 'lossless' : ''}` }, qualityLabel(a.best)),
          h('small', { class: 'muted' }, t('p2p_tracks_n', a.tracks.length)),
          h('small', { class: 'muted' }, fmtBytes(a.size)),
          h('small', { class: a.free ? 'ok-text' : 'muted' }, a.free ? t('p2p_free') : t('p2p_queue_n', a.queue)),
          h('small', { class: 'muted' }, a.speed ? `${fmtBytes(a.speed)}/s` : ''),
          h('div', { class: 'row gap-xs' },
            iconBtn('download', t('p2p_dl_album'), () => downloadMany(a.tracks, albumName(a.dir)), 'xs primary'),
            iconBtn('folder', t('p2p_explore'), () => explore(a.user, a.tracks[0].file), 'xs'))),
        open ? h('div', { class: 'p2p-sub' }, a.tracks.map(trackRow)) : null);
    }));
  }

  function browseView() {
    const b = st.browse;
    const users = [...st.results.reduce((m, r) => m.set(r.user, (m.get(r.user) || 0) + 1), new Map())].sort((x, y) => y[1] - x[1]).slice(0, 24);
    const userInp = h('input', { class: 'text grow', placeholder: t('p2p_explore_user_ph'), value: st.browseUser, oninput: (e) => { st.browseUser = e.target.value; }, onkeydown: (e) => { if (e.key === 'Enter' && st.browseUser.trim()) explore(st.browseUser.trim()); } });
    const picker = h('div', { class: 'col gap-sm' },
      h('div', { class: 'row gap-sm' }, userInp, btn(t('p2p_explore'), 'folder', () => st.browseUser.trim() && explore(st.browseUser.trim()), 'sm')),
      users.length ? h('div', { class: 'row gap-xs wrap' }, h('small', { class: 'muted' }, t('p2p_users_found')), users.map(([u, n]) => btn(`${u} (${n})`, 'user', () => explore(u), 'ghost xs'))) : null);
    if (!b) return h('div', { class: 'col gap-sm' }, picker, h('div', { class: 'lib-empty' }, iconEl('folder', 28), h('p', {}, t('p2p_explore_hint'))));
    if (b.loading && !b.tree) return h('div', { class: 'col gap-sm' }, picker, h('div', { class: 'lib-empty' }, iconEl('loader', 26), h('p', {}, t('p2p_browse_loading', b.user))));
    if (b.error) return h('div', { class: 'col gap-sm' }, picker, h('div', { class: 'lib-empty' }, iconEl('alert', 26), h('p', {}, t('p2p_browse_fail', b.user)), btn(t('p2p_retry'), 'refresh', () => explore(b.user, null, true), 'sm')));
    let node = b.tree;
    for (const sg of b.path) node = node.kids.get(sg) || node;
    const go = (path) => { st.browse.path = path; rerender(); };
    const crumbs = [h('button', { class: 'p2p-crumb', onclick: () => go([]) }, iconEl('user', 13), ` ${b.user}`),
      ...b.path.map((sg, i) => [h('span', { class: 'muted' }, '›'), h('button', { class: 'p2p-crumb', onclick: () => go(b.path.slice(0, i + 1)) }, sg)]).flat()];
    const kids = [...node.kids].sort((x, y) => x[0].localeCompare(y[0], undefined, { numeric: true }));
    const files = node.files.slice().sort((x, y) => x.name.localeCompare(y.name, undefined, { numeric: true }));
    const here = b.path.at(-1) || b.user;
    const free = st.results.find((r) => r.user === b.user);
    return h('div', { class: 'col gap-sm' },
      picker,
      h('div', { class: 'sto-card col gap-sm' },
        h('div', { class: 'row gap-xs wrap p2p-crumbs' },
          b.path.length ? iconBtn('chevronLeft', t('p2p_up'), () => go(b.path.slice(0, -1)), 'xs') : null,
          ...crumbs,
          h('span', { class: 'grow' }),
          free ? h('small', { class: free.free ? 'ok-text' : 'muted' }, free.free ? t('p2p_free') : t('p2p_queue_n', free.queue)) : null,
          h('small', { class: 'muted' }, `${t('p2p_tracks_n', node.count)} · ${fmtBytes(node.size)}`),
          iconBtn('refresh', t('p2p_refresh'), () => explore(b.user, null, true), 'xs'),
          files.some(isAudio) ? btn(t('p2p_dl_here'), 'download', () => downloadMany(files.map((f) => ({ ...f, user: b.user })), albumName(node.dir)), 'primary xs') : null,
          node.kids.size ? btn(t('p2p_dl_with_sub'), 'download', () => downloadMany(collect(node), here), 'xs') : null),
        !kids.length && !files.length ? h('p', { class: 'muted small' }, t('p2p_empty_folder')) : null,
        kids.length ? h('div', { class: 'p2p-folders' }, kids.slice(0, 600).map(([k, n]) => h('button', { class: 'p2p-folder', onclick: () => go([...b.path, k]), title: k },
          iconEl(n.kids.size ? 'folder' : 'disc', 18),
          h('div', { class: 'p2p-name' }, h('b', { class: 'ellipsis' }, k), h('small', { class: 'muted' }, `${t('p2p_tracks_n', n.count)} · ${fmtBytes(n.size)}`))))) : null,
        files.length ? h('div', { class: 'p2p-list' }, files.slice(0, 800).map((f) => h('div', { class: 'p2p-row p2p-frow' },
          h('div', { class: 'p2p-name' }, h('b', { class: 'ellipsis' }, f.name)),
          isAudio(f) ? h('span', { class: `q-badge ${LOSSLESS.has(f.ext) ? 'lossless' : ''}` }, qualityLabel(f)) : h('span', { class: 'q-badge' }, f.ext.toUpperCase()),
          h('small', { class: 'muted' }, fmtDur(f.duration)),
          h('small', { class: 'muted' }, fmtBytes(f.size)),
          iconBtn('download', t('p2p_download'), () => download({ ...f, user: b.user }, albumName(node.dir)), 'xs primary')))) : null));
  }

  function resultsCard() {
    if (!st.token && st.view !== 'browse') return null;
    let list = st.results.filter((r) => (st.fmt === 'lossless' ? LOSSLESS.has(r.ext) : st.fmt === 'mp3' ? r.ext === 'mp3' : true) && (!st.freeOnly || r.free));
    const cmp = {
      quality: (a, b) => qualityScore(b) - qualityScore(a) || (b.free - a.free) || b.speed - a.speed,
      speed: (a, b) => (b.free - a.free) || b.speed - a.speed,
      size: (a, b) => b.size - a.size,
      name: (a, b) => base(a.file).localeCompare(base(b.file)),
    }[st.sort];
    const waiting = Date.now() - (st.searchedAt || 0) < 6000;
    const users = new Set(st.results.map((r) => r.user)).size;
    const views = segmented([{ value: 'tracks', label: t('p2p_view_tracks'), icon: 'music' }, { value: 'albums', label: t('p2p_view_albums'), icon: 'disc' }, { value: 'browse', label: t('p2p_view_browse'), icon: 'folder' }], st.view, (v) => { st.view = v; rerender(); }, 'sm');
    const filters = st.view === 'browse' ? [] : [
      segmented([{ value: 'all', label: t('p2p_fmt_all') }, { value: 'lossless', label: t('p2p_fmt_lossless') }, { value: 'mp3', label: 'MP3' }], st.fmt, (v) => { st.fmt = v; rerender(); }, 'sm'),
      btn(t('p2p_free_only'), 'check', () => { st.freeOnly = !st.freeOnly; rerender(); }, `${st.freeOnly ? 'primary' : 'ghost'} xs`),
      select([{ value: 'quality', label: t('p2p_sort_quality') }, { value: 'speed', label: t('p2p_sort_speed') }, { value: 'size', label: t('p2p_sort_size') }, { value: 'name', label: t('p2p_sort_name') }], st.sort, (v) => { st.sort = v; rerender(); }, 'xs')];
    const head = h('div', { class: 'row gap-sm wrap' },
      views,
      h('b', { class: 'grow' }, st.token ? t('p2p_results_n', st.results.length, users) : ''),
      ...filters);
    if (st.view === 'browse') return h('div', { class: 'col gap-sm' }, head, browseView());
    const empty = !list.length ? h('div', { class: 'lib-empty' }, iconEl(waiting ? 'refresh' : 'search', 26), h('p', {}, waiting ? t('p2p_waiting') : t('p2p_no_results'))) : null;
    if (st.view === 'albums') return h('div', { class: 'col gap-sm' }, head, empty, list.length ? albumsView(list) : null);
    list = list.slice().sort(cmp).slice(0, 400);
    return h('div', { class: 'col gap-sm' }, head, empty, list.length ? h('div', { class: 'p2p-list' }, list.map(trackRow)) : null);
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
