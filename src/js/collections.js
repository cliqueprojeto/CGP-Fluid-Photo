// Coleções estilo Fotos do macOS (adaptado ao Android):
// - Linha do tempo em cartões visuais: Anos → Meses → Dias → Todas
// - Mapa de fotos via GPS EXIF (leitura rápida de cabeçalho com cache)
import { readExif } from './exif.js';
import { isVideo } from './media.js';
import { t, tn } from './i18n.js';
import { h, iconEl, btn, fmtBytes, busy, toast } from './ui.js';
import * as Lib from './library.js';

// Agrupamento puro por ano, mês ou dia (usado pela UI e pelos testes).
export function groupByTime(items, level = 'years', locale = 'pt-BR') {
  const map = new Map();
  const fmtMonth = new Intl.DateTimeFormat(locale, { month: 'long', year: 'numeric' });
  const fmtDay = new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', year: 'numeric' });
  const sorted = [...items].sort((a, b) => (b.mtime || 0) - (a.mtime || 0));
  for (const it of sorted) {
    const d = new Date(it.mtime || 0);
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    let key, label;
    if (level === 'years') {
      key = String(y);
      label = String(y);
    } else if (level === 'months') {
      key = `${y}-${m}`;
      const raw = fmtMonth.format(d);
      label = raw.charAt(0).toUpperCase() + raw.slice(1);
    } else {
      key = `${y}-${m}-${day}`;
      label = fmtDay.format(d);
    }
    if (!map.has(key)) map.set(key, { key, label, items: [], bytes: 0, cover: it });
    const g = map.get(key);
    g.items.push(it);
    g.bytes += Number(it.size) || 0;
  }
  return [...map.values()];
}

export function filterByTimeKey(items, key) {
  if (!key) return items;
  return items.filter((it) => {
    const d = new Date(it.mtime || 0);
    const y = String(d.getFullYear());
    const m = `${y}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    const day = `${m}-${String(d.getDate()).padStart(2, '0')}`;
    return key.length === 4 ? y === key : key.length === 7 ? m === key : day === key;
  });
}

// Cartões visuais estilo Fotos do macOS (Anos / Meses / Dias).
export function renderTimelineCards(items, { level, thumbImg, onPick }) {
  const locale = document.documentElement.lang || 'pt-BR';
  const groups = groupByTime(items, level, locale);
  if (!groups.length) return h('div', { class: 'lib-empty' }, iconEl('calendar', 28), h('p', {}, t('col_empty_time')));
  return h('div', { class: `time-grid ${level}` }, groups.map((g) => {
    const cover = thumbImg(g.cover);
    return h('button', {
      class: 'time-card',
      onclick: () => onPick(g),
      title: `${g.label} · ${tn('n_images', g.items.length)} · ${fmtBytes(g.bytes)}`,
    },
      cover,
      h('div', { class: 'time-card-scrim' }),
      h('div', { class: 'time-card-top' }, h('span', { class: 'time-card-title' }, g.label)),
      h('div', { class: 'time-card-foot' },
        h('span', {}, tn('n_images', g.items.length)),
        h('span', {}, fmtBytes(g.bytes))));
  }));
}

// ---------- Mapa (GPS EXIF) ----------
export function gpsCache() {
  const l = Lib.lib();
  l.gps ||= {};
  return l.gps;
}

export function clusterGps(points, cellDeg = 2.0) {
  const buckets = new Map();
  for (const pt of points) {
    const cx = Math.round(pt.lng / cellDeg) * cellDeg;
    const cy = Math.round(pt.lat / cellDeg) * cellDeg;
    const k = `${cy.toFixed(2)},${cx.toFixed(2)}`;
    if (!buckets.has(k)) buckets.set(k, { key: k, latSum: 0, lngSum: 0, items: [] });
    const b = buckets.get(k);
    b.latSum += pt.lat;
    b.lngSum += pt.lng;
    b.items.push(pt.item);
  }
  return [...buckets.values()].map((b) => ({
    key: b.key,
    lat: b.latSum / b.items.length,
    lng: b.lngSum / b.items.length,
    items: b.items,
  })).sort((a, b) => b.items.length - a.items.length);
}

// Escaneia GPS das fotos que ainda não estão em cache usando leitura rápida de 128 KB.
export async function scanGps(items, { onProgress } = {}) {
  const cache = gpsCache();
  const todo = items.filter((it) => !isVideo(it.name) && cache[it.path] === undefined);
  const P = window.prisma;
  const b = todo.length > 15 ? busy(t('map_scanning'), '', { cancelable: true }) : null;
  let done = 0;
  try {
    for (const it of todo) {
      if (b?.cancelled?.()) break;
      try {
        const bytes = P.fs.readHead ? await P.fs.readHead(it.path, 131072) : await P.fs.read(it.path);
        const ex = readExif(bytes);
        if (typeof ex.GPSLatitude === 'number' && typeof ex.GPSLongitude === 'number') {
          cache[it.path] = [ex.GPSLatitude, ex.GPSLongitude];
        } else {
          cache[it.path] = null;
        }
      } catch {
        cache[it.path] = null;
      }
      done++;
      if (done % 8 === 0 || done === todo.length) {
        b?.progress?.(done / todo.length, `${done} / ${todo.length}`);
        onProgress?.(done, todo.length);
      }
    }
  } finally {
    b?.done();
  }
  if (done > 0) Lib.saveLib();
  const points = [];
  for (const it of items) {
    const c = cache[it.path];
    if (Array.isArray(c) && c.length === 2) points.push({ lat: c[0], lng: c[1], item: it });
  }
  return points;
}

// Contornos simplificados dos continentes (projeção equiretangular 360x180 -> viewBox 0..720 x 0..360).
const WORLD_PATHS = [
  // América do Norte
  'M 95,42 L 155,35 L 225,52 L 240,85 L 210,122 L 188,150 L 168,148 L 152,126 L 122,115 L 92,82 Z',
  // América do Sul
  'M 205,158 L 245,172 L 282,202 L 268,255 L 235,305 L 218,302 L 210,248 L 196,202 Z',
  // Europa
  'M 340,42 L 420,38 L 435,75 L 405,98 L 368,104 L 342,95 L 336,68 Z',
  // África
  'M 342,112 L 412,112 L 452,148 L 448,205 L 418,262 L 385,264 L 368,205 L 334,168 L 328,136 Z',
  // Ásia
  'M 425,38 L 625,45 L 650,92 L 612,135 L 575,165 L 535,168 L 495,142 L 455,132 L 428,96 Z',
  // Oceania
  'M 575,212 L 642,212 L 655,258 L 615,274 L 574,254 Z',
  // Groenlândia
  'M 248,18 L 308,16 L 312,48 L 268,58 Z',
];

function proj(lat, lng) {
  return { x: ((lng + 180) / 360) * 720, y: ((90 - lat) / 180) * 360 };
}

export function renderMapView(items, { thumbImg, onPickCluster, onRescan }) {
  const cache = gpsCache();
  const points = [];
  let unscanned = 0;
  for (const it of items) {
    if (isVideo(it.name)) continue;
    if (cache[it.path] === undefined) unscanned++;
    else if (Array.isArray(cache[it.path])) points.push({ lat: cache[it.path][0], lng: cache[it.path][1], item: it });
  }
  const clusters = clusterGps(points, 3.0);

  const svgNS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(svgNS, 'svg');
  svg.setAttribute('viewBox', '0 0 720 360');
  svg.setAttribute('class', 'map-svg');

  // Grade suave
  for (let gx = 60; gx < 720; gx += 60) {
    const l = document.createElementNS(svgNS, 'line');
    l.setAttribute('x1', gx); l.setAttribute('y1', 0); l.setAttribute('x2', gx); l.setAttribute('y2', 360);
    l.setAttribute('class', 'map-grid-line');
    svg.append(l);
  }
  for (let gy = 60; gy < 360; gy += 60) {
    const l = document.createElementNS(svgNS, 'line');
    l.setAttribute('x1', 0); l.setAttribute('y1', gy); l.setAttribute('x2', 720); l.setAttribute('y2', gy);
    l.setAttribute('class', 'map-grid-line');
    svg.append(l);
  }
  for (const d of WORLD_PATHS) {
    const p = document.createElementNS(svgNS, 'path');
    p.setAttribute('d', d);
    p.setAttribute('class', 'map-land');
    svg.append(p);
  }

  const pinsLayer = h('div', { class: 'map-pins' }, clusters.map((cl) => {
    const pt = proj(cl.lat, cl.lng);
    const left = `${(pt.x / 720) * 100}%`;
    const top = `${(pt.y / 360) * 100}%`;
    return h('button', {
      class: 'map-pin',
      style: { left, top },
      title: `${cl.lat.toFixed(2)}, ${cl.lng.toFixed(2)} · ${tn('n_images', cl.items.length)}`,
      onclick: () => onPickCluster(cl),
    },
      thumbImg(cl.items[0]),
      h('span', { class: 'map-pin-count' }, cl.items.length));
  }));

  const cards = h('div', { class: 'map-list' }, clusters.map((cl) =>
    h('div', { class: 'map-loc-card', onclick: () => onPickCluster(cl) },
      h('span', { class: 'map-loc-thumb' }, thumbImg(cl.items[0])),
      h('div', { class: 'grow' },
        h('b', {}, `${cl.lat.toFixed(3)}°, ${cl.lng.toFixed(3)}°`),
        h('small', { class: 'muted' }, tn('n_images', cl.items.length))),
      btn(t('map_open_external'), 'external', (e) => {
        e.stopPropagation();
        window.prisma.open(`https://www.openstreetmap.org/?mlat=${cl.lat}&mlon=${cl.lng}#map=12/${cl.lat}/${cl.lng}`);
      }, 'ghost xs'))));

  return h('div', { class: 'map-view' },
    h('div', { class: 'row gap wrap map-bar' },
      h('span', { class: 'muted small grow' }, points.length ? t('map_found', points.length, clusters.length) : t('map_empty_hint')),
      unscanned > 0 ? btn(t('map_scan_now', unscanned), 'mapPin', () => onRescan(), 'primary sm') : btn(t('map_rescan'), 'refresh', () => {
        const c = gpsCache();
        for (const k of Object.keys(c)) delete c[k];
        onRescan();
      }, 'ghost sm')),
    h('div', { class: 'map-canvas-wrap' }, svg, pinsLayer),
    clusters.length ? cards : h('div', { class: 'lib-empty' }, iconEl('mapPin', 28), h('p', {}, t('map_no_gps'))));
}
