// Pessoas e marcação de rostos com tags (estilo Google Fotos).
// Funciona 100% offline no Desktop e no Android, salvo na biblioteca do usuário.
import * as Lib from './library.js';
import { t, tn } from './i18n.js';
import { h, $, iconEl, iconBtn, btn, modal, field, toast, confirmDialog } from './ui.js';
import { toScreen, toImage } from './stage.js';
import { scaledCanvas, ctx2d } from './doc.js';

const uid = () => Math.random().toString(36).slice(2, 10);

export const listPeople = () => Lib.lib().people;
export const personById = (id) => listPeople().find((p) => p.id === id) || null;
export const facesOf = (path) => (path ? Lib.lib().faces[path] || [] : []);

// Chave de comparação: sem acentos, sem diferença de maiúsculas e espaços repetidos.
// "Família", "familia" e " FAMILIA " são a mesma tag; "Flora  Rodrigues" e "flora rodrigues" a mesma pessoa.
export const tagKey = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase().replace(/\s+/g, ' ').trim();
const tidy = (s) => String(s || '').replace(/\s+/g, ' ').trim();

// Todas as tags já usadas (com a grafia mais usada) e quantas pessoas têm cada uma.
export function allTags() {
  const by = new Map();
  for (const p of listPeople()) for (const tg of p.tags || []) {
    const k = tagKey(tg);
    if (!k) continue;
    const e = by.get(k) || { name: tidy(tg), count: 0, spellings: new Map() };
    e.count++;
    e.spellings.set(tidy(tg), (e.spellings.get(tidy(tg)) || 0) + 1);
    by.set(k, e);
  }
  for (const e of by.values()) e.name = [...e.spellings.entries()].sort((a, b) => b[1] - a[1])[0][0];
  return [...by.entries()].map(([key, e]) => ({ key, name: e.name, count: e.count })).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
}

// Separa, limpa, remove duplicadas (por chave) e reaproveita a grafia já cadastrada.
export function normalizeTags(raw) {
  const list = Array.isArray(raw) ? raw : String(raw || '').split(/[,;#]/);
  const known = new Map(allTags().map((x) => [x.key, x.name]));
  const out = new Map();
  for (const x of list) {
    const v = tidy(x);
    const k = tagKey(v);
    if (!k || out.has(k)) continue;
    out.set(k, known.get(k) || v);
  }
  return [...out.values()].slice(0, 12);
}

export const findPersonByName = (name) => { const k = tagKey(name); return k ? listPeople().find((p) => tagKey(p.name) === k) || null : null; };

// Renomeia (ou junta) uma tag em todas as pessoas. Nome vazio remove a tag.
export function renameTag(oldName, newName) {
  const ok = tagKey(oldName), nn = tidy(newName), nk = tagKey(nn);
  let n = 0;
  for (const p of listPeople()) {
    if (!(p.tags || []).some((tg) => tagKey(tg) === ok)) continue;
    const rest = p.tags.filter((tg) => tagKey(tg) !== ok && (!nk || tagKey(tg) !== nk));
    p.tags = nk ? [...rest, nn] : rest;
    n++;
  }
  if (n) Lib.saveLib();
  return n;
}

// Campo com sugestões enquanto digita. multi=true: várias tags (chips); false: um nome.
// suggestions(): [{ name, count?, hint? }]. Mostra "Criar" quando não existe e avisa grafias parecidas.
export function suggestInput({ value = [], multi = true, placeholder = '', suggestions, onEnter, createLabel } = {}) {
  let items = multi ? normalizeTags(value) : [];
  const root = h('div', { class: `sugg-input ${multi ? 'multi' : 'single'}` });
  const chips = h('div', { class: 'sugg-chips' });
  const input = h('input', { class: 'text sugg-field', placeholder, maxlength: 60, autocomplete: 'off', value: multi ? '' : tidy(value) });
  const pop = h('div', { class: 'sugg-pop', hidden: true, role: 'listbox' });
  let active = -1, shown = [];
  const renderChips = () => chips.replaceChildren(...items.map((tg, i) => h('span', { class: 'chip sm sugg-chip' }, tg,
    h('button', { type: 'button', class: 'sugg-x', title: t('delete'), onclick: () => { items.splice(i, 1); renderChips(); input.focus(); } }, '×'))));
  const add = (name) => {
    const v = tidy(name);
    if (!v) return;
    if (multi) {
      if (!items.some((x) => tagKey(x) === tagKey(v))) items = normalizeTags([...items, v]);
      input.value = '';
      renderChips();
    } else input.value = v;
    close();
  };
  const close = () => { pop.hidden = true; active = -1; };
  const open = () => {
    const q = tagKey(input.value);
    const taken = new Set(items.map(tagKey));
    const all = (suggestions?.() || []).filter((x) => !taken.has(tagKey(x.name)));
    shown = (q ? all.filter((x) => tagKey(x.name).includes(q)).sort((a, b) => (tagKey(a.name).startsWith(q) ? 0 : 1) - (tagKey(b.name).startsWith(q) ? 0 : 1)) : all).slice(0, 8);
    const exact = q && all.some((x) => tagKey(x.name) === q);
    const rows = shown.map((x, i) => h('button', { type: 'button', class: `sugg-opt ${i === active ? 'on' : ''}`, onmousedown: (e) => { e.preventDefault(); add(x.name); } },
      x.icon ? iconEl(x.icon, 14) : null, h('span', { class: 'ellipsis grow' }, x.name), x.count ? h('small', { class: 'muted' }, String(x.count)) : null));
    if (q && !exact && createLabel) rows.push(h('button', { type: 'button', class: 'sugg-opt create', onmousedown: (e) => { e.preventDefault(); add(input.value); } }, iconEl('plus', 14), h('span', { class: 'ellipsis' }, createLabel(tidy(input.value)))));
    pop.replaceChildren(...rows);
    pop.hidden = !rows.length;
  };
  input.addEventListener('input', () => { active = -1; open(); });
  input.addEventListener('focus', open);
  input.addEventListener('blur', () => setTimeout(() => { close(); if (multi && input.value.trim()) add(input.value); }, 120));
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (pop.hidden) open();
      active = Math.max(-1, Math.min(shown.length - 1, active + (e.key === 'ArrowDown' ? 1 : -1)));
      [...pop.children].forEach((c, i) => c.classList.toggle('on', i === active));
    } else if (e.key === 'Enter' || (multi && e.key === ',')) {
      e.preventDefault();
      if (active >= 0 && shown[active]) add(shown[active].name);
      else if (input.value.trim()) add(input.value);
      else if (e.key === 'Enter') onEnter?.();
      if (!multi && e.key === 'Enter' && active < 0) onEnter?.();
    } else if (e.key === 'Escape' && !pop.hidden) { e.stopPropagation(); close(); }
    else if (e.key === 'Backspace' && multi && !input.value && items.length) { items.pop(); renderChips(); }
  });
  renderChips();
  root.append(multi ? chips : null, input, pop);
  root.input = input;
  root.value = () => (multi ? normalizeTags([...items, input.value]) : tidy(input.value));
  root.set = (v) => { if (multi) { items = normalizeTags(v); renderChips(); } else input.value = tidy(v); };
  return root;
}

// Gerenciar tags: renomear (junta grafias diferentes), mesclar e remover em todas as pessoas.
export function openTagManager({ onChange } = {}) {
  const body = h('div', { class: 'col gap tag-mgr' });
  const render = () => {
    const tags = allTags();
    body.replaceChildren(
      h('p', { class: 'muted small' }, t('tagm_hint')),
      tags.length ? h('div', { class: 'tag-mgr-list' }, tags.map((tg) => {
        const inp = h('input', { class: 'text sm', value: tg.name, maxlength: 60 });
        const save = () => {
          const v = tidy(inp.value);
          if (!v || v === tg.name) return;
          const n = renameTag(tg.name, v);
          toast(t('tagm_renamed', tg.name, v, n), 'ok');
          onChange?.(); render();
        };
        inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); save(); } });
        return h('div', { class: 'tag-mgr-row' },
          iconEl('tag', 14), inp,
          h('small', { class: 'muted nowrap' }, tn('ppl_n_people', tg.count)),
          iconBtn('check', t('tagm_rename'), save, 'xs'),
          iconBtn('trash', t('delete'), async () => {
            if (!(await confirmDialog(t('delete'), t('tagm_delete_q', tg.name, tg.count), t('delete'), true))) return;
            renameTag(tg.name, '');
            onChange?.(); render();
          }, 'xs danger'));
      })) : h('div', { class: 'lib-empty' }, iconEl('tag', 26), h('p', {}, t('tagm_empty'))));
  };
  render();
  const m = modal({ title: t('tagm_title'), body, footer: [btn(t('close'), 'check', () => m.close(), 'primary')] });
  return m;
}

export function findOrCreatePerson(name, tags = []) {
  const clean = String(name || '').trim().slice(0, 60);
  if (!clean) return null;
  const existing = findPersonByName(clean);
  const normTags = normalizeTags(tags);
  if (existing) {
    if (normTags.length) {
      existing.tags = [...new Set([...(existing.tags || []), ...normTags])].slice(0, 12);
      Lib.saveLib();
    }
    return existing;
  }
  const person = { id: uid(), name: clean, tags: normTags, coverPath: null, coverBox: null, created: Date.now() };
  listPeople().push(person);
  Lib.saveLib();
  return person;
}

export function updatePerson(id, patch) {
  const p = personById(id);
  if (!p) return null;
  if (patch.name !== undefined) p.name = String(patch.name).trim().slice(0, 60) || p.name;
  if (patch.tags !== undefined) p.tags = normalizeTags(patch.tags);
  if (patch.coverPath !== undefined) p.coverPath = patch.coverPath;
  if (patch.coverBox !== undefined) p.coverBox = patch.coverBox;
  Lib.saveLib();
  return p;
}

export function deletePerson(id) {
  const l = Lib.lib();
  l.people = l.people.filter((p) => p.id !== id);
  for (const [path, list] of Object.entries(l.faces)) {
    const next = list.filter((f) => f.personId !== id);
    if (next.length) l.faces[path] = next;
    else delete l.faces[path];
  }
  Lib.saveLib();
}

export function mergePeople(sourceId, targetId) {
  if (!sourceId || !targetId || sourceId === targetId) return false;
  const src = personById(sourceId);
  const dst = personById(targetId);
  if (!src || !dst) return false;
  const l = Lib.lib();
  dst.tags = [...new Set([...(dst.tags || []), ...(src.tags || [])])].slice(0, 12);
  if (!dst.coverPath && src.coverPath) { dst.coverPath = src.coverPath; dst.coverBox = src.coverBox; }
  for (const list of Object.values(l.faces)) {
    for (const f of list) if (f.personId === sourceId) f.personId = targetId;
  }
  l.people = l.people.filter((p) => p.id !== sourceId);
  Lib.saveLib();
  return true;
}

export function addFace(path, { personId, x, y, w, h: bh }) {
  if (!path || !personId) return null;
  const l = Lib.lib();
  const list = (l.faces[path] ||= []);
  const clamp01 = (v) => Math.max(0, Math.min(1, Number(v) || 0));
  const face = {
    id: uid(),
    personId,
    x: clamp01(x),
    y: clamp01(y),
    w: Math.max(0.03, Math.min(1, Number(w) || 0.16)),
    h: Math.max(0.03, Math.min(1, Number(bh) || 0.16)),
  };
  list.push(face);
  const person = personById(personId);
  if (person && !person.coverPath) {
    person.coverPath = path;
    person.coverBox = { x: face.x, y: face.y, w: face.w, h: face.h };
  }
  Lib.saveLib();
  return face;
}

export function removeFace(path, faceId) {
  const l = Lib.lib();
  const list = l.faces[path];
  if (!list) return;
  const next = list.filter((f) => f.id !== faceId);
  if (next.length) l.faces[path] = next;
  else delete l.faces[path];
  Lib.saveLib();
}

export function pathsOfPerson(personId) {
  const out = [];
  for (const [path, list] of Object.entries(Lib.lib().faces)) {
    if (list.some((f) => f.personId === personId)) out.push(path);
  }
  return out;
}

// ---------- Detecção local de rostos ----------
// Tenta FaceDetector nativo do Chromium; senão, heurística leve em YCbCr.
export async function detectFacesOnCanvas(canvas) {
  if (!canvas || !canvas.width || !canvas.height) return [];
  if (typeof window !== 'undefined' && 'FaceDetector' in window) {
    try {
      const det = new window.FaceDetector({ fastMode: true, maxDetectedFaces: 16 });
      const res = await det.detect(canvas);
      if (res?.length) {
        return res.map((f) => ({
          x: f.boundingBox.x / canvas.width,
          y: f.boundingBox.y / canvas.height,
          w: f.boundingBox.width / canvas.width,
          h: f.boundingBox.height / canvas.height,
        }));
      }
    } catch { /* cai na heurística local */ }
  }
  // Heurística local rápida em 180px: agrupa componentes conexos de pele com proporção facial.
  const sm = scaledCanvas(canvas, 180);
  const w = sm.width, h0 = sm.height;
  const px = ctx2d(sm).getImageData(0, 0, w, h0).data;
  const mask = new Uint8Array(w * h0);
  for (let i = 0; i < w * h0; i++) {
    const o = i * 4;
    const r = px[o], g = px[o + 1], b = px[o + 2];
    const cb = 128 - 0.168736 * r - 0.331264 * g + 0.5 * b;
    const cr = 128 + 0.5 * r - 0.418688 * g - 0.081312 * b;
    if (r > 60 && g > 35 && b > 20 && r > g && r > b && cb >= 77 && cb <= 127 && cr >= 133 && cr <= 173) {
      mask[i] = 1;
    }
  }
  const vis = new Uint8Array(w * h0);
  const boxes = [];
  const q = new Int32Array(w * h0);
  for (let y = 0; y < h0; y++) {
    for (let x = 0; x < w; x++) {
      const idx = y * w + x;
      if (!mask[idx] || vis[idx]) continue;
      let head = 0, tail = 0;
      q[tail++] = idx;
      vis[idx] = 1;
      let minX = x, maxX = x, minY = y, maxY = y, area = 0;
      while (head < tail) {
        const cur = q[head++];
        const cx = cur % w, cy = (cur / w) | 0;
        area++;
        if (cx < minX) minX = cx; if (cx > maxX) maxX = cx;
        if (cy < minY) minY = cy; if (cy > maxY) maxY = cy;
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const nx = cx + dx, ny = cy + dy;
          if (nx < 0 || ny < 0 || nx >= w || ny >= h0) continue;
          const ni = ny * w + nx;
          if (mask[ni] && !vis[ni]) { vis[ni] = 1; q[tail++] = ni; }
        }
      }
      const bw = maxX - minX + 1, bh = maxY - minY + 1;
      const ratio = bw / Math.max(1, bh);
      const frac = area / (w * h0);
      if (frac > 0.006 && frac < 0.38 && ratio > 0.45 && ratio < 1.65 && bw >= 10 && bh >= 12) {
        boxes.push({ x: minX / w, y: minY / h0, w: bw / w, h: Math.min(bh, bw * 1.35) / h0 });
      }
    }
  }
  return boxes.slice(0, 10);
}

// ---------- Diálogo para nomear / editar rosto ----------
export function promptPersonTag({ title, initialName = '', initialTags = [], preview = null } = {}) {
  return new Promise((resolve) => {
    const people = listPeople();
    let done = false;
    const finish = (ok) => {
      if (done) return;
      const nm = nameBox.value();
      if (ok && !nm) { nameBox.input.focus(); return; }
      done = true;
      m.close();
      resolve(ok ? { name: nm, tags: tagsBox.value() } : null);
    };
    const nameBox = suggestInput({
      multi: false, value: initialName, placeholder: t('ppl_name_ph'),
      suggestions: () => people.map((p) => ({ name: p.name, icon: 'user', count: pathsOfPerson(p.id).length })),
      createLabel: (v) => t('ppl_create_person', v),
      onEnter: () => finish(true),
    });
    const tagsBox = suggestInput({
      multi: true, value: initialTags, placeholder: t('ppl_tags_ph'),
      suggestions: () => allTags().map((x) => ({ name: x.name, count: x.count, icon: 'tag' })),
      createLabel: (v) => t('ppl_create_tag', v),
      onEnter: () => finish(true),
    });
    // Ao escolher uma pessoa existente, traz as tags dela (sem duplicar).
    const same = h('small', { class: 'sugg-note', hidden: true });
    const checkSame = () => {
      const p = findPersonByName(nameBox.value());
      same.hidden = !p || tagKey(p.name) === tagKey(initialName);
      if (p) {
        same.textContent = t('ppl_existing_person', p.name);
        if (p.tags?.length && !tagsBox.value().length) tagsBox.set(p.tags);
      }
    };
    nameBox.input.addEventListener('change', checkSame);
    nameBox.input.addEventListener('blur', () => setTimeout(checkSame, 150));
    const m = modal({
      title: title || t('ppl_tag_face'), cls: 'small ppl-prompt',
      body: h('div', { class: 'col gap' },
        preview ? h('div', { class: 'ppl-prompt-face' }, preview) : null,
        field(t('ppl_name'), nameBox), same,
        field(t('ppl_tags'), tagsBox, t('ppl_tags_hint'))),
      footer: [btn(t('cancel'), '', () => finish(false), 'ghost'), btn(t('save'), 'check', () => finish(true), 'primary')],
      onClose: () => finish(false),
    });
    setTimeout(() => { nameBox.input.focus(); nameBox.input.select(); }, 40);
  });
}

// ---------- Overlay de marcação de rostos no visualizador ----------
let pendingBoxes = [];

export function clearFacesOverlay() {
  pendingBoxes = [];
  const el = $('#faces-layer');
  if (el) { el.replaceChildren(); el.hidden = true; }
}

export function renderFacesOverlay(doc, { active, onChange }) {
  const layer = $('#faces-layer');
  if (!layer) return;
  if (!doc || !active || !doc.meta?.path) {
    clearFacesOverlay();
    return;
  }
  const path = doc.meta.path;
  const saved = facesOf(path);
  const wrap = $('#stage-wrap');
  const wr = wrap.getBoundingClientRect();
  const stageEl = $('#stage');
  const sr = stageEl.getBoundingClientRect();
  const offX = sr.left - wr.left;
  const offY = sr.top - wr.top;

  layer.hidden = false;
  layer.replaceChildren();
  const lw = wr.width, lh = wr.height;
  let src = null;
  const faceThumb = (box, size = 56) => {
    try {
      src ||= doc.render();
      const c = document.createElement('canvas');
      c.width = size; c.height = size;
      const g = c.getContext('2d');
      const pad = 0.25;
      const sx = Math.max(0, (box.x - box.w * pad) * src.width), sy = Math.max(0, (box.y - box.h * pad) * src.height);
      const sw = Math.min(src.width - sx, box.w * (1 + pad * 2) * src.width), sh = Math.min(src.height - sy, box.h * (1 + pad * 2) * src.height);
      const side = Math.min(sw, sh);
      g.drawImage(src, sx + (sw - side) / 2, sy + (sh - side) / 2, side, side, 0, 0, size, size);
      c.className = 'face-thumb';
      return c;
    } catch { return iconEl('user', 20); }
  };
  const namePending = async (i) => {
    const bx = pendingBoxes[i];
    if (!bx) return;
    const r = await promptPersonTag({ preview: faceThumb(bx, 96) });
    if (!r) return;
    const np = findOrCreatePerson(r.name, r.tags);
    if (np) {
      addFace(path, { personId: np.id, ...bx });
      pendingBoxes.splice(i, 1);
      toast(t('ppl_tagged', np.name), 'ok');
      onChange?.();
      renderFacesOverlay(doc, { active: true, onChange });
    }
  };

  // Barra flutuante de ações de rostos
  const bar = h('div', { class: 'faces-bar' },
    iconEl('users', 15),
    h('span', { class: 'small' }, t('ppl_click_hint')),
    btn(t('ppl_auto_detect'), 'scan', async () => {
      const found = await detectFacesOnCanvas(doc.render());
      if (!found.length) { toast(t('ppl_no_faces_auto'), 'info'); return; }
      // Filtra caixas que já sobrepõem rostos salvos.
      pendingBoxes = found.filter((b) => !saved.some((s) => Math.hypot((s.x + s.w / 2) - (b.x + b.w / 2), (s.y + s.h / 2) - (b.y + b.h / 2)) < 0.08));
      toast(t('ppl_detected_n', pendingBoxes.length || found.length), 'ok');
      renderFacesOverlay(doc, { active: true, onChange });
    }, 'ghost xs'),
    btn(t('close'), 'x', () => onChange?.('close'), 'ghost xs'));
  // Rostos encontrados e ainda sem nome: lista logo abaixo da barra (nunca atrás de outros painéis).
  const strip = pendingBoxes.length ? h('div', { class: 'faces-strip' },
    h('span', { class: 'small faces-strip-t' }, t('ppl_who_is')),
    pendingBoxes.map((bx, i) => h('button', { class: 'faces-strip-item', type: 'button', title: t('ppl_tag_face'), onclick: (e) => { e.stopPropagation(); namePending(i); } },
      faceThumb(bx, 44), h('b', {}, String(i + 1))))) : null;
  layer.append(h('div', { class: 'faces-top', onclick: (e) => e.stopPropagation() }, bar, strip));

  const placeBox = (box, cls, labelEl, onClick) => {
    const [ax, ay] = toScreen(box.x * doc.width, box.y * doc.height);
    const [bx2, by2] = toScreen((box.x + box.w) * doc.width, (box.y + box.h) * doc.height);
    const p1 = { x: ax, y: ay }, p2 = { x: bx2, y: by2 };
    const left = offX + Math.min(p1.x, p2.x);
    const top = offY + Math.min(p1.y, p2.y);
    const width = Math.max(24, Math.abs(p2.x - p1.x));
    const height = Math.max(24, Math.abs(p2.y - p1.y));
    // Etiqueta sempre dentro da área visível: embaixo do rosto, ou em cima quando não cabe.
    if (labelEl) {
      if (top + height + 30 > lh) labelEl.classList.add('above');
      const cx = left + width / 2;
      if (cx < 90) labelEl.classList.add('left');
      else if (cx > lw - 90) labelEl.classList.add('right');
    }
    return h('div', {
      class: `face-box ${cls}`,
      style: { left: `${left}px`, top: `${top}px`, width: `${width}px`, height: `${height}px` },
      onclick: (e) => { e.stopPropagation(); onClick?.(); },
    }, labelEl);
  };

  // Rostos salvos
  for (const fc of saved) {
    const p = personById(fc.personId);
    const tag = h('div', { class: 'face-tag' },
      h('span', {}, p ? p.name : '?'),
      p?.tags?.length ? h('small', {}, ` · ${p.tags[0]}`) : null,
      h('button', {
        class: 'face-del', title: t('delete'),
        onclick: (e) => { e.stopPropagation(); removeFace(path, fc.id); onChange?.(); renderFacesOverlay(doc, { active: true, onChange }); },
      }, '×'));
    layer.append(placeBox(fc, 'saved', tag, async () => {
      const r = await promptPersonTag({ title: t('ppl_edit_tag'), initialName: p?.name || '', initialTags: p?.tags || [], preview: faceThumb(fc, 96) });
      if (!r) return;
      const np = findOrCreatePerson(r.name, r.tags);
      if (np) {
        fc.personId = np.id;
        Lib.saveLib();
        onChange?.();
        renderFacesOverlay(doc, { active: true, onChange });
      }
    }));
  }

  // Rostos detectados ainda sem nome
  for (let i = 0; i < pendingBoxes.length; i++) {
    const bx = pendingBoxes[i];
    const tag = h('div', { class: 'face-tag pending' }, h('b', {}, String(i + 1)), t('ppl_who_is'));
    layer.append(placeBox(bx, 'pending', tag, () => namePending(i)));
  }

  // Clique direto na foto cria marcação manual de rosto
  layer.onclick = async (e) => {
    if (e.target !== layer) return;
    const [ptx, pty] = toImage(e.clientX - sr.left, e.clientY - sr.top);
    const pt = { x: ptx, y: pty };
    if (pt.x < 0 || pt.y < 0 || pt.x > doc.width || pt.y > doc.height) return;
    const boxSize = Math.min(doc.width, doc.height) * 0.18;
    const bx = {
      x: Math.max(0, (pt.x - boxSize / 2) / doc.width),
      y: Math.max(0, (pt.y - boxSize / 2) / doc.height),
      w: Math.min(1, boxSize / doc.width),
      h: Math.min(1, boxSize / doc.height),
    };
    const r = await promptPersonTag({ preview: faceThumb(bx, 96) });
    if (!r) return;
    const np = findOrCreatePerson(r.name, r.tags);
    if (np) {
      addFace(path, { personId: np.id, ...bx });
      toast(t('ppl_tagged', np.name), 'ok');
      onChange?.();
      renderFacesOverlay(doc, { active: true, onChange });
    }
  };
}

// ---------- Galeria de Pessoas (estilo Google Fotos) ----------
let peopleSearch = '';

export function renderPeopleView(allItems, { thumbImg, onPickPerson, onRefresh }) {
  const byPath = new Map(allItems.map((it) => [it.path, it]));
  const all = listPeople();
  const q = peopleSearch.trim().toLocaleLowerCase();
  const list = all.filter((p) => !q || p.name.toLocaleLowerCase().includes(q) || (p.tags || []).some((tg) => tg.toLocaleLowerCase().includes(q)));

  const search = h('input', {
    class: 'text sm', type: 'search', value: peopleSearch, placeholder: t('ppl_search_ph'),
    oninput: (e) => { peopleSearch = e.target.value; onRefresh(); },
  });

  const bar = h('div', { class: 'row gap wrap ppl-bar' },
    search,
    h('span', { class: 'grow' }),
    btn(t('tagm_title'), 'tag', () => openTagManager({ onChange: onRefresh }), 'ghost sm'),
    btn(t('ppl_new_person'), 'plus', async () => {
      const r = await promptPersonTag({ title: t('ppl_new_person') });
      if (!r) return;
      findOrCreatePerson(r.name, r.tags);
      onRefresh();
    }, 'primary sm'));

  if (!list.length) {
    return h('div', { class: 'people-view' }, bar,
      h('div', { class: 'lib-empty' }, iconEl('users', 30), h('p', {}, all.length ? t('no_results') : t('ppl_empty_hint'))));
  }

  const grid = h('div', { class: 'people-grid' }, list.map((p) => {
    const paths = pathsOfPerson(p.id);
    const coverItem = (p.coverPath && byPath.get(p.coverPath)) || paths.map((x) => byPath.get(x)).find(Boolean) || null;
    const avatar = h('div', { class: 'ppl-avatar' },
      coverItem ? (() => {
        const img = thumbImg(coverItem);
        if (p.coverBox) {
          const cx = Math.round((p.coverBox.x + p.coverBox.w / 2) * 100);
          const cy = Math.round((p.coverBox.y + p.coverBox.h / 2) * 100);
          img.style.objectPosition = `${cx}% ${cy}%`;
        }
        return img;
      })() : iconEl('user', 34));

    return h('div', { class: 'ppl-card', onclick: () => onPickPerson(p) },
      avatar,
      h('b', { class: 'ppl-name', title: p.name }, p.name),
      h('small', { class: 'muted' }, tn('n_images', paths.length)),
      p.tags?.length ? h('div', { class: 'ppl-tags' }, p.tags.slice(0, 3).map((tg) => h('span', { class: 'chip xs', title: tg }, tg))) : null,
      h('div', { class: 'ppl-acts', onclick: (e) => e.stopPropagation() },
        iconBtn('pen', t('ppl_edit_tag'), async () => {
          const r = await promptPersonTag({ title: t('ppl_edit_tag'), initialName: p.name, initialTags: p.tags });
          if (!r) return;
          updatePerson(p.id, r);
          onRefresh();
        }, 'xs'),
        all.length > 1 ? iconBtn('users', t('ppl_merge'), async () => {
          const others = all.filter((o) => o.id !== p.id);
          const sel = h('select', { class: 'sel' }, others.map((o) => h('option', { value: o.id }, o.name)));
          const m = modal({
            title: t('ppl_merge'),
            body: h('div', { class: 'col gap' }, h('p', { class: 'muted small' }, t('ppl_merge_hint', p.name)), sel),
            footer: [btn(t('cancel'), '', () => m.close(), 'ghost'), btn(t('ppl_merge'), 'check', () => { mergePeople(p.id, sel.value); m.close(); toast(t('ppl_merged'), 'ok'); onRefresh(); }, 'primary')],
          });
        }, 'xs') : null,
        iconBtn('trash', t('delete'), async () => {
          if (await confirmDialog(t('delete'), t('ppl_delete_q', p.name), t('delete'), true)) {
            deletePerson(p.id);
            onRefresh();
          }
        }, 'xs danger')));
  }));

  return h('div', { class: 'people-view' }, bar, grid);
}
