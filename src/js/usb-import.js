// Pendrive, cartão de memória ou HD externo, nos dois sentidos:
// - Importar: lista as mídias do dispositivo por pasta, com seleção de pastas e arquivos,
//   e copia (ou move) preservando a estrutura — ou usa direto do dispositivo.
// - Enviar: copia álbuns e faixas da biblioteca para o dispositivo, organizados por
//   Artista/Álbum (ou como estão), conferindo o espaço livre antes.
import { mediaKind } from './media.js';
import { t } from './i18n.js';
import { h, iconEl, iconBtn, btn, modal, toast, segmented, field } from './ui.js';

const P = () => window.prisma;
const isAndroid = () => !!P().android || /Android/i.test(navigator.userAgent);
const fmtBytes = (n) => { const u = ['B', 'KB', 'MB', 'GB', 'TB']; let i = 0; let v = n || 0; while (v >= 1024 && i < u.length - 1) { v /= 1024; i++; } return `${v.toFixed(v >= 10 || i === 0 ? 0 : 1)} ${u[i]}`; };
const kindOf = (it) => { const k = mediaKind(it); return k === 'raw' || k === 'gif' || k === 'screenshot' ? 'photo' : k; };
const KIND_ICON = { audio: 'music', video: 'video', photo: 'image' };
const safeSeg = (s) => String(s || '').replace(/[\\/:*?"<>|\0]/g, '_').replace(/^\.+/, '').replace(/[. ]+$/, '').trim().slice(0, 120);

// Caminho relativo ao dispositivo, sempre com "/".
const relOf = (root, p) => {
  const r = String(root || '').replace(/[\\/]+$/, '');
  const s = String(p || '');
  return (s.startsWith(r) ? s.slice(r.length) : s).replace(/\\/g, '/').replace(/^\/+/, '');
};
const dirOfRel = (rel) => (rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/')) : '');

export const openUSBSend = (items, opts = {}) => openUSBImport({ ...opts, send: items });

export async function openUSBImport({ onDone, kind = '', send = null } = {}) {
  const info = await P().info?.().catch(() => ({})) || {};
  const sep = info.platform === 'win32' ? '\\' : '/';
  let direction = send ? 'send' : 'import';
  let vols = [];
  let current = null; // volume escolhido
  const list = h('div', { class: 'usb-list' });
  const detail = h('div', { class: 'usb-detail' });
  const addToLibrary = (path) => window.dispatchEvent(new CustomEvent('gcp-add-folder', { detail: { path } }));

  if (isAndroid() || !P().volumes) {
    const md0 = modal({
      title: t('usb_import'),
      body: h('div', { class: 'col gap' }, h('p', {}, t('usb_android_hint'))),
      footer: [btn(t('cancel'), '', () => md0.close(), 'ghost'), btn(t('usb_pick_folder'), 'folder', async () => {
        const d = (await P().fs.open({ title: t('usb_pick_folder'), folder: true }))?.[0];
        if (d) { addToLibrary(d); md0.close(); onDone?.(); }
      }, 'primary')],
    });
    return;
  }

  // ---------- Importar: seleção por pastas e arquivos ----------
  const showImport = async (vol) => {
    detail.replaceChildren(h('div', { class: 'usb-empty' }, iconEl('loader', 22), h('p', { class: 'muted' }, t('usb_scanning'))));
    const items = await (P().volumes?.listMedia ? P().volumes.listMedia(vol.path) : P().fs.list(vol.path, true)).catch(() => []);
    if (current !== vol || direction !== 'import') return;
    const counts = { photo: 0, video: 0, audio: 0 };
    for (const it of items) { it._k = kindOf(it); it._rel = relOf(vol.path, it.path); it._dir = dirOfRel(it._rel); counts[it._k] = (counts[it._k] || 0) + 1; }
    const kinds = new Set(kind && counts[kind] ? [kind] : Object.keys(counts).filter((k) => counts[k]));
    const picked = new Set(items.filter((it) => kinds.has(it._k)).map((it) => it.path));
    const open = new Set();
    let query = '';
    let mode = 'copy';

    // Pastas que têm mídia (cada uma com seus arquivos diretos).
    const folders = new Map();
    for (const it of items) {
      if (!folders.has(it._dir)) folders.set(it._dir, []);
      folders.get(it._dir).push(it);
    }
    const folderList = [...folders.keys()].sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }));

    const visibleIn = (dir) => folders.get(dir).filter((it) => kinds.has(it._k));
    const tree = h('div', { class: 'usb-tree' });
    const summary = h('div', { class: 'usb-summary' });
    const startBtn = btn('', 'download', () => run(), 'primary');
    const prog = h('div', { class: 'usb-prog', hidden: true }, h('i', { style: { width: '0%' } }));
    const progText = h('small', { class: 'muted' });
    const baseDest = (k) => (k === 'audio' ? info.music : k === 'video' ? info.videos : info.pictures) || info.home || '';
    const volName = safeSeg(vol.name) || 'USB';
    const destInp = h('input', { class: 'text grow', value: '' });
    destInp.dataset.auto = '1';
    destInp.addEventListener('input', () => { destInp.dataset.auto = '0'; });
    const destRow = field(t('usb_dest'), h('div', { class: 'row gap-sm' }, destInp,
      btn('', 'folder', async () => { const d = (await P().fs.open({ title: t('usb_dest'), folder: true }))?.[0]; if (d) { destInp.value = d; destInp.dataset.auto = '0'; } }, 'ghost sm')), t('usb_keep_structure'));

    const selectedItems = () => items.filter((it) => picked.has(it.path) && kinds.has(it._k));
    const update = () => {
      const sel = selectedItems();
      const bytes = sel.reduce((a, it) => a + (it.size || 0), 0);
      summary.replaceChildren(
        h('b', {}, t('usb_sel_n', sel.length)), h('span', { class: 'muted' }, fmtBytes(bytes)),
        h('span', { class: 'grow' }),
        btn(t('usb_sel_all'), 'check', () => { for (const it of items) if (kinds.has(it._k)) picked.add(it.path); renderTree(); update(); }, 'ghost xs'),
        btn(t('usb_sel_none'), 'x', () => { picked.clear(); renderTree(); update(); }, 'ghost xs'));
      if (destInp.dataset.auto === '1') {
        const ks = [...kinds];
        destInp.value = `${baseDest(ks.length === 1 ? ks[0] : 'photo')}${sep}${volName}`;
      }
      destRow.hidden = mode === 'link';
      startBtn.lastElementChild.textContent = mode === 'link' ? t('usb_link_btn') : t('usb_start', sel.length);
      startBtn.disabled = mode !== 'link' && !sel.length;
    };

    const fileRow = (it) => h('label', { class: 'usb-file' },
      h('input', { type: 'checkbox', checked: picked.has(it.path), onchange: (e) => { if (e.target.checked) picked.add(it.path); else picked.delete(it.path); renderTree(); update(); } }),
      iconEl(KIND_ICON[it._k] || 'file', 13),
      h('span', { class: 'ellipsis grow' }, it.name),
      h('small', { class: 'muted mono' }, fmtBytes(it.size)));

    function renderTree() {
      const q = query.toLowerCase();
      const rows = [];
      for (const dir of folderList) {
        const vis = visibleIn(dir);
        if (!vis.length) continue;
        if (q && !dir.toLowerCase().includes(q) && !vis.some((it) => it.name.toLowerCase().includes(q))) continue;
        const n = vis.filter((it) => picked.has(it.path)).length;
        const bytes = vis.reduce((a, it) => a + (it.size || 0), 0);
        const box = h('input', { type: 'checkbox', checked: n === vis.length, onchange: (e) => { for (const it of vis) { if (e.target.checked) picked.add(it.path); else picked.delete(it.path); } renderTree(); update(); } });
        box.indeterminate = n > 0 && n < vis.length;
        const isOpen = open.has(dir) || (q && vis.some((it) => it.name.toLowerCase().includes(q)));
        const kindsHere = [...new Set(vis.map((it) => it._k))];
        rows.push(h('div', { class: `usb-folder ${n ? 'some' : ''}`, style: { paddingLeft: '8px' } },
          box,
          h('button', { class: 'usb-folder-name', type: 'button', onclick: () => { if (open.has(dir)) open.delete(dir); else open.add(dir); renderTree(); } },
            iconEl(isOpen ? 'chevronDown' : 'chevronRight', 13), iconEl('folder', 15),
            h('span', { class: 'ellipsis' }, dir ? dir.split('/').pop() : vol.name),
            dir.includes('/') ? h('small', { class: 'muted ellipsis' }, dir.slice(0, dir.lastIndexOf('/'))) : null),
          h('span', { class: 'usb-kinds' }, kindsHere.map((k) => iconEl(KIND_ICON[k], 12))),
          h('small', { class: 'muted mono' }, `${n}/${vis.length} · ${fmtBytes(bytes)}`)));
        if (isOpen) {
          const files = q ? vis.filter((it) => !q || it.name.toLowerCase().includes(q) || dir.toLowerCase().includes(q)) : vis;
          rows.push(h('div', { class: 'usb-files', style: { paddingLeft: '34px' } }, files.slice(0, 400).map(fileRow),
            files.length > 400 ? h('small', { class: 'muted' }, t('usb_more_files', files.length - 400)) : null));
        }
      }
      tree.replaceChildren(...(rows.length ? rows : [h('p', { class: 'muted small usb-none' }, t('usb_nothing'))]));
    }

    const kindChips = h('div', { class: 'row gap-sm wrap' }, ['audio', 'video', 'photo'].filter((k) => counts[k]).map((k) => {
      const c = h('button', { class: `chip ${kinds.has(k) ? 'on' : ''}`, onclick: () => {
        if (kinds.has(k)) kinds.delete(k); else { kinds.add(k); for (const it of items) if (it._k === k) picked.add(it.path); }
        c.classList.toggle('on'); renderTree(); update();
      } }, iconEl(KIND_ICON[k], 14), ` ${t(`usb_kind_${k}`)} · ${counts[k]}`);
      return c;
    }));
    const search = h('input', { class: 'text sm usb-search', type: 'search', placeholder: t('usb_search_ph'), oninput: (e) => { query = e.target.value; renderTree(); } });
    const modeSeg = segmented([
      { value: 'copy', label: t('usb_mode_copy'), icon: 'copy' },
      { value: 'move', label: t('usb_mode_move'), icon: 'move' },
      { value: 'link', label: t('usb_mode_link'), icon: 'link' },
    ], 'copy', (v) => { mode = v; update(); }, 'sm usb-modes');

    async function run() {
      if (mode === 'link') { addToLibrary(vol.path); toast(t('usb_linked'), 'ok'); md.close(); onDone?.(); return; }
      const files = selectedItems().map((x) => x.path);
      if (!files.length) return;
      prog.hidden = false;
      startBtn.disabled = true;
      const off = P().volumes.onProgress?.((p) => { prog.firstChild.style.width = `${Math.round((p.done / p.total) * 100)}%`; progText.textContent = `${p.done}/${p.total} · ${fmtBytes(p.bytes)}`; });
      try {
        const res = await P().volumes.importMedia({ files, srcRoot: vol.path, destRoot: destInp.value, move: mode === 'move' });
        if (!res?.ok) { toast(res?.error || t('mus_copy_fail'), 'error'); return; }
        toast(t('usb_done', res.copied, res.skipped, res.failed), res.failed ? 'warn' : 'ok', 6000);
        addToLibrary(destInp.value);
        md.close();
        onDone?.();
      } finally { off?.(); startBtn.disabled = false; }
    }

    detail.replaceChildren(
      volHead(vol, t('usb_found', items.length, fmtBytes(items.reduce((a, it) => a + (it.size || 0), 0)))),
      items.length ? h('div', { class: 'row gap-sm wrap center' }, kindChips, h('span', { class: 'grow' }), search) : null,
      items.length ? tree : h('div', { class: 'usb-empty' }, iconEl('folder', 26), h('p', { class: 'muted' }, t('usb_nothing'))),
      items.length ? summary : null,
      modeSeg,
      destRow,
      prog, progText,
      h('div', { class: 'row gap-sm usb-actions' }, h('span', { class: 'grow' }), btn(t('cancel'), '', () => { P().volumes.cancel?.(); md.close(); }, 'ghost'), startBtn));
    if (folderList.length <= 3) folderList.forEach((d) => open.add(d));
    renderTree();
    update();
  };

  // ---------- Enviar: álbuns e faixas para o dispositivo ----------
  let sendItems = Array.isArray(send) ? [...send] : [];
  const showSend = async (vol) => {
    let M = null;
    try { M = await import('./music.js'); } catch { M = null; }
    const metaOf = (it) => { try { return M?.trackMeta(it) || {}; } catch { return {}; } };
    let layout = 'artist';
    const destInp = h('input', { class: 'text grow', value: `${vol.path.replace(/[\\/]+$/, '')}${sep}${t('usb_send_folder')}` });
    const listBox = h('div', { class: 'usb-tree usb-send-list' });
    const summary = h('div', { class: 'usb-summary' });
    const startBtn = btn('', 'upload', () => run(), 'primary');
    const prog = h('div', { class: 'usb-prog', hidden: true }, h('i', { style: { width: '0%' } }));
    const progText = h('small', { class: 'muted' });
    const relFor = (it) => {
      const m = metaOf(it);
      const name = safeSeg(it.name) || 'audio';
      if (layout === 'flat') return name;
      if (layout === 'album') return `${safeSeg(m.album) || safeSeg(it.path.split(/[\\/]/).slice(-2, -1)[0]) || 'Album'}/${name}`;
      const artist = safeSeg(m.albumArtist || m.artist) || t('usb_unknown_artist');
      const album = safeSeg(m.album) || safeSeg(it.path.split(/[\\/]/).slice(-2, -1)[0]) || 'Album';
      return `${artist}/${album}/${name}`;
    };
    const update = () => {
      const bytes = sendItems.reduce((a, it) => a + (it.size || 0), 0);
      const tooBig = vol.free && bytes > vol.free;
      summary.replaceChildren(
        h('b', {}, t('usb_sel_n', sendItems.length)), h('span', { class: tooBig ? 'warn-text' : 'muted' }, `${fmtBytes(bytes)}${vol.free ? ` · ${t('usb_free', fmtBytes(vol.free), fmtBytes(vol.size))}` : ''}`),
        h('span', { class: 'grow' }),
        btn(t('usb_add_files'), 'plus', async () => {
          const files = await P().fs.open({ title: t('usb_add_files'), multi: true, extensions: ['mp3', 'flac', 'wav', 'm4a', 'aac', 'ogg', 'opus', 'wma', 'aiff', 'aif', 'alac', 'mp4', 'mkv', 'mov', 'webm', 'jpg', 'jpeg', 'png'] });
          for (const f of files || []) if (!sendItems.some((x) => x.path === f)) sendItems.push({ path: f, name: f.split(/[\\/]/).pop(), size: (await P().fs.stat?.(f).catch(() => null))?.size || 0 });
          renderList(); update();
        }, 'ghost xs'));
      startBtn.lastElementChild.textContent = t('usb_send_start', sendItems.length);
      startBtn.disabled = !sendItems.length || tooBig;
    };
    function renderList() {
      if (!sendItems.length) { listBox.replaceChildren(h('div', { class: 'usb-empty' }, iconEl('music', 24), h('p', { class: 'muted' }, t('usb_send_empty')))); return; }
      listBox.replaceChildren(...sendItems.slice(0, 500).map((it, i) => h('div', { class: 'usb-file' },
        iconEl(KIND_ICON[kindOf(it)] || 'file', 13),
        h('span', { class: 'ellipsis grow' }, h('b', {}, metaOf(it).title || it.name), h('small', { class: 'muted ellipsis usb-rel' }, ` → ${relFor(it)}`)),
        h('small', { class: 'muted mono' }, fmtBytes(it.size)),
        iconBtn('x', t('remove'), () => { sendItems.splice(i, 1); renderList(); update(); }, 'xs'))));
    }
    async function run() {
      if (!sendItems.length) return;
      prog.hidden = false;
      startBtn.disabled = true;
      const off = P().volumes.onProgress?.((p) => { prog.firstChild.style.width = `${Math.round((p.done / p.total) * 100)}%`; progText.textContent = `${p.done}/${p.total} · ${fmtBytes(p.bytes)}`; });
      try {
        const res = await P().volumes.importMedia({ files: sendItems.map((it) => ({ path: it.path, rel: relFor(it) })), destRoot: destInp.value, move: false });
        if (!res?.ok) { toast(res?.error || t('mus_copy_fail'), 'error'); return; }
        toast(t('usb_sent', res.copied, res.skipped, res.failed, vol.name), res.failed ? 'warn' : 'ok', 6000);
        md.close();
        onDone?.();
      } finally { off?.(); startBtn.disabled = false; }
    }
    detail.replaceChildren(
      volHead(vol, vol.size ? t('usb_free', fmtBytes(vol.free), fmtBytes(vol.size)) : vol.path),
      field(t('usb_send_layout'), segmented([
        { value: 'artist', label: t('usb_layout_artist'), icon: 'user' },
        { value: 'album', label: t('usb_layout_album'), icon: 'disc' },
        { value: 'flat', label: t('usb_layout_flat'), icon: 'list' },
      ], layout, (v) => { layout = v; renderList(); }, 'sm')),
      listBox,
      summary,
      field(t('usb_send_dest'), h('div', { class: 'row gap-sm' }, destInp,
        btn('', 'folder', async () => { const d = (await P().fs.open({ title: t('usb_send_dest'), folder: true, defaultPath: vol.path }))?.[0]; if (d) destInp.value = d; }, 'ghost sm')), t('usb_send_hint')),
      prog, progText,
      h('div', { class: 'row gap-sm usb-actions' }, h('span', { class: 'grow' }, P().volumes.eject ? btn(t('usb_eject'), 'upload', async () => { const r = await P().volumes.eject(vol.path); toast(r?.ok ? t('usb_ejected') : t('usb_eject_fail'), r?.ok ? 'ok' : 'warn'); }, 'ghost sm') : null),
        btn(t('cancel'), '', () => { P().volumes.cancel?.(); md.close(); }, 'ghost'), startBtn));
    renderList();
    update();
  };

  const volHead = (vol, sub) => {
    const used = vol.size ? 1 - vol.free / vol.size : 0;
    return h('div', { class: 'usb-head' },
      h('span', { class: 'usb-head-ic' }, iconEl(vol.kind === 'usb' ? 'usb' : vol.kind === 'optical' ? 'disc' : 'hardDrive', 26)),
      h('div', { class: 'col grow' }, h('b', { class: 'usb-head-name' }, vol.name), h('small', { class: 'muted' }, sub),
        vol.size ? h('div', { class: 'usb-bar' }, h('i', { style: { width: `${Math.round(used * 100)}%` } })) : null));
  };

  const showVolume = (vol, rowEl) => {
    current = vol;
    list.querySelectorAll('.usb-vol').forEach((r) => r.classList.toggle('on', r === rowEl));
    if (direction === 'send') showSend(vol); else showImport(vol);
  };

  const refresh = async () => {
    list.replaceChildren(h('p', { class: 'muted small' }, t('usb_scanning')));
    vols = (window.__gcpTestVols || await P().volumes?.list?.().catch(() => [])) || [];
    if (!vols.length) {
      list.replaceChildren(h('div', { class: 'usb-empty' }, iconEl('usb', 30), h('p', { class: 'muted small' }, t('usb_none'))));
      detail.replaceChildren(h('div', { class: 'usb-empty big' }, iconEl('usb', 44), h('h3', {}, t('usb_connect_title')), h('p', { class: 'muted' }, t('usb_none'))));
      return;
    }
    list.replaceChildren(...vols.map((v) => {
      const used = v.size ? 1 - v.free / v.size : 0;
      const row = h('button', { type: 'button', class: 'usb-vol', onclick: () => showVolume(v, row) },
        h('span', { class: 'usb-vol-ic' }, iconEl(v.kind === 'usb' ? 'usb' : v.kind === 'optical' ? 'disc' : 'hardDrive', 20)),
        h('div', { class: 'grow col' }, h('b', { class: 'ellipsis' }, v.name), h('small', { class: 'muted ellipsis' }, v.path),
          v.size ? h('div', { class: 'usb-bar' }, h('i', { style: { width: `${Math.round(used * 100)}%` } })) : null,
          v.size ? h('small', { class: 'muted' }, t('usb_free', fmtBytes(v.free), fmtBytes(v.size))) : null));
      return row;
    }));
    const keep = current ? vols.findIndex((v) => v.path === current.path) : -1;
    const idx = keep >= 0 ? keep : 0;
    list.children[idx]?.click();
  };

  const dirSeg = segmented([
    { value: 'import', label: t('usb_dir_import'), icon: 'download' },
    { value: 'send', label: t('usb_dir_send'), icon: 'upload' },
  ], direction, (v) => { direction = v; if (current) showVolume(current, [...list.children].find((r) => r.classList.contains('on'))); }, 'usb-dir');

  const md = modal({
    title: t('usb_title'),
    kicker: t('usb_kicker'),
    wide: true,
    cls: 'usb-modal',
    body: h('div', { class: 'col gap' }, dirSeg,
      h('div', { class: 'usb-grid' },
        h('aside', { class: 'usb-side' }, h('div', { class: 'row gap-sm usb-side-head' }, h('b', { class: 'grow small upper muted' }, t('usb_devices')), iconBtn('refresh', t('refresh'), refresh, 'xs')), list,
          btn(t('usb_pick_folder'), 'folder', async () => { const d = (await P().fs.open({ title: t('usb_pick_folder'), folder: true }))?.[0]; if (d) showVolume({ path: d, name: d.split(/[/\\]/).pop() || d, kind: 'disk' }, null); }, 'ghost sm usb-pick')),
        detail)),
  });
  refresh();
}
