// Gerador de QR Code (ISO/IEC 18004) sem dependências: modo byte (UTF-8),
// versões 1 a 40, níveis de correção L, M, Q e H, máscara escolhida pela menor
// penalidade. Também monta os conteúdos mais usados (Wi‑Fi, contato, PIX…).

const ECL = { L: 0, M: 1, Q: 2, H: 3 };
const FORMAT_BITS = [1, 0, 3, 2]; // L, M, Q, H no campo de formato
// Tabelas da norma, por nível (L, M, Q, H) e versão (índice 0 sem uso).
const ECC_PER_BLOCK = [
  [-1, 7, 10, 15, 20, 26, 18, 20, 24, 30, 18, 20, 24, 26, 30, 22, 24, 28, 30, 28, 28, 28, 28, 30, 30, 26, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
  [-1, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24, 28, 28, 26, 26, 26, 26, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28],
  [-1, 13, 22, 18, 26, 18, 24, 18, 22, 20, 24, 28, 26, 24, 20, 30, 24, 28, 28, 26, 30, 28, 30, 30, 30, 30, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
  [-1, 17, 28, 22, 16, 22, 28, 26, 26, 24, 28, 24, 28, 22, 24, 24, 30, 28, 28, 26, 28, 30, 24, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
];
const NUM_BLOCKS = [
  [-1, 1, 1, 1, 1, 1, 2, 2, 2, 2, 4, 4, 4, 4, 4, 6, 6, 6, 6, 7, 8, 8, 9, 9, 10, 12, 12, 12, 13, 14, 15, 16, 17, 18, 19, 19, 20, 21, 22, 24, 25],
  [-1, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10, 10, 11, 13, 14, 16, 17, 17, 18, 20, 21, 23, 25, 26, 28, 29, 31, 33, 35, 37, 38, 40, 43, 45, 47, 49],
  [-1, 1, 1, 2, 2, 4, 4, 6, 6, 8, 8, 8, 10, 12, 16, 12, 17, 16, 18, 21, 20, 23, 23, 25, 27, 29, 34, 34, 35, 38, 40, 43, 45, 48, 51, 53, 56, 59, 62, 65, 68],
  [-1, 1, 1, 2, 4, 4, 4, 5, 6, 8, 8, 11, 11, 16, 16, 18, 16, 19, 21, 25, 25, 25, 34, 30, 32, 35, 37, 40, 42, 45, 48, 51, 54, 57, 60, 63, 66, 70, 74, 77, 81],
];

function rawModules(ver) {
  let r = (16 * ver + 128) * ver + 64;
  if (ver >= 2) {
    const na = Math.floor(ver / 7) + 2;
    r -= (25 * na - 10) * na - 55;
    if (ver >= 7) r -= 36;
  }
  return r;
}
const dataCodewords = (ver, e) => Math.floor(rawModules(ver) / 8) - ECC_PER_BLOCK[e][ver] * NUM_BLOCKS[e][ver];

function alignPositions(ver) {
  if (ver === 1) return [];
  const n = Math.floor(ver / 7) + 2;
  const step = Math.floor((ver * 8 + n * 3 + 5) / (n * 4 - 4)) * 2;
  const out = [6];
  for (let pos = ver * 4 + 17 - 7; out.length < n; pos -= step) out.splice(1, 0, pos);
  return out;
}

// ---------- Reed-Solomon em GF(256), polinômio 0x11D ----------
function gfMul(x, y) {
  let z = 0;
  for (let i = 7; i >= 0; i--) {
    z = (z << 1) ^ ((z >>> 7) * 0x11d);
    z ^= ((y >>> i) & 1) * x;
  }
  return z & 0xff;
}
function rsDivisor(degree) {
  const r = new Array(degree).fill(0);
  r[degree - 1] = 1;
  let root = 1;
  for (let i = 0; i < degree; i++) {
    for (let j = 0; j < degree; j++) {
      r[j] = gfMul(r[j], root);
      if (j + 1 < degree) r[j] ^= r[j + 1];
    }
    root = gfMul(root, 0x02);
  }
  return r;
}
function rsRemainder(data, div) {
  const r = new Array(div.length).fill(0);
  for (const b of data) {
    const f = b ^ r.shift();
    r.push(0);
    for (let i = 0; i < div.length; i++) r[i] ^= gfMul(div[i], f);
  }
  return r;
}

// ---------- codificação ----------
export function encodeQR(text, { ecc = 'M', minVersion = 1, mask = -1 } = {}) {
  const e = ECL[ecc] ?? 1;
  const bytes = typeof text === 'string' ? new TextEncoder().encode(text) : Uint8Array.from(text);
  let ver = Math.max(1, minVersion);
  for (; ver <= 40; ver++) {
    const ccBits = ver <= 9 ? 8 : 16;
    if (bytes.length < 1 << ccBits && 4 + ccBits + bytes.length * 8 <= dataCodewords(ver, e) * 8) break;
  }
  if (ver > 40) throw new Error('qr-too-long');

  // Bits: modo byte (0100), contagem, dados, terminador e preenchimento.
  const bits = [];
  const put = (val, len) => { for (let i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1); };
  put(4, 4);
  put(bytes.length, ver <= 9 ? 8 : 16);
  for (const b of bytes) put(b, 8);
  const cap = dataCodewords(ver, e) * 8;
  put(0, Math.min(4, cap - bits.length));
  put(0, (8 - (bits.length % 8)) % 8);
  for (let pad = 0xec; bits.length < cap; pad ^= 0xec ^ 0x11) put(pad, 8);
  const data = [];
  for (let i = 0; i < bits.length; i += 8) { let v = 0; for (let j = 0; j < 8; j++) v = (v << 1) | bits[i + j]; data.push(v); }

  // Blocos de correção, intercalados.
  const nb = NUM_BLOCKS[e][ver], eccLen = ECC_PER_BLOCK[e][ver];
  const raw = Math.floor(rawModules(ver) / 8);
  const nShort = nb - (raw % nb);
  const shortLen = Math.floor(raw / nb);
  const div = rsDivisor(eccLen);
  const blocks = [];
  for (let i = 0, k = 0; i < nb; i++) {
    const dat = data.slice(k, k + shortLen - eccLen + (i < nShort ? 0 : 1));
    k += dat.length;
    const ec = rsRemainder(dat, div);
    if (i < nShort) dat.push(0);
    blocks.push(dat.concat(ec));
  }
  const all = [];
  for (let i = 0; i < blocks[0].length; i++) for (let j = 0; j < blocks.length; j++) if (i !== shortLen - eccLen || j >= nShort) all.push(blocks[j][i]);

  // Matriz e padrões fixos.
  const size = ver * 4 + 17;
  const mod = Array.from({ length: size }, () => new Uint8Array(size));
  const fn = Array.from({ length: size }, () => new Uint8Array(size));
  const set = (x, y, dark) => { mod[y][x] = dark ? 1 : 0; fn[y][x] = 1; };
  for (let i = 0; i < size; i++) { set(6, i, i % 2 === 0); set(i, 6, i % 2 === 0); }
  const finder = (cx, cy) => {
    for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) {
      const x = cx + dx, y = cy + dy;
      if (x < 0 || y < 0 || x >= size || y >= size) continue;
      const d = Math.max(Math.abs(dx), Math.abs(dy));
      set(x, y, d !== 2 && d !== 4);
    }
  };
  finder(3, 3); finder(size - 4, 3); finder(3, size - 4);
  const al = alignPositions(ver);
  for (let i = 0; i < al.length; i++) for (let j = 0; j < al.length; j++) {
    if ((i === 0 && j === 0) || (i === 0 && j === al.length - 1) || (i === al.length - 1 && j === 0)) continue;
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) set(al[i] + dx, al[j] + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
  }
  const drawFormat = (m) => {
    const d = (FORMAT_BITS[e] << 3) | m;
    let rem = d;
    for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
    const fb = ((d << 10) | rem) ^ 0x5412;
    const bit = (i) => (fb >>> i) & 1;
    for (let i = 0; i <= 5; i++) set(8, i, bit(i));
    set(8, 7, bit(6)); set(8, 8, bit(7)); set(7, 8, bit(8));
    for (let i = 9; i < 15; i++) set(14 - i, 8, bit(i));
    for (let i = 0; i < 8; i++) set(size - 1 - i, 8, bit(i));
    for (let i = 8; i < 15; i++) set(8, size - 15 + i, bit(i));
    set(8, size - 8, 1);
  };
  drawFormat(0);
  if (ver >= 7) {
    let rem = ver;
    for (let i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
    const vb = (ver << 12) | rem;
    for (let i = 0; i < 18; i++) {
      const b = (vb >>> i) & 1, a = size - 11 + (i % 3), c = Math.floor(i / 3);
      set(a, c, b); set(c, a, b);
    }
  }

  // Dados em zigue-zague.
  let bi = 0;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let v = 0; v < size; v++) for (let j = 0; j < 2; j++) {
      const x = right - j;
      const up = ((right + 1) & 2) === 0;
      const y = up ? size - 1 - v : v;
      if (!fn[y][x] && bi < all.length * 8) { mod[y][x] = (all[bi >>> 3] >>> (7 - (bi & 7))) & 1; bi++; }
    }
  }

  const MASKS = [
    (x, y) => (x + y) % 2 === 0, (x, y) => y % 2 === 0, (x) => x % 3 === 0, (x, y) => (x + y) % 3 === 0,
    (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0, (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
    (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0, (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
  ];
  const applyMask = (m) => { for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) if (!fn[y][x] && MASKS[m](x, y)) mod[y][x] ^= 1; };
  let best = mask;
  if (best < 0) {
    let min = Infinity;
    for (let m = 0; m < 8; m++) {
      applyMask(m); drawFormat(m);
      const p = penalty(mod, size);
      if (p < min) { min = p; best = m; }
      applyMask(m);
    }
  }
  applyMask(best);
  drawFormat(best);
  return { size, version: ver, ecc, mask: best, modules: mod, isFunction: fn };
}

// Penalidade da norma: sequências, blocos 2×2, padrões parecidos com o localizador e equilíbrio.
function penalty(m, n) {
  let p = 0;
  const line = (get) => {
    for (let i = 0; i < n; i++) {
      let run = 1;
      for (let j = 1; j <= n; j++) {
        if (j < n && get(i, j) === get(i, j - 1)) run++;
        else { if (run >= 5) p += 3 + run - 5; run = 1; }
      }
      for (let j = 0; j + 10 < n; j++) {
        const s = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((k) => get(i, j + k)).join('');
        if (s === '10111010000' || s === '00001011101') p += 40;
      }
    }
  };
  line((i, j) => m[i][j]);
  line((i, j) => m[j][i]);
  let dark = 0;
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    dark += m[y][x];
    if (x < n - 1 && y < n - 1) { const c = m[y][x]; if (c === m[y][x + 1] && c === m[y + 1][x] && c === m[y + 1][x + 1]) p += 3; }
  }
  const total = n * n;
  p += (Math.ceil(Math.abs(dark * 20 - total * 10) / total) - 1) * 10;
  return p;
}

// ---------- conteúdos ----------
const esc = (s) => String(s ?? '').replace(/([\\;,:"])/g, '\\$1');
const vesc = (s) => String(s ?? '').replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/([;,])/g, '\\$1');
const digits = (s) => String(s ?? '').replace(/\D/g, '');

// CRC16-CCITT (0x1021, início 0xFFFF), usado no BR Code do PIX.
export function crc16(str) {
  let crc = 0xffff;
  for (const b of new TextEncoder().encode(str)) {
    crc ^= b << 8;
    for (let i = 0; i < 8; i++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}
// O BR Code aceita só ASCII sem acentos nos campos de nome e cidade.
const plain = (s, max) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\x20-\x7e]/g, '').trim().slice(0, max);
const tlv = (id, v) => `${id}${String(v.length).padStart(2, '0')}${v}`;
export function pixPayload({ key, name, city, amount, txid, message }) {
  const k = String(key || '').trim();
  if (!k) throw new Error('pix-key');
  let mai = tlv('00', 'br.gov.bcb.pix') + tlv('01', k);
  const msg = plain(message, 72);
  if (msg) mai += tlv('02', msg);
  let p = tlv('00', '01') + tlv('26', mai) + tlv('52', '0000') + tlv('53', '986');
  const val = Number(String(amount ?? '').replace(',', '.'));
  if (val > 0) p += tlv('54', val.toFixed(2));
  p += tlv('58', 'BR') + tlv('59', plain(name, 25) || 'N') + tlv('60', plain(city, 15) || 'BRASIL');
  p += tlv('62', tlv('05', plain(txid, 25).replace(/[^A-Za-z0-9]/g, '') || '***'));
  p += '6304';
  return p + crc16(p);
}

// Tipos de conteúdo: campos do formulário e como viram texto.
export const QR_TYPES = [
  { id: 'url', fields: [['url', 'url']], build: (f) => { const u = String(f.url || '').trim(); return /^[a-z][\w+.-]*:/i.test(u) ? u : u ? `https://${u}` : ''; } },
  { id: 'text', fields: [['text', 'area']], build: (f) => String(f.text || '') },
  { id: 'wifi', fields: [['ssid', 'text'], ['password', 'text'], ['security', ['WPA', 'WEP', 'nopass']], ['hidden', 'bool']], build: (f) => `WIFI:T:${f.security || 'WPA'};S:${esc(f.ssid)};${f.security === 'nopass' ? '' : `P:${esc(f.password)};`}${f.hidden ? 'H:true;' : ''};` },
  { id: 'pix', fields: [['pix_key', 'text'], ['name', 'text'], ['city', 'text'], ['amount', 'text'], ['txid', 'text'], ['message', 'text']], build: (f) => pixPayload({ key: f.pix_key, name: f.name, city: f.city, amount: f.amount, txid: f.txid, message: f.message }) },
  { id: 'whatsapp', fields: [['phone', 'tel'], ['message', 'area']], build: (f) => `https://wa.me/${digits(f.phone)}${f.message ? `?text=${encodeURIComponent(f.message)}` : ''}` },
  { id: 'vcard', fields: [['first_name', 'text'], ['last_name', 'text'], ['org', 'text'], ['job_title', 'text'], ['phone', 'tel'], ['email', 'email'], ['url', 'url'], ['address', 'text']], build: (f) => ['BEGIN:VCARD', 'VERSION:3.0', `N:${vesc(f.last_name)};${vesc(f.first_name)};;;`, `FN:${vesc([f.first_name, f.last_name].filter(Boolean).join(' '))}`, f.org && `ORG:${vesc(f.org)}`, f.job_title && `TITLE:${vesc(f.job_title)}`, f.phone && `TEL;TYPE=CELL:${f.phone}`, f.email && `EMAIL:${f.email}`, f.url && `URL:${f.url}`, f.address && `ADR;TYPE=WORK:;;${vesc(f.address)};;;;`, 'END:VCARD'].filter(Boolean).join('\n') },
  { id: 'email', fields: [['email', 'email'], ['subject', 'text'], ['body', 'area']], build: (f) => { const q = [f.subject && `subject=${encodeURIComponent(f.subject)}`, f.body && `body=${encodeURIComponent(f.body)}`].filter(Boolean).join('&'); return `mailto:${String(f.email || '').trim()}${q ? `?${q}` : ''}`; } },
  { id: 'phone', fields: [['phone', 'tel']], build: (f) => `tel:${String(f.phone || '').replace(/[^\d+]/g, '')}` },
  { id: 'sms', fields: [['phone', 'tel'], ['message', 'area']], build: (f) => `SMSTO:${String(f.phone || '').replace(/[^\d+]/g, '')}:${f.message || ''}` },
  { id: 'geo', fields: [['latitude', 'text'], ['longitude', 'text']], build: (f) => `geo:${Number(String(f.latitude).replace(',', '.')) || 0},${Number(String(f.longitude).replace(',', '.')) || 0}` },
  { id: 'event', fields: [['title', 'text'], ['start', 'datetime-local'], ['end', 'datetime-local'], ['location', 'text'], ['description', 'area']], build: (f) => { const dt = (v) => String(v || '').replace(/[-:]/g, '').replace(/(T\d{4})$/, '$100'); return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'BEGIN:VEVENT', `SUMMARY:${vesc(f.title)}`, f.start && `DTSTART:${dt(f.start)}`, f.end && `DTEND:${dt(f.end)}`, f.location && `LOCATION:${vesc(f.location)}`, f.description && `DESCRIPTION:${vesc(f.description)}`, 'END:VEVENT', 'END:VCALENDAR'].filter(Boolean).join('\n'); } },
];

// ---------- desenho ----------
// Estilos dos módulos e dos "olhos" (os três quadrados de canto).
export const QR_DOTS = ['square', 'rounded', 'dots', 'diamond', 'vertical', 'classy'];
export const QR_EYES = ['square', 'rounded', 'circle', 'leaf'];

function isEye(x, y, n) { return (x < 7 && y < 7) || (x >= n - 7 && y < 7) || (x < 7 && y >= n - 7); }

function rrect(ctx, x, y, w, h, r) {
  r = Math.min(r, w / 2, h / 2);
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

// Desenha num contexto 2D (canvas) ou devolve SVG. opts: tamanho em px, margem em módulos, cores…
export function drawQR(ctx, qr, { x0 = 0, y0 = 0, px, margin = 4, fg = '#000000', fg2 = '', bg = '#ffffff', dots = 'square', eyes = 'square', eyeColor = '' } = {}) {
  const n = qr.size;
  const s = px / (n + margin * 2);
  const ox = x0 + margin * s, oy = y0 + margin * s;
  if (bg) { ctx.fillStyle = bg; ctx.fillRect(x0, y0, px, px); }
  const paint = fg2 ? (() => { const g = ctx.createLinearGradient(ox, oy, ox + n * s, oy + n * s); g.addColorStop(0, fg); g.addColorStop(1, fg2); return g; })() : fg;
  const on = (x, y) => x >= 0 && y >= 0 && x < n && y < n && qr.modules[y][x] === 1;
  ctx.beginPath();
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    if (!qr.modules[y][x] || isEye(x, y, n)) continue;
    const X = ox + x * s, Y = oy + y * s;
    switch (dots) {
      case 'dots': ctx.moveTo(X + s * 0.92, Y + s / 2); ctx.arc(X + s / 2, Y + s / 2, s * 0.42, 0, Math.PI * 2); break;
      case 'diamond': ctx.moveTo(X + s / 2, Y); ctx.lineTo(X + s, Y + s / 2); ctx.lineTo(X + s / 2, Y + s); ctx.lineTo(X, Y + s / 2); ctx.closePath(); break;
      case 'rounded': {
        // Cantos arredondados só onde não há vizinho: os módulos se fundem em formas suaves.
        const r = s * 0.5;
        const t = on(x, y - 1), b = on(x, y + 1), l = on(x - 1, y), rr = on(x + 1, y);
        ctx.moveTo(X + (t || l ? 0 : r), Y);
        ctx.lineTo(X + s - (t || rr ? 0 : r), Y);
        if (!(t || rr)) ctx.arcTo(X + s, Y, X + s, Y + r, r);
        ctx.lineTo(X + s, Y + s - (b || rr ? 0 : r));
        if (!(b || rr)) ctx.arcTo(X + s, Y + s, X + s - r, Y + s, r);
        ctx.lineTo(X + (b || l ? 0 : r), Y + s);
        if (!(b || l)) ctx.arcTo(X, Y + s, X, Y + s - r, r);
        ctx.lineTo(X, Y + (t || l ? 0 : r));
        if (!(t || l)) ctx.arcTo(X, Y, X + r, Y, r);
        ctx.closePath();
        break;
      }
      case 'vertical': {
        const t = on(x, y - 1), b = on(x, y + 1), w = s * 0.78, xx = X + (s - w) / 2, r = w / 2;
        ctx.moveTo(xx, Y + (t ? 0 : r));
        if (!t) ctx.arc(xx + r, Y + r, r, Math.PI, 0); else ctx.lineTo(xx + w, Y);
        ctx.lineTo(xx + w, Y + s - (b ? 0 : r));
        if (!b) ctx.arc(xx + r, Y + s - r, r, 0, Math.PI); else ctx.lineTo(xx, Y + s);
        ctx.closePath();
        break;
      }
      case 'classy': { const r = s * 0.45; ctx.moveTo(X + r, Y); ctx.lineTo(X + s, Y); ctx.lineTo(X + s, Y + s - r); ctx.arcTo(X + s, Y + s, X + s - r, Y + s, r); ctx.lineTo(X, Y + s); ctx.lineTo(X, Y + r); ctx.arcTo(X, Y, X + r, Y, r); ctx.closePath(); break; }
      default: ctx.rect(X, Y, s + 0.02, s + 0.02);
    }
  }
  ctx.fillStyle = paint;
  ctx.fill();
  // Olhos: anel 7×7 e centro 3×3.
  const eye = (ex, ey) => {
    const X = ox + ex * s, Y = oy + ey * s, S = 7 * s;
    ctx.beginPath();
    const ring = (x, y, w, r) => { if (eyes === 'circle') { ctx.moveTo(x + w, y + w / 2); ctx.arc(x + w / 2, y + w / 2, w / 2, 0, Math.PI * 2); } else if (eyes === 'leaf') { ctx.moveTo(x + r, y); ctx.lineTo(x + w, y); ctx.lineTo(x + w, y + w - r); ctx.arcTo(x + w, y + w, x + w - r, y + w, r); ctx.lineTo(x, y + w); ctx.lineTo(x, y + r); ctx.arcTo(x, y, x + r, y, r); ctx.closePath(); } else rrect(ctx, x, y, w, w, eyes === 'rounded' ? r : 0); };
    ring(X, Y, S, s * 2.2);
    // Buraco do anel: desenhado no sentido inverso com evenodd.
    ring(X + s, Y + s, S - 2 * s, s * 1.4);
    ctx.fillStyle = eyeColor || paint;
    ctx.fill('evenodd');
    ctx.beginPath();
    ring(X + 2 * s, Y + 2 * s, 3 * s, s * 1);
    ctx.fill();
  };
  eye(0, 0); eye(n - 7, 0); eye(0, n - 7);
}
