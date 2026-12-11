// Coleção de figurinhas: emojis, ícones, selos, balões, formas, molduras,
// redes sociais, comemorações e avisos. Tudo gerado em SVG (nítido em qualquer
// tamanho) ou desenhado a partir da fonte de emojis do sistema.
import { ICONS } from './icons.js';

const cp = (a, b, skip = []) => { const out = []; for (let c = a; c <= b; c++) if (!skip.includes(c)) out.push(String.fromCodePoint(c)); return out; };
const flag = (cc) => String.fromCodePoint(...[...cc].map((c) => 0x1f1e6 + c.charCodeAt(0) - 65));

export const EMOJI_GROUPS = {
  smileys: [...cp(0x1f600, 0x1f64f), ...cp(0x1f910, 0x1f92f), ...cp(0x1f970, 0x1f97a), '🫠', '🫢', '🫣', '🫡', '🥹', '🫥', '🤩', '🥳', '🥸', '😶‍🌫️', '😮‍💨', '❤️‍🔥'],
  people: ['👋', '🤚', '🖐️', '✋', '🖖', '👌', '🤌', '🤏', '✌️', '🤞', '🫰', '🤟', '🤘', '🤙', '👈', '👉', '👆', '🖕', '👇', '☝️', '🫵', '👍', '👎', '✊', '👊', '🤛', '🤜', '👏', '🙌', '🫶', '👐', '🤲', '🤝', '🙏', '✍️', '💅', '🤳', '💪', '🦾', '🧠', '🫀', '👀', '👁️', '👅', '👄', '🫦', '👶', '🧒', '👦', '👧', '🧑', '👱', '👨', '🧔', '👩', '🧓', '👴', '👵', '🙍', '🙎', '🙅', '🙆', '💁', '🙋', '🧏', '🙇', '🤦', '🤷', '👨‍⚕️', '👩‍🎓', '👨‍🏫', '👩‍⚖️', '👨‍🌾', '👩‍🍳', '👨‍🔧', '👩‍💻', '👨‍🎤', '👩‍🎨', '👨‍🚀', '👮', '🕵️', '💂', '👷', '🤴', '👸', '🦸', '🦹', '🧙', '🧚', '🧛', '🧜', '🧝', '💃', '🕺', '👯', '🧘', '🏃', '🚶', '🧍', '👫', '👭', '👬', '💏', '💑', '👪'],
  animals: [...cp(0x1f400, 0x1f43f), '🦁', '🦄', '🦊', '🦋', '🦀', '🦉', '🦅', '🦆', '🦇', '🦈', '🦒', '🦓', '🦔', '🦕', '🦖', '🦗', '🦘', '🦙', '🦚', '🦜', '🦝', '🦞', '🦟', '🦠', '🦡', '🦢', '🦥', '🦦', '🦧', '🦨', '🦩', '🌸', '💮', '🌹', '🥀', '🌺', '🌻', '🌼', '🌷', '🌱', '🪴', '🌲', '🌳', '🌴', '🌵', '🌾', '🌿', '☘️', '🍀', '🍁', '🍂', '🍃', '🍄', '🪸', '🐚'],
  food: [...cp(0x1f345, 0x1f37f), '🥐', '🥑', '🥒', '🥓', '🥔', '🥕', '🥖', '🥗', '🥘', '🥙', '🥚', '🥛', '🥜', '🥝', '🥞', '🧀', '🧁', '🧃', '🧄', '🧅', '🧆', '🧇', '🧈', '🧉', '🧊', '🫐', '🫒', '🫓', '🫔', '🫕', '🫖', '☕'],
  travel: [...cp(0x1f680, 0x1f6c5), '🌍', '🌎', '🌏', '🗺️', '🏔️', '⛰️', '🌋', '🏕️', '🏖️', '🏜️', '🏝️', '🏞️', '🏟️', '🏛️', '🏗️', '🏘️', '🏠', '🏡', '🏢', '🏥', '🏦', '🏨', '🏪', '🏫', '🏰', '💒', '🗼', '🗽', '⛪', '🕌', '⛲', '⛺', '🌁', '🌃', '🏙️', '🌄', '🌅', '🌆', '🌇', '🌉', '🎠', '🎡', '🎢', '🚂', '🚗', '✈️', '⛵', '🌙', '⭐', '🌟', '☀️', '⛅', '🌈', '☔', '⚡', '❄️', '⛄', '🔥', '💧', '🌊'],
  activities: [...cp(0x1f383, 0x1f393), ...cp(0x1f3a0, 0x1f3ca), '⚽', '⚾', '🥎', '🏐', '🏈', '🏉', '🥏', '🎳', '🏏', '🏑', '🏒', '🥍', '🏓', '🏸', '🥊', '🥋', '🥅', '⛳', '⛸️', '🎣', '🤿', '🎽', '🎿', '🛷', '🥌', '🎯', '🪀', '🪁', '🎱', '🔮', '🪄', '🎮', '🕹️', '🎰', '🎲', '🧩', '🧸', '♟️', '🃏', '🀄', '🎴', '🎭', '🖼️', '🎨', '🧵', '🧶', '🥇', '🥈', '🥉', '🏆', '🏅', '🎖️'],
  objects: ['⌚', '📱', '💻', '⌨️', '🖥️', '🖨️', '🖱️', '💽', '💾', '💿', '📀', '📷', '📸', '📹', '🎥', '📽️', '🎞️', '📞', '☎️', '📺', '📻', '🎙️', '⏰', '⌛', '⏳', '📡', '🔋', '🔌', '💡', '🔦', '🕯️', '💸', '💵', '💰', '💳', '💎', '⚖️', '🔧', '🔨', '🛠️', '⚙️', '🧲', '🔫', '💣', '🔪', '🛡️', '🔮', '💈', '🔭', '🔬', '💊', '💉', '🩺', '🧬', '🧪', '🌡️', '🧹', '🧺', '🧻', '🚽', '🛁', '🔑', '🗝️', '🚪', '🛋️', '🛏️', '🧸', '🖼️', '🛍️', '🛒', '🎁', '🎈', '🎏', '🎀', '🎊', '🎉', '✉️', '📩', '📨', '📧', '💌', '📦', '🏷️', '📪', '📬', '📜', '📃', '📄', '📑', '📊', '📈', '📉', '🗒️', '🗓️', '📆', '📅', '🗃️', '📋', '📁', '📂', '🗂️', '📰', '📓', '📔', '📒', '📕', '📗', '📘', '📙', '📚', '📖', '🔖', '🔗', '📎', '🖇️', '📐', '📏', '📌', '📍', '✂️', '🖊️', '🖋️', '✒️', '🖌️', '🖍️', '📝', '✏️', '🔍', '🔎', '🔏', '🔐', '🔒', '🔓'],
  symbols: ['❤️', '🧡', '💛', '💚', '💙', '💜', '🖤', '🤍', '🤎', '💔', '❣️', '💕', '💞', '💓', '💗', '💖', '💘', '💝', '💟', '☮️', '✝️', '☯️', '♈', '♉', '♊', '♋', '♌', '♍', '♎', '♏', '♐', '♑', '♒', '♓', '⚛️', '☢️', '☣️', '📴', '📳', '🆚', '💮', '🉐', '㊙️', '㊗️', '🅰️', '🅱️', '🆎', '🆑', '🅾️', '🆘', '❌', '⭕', '🛑', '⛔', '📛', '🚫', '💯', '💢', '♨️', '🚷', '🚯', '🚳', '🚱', '🔞', '📵', '🚭', '❗', '❕', '❓', '❔', '‼️', '⁉️', '🔅', '🔆', '〽️', '⚠️', '🚸', '🔱', '⚜️', '🔰', '♻️', '✅', '🈯', '💹', '❇️', '✳️', '❎', '🌐', '💠', 'Ⓜ️', '🌀', '💤', '🏧', '🚾', '♿', '🅿️', '🛗', '🚹', '🚺', '🚼', '⚧️', '🚻', '🚮', '🎦', '📶', '🆗', '🆙', '🆒', '🆕', '🆓', '0️⃣', '1️⃣', '2️⃣', '3️⃣', '4️⃣', '5️⃣', '6️⃣', '7️⃣', '8️⃣', '9️⃣', '🔟', '🔢', '#️⃣', '*️⃣', '▶️', '⏸️', '⏯️', '⏹️', '⏺️', '⏭️', '⏮️', '⏩', '⏪', '🔀', '🔁', '🔂', '◀️', '🔼', '🔽', '➡️', '⬅️', '⬆️', '⬇️', '↗️', '↘️', '↙️', '↖️', '↕️', '↔️', '↪️', '↩️', '⤴️', '⤵️', '🔄', '🎵', '🎶', '➕', '➖', '➗', '✖️', '♾️', '💲', '💱', '™️', '©️', '®️', '〰️', '➰', '➿', '✔️', '☑️', '🔘', '🔴', '🟠', '🟡', '🟢', '🔵', '🟣', '⚫', '⚪', '🟤', '🔺', '🔻', '🔸', '🔹', '🔶', '🔷', '🔳', '🔲', '▪️', '▫️', '◾', '◽', '◼️', '◻️', '🟥', '🟧', '🟨', '🟩', '🟦', '🟪', '⬛', '⬜', '🟫', '💬', '💭', '🗯️', '✨', '⭐', '🌟', '💫', '💥'],
  flags: ['🏁', '🚩', '🎌', '🏴', '🏳️', '🏳️‍🌈', '🏳️‍⚧️', '🏴‍☠️', ...['BR', 'PT', 'AO', 'MZ', 'CV', 'US', 'CA', 'MX', 'AR', 'CL', 'CO', 'PE', 'UY', 'PY', 'BO', 'VE', 'EC', 'CU', 'ES', 'FR', 'IT', 'DE', 'GB', 'IE', 'NL', 'BE', 'CH', 'AT', 'SE', 'NO', 'DK', 'FI', 'PL', 'UA', 'GR', 'TR', 'IL', 'EG', 'ZA', 'NG', 'KE', 'MA', 'IN', 'CN', 'JP', 'KR', 'AU', 'NZ', 'RU', 'SA', 'AE', 'UN', 'EU'].map(flag)],
};

export const STICKER_CATS = ['badges', 'celebrate', 'social', 'notices', 'bubbles', 'shapes', 'arrows', 'frames', 'icons', ...Object.keys(EMOJI_GROUPS).map((k) => `emoji-${k}`)];

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const svg = (w, h, body, defs = '') => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}">${defs ? `<defs>${defs}</defs>` : ''}${body}</svg>`;
const FONT = "Inter, 'Noto Sans', 'Arial Black', sans-serif";

function fitText(text, maxW, base) {
  // Estimativa de largura: mantém o texto dentro do selo.
  const est = text.length * base * 0.62;
  return est > maxW ? Math.max(10, Math.floor((maxW / est) * base)) : base;
}

const PALETTES = [
  ['#ff3b5c', '#ffffff'], ['#ff8a00', '#ffffff'], ['#ffd60a', '#1d1d1f'], ['#22c55e', '#ffffff'], ['#0ea5e9', '#ffffff'],
  ['#6366f1', '#ffffff'], ['#a855f7', '#ffffff'], ['#ec4899', '#ffffff'], ['#111827', '#ffffff'], ['#ffffff', '#111827'],
];

// Selos com texto (o texto vem já traduzido).
const BADGE_SHAPES = {
  pill: (t, [bg, fg]) => { const fs = fitText(t, 330, 54); return svg(380, 110, `<rect x="5" y="5" width="370" height="100" rx="50" fill="${bg}" stroke="${fg}" stroke-opacity=".25" stroke-width="4"/><text x="190" y="57" font-family="${FONT}" font-weight="900" font-size="${fs}" fill="${fg}" text-anchor="middle" dominant-baseline="middle" letter-spacing="2">${esc(t)}</text>`); },
  ribbon: (t, [bg, fg]) => { const fs = fitText(t, 300, 50); return svg(420, 130, `<path d="M10 30h50v70H10l22-35z" fill="${bg}" opacity=".75"/><path d="M410 30h-50v70h50l-22-35z" fill="${bg}" opacity=".75"/><rect x="40" y="15" width="340" height="80" fill="${bg}"/><path d="M40 95l20 20V95zM380 95l-20 20V95z" fill="#000" opacity=".35"/><text x="210" y="57" font-family="${FONT}" font-weight="900" font-size="${fs}" fill="${fg}" text-anchor="middle" dominant-baseline="middle">${esc(t)}</text>`); },
  stamp: (t, [bg]) => { const fs = fitText(t, 300, 52); return svg(380, 150, `<g transform="rotate(-8 190 75)"><rect x="14" y="22" width="352" height="106" rx="14" fill="none" stroke="${bg}" stroke-width="9"/><rect x="28" y="36" width="324" height="78" rx="8" fill="none" stroke="${bg}" stroke-width="3"/><text x="190" y="77" font-family="${FONT}" font-weight="900" font-size="${fs}" fill="${bg}" text-anchor="middle" dominant-baseline="middle" letter-spacing="4">${esc(t.toUpperCase())}</text></g>`); },
  burst: (t, [bg, fg]) => {
    const pts = []; for (let i = 0; i < 32; i++) { const r = i % 2 ? 128 : 150, a = (i / 32) * Math.PI * 2; pts.push(`${(160 + r * Math.cos(a)).toFixed(1)},${(160 + r * Math.sin(a)).toFixed(1)}`); }
    const fs = fitText(t, 200, 56);
    return svg(320, 320, `<polygon points="${pts.join(' ')}" fill="${bg}"/><circle cx="160" cy="160" r="112" fill="none" stroke="${fg}" stroke-opacity=".35" stroke-width="3" stroke-dasharray="6 8"/><text x="160" y="162" font-family="${FONT}" font-weight="900" font-size="${fs}" fill="${fg}" text-anchor="middle" dominant-baseline="middle" transform="rotate(-10 160 160)">${esc(t)}</text>`);
  },
  tag: (t, [bg, fg]) => { const fs = fitText(t, 270, 50); return svg(380, 120, `<path d="M60 10h305a10 10 0 0 1 10 10v80a10 10 0 0 1-10 10H60L8 60z" fill="${bg}"/><circle cx="58" cy="60" r="10" fill="#fff" opacity=".9"/><text x="215" y="62" font-family="${FONT}" font-weight="900" font-size="${fs}" fill="${fg}" text-anchor="middle" dominant-baseline="middle">${esc(t)}</text>`); },
  circle: (t, [bg, fg]) => { const fs = fitText(t, 190, 46); return svg(260, 260, `<circle cx="130" cy="130" r="122" fill="${bg}"/><circle cx="130" cy="130" r="104" fill="none" stroke="${fg}" stroke-width="4" stroke-opacity=".6"/><text x="130" y="133" font-family="${FONT}" font-weight="900" font-size="${fs}" fill="${fg}" text-anchor="middle" dominant-baseline="middle">${esc(t)}</text>`); },
  label: (t, [bg, fg]) => { const fs = fitText(t, 400, 60); return svg(440, 120, `<rect x="8" y="14" width="424" height="92" fill="${bg}" transform="skewX(-10) translate(10 0)"/><text x="220" y="62" font-family="${FONT}" font-weight="900" font-style="italic" font-size="${fs}" fill="${fg}" text-anchor="middle" dominant-baseline="middle">${esc(t.toUpperCase())}</text>`); },
  script: (t, [bg]) => { const fs = fitText(t, 520, 84); return svg(560, 160, `<text x="280" y="86" font-family="'Comic Neue','Noto Serif',cursive" font-style="italic" font-weight="800" font-size="${fs}" fill="${bg}" stroke="#ffffff" stroke-width="8" paint-order="stroke" text-anchor="middle" dominant-baseline="middle">${esc(t)}</text><path d="M80 130c120-24 280-24 400 0" stroke="${bg}" stroke-width="8" fill="none" stroke-linecap="round"/>`); },
};

// Listas de textos por categoria: chaves de tradução.
export const BADGE_TEXTS = {
  badges: ['st_new', 'st_sale', 'st_offer', 'st_off50', 'st_free', 'st_best', 'st_hot', 'st_top', 'st_premium', 'st_exclusive', 'st_limited', 'st_approved', 'st_verified', 'st_quality', 'st_original', 'st_handmade'],
  celebrate: ['st_birthday', 'st_congrats', 'st_thanks', 'st_welcome', 'st_love', 'st_merry', 'st_newyear', 'st_goodluck', 'st_wedding', 'st_mothers', 'st_fathers', 'st_graduation', 'st_easter', 'st_carnival', 'st_party', 'st_holidays'],
  social: ['st_follow', 'st_like', 'st_share', 'st_save', 'st_comment', 'st_linkbio', 'st_live', 'st_swipe', 'st_subscribe', 'st_tag', 'st_new_post', 'st_giveaway'],
  notices: ['st_soldout', 'st_soon', 'st_open', 'st_closed', 'st_registration', 'st_tickets', 'st_premiere', 'st_free_entry', 'st_confidential', 'st_draft', 'st_urgent', 'st_copy', 'st_paid', 'st_canceled', 'st_sample', 'st_done'],
};

const SHAPES_FOR = { badges: ['pill', 'burst', 'tag', 'circle', 'ribbon', 'label'], celebrate: ['script', 'ribbon', 'pill', 'burst'], social: ['pill', 'label', 'tag'], notices: ['stamp', 'label', 'pill', 'ribbon'] };

// Formas, balões, setas e molduras (cor escolhida pelo usuário).
const VECTOR = {
  bubbles: {
    speech: (c) => svg(300, 240, `<path d="M40 20h220a30 30 0 0 1 30 30v100a30 30 0 0 1-30 30H130l-60 50 12-50H40a30 30 0 0 1-30-30V50a30 30 0 0 1 30-30z" fill="#fff" stroke="${c}" stroke-width="8" stroke-linejoin="round"/>`),
    round: (c) => svg(300, 250, `<ellipse cx="150" cy="105" rx="138" ry="92" fill="#fff" stroke="${c}" stroke-width="8"/><path d="M90 182 60 240l70-45" fill="#fff" stroke="${c}" stroke-width="8" stroke-linejoin="round"/><path d="M92 178l40 16" stroke="#fff" stroke-width="10"/>`),
    thought: (c) => svg(300, 260, `<path d="M70 60c0-30 40-46 66-30 14-24 58-24 72 0 30-10 62 12 58 42 28 10 30 54 4 66 6 30-26 52-54 40-16 22-58 24-74 4-28 14-64-2-64-32-26-10-30-52-8-66 -8-4 0-24 0-24z" fill="#fff" stroke="${c}" stroke-width="8" stroke-linejoin="round"/><circle cx="62" cy="214" r="16" fill="#fff" stroke="${c}" stroke-width="7"/><circle cx="32" cy="244" r="9" fill="#fff" stroke="${c}" stroke-width="6"/>`),
    shout: (c) => { const p = []; for (let i = 0; i < 24; i++) { const r = i % 2 ? 92 : 128, a = (i / 24) * Math.PI * 2; p.push(`${(150 + r * 1.1 * Math.cos(a)).toFixed(0)},${(125 + r * 0.85 * Math.sin(a)).toFixed(0)}`); } return svg(300, 250, `<polygon points="${p.join(' ')}" fill="#fff" stroke="${c}" stroke-width="8" stroke-linejoin="round"/>`); },
    rect: (c) => svg(320, 220, `<rect x="10" y="10" width="300" height="150" fill="${c}"/><path d="M60 160v50l50-50z" fill="${c}"/>`),
    chat: (c) => svg(320, 220, `<rect x="10" y="10" width="300" height="150" rx="40" fill="${c}"/><path d="M250 150l40 55-70-40z" fill="${c}"/><circle cx="110" cy="85" r="14" fill="#fff"/><circle cx="160" cy="85" r="14" fill="#fff"/><circle cx="210" cy="85" r="14" fill="#fff"/>`),
    note: (c) => svg(260, 260, `<path d="M20 20h220v170l-50 50H20z" fill="${c}"/><path d="M240 190h-50v50z" fill="#000" opacity=".2"/>`),
    whisper: (c) => svg(300, 240, `<path d="M40 20h220a30 30 0 0 1 30 30v100a30 30 0 0 1-30 30H130l-60 50 12-50H40a30 30 0 0 1-30-30V50a30 30 0 0 1 30-30z" fill="#fff" stroke="${c}" stroke-width="6" stroke-dasharray="14 10"/>`),
  },
  shapes: {
    star: (c) => svg(240, 240, `<path d="M120 12l32 70 76 8-57 51 16 75-67-39-67 39 16-75L12 90l76-8z" fill="${c}"/>`),
    heart: (c) => svg(240, 220, `<path d="M120 205C40 150 10 105 10 70 10 35 38 12 70 12c22 0 40 12 50 30 10-18 28-30 50-30 32 0 60 23 60 58 0 35-30 80-110 135z" fill="${c}"/>`),
    sparkle: (c) => svg(240, 240, `<path d="M120 10c8 58 32 82 110 110-78 28-102 52-110 110-8-58-32-82-110-110 78-28 102-52 110-110z" fill="${c}"/>`),
    sparkles: (c) => svg(260, 240, `<path d="M100 20c6 44 24 62 82 84-58 22-76 40-82 84-6-44-24-62-82-84 58-22 76-40 82-84z" fill="${c}"/><path d="M205 130c3 22 12 31 41 42-29 11-38 20-41 42-3-22-12-31-41-42 29-11 38-20 41-42z" fill="${c}"/><path d="M200 10c2 14 8 20 26 27-18 7-24 13-26 27-2-14-8-20-26-27 18-7 24-13 26-27z" fill="${c}"/>`),
    burst: (c) => { const p = []; for (let i = 0; i < 28; i++) { const r = i % 2 ? 80 : 115, a = (i / 28) * Math.PI * 2; p.push(`${(120 + r * Math.cos(a)).toFixed(0)},${(120 + r * Math.sin(a)).toFixed(0)}`); } return svg(240, 240, `<polygon points="${p.join(' ')}" fill="${c}"/>`); },
    circle: (c) => svg(240, 240, `<circle cx="120" cy="120" r="110" fill="${c}"/>`),
    ring: (c) => svg(240, 240, `<circle cx="120" cy="120" r="100" fill="none" stroke="${c}" stroke-width="16"/>`),
    scribble: (c) => svg(320, 220, `<path d="M40 110c0-60 80-90 150-86s110 40 100 90-90 80-160 76S20 150 50 90c20-40 90-60 160-50" fill="none" stroke="${c}" stroke-width="9" stroke-linecap="round"/>`),
    underline: (c) => svg(400, 80, `<path d="M10 50c80-30 200-36 380-14" fill="none" stroke="${c}" stroke-width="14" stroke-linecap="round"/>`),
    swoosh: (c) => svg(400, 100, `<path d="M10 70c120-60 260-70 380-30-110-10-230 0-330 50z" fill="${c}"/>`),
    marker: (c) => svg(400, 90, `<path d="M14 20h372l-8 50H6z" fill="${c}" opacity=".55"/>`),
    check: (c) => svg(240, 240, `<circle cx="120" cy="120" r="110" fill="${c}"/><path d="M70 125l35 35 70-80" fill="none" stroke="#fff" stroke-width="22" stroke-linecap="round" stroke-linejoin="round"/>`),
    cross: (c) => svg(240, 240, `<circle cx="120" cy="120" r="110" fill="${c}"/><path d="M80 80l80 80M160 80l-80 80" stroke="#fff" stroke-width="22" stroke-linecap="round"/>`),
    exclaim: (c) => svg(240, 220, `<path d="M120 12l110 196H10z" fill="${c}" stroke-linejoin="round"/><path d="M120 80v62" stroke="#fff" stroke-width="20" stroke-linecap="round"/><circle cx="120" cy="178" r="12" fill="#fff"/>`),
    question: (c) => svg(240, 240, `<circle cx="120" cy="120" r="110" fill="${c}"/><path d="M88 92a32 32 0 1 1 46 29c-10 6-14 12-14 24v8" fill="none" stroke="#fff" stroke-width="20" stroke-linecap="round"/><circle cx="120" cy="184" r="12" fill="#fff"/>`),
    hexagon: (c) => svg(240, 220, `<path d="M64 10h112l56 100-56 100H64L8 110z" fill="${c}"/>`),
    diamond: (c) => svg(240, 240, `<path d="M120 10l110 110-110 110L10 120z" fill="${c}"/>`),
    cloud: (c) => svg(300, 190, `<path d="M80 170a60 60 0 0 1-8-119 80 80 0 0 1 150 8 52 52 0 0 1 4 111z" fill="${c}"/>`),
    moon: (c) => svg(220, 240, `<path d="M150 10a110 110 0 1 0 60 190A95 95 0 0 1 150 10z" fill="${c}"/>`),
    sun: (c) => { let r = ''; for (let i = 0; i < 12; i++) { const a = (i / 12) * Math.PI * 2; r += `<path d="M${120 + 80 * Math.cos(a)} ${120 + 80 * Math.sin(a)}L${120 + 112 * Math.cos(a)} ${120 + 112 * Math.sin(a)}" stroke="${c}" stroke-width="14" stroke-linecap="round"/>`; } return svg(240, 240, `${r}<circle cx="120" cy="120" r="58" fill="${c}"/>`); },
    lightning: (c) => svg(180, 260, `<path d="M110 8 18 150h62l-22 102 104-150h-64z" fill="${c}" stroke-linejoin="round"/>`),
    drop: (c) => svg(200, 260, `<path d="M100 10c40 60 80 100 80 150a80 80 0 0 1-160 0c0-50 40-90 80-150z" fill="${c}"/>`),
    confetti: (c) => { let s = ''; const cols = [c, '#ffd60a', '#22c55e', '#0ea5e9', '#ec4899', '#a855f7']; for (let i = 0; i < 26; i++) { const x = 20 + ((i * 97) % 280), y = 20 + ((i * 57) % 200), r = (i * 37) % 180; s += i % 3 ? `<rect x="${x}" y="${y}" width="18" height="8" rx="2" fill="${cols[i % 6]}" transform="rotate(${r} ${x} ${y})"/>` : `<circle cx="${x}" cy="${y}" r="6" fill="${cols[i % 6]}"/>`; } return svg(320, 240, s); },
  },
  arrows: {
    fat: (c) => svg(320, 160, `<path d="M10 55h190V15l110 65-110 65v-40H10z" fill="${c}" stroke-linejoin="round"/>`),
    curved: (c) => svg(300, 240, `<path d="M30 210C40 110 110 50 220 50" fill="none" stroke="${c}" stroke-width="16" stroke-linecap="round"/><path d="M190 12l60 38-56 46" fill="none" stroke="${c}" stroke-width="16" stroke-linecap="round" stroke-linejoin="round"/>`),
    hand: (c) => svg(320, 200, `<path d="M20 150c50-40 120-80 250-90" fill="none" stroke="${c}" stroke-width="10" stroke-linecap="round"/><path d="M230 30l45 30-35 40" fill="none" stroke="${c}" stroke-width="10" stroke-linecap="round" stroke-linejoin="round"/>`),
    loop: (c) => svg(320, 220, `<path d="M20 180c60 0 90-40 80-90s-60-40-50 0 90 70 200 30" fill="none" stroke="${c}" stroke-width="10" stroke-linecap="round"/><path d="M230 90l50 30-50 34" fill="none" stroke="${c}" stroke-width="10" stroke-linecap="round" stroke-linejoin="round"/>`),
    chevrons: (c) => svg(320, 140, `<path d="M20 20l50 50-50 50M110 20l50 50-50 50M200 20l50 50-50 50" fill="none" stroke="${c}" stroke-width="18" stroke-linecap="round" stroke-linejoin="round"/>`),
    double: (c) => svg(340, 120, `<path d="M30 60h280" stroke="${c}" stroke-width="14" stroke-linecap="round"/><path d="M70 20 20 60l50 40M270 20l50 40-50 40" fill="none" stroke="${c}" stroke-width="14" stroke-linecap="round" stroke-linejoin="round"/>`),
    down: (c) => svg(160, 300, `<path d="M55 10h50v180h45L80 290 10 190h45z" fill="${c}"/>`),
    circleArrow: (c) => svg(240, 240, `<circle cx="120" cy="120" r="110" fill="${c}"/><path d="M60 120h110M130 75l45 45-45 45" fill="none" stroke="#fff" stroke-width="20" stroke-linecap="round" stroke-linejoin="round"/>`),
    pointer: (c) => svg(220, 260, `<path d="M30 10l160 150-70 8 40 80-34 14-40-80-56 48z" fill="${c}" stroke="#fff" stroke-width="8" stroke-linejoin="round"/>`),
    zigzag: (c) => svg(340, 180, `<path d="M20 150l60-80 60 60 60-80 70 60" fill="none" stroke="${c}" stroke-width="12" stroke-linecap="round" stroke-linejoin="round"/><path d="M240 60l50 20-20 50" fill="none" stroke="${c}" stroke-width="12" stroke-linecap="round" stroke-linejoin="round"/>`),
  },
  frames: {
    polaroid: () => svg(300, 340, `<rect x="5" y="5" width="290" height="330" fill="#fff" stroke="#00000022" stroke-width="2"/><rect x="25" y="25" width="250" height="230" fill="none" stroke="#00000018" stroke-width="2"/>`),
    tape: (c) => svg(240, 80, `<path d="M8 14l224-4 2 58-226 4 6-12-6-12 6-12-6-12z" fill="${c}" opacity=".7"/>`),
    tapeCorner: (c) => svg(200, 200, `<path d="M10 70 70 10l120 120-60 60z" fill="${c}" opacity=".65"/>`),
    pin: (c) => svg(140, 200, `<circle cx="70" cy="60" r="50" fill="${c}"/><circle cx="54" cy="44" r="14" fill="#fff" opacity=".45"/><path d="M70 110v80" stroke="#888" stroke-width="8" stroke-linecap="round"/>`),
    clip: () => svg(120, 260, `<path d="M40 240V50a30 30 0 0 1 60 0v170a20 20 0 0 1-40 0V70" fill="none" stroke="#9aa3ad" stroke-width="10" stroke-linecap="round"/>`),
    corners: (c) => svg(300, 300, `<path d="M10 90V10h80M210 10h80v80M290 210v80h-80M90 290H10v-80" fill="none" stroke="${c}" stroke-width="14" stroke-linecap="round"/>`),
    rounded: (c) => svg(300, 300, `<rect x="12" y="12" width="276" height="276" rx="36" fill="none" stroke="${c}" stroke-width="16"/>`),
    double: (c) => svg(300, 300, `<rect x="10" y="10" width="280" height="280" fill="none" stroke="${c}" stroke-width="8"/><rect x="28" y="28" width="244" height="244" fill="none" stroke="${c}" stroke-width="3"/>`),
    dashed: (c) => svg(300, 300, `<rect x="10" y="10" width="280" height="280" rx="16" fill="none" stroke="${c}" stroke-width="8" stroke-dasharray="20 14"/>`),
    film: () => { let h = ''; for (let i = 0; i < 9; i++) h += `<rect x="${18 + i * 32}" y="10" width="18" height="16" rx="3" fill="#fff"/><rect x="${18 + i * 32}" y="214" width="18" height="16" rx="3" fill="#fff"/>`; return svg(310, 240, `<rect width="310" height="240" fill="#111"/>${h}<rect x="10" y="36" width="290" height="168" fill="#333"/>`); },
    circleFrame: (c) => svg(300, 300, `<circle cx="150" cy="150" r="136" fill="none" stroke="${c}" stroke-width="14"/><circle cx="150" cy="150" r="118" fill="none" stroke="${c}" stroke-width="3" stroke-dasharray="4 8"/>`),
    laurel: (c) => { let l = ''; for (let i = 0; i < 8; i++) { const a = 200 + i * 18, r = 110; const x = 150 + r * Math.cos((a * Math.PI) / 180), y = 150 + r * Math.sin((a * Math.PI) / 180) * -1; l += `<ellipse cx="${x.toFixed(0)}" cy="${(300 - y).toFixed(0)}" rx="10" ry="22" fill="${c}" transform="rotate(${a + 90} ${x.toFixed(0)} ${(300 - y).toFixed(0)})"/><ellipse cx="${(300 - x).toFixed(0)}" cy="${(300 - y).toFixed(0)}" rx="10" ry="22" fill="${c}" transform="rotate(${-(a + 90)} ${(300 - x).toFixed(0)} ${(300 - y).toFixed(0)})"/>`; } return svg(300, 300, l); },
  },
};

export function vectorStickers(cat) { return Object.keys(VECTOR[cat] || {}); }
export function vectorSVG(cat, id, color) { return VECTOR[cat][id](color); }

export function badgeVariants(cat) {
  const shapes = SHAPES_FOR[cat] || ['pill'];
  const out = [];
  BADGE_TEXTS[cat].forEach((key, i) => {
    out.push({ key, shape: shapes[i % shapes.length], pal: PALETTES[(i * 3) % PALETTES.length] });
  });
  return out;
}
export function badgeSVG(shape, text, pal) { return BADGE_SHAPES[shape](text, pal); }
export const BADGE_SHAPE_IDS = Object.keys(BADGE_SHAPES);
export { PALETTES };

export function iconStickerSVG(name, color, stroke = 1.9) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="240" height="240" viewBox="-1 -1 26 26" fill="none" stroke="${color}" stroke-width="${stroke}" stroke-linecap="round" stroke-linejoin="round">${ICONS[name]}</svg>`;
}
export const ICON_STICKERS = Object.keys(ICONS);

export const svgURL = (s) => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(s)}`;

// Emoji desenhado num PNG: a figurinha fica igual na exportação.
const emojiCache = new Map();
export function emojiURL(ch, size = 256) {
  const k = `${ch}|${size}`;
  if (emojiCache.has(k)) return emojiCache.get(k);
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const x = c.getContext('2d');
  x.font = `${Math.round(size * 0.82)}px "Noto Color Emoji", "Apple Color Emoji", "Segoe UI Emoji", sans-serif`;
  x.textAlign = 'center';
  x.textBaseline = 'middle';
  x.fillText(ch, size / 2, size / 2 + size * 0.04);
  const url = c.toDataURL('image/png');
  emojiCache.set(k, url);
  return url;
}
