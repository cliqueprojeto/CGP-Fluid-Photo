// IA na nuvem: vários provedores, teste das chaves com escolha automática do
// melhor modelo, detecção de objetos, preenchimento (remoção) e o agente que
// opera o app por ferramentas. As chaves ficam no processo principal.

export const PROVIDERS = [
  { id: 'gemini', name: 'Google Gemini', kind: 'gemini', keyUrl: 'https://aistudio.google.com/apikey', vision: true, edit: true, free: 'free' },
  { id: 'openai', name: 'OpenAI', kind: 'openai', keyUrl: 'https://platform.openai.com/api-keys', vision: true, edit: true },
  { id: 'anthropic', name: 'Anthropic', kind: 'anthropic', keyUrl: 'https://console.anthropic.com/settings/keys', vision: true },
  { id: 'openrouter', name: 'OpenRouter', kind: 'openai', keyUrl: 'https://openrouter.ai/keys', vision: true, free: 'free' },
  { id: 'xai', name: 'xAI Grok', kind: 'openai', keyUrl: 'https://console.x.ai', vision: true },
  { id: 'mistral', name: 'Mistral', kind: 'openai', keyUrl: 'https://console.mistral.ai/api-keys', vision: true, free: 'trial' },
  { id: 'groq', name: 'Groq', kind: 'openai', keyUrl: 'https://console.groq.com/keys', vision: true, free: 'free' },
  { id: 'ollama', name: 'Ollama (local)', kind: 'openai', keyUrl: 'https://ollama.com/download', vision: true, local: true, free: 'free' },
  { id: 'removebg', name: 'remove.bg', kind: 'removebg', keyUrl: 'https://www.remove.bg/api', special: true },
  { id: 'photoroom', name: 'Photoroom', kind: 'photoroom', keyUrl: 'https://www.photoroom.com/api', special: true },
];

const req = (r) => window.prisma.ai.request(r);
// Cancelar: interrompe as chamadas em andamento (o erro volta como "cancelled").
export const abortAll = () => window.prisma?.ai?.abort?.();

function errText(r) {
  if (r.error) return r.error;
  const j = r.json;
  return (j && (j.error?.message || j.error?.type || j.message || (typeof j.error === 'string' ? j.error : ''))) || r.text || `HTTP ${r.status}`;
}

// ---------- modelos ----------
export async function listModels(pid) {
  let r;
  if (pid === 'gemini') r = await req({ provider: pid, path: '/models?pageSize=1000' });
  else if (pid === 'ollama') r = await req({ provider: pid, path: '/api/tags' });
  else if (pid === 'removebg') r = await req({ provider: pid, path: '/account' });
  else if (pid === 'photoroom') r = await req({ provider: pid, url: 'https://image-api.photoroom.com/v1/account' });
  else r = await req({ provider: pid, path: '/models' });
  if (!r.ok) throw new Error(errText(r));
  const j = r.json || {};
  if (pid === 'removebg' || pid === 'photoroom') return [];
  if (pid === 'gemini') return (j.models || []).filter((m) => (m.supportedGenerationMethods || []).includes('generateContent')).map((m) => ({ id: m.name.replace(/^models\//, ''), label: m.displayName }));
  if (pid === 'ollama') return (j.models || []).map((m) => ({ id: m.name, vision: /llava|vision|vl|gemma3|qwen2\.5vl|minicpm|llama3\.2-vision|moondream|bakllava|granite.*vision|mistral-small3/.test(m.name) }));
  return (j.data || []).map((m) => ({ id: m.id, vision: m.architecture?.input_modalities ? m.architecture.input_modalities.includes('image') : undefined, tools: m.supported_parameters ? m.supported_parameters.includes('tools') : undefined }));
}

const EXCLUDE = /embed|tts|whisper|audio|realtime|transcri|moderation|dall-e|imagen|veo|search|davinci|babbage|instruct|aqa|guard|rerank|ocr|live|native|learnlm|codestral|computer|sora|deep-research|robotics|lyria|-image|image-/i;

function version(id) {
  // Tira datas e tamanhos de parâmetros ("31b", "e4b", "70b"): não são versão.
  const clean = id.toLowerCase().replace(/\d{8}|\d{4}-\d{2}-\d{2}/g, '').replace(/(^|[-_:.])[ae]?\d+(\.\d+)?[bmk](?=$|[-_:.])/g, '$1');
  const m = clean.match(/(\d+(?:[.-]\d+)?)/g);
  if (!m) return 0;
  // "claude-opus-4-5" → 4.5; "gpt-5.1" → 5.1; descarta datas (20250514).
  const nums = m.map((s) => s.replace('-', '.')).map(Number).filter((n) => n < 100);
  return nums.length ? Math.max(...nums) : 0;
}

function tier(id, pref) {
  const s = id.toLowerCase();
  const q = /opus|ultra|(^|-)pro(-|$)|large|grok-4(?!.*fast)|gpt-5(?!.*(mini|nano))|o3(?!-mini)/.test(s) ? 3 : /sonnet|medium|gpt-4\.1(?!-mini|-nano)|gpt-4o(?!-mini)|maverick|pixtral-large/.test(s) ? 2 : /flash(?!-lite)|haiku|mini|small|scout|fast/.test(s) ? 1 : /nano|lite|tiny/.test(s) ? 0 : 1.5;
  if (pref === 'speed') return 3 - q;
  if (pref === 'balanced') return q === 2 ? 3 : q === 1 ? 2.5 : q === 3 ? 2 : 1;
  return q;
}

function visionLikely(pid, m) {
  if (m.vision !== undefined) return m.vision;
  const s = m.id.toLowerCase();
  if (pid === 'gemini' || pid === 'anthropic') return true;
  if (pid === 'openai') return /gpt-4o|gpt-4\.1|gpt-5|o3|o4/.test(s);
  if (pid === 'xai') return /grok-4|vision/.test(s);
  if (pid === 'mistral') return /pixtral|medium|large-2|small-3|mistral-small-latest|mistral-medium/.test(s);
  if (pid === 'groq') return /llama-4|vision/.test(s);
  return false;
}

export function rankModels(pid, models, pref = 'quality') {
  return models
    .filter((m) => !EXCLUDE.test(m.id) && visionLikely(pid, m) && m.tools !== false)
    .map((m) => {
      let score = version(m.id) * 10 + tier(m.id, pref) * 6;
      if (/preview|exp|beta/i.test(m.id)) score -= 2;
      if (/latest$/.test(m.id)) score += 1;
      if (/\d{8}|\d{4}-\d{2}-\d{2}/.test(m.id)) score -= 0.5;
      if (/:free$/.test(m.id)) score -= 8;
      // Na chave do Google, os modelos Gemma não têm o mesmo suporte a ferramentas e visão.
      if (pid === 'gemini' && /gemma/i.test(m.id)) score -= 25;
      return { ...m, score };
    })
    .sort((a, b) => b.score - a.score);
}

// Máscaras de segmentação: só a família 2.5 do Gemini as devolve (a 3 não).
// Modelos do Gemini que traçam contornos (segmentação). A família 2.5 deixou de
// devolver máscaras; da 3 em diante o contorno vem como caminho vetorial. Os
// "pro" seguem melhor a silhueta, os "flash" ficam de reserva.
const SEG_SKIP = /(tts|audio|image|live|embed|lite|omni|nano|banana|customtools|robotics|computer|thinking-exp)/i;
export function segModels(ids) {
  const major = (id) => Number((id.match(/^gemini-(\d+)/) || [])[1] || 0);
  const tier = (id) => (/-pro/.test(id) ? 2 : /-flash/.test(id) ? 1 : 0);
  return [...new Set(ids)].filter((id) => major(id) >= 3 && tier(id) && !SEG_SKIP.test(id)).sort((a, b) => tier(b) - tier(a) || version(b) - version(a));
}
// Detecção só de caixas: rápida, qualquer modelo com visão serve.
export function boxModels(ids) {
  const fast = ['gemini-2.5-flash', 'gemini-flash-latest'];
  const out = fast.filter((id) => ids.includes(id));
  return out.concat(ids.filter((id) => /^gemini-\d/.test(id) && /-flash/.test(id) && !SEG_SKIP.test(id) && !out.includes(id)).sort((a, b) => version(b) - version(a)));
}

export function editModels(pid, models) {
  // Qualidade primeiro (pro > flash > lite), depois a versão mais nova.
  const tier = (id) => (/pro/i.test(id) ? 3 : /lite/i.test(id) ? 1 : 2);
  if (pid === 'gemini') return models.filter((m) => /image/i.test(m.id) && !/imagen/i.test(m.id) && /flash|pro/i.test(m.id)).sort((a, b) => tier(b.id) - tier(a.id) || version(b.id) - version(a.id));
  if (pid === 'openai') return models.filter((m) => /^gpt-image/i.test(m.id)).sort((a, b) => version(b.id) - version(a.id));
  return [];
}

// Imagem de teste 32×32 (metade vermelha, metade azul): confirma visão e ferramentas.
function testImage() {
  const c = document.createElement('canvas');
  c.width = c.height = 32;
  const x = c.getContext('2d');
  x.fillStyle = '#e11d48'; x.fillRect(0, 0, 16, 32);
  x.fillStyle = '#2563eb'; x.fillRect(16, 0, 16, 32);
  return c.toDataURL('image/png');
}

const TEST_TOOL = [{ name: 'report_colors', description: 'Report the two colors seen in the image.', parameters: { type: 'object', properties: { left: { type: 'string' }, right: { type: 'string' } }, required: ['left', 'right'] } }];

export async function testModel(pid, model) {
  const t0 = performance.now();
  try {
    const res = await chat({ provider: pid, model, system: 'You are a test. Always call the tool.', tools: TEST_TOOL, maxTokens: 300,
      messages: [{ role: 'user', content: 'Look at the image and call report_colors with the left and right colors.', images: [testImage()] }] });
    const ms = Math.round(performance.now() - t0);
    const call = res.toolCalls?.[0];
    const txt = JSON.stringify(call?.args || res.text || '').toLowerCase();
    const sawColor = /red|vermelh|rojo|crimson|pink|rosa|magenta/.test(txt) && /blue|azul/.test(txt);
    return { ok: true, ms, tools: !!call, vision: sawColor, score: (call ? 2 : 0) + (sawColor ? 3 : 0) };
  } catch (err) {
    return { ok: false, ms: Math.round(performance.now() - t0), error: String(err.message || err) };
  }
}

// Testa a chave, lista modelos, prova os melhores candidatos e recomenda um.
export async function autoSetup(pid, pref, onStep) {
  onStep?.('list');
  const models = await listModels(pid);
  if (PROVIDERS.find((p) => p.id === pid)?.special) return { ok: true, models: [], best: null, special: true };
  const ranked = rankModels(pid, models, pref);
  const candidates = ranked.slice(0, 3);
  const results = [];
  for (const m of candidates) {
    onStep?.('test', m.id);
    const r = await testModel(pid, m.id);
    results.push({ id: m.id, rank: m.score, ...r });
    if (r.ok && r.tools && r.vision && pref !== 'speed') break;
  }
  const ok = results.filter((r) => r.ok);
  ok.sort((a, b) => (b.score - a.score) || (pref === 'speed' ? a.ms - b.ms : b.rank - a.rank));
  return { ok: true, models: ranked.map((m) => m.id), all: models.map((m) => m.id), tested: results, best: ok[0]?.id || ranked[0]?.id || null, edit: editModels(pid, models).map((m) => m.id), seg: pid === 'gemini' ? segModels(models.map((m) => m.id)) : [] };
}

// ---------- conversa com ferramentas, três formatos de API ----------
function splitDataURL(u) {
  const m = u.match(/^data:([^;]+);base64,(.*)$/);
  return { mime: m[1], data: m[2] };
}

export async function chat({ provider, model, system, messages, tools = [], maxTokens = 2048, temperature }) {
  const p = PROVIDERS.find((x) => x.id === provider);
  if (!p) throw new Error('provider');
  if (p.kind === 'anthropic') return chatAnthropic({ model, system, messages, tools, maxTokens, temperature });
  if (p.kind === 'gemini') return chatGemini({ model, system, messages, tools, maxTokens, temperature });
  return chatOpenAI({ provider, model, system, messages, tools, maxTokens, temperature });
}

async function chatOpenAI({ provider, model, system, messages, tools, maxTokens, temperature }) {
  const msgs = [{ role: 'system', content: system }];
  // Imagens devolvidas por ferramentas vão numa mensagem de usuário depois de
  // todas as respostas de ferramenta do mesmo turno (a API exige essa ordem).
  let pendingImages = [];
  const flushImages = () => {
    if (pendingImages.length) msgs.push({ role: 'user', content: [{ type: 'text', text: 'Updated image after the tools:' }, ...pendingImages.map((u) => ({ type: 'image_url', image_url: { url: u } }))] });
    pendingImages = [];
  };
  for (const m of messages) {
    if (m.role !== 'tool') flushImages();
    if (m.role === 'user') {
      msgs.push({ role: 'user', content: m.images?.length ? [{ type: 'text', text: m.content }, ...m.images.map((u) => ({ type: 'image_url', image_url: { url: u } }))] : m.content });
    } else if (m.role === 'assistant') {
      const a = { role: 'assistant', content: m.content || null };
      if (m.toolCalls?.length) a.tool_calls = m.toolCalls.map((c) => ({ id: c.id, type: 'function', function: { name: c.name, arguments: JSON.stringify(c.args || {}) } }));
      msgs.push(a);
    } else if (m.role === 'tool') {
      msgs.push({ role: 'tool', tool_call_id: m.toolCallId, content: m.content });
      if (m.images?.length) pendingImages = m.images;
    }
  }
  flushImages();
  const body = { model, messages: msgs };
  if (tools.length) body.tools = tools.map((t) => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.parameters } }));
  if (provider === 'openai') body.max_completion_tokens = Math.max(maxTokens, /gpt-5|o\d/.test(model) ? 4096 : maxTokens);
  else body.max_tokens = maxTokens;
  if (temperature !== undefined && !/gpt-5|o\d/.test(model)) body.temperature = temperature;
  const path = provider === 'ollama' ? '/v1/chat/completions' : '/chat/completions';
  const r = await req({ provider, path, body });
  if (!r.ok) throw new Error(errText(r));
  const msg = r.json.choices?.[0]?.message || {};
  return {
    text: typeof msg.content === 'string' ? msg.content : Array.isArray(msg.content) ? msg.content.map((c) => c.text || '').join('') : '',
    toolCalls: (msg.tool_calls || []).map((c) => ({ id: c.id, name: c.function.name, args: safeJSON(c.function.arguments) })),
  };
}

async function chatAnthropic({ model, system, messages, tools, maxTokens, temperature }) {
  const msgs = [];
  const push = (role, blocks) => {
    const last = msgs[msgs.length - 1];
    if (last && last.role === role) last.content.push(...blocks); else msgs.push({ role, content: blocks });
  };
  for (const m of messages) {
    if (m.role === 'user') push('user', [...(m.images || []).map((u) => { const { mime, data } = splitDataURL(u); return { type: 'image', source: { type: 'base64', media_type: mime, data } }; }), { type: 'text', text: m.content }]);
    else if (m.role === 'assistant') push('assistant', m.raw || [...(m.content ? [{ type: 'text', text: m.content }] : []), ...(m.toolCalls || []).map((c) => ({ type: 'tool_use', id: c.id, name: c.name, input: c.args || {} }))]);
    else if (m.role === 'tool') push('user', [{ type: 'tool_result', tool_use_id: m.toolCallId, content: [{ type: 'text', text: m.content }, ...(m.images || []).map((u) => { const { mime, data } = splitDataURL(u); return { type: 'image', source: { type: 'base64', media_type: mime, data } }; })] }]);
  }
  const body = { model, system, max_tokens: maxTokens, messages: msgs };
  if (tools.length) body.tools = tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.parameters }));
  if (temperature !== undefined) body.temperature = temperature;
  const r = await req({ provider: 'anthropic', path: '/messages', body });
  if (!r.ok) throw new Error(errText(r));
  const content = r.json.content || [];
  return {
    text: content.filter((b) => b.type === 'text').map((b) => b.text).join(''),
    toolCalls: content.filter((b) => b.type === 'tool_use').map((b) => ({ id: b.id, name: b.name, args: b.input })),
    raw: content,
  };
}

function geminiSchema(s) {
  // A API do Gemini aceita um subconjunto do JSON Schema.
  if (!s || typeof s !== 'object') return s;
  const out = {};
  for (const [k, v] of Object.entries(s)) {
    if (k === 'additionalProperties' || k === '$schema' || k === 'default') continue;
    if (k === 'properties') out.properties = Object.fromEntries(Object.entries(v).map(([pk, pv]) => [pk, geminiSchema(pv)]));
    else if (k === 'items') out.items = geminiSchema(v);
    else out[k] = v;
  }
  return out;
}

async function chatGemini({ model, system, messages, tools = [], maxTokens = 2048, temperature, raw, timeout = 240000 }) {
  const contents = [];
  const push = (role, parts) => {
    const last = contents[contents.length - 1];
    if (last && last.role === role) last.parts.push(...parts); else contents.push({ role, parts });
  };
  for (const m of messages) {
    if (m.role === 'user') push('user', [{ text: m.content }, ...(m.images || []).map((u) => { const { mime, data } = splitDataURL(u); return { inlineData: { mimeType: mime, data } }; })]);
    else if (m.role === 'assistant') push('model', (m.rawProvider === undefined || m.rawProvider === 'gemini') && m.raw ? m.raw : [...(m.content ? [{ text: m.content }] : []), ...(m.toolCalls || []).map((c) => ({ functionCall: { name: c.name, args: c.args || {} }, thoughtSignature: 'skip_thought_signature_validator' }))]);
    else if (m.role === 'tool') push('user', [{ functionResponse: { name: m.name, response: { result: m.content } } }, ...(m.images || []).map((u) => { const { mime, data } = splitDataURL(u); return { inlineData: { mimeType: mime, data } }; })]);
  }
  const body = { contents, generationConfig: { maxOutputTokens: Math.max(maxTokens, 2048) } };
  if (system) body.systemInstruction = { parts: [{ text: system }] };
  if (temperature !== undefined) body.generationConfig.temperature = temperature;
  if (tools.length) body.tools = [{ functionDeclarations: tools.map((t) => ({ name: t.name, description: t.description, parameters: geminiSchema(t.parameters) })) }];
  if (raw) Object.assign(body.generationConfig, raw);
  const r = await req({ provider: 'gemini', path: `/models/${model}:generateContent`, body, timeout });
  if (!r.ok) throw new Error(errText(r));
  const parts = r.json.candidates?.[0]?.content?.parts || [];
  if (!parts.length && r.json.promptFeedback?.blockReason) throw new Error(`blocked: ${r.json.promptFeedback.blockReason}`);
  return {
    text: parts.filter((p) => p.text && !p.thought).map((p) => p.text).join(''),
    toolCalls: parts.filter((p) => p.functionCall).map((p, i) => ({ id: `g${Date.now()}${i}`, name: p.functionCall.name, args: p.functionCall.args || {} })),
    images: parts.filter((p) => p.inlineData && /^image\//.test(p.inlineData.mimeType)).map((p) => `data:${p.inlineData.mimeType};base64,${p.inlineData.data}`),
    raw: parts,
  };
}

function safeJSON(s) { try { return typeof s === 'string' ? JSON.parse(s || '{}') : s || {}; } catch { return {}; } }

export function extractJSON(text) {
  const t = String(text || '').replace(/```(?:json)?/g, '');
  const a = t.indexOf('['), o = t.indexOf('{');
  const start = a >= 0 && (o < 0 || a < o) ? a : o;
  if (start < 0) return null;
  const end = Math.max(t.lastIndexOf(']'), t.lastIndexOf('}'));
  try { return JSON.parse(t.slice(start, end + 1)); } catch { return null; }
}

// ---------- detecção (caixas) ----------
const lang = () => (typeof navigator !== 'undefined' && navigator.language) || 'en';
const toBox = (b) => { const [y0, x0, y1, x1] = b.map(Number); return { x: Math.min(x0, x1) / 1000, y: Math.min(y0, y1) / 1000, w: Math.abs(x1 - x0) / 1000, h: Math.abs(y1 - y0) / 1000 }; };
export async function detect({ provider, model, image, query }) {
  const what = query ? `every instance of: ${query}` : 'all distinct, prominent objects, people and elements';
  const prompt = `Detect ${what} in the image. Output ONLY a JSON array (max 25 items) of objects with keys "label" (short, in the user's language: ${lang()}) and "box_2d" as [ymin, xmin, ymax, xmax] with integer coordinates normalized to 0-1000. No other text.`;
  const system = 'You are a precise visual detector. Coordinates must tightly enclose each object.';
  const res = provider === 'gemini'
    ? await chatGemini({ model, system, messages: [{ role: 'user', content: prompt, images: [image.dataURL] }], maxTokens: 8192, temperature: 0.1, raw: /2\.5-flash/.test(model) ? { thinkingConfig: { thinkingBudget: 0 } } : undefined })
    : await chat({ provider, model, system, messages: [{ role: 'user', content: prompt, images: [image.dataURL] }], maxTokens: 8192, temperature: 0.1 });
  const arr = extractJSON(res.text);
  if (!Array.isArray(arr)) throw new Error('no-json');
  return arr.filter((d) => Array.isArray(d.box_2d || d.box) && (d.box_2d || d.box).length === 4).map((d) => ({ label: String(d.label || '?'), box: toBox(d.box_2d || d.box) }));
}

// ---------- segmentação (contornos) ----------
// O Gemini traça o contorno como caminho SVG em coordenadas 0..1000 da imagem
// enviada. Pode vir também como polígono (lista de números) ou PNG (modelos antigos).
export function parseShape(mask, box) {
  if (!mask) return null;
  if (typeof mask === 'string') {
    const m = mask.trim();
    if (/^data:image\//.test(m) || /^iVBOR/.test(m)) return { kind: 'png', url: m.startsWith('data:') ? m : `data:image/png;base64,${m}` };
    if (/^[Mm]/.test(m)) return { kind: 'path', d: fixAxes(m, box) };
    return null;
  }
  if (Array.isArray(mask)) {
    let pts = [];
    if (mask.every((v) => typeof v === 'number')) for (let i = 0; i + 1 < mask.length; i += 2) pts.push([mask[i], mask[i + 1]]);
    else if (mask.every((v) => Array.isArray(v) && v.length >= 2)) pts = mask.map((v) => [Number(v[0]), Number(v[1])]);
    else if (mask.every((v) => v && typeof v === 'object' && 'x' in v && 'y' in v)) return mask.length < 3 ? null : { kind: 'poly', pts: mask.map((v) => [Number(v.x), Number(v.y)]) };
    if (pts.length < 3) return null;
    // Sem rótulo de eixo: a ordem que bate com a caixa é a certa.
    if (box && axisScore(pts.map(([a, b]) => [b, a]), box) > axisScore(pts, box) + 0.15) pts = pts.map(([a, b]) => [b, a]);
    return { kind: 'poly', pts };
  }
  return null;
}
// IoU entre a caixa do contorno (pontos x,y) e a caixa informada (0..1).
function axisScore(pts, box) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of pts) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  const bx0 = box.x * 1000, by0 = box.y * 1000, bx1 = (box.x + box.w) * 1000, by1 = (box.y + box.h) * 1000;
  const iw = Math.max(0, Math.min(x1, bx1) - Math.max(x0, bx0)), ih = Math.max(0, Math.min(y1, by1) - Math.max(y0, by0));
  const inter = iw * ih, uni = (x1 - x0) * (y1 - y0) + (bx1 - bx0) * (by1 - by0) - inter;
  return uni > 0 ? inter / uni : 0;
}
// Caminhos absolutos com coordenadas trocadas (y x) são corrigidos pela caixa.
function fixAxes(d, box) {
  // Comandos relativos, H, V e arcos não alternam x/y: ficam como vieram.
  if (!box || /[a-yHVA]/.test(d.replace(/e[-+]?\d/g, ''))) return d;
  const nums = (d.match(/-?\d*\.?\d+(?:e[-+]?\d+)?/g) || []).map(Number);
  if (nums.length < 6 || nums.length % 2) return d;
  const pts = [];
  for (let i = 0; i < nums.length; i += 2) pts.push([nums[i], nums[i + 1]]);
  if (axisScore(pts.map(([a, b]) => [b, a]), box) <= axisScore(pts, box) + 0.15) return d;
  let k = 0;
  const sw = [];
  for (const [a, b] of pts) sw.push(b, a);
  return d.replace(/-?\d*\.?\d+(?:e[-+]?\d+)?/g, () => String(sw[k++]));
}

export async function segment({ model, image, query, point, single = false, maxItems = 12 }) {
  const target = point
    ? `the single object located at the point [${Math.round(point.y * 1000)}, ${Math.round(point.x * 1000)}] ([y, x] normalized 0-1000). Return exactly one item: the whole object that contains this point`
    : single ? `the main object in the center of this image (${query || 'the object'}). Return exactly one item`
      : query ? `every instance of: ${query}` : 'the main foreground subject(s)';
  const prompt = `Segment ${target}. Output ONLY a JSON array (max ${maxItems} items). Each item: "label" (short, in ${lang()}), "box_2d" [ymin, xmin, ymax, xmax] normalized 0-1000, and "mask": an SVG path string (absolute M/L/C/Q/Z commands) tracing the exact outline of the object, coordinates "x y" normalized 0-1000 over the full image, following the silhouette closely (hair, hands, feet, thin parts).`;
  // Um contorno demora segundos; travado além de um minuto, vale tentar outro modelo.
  const res = await chatGemini({ model, system: 'You are a precise image segmentation engine. Outlines must follow object edges tightly.', messages: [{ role: 'user', content: prompt, images: [image.dataURL] }], maxTokens: 16384, temperature: 0.4, timeout: 50000 });
  const arr = extractJSON(res.text);
  if (!Array.isArray(arr)) throw new Error('no-json');
  return arr.filter((d) => Array.isArray(d.box_2d || d.box) && (d.box_2d || d.box).length === 4).map((d) => {
    const box = toBox(d.box_2d || d.box);
    return { label: String(d.label || '?'), box, shape: parseShape(d.mask ?? d.path ?? d.polygon, box) };
  });
}

// ---------- remoção pela nuvem ----------
export async function removeBgService(pid, pngBytes) {
  if (pid === 'removebg') {
    const r = await req({ provider: 'removebg', path: '/removebg', multipart: { image_file: { bytes: pngBytes, type: 'image/png', filename: 'image.png' }, size: 'auto', format: 'png' }, binary: true });
    if (!r.ok) throw new Error(r.text || `HTTP ${r.status}`);
    return r.bytes;
  }
  const r = await req({ provider: 'photoroom', path: '/segment', multipart: { image_file: { bytes: pngBytes, type: 'image/png', filename: 'image.png' } }, binary: true });
  if (!r.ok) throw new Error(r.text || `HTTP ${r.status}`);
  return r.bytes;
}

// Preenche a área marcada com um modelo de edição de imagem.
export async function cloudInpaint({ provider, model, imageURL, maskURL, overlayURL, prompt }) {
  const instruction = prompt || 'Remove the object(s) highlighted in red in the second image from the first image. Fill the area with a natural, seamless continuation of the surrounding background (texture, lighting, perspective, shadows). Do not change anything else. Return only the edited image at the same framing.';
  if (provider === 'gemini') {
    const res = await chatGemini({ model, system: '', maxTokens: 8192, messages: [{ role: 'user', content: instruction, images: [imageURL, overlayURL] }], raw: { responseModalities: ['IMAGE', 'TEXT'] } });
    if (!res.images?.length) throw new Error(res.text || 'no-image');
    return res.images[0];
  }
  if (provider === 'openai') {
    const b = (u) => Uint8Array.from(atob(u.split(',')[1]), (c) => c.charCodeAt(0));
    const r = await req({ provider: 'openai', path: '/images/edits', timeout: 300000, multipart: { model, prompt: 'Remove the masked content and fill it naturally with the surrounding background. Keep everything else identical.', image: { bytes: b(imageURL), type: 'image/png', filename: 'image.png' }, mask: { bytes: b(maskURL), type: 'image/png', filename: 'mask.png' }, size: 'auto', quality: 'high', n: '1' } });
    if (!r.ok) throw new Error(errText(r));
    const d = r.json.data?.[0];
    if (d?.b64_json) return `data:image/png;base64,${d.b64_json}`;
    throw new Error('no-image');
  }
  throw new Error('provider-no-edit');
}

// Edição livre por instrução (ex.: "deixe o céu ao pôr do sol").
export async function cloudEdit({ provider, model, imageURL, prompt }) {
  if (provider === 'gemini') {
    const res = await chatGemini({ model, system: '', maxTokens: 8192, messages: [{ role: 'user', content: `${prompt}\nKeep the same framing and resolution. Return only the edited image.`, images: [imageURL] }], raw: { responseModalities: ['IMAGE', 'TEXT'] } });
    if (!res.images?.length) throw new Error(res.text || 'no-image');
    return res.images[0];
  }
  if (provider === 'openai') {
    const b = Uint8Array.from(atob(imageURL.split(',')[1]), (c) => c.charCodeAt(0));
    const r = await req({ provider: 'openai', path: '/images/edits', timeout: 300000, multipart: { model, prompt, image: { bytes: b, type: 'image/png', filename: 'image.png' }, size: 'auto', quality: 'high' } });
    if (!r.ok) throw new Error(errText(r));
    return `data:image/png;base64,${r.json.data[0].b64_json}`;
  }
  throw new Error('provider-no-edit');
}

// ---------- agente ----------
export const AGENT_TOOLS = [
  { name: 'get_state', description: 'Get the current app state: open image (size, name), adjustments, filter, objects on the image, open panel, library images, theme and language.', parameters: { type: 'object', properties: {} } },
  { name: 'set_adjustments', description: 'Set image adjustments. Values from -100 to 100 (hue -180..180; sharpness, blur, grain, fade 0..100). Only include keys to change.', parameters: { type: 'object', properties: { exposure: { type: 'number' }, brightness: { type: 'number' }, contrast: { type: 'number' }, highlights: { type: 'number' }, shadows: { type: 'number' }, whites: { type: 'number' }, blacks: { type: 'number' }, temperature: { type: 'number' }, tint: { type: 'number' }, saturation: { type: 'number' }, vibrance: { type: 'number' }, hue: { type: 'number' }, clarity: { type: 'number' }, sharpness: { type: 'number' }, blur: { type: 'number' }, vignette: { type: 'number' }, grain: { type: 'number' }, fade: { type: 'number' } } } },
  { name: 'auto_enhance', description: 'Automatically enhance exposure, contrast, white balance and color.', parameters: { type: 'object', properties: {} } },
  { name: 'list_filters', description: 'List every filter id grouped by category, including film emulations (color negative, slide, B&W, motion picture, instant, lomo), negatives and comic filters.', parameters: { type: 'object', properties: {} } },
  { name: 'apply_filter', description: 'Apply a filter preset (call list_filters for film emulations and comic filters). ids: none, vivid, luminous, warm, cool, cinema, teal, golden, pastel, retro, film, drama, fade, arctic, rose, mono, noir, silver, sepia, vintage.', parameters: { type: 'object', properties: { id: { type: 'string' }, strength: { type: 'number', description: '0-100' } }, required: ['id'] } },
  { name: 'rotate', description: 'Rotate the image by 90 degrees.', parameters: { type: 'object', properties: { direction: { type: 'string', enum: ['cw', 'ccw'] } }, required: ['direction'] } },
  { name: 'flip', description: 'Mirror the image.', parameters: { type: 'object', properties: { axis: { type: 'string', enum: ['horizontal', 'vertical'] } }, required: ['axis'] } },
  { name: 'straighten', description: 'Rotate by a precise angle in degrees (-45..45) and crop to remove empty corners.', parameters: { type: 'object', properties: { angle: { type: 'number' } }, required: ['angle'] } },
  { name: 'crop', description: 'Crop to a rectangle given as fractions of the image (0..1), or to an aspect ratio centered on the subject.', parameters: { type: 'object', properties: { x: { type: 'number' }, y: { type: 'number' }, w: { type: 'number' }, h: { type: 'number' }, aspect: { type: 'string', description: 'e.g. 1:1, 4:5, 16:9, 9:16' } } } },
  { name: 'resize', description: 'Resize the image in pixels (keeps aspect if only one side is given).', parameters: { type: 'object', properties: { width: { type: 'number' }, height: { type: 'number' } } } },
  { name: 'detect_objects', description: 'Detect objects/people in the image. Returns ids, labels and boxes (fractions 0..1) and shows them on screen.', parameters: { type: 'object', properties: { query: { type: 'string', description: 'What to look for, e.g. "people", "trash can", "text". Empty = everything.' } } } },
  { name: 'remove_objects', description: 'Precisely remove objects from the photo and fill the background (inpainting). Use detection ids, a text query, or boxes (fractions 0..1).', parameters: { type: 'object', properties: { ids: { type: 'array', items: { type: 'number' } }, query: { type: 'string' }, boxes: { type: 'array', items: { type: 'object', properties: { x: { type: 'number' }, y: { type: 'number' }, w: { type: 'number' }, h: { type: 'number' } } } } } } },
  { name: 'remove_people', description: 'Remove all people (or the people matched by query) from the photo, filling the background.', parameters: { type: 'object', properties: { query: { type: 'string' } } } },
  { name: 'remove_background', description: 'Remove the background leaving the subject on transparency (precise). Optionally replace with a color.', parameters: { type: 'object', properties: { subject: { type: 'string', description: 'auto, person, product, object' }, replace_color: { type: 'string', description: 'hex color, optional' }, invert: { type: 'boolean', description: 'true = remove the SUBJECT and keep the background' } } } },
  { name: 'remove_signature_background', description: 'Remove the paper background from a scanned signature/stamp/drawing, keeping the ink on transparency.', parameters: { type: 'object', properties: { ink: { type: 'string', enum: ['original', 'black', 'blue'] } } } },
  { name: 'keep_only', description: 'Cut out only the matched object(s) onto a transparent background.', parameters: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] } },
  { name: 'replace_color', description: 'Change one color of the photo into another, keeping light and texture (e.g. a green aurora to purple, a red car to blue, yellow flowers to pink). from/to: color names in any language (verde, roxo, green, purple…) or #hex. area (optional): which object to limit it to, e.g. "car", "dress", "aurora". Omit from to recolor the dominant color of the area. tolerance (optional) in hue degrees.', parameters: { type: 'object', properties: { from: { type: 'string' }, to: { type: 'string' }, area: { type: 'string' }, tolerance: { type: 'number' }, strength: { type: 'number', description: '10..100, default 100' } }, required: ['to'] } },
  { name: 'replace_sky', description: 'Replace the sky with a new one. presets: blue, clouds, sunset, golden, pastel, dramatic, night, aurora. harmonize 0..100 matches the light and color of the rest of the photo to the new sky (default 40).', parameters: { type: 'object', properties: { preset: { type: 'string', enum: ['blue', 'clouds', 'sunset', 'golden', 'pastel', 'dramatic', 'night', 'aurora'] }, harmonize: { type: 'number' } }, required: ['preset'] } },
  { name: 'fix_red_eye', description: 'Remove red eyes caused by camera flash.', parameters: { type: 'object', properties: {} } },
  { name: 'portrait_retouch', description: 'Portrait retouching on every face (or body). kinds: beautify (all-in-one), smooth (skin), pimples, spots (blemishes/marks), tone_even (less redness), tone_light, tone_tan, tone_rosy, tone_warm, tone_cool, eyes_bright, eyes_big, dark_circles, eye_color (color required), teeth (whiten), lips (color required), brow_define, brow_lift, face_slim, face_long, nose_small, nose_long, nose_flat, nose_thin, slim (body), widen (body), hair (hair color, color required). amount 0..100 (default 50). color: a color name or #hex.', parameters: { type: 'object', properties: { kind: { type: 'string' }, amount: { type: 'number' }, color: { type: 'string' } }, required: ['kind'] } },
  { name: 'set_vignette', description: 'Vignette. amount -100..100 (negative lightens). preset: classic, soft, dramatic, white, cinema, spot, focus, dream, tilt, warm, cool, frame. Or configure: style highlight|color|paint|blur, shape oval|circle|rect|hbars|vbars, mid 0..100, feather 0..100, round -100..100, color #hex (paint style), invert boolean (affect the center), cx/cy -100..100 (center offset).', parameters: { type: 'object', properties: { amount: { type: 'number' }, preset: { type: 'string' }, style: { type: 'string' }, shape: { type: 'string' }, mid: { type: 'number' }, feather: { type: 'number' }, round: { type: 'number' }, color: { type: 'string' }, invert: { type: 'boolean' }, cx: { type: 'number' }, cy: { type: 'number' } } } },
  { name: 'describe_image', description: 'Get a short description of what the photo shows (objects, colors, people, sky). Use it when you cannot see the image yourself.', parameters: { type: 'object', properties: {} } },
  { name: 'generative_edit', description: 'Free-form generative edit of the whole image from an instruction (requires an image-editing model).', parameters: { type: 'object', properties: { prompt: { type: 'string' } }, required: ['prompt'] } },
  { name: 'add_text', description: 'Add text on the image. x,y are the CENTER of the text as fractions (0..1); the text is kept inside the image.', parameters: { type: 'object', properties: { text: { type: 'string' }, x: { type: 'number' }, y: { type: 'number' }, size: { type: 'number', description: 'font size as fraction of image height, e.g. 0.06' }, color: { type: 'string' }, background: { type: 'string' }, bold: { type: 'boolean' }, font: { type: 'string', enum: ['sans', 'mono', 'serif', 'display', 'hand'] } }, required: ['text'] } },
  { name: 'add_shape', description: 'Draw a shape: rect, ellipse, arrow, line, highlight (spotlight), blur, pixelate, counter. Coordinates are fractions 0..1.', parameters: { type: 'object', properties: { type: { type: 'string', enum: ['rect', 'ellipse', 'arrow', 'line', 'spotlight', 'blur', 'pixelate', 'counter'] }, x: { type: 'number' }, y: { type: 'number' }, w: { type: 'number' }, h: { type: 'number' }, x2: { type: 'number' }, y2: { type: 'number' }, color: { type: 'string' }, width: { type: 'number' } }, required: ['type', 'x', 'y'] } },
  { name: 'add_sticker', description: 'Add an emoji sticker or a text badge. Provide emoji (a single emoji character) or badge text.', parameters: { type: 'object', properties: { emoji: { type: 'string' }, badge: { type: 'string' }, x: { type: 'number' }, y: { type: 'number' }, size: { type: 'number', description: 'fraction of image width' } } } },
  { name: 'set_editor_mode', description: 'Switch the editor between simple mode and develop mode (professional photographic controls: tone curve, color mixer, color grading, detail, local masks).', parameters: { type: 'object', properties: { mode: { type: 'string', enum: ['simple', 'develop'] } }, required: ['mode'] } },
  { name: 'develop', description: 'Professional develop controls. Include only what changes. texture, dehaze: -100..100. black_and_white: boolean. hsl: { <band>: { hue, sat, lum } } with bands red, orange, yellow, green, aqua, blue, purple, magenta (-100..100). bw_mix: { <band>: -100..100 }. grading: { shadows|mids|highs|global: { hue 0..360, sat 0..100, lum -100..100 } }, grading_blend 0..100, grading_balance -100..100. curve: { highlights, lights, darks, shadows } -100..100. sharpen_radius 5..30, sharpen_detail 0..100, sharpen_masking 0..100, noise_luminance 0..100, noise_color 0..100, vignette_midpoint 0..100, vignette_roundness -100..100, vignette_feather 0..100, grain_size 0..100, grain_roughness 0..100.', parameters: { type: 'object', properties: { texture: { type: 'number' }, dehaze: { type: 'number' }, black_and_white: { type: 'boolean' }, hsl: { type: 'object' }, bw_mix: { type: 'object' }, grading: { type: 'object' }, grading_blend: { type: 'number' }, grading_balance: { type: 'number' }, curve: { type: 'object' }, sharpen_radius: { type: 'number' }, sharpen_detail: { type: 'number' }, sharpen_masking: { type: 'number' }, noise_luminance: { type: 'number' }, noise_color: { type: 'number' }, vignette_midpoint: { type: 'number' }, vignette_roundness: { type: 'number' }, vignette_feather: { type: 'number' }, grain_size: { type: 'number' }, grain_roughness: { type: 'number' } } } },
  { name: 'apply_develop_preset', description: 'Apply a develop preset with an amount in percent (0..200, default 100). ids: golden_hour, teal_orange, faded_matte, crisp_landscape, soft_portrait, moody, bright_airy, cinematic, selenium, sepia_print, hc_bw, soft_bw, urban, autumn, vivid_food, night_city, pastel_dream, cross_process.', parameters: { type: 'object', properties: { id: { type: 'string' }, amount: { type: 'number' } }, required: ['id'] } },
  { name: 'add_local_adjustment', description: 'Adjust only part of the photo. kind linear: gradient from x0,y0 (full effect) to x1,y1 (no effect), fractions 0..1 — e.g. darken a sky with x0:0.5,y0:0,x1:0.5,y1:0.5. kind radial: ellipse cx, cy, rx, ry (fractions), feather 0..100, invert to affect the outside (spotlight). adjust: { exposure, contrast, highlights, shadows, whites, blacks, temperature, tint, saturation, clarity, dehaze } -100..100.', parameters: { type: 'object', properties: { kind: { type: 'string', enum: ['linear', 'radial'] }, x0: { type: 'number' }, y0: { type: 'number' }, x1: { type: 'number' }, y1: { type: 'number' }, cx: { type: 'number' }, cy: { type: 'number' }, rx: { type: 'number' }, ry: { type: 'number' }, feather: { type: 'number' }, invert: { type: 'boolean' }, adjust: { type: 'object' } }, required: ['kind', 'adjust'] } },
  { name: 'create_collage', description: 'Create a photo collage, magazine page or comic page from library photos. source: selected (marked in the gallery), all, or current (the open photo). count 1..20. layout: grid, hero, columns, mosaic, magazine, comic, diagonal, scatter, circles, honeycomb. design: minimal, gallery, rounded, noir, polaroid, scrapbook, magazine, comic, comiccover, popart, manga, vintage, film, neon, pastel, kraft. page: p45, sq, p34, p23, story, wide, l43, l32, a4p, a4l, comic, gibi.', parameters: { type: 'object', properties: { source: { type: 'string', enum: ['selected', 'all', 'current'] }, count: { type: 'number' }, layout: { type: 'string' }, design: { type: 'string' }, page: { type: 'string' } } } },
  { name: 'add_comic_page', description: 'Add a page to the open collage/comic project, optionally duplicating the current page.', parameters: { type: 'object', properties: { duplicate: { type: 'boolean' } } } },
  { name: 'add_balloon', description: 'Add a comic balloon with text. kind: speech, thought, shout, whisper, caption (narration box), electric (radio/robot), round, scream. x,y: balloon center; tail_x, tail_y: the speaker it points to; width: fraction of the image width. All fractions 0..1.', parameters: { type: 'object', properties: { kind: { type: 'string' }, text: { type: 'string' }, x: { type: 'number' }, y: { type: 'number' }, tail_x: { type: 'number' }, tail_y: { type: 'number' }, width: { type: 'number' } }, required: ['text'] } },
  { name: 'add_styled_text', description: 'Add lettering with a ready-made style: hq_title, sfx (onomatopoeia such as POW!, BAM!, CABUM!), meme, cover, headline, invite, neon, tag, caption, watermark, retro, stamp, manga_sfx, elegant. x,y: center, fractions 0..1.', parameters: { type: 'object', properties: { style: { type: 'string' }, text: { type: 'string' }, x: { type: 'number' }, y: { type: 'number' } }, required: ['style', 'text'] } },
  { name: 'clear_objects', description: 'Remove all drawings, texts and stickers.', parameters: { type: 'object', properties: {} } },
  { name: 'undo', description: 'Undo the last change.', parameters: { type: 'object', properties: { steps: { type: 'number' } } } },
  { name: 'redo', description: 'Redo.', parameters: { type: 'object', properties: {} } },
  { name: 'reset', description: 'Discard all edits and go back to the original image.', parameters: { type: 'object', properties: {} } },
  { name: 'export_image', description: 'Save/export the edited image. Formats: png, jpg, webp, bmp, tiff, ico, pdf. Transparent PNG keeps transparency.', parameters: { type: 'object', properties: { format: { type: 'string' }, quality: { type: 'number' } } } },
  { name: 'copy_to_clipboard', description: 'Copy the edited image to the clipboard.', parameters: { type: 'object', properties: {} } },
  { name: 'open_print', description: 'Open the print dialog with a paper/layout preset.', parameters: { type: 'object', properties: { paper: { type: 'string' }, layout: { type: 'string' } } } },
  { name: 'navigate', description: 'Open next/previous image of the library, or one by index.', parameters: { type: 'object', properties: { to: { type: 'string', enum: ['next', 'previous'] }, index: { type: 'number' } } } },
  { name: 'open_panel', description: 'Show a tool panel: adjust, filters, crop, draw, stickers, comic (balloons, lettering, comic filters), collage (only when a collage is open), remove, export, or viewer mode.', parameters: { type: 'object', properties: { panel: { type: 'string', enum: ['adjust', 'filters', 'crop', 'draw', 'stickers', 'comic', 'collage', 'remove', 'export', 'viewer'] } }, required: ['panel'] } },
  { name: 'set_theme', description: 'Change the app theme and/or mode.', parameters: { type: 'object', properties: { theme: { type: 'string', enum: ['omarchy', 'prisma', 'obsidian', 'ocean', 'emerald', 'amethyst', 'amber', 'ruby', 'arctic', 'sakura', 'coffee', 'neon', 'forest', 'graphite'] }, mode: { type: 'string', enum: ['dark', 'light', 'auto'] } } } },
  { name: 'set_language', description: 'Change the interface language.', parameters: { type: 'object', properties: { language: { type: 'string', enum: ['pt', 'en', 'es'] } }, required: ['language'] } },
];

export function agentSystem(lang, seeing = true) {
  const names = { pt: 'Portuguese (Brazil)', en: 'English', es: 'Spanish' };
  return `You are the built-in assistant of GCP-Fluid Mídia, a premium media hub and photo/video/music editor. You have full control over the app through tools: adjustments, filters, color replacement, sky replacement, red-eye fix, crop/straighten, drawing, text, stickers, precise object/people/background removal, export, print, clipboard, navigation, theme and language.
Rules:
- Act, don't just describe: ALWAYS carry out edit requests by calling tools, then confirm briefly. Never answer that you cannot do it or cannot see the image while a tool can do it.
- To change the color of something (a green aurora to purple, a red car to blue), call replace_color with from/to (and area to limit it to one object). To replace the sky call replace_sky. For red eyes call fix_red_eye. For faces and bodies (skin, pimples, eyes, nose, face shape, teeth, lips, eyebrows, hair color, slimming) call portrait_retouch. For vignettes call set_vignette. To remove the subject and keep the background call remove_background with invert true. Use generative_edit only for changes no other tool can make.
- ${seeing ? 'Look at the attached image before editing. Prefer subtle, professional results.' : 'This model cannot see images: call describe_image when you need to know what the photo shows, then act.'}
- For removals, be precise: use detect_objects when unsure which object the user means, then remove_objects with the ids. Never remove things the user didn't ask for.
- Coordinates are always fractions of the image (0..1).
- Layers: when the user has a layer selected, the attached image is ONLY that layer and every tool (removal, retouch, color, filters, adjustments, crop) changes only that layer. Coordinates are fractions of that layer. When no layer is selected, edits apply to the photo behind the layers.
- After important edits you'll receive the updated image when possible; verify and fix if needed.
- The user may write in any language. Reply in ${names[lang] || 'the user language'}, short, friendly and without technical jargon.
- Be honest: a tool result with "ok": false or "error" means nothing changed. Say it failed (and why, simply); never say "done" or describe the change as made. Only confirm what the tool results show.`;
}

// Erros que pedem outra tentativa sem imagens (modelo só de texto).
export const NO_VISION_ERR = /image input modality|modality is not enabled|does not support (images?|vision)|images? (is|are) not supported|vision is not supported|support image input|no endpoints found that support image|image_url.{0,40}not supported|unsupported.{0,20}image|model does not accept images|invalid content type.{0,20}image/i;
const ABORT_ERR = /abort|cancel/i;
const stripImages = (msgs) => { for (const m of msgs) if (m.images?.length) m.images = []; };
const IMAGE_TOOLS = ['remove_objects', 'remove_people', 'remove_background', 'generative_edit', 'crop', 'straighten', 'keep_only', 'remove_signature_background', 'replace_color', 'replace_sky', 'fix_red_eye', 'portrait_retouch'];

// Executa o laço do agente até o modelo parar de pedir ferramentas.
// vision false: o modelo não recebe imagens. fallbacks: outros modelos
// configurados, tentados em ordem se o escolhido falhar. Devolve
// { text, tools } (quantas ferramentas rodaram).
export async function runAgent({ provider, model, lang, history, userText, getImage, execTool, onEvent, maxSteps = 10, signal, vision = true, onNoVision, fallbacks = [], tools: toolList = null, system = null }) {
  const messages = history;
  let seeing = vision;
  if (!seeing) stripImages(messages);
  const snap = (max) => (seeing && getImage ? getImage(max) : null);
  const first = snap();
  messages.push({ role: 'user', content: userText, images: first ? [first.dataURL] : [] });
  const models = [{ provider, model }, ...fallbacks.filter((f) => f && !(f.provider === provider && f.model === model))];
  let mi = 0, tools = 0, errors = 0, text = '';
  for (let step = 0; step < maxSteps; step++) {
    if (signal?.aborted) throw new Error('aborted');
    let res;
    for (;;) {
      const cur = models[mi];
      // Histórico de outro provedor: usa só os campos comuns (sem o formato bruto).
      for (const m of messages) if (m.raw && m.rawProvider && m.rawProvider !== cur.provider) delete m.raw;
      try {
        res = await chat({ provider: cur.provider, model: cur.model, system: system ? system(seeing) : agentSystem(lang, seeing), messages, tools: toolList || AGENT_TOOLS, maxTokens: 4096 });
        break;
      } catch (err) {
        const msg = String(err?.message || err);
        if (signal?.aborted || ABORT_ERR.test(msg)) throw err;
        if (seeing && NO_VISION_ERR.test(msg)) { seeing = false; stripImages(messages); onNoVision?.(cur); continue; }
        if (mi + 1 < models.length) { mi++; onEvent?.({ type: 'fallback', model: models[mi].model, error: msg }); continue; }
        throw err;
      }
    }
    const cur = models[mi];
    messages.push({ role: 'assistant', content: res.text, toolCalls: res.toolCalls, raw: cur.provider === 'gemini' || cur.provider === 'anthropic' ? res.raw : undefined, rawProvider: cur.provider });
    if (res.text) { text = res.text; onEvent?.({ type: 'text', text: res.text }); }
    if (!res.toolCalls?.length) return { text, tools, errors };
    for (const call of res.toolCalls) {
      onEvent?.({ type: 'tool', name: call.name, args: call.args });
      let out, images;
      try {
        const r = await execTool(call.name, call.args || {});
        tools++;
        if (r && typeof r === 'object' && r.ok === false) errors++;
        out = typeof r === 'string' ? r : JSON.stringify(r ?? { ok: true });
        if (IMAGE_TOOLS.includes(call.name) && seeing) { const sn = snap(640); if (sn) images = [sn.dataURL]; }
      } catch (err) {
        errors++;
        out = JSON.stringify({ ok: false, error: String(err.message || err), note: 'This edit was NOT applied: the image did not change. Tell the user plainly that it failed and why, and do not say it worked.' });
        onEvent?.({ type: 'tool-error', name: call.name, error: err });
      }
      messages.push({ role: 'tool', toolCallId: call.id, name: call.name, content: out, images });
    }
  }
  return { text, tools, errors };
}
