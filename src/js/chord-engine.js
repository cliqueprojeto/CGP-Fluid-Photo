// Motor de acordes: entende qualquer cifra (C, Am7, F#m7b5, G7(9), D/F#, A4, E7M, Bbº…),
// monta as posições no violão/guitarra por cálculo (não depende de uma tabela fixa),
// oferece variações, desenha o diagrama (destro ou canhoto) e detecta acordes no áudio.

const SHARP = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const PC = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const TUNING = [40, 45, 50, 55, 59, 64]; // E A D G B e (afinação padrão)

export function notePc(n) {
  const m = /^([A-G])(#|b)?/.exec(n || '');
  if (!m) return -1;
  return (PC[m[1]] + (m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0) + 12) % 12;
}

// Intervalos (em semitons a partir da fundamental): req = obrigatórios, opt = podem faltar.
export function parseChord(name) {
  const raw = String(name || '').trim();
  const m = /^([A-G](?:#|b)?)(.*?)(?:\/([A-G](?:#|b)?))?$/.exec(raw);
  if (!m) return null;
  const root = notePc(m[1]);
  const bass = m[3] ? notePc(m[3]) : root;
  let q = m[2].replace(/[()]/g, ' ').replace(/\s+/g, ' ').trim();
  let third = 4, fifth = 7, seventh = null;
  const ext = new Set();
  const opt = new Set();
  let power = false;
  const take = (re) => { const r = re.exec(q); if (r) q = q.slice(0, r.index) + ' ' + q.slice(r.index + r[0].length); return !!r; };
  if (take(/^5$/)) power = true;
  if (take(/m7b5|ø/)) { third = 3; fifth = 6; seventh = 10; }
  if (take(/dim7|°7|º7/)) { third = 3; fifth = 6; seventh = 9; }
  if (take(/dim|°|º/)) { third = 3; fifth = 6; }
  if (take(/aug|\+(?!\d)/)) fifth = 8;
  if (take(/maj7|maj|7M|M7|7\+|Δ/)) seventh = 11;
  if (take(/^\s*(min|mi|m|-)(?!aj)/)) third = 3;
  // Alterações primeiro (b5, #5, b9, #9, #11, b13, -5, +5), para não confundir com extensões naturais.
  for (const a of [...q.matchAll(/([#b+-])(5|9|11|13)/g)]) {
    const sign = a[1] === '#' || a[1] === '+' ? 1 : -1;
    const deg = Number(a[2]);
    if (deg === 5) fifth = 7 + sign;
    else if (deg === 9) ext.add(14 + sign);
    else if (deg === 11) ext.add(17 + sign);
    else if (deg === 13) ext.add(21 + sign);
    if (deg !== 5 && seventh == null) seventh = 10;
  }
  q = q.replace(/([#b+-])(5|9|11|13)/g, ' ');
  if (take(/sus2/)) third = 2;
  else if (take(/sus4?|^4(?!\d)/)) third = 5;
  if (take(/add9|add2/)) ext.add(14);
  if (take(/add11|add4/)) ext.add(17);
  if (take(/6\/9|69/)) { ext.add(9); ext.add(14); }
  if (take(/13/)) { if (seventh == null) seventh = 10; ext.add(21); opt.add(14); }
  if (take(/11/)) { if (seventh == null) seventh = 10; ext.add(17); opt.add(14); }
  if (take(/9/)) { if (seventh == null && !/add/.test(raw)) seventh = 10; ext.add(14); }
  if (take(/7/)) { if (seventh == null) seventh = 10; }
  if (take(/6/)) ext.add(9);
  const iv = power ? [0, 7] : [0, third, fifth];
  if (seventh != null) iv.push(seventh);
  for (const e of ext) iv.push(e);
  const pcs = [...new Set(iv.map((x) => (root + x) % 12))];
  // Quinta justa pode faltar em acordes com 4+ notas; extensões opcionais também.
  const optional = new Set([...opt].map((x) => (root + x) % 12));
  if (fifth === 7 && iv.length >= 4) optional.add((root + 7) % 12);
  if (ext.has(14) && ext.has(21)) optional.add((root + 14) % 12);
  const required = pcs.filter((p) => !optional.has(p));
  return { name: raw, root, bass, pcs, required, optional: [...optional], power };
}

// Calcula as melhores posições (variações) para um acorde no braço.
const cache = new Map();
export function chordVoicings(name, { max = 10, strings = TUNING } = {}) {
  const key = `${name}|${strings.join(',')}|${max}`;
  if (cache.has(key)) return cache.get(key);
  const ch = parseChord(name);
  if (!ch) return [];
  const pcset = new Set(ch.pcs);
  const out = [];
  const seen = new Set();
  for (let pos = 0; pos <= 12; pos++) {
    const opts = strings.map((open) => {
      const o = [-1];
      if (pcset.has(open % 12)) o.push(0);
      for (let f = Math.max(1, pos); f <= pos + 3; f++) if (pcset.has((open + f) % 12)) o.push(f);
      return o;
    });
    const cur = new Array(strings.length);
    const rec = (s) => {
      if (s === strings.length) { evaluate(cur.slice()); return; }
      for (const f of opts[s]) { cur[s] = f; rec(s + 1); }
    };
    const evaluate = (fr) => {
      const playing = fr.map((f, i) => (f < 0 ? null : strings[i] + f));
      const notes = playing.filter((x) => x != null);
      if (notes.length < (ch.power ? 2 : 3)) return;
      const firstIdx = fr.findIndex((f) => f >= 0);
      // Cordas abafadas só no grave (uma abafada no meio é aceita com penalidade).
      let inner = 0;
      for (let i = firstIdx; i < fr.length; i++) if (fr[i] < 0) inner++;
      if (inner > 1) return;
      const lowest = playing[firstIdx];
      if (lowest % 12 !== ch.bass) return;
      const got = new Set(notes.map((n) => n % 12));
      if (!ch.required.every((p) => got.has(p))) return;
      const fretted = fr.filter((f) => f > 0);
      if (fretted.length) {
        const span = Math.max(...fretted) - Math.min(...fretted);
        if (span > 3) return;
      }
      // Dedos: pestana na casa mais baixa conta como 1 dedo.
      const minF = fretted.length ? Math.min(...fretted) : 0;
      const atMin = fr.filter((f) => f === minF && f > 0).length;
      const barre = atMin >= 2 && fr.slice(fr.indexOf(minF)).every((f) => f < 0 || f >= minF);
      const fingers = barre ? fretted.length - atMin + 1 : fretted.length;
      if (fingers > 4) return;
      const id = fr.join(',');
      if (seen.has(id)) return;
      seen.add(id);
      const missingOpt = ch.optional.filter((p) => !got.has(p)).length;
      const opens = fr.filter((f) => f === 0).length;
      let score = 0;
      score += notes.length * 2.2;
      score -= inner * 4 + missingOpt * 1.2;
      score -= (minF > 0 ? minF : 0) * 0.8;
      score -= fingers * 0.6 + (barre ? 0.8 : 0);
      const maxF = fretted.length ? Math.max(...fretted) : 0;
      score -= (maxF - (minF || maxF)) * 1.0;
      score += maxF <= 3 ? opens * 0.5 : -opens * 1.2;
      if (firstIdx > 2) score -= 2;
      out.push({ frets: fr, score, barre: barre ? minF : 0, fingers });
    };
    rec(0);
  }
  out.sort((a, b) => b.score - a.score);
  // Mistura posições diferentes do braço para variações úteis.
  const res = [];
  for (const v of out) {
    if (res.length >= max) break;
    const fr = v.frets.filter((f) => f > 0);
    const at = fr.length ? Math.min(...fr) : 0;
    if (res.filter((r) => Math.abs(r.at - at) <= 1).length >= 2) continue;
    res.push({ ...v, at });
  }
  cache.set(key, res);
  return res;
}

// Diagrama SVG. opts: { frets, lefty, label, index, total }
export function chordDiagram(name, opts = {}) {
  const frets = opts.frets;
  if (!frets) return '';
  const n = frets.length;
  const lefty = !!opts.lefty;
  const xs = (s) => 20 + (lefty ? n - 1 - s : s) * 15;
  const active = frets.filter((f) => f > 0);
  const minF = active.length ? Math.min(...active) : 1;
  const maxF = active.length ? Math.max(...active) : 4;
  const baseFret = maxF > 4 ? minF : 1;
  const esc = (s) => String(s).replace(/[<>&"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[c]));
  let svg = `<svg viewBox="0 0 110 132" width="110" height="132" xmlns="http://www.w3.org/2000/svg" class="chord-svg">`;
  svg += `<text x="55" y="15" text-anchor="middle" fill="currentColor" font-size="13" font-weight="800">${esc(opts.label || name)}</text>`;
  if (baseFret === 1) svg += `<line x1="20" y1="30" x2="95" y2="30" stroke="currentColor" stroke-width="3"/>`;
  // Número de cada casa ao lado do braço (do lado oposto ao da mão que faz os acordes no canhoto).
  if (opts.fretNumbers !== false) {
    const lx = lefty ? 104 : 9;
    for (let f = 0; f < 4; f++) {
      const num = baseFret + f;
      svg += `<text x="${lx}" y="${30 + (f + 0.5) * 20 + 3.5}" text-anchor="middle" fill="currentColor" font-size="${f === 0 ? 10 : 9}" font-weight="${f === 0 ? 800 : 500}" opacity="${f === 0 ? 0.9 : 0.55}">${num}</text>`;
    }
  }
  for (let f = 0; f <= 4; f++) svg += `<line x1="20" y1="${30 + f * 20}" x2="95" y2="${30 + f * 20}" stroke="currentColor" stroke-opacity="0.35" stroke-width="1"/>`;
  // Pestana
  const barre = opts.barre ?? (() => {
    const at = frets.filter((f) => f === minF && f > 0).length;
    const i0 = frets.indexOf(minF);
    const firstPlayed = frets.findIndex((f) => f >= 0);
    // Pestana: 3+ cordas na mesma casa, ou 2+ começando pela corda mais grave tocada (ex.: Fá, Si menor).
    return (at >= 3 || (at >= 2 && i0 === firstPlayed)) && i0 >= 0 && frets.slice(i0).every((f) => f < 0 || f >= minF) ? minF : 0;
  })();
  if (barre) {
    const idx = frets.map((f, i) => (f === barre ? i : -1)).filter((i) => i >= 0);
    const first = frets.findIndex((f) => f === barre);
    const lastAll = frets.length - 1;
    const a = xs(first), b = xs(Math.max(idx[idx.length - 1], lastAll));
    const y = 30 + (barre - baseFret + 0.5) * 20;
    svg += `<rect x="${Math.min(a, b) - 5.5}" y="${y - 5.5}" width="${Math.abs(b - a) + 11}" height="11" rx="5.5" fill="var(--accent, #4dabf7)" opacity="0.9"/>`;
  }
  for (let s = 0; s < n; s++) {
    const x = xs(s);
    svg += `<line x1="${x}" y1="30" x2="${x}" y2="110" stroke="currentColor" stroke-opacity="0.55" stroke-width="1"/>`;
    const v = frets[s];
    if (v === -1) svg += `<text x="${x}" y="26" text-anchor="middle" fill="currentColor" font-size="9" opacity="0.6">×</text>`;
    else if (v === 0) svg += `<circle cx="${x}" cy="23" r="3" fill="none" stroke="currentColor" stroke-width="1.2"/>`;
    else {
      const rel = v - baseFret + 1;
      if (rel >= 1 && rel <= 4 && !(barre && v === barre)) svg += `<circle cx="${x}" cy="${30 + (rel - 0.5) * 20}" r="5.5" fill="var(--accent, #4dabf7)"/>`;
    }
  }
  if (opts.total > 1) svg += `<text x="55" y="127" text-anchor="middle" fill="currentColor" font-size="9" opacity="0.6">${(opts.index || 0) + 1}/${opts.total}</text>`;
  svg += `</svg>`;
  return svg;
}

// ---------- Detecção de acordes no áudio ----------
// Cromagrama (12 notas) por janela, comparação com modelos de acordes e suavização (Viterbi).
const TEMPLATES = (() => {
  const list = [];
  const kinds = [['', [0, 4, 7], 1], ['m', [0, 3, 7], 1], ['7', [0, 4, 7, 10], 0.92], ['m7', [0, 3, 7, 10], 0.92], ['7M', [0, 4, 7, 11], 0.9], ['sus4', [0, 5, 7], 0.85], ['dim', [0, 3, 6], 0.8]];
  for (let r = 0; r < 12; r++) for (const [suf, iv, w] of kinds) {
    const v = new Float32Array(12);
    for (const i of iv) v[(r + i) % 12] = i === 0 ? 1.2 : 1;
    let n = 0; for (let i = 0; i < 12; i++) n += v[i] * v[i]; n = Math.sqrt(n);
    for (let i = 0; i < 12; i++) v[i] /= n;
    list.push({ name: SHARP[r] + suf, root: r, v, w });
  }
  return list;
})();

function fftMag(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = -2 * Math.PI / len;
    const wr = Math.cos(ang), wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const a = i + k, b = a + len / 2;
        const tr = re[b] * cr - im[b] * ci, ti = re[b] * ci + im[b] * cr;
        re[b] = re[a] - tr; im[b] = im[a] - ti; re[a] += tr; im[a] += ti;
        const nr = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = nr;
      }
    }
  }
}

// pcm: Float32Array mono; rate: Hz. Retorna [{ t, end, name }] e o tom provável.
export function detectChords(pcm, rate, { hop = 0.25, onProgress } = {}) {
  const N = rate >= 16000 ? 8192 : 4096;
  const step = Math.round(hop * rate);
  const frames = [];
  const win = new Float32Array(N);
  for (let i = 0; i < N; i++) win[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / (N - 1));
  const binPc = new Int8Array(N / 2);
  const binW = new Float32Array(N / 2);
  for (let k = 1; k < N / 2; k++) {
    const f = k * rate / N;
    if (f < 60 || f > 2000) { binPc[k] = -1; continue; }
    const midi = 69 + 12 * Math.log2(f / 440);
    const near = Math.round(midi);
    if (Math.abs(midi - near) > 0.35) { binPc[k] = -1; continue; }
    binPc[k] = ((near % 12) + 12) % 12;
    binW[k] = f < 250 ? 1.3 : 1; // grave ajuda a achar a fundamental
  }
  const re = new Float32Array(N), im = new Float32Array(N);
  const total = Math.max(1, Math.floor((pcm.length - N) / step));
  for (let fi = 0, s = 0; s + N <= pcm.length; s += step, fi++) {
    re.fill(0); im.fill(0);
    let e = 0;
    for (let i = 0; i < N; i++) { const v = pcm[s + i] * win[i]; re[i] = v; e += v * v; }
    const c = new Float32Array(12);
    if (e > 1e-6) {
      fftMag(re, im);
      for (let k = 1; k < N / 2; k++) if (binPc[k] >= 0) c[binPc[k]] += Math.sqrt(Math.sqrt(re[k] * re[k] + im[k] * im[k])) * binW[k];
    }
    let n = 0; for (let i = 0; i < 12; i++) n += c[i] * c[i]; n = Math.sqrt(n);
    if (n > 0) for (let i = 0; i < 12; i++) c[i] /= n;
    frames.push({ c, e });
    if (onProgress && fi % 200 === 0) onProgress(fi / total);
  }
  if (!frames.length) return { chords: [], key: '' };
  // Suavização do cromagrama (média móvel de ~1 s).
  const W = Math.max(1, Math.round(0.5 / hop));
  const sm = frames.map((_, i) => {
    const c = new Float32Array(12);
    for (let j = Math.max(0, i - W); j <= Math.min(frames.length - 1, i + W); j++) for (let k = 0; k < 12; k++) c[k] += frames[j].c[k];
    let n = 0; for (let k = 0; k < 12; k++) n += c[k] * c[k]; n = Math.sqrt(n) || 1;
    for (let k = 0; k < 12; k++) c[k] /= n;
    return c;
  });
  // Tom provável (perfil de Krumhansl) para favorecer acordes do campo harmônico.
  const MAJ = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
  const MIN = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];
  const tot = new Float32Array(12);
  for (const c of sm) for (let k = 0; k < 12; k++) tot[k] += c[k];
  let best = { s: -1e9, r: 0, minor: false };
  for (let r = 0; r < 12; r++) for (const [prof, minor] of [[MAJ, false], [MIN, true]]) {
    let s = 0; for (let k = 0; k < 12; k++) s += tot[(r + k) % 12] * prof[k];
    if (s > best.s) best = { s, r, minor };
  }
  // Relativo maior/menor: decide pelo acorde de abertura/fechamento da música.
  {
    const rel = best.minor ? (best.r + 3) % 12 : (best.r + 9) % 12;
    const relName = SHARP[rel] + (best.minor ? '' : 'm');
    const firstLast = (idx) => { let bi = 0, bs = -1; for (let j = 0; j < TEMPLATES.length; j++) { const tp = TEMPLATES[j]; if (!/^[A-G]#?m?$/.test(tp.name)) continue; let d = 0; for (let k = 0; k < 12; k++) d += sm[idx][k] * tp.v[k]; if (d > bs) { bs = d; bi = j; } } return TEMPLATES[bi].name; };
    const a = firstLast(Math.min(sm.length - 1, 4)), z = firstLast(Math.max(0, sm.length - 5));
    if ((a === relName || z === relName) && a !== SHARP[best.r] + (best.minor ? 'm' : '') ) best = { ...best, r: rel, minor: !best.minor };
  }
  const scale = (best.minor ? [0, 2, 3, 5, 7, 8, 10] : [0, 2, 4, 5, 7, 9, 11]).map((x) => (best.r + x) % 12);
  const inKey = TEMPLATES.map((tp) => (scale.includes(tp.root) ? 0.04 : 0));
  // Viterbi: trocar de acorde custa, ficar no mesmo é barato.
  const S = TEMPLATES.length;
  const SW = 0.18;
  let prev = new Float32Array(S);
  const back = [];
  const silent = (f) => f.e < 1e-4;
  for (let i = 0; i < sm.length; i++) {
    const obs = new Float32Array(S);
    for (let j = 0; j < S; j++) {
      const tp = TEMPLATES[j];
      let d = 0; for (let k = 0; k < 12; k++) d += sm[i][k] * tp.v[k];
      obs[j] = d * tp.w + inKey[j];
    }
    const cur = new Float32Array(S);
    const bp = new Int16Array(S);
    let bestPrev = 0; for (let j = 1; j < S; j++) if (prev[j] > prev[bestPrev]) bestPrev = j;
    for (let j = 0; j < S; j++) {
      const stay = prev[j], jump = prev[bestPrev] - SW;
      if (stay >= jump) { cur[j] = stay + obs[j]; bp[j] = j; } else { cur[j] = jump + obs[j]; bp[j] = bestPrev; }
    }
    back.push(bp);
    prev = cur;
  }
  let st = 0; for (let j = 1; j < S; j++) if (prev[j] > prev[st]) st = j;
  const path = new Array(sm.length);
  for (let i = sm.length - 1; i >= 0; i--) { path[i] = st; st = back[i][st]; }
  const chords = [];
  for (let i = 0; i < path.length; i++) {
    const name = silent(frames[i]) ? 'N' : TEMPLATES[path[i]].name;
    const tt = i * hop;
    const last = chords[chords.length - 1];
    if (last && last.name === name) last.end = tt + hop;
    else chords.push({ t: tt, end: tt + hop, name });
  }
  // Junta trechos muito curtos (< 0,6 s) ao vizinho.
  const merged = [];
  for (const c of chords) {
    if (merged.length && (c.end - c.t < 0.6 || c.name === merged[merged.length - 1].name)) merged[merged.length - 1].end = c.end;
    else merged.push({ ...c });
  }
  const out = [];
  for (const c of merged) { if (out.length && out[out.length - 1].name === c.name) out[out.length - 1].end = c.end; else out.push(c); }
  return { chords: out.filter((c) => c.name !== 'N'), key: SHARP[best.r] + (best.minor ? 'm' : '') };
}

// Monta a cifra: acordes posicionados sobre as palavras da letra sincronizada (LRC).
// lines: [{ time, text }]; chords: [{ t, end, name }]
export function buildChordSheet(chords, lines, { title = '', key = '', barsPerLine = 4, beat = 0 } = {}) {
  const head = [title, key ? `Tom: ${key}` : ''].filter(Boolean).join('\n');
  const body = [];
  const chordsIn = (a, b) => chords.filter((c) => c.t < b && c.end > a);
  if (lines?.length) {
    // Introdução (antes da primeira linha cantada).
    const intro = lines[0].time > 1.5 ? chordsIn(0, lines[0].time - 0.3).map((c) => c.name) : [];
    if (intro.length) body.push(`[Intro] ${dedupe(intro).join('  ')}`, '');
    for (let i = 0; i < lines.length; i++) {
      const L = lines[i];
      const end = lines[i + 1]?.time ?? (L.time + 6);
      const text = L.text || '';
      if (!text.trim()) { body.push(''); continue; }
      // Gap longo antes da próxima linha: vira trecho instrumental.
      const singEnd = Math.min(end, L.time + Math.max(2.5, text.length * 0.11 + 1.2));
      const cs = chordsIn(L.time - 0.25, singEnd);
      const words = [...text.matchAll(/\S+/g)].map((m) => m.index);
      let chordLine = '';
      let lastPos = -2;
      for (const c of cs) {
        const rel = Math.max(0, Math.min(1, (Math.max(c.t, L.time) - L.time) / Math.max(0.5, singEnd - L.time)));
        let pos = Math.round(rel * Math.max(0, text.length - 1));
        // Encaixa no começo da palavra mais próxima.
        if (words.length) pos = words.reduce((a, w) => (Math.abs(w - pos) < Math.abs(a - pos) ? w : a), words[0]);
        if (pos <= lastPos) pos = lastPos + 1;
        if (chordLine.length > pos) pos = chordLine.length + 1;
        chordLine = chordLine.padEnd(pos, ' ') + c.name;
        lastPos = pos + c.name.length;
      }
      if (chordLine.trim()) body.push(chordLine.replace(/\s+$/, ''));
      body.push(text);
      const gap = chordsIn(singEnd, end).map((c) => c.name);
      if (end - singEnd > 4 && gap.length > 1) body.push('', dedupe(gap).join('  '), '');
    }
  } else {
    // Sem letra: progressão em compassos.
    const names = chords.map((c) => c.name);
    const per = Math.max(2, barsPerLine);
    for (let i = 0; i < names.length; i += per) body.push(names.slice(i, i + per).map((n) => n.padEnd(6, ' ')).join('').trimEnd());
  }
  return `${head ? `${head}\n\n` : ''}${body.join('\n').replace(/\n{3,}/g, '\n\n')}`;
}

function dedupe(list) { return list.filter((x, i) => x !== list[i - 1]); }
