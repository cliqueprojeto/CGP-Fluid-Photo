// Correções de retrato: pele, manchas e espinhas, tom de pele, olhos, dentes,
// lábios, sobrancelhas e deformações suaves (rosto, nariz, corpo). Funções
// puras sobre dados de imagem ({ width, height, data }); quem chama decide onde
// (rosto achado pela IA, estimado pela cor da pele ou clicado à mão).
import { rgbToHsl, hslToRgb, parseColor } from './retouch.js';

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const copyImg = (im) => ({ width: im.width, height: im.height, data: new Uint8ClampedArray(im.data) });

// ---------- máscara de pele ----------
// Pele por cor (YCbCr), com tolerância para tons claros e escuros.
export function skinWeight(r, g, b) {
  const y = 0.299 * r + 0.587 * g + 0.114 * b;
  const cb = 128 - 0.168736 * r - 0.331264 * g + 0.5 * b;
  const cr = 128 + 0.5 * r - 0.418688 * g - 0.081312 * b;
  if (y < 30 || y > 250) return 0;
  const dcb = cb < 77 ? 77 - cb : cb > 127 ? cb - 127 : 0;
  const dcr = cr < 133 ? 133 - cr : cr > 175 ? cr - 175 : 0;
  return clamp(1 - (dcb + dcr) / 9, 0, 1) * smooth(30, 55, y);
}
export function skinMask(img, box = null) {
  const { width: W, height: H, data } = img;
  const m = new Uint8Array(W * H);
  const x0 = box ? Math.max(0, Math.floor(box.x)) : 0, y0 = box ? Math.max(0, Math.floor(box.y)) : 0;
  const x1 = box ? Math.min(W, Math.ceil(box.x + box.w)) : W, y1 = box ? Math.min(H, Math.ceil(box.y + box.h)) : H;
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { const p = y * W + x, i = p * 4; m[p] = Math.round(255 * skinWeight(data[i], data[i + 1], data[i + 2])); }
  return m;
}

// Desfoque de caixa separável (três passadas ≈ gaussiano) num canal de floats.
function boxBlur(src, W, H, r) {
  if (r < 1) return Float32Array.from(src);
  const tmp = new Float32Array(W * H), out = new Float32Array(W * H);
  const pass = (a, b, horiz) => {
    const n = horiz ? W : H, lines = horiz ? H : W;
    for (let l = 0; l < lines; l++) {
      let acc = 0;
      const at = (k) => (horiz ? l * W + clamp(k, 0, n - 1) : clamp(k, 0, n - 1) * W + l);
      for (let k = -r; k <= r; k++) acc += a[at(k)];
      for (let k = 0; k < n; k++) {
        b[horiz ? l * W + k : k * W + l] = acc / (2 * r + 1);
        acc += a[at(k + r + 1)] - a[at(k - r)];
      }
    }
  };
  let a = src;
  for (let it = 0; it < 3; it++) { pass(a, tmp, true); pass(tmp, out, false); a = Float32Array.from(out); }
  return out;
}
function channels(img) {
  const n = img.width * img.height, c = [new Float32Array(n), new Float32Array(n), new Float32Array(n)];
  for (let p = 0; p < n; p++) { c[0][p] = img.data[p * 4]; c[1][p] = img.data[p * 4 + 1]; c[2][p] = img.data[p * 4 + 2]; }
  return c;
}
export function blurMaskF(mask, W, H, r) { const f = Float32Array.from(mask); return boxBlur(f, W, H, Math.max(1, Math.round(r))); }

// ---------- pele ----------
// Pele lisa: tira a textura grossa (manchas, poros fundos) e devolve um pouco do
// detalhe fino, para não ficar com cara de plástico. mask 0..255; amount 0..1.
export function smoothSkin(img, mask, amount = 0.5, scale = 1) {
  const W = img.width, H = img.height;
  const out = copyImg(img);
  const r1 = Math.max(2, Math.round(4 * scale)), r0 = 1;
  const ch = channels(img);
  const big = ch.map((c) => boxBlur(c, W, H, r1));
  const fine = ch.map((c) => boxBlur(c, W, H, r0));
  const mf = blurMaskF(mask, W, H, Math.max(2, r1));
  for (let p = 0; p < W * H; p++) {
    const k = (mf[p] / 255) * amount;
    if (k <= 0.004) continue;
    for (let c = 0; c < 3; c++) {
      const o = ch[c][p];
      // Diferença grande para a média local é borda (olho, boca): fica.
      const edge = smooth(14, 40, Math.abs(o - big[c][p]));
      const detail = (o - fine[c][p]) * 0.55;
      const target = big[c][p] + detail;
      out.data[p * 4 + c] = o + (target - o) * k * (1 - edge * 0.85);
    }
  }
  return out;
}

// Uniformiza manchas de tom (vermelhidão, áreas escuras largas) sem apagar o volume.
export function evenTone(img, mask, amount = 0.5, scale = 1) {
  const W = img.width, H = img.height;
  const out = copyImg(img);
  const ch = channels(img);
  const mid = ch.map((c) => boxBlur(c, W, H, Math.max(2, Math.round(6 * scale))));
  const large = ch.map((c) => boxBlur(c, W, H, Math.max(4, Math.round(22 * scale))));
  const mf = blurMaskF(mask, W, H, 6 * scale);
  for (let p = 0; p < W * H; p++) {
    const k = (mf[p] / 255) * amount;
    if (k <= 0.004) continue;
    for (let c = 0; c < 3; c++) out.data[p * 4 + c] = ch[c][p] - (mid[c][p] - large[c][p]) * k * 0.9;
  }
  return out;
}

// Espinhas e pintinhas: pontos pequenos, mais escuros ou mais vermelhos que a
// pele em volta. Devolve a máscara (0..255) dos pontos achados.
export function findBlemishes(img, mask, scale = 1) {
  const W = img.width, H = img.height;
  const ch = channels(img);
  const lum = new Float32Array(W * H), red = new Float32Array(W * H);
  for (let p = 0; p < W * H; p++) { lum[p] = 0.299 * ch[0][p] + 0.587 * ch[1][p] + 0.114 * ch[2][p]; red[p] = ch[0][p] - (ch[1][p] + ch[2][p]) / 2; }
  const R = Math.max(3, Math.round(7 * scale));
  const lb = boxBlur(lum, W, H, R), rb = boxBlur(red, W, H, R);
  const spot = new Uint8Array(W * H);
  for (let p = 0; p < W * H; p++) {
    if (mask[p] < 140) continue;
    const dark = lb[p] - lum[p], redder = red[p] - rb[p];
    if (dark > 9 + 4 * scale || redder > 12) spot[p] = 1;
  }
  // Fica só o que é pequeno (pontos), não sobrancelha nem contorno.
  const maxA = Math.max(12, Math.round((R * 2.2) ** 2)), out = new Uint8Array(W * H), seen = new Uint8Array(W * H), st = [], comp = [];
  for (let p = 0; p < W * H; p++) {
    if (!spot[p] || seen[p]) continue;
    comp.length = 0; st.push(p); seen[p] = 1;
    let x0 = W, x1 = 0, y0 = H, y1 = 0;
    while (st.length) {
      const q = st.pop(); comp.push(q);
      const x = q % W, y = (q / W) | 0;
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      for (const n of [q - 1, q + 1, q - W, q + W]) {
        if (n < 0 || n >= W * H || seen[n] || !spot[n]) continue;
        if ((n === q - 1 && x === 0) || (n === q + 1 && x === W - 1)) continue;
        seen[n] = 1; st.push(n);
      }
    }
    // Ponto é compacto: borda de nariz, ruga ou contorno é comprida e fina.
    const bw = x1 - x0 + 1, bh = y1 - y0 + 1;
    const compact = Math.max(bw, bh) <= R * 2.6 && Math.max(bw, bh) <= 2.6 * Math.min(bw, bh) && comp.length >= 0.28 * bw * bh;
    if (comp.length >= 2 && comp.length <= maxA && compact) for (const q of comp) out[q] = 255;
  }
  // Cresce um pouco para pegar a borda do ponto.
  const grown = blurMaskF(out, W, H, Math.max(1, Math.round(1.5 * scale)));
  const res = new Uint8Array(W * H);
  for (let p = 0; p < W * H; p++) res[p] = grown[p] > 20 ? Math.min(255, grown[p] * 4) : 0;
  return res;
}
// Some com os pontos: troca pela pele em volta (média que ignora os pontos) e
// devolve a textura fina.
export function healSpots(img, spots, scale = 1) {
  const W = img.width, H = img.height;
  const out = copyImg(img);
  const ch = channels(img);
  const keep = new Float32Array(W * H);
  for (let p = 0; p < W * H; p++) keep[p] = spots[p] > 30 ? 0 : 1;
  const R = Math.max(3, Math.round(6 * scale));
  const kb = boxBlur(keep, W, H, R);
  const fine = ch.map((c) => boxBlur(c, W, H, 1));
  for (let c = 0; c < 3; c++) {
    const wc = new Float32Array(W * H);
    for (let p = 0; p < W * H; p++) wc[p] = ch[c][p] * keep[p];
    const sb = boxBlur(wc, W, H, R);
    for (let p = 0; p < W * H; p++) {
      const k = spots[p] / 255;
      if (k <= 0.01 || kb[p] < 0.02) continue;
      const fill = sb[p] / kb[p] + (ch[c][p] - fine[c][p]) * 0.35;
      out.data[p * 4 + c] = ch[c][p] + (fill - ch[c][p]) * k;
    }
  }
  return out;
}

// Tom de pele: luz (dl -1..1), calor (warm -1..1), saturação (ds -1..1) e
// redução do vermelho (red 0..1), só onde é pele.
export function skinTone(img, mask, { dl = 0, warm = 0, ds = 0, red = 0 } = {}) {
  const W = img.width, H = img.height;
  const out = copyImg(img);
  const mf = blurMaskF(mask, W, H, 3);
  for (let p = 0; p < W * H; p++) {
    const k = mf[p] / 255;
    if (k <= 0.004) continue;
    const i = p * 4;
    let [h, s, l] = rgbToHsl(img.data[i], img.data[i + 1], img.data[i + 2]);
    if (red > 0) { const toward = 26; const dh = ((h - toward + 540) % 360) - 180; if (h < 20 || h > 340) h = toward + dh * (1 - red * 0.6); s *= 1 - red * 0.25; }
    h += warm * 6; s = clamp(s * (1 + ds * 0.6 + warm * 0.15), 0, 1); l = clamp(l + dl * 0.12 * (1 - Math.abs(l - 0.5)), 0, 1);
    const [r, g, b] = hslToRgb(h, s, l);
    out.data[i] = img.data[i] + (r - img.data[i]) * k;
    out.data[i + 1] = img.data[i + 1] + (g - img.data[i + 1]) * k;
    out.data[i + 2] = img.data[i + 2] + (b - img.data[i + 2]) * k;
  }
  return out;
}

// ---------- regiões do rosto ----------
// Peso elíptico suave (1 no centro, 0 na borda).
const ell = (x, y, cx, cy, rx, ry) => { const e = ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2; return e >= 1 ? 0 : (1 - e) ** 2; };
function forEll(img, cx, cy, rx, ry, fn) {
  const { width: W, height: H } = img;
  const x0 = Math.max(0, Math.floor(cx - rx)), x1 = Math.min(W - 1, Math.ceil(cx + rx));
  const y0 = Math.max(0, Math.floor(cy - ry)), y1 = Math.min(H - 1, Math.ceil(cy + ry));
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) { const w = ell(x, y, cx, cy, rx, ry); if (w > 0) fn((y * W + x) * 4, w, x, y); }
}

// Cor dos olhos: pinta a íris (nem a pupila escura nem o branco do olho).
export function eyeColor(img, eye, color, amount = 0.8) {
  const out = copyImg(img);
  const c = parseColor(color);
  if (!c) return out;
  const r = eye.r;
  forEll(out, eye.x, eye.y, r, r, (i, w) => {
    const R = img.data[i], G = img.data[i + 1], B = img.data[i + 2];
    const [h, s, l] = rgbToHsl(R, G, B);
    if (l < 0.07 || (l > 0.72 && s < 0.25)) return;
    if (skinWeight(R, G, B) > 0.6 && s > 0.2) return;
    const k = w ** 0.5 * amount * smooth(0.07, 0.14, l) * (1 - smooth(0.62, 0.8, l));
    const [nr, ng, nb] = hslToRgb(c.h + (h - c.h) * 0.08, clamp(Math.max(s, c.s * 0.75), 0, 1), clamp(l * 0.92 + c.l * 0.12, 0, 1));
    out.data[i] = R + (nr - R) * k; out.data[i + 1] = G + (ng - G) * k; out.data[i + 2] = B + (nb - B) * k;
  });
  return out;
}
// Olhos brilhantes: clareia o branco (tirando o vermelho) e dá contraste à íris.
export function brightenEyes(img, eye, amount = 0.6) {
  const out = copyImg(img);
  forEll(out, eye.x, eye.y, eye.r * 1.9, eye.r * 1.15, (i, w) => {
    const R = img.data[i], G = img.data[i + 1], B = img.data[i + 2];
    const [h, s, l] = rgbToHsl(R, G, B);
    const k = w * amount;
    if (l > 0.45 && s < 0.45 && skinWeight(R, G, B) < 0.5) {
      const [nr, ng, nb] = hslToRgb(h, s * (1 - 0.7 * k), clamp(l + 0.1 * k, 0, 0.97));
      out.data[i] = R + (nr - R) * 0.9; out.data[i + 1] = G + (ng - G) * 0.9; out.data[i + 2] = B + (nb - B) * 0.9;
    } else if (l < 0.5 && Math.hypot(0, 0) < 1) {
      const f = 1 + 0.18 * k;
      out.data[i] = clamp((R - 128) * f + 128 + 6 * k, 0, 255); out.data[i + 1] = clamp((G - 128) * f + 128 + 6 * k, 0, 255); out.data[i + 2] = clamp((B - 128) * f + 128 + 6 * k, 0, 255);
    }
  });
  return out;
}
// Olheiras: aproxima a luz e a cor de baixo do olho às da bochecha.
export function darkCircles(img, eye, amount = 0.6) {
  const out = copyImg(img);
  const cx = eye.x, cy = eye.y + eye.r * 1.9, rx = eye.r * 2, ry = eye.r * 1.05;
  // Referência: pele um pouco abaixo.
  let sr = 0, sg = 0, sb = 0, n = 0;
  forEll(img, cx, cy + ry * 1.6, rx * 0.8, ry * 0.6, (i) => { sr += img.data[i]; sg += img.data[i + 1]; sb += img.data[i + 2]; n++; });
  if (!n) return out;
  sr /= n; sg /= n; sb /= n;
  const rl = 0.299 * sr + 0.587 * sg + 0.114 * sb;
  forEll(out, cx, cy, rx, ry, (i, w) => {
    const R = img.data[i], G = img.data[i + 1], B = img.data[i + 2];
    if (skinWeight(R, G, B) < 0.25) return;
    const l = 0.299 * R + 0.587 * G + 0.114 * B;
    if (l >= rl) return;
    const k = w * amount * 0.85;
    const gain = rl / Math.max(1, l);
    out.data[i] = R + (Math.min(255, R * gain) * 0.6 + sr * 0.4 - R) * k;
    out.data[i + 1] = G + (Math.min(255, G * gain) * 0.6 + sg * 0.4 - G) * k;
    out.data[i + 2] = B + (Math.min(255, B * gain) * 0.6 + sb * 0.4 - B) * k;
  });
  return out;
}
// Dentes: tira o amarelo e clareia só o que é claro dentro da boca.
export function whitenTeeth(img, mouth, amount = 0.6) {
  const out = copyImg(img);
  // Dente é mais claro e menos saturado que a pele em volta da boca: a pele
  // do anel ao redor serve de referência, para não clarear pele nem lábio.
  const cx = mouth.x + mouth.w / 2, cy = mouth.y + mouth.h / 2;
  let sl = 0, ss = 0, n = 0;
  for (let y = Math.max(0, Math.floor(cy - mouth.h * 1.3)); y <= Math.min(img.height - 1, cy + mouth.h * 1.3); y += 2) {
    for (let x = Math.max(0, Math.floor(cx - mouth.w * 0.9)); x <= Math.min(img.width - 1, cx + mouth.w * 0.9); x += 2) {
      const e = ((x - cx) / (mouth.w * 0.9)) ** 2 + ((y - cy) / (mouth.h * 1.3)) ** 2;
      if (e < 0.55 || e > 1) continue;
      const i = (y * img.width + x) * 4;
      const [, s, l] = rgbToHsl(img.data[i], img.data[i + 1], img.data[i + 2]);
      sl += l; ss += s; n++;
    }
  }
  const skinL = n ? sl / n : 0.55, skinS = n ? ss / n : 0.4;
  forEll(out, cx, cy, mouth.w * 0.52, mouth.h * 0.6, (i, w) => {
    const R = img.data[i], G = img.data[i + 1], B = img.data[i + 2];
    const [h, s, l] = rgbToHsl(R, G, B);
    if (l < 0.42 || (s > 0.55 && (h < 25 || h > 330))) return;
    if (h > 330 || h < 15) { if (s > 0.3) return; }
    const teeth = smooth(skinL - 0.02, skinL + 0.1, l) * (1 - smooth(skinS * 0.75, skinS * 1.05, s));
    if (teeth <= 0) return;
    const k = w * amount * smooth(0.42, 0.6, l) * teeth;
    const [nr, ng, nb] = hslToRgb(h, s * (1 - 0.75 * k), clamp(l + 0.08 * k, 0, 0.97));
    out.data[i] = R + (nr - R); out.data[i + 1] = G + (ng - G); out.data[i + 2] = B + (nb - B);
  });
  return out;
}
// Lábios: muda o tom dos pixels avermelhados da boca (não os dentes).
export function lipColor(img, mouth, color, amount = 0.6) {
  const out = copyImg(img);
  const c = parseColor(color);
  if (!c) return out;
  forEll(out, mouth.x + mouth.w / 2, mouth.y + mouth.h / 2, mouth.w * 0.55, mouth.h * 0.62, (i, w) => {
    const R = img.data[i], G = img.data[i + 1], B = img.data[i + 2];
    const [h, s, l] = rgbToHsl(R, G, B);
    const lip = (h > 330 || h < 22) && s > 0.18 && l > 0.15 && l < 0.75;
    if (!lip) return;
    const k = w ** 0.6 * amount * smooth(0.18, 0.32, s);
    const [nr, ng, nb] = hslToRgb(c.h, clamp(s * 0.6 + c.s * 0.4, 0, 1), clamp(l * 0.85 + c.l * 0.15, 0, 1));
    out.data[i] = R + (nr - R) * k; out.data[i + 1] = G + (ng - G) * k; out.data[i + 2] = B + (nb - B) * k;
  });
  return out;
}
// Sobrancelhas: realça os pelos (mais escuros que a pele) e preenche falhas.
export function browDefine(img, brow, amount = 0.6) {
  const out = copyImg(img);
  let sr = 0, sg = 0, sb = 0, n = 0, dl = 255;
  forEll(img, brow.x, brow.y, brow.w / 2, brow.h / 2, (i) => {
    const l = 0.299 * img.data[i] + 0.587 * img.data[i + 1] + 0.114 * img.data[i + 2];
    if (l < dl) dl = l;
    if (skinWeight(img.data[i], img.data[i + 1], img.data[i + 2]) < 0.5) { sr += img.data[i]; sg += img.data[i + 1]; sb += img.data[i + 2]; n++; }
  });
  const hair = n ? [sr / n, sg / n, sb / n] : [70, 55, 45];
  forEll(out, brow.x, brow.y, brow.w / 2, brow.h / 2, (i, w) => {
    const R = img.data[i], G = img.data[i + 1], B = img.data[i + 2];
    const sk = skinWeight(R, G, B);
    const k = w * amount * (0.35 + 0.65 * (1 - sk));
    const t = [hair[0] * 0.8, hair[1] * 0.8, hair[2] * 0.8];
    out.data[i] = R + (Math.min(R, t[0]) - R) * k; out.data[i + 1] = G + (Math.min(G, t[1]) - G) * k; out.data[i + 2] = B + (Math.min(B, t[2]) - B) * k;
  });
  return out;
}
// Cabelo (máscara da IA): muda o tom mantendo luz e brilho.
export function hairColor(img, mask, color, amount = 0.75) {
  const out = copyImg(img);
  const c = parseColor(color);
  if (!c) return out;
  const W = img.width, H = img.height;
  const mf = blurMaskF(mask, W, H, 2);
  for (let p = 0; p < W * H; p++) {
    const k = (mf[p] / 255) * amount;
    if (k <= 0.004) continue;
    const i = p * 4;
    const [, s, l] = rgbToHsl(img.data[i], img.data[i + 1], img.data[i + 2]);
    const tl = c.achromatic ? clamp(l * 0.5 + c.l * 0.5, 0, 1) : clamp(l * 0.75 + c.l * 0.3 - 0.03, 0, 1);
    const [nr, ng, nb] = hslToRgb(c.h, c.achromatic ? 0 : clamp(Math.max(s, c.s * 0.55), 0, 1), tl);
    out.data[i] = img.data[i] + (nr - img.data[i]) * k;
    out.data[i + 1] = img.data[i + 1] + (ng - img.data[i + 1]) * k;
    out.data[i + 2] = img.data[i + 2] + (nb - img.data[i + 2]) * k;
  }
  return out;
}

// ---------- deformação (estilo "liquify") ----------
// Cada operação diz, para um pixel de saída, de onde ler na imagem original.
// Leitura bilinear; fora da região, nada muda.
function sample(img, x, y, out, i) {
  const W = img.width, H = img.height, d = img.data;
  x = clamp(x, 0, W - 1.001); y = clamp(y, 0, H - 1.001);
  const x0 = x | 0, y0 = y | 0, fx = x - x0, fy = y - y0;
  const a = (y0 * W + x0) * 4, b = a + 4, c = a + W * 4, e = c + 4;
  for (let k = 0; k < 4; k++) out[i + k] = (d[a + k] * (1 - fx) + d[b + k] * fx) * (1 - fy) + (d[c + k] * (1 - fx) + d[e + k] * fx) * fy;
}
// ops: lista de { kind, ... } aplicada como uma deformação única.
//   bloat: cx, cy, r, s (s > 0 aumenta, s < 0 diminui)
//   squeeze: cx, cy, rx, ry, s (s > 0 estreita na horizontal, s < 0 alarga)
//   stretch: cx, cy, rx, ry, ay (âncora em y), s (s > 0 alonga para longe da âncora)
//   push: x, y, dx, dy, r (arrasta)
export function warp(img, ops) {
  const W = img.width, H = img.height;
  const out = copyImg(img);
  let x0 = W, y0 = H, x1 = 0, y1 = 0;
  for (const o of ops) {
    const rx = o.rx ?? o.r, ry = o.ry ?? o.r, cx = o.cx ?? o.x, cy = o.cy ?? o.y;
    x0 = Math.min(x0, cx - rx - 2); x1 = Math.max(x1, cx + rx + 2); y0 = Math.min(y0, cy - ry - 2); y1 = Math.max(y1, cy + ry + 2);
  }
  x0 = Math.max(0, Math.floor(x0)); y0 = Math.max(0, Math.floor(y0)); x1 = Math.min(W - 1, Math.ceil(x1)); y1 = Math.min(H - 1, Math.ceil(y1));
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
    let sx = x, sy = y, moved = false;
    for (const o of ops) {
      if (o.kind === 'bloat') {
        const dx = sx - o.cx, dy = sy - o.cy, d = Math.hypot(dx, dy) / o.r;
        if (d >= 1) continue;
        const w = (1 - d * d) ** 2;
        const f = 1 - o.s * w;
        sx = o.cx + dx * f; sy = o.cy + dy * f; moved = true;
      } else if (o.kind === 'squeeze') {
        const w = ell(sx, sy, o.cx, o.cy, o.rx, o.ry);
        if (!w) continue;
        sx = o.cx + (sx - o.cx) * (1 + o.s * w); moved = true;
      } else if (o.kind === 'stretch') {
        const w = ell(sx, sy, o.cx, o.cy, o.rx, o.ry);
        if (!w) continue;
        sy = o.ay + (sy - o.ay) * (1 - o.s * w); moved = true;
      } else if (o.kind === 'push') {
        const d = Math.hypot(sx - o.x, sy - o.y) / o.r;
        if (d >= 1) continue;
        const w = (1 - d * d) ** 2;
        sx -= o.dx * w; sy -= o.dy * w; moved = true;
      }
    }
    if (moved) sample(img, sx, sy, out.data, (y * W + x) * 4);
  }
  return out;
}

// ---------- rosto estimado sem IA ----------
// Maior mancha de pele com proporção de rosto; os pontos saem das proporções
// médias de um rosto de frente.
export function guessFace(img) {
  const { width: W, height: H } = img;
  const k = Math.min(1, 320 / Math.max(W, H));
  const w = Math.max(1, Math.round(W * k)), h = Math.max(1, Math.round(H * k));
  const m = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (Math.min(H - 1, Math.round(y / k)) * W + Math.min(W - 1, Math.round(x / k))) * 4;
    m[y * w + x] = skinWeight(img.data[i], img.data[i + 1], img.data[i + 2]) > 0.5 ? 1 : 0;
  }
  const seen = new Uint8Array(w * h);
  let best = null;
  for (let p = 0; p < w * h; p++) {
    if (!m[p] || seen[p]) continue;
    const st = [p]; seen[p] = 1;
    let a = 0, mnx = w, mny = h, mxx = 0, mxy = 0;
    while (st.length) {
      const q = st.pop(); a++;
      const x = q % w, y = (q / w) | 0;
      mnx = Math.min(mnx, x); mxx = Math.max(mxx, x); mny = Math.min(mny, y); mxy = Math.max(mxy, y);
      for (const n of [q - 1, q + 1, q - w, q + w]) if (n >= 0 && n < w * h && !seen[n] && m[n] && !(n === q - 1 && x === 0) && !(n === q + 1 && x === w - 1)) { seen[n] = 1; st.push(n); }
    }
    const bw = mxx - mnx + 1, bh = mxy - mny + 1;
    if (a < w * h * 0.004) continue;
    // Rosto: mais alto que largo (o pescoço pode juntar), na metade de cima.
    const fh = Math.min(bh, bw * 1.35);
    const score = a * (bh / bw > 0.8 ? 1 : 0.5) * (mny < h * 0.6 ? 1 : 0.4);
    if (!best || score > best.score) best = { score, x: mnx / k, y: mny / k, w: bw / k, h: fh / k };
  }
  if (!best) return null;
  return faceFromBox(best);
}
// Pontos do rosto a partir da caixa (proporções médias).
// Rostos devolvidos pela IA (JSON), lidos sobre a imagem enviada: um quadrado
// de 1000 px com a foto (W x H) centralizada, então pixels e a escala 0..1000
// coincidem. Aceita também frações (0..1), caixas em outra ordem ([x0,y0,x1,y1]
// ou [x,y,w,h]) e pontos [x,y]: fica a leitura em que olhos, nariz e queixo caem
// dentro da caixa do rosto. Tudo volta em pixels da foto, dentro dela.
export function facesFromAI(text, W, H) {
  const m = String(text || '').replace(/```(json)?/g, '').match(/\{[\s\S]*\}/);
  if (!m) return null;
  let j;
  try { j = JSON.parse(m[0]); } catch { return null; }
  const list = Array.isArray(j.faces) ? j.faces : [];
  const k = 1000 / Math.max(W, H), ox = (1000 - W * k) / 2, oy = (1000 - H * k) / 2;
  const nums = [];
  const collect = (v) => { if (Array.isArray(v)) v.forEach(collect); else if (Number.isFinite(+v) && v !== null && v !== '') nums.push(Math.abs(+v)); };
  for (const f of list) for (const key of ['box_2d', 'box', 'left_eye', 'right_eye', 'nose_tip', 'nose_top', 'chin', 'mouth']) collect(f?.[key]);
  for (const b of j.people || []) collect(b);
  const mx = nums.length ? Math.max(...nums) : 0;
  const sc = mx > 0 && mx <= 1.5 ? 1000 : 1;
  const ok = (a, n) => Array.isArray(a) && a.length >= n && a.slice(0, n).every((v) => Number.isFinite(+v));
  const X = (v) => (+v * sc - ox) / k, Y = (v) => (+v * sc - oy) / k, L = (v) => (+v * sc) / k;
  const P = (a, yx) => (ok(a, 2) ? (yx ? { x: X(a[1]), y: Y(a[0]) } : { x: X(a[0]), y: Y(a[1]) }) : null);
  const boxAs = (b, fmt) => {
    let x0, y0, x1, y1;
    if (fmt === 'yxyx') [y0, x0, y1, x1] = b.map(Number);
    else if (fmt === 'xyxy') [x0, y0, x1, y1] = b.map(Number);
    else { [x0, y0] = b.map(Number); x1 = x0 + +b[2]; y1 = y0 + +b[3]; }
    const a = X(Math.min(x0, x1)), c = Y(Math.min(y0, y1));
    return { x: a, y: c, w: X(Math.max(x0, x1)) - a, h: Y(Math.max(y0, y1)) - c };
  };
  const inBox = (p, b, pad = 0.2) => p && p.x >= b.x - b.w * pad && p.x <= b.x + b.w * (1 + pad) && p.y >= b.y - b.h * pad && p.y <= b.y + b.h * (1 + pad);
  const clampBox = (b) => {
    const x0 = Math.max(0, b.x), y0 = Math.max(0, b.y), x1 = Math.min(W, b.x + b.w), y1 = Math.min(H, b.y + b.h);
    return x1 - x0 >= 4 && y1 - y0 >= 4 ? { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } : null;
  };
  const faces = [];
  let fmtUsed = 'yxyx';
  for (const f of list) {
    const raw = f?.box_2d || f?.box;
    if (!ok(raw, 4)) continue;
    let best = null;
    for (const fmt of ['yxyx', 'xyxy', 'xywh']) for (const yx of [true, false]) {
      const box = boxAs(raw, fmt);
      if (!(box.w > 2 && box.h > 2)) continue;
      const pts = [P(f.left_eye, yx), P(f.right_eye, yx), P(f.nose_tip, yx), P(f.chin, yx)].filter(Boolean);
      const ar = box.w / box.h;
      const out = Math.max(0, -box.x, -box.y, box.x + box.w - W, box.y + box.h - H) / Math.max(box.w, box.h);
      // Os pontos dentro da caixa decidem; sem eles, vale o formato pedido.
      const score = pts.filter((p) => inBox(p, box)).length * 10 + (fmt === 'yxyx' ? 3 : 0) + (yx ? 2 : 0) - (ar < 0.4 || ar > 1.8 ? 1 : 0) - Math.min(1, out);
      if (!best || score > best.score) best = { score, box, fmt, yx };
    }
    if (!best) continue;
    const box = clampBox(best.box);
    if (!box) continue;
    fmtUsed = best.fmt;
    const base = faceFromBox(box);
    const near = (p) => (inBox(p, box, 0.25) ? p : null);
    const yx = best.yx;
    const er = Number.isFinite(+f.eye_radius) && +f.eye_radius > 0 ? Math.min(box.w * 0.2, L(f.eye_radius)) : base.leftEye.r;
    const bw = Number.isFinite(+f.brow_width) && +f.brow_width > 0 ? Math.min(box.w * 0.6, L(f.brow_width)) : base.leftBrow.w;
    const nw = Number.isFinite(+f.nose_width) && +f.nose_width > 0 ? Math.min(box.w * 0.6, L(f.nose_width)) : base.nose.w;
    const le = near(P(f.left_eye, yx)), re = near(P(f.right_eye, yx));
    const lb = near(P(f.left_brow, yx)), rb = near(P(f.right_brow, yx));
    const nt = near(P(f.nose_tip, yx)), ntop = near(P(f.nose_top, yx));
    let mo = ok(f.mouth, 4) ? boxAs(f.mouth, best.fmt) : null;
    if (mo && !(mo.w > 1 && mo.h > 1 && inBox({ x: mo.x + mo.w / 2, y: mo.y + mo.h / 2 }, box, 0.1))) mo = null;
    faces.push({
      box,
      leftEye: le ? { ...le, r: er } : base.leftEye, rightEye: re ? { ...re, r: er } : base.rightEye,
      leftBrow: lb ? { ...lb, w: bw, h: bw * 0.3 } : base.leftBrow, rightBrow: rb ? { ...rb, w: bw, h: bw * 0.3 } : base.rightBrow,
      nose: nt ? { x: nt.x, y: nt.y, w: nw, top: ntop ? Math.min(ntop.y, nt.y - 2) : base.nose.top } : base.nose,
      mouth: mo || base.mouth, chin: near(P(f.chin, yx)) || base.chin, estimated: false,
    });
  }
  const people = (j.people || []).filter((b) => ok(b, 4)).map((b) => clampBox(boxAs(b, fmtUsed))).filter(Boolean);
  return { faces, people };
}

export function faceFromBox(b) {
  const { x, y, w, h } = b;
  const er = w * 0.075;
  return {
    box: { x, y, w, h },
    leftEye: { x: x + w * 0.31, y: y + h * 0.42, r: er }, rightEye: { x: x + w * 0.69, y: y + h * 0.42, r: er },
    leftBrow: { x: x + w * 0.3, y: y + h * 0.33, w: w * 0.26, h: h * 0.07 }, rightBrow: { x: x + w * 0.7, y: y + h * 0.33, w: w * 0.26, h: h * 0.07 },
    nose: { x: x + w * 0.5, y: y + h * 0.6, w: w * 0.22, top: y + h * 0.42 },
    mouth: { x: x + w * 0.3, y: y + h * 0.72, w: w * 0.4, h: h * 0.12 },
    chin: { x: x + w * 0.5, y: y + h * 0.97 },
    estimated: true,
  };
}
