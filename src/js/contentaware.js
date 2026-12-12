// Preenchimento sensível ao conteúdo: reconstrói a área marcada com trechos
// (patches) copiados da própria foto, da escala mais grossa para a mais fina.
// É a completação de imagem por votação de trechos (Wexler, Shechtman e Irani)
// com a busca aproximada PatchMatch (Barnes et al.). Não usa IA nem rede: roda
// no worker de pixels e serve tanto sem chave de nuvem quanto por escolha.

const clampI = (v, a, b) => (v < a ? a : v > b ? b : v);

// Dilatação quadrada (raio r) de uma máscara 0/1, separável.
function dilate(m, w, h, r) {
  const tmp = new Uint8Array(w * h), out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    let last = -1e9;
    for (let x = 0; x < w; x++) { if (m[y * w + x]) last = x; tmp[y * w + x] = x - last <= r ? 1 : 0; }
    last = 1e9;
    for (let x = w - 1; x >= 0; x--) { if (m[y * w + x]) last = x; if (last - x <= r) tmp[y * w + x] = 1; }
  }
  for (let x = 0; x < w; x++) {
    let last = -1e9;
    for (let y = 0; y < h; y++) { if (tmp[y * w + x]) last = y; out[y * w + x] = y - last <= r ? 1 : 0; }
    last = 1e9;
    for (let y = h - 1; y >= 0; y--) { if (tmp[y * w + x]) last = y; if (last - y <= r) out[y * w + x] = 1; }
  }
  return out;
}

// Primeira estimativa no nível mais grosso: "descasca" o buraco de fora para dentro.
function onionFill(col, hole, w, h) {
  const known = Uint8Array.from(hole, (v) => (v ? 0 : 1));
  let front = [];
  for (let p = 0; p < w * h; p++) if (!known[p]) front.push(p);
  for (let guard = 0; front.length && guard < w + h; guard++) {
    const next = [], done = [];
    for (const p of front) {
      const x = p % w, y = (p / w) | 0;
      let r = 0, g = 0, b = 0, n = 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const xx = x + dx, yy = y + dy;
        if ((dx || dy) && xx >= 0 && yy >= 0 && xx < w && yy < h && known[yy * w + xx]) { const q = (yy * w + xx) * 3; r += col[q]; g += col[q + 1]; b += col[q + 2]; n++; }
      }
      if (n) { col[p * 3] = r / n; col[p * 3 + 1] = g / n; col[p * 3 + 2] = b / n; done.push(p); } else next.push(p);
    }
    for (const p of done) known[p] = 1;
    front = next;
  }
}

// Distância (em pixels, 8 vizinhos) de cada pixel do buraco ao conhecido.
function holeConfidence(hole, w, h, gamma) {
  const conf = new Float32Array(w * h);
  let front = [];
  for (let p = 0; p < w * h; p++) if (!hole[p]) conf[p] = 1;
  const seen = Uint8Array.from(hole, (v) => (v ? 0 : 1));
  for (let p = 0; p < w * h; p++) {
    if (!hole[p]) continue;
    const x = p % w, y = (p / w) | 0;
    if ((x > 0 && !hole[p - 1]) || (x < w - 1 && !hole[p + 1]) || (y > 0 && !hole[p - w]) || (y < h - 1 && !hole[p + w])) { front.push(p); seen[p] = 1; }
  }
  for (let d = 1; front.length; d++) {
    const k = gamma ** -d;
    const next = [];
    for (const p of front) {
      conf[p] = k;
      const x = p % w, y = (p / w) | 0;
      for (const q of [x > 0 ? p - 1 : -1, x < w - 1 ? p + 1 : -1, y > 0 ? p - w : -1, y < h - 1 ? p + w : -1]) if (q >= 0 && !seen[q]) { seen[q] = 1; next.push(q); }
    }
    front = next;
  }
  return conf;
}

export function contentAwareFill(img, mask, { patch = 7, seed = 7, iterations = 8, gamma = 1.3, band = 0.6, centerLevels = 1 } = {}) {
  const W = img.width, H = img.height;
  const R = patch >> 1, PW = patch * 3;
  let st = seed >>> 0 || 1;
  const rnd = () => { st ^= st << 13; st ^= st >>> 17; st ^= st << 5; return (st >>> 0) / 4294967296; };

  // Nível 0 e pirâmide. No nível grosso, um pixel é buraco se qualquer filho for.
  const col0 = new Float32Array(W * H * 3), hole0 = new Uint8Array(W * H);
  let holeCount = 0;
  for (let p = 0; p < W * H; p++) {
    col0[p * 3] = img.data[p * 4]; col0[p * 3 + 1] = img.data[p * 4 + 1]; col0[p * 3 + 2] = img.data[p * 4 + 2];
    if (mask[p] > 20) { hole0[p] = 1; holeCount++; }
  }
  const out = new Uint8ClampedArray(img.data);
  if (!holeCount) return { width: W, height: H, data: out };
  // Fontes só numa faixa ao redor do buraco: o que está longe (céu, outro
  // objeto) não tem nada a ver com o que falta e vira remendo estranho.
  let bx0 = W, by0 = H, bx1 = 0, by1 = 0;
  for (let p = 0; p < W * H; p++) if (hole0[p]) { const x = p % W, y = (p / W) | 0; if (x < bx0) bx0 = x; if (x > bx1) bx1 = x; if (y < by0) by0 = y; if (y > by1) by1 = y; }
  const reach = Math.max(bx1 - bx0, by1 - by0) * band + patch * 2;
  const levels = [{ w: W, h: H, col: col0, hole: hole0 }];
  for (;;) {
    const L = levels[levels.length - 1];
    if (Math.min(L.w, L.h) < patch * 6 || levels.length > 9) break;
    const nw = L.w >> 1, nh = L.h >> 1;
    const col = new Float32Array(nw * nh * 3), hole = new Uint8Array(nw * nh);
    let holes = 0;
    for (let y = 0; y < nh; y++) for (let x = 0; x < nw; x++) {
      let r = 0, g = 0, b = 0, n = 0, any = 0;
      for (let k = 0; k < 4; k++) {
        const p = (2 * y + (k >> 1)) * L.w + 2 * x + (k & 1);
        if (L.hole[p]) { any = 1; continue; }
        r += L.col[p * 3]; g += L.col[p * 3 + 1]; b += L.col[p * 3 + 2]; n++;
      }
      const q = y * nw + x;
      if (any) { hole[q] = 1; holes++; }
      if (n) { col[q * 3] = r / n; col[q * 3 + 1] = g / n; col[q * 3 + 2] = b / n; }
    }
    // Buraco grande demais para a escala: não há de onde copiar.
    if (holes > nw * nh * 0.6) break;
    levels.push({ w: nw, h: nh, col, hole });
  }

  let prev = null; // NNF do nível anterior, como mapa: pixel alvo → pixel fonte
  for (let li = levels.length - 1; li >= 0; li--) {
    const { w, h, col, hole } = levels[li];
    const coarsest = li === levels.length - 1;
    const dil = dilate(hole, w, h, R);
    // Fontes: trechos inteiros fora do buraco; alvos: trechos que tocam o buraco.
    const valid = new Uint8Array(w * h);
    const srcList = [];
    const sc = w / W;
    const fx0 = (bx0 - reach) * sc, fy0 = (by0 - reach) * sc, fx1 = (bx1 + reach) * sc, fy1 = (by1 + reach) * sc;
    for (let y = R; y < h - R; y++) for (let x = R; x < w - R; x++) { const p = y * w + x; if (!dil[p] && x >= fx0 && x <= fx1 && y >= fy0 && y <= fy1) { valid[p] = 1; srcList.push(p); } }
    if (srcList.length < 64) for (let y = R; y < h - R; y++) for (let x = R; x < w - R; x++) { const p = y * w + x; if (!dil[p] && !valid[p]) { valid[p] = 1; srcList.push(p); } }
    if (!srcList.length) for (let y = R; y < h - R; y++) for (let x = R; x < w - R; x++) { const p = y * w + x; if (!hole[p]) { valid[p] = 1; srcList.push(p); } }
    if (!srcList.length) { if (coarsest) onionFill(col, hole, w, h); continue; }
    const tList = [];
    const tIndex = new Int32Array(w * h).fill(-1);
    for (let y = R; y < h - R; y++) for (let x = R; x < w - R; x++) { const p = y * w + x; if (dil[p]) { tIndex[p] = tList.length; tList.push(p); } }
    const nT = tList.length;
    const nnf = new Int32Array(nT), nnd = new Float32Array(nT);
    // Confiança: 1 fora do buraco, caindo com a distância à borda (γ^-d). Os
    // trechos que tocam a parte conhecida mandam mais na votação, e a estrutura
    // entra de fora para dentro.
    const conf = holeConfidence(hole, w, h, gamma);
    const tconf = new Float32Array(nT);
    for (let i = 0; i < nT; i++) {
      const tc = tList[i];
      let sum = 0;
      for (let dy = -R; dy <= R; dy++) for (let dx = -R; dx <= R; dx++) sum += conf[tc + dy * w + dx];
      tconf[i] = sum / (patch * patch);
    }
    const randomSrc = () => srcList[(rnd() * srcList.length) | 0];

    const dist = (tc, sc, best) => {
      let d = 0;
      for (let dy = -R; dy <= R; dy++) {
        let tp = (tc + dy * w - R) * 3, sp = (sc + dy * w - R) * 3;
        for (let k = 0; k < PW; k++, tp++, sp++) { const e = col[tp] - col[sp]; d += e * e; }
        if (d >= best) return d;
      }
      return d;
    };

    const vote = (sharp) => {
      // Peso de cada trecho pela semelhança: σ² no percentil das distâncias atuais.
      const sample = [];
      for (let i = 0; i < Math.min(nT, 3000); i++) sample.push(nnd[(rnd() * nT) | 0]);
      sample.sort((a, b) => a - b);
      const s2 = Math.max(1, sample[Math.floor(sample.length * (sharp ? 0.5 : 0.75))] || 1);
      const acc = new Float32Array(w * h * 3), wacc = new Float32Array(w * h);
      for (let i = 0; i < nT; i++) {
        const tc = tList[i], sc = nnf[i];
        const wt = (Math.exp(-nnd[i] / (2 * s2)) + 1e-6) * tconf[i];
        for (let dy = -R; dy <= R; dy++) for (let dx = -R; dx <= R; dx++) {
          const q = tc + dy * w + dx;
          if (!hole[q]) continue;
          const sp = (sc + dy * w + dx) * 3;
          acc[q * 3] += col[sp] * wt; acc[q * 3 + 1] += col[sp + 1] * wt; acc[q * 3 + 2] += col[sp + 2] * wt; wacc[q] += wt;
        }
      }
      for (let q = 0; q < w * h; q++) if (hole[q] && wacc[q] > 0) { col[q * 3] = acc[q * 3] / wacc[q]; col[q * 3 + 1] = acc[q * 3 + 1] / wacc[q]; col[q * 3 + 2] = acc[q * 3 + 2] / wacc[q]; }
    };
    const centerCopy = () => {
      for (let i = 0; i < nT; i++) {
        const q = tList[i];
        if (!hole[q]) continue;
        const sp = nnf[i] * 3;
        col[q * 3] = col[sp]; col[q * 3 + 1] = col[sp + 1]; col[q * 3 + 2] = col[sp + 2];
      }
    };
    const rescore = () => { for (let i = 0; i < nT; i++) nnd[i] = dist(tList[i], nnf[i], Infinity); };

    // Inicialização: aleatória no nível grosso, ampliada do nível anterior nos outros.
    if (coarsest || !prev) {
      onionFill(col, hole, w, h);
      for (let i = 0; i < nT; i++) nnf[i] = randomSrc();
      rescore();
    } else {
      const { map, w: pw, h: ph } = prev;
      for (let i = 0; i < nT; i++) {
        const p = tList[i], x = p % w, y = (p / w) | 0;
        const c = map[Math.min(ph - 1, y >> 1) * pw + Math.min(pw - 1, x >> 1)];
        let s = -1;
        if (c >= 0) {
          const sx = clampI(2 * (c % pw) + (x & 1), R, w - 1 - R), sy = clampI(2 * ((c / pw) | 0) + (y & 1), R, h - 1 - R);
          if (valid[sy * w + sx]) s = sy * w + sx;
        }
        nnf[i] = s >= 0 ? s : randomSrc();
      }
      vote(false);
      rescore();
    }

    const iters = coarsest ? iterations + 2 : Math.max(2, iterations - 2 * (levels.length - 1 - li));
    for (let it = 0; it < iters; it++) {
      for (let pass = 0; pass < 2; pass++) {
        const fwd = pass === 0;
        const step = fwd ? 1 : -1;
        for (let k = fwd ? 0 : nT - 1; fwd ? k < nT : k >= 0; k += step) {
          const tc = tList[k];
          let best = nnf[k], bd = nnd[k];
          // Propagação: o vizinho já resolvido sugere a fonte deslocada.
          for (const off of [step, step * w]) {
            const ni = tIndex[tc - off];
            if (ni < 0 || ni === undefined) continue;
            const cand = nnf[ni] + off;
            if (cand < 0 || cand >= w * h || !valid[cand] || cand === best) continue;
            const d = dist(tc, cand, bd);
            if (d < bd) { bd = d; best = cand; }
          }
          // Busca aleatória em janelas cada vez menores ao redor da melhor fonte.
          const bx = best % w, by = (best / w) | 0;
          for (let rad = Math.max(w, h); rad >= 1; rad >>= 1) {
            const sx = clampI(bx + Math.round((rnd() * 2 - 1) * rad), R, w - 1 - R);
            const sy = clampI(by + Math.round((rnd() * 2 - 1) * rad), R, h - 1 - R);
            const cand = sy * w + sx;
            if (!valid[cand] || cand === best) continue;
            const d = dist(tc, cand, bd);
            if (d < bd) { bd = d; best = cand; }
          }
          nnf[k] = best; nnd[k] = bd;
        }
      }
      // Nas escalas finas, a última rodada copia o pixel central do melhor
      // trecho em vez da média: a textura fica nítida, sem o borrão da votação.
      if (li <= centerLevels - 1 && it === iters - 1) centerCopy(); else vote(li === 0 && it === iters - 1);
      rescore();
    }
    const map = new Int32Array(w * h).fill(-1);
    for (let i = 0; i < nT; i++) map[tList[i]] = nnf[i];
    prev = { map, w, h };
  }

  const fin = levels[0].col;
  for (let p = 0; p < W * H; p++) {
    if (!hole0[p]) continue;
    out[p * 4] = fin[p * 3]; out[p * 4 + 1] = fin[p * 3 + 1]; out[p * 4 + 2] = fin[p * 3 + 2];
    out[p * 4 + 3] = 255;
  }
  return { width: W, height: H, data: out };
}
