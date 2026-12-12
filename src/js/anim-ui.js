// Seção "Animação" dos painéis Desenhar e Camadas: escolhe a animação do
// objeto, velocidade e atraso, toca a prévia na foto e exporta (GIF, WebP
// animado ou figurinha do WhatsApp).
import { app, emit } from './state.js';
import { t } from './i18n.js';
import { h, btn, segmented, slider, field, iconEl } from './ui.js';
import { OBJ_ANIM_IDS, ANIM_SUGGEST, anyAnim } from './anim.js';
import { requestRender } from './stage.js';
import { animPreview, animExportDialog } from './animexport.js';

export function animSection(o) {
  const d = app.doc;
  const wrap = h('section', { class: 'psec' }, h('h4', {}, iconEl('play', 13), ' ', t('anim_title')));
  if (o) {
    const cur = o.anim?.type || '';
    const sug = ANIM_SUGGEST[o.type] || [];
    const ids = [...sug, ...OBJ_ANIM_IDS.filter((id) => !sug.includes(id))];
    const set = (patch) => {
      d.checkpoint('anim');
      o.anim = patch === null ? null : { speed: 1, delay: 0, ...(o.anim || {}), ...patch };
      if (o.anim && !o.anim.type) o.anim = null;
      d.touch(); emit('doc-changed');
      if (o.anim && !app.animPlaying) animPreview(true); else if (!anyAnim(d.objects) && !d.anim) animPreview(false);
      requestRender(); app.hooks.renderPanel?.();
    };
    wrap.append(h('div', { class: 'anim-grid' },
      h('button', { class: `chip ${cur ? '' : 'on'}`, type: 'button', onclick: () => set(null) }, t('anim_none_short')),
      ...ids.map((id) => h('button', { class: `chip ${cur === id ? 'on' : ''}`, type: 'button', onclick: () => set({ type: id }) }, t(`anim_${id}`)))));
    if (cur) {
      wrap.append(field(t('wa_speed'), segmented([0.5, 1, 1.5, 2].map((v) => ({ value: v, label: `${v}×` })), o.anim.speed || 1, (v) => set({ speed: v }), 'sm wrap')));
      wrap.append(slider({ label: t('anim_delay'), min: 0, max: 100, value: Math.round((o.anim.delay || 0) * 100), format: (v) => `${v}%`, onChange: (v) => set({ delay: v / 100 }) }));
    }
  } else wrap.append(h('p', { class: 'hint' }, t('anim_pick_layer')));
  if (anyAnim(d.objects) || d.anim) {
    wrap.append(h('div', { class: 'row gap wrap' },
      btn(app.animPlaying ? t('anim_stop') : t('anim_play'), app.animPlaying ? 'pause' : 'play', () => animPreview(), 'ghost grow'),
      btn(t('anim_export'), 'download', () => animExportDialog(), 'primary grow')));
  }
  return wrap;
}

// Barra sobre a foto quando ela é animada (GIF, WebP animado, APNG ou
// camadas animadas): tocar/pausar, quadros e duração, exportar.
export function renderAnimBar() {
  const bar = document.getElementById('animbar');
  if (!bar) return;
  const d = app.doc;
  const show = !!d && (d.anim || anyAnim(d.objects)) && (app.mode === 'viewer' || app.mode === 'edit') && !app.crop;
  bar.hidden = !show;
  if (!show) return;
  const info = d.anim ? `${(d.meta.name.split('.').pop() || 'gif').toUpperCase()} · ${d.anim.frames.length} ${t('wa_frames')} · ${d.loopSeconds().toFixed(1)} s` : t('anim_title');
  bar.replaceChildren(
    h('button', { class: 'ab-play', type: 'button', title: app.animPlaying ? t('anim_stop') : t('anim_play'), 'aria-label': app.animPlaying ? t('anim_stop') : t('anim_play'), onclick: () => { animPreview(); renderAnimBar(); } }, iconEl(app.animPlaying ? 'pause' : 'play', 16)),
    h('span', { class: 'ab-info' }, info),
    h('button', { class: 'ab-go', type: 'button', title: t('anim_export'), onclick: () => animExportDialog() }, iconEl('download', 15), h('span', {}, t('anim_export'))));
}
