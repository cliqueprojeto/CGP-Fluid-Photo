// Janelas: configurações e temas, IA e chaves, apoio ao projeto, sobre, atalhos.
import { app, emit, saveSettings } from './state.js';
import { t, LANGS } from './i18n.js';
import { h, modal, btn, iconBtn, iconEl, segmented, select, toggle, field, toast } from './ui.js';
import { THEMES, previewColors } from './themes.js';
import { PROVIDERS, autoSetup } from './ai.js';
import { LocalAI } from './localai.js';

export const SITE = 'https://gestaoculturalpro.com.br';
export const PIX_CODE = '00020126850014br.gov.bcb.pix0136e474b71b-7491-4eac-992f-632652e5a4eb0223DEV GESTAO CULTURAL PRO5204000053039865802BR5915BRUNO ALBERTINI6006BRASIL62200516ChromeExtensions63042B27';
export const STRIPE_URL = 'https://donate.stripe.com/fZu4gzeBSfhbd7451F6Ri00';

const ext = (url) => (e) => { e?.preventDefault?.(); window.prisma.open(url); };

export function creditCard(compact = false) {
  return h('a', { class: `credit ${compact ? 'compact' : ''}`, href: SITE, onclick: ext(SITE), title: SITE },
    h('span', {}, t('developed_by'), ' ', h('b', {}, 'Bruno Albertini')),
    h('span', { class: 'credit-org' }, 'Gestão Cultural Pro', iconEl('external', 12)));
}

// ---------- temas ----------
export function themePicker(onPick) {
  const grid = h('div', { class: 'theme-grid' });
  const render = () => {
    grid.innerHTML = '';
    const light = app.themeLight;
    for (const th of THEMES) {
      const [bg, acc, fg] = previewColors(th, light, app.omarchy);
      grid.append(h('button', { class: `theme-card ${app.settings.theme === th.id ? 'on' : ''}`, onclick: () => { app.settings.theme = th.id; saveSettings(); emit('theme'); render(); onPick?.(); } },
        h('span', { class: 'theme-sw', style: { background: bg, color: fg } },
          h('i', { style: { background: acc } }), h('i', { style: { background: fg, opacity: 0.5 } }), h('i', { style: { background: acc, opacity: 0.4 } })),
        h('span', { class: 'theme-name' }, t(`theme_${th.id}`), th.system ? h('small', {}, app.omarchy?.name || t('system')) : null)));
    }
  };
  render();
  grid.refresh = render;
  return grid;
}

export function openThemes() {
  const picker = themePicker();
  modal({
    title: t('themes'), kicker: t('appearance'),
    body: h('div', { class: 'col gap' },
      field(t('mode'), segmented([{ value: 'dark', label: t('mode_dark'), icon: 'moon' }, { value: 'light', label: t('mode_light'), icon: 'sun' }, { value: 'auto', label: t('mode_auto'), icon: 'refresh' }], app.settings.mode, (v) => { app.settings.mode = v; saveSettings(); emit('theme'); picker.refresh(); })),
      picker,
      h('p', { class: 'hint' }, t('theme_hint'))),
  });
}

// ---------- configurações ----------
export function openSettings() {
  const s = app.settings;
  const localBox = h('div', { class: 'muted' }, t('local_ai_checking'));
  const body = h('div', { class: 'settings' },
    h('section', {}, h('h4', {}, t('language')),
      segmented([{ value: 'auto', label: t('lang_auto') }, ...LANGS.map((l) => ({ value: l, label: t(`lang_${l}`) }))], s.lang, (v) => { s.lang = v; saveSettings(); emit('lang'); })),
    h('section', {}, h('h4', {}, t('appearance')),
      segmented([{ value: 'dark', label: t('mode_dark'), icon: 'moon' }, { value: 'light', label: t('mode_light'), icon: 'sun' }, { value: 'auto', label: t('mode_auto'), icon: 'refresh' }], s.mode, (v) => { s.mode = v; saveSettings(); emit('theme'); }),
      btn(t('choose_theme'), 'palette', () => openThemes(), 'ghost')),
    h('section', {}, h('h4', {}, t('viewer')),
      toggle(t('show_filmstrip'), s.filmstrip, (v) => { s.filmstrip = v; saveSettings(); emit('layout'); }),
      btn(t('set_default_viewer'), 'image', async () => { const ok = await window.prisma.setDefaultViewer(); toast(ok ? t('default_viewer_ok') : t('default_viewer_fail'), ok ? 'ok' : 'error'); }, 'ghost')),
    h('section', {}, h('h4', {}, t('ai_processing')),
      segmented([{ value: 'auto', label: t('proc_auto') }, { value: 'cloud', label: t('proc_cloud') }, { value: 'local', label: t('proc_local') }], s.ai.processing || 'auto', (v) => { s.ai.processing = v; saveSettings(); emit('ai-changed'); emit('settings'); }),
      h('p', { class: 'hint' }, t('proc_hint')),
      localBox,
      btn(t('local_ai_clear'), 'trash', async () => { await LocalAI.clear(); toast(t('local_ai_cleared'), 'ok'); }, 'ghost')),
    h('section', {}, h('h4', {}, t('ai_cloud')),
      h('p', { class: 'muted' }, app.settings.ai.agent ? t('ai_agent_is', `${app.settings.ai.agent.provider} · ${app.settings.ai.agent.model}`) : t('ai_not_configured')),
      btn(t('configure_ai'), 'key', () => openAISetup(), 'ghost')),
    h('section', {}, h('h4', {}, t('updates')),
      toggle(t('check_updates'), s.updates, (v) => { s.updates = v; saveSettings(); }, t('updates_hint'))),
  );
  modal({ title: t('settings'), kicker: 'GCP-Fluid Photo', body });
  LocalAI.status().then((st) => { localBox.textContent = `${st.webgpu ? t('gpu_on') : t('gpu_off')} · ${['birefnet', 'modnet', 'sam', 'lama'].filter((k) => st[k]).map((k) => t(`engine_${k}`)).join(', ') || t('no_models_yet')}`; }).catch(() => { localBox.textContent = t('local_ai_unavailable'); });
}

// ---------- IA: chaves, testes automáticos e escolha do modelo ----------
export function openAISetup() {
  const ai = app.settings.ai;
  const results = {};
  const list = h('div', { class: 'prov-list' });
  const roles = h('div', { class: 'roles' });

  const renderRoles = () => {
    roles.innerHTML = '';
    const opts = [];
    for (const p of PROVIDERS.filter((x) => !x.special)) {
      const m = ai.models?.[p.id];
      if (!m || !(app.keys[p.id] || p.local)) continue;
      for (const id of (m.list || []).slice(0, 30)) opts.push({ value: `${p.id}|${id}`, label: `${p.name} · ${id}${id === m.best ? ` ★ ${t('recommended')}` : ''}` });
    }
    const eopts = [];
    for (const pid of ['gemini', 'openai']) for (const id of ai.models?.[pid]?.edit || []) if (app.keys[pid]) eopts.push({ value: `${pid}|${id}`, label: `${PROVIDERS.find((p) => p.id === pid).name} · ${id}` });
    const role = (key, label, hint, options) => {
      const cur = ai[key] ? `${ai[key].provider}|${ai[key].model}` : '';
      return field(label, select([{ value: '', label: options.length ? t('auto') : t('test_a_key_first') }, ...options], cur, (v) => { ai[key] = v ? { provider: v.split('|')[0], model: v.split('|').slice(1).join('|') } : null; saveSettings(); emit('ai-changed'); }), hint);
    };
    roles.append(
      role('agent', t('role_agent'), t('role_agent_hint'), opts),
      role('vision', t('role_vision'), t('role_vision_hint'), opts),
      role('edit', t('role_edit'), t('role_edit_hint'), eopts));
  };

  const renderList = () => {
    list.innerHTML = '';
    for (const p of PROVIDERS) {
      const status = app.keys[p.id];
      const r = results[p.id];
      const input = h('input', { class: 'text mono', type: p.local ? 'text' : 'password', placeholder: p.local ? 'http://localhost:11434' : status || t('paste_key'), value: p.local ? app.keys.ollamaUrl || '' : '', autocomplete: 'off', spellcheck: 'false' });
      const out = h('div', { class: 'prov-result' });
      if (r?.running) out.append(h('span', { class: 'spin' }), h('span', {}, r.msg));
      else if (r?.error) out.append(iconEl('alert', 14), h('span', { class: 'bad' }, r.error));
      else if (r?.done) {
        out.append(iconEl('checkCircle', 14), h('span', { class: 'ok' }, p.special ? t('key_valid') : t('best_model', r.best || '—')));
        if (r.tested?.length) out.append(h('div', { class: 'tested' }, r.tested.map((x) => h('span', { class: `tchip ${x.ok && x.vision && x.tools ? 'good' : x.ok ? 'mid' : 'bad'}` }, `${x.id} · ${x.ok ? `${x.ms} ms${x.vision ? ' · 👁' : ''}${x.tools ? ' · ⚙' : ''}` : '✕'}`))));
      }
      const test = async () => {
        const v = input.value.trim();
        if (p.local) { await window.prisma.keys.set('ollamaUrl', v); await window.prisma.keys.set('ollama', 'local'); }
        else if (v) await window.prisma.keys.set(p.id, v);
        app.keys = await window.prisma.keys.status();
        if (!app.keys[p.id] && !p.local) return toast(t('paste_key'), 'error');
        results[p.id] = { running: true, msg: t('testing') };
        renderList();
        try {
          const res = await autoSetup(p.id, ai.pref || 'quality', (step, model) => { results[p.id] = { running: true, msg: step === 'list' ? t('listing_models') : t('testing_model', model) }; renderList(); });
          results[p.id] = { done: true, ...res };
          if (!p.special) {
            ai.models = { ...(ai.models || {}), [p.id]: { list: res.models, best: res.best, edit: res.edit, seg: res.seg, tested: Date.now() } };
            // Primeiro provedor testado com sucesso vira o padrão do agente.
            if (res.best && !ai.agent) ai.agent = { provider: p.id, model: res.best };
            if (res.edit?.length && !ai.edit) ai.edit = { provider: p.id, model: res.edit[0] };
          }
          saveSettings();
          emit('ai-changed');
        } catch (err) {
          results[p.id] = { error: String(err.message || err).slice(0, 220) };
        }
        renderList();
        renderRoles();
      };
      const remove = async () => { await window.prisma.keys.set(p.id, ''); if (p.local) await window.prisma.keys.set('ollamaUrl', ''); app.keys = await window.prisma.keys.status(); delete results[p.id]; if (ai.agent?.provider === p.id) ai.agent = null; if (ai.vision?.provider === p.id) ai.vision = null; if (ai.edit?.provider === p.id) ai.edit = null; saveSettings(); renderList(); renderRoles(); emit('ai-changed'); };
      input.addEventListener('keydown', (e) => { if (e.key === 'Enter') test(); });
      list.append(h('div', { class: `prov ${status ? 'has' : ''}` },
        h('div', { class: 'prov-head' },
          h('b', {}, p.name),
          h('small', {}, p.special ? t('prov_special') : p.local ? t('prov_local') : t('prov_llm')),
          status ? h('span', { class: 'badge ok' }, t('saved')) : null,
          h('a', { href: p.keyUrl, onclick: ext(p.keyUrl), class: 'link' }, t('get_key'), iconEl('external', 11))),
        h('div', { class: 'row gap' }, input, btn(t('test'), 'zap', test, 'primary sm'), status ? iconBtn('trash', t('remove_key'), remove, 'sm') : null),
        out));
    }
  };

  const testAll = async () => {
    for (const p of PROVIDERS) if (app.keys[p.id]) list.querySelectorAll('.prov')[PROVIDERS.indexOf(p)]?.querySelector('.btn.primary')?.click();
  };

  renderList();
  renderRoles();
  modal({
    title: t('ai_setup'), kicker: t('ai_kicker'), wide: true,
    body: h('div', { class: 'ai-setup' },
      h('p', { class: 'muted' }, t('ai_setup_intro')),
      h('div', { class: 'row gap wrap' },
        field(t('ai_pref'), segmented([{ value: 'quality', label: t('pref_quality') }, { value: 'balanced', label: t('pref_balanced') }, { value: 'speed', label: t('pref_speed') }], ai.pref || 'quality', (v) => { ai.pref = v; saveSettings(); })),
        field(t('ai_processing'), segmented([{ value: 'auto', label: t('proc_auto') }, { value: 'cloud', label: t('proc_cloud') }, { value: 'local', label: t('proc_local') }], ai.processing || 'auto', (v) => { ai.processing = v; saveSettings(); emit('ai-changed'); }), t('proc_hint')),
        btn(t('test_all'), 'refresh', testAll, 'ghost')),
      h('div', { class: 'ai-cols' }, list, h('div', {}, h('h4', {}, t('roles')), roles, h('div', { class: 'callout' }, iconEl('shield', 15), h('span', {}, t('keys_private'))), h('div', { class: 'callout' }, iconEl('cpu', 15), h('span', {}, t('local_ai_note')))))),
  });
}

// ---------- apoie o projeto ----------
export function openSupport() {
  const pixPre = h('pre', { class: 'pix-code', hidden: true }, PIX_CODE);
  const copyPix = btn(t('copy_pix'), 'copy', async () => { await window.prisma.clip.writeText(PIX_CODE); copyPix.querySelector('span:last-child').textContent = t('copied'); setTimeout(() => { copyPix.querySelector('span:last-child').textContent = t('copy_pix'); }, 2200); }, 'primary full');
  modal({
    kicker: t('support_kicker'), title: t('support_title'), wide: true, cls: 'support-modal',
    body: h('div', { class: 'support' },
      h('p', { class: 'muted lead' }, t('support_lead')),
      h('div', { class: 'support-dev' },
        h('img', { class: 'dev-logo', src: app.iconURL || 'assets/icon.svg', alt: '' }),
        h('div', {},
          h('b', {}, t('developed_by'), ' Bruno Albertini'),
          h('a', { href: SITE, onclick: ext(SITE), class: 'love-link' }, 'Gestão Cultural Pro', iconEl('external', 12)),
          h('p', { class: 'muted' }, t('support_free')))),
      h('div', { class: 'support-cols' },
        h('div', { class: 'support-card' },
          h('div', { class: 'kicker' }, t('pix_brazil')),
          h('div', { class: 'qr' }, h('img', { src: 'assets/qr-pix.png', alt: 'QR Code PIX' })),
          h('p', { class: 'muted center' }, t('scan_bank')),
          copyPix,
          h('button', { class: 'linkbtn', onclick: (e) => { pixPre.hidden = !pixPre.hidden; e.currentTarget.classList.toggle('open', !pixPre.hidden); } }, iconEl('chevronDown', 13), t('show_pix')),
          pixPre),
        h('div', { class: 'support-card' },
          h('div', { class: 'kicker' }, t('stripe_intl')),
          h('div', { class: 'qr' }, h('img', { src: 'assets/qr-stripe.png', alt: 'QR Code Stripe' })),
          h('h3', {}, t('support_title')),
          h('p', { class: 'muted' }, t('stripe_desc')),
          btn(t('contribute_stripe'), 'credit', ext(STRIPE_URL), 'ghost full'),
          h('button', { class: 'linkbtn', onclick: async () => { await window.prisma.clip.writeText(STRIPE_URL); toast(t('copied'), 'ok'); } }, iconEl('copy', 13), t('copy_stripe')),
          h('p', { class: 'hint' }, t('support_voluntary'))))),
  });
}

// ---------- sobre ----------
export function openAbout() {
  modal({
    kicker: t('about'), title: 'GCP-Fluid Photo', cls: 'about-modal',
    body: h('div', { class: 'about' },
      h('img', { class: 'about-icon', src: app.iconURL || 'assets/icon.svg', alt: '' }),
      h('p', { class: 'lead' }, t('about_lead')),
      h('p', { class: 'muted' }, `${t('version')} ${app.info.version} · Electron · ${app.info.platform}`),
      h('ul', { class: 'feature-list' }, ['about_f1', 'about_f2', 'about_f3', 'about_f4', 'about_f5', 'about_f6'].map((k) => h('li', {}, iconEl('check', 14), t(k)))),
      creditCard(),
      h('p', { class: 'hint' }, t('licenses_note'))),
    footer: [btn(t('support'), 'heart', () => openSupport(), 'love'), btn(t('shortcuts'), 'keyboard', () => openShortcuts(), 'ghost')],
  });
}

// ---------- atalhos ----------
export const SHORTCUTS = [
  ['general', [['Ctrl+O', 'sc_open'], ['Ctrl+Shift+O', 'sc_open_folder'], ['Ctrl+S', 'sc_save'], ['Ctrl+Shift+S', 'sc_save_as'], ['Ctrl+P', 'sc_print'], ['Ctrl+C', 'sc_copy'], ['Ctrl+V', 'sc_paste'], ['Ctrl+Z', 'sc_undo'], ['Ctrl+Shift+Z / Ctrl+Y', 'sc_redo'], ['Ctrl+J', 'sc_assistant'], ['F1 / ?', 'sc_help'], ['Ctrl+Q', 'sc_quit']]],
  ['view', [['G', 'sc_gallery'], ['Enter', 'sc_view'], ['E', 'sc_edit'], ['← →', 'sc_nav'], ['F / F11', 'sc_full'], ['0', 'sc_fit'], ['1', 'sc_100'], ['+ / −', 'sc_zoom'], ['Space+drag', 'sc_pan'], ['\\', 'sc_compare'], ['Delete', 'sc_trash']]],
  ['edit', [['V', 'tool_select'], ['H', 'tool_pan'], ['P', 'tool_pen'], ['M', 'tool_highlighter'], ['L', 'tool_line'], ['A', 'tool_arrow'], ['R', 'tool_rect'], ['E', 'tool_ellipse'], ['T', 'tool_text'], ['N', 'tool_counter'], ['B', 'tool_blur'], ['X', 'tool_pixelate'], ['S', 'tool_spotlight'], ['I', 'tool_pick'], ['C', 'sc_crop'], ['Ctrl+D', 'duplicate'], ['Delete', 'delete'], ['Shift', 'sc_shift'], ['Alt+drag', 'sc_alt'], ['Enter', 'sc_apply'], ['Esc', 'sc_cancel']]],
  ['develop', [['Y', 'ba_side'], ['Shift+Y', 'ba_split'], ['J', 'clip_view'], ['W', 'wb_picker'], ['O', 'mask_overlay'], ['Ctrl+Shift+C', 'copy_settings'], ['Ctrl+Shift+V', 'paste_settings']]],
  ['gallery', [['Ctrl+A', 'sc_select_all'], ['Shift+click', 'sc_select_range'], ['Ctrl+click', 'sc_select_toggle'], ['Esc', 'clear_selection'], ['Delete', 'sc_detection_delete']]],
  ['collage', [['Alt+wheel', 'sc_cell_zoom'], ['drag', 'sc_cell_pan'], ['Ctrl+S', 'export_project']]],
];

export function openShortcuts() {
  modal({
    kicker: t('keyboard'), title: t('shortcuts'), wide: true,
    body: h('div', { class: 'shortcuts' }, SHORTCUTS.map(([g, items]) => h('section', {}, h('h4', {}, t(`scg_${g}`)), h('dl', {}, items.map(([k, label]) => [h('dt', {}, k.split(' / ').map((x, i) => [i ? ' / ' : null, h('kbd', {}, x)])), h('dd', {}, t(label))]))))),
  });
}
