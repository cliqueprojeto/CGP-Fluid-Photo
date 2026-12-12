// Assistente: conversa com o agente que opera o app. Sem chave configurada,
// os atalhos rápidos continuam funcionando sem chave de IA.
import { app, emit, on, saveSettings } from './state.js';
import { t, lang } from './i18n.js';
import { h, $, iconEl, iconBtn, btn, toast } from './ui.js';
import { runAgent } from './ai.js';
import { openAISetup } from './dialogs.js';
import { localIntent, isStrongIntent } from './intent.js';
import { errorLine } from './errors.js';
import { activeLayer, target } from './target.js';
import { layerName } from './layers-ui.js';

// conv: conversa técnica (com ferramentas) enviada ao modelo; history: o que a tela mostra.
let conv = [];
let history = [];
let running = null;

export function initAssistant() {
  render();
  on('ai-changed', render);
  on('lang', render);
  on('target', refreshTarget);
  on('doc-changed', refreshTarget);
}

// Linha sob o título: onde o assistente vai editar (a camada ativa ou a foto).
function targetLine() {
  const o = app.doc ? activeLayer() : null;
  return h('div', { class: `as-target ${o ? 'on-layer' : ''}`, id: 'as-target', title: t('target_hint') },
    iconEl(o ? 'layers' : 'image', 13), h('span', {}, t('target_editing')), h('b', {}, o ? layerName(o) : t('layer_background_photo')));
}
function refreshTarget() {
  const el = $('#as-target');
  if (el) el.replaceWith(targetLine());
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
  root.append(head, targetLine(), msgs,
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
    else if (m.role === 'event') box.append(h('div', { class: `as-event ${m.kind || ''}` }, iconEl(m.kind === 'error' || m.kind === 'warn' ? 'alert' : 'wrench', 12), m.text));
  }
  if (running) box.append(h('div', { class: 'msg bot typing' }, h('i'), h('i'), h('i')));
  box.scrollTop = box.scrollHeight;
}

// Modelos que recusaram imagens ficam marcados: a próxima conversa já vai sem.
const vKey = (m) => `${m.provider}|${m.model}`;
const canSee = (m) => !app.settings.ai?.noVision?.[vKey(m)];
function markNoVision(m) { (app.settings.ai.noVision ||= {})[vKey(m)] = true; saveSettings(); }
// Outros modelos configurados, para o caso de o escolhido falhar.
function fallbackModels(m) {
  const ai = app.settings.ai || {};
  const out = [];
  const add = (r) => {
    if (!r?.provider || !r?.model || !(app.keys[r.provider] || r.provider === 'ollama')) return;
    if ((r.provider === m.provider && r.model === m.model) || out.some((x) => x.provider === r.provider && x.model === r.model)) return;
    out.push({ provider: r.provider, model: r.model });
  };
  add(ai.vision);
  for (const [pid, info] of Object.entries(ai.models || {})) add({ provider: pid, model: typeof info?.best === 'string' ? info.best : info?.best?.id });
  return out.slice(0, 3);
}

// Como dizer o que foi feito (no passado), por ação.
const DONE_KEY = { replace_color: 'recolor_done', replace_sky: 'sky_done', fix_red_eye: 'redeye_done', portrait_retouch: 'rt_done', set_vignette: 'done_vignette', remove_background: 'bg', remove_people: 'people_removed', apply_filter: 'done_filter', rotate: 'done_rotate', flip: 'done_flip', auto_enhance: 'done_enhance', auto_straighten: 'done_straighten', undo: 'done_undo', redo: 'done_redo' };

// Pedidos que o app entende sozinho (sem IA): executa e diz o que fez.
async function runLocal(acts, afterAI) {
  const names = [];
  try {
    for (const a of acts) {
      if (a.name === 'nudge') {
        const cur = target().adjust[a.args.key] || 0;
        await app.hooks.execTool('set_adjustments', { [a.args.key]: Math.max(-100, Math.min(100, cur + a.args.delta)) });
        names.push(t('done_adjust', t(`adj_${a.args.key}`, a.args.key)));
      } else {
        await app.hooks.execTool(a.name, a.args);
        names.push(t(DONE_KEY[a.name] === 'bg' ? (a.args.invert ? 'subject_removed' : 'bg_removed') : DONE_KEY[a.name] || `tool_name_${a.name}`, a.name));
      }
    }
    history.push({ role: 'assistant', content: t(afterAI ? 'as_done_local_ai' : 'as_done_local', names.join(', ')) });
  } catch (err) {
    history.push({ role: 'event', kind: 'error', text: errorLine(err) });
  }
}

async function submit(input) {
  const text = input.value.trim();
  if (!text || running) return;
  if (!app.doc) { toast(t('open_first'), 'info'); return; }
  const m = model();
  const local = localIntent(text);
  input.value = '';
  const ctrl = new AbortController();
  running = ctrl;
  history.push({ role: 'user', content: text });
  renderMessages();
  try {
    if (!m) {
      if (local) await runLocal(local, false);
      else history.push({ role: 'assistant', content: t('as_need_ai') });
      return;
    }
    let res;
    // Assinatura do documento antes: diz depois se algo mudou de fato.
    const before = app.doc?.signature();
    try {
      res = await runAgent({
        provider: m.provider, model: m.model, lang: lang(), history: conv, userText: withTarget(text), signal: ctrl.signal,
        vision: canSee(m), fallbacks: fallbackModels(m),
        onNoVision: (cur) => { markNoVision(cur); history.push({ role: 'event', text: t('as_no_vision', cur.model) }); renderMessages(); },
        getImage: (max = 1024) => app.hooks.snapshot?.(max),
        execTool: (name, args) => app.hooks.execTool(name, args),
        onEvent: (ev) => {
          if (ev.type === 'text') history.push({ role: 'assistant', content: ev.text });
          else if (ev.type === 'tool') history.push({ role: 'event', text: t(`tool_name_${ev.name}`, ev.name) });
          else if (ev.type === 'tool-error') history.push({ role: 'event', kind: 'error', text: errorLine(ev.error) });
          else if (ev.type === 'fallback') history.push({ role: 'event', text: t('as_fallback', ev.model) });
          renderMessages();
        },
      });
    } catch (err) {
      if (/abort/i.test(String(err?.message))) throw err;
      // A IA falhou: se o pedido é um dos que o app entende, faz assim mesmo.
      conv = [];
      if (local) { history.push({ role: 'event', kind: 'warn', text: errorLine(err) }); await runLocal(local, true); return; }
      throw err;
    }
    // O modelo respondeu sem agir num pedido claro de edição: o app faz.
    if (!res.tools && isStrongIntent(local)) await runLocal(local, true);
    // Uma ferramenta falhou e a foto ficou igual: deixa isso claro, mesmo que o
    // modelo tenha respondido como se tivesse dado certo.
    else if (res.errors && app.doc?.signature() === before) history.push({ role: 'event', kind: 'warn', text: t('as_nothing_changed') });
    // Conversas longas: mantém só os turnos recentes para não estourar o contexto.
    if (conv.length > 40) { const cut = conv.findIndex((x, i) => i >= conv.length - 30 && x.role === 'user'); if (cut > 0) conv = conv.slice(cut); }
  } catch (err) {
    history.push({ role: 'event', kind: 'error', text: /abort/i.test(String(err?.message)) ? t('cancelled') : errorLine(err) });
    conv = [];
  } finally {
    running = null;
    renderMessages();
  }
}

// Diz ao modelo qual é o alvo: com uma camada ativa, a imagem enviada é só ela.
function withTarget(text) {
  const o = activeLayer();
  if (!o) return text;
  return `${text}\n\n[Context: the user selected the layer "${layerName(o)}". The attached image shows ONLY this layer, and every edit, position and coordinate applies only to it. Do not edit the photo behind it.]`;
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
    history.push({ role: 'event', kind: 'error', text: errorLine(err) });
  }
  renderMessages();
}
