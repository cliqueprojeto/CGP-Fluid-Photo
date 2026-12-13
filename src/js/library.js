// Biblioteca: catálogos com nome (coleções de fotos de qualquer pasta) e as
// marcações de cada foto: estrelas (0–5), bandeira (escolhida ou rejeitada),
// rótulo de cor e legenda. Tudo fica nas configurações, indexado pelo caminho
// do arquivo; os arquivos em si nunca são tocados.
import { app, saveSettings } from './state.js';

export const LABELS = [
  { id: 'red', key: '6', hex: '#ff453a' },
  { id: 'yellow', key: '7', hex: '#ffd60a' },
  { id: 'green', key: '8', hex: '#30d158' },
  { id: 'blue', key: '9', hex: '#0a84ff' },
  { id: 'purple', key: '', hex: '#bf5af2' },
];
export const CATALOG_COLORS = ['#8b9cff', '#ff9f0a', '#30d158', '#ff375f', '#64d2ff', '#bf5af2', '#ffd60a', '#a2845e', '#2dd4bf', '#f472b6', '#ff6b35', '#94a3b8'];
// Ícones para distinguir catálogos de relance (nomes de icons.js).
export const CATALOG_ICONS = ['bookmark', 'heart', 'star', 'camera', 'users', 'user', 'home', 'briefcase', 'plane', 'car', 'mapPin', 'calendar',
  'cake', 'gift', 'music', 'theater', 'film', 'mic', 'trophy', 'award', 'book', 'graduation', 'leaf', 'sun2',
  'snowflake', 'umbrella', 'paw', 'coffee', 'pizza', 'flag', 'crown', 'diamond', 'ticket', 'palette', 'lightbulb', 'rocket'];
export const catalogIcon = (c) => (CATALOG_ICONS.includes(c?.icon) ? c.icon : 'bookmark');

export function lib() {
  const l = (app.settings.library ||= {});
  l.catalogs ||= [];
  l.meta ||= {};
  l.people ||= [];
  l.faces ||= {};
  l.gps ||= {};
  l.hidden ||= [];
  return l;
}
export function saveLib() { saveSettings(); }
export const hiddenSet = () => new Set(lib().hidden || []);
export const isHidden = (p) => hiddenSet().has(p);
export function hideFromLibrary(paths) {
  const l = lib();
  const s = new Set(l.hidden || []);
  let n = 0;
  for (const p of paths) if (!s.has(p)) { s.add(p); n++; }
  l.hidden = [...s];
  for (const c of l.catalogs) c.paths = c.paths.filter((p) => !s.has(p));
  saveSettings();
  return n;
}
export function unhideFromLibrary(paths) {
  const l = lib();
  const rm = new Set(paths);
  l.hidden = (l.hidden || []).filter((p) => !rm.has(p));
  saveSettings();
}
export function restoreAllHidden() {
  const l = lib();
  const n = (l.hidden || []).length;
  l.hidden = [];
  saveSettings();
  return n;
}
export const meta = (path) => lib().meta[path] || {};

// Muda marcações de várias fotos; apaga o registro que ficou vazio.
export function setMeta(paths, patch) {
  const m = lib().meta;
  for (const p of paths) {
    const cur = { ...(m[p] || {}), ...patch };
    for (const k of Object.keys(cur)) if (cur[k] === null || cur[k] === '' || cur[k] === 0 || cur[k] === undefined) delete cur[k];
    if (Object.keys(cur).length) m[p] = cur; else delete m[p];
  }
  saveSettings();
}

const uid = () => Math.random().toString(36).slice(2, 10);
export const catalogs = () => lib().catalogs;
export const catalogById = (id) => catalogs().find((c) => c.id === id);
export const nextCatalogColor = () => { const used = new Set(catalogs().map((c) => c.color)); return CATALOG_COLORS.find((x) => !used.has(x)) || CATALOG_COLORS[catalogs().length % CATALOG_COLORS.length]; };
export function newCatalog(name, paths = [], { color, icon } = {}) {
  const c = { id: uid(), name: name.trim().slice(0, 60), color: color || nextCatalogColor(), icon: CATALOG_ICONS.includes(icon) ? icon : 'bookmark', paths: [...new Set(paths)], created: Date.now() };
  catalogs().push(c);
  saveSettings();
  return c;
}
export function updateCatalog(id, patch) { const c = catalogById(id); if (c) { Object.assign(c, patch); saveSettings(); } return c; }
export function deleteCatalog(id) { const l = lib(); l.catalogs = l.catalogs.filter((c) => c.id !== id); saveSettings(); }
export function addToCatalog(id, paths) {
  const c = catalogById(id);
  if (!c) return 0;
  const set = new Set(c.paths);
  let added = 0;
  for (const p of paths) if (!set.has(p)) { set.add(p); added++; }
  c.paths = [...set];
  saveSettings();
  return added;
}
export function removeFromCatalog(id, paths) {
  const c = catalogById(id);
  if (!c) return;
  const out = new Set(paths);
  c.paths = c.paths.filter((p) => !out.has(p));
  saveSettings();
}
export const catalogsOf = (path) => catalogs().filter((c) => c.paths.includes(path));

// Tira as fotos de um catálogo e põe em outro. Devolve quantas entraram no destino.
export function moveToCatalog(fromId, toId, paths) {
  if (fromId === toId) return 0;
  const n = addToCatalog(toId, paths);
  removeFromCatalog(fromId, paths);
  return n;
}
// Estado de cada catálogo para um grupo de fotos: 'all', 'some' ou 'none'.
export function membership(paths) {
  const out = {};
  for (const c of catalogs()) {
    const set = new Set(c.paths);
    const k = paths.filter((p) => set.has(p)).length;
    out[c.id] = !k ? 'none' : k === paths.length ? 'all' : 'some';
  }
  return out;
}
// Aplica vários catálogos de uma vez: 'all' põe todas, 'none' tira todas e
// 'some' (ou ausente) deixa como está.
export function applyMembership(paths, states) {
  let added = 0, removed = 0;
  for (const c of catalogs()) {
    const st = states[c.id];
    const set = new Set(c.paths);
    if (st === 'all') for (const p of paths) { if (!set.has(p)) { set.add(p); added++; } }
    else if (st === 'none') for (const p of paths) { if (set.delete(p)) removed++; }
    c.paths = [...set];
  }
  saveSettings();
  return { added, removed };
}
// Reordena: dir -1 sobe, +1 desce.
export function moveCatalog(id, dir) {
  const l = lib();
  const i = l.catalogs.findIndex((c) => c.id === id), j = i + dir;
  if (i < 0 || j < 0 || j >= l.catalogs.length) return false;
  [l.catalogs[i], l.catalogs[j]] = [l.catalogs[j], l.catalogs[i]];
  saveSettings();
  return true;
}
export function duplicateCatalog(id, name) {
  const c = catalogById(id);
  return c ? newCatalog(name, c.paths, { color: nextCatalogColor(), icon: c.icon }) : null;
}

// Quando um arquivo é renomeado ou vai para a lixeira, as marcações seguem.
export function movePath(from, to) {
  const l = lib();
  if (l.meta[from]) { if (to) l.meta[to] = l.meta[from]; delete l.meta[from]; }
  if (l.faces[from]) { if (to) l.faces[to] = l.faces[from]; delete l.faces[from]; }
  if (l.gps[from] !== undefined) { if (to) l.gps[to] = l.gps[from]; delete l.gps[from]; }
  for (const c of l.catalogs) {
    const i = c.paths.indexOf(from);
    if (i >= 0) { if (to) c.paths[i] = to; else c.paths.splice(i, 1); }
  }
  // Dados de música (tags, letras, cifras, reproduções e playlists) acompanham o arquivo.
  for (const k of ['musicMeta', 'lyrics', 'chords', 'musicStats']) {
    const o = l[k];
    if (o && o[from] !== undefined) { if (to) o[to] = o[from]; delete o[from]; }
  }
  for (const pl of l.playlists || []) {
    const i = pl.paths.indexOf(from);
    if (i >= 0) { if (to) pl.paths[i] = to; else pl.paths.splice(i, 1); }
  }
  saveSettings();
}

// Filtro da biblioteca: estrelas mínimas, bandeira, cor e texto (nome, legenda ou pessoa/tag).
export const EMPTY_FILTER = { rating: 0, flag: '', label: '', text: '', kind: '' };
export function filterActive(f) { return !!(f && (f.rating || f.flag || f.label || f.text || f.kind)); }
export function passes(item, f) {
  if (!filterActive(f)) return true;
  const m = meta(item.path);
  if (f.rating && (m.rating || 0) < f.rating) return false;
  if (f.flag === 'pick' && m.flag !== 'pick') return false;
  if (f.flag === 'reject' && m.flag !== 'reject') return false;
  if (f.flag === 'unflagged' && m.flag) return false;
  if (f.label && m.label !== f.label) return false;
  if (f.text) {
    const q = f.text.toLocaleLowerCase();
    const inName = item.name.toLocaleLowerCase().includes(q);
    const inCap = (m.caption || '').toLocaleLowerCase().includes(q);
    let inPeople = false;
    if (!inName && !inCap) {
      const l = lib();
      const faces = l.faces[item.path] || [];
      for (const fc of faces) {
        const person = l.people.find((p) => p.id === fc.personId);
        if (!person) continue;
        if ((person.name || '').toLocaleLowerCase().includes(q) || (person.tags || []).some((tg) => tg.toLocaleLowerCase().includes(q))) {
          inPeople = true;
          break;
        }
      }
    }
    if (!inName && !inCap && !inPeople) return false;
  }
  return true;
}

// Itens (caminho, nome, tamanho, data) das fotos de um catálogo. As que já estão
// nas pastas abertas vêm de lá; as outras são lidas do disco uma vez.
const statCache = new Map();
export async function resolvePaths(paths, known) {
  const out = [];
  const missing = [];
  await Promise.all(paths.map(async (p) => {
    if (known.has(p)) return;
    if (statCache.has(p)) return;
    try {
      const s = await window.prisma.fs.stat(p);
      statCache.set(p, { path: p, name: p.split('/').pop(), size: s.size, mtime: s.mtime });
    } catch { statCache.set(p, null); }
  }));
  for (const p of paths) {
    const it = known.get(p) || statCache.get(p);
    if (it) out.push(it); else missing.push(p);
  }
  return { items: out, missing };
}
export const forgetStat = (p) => statCache.delete(p);

export const stars = (n) => '★'.repeat(n) + '☆'.repeat(5 - n);
