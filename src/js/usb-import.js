// Importar de pendrive, cartão de memória ou HD externo.
// Lista os dispositivos conectados, mostra quantas fotos, vídeos e músicas há em cada um e
// copia (ou move) preservando a estrutura de pastas — ou adiciona o dispositivo direto à biblioteca.
import { mediaKind } from './media.js';
import { t } from './i18n.js';
import { h, iconEl, btn, modal, toast, segmented, field } from './ui.js';

const P = () => window.prisma;
const isAndroid = () => !!P().android || /Android/i.test(navigator.userAgent);
const fmtBytes = (n) => { const u = ['B', 'KB', 'MB', 'GB', 'TB']; let i = 0; let v = n || 0; while (v >= 1024 && i < u.length - 1) { v /= 1024; i++; } return `${v.toFixed(v >= 10 || i === 0 ? 0 : 1)} ${u[i]}`; };
const kindOf = (it) => { const k = mediaKind(it); return k === 'raw' || k === 'gif' || k === 'screenshot' ? 'photo' : k; };

export async function openUSBImport({ onDone, kind = '' } = {}) {
  const info = await P().info?.().catch(() => ({})) || {};
  const list = h('div', { class: 'usb-list' });
  const detail = h('div', { class: 'col gap usb-detail' });
  let current = null;

  const addToLibrary = (path) => window.dispatchEvent(new CustomEvent('gcp-add-folder', { detail: { path } }));

  const showVolume = async (vol, rowEl) => {
    list.querySelectorAll('.usb-vol').forEach((r) => r.classList.remove('on'));
    rowEl?.classList.add('on');
    detail.replaceChildren(h('p', { class: 'muted' }, iconEl('loader', 16), ' ', t('usb_scanning')));
    const items = await (P().volumes?.listMedia ? P().volumes.listMedia(vol.path) : P().fs.list(vol.path, true)).catch(() => []);
    current = { vol, items };
    const counts = { photo: 0, video: 0, audio: 0 };
    let bytes = 0;
    for (const it of items) { counts[kindOf(it)] = (counts[kindOf(it)] || 0) + 1; bytes += it.size || 0; }
    const chosen = new Set(kind ? [kind] : Object.keys(counts).filter((k) => counts[k]));
    let mode = 'copy';
    const modeSeg = segmented([
      { value: 'copy', label: t('usb_mode_copy'), icon: 'copy' },
      { value: 'move', label: t('usb_mode_move'), icon: 'move' },
      { value: 'link', label: t('usb_mode_link'), icon: 'link' },
    ], 'copy', (v) => { mode = v; update(); }, 'sm usb-modes');
    const baseDest = (k) => (k === 'audio' ? info.music : k === 'video' ? info.videos : info.pictures) || info.home || '';
    const volName = String(vol.name || 'USB').replace(/[\\/:*?"<>|]/g, '').trim() || 'USB';
    const destInp = h('input', { class: 'text', value: '' });
    const pickDest = btn('', 'folder', async () => { const d = (await P().fs.open({ title: t('usb_dest'), folder: true }))?.[0]; if (d) destInp.value = d; }, 'ghost sm');
    const kindChips = h('div', { class: 'row gap-sm wrap' }, ['photo', 'video', 'audio'].filter((k) => counts[k]).map((k) => {
      const c = h('button', { class: `chip ${chosen.has(k) ? 'on' : ''}`, onclick: () => { if (chosen.has(k)) chosen.delete(k); else chosen.add(k); c.classList.toggle('on'); update(); } }, iconEl(k === 'audio' ? 'music' : k === 'video' ? 'video' : 'image', 14), ` ${t(`usb_kind_${k}`)} · ${counts[k]}`);
      return c;
    }));
    const startBtn = btn('', 'download', () => run(), 'primary');
    const prog = h('div', { class: 'yt-prog-bar', hidden: true }, h('div', { class: 'yt-prog-fill', style: { width: '0%' } }));
    const progText = h('small', { class: 'muted' });
    const selected = () => items.filter((it) => chosen.has(kindOf(it)));
    function update() {
      const sel = selected();
      const firstKind = [...chosen][0] || 'photo';
      if (!destInp.value || destInp.dataset.auto === '1') { destInp.value = `${baseDest(chosen.size === 1 ? firstKind : 'photo')}${info.platform === 'win32' ? '\\' : '/'}${volName}`; destInp.dataset.auto = '1'; }
      destRow.hidden = mode === 'link';
      startBtn.querySelector('span').textContent = mode === 'link' ? t('usb_linked') : t('usb_start', sel.length);
      startBtn.disabled = mode !== 'link' && !sel.length;
    }
    destInp.addEventListener('input', () => { destInp.dataset.auto = '0'; });
    const destRow = field(t('usb_dest'), h('div', { class: 'row gap-sm' }, destInp, pickDest), t('usb_keep_structure'));
    async function run() {
      if (mode === 'link') { addToLibrary(vol.path); toast(t('usb_linked'), 'ok'); md.close(); onDone?.(); return; }
      const files = selected().map((x) => x.path);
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
      h('div', { class: 'row gap-sm' }, iconEl(vol.kind === 'usb' ? 'usb' : 'hardDrive', 22), h('div', { class: 'col' }, h('b', {}, vol.name), h('small', { class: 'muted' }, t('usb_found', items.length, fmtBytes(bytes))))),
      kindChips,
      modeSeg,
      destRow,
      prog, progText,
      h('div', { class: 'row gap-sm' }, h('span', { class: 'grow' }), btn(t('cancel'), '', () => { P().volumes.cancel?.(); md.close(); }, 'ghost'), startBtn));
    update();
  };

  const refresh = async () => {
    list.replaceChildren(h('p', { class: 'muted small' }, t('usb_scanning')));
    const vols = await P().volumes?.list?.().catch(() => []) || [];
    if (!vols.length) {
      list.replaceChildren(h('div', { class: 'lib-empty' }, iconEl('usb', 30), h('p', {}, t('usb_none'))));
      return;
    }
    list.replaceChildren(...vols.map((v) => {
      const used = v.size ? 1 - v.free / v.size : 0;
      const row = h('div', { class: 'usb-vol', onclick: () => showVolume(v, row) },
        iconEl(v.kind === 'usb' ? 'usb' : v.kind === 'optical' ? 'disc' : 'hardDrive', 22),
        h('div', { class: 'grow col' }, h('b', { class: 'ellipsis' }, v.name), h('small', { class: 'muted ellipsis' }, v.path),
          v.size ? h('div', { class: 'usb-bar' }, h('i', { style: { width: `${Math.round(used * 100)}%` } })) : null,
          v.size ? h('small', { class: 'muted' }, t('usb_free', fmtBytes(v.free), fmtBytes(v.size))) : null));
      return row;
    }));
    if (vols.length === 1) list.querySelector('.usb-vol')?.click();
  };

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

  const md = modal({
    title: t('usb_import'),
    wide: true,
    body: h('div', { class: 'usb-grid' }, h('div', { class: 'col gap-sm' }, h('div', { class: 'row gap-sm' }, h('b', { class: 'grow' }, t('usb_devices')), btn(t('refresh'), 'refresh', refresh, 'ghost xs')), list), detail),
    footer: [btn(t('usb_pick_folder'), 'folder', async () => { const d = (await P().fs.open({ title: t('usb_pick_folder'), folder: true }))?.[0]; if (d) showVolume({ path: d, name: d.split(/[/\\]/).pop() || d, kind: 'disk' }); }, 'ghost'), btn(t('close'), '', () => md.close(), 'ghost')],
  });
  refresh();
}
