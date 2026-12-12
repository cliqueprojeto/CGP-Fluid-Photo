// Gerador de QR Code: 11 tipos de conteúdo (link, Pix, Wi-Fi, contato…),
// módulos e cantos estilizados, cores com degradê, logotipo no centro e
// legenda. Sai como imagem nova, como figurinha sobre a imagem aberta, como
// arquivo (PNG, JPG, WebP, SVG) ou copiado.
import { app, saveSettings } from './state.js';
import { t } from './i18n.js';
import { h, btn, toast, modal, toggle, field, select, segmented, slider } from './ui.js';
import { makeCanvas, ctx2d } from './doc.js';
import { canvasBytes } from './export.js';
import { encodeQR, drawQR, QR_TYPES, QR_DOTS, QR_EYES } from './qr.js';
import { contrast } from './themes.js';

const P = window.prisma;
const DEF = { type: 'url', fields: {}, dots: 'rounded', eyes: 'rounded', fg: '#111111', fg2: '', eyeColor: '', bg: '#ffffff', transparent: false, ecc: 'M', margin: 4, size: 1024, caption: '', captionColor: '#111111', logo: null, logoScale: 22 };

// Monta a imagem final: QR, logotipo (com fundo para não sujar os módulos)
// e a legenda embaixo.
export function renderQR(o) {
  const type = QR_TYPES.find((x) => x.id === o.type) || QR_TYPES[0];
  const text = type.build(o.fields || {});
  if (!text) return { canvas: null, text: '' };
  const ecc = o.logo ? 'H' : o.ecc;
  const qr = encodeQR(text, { ecc });
  const px = o.size;
  const capH = o.caption ? Math.round(px * 0.14) : 0;
  const c = makeCanvas(px, px + capH);
  const x = ctx2d(c);
  if (!o.transparent) { x.fillStyle = o.bg; x.fillRect(0, 0, c.width, c.height); }
  drawQR(x, qr, { px, margin: o.margin, fg: o.fg, fg2: o.fg2, bg: o.transparent ? '' : o.bg, dots: o.dots, eyes: o.eyes, eyeColor: o.eyeColor });
  if (o.logo) {
    const s = px / (qr.size + o.margin * 2);
    const lw = Math.min(qr.size * s * (o.logoScale / 100), qr.size * s * 0.28);
    const k = Math.min(lw / o.logo.width, lw / o.logo.height);
    const w = o.logo.width * k, hh = o.logo.height * k;
    const cx = px / 2, cy = px / 2, pad = s * 0.8;
    x.fillStyle = o.transparent ? '#ffffff' : o.bg;
    x.beginPath(); x.roundRect?.(cx - w / 2 - pad, cy - hh / 2 - pad, w + pad * 2, hh + pad * 2, pad); if (!x.roundRect) x.rect(cx - w / 2 - pad, cy - hh / 2 - pad, w + pad * 2, hh + pad * 2); x.fill();
    x.imageSmoothingQuality = 'high';
    x.drawImage(o.logo, cx - w / 2, cy - hh / 2, w, hh);
  }
  if (o.caption) {
    let fs = capH * 0.48;
    x.font = `800 ${fs}px Inter, "Noto Sans", sans-serif`;
    while (x.measureText(o.caption).width > px * 0.9 && fs > 10) { fs *= 0.92; x.font = `800 ${fs}px Inter, "Noto Sans", sans-serif`; }
    x.fillStyle = o.captionColor; x.textAlign = 'center'; x.textBaseline = 'middle';
    x.fillText(o.caption, px / 2, px + capH * 0.42);
  }
  return { canvas: c, text, qr, ecc };
}

// SVG vetorial (módulos quadrados ou redondos), bom para gráfica.
export function qrSVG(o) {
  const type = QR_TYPES.find((x) => x.id === o.type) || QR_TYPES[0];
  const text = type.build(o.fields || {});
  if (!text) return '';
  const qr = encodeQR(text, { ecc: o.ecc });
  const n = qr.size, m = o.margin, N = n + m * 2;
  const round = o.dots === 'dots' || o.dots === 'rounded';
  let body = '';
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    if (qr.modules[y][x] !== 1) continue;
    body += round ? `<circle cx="${x + m + 0.5}" cy="${y + m + 0.5}" r="0.48"/>` : `<rect x="${x + m}" y="${y + m}" width="1.02" height="1.02"/>`;
  }
  const bg = o.transparent ? '' : `<rect width="${N}" height="${N}" fill="${o.bg}"/>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${N} ${N}" width="${o.size}" height="${o.size}" shape-rendering="${round ? 'geometricPrecision' : 'crispEdges'}">${bg}<g fill="${o.fg}">${body}</g></svg>`;
}

// Aviso de leitura: pouco contraste, fundo transparente ou cores invertidas
// atrapalham leitores de QR.
function warnings(o) {
  const out = [];
  const bg = o.transparent ? '#ffffff' : o.bg;
  if (contrast(o.fg, bg) < 4) out.push(t('qr_warn_contrast'));
  if (o.fg2 && contrast(o.fg2, bg) < 4) out.push(t('qr_warn_gradient'));
  if (!o.transparent && contrast(o.fg, '#000000') > contrast(bg, '#000000')) out.push(t('qr_warn_inverted'));
  if (o.margin < 2) out.push(t('qr_warn_margin'));
  return out;
}

export function openQRGenerator({ onInsert, onOpen } = {}) {
  const o = { ...DEF, ...(app.settings.qr || {}), logo: null };
  o.fields = { ...(app.settings.qr?.fields || {}) };
  const save = () => { const { logo, ...rest } = o; app.settings.qr = rest; saveSettings(); void logo; };
  const preview = h('div', { class: 'qr-preview checker' });
  const info = h('div', { class: 'qr-info small' });
  const fieldsBox = h('div', { class: 'qr-fields' });
  let last = null;
  const draw = () => {
    try {
      const r = renderQR(o);
      last = r;
      if (!r.canvas) { preview.replaceChildren(h('p', { class: 'muted small' }, t('qr_fill'))); info.replaceChildren(); return; }
      const img = h('img', { alt: '' }); img.src = r.canvas.toDataURL('image/png');
      preview.replaceChildren(img);
      const warn = warnings(o);
      info.replaceChildren(
        h('span', {}, `${t('qr_version')} ${r.qr.version} · ${r.qr.size}×${r.qr.size} · ${t('qr_ecc')} ${r.ecc} · ${r.text.length} ${t('qr_chars')}`),
        ...warn.map((w) => h('span', { class: 'bad' }, `⚠ ${w}`)));
    } catch (err) { preview.replaceChildren(h('p', { class: 'bad small' }, String(err.message || err))); }
  };
  const renderFields = () => {
    const type = QR_TYPES.find((x) => x.id === o.type) || QR_TYPES[0];
    fieldsBox.replaceChildren(...type.fields.map(([key, kind]) => {
      const val = o.fields[key] ?? '';
      const set = (v) => { o.fields[key] = v; draw(); save(); };
      if (Array.isArray(kind)) return field(t(`qrf_${key}`), select(kind.map((v) => ({ value: v, label: t(`qrf_${key}_${v}`, v) })), val || kind[0], set));
      if (kind === 'bool') return toggle(t(`qrf_${key}`), !!val, set);
      if (kind === 'area') return field(t(`qrf_${key}`), h('textarea', { class: 'text', rows: 3, value: val, oninput: (e) => set(e.target.value) }));
      return field(t(`qrf_${key}`), h('input', { class: 'text', type: kind === 'url' || kind === 'tel' || kind === 'email' || kind === 'datetime-local' ? kind : 'text', value: val, placeholder: t(`qrf_${key}_ph`, ''), oninput: (e) => set(e.target.value) }));
    }));
  };
  const typeSel = select(QR_TYPES.map((x) => ({ value: x.id, label: t(`qrt_${x.id}`) })), o.type, (v) => { o.type = v; renderFields(); draw(); save(); });
  const chips = (list, key, prefix) => {
    const el = h('div', { class: 'chips' });
    const r = () => el.replaceChildren(...list.map((id) => h('button', { class: `chip ${o[key] === id ? 'on' : ''}`, onclick: () => { o[key] = id; r(); draw(); save(); } }, t(`${prefix}${id}`))));
    r();
    return el;
  };
  const color = (key, allowEmpty = false) => {
    const wrap = h('div', { class: 'row gap' });
    const inp = h('input', { type: 'color', value: o[key] || '#000000', oninput: (e) => { o[key] = e.target.value; draw(); save(); } });
    wrap.append(inp);
    if (allowEmpty) wrap.append(toggle(t('qr_use'), !!o[key], (v) => { o[key] = v ? inp.value : ''; draw(); save(); }));
    return wrap;
  };
  const logoBtn = btn(t('qr_logo_pick'), 'image', async () => {
    const files = await P.fs.open({ title: t('qr_logo_pick') });
    if (!files?.length) return;
    const bytes = await P.fs.read(files[0]);
    const im = new Image(); im.src = URL.createObjectURL(new Blob([bytes])); await im.decode();
    o.logo = im; draw();
  }, 'ghost sm');
  renderFields();
  draw();
  const body = h('div', { class: 'qr-gen' },
    h('div', { class: 'qr-left' }, preview, info),
    h('div', { class: 'qr-right' },
      field(t('qr_type'), typeSel), fieldsBox,
      h('h4', { class: 'qr-h' }, t('qr_style')),
      field(t('qr_dots'), chips(QR_DOTS, 'dots', 'qrd_')),
      field(t('qr_eyes'), chips(QR_EYES, 'eyes', 'qre_')),
      h('div', { class: 'qr-colors' },
        field(t('qr_fg'), color('fg')), field(t('qr_fg2'), color('fg2', true)), field(t('qr_eye_color'), color('eyeColor', true)), field(t('qr_bg'), color('bg'))),
      toggle(t('qr_transparent'), o.transparent, (v) => { o.transparent = v; draw(); save(); }),
      field(t('qr_ecc'), segmented(['L', 'M', 'Q', 'H'].map((v) => ({ value: v, label: v, title: t(`qr_ecc_${v}`) })), o.ecc, (v) => { o.ecc = v; draw(); save(); }, 'sm'), t('qr_ecc_hint')),
      slider({ label: t('qr_margin'), min: 0, max: 8, value: o.margin, reset: 4, onInput: (v) => { o.margin = v; draw(); }, onChange: save }),
      field(t('qr_size'), select([512, 1024, 2048, 4096].map((v) => ({ value: String(v), label: `${v} px` })), String(o.size), (v) => { o.size = +v; draw(); save(); })),
      field(t('qr_caption'), h('input', { class: 'text', value: o.caption, maxlength: 60, placeholder: t('qr_caption_ph'), oninput: (e) => { o.caption = e.target.value; draw(); save(); } })),
      field(t('qr_logo'), h('div', { class: 'row gap' }, logoBtn, btn(t('remove'), 'x', () => { o.logo = null; draw(); }, 'ghost sm')), t('qr_logo_hint'))));
  const fileName = () => `qrcode-${o.type}-${new Date().toISOString().slice(0, 10)}`;
  const saveAs = async (fmt) => {
    if (!last?.canvas) return;
    const ext = fmt;
    const file = await P.fs.save({ title: t('save_as'), defaultPath: `${app.info.pictures}/${fileName()}.${ext}`, filters: [{ name: ext.toUpperCase(), extensions: [ext] }] });
    if (!file) return;
    let bytes;
    if (fmt === 'svg') bytes = new TextEncoder().encode(qrSVG(o));
    else if (fmt === 'jpg') { const c = makeCanvas(last.canvas.width, last.canvas.height); const x = ctx2d(c); x.fillStyle = '#ffffff'; x.fillRect(0, 0, c.width, c.height); x.drawImage(last.canvas, 0, 0); bytes = await canvasBytes(c, 'image/jpeg', 0.95); }
    else bytes = await canvasBytes(last.canvas, fmt === 'webp' ? 'image/webp' : 'image/png', 1);
    await P.fs.write(file, bytes);
    toast(t('saved'), 'ok');
  };
  const m = modal({
    title: t('qr_title'), wide: true, cls: 'qr-modal', body,
    footer: [
      btn('SVG', 'download', () => saveAs('svg'), 'ghost', t('qr_svg_hint')),
      btn('JPG', 'download', () => saveAs('jpg'), 'ghost'),
      btn('PNG', 'download', () => saveAs('png'), 'ghost'),
      btn(t('copy_image'), 'copy', async () => { if (last?.canvas) { await P.clip.writeImage(await canvasBytes(last.canvas)); toast(t('copied_image'), 'ok'); } }, 'ghost'),
      onOpen ? btn(t('qr_open'), 'image', () => { if (last?.canvas) { m.close(); onOpen(last.canvas, fileName()); } }, 'ghost') : null,
      onInsert ? btn(t('qr_insert'), 'plus', () => { if (last?.canvas) { m.close(); onInsert(last.canvas); } }, 'primary') : null,
    ].filter(Boolean),
  });
  return m;
}
