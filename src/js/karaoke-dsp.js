// Núcleo de processamento do Karaokê de precisão (usado em tempo real e no modo de alta precisão).
//
// Como funciona, quadro a quadro (STFT com janela Hann e 75% de sobreposição):
//  1. Localização no panorama: em cada faixa de frequência compara-se o canal esquerdo e o direito
//     (semelhança de amplitude + coerência de fase). Só o que está no centro exato — onde a voz
//     principal costuma ser mixada — é candidato a remoção. Instrumentos abertos no estéreo ficam intactos.
//  2. Proteção de percussão: separação harmônico/percussivo por medianas (no tempo e na frequência).
//     Golpes de bateria (bumbo, caixa, pratos), mesmo centralizados, são preservados.
//  3. Proteção de instrumentos sustentados: notas estáveis por muito tempo (teclados, baixos, pads)
//     recebem remoção menor; a voz, que oscila (vibrato, consoantes), continua sendo retirada.
//  4. Faixa útil: abaixo de ~120 Hz (baixo e bumbo) nada é tocado; acima de ~9 kHz a remoção diminui.
//  5. Suavização da máscara no tempo e na frequência para evitar o som "metálico".
// Também faz a mudança de tom (vocoder de fase) sem alterar o andamento.

export function fftInPlace(re, im, inverse = false) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      let t = re[i]; re[i] = re[j]; re[j] = t;
      t = im[i]; im[i] = im[j]; im[j] = t;
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (2 * Math.PI / len) * (inverse ? 1 : -1);
    const wr = Math.cos(ang), wi = Math.sin(ang);
    const half = len >> 1;
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let j = 0; j < half; j++) {
        const a = i + j, b = a + half;
        const xr = re[b] * cr - im[b] * ci;
        const xi = re[b] * ci + im[b] * cr;
        re[b] = re[a] - xr; im[b] = im[a] - xi;
        re[a] += xr; im[a] += xi;
        const ncr = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = ncr;
      }
    }
  }
  if (inverse) for (let i = 0; i < n; i++) { re[i] /= n; im[i] /= n; }
}

function median(arr, n, tmp) {
  for (let i = 0; i < n; i++) {
    const v = arr[i];
    let j = i - 1;
    while (j >= 0 && tmp[j] > v) { tmp[j + 1] = tmp[j]; j--; }
    tmp[j + 1] = v;
  }
  return n & 1 ? tmp[n >> 1] : 0.5 * (tmp[(n >> 1) - 1] + tmp[n >> 1]);
}

const TWO_PI = Math.PI * 2;
// Ajuste fino calibrado com voz centralizada + reverberação estéreo + bateria central.
const TUNE = { est: 2, mp: 0.5, nb: 1.5, nk: 3, sk: 0.25, pb: 0.35, pk: 0.4, ts: 0.2 };
// Modo "Máxima": tudo o que é comum aos dois lados sai, sem proteções (instrumentos abertos ficam).
const TUNE_MAX = { est: 1, cp: 1, mp: 0.3, sk: 0, pb: 0, pk: 0, ts: 0.1 };

export class KaraokeDSP {
  constructor({ sampleRate = 44100, N = 2048 } = {}) {
    this.sr = sampleRate;
    this.N = N;
    this.hop = N >> 2;
    this.half = N >> 1;
    this.latency = N - this.hop;
    this.delay = N; // atraso real entrada→saída, em amostras
    this.params = { karaoke: true, strength: 0.95, guide: 0, preserve: 0.5, semitones: 0 };
    const N1 = this.half + 1;
    this.win = new Float32Array(N);
    for (let i = 0; i < N; i++) this.win[i] = 0.5 * (1 - Math.cos((TWO_PI * i) / N));
    this.inL = new Float32Array(N); this.inR = new Float32Array(N);
    this.outL = new Float32Array(N); this.outR = new Float32Array(N);
    this.accL = new Float32Array(2 * N); this.accR = new Float32Array(2 * N);
    this.rover = this.latency;
    this.lRe = new Float32Array(N); this.lIm = new Float32Array(N);
    this.rRe = new Float32Array(N); this.rIm = new Float32Array(N);
    this.mag = new Float32Array(N1);
    this.T = 9;
    this.hist = Array.from({ length: this.T }, () => new Float32Array(N1));
    this.histPos = 0;
    this.histFill = 0;
    this.ema = new Float32Array(N1);
    this.prevMask = new Float32Array(N1);
    this.mask = new Float32Array(N1);
    this.tmpA = new Float32Array(32); this.tmpB = new Float32Array(32);
    this.colBuf = new Float32Array(32);
    // Vocoder de fase (mudança de tom), por canal
    this.pv = [0, 1].map(() => ({ last: new Float32Array(N1), sum: new Float32Array(N1), mag: new Float32Array(N1), freq: new Float32Array(N1), sMag: new Float32Array(N1), sFreq: new Float32Array(N1) }));
    this.bandW = new Float32Array(N1);
    this.computeBand();
  }

  setParams(p) {
    Object.assign(this.params, p || {});
  }

  computeBand() {
    const binHz = this.sr / this.N;
    for (let k = 0; k <= this.half; k++) {
      const f = k * binHz;
      let w;
      if (f < 120) w = 0;
      else if (f < 220) w = (f - 120) / 100;
      else if (f < 9000) w = 1;
      else if (f < 15000) w = 1 - 0.75 * ((f - 9000) / 6000);
      else w = 0.25;
      this.bandW[k] = w;
    }
  }

  // Processa blocos de qualquer tamanho. inR pode ser igual a inL (mono).
  process(inL, inR, outL, outR) {
    const { N, hop, latency } = this;
    const n = inL.length;
    for (let i = 0; i < n; i++) {
      const r = this.rover;
      this.inL[r] = inL[i];
      this.inR[r] = inR[i];
      outL[i] = this.outL[r - latency];
      outR[i] = this.outR[r - latency];
      this.rover++;
      if (this.rover >= N) {
        this.rover = latency;
        this.frame();
        for (let k = 0; k < latency; k++) { this.inL[k] = this.inL[k + hop]; this.inR[k] = this.inR[k + hop]; }
      }
    }
  }

  frame() {
    const { N, hop, half, win, lRe, lIm, rRe, rIm } = this;
    for (let i = 0; i < N; i++) {
      lRe[i] = this.inL[i] * win[i]; lIm[i] = 0;
      rRe[i] = this.inR[i] * win[i]; rIm[i] = 0;
    }
    fftInPlace(lRe, lIm, false);
    fftInPlace(rRe, rIm, false);
    const p = this.params;
    if (p.karaoke && p.strength > 0) this.applyKaraoke();
    if (p.semitones) {
      this.pitchShift(lRe, lIm, this.pv[0]);
      this.pitchShift(rRe, rIm, this.pv[1]);
    }
    for (let k = 1; k < half; k++) {
      lRe[N - k] = lRe[k]; lIm[N - k] = -lIm[k];
      rRe[N - k] = rRe[k]; rIm[N - k] = -rIm[k];
    }
    lIm[0] = rIm[0] = lIm[half] = rIm[half] = 0;
    fftInPlace(lRe, lIm, true);
    fftInPlace(rRe, rIm, true);
    const norm = 1 / 1.5;
    for (let i = 0; i < N; i++) {
      const w = win[i] * norm;
      this.accL[i] += lRe[i] * w;
      this.accR[i] += rRe[i] * w;
    }
    for (let i = 0; i < hop; i++) { this.outL[i] = this.accL[i]; this.outR[i] = this.accR[i]; }
    this.accL.copyWithin(0, hop, hop + N); this.accL.fill(0, N);
    this.accR.copyWithin(0, hop, hop + N); this.accR.fill(0, N);
  }

  applyKaraoke() {
    const { half, lRe, lIm, rRe, rIm, mag, hist, T, mask, prevMask, bandW } = this;
    const p = this.params;
    const amount = Math.max(0, Math.min(1, p.strength)) * (1 - Math.max(0, Math.min(1, p.guide)));
    const preserve = Math.max(0, Math.min(1, p.preserve));
    const maxMode = p.mode === 'max';
    const T_ = { ...TUNE, ...(maxMode ? TUNE_MAX : null), ...(p.tune || {}) };
    const narrow = (T_.nb ?? 3) + (T_.nk ?? 6) * preserve;
    const statW = (T_.sk ?? 0.6) * preserve;
    const percW = (T_.pb ?? 0.5) + (T_.pk ?? 0.5) * preserve;
    const tsm = T_.ts ?? 0.35;
    for (let k = 0; k <= half; k++) {
      const ml = Math.hypot(lRe[k], lIm[k]), mr = Math.hypot(rRe[k], rIm[k]);
      mag[k] = 0.5 * (ml + mr);
    }
    // Histórico para a mediana no tempo (componente harmônica). Usa o espectro "dilatado"
    // (máximo de ±2 faixas vizinhas) para que vibrato e glissando da voz continuem harmônicos.
    const dil = hist[this.histPos];
    for (let k = 0; k <= half; k++) {
      let m = mag[k];
      if (k > 0 && mag[k - 1] > m) m = mag[k - 1];
      if (k > 1 && mag[k - 2] > m) m = mag[k - 2];
      if (k < half && mag[k + 1] > m) m = mag[k + 1];
      if (k < half - 1 && mag[k + 2] > m) m = mag[k + 2];
      dil[k] = m;
    }
    this.histPos = (this.histPos + 1) % T;
    if (this.histFill < T) this.histFill++;
    const nT = this.histFill;
    const col = this.colBuf;
    const R = 8;
    for (let k = 0; k <= half; k++) {
      const w = bandW[k];
      if (w <= 0) { mask[k] = 0; continue; }
      const lr = lRe[k], li = lIm[k], rr = rRe[k], ri = rIm[k];
      const pl = lr * lr + li * li, pr = rr * rr + ri * ri;
      if (pl + pr < 1e-14) { mask[k] = 0; continue; }
      const cross = lr * rr + li * ri; // Re(L·R*)
      const crossIm = li * rr - lr * ri;
      const absCross = Math.sqrt(cross * cross + crossIm * crossIm);
      const sim = (2 * absCross) / (pl + pr + 1e-20); // 1 = mesma amplitude nos dois lados
      const coh = absCross > 0 ? Math.max(0, cross / absCross) : 0; // 1 = mesma fase
      let center;
      if (T_.est) {
        // Estimativa da componente comum: o lado mais fraco limita o que pode estar no centro.
        const ml = Math.sqrt(pl), mr = Math.sqrt(pr);
        const sr_ = lr + rr, si_ = li + ri;
        const mm = 0.5 * Math.sqrt(sr_ * sr_ + si_ * si_) + 1e-20;
        center = Math.min(1, Math.min(ml, mr) / mm) * Math.pow(coh, T_.cp ?? 2);
        if (T_.est === 2) center = Math.max(center, Math.pow(sim * coh, narrow));
      } else center = Math.pow(sim * coh, narrow);
      // Harmônico (mediana no tempo) x percussivo (mediana na frequência)
      for (let t = 0; t < nT; t++) col[t] = hist[t][k];
      const H = median(col, nT, this.tmpA);
      const k0 = Math.max(0, k - R), k1 = Math.min(half, k + R);
      let c = 0;
      for (let j = k0; j <= k1; j++) col[c++] = mag[j];
      const P = median(col, c, this.tmpB);
      let perc = (P * P) / (P * P + H * H + 1e-20);
      perc *= perc;
      // Estabilidade de longo prazo (notas sustentadas de instrumentos)
      const e = this.ema[k] = this.ema[k] * 0.985 + mag[k] * 0.015;
      const stat = 1 - Math.min(1, Math.abs(mag[k] - e) / (mag[k] + e + 1e-12));
      center *= (1 - percW * perc) * (1 - statW * stat * stat);
      mask[k] = center * w;
    }
    // Suavização em frequência (3 pontos) e no tempo
    let prev = mask[0];
    for (let k = 1; k < half; k++) {
      const cur = mask[k];
      mask[k] = 0.25 * prev + 0.5 * cur + 0.25 * mask[k + 1];
      prev = cur;
    }
    for (let k = 0; k <= half; k++) {
      const m = (1 - tsm) * mask[k] + tsm * prevMask[k];
      prevMask[k] = mask[k];
      const g = Math.min(0.995, amount * (T_.mp ? Math.pow(m, T_.mp) : m));
      if (g <= 0) continue;
      const cRe = 0.5 * (lRe[k] + rRe[k]) * g, cIm = 0.5 * (lIm[k] + rIm[k]) * g;
      lRe[k] -= cRe; lIm[k] -= cIm;
      rRe[k] -= cRe; rIm[k] -= cIm;
    }
  }

  pitchShift(re, im, st) {
    const { half, hop, N } = this;
    const ratio = Math.pow(2, this.params.semitones / 12);
    const osamp = N / hop;
    const expct = (TWO_PI * hop) / N;
    st.sMag.fill(0); st.sFreq.fill(0);
    for (let k = 0; k <= half; k++) {
      const m = Math.hypot(re[k], im[k]);
      const ph = Math.atan2(im[k], re[k]);
      let tmp = ph - st.last[k];
      st.last[k] = ph;
      tmp -= k * expct;
      let qpd = Math.trunc(tmp / Math.PI);
      if (qpd >= 0) qpd += qpd & 1; else qpd -= qpd & 1;
      tmp -= Math.PI * qpd;
      tmp = (osamp * tmp) / TWO_PI;
      st.mag[k] = m;
      st.freq[k] = k + tmp;
    }
    for (let k = 0; k <= half; k++) {
      const idx = Math.round(k * ratio);
      if (idx > half) break;
      st.sMag[idx] += st.mag[k];
      st.sFreq[idx] = st.freq[k] * ratio;
    }
    for (let k = 0; k <= half; k++) {
      let tmp = st.sFreq[k] - k;
      tmp = (TWO_PI * tmp) / osamp + k * expct;
      st.sum[k] += tmp;
      const ph = st.sum[k];
      re[k] = st.sMag[k] * Math.cos(ph);
      im[k] = st.sMag[k] * Math.sin(ph);
    }
  }
}

// Processa um áudio inteiro (modo de alta precisão). Devolve instrumental e voz alinhados.
export function processWhole(left, right, sampleRate, params = {}, onProgress) {
  const N = params.N || 4096;
  const dsp = new KaraokeDSP({ sampleRate, N });
  dsp.setParams({ ...params, semitones: 0 });
  const len = left.length;
  const lat = dsp.delay;
  const outL = new Float32Array(len), outR = new Float32Array(len);
  const B = 8192;
  const bufL = new Float32Array(B), bufR = new Float32Array(B);
  const oL = new Float32Array(B), oR = new Float32Array(B);
  let written = -lat;
  for (let pos = 0; pos < len + lat; pos += B) {
    const n = Math.min(B, len + lat - pos);
    for (let i = 0; i < n; i++) {
      const idx = pos + i;
      bufL[i] = idx < len ? left[idx] : 0;
      bufR[i] = idx < len ? right[idx] : 0;
    }
    dsp.process(bufL.subarray(0, n), bufR.subarray(0, n), oL.subarray(0, n), oR.subarray(0, n));
    for (let i = 0; i < n; i++, written++) {
      if (written >= 0 && written < len) { outL[written] = oL[i]; outR[written] = oR[i]; }
    }
    if (onProgress && ((pos / B) & 15) === 0) onProgress(Math.min(0.99, pos / (len + lat)));
  }
  const vocL = new Float32Array(len), vocR = new Float32Array(len);
  for (let i = 0; i < len; i++) { vocL[i] = left[i] - outL[i]; vocR[i] = right[i] - outR[i]; }
  onProgress?.(1);
  return { left: outL, right: outR, vocalsLeft: vocL, vocalsRight: vocR, sampleRate };
}
