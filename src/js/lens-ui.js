// Seção Correções de lente (Revelação): perfil da câmera e da lente (lista
// real, detecção pelos dados da foto, importação de .xml/.lcp) e ajustes à mão.
import { app, emit, saveSettings } from './state.js';
import { t } from './i18n.js';
import { h, iconEl, btn, slider, select, toggle, field, toast, showError } from './ui.js';
import { requestRender } from './stage.js';
import { devDefaults } from './develop.js';
import { LENS_DEFAULTS, lensDB, makers, findCamera, findLens, bestCalibration, profileOf, compatibleMounts, parseLensfunXML, parseLCP } from './lens.js';

let db = null, loading = null, sliding = false;
const ui = { camMaker: '', lensMaker: '', onlyCompat: true };

const doc = () => app.doc;
const L = () => ({ ...LENS_DEFAULTS, ...(doc().adjust.dev?.lens || {}) });
function set(patch, label = 'lens', rer = false) {
  const d = doc();
  if (!sliding) d.checkpoint(label);
  const dev = (d.adjust.dev ||= devDefaults());
  dev.lens = { ...L(), ...patch };
  d.adjust = { ...d.adjust, dev: { ...dev } };
  d.touch(); requestRender();
  if (!sliding) emit('doc-changed');
  if (rer) app.hooks.renderPanel?.();
}

// Câmera, lente, focal e abertura a partir dos dados da foto.
export async function autoLens({ quiet = false } = {}) {
  const d = doc();
  const ex = d.meta.exif || {};
  db ||= await lensDB();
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
    loading ||= lensDB().then((x) => { db = x; app.hooks.renderPanel?.(); }).catch((err) => { loading = null; showError(err); });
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
    btn(t('lens_auto'), 'sparkles', () => autoLens().catch(showError), 'primary grow'),
    btn(t('lens_import'), 'upload', importProfile, 'ghost grow')));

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
  wrap.append(h('small', { class: 'hint' }, t('lens_db_count', db.cams.length, db.lenses.length)));

  if (V.profile) {
    const P = V.profile;
    if (P.fmax > P.fmin) wrap.append(slider({ label: t('lens_focal'), min: Math.floor(P.fmin), max: Math.ceil(P.fmax), value: Math.round(V.focal || P.fmin), format: (v) => `${v} mm`, reset: Math.round(ex.FocalLength || P.fmin), onInput: (v) => { set({ focal: v }, 'lens-focal'); sliding = true; }, onChange: () => { sliding = false; emit('doc-changed'); } }));
    const aps = [...new Set((P.vig || []).map((r) => r[1]))].sort((a, b) => a - b);
    if (aps.length > 1) wrap.append(field(t('lens_aperture'), select(aps.map((a) => ({ value: String(a), label: `f/${a}` })), String(aps.reduce((b, a) => (Math.abs(a - (V.aperture || aps[0])) < Math.abs(b - (V.aperture || aps[0])) ? a : b), aps[0])), (v) => set({ aperture: +v }, 'lens-aperture'))));
    const has = { dist: !!P.dist?.length, vig: !!P.vig?.length, ca: !!P.tca?.length };
    wrap.append(h('h5', {}, t('lens_profile_amount')));
    const amt = (key, label) => slider({ label, min: 0, max: 200, value: V[key], format: (v) => `${v}%`, reset: 100, onInput: (v) => { set({ [key]: v }, `lens-${key}`); sliding = true; }, onChange: () => { sliding = false; emit('doc-changed'); } });
    if (has.dist) wrap.append(amt('profDist', t('lens_distortion')));
    if (has.vig) wrap.append(amt('profVig', t('lens_vignetting')));
    if (has.ca) wrap.append(amt('profCA', t('lens_ca')));
    wrap.append(h('small', { class: 'hint' }, t('lens_profile_has', [has.dist && t('lens_distortion'), has.vig && t('lens_vignetting'), has.ca && t('lens_ca')].filter(Boolean).join(', '))));
    wrap.append(btn(t('lens_remove_profile'), 'x', () => set({ profile: null }, 'lens-off', true), 'ghost full'));
  }

  // À mão.
  wrap.append(h('h5', {}, t('lens_manual')));
  const sl = (key, label, min, max, reset, fmt) => slider({ label, min, max, value: V[key] ?? reset, reset, format: fmt || ((v) => (v > 0 && min < 0 ? `+${v}` : `${v}`)), onInput: (v) => { set({ [key]: v }, `lens-${key}`); sliding = true; }, onChange: () => { sliding = false; emit('doc-changed'); } });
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
