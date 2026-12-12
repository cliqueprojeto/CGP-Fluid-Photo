// Impressão: compõe a página em bitmap (300 dpi), mostra a prévia e manda
// para a impressora, para PDF ou para um arquivo de imagem.
import { app, saveSettings } from './state.js';
import { t, tn } from './i18n.js';
import { h, modal, btn, select, segmented, slider, toggle, field, toast, busy, showError, shownPath } from './ui.js';
import { makeCanvas, ctx2d, decodeBytes } from './doc.js';
import { canvasBytes, encode } from './export.js';
import { meta } from './library.js';

export const PAPERS = [
  { id: 'a4', w: 210, h: 297 }, { id: 'a3', w: 297, h: 420 }, { id: 'a5', w: 148, h: 210 }, { id: 'a6', w: 105, h: 148 },
  { id: 'letter', w: 215.9, h: 279.4 }, { id: 'legal', w: 215.9, h: 355.6 }, { id: 'oficio', w: 216, h: 330 },
  { id: 'p10x15', w: 100, h: 150 }, { id: 'p13x18', w: 127, h: 178 }, { id: 'p15x21', w: 150, h: 210 }, { id: 'p20x25', w: 203, h: 254 },
  { id: 'p20x30', w: 203, h: 305 }, { id: 'p9x13', w: 89, h: 127 }, { id: 'square', w: 150, h: 150 }, { id: 'custom', w: 210, h: 297 },
];
export const LAYOUTS = [
  { id: 'single', n: 1 }, { id: 'two', n: 2 }, { id: 'four', n: 4 }, { id: 'six', n: 6 }, { id: 'nine', n: 9 }, { id: 'twelve', n: 12 },
  { id: 'id3x4', photo: [30, 40] }, { id: 'id5x7', photo: [50, 70] }, { id: 'wallet', photo: [63, 88] }, { id: 'contact', contact: true },
];

const MM_IN = 25.4;

function grid(n, landscape) {
  const opts = { 1: [1, 1], 2: [1, 2], 4: [2, 2], 6: [2, 3], 9: [3, 3], 12: [3, 4] }[n] || [1, 1];
  return landscape ? [opts[1], opts[0]] : opts;
}

function pageSize(o) {
  const p = PAPERS.find((x) => x.id === o.paper) || PAPERS[0];
  let w = o.paper === 'custom' ? o.customW || 210 : p.w, hh = o.paper === 'custom' ? o.customH || 297 : p.h;
  return { w, h: hh };
}

function orientation(o, img) {
  const { w, h: hh } = pageSize(o);
  let land = o.orientation === 'landscape';
  if (o.orientation === 'auto') {
    const L = LAYOUTS.find((l) => l.id === o.layout);
    land = L?.n === 1 || !L?.n ? img && img.width > img.height : false;
    if (L?.n === 2) land = img && img.width > img.height ? false : true;
    if (L?.photo || L?.contact) land = false;
  }
  return land ? { w: Math.max(w, hh), h: Math.min(w, hh), land } : { w: Math.min(w, hh), h: Math.max(w, hh), land };
}

function toneCanvas(src, mode, boost) {
  if (mode === 'color' && !boost) return src;
  const c = makeCanvas(src.width, src.height);
  const x = ctx2d(c);
  x.filter = [mode === 'gray' ? 'grayscale(1)' : '', mode === 'bw' ? 'grayscale(1) contrast(1.6)' : '', boost ? `brightness(${1 + boost / 100}) saturate(${1 + boost / 200})` : ''].filter(Boolean).join(' ') || 'none';
  x.drawImage(src, 0, 0);
  return c;
}

// Desenha a imagem num retângulo (mm) segundo o modo de encaixe.
function place(x, img, rx, ry, rw, rh, fitMode, pxPerMm, custom, orig) {
  let w, hh;
  if (fitMode === 'actual') { w = ((orig?.w0 || img.width) / 300) * MM_IN; hh = ((orig?.h0 || img.height) / 300) * MM_IN; }
  else if (fitMode === 'custom' && custom) { w = custom.w; hh = custom.h; }
  else {
    const k = fitMode === 'fill' ? Math.max(rw / img.width, rh / img.height) : Math.min(rw / img.width, rh / img.height);
    w = img.width * k; hh = img.height * k;
  }
  x.save();
  x.beginPath(); x.rect(rx * pxPerMm, ry * pxPerMm, rw * pxPerMm, rh * pxPerMm); x.clip();
  x.imageSmoothingQuality = 'high';
  x.drawImage(img, (rx + (rw - w) / 2) * pxPerMm, (ry + (rh - hh) / 2) * pxPerMm, w * pxPerMm, hh * pxPerMm);
  x.restore();
  return { w, h: hh, dpi: ((orig?.w0 || img.width) / w) * MM_IN };
}

function cutMarks(x, rx, ry, rw, rh, s) {
  x.strokeStyle = '#999'; x.lineWidth = Math.max(1, s * 0.15);
  const L = 3;
  x.beginPath();
  for (const [cx, cy, dx, dy] of [[rx, ry, -1, -1], [rx + rw, ry, 1, -1], [rx, ry + rh, -1, 1], [rx + rw, ry + rh, 1, 1]]) {
    x.moveTo(cx * s, (cy + dy * 0.8) * s); x.lineTo(cx * s, (cy + dy * (0.8 + L)) * s);
    x.moveTo((cx + dx * 0.8) * s, cy * s); x.lineTo((cx + dx * (0.8 + L)) * s, cy * s);
  }
  x.stroke();
}

// Planeja as páginas: cada página tem espaços (mm) e o índice da foto de cada um.
// n = número de fotos. Com "repeat", cada foto preenche uma página inteira.
export function planPages(o, n, first) {
  const L = LAYOUTS.find((l) => l.id === o.layout) || LAYOUTS[0];
  const pg = orientation(o, first);
  const m = o.margin, gap = o.gap ?? 4;
  const capH = o.caption ? 5 : 0;
  let cells = [];
  if (L.photo) {
    const [pw, ph] = L.photo;
    const cols = Math.max(1, Math.floor((pg.w - 2 * m + gap) / (pw + gap))), rows = Math.max(1, Math.floor((pg.h - 2 * m + gap) / (ph + gap)));
    const ox = (pg.w - (cols * pw + (cols - 1) * gap)) / 2, oy = (pg.h - (rows * ph + (rows - 1) * gap)) / 2;
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) cells.push({ x: ox + c * (pw + gap), y: oy + r * (ph + gap), w: pw, h: ph, photo: true });
  } else {
    const per = L.contact ? (o.perPage || 12) : L.n;
    const [cols, rows] = L.contact ? CONTACT_GRID[per] || [3, 4] : grid(per, pg.land);
    const cw = (pg.w - 2 * m - (cols - 1) * gap) / cols, ch = (pg.h - 2 * m - (rows - 1) * gap) / rows;
    for (let k = 0; k < per; k++) { const c = k % cols, r = Math.floor(k / cols); cells.push({ x: m + c * (cw + gap), y: m + r * (ch + gap), w: cw, h: ch - capH, capY: m + r * (ch + gap) + ch - 1 }); }
  }
  const per = cells.length;
  const repeat = L.contact ? false : (o.repeat ?? n <= 1);
  const pages = [];
  if (repeat) for (let i = 0; i < n; i++) pages.push(cells.map((c) => ({ ...c, img: i })));
  else for (let i = 0; i < n; i += per) pages.push(cells.slice(0, Math.min(per, n - i)).map((c, k) => ({ ...c, img: i + k })));
  if (!pages.length) pages.push([]);
  return { pg, pages, per, L, repeat };
}
const CONTACT_GRID = { 12: [3, 4], 20: [4, 5], 30: [5, 6], 48: [6, 8] };

// Desenha uma página. getImg(i) devolve { canvas, w0, h0, name } (w0/h0 = tamanho original).
export async function renderPage(o, plan, index, getImg, dpi) {
  const s = dpi / MM_IN;
  const { pg, L } = plan;
  const c = makeCanvas(pg.w * s, pg.h * s);
  const x = ctx2d(c);
  x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height);
  let minDpi = Infinity;
  for (const cell of plan.pages[index] || []) {
    const im = await getImg(cell.img);
    if (!im) continue;
    const src = toneCanvas(im.canvas, o.color, o.boost || 0);
    const fitMode = cell.photo ? 'fill' : L.contact ? 'fit' : plan.per === 1 ? o.fit : o.fit === 'actual' ? 'fit' : o.fit;
    const res = place(x, src, cell.x, cell.y, cell.w, cell.h, fitMode, s, o.fit === 'custom' ? { w: o.customImgW || 100, h: o.customImgH || 150 } : null, im);
    minDpi = Math.min(minDpi, res.dpi);
    const mw = Math.min(res.w, cell.w), mh = Math.min(res.h, cell.h);
    if (o.marks && !L.contact) cutMarks(x, cell.x + (cell.w - mw) / 2, cell.y + (cell.h - mh) / 2, mw, mh, s);
    const cap = o.caption && cell.capY ? captionFor(im, o.captionMode) : '';
    if (cap) {
      x.fillStyle = '#333'; x.textAlign = 'center';
      let fs = 3 * s;
      x.font = `${Math.round(fs)}px Inter, sans-serif`;
      while (x.measureText(cap).width > cell.w * s * 0.96 && fs > 1.6 * s) { fs *= 0.92; x.font = `${Math.round(fs)}px Inter, sans-serif`; }
      x.fillText(cap, (cell.x + cell.w / 2) * s, cell.capY * s);
    }
  }
  return { canvas: c, minDpi };
}

// Texto sob a foto: a legenda escrita na biblioteca (padrão, com o nome do
// arquivo só quando não há legenda), só o nome, ou a data.
function captionFor(im, mode = 'caption_name') {
  const cap = (im.path && meta(im.path).caption) || '';
  if (mode === 'caption') return cap.slice(0, 90);
  if (mode === 'name') return (im.name || '').slice(0, 60);
  if (mode === 'date') return im.mtime ? new Intl.DateTimeFormat(document.documentElement.lang, { dateStyle: 'medium' }).format(new Date(im.mtime)) : '';
  return (cap || im.name || '').slice(0, 90);
}

function quality(dpi) {
  if (!isFinite(dpi)) return ['—', ''];
  if (dpi >= 290) return [t('q_excellent'), 'ok'];
  if (dpi >= 200) return [t('q_good'), 'ok'];
  if (dpi >= 150) return [t('q_fair'), 'warn'];
  return [t('q_low'), 'bad'];
}

const shrink = (c, max) => { const k = Math.min(1, max / Math.max(c.width, c.height)); if (k === 1) return c; const s = makeCanvas(c.width * k, c.height * k); const x = ctx2d(s); x.imageSmoothingQuality = 'high'; x.drawImage(c, 0, 0, s.width, s.height); return s; };

// Impressão de uma foto ou de várias.
// current: { render: () => canvas, name, path } (a foto aberta, com as edições)
// selected / all: itens da biblioteca { path, name }
export async function openPrint({ current = null, selected = [], all = [], source, preset = {} } = {}) {
  const o = { ...app.settings.print, gap: 4, caption: false, marks: false, boost: 0, ...preset };
  const avail = [current ? 'current' : null, selected.length ? 'selected' : null, all.length > 1 || (!current && all.length) ? 'all' : null].filter(Boolean);
  if (!avail.length) return;
  let src = source && avail.includes(source) ? source : avail[0];
  if (o.layout === 'contact' && src === 'current' && avail.length > 1) src = avail.includes('selected') ? 'selected' : 'all';
  const prev = h('canvas', { class: 'print-canvas' });
  const info = h('div', { class: 'print-info' });
  const pager = h('div', { class: 'row gap center' });
  let page = 0;
  let drawSeq = 0;

  // Fotos da escolha atual (a foto aberta usa a versão editada).
  const items = () => (src === 'current' ? [{ current: true, name: current.name, path: current.path }] : (src === 'selected' ? selected : all).map((it) => (current && it.path === current.path ? { ...it, current: true } : it)));
  const cache = new Map();
  const load = async (it, max) => {
    const key = `${it.current ? '::current' : it.path || it.name}|${max}`;
    if (cache.has(key)) return cache.get(key);
    let full;
    // Páginas de colagem e a foto aberta trazem a própria versão editada.
    if (it.render) full = it.render();
    else if (it.current && current?.render) full = current.render();
    else { try { full = await decodeBytes(await window.prisma.fs.read(it.path), it.name); } catch { return null; } }
    const r = { canvas: shrink(full, max), w0: full.width, h0: full.height, name: it.name, path: it.path, mtime: it.mtime };
    // Guarda só as prévias pequenas; as de impressão ocupam muita memória.
    if (max <= 900) cache.set(key, r);
    return r;
  };

  const draw = async () => {
    const seq = ++drawSeq;
    const list = items();
    const first = list[0]?.render ? list[0].render() : list[0]?.current && current?.render ? current.render() : { width: list[0]?.w || 3, height: list[0]?.h || 2 };
    const plan = planPages(o, list.length, first);
    page = Math.max(0, Math.min(page, plan.pages.length - 1));
    const thumbMax = plan.L.contact ? 360 : plan.per > 4 ? 500 : 900;
    const res = await renderPage(o, plan, page, (i) => load(list[i], thumbMax), 40);
    if (seq !== drawSeq) return;
    prev.width = res.canvas.width; prev.height = res.canvas.height;
    prev.getContext('2d').drawImage(res.canvas, 0, 0);
    const [ql, qc] = quality(res.minDpi);
    info.replaceChildren(
      h('span', {}, `${Math.round(plan.pg.w)} × ${Math.round(plan.pg.h)} mm`),
      h('span', {}, tn('n_photos', list.length)),
      h('span', {}, tn('n_pages', plan.pages.length * (o.copies || 1))),
      h('span', { class: `q ${qc}` }, `${t('print_quality')}: ${ql}${isFinite(res.minDpi) ? ` · ${Math.round(res.minDpi)} dpi` : ''}`));
    pager.replaceChildren();
    if (plan.pages.length > 1) pager.append(btn('', 'chevronLeft', () => { page = Math.max(0, page - 1); draw(); }, 'ghost sm'), h('span', {}, `${page + 1} / ${plan.pages.length}`), btn('', 'chevronRight', () => { page = Math.min(plan.pages.length - 1, page + 1); draw(); }, 'ghost sm'));
  };

  const change = (k, v) => { o[k] = v; app.settings.print = { ...app.settings.print, paper: o.paper, layout: o.layout, fit: o.fit, margin: o.margin, orientation: o.orientation, color: o.color, copies: o.copies }; saveSettings(); renderOpts(); draw(); };

  const opts = h('div', { class: 'print-opts' });
  const renderOpts = () => {
    const L = LAYOUTS.find((l) => l.id === o.layout) || LAYOUTS[0];
    const many = items().length > 1;
    const srcLabel = { current: t('psrc_current'), selected: `${t('psrc_selected')} (${selected.length})`, all: `${t('psrc_all')} (${all.length})` };
    opts.replaceChildren(
      avail.length > 1 ? field(t('print_what'), segmented(avail.map((v) => ({ value: v, label: srcLabel[v] })), src, (v) => { src = v; page = 0; renderOpts(); draw(); })) : null,
      field(t('paper'), select(PAPERS.map((p) => ({ value: p.id, label: t(`paper_${p.id}`) })), o.paper, (v) => change('paper', v))),
      o.paper === 'custom' ? h('div', { class: 'row gap' },
        field(t('width_mm'), h('input', { class: 'num', type: 'number', value: o.customW || 210, onchange: (e) => change('customW', +e.target.value) })),
        field(t('height_mm'), h('input', { class: 'num', type: 'number', value: o.customH || 297, onchange: (e) => change('customH', +e.target.value) }))) : null,
      field(t('layout'), select(LAYOUTS.map((l) => ({ value: l.id, label: t(`layout_${l.id}`) })), o.layout, (v) => { page = 0; change('layout', v); })),
      L.contact ? field(t('per_page'), segmented([12, 20, 30, 48].map((n) => ({ value: n, label: String(n) })), o.perPage || 12, (v) => change('perPage', v))) : null,
      !L.contact && (L.n > 1 || L.photo) && many ? field(t('fill_slots'), segmented([{ value: 'seq', label: t('slots_sequence') }, { value: 'rep', label: t('slots_repeat') }], (o.repeat ?? !many) ? 'rep' : 'seq', (v) => change('repeat', v === 'rep'))) : null,
      L.photo ? null : field(t('fit_mode'), segmented([{ value: 'fit', label: t('fit_fit') }, { value: 'fill', label: t('fit_fill') }, { value: 'actual', label: t('fit_actual') }], o.fit, (v) => change('fit', v))),
      field(t('orientation'), segmented([{ value: 'auto', label: t('auto') }, { value: 'portrait', label: t('portrait') }, { value: 'landscape', label: t('landscape') }], o.orientation, (v) => change('orientation', v))),
      field(t('color_mode'), segmented([{ value: 'color', label: t('cm_color') }, { value: 'gray', label: t('cm_gray') }, { value: 'bw', label: t('cm_bw') }], o.color, (v) => change('color', v))),
      slider({ label: t('margin_mm'), min: 0, max: 30, value: o.margin, onChange: (v) => change('margin', v) }),
      slider({ label: t('print_boost'), min: 0, max: 30, value: o.boost, format: (v) => `+${v}%`, onChange: (v) => change('boost', v) }),
      h('div', { class: 'row gap wrap' },
        toggle(t('cut_marks'), o.marks, (v) => change('marks', v)),
        null),
      field(t('print_caption'), select([['none', t('pcap_none')], ['caption_name', t('pcap_caption_name')], ['caption', t('pcap_caption')], ['name', t('pcap_name')], ['date', t('pcap_date')]].map(([value, label]) => ({ value, label })), o.caption ? o.captionMode || 'caption_name' : 'none', (v) => { o.captionMode = v === 'none' ? o.captionMode : v; change('caption', v !== 'none'); })),
      field(t('copies'), h('input', { class: 'num', type: 'number', min: 1, max: 99, value: o.copies || 1, onchange: (e) => change('copies', Math.max(1, +e.target.value)) })));
  };
  renderOpts();

  // Páginas finais a 300 dpi, uma de cada vez (muitas fotos não estouram a memória).
  const eachPage = async (fn, b) => {
    const list = items();
    const first = list[0]?.render ? list[0].render() : list[0]?.current && current?.render ? current.render() : (await load(list[0], 600))?.canvas || { width: 3, height: 2 };
    const plan = planPages(o, list.length, first);
    const maxSide = Math.round(Math.max(plan.pg.w, plan.pg.h) / MM_IN * 300 * 1.05);
    for (let i = 0; i < plan.pages.length; i++) {
      b?.progress(i / plan.pages.length, `${i + 1} / ${plan.pages.length}`);
      const res = await renderPage(o, plan, i, (k) => load(list[k], plan.L.contact ? 1200 : maxSide), 300);
      await fn(res.canvas, i, plan);
    }
    return plan;
  };
  const html = async (b) => {
    const urls = [];
    const plan = await eachPage(async (c) => { urls.push(`data:image/jpeg;base64,${b64(await canvasBytes(c, 'image/jpeg', 0.94))}`); }, b);
    return { html: `<!DOCTYPE html><html><head><meta charset="utf-8"><style>@page{size:${plan.pg.w}mm ${plan.pg.h}mm;margin:0}html,body{margin:0;padding:0}img{display:block;width:${plan.pg.w}mm;height:${plan.pg.h}mm;page-break-after:always;break-after:page}img:last-child{page-break-after:auto;break-after:auto}</style></head><body>${urls.map((u) => `<img src="${u}">`).join('')}</body></html>`, plan };
  };
  const baseName = () => (src === 'current' ? (current?.name || 'imagem') : src === 'selected' ? t('psrc_selected') : t('psrc_all')).replace(/\.[^.]+$/, '');

  const doPrint = async () => {
    const b = busy(t('preparing_print'));
    try {
      const { html: doc, plan } = await html(b);
      b.done();
      const r = await window.prisma.print.print(doc, { pageSize: { width: plan.pg.w, height: plan.pg.h }, copies: o.copies || 1, color: o.color === 'color' });
      if (r?.ok) toast(t('sent_to_printer'), 'ok'); else if (r?.reason && r.reason !== 'cancelled') showError(new Error(r.reason), t('print_failed'));
    } catch (err) { b.done(); showError(err, t('print_failed')); }
  };
  const doPDF = async () => {
    let file = await window.prisma.fs.save({ title: t('save_pdf'), defaultPath: `${baseName()}.pdf`, filters: [{ name: 'PDF', extensions: ['pdf'] }] });
    if (!file) return;
    const b = busy(t('creating_pdf'));
    // Android: o PDF é montado no app, página por página, sem diálogo de impressão.
    if (window.prisma.android) {
      try {
        const { pdfBuilder } = await import('./pdfwrite.js');
        const pdf = pdfBuilder(0.94);
        await eachPage(async (c, i, pl) => { await pdf.addPage(c, pl.pg.w, pl.pg.h); }, b);
        const where = await window.prisma.fs.write(file, pdf.finish());
        if (typeof where === 'string') file = where;
        toast(t('saved_to', shownPath(file)), 'ok');
      } catch (err) { showError(err); } finally { b.done(); }
      return;
    }
    try {
      const { html: doc, plan } = await html(b);
      await window.prisma.print.pdf(doc, file, { pageSize: { width: plan.pg.w, height: plan.pg.h } });
      toast(t('saved_to', shownPath(file)), 'ok');
    } catch (err) { showError(err); } finally { b.done(); }
  };
  const doImage = async () => {
    const file = await window.prisma.fs.save({ title: t('export_page'), defaultPath: `${baseName()}-${o.paper}.png`, filters: [{ name: 'PNG', extensions: ['png'] }, { name: 'JPEG', extensions: ['jpg'] }, { name: 'TIFF', extensions: ['tiff'] }] });
    if (!file) return;
    const b = busy(t('exporting'));
    try {
      const ext = file.split('.').pop().toLowerCase();
      let last = file;
      const fmt = ext === 'jpg' || ext === 'jpeg' ? 'jpg' : ext === 'tiff' || ext === 'tif' ? 'tiff' : 'png';
      let count = 0;
      const plan = await eachPage(async (c, i, pl) => {
        const fname = pl.pages.length > 1 ? file.replace(/(\.[^.]+)$/, `-${String(i + 1).padStart(2, '0')}$1`) : file;
        const where = await window.prisma.fs.write(fname, await encode(c, fmt, { quality: 0.95 }));
        if (i === 0 && typeof where === 'string') last = where;
        count++;
      }, b);
      toast(plan.pages.length > 1 ? t('saved_n_pages', count, shownPath(last.slice(0, last.lastIndexOf('/')))) : t('saved_to', shownPath(last)), 'ok', 5000);
    } catch (err) { showError(err); } finally { b.done(); }
  };

  modal({
    title: t('print_title'), kicker: t('print_kicker'), wide: true, cls: 'print-modal',
    body: h('div', { class: 'print-layout' }, h('div', { class: 'print-preview' }, h('div', { class: 'paper-wrap' }, prev), info, pager), opts),
    footer: [btn(t('export_page'), 'image', doImage, 'ghost'), btn(t('save_pdf'), 'pdf', doPDF, 'ghost'), btn(t('print'), 'printer', doPrint, 'primary')],
  });
  draw();
}

function b64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
export { b64 };
