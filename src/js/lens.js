// Correções de lente: distorção, vinheta da lente, aberração cromática lateral
// e franjas (roxas/verdes). Perfis reais de câmeras e lentes vêm do banco do
// projeto lensfun (CC BY-SA 3.0, em data/lensfun.json); também importa perfis
// .xml (formato lensfun) e .lcp. Fica em adjust.dev.lens.
//
// Coordenadas (como no lensfun): nos modelos de distorção e de aberração r = 1
// é metade do lado menor do sensor da calibração; no de vinheta ("pa") r = 1 é o
// canto. Se o sensor da foto for de outro tamanho, a escala é corrigida pelo
// fator de corte (crop) da câmera e da calibração.

export const LENS_DEFAULTS = {
  profile: null, focal: 0, aperture: 0, camCrop: 0,
  profDist: 100, profVig: 100, profCA: 100,
  distortion: 0, vignette: 0, vigMid: 50, caRed: 0, caBlue: 0,
  fringePurple: 0, fringeGreen: 0, autoScale: true, scale: 100,
};

export function lensActive(L) {
  if (!L) return false;
  return !!(L.profile || L.distortion || L.vignette || L.caRed || L.caBlue || L.fringePurple || L.fringeGreen || (L.scale && L.scale !== 100));
}

// ---------- banco de perfis ----------
let DB = null;
export async function lensDB() {
  if (!DB) {
    const r = await fetch(new URL('../data/lensfun.json', import.meta.url));
    const j = await r.json();
    DB = {
      mounts: j.mounts || {},
      cams: j.cams.map(([maker, model, mount, crop]) => ({ maker, model, mount, crop })),
      lenses: j.lenses.map(([maker, model, mounts, crop, aspect, fmin, fmax, dist, tca, vig]) => {
        const fs = [...dist, ...tca, ...vig].map((r) => r[0]).filter((f) => f > 0);
        return { maker, model, mounts, crop, aspect, fmin: fmin || Math.min(...fs), fmax: fmax || Math.max(...fs), dist, tca, vig };
      }),
    };
  }
  return DB;
}
export const makers = (list) => [...new Set(list.map((x) => x.maker))].sort((a, b) => a.localeCompare(b));

const norm = (s) => String(s || '').toLowerCase().replace(/corporation|camera ag|co\.?,? ?ltd\.?|imaging|optical|digital camera|\(.*?\)/g, ' ').replace(/[^a-z0-9.]+/g, ' ').trim();
const squash = (s) => norm(s).replace(/[\s.]/g, '');

export function findCamera(db, make, model) {
  if (!model) return null;
  const m = squash(model), mk = squash(make).slice(0, 5);
  let best = null, score = 0;
  for (const c of db.cams) {
    const cm = squash(c.model);
    let s = 0;
    if (cm === m) s = 100;
    else if (cm.endsWith(m) || m.endsWith(cm)) s = 80;
    else if (cm.includes(m) || m.includes(cm)) s = 50;
    if (s && mk && squash(c.maker).startsWith(mk)) s += 10;
    if (s > score) { score = s; best = c; }
  }
  return score >= 50 ? best : null;
}

// Números da lente (focais e abertura) precisam bater; depois conta palavras.
const lensNums = (s) => {
  const t = norm(s);
  const f = (t.match(/(\d+(?:\.\d+)?)(?:\s*-\s*(\d+(?:\.\d+)?))?\s*mm/) || []).slice(1).filter(Boolean).map(Number);
  const a = (t.match(/f\s*\/?\s*(\d+(?:\.\d+)?)/) || [])[1];
  return { f, a: a ? +a : 0 };
};
export function compatibleMounts(db, mount) {
  const out = new Set([mount]);
  for (const c of db.mounts[mount] || []) out.add(c);
  return out;
}
export function findLens(db, lensModel, cam, focal) {
  if (!lensModel) return null;
  const want = lensNums(lensModel);
  const words = new Set(norm(lensModel).split(' ').filter((w) => w.length > 1));
  const mounts = cam ? compatibleMounts(db, cam.mount) : null;
  let best = null, score = 0;
  for (const l of db.lenses) {
    if (mounts && !l.mounts.some((m) => mounts.has(m))) continue;
    const have = lensNums(l.model);
    if (want.f.length && have.f.length && (want.f[0] !== have.f[0] || (want.f[1] || want.f[0]) !== (have.f[1] || have.f[0]))) continue;
    if (want.a && have.a && Math.abs(want.a - have.a) > 0.15) continue;
    let s = 20;
    for (const w of norm(l.model).split(' ')) if (words.has(w)) s += 5;
    if (focal && (focal < l.fmin - 0.5 || focal > l.fmax + 0.5)) s -= 30;
    if (cam) s -= Math.abs((l.crop || 1) - (cam.crop || 1)) * 4;
    if (s > score) { score = s; best = l; }
  }
  return score >= 25 ? best : null;
}
// Entre calibrações repetidas da mesma lente, a de fator de corte mais próximo.
export function bestCalibration(db, lens, cam) {
  const same = db.lenses.filter((l) => l.maker === lens.maker && l.model === lens.model);
  if (!cam || same.length < 2) return lens;
  return same.sort((a, b) => Math.abs(a.crop - cam.crop) - Math.abs(b.crop - cam.crop))[0];
}
export function profileOf(lens) {
  return { maker: lens.maker, model: lens.model, crop: lens.crop || 1, aspect: lens.aspect || 1.5, fmin: lens.fmin, fmax: lens.fmax, dist: lens.dist, tca: lens.tca, vig: lens.vig, kind: lens.kind || 'lensfun' };
}

// ---------- interpolação por focal (e abertura na vinheta) ----------
function byFocal(rows, f) {
  if (!rows?.length) return null;
  const s = rows.slice().sort((a, b) => a[0] - b[0]);
  if (f <= s[0][0]) return s[0];
  if (f >= s[s.length - 1][0]) return s[s.length - 1];
  for (let i = 1; i < s.length; i++) {
    if (f <= s[i][0]) {
      const a = s[i - 1], b = s[i];
      if (a[1] !== b[1]) return f - a[0] < b[0] - f ? a : b;
      const k = (f - a[0]) / (b[0] - a[0]);
      return a.map((v, j) => (typeof v === 'number' && typeof b[j] === 'number' ? v + (b[j] - v) * k : v));
    }
  }
  return s[s.length - 1];
}
function vigAt(rows, f, ap) {
  if (!rows?.length) return null;
  // Distância de foco mais longe; focal e abertura mais próximas (abertura em escala de 1/N).
  const far = Math.max(...rows.map((r) => r[2]));
  const rs = rows.filter((r) => r[2] === far);
  const focals = [...new Set(rs.map((r) => r[0]))].sort((a, b) => Math.abs(a - f) - Math.abs(b - f));
  const ff = rs.filter((r) => r[0] === focals[0]);
  const target = ap || Math.min(...ff.map((r) => r[1]));
  ff.sort((a, b) => Math.abs(1 / a[1] - 1 / target) - Math.abs(1 / b[1] - 1 / target));
  return ff[0];
}

// ---------- aplicação ----------
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
function sampler(src, W, H) {
  return (x, y, c) => {
    if (x < 0) x = 0; else if (x > W - 1) x = W - 1;
    if (y < 0) y = 0; else if (y > H - 1) y = H - 1;
    const x0 = x | 0, y0 = y | 0, x1 = Math.min(W - 1, x0 + 1), y1 = Math.min(H - 1, y0 + 1);
    const fx = x - x0, fy = y - y0;
    const a = src[(y0 * W + x0) * 4 + c], b = src[(y0 * W + x1) * 4 + c], d = src[(y1 * W + x0) * 4 + c], e = src[(y1 * W + x1) * 4 + c];
    return (a + (b - a) * fx) * (1 - fy) + (d + (e - d) * fx) * fy;
  };
}

// Focal normalizada de um perfil .lcp (para as coordenadas da aberração).
const d0fx = (P, f) => byFocal(P.dist, f)?.[5] || 1;

// Monta as funções do perfil e dos controles manuais para esta foto.
export function lensModel(L, W, H) {
  const diag = Math.hypot(W, H);
  const P = L.profile;
  const f = L.focal || (P ? (P.fmin + P.fmax) / 2 : 0);
  const crop = L.camCrop || P?.crop || 1;
  const kD = P ? (P.crop / crop) : 1;
  const sH = (2 * Math.sqrt(1 + (P?.aspect || 1.5) ** 2) / diag) * kD; // pixels → r (Hugin)
  const sV = (2 / diag) * kD; // pixels → r (canto = 1)
  const pd = (L.profDist ?? 100) / 100, pv = (L.profVig ?? 100) / 100, pc = (L.profCA ?? 100) / 100;
  let dist = null, tca = null, vig = null, lcp = null;
  if (P) {
    const d = byFocal(P.dist, f);
    if (d && pd) {
      if (d[1] === 'p') { const a = d[2] * pd, b = d[3] * pd, c = d[4] * pd; dist = (r) => a * r ** 3 + b * r * r + c * r + 1 - a - b - c; }
      else if (d[1] === '3') { const k1 = d[2] * pd; dist = (r) => 1 - k1 + k1 * r * r; }
      else if (d[1] === '5') { const k1 = d[2] * pd, k2 = d[3] * pd; dist = (r) => 1 + k1 * r * r + k2 * r ** 4; }
      else if (d[1] === 'lcp') lcp = { k1: d[2] * pd, k2: d[3] * pd, k3: d[4] * pd, fx: d[5] };
    }
    const t = byFocal(P.tca, f);
    if (t && pc) {
      if (t[1] === 'l') { const kr = 1 + (t[2] - 1) * pc, kb = 1 + (t[3] - 1) * pc; tca = [() => kr, () => kb]; }
      else if (t[1] === '3') {
        const [vr, vb, cr, cb, br, bb] = t.slice(2).map((v, i) => (i < 2 ? 1 + (v - 1) * pc : v * pc));
        tca = [(r) => br * r * r + cr * r + vr, (r) => bb * r * r + cb * r + vb];
      } else if (t[1] === 'lcp') { const [sr, r1, r2, r3, sb, b1, b2, b3] = t.slice(2); tca = Object.assign([(r) => 1 + ((sr - 1) + r1 * r * r + r2 * r ** 4 + r3 * r ** 6) * pc, (r) => 1 + ((sb - 1) + b1 * r * r + b2 * r ** 4 + b3 * r ** 6) * pc], { lcp: d0fx(P, f) }); }
    }
    const v = vigAt(P.vig, f, L.aperture);
    if (v && pv) { const [k1, k2, k3] = [v[3] * pv, v[4] * pv, v[5] * pv]; vig = (r) => 1 / Math.max(0.2, 1 + k1 * r * r + k2 * r ** 4 + k3 * r ** 6); if (v[6]) vig.lcp = v[6]; }
  }
  // Manuais (r em relação à meia diagonal).
  const md = -(L.distortion || 0) / 100 * 0.2;
  const mv = (L.vignette || 0) / 100, mvp = 1.5 + 3 * (1 - (L.vigMid ?? 50) / 100);
  const mr = 1 + (L.caRed || 0) / 100 * 0.004, mb = 1 + (L.caBlue || 0) / 100 * 0.004;
  const cx = (W - 1) / 2, cy = (H - 1) / 2;
  const fxPx = lcp ? lcp.fx * Math.max(W, H) : 0;
  // Ponto de saída (sem distorção) → onde buscar na foto original.
  const map = (x, y) => {
    let dx = x - cx, dy = y - cy;
    const rn = Math.hypot(dx, dy) / (diag / 2);
    let k = 1 + md * rn * rn;
    if (dist) { const r = Math.hypot(dx, dy) * sH; k *= dist(r); }
    if (lcp) { const r2 = (dx * dx + dy * dy) / (fxPx * fxPx); k *= 1 + lcp.k1 * r2 + lcp.k2 * r2 * r2 + lcp.k3 * r2 ** 3; }
    dx *= k; dy *= k;
    return [cx + dx, cy + dy];
  };
  const gain = (x, y) => {
    let g = 1;
    if (vig) {
      const dx = x - cx, dy = y - cy;
      const r = vig.lcp ? Math.hypot(dx, dy) / (vig.lcp * Math.max(W, H)) : Math.hypot(dx, dy) * sV;
      g *= vig(r);
    }
    if (mv) { const rn = Math.hypot(x - cx, y - cy) / (diag / 2); g *= 1 + mv * 0.9 * rn ** mvp; }
    return g;
  };
  const ca = (x, y, ch) => {
    // Escala do canal em torno do centro (vermelho 0, azul 2).
    const dx = x - cx, dy = y - cy;
    let s = ch === 0 ? mr : mb;
    if (tca) { const r = tca.lcp ? Math.hypot(dx, dy) / (tca.lcp * Math.max(W, H)) : Math.hypot(dx, dy) * sH; s *= tca[ch === 0 ? 0 : 1](r); }
    return [cx + dx * s, cy + dy * s];
  };
  return { map, gain, ca, hasGeo: !!(dist || lcp || md), hasCA: !!(tca || mr !== 1 || mb !== 1), hasVig: !!(vig || mv) };
}

// Aproxima até não sobrar borda vazia (correção de barril puxa as bordas).
function autoZoom(M, W, H) {
  const pts = [];
  for (let i = 0; i <= 8; i++) { const t = i / 8; pts.push([t * (W - 1), 0], [t * (W - 1), H - 1], [0, t * (H - 1)], [W - 1, t * (H - 1)]); }
  const cx = (W - 1) / 2, cy = (H - 1) / 2;
  const ok = (z) => pts.every(([x, y]) => { const [sx, sy] = M.map(cx + (x - cx) * z, cy + (y - cy) * z); return sx >= -0.5 && sy >= -0.5 && sx <= W - 0.5 && sy <= H - 0.5; });
  if (ok(1)) return 1;
  let lo = 0.5, hi = 1;
  for (let i = 0; i < 18; i++) { const m = (lo + hi) / 2; if (ok(m)) lo = m; else hi = m; }
  return lo;
}

// Aplica sobre {width,height,data} e devolve uma nova imagem.
export function applyLens(img, L) {
  const { width: W, height: H, data: src } = img;
  const M = lensModel(L, W, H);
  const zoom = (L.autoScale !== false && M.hasGeo ? autoZoom(M, W, H) : 1) * (100 / (L.scale || 100));
  const out = new Uint8ClampedArray(src.length);
  const S = sampler(src, W, H);
  const cx = (W - 1) / 2, cy = (H - 1) / 2;
  const needCA = M.hasCA, geo = M.hasGeo || zoom !== 1;
  for (let y = 0, j = 0; y < H; y++) {
    for (let x = 0; x < W; x++, j += 4) {
      const ux = cx + (x - cx) * zoom, uy = cy + (y - cy) * zoom;
      const [sx, sy] = geo ? M.map(ux, uy) : [ux, uy];
      // A vinheta do perfil é em luz linear; a foto está em sRGB (gama ~2,2).
      const g = M.hasVig ? M.gain(sx, sy) ** 0.4545 : 1;
      let r, gg, b;
      gg = S(sx, sy, 1);
      if (needCA) { const [rx, ry] = M.ca(sx, sy, 0); const [bx, by] = M.ca(sx, sy, 2); r = S(rx, ry, 0); b = S(bx, by, 2); }
      else { r = S(sx, sy, 0); b = S(sx, sy, 2); }
      out[j] = r * g; out[j + 1] = gg * g; out[j + 2] = b * g; out[j + 3] = S(sx, sy, 3);
    }
  }
  const res = { width: W, height: H, data: out };
  if (L.fringePurple || L.fringeGreen) defringe(res, L.fringePurple / 100, L.fringeGreen / 100);
  return res;
}

// Franjas: tira a cor roxa/verde só junto de bordas de alto contraste.
function defringe(img, purple, green) {
  const { width: W, height: H, data } = img;
  const Lm = new Float32Array(W * H);
  for (let p = 0, j = 0; p < W * H; p++, j += 4) Lm[p] = 0.299 * data[j] + 0.587 * data[j + 1] + 0.114 * data[j + 2];
  const R = Math.max(1, Math.round(Math.min(W, H) / 900));
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const p = y * W + x, j = p * 4;
      const r = data[j], g = data[j + 1], b = data[j + 2];
      const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
      if (mx - mn < 18) continue;
      let h;
      if (mx === r) h = ((g - b) / (mx - mn)) * 60; else if (mx === g) h = (2 + (b - r) / (mx - mn)) * 60; else h = (4 + (r - g) / (mx - mn)) * 60;
      if (h < 0) h += 360;
      const wP = purple ? clamp(1 - Math.abs(h - 290) / 45, 0, 1) * purple : 0;
      const wG = green ? clamp(1 - Math.abs(h - 115) / 45, 0, 1) * green : 0;
      const w = Math.max(wP, wG);
      if (w <= 0) continue;
      let edge = 0;
      for (let k = -R * 2; k <= R * 2; k += R) {
        const xa = clamp(x + k, 0, W - 1), ya = clamp(y + k, 0, H - 1);
        edge = Math.max(edge, Math.abs(Lm[y * W + xa] - Lm[p]), Math.abs(Lm[ya * W + x] - Lm[p]));
      }
      const e = clamp((edge - 25) / 60, 0, 1) * w;
      if (e <= 0) continue;
      const l = Lm[p];
      data[j] = r + (l - r) * e; data[j + 1] = g + (l - g) * e; data[j + 2] = b + (l - b) * e;
    }
  }
}

// ---------- importação de perfis ----------
const attr = (el, name) => {
  if (!el) return undefined;
  for (const a of el.attributes || []) if (a.localName === name || a.name.endsWith(`:${name}`)) return a.value;
  const c = [...(el.children || [])].find((x) => x.localName === name);
  return c ? c.textContent : undefined;
};
// XML do lensfun (uma ou mais lentes) → perfis.
export function parseLensfunXML(text) {
  const doc = new DOMParser().parseFromString(text, 'application/xml');
  const out = [];
  for (const l of doc.querySelectorAll('lens')) {
    const txt = (sel) => l.querySelector(sel)?.textContent?.trim() || '';
    const dist = [], tca = [], vig = [];
    for (const d of l.querySelectorAll('calibration distortion')) {
      const m = d.getAttribute('model'), fo = +d.getAttribute('focal');
      if (m === 'ptlens') dist.push([fo, 'p', +(d.getAttribute('a') || 0), +(d.getAttribute('b') || 0), +(d.getAttribute('c') || 0)]);
      else if (m === 'poly3') dist.push([fo, '3', +(d.getAttribute('k1') || 0), 0, 0]);
      else if (m === 'poly5') dist.push([fo, '5', +(d.getAttribute('k1') || 0), +(d.getAttribute('k2') || 0), 0]);
    }
    for (const t of l.querySelectorAll('calibration tca')) {
      const m = t.getAttribute('model'), fo = +t.getAttribute('focal'), g = (k, dflt) => +(t.getAttribute(k) ?? dflt);
      if (m === 'linear') tca.push([fo, 'l', g('kr', 1), g('kb', 1)]);
      else if (m === 'poly3') tca.push([fo, '3', g('vr', 1), g('vb', 1), g('cr', 0), g('cb', 0), g('br', 0), g('bb', 0)]);
    }
    for (const v of l.querySelectorAll('calibration vignetting')) {
      if (v.getAttribute('model') !== 'pa') continue;
      vig.push([+v.getAttribute('focal'), +v.getAttribute('aperture'), +(v.getAttribute('distance') || 1000), +(v.getAttribute('k1') || 0), +(v.getAttribute('k2') || 0), +(v.getAttribute('k3') || 0)]);
    }
    if (!(dist.length || tca.length || vig.length)) continue;
    const fs = [...dist, ...tca, ...vig].map((r) => r[0]);
    const ar = txt('aspect-ratio');
    const mounts = [...l.querySelectorAll('mount')].map((m) => m.textContent.trim()).filter(Boolean);
    out.push({ ...profileOf({ maker: txt('maker') || '—', model: txt('model') || 'Lens', crop: +(txt('cropfactor') || 1), aspect: ar.includes(':') ? ar.split(':')[0] / ar.split(':')[1] : +(ar || 1.5), fmin: Math.min(...fs), fmax: Math.max(...fs), dist, tca, vig, kind: 'xml' }), mounts });
  }
  return out;
}
// .lcp → perfil (distorção, vinheta e aberração por focal).
export function parseLCP(text) {
  const doc = new DOMParser().parseFromString(text, 'application/xml');
  const dist = [], tca = [], vig = [];
  let maker = '', model = '';
  const descs = [...doc.getElementsByTagName('*')].filter((e) => attr(e, 'FocalLength') !== undefined && (e.localName === 'Description' || e.localName === 'li'));
  for (const e of descs) {
    const fo = +attr(e, 'FocalLength'), ap = +(attr(e, 'ApertureValue') || 0), fd = +(attr(e, 'FocusDistance') || 1000);
    maker = maker || attr(e, 'Make') || attr(e, 'LensPrettyName')?.split(' ')[0] || '';
    model = model || attr(e, 'LensPrettyName') || attr(e, 'Lens') || attr(e, 'ProfileName') || '';
    const find = (name) => [...e.getElementsByTagName('*')].find((x) => x.localName === name);
    const pm = find('PerspectiveModel');
    if (pm) {
      const fx = +(attr(pm, 'FocalLengthX') || 0) || 1;
      dist.push([fo, 'lcp', +(attr(pm, 'RadialDistortParam1') || 0), +(attr(pm, 'RadialDistortParam2') || 0), +(attr(pm, 'RadialDistortParam3') || 0), fx]);
      const vm = [...pm.getElementsByTagName('*')].find((x) => x.localName === 'VignetteModel');
      if (vm) vig.push([fo, ap ? 2 ** (ap / 2) : 8, fd, +(attr(vm, 'VignetteModelParam1') || 0), +(attr(vm, 'VignetteModelParam2') || 0), +(attr(vm, 'VignetteModelParam3') || 0), fx]);
      const rg = [...pm.getElementsByTagName('*')].find((x) => x.localName === 'ChromaticRedGreenModel'), bg = [...pm.getElementsByTagName('*')].find((x) => x.localName === 'ChromaticBlueGreenModel');
      if (rg || bg) {
        const p = (m) => [+(attr(m, 'ScaleFactor') || 1), +(attr(m, 'RadialDistortParam1') || 0), +(attr(m, 'RadialDistortParam2') || 0), +(attr(m, 'RadialDistortParam3') || 0)];
        tca.push([fo, 'lcp', ...(rg ? p(rg) : [1, 0, 0, 0]), ...(bg ? p(bg) : [1, 0, 0, 0])]);
      }
    }
  }
  if (!(dist.length || vig.length || tca.length)) return [];
  const fs = [...dist, ...vig, ...tca].map((r) => r[0]);
  return [profileOf({ maker: maker || '—', model: model || 'Lens profile', crop: 1, aspect: 1.5, fmin: Math.min(...fs), fmax: Math.max(...fs), dist, tca, vig, kind: 'lcp' })];
}

// ---------- busca e atualização pela internet ----------
// Busca por palavras soltas ("sony 24-70", "canon 50 1.8"): todas precisam
// aparecer em fabricante + modelo. Números batem por inteiro ("50" não acha "500").
export function searchProfiles(list, query, max = 30) {
  const toks = norm(query).split(' ').filter(Boolean);
  if (!toks.length) return [];
  const out = [];
  for (const it of list) {
    const hay = ` ${norm(`${it.maker} ${it.model}`)} `;
    const sq = squash(`${it.maker} ${it.model}`);
    let score = 0, ok = true;
    for (const tk of toks) {
      if (/^[\d.]+$/.test(tk)) { if (new RegExp(`(^|[^\\d.])${tk.replace('.', '\\.')}([^\\d]|$)`).test(hay)) score += 2; else { ok = false; break; } }
      else if (hay.includes(` ${tk}`)) score += 2;
      else if (sq.includes(tk)) score += 1;
      else { ok = false; break; }
    }
    if (ok) out.push({ it, score: score - hay.length / 400 });
  }
  return out.sort((a, b) => b.score - a.score).slice(0, max).map((x) => x.it);
}

// Câmeras de um XML do lensfun.
export function parseLensfunCameras(text) {
  const doc = new DOMParser().parseFromString(text, 'application/xml');
  const pick = (el, tag) => { const all = [...el.querySelectorAll(tag)]; return (all.find((e) => !e.getAttribute('lang')) || all[0])?.textContent?.trim() || ''; };
  return [...doc.querySelectorAll('camera')].map((c) => ({ maker: pick(c, 'maker'), model: pick(c, 'model'), mount: pick(c, 'mount'), crop: +(pick(c, 'cropfactor') || 1) })).filter((c) => c.maker && c.model);
}

// Soma ao banco o que veio da internet (só o que ele ainda não tem).
export function mergeOnline(db, online) {
  if (!online || db._merged === online.date) return db;
  const key = (x) => `${x.maker}|${x.model}|${x.crop}`;
  const cams = new Set(db.cams.map(key)), lenses = new Set(db.lenses.map(key));
  for (const c of online.cams || []) if (!cams.has(key(c))) { db.cams.push(c); cams.add(key(c)); }
  for (const l of online.lenses || []) if (!lenses.has(key(l))) { db.lenses.push({ ...l, mounts: l.mounts || [] }); lenses.add(key(l)); }
  db._merged = online.date;
  return db;
}
