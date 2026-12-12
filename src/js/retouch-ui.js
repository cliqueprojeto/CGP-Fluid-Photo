// Painel Correções: retoques de retrato com um clique (a IA acha o rosto; sem
// ela, o rosto é estimado pela cor da pele) e ferramentas à mão.
import { app } from './state.js';
import { t } from './i18n.js';
import { h, iconEl, btn, slider, toast, showError } from './ui.js';
import * as ops from './ops.js';
import { brushControls } from './brush-ui.js';
import { autoLens } from './lens-ui.js';
import { saveSettings } from './state.js';
import { updateCursor, requestRender } from './stage.js';

const SKIN = [['beautify', 'sparkles'], ['smooth', 'skinSmooth'], ['pimples', 'pimple'], ['spots', 'spots']];
const TONE = [['tone_even', 'skin'], ['tone_light', 'sun'], ['tone_tan', 'sun2'], ['tone_rosy', 'heart'], ['tone_warm', 'thermometer'], ['tone_cool', 'snowflake']];
const EYES = [['eyes_bright', 'eye'], ['eyes_big', 'eyeBig'], ['dark_circles', 'darkCircles'], ['eye_color', 'eyeColor']];
const BROWS = [['brow_define', 'brow'], ['brow_lift', 'browUp']];
const MOUTH = [['teeth', 'tooth'], ['lips', 'lips']];
const FACE = [['face_slim', 'faceSlim'], ['face_long', 'faceLong']];
const NOSE = [['nose_small', 'noseSmall'], ['nose_long', 'noseLong'], ['nose_flat', 'noseFlat'], ['nose_thin', 'noseThin']];
const BODY = [['slim', 'bodySlim'], ['widen', 'bodyWide']];
const HAIR = [['hair', 'hairColor']];
const MANUAL = [['rt-push', 'liqPush'], ['rt-bloat', 'liqBloat'], ['rt-pinch', 'liqPinch'], ['rt-heal', 'heal'], ['rt-soften', 'skinSmooth']];

export const EYE_COLORS = [['azul', '#3d7fd9'], ['verde', '#3f9a52'], ['mel', '#b07a2a'], ['castanho', '#5b3a1e'], ['cinza', '#8a96a3'], ['violeta', '#8e5bd6']];
export const LIP_COLORS = [['rosa', '#e0567f'], ['vermelho', '#c41e3a'], ['vinho', '#6d1a36'], ['coral', '#ff6f5e'], ['nude', '#c98b7a']];
export const HAIR_COLORS = [['preto', '#1b1612'], ['castanho', '#5a3825'], ['loiro', '#d9b36c'], ['ruivo', '#a6421c'], ['platinado', '#e8e4da'], ['rosa', '#e98ab0'], ['azul', '#3a6fd8']];

const st = () => (app.beauty ||= { amount: 50, eye: '#3d7fd9', lip: '#c41e3a', hair: '#5a3825' });

async function apply(kind, color) {
  const s = st();
  try {
    const r = await ops.beautyApply(kind, { amount: s.amount / 100, color });
    toast(r.estimated ? t('rt_estimated') : t('rt_done'), r.estimated ? 'info' : 'ok', r.estimated ? 6000 : 2400);
  } catch (err) { showError(err); }
  app.hooks.renderPanel?.();
}

function cards(list, colorOf) {
  return h('div', { class: 'rt-grid' }, list.map(([kind, ic]) => h('button', {
    class: 'rt-card', type: 'button', title: t(`rt_${kind}_hint`, t(`rt_${kind}`)),
    onclick: () => apply(kind, colorOf?.(kind)),
  }, h('span', { class: 'rt-ic' }, iconEl(ic, 20)), h('span', { class: 'rt-name' }, t(`rt_${kind}`)))));
}
function swatches(list, key) {
  const s = st();
  return h('div', { class: 'swatches rt-sw' }, list.map(([id, hex]) => h('button', {
    class: `sw ${s[key] === hex ? 'on' : ''}`, type: 'button', title: t(`rtc_${id}`, id), style: `--c:${hex}`,
    onclick: (e) => { s[key] = hex; for (const b of e.currentTarget.parentElement.children) b.classList.toggle('on', b === e.currentTarget); },
  })));
}
const sec = (title, ...kids) => h('section', { class: 'psec' }, h('h4', {}, title), ...kids);

export function retouchPanel(el) {
  const s = st();
  const ai = !!(ops.detectRole() || ops.aiRole('vision'));
  el.append(h('div', { class: 'callout' }, iconEl(ai ? 'cloud' : 'info', 16), h('span', {}, ai ? t('rt_ai_on') : t('rt_ai_off'))));
  el.append(slider({ label: t('rt_amount'), min: 5, max: 100, value: s.amount, format: (v) => `${v}%`, reset: 50, onInput: (v) => { s.amount = v; } }));
  el.append(sec(t('rt_sec_skin'), cards(SKIN)));
  el.append(sec(t('rt_sec_tone'), cards(TONE)));
  el.append(sec(t('rt_sec_eyes'), cards(EYES, (k) => (k === 'eye_color' ? s.eye : null)), h('div', { class: 'rt-swrow' }, h('small', {}, t('rt_eye_color_pick')), swatches(EYE_COLORS, 'eye'))));
  el.append(sec(t('rt_sec_brows'), cards(BROWS)));
  el.append(sec(t('rt_sec_mouth'), cards(MOUTH, (k) => (k === 'lips' ? s.lip : null)), h('div', { class: 'rt-swrow' }, h('small', {}, t('rt_lip_pick')), swatches(LIP_COLORS, 'lip'))));
  el.append(sec(t('rt_sec_face'), cards(FACE)));
  el.append(sec(t('rt_sec_nose'), cards(NOSE)));
  el.append(sec(t('rt_sec_body'), cards(BODY)));
  el.append(sec(t('rt_sec_hair'), cards(HAIR, () => s.hair), h('div', { class: 'rt-swrow' }, h('small', {}, t('rt_hair_pick')), swatches(HAIR_COLORS, 'hair')),
    ops.segModel() || ops.detectRole() ? null : h('p', { class: 'hint' }, t('rt_need_ai_hair'))));
  // À mão.
  const manual = sec(t('rt_sec_manual'),
    h('div', { class: 'tool-grid rt-tools' }, MANUAL.map(([id, ic]) => h('button', {
      class: `tool ${app.tool === id ? 'on' : ''}`, type: 'button', title: t(`rt_${id.slice(3)}_hint`, t(`rt_${id.slice(3)}`)),
      onclick: () => { app.tool = app.tool === id ? 'select' : id; updateCursor(); requestRender(); app.hooks.renderPanel?.(); },
    }, iconEl(ic, 18), h('span', {}, t(`rt_${id.slice(3)}`))))));
  if (app.tool.startsWith('rt-')) {
    manual.append(h('p', { class: 'hint' }, t(`rt_${app.tool.slice(3)}_hint`)));
    manual.append(slider({ label: t('rt_strength'), min: 5, max: 100, value: app.retouchStrength ?? 50, format: (v) => `${v}%`, reset: 50, onInput: (v) => { app.retouchStrength = v; } }));
    manual.append(brushControls());
  }
  el.append(manual);
  // Lente e câmera: correção automática pelo perfil, ou os ajustes completos.
  el.append(sec(t('lens_title'), h('p', { class: 'hint' }, t('rt_lens_hint')),
    h('div', { class: 'row gap' },
      btn(t('lens_auto'), 'aperture', () => autoLens().catch(showError), 'primary grow'),
      btn(t('rt_lens_more'), 'sliders', () => { (app.settings.devOpen ||= { light: true, color: true, presets: false }).lens = true; saveSettings(); app.hooks.setEditorMode?.('develop'); app.panel = 'adjust'; app.hooks.renderPanel?.(); setTimeout(() => document.querySelector('.lens-sec')?.scrollIntoView({ block: 'start' }), 120); }, 'ghost grow'))));
  el.append(btn(t('rt_redetect'), 'scan', async () => { try { const r = await ops.faceLandmarks({ force: true }); toast(t('rt_found', r.faces.length), r.faces.length ? 'ok' : 'info'); } catch (err) { showError(err); } }, 'ghost full'));
}
