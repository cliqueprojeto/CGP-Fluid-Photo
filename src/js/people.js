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

export function normalizeTags(raw) {
  if (Array.isArray(raw)) return [...new Set(raw.map((x) => String(x || '').trim()).filter(Boolean))].slice(0, 12);
  return [...new Set(String(raw || '').split(/[,;#]/).map((x) => x.trim()).filter(Boolean))].slice(0, 12);
}

export function findOrCreatePerson(name, tags = []) {
  const clean = String(name || '').trim().slice(0, 60);
  if (!clean) return null;
  const low = clean.toLocaleLowerCase();
  const existing = listPeople().find((p) => p.name.toLocaleLowerCase() === low);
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
export function promptPersonTag({ title, initialName = '', initialTags = [] } = {}) {
  return new Promise((resolve) => {
    const people = listPeople();
    const nameInput = h('input', {
      class: 'text', value: initialName, maxlength: 60,
      placeholder: t('ppl_name_ph'), list: 'gcp-people-datalist',
    });
    const tagsInput = h('input', {
      class: 'text', value: (initialTags || []).join(', '), maxlength: 140,
      placeholder: t('ppl_tags_ph'),
    });
    const dl = h('datalist', { id: 'gcp-people-datalist' }, people.map((p) => h('option', { value: p.name })));
    const quick = people.length ? h('div', { class: 'chips wrap' }, people.slice(0, 12).map((p) =>
      h('button', {
        class: 'chip sm', type: 'button',
        onclick: () => { nameInput.value = p.name; if (p.tags?.length && !tagsInput.value.trim()) tagsInput.value = p.tags.join(', '); finish(true); },
      }, iconEl('user', 13), p.name))) : null;

    let done = false;
    const finish = (ok) => {
      if (done) return;
      const nm = nameInput.value.trim();
      if (ok && !nm) { nameInput.focus(); return; }
      done = true;
      m.close();
      resolve(ok ? { name: nm, tags: normalizeTags(tagsInput.value) } : null);
    };
    const m = modal({
      title: title || t('ppl_tag_face'),
      body: h('div', { class: 'col gap' },
        dl,
        field(t('ppl_name'), nameInput),
        field(t('ppl_tags'), tagsInput, t('ppl_tags_hint')),
        quick ? h('div', { class: 'col gap-sm' }, h('small', { class: 'muted' }, t('ppl_existing')), quick) : null),
      footer: [btn(t('cancel'), '', () => finish(false), 'ghost'), btn(t('save'), 'check', () => finish(true), 'primary')],
      onClose: () => finish(false),
    });
    nameInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); finish(true); } });
    tagsInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); finish(true); } });
    setTimeout(() => { nameInput.focus(); nameInput.select(); }, 30);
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
  layer.append(bar);

  const placeBox = (box, cls, labelEl, onClick) => {
    const p1 = toScreen(box.x * doc.width, box.y * doc.height);
    const p2 = toScreen((box.x + box.w) * doc.width, (box.y + box.h) * doc.height);
    const left = offX + Math.min(p1.x, p2.x);
    const top = offY + Math.min(p1.y, p2.y);
    const width = Math.max(24, Math.abs(p2.x - p1.x));
    const height = Math.max(24, Math.abs(p2.y - p1.y));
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
      const r = await promptPersonTag({ title: t('ppl_edit_tag'), initialName: p?.name || '', initialTags: p?.tags || [] });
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
    const tag = h('div', { class: 'face-tag pending' }, t('ppl_who_is'));
    layer.append(placeBox(bx, 'pending', tag, async () => {
      const r = await promptPersonTag();
      if (!r) return;
      const np = findOrCreatePerson(r.name, r.tags);
      if (np) {
        addFace(path, { personId: np.id, ...bx });
        pendingBoxes.splice(i, 1);
        toast(t('ppl_tagged', np.name), 'ok');
        onChange?.();
        renderFacesOverlay(doc, { active: true, onChange });
      }
    }));
  }

  // Clique direto na foto cria marcação manual de rosto
  layer.onclick = async (e) => {
    if (e.target !== layer) return;
    const pt = toImage(e.clientX - sr.left, e.clientY - sr.top);
    if (pt.x < 0 || pt.y < 0 || pt.x > doc.width || pt.y > doc.height) return;
    const boxSize = Math.min(doc.width, doc.height) * 0.18;
    const bx = {
      x: Math.max(0, (pt.x - boxSize / 2) / doc.width),
      y: Math.max(0, (pt.y - boxSize / 2) / doc.height),
      w: Math.min(1, boxSize / doc.width),
      h: Math.min(1, boxSize / doc.height),
    };
    const r = await promptPersonTag();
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
      h('b', { class: 'ellipsis' }, p.name),
      h('small', { class: 'muted' }, tn('n_images', paths.length)),
      p.tags?.length ? h('div', { class: 'ppl-tags' }, p.tags.slice(0, 3).map((tg) => h('span', { class: 'chip xs' }, tg))) : null,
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
