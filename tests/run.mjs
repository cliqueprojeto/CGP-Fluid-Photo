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


console.log('Retoques');
const retouch = await import(path.join(JS, 'retouch.js'));
const brush = await import(path.join(JS, 'brush.js'));
const { localIntent } = await import(path.join(JS, 'intent.js'));
const errors = await import(path.join(JS, 'errors.js'));
const mkImg = (w, h, fill) => { const data = new Uint8ClampedArray(w * h * 4); for (let p = 0; p < w * h; p++) { const c = fill(p % w, (p / w) | 0); data.set([...c, 255], p * 4); } return { width: w, height: h, data }; };
const hueAt = (im, x, y) => { const i = (y * im.width + x) * 4; return retouch.rgbToHsl(im.data[i], im.data[i + 1], im.data[i + 2])[0]; };

await test('trocar cor: verde vira roxo e o resto não muda', () => {
  const im = mkImg(40, 20, (x) => (x < 20 ? [40, 200, 70] : [40, 80, 220]));
  const r = retouch.replaceColor(im, { from: 'verde', to: 'roxo' });
  assert.ok(r.changed > 300, `mudou ${r.changed}`);
  const h = hueAt(im, 5, 5);
  assert.ok(h > 250 && h < 300, `tom ${h}`);
  assert.deepEqual([...im.data.slice((5 * 40 + 30) * 4, (5 * 40 + 30) * 4 + 3)], [40, 80, 220], 'azul intacto');
});
await test('trocar cor: nomes em inglês, espanhol e #hex', () => {
  for (const n of ['purple', 'morado', '#8e44ff', 'lilás']) assert.ok(retouch.parseColor(n)?.h > 250, n);
  assert.equal(retouch.parseColor('cor que não existe'), null);
});
await test('trocar cor: tom predominante sem cor de origem', () => {
  const im = mkImg(30, 30, (x, y) => (y < 25 ? [30, 190, 80] : [250, 250, 250]));
  assert.equal(retouch.dominantHue(im).name, 'verde');
});
await test('olhos vermelhos: acha o par e corrige sem tocar na pele', () => {
  const skin = [222, 170, 140];
  const im = mkImg(400, 200, (x, y) => (Math.hypot(x - 170, y - 100) < 6 || Math.hypot(x - 230, y - 100) < 6 ? [210, 30, 35] : skin));
  const boxes = retouch.findRedEyes(im);
  assert.equal(boxes.length, 2, `${boxes.length} olhos`);
  for (const b of boxes) retouch.fixRedEyeBox(im, b);
  const i = (100 * 400 + 170) * 4;
  assert.ok(im.data[i] < 60, `pupila escura: ${im.data[i]}`);
  assert.deepEqual([...im.data.slice((100 * 400 + 200) * 4, (100 * 400 + 200) * 4 + 3)], skin, 'pele intacta');
});
await test('céu: composição respeita a máscara', () => {
  const base = mkImg(10, 10, () => [100, 100, 100]);
  const sky = mkImg(10, 10, () => [20, 60, 200]);
  const mask = new Uint8Array(100); for (let p = 0; p < 50; p++) mask[p] = 255;
  const out = retouch.composeSky(base, sky, mask, { harmonize: 0 });
  assert.deepEqual([...out.data.slice(0, 3)], [20, 60, 200]);
  assert.deepEqual([...out.data.slice(90 * 4, 90 * 4 + 3)], [100, 100, 100]);
});
await test('pontas do pincel: quadrada cobre o canto, redonda não', () => {
  const m1 = new Uint8Array(41 * 41), m2 = new Uint8Array(41 * 41);
  brush.stampMask(m1, 41, 41, 20, 20, { tip: 'round', size: 30, hardness: 1 });
  brush.stampMask(m2, 41, 41, 20, 20, { tip: 'square', size: 30, hardness: 1 });
  const corner = 7 * 41 + 7;
  assert.equal(m1[corner], 0); assert.equal(m2[corner], 255);
  const m3 = new Uint8Array(41 * 41);
  brush.stampMask(m3, 41, 41, 20, 20, { tip: 'round', size: 30, hardness: 1, flow: 0.5 });
  assert.ok(m3[20 * 41 + 20] <= 128, 'fluxo limita');
  const m4 = new Uint8Array(41 * 41).fill(255);
  brush.stampMask(m4, 41, 41, 20, 20, { tip: 'round', size: 10, hardness: 1 }, 0);
  assert.equal(m4[20 * 41 + 20], 0, 'apagar');
});
await test('assistente sem IA entende os pedidos comuns', () => {
  const name = (q) => localIntent(q)?.[0]?.name;
  assert.deepEqual(localIntent('Mudar cor da aurora boreal de verde para roxo')[0], { name: 'replace_color', args: { from: 'verde', to: 'roxo' } });
  assert.equal(localIntent('troque o céu por um pôr do sol')[0].args.preset, 'sunset');
  assert.equal(name('remover olhos vermelhos'), 'fix_red_eye');
  assert.equal(name('make it black and white'), 'apply_filter');
  assert.equal(localIntent('remover a pessoa e manter o fundo')[0].args.invert, true);
  assert.equal(name('quita el fondo'), 'remove_background');
  assert.equal(localIntent('qual o melhor filtro?'), null);
});
await test('erros: frase simples traduzida e código para o desenvolvedor', () => {
  setLang('pt');
  const e = errors.describeError(new Error('Image input modality is not enabled for models/x'));
  assert.equal(e.code, 'GFP-AI-101');
  assert.ok(!/modality/i.test(e.text), e.text);
  assert.equal(errors.describeError('HTTP 429 RESOURCE_EXHAUSTED').code, 'GFP-AI-203');
  const g = errors.describeError(new TypeError("Cannot read properties of undefined (reading 'x')"));
  assert.match(g.code, /^GFP-APP-[0-9A-F]{4}$/);
  assert.ok(!/undefined/.test(g.text));
  assert.equal(errors.scrub('key=AIzaSyA1234567890abcdefghijk&x=1 sk-abcdefghijklmnop1234'), 'key=AIza…&x=1 sk-…');
  setLang('en');
  assert.match(errors.describeError('ENOSPC: no space left').text, /disk is full/);
  setLang('pt');
});

const vignette = await import(path.join(JS, 'vignette.js'));
const beauty = await import(path.join(JS, 'beauty.js'));
await test('vinheta configurável: bordas, centro, faixas, inversão e cor', () => {
  const W = 120, H = 80, gray = () => mkImg(W, H, () => [160, 160, 160]);
  const at = (im, x, y) => im.data[(y * W + x) * 4];
  const a = gray(); vignette.applyVignette(a, 60, {}, 1);
  assert.ok(at(a, 1, 1) < 120 && at(a, 60, 40) === 160, 'escurece canto, centro intacto');
  const inv = gray(); vignette.applyVignette(inv, 60, { invert: true }, 1);
  assert.ok(at(inv, 60, 40) < 120 && at(inv, 1, 1) > 150, 'invertida afeta o centro');
  const bars = gray(); vignette.applyVignette(bars, 70, { shape: 'hbars', mid: 60, feather: 10 }, 1);
  assert.ok(at(bars, 5, 1) < 100 && at(bars, 5, 40) === 160, 'faixas: topo escuro, meio intacto mesmo na lateral');
  const white = gray(); vignette.applyVignette(white, 50, { style: 'paint', color: '#ffffff' }, 1);
  assert.ok(at(white, 1, 1) > 190, 'tinta branca clareia');
  const moved = gray(); vignette.applyVignette(moved, 60, { cx: 80 }, 1);
  assert.ok(at(moved, 108, 40) > at(moved, 12, 40), 'centro deslocado para a direita');
  assert.deepEqual(gray().data, vignette.applyVignette(gray(), 0, { style: 'paint' }, 1).data, 'zero não muda nada');
  // Sem adjust.vig a vinheta antiga continua igual; com ele, os ajustes neutros seguem neutros.
  assert.ok(isIdentity({ ...ADJUST_DEFAULTS, vig: { ...vignette.VIG_DEFAULTS } }, 'none'));
  const out = applyAdjustments(gray(), { ...ADJUST_DEFAULTS, vignette: 50, vig: { shape: 'hbars', mid: 60, feather: 10 } }, 'none');
  assert.ok(out.data[(1 * W + 5) * 4] < 110 && out.data[(40 * W + 5) * 4] === 160);
});
await test('correções: pele lisa só na pele, pontos compactos somem, borda comprida fica', () => {
  const W = 160, H = 160;
  const skin = [214, 168, 140];
  const im = mkImg(W, H, (x, y) => {
    if (Math.hypot(x - 50, y - 60) < 3) return [150, 90, 80];       // espinha
    if (x >= 100 && x <= 102 && y > 20 && y < 140) return [120, 80, 70]; // risco comprido (contorno)
    return skin;
  });
  const mask = beauty.skinMask(im);
  assert.ok(mask[(80 * W + 20)] > 150, 'tom de pele reconhecido');
  const spots = beauty.findBlemishes(im, mask, 1);
  assert.ok(spots[60 * W + 50] > 0, 'espinha encontrada');
  assert.equal(spots[80 * W + 101], 0, 'risco comprido não é espinha');
  const healed = beauty.healSpots(im, spots, 1);
  const p = (60 * W + 50) * 4;
  assert.ok(Math.abs(healed.data[p] - skin[0]) < 25, `espinha some (${healed.data[p]})`);
  const g = beauty.guessFace(mkImg(200, 240, (x, y) => (((x - 100) / 70) ** 2 + ((y - 120) / 95) ** 2 < 1 ? skin : [40, 60, 90])));
  assert.ok(g && g.box.w > 100 && g.box.w < 170, 'rosto estimado pela pele');
  const f = beauty.faceFromBox(g.box);
  assert.ok(f.leftEye.x < f.rightEye.x && f.nose.y > f.leftEye.y && f.mouth.y > f.nose.y, 'pontos do rosto em ordem');
});
await test('camadas e correções pelo assistente sem IA', () => {
  const k = (q) => localIntent(q)?.[0];
  assert.deepEqual(k('diminuir o nariz'), { name: 'portrait_retouch', args: { kind: 'nose_small' } });
  assert.deepEqual(k('deixar os olhos azuis'), { name: 'portrait_retouch', args: { kind: 'eye_color', color: 'azul' } });
  assert.equal(k('tirar as espinhas').args.kind, 'pimples');
  assert.equal(k('emagrecer').args.kind, 'slim');
  assert.equal(k('colocar vinheta cinema').args.preset, 'cinema');
  assert.equal(k('tirar a vinheta').args.amount, 0);
  assert.equal(k('quitar manchas de la piel').args.kind, 'spots');
  assert.equal(k('olhos vermelhos').name, 'fix_red_eye');
});

await test('rostos da IA: escala 0..1000, frações, pixels e ordem trocada ficam dentro da foto', () => {
  // Foto 628 x 837 (retrato): no quadrado de 1000 px ela ocupa x 125..875.
  const W = 628, H = 837, k = 1000 / H, ox = (1000 - W * k) / 2;
  const sx = (px) => Math.round(px * k + ox), sy = (py) => Math.round(py * k);
  const face = { x: 250, y: 200, w: 120, h: 150 };
  const eyeL = [face.x + 35, face.y + 60], eyeR = [face.x + 85, face.y + 60], nose = [face.x + 60, face.y + 95], chin = [face.x + 60, face.y + 145];
  const near = (f) => Math.abs(f.box.x - face.x) < 3 && Math.abs(f.box.y - face.y) < 3 && Math.abs(f.box.w - face.w) < 3 && Math.abs(f.box.h - face.h) < 3;
  // Formato pedido: [ymin, xmin, ymax, xmax] e pontos [y, x] em 0..1000.
  const asked = { faces: [{ box_2d: [sy(face.y), sx(face.x), sy(face.y + face.h), sx(face.x + face.w)], left_eye: [sy(eyeL[1]), sx(eyeL[0])], right_eye: [sy(eyeR[1]), sx(eyeR[0])], nose_tip: [sy(nose[1]), sx(nose[0])], chin: [sy(chin[1]), sx(chin[0])], eye_radius: 8 }], people: [[0, 125, 1000, 875]] };
  let r = beauty.facesFromAI(JSON.stringify(asked), W, H);
  assert.equal(r.faces.length, 1);
  assert.ok(near(r.faces[0]), `caixa ${JSON.stringify(r.faces[0].box)}`);
  assert.ok(Math.abs(r.faces[0].leftEye.x - eyeL[0]) < 3 && Math.abs(r.faces[0].nose.y - nose[1]) < 3, 'olhos e nariz no lugar');
  assert.ok(Math.abs(r.people[0].w - W) < 3 && Math.abs(r.people[0].h - H) < 3, 'pessoa ocupa a foto toda');
  // Frações (0..1) e [x, y, w, h] com pontos [x, y]: o mesmo rosto.
  const fr = (v) => v / 1000;
  const xywh = { faces: [{ box: [fr(sx(face.x)), fr(sy(face.y)), fr(sx(face.x + face.w) - sx(face.x)), fr(sy(face.y + face.h) - sy(face.y))], left_eye: [fr(sx(eyeL[0])), fr(sy(eyeL[1]))], right_eye: [fr(sx(eyeR[0])), fr(sy(eyeR[1]))], nose_tip: [fr(sx(nose[0])), fr(sy(nose[1]))], chin: [fr(sx(chin[0])), fr(sy(chin[1]))] }] };
  r = beauty.facesFromAI(JSON.stringify(xywh), W, H);
  assert.ok(near(r.faces[0]), `frações ${JSON.stringify(r.faces[0].box)}`);
  // Caixa saindo da foto e lixo: fica dentro, sem NaN; rosto fora some.
  r = beauty.facesFromAI(JSON.stringify({ faces: [{ box_2d: [900, 800, 1400, 1300] }, { box_2d: ['a', 1, 2] }, { box_2d: [10, 10, 10, 10] }, { box_2d: [100, 950, 300, 1000] }] }), W, H);
  for (const f of r.faces) {
    for (const v of [f.box.x, f.box.y, f.box.w, f.box.h]) assert.ok(Number.isFinite(v));
    assert.ok(f.box.x >= 0 && f.box.y >= 0 && f.box.x + f.box.w <= W + 0.01 && f.box.y + f.box.h <= H + 0.01, 'dentro da foto');
  }
  assert.equal(r.faces.length, 1, 'só o rosto que cabe na foto');
  assert.equal(beauty.facesFromAI('sem json', W, H), null);
});

await test('atalhos: combinação gravada do teclado, conflitos, padrão e restauração', async () => {
  globalThis.window ||= {};
  window.prisma ||= { settings: { set() {} } };
  const KM = await import(path.join(JS, 'keymap.js'));
  const { app } = await import(path.join(JS, 'state.js'));
  app.settings ||= {};
  app.settings.keymap = {};
  const ev = (o) => ({ key: '', code: '', ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...o });
  const mod = KM.IS_MAC ? { metaKey: true } : { ctrlKey: true };
  assert.equal(KM.comboFromEvent(ev({ key: 'o', code: 'KeyO', ...mod })), 'Mod+O');
  assert.equal(KM.comboFromEvent(ev({ key: 'S', code: 'KeyS', shiftKey: true, ...mod })), 'Mod+Shift+S');
  assert.equal(KM.comboFromEvent(ev({ key: '?', code: 'Slash', shiftKey: true })), '?', 'símbolo já inclui o Shift');
  assert.equal(KM.comboFromEvent(ev({ key: '!', code: 'Digit1', shiftKey: true })), 'Shift+1', 'número pela tecla física');
  assert.equal(KM.comboFromEvent(ev({ key: 'п', code: 'KeyG' })), 'G', 'outro alfabeto usa a tecla física');
  assert.equal(KM.comboFromEvent(ev({ key: 'Dead', code: 'KeyE', altKey: true })), 'Alt+E', 'Option+letra no Mac');
  assert.equal(KM.comboFromEvent(ev({ key: ' ', code: 'Space' })), 'Space');
  assert.equal(KM.comboFromEvent(ev({ key: '+', code: 'Equal', shiftKey: true, ...mod })), 'Mod++');
  assert.equal(KM.comboFromEvent(ev({ key: 'Shift', code: 'ShiftLeft', shiftKey: true })), null, 'só modificador espera');
  assert.equal(KM.comboLabel('Mod++'), KM.IS_MAC ? '⌘+' : 'Ctrl++');
  // Padrões sem duplicatas no mesmo modo.
  for (const a of KM.ACTIONS) for (const c of a.keys) assert.deepEqual(KM.conflicts(a.id, c).map((x) => x.id), [], `${a.id} ${c}`);
  for (const a of KM.ACTIONS) assert.ok(DICT.pt[a.label] && DICT.en[a.label] && DICT.es[a.label], `rótulo ${a.label}`);
  // Gravar, achar conflito, mover, voltar ao padrão.
  assert.deepEqual(KM.matches('Mod+O', 'viewer', false).map((a) => a.id), ['open']);
  KM.setBindings('open', ['Alt+O']);
  assert.ok(KM.isCustom('open') && KM.matches('Mod+O', 'viewer', false).length === 0 && KM.matches('Alt+O', 'edit', false)[0].id === 'open');
  assert.deepEqual(KM.conflicts('assistant', 'Alt+O').map((a) => a.id), ['open']);
  assert.deepEqual(KM.conflicts('tool_pen', 'E').map((a) => a.id), ['tool_ellipse'], 'mesmo modo conflita');
  assert.deepEqual(KM.conflicts('edit', 'P').map((a) => a.id), [], 'modos diferentes não conflitam');
  assert.equal(KM.matches('G', 'edit', true).length, 0, 'letra solta não vale digitando');
  assert.equal(KM.matches('Mod+J', 'edit', true)[0].id, 'assistant');
  KM.setBindings('undo', ['Mod+Z']);
  assert.ok(!KM.isCustom('undo'), 'igual ao padrão não fica salvo');
  KM.setBindings('redo', []);
  assert.deepEqual(KM.bindings('redo'), [], 'pode ficar sem atalho');
  assert.equal(KM.customCount(), 2);
  KM.resetBinding('open');
  assert.deepEqual(KM.bindings('open'), ['Mod+O']);
  KM.resetAll();
  assert.equal(KM.customCount(), 0);
  assert.deepEqual(KM.bindings('redo'), ['Mod+Shift+Z', 'Mod+Y']);
  assert.equal(KM.reserved('Escape'), 'key_reserved_esc');
});

console.log('Animação, formas, toque e recorte (1.4)');
const gif = await import(path.join(JS, 'gif.js'));
const anim = await import(path.join(JS, 'anim.js'));
const objs = await import(path.join(JS, 'objects.js'));
const touch = await import(path.join(JS, 'touch.js'));

await test('animações e estilos rápidos estão traduzidos', () => {
  const need = [...anim.OBJ_ANIM_IDS.map((id) => `anim_${id}`), ...objs.QUICK_STYLES.map((q) => `qs_${q.id}`), 'wa_anim_layers'];
  const miss = [];
  for (const l of LANGS) for (const k of need) if (!(k in DICT[l])) miss.push(`${l}:${k}`);
  assert.deepEqual(miss, []);
});

await test('GIF: cabeçalho, quadros, atrasos, loop e pixels de ida e volta', () => {
  const W = 16, H = 12;
  const mk = (shift) => {
    const data = new Uint8ClampedArray(W * H * 4);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const p = (y * W + x) * 4, red = (x + shift) % 16 < 8;
      data.set(red ? [230, 20, 20, 255] : [20, 40, 220, 255], p);
    }
    return { data };
  };
  const frames = [mk(0), mk(4), mk(8)];
  const u8 = gif.encodeGIF(frames, { width: W, height: H, delays: [100, 200, 300], dither: false });
  const info = gif.gifInfo(u8);
  assert.equal(info.width, W); assert.equal(info.height, H);
  assert.equal(info.frames, 3);
  assert.deepEqual(info.delays, [100, 200, 300]);
  assert.equal(info.loop, 0);
  // Primeiro quadro: decodifica e confere as cores pela paleta.
  const pal = u8.subarray(13, 13 + 768);
  let o = 13 + 768 + 19 + 8;
  assert.equal(u8[o], 0x2c);
  o += 10;
  const minCode = u8[o++];
  const data = [];
  while (u8[o]) { data.push(...u8.subarray(o + 1, o + 1 + u8[o])); o += u8[o] + 1; }
  const idx = gif.lzwDecode(data, minCode, W * H);
  assert.equal(idx.length, W * H);
  for (let p = 0; p < W * H; p++) {
    const c = [pal[idx[p] * 3], pal[idx[p] * 3 + 1], pal[idx[p] * 3 + 2]];
    const want = frames[0].data.subarray(p * 4, p * 4 + 3);
    assert.ok(Math.abs(c[0] - want[0]) + Math.abs(c[1] - want[1]) + Math.abs(c[2] - want[2]) < 24, `pixel ${p}`);
  }
});

await test('animação: loop fecha (períodos inteiros), limite de 10 s e estado neutro sem animação', () => {
  const a = { type: 'text', anim: { type: 'pulse', speed: 1 } };
  const b = { type: 'arrow', anim: { type: 'swing', speed: 1 } };
  const D = anim.loopSeconds([a, b]);
  assert.ok(D > 0 && D <= anim.MAX_SECONDS);
  for (const o of [a, b]) { const per = anim.periodIn(o, D); assert.ok(Math.abs(D / per - Math.round(D / per)) < 1e-9); }
  // Começo e fim do loop dão o mesmo estado.
  const s0 = anim.animState(a, 0, D), s1 = anim.animState(a, D, D);
  assert.ok(Math.abs((s0.s ?? 1) - (s1.s ?? 1)) < 1e-6);
  assert.equal(anim.animState({ type: 'text' }, 1, D), null);
  assert.ok(anim.loopSeconds([{ anim: { type: 'spin', speed: 0.01 } }, { anim: { type: 'typewriter', speed: 0.01 } }]) <= anim.MAX_SECONDS);
  const plan = anim.framePlan(2, 15);
  assert.equal(plan.n, 30); assert.ok(Math.abs(plan.ms - 1000 / 15) < 1e-9);
  for (const id of anim.OBJ_ANIM_IDS) for (const p of [0, 0.25, 0.5, 0.99]) {
    const st = anim.OBJ_ANIMS[id].f(p, {});
    for (const v of Object.values(st)) assert.ok(Number.isFinite(v), `${id} @ ${p}`);
  }
});

await test('seta afilada: polígono fechado com ponta no destino', () => {
  const o = { type: 'arrow', style: 'tapered', x1: 0, y1: 0, x2: 200, y2: 0, size: 8 };
  const pts = objs.fatArrowPolygon(o);
  assert.ok(pts.length >= 7);
  const tip = pts.reduce((m, p) => (p[0] > m[0] ? p : m), pts[0]);
  assert.ok(Math.abs(tip[0] - 200) < 1 && Math.abs(tip[1]) < 1);
  for (const [x, y] of pts) assert.ok(Number.isFinite(x) && Number.isFinite(y));
});

await test('estilos rápidos aplicam cor e mantêm a forma', () => {
  for (const q of objs.QUICK_STYLES) {
    const o = { type: 'rect', x: 0, y: 0, w: 10, h: 10, color: '#000' };
    objs.applyQuickStyle(o, q);
    assert.equal(o.type, 'rect'); assert.equal(o.w, 10);
    assert.ok(typeof o.color === 'string' && o.color.length);
  }
});

await test('recorte: protege o miolo do assunto, fecha furos e tira ilhas soltas', () => {
  const w = 40, h = 40, N = w * h;
  const coarse = new Uint8Array(N), refined = new Uint8Array(N);
  for (let y = 8; y < 32; y++) for (let x = 8; x < 32; x++) coarse[y * w + x] = refined[y * w + x] = 255;
  // O refinamento "comeu" parte do miolo, abriu um furo e criou uma ilha longe.
  for (let y = 14; y < 26; y++) for (let x = 14; x < 20; x++) refined[y * w + x] = 0;
  refined[20 * w + 26] = 0;
  refined[2 * w + 2] = 255;
  const out = removal.protectSubject(refined, coarse, w, h, 2);
  assert.equal(out[18 * w + 16], 255, 'miolo voltou');
  assert.equal(out[20 * w + 26], 255, 'furo fechado');
  assert.equal(out[2 * w + 2], 0, 'ilha removida');
  assert.equal(out[0], 0);
});

await test('gestos: deslize horizontal navega, vertical e lento não', () => {
  assert.equal(touch.pure.swipeDir(150, 10, 300, 400), -1);
  assert.equal(touch.pure.swipeDir(-150, 10, 300, 400), 1);
  assert.equal(touch.pure.swipeDir(150, 120, 300, 400), 0);
  assert.equal(touch.pure.swipeDir(150, 0, 2000, 400), 0);
  assert.equal(touch.pure.swipeDir(30, 0, 100, 400), 0);
  assert.ok(touch.pure.still(0, 0, 3, 3));
  assert.ok(!touch.pure.still(0, 0, 30, 0));
  assert.ok(touch.LONG_MS >= 600);
});

await test('lentes: busca por palavras e números inteiros', async () => {
  const lens = await import(path.join(JS, 'lens.js'));
  const list = [{ maker: 'Sony', model: 'FE 24-70mm f/2.8 GM' }, { maker: 'Canon', model: 'EF 50mm f/1.8 STM' }, { maker: 'Canon', model: 'EF 500mm f/4L IS' }];
  assert.deepEqual(lens.searchProfiles(list, 'canon 50').map((x) => x.model), ['EF 50mm f/1.8 STM']);
  assert.deepEqual(lens.searchProfiles(list, 'sony 24-70').map((x) => x.model), ['FE 24-70mm f/2.8 GM']);
  assert.equal(lens.searchProfiles(list, 'nikon').length, 0);
  const db = { cams: [{ maker: 'A', model: 'x', crop: 1 }], lenses: [] };
  lens.mergeOnline(db, { date: 1, cams: [{ maker: 'A', model: 'x', crop: 1 }, { maker: 'B', model: 'y', crop: 1.5 }], lenses: [{ maker: 'L', model: 'z', crop: 1 }] });
  assert.equal(db.cams.length, 2); assert.equal(db.lenses.length, 1);
});

console.log('GIF animado e vídeo');
const animated = await import(path.join(JS, 'animated.js'));
const video = await import(path.join(JS, 'video.js'));

await test('GIF: leitura completa bate com o gravado (quadros, tempos e pixels)', () => {
  const W = 10, H = 8;
  const mk = (k) => { const data = new Uint8ClampedArray(W * H * 4); for (let p = 0; p < W * H; p++) data.set((p + k) % 5 < 2 ? [250, 200, 0, 255] : [10, 20, 30, 255], p * 4); return { data }; };
  const fr = [mk(0), mk(1), mk(2), mk(3)];
  const u8 = gif.encodeGIF(fr, { width: W, height: H, delays: [50, 60, 70, 80], dither: false });
  const r = gif.decodeGIF(u8);
  assert.equal(r.frames.length, 4);
  assert.deepEqual(r.frames.map((f) => f.delay), [50, 60, 70, 80]);
  r.frames.forEach((f, i) => assert.deepEqual([...f.data], [...fr[i].data]));
});

await test('GIF de outro programa: entrelaçado, transparente e com descarte', () => {
  const u8 = new Uint8Array(fs.readFileSync(path.join(ROOT, 'tests', 'fixtures', 'anim-interlaced.gif')));
  const r = gif.decodeGIF(u8);
  assert.equal(r.width, 60); assert.equal(r.height, 40);
  assert.equal(r.frames.length, 6);
  assert.deepEqual(r.frames.map((f) => f.delay), [50, 60, 70, 80, 90, 100]);
  // A bola anda: no último quadro o canto esquerdo já está transparente.
  const at = (f, x, y) => f.data[(y * 60 + x) * 4 + 3];
  assert.equal(at(r.frames[0], 10, 20), 255);
  assert.equal(at(r.frames[5], 10, 20), 0);
  assert.equal(at(r.frames[5], 50, 20), 255);
  assert.equal(animated.animatedKind(u8), 'gif');
});

await test('detecção de imagem animada e tempo de cada quadro', () => {
  const one = gif.encodeGIF([{ data: new Uint8ClampedArray(4 * 4 * 4).fill(255) }], { width: 4, height: 4, delays: [100] });
  assert.equal(animated.animatedKind(one), null);
  const webpAnim = new Uint8Array(32); webpAnim.set([82, 73, 70, 70], 0); webpAnim.set([87, 69, 66, 80, 86, 80, 56, 88], 8); webpAnim[20] = 0x12;
  assert.equal(animated.animatedKind(webpAnim), 'webp');
  webpAnim[20] = 0x10;
  assert.equal(animated.animatedKind(webpAnim), null);
  assert.equal(animated.frameAt([100, 200, 300], 0.05), 0);
  assert.equal(animated.frameAt([100, 200, 300], 0.25), 1);
  assert.equal(animated.frameAt([100, 200, 300], 0.65), 0); // volta ao começo
  assert.equal(animated.totalSeconds([100, 200, 300]), 0.6);
  const many = Array.from({ length: 10 }, (_, i) => ({ i, delay: 50 }));
  const thin = animated.thinFrames(many, 100, 100, 100 * 100 * 4 * 4);
  assert.ok(thin.length <= 4);
  assert.equal(thin.reduce((a, f) => a + f.delay, 0), 500);
});

await test('MP4: caixas na ordem certa, índice e duração', () => {
  const samples = Array.from({ length: 30 }, (_, i) => ({ data: new Uint8Array([0, 0, 0, 2, 0x65, i]), duration: 40000, key: i % 10 === 0 }));
  const avcC = new Uint8Array([1, 0x64, 0, 0x28, 0xff, 0xe0, 0x01, 0x00]);
  const u = video.muxMP4({ width: 640, height: 360, avcC, samples });
  const info = video.mp4Info(u);
  assert.deepEqual(info.top, ['ftyp', 'moov', 'mdat']);
  assert.equal(info.samples, 30);
  assert.equal(info.width, 640); assert.equal(info.height, 360);
  assert.equal(info.duration / info.timescale, 1.2);
  // O deslocamento aponta para o primeiro dado do mdat.
  assert.deepEqual([...u.subarray(info.chunkOffset, info.chunkOffset + 6)], [0, 0, 0, 2, 0x65, 0]);
  assert.equal(u.length, info.chunkOffset + 30 * 6);
});

await test('Apresentação: ordem, repetição e transições', async () => {
  const sp = await import(path.join(JS, 'slideplan.js'));
  assert.equal(sp.stepIndex(2, 1, 5, false), 3);
  assert.equal(sp.stepIndex(4, 1, 5, false), -1);
  assert.equal(sp.stepIndex(4, 1, 5, true), 0);
  assert.equal(sp.stepIndex(0, -1, 5, true), 4);
  const o = sp.shuffled(8, 3, () => 0.42);
  assert.equal(o[0], 3);
  assert.deepEqual([...o].sort((a, b) => a - b), [0, 1, 2, 3, 4, 5, 6, 7]);
  assert.equal(sp.pickTransition('zoom'), 'zoom');
  assert.equal(sp.pickTransition('nada'), 'fade');
  for (let i = 0; i < 40; i++) {
    const r = sp.pickTransition('random', 'fade');
    assert.ok(sp.TRANSITIONS.includes(r) && !['random', 'none', 'fade'].includes(r));
  }
  // Cada transição tem nome nos três idiomas.
  const i18n = fs.readFileSync(path.join(JS, 'i18n-14.js'), 'utf8');
  for (const tr of sp.TRANSITIONS) assert.ok(i18n.includes(`ss_tr_${tr}:`), tr);
});

await test('Catálogos: ícone, cor, mover entre catálogos e aplicar em vários', async () => {
  globalThis.window ||= {};
  window.prisma ||= { settings: { set() {} } };
  const { app } = await import(path.join(JS, 'state.js'));
  app.settings ||= {};
  app.settings.library = { catalogs: [], meta: {} };
  const L = await import(path.join(JS, 'library.js'));
  const a = L.newCatalog('Viagem', ['/a', '/b'], { icon: 'plane', color: '#123456' });
  const b = L.newCatalog('Família', ['/c'], { icon: 'nao-existe' });
  assert.equal(L.catalogIcon(a), 'plane');
  assert.equal(L.catalogIcon(b), 'bookmark');
  assert.equal(a.color, '#123456');
  assert.notEqual(b.color, a.color);
  assert.equal(L.moveToCatalog(a.id, b.id, ['/a']), 1);
  assert.deepEqual(a.paths, ['/b']);
  assert.deepEqual(b.paths, ['/c', '/a']);
  const m = L.membership(['/a', '/b']);
  assert.equal(m[a.id], 'some'); assert.equal(m[b.id], 'some');
  const r = L.applyMembership(['/a', '/b'], { [a.id]: 'all', [b.id]: 'none' });
  assert.deepEqual(r, { added: 1, removed: 1 });
  assert.deepEqual(L.membership(['/a', '/b']), { [a.id]: 'all', [b.id]: 'none' });
  assert.ok(L.moveCatalog(b.id, -1));
  assert.equal(L.catalogs()[0].id, b.id);
  assert.equal(L.moveCatalog(b.id, -1), false);
  const d = L.duplicateCatalog(a.id, 'Viagem (2)');
  assert.deepEqual(d.paths, a.paths); assert.equal(d.icon, 'plane');
});

await test('Detecção local: varinha precisa, caixa até o contorno e mapa de elementos', async () => {
  const D = await import(path.join(JS, 'detect-local.js'));
  const w = 120, h = 80, data = new Uint8ClampedArray(w * h * 4);
  let sd = 3; const rnd = () => { sd = (sd * 1103515245 + 12345) & 0x7fffffff; return sd / 0x7fffffff; };
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y * w + x) * 4; let r = 60 + y * 0.4, g = 110 + y * 0.3, b = 200;
    if ((x - 60) ** 2 + (y - 40) ** 2 < 15 ** 2) { r = 210; g = 40; b = 40; }
    if (x > 90 && x < 110 && y > 10 && y < 30) { r = 40; g = 180; b = 60; }
    const n = (rnd() - 0.5) * 16;
    data[i] = r + n; data[i + 1] = g + n; data[i + 2] = b + n; data[i + 3] = 255;
  }
  const img = { width: w, height: h, data };
  const area = (m) => m.reduce((a, v) => a + (v > 127), 0);
  const circle = Math.PI * 15 * 15;
  // Varinha no círculo (com ruído): pega o círculo e não vaza para o fundo.
  const wand = D.magicWandPro(img, 60, 40, { tolerance: 20 });
  assert.ok(Math.abs(area(wand) - circle) < circle * 0.06, `varinha ${area(wand)}`);
  // Tolerância maior não atravessa o contorno forte.
  assert.ok(area(D.magicWandPro(img, 60, 40, { tolerance: 45 })) < circle * 1.1);
  // Fundo com degradê e ruído: uma área só, sem o círculo e o quadrado.
  const bg = D.magicWandPro(img, 5, 5, { tolerance: 25 });
  assert.ok(area(bg) > (w * h - circle - 19 * 19) * 0.97 && bg[40 * w + 60] < 128);
  // Caixa folgada em volta do círculo vira o contorno do círculo.
  const box = D.refineBoxMask(img, { x: 40, y: 20, w: 40, h: 40 });
  assert.ok(Math.abs(area(box) - circle) < circle * 0.1, `caixa ${area(box)}`);
  assert.equal(box[22 * w + 42] > 127, false); // canto da caixa é fundo
  // Mapa: círculo vermelho, quadrado verde e o fundo azul.
  const segs = D.localSegments(img);
  assert.equal(D.segmentAt(segs, 0.5, 0.5).color, 'red');
  assert.equal(D.segmentAt(segs, 100 / 120, 20 / 80).color, 'green');
  const bgSeg = D.segmentAt(segs, 0.05, 0.05);
  assert.equal(bgSeg.color, 'blue'); assert.ok(bgSeg.bg);
  assert.equal(D.colorName(D.rgbToLab(240, 220, 40)), 'yellow');
});

console.log('Versão 1.7: Vídeos, Coleções, Armazenamento, Duplicadas e Pessoas');

await test('Mídia: classificação de vídeo, RAW, GIF, captura de tela e duração', async () => {
  const M = await import(path.join(JS, 'media.js'));
  assert.equal(M.isVideo('viagem.mp4'), true);
  assert.equal(M.isVideo('clipe.MOV'), true);
  assert.equal(M.isVideo('filme.mkv'), true);
  assert.equal(M.isVideo('foto.jpg'), false);
  assert.equal(M.mediaKind({ name: 'a.mp4' }), 'video');
  assert.equal(M.mediaKind({ name: 'b.dng' }), 'raw');
  assert.equal(M.mediaKind({ name: 'c.gif' }), 'gif');
  assert.equal(M.mediaKind({ name: 'Screenshot_2026.png' }), 'screenshot');
  assert.equal(M.mediaKind({ name: 'retrato.jpg' }), 'photo');
  assert.equal(M.fmtDuration(65), '1:05');
  assert.equal(M.fmtDuration(3661), '1:01:01');
  assert.equal(M.fmtTimecode(12.4), '00:12.4');
  assert.ok(M.VIDEO_PRESETS.length >= 6);
});

await test('Coleções temporais (Anos/Meses/Dias) e agrupamento GPS do Mapa', async () => {
  const C = await import(path.join(JS, 'collections.js'));
  const items = [
    { path: '/1.jpg', name: '1.jpg', size: 1000, mtime: new Date('2026-12-10T10:00:00Z').getTime() },
    { path: '/2.jpg', name: '2.jpg', size: 2000, mtime: new Date('2026-12-10T15:00:00Z').getTime() },
    { path: '/3.jpg', name: '3.jpg', size: 3000, mtime: new Date('2025-06-05T12:00:00Z').getTime() },
  ];
  const years = C.groupByTime(items, 'years', 'pt-BR');
  assert.equal(years.length, 2);
  assert.equal(years[0].key, '2026');
  assert.equal(years[0].bytes, 3000);
  const days = C.groupByTime(items, 'days', 'pt-BR');
  assert.equal(days.length, 2);
  assert.equal(C.filterByTimeKey(items, '2026').length, 2);
  assert.equal(C.filterByTimeKey(items, '2025').length, 1);
  const clusters = C.clusterGps([
    { lat: -23.55, lng: -46.63, item: items[0] },
    { lat: -23.56, lng: -46.64, item: items[1] },
    { lat: 48.85, lng: 2.35, item: items[2] },
  ], 2.0);
  assert.equal(clusters.length, 2);
  assert.equal(clusters[0].items.length, 2);
});

await test('Armazenamento e detector perceptual de duplicadas (dHash)', async () => {
  const S = await import(path.join(JS, 'storage.js'));
  const items = [
    { path: '/fotos/a.jpg', name: 'a.jpg', dir: '/fotos', size: 5_000_000, mtime: new Date('2026-01-10').getTime() },
    { path: '/videos/b.mp4', name: 'b.mp4', dir: '/videos', size: 25_000_000, mtime: new Date('2026-02-10').getTime() },
    { path: '/raw/c.dng', name: 'c.dng', dir: '/raw', size: 15_000_000, mtime: new Date('2025-03-10').getTime() },
  ];
  const st = S.computeStorageStats(items, [{ id: 'c1', name: 'Fav', color: '#fff', paths: ['/fotos/a.jpg', '/videos/b.mp4'] }]);
  assert.equal(st.totalBytes, 45_000_000);
  assert.equal(st.byType[0].id, 'video');
  assert.equal(st.largest[0].path, '/videos/b.mp4');
  assert.equal(st.byCatalog[0].bytes, 30_000_000);

  // dHash: duas imagens com o mesmo gradiente têm distância 0; invertida tem distância máxima.
  const g1 = new Uint8Array(72);
  const g2 = new Uint8Array(72);
  const g3 = new Uint8Array(72);
  for (let y = 0; y < 8; y++) for (let x = 0; x < 9; x++) {
    g1[y * 9 + x] = x * 25;
    g2[y * 9 + x] = x * 25 + 1;
    g3[y * 9 + x] = (8 - x) * 25;
  }
  const h1 = S.computeDHashFromGray(g1);
  const h2 = S.computeDHashFromGray(g2);
  const h3 = S.computeDHashFromGray(g3);
  assert.equal(S.dHashDistance(h1, h2), 0);
  assert.equal(S.dHashDistance(h1, h3), 64);
  const grps = S.groupByDHash([
    { item: { path: '/1.jpg', size: 1000, w: 100, h: 100 }, hash: h1 },
    { item: { path: '/2.jpg', size: 800, w: 100, h: 100 }, hash: h2 },
    { item: { path: '/3.jpg', size: 900, w: 100, h: 100 }, hash: h3 },
  ], 5);
  assert.equal(grps.length, 1);
  assert.equal(grps[0].items.length, 2);
  assert.equal(grps[0].items[0].path, '/1.jpg');
});

await test('Pessoas, marcação de rostos, tags, mesclagem e busca na biblioteca', async () => {
  globalThis.window ||= {};
  window.prisma ||= { settings: { set() {} } };
  const { app } = await import(path.join(JS, 'state.js'));
  app.settings.library = { catalogs: [], meta: {}, people: [], faces: {}, gps: {} };
  const L = await import(path.join(JS, 'library.js'));
  const P = await import(path.join(JS, 'people.js'));
  const maria = P.findOrCreatePerson('Maria Silva', ['Família', 'Viagem']);
  const joao = P.findOrCreatePerson('João', 'Amigos, Evento');
  P.addFace('/foto1.jpg', { personId: maria.id, x: 0.2, y: 0.2, w: 0.2, h: 0.2 });
  P.addFace('/foto2.jpg', { personId: joao.id, x: 0.5, y: 0.3, w: 0.15, h: 0.15 });
  assert.deepEqual(P.pathsOfPerson(maria.id), ['/foto1.jpg']);
  assert.equal(L.passes({ path: '/foto1.jpg', name: 'IMG_0001.jpg' }, { ...L.EMPTY_FILTER, text: 'maria' }), true);
  assert.equal(L.passes({ path: '/foto1.jpg', name: 'IMG_0001.jpg' }, { ...L.EMPTY_FILTER, text: 'família' }), true);
  assert.equal(L.passes({ path: '/foto2.jpg', name: 'IMG_0002.jpg' }, { ...L.EMPTY_FILTER, text: 'maria' }), false);
  assert.equal(P.mergePeople(joao.id, maria.id), true);
  assert.equal(P.pathsOfPerson(maria.id).length, 2);
  assert.equal(P.listPeople().length, 1);
  P.deletePerson(maria.id);
  assert.equal(P.listPeople().length, 0);
  assert.equal(P.facesOf('/foto1.jpg').length, 0);
});

console.log('Versão 2.0: GCP-Fluid Mídia (Timeline de vídeo, Músicas, Cifras, Acordes e Conversor)');

await test('Timeline de vídeo: cortar na agulha (S), excluir trecho e duplicar clipe', async () => {
  const M = await import(path.join(JS, 'media.js'));
  assert.equal(M.isAudio('musica.mp3'), true);
  assert.equal(M.isAudio('faixa.flac'), true);
  assert.equal(M.mediaKind({ name: 'faixa.mp3' }), 'audio');
  let clips = M.makeInitialClips(20);
  assert.equal(clips.length, 1);
  assert.equal(M.timelineDuration(clips), 20);
  clips = M.splitClipsAt(clips, 8);
  assert.equal(clips.length, 2);
  assert.equal(clips[0].end, 8);
  assert.equal(clips[1].start, 8);
  clips = M.duplicateClipById(clips, clips[0].id);
  assert.equal(clips.length, 3);
  clips = M.deleteClipById(clips, clips[1].id);
  assert.equal(clips.length, 2);
});

await test('Áudio: metadados, parser LRC, transposição de cifras e dicionário de acordes SVG', async () => {
  const A = await import(path.join(JS, 'audio-meta.js'));
  const m = A.readAudioMeta(null, '01 - Legião Urbana - Tempo Perdido.mp3');
  assert.equal(m.artist, 'Legião Urbana');
  assert.equal(m.title, 'Tempo Perdido');
  const lrc = A.parseLRC('[00:12.50]Todos os dias quando acordo\n[00:16.00]Não tenho mais o tempo que passou');
  assert.equal(lrc.length, 2);
  assert.equal(lrc[0].time, 12.5);
  assert.equal(A.transposeChord('C', 2), 'D');
  assert.equal(A.transposeChord('Am7', 2), 'Bm7');
  const tr = A.transposeChordSheet('C   G   Am   F\nLetra da música', 2);
  assert.ok(tr.startsWith('D   A   Bm   G'));
  const svg = A.chordSVG('Am');
  assert.ok(svg.includes('<svg') && svg.includes('Am'));
});

await test('Conversor WAV PCM 16-bit, Organizador de Pastas e Retirar sem apagar', async () => {
  const C = await import(path.join(JS, 'converter.js'));
  const fakeBuf = { numberOfChannels: 1, sampleRate: 44100, length: 100, getChannelData: () => new Float32Array(100) };
  const wav = C.encodeWavPCM16(fakeBuf);
  assert.equal(String.fromCharCode(...wav.subarray(0, 4)), 'RIFF');
  assert.equal(String.fromCharCode(...wav.subarray(8, 12)), 'WAVE');
  assert.equal(wav.length, 44 + 200);
  const plan = C.buildOrganizePlan([{ path: '/a/x.mp3', name: 'x.mp3', mtime: Date.now() }], '/dest', 'artist_album', { '/a/x.mp3': { artist: 'Queen', album: 'Greatest Hits' } });
  assert.equal(plan[0].to, '/dest/Queen/Greatest Hits/x.mp3');
  const L = await import(path.join(JS, 'library.js'));
  assert.equal(L.hideFromLibrary(['/a/x.mp3']), 1);
  assert.equal(L.isHidden('/a/x.mp3'), true);
  L.unhideFromLibrary(['/a/x.mp3']);
  assert.equal(L.isHidden('/a/x.mp3'), false);
});

console.log('Versão 2.1: Editor de Vídeo Premium, Karaokê HD STFT e Busca Inteligente');

await test('Vídeo 2.1: trim nas bordas, fade-in/out, transições e animação de texto', async () => {
  const M = await import(path.join(JS, 'media.js'));
  const clips = M.makeInitialClips(20);
  M.trimClipEdge(clips[0], 'left', 2, 20);
  assert.equal(clips[0].start, 2);
  M.trimClipEdge(clips[0], 'right', -3, 20);
  assert.equal(clips[0].end, 17);
  M.setClipFade(clips[0], 'out', 1.5);
  assert.equal(clips[0].fadeOut, 1.5);
  const trEnd = M.computeClipTransition(clips[0], 14.25, 15);
  assert.ok(trEnd.alpha < 0.6 && trEnd.alpha > 0.4);
  const ti = M.makeTitleItem('Olá Mundo', 2, 6, { style: 'typewriter', size: 48 });
  const fr = M.computeTitleFrame(ti, 2.8);
  assert.ok(fr && fr.visibleText.length > 0 && fr.visibleText.length < 'Olá Mundo'.length);
  assert.equal(M.computeTitleFrame(ti, 7), null);
});

await test('Música 2.1: correspondência rigorosa, inferência de pasta, extração de cifra e STFT Karaokê', async () => {
  const A = await import(path.join(JS, 'audio-meta.js'));
  const inf = A.inferFromPath('/home/user/Música/Arnaldo Baptista/Lóki/04 - Desculpe.mp3');
  assert.equal(inf.artist, 'Arnaldo Baptista');
  assert.equal(inf.album, 'Lóki');
  const good = A.scoreTrackMatch({ title: 'Desculpe', artist: 'Arnaldo Baptista', duration: 191 }, { title: 'Desculpe', artist: 'Arnaldo Baptista', duration: 192 });
  const wrongArtist = A.scoreTrackMatch({ title: 'Desculpe', artist: 'Arnaldo Baptista', duration: 191 }, { title: 'Desculpe', artist: 'Djavan', duration: 191 });
  assert.ok(good >= 90, `good=${good}`);
  assert.equal(wrongArtist, 0);
  const extracted = A.extractChordsFromHTML('<html><pre>C      G      Am     F\nQuando o sol nascer outra vez\nC      G      C\nTudo vai melhorar</pre></html>');
  assert.ok(extracted.includes('C      G      Am     F'));

  const V = await import(path.join(JS, 'vocal-engine.js'));
  const sr = 44100, N = 4096;
  const L = new Float32Array(N), R = new Float32Array(N);
  // Voz central (1000 Hz igual em L e R) + instrumento lateral (600 Hz só no canal L)
  for (let i = 0; i < N; i++) {
    const voice = 0.5 * Math.sin((2 * Math.PI * 1000 * i) / sr);
    const guitarL = 0.4 * Math.sin((2 * Math.PI * 600 * i) / sr);
    L[i] = voice + guitarL;
    R[i] = voice;
  }
  const out = V.separateInstrumentalPCM(L, R, sr, { strength: 0.95 });
  assert.equal(out.left.length, N);
  // O sinal lateral (L - R) deve ser preservado enquanto a energia central é drasticamente reduzida
  let inE = 0, outE = 0;
  for (let i = 1024; i < 3072; i++) {
    inE += (L[i] + R[i]) ** 2;
    outE += (out.left[i] + out.right[i]) ** 2;
  }
  assert.ok(outE < inE * 0.25, `center energy reduced: ${outE} vs ${inE}`);
  assert.equal(out.vocalsLeft.length, N);
  const mixWav = V.mixRebalanceWAV(out.left, out.right, out.vocalsLeft, out.vocalsRight, sr, 1.0, 0.2);
  assert.equal(String.fromCharCode(...mixWav.subarray(0, 4)), 'RIFF');
  assert.equal(mixWav.length, 44 + N * 4);
});

console.log('Editor de Filmes');
const MV = await import(path.join(JS, 'movie-model.js'));
const mkProj = () => {
  const p = MV.newProject();
  p.clips.push(MV.makeClip({ kind: 'video', path: '/a.mp4', duration: 10 }, { tdur: 1 }));
  p.clips.push(MV.makeClip({ kind: 'photo', path: '/b.jpg' }, { dur: 4, tdur: 1 }));
  p.clips.push(MV.makeClip({ kind: 'title', title: 'Fim' }, { dur: 3, trans: 'none' }));
  return p;
};
await test('linha do tempo: transições sobrepõem clipes vizinhos', () => {
  const p = mkProj();
  const L = MV.layout(p);
  assert.equal(L[0].start, 0);
  assert.equal(L[1].start, 9); // 10 - 1 de transição
  assert.equal(L[2].start, 12); // 9 + 4 - 1
  assert.equal(MV.totalLength(p), 15);
  assert.equal(L[0].vEnd, L[1].vStart); // blocos contíguos na tela
});
await test('quadro no meio da transição tem duas camadas e progresso', () => {
  const p = mkProj();
  const fr = MV.frameAt(p, 9.5);
  assert.equal(fr.layers.length, 2);
  assert.equal(fr.trans.type, 'cross');
  assert.ok(Math.abs(fr.trans.prog - 0.5) < 1e-9);
  assert.equal(MV.frameAt(p, 5).layers.length, 1);
});
await test('dividir clipe de vídeo preserva o total e os pontos de corte', () => {
  const p = mkProj();
  const before = MV.totalLength(p);
  const i = MV.splitAt(p, 4);
  assert.equal(i, 1);
  assert.equal(p.clips[0].out, 4);
  assert.equal(p.clips[1].in, 4);
  assert.equal(p.clips[0].trans.type, 'none');
  assert.ok(Math.abs(MV.totalLength(p) - before) < 1e-9);
  assert.equal(MV.splitAt(p, 0.1), -1); // perto da borda não divide
});
await test('velocidade, aparar e mover clipes', () => {
  const p = mkProj();
  p.clips[0].speed = 2;
  assert.equal(MV.clipLen(p.clips[0]), 5);
  MV.trimClip(p.clips[0], 'start', 1); // 1 s na linha do tempo = 2 s na fonte
  assert.equal(p.clips[0].in, 2);
  MV.trimClip(p.clips[1], 'end', 2);
  assert.equal(p.clips[1].dur, 6);
  const id = p.clips[2].id;
  MV.moveClip(p, 2, 0);
  assert.equal(p.clips[0].id, id);
  assert.equal(MV.sourceTime(p.clips[1], 1), 4);
});
await test('música: fades, abaixamento sob fala e ajuste ao filme', () => {
  const p = mkProj();
  const a = MV.makeAudio({ path: '/m.mp3', duration: 120 }, { kind: 'music' });
  MV.fitAudio(p, a);
  assert.equal(a.len, 15);
  assert.equal(MV.audioGainAt(p, a, 0, {}), 0);
  const full = MV.audioGainAt(p, a, 8, {});
  assert.ok(full > 0.79 && full <= 0.8);
  assert.ok(MV.audioGainAt(p, a, 8, { voice: true }) < full * 0.3);
  assert.equal(MV.audioGainAt(p, a, 20, {}), 0);
});
await test('filme mágico: ordem por data, abertura, encerramento e tema', () => {
  const p = MV.magicMovie([
    { kind: 'photo', path: '/2.jpg', date: 2 },
    { kind: 'video', path: '/1.mp4', date: 1, duration: 30 },
  ], { title: 'Viagem', ending: 'Fim', theme: 'travel', pace: 'fast' });
  assert.deepEqual(p.clips.map((c) => c.kind), ['title', 'video', 'photo', 'title']);
  assert.equal(p.clips[1].out - p.clips[1].in, 4);
  assert.equal(p.look, 'vivid');
  assert.equal(p.clips[3].text.style, 'credits');
  assert.equal(p.clips.at(-1).trans.type, 'none');
  assert.ok(MV.sanitizeProject(JSON.parse(JSON.stringify(p))).clips.length === 4);
});
await test('tamanhos de saída sempre pares e na proporção', () => {
  assert.deepEqual(MV.outputSize('16:9', 1080), { w: 1920, h: 1080 });
  assert.deepEqual(MV.outputSize('9:16', 1080), { w: 1080, h: 1920 });
  assert.deepEqual(MV.outputSize('4:5', 720), { w: 720, h: 900 });
});

console.log('Áudio, tags e pessoas');
const FX = await import(path.join(JS, 'audio-fx.js'));
await test('efeitos de áudio: cortar, inserir, normalizar, WAV', () => {
  const sr = 8000;
  const ch = [new Float32Array(sr).map((_, i) => 0.25 * Math.sin((2 * Math.PI * 440 * i) / sr))];
  const b = { sr, ch };
  assert.equal(FX.length(FX.cut(b, 0, sr / 2)), sr / 2);
  assert.equal(FX.length(FX.insert(b, sr / 2, FX.silenceClip(sr, 0.5))), sr * 1.5);
  const n = FX.normalize(b, -1);
  assert.ok(Math.abs(FX.peak(n) - 10 ** (-1 / 20)) < 0.01);
  const wav = FX.encodeWav(b, 16);
  assert.equal(String.fromCharCode(...wav.subarray(0, 4)), 'RIFF');
  assert.equal(wav.length, 44 + sr * 2);
});
const TE = await import(path.join(JS, 'tag-editor.js'));
await test('editor de tags: nome do arquivo ↔ tags', () => {
  assert.deepEqual(TE.parseFilename('01 - Banda - Música Boa.mp3', '{track} - {artist} - {title}'), { track: '1', artist: 'Banda', title: 'Música Boa' });
  assert.equal(TE.renderName('{track} - {title}', { track: 3, title: 'A:B' }, 'mp3'), '03 - AB.mp3');
  assert.equal(TE.titleCase('o rato roeu a roupa do rei de roma'), 'O Rato Roeu a Roupa do Rei de Roma');
  assert.ok(TE.scanIssues([{ path: 'a', name: 'a.mp3', meta: { title: '', artist: 'X' } }]).some((x) => x.type === 'no_title'));
});
const PE = await import(path.join(JS, 'people.js'));
await test('tags de pessoas sem duplicar por grafia diferente', () => {
  assert.equal(PE.tagKey(' São  Paulo '), PE.tagKey('sao paulo'));
  assert.deepEqual(PE.normalizeTags(['Família', 'familia', ' FAMÍLIA ', 'Praia']), ['Família', 'Praia']);
});

console.log('Editor de áudio (trechos, ímã, regiões)');
const AEM = await import(path.join(JS, 'audio-edit-model.js'));
await test('trechos, exclusão com ímã e marcadores', () => {
  assert.deepEqual(AEM.segments([300, 100, 100, 0, 1000], 1000), [[0, 100], [100, 300], [300, 1000]]);
  const st = AEM.rippleState({ splits: [100, 300, 600], markers: [{ t: 50 }, { t: 200 }, { t: 700, name: 'x' }], regions: [{ a: 650, z: 800, name: 'r' }, { a: 250, z: 400 }] }, 100, 300);
  assert.deepEqual(st.splits, [100, 400]);
  assert.deepEqual(st.markers.map((m) => m.t), [50, 500]);
  assert.deepEqual(st.regions, [{ a: 450, z: 600, name: 'r' }, { a: 100, z: 200 }]);
  assert.deepEqual(AEM.mergeRanges([[300, 400], [0, 100], [90, 150]]), [[0, 150], [300, 400]]);
});
await test('reordenar trechos leva marcadores junto', () => {
  const segs = AEM.segments([100, 300], 600); // [0,100] [100,300] [300,600]
  const plan = AEM.reorderPlan(segs, 2, 0);
  assert.deepEqual(plan.order, [2, 0, 1]);
  assert.deepEqual(plan.newStart, [300, 400, 0]);
  const st = AEM.reorderState({ markers: [{ t: 350 }, { t: 50 }], regions: [{ a: 120, z: 200 }] }, segs, plan);
  assert.deepEqual(st.splits, [300, 400]);
  assert.deepEqual(st.markers.map((m) => m.t), [50, 350]);
  assert.deepEqual(st.regions, [{ a: 420, z: 500 }]);
  const b = { sr: 10, ch: [new Float32Array([1, 2, 3, 4])] };
  const c = AEM.concat([{ sr: 10, ch: [b.ch[0].slice(2)] }, { sr: 10, ch: [b.ch[0].slice(0, 2)] }]);
  assert.deepEqual([...c.ch[0]], [3, 4, 1, 2]);
});
await test('fades, ímã, corte limpo e tempo preciso', () => {
  const b = { sr: 100, ch: [new Float32Array(100).fill(1)] };
  const f = AEM.applyFades(b, 10, 20);
  assert.equal(f.ch[0][0], 0); assert.ok(f.ch[0][5] > 0.3 && f.ch[0][5] < 0.7); assert.equal(f.ch[0][50], 1); assert.ok(f.ch[0][99] < 0.01);
  assert.equal(b.ch[0][0], 1);
  assert.equal(AEM.snapTo(103, [0, 100, 500], 5), 100);
  assert.equal(AEM.snapTo(120, [0, 100, 500], 5), 120);
  const sine = new Float32Array(1000).map((_, i) => Math.sin(i / 20));
  const z = AEM.snapZero(sine, 70);
  assert.ok(Math.abs(sine[z]) < 0.06 && Math.abs(z - 63) <= 1);
  assert.equal(AEM.parseClock('1:02.5', 1000), 62500);
  assert.equal(AEM.parseClock('12,25', 100), 1225);
  assert.equal(AEM.parseClock('abc', 100), null);
  assert.equal(AEM.fmtPrecise(62500, 1000), '1:02.500');
});

const TWR = await import(path.join(JS, 'tag-writer.js'));
await test('gravação de tags sem programas externos (FLAC e MP3)', () => {
  // FLAC mínimo: STREAMINFO (34 bytes) + quadro de áudio fictício
  const flac = new Uint8Array([0x66, 0x4c, 0x61, 0x43, 0x80, 0, 0, 34, ...new Array(34).fill(1), 0xff, 0xf8, 1, 2, 3]);
  const out = TWR.writeFlac(flac, { title: 'Ação', track: '3/10', album: 'Álbum' }, { coverBytes: new Uint8Array([0xff, 0xd8, 1, 2]) });
  const cm = TWR.flacComments(out);
  assert.ok(cm.includes('TITLE=Ação') && cm.includes('TRACKNUMBER=3') && cm.includes('TRACKTOTAL=10') && cm.includes('ALBUM=Álbum'));
  assert.deepEqual([...out.slice(-5)], [0xff, 0xf8, 1, 2, 3]);
  const again = TWR.writeFlac(out, { title: 'Novo' });
  const cm2 = TWR.flacComments(again);
  assert.ok(cm2.includes('TITLE=Novo') && !cm2.includes('TITLE=Ação') && cm2.includes('ALBUM=Álbum'));
  const mp3 = new Uint8Array([0xff, 0xfb, 0x90, 0x64, 9, 9, 9]);
  const m = TWR.writeMp3(mp3, { title: 'Olá', artist: 'Eu' });
  assert.equal(String.fromCharCode(m[0], m[1], m[2]), 'ID3');
  assert.deepEqual([...m.slice(-7)], [...mp3]);
  assert.equal(TWR.canWriteJS('a.M4A'), false);
});

await test('editor de filmes: elementos, quadros-chave, modelos e projeto salvo', async () => {
  const FX = await import('../src/js/movie-fx.js');
  const MM = await import('../src/js/movie-model.js');
  assert.ok(FX.TRANSITION_IDS.length >= 40 && MM.TRANSITIONS === FX.TRANSITION_IDS);
  const o = FX.makeOverlay('emoji', { emoji: '🔥' }, 2);
  assert.equal(o.start, 2);
  FX.setKeyframe(o, 1, { x: 0.9 });
  assert.equal(o.kf.length, 2);
  const mid = FX.kfValues(o, 0.5);
  assert.ok(mid.x > 0.5 && mid.x < 0.9);
  assert.equal(FX.overlaysAt([o], 1).length, 0);
  assert.equal(FX.overlaysAt([o], 3).length, 1);
  for (const c of FX.TEMPLATE_CATS) { const tp = FX.templateFor(c, { title: 'X' }); assert.ok(tp.overlays.length > 0, c); if (tp.project.look) assert.ok(['none', 'cinema', 'teal', 'warm', 'cool', 'vivid', 'bw', 'sepia', 'retro', 'dream', 'drama', 'neon'].includes(tp.project.look), c); }
  const p = MM.newProject();
  p.overlays.push(o); p.markers.push({ t: 1.5, name: 'Gol' });
  const back = MM.sanitizeProject(JSON.parse(JSON.stringify(p)));
  assert.equal(back.overlays.length, 1);
  assert.equal(back.markers[0].name, 'Gol');
});

await test('macOS: seleciona o DMG da arquitetura exata e rejeita a outra', async () => {
  const { pickAsset } = (await import('../update-assets.js')).default;
  const intel = { name: 'GCP-Fluid-Midia-2.5.10-x64.dmg' };
  const apple = { name: 'GCP-Fluid-Midia-2.5.10-arm64.dmg' };
  const info = { kind: 'dmg' };
  assert.equal(pickAsset([apple, intel], info, 'x64'), intel);
  assert.equal(pickAsset([intel, apple], info, 'arm64'), apple);
  assert.equal(pickAsset([apple], info, 'x64'), null);
  assert.equal(pickAsset([intel], info, 'arm64'), null);
});

console.log(`\n${passed} passaram, ${failed} falharam`);
process.exit(failed ? 1 : 0);
