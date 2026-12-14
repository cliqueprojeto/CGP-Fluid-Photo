// Motor local de separação de voz e instrumentos (Karaokê de alta precisão e "Separar").
// Funciona 100% offline no computador e no Android, preservando baixo, bateria, agudos
// e a imagem estéreo real dos instrumentos. O processamento pesado roda em segundo plano.
import { encodeWavPCM16 } from './converter.js';
import { processWhole } from './karaoke-dsp.js';

function separateInWorker(left, right, sampleRate, params, onProgress) {
  let w;
  try { w = new Worker(new URL('./karaoke-worker.js', import.meta.url), { type: 'module' }); } catch { w = null; }
  if (!w) return Promise.resolve(separateInstrumentalPCM(left, right, sampleRate, { ...params, onProgress }));
  return new Promise((resolve, reject) => {
    w.onmessage = (e) => {
      const d = e.data;
      if (d.progress !== undefined) onProgress?.(d.progress);
      else if (d.error) { w.terminate(); reject(new Error(d.error)); }
      else if (d.done) { w.terminate(); resolve(d); }
    };
    w.onerror = (err) => { w.terminate(); resolve(separateInstrumentalPCM(left, right, sampleRate, { ...params, onProgress })); err.preventDefault?.(); };
    const l = new Float32Array(left), r = new Float32Array(right);
    w.postMessage({ left: l, right: r, sampleRate, params: { karaoke: true, N: 4096, ...params } }, [l.buffer, r.buffer]);
  });
}


// Radix-2 FFT in-place (N = potência de 2)
export function fft(re, im, inverse = false) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      let tmp = re[i]; re[i] = re[j]; re[j] = tmp;
      tmp = im[i]; im[i] = im[j]; im[j] = tmp;
    }
  }
  const sign = inverse ? 1 : -1;
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (sign * 2 * Math.PI) / len;
    const wLenRe = Math.cos(ang), wLenIm = Math.sin(ang);
    const half = len >> 1;
    for (let i = 0; i < n; i += len) {
      let wRe = 1, wIm = 0;
      for (let j = 0; j < half; j++) {
        const uRe = re[i + j], uIm = im[i + j];
        const vRe = re[i + j + half] * wRe - im[i + j + half] * wIm;
        const vIm = re[i + j + half] * wIm + im[i + j + half] * wRe;
        re[i + j] = uRe + vRe;
        im[i + j] = uIm + vIm;
        re[i + j + half] = uRe - vRe;
        im[i + j + half] = uIm - vIm;
        const nextWRe = wRe * wLenRe - wIm * wLenIm;
        wIm = wRe * wLenIm + wIm * wLenRe;
        wRe = nextWRe;
      }
    }
  }
  if (inverse) {
    for (let i = 0; i < n; i++) { re[i] /= n; im[i] /= n; }
  }
}

// Separação de alta precisão: localização central + proteção de percussão e instrumentos sustentados.
export function separateInstrumentalPCM(leftIn, rightIn, sampleRate = 44100, { strength = 0.95, guide = 0, preserve = 0.5, mode = 'smart', onProgress } = {}) {
  const len = Math.min(leftIn.length, rightIn.length);
  const res = processWhole(leftIn.subarray(0, len), rightIn.subarray(0, len), sampleRate, { karaoke: true, strength, guide, preserve, mode, N: 4096 }, onProgress);
  let peak = 0;
  for (let i = 0; i < len; i++) { const a = Math.abs(res.left[i]), b = Math.abs(res.right[i]); if (a > peak) peak = a; if (b > peak) peak = b; }
  if (peak > 0.99) { const g = 0.98 / peak; for (let i = 0; i < len; i++) { res.left[i] *= g; res.right[i] *= g; } }
  return res;
}

// Pré-processamento assíncrono em blocos (não congela a interface!) retornando Instrumental + Voz em WAV.
export async function processKaraokeLocal(filePath, { strength = 0.95, guide = 0, preserve = 0.5, mode = 'smart', onProgress } = {}) {
  const bytes = await window.prisma.fs.read(filePath);
  onProgress?.(0.05);
  const AC = window.AudioContext || window.webkitAudioContext;
  const ctx = new AC();
  try {
    const ab = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
    const decoded = await ctx.decodeAudioData(ab);
    onProgress?.(0.15);
    const sr = decoded.sampleRate;
    const ch0 = decoded.getChannelData(0);
    const ch1 = decoded.numberOfChannels > 1 ? decoded.getChannelData(1) : ch0;

    const len = ch0.length;
    const res = await separateInWorker(ch0, ch1, sr, { strength, guide, preserve, mode }, (p) => onProgress?.(0.15 + p * 0.72));

    const outBuf = ctx.createBuffer(2, len, sr);
    outBuf.copyToChannel(res.left, 0);
    outBuf.copyToChannel(res.right, 1);
    const wavBytes = encodeWavPCM16(outBuf);

    const vocBuf = ctx.createBuffer(2, len, sr);
    vocBuf.copyToChannel(res.vocalsLeft, 0);
    vocBuf.copyToChannel(res.vocalsRight, 1);
    const vocalsWavBytes = encodeWavPCM16(vocBuf);

    onProgress?.(1);
    const url = URL.createObjectURL(new Blob([wavBytes], { type: 'audio/wav' }));
    const vocalsUrl = URL.createObjectURL(new Blob([vocalsWavBytes], { type: 'audio/wav' }));
    return { url, wavBytes, vocalsUrl, vocalsWavBytes, left: res.left, right: res.right, vocalsLeft: res.vocalsLeft, vocalsRight: res.vocalsRight, sampleRate: sr };
  } finally {
    ctx.close().catch(() => {});
  }
}

// Mixa Voz e Instrumental com ganhos independentes (Rebalance) e gera WAV pronto para salvar!
export function mixRebalanceWAV(instL, instR, vocL, vocR, sampleRate, instGain = 1, vocGain = 1) {
  const len = Math.min(instL.length, vocL.length);
  const outL = new Float32Array(len);
  const outR = new Float32Array(len);
  let peak = 0;
  for (let i = 0; i < len; i++) {
    const l = instL[i] * instGain + vocL[i] * vocGain;
    const r = instR[i] * instGain + vocR[i] * vocGain;
    outL[i] = l; outR[i] = r;
    const a = Math.abs(l), b = Math.abs(r);
    if (a > peak) peak = a;
    if (b > peak) peak = b;
  }
  if (peak > 0.98) {
    const g = 0.96 / peak;
    for (let i = 0; i < len; i++) { outL[i] *= g; outR[i] *= g; }
  }
  const fakeBuf = {
    numberOfChannels: 2,
    sampleRate,
    length: len,
    getChannelData: (ch) => (ch === 0 ? outL : outR),
  };
  return encodeWavPCM16(fakeBuf);
}
