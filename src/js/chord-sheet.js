// Cifras: dicionário com variações (destro/canhoto), editor em janela ampla com prévia,
// impressão e PDF com dicionário e ajuste de página.
import { CHORD_DB, CHORD_RE, isChordLine } from './audio-meta.js';
import { chordVoicings, chordDiagram } from './chord-engine.js';
import { t } from './i18n.js';
import { h, modal, btn, iconBtn, iconEl, select, field, toggle, toast, segmented } from './ui.js';

const FLAT = { Db: 'C#', Eb: 'D#', Gb: 'F#', Ab: 'G#', Bb: 'A#' };
const LEFTY_KEY = 'gcp-chord-lefty';
export const isLefty = () => localStorage.getItem(LEFTY_KEY) === '1';
export const setLefty = (v) => localStorage.setItem(LEFTY_KEY, v ? '1' : '0');

// Todas as posições de um acorde: a forma clássica do dicionário primeiro, depois as calculadas.
export function chordShapes(name) {
  const base = String(name || '').trim();
  const m = /^([A-G](?:#|b)?)(.*)$/.exec(base);
  const list = [];
  if (m) {
    const key = (FLAT[m[1]] || m[1]) + m[2];
    if (CHORD_DB[key]) list.push({ frets: CHORD_DB[key] });
  }
  for (const v of chordVoicings(base, { max: 12 })) {
    if (!list.some((x) => x.frets.join() === v.frets.join())) list.push({ frets: v.frets });
  }
  return list;
}

// Variação escolhida para este acorde nesta cifra (fica salva junto da cifra).
export function chosenIndex(db, path, name) {
  return Number(db?.chordShapes?.[path]?.[name]) || 0;
}
export function diagramFor(name, { db, path, lefty = isLefty(), index, counter = true } = {}) {
  const shapes = chordShapes(name);
  if (!shapes.length) return '';
  const i = Math.min(shapes.length - 1, index ?? chosenIndex(db, path, name));
  return chordDiagram(name, { frets: shapes[i].frets, lefty, index: i, total: counter ? shapes.length : 0 });
}

export function usedChords(text) {
  const used = [];
  for (const line of String(text || '').split(/\r?\n/)) {
    if (!isChordLine(line)) continue;
    CHORD_RE.lastIndex = 0;
    let mm;
    while ((mm = CHORD_RE.exec(line))) if (!used.includes(mm[1])) used.push(mm[1]);
  }
  return used;
}

// Janela do acorde: navega pelas variações, troca destro/canhoto e salva a escolha na cifra.
// Prévia ao passar o mouse: cartão flutuante com o diagrama (clique abre o dicionário completo).
let hoverCard = null, hoverTimer = 0;
export function hideChordHover() {
  clearTimeout(hoverTimer);
  hoverCard?.remove();
  hoverCard = null;
}
export function bindChordHover(el, name, { db, path } = {}) {
  el.addEventListener('mouseenter', () => {
    clearTimeout(hoverTimer);
    hoverTimer = setTimeout(() => {
      hideChordHover();
      const shapes = chordShapes(name);
      const card = h('div', { class: 'cd-hover', role: 'tooltip' },
        h('div', { class: 'cd-hover-head' }, h('b', {}, name), shapes.length > 1 ? h('small', { class: 'muted' }, `${t('cd_variation')} ${chosenIndex(db, path, name) + 1}/${shapes.length}`) : null),
        shapes.length ? h('div', { class: 'cd-hover-dia', html: diagramFor(name, { db, path, counter: false }) }) : h('p', { class: 'muted small' }, t('mus_chord_unknown', name)),
        h('small', { class: 'muted' }, t('mus_chord_click')));
      document.body.append(card);
      hoverCard = card;
      const r = el.getBoundingClientRect();
      const c = card.getBoundingClientRect();
      let x = r.left + r.width / 2 - c.width / 2;
      let y = r.top - c.height - 8;
      if (y < 8) y = r.bottom + 8;
      x = Math.max(8, Math.min(window.innerWidth - c.width - 8, x));
      card.style.left = `${x}px`;
      card.style.top = `${y}px`;
    }, 180);
  });
  el.addEventListener('mouseleave', hideChordHover);
  el.addEventListener('mousedown', hideChordHover);
}

export function openChordPopover(name, { db, path, save, onChange } = {}) {
  const shapes = chordShapes(name);
  let idx = chosenIndex(db, path, name);
  let lefty = isLefty();
  const big = h('div', { class: 'cd-big' });
  const grid = h('div', { class: 'cd-grid' });
  const info = h('small', { class: 'muted' });
  const render = () => {
    if (!shapes.length) { big.replaceChildren(h('p', { class: 'muted' }, t('mus_chord_unknown', name))); return; }
    idx = Math.max(0, Math.min(shapes.length - 1, idx));
    big.innerHTML = chordDiagram(name, { frets: shapes[idx].frets, lefty, index: idx, total: shapes.length });
    info.textContent = `${t('cd_variation')} ${idx + 1}/${shapes.length} · ${shapes[idx].frets.map((f) => (f < 0 ? 'x' : f)).join(' ')}`;
    grid.replaceChildren(...shapes.map((s, i) => h('button', { type: 'button', class: `cd-mini ${i === idx ? 'on' : ''}`, html: chordDiagram(name, { frets: s.frets, lefty }), onclick: () => { idx = i; render(); } })));
  };
  const keep = () => {
    if (!db || !path) return;
    db.chordShapes ||= {};
    db.chordShapes[path] ||= {};
    if (idx) db.chordShapes[path][name] = idx; else delete db.chordShapes[path][name];
    save?.();
    onChange?.();
    toast(t('cd_saved', name), 'ok');
    md.close();
  };
  const md = modal({
    title: `${t('mus_chord_dict')} · ${name}`,
    cls: 'cd-modal',
    body: h('div', { class: 'col gap center' },
      h('div', { class: 'row gap center' },
        iconBtn('chevronLeft', t('cd_prev'), () => { idx = (idx - 1 + shapes.length) % shapes.length; render(); }),
        big,
        iconBtn('chevronRight', t('cd_next'), () => { idx = (idx + 1) % shapes.length; render(); })),
      info,
      toggle(t('cd_lefty'), lefty, (v) => { lefty = v; setLefty(v); render(); onChange?.(); }, t('cd_lefty_hint')),
      shapes.length > 1 ? h('small', { class: 'muted upper' }, t('cd_all_variations')) : null,
      grid),
    footer: db && path && shapes.length ? [btn(t('cancel'), '', () => md.close(), 'ghost'), btn(t('cd_use'), 'check', keep, 'primary')] : undefined,
  });
  render();
}

// Editor de cifra em janela ampla: texto à esquerda, prévia ao vivo à direita.
export function openChordEditorWindow({ title, text, onSave, renderPreview }) {
  const ta = h('textarea', { class: 'text mono cse-text', spellcheck: 'false', placeholder: t('mus_cifra_ph') });
  ta.value = text || '';
  const prev = h('div', { class: 'cse-prev' });
  let timer = 0;
  const upd = () => { clearTimeout(timer); timer = setTimeout(() => prev.replaceChildren(renderPreview(ta.value)), 120); };
  ta.addEventListener('input', upd);
  ta.addEventListener('keydown', (e) => {
    if (e.key === 'Tab') { e.preventDefault(); const s = ta.selectionStart; ta.setRangeText('  ', s, ta.selectionEnd, 'end'); upd(); }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); doSave(); }
  });
  const shift = (semis) => {
    import('./audio-meta.js').then((A) => { ta.value = A.transposeChordSheet(ta.value, semis); upd(); });
  };
  const doSave = () => { onSave(ta.value); md.close(); };
  const md = modal({
    title: title || t('mus_paste_cifra'),
    wide: true,
    cls: 'cse-modal',
    body: h('div', { class: 'col gap cse' },
      h('div', { class: 'row gap-sm wrap' },
        h('small', { class: 'muted grow' }, t('mus_cifra_hint')),
        btn('−½', '', () => shift(-1), 'ghost xs', t('cse_tone_down')),
        btn('+½', '', () => shift(1), 'ghost xs', t('cse_tone_up')),
        btn(t('tun_title'), 'activity', () => import('./tuner.js').then((T) => T.openTuner()), 'ghost xs', t('tun_hint_short')),
        btn(t('cse_clean'), 'zap', () => { ta.value = ta.value.replace(/\t/g, '    ').replace(/[  ]+$/gm, '').replace(/\n{3,}/g, '\n\n').trim(); upd(); }, 'ghost xs')),
      h('div', { class: 'cse-split' }, ta, prev)),
    footer: [btn(t('cancel'), '', () => md.close(), 'ghost'), btn(t('save'), 'check', doSave, 'primary')],
  });
  upd();
  setTimeout(() => ta.focus(), 50);
  return md;
}

// ---------- Impressão / PDF ----------
const PAPERS = { A4: [210, 297], A5: [148, 210], A3: [297, 420], Letter: [215.9, 279.4], Legal: [215.9, 355.6], Tabloid: [279.4, 431.8] };
const PRINT_KEY = 'gcp-chord-print';
const esc = (s) => String(s).replace(/[<>&"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[c]));

export function chordPrintHTML({ title, artist, key, text, chords, db, path, lefty, o }) {
  const [pw0, ph0] = PAPERS[o.paper] || PAPERS.A4;
  const land = o.orient === 'landscape';
  const pw = land ? ph0 : pw0, ph = land ? pw0 : ph0;
  const m = Number(o.margin) || 0;
  const accent = o.color ? '#c2185b' : '#000';
  const lines = String(text || '').split(/\r?\n/).map((line) => {
    if (!line.trim()) return '<div class="l">&nbsp;</div>';
    if (isChordLine(line)) return `<div class="l c">${esc(line)}</div>`;
    if (/^\s*\[.*\]\s*$/.test(line)) return `<div class="l s">${esc(line.trim())}</div>`;
    return `<div class="l">${esc(line)}</div>`;
  }).join('');
  const dict = o.dict !== 'none' && chords.length ? `<div class="dict">${chords.map((c) => `<div class="dc">${diagramFor(c, { db, path, lefty, counter: false })}</div>`).join('')}</div>` : '';
  const head = `<header><h1>${esc(title || '')}</h1>${artist ? `<h2>${esc(artist)}</h2>` : ''}${key ? `<div class="key">${esc(t('cp_key'))}: <b>${esc(key)}</b>${lefty ? ` · ${esc(t('cd_lefty'))}` : ''}</div>` : ''}</header>`;
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${esc(title || "Cifra")}${artist ? ` — ${esc(artist)}` : ""}</title><style>
@page { size: ${pw}mm ${ph}mm; margin: 0; }
html, body { margin: 0; padding: 0; background: #fff; color: #111; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
.page { box-sizing: border-box; width: ${pw}mm; min-height: ${ph}mm; padding: ${m}mm; font-family: "Segoe UI", Inter, Helvetica, Arial, sans-serif; }
.fit { transform-origin: 0 0; }
header { border-bottom: 2px solid ${accent}; padding-bottom: 2mm; margin-bottom: 3mm; }
h1 { font-size: ${Math.round(o.font * 1.7)}px; margin: 0; } h2 { font-size: ${Math.round(o.font * 1.1)}px; margin: 1mm 0 0; font-weight: 500; color: #444; }
.key { font-size: ${o.font}px; margin-top: 1mm; color: #333; }
.dict { display: flex; flex-wrap: wrap; gap: 2mm 3mm; margin: 0 0 4mm; padding: 2mm; border: 1px solid #ddd; border-radius: 3mm; break-inside: avoid; color: #111; --accent: ${accent}; }
.dict.bottom { margin: 4mm 0 0; }
.dc svg { width: ${o.dictSize}mm; height: auto; display: block; }
.sheet { font-family: "DejaVu Sans Mono", Menlo, Consolas, "Courier New", monospace; font-size: ${o.font}px; line-height: 1.32; white-space: pre; column-count: ${o.cols}; column-gap: 8mm; column-rule: ${o.cols > 1 ? '1px solid #e5e5e5' : 'none'}; }
.l { break-inside: avoid; } .l.c { color: ${accent}; font-weight: 700; } .l.s { font-weight: 700; margin-top: 1.5mm; font-family: inherit; }
footer { margin-top: 4mm; font-size: 9px; color: #888; text-align: right; }
</style></head><body><div class="page"><div class="fit" id="fit">${head}${o.dict === 'top' ? dict : ''}<div class="sheet">${lines}</div>${o.dict === 'bottom' ? dict.replace('class="dict"', 'class="dict bottom"') : ''}<footer>GCP-Fluid Mídia</footer></div></div>
<script>
(function(){ var fit=${o.fit ? 'true' : 'false'}; if(!fit) return; var el=document.getElementById('fit'); var mm=96/25.4;
 var availH=(${ph}-${2 * m})*mm, availW=(${pw}-${2 * m})*mm; var hh=el.scrollHeight, ww=el.scrollWidth;
 var k=Math.min(1, availH/hh, availW/ww); if(k<1){ el.style.transform='scale('+k+')'; el.style.width=(100/k)+'%'; document.querySelector('.page').style.height='${ph}mm'; document.querySelector('.page').style.overflow='hidden'; } })();
</script></body></html>`;
}

export function openChordPrint({ title, artist, key, text, db, path }) {
  const P = window.prisma;
  const saved = (() => { try { return JSON.parse(localStorage.getItem(PRINT_KEY) || '{}'); } catch { return {}; } })();
  const o = { paper: 'A4', orient: 'portrait', margin: 12, font: 13, cols: 1, dict: 'top', dictSize: 20, fit: false, color: true, ...saved };
  const chords = usedChords(text);
  const frame = h('iframe', { class: 'cp-frame', sandbox: 'allow-scripts allow-same-origin', scrolling: 'no' });
  frame.addEventListener('load', () => { try { const d = frame.contentDocument; d.documentElement.style.overflow = 'hidden'; const hh = Math.max(d.documentElement.scrollHeight, d.body.scrollHeight); frame.style.height = `${hh}px`; } catch { /* prévia */ } });
  let lefty = isLefty();
  const html = () => chordPrintHTML({ title, artist, key, text, chords, db, path, lefty, o });
  const refresh = () => {
    localStorage.setItem(PRINT_KEY, JSON.stringify(o));
    frame.srcdoc = html();
    const [pw0, ph0] = PAPERS[o.paper] || PAPERS.A4;
    const land = o.orient === 'landscape';
    const wmm = land ? ph0 : pw0, hmm = land ? pw0 : ph0;
    frame.style.width = `${wmm}mm`;
    frame.style.minHeight = `${hmm}mm`;
    // Mostra a folha inteira na prévia, na proporção real do papel.
    requestAnimationFrame(() => {
      const box = frame.parentElement?.getBoundingClientRect();
      const px = wmm * 96 / 25.4, py = hmm * 96 / 25.4;
      const k = box && box.width ? Math.min((box.width - 28) / px, (Math.min(window.innerHeight * 0.72, 900) - 28) / py) : 0.6;
      frame.style.zoom = String(Math.max(0.2, Math.min(1, k)));
    });
  };
  const pageSize = () => { const [a, b] = PAPERS[o.paper] || PAPERS.A4; return o.orient === 'landscape' ? { width: b, height: a } : { width: a, height: b }; };
  const num = (label, k, min, max, stepv = 1) => field(label, h('input', { class: 'text', type: 'number', min, max, step: stepv, value: o[k], onchange: (e) => { o[k] = Math.max(min, Math.min(max, Number(e.target.value) || min)); refresh(); } }));
  const doPrint = async () => {
    if (!P?.print?.print) { const w = window.open('', '_blank'); if (w) { w.document.write(html()); w.document.close(); w.print(); } return; }
    const r = await P.print.print(html(), { pageSize: pageSize(), color: o.color });
    if (r && r.ok === false && r.reason && r.reason !== 'cancelled') toast(r.reason, 'error');
  };
  const doPdf = async () => {
    const def = `${(title || 'cifra').replace(/[<>:"/\\|?*]/g, '_')} - cifra.pdf`;
    const file = await P.fs.save({ title: t('cp_pdf'), defaultPath: def, filters: [{ name: 'PDF', extensions: ['pdf'] }] });
    if (!file) return;
    await P.print.pdf(html(), file, { pageSize: pageSize() });
    toast(t('cp_pdf_done'), 'ok', 5000);
  };
  const side = h('div', { class: 'col gap cp-side' },
    field(t('cp_paper'), select(Object.keys(PAPERS).map((k) => ({ value: k, label: k === 'Letter' ? t('cp_letter') : k === 'Legal' ? t('cp_legal') : k })), o.paper, (v) => { o.paper = v; refresh(); })),
    field(t('cp_orient'), segmented([{ value: 'portrait', label: t('cp_portrait') }, { value: 'landscape', label: t('cp_landscape') }], o.orient, (v) => { o.orient = v; refresh(); }, 'sm')),
    h('div', { class: 'cv-grid' }, num(t('cp_margin'), 'margin', 0, 40), num(t('cp_font'), 'font', 8, 28)),
    field(t('cp_cols'), segmented([{ value: 1, label: '1' }, { value: 2, label: '2' }, { value: 3, label: '3' }], o.cols, (v) => { o.cols = v; refresh(); }, 'sm')),
    field(t('cp_dict'), select([{ value: 'top', label: t('cp_dict_top') }, { value: 'bottom', label: t('cp_dict_bottom') }, { value: 'none', label: t('cp_dict_none') }], o.dict, (v) => { o.dict = v; refresh(); })),
    num(t('cp_dict_size'), 'dictSize', 12, 40),
    toggle(t('cp_fit'), o.fit, (v) => { o.fit = v; refresh(); }, t('cp_fit_hint')),
    toggle(t('cd_lefty'), lefty, (v) => { lefty = v; setLefty(v); refresh(); }),
    toggle(t('cp_color'), o.color, (v) => { o.color = v; refresh(); }),
    h('div', { class: 'row gap-sm wrap' },
      btn(t('cp_print'), 'printer', doPrint, 'primary'),
      P?.print?.pdf ? btn(t('cp_pdf'), 'download', doPdf, 'ghost') : null));
  modal({ title: t('cp_title'), kicker: 'GCP-Fluid Mídia', wide: true, cls: 'cp-modal', body: h('div', { class: 'cp-wrap' }, side, h('div', { class: 'cp-preview' }, frame)) });
  refresh();
}
