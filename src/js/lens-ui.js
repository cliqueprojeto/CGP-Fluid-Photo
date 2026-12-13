// Seção Correções de lente (Revelação): perfil da câmera e da lente (lista
// real, detecção pelos dados da foto, importação de .xml/.lcp) e ajustes à mão.
import { app, emit, saveSettings } from './state.js';
import { t } from './i18n.js';
import { h, iconEl, btn, slider, select, toggle, field, toast, showError } from './ui.js';
import { requestRender } from './stage.js';
import { devDefaults } from './develop.js';
import { LENS_DEFAULTS, lensDB, makers, findCamera, findLens, bestCalibration, profileOf, compatibleMounts, parseLensfunXML, parseLCP, searchProfiles, parseLensfunCameras, mergeOnline } from './lens.js';

let db = null, loading = null, sliding = false, lensRaf = 0;
const ui = { camMaker: '', lensMaker: '', onlyCompat: true, q: '', updating: false };
const getDB = async () => mergeOnline(db ||= await lensDB(), app.settings.lensOnline);

const doc = () => app.doc;
const L = () => ({ ...LENS_DEFAULTS, ...(doc().adjust.dev?.lens || {}) });
function set(patch, label = 'lens', rer = false) {
  const d = doc();
  if (!sliding) d.checkpoint(label);
  const dev = (d.adjust.dev ||= devDefaults());
  dev.lens = { ...L(), ...patch };
  d.adjust = { ...d.adjust, dev: { ...dev } };
  d.touch();
  if (sliding) {
    if (!lensRaf) lensRaf = requestAnimationFrame(() => { lensRaf = 0; requestRender(); });
  } else {
    requestRender();
    emit('doc-changed');
  }
  if (rer) app.hooks.renderPanel?.();
}
function slideLens(patch, label) {
  if (!sliding) {
    doc().checkpoint(label);
    sliding = true;
    app.sliding = true;
  }
  set(patch, label);
}
function endLensSlide() {
  sliding = false;
  app.sliding = false;
  if (lensRaf) { cancelAnimationFrame(lensRaf); lensRaf = 0; }
  requestRender();
  emit('doc-changed');
}

// Câmera, lente, focal e abertura a partir dos dados da foto.
export async function autoLens({ quiet = false } = {}) {
  const d = doc();
  const ex = d.meta.exif || {};
  await getDB();
  const cam = findCamera(db, ex.Make, ex.Model || ex.UniqueCameraModel);
  const lens0 = findLens(db, ex.LensModel, cam, ex.FocalLength);
  if (!lens0) {
    if (!quiet) toast(ex.Model ? t('lens_not_found', [ex.Model, ex.LensModel].filter(Boolean).join(' + ')) : t('lens_no_exif'), 'info', 6500);
    if (cam) { ui.camMaker = cam.maker; set({ camera: cam, camCrop: cam.crop }, 'lens', true); }
    return false;
  }
  const lens = bestCalibration(db, lens0, cam);
  if (cam) ui.camMaker = cam.maker;
  ui.lensMaker = lens.maker;
  set({ camera: cam || null, camCrop: cam?.crop || lens.crop || 1, profile: profileOf(lens), focal: ex.FocalLength || 0, aperture: ex.FNumber || 0 }, 'lens-auto', true);
  if (!quiet) toast(t('lens_applied', `${lens.model}${ex.FocalLength ? ` · ${Math.round(ex.FocalLength)} mm` : ''}${ex.FNumber ? ` · f/${ex.FNumber}` : ''}`), 'ok', 4000);
  return true;
}

async function importProfile() {
  const files = await window.prisma.fs.open({ title: t('lens_import'), filterName: t('lens_profiles'), extensions: ['xml', 'lcp'] });
  let added = 0;
  for (const p of files || []) {
    try {
      const text = new TextDecoder().decode(await window.prisma.fs.read(p));
      const list = /\.lcp$/i.test(p) || /stCamera:/.test(text) ? parseLCP(text) : parseLensfunXML(text);
      if (!list.length) { toast(t('lens_import_none', p.split(/[\\/]/).pop()), 'warn', 6000); continue; }
      const saved = (app.settings.lensProfiles ||= []);
      for (const pr of list) {
        const i = saved.findIndex((x) => x.maker === pr.maker && x.model === pr.model);
        if (i >= 0) saved[i] = pr; else saved.unshift(pr);
        added++;
      }
      saveSettings();
      set({ profile: list[0], focal: doc().meta.exif?.FocalLength || 0 }, 'lens-import');
    } catch (err) { showError(err, t('lens_import')); }
  }
  if (added) toast(t('lens_imported', added), 'ok');
  app.hooks.renderPanel?.();
}

export function lensSection() {
  const wrap = h('div', { class: 'lens-sec' });
  if (!db) {
    wrap.append(h('p', { class: 'hint' }, t('lens_loading')));
    loading ||= getDB().then(() => { app.hooks.renderPanel?.(); }).catch((err) => { loading = null; showError(err); });
    return wrap;
  }
  const d = doc();
  const V = L();
  const ex = d.meta.exif || {};
  const re = () => app.hooks.renderPanel?.();
  // Dados da foto e detecção.
  const info = [ex.Make && ex.Model ? (ex.Model.toLowerCase().includes(ex.Make.split(' ')[0].toLowerCase()) ? ex.Model : `${ex.Make} ${ex.Model}`) : '', ex.LensModel, ex.FocalLength ? `${Math.round(ex.FocalLength)} mm` : '', ex.FNumber ? `f/${ex.FNumber}` : ''].filter(Boolean).join(' · ');
  wrap.append(h('div', { class: 'callout' }, iconEl('aperture', 16), h('span', {}, info ? t('lens_photo_data', info) : t('lens_no_exif_short'))));
  wrap.append(h('div', { class: 'row gap' },
    btn(t('lens_auto'), 'autofix', () => autoLens().catch(showError), 'primary grow'),
    btn(t('lens_import'), 'upload', importProfile, 'ghost grow')));

  // Busca rápida: câmera ou lente pelo nome, sem navegar pelas listas.
  wrap.append(lensSearch(re));

  // Câmera.
  const camMakers = makers(db.cams);
  ui.camMaker ||= V.camera?.maker || '';
  const cams = db.cams.filter((c) => c.maker === ui.camMaker).sort((a, b) => a.model.localeCompare(b.model, undefined, { numeric: true }));
  wrap.append(h('h5', {}, t('lens_camera')));
  wrap.append(h('div', { class: 'lens-pick' },
    select([{ value: '', label: t('lens_maker') }, ...camMakers.map((m) => ({ value: m, label: m }))], ui.camMaker, (v) => { ui.camMaker = v; re(); }),
    select([{ value: '', label: cams.length ? t('lens_model') : '—' }, ...cams.map((c) => ({ value: c.model, label: c.model }))], V.camera?.model || '', (v) => { const c = cams.find((x) => x.model === v); set({ camera: c || null, camCrop: c?.crop || 0 }, 'lens-camera', true); })));
  if (V.camera) wrap.append(h('small', { class: 'hint' }, t('lens_cam_info', V.camera.mount || '—', V.camera.crop)));

  // Lente: as da montagem da câmera (e compatíveis), ou todas.
  const mounts = V.camera && ui.onlyCompat ? compatibleMounts(db, V.camera.mount) : null;
  const pool = mounts ? db.lenses.filter((l) => l.mounts.some((m) => mounts.has(m))) : db.lenses;
  const custom = (app.settings.lensProfiles || []);
  const lensMakers = [...new Set([...makers(pool), ...custom.map((p) => p.maker)])].sort((a, b) => a.localeCompare(b));
  ui.lensMaker ||= V.profile?.maker || '';
  const seen = new Set();
  const lenses = [...custom.filter((p) => p.maker === ui.lensMaker).map((p) => ({ ...p, custom: true })), ...pool.filter((l) => l.maker === ui.lensMaker)]
    .filter((l) => (seen.has(l.model) ? false : seen.add(l.model)))
    .sort((a, b) => a.model.localeCompare(b.model, undefined, { numeric: true }));
  wrap.append(h('h5', {}, t('lens_lens')));
  wrap.append(h('div', { class: 'lens-pick' },
    select([{ value: '', label: t('lens_maker') }, ...lensMakers.map((m) => ({ value: m, label: m }))], ui.lensMaker, (v) => { ui.lensMaker = v; re(); }),
    select([{ value: '', label: lenses.length ? t('lens_model') : '—' }, ...lenses.map((l) => ({ value: l.model, label: l.custom ? `★ ${l.model}` : l.model }))], V.profile?.model || '', (v) => {
      const l = lenses.find((x) => x.model === v);
      if (!l) { set({ profile: null }, 'lens-off', true); return; }
      const cal = l.custom ? l : bestCalibration(db, l, V.camera);
      const f = V.focal && V.focal >= cal.fmin && V.focal <= cal.fmax ? V.focal : (ex.FocalLength || cal.fmin);
      set({ profile: profileOf(cal), focal: f }, 'lens-profile', true);
    })));
  if (V.camera) wrap.append(toggle(t('lens_only_compat'), ui.onlyCompat, (v) => { ui.onlyCompat = v; re(); }));
  wrap.append(h('div', { class: 'row gap lens-db' },
    h('small', { class: 'hint grow' }, t('lens_db_count', db.cams.length, db.lenses.length)),
    btn(ui.updating ? t('lens_updating') : t('lens_update_online'), 'download', () => updateOnline().catch(showError), 'ghost sm')));
  if (app.settings.lensOnline?.date) wrap.append(h('small', { class: 'hint' }, t('lens_online_date', new Date(app.settings.lensOnline.date).toLocaleDateString())));

  if (V.profile) {
    const P = V.profile;
    if (P.fmax > P.fmin) wrap.append(slider({ label: t('lens_focal'), min: Math.floor(P.fmin), max: Math.ceil(P.fmax), value: Math.round(V.focal || P.fmin), format: (v) => `${v} mm`, reset: Math.round(ex.FocalLength || P.fmin), onInput: (v) => slideLens({ focal: v }, 'lens-focal'), onChange: endLensSlide }));
    const aps = [...new Set((P.vig || []).map((r) => r[1]))].sort((a, b) => a - b);
    if (aps.length > 1) wrap.append(field(t('lens_aperture'), select(aps.map((a) => ({ value: String(a), label: `f/${a}` })), String(aps.reduce((b, a) => (Math.abs(a - (V.aperture || aps[0])) < Math.abs(b - (V.aperture || aps[0])) ? a : b), aps[0])), (v) => set({ aperture: +v }, 'lens-aperture'))));
    const has = { dist: !!P.dist?.length, vig: !!P.vig?.length, ca: !!P.tca?.length };
    wrap.append(h('h5', {}, t('lens_profile_amount')));
    const amt = (key, label) => slider({ label, min: 0, max: 200, value: V[key], format: (v) => `${v}%`, reset: 100, onInput: (v) => slideLens({ [key]: v }, `lens-${key}`), onChange: endLensSlide });
    if (has.dist) wrap.append(amt('profDist', t('lens_distortion')));
    if (has.vig) wrap.append(amt('profVig', t('lens_vignetting')));
    if (has.ca) wrap.append(amt('profCA', t('lens_ca')));
    wrap.append(h('small', { class: 'hint' }, t('lens_profile_has', [has.dist && t('lens_distortion'), has.vig && t('lens_vignetting'), has.ca && t('lens_ca')].filter(Boolean).join(', '))));
    wrap.append(btn(t('lens_remove_profile'), 'x', () => set({ profile: null }, 'lens-off', true), 'ghost full'));
  }

  // À mão.
  wrap.append(h('h5', {}, t('lens_manual')));
  const sl = (key, label, min, max, reset, fmt) => slider({ label, min, max, value: V[key] ?? reset, reset, format: fmt || ((v) => (v > 0 && min < 0 ? `+${v}` : `${v}`)), onInput: (v) => slideLens({ [key]: v }, `lens-${key}`), onChange: endLensSlide });
  wrap.append(sl('distortion', t('lens_m_distortion'), -100, 100, 0));
  wrap.append(sl('vignette', t('lens_m_vignette'), -100, 100, 0));
  if (V.vignette) wrap.append(sl('vigMid', t('vig_mid'), 0, 100, 50));
  wrap.append(sl('caRed', t('lens_m_ca_red'), -100, 100, 0));
  wrap.append(sl('caBlue', t('lens_m_ca_blue'), -100, 100, 0));
  wrap.append(sl('fringePurple', t('lens_m_fringe_purple'), 0, 100, 0, (v) => `${v}`));
  wrap.append(sl('fringeGreen', t('lens_m_fringe_green'), 0, 100, 0, (v) => `${v}`));
  wrap.append(sl('scale', t('lens_scale'), 50, 150, 100, (v) => `${v}%`));
  wrap.append(toggle(t('lens_auto_scale'), V.autoScale !== false, (v) => set({ autoScale: v }, 'lens-autoscale'), t('lens_auto_scale_hint')));
  wrap.append(btn(t('lens_reset'), 'refresh', () => set({ ...LENS_DEFAULTS }, 'lens-reset', true), 'ghost full'));
  wrap.append(h('p', { class: 'hint lens-credit' }, t('lens_credit')));
  return wrap;
}

// Aplica uma câmera ou lente escolhida na busca.
function pickHit(hit) {
  const V = L(), ex = doc().meta.exif || {};
  if (hit.kind === 'cam') { ui.camMaker = hit.it.maker; set({ camera: hit.it, camCrop: hit.it.crop }, 'lens-camera', true); return; }
  const l = hit.it;
  ui.lensMaker = l.maker;
  const cal = l.custom ? l : bestCalibration(db, l, V.camera);
  const f = V.focal && V.focal >= cal.fmin && V.focal <= cal.fmax ? V.focal : (ex.FocalLength && ex.FocalLength >= cal.fmin && ex.FocalLength <= cal.fmax ? ex.FocalLength : cal.fmin);
  set({ profile: profileOf(cal), focal: f }, 'lens-profile', true);
  toast(t('lens_applied', l.model), 'ok', 2500);
}

function lensSearch(re) {
  const box = h('div', { class: 'lens-search' });
  const results = h('div', { class: 'lens-results' });
  const draw = () => {
    results.replaceChildren();
    const q = ui.q.trim();
    if (q.length < 2) return;
    const custom = (app.settings.lensProfiles || []).map((p) => ({ ...p, custom: true }));
    const lenses = searchProfiles([...custom, ...db.lenses], q, 24).map((it) => ({ kind: 'lens', it }));
    const cams = searchProfiles(db.cams, q, 8).map((it) => ({ kind: 'cam', it }));
    const hits = [...cams, ...lenses];
    if (!hits.length) { results.append(h('small', { class: 'hint' }, t('lens_search_none'))); return; }
    for (const hit of hits) {
      const it = hit.it;
      const sub = hit.kind === 'cam' ? `${t('lens_camera')} · ${it.mount || '—'} · ${it.crop}×` : `${t('lens_lens')}${it.custom ? ' ★' : ''}${it.fmin ? ` · ${Math.round(it.fmin)}${it.fmax > it.fmin ? `–${Math.round(it.fmax)}` : ''} mm` : ''}`;
      results.append(h('button', { class: 'lens-hit', type: 'button', onclick: () => { ui.q = ''; pickHit(hit); } },
        iconEl(hit.kind === 'cam' ? 'camera' : 'aperture', 16),
        h('span', { class: 'grow' }, h('b', {}, `${it.maker} ${it.model}`), h('small', {}, sub))));
    }
  };
  const input = h('input', { class: 'search', type: 'search', placeholder: t('lens_search_ph'), value: ui.q, 'aria-label': t('lens_search_ph') });
  input.addEventListener('input', () => { ui.q = input.value; draw(); });
  box.append(h('div', { class: 'search-wrap' }, iconEl('search', 15), input), results);
  draw();
  return box;
}

// Baixa do repositório público do lensfun só o que ainda não temos.
const LF_DIR = 'https://api.github.com/repos/lensfun/lensfun/contents/data/db';
async function updateOnline() {
  const P = window.prisma;
  if (ui.updating) return;
  if (!P.fetchJSON || !P.fetchText) { toast(t('lens_update_fail', '—'), 'warn'); return; }
  ui.updating = true; app.hooks.renderPanel?.();
  try {
    const dir = await P.fetchJSON(LF_DIR);
    if (!dir?.ok || !Array.isArray(dir.json)) throw new Error(dir?.error || `HTTP ${dir?.status || '?'}`);
    const files = dir.json.filter((f) => /\.xml$/i.test(f.name) && f.download_url);
    await lensDB();
    const key = (x) => `${x.maker}|${x.model}|${x.crop}`;
    const haveC = new Set(db.cams.map(key)), haveL = new Set(db.lenses.map(key));
    const online = { date: Date.now(), cams: [], lenses: [] };
    let done = 0;
    const work = files.slice();
    const one = async () => {
      for (let f; (f = work.shift());) {
        const r = await P.fetchText(f.download_url).catch(() => null);
        done++;
        if (done % 8 === 0) toast(t('lens_update_progress', done, files.length), 'info', 1200);
        if (!r?.ok || !r.text) continue;
        for (const c of parseLensfunCameras(r.text)) if (!haveC.has(key(c))) { haveC.add(key(c)); online.cams.push(c); }
        for (const l of parseLensfunXML(r.text)) if (!haveL.has(key(l))) { haveL.add(key(l)); online.lenses.push(l); }
      }
    };
    await Promise.all([one(), one(), one(), one()]);
    const prev = app.settings.lensOnline;
    // Mantém o que já tinha vindo antes e não está no banco embutido.
    if (prev) {
      for (const c of prev.cams || []) if (!online.cams.some((x) => key(x) === key(c))) online.cams.push(c);
      for (const l of prev.lenses || []) if (!online.lenses.some((x) => key(x) === key(l))) online.lenses.push(l);
    }
    app.settings.lensOnline = online;
    saveSettings();
    mergeOnline(db, online);
    toast(online.cams.length + online.lenses.length ? t('lens_update_new', online.cams.length, online.lenses.length) : t('lens_update_current'), 'ok', 5000);
  } catch (err) {
    toast(t('lens_update_fail', err.message || String(err)), 'warn', 6000);
  } finally {
    ui.updating = false; app.hooks.renderPanel?.();
  }
}
