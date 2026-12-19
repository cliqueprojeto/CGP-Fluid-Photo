// Janelas: configurações e temas, IA e chaves, apoio ao projeto, sobre, atalhos.
import { errorLine, scrub } from './errors.js';
import { app, emit, saveSettings } from './state.js';
import { t, LANGS } from './i18n.js';
import { h, modal, btn, iconBtn, iconEl, segmented, select, toggle, field, toast, confirmDialog, busy } from './ui.js';
import * as KM from './keymap.js';
import { THEMES, previewColors } from './themes.js';
import { PROVIDERS, autoSetup, segModels } from './ai.js';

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
  const body = h('div', { class: 'settings' },
    h('section', {}, h('h4', {}, t('language')),
      segmented([{ value: 'auto', label: t('lang_auto') }, ...LANGS.map((l) => ({ value: l, label: t(`lang_${l}`) }))], s.lang, (v) => { s.lang = v; saveSettings(); emit('lang'); })),
    h('section', {}, h('h4', {}, t('appearance')),
      segmented([{ value: 'dark', label: t('mode_dark'), icon: 'moon' }, { value: 'light', label: t('mode_light'), icon: 'sun' }, { value: 'auto', label: t('mode_auto'), icon: 'refresh' }], s.mode, (v) => { s.mode = v; saveSettings(); emit('theme'); }),
      btn(t('choose_theme'), 'palette', () => openThemes(), 'ghost')),
    h('section', {}, h('h4', {}, t('viewer')),
      toggle(t('show_filmstrip'), s.filmstrip, (v) => { s.filmstrip = v; saveSettings(); emit('layout'); }),
      btn(t('set_default_viewer'), 'image', async () => { const ok = await window.prisma.setDefaultViewer(); toast(ok ? t('default_viewer_ok') : t('default_viewer_fail'), ok ? 'ok' : 'error'); }, 'ghost')),
    h('section', {}, h('h4', {}, t('ai_cloud')),
      h('p', { class: 'muted' }, app.settings.ai.agent ? t('ai_agent_is', `${app.settings.ai.agent.provider} · ${app.settings.ai.agent.model}`) : t('ai_not_configured')),
      h('p', { class: 'hint' }, t('ai_cloud_only')),
      btn(t('configure_ai'), 'key', () => openAISetup(), 'ghost')),
    window.prisma?.tray ? h('section', {}, h('h4', {}, t('bg_title')),
      h('p', { class: 'hint' }, t('bg_hint')),
      toggle(t('bg_close'), !!s.trayClose, (v) => { s.trayClose = v; saveSettings(); applyTrayPrefs(); }, t('bg_close_hint')),
      toggle(t('bg_minimize'), !!s.trayMinimize, (v) => { s.trayMinimize = v; saveSettings(); applyTrayPrefs(); })) : null,
    h('section', {}, h('h4', {}, t('dirs_title')),
      h('p', { class: 'hint' }, t('dirs_hint')),
      dirRow(t('dirs_music'), () => s.musicDir || app.info.music || '', async (d) => {
        s.musicDir = d || '';
        if (d) { app.info.music = d; window.dispatchEvent(new CustomEvent('gcp-add-folder', { detail: { path: d, refresh: true } })); }
        saveSettings();
      }),
      window.prisma?.p2p?.setDir ? dirRow(t('dirs_downloads'), () => s.p2pDir || '', async (d) => {
        const r = await window.prisma.p2p.setDir(d || '');
        if (r?.ok) { s.p2pDir = d || ''; saveSettings(); toast(t('dirs_saved'), 'ok'); } else toast(t('dirs_fail'), 'error');
      }, t('dirs_default_dl')) : null,
      window.prisma?.p2p?.videoDir ? dirRow(t('dirs_videos'), () => s.p2pVideoDir || '', async (d) => {
        s.p2pVideoDir = d || ''; saveSettings(); toast(t('dirs_saved'), 'ok');
      }, t('dirs_default_vid')) : null),
    h('section', {}, h('h4', {}, t('updates')),
      toggle(t('check_updates'), s.updates, (v) => { s.updates = v; saveSettings(); }, t('updates_hint')),
      btn(t('update_check_now'), 'refresh', () => app.hooks.checkUpdates?.(true), 'ghost')),
    h('section', {}, h('h4', {}, t('def_title')),
      h('p', { class: 'hint' }, t('def_hint')),
      h('div', { class: 'row gap-sm wrap' },
        window.prisma?.setDefault ? btn(t('def_make'), 'check', () => makeDefaultApp(), 'primary sm') : null,
        btn(t('def_how'), 'info', () => openDefaultAppsGuide(), 'ghost sm'))),
    app.info.platform === 'darwin' ? h('section', {}, h('h4', {}, t('mac_perm_title')),
      h('p', { class: 'hint' }, t('mac_perm_hint')),
      btn(t('mac_perm_open'), 'shield', () => openMacPermissions(), 'ghost')) : null,
  );
  modal({ title: t('settings'), kicker: 'GCP-Fluid Mídia', body });
}

// ---------- pastas configuráveis (HD/SSD externo ou secundário) ----------
function dirRow(label, get, set, placeholder = '') {
  const inp = h('input', { class: 'text grow mono small', value: get(), placeholder, readonly: true });
  return h('div', { class: 'col gap-xs dir-row' },
    h('b', { class: 'small' }, label),
    h('div', { class: 'row gap-sm' }, inp,
      btn(t('dirs_change'), 'folder', async () => {
        const d = (await window.prisma.fs.open({ title: label, folder: true }))?.[0];
        if (!d) return;
        inp.value = d;
        await set(d);
      }, 'ghost sm'),
      iconBtn('refresh', t('dirs_reset'), async () => { inp.value = ''; await set(''); inp.value = get(); }, 'sm')));
}

// ---------- segundo plano / bandeja ----------
export function applyTrayPrefs() {
  const s = app.settings;
  window.prisma?.tray?.({
    minimize: !!s.trayMinimize, close: !!s.trayClose,
    labels: { show: t('bg_show'), toggle: t('bg_toggle'), next: t('next'), prev: t('previous'), quit: t('bg_quit') },
  }).catch(() => {});
}

// ---------- permissões rápidas no macOS ----------
export async function openMacPermissions(initial) {
  if (!window.prisma?.mac?.permissions) return;
  const list = h('div', { class: 'col gap-sm' });
  const render = async () => {
    const st = initial || await window.prisma.mac.permissions();
    initial = null;
    if (!st) return;
    const names = { music: t('mac_music'), videos: t('mac_movies'), pictures: t('mac_dir_pictures'), desktop: t('mac_dir_desktop'), documents: t('mac_dir_documents'), downloads: t('mac_dir_downloads') };
    list.replaceChildren(
      ...st.folders.map((f) => h('div', { class: `mac-perm-row ${f.ok ? 'ok' : 'warn'}` },
        iconEl(f.ok ? 'checkCircle' : 'alert', 16),
        h('div', { class: 'grow' }, h('b', {}, names[f.id] || f.id), h('small', { class: 'muted mono' }, f.path)),
        h('span', { class: `badge ${f.ok ? 'ok' : 'warn'}` }, f.ok ? t('mac_perm_ok') : t('mac_perm_locked')))),
      h('div', { class: 'mac-perm-row' },
        h('div', { class: 'grow' }, h('b', {}, t('mac_mic')), h('small', { class: 'muted' }, t('mac_mic_hint'))),
        st.microphone === 'granted' ? h('span', { class: 'badge ok' }, t('mac_perm_ok')) :
          btn(t('mac_perm_open'), 'shield', async () => {
            if (st.microphone === 'not-determined') await window.prisma.mac.requestMicrophone();
            else await window.prisma.mac.openPrivacy('microphone');
            await render();
          }, 'ghost sm')));
  };
  await render();
  modal({
    title: t('mac_perm_title'),
    kicker: 'macOS',
    body: h('div', { class: 'col gap' },
      h('p', { class: 'muted' }, t('mac_perm_intro')),
      list,
      h('div', { class: 'row gap wrap' },
        btn(t('mac_open_files_privacy'), 'folder', () => window.prisma.mac.openPrivacy('files'), 'primary sm'),
        btn(t('mac_open_fulldisk') + ' (' + t('mac_perm_optional') + ')', 'shield', () => window.prisma.mac.openPrivacy('fullDisk'), 'ghost sm'),
        btn(t('mac_open_photos_privacy'), 'images', () => window.prisma.mac.openPrivacy('photos'), 'ghost sm'),
        btn(t('mac_recheck'), 'refresh', async () => { await render(); toast(t('mac_rechecked'), 'ok'); }, 'ghost sm'))),
  });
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
    const sopts = app.keys.gemini ? segModels([...(ai.models?.gemini?.seg || []), ...(ai.models?.gemini?.list || [])]).map((id) => ({ value: `gemini|${id}`, label: `Gemini · ${id}` })) : [];
    const role = (key, label, hint, options) => {
      const cur = ai[key] ? `${ai[key].provider}|${ai[key].model}` : '';
      return field(label, select([{ value: '', label: options.length ? t('auto') : t('test_a_key_first') }, ...options], cur, (v) => { ai[key] = v ? { provider: v.split('|')[0], model: v.split('|').slice(1).join('|') } : null; saveSettings(); emit('ai-changed'); }), hint);
    };
    roles.append(
      role('agent', t('role_agent'), t('role_agent_hint'), opts),
      role('vision', t('role_vision'), t('role_vision_hint'), opts),
      role('edit', t('role_edit'), t('role_edit_hint'), eopts),
      role('seg', t('role_seg'), t('role_seg_hint'), sopts));
  };

  const renderList = () => {
    list.innerHTML = '';
    for (const p of PROVIDERS) {
      const status = app.keys[p.id];
      const r = results[p.id];
      const input = h('input', { class: 'text mono', type: p.local ? 'text' : 'password', placeholder: p.local ? 'http://localhost:11434' : status || t('paste_key'), value: p.local ? app.keys.ollamaUrl || '' : '', autocomplete: 'off', spellcheck: 'false' });
      const out = h('div', { class: 'prov-result' });
      if (r?.running) out.append(h('span', { class: 'spin' }), h('span', {}, r.msg));
      else if (r?.error) out.append(iconEl('alert', 14), h('span', { class: 'bad', title: scrub(r.error) }, errorLine(r.error)));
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
          p.free ? h('span', { class: `badge free ${p.free}`, title: t(`free_${p.id}`) }, t(p.free === 'trial' ? 'badge_trial' : 'badge_free')) : null,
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
      freeKeysGuide(),
      h('div', { class: 'row gap wrap' },
        field(t('ai_pref'), segmented([{ value: 'quality', label: t('pref_quality') }, { value: 'balanced', label: t('pref_balanced') }, { value: 'speed', label: t('pref_speed') }], ai.pref || 'quality', (v) => { ai.pref = v; saveSettings(); })),
        btn(t('test_all'), 'refresh', testAll, 'ghost')),
      h('div', { class: 'ai-cols' }, list, h('div', {}, h('h4', {}, t('roles')), roles, h('div', { class: 'callout' }, iconEl('shield', 15), h('span', {}, t('keys_private'))), h('div', { class: 'callout' }, iconEl('cloud', 15), h('span', {}, t('ai_cloud_only')))))),
  });
}

// Passo a passo para conseguir uma chave sem pagar (abre fechado depois da primeira chave).
function freeKeysGuide() {
  const order = ['gemini', 'groq', 'openrouter', 'ollama', 'mistral'];
  const rows = PROVIDERS.filter((p) => p.free).sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id)).map((p) =>
    h('li', { class: 'fk-row' },
      h('div', { class: 'fk-head' }, h('b', {}, p.name), h('span', { class: `badge free ${p.free}` }, t(p.free === 'trial' ? 'badge_trial' : 'badge_free')),
        h('a', { href: p.keyUrl, onclick: ext(p.keyUrl), class: 'link' }, t(p.local ? 'free_download' : 'get_key'), iconEl('external', 11))),
      h('span', {}, t(`free_${p.id}`))));
  const hasKey = PROVIDERS.some((p) => !p.special && app.keys[p.id]);
  return h('details', { class: 'free-keys', open: !hasKey },
    h('summary', {}, iconEl('ai', 15), h('span', {}, t('free_keys_title'))),
    h('p', { class: 'muted' }, t('free_keys_intro')),
    h('ol', { class: 'fk-list' }, rows),
    h('p', { class: 'fk-note' }, iconEl('shield', 13), h('span', {}, t('free_keys_privacy'))),
    h('p', { class: 'fk-note' }, iconEl('info', 13), h('span', {}, t('free_keys_paid'))));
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
    kicker: t('about'), title: 'GCP-Fluid Mídia', cls: 'about-modal',
    body: h('div', { class: 'about' },
      h('img', { class: 'about-icon', src: app.iconURL || 'assets/icon.svg', alt: '' }),
      h('p', { class: 'lead' }, t('about_lead')),
      h('p', { class: 'muted' }, `${t('version')} ${app.info.version} · ${app.info.platform === 'android' ? 'Android' : `Electron · ${app.info.platform}`} · GPL-3.0`),
      h('ul', { class: 'feature-list' }, ['about_f1', 'about_f2', 'about_f3', 'about_f4', 'about_f5', 'about_f6'].map((k) => h('li', {}, iconEl('check', 14), t(k)))),
      creditCard(),
      h('p', { class: 'hint' }, t('licenses_note')),
      h('p', { class: 'hint' }, t('about_third_party')),
      h('p', { class: 'hint' }, h('a', { href: '#', onclick: ext('https://github.com/cliqueprojeto/GCP-Fluid-Midia') }, t('about_source')))),
    footer: [btn(t('support'), 'heart', () => openSupport(), 'love'), btn(t('shortcuts'), 'keyboard', () => openShortcuts(), 'ghost')],
  });
}

// ---------- atalhos (personalizáveis) ----------
// Clique num atalho para gravar outra combinação ao vivo; ↺ volta ao padrão.
export function openShortcuts() {
  let rec = null; // { id, index, el, pending }
  let filter = '';
  const grid = h('div', { class: 'shortcuts sc-edit' });
  const count = h('span', { class: 'sc-count muted' });
  const resetAllBtn = btn(t('sc_reset_all'), 'refresh', async () => {
    if (!KM.customCount()) return;
    const ok = await confirmDialog(t('sc_reset_all_q'), t('sc_reset_all_text'), t('sc_reset_all'), true);
    if (!ok) return;
    KM.resetAll(); stopRec(); render(); emit('keymap'); toast(t('sc_reset_done'), 'ok');
  }, 'ghost danger');

  const chips = (combo) => (combo === '' ? [] : combo.split(' / ').map((c, i) => [i ? h('span', { class: 'sc-or' }, '/') : null, h('kbd', {}, c.split(' ').map(KM.comboLabel).join(' '))]));
  const live = (e) => {
    // Prévia dos modificadores enquanto a tecla principal não vem.
    const p = [];
    if (KM.IS_MAC ? e.metaKey : e.ctrlKey) p.push('Mod');
    if (KM.IS_MAC && e.ctrlKey) p.push('Ctrl');
    if (!KM.IS_MAC && e.metaKey) p.push('Meta');
    if (e.altKey) p.push('Alt');
    if (e.shiftKey) p.push('Shift');
    return p.map(KM.keyLabel).join(KM.IS_MAC ? '' : '+');
  };
  const onRecKey = (e) => {
    if (!rec) return;
    e.preventDefault(); e.stopImmediatePropagation();
    if (e.type === 'keyup') { if (!rec.pending) rec.el.querySelector('.sc-live').textContent = live(e) || t('sc_press'); return; }
    const plain = !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey;
    if (e.key === 'Escape' && plain) { stopRec(); render(); return; }
    const combo = KM.comboFromEvent(e);
    if (!combo) { rec.el.querySelector('.sc-live').textContent = `${live(e)}+…`; return; }
    const why = KM.reserved(combo);
    if (why) { rec.el.querySelector('.sc-live').textContent = t(why); return; }
    const clash = KM.conflicts(rec.id, combo);
    if (clash.length) { rec.pending = combo; renderRow(rec.id); return; }
    commit(combo);
  };
  const onRecDown = (e) => { if (rec && !rec.el.contains(e.target)) { stopRec(); render(); } };
  const startRec = (id, index) => {
    stopRec();
    rec = { id, index, el: null, pending: null };
    window.addEventListener('keydown', onRecKey, true);
    window.addEventListener('keyup', onRecKey, true);
    setTimeout(() => document.addEventListener('mousedown', onRecDown, true), 0);
    renderRow(id);
  };
  function stopRec() {
    window.removeEventListener('keydown', onRecKey, true);
    window.removeEventListener('keyup', onRecKey, true);
    document.removeEventListener('mousedown', onRecDown, true);
    rec = null;
  }
  const commit = (combo) => {
    const { id, index } = rec;
    // Tira a combinação das outras ações que a usavam no mesmo modo.
    const moved = KM.conflicts(id, combo);
    for (const o of moved) KM.setBindings(o.id, KM.bindings(o.id).filter((c) => c !== combo));
    const list = [...KM.bindings(id)];
    if (index === null || index >= list.length) list.push(combo); else list[index] = combo;
    KM.setBindings(id, list);
    stopRec(); render(); emit('keymap');
    toast(moved.length ? t('sc_saved_moved', KM.comboLabel(combo), moved.map((o) => t(o.label)).join(', ')) : t('sc_saved', KM.comboLabel(combo)), 'ok');
  };
  const removeKey = (id, i) => { const list = KM.bindings(id).filter((_, k) => k !== i); KM.setBindings(id, list); render(); emit('keymap'); };

  const rows = new Map();
  const actionRow = (a) => {
    const el = h('div', { class: `sc-row ${KM.isCustom(a.id) ? 'custom' : ''}` });
    el.dataset.id = a.id;
    rows.set(a.id, el);
    fillRow(el, a);
    return el;
  };
  function fillRow(el, a) {
    const recording = rec?.id === a.id;
    const keys = KM.bindings(a.id);
    el.className = `sc-row ${KM.isCustom(a.id) ? 'custom' : ''} ${recording ? 'rec' : ''}`;
    let keysEl;
    if (recording && rec.pending) {
      const clash = KM.conflicts(a.id, rec.pending);
      keysEl = h('div', { class: 'sc-keys sc-clash' },
        h('kbd', { class: 'on' }, KM.comboLabel(rec.pending)),
        h('span', { class: 'sc-warn' }, iconEl('alert', 13), t('sc_conflict', clash.map((o) => t(o.label)).join(', '))),
        btn(t('sc_use_anyway'), 'check', () => commit(rec.pending), 'primary xs'),
        btn(t('cancel'), '', () => { stopRec(); render(); }, 'ghost xs'));
    } else if (recording) {
      keysEl = h('div', { class: 'sc-keys' }, h('kbd', { class: 'sc-live on' }, t('sc_press')), h('small', { class: 'muted' }, t('sc_press_hint')));
    } else {
      keysEl = h('div', { class: 'sc-keys' },
        keys.length ? keys.map((c, i) => h('span', { class: 'sc-chip' },
          h('button', { class: 'kbd-btn', type: 'button', title: t('sc_record'), onclick: () => startRec(a.id, i) }, h('kbd', {}, KM.comboLabel(c))),
          keys.length > 1 || KM.isCustom(a.id) ? h('button', { class: 'sc-x', type: 'button', title: t('sc_remove_key'), 'aria-label': t('sc_remove_key'), onclick: () => removeKey(a.id, i) }, '×') : null))
          : h('span', { class: 'muted small' }, t('sc_none')),
        h('button', { class: 'sc-add', type: 'button', title: t('sc_add'), 'aria-label': t('sc_add'), onclick: () => startRec(a.id, null) }, iconEl('plus', 12)));
    }
    el.replaceChildren(
      h('span', { class: 'sc-label' }, t(a.label)),
      keysEl,
      KM.isCustom(a.id) && !recording ? iconBtn('undo', t('sc_reset_one'), () => { KM.resetBinding(a.id); render(); emit('keymap'); }, 'xs sc-reset') : h('span', { class: 'sc-reset-gap' }));
    if (recording) { rec.el = el; }
  }
  function renderRow(id) { const el = rows.get(id); if (el) fillRow(el, KM.action(id)); }
  const fixedRow = ([combo, label]) => h('div', { class: 'sc-row fixed' },
    h('span', { class: 'sc-label' }, t(label)),
    h('div', { class: 'sc-keys' }, chips(combo)),
    h('span', { class: 'sc-reset-gap' }));
  const match = (label, combos) => !filter || t(label).toLowerCase().includes(filter) || combos.some((c) => KM.comboLabel(c).toLowerCase().includes(filter));
  function render() {
    rows.clear();
    const fixed = new Map(KM.FIXED);
    grid.replaceChildren(...KM.GROUPS.map((g) => {
      const acts = KM.ACTIONS.filter((a) => a.group === g && match(a.label, KM.bindings(a.id)));
      const fx = (fixed.get(g) || []).filter(([c, l]) => match(l, [c]));
      if (!acts.length && !fx.length) return null;
      return h('section', {}, h('h4', {}, t(`scg_${g}`)), acts.map(actionRow), fx.map(fixedRow));
    }).filter(Boolean));
    const n = KM.customCount();
    count.textContent = n ? t('sc_customized', n) : t('sc_all_default');
    resetAllBtn.disabled = !n;
    resetAllBtn.classList.toggle('disabled', !n);
  }
  const search = h('input', { class: 'text sc-search', type: 'search', placeholder: t('sc_search'), oninput: (e) => { filter = e.target.value.trim().toLowerCase(); render(); } });
  render();
  modal({
    kicker: t('keyboard'), title: t('shortcuts'), wide: true, cls: 'sc-modal',
    onClose: () => stopRec(),
    body: h('div', {},
      h('div', { class: 'sc-top' }, search, h('p', { class: 'muted small' }, t('sc_custom_hint'), KM.IS_MAC ? [' ', t('sc_mac_hint')] : null)),
      grid),
    footer: [count, h('span', { class: 'grow' }), resetAllBtn],
  });
}

// ---------- Programa padrão para fotos, vídeos e músicas ----------
export async function makeDefaultApp() {
  const P = window.prisma;
  if (!P?.setDefault) { openDefaultAppsGuide(); return; }
  const b = busy(t('def_working'));
  let r;
  try { r = await P.setDefault(); } catch (e) { r = { ok: false, error: String(e?.message || e) }; } finally { b.done(); }
  const plat = app.info?.platform;
  if (r?.ok && plat === 'win32') openDefaultAppsGuide(t('def_win_confirm'));
  else if (r?.ok) toast(t('def_done', r.count || ''), 'ok', 6000);
  else openDefaultAppsGuide(t('def_failed'));
}

export function openDefaultAppsGuide(note = '') {
  const plat = app.info?.platform || (window.prisma?.android ? 'android' : '');
  const isAndroid = !!window.GCPAndroid || /Android/i.test(navigator.userAgent);
  const key = isAndroid ? 'android' : plat === 'win32' ? 'win' : plat === 'darwin' ? 'mac' : 'linux';
  const steps = (k) => t(`def_steps_${k}`).split('|');
  const block = (k, title, icon) => h('div', { class: `sto-card def-os ${k === key ? 'on' : ''}` },
    h('div', { class: 'row gap-sm' }, iconEl(icon, 16), h('b', {}, title), k === key ? h('span', { class: 'badge ok' }, t('def_this_device')) : null),
    h('ol', { class: 'def-steps' }, steps(k).map((x) => h('li', {}, x))));
  const order = [['win', 'Windows', 'monitor'], ['mac', 'macOS', 'monitor'], ['linux', 'Linux', 'monitor'], ['android', 'Android', 'smartphone']]
    .sort((a, b) => (a[0] === key ? -1 : b[0] === key ? 1 : 0));
  const body = h('div', { class: 'col gap' },
    note ? h('div', { class: 'cv-why' }, iconEl('info', 14), h('span', {}, note)) : null,
    h('p', { class: 'muted' }, t('def_intro')),
    ...order.map(([k, title, icon]) => block(k, title, icon)),
    key === 'win' || key === 'mac' ? btn(t('def_open_settings'), 'settings', () => window.prisma?.openDefaultSettings?.(), 'ghost sm') : null);
  modal({ title: t('def_title'), kicker: 'GCP-Fluid Mídia', body });
}
