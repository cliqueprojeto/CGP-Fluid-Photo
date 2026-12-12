// Entende pedidos comuns ao assistente sem IA (português, inglês e espanhol):
// trocar cor, céu, olhos vermelhos, fundo, preto e branco, girar, clarear… Vale
// quando não há modelo configurado, quando o modelo falha ou quando ele
// responde sem agir. Devolve a lista de ações ({ name, args }) ou null.
import { COLOR_WORDS } from './retouch.js';

const fold = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
const COLOR_SET = new Set(COLOR_WORDS);
const has = (s, re) => re.test(s);

function colorsIn(s) {
  const out = [];
  const words = s.split(/[^a-z#0-9-]+/).filter(Boolean);
  for (let i = 0; i < words.length; i++) {
    let w = words[i];
    // Plural: "azuis" → "azul", "verdes" → "verde", "rojos" → "rojo", "blues" → "blue".
    if (!COLOR_SET.has(w)) { const sg = w.replace(/uis$/, 'ul').replace(/ais$/, 'al').replace(/es$/, 'e').replace(/s$/, ''); if (COLOR_SET.has(sg)) w = sg; else if (COLOR_SET.has(w.replace(/es$/, ''))) w = w.replace(/es$/, ''); }
    if (/^#[0-9a-f]{6}$/.test(w) || /^#[0-9a-f]{3}$/.test(w)) out.push({ word: w, i });
    else if (COLOR_SET.has(w)) out.push({ word: w, i });
    else if (w === 'cor' && words[i + 1] === 'de' && words[i + 2] === 'rosa') out.push({ word: 'rosa', i: i + 2 });
  }
  return { out, words };
}

const SKY_WORDS = /\b(ceu|ceus|sky|skies|cielo|cielos)\b/;
const SKY_PRESET = [
  [/por[ -]?do[ -]?sol|entardecer|crepusculo|sunset|dusk|atardecer|ocaso/, 'sunset'],
  [/aurora/, 'aurora'],
  [/noite|noturno|estrel|night|star|noche|estrella|nocturno/, 'night'],
  [/tempestade|dramatic|nublado|carregado|storm|cloudy|overcast|tormenta|nuboso/, 'dramatic'],
  [/dourad|golden|hora magica|dorad/, 'golden'],
  [/pastel|rosad|suave|soft/, 'pastel'],
  [/nuvens|nuvem|clouds|cloud|nubes/, 'clouds'],
];

// Ajustes relativos: palavra → chave e sentido.
const NUDGES = [
  [/\b(clare|clarea|ilumin|brighter|brighten|lighter|aclar|mais claro|mais luz|more light|mas claro|mas luz)/, 'exposure', 1],
  [/\b(escure|escurec|darker|darken|oscurec|mais escuro|mas oscuro)/, 'exposure', -1],
  [/\b(quente|aquec|warmer|warm|calid|calor)/, 'temperature', 1],
  [/\b(fri[oa]|esfri|cooler|cool|frio|fria)\b/, 'temperature', -1],
  [/\b(contrast)/, 'contrast', 1],
  [/\b(dessatur|desaturat|desatur|menos cor|less color|menos color|apagad)/, 'saturation', -1],
  [/\b(satur|vivo|viva|vibrant|vivid|colorid|mais cor|more color|mas color)/, 'saturation', 1],
  [/\b(nitid|sharp|enfoc|definicao|definition)/, 'sharpness', 1],
];

export function localIntent(text) {
  const s = fold(text).replace(/[“”"'!?.,;:()]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!s) return null;
  const less = /\b(menos|less|reduz|reduce|diminu|tirar um pouco|baixar)\b/.test(s);
  const acts = [];

  // Desfazer / refazer.
  if (/^(desfaz|desfazer|desfaca|undo|deshac|deshacer|volta|voltar)\b/.test(s)) return [{ name: 'undo', args: {} }];
  if (/^(refaz|refazer|redo|rehac|rehacer)\b/.test(s)) return [{ name: 'redo', args: {} }];

  const question = /\?\s*$/.test(String(text).trim()) || /^(qual|quais|como|o que|por que|porque|sera|what|which|how|why|is |are |can |could |cual|cuales|como|que |por que|puedes)/.test(s);

  // Olhos vermelhos.
  if (has(s, /olhos? vermelh|olhos? sem vermelh|red[ -]?eyes?|eyes? without red|ojos? roj|ojos? sin roj/)) acts.push({ name: 'fix_red_eye', args: {} });

  // Retrato (Correções): o que vem antes das trocas de cor ("olhos azuis" é
  // cor dos olhos, não trocar azul por outra cor).
  const firstColor = () => colorsIn(s).out[0]?.word || null;
  const RT = [
    [/\b(embelez|beautif|embellec|deixar? mais bonit|retoque geral)/, 'beautify'],
    [/espinha|acne|pimple|\bgranos?\b|cravo/, 'pimples'],
    [/olheira|dark circle|ojera/, 'dark_circles'],
    [/(clare|branque|whiten|blanque)\w* (os )?dent|dentes? (mais )?branc|teeth|dientes? (mas )?blanc/, 'teeth'],
    [/(afin|slim|adelgaz)\w* (o |a |el )?(rosto|cara|face|rostro|bochecha)/, 'face_slim'],
    [/(along|lengthen|alarg)\w* (o |el )?(rosto|face|rostro|queixo|barbilla|chin)/, 'face_long'],
    [/(diminu|reduz|menor|smaller|reduc|achic)\w* (o |el |a )?nariz|nariz (menor|mais fino|pequen)|smaller nose|nose smaller/, 'nose_small'],
    [/(along|lengthen|alarg)\w* (o |el )?nariz|longer nose/, 'nose_long'],
    [/(achat|flatten|aplan)\w* (o |el )?nariz|flatter nose/, 'nose_flat'],
    [/(afin|thin|estrech)\w* (o |el )?nariz|thinner nose/, 'nose_thin'],
    [/(aument|enlarg|bigger|agrand)\w* (os |los )?olhos|olhos maiores|bigger eyes|ojos (mas )?grandes/, 'eyes_big'],
    [/olhos (mais )?(vivos|brilhantes)|bright(er)? eyes|ojos (mas )?brillantes/, 'eyes_bright'],
    [/(realc|defin|escurec)\w* (as |las )?sobrancelh|define (the )?(eye)?brows|definir (las )?cejas/, 'brow_define'],
    [/(ergu|levant|lift|subir)\w* (as |las )?(sobrancelh|cejas|brows)/, 'brow_lift'],
    [/\b(emagrec|slim (down|the body)|thinner body|adelgaz|mais magr|mas delgad)/, 'slim'],
    [/\b(engord|fuller body|mais gord|mas gord|ganhar peso)/, 'widen'],
    [/\b(bronze|tan\b|tanned|bronce)/, 'tone_tan'],
    [/(pele|skin|piel) (lisa|suave|smooth|perfeita)|(alis|suaviz|smooth)\w* (a |la )?(pele|skin|piel)/, 'smooth'],
    [/manchas? (da |de la )?(pele|piel)|tirar manchas|quitar manchas|remove (skin )?(spots|blemish)|blemish/, 'spots'],
    [/vermelhid|rojez|less redness|redness/, 'tone_even'],
  ];
  for (const [re, kind] of RT) if (has(s, re)) { acts.push({ name: 'portrait_retouch', args: { kind } }); return acts; }
  if (has(s, /\b(olhos?|eyes?|ojos?|iris)\b/) && firstColor() && !has(s, /vermelh|roj|red/)) { acts.push({ name: 'portrait_retouch', args: { kind: 'eye_color', color: firstColor() } }); return acts; }
  if (has(s, /\b(labios?|boca|lips?|batom|lipstick|pintalabios)\b/) && firstColor()) { acts.push({ name: 'portrait_retouch', args: { kind: 'lips', color: firstColor() } }); return acts; }
  if (has(s, /\b(cabelo|cabelos|hair|cabello|pelo)\b/) && (firstColor() || has(s, /loir|rui|platin|blond|rubi|pelirroj/))) {
    const c = has(s, /loir|blond|rubi/) ? 'loiro' : has(s, /ruiv|pelirroj|ginger/) ? 'ruivo' : has(s, /platin/) ? 'platinado' : firstColor();
    acts.push({ name: 'portrait_retouch', args: { kind: 'hair', color: c } }); return acts;
  }
  // Vinheta: "vinheta cinema", "tirar a vinheta", "vinheta branca".
  if (has(s, /vinhet|vignet|vinet|vineta|vinheta/)) {
    if (has(s, /\b(tir|remov|sem|quit|sin|no)\w*/) && !has(s, /\b(coloc|add|pon|aplic)/)) { acts.push({ name: 'set_vignette', args: { amount: 0 } }); return acts; }
    const VP = [[/cinema|cine|faixa|band/, 'cinema'], [/branc|white|blanc/, 'white'], [/suave|soft|leve|light/, 'soft'], [/dramat|forte|strong|fuerte/, 'dramatic'], [/holofot|spot|foco/, 'spot'], [/desfoq|blur|desenfoq|sonho|dream|sueno/, 'dream'], [/miniatur|tilt/, 'tilt'], [/quent|warm|calid/, 'warm'], [/fri[ao]|cool|cold/, 'cool'], [/moldur|frame|marco/, 'frame'], [/luz central|center light|centro/, 'focus']];
    const p = VP.find(([re]) => re.test(s));
    acts.push({ name: 'set_vignette', args: { preset: p ? p[1] : 'classic' } }); return acts;
  }

  // Preto e branco (antes das cores: "black and white" não é troca de cor).
  if (has(s, /preto e branco|p ?& ?b|\bp\/b\b|\bpb\b|black (and|&) white|\bb ?& ?w\b|blanco y negro|monocrom|grayscale|escala de cinza|tons de cinza/)) { acts.push({ name: 'apply_filter', args: { id: 'mono', strength: 100 } }); return acts; }

  // Céu.
  if (has(s, SKY_WORDS) && has(s, /\b(mud|troc|substitu|coloc|poe|por |bot|deix|transform|replace|change|swap|put|make|turn|cambi|pon|sustitu|quiero|quero|want|novo|nuevo|new|outro|otro|another)/)) {
    const p = SKY_PRESET.find(([re]) => re.test(s));
    let preset = p ? p[1] : 'blue';
    const { out } = colorsIn(s);
    if (!p && out.some((c) => /^(roxo|roxa|purple|morado|violeta|lilas)$/.test(c.word))) preset = 'sunset';
    acts.push({ name: 'replace_sky', args: { preset } });
    return acts;
  }

  // Trocar cor: "de verde para roxo", "green to purple", "verde a morado".
  const { out: cols, words } = colorsIn(s);
  const verb = /\b(mud|troc|alter|transform|deix|pint|colori|recolor|change|turn|make|swap|replace|cambi|convert|vir[ae])/.test(s);
  if (cols.length >= 2) {
    const between = words.slice(cols[0].i + 1, cols[1].i);
    if (verb || between.some((w) => ['para', 'pra', 'to', 'into', 'em', 'por', 'a', 'al', 'en'].includes(w))) {
      // "de X para Y" / "from X to Y"; se a frase vier "Y em vez de X", inverte.
      const insteadOf = /\b(em vez de|ao inves de|instead of|en vez de|en lugar de)\b/.test(s);
      const [a, b] = insteadOf ? [cols[1], cols[0]] : [cols[0], cols[1]];
      acts.push({ name: 'replace_color', args: { from: a.word, to: b.word } });
      return acts;
    }
  }
  if (cols.length === 1 && verb && !has(s, /\b(fundo|background|fondo)\b/)) {
    // Só a cor de destino: troca o tom predominante.
    acts.push({ name: 'replace_color', args: { to: cols[0].word } });
    return acts;
  }

  // Fundo e pessoas.
  const removeVerb = /\b(remov|tir|apag|elimin|quit|delet|recort|sum|borr|erase|get rid|take out|cut out)/;
  if (has(s, /\b(assunto|objeto principal|subject|sujeto|motivo principal)\b/) && has(s, removeVerb)) { acts.push({ name: 'remove_background', args: { invert: true } }); return acts; }
  if (has(s, /\b(fundo|background|fondo)\b/) && has(s, removeVerb)) {
    // "manter o fundo" / "keep the background" / "inverter": some o assunto.
    const invert = has(s, /\b(mant\w*|keep\w*|conserv\w*|deix\w*|leav\w*|dej\w*)\s+(\w+\s+){0,2}(fundo|background|fondo)\b|\binvert/);
    let replace = null;
    if (has(s, /\b(branco|white|blanco)\b/)) replace = '#ffffff';
    acts.push({ name: 'remove_background', args: { ...(invert ? { invert: true } : {}), ...(replace ? { replace_color: replace } : {}) } });
    return acts;
  }
  if (has(s, /\b(pessoas?|gente|people|persons?|personas?|turistas?|tourists?)\b/) && has(s, removeVerb)) { acts.push({ name: 'remove_people', args: {} }); return acts; }

  // Filtros e geometria.
  if (has(s, /\b(endireit|nivel|alinh|straighten|level the|enderez|nivelar)/)) acts.push({ name: 'auto_straighten', args: {} });
  if (has(s, /\b(gir[ae]r?|gire|gira|rotacion\w*|rotat\w*|rotar|rote|rode|rodar)\b|vire a foto/)) acts.push({ name: 'rotate', args: { direction: has(s, /esquerd|left|izquierd|anti[- ]?horari|counter/) ? 'ccw' : 'cw' } });
  if (has(s, /\b(espelh|flip|mirror|reflej|refleja|inverter horizontal|voltear)/)) acts.push({ name: 'flip', args: { axis: has(s, /vertical|de cabeca para baixo|upside/) ? 'vertical' : 'horizontal' } });

  // Ajustes relativos.
  for (const [re, key, dir] of NUDGES) if (re.test(s)) { acts.push({ name: 'nudge', args: { key, delta: 22 * dir * (less ? -1 : 1) } }); }

  // Aprimorar: só quando é o pedido em si (frase curta ou imperativa).
  if (!acts.length && !question && has(s, /\b(aprimor|melhor|realc|otimiz|enhance|improve|fix the photo|mejor|optimiz|auto[ -]?ajust)/) && s.split(' ').length <= 7) acts.push({ name: 'auto_enhance', args: {} });
  if (question && acts.every((x) => x.name === 'nudge')) return null;

  return acts.length ? acts : null;
}

// Pedido de edição explícito (para agir quando o modelo só respondeu em texto).
export const isStrongIntent = (acts) => !!acts && acts.some((a) => a.name !== 'auto_enhance');
