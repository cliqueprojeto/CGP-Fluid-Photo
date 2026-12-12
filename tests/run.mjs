// Testes sem interface: traduções completas e funções de imagem puras.
// Rode com: node tests/run.mjs
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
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
const collage = await import(path.join(JS, 'collage.js'));
const develop = await import(path.join(JS, 'develop.js'));
const { zipStore } = await import(path.join(JS, 'zip.js'));
const { FILTER_CATS } = await import(path.join(JS, 'films.js'));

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
    // Emulações de filme mostram o nome do filme, igual em todas as línguas.
    ...FILTERS.filter((f) => !f.name).map((f) => `flt_${f.id}`),
    ...ADJUST_GROUPS.flatMap((g) => [`grp_${g.id}`, ...g.keys.map((k) => `adj_${k}`)]),
    ...THEMES.map((th) => `theme_${th.id}`),
    ...STICKER_CATS.map((c) => `cat_${c}`),
    ...Object.values(BADGE_TEXTS).flat(),
    ...['bubbles', 'shapes', 'arrows', 'frames'].flatMap((c) => vectorStickers(c).map((id) => `vs_${id}`)),
    ...['png', 'jpg', 'webp', 'avif', 'bmp', 'tiff', 'ico', 'svg', 'pdf'].map((f) => `fmt_${f}`),
    ...['sam', 'brush', 'erase', 'box', 'wand'].flatMap((m) => [`mt_${m}`, `mt_${m}_hint`]),
    ...['adjust', 'filters', 'crop', 'draw', 'stickers', 'remove', 'export', 'collage', 'comic', 'develop'].flatMap((p) => [`tab_${p}`, `tab_${p}_desc`]),
    ...FILTER_CATS.map((c) => `fcat_${c}`),
    ...collage.FAMILIES.map((f) => `clayout_${f.id}`),
    ...collage.DESIGNS.map((x) => `design_${x.id}`),
    ...collage.PAGE_SIZES.map((x) => `page_${x.id}`),
    ...collage.BG_TYPES.map((x) => `bg_${x}`),
    ...['none', 'ink', 'polaroid', 'tape', 'film', 'neon'].map((x) => `frame_${x}`),
    ...develop.DEV_PRESETS.map((x) => `dp_${x.id}`),
    ...develop.BANDS.map((x) => `band_${x}`),
    ...['shadows', 'mids', 'highs', 'global'].map((x) => `grade_${x}`),
    ...['highlights', 'lights', 'darks', 'shadows'].map((x) => `pc_${x}`),
    ...['linear', 'radial', 'brush'].map((x) => `mask_${x}`),
    ...['as_shot', 'auto', 'daylight', 'cloudy', 'shade', 'tungsten', 'fluorescent', 'flash', 'custom'].map((x) => `wb_${x}`),
    ...['speech', 'thought', 'shout', 'whisper', 'caption', 'electric', 'round', 'scream'].map((x) => `balloon_${x}`),
    ...['sans', 'mono', 'serif', 'display', 'hand', 'comic', 'comicbold', 'letter', 'impact', 'poster', 'marker', 'script', 'elegant'].map((x) => `font_${x}`),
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


console.log('Colagens');
await test('cada família de layout gera exatamente n quadros, sem sobreposição e dentro da página', () => {
  for (const f of collage.FAMILIES) {
    for (const n of [f.min, 3, 5, 8, 12].filter((k) => k >= f.min && k <= 20)) {
      for (let v = 0; v < f.variants; v++) {
        const spec = collage.newSpec({ n, family: f.id });
        spec.layout = collage.makeLayout(f.id, n, v);
        spec.cells = Array.from({ length: n }, () => ({ src: null, zoom: 1, ox: 0, oy: 0 }));
        const { cells } = collage.computeCells(spec);
        assert.equal(cells.length, n, `${f.id}/${n}/${v}`);
        for (const c of cells) {
          assert.ok(c.w > 4 && c.h > 4, `${f.id}/${n}/${v} quadro vazio`);
          if (f.free) continue;
          for (const [x, y] of c.poly) assert.ok(x >= -1 && y >= -1 && x <= spec.page.w + 1 && y <= spec.page.h + 1, `${f.id} fora da página`);
        }
        if (f.free) continue;
        // Os centros de quadros diferentes não caem uns dentro dos outros.
        for (const a of cells) for (const b of cells) if (a !== b) assert.ok(!collage.pointInPoly(b.poly, a.cx, a.cy), `${f.id}/${n}/${v} sobreposição`);
      }
    }
  }
});

await test('designs têm estilo completo', () => {
  for (const d of collage.DESIGNS) {
    for (const k of ['bg', 'gap', 'margin', 'radius', 'border', 'frame']) assert.ok(k in d.style, `${d.id}.${k}`);
    assert.ok(collage.BG_TYPES.includes(d.style.bg.type), `${d.id} fundo`);
  }
});

await test('CBZ: ZIP sem compressão válido (assinaturas, CRC e diretório central)', () => {
  const a = new Uint8Array([1, 2, 3, 4, 5]);
  const b = new TextEncoder().encode('quadrinhos');
  const zip = zipStore([{ name: '001.png', data: a }, { name: '002.png', data: b }]);
  const dv = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  assert.equal(dv.getUint32(0, true), 0x04034b50);
  const eocd = zip.byteLength - 22;
  assert.equal(dv.getUint32(eocd, true), 0x06054b50);
  assert.equal(dv.getUint16(eocd + 10, true), 2);
  // CRC-32 do segundo arquivo conferido com o zlib do Node.
  const cdOff = dv.getUint32(eocd + 16, true);
  assert.equal(dv.getUint32(cdOff, true), 0x02014b50);
  const crc2 = (() => { let off = cdOff; off += 46 + dv.getUint16(off + 28, true) + dv.getUint16(off + 30, true) + dv.getUint16(off + 32, true); return dv.getUint32(off + 16, true); })();
  assert.equal(crc2, zlib.crc32(b));
});

console.log('Revelação');
await test('revelação neutra não muda a foto', () => {
  const src = img(24, 16, (x, y) => [x * 10, y * 15, 120, 255]);
  const a = { ...ADJUST_DEFAULTS, dev: develop.devDefaults() };
  assert.ok(isIdentity(a));
  const out = applyAdjustments(src, a);
  for (let i = 0; i < src.data.length; i++) assert.equal(out.data[i], src.data[i]);
});

await test('todas as predefinições de revelação produzem pixels válidos', () => {
  const src = img(20, 14, (x, y) => [x * 12, y * 18, (x + y) * 6, 255]);
  for (const pr of develop.DEV_PRESETS) {
    const a = develop.presetAdjust(pr, 1, ADJUST_DEFAULTS);
    const out = applyAdjustments(src, a);
    assert.equal(out.data.length, src.data.length, pr.id);
    for (let i = 0; i < out.data.length; i++) assert.ok(Number.isFinite(out.data[i]), pr.id);
  }
});

await test('preto e branco da revelação deixa R = G = B', () => {
  const src = img(10, 10, (x, y) => [200, 40 + x * 10, 30 + y * 5, 255]);
  const dev = develop.devDefaults(); dev.bw.on = true;
  const out = applyAdjustments(src, { ...ADJUST_DEFAULTS, dev });
  for (let p = 0; p < 100; p++) { const i = p * 4; assert.ok(Math.abs(out.data[i] - out.data[i + 1]) <= 1 && Math.abs(out.data[i + 1] - out.data[i + 2]) <= 1); }
});

await test('curva paramétrica é monotônica', () => {
  const lut = develop.paramCurveLUT({ highlights: 100, lights: -100, darks: 100, shadows: -100, s1: 25, s2: 50, s3: 75 });
  for (let i = 1; i < lut.length; i++) assert.ok(lut[i] >= lut[i - 1] - 1e-6);
});

await test('balanço de branco neutro: cinza continua cinza', () => {
  const r = develop.neutralWB([128, 128, 128]);
  assert.ok(Math.abs(r.temperature) <= 1 && Math.abs(r.tint) <= 1);
  const warm = develop.neutralWB([200, 170, 130]);
  assert.ok(warm.temperature < 0, 'foto quente pede temperatura negativa');
});

console.log('Remover por cor');
await test('remove a cor clicada só na região conectada', () => {
  // Fundo verde com um quadrado vermelho e uma ilha verde isolada dentro dele.
  const src = img(30, 30, (x, y) => (x >= 8 && x < 22 && y >= 8 && y < 22 ? (x >= 13 && x < 17 && y >= 13 && y < 17 ? [0, 200, 0, 255] : [220, 20, 20, 255]) : [0, 200, 0, 255]));
  const out = removal.colorKey(src, { samples: [[0, 200, 0]], seeds: [[1, 1]], contiguous: true, despill: false });
  assert.equal(out.data[3], 0, 'fundo transparente');
  assert.equal(out.data[(10 * 30 + 10) * 4 + 3], 255, 'vermelho fica');
  assert.equal(out.data[(15 * 30 + 15) * 4 + 3], 255, 'ilha isolada fica');
  const all = removal.colorKey(src, { samples: [[0, 200, 0]], seeds: [[1, 1]], contiguous: false, despill: false });
  assert.equal(all.data[(15 * 30 + 15) * 4 + 3], 0, 'sem "conectada", a ilha sai também');
  const inv = removal.colorKey(src, { samples: [[0, 200, 0]], seeds: [[1, 1]], contiguous: true, despill: false, invert: true });
  assert.equal(inv.data[3], 255);
  assert.equal(inv.data[(10 * 30 + 10) * 4 + 3], 0);
});

console.log(`\n${passed} passaram, ${failed} falharam`);
process.exit(failed ? 1 : 0);
