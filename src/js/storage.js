// Estatísticas de armazenamento, gráficos (por tipo, coleção/pasta e ano) e
// detector inteligente de fotos duplicadas (exatas + visualmente similares via dHash).
import { mediaKind, isVideo } from './media.js';
import { isRaw } from './exif.js';
import { rawThumbCanvas } from './raw.js';
import { makeCanvas, ctx2d } from './doc.js';
import { t, tn } from './i18n.js';
import { h, iconEl, btn, fmtBytes, busy, toast, segmented } from './ui.js';
import * as Lib from './library.js';

const TYPE_META = [
  { id: 'photo', color: '#4dabf7' },
  { id: 'video', color: '#ff6b6b' },
  { id: 'audio', color: '#34d399' },
  { id: 'raw', color: '#ffa94d' },
  { id: 'gif', color: '#b197fc' },
  { id: 'screenshot', color: '#2dd4bf' },
];

// Estatísticas puras da biblioteca ou de uma coleção específica (testável em Node).
export function computeStorageStats(items, catalogs = []) {
  let totalBytes = 0;
  const byTypeMap = new Map(TYPE_META.map((m) => [m.id, { id: m.id, color: m.color, count: 0, bytes: 0 }]));
  const byFolderMap = new Map();
  const byYearMap = new Map();

  for (const it of items) {
    const sz = Number(it.size) || 0;
    totalBytes += sz;
    const k = mediaKind(it);
    const bt = byTypeMap.get(k) || byTypeMap.get('photo');
    bt.count++;
    bt.bytes += sz;

    const dir = it.dir || (it.path ? it.path.slice(0, it.path.lastIndexOf('/')) : '') || '/';
    if (!byFolderMap.has(dir)) byFolderMap.set(dir, { key: dir, label: dir.split(/[/\\]/).filter(Boolean).pop() || dir, count: 0, bytes: 0 });
    const bf = byFolderMap.get(dir);
    bf.count++;
    bf.bytes += sz;

    const year = String(new Date(it.mtime || 0).getFullYear());
    if (!byYearMap.has(year)) byYearMap.set(year, { key: year, label: year, count: 0, bytes: 0 });
    const by = byYearMap.get(year);
    by.count++;
    by.bytes += sz;
  }

  const byPath = new Map(items.map((it) => [it.path, it]));
  const byCatalog = catalogs.map((c) => {
    let bytes = 0, count = 0;
    for (const p of c.paths || []) {
      const it = byPath.get(p);
      if (it) { bytes += Number(it.size) || 0; count++; }
    }
    return { id: c.id, label: c.name, color: c.color, count, bytes };
  }).filter((c) => c.count > 0).sort((a, b) => b.bytes - a.bytes);

  const largest = [...items].sort((a, b) => (b.size || 0) - (a.size || 0)).slice(0, 25);

  return {
    totalCount: items.length,
    totalBytes,
    byType: [...byTypeMap.values()].filter((x) => x.count > 0).sort((a, b) => b.bytes - a.bytes),
    byFolder: [...byFolderMap.values()].sort((a, b) => b.bytes - a.bytes),
    byYear: [...byYearMap.values()].sort((a, b) => Number(b.key) - Number(a.key)),
    byCatalog,
    largest,
  };
}

// ---------- Detecção inteligente de duplicadas ----------
// dHash 64-bit (9x8 tons de cinza) em 2 inteiros de 32 bits [hi, lo] — puro e rápido.
export function computeDHashFromGray(gray9x8) {
  let hi = 0, lo = 0, bit = 0;
  for (let y = 0; y < 8; y++) {
    const row = y * 9;
    for (let x = 0; x < 8; x++) {
      const on = gray9x8[row + x] > gray9x8[row + x + 1] ? 1 : 0;
      if (bit < 32) hi = (hi << 1) | on;
      else lo = (lo << 1) | on;
      bit++;
    }
  }
  return [hi >>> 0, lo >>> 0];
}

function popcnt32(v) {
  v = v - ((v >>> 1) & 0x55555555);
  v = (v & 0x33333333) + ((v >>> 2) & 0x33333333);
  return (((v + (v >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24;
}

export function dHashDistance(a, b) {
  return popcnt32((a[0] ^ b[0]) >>> 0) + popcnt32((a[1] ^ b[1]) >>> 0);
}

// Agrupa itens com hashes perceptuais próximos (distância de Hamming <= maxDist).
export function groupByDHash(entries, maxDist = 5) {
  const n = entries.length;
  const parent = Int32Array.from({ length: n }, (_, i) => i);
  const find = (i) => { while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i]; } return i; };
  const union = (a, b) => { const ra = find(a), rb = find(b); if (ra !== rb) parent[rb] = ra; };
  for (let i = 0; i < n; i++) {
    const hi = entries[i].hash;
    for (let j = i + 1; j < n; j++) {
      if (dHashDistance(hi, entries[j].hash) <= maxDist) union(i, j);
    }
  }
  const map = new Map();
  for (let i = 0; i < n; i++) {
    const r = find(i);
    if (!map.has(r)) map.set(r, []);
    map.get(r).push(entries[i].item);
  }
  const groups = [];
  for (const list of map.values()) {
    if (list.length > 1) {
      // Maior resolução / tamanho fica primeiro como "Original / Manter".
      list.sort((a, b) => ((b.w || 0) * (b.h || 0) - (a.w || 0) * (a.h || 0)) || ((b.size || 0) - (a.size || 0)) || ((a.mtime || 0) - (b.mtime || 0)));
      const reclaim = list.slice(1).reduce((s, x) => s + (Number(x.size) || 0), 0);
      groups.push({ kind: 'similar', items: list, reclaim });
    }
  }
  return groups.sort((a, b) => b.reclaim - a.reclaim);
}

async function sha256Hex(u8) {
  const digest = await crypto.subtle.digest('SHA-256', u8);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function imageDHash(item) {
  const bytes = await window.prisma.fs.read(item.path);
  let bmp;
  if (isRaw(item.name)) {
    bmp = await rawThumbCanvas(bytes);
  } else {
    const blob = new Blob([bytes]);
    bmp = await createImageBitmap(blob, { imageOrientation: 'from-image' });
  }
  item.w = item.w || bmp.width;
  item.h = item.h || bmp.height;
  const c = makeCanvas(9, 8);
  const x = ctx2d(c);
  x.drawImage(bmp, 0, 0, 9, 8);
  bmp.close?.();
  const px = x.getImageData(0, 0, 9, 8).data;
  const gray = new Uint8Array(72);
  for (let i = 0; i < 72; i++) {
    const o = i * 4;
    gray[i] = Math.round(0.299 * px[o] + 0.587 * px[o + 1] + 0.114 * px[o + 2]);
  }
  return computeDHashFromGray(gray);
}

// Escaneamento inteligente: 1) Exatas (mesmo tamanho + SHA-256) e 2) Similares (dHash perceptual).
export async function scanDuplicates(items, { includeSimilar = true, threshold = 5 } = {}) {
  const b = busy(t('dup_scanning'), '', { cancelable: true });
  const exactGroups = [];
  const exactSeen = new Set();
  try {
    // Passo 1: candidatos exatos pelo mesmo tamanho em bytes.
    const bySize = new Map();
    for (const it of items) {
      if (!it.size) continue;
      if (!bySize.has(it.size)) bySize.set(it.size, []);
      bySize.get(it.size).push(it);
    }
    const sizeCands = [...bySize.values()].filter((g) => g.length > 1);
    let step = 0;
    const totalExact = sizeCands.reduce((s, g) => s + g.length, 0);
    for (const group of sizeCands) {
      if (b.cancelled?.()) break;
      const byHash = new Map();
      for (const it of group) {
        if (b.cancelled?.()) break;
        try {
          const head = window.prisma.fs.readHead ? await window.prisma.fs.readHead(it.path, 524288) : await window.prisma.fs.read(it.path);
          const hash = `${it.size}:${await sha256Hex(head)}`;
          if (!byHash.has(hash)) byHash.set(hash, []);
          byHash.get(hash).push(it);
        } catch { /* pula ilegível */ }
        step++;
        if (totalExact) b.progress?.((step / totalExact) * (includeSimilar ? 0.35 : 1), `${t('dup_phase_exact')} (${step}/${totalExact})`);
      }
      for (const list of byHash.values()) {
        if (list.length > 1) {
          list.sort((a, b0) => (a.mtime || 0) - (b0.mtime || 0));
          for (const it of list) exactSeen.add(it.path);
          const reclaim = list.slice(1).reduce((s, x) => s + (Number(x.size) || 0), 0);
          exactGroups.push({ kind: 'exact', items: list, reclaim });
        }
      }
    }

    // Passo 2: fotos visualmente similares via dHash perceptual (exclui vídeos).
    let simGroups = [];
    if (includeSimilar && !b.cancelled?.()) {
      const photos = items.filter((it) => !isVideo(it.name) && !exactSeen.has(it.path));
      const hashed = [];
      for (let i = 0; i < photos.length; i++) {
        if (b.cancelled?.()) break;
        try {
          const hash = await imageDHash(photos[i]);
          hashed.push({ item: photos[i], hash });
        } catch { /* pula imagem inválida */ }
        if (i % 5 === 0 || i === photos.length - 1) {
          b.progress?.(0.35 + ((i + 1) / Math.max(1, photos.length)) * 0.65, `${t('dup_phase_similar')} (${i + 1}/${photos.length})`);
        }
      }
      if (!b.cancelled?.()) simGroups = groupByDHash(hashed, threshold);
    }
    return [...exactGroups, ...simGroups].sort((a, b0) => b0.reclaim - a0.reclaim);
  } finally {
    b.done();
  }
}

// ---------- Gráfico Donut SVG + Barras ----------
function donutChart(segments, totalBytes) {
  const svgNS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(svgNS, 'svg');
  svg.setAttribute('viewBox', '0 0 160 160');
  svg.setAttribute('class', 'donut-svg');
  const r = 58, cx = 80, cy = 80, circ = 2 * Math.PI * r;
  let offset = 0;

  const bg = document.createElementNS(svgNS, 'circle');
  bg.setAttribute('cx', cx); bg.setAttribute('cy', cy); bg.setAttribute('r', r);
  bg.setAttribute('fill', 'none'); bg.setAttribute('stroke', 'var(--line)'); bg.setAttribute('stroke-width', '18');
  svg.append(bg);

  for (const s of segments) {
    const frac = totalBytes > 0 ? s.bytes / totalBytes : 0;
    if (frac <= 0) continue;
    const len = frac * circ;
    const c = document.createElementNS(svgNS, 'circle');
    c.setAttribute('cx', cx); c.setAttribute('cy', cy); c.setAttribute('r', r);
    c.setAttribute('fill', 'none');
    c.setAttribute('stroke', s.color);
    c.setAttribute('stroke-width', '18');
    c.setAttribute('stroke-dasharray', `${len} ${circ}`);
    c.setAttribute('stroke-dashoffset', String(-offset));
    c.setAttribute('transform', `rotate(-90 ${cx} ${cy})`);
    svg.append(c);
    offset += len;
  }
  return h('div', { class: 'donut-wrap' },
    svg,
    h('div', { class: 'donut-center' },
      h('b', {}, fmtBytes(totalBytes)),
      h('small', { class: 'muted' }, t('sto_total'))));
}

function barRows(rows, totalBytes, onPick) {
  const max = Math.max(1, ...rows.map((r) => r.bytes));
  return h('div', { class: 'sto-bars' }, rows.slice(0, 12).map((r) => {
    const pct = totalBytes > 0 ? Math.round((r.bytes / totalBytes) * 100) : 0;
    return h('button', { class: 'sto-bar-row', onclick: () => onPick?.(r) },
      h('div', { class: 'row' },
        r.color ? h('i', { class: 'sto-dot', style: { background: r.color } }) : null,
        h('span', { class: 'grow ellipsis' }, r.label),
        h('span', { class: 'muted small' }, tn('n_images', r.count)),
        h('b', { class: 'mono small' }, fmtBytes(r.bytes)),
        h('span', { class: 'muted small' }, `${pct}%`)),
      h('div', { class: 'sto-track' }, h('div', { class: 'sto-fill', style: { width: `${Math.max(2, (r.bytes / max) * 100)}%`, background: r.color || 'var(--accent)' } })));
  }));
}

// Estado da tela de Armazenamento & Limpeza.
const stState = { scope: 'all', tab: 'overview', dupGroups: null, dupSel: new Set() };

export function renderStorageView(allItems, currentItems, { thumbImg, onOpenItem, onTrashPaths, onFilterSource, onRefresh }) {
  const scopeItems = stState.scope === 'current' && currentItems.length ? currentItems : allItems;
  const stats = computeStorageStats(scopeItems, Lib.catalogs());

  const header = h('div', { class: 'sto-head' },
    h('div', { class: 'row gap wrap' },
      segmented([
        { value: 'overview', label: t('sto_tab_overview'), icon: 'pieChart' },
        { value: 'largest', label: t('sto_tab_largest'), icon: 'hardDrive' },
        { value: 'duplicates', label: t('sto_tab_duplicates'), icon: 'copyCheck' },
      ], stState.tab, (v) => { stState.tab = v; onRefresh(); }),
      h('span', { class: 'grow' }),
      allItems.length !== currentItems.length && currentItems.length ? segmented([
        { value: 'all', label: t('sto_scope_all') },
        { value: 'current', label: t('sto_scope_current') },
      ], stState.scope, (v) => { stState.scope = v; stState.dupGroups = null; stState.dupSel.clear(); onRefresh(); }, 'sm') : null));

  let body;
  if (stState.tab === 'overview') {
    const typeRows = stats.byType.map((x) => ({ ...x, label: t(`media_type_${x.id}`) }));
    body = h('div', { class: 'sto-grid' },
      h('div', { class: 'sto-card' },
        h('h4', {}, t('sto_by_type')),
        h('div', { class: 'sto-donut-row' },
          donutChart(typeRows, stats.totalBytes),
          h('div', { class: 'grow' }, barRows(typeRows, stats.totalBytes, (r) => onFilterSource?.(`media:${r.id}`))))),
      stats.byCatalog.length ? h('div', { class: 'sto-card' },
        h('h4', {}, t('sto_by_catalog')),
        barRows(stats.byCatalog, stats.totalBytes, (r) => onFilterSource?.(`cat:${r.id}`))) : null,
      h('div', { class: 'sto-card' },
        h('h4', {}, t('sto_by_folder')),
        barRows(stats.byFolder, stats.totalBytes, (r) => onFilterSource?.(r.key))),
      h('div', { class: 'sto-card' },
        h('h4', {}, t('sto_by_year')),
        barRows(stats.byYear, stats.totalBytes)));
  } else if (stState.tab === 'largest') {
    const sel = new Set();
    const trashBtn = btn(t('sto_trash_selected'), 'trash', async () => {
      if (!sel.size) return;
      await onTrashPaths([...sel]);
      onRefresh();
    }, 'danger sm');
    trashBtn.disabled = true;
    const syncBtn = () => {
      const bytes = stats.largest.filter((x) => sel.has(x.path)).reduce((s, x) => s + (x.size || 0), 0);
      trashBtn.disabled = !sel.size;
      trashBtn.querySelector('span').textContent = sel.size ? `${t('sto_trash_selected')} (${sel.size} · ${fmtBytes(bytes)})` : t('sto_trash_selected');
    };
    body = h('div', { class: 'sto-card' },
      h('div', { class: 'row gap wrap' },
        h('h4', { class: 'grow' }, t('sto_largest_title')),
        trashBtn),
      h('div', { class: 'sto-large-list' }, stats.largest.map((it) => {
        const cb = h('input', { type: 'checkbox', onchange: (e) => { if (e.target.checked) sel.add(it.path); else sel.delete(it.path); syncBtn(); } });
        return h('div', { class: 'sto-large-row' },
          cb,
          h('span', { class: 'lthumb', onclick: () => onOpenItem(it) }, thumbImg(it)),
          h('div', { class: 'grow ellipsis', onclick: () => onOpenItem(it) },
            h('b', { class: 'ellipsis' }, it.name),
            h('small', { class: 'muted mono ellipsis' }, it.dir || '')),
          h('span', { class: 'badge' }, t(`media_type_${mediaKind(it)}`)),
          h('b', { class: 'mono' }, fmtBytes(it.size)),
          iconBtn('trash', t('move_to_trash'), async () => { await onTrashPaths([it.path]); onRefresh(); }, 'sm danger'));
      })));
  } else {
    // Aba de Duplicadas inteligentes
    const groups = stState.dupGroups;
    const totalReclaim = (groups || []).reduce((s, g) => s + g.reclaim, 0);
    const selBytes = (groups || []).flatMap((g) => g.items).filter((x) => stState.dupSel.has(x.path)).reduce((s, x) => s + (x.size || 0), 0);

    const runScan = async (includeSimilar) => {
      stState.dupGroups = await scanDuplicates(scopeItems, { includeSimilar });
      stState.dupSel.clear();
      // Pré-seleciona automaticamente todas as cópias (mantendo a original/maior intacta).
      for (const g of stState.dupGroups) for (const copy of g.items.slice(1)) stState.dupSel.add(copy.path);
      if (!stState.dupGroups.length) toast(t('dup_none_found'), 'ok');
      onRefresh();
    };

    body = h('div', { class: 'col gap' },
      h('div', { class: 'sto-card row gap wrap' },
        h('div', { class: 'grow' },
          h('h4', {}, t('dup_title')),
          h('p', { class: 'muted small' }, groups ? t('dup_summary', groups.length, fmtBytes(totalReclaim)) : t('dup_hint'))),
        btn(t('dup_scan_smart'), 'sparkles', () => runScan(true), 'primary sm'),
        btn(t('dup_scan_exact'), 'search', () => runScan(false), 'ghost sm'),
        groups?.length ? btn(t('dup_clean_selected', stState.dupSel.size, fmtBytes(selBytes)), 'trash', async () => {
          if (!stState.dupSel.size) return;
          const paths = [...stState.dupSel];
          await onTrashPaths(paths);
          const gone = new Set(paths);
          stState.dupGroups = stState.dupGroups.map((g) => ({ ...g, items: g.items.filter((x) => !gone.has(x.path)) })).filter((g) => g.items.length > 1);
          stState.dupSel.clear();
          onRefresh();
        }, `danger sm ${stState.dupSel.size ? '' : 'disabled'}`) : null),
      groups && !groups.length ? h('div', { class: 'lib-empty' }, iconEl('checkCircle', 28), h('p', {}, t('dup_none_found'))) : null,
      ...(groups || []).map((g, gi) => h('div', { class: 'sto-card dup-group' },
        h('div', { class: 'row gap-sm' },
          h('span', { class: `badge ${g.kind === 'exact' ? 'warn' : 'ok'}` }, g.kind === 'exact' ? t('dup_exact') : t('dup_similar')),
          h('b', {}, `${t('dup_group')} #${gi + 1}`),
          h('span', { class: 'muted small grow' }, `${g.items.length} · ${t('dup_reclaim', fmtBytes(g.reclaim))}`)),
        h('div', { class: 'dup-cards' }, g.items.map((it, idx) => {
          const picked = stState.dupSel.has(it.path);
          return h('div', { class: `dup-card ${picked ? 'picked' : ''} ${idx === 0 ? 'orig' : ''}` },
            h('div', { class: 'dup-thumb', onclick: () => onOpenItem(it) },
              thumbImg(it),
              h('span', { class: `dup-badge ${idx === 0 ? 'keep' : 'copy'}` }, idx === 0 ? t('dup_keep') : t('dup_copy'))),
            h('div', { class: 'dup-info' },
              h('b', { class: 'ellipsis', title: it.name }, it.name),
              h('small', { class: 'muted' }, `${fmtBytes(it.size)}${it.w ? ` · ${it.w}×${it.h}` : ''}`)),
            h('label', { class: 'dup-chk' },
              h('input', { type: 'checkbox', checked: picked, onchange: (e) => { if (e.target.checked) stState.dupSel.add(it.path); else stState.dupSel.delete(it.path); onRefresh(); } }),
              h('span', {}, t('dup_mark_trash'))));
        })))));
  }

  return h('div', { class: 'storage-view' }, header, body);
}
