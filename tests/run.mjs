// Testes sem interface: traduções completas e funções de imagem puras.
// Rode com: node tests/run.mjs
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const JS = path.join(ROOT, 'src', 'js');
let passed = 0;
let failed = 0;
async function test(name, fn) {
  try { await fn(); passed++; console.log(`  ok  ${name}`); }
  catch (err) { failed++; console.log(`  FAIL ${name}\n       ${err.message.split('\n').join('\n       ')}`); }
}

const { DICT, t, tn, setLang, resolveLang, LANGS } = await import(path.join(JS, 'i18n.js'));
const { FILTERS, ADJUST_GROUPS, ADJUST_DEFAULTS, applyAdjustments, isIdentity } = await import(path.join(JS, 'adjust.js'));
const { THEMES, resolveTheme, tokens } = await import(path.join(JS, 'themes.js'));
const { STICKER_CATS, BADGE_TEXTS, vectorStickers } = await import(path.join(JS, 'stickers.js'));
const removal = await import(path.join(JS, 'removal.js'));

const sources = fs.readdirSync(JS).filter((f) => f.endsWith('.js')).map((f) => fs.readFileSync(path.join(JS, f), 'utf8')).join('\n');

console.log('Traduções');
await test('toda chave literal usada no código existe em pt, en e es', () => {
  const keys = new Set([...sources.matchAll(/\btn?\('([a-zA-Z0-9_-]+)'/g)].map((m) => m[1]));
  const missing = [];
  for (const k of keys) for (const l of LANGS) if (!(k in DICT[l])) missing.push(`${l}:${k}`);
  assert.deepEqual(missing, []);
});

await test('as três línguas têm exatamente as mesmas chaves', () => {
  const pt = Object.keys(DICT.pt).sort();
  for (const l of ['en', 'es']) {
    const other = Object.keys(DICT[l]).sort();
    assert.deepEqual(pt.filter((k) => !other.includes(k)), [], `faltam em ${l}`);
    assert.deepEqual(other.filter((k) => !pt.includes(k)), [], `sobram em ${l}`);
  }
});

await test('marcadores {0} batem entre as línguas', () => {
  const bad = [];
  for (const [k, v] of Object.entries(DICT.pt)) {
    const ph = (s) => (typeof s === 'string' ? s : s.other).match(/\{\w+\}/g)?.sort().join() || '';
    for (const l of ['en', 'es']) if (ph(v) !== ph(DICT[l][k])) bad.push(`${l}:${k}`);
  }
  assert.deepEqual(bad, []);
});

await test('famílias de chaves dinâmicas estão traduzidas', () => {
  const need = [
    ...FILTERS.map((f) => `flt_${f.id}`),
    ...ADJUST_GROUPS.flatMap((g) => [`grp_${g.id}`, ...g.keys.map((k) => `adj_${k}`)]),
    ...THEMES.map((th) => `theme_${th.id}`),
    ...STICKER_CATS.map((c) => `cat_${c}`),
    ...Object.values(BADGE_TEXTS).flat(),
    ...['bubbles', 'shapes', 'arrows', 'frames'].flatMap((c) => vectorStickers(c).map((id) => `vs_${id}`)),
    ...['png', 'jpg', 'webp', 'avif', 'bmp', 'tiff', 'ico', 'svg', 'pdf'].map((f) => `fmt_${f}`),
    ...['sam', 'brush', 'erase', 'box', 'wand'].flatMap((m) => [`mt_${m}`, `mt_${m}_hint`]),
    ...['adjust', 'filters', 'crop', 'draw', 'stickers', 'remove', 'export'].flatMap((p) => [`tab_${p}`, `tab_${p}_desc`]),
    ...['gallery', 'viewer', 'edit'].map((m) => `mode_${m}`),
    ...LANGS.map((l) => `lang_${l}`),
  ];
  const printSrc = fs.readFileSync(path.join(JS, 'print.js'), 'utf8');
  const block = (name) => printSrc.slice(printSrc.indexOf(`export const ${name}`), printSrc.indexOf('];', printSrc.indexOf(`export const ${name}`)));
  for (const m of block('PAPERS').matchAll(/id: '([^']+)'/g)) need.push(`paper_${m[1]}`);
  for (const m of block('LAYOUTS').matchAll(/id: '([^']+)'/g)) need.push(`layout_${m[1]}`);
  const aiSrc = fs.readFileSync(path.join(JS, 'ai.js'), 'utf8');
  const tools = aiSrc.slice(aiSrc.indexOf('export const AGENT_TOOLS'));
  for (const m of tools.matchAll(/\{ name: '([a-z_]+)'/g)) need.push(`tool_name_${m[1]}`);
  const missing = [];
  for (const k of new Set(need)) for (const l of LANGS) if (!(k in DICT[l])) missing.push(`${l}:${k}`);
  assert.deepEqual(missing, []);
});

await test('plural e substituição', () => {
  setLang('pt');
  assert.equal(tn('n_images', 0), '0 imagens');
  assert.equal(tn('n_images', 1), '1 imagem');
  assert.equal(tn('n_images', 1500), '1.500 imagens');
  setLang('en');
  assert.equal(tn('n_images', 1), '1 image');
  assert.equal(t('saved_to', '/x.png'), 'Saved to /x.png');
  assert.equal(t('chave_inexistente', 'reserva'), 'reserva');
});

await test('idioma do sistema é detectado', () => {
  assert.equal(resolveLang('auto', { omarchyLanguage: 'pt-BR' }), 'pt');
  assert.equal(resolveLang('auto', { omarchyLanguage: 'es-MX' }), 'es');
  assert.equal(resolveLang('auto', { locale: 'en-US' }), 'en');
  assert.ok(LANGS.includes(resolveLang('auto', { locale: 'de-DE', systemLocales: ['de-DE'] })));
  assert.equal(resolveLang('es', { omarchyLanguage: 'pt-BR' }), 'es');
});

console.log('Temas');
await test('cada tema tem variação clara e escura com contraste legível', () => {
  for (const th of THEMES) {
    for (const mode of ['dark', 'light']) {
      const { light, palette } = resolveTheme(th.id, mode, { mode: 'dark', colors: { background: '#102942', foreground: '#DFEAF0', accent: '#8BDBFA' } });
      assert.equal(light, mode === 'light', `${th.id} ${mode}`);
      const tk = tokens(palette, light);
      for (const v of ['--bg', '--fg', '--accent', '--accent-fg', '--border']) assert.match(tk[v], /^#[0-9a-f]{6}$/i, `${th.id}/${mode} ${v}=${tk[v]}`);
      const lum = (hex) => { const n = parseInt(hex.slice(1), 16); const c = [n >> 16, (n >> 8) & 255, n & 255].map((x) => { x /= 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
      const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
      assert.ok(ratio(tk['--fg'], tk['--bg']) >= 7, `${th.id}/${mode}: texto ${ratio(tk['--fg'], tk['--bg']).toFixed(1)}:1`);
      assert.ok(ratio(tk['--accent-fg'], tk['--accent']) >= 3, `${th.id}/${mode}: texto sobre o acento`);
    }
  }
});

console.log('Imagem');
const img = (w, h, f) => { const data = new Uint8ClampedArray(w * h * 4); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) data.set(f(x, y), (y * w + x) * 4); return { width: w, height: h, data }; };

await test('ajustes neutros não alteram nenhum pixel', () => {
  const src = img(16, 12, (x, y) => [x * 15, y * 20, 128, 255]);
  assert.ok(isIdentity(ADJUST_DEFAULTS, 'none'));
  const out = applyAdjustments(src, { ...ADJUST_DEFAULTS }, 'none', 100, 1);
  assert.deepEqual(Array.from(out.data), Array.from(src.data));
});

await test('exposição positiva clareia', () => {
  const src = img(8, 8, () => [100, 100, 100, 255]);
  const out = applyAdjustments(src, { ...ADJUST_DEFAULTS, exposure: 50 }, 'none', 100, 1);
  assert.ok(out.data[0] > 100);
  assert.equal(out.data[3], 255);
});

await test('assinatura: o papel vira transparente e a tinta fica', () => {
  const src = img(40, 20, (x, y) => (y === 10 ? [20, 30, 120, 255] : [244, 241, 234, 255]));
  const out = removal.signatureCutout(src, { threshold: 50, smooth: 10, boost: 0 });
  assert.ok(out.data[(2 * 40 + 2) * 4 + 3] < 10, 'papel transparente');
  assert.ok(out.data[(10 * 40 + 20) * 4 + 3] > 200, 'tinta opaca');
});

await test('fundo liso: a borda vira fundo e o objeto central não', () => {
  const src = img(30, 30, (x, y) => (x > 9 && x < 20 && y > 9 && y < 20 ? [200, 20, 20, 255] : [255, 255, 255, 255]));
  const bg = removal.borderBackgroundMask(src, 20);
  assert.equal(bg[0], 255);
  assert.equal(bg[15 * 30 + 15], 0);
});

await test('preenchimento rápido só muda pixels dentro da máscara', () => {
  const src = img(32, 32, (x) => [x * 8, 100, 50, 255]);
  const mask = new Uint8Array(32 * 32);
  for (let y = 12; y < 20; y++) for (let x = 12; x < 20; x++) mask[y * 32 + x] = 255;
  const filled = removal.inpaintFast(src, mask);
  const out = removal.compositeInMask(src, filled, mask);
  for (let p = 0; p < 32 * 32; p++) if (!mask[p]) for (let c = 0; c < 4; c++) assert.equal(out.data[p * 4 + c], src.data[p * 4 + c]);
});

console.log(`\n${passed} passaram, ${failed} falharam`);
process.exit(failed ? 1 : 0);
