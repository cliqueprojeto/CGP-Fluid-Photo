// Análise de som para o Editor de Filmes (tudo no aparelho):
//  • envelope de volume e de fala (para abaixar a música só quando alguém fala);
//  • trechos de silêncio (para silenciar ou cortar pausas);
//  • batidas da música (cortes no ritmo);
//  • sincronia automática entre um áudio gravado à parte e o som do vídeo;
//  • energia visual de um vídeo (melhores momentos e acompanhar o assunto).
const RATE = 100; // quadros de análise por segundo
const SR = 8000;  // taxa usada para analisar (suficiente para fala e ritmo)
const cache = new Map();
let queue = Promise.resolve();

const P = () => window.prisma;

// Som mono a 8 kHz: no computador vem pronto do processo principal; no celular, pelo navegador.
async function pcmOf(path) {
  if (P()?.audio?.pcm) {
    try {
      const r = await P().audio.pcm(path, SR);
      const bytes = r?.data || r;
      if (bytes && bytes.byteLength > 16) {
        const buf = bytes.buffer ? bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) : bytes;
        const i16 = new Int16Array(buf, 0, Math.floor(buf.byteLength / 2));
        const f = new Float32Array(i16.length);
        for (let i = 0; i < i16.length; i++) f[i] = i16[i] / 32768;
        return f;
      }
    } catch { /* tenta pelo navegador */ }
  }
  const res = await fetch(P().mediaURL(path));
  const size = Number(res.headers.get('content-length')) || 0;
  if (size > 900 * 1024 * 1024) throw new Error('too-big');
  const ab = await res.arrayBuffer();
  const ctx = new OfflineAudioContext(1, 1, SR);
  const audio = await ctx.decodeAudioData(ab);
  const n = audio.length, ch = audio.numberOfChannels;
  const out = new Float32Array(n);
  for (let c = 0; c < ch; c++) { const d = audio.getChannelData(c); for (let i = 0; i < n; i++) out[i] += d[i] / ch; }
  return out;
}

function percentile(arr, q) {
  const a = Float32Array.from(arr).sort();
  return a.length ? a[Math.min(a.length - 1, Math.floor(q * a.length))] : 0;
}

function analyzePcm(x) {
  const hop = SR / RATE;
  const n = Math.floor(x.length / hop);
  const db = new Float32Array(n), sdb = new Float32Array(n);
  // filtro simples para a faixa da voz (~250 Hz a ~3.4 kHz)
  let hpY = 0, hpX = 0, lp = 0;
  const aH = Math.exp(-2 * Math.PI * 250 / SR), aL = 1 - Math.exp(-2 * Math.PI * 3400 / SR);
  for (let f = 0; f < n; f++) {
    let e = 0, es = 0;
    for (let i = f * hop, end = i + hop; i < end; i++) {
      const v = x[i];
      e += v * v;
      hpY = aH * (hpY + v - hpX); hpX = v;
      lp += aL * (hpY - lp);
      es += lp * lp;
    }
    db[f] = 10 * Math.log10(e / hop + 1e-10);
    sdb[f] = 10 * Math.log10(es / hop + 1e-10);
  }
  const floor = percentile(db, 0.1);
  const peak = percentile(db, 0.98);
  const sFloor = percentile(sdb, 0.1), sPeak = percentile(sdb, 0.98);
  // atividade (0..1): volume acima do ruído de fundo, com retenção para não "picotar"
  const act = new Float32Array(n), speech = new Float32Array(n);
  const thr = Math.max(floor + 10, peak - 30, -72), sThr = Math.max(sFloor + 10, sPeak - 30, -72);
  for (let f = 0; f < n; f++) {
    act[f] = Math.max(0, Math.min(1, (db[f] - thr) / 6 + 0.5));
    // fala: energia na faixa da voz forte em relação ao total
    const ratio = sdb[f] - db[f];
    speech[f] = sdb[f] > sThr && ratio > -9 ? Math.max(0, Math.min(1, (sdb[f] - sThr) / 6)) : 0;
  }
  const smooth = (a, attack, release, hold) => {
    const o = new Float32Array(a.length);
    let v = 0, h = 0;
    for (let i = 0; i < a.length; i++) {
      if (a[i] >= v) { v += (a[i] - v) * attack; h = hold; } else if (h > 0) h--; else v += (a[i] - v) * release;
      o[i] = v;
    }
    return o;
  };
  // onset: subida de energia (para batidas e sincronia)
  const onset = new Float32Array(n);
  for (let f = 1; f < n; f++) onset[f] = Math.max(0, db[f] - db[f - 1]);
  for (let f = n - 2; f > 0; f--) onset[f] = 0.5 * onset[f] + 0.25 * (onset[f - 1] + onset[f + 1]);
  return {
    rate: RATE, dur: x.length / SR, db, floor, peak,
    activity: smooth(act, 0.5, 0.08, 30),
    speech: smooth(speech, 0.35, 0.06, 35),
    onset,
    wave: waveOf(x),
  };
}

// Pico por pedaço, para desenhar a forma de onda (até 4000 colunas).
function waveOf(x) {
  const cols = Math.min(4000, Math.max(50, Math.floor(x.length / 80)));
  const step = x.length / cols;
  const w = new Float32Array(cols);
  for (let c = 0; c < cols; c++) {
    let m = 0;
    for (let i = Math.floor(c * step), e = Math.floor((c + 1) * step); i < e; i++) { const v = Math.abs(x[i]); if (v > m) m = v; }
    w[c] = m;
  }
  let mx = 0; for (const v of w) if (v > mx) mx = v;
  if (mx > 0) for (let c = 0; c < cols; c++) w[c] /= mx;
  return w;
}

/** Análise (em cache) do som de um arquivo de áudio ou vídeo. */
export function analyze(path) {
  if (!path) return Promise.reject(new Error('no-path'));
  if (!cache.has(path)) {
    // uma análise por vez (evita abrir dezenas de arquivos ao mesmo tempo)
    const pr = queue.then(() => pcmOf(path)).then(analyzePcm);
    queue = pr.catch(() => {});
    pr.catch(() => cache.delete(path));
    cache.set(path, pr);
  }
  return cache.get(path);
}
export function analyzed(path) {
  const pr = cache.get(path);
  return pr && pr._v;
}
// Guarda o resultado pronto para leitura síncrona durante a reprodução.
export function want(path, onReady) {
  if (!path) return null;
  const pr = analyze(path);
  if (pr._v) return pr._v;
  if (!pr._w) { pr._w = true; pr.then((v) => { pr._v = v; onReady?.(v); }).catch(() => {}); }
  return null;
}

const at = (arr, sec) => {
  if (!arr || !arr.length) return 0;
  const i = Math.round(sec * RATE);
  return i < 0 || i >= arr.length ? 0 : arr[i];
};
export const speechAt = (an, sec) => at(an?.speech, sec);
export const activityAt = (an, sec) => at(an?.activity, sec);

/** Trechos com som (fora as pausas), em segundos da fonte, dentro de [from, to]. */
export function soundRanges(an, from = 0, to = an.dur, { minSilence = 0.6, pad = 0.12, minKeep = 0.35 } = {}) {
  const out = [];
  const a = an.activity;
  let i = Math.max(0, Math.floor(from * RATE));
  const end = Math.min(a.length, Math.ceil(to * RATE));
  let start = -1, quiet = 0;
  for (; i < end; i++) {
    const on = a[i] > 0.35;
    if (on) { if (start < 0) start = i; quiet = 0; } else if (start >= 0) {
      quiet++;
      if (quiet >= minSilence * RATE) { out.push([start, i - quiet + 1]); start = -1; quiet = 0; }
    }
  }
  if (start >= 0) out.push([start, end - (quiet >= 1 ? quiet : 0)]);
  return out
    .map(([s, e]) => [Math.max(from, s / RATE - pad), Math.min(to, e / RATE + pad)])
    .filter(([s, e]) => e - s >= minKeep)
    .reduce((acc, r) => { const last = acc[acc.length - 1]; if (last && r[0] <= last[1]) last[1] = Math.max(last[1], r[1]); else acc.push(r); return acc; }, []);
}

/** Batidas (segundos) e andamento estimado da música. */
export function beats(an, { min = 60, max = 180 } = {}) {
  const o = an.onset, n = o.length;
  if (n < RATE * 4) return { bpm: 0, beats: [] };
  // autocorrelação do envelope de ataques (suavizado para tolerar pequenas variações)
  const o2 = new Float32Array(n);
  for (let i = 0; i < n; i++) { let v = 0; for (let k = -3; k <= 3; k++) { const j = i + k; if (j >= 0 && j < n) v += o[j] * (1 - Math.abs(k) / 4); } o2[i] = v; }
  const score = (lag) => { let s2 = 0; for (let i = 0; i + lag < n; i++) s2 += o2[i] * o2[i + lag]; return s2 / (n - lag); };
  let best = 0, bestLag = 0;
  for (let lag = Math.round((60 / max) * RATE); lag <= Math.round((60 / min) * RATE); lag++) {
    // leve preferência por andamentos perto de 120
    const bpm = (60 * RATE) / lag;
    const s2 = score(lag) * (1 - Math.abs(Math.log2(bpm / 120)) * 0.15);
    if (s2 > best) { best = s2; bestLag = lag; }
  }
  // metade do período com quase a mesma força = andamento dobrado (comum em músicas)
  const half = Math.round(bestLag / 2);
  if (bestLag && (60 * RATE) / half <= max && score(half) > 0.55 * score(bestLag)) bestLag = half;
  if (!bestLag) return { bpm: 0, beats: [] };
  // fase: deslocamento com mais energia nas batidas
  let phase = 0, pBest = -1;
  for (let ph = 0; ph < bestLag; ph++) {
    let s = 0;
    for (let i = ph; i < n; i += bestLag) s += o[i];
    if (s > pBest) { pBest = s; phase = ph; }
  }
  const out = [];
  for (let i = phase; i < n; i += bestLag) {
    // ajusta cada batida ao ataque mais próximo (±40 ms)
    let bi = i, bv = -1;
    for (let k = Math.max(0, i - 4); k <= Math.min(n - 1, i + 4); k++) if (o[k] > bv) { bv = o[k]; bi = k; }
    out.push(bi / RATE);
  }
  return { bpm: Math.round((60 * RATE) / bestLag), beats: out };
}

// ---------- correlação cruzada (FFT) ----------
function fft(re, im, inv) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (2 * Math.PI / len) * (inv ? 1 : -1);
    const wr = Math.cos(ang), wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let j = 0; j < len / 2; j++) {
        const ur = re[i + j], ui = im[i + j];
        const vr = re[i + j + len / 2] * cr - im[i + j + len / 2] * ci;
        const vi = re[i + j + len / 2] * ci + im[i + j + len / 2] * cr;
        re[i + j] = ur + vr; im[i + j] = ui + vi;
        re[i + j + len / 2] = ur - vr; im[i + j + len / 2] = ui - vi;
        const nr = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = nr;
      }
    }
  }
}
function norm(a) {
  let m = 0; for (const v of a) m += v; m /= a.length || 1;
  let sd = 0; for (const v of a) sd += (v - m) ** 2; sd = Math.sqrt(sd / (a.length || 1)) || 1;
  return Float32Array.from(a, (v) => (v - m) / sd);
}
/**
 * Diferença de tempo entre dois sons iguais gravados por aparelhos diferentes.
 * Devolve lag (s) tal que o instante u do áudio B corresponde a u + lag no áudio A,
 * e a confiança (0..1).
 */
export function syncOffset(anA, anB, maxSec = 600) {
  const feat = (an) => {
    const d = an.db, o = new Float32Array(d.length);
    for (let i = 1; i < d.length; i++) o[i] = Math.max(0, d[i] - d[i - 1]) + 0.25 * (d[i] - an.floor > 6 ? 1 : 0);
    return norm(o);
  };
  const a = feat(anA), b = feat(anB);
  const maxLag = Math.min(Math.round(maxSec * RATE), a.length + b.length);
  let n = 1; while (n < a.length + b.length) n <<= 1;
  const ar = new Float64Array(n), ai = new Float64Array(n), br = new Float64Array(n), bi = new Float64Array(n);
  ar.set(a); br.set(b);
  fft(ar, ai, false); fft(br, bi, false);
  for (let i = 0; i < n; i++) { const r = ar[i] * br[i] + ai[i] * bi[i]; const im = ai[i] * br[i] - ar[i] * bi[i]; ar[i] = r; ai[i] = im; }
  fft(ar, ai, true);
  let best = -Infinity, lag = 0, second = -Infinity;
  for (let k = -maxLag; k <= maxLag; k++) {
    const idx = (k + n) % n;
    const v = ar[idx] / n;
    if (v > best) { second = best; best = v; lag = k; } else if (v > second && Math.abs(k - lag) > RATE) second = v;
  }
  const overlap = Math.max(1, Math.min(a.length, b.length));
  const score = best / overlap;
  return { lag: lag / RATE, confidence: Math.max(0, Math.min(1, score * 1.4)), distinct: second > 0 ? best / second : 2 };
}

// ---------- vídeo: movimento e assunto ----------
function seekTo(v, tt) {
  return new Promise((res) => {
    const done = () => { v.removeEventListener('seeked', done); res(); };
    v.addEventListener('seeked', done);
    v.currentTime = tt;
    setTimeout(done, 2500);
  });
}
async function openVideo(path) {
  const v = document.createElement('video');
  v.crossOrigin = 'anonymous'; v.muted = true; v.preload = 'auto'; v.playsInline = true;
  v.src = P().playURL ? await P().playURL(path).catch(() => P().mediaURL(path)) : P().mediaURL(path);
  await new Promise((res, rej) => { v.onloadeddata = res; v.onerror = () => rej(new Error('video')); setTimeout(res, 8000); });
  return v;
}

/**
 * Amostra o vídeo e devolve, por instante: centro do assunto (x, y em 0..1),
 * movimento e nitidez. Serve para reenquadrar acompanhando o assunto e para
 * achar os melhores momentos.
 */
export async function scanVideo(path, from, to, { step = 0.5, onProgress } = {}) {
  const v = await openVideo(path);
  const W = 96, H = Math.max(32, Math.round((96 * (v.videoHeight || 9)) / (v.videoWidth || 16)));
  const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
  const x = cv.getContext('2d', { willReadFrequently: true });
  let prev = null;
  const out = [];
  const total = Math.max(step, to - from);
  for (let tt = from; tt <= to + 1e-3; tt += step) {
    await seekTo(v, Math.min(tt, (v.duration || to) - 0.05));
    x.drawImage(v, 0, 0, W, H);
    const r = saliency(x, W, H, prev);
    prev = r.lum;
    out.push({ t: tt, x: r.x, y: r.y, motion: r.motion, sharp: r.sharp, bright: r.bright });
    onProgress?.((tt - from) / total);
  }
  v.removeAttribute('src'); try { v.load(); } catch { /* ok */ }
  return { w: v.videoWidth, h: v.videoHeight, samples: out };
}

// Centro de interesse de um quadro: bordas, movimento e tons de pele, pesados ao centro.
function saliency(x, W, H, prev) {
  const d = x.getImageData(0, 0, W, H).data;
  const lum = new Float32Array(W * H);
  let bright = 0;
  for (let i = 0; i < W * H; i++) { lum[i] = d[i * 4] * 0.299 + d[i * 4 + 1] * 0.587 + d[i * 4 + 2] * 0.114; bright += lum[i]; }
  let sx = 0, sy = 0, sw = 0, motion = 0, sharp = 0;
  for (let y = 1; y < H - 1; y++) {
    for (let xx = 1; xx < W - 1; xx++) {
      const i = y * W + xx;
      const gx = lum[i + 1] - lum[i - 1], gy = lum[i + W] - lum[i - W];
      const edge = Math.hypot(gx, gy);
      sharp += edge;
      const diff = prev ? Math.abs(lum[i] - prev[i]) : 0;
      motion += diff;
      const r = d[i * 4], g = d[i * 4 + 1], b = d[i * 4 + 2];
      const skin = r > 95 && g > 40 && b > 20 && r > g && r > b && r - Math.min(g, b) > 15 && Math.abs(r - g) > 15 ? 60 : 0;
      const wgt = (edge * 0.6 + diff * 2.2 + skin) * (1 - 0.35 * Math.hypot((xx / W - 0.5) * 2, (y / H - 0.5) * 2) / 1.42);
      sx += xx * wgt; sy += y * wgt; sw += wgt;
    }
  }
  return { lum, x: sw ? sx / sw / W : 0.5, y: sw ? sy / sw / H : 0.5, motion: motion / (W * H), sharp: sharp / (W * H), bright: bright / (W * H) };
}
/** Centro do assunto numa foto (ou qualquer imagem desenhável). */
export function subjectOfImage(img, iw, ih) {
  const W = 96, H = Math.max(24, Math.round((96 * (ih || 9)) / (iw || 16)));
  const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
  const x = cv.getContext('2d', { willReadFrequently: true });
  x.drawImage(img, 0, 0, W, H);
  const r = saliency(x, W, H, null);
  return { x: r.x, y: r.y };
}
/**
 * Melhores momentos de um vídeo: movimento, nitidez, luz e som.
 * Devolve trechos [início, fim] (segundos da fonte) em ordem cronológica.
 */
export async function highlights(path, from, to, { segLen = 4, count = 1, onProgress } = {}) {
  const len = to - from;
  if (len <= segLen * 1.15 || count <= 0) return [[from, Math.min(to, from + Math.max(segLen, len))]];
  const step = Math.max(0.5, len / 60);
  const scan = await scanVideo(path, from, to, { step, onProgress });
  let an = null;
  try { an = await analyze(path); } catch { /* sem som */ }
  const S = scan.samples;
  const z = (k) => { const v = S.map((q) => q[k]); const m = v.reduce((a, b) => a + b, 0) / v.length; const sd = Math.sqrt(v.reduce((a, b) => a + (b - m) ** 2, 0) / v.length) || 1; return v.map((q) => (q - m) / sd); };
  const zm = z('motion'), zs = z('sharp');
  const score = S.map((q, i) => zm[i] * 0.45 + zs[i] * 0.35 + (an ? activityAt(an, q.t) * 0.6 : 0) - (q.bright < 28 ? 2 : 0) - (q.bright > 245 ? 1 : 0));
  const win = Math.max(1, Math.round(segLen / step));
  const cand = [];
  for (let i = 0; i + win <= S.length; i++) {
    let m = 0; for (let k = i; k < i + win; k++) m += score[k];
    cand.push({ s: S[i].t, e: Math.min(to, S[i].t + segLen), v: m / win });
  }
  cand.sort((a, b) => b.v - a.v);
  const picked = [];
  for (const c of cand) {
    if (picked.length >= count) break;
    if (picked.some((p) => c.s < p.e + segLen * 0.3 && c.e > p.s - segLen * 0.3)) continue;
    picked.push(c);
  }
  return picked.sort((a, b) => a.s - b.s).map((c) => [c.s, c.e]);
}

/** Suaviza a trajetória do assunto (câmera calma, sem tremer). */
export function smoothPath(samples, k = 0.25) {
  const out = samples.map((s) => ({ ...s }));
  for (let pass = 0; pass < 2; pass++) {
    let vx = out[0]?.x ?? 0.5, vy = out[0]?.y ?? 0.5;
    for (const s of out) { vx += (s.x - vx) * k; vy += (s.y - vy) * k; s.x = vx; s.y = vy; }
    out.reverse();
  }
  return out;
}
