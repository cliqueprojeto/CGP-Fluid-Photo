// Modelo do editor de áudio (sem interface): divisões em trechos, marcadores nomeados,
// regiões com nome e o "magnetismo" que junta os trechos ao excluir ou mover.
// Todas as posições são em amostras.

export const REGION_COLORS = ['#ffb020', '#4cc9f0', '#f72585', '#80ed99', '#b388ff', '#ff6b6b', '#ffd60a', '#2ec4b6'];

// Trechos a partir das divisões: [[0, s1], [s1, s2], ..., [sn, n]]
export function segments(splits, n) {
  const pts = [...new Set((splits || []).filter((s) => s > 0 && s < n))].sort((a, b) => a - b);
  const out = [];
  let a = 0;
  for (const s of pts) { out.push([a, s]); a = s; }
  out.push([a, n]);
  return out;
}

export function segmentAt(segs, s) {
  for (let i = 0; i < segs.length; i++) if (s >= segs[i][0] && s < segs[i][1]) return i;
  return segs.length - 1;
}

// Ajusta posições depois de remover [a, z): o que estava dentro some, o que vinha depois anda para trás.
export function shiftPointsCut(points, a, z, key = null) {
  const len = z - a;
  const out = [];
  for (const p of points) {
    const v = key ? p[key] : p;
    if (v >= a && v < z) continue;
    const nv = v >= z ? v - len : v;
    out.push(key ? { ...p, [key]: nv } : nv);
  }
  return out;
}
export function shiftRegionsCut(regions, a, z) {
  const len = z - a;
  const out = [];
  for (const r of regions) {
    const map = (v) => (v <= a ? v : v >= z ? v - len : a);
    const na = map(r.a), nz = map(r.z);
    if (nz - na > 0) out.push({ ...r, a: na, z: nz });
  }
  return out;
}
export function shiftPointsInsert(points, at, len, key = null) {
  return points.map((p) => {
    const v = key ? p[key] : p;
    const nv = v >= at ? v + len : v;
    return key ? { ...p, [key]: nv } : nv;
  });
}
export function shiftRegionsInsert(regions, at, len) {
  return regions.map((r) => ({ ...r, a: r.a >= at ? r.a + len : r.a, z: r.z > at ? r.z + len : r.z }));
}

// Estado do editor (sem o áudio) após excluir [a, z) com magnetismo (os trechos se juntam).
export function rippleState(st, a, z) {
  return {
    splits: [...new Set([...shiftPointsCut(st.splits || [], a, z), ...(a > 0 ? [a] : [])])].sort((x, y) => x - y),
    markers: shiftPointsCut(st.markers || [], a, z, 't'),
    regions: shiftRegionsCut(st.regions || [], a, z),
  };
}

// Junta vários intervalos (para excluir vários trechos de uma vez, do fim para o começo).
export function mergeRanges(ranges) {
  const rs = ranges.filter((r) => r[1] > r[0]).map((r) => [r[0], r[1]]).sort((x, y) => x[0] - y[0]);
  const out = [];
  for (const r of rs) {
    const last = out[out.length - 1];
    if (last && r[0] <= last[1]) last[1] = Math.max(last[1], r[1]);
    else out.push(r);
  }
  return out;
}

// Nova ordem dos trechos: devolve as posições de origem e destino de cada trecho.
export function reorderPlan(segs, from, to) {
  const order = segs.map((_, i) => i);
  const [moved] = order.splice(from, 1);
  order.splice(Math.max(0, Math.min(order.length, to)), 0, moved);
  let pos = 0;
  const newStart = new Array(segs.length);
  for (const i of order) { newStart[i] = pos; pos += segs[i][1] - segs[i][0]; }
  return { order, newStart };
}
// Reposiciona marcadores, regiões e divisões acompanhando seus trechos.
export function reorderState(st, segs, plan) {
  const mapPos = (v, end = false) => {
    let i = segmentAt(segs, end ? Math.max(0, v - 1) : v);
    if (v >= segs[segs.length - 1][1]) i = segs.length - 1;
    return plan.newStart[i] + (v - segs[i][0]);
  };
  const splits = plan.order.slice(1).map((i) => plan.newStart[i]);
  const markers = (st.markers || []).map((m) => ({ ...m, t: mapPos(m.t) }));
  const regions = [];
  for (const r of st.regions || []) {
    const ia = segmentAt(segs, r.a), iz = segmentAt(segs, Math.max(r.a, r.z - 1));
    if (ia === iz) regions.push({ ...r, a: mapPos(r.a), z: mapPos(r.z, true) });
  }
  return { splits, markers, regions };
}

// Encaixa no cruzamento por zero mais próximo (evita estalos nos cortes).
export function snapZero(ch, s, radius = 400) {
  if (!ch || s <= 0 || s >= ch.length) return s;
  let best = s, bestV = Infinity;
  const a = Math.max(1, s - radius), z = Math.min(ch.length - 1, s + radius);
  for (let i = a; i <= z; i++) {
    if ((ch[i - 1] <= 0 && ch[i] >= 0) || (ch[i - 1] >= 0 && ch[i] <= 0)) {
      const d = Math.abs(i - s) + Math.abs(ch[i]) * 1000;
      if (d < bestV) { bestV = d; best = i; }
    }
  }
  return best;
}

// Ímã: aproxima a posição de divisões, marcadores, bordas de regiões e do início/fim.
export function snapTo(s, targets, tol) {
  let best = s, bd = tol + 1;
  for (const v of targets) { const d = Math.abs(v - s); if (d < bd) { bd = d; best = v; } }
  return bd <= tol ? best : s;
}

// Curva de fade com formato suave (meio seno), igual para prévia e exportação.
export function fadeCurve(x) { return Math.sin(Math.max(0, Math.min(1, x)) * Math.PI / 2) ** 2; }
export function applyFades(b, fadeIn, fadeOut) {
  if (!(fadeIn > 0) && !(fadeOut > 0)) return b;
  const n = b.ch[0]?.length || 0;
  const fi = Math.min(n, Math.round(fadeIn || 0)), fo = Math.min(n, Math.round(fadeOut || 0));
  const ch = b.ch.map((c) => {
    const o = c.slice();
    for (let i = 0; i < fi; i++) o[i] *= fadeCurve(i / fi);
    for (let i = 0; i < fo; i++) o[n - 1 - i] *= fadeCurve(i / fo);
    return o;
  });
  return { sr: b.sr, ch };
}

export function concat(parts) {
  const n = parts.reduce((s, p) => s + (p.ch[0]?.length || 0), 0);
  const nc = Math.max(...parts.map((p) => p.ch.length));
  const ch = Array.from({ length: nc }, () => new Float32Array(n));
  let pos = 0;
  for (const p of parts) {
    const len = p.ch[0]?.length || 0;
    for (let c = 0; c < nc; c++) ch[c].set(p.ch[Math.min(c, p.ch.length - 1)], pos);
    pos += len;
  }
  return { sr: parts[0].sr, ch };
}

// "1:02.350", "62.35", "1:02" → amostras
export function parseClock(text, sr) {
  const s = String(text || '').trim().replace(',', '.');
  const m = /^(?:(\d+):)?(?:(\d+):)?(\d+(?:\.\d+)?)$/.exec(s);
  if (!m) return null;
  let sec;
  if (m[2] !== undefined) sec = (+m[1]) * 3600 + (+m[2]) * 60 + (+m[3]);
  else if (m[1] !== undefined) sec = (+m[1]) * 60 + (+m[3]);
  else sec = +m[3];
  return Math.round(sec * sr);
}
export function fmtPrecise(samples, sr) {
  const sec = Math.max(0, samples / sr);
  const m = Math.floor(sec / 60), s = sec - m * 60;
  return `${m}:${s.toFixed(3).padStart(6, '0')}`;
}
