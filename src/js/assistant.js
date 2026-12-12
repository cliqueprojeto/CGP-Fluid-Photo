// Assistente: conversa com o agente que opera o app. Sem chave configurada,
// os atalhos rápidos continuam funcionando sem chave de IA.
import { app, emit, on } from './state.js';
import { t, lang } from './i18n.js';
import { h, $, iconEl, iconBtn, btn, toast } from './ui.js';
import { runAgent } from './ai.js';
import { openAISetup } from './dialogs.js';

// conv: conversa técnica (com ferramentas) enviada ao modelo; history: o que a tela mostra.
let conv = [];
let history = [];
let running = null;

export function initAssistant() {
  render();
  on('ai-changed', render);
  on('lang', render);
}

function model() { return app.settings.ai?.agent; }

const QUICK = [
  { id: 'q_enhance', icon: 'sparkles', action: 'auto_enhance' },
  { id: 'q_remove_bg', icon: 'bgRemove', action: 'remove_background' },
  { id: 'q_remove_people', icon: 'users', action: 'remove_people' },
  { id: 'q_straighten', icon: 'ruler', action: 'auto_straighten' },
  { id: 'q_signature', icon: 'signature', action: 'remove_signature_background' },
  { id: 'q_bw', icon: 'contrast', action: 'bw' },
];

function render() {
  const root = $('#assistant');
  if (!root) return;
  root.innerHTML = '';
  const m = model();
  const head = h('header', { class: 'as-head' },
    h('div', { class: 'as-title' }, iconEl('sparkles', 17), h('b', {}, t('assistant'))),
    h('button', { class: 'model-chip', onclick: () => openAISetup(), title: t('configure_ai') }, iconEl(m ? 'bot' : 'key', 13), h('span', {}, m ? m.model : t('configure_ai'))),
    iconBtn('trash', t('clear_chat'), () => { history = []; conv = []; renderMessages(); }, 'sm'),
    iconBtn('x', t('close'), () => emit('toggle-assistant', false), 'sm'));
  const msgs = h('div', { class: 'as-msgs', id: 'as-msgs' });
  const input = h('textarea', { class: 'as-input', rows: 2, placeholder: m ? t('assistant_placeholder') : t('assistant_placeholder_nokey') });
  const send = iconBtn('send', t('send'), () => submit(input), 'primary');
  input.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); submit(input); } });
  root.append(head, msgs,
    h('div', { class: 'as-quick' }, QUICK.map((q) => h('button', { class: 'qchip', onclick: () => quick(q) }, iconEl(q.icon, 13), t(q.id)))),
    h('div', { class: 'as-compose' }, input, send));
  renderMessages();
}

function bubble(role, content) {
  return h('div', { class: `msg ${role}` }, content);
}

function renderMessages() {
  const box = $('#as-msgs');
  if (!box) return;
  box.innerHTML = '';
  if (!history.filter((x) => x.role === 'user' || (x.role === 'assistant' && x.content)).length) {
    box.append(h('div', { class: 'as-empty' },
      h('div', { class: 'as-orb' }, iconEl('sparkles', 26)),
      h('b', {}, t('assistant_hello')),
      h('p', { class: 'muted' }, model() ? t('assistant_intro') : t('assistant_intro_nokey')),
      model() ? null : btn(t('configure_ai'), 'key', () => openAISetup(), 'primary')));
  }
  for (const m of history) {
    if (m.role === 'user') box.append(bubble('user', m.content));
    else if (m.role === 'assistant' && m.content) box.append(bubble('bot', m.content));
    else if (m.role === 'event') box.append(h('div', { class: `as-event ${m.kind || ''}` }, iconEl(m.kind === 'error' ? 'alert' : 'wrench', 12), m.text));
  }
  if (running) box.append(h('div', { class: 'msg bot typing' }, h('i'), h('i'), h('i')));
  box.scrollTop = box.scrollHeight;
}

async function submit(input) {
  const text = input.value.trim();
  if (!text || running) return;
  if (!app.doc) { toast(t('open_first'), 'info'); return; }
  const m = model();
  if (!m) { openAISetup(); return; }
  input.value = '';
  const ctrl = new AbortController();
  running = ctrl;
  history.push({ role: 'user', content: text });
  renderMessages();
  try {
    await runAgent({
      provider: m.provider, model: m.model, lang: lang(), history: conv, userText: text, signal: ctrl.signal,
      getImage: (max = 1024) => app.hooks.snapshot?.(max),
      execTool: (name, args) => app.hooks.execTool(name, args),
      onEvent: (ev) => {
        if (ev.type === 'text') history.push({ role: 'assistant', content: ev.text });
        else if (ev.type === 'tool') history.push({ role: 'event', text: t(`tool_name_${ev.name}`, ev.name) });
        else if (ev.type === 'tool-error') history.push({ role: 'event', kind: 'error', text: ev.error });
        renderMessages();
      },
    });
    // Conversas longas: mantém só os turnos recentes para não estourar o contexto.
    if (conv.length > 40) { const cut = conv.findIndex((x, i) => i >= conv.length - 30 && x.role === 'user'); if (cut > 0) conv = conv.slice(cut); }
  } catch (err) {
    history.push({ role: 'event', kind: 'error', text: String(err.message || err) });
    conv = [];
  } finally {
    running = null;
    renderMessages();
  }
}

async function quick(q) {
  if (!app.doc) { toast(t('open_first'), 'info'); return; }
  history.push({ role: 'user', content: t(q.id) });
  renderMessages();
  try {
    if (q.action === 'bw') await app.hooks.execTool('apply_filter', { id: 'noir', strength: 100 });
    else if (q.action === 'auto_straighten') await app.hooks.execTool('auto_straighten', {});
    else await app.hooks.execTool(q.action, {});
    history.push({ role: 'assistant', content: t('done_ok') });
  } catch (err) {
    history.push({ role: 'event', kind: 'error', text: String(err.message || err) });
  }
  renderMessages();
}
