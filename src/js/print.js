// Impressão: compõe a página em bitmap (300 dpi), mostra a prévia e manda
// para a impressora, para PDF ou para um arquivo de imagem.
import { app, saveSettings } from './state.js';
import { t } from './i18n.js';
import { h, modal, btn, select, segmented, slider, toggle, field, toast, busy } from './ui.js';
import { makeCanvas, ctx2d, decodeBytes } from './doc.js';
import { canvasBytes, encode } from './export.js';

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
function place(x, img, rx, ry, rw, rh, fitMode, pxPerMm, custom) {
  let w, hh;
  if (fitMode === 'actual') { w = (img.width / 300) * MM_IN; hh = (img.height / 300) * MM_IN; }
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
  return { w, h: hh, dpi: (img.width / w) * MM_IN };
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

// Compõe as páginas. images: lista de canvases (uma imagem, ou a folha de contatos).
export function composePages(o, images, dpi, captions = []) {
  const L = LAYOUTS.find((l) => l.id === o.layout) || LAYOUTS[0];
  const pg = orientation(o, images[0]);
  const s = dpi / MM_IN;
  const m = o.margin, gap = o.gap ?? 4;
  const pages = [];
  let minDpi = Infinity;
  const newPage = () => { const c = makeCanvas(pg.w * s, pg.h * s); const x = ctx2d(c); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); pages.push(c); return x; };
  const tone = images.map((im) => toneCanvas(im, o.color, o.boost || 0));
  const capH = o.caption ? 5 : 0;

  if (L.photo) {
    const [pw, ph] = L.photo;
    const cols = Math.max(1, Math.floor((pg.w - 2 * m + gap) / (pw + gap))), rows = Math.max(1, Math.floor((pg.h - 2 * m + gap) / (ph + gap)));
    const ox = (pg.w - (cols * pw + (cols - 1) * gap)) / 2, oy = (pg.h - (rows * ph + (rows - 1) * gap)) / 2;
    const x = newPage();
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
      const rx = ox + c * (pw + gap), ry = oy + r * (ph + gap);
      const res = place(x, tone[0], rx, ry, pw, ph, 'fill', s);
      minDpi = Math.min(minDpi, res.dpi);
      if (o.marks !== false) cutMarks(x, rx, ry, pw, ph, s);
    }
    return { pages, pg, minDpi, count: cols * rows };
  }

  const per = L.contact ? (o.perPage || 12) : L.n;
  const [cols, rows] = grid(per, pg.land && !L.contact);
  const cw = (pg.w - 2 * m - (cols - 1) * gap) / cols, ch = (pg.h - 2 * m - (rows - 1) * gap) / rows;
  const items = L.contact ? tone : Array.from({ length: per }, () => tone[0]);
  let x = null;
  items.forEach((im, i) => {
    if (i % per === 0) x = newPage();
    const k = i % per, c = k % cols, r = Math.floor(k / cols);
    const rx = m + c * (cw + gap), ry = m + r * (ch + gap);
    const res = place(x, im, rx, ry, cw, ch - capH, per === 1 ? o.fit : L.contact ? 'fit' : o.fit === 'actual' ? 'fit' : o.fit, s, o.fit === 'custom' ? { w: o.customImgW || 100, h: o.customImgH || 150 } : null);
    minDpi = Math.min(minDpi, res.dpi);
    if (o.marks && !L.contact) cutMarks(x, rx + (cw - Math.min(res.w, cw)) / 2, ry + (ch - capH - Math.min(res.h, ch - capH)) / 2, Math.min(res.w, cw), Math.min(res.h, ch - capH), s);
    if (o.caption) {
      x.fillStyle = '#333'; x.font = `${Math.round(3 * s)}px Inter, sans-serif`; x.textAlign = 'center';
      x.fillText((captions[L.contact ? i : 0] || '').slice(0, 60), (rx + cw / 2) * s, (ry + ch - 1) * s);
    }
  });
  return { pages, pg, minDpi, count: items.length };
}

function quality(dpi) {
  if (!isFinite(dpi)) return ['—', ''];
  if (dpi >= 290) return [t('q_excellent'), 'ok'];
  if (dpi >= 200) return [t('q_good'), 'ok'];
  if (dpi >= 150) return [t('q_fair'), 'warn'];
  return [t('q_low'), 'bad'];
}

export async function openPrint(getImage, preset = {}) {
  const o = { ...app.settings.print, gap: 4, caption: false, marks: false, boost: 0, ...preset };
  const img = getImage();
  if (!img) return;
  let contactImgs = null, captions = [app.doc?.meta.name || ''];
  const prev = h('canvas', { class: 'print-canvas' });
  const info = h('div', { class: 'print-info' });
  let page = 0;
  const pager = h('div', { class: 'row gap center' });

  const loadContact = async () => {
    if (contactImgs) return;
    const list = app.images.slice(0, 96);
    const b = busy(t('loading_images'));
    contactImgs = [];
    captions = [];
    try {
      for (const [i, it] of list.entries()) {
        b.progress(i / list.length, it.name);
        try { const c = await decodeBytes(await window.prisma.fs.read(it.path), it.name); contactImgs.push(shrink(c, 1200)); captions.push(it.name); } catch { /* ignora ilegíveis */ }
      }
    } finally { b.done(); }
  };
  const shrink = (c, max) => { const k = Math.min(1, max / Math.max(c.width, c.height)); if (k === 1) return c; const s = makeCanvas(c.width * k, c.height * k); ctx2d(s).drawImage(c, 0, 0, s.width, s.height); return s; };

  const draw = async () => {
    const L = LAYOUTS.find((l) => l.id === o.layout);
    if (L?.contact) await loadContact();
    const imgs = L?.contact ? (contactImgs.length ? contactImgs : [img]) : [shrink(img, 1600)];
    const res = composePages(o, imgs, 40, L?.contact ? captions : [app.doc?.meta.name || '']);
    page = Math.min(page, res.pages.length - 1);
    const pc = res.pages[page];
    prev.width = pc.width; prev.height = pc.height;
    prev.getContext('2d').drawImage(pc, 0, 0);
    // Qualidade calculada com a imagem real, não com a prévia reduzida.
    const real = L?.contact ? res.minDpi * 1 : composePages({ ...o }, [img], 10).minDpi;
    const [ql, qc] = quality(real);
    info.innerHTML = '';
    info.append(
      h('span', {}, `${Math.round(res.pg.w)} × ${Math.round(res.pg.h)} mm`),
      h('span', {}, `${res.count} ${t('copies_on_page')}`),
      h('span', { class: `q ${qc}` }, `${t('print_quality')}: ${ql}${isFinite(real) ? ` · ${Math.round(real)} dpi` : ''}`));
    pager.innerHTML = '';
    if (res.pages.length > 1) pager.append(btn('', 'chevronLeft', () => { page = Math.max(0, page - 1); draw(); }, 'ghost sm'), h('span', {}, `${page + 1} / ${res.pages.length}`), btn('', 'chevronRight', () => { page = Math.min(res.pages.length - 1, page + 1); draw(); }, 'ghost sm'));
  };

  const change = (k, v) => { o[k] = v; app.settings.print = { ...app.settings.print, paper: o.paper, layout: o.layout, fit: o.fit, margin: o.margin, orientation: o.orientation, color: o.color, copies: o.copies }; saveSettings(); draw(); };

  const custom = h('div', { class: 'row gap', hidden: o.paper !== 'custom' },
    field(t('width_mm'), h('input', { class: 'num', type: 'number', value: o.customW || 210, onchange: (e) => change('customW', +e.target.value) })),
    field(t('height_mm'), h('input', { class: 'num', type: 'number', value: o.customH || 297, onchange: (e) => change('customH', +e.target.value) })));

  const opts = h('div', { class: 'print-opts' },
    field(t('paper'), select(PAPERS.map((p) => ({ value: p.id, label: t(`paper_${p.id}`) })), o.paper, (v) => { custom.hidden = v !== 'custom'; change('paper', v); })),
    custom,
    field(t('layout'), select(LAYOUTS.map((l) => ({ value: l.id, label: t(`layout_${l.id}`) })), o.layout, (v) => change('layout', v))),
    field(t('fit_mode'), segmented([{ value: 'fit', label: t('fit_fit') }, { value: 'fill', label: t('fit_fill') }, { value: 'actual', label: t('fit_actual') }], o.fit, (v) => change('fit', v))),
    field(t('orientation'), segmented([{ value: 'auto', label: t('auto') }, { value: 'portrait', label: t('portrait') }, { value: 'landscape', label: t('landscape') }], o.orientation, (v) => change('orientation', v))),
    field(t('color_mode'), segmented([{ value: 'color', label: t('cm_color') }, { value: 'gray', label: t('cm_gray') }, { value: 'bw', label: t('cm_bw') }], o.color, (v) => change('color', v))),
    slider({ label: t('margin_mm'), min: 0, max: 30, value: o.margin, onChange: (v) => change('margin', v) }),
    slider({ label: t('print_boost'), min: 0, max: 30, value: o.boost, format: (v) => `+${v}%`, onChange: (v) => change('boost', v) }),
    h('div', { class: 'row gap wrap' },
      toggle(t('cut_marks'), o.marks, (v) => change('marks', v)),
      toggle(t('caption'), o.caption, (v) => change('caption', v))),
    field(t('copies'), h('input', { class: 'num', type: 'number', min: 1, max: 99, value: o.copies || 1, onchange: (e) => change('copies', Math.max(1, +e.target.value)) })));

  const full = async (dpi = 300) => {
    const L = LAYOUTS.find((l) => l.id === o.layout);
    if (L?.contact) await loadContact();
    const imgs = L?.contact ? contactImgs : [img];
    return composePages(o, imgs, dpi, L?.contact ? captions : [app.doc?.meta.name || '']);
  };
  const html = async () => {
    const res = await full(300);
    const urls = [];
    for (const p of res.pages) urls.push(`data:image/png;base64,${b64(await canvasBytes(p, 'image/png'))}`);
    return { html: `<!DOCTYPE html><html><head><meta charset="utf-8"><style>@page{size:${res.pg.w}mm ${res.pg.h}mm;margin:0}html,body{margin:0;padding:0}img{display:block;width:${res.pg.w}mm;height:${res.pg.h}mm;page-break-after:always;break-after:page}img:last-child{page-break-after:auto;break-after:auto}</style></head><body>${urls.map((u) => `<img src="${u}">`).join('')}</body></html>`, res };
  };

  const doPrint = async () => {
    const b = busy(t('preparing_print'));
    try {
      const { html: doc, res } = await html();
      b.done();
      const r = await window.prisma.print.print(doc, { pageSize: { width: res.pg.w, height: res.pg.h }, copies: o.copies || 1, color: o.color === 'color' });
      if (r?.ok) toast(t('sent_to_printer'), 'ok'); else if (r?.reason && r.reason !== 'cancelled') toast(`${t('print_failed')}: ${r.reason}`, 'error');
    } catch (err) { b.done(); toast(String(err.message || err), 'error'); }
  };
  const doPDF = async () => {
    const name = (app.doc?.meta.name || 'imagem').replace(/\.[^.]+$/, '');
    const file = await window.prisma.fs.save({ title: t('save_pdf'), defaultPath: `${name}.pdf`, filters: [{ name: 'PDF', extensions: ['pdf'] }] });
    if (!file) return;
    const b = busy(t('creating_pdf'));
    try {
      const { html: doc, res } = await html();
      await window.prisma.print.pdf(doc, file, { pageSize: { width: res.pg.w, height: res.pg.h } });
      toast(t('saved_to', file), 'ok');
    } catch (err) { toast(String(err.message || err), 'error'); } finally { b.done(); }
  };
  const doImage = async () => {
    const name = (app.doc?.meta.name || 'imagem').replace(/\.[^.]+$/, '');
    const file = await window.prisma.fs.save({ title: t('export_page'), defaultPath: `${name}-${o.paper}.png`, filters: [{ name: 'PNG', extensions: ['png'] }, { name: 'JPEG', extensions: ['jpg'] }, { name: 'TIFF', extensions: ['tiff'] }] });
    if (!file) return;
    const b = busy(t('exporting'));
    try {
      const res = await full(300);
      const ext = file.split('.').pop().toLowerCase();
      for (const [i, p] of res.pages.entries()) {
        const fname = res.pages.length > 1 ? file.replace(/(\.[^.]+)$/, `-${i + 1}$1`) : file;
        await window.prisma.fs.write(fname, await encode(p, ext === 'jpg' || ext === 'jpeg' ? 'jpg' : ext === 'tiff' || ext === 'tif' ? 'tiff' : 'png', { quality: 0.95 }));
      }
      toast(t('saved_to', file), 'ok');
    } catch (err) { toast(String(err.message || err), 'error'); } finally { b.done(); }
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
