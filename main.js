// GCP-Fluid Photo — processo principal.
// Mantém tudo o que toca o sistema aqui (arquivos, chaves, rede, impressão, tema da
// área de trabalho) e expõe ao renderizador só o necessário, pelo preload.
'use strict';

const { app, BrowserWindow, ipcMain, dialog, clipboard, nativeImage, shell, safeStorage, Menu, screen, protocol, Tray, systemPreferences } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const crypto = require('node:crypto');
const net = require('node:net');
const { execFile } = require('node:child_process');

const APP_ID = 'gcp-fluid-photo';
const VERSION = require('./package.json').version;
const IMAGE_EXT = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp', '.avif', '.svg', '.ico', '.tif', '.tiff', '.jfif', '.pjpeg', '.apng', '.heic', '.heif',
  // Arquivos crus de câmera (negativo digital): revelados pelo LibRaw no app.
  '.dng', '.cr2', '.cr3', '.crw', '.nef', '.nrw', '.arw', '.srf', '.sr2', '.raf', '.orf', '.rw2', '.pef', '.srw', '.x3f', '.3fr', '.iiq', '.erf', '.kdc', '.mef', '.mos', '.mrw', '.rwl']);
const VIDEO_EXT = new Set(['.mp4', '.m4v', '.mov', '.webm', '.mkv', '.avi', '.ogv', '.3gp', '.wmv', '.flv', '.mts', '.m2ts', '.ts', '.mpg', '.mpeg', '.vob']);
const AUDIO_EXT = new Set(['.mp3', '.flac', '.wav', '.ogg', '.oga', '.opus', '.m4a', '.m4b', '.aac', '.wma', '.aiff', '.aif', '.alac', '.amr', '.mp2', '.ape', '.wv', '.mpc', '.caf', '.ac3', '.mka', '.spx']);
const MEDIA_EXT = new Set([...IMAGE_EXT, ...VIDEO_EXT, ...AUDIO_EXT]);

// Definir antes de ready, inclusive para a composição da janela.
const intelMac = process.platform === 'darwin' && process.arch === 'x64';
if (process.argv.includes('--gcp-software') || (intelMac && !process.argv.includes('--gcp-gpu'))) {
  app.disableHardwareAcceleration();
  app.commandLine.appendSwitch('disable-accelerated-video-decode');
}
app.setName('GCP-Fluid Mídia');
// Um esquema próprio dá à página um contexto seguro (Cache API, WebGPU, WASM com
// threads) e permite carregar os modelos locais com fetch.
protocol.registerSchemesAsPrivileged([{ scheme: 'prisma', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } }]);
if (process.platform === 'linux') {
  app.setDesktopName?.(`${APP_ID}.desktop`);
  // Usa o portal do desktop (o seletor de arquivos do sistema) para abrir e salvar arquivos.
  app.commandLine.appendSwitch('xdg-portal-required-version', '1');
  app.commandLine.appendSwitch('enable-features', 'WebGPU,WaylandWindowDecorations');
  app.commandLine.appendSwitch('enable-unsafe-webgpu');
}

// Troca de faixa de áudio (dublado/original) direto no player de vídeo.
app.commandLine.appendSwitch('enable-blink-features', 'AudioVideoTracks');

const HOME = os.homedir();
const XDG_STATE = process.env.XDG_STATE_HOME || path.join(HOME, '.local', 'state');
const XDG_CONFIG = process.env.XDG_CONFIG_HOME || path.join(HOME, '.config');
const XDG_DATA = process.env.XDG_DATA_HOME || path.join(HOME, '.local', 'share');
const OMARCHY_THEME_DIR = path.join(XDG_STATE, 'omarchy', 'current', 'theme');
const OMARCHY_LANG_FILE = path.join(XDG_CONFIG, 'omarchy', 'language');

const SCREENSHOT = argValue('--screenshot');
const SCRIPT = argValue('--script');

function argValue(name) {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : null;
}

// Perfil do usuário: preferências e chaves.
const PROFILE_DIR = path.join(app.getPath('appData'), 'GCP-Fluid-Midia');
// Nomes anteriores do app. Na primeira execução com o nome novo, o perfil antigo
// muda de pasta sem perder nada; se a versão antiga ainda estiver aberta, ele é
// copiado (preferências e chaves) e o original fica com ela.
const OLD_PROFILES = ['GCP-Fluid-Photo', 'GCP-Prisma'].map((n) => path.join(app.getPath('appData'), n));
function migrateProfile() {
  if (fs.existsSync(PROFILE_DIR)) return;
  const old = OLD_PROFILES.find((p) => fs.existsSync(p));
  if (!old) return;
  let running = false;
  try {
    const pid = Number(fs.readlinkSync(path.join(old, 'SingletonLock')).split('-').pop());
    running = pid > 0 && process.kill(pid, 0);
  } catch { running = false; }
  try {
    if (!running) { fs.renameSync(old, PROFILE_DIR); return; }
    fs.mkdirSync(PROFILE_DIR, { recursive: true, mode: 0o700 });
    for (const f of ['settings.json', 'keys.bin']) {
      if (fs.existsSync(path.join(old, f))) fs.copyFileSync(path.join(old, f), path.join(PROFILE_DIR, f));
    }
  } catch (err) { console.error('migração do perfil:', err.message); }
}

// A captura de verificação usa um perfil descartável: nunca toca nas preferências do usuário.
if (SCREENSHOT) app.setPath('userData', process.env.GCP_FLUID_TEST_PROFILE || fs.mkdtempSync(path.join(os.tmpdir(), 'gcp-fluid-shot-')));
else { migrateProfile(); app.setPath('userData', PROFILE_DIR); }

// ---------- instância única: "Abrir com" envia arquivos à janela aberta ----------
if (!SCREENSHOT && !app.requestSingleInstanceLock()) {
  app.quit();
}

let win = null;
let closeAsked = false;
let pendingFiles = collectFiles(process.argv.slice(1), process.cwd());

function collectFiles(argv, cwd) {
  const out = [];
  const VALUE_FLAGS = new Set(['--screenshot', '--script']);
  for (let i = 0; i < argv.length; i++) {
    const raw = argv[i];
    if (VALUE_FLAGS.has(raw)) { i++; continue; }
    if (!raw || raw.startsWith('-')) continue;
    let p = raw;
    if (p.startsWith('file://')) { try { p = decodeURIComponent(new URL(p).pathname); } catch { continue; } }
    p = path.resolve(cwd || process.cwd(), p);
    if (p === path.resolve(__dirname) || p.endsWith('main.js')) continue;
    try {
      const st = fs.statSync(p);
      if (st.isDirectory()) out.push({ type: 'folder', path: p });
      else if (MEDIA_EXT.has(path.extname(p).toLowerCase())) out.push({ type: 'file', path: p });
    } catch { /* ignora argumentos que não são arquivos */ }
  }
  return out;
}

app.on('open-file', (e, filePath) => {
  e.preventDefault();
  const files = collectFiles([filePath], process.cwd());
  if (!files.length) return;
  if (win && !win.isDestroyed()) {
    if (win.isMinimized()) win.restore();
    win.focus();
    win.webContents.send('open-files', files);
  } else {
    pendingFiles.push(...files);
  }
});

app.on('second-instance', (_e, argv, cwd) => {
  const files = collectFiles(argv.slice(1), cwd);
  if (win) {
    if (!win.isVisible()) win.show();
    if (win.isMinimized()) win.restore();
    win.focus();
    if (files.length) win.webContents.send('open-files', files);
  }
});

// ---------- configurações e chaves ----------
const userDir = () => app.getPath('userData');
const settingsFile = () => path.join(userDir(), 'settings.json');
const keysFile = () => path.join(userDir(), 'keys.bin');

function readJSON(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
}
async function writeAtomic(file, data) {
  await fsp.mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  await fsp.writeFile(tmp, data);
  await fsp.rename(tmp, file);
}

function loadKeys() {
  try {
    const buf = fs.readFileSync(keysFile());
    const txt = safeStorage.isEncryptionAvailable() && buf[0] !== 0x7b ? safeStorage.decryptString(buf) : buf.toString('utf8');
    return JSON.parse(txt);
  } catch { return {}; }
}
async function saveKeys(keys) {
  const txt = JSON.stringify(keys);
  const data = safeStorage.isEncryptionAvailable() ? safeStorage.encryptString(txt) : Buffer.from(txt);
  await writeAtomic(keysFile(), data);
  try { await fsp.chmod(keysFile(), 0o600); } catch { /* sistemas sem chmod */ }
}

// ---------- provedores de IA: a chave nunca sai do processo principal ----------
const PROVIDERS = {
  openai: { base: 'https://api.openai.com/v1', auth: (k) => ({ Authorization: `Bearer ${k}` }) },
  anthropic: { base: 'https://api.anthropic.com/v1', auth: (k) => ({ 'x-api-key': k, 'anthropic-version': '2023-06-01' }) },
  gemini: { base: 'https://generativelanguage.googleapis.com/v1beta', auth: (k) => ({ 'x-goog-api-key': k }) },
  openrouter: { base: 'https://openrouter.ai/api/v1', auth: (k) => ({ Authorization: `Bearer ${k}`, 'HTTP-Referer': 'https://gestaoculturalpro.com.br', 'X-Title': 'GCP-Fluid Photo' }) },
  groq: { base: 'https://api.groq.com/openai/v1', auth: (k) => ({ Authorization: `Bearer ${k}` }) },
  mistral: { base: 'https://api.mistral.ai/v1', auth: (k) => ({ Authorization: `Bearer ${k}` }) },
  xai: { base: 'https://api.x.ai/v1', auth: (k) => ({ Authorization: `Bearer ${k}` }) },
  ollama: { base: null, auth: () => ({}) },
  removebg: { base: 'https://api.remove.bg/v1.0', auth: (k) => ({ 'X-Api-Key': k }) },
  photoroom: { base: 'https://sdk.photoroom.com/v1', auth: (k) => ({ 'x-api-key': k }) },
};

async function aiRequest(req) {
  const keys = loadKeys();
  const prov = PROVIDERS[req.provider];
  if (!prov) throw new Error(`Provedor desconhecido: ${req.provider}`);
  const key = keys[req.provider] || '';
  let base = prov.base;
  if (req.provider === 'ollama') base = (keys.ollamaUrl || 'http://localhost:11434').replace(/\/$/, '');
  const url = req.url || `${base}${req.path}`;
  const headers = { ...prov.auth(key), ...(req.headers || {}) };
  let body;
  if (req.multipart) {
    const fd = new FormData();
    for (const [name, v] of Object.entries(req.multipart)) {
      if (v && v.bytes) fd.append(name, new Blob([Buffer.from(v.bytes)], { type: v.type || 'image/png' }), v.filename || `${name}.png`);
      else if (v !== undefined && v !== null) fd.append(name, String(v));
    }
    body = fd;
  } else if (req.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(req.body);
  }
  const ctrl = new AbortController();
  aiControllers.add(ctrl);
  const timer = setTimeout(() => ctrl.abort('timeout'), req.timeout || 180000);
  try {
    const res = await fetch(url, { method: req.method || (body ? 'POST' : 'GET'), headers, body, signal: ctrl.signal });
    const type = res.headers.get('content-type') || '';
    if (req.binary || type.startsWith('image/')) {
      const buf = Buffer.from(await res.arrayBuffer());
      return { ok: res.ok, status: res.status, type, bytes: new Uint8Array(buf), text: res.ok ? '' : buf.toString('utf8').slice(0, 2000) };
    }
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* resposta não JSON */ }
    return { ok: res.ok, status: res.status, type, json, text: json ? '' : text.slice(0, 4000) };
  } catch (err) {
    const why = ctrl.signal.reason === 'cancelled' ? 'cancelled' : 'timeout';
    return { ok: false, status: 0, error: err.name === 'AbortError' || ctrl.signal.aborted ? why : String(err.message || err) };
  } finally {
    clearTimeout(timer);
    aiControllers.delete(ctrl);
  }
}
// Cancelar: interrompe todas as chamadas em andamento (o botão Cancelar da janela).
const aiControllers = new Set();
function abortAI() { for (const c of aiControllers) c.abort('cancelled'); aiControllers.clear(); }

// ---------- tema do Omarchy (cores, modo, arredondamento) ----------
function readOmarchyTheme() {
  const file = path.join(OMARCHY_THEME_DIR, 'colors.toml');
  let txt;
  try { txt = fs.readFileSync(file, 'utf8'); } catch { return null; }
  const colors = {};
  let mode = null;
  for (const line of txt.split('\n')) {
    const m = line.match(/^\s*([A-Za-z0-9_]+)\s*=\s*"?(#?[^"#\n]+?)"?\s*(#.*)?$/);
    if (!m) continue;
    const [, k, v] = m;
    if (k === 'mode') mode = v.trim();
    else if (/^#?[0-9a-fA-F]{6}$/.test(v.trim())) colors[k] = v.trim().startsWith('#') ? v.trim() : `#${v.trim()}`;
  }
  let name = '';
  try { name = path.basename(fs.realpathSync(path.join(XDG_STATE, 'omarchy', 'current', 'theme'))); } catch { /* sem nome */ }
  try { name = fs.readFileSync(path.join(XDG_STATE, 'omarchy', 'current', 'theme.name'), 'utf8').trim() || name; } catch { /* opcional */ }
  if (!mode) mode = luminance(colors.background || '#000000') > 0.5 ? 'light' : 'dark';
  return { colors, mode, name };
}

function luminance(hex) {
  const n = parseInt(hex.slice(1), 16);
  return (0.2126 * ((n >> 16) & 255) + 0.7152 * ((n >> 8) & 255) + 0.0722 * (n & 255)) / 255;
}

let themeWatcher = null;
let themeTimer = null;
function watchOmarchyTheme() {
  // Uma troca de tema substitui links simbólicos; observa o ancestral existente
  // mais próximo e rearma a cada mudança.
  const candidates = [path.join(XDG_STATE, 'omarchy', 'current'), path.join(XDG_STATE, 'omarchy'), XDG_STATE];
  const dir = candidates.find((d) => fs.existsSync(d));
  if (!dir) return;
  try { themeWatcher?.close(); } catch { /* já fechado */ }
  try {
    themeWatcher = fs.watch(dir, { persistent: false }, () => {
      clearTimeout(themeTimer);
      themeTimer = setTimeout(() => {
        const t = readOmarchyTheme();
        if (t) { win?.webContents.send('omarchy-theme', t); writeAppIcon(t); }
        watchOmarchyTheme();
      }, 250);
    });
  } catch { /* sem observador: segue com o tema lido no início */ }
}

function getRounding() {
  return new Promise((resolve) => {
    execFile('hyprctl', ['getoption', 'decoration:rounding', '-j'], { timeout: 1500 }, (err, out) => {
      if (err) return resolve(null);
      try { resolve(JSON.parse(out).int ?? null); } catch { resolve(null); }
    });
  });
}

function watchHyprland() {
  const sig = process.env.HYPRLAND_INSTANCE_SIGNATURE;
  const run = process.env.XDG_RUNTIME_DIR;
  if (!sig || !run) return;
  const sock = path.join(run, 'hypr', sig, '.socket2.sock');
  const conn = net.createConnection(sock);
  let buf = '';
  conn.on('data', (d) => {
    buf += d.toString();
    const lines = buf.split('\n');
    buf = lines.pop();
    if (lines.some((l) => l.startsWith('configreloaded'))) {
      getRounding().then((r) => win?.webContents.send('hypr-rounding', r));
    }
  });
  conn.on('error', () => {});
  conn.on('close', () => setTimeout(watchHyprland, 3000));
}

function omarchyLanguage() {
  try { return fs.readFileSync(OMARCHY_LANG_FILE, 'utf8').trim(); } catch { return null; }
}

// ---------- ícone do app, gerado a partir do tema aplicado ----------
function iconSVG(t) {
  const c = (t && t.colors) || {};
  const bg = c.darker_background || c.dark_background || c.background || '#0b0f19';
  const bg2 = c.lighter_background || c.background || '#1a2133';
  const fg = c.bright_foreground || c.foreground || '#f4f4f5';
  const acc = c.accent || '#8bdbfa';
  // Espectro do próprio tema: o ícone muda de cor junto com o Omarchy.
  const spec = [c.red || '#ff6b6b', c.orange || c.yellow || '#ffa94d', c.yellow || '#ffd43b', c.green || '#69db7c', c.cyan || '#3bc9db', c.blue || '#4dabf7', c.magenta || '#b197fc'];
  // Prisma de linhas arredondadas: a luz entra pela face esquerda e sai pela
  // direita como uma onda fluida de cores (cada faixa entre duas curvas).
  const A = [236, 128], L = [114, 376], R = [358, 376];
  const lerp = (p, q, k) => [p[0] + (q[0] - p[0]) * k, p[1] + (q[1] - p[1]) * k];
  const inP = lerp(L, A, 0.46);
  const exits = Array.from({ length: 8 }, (_, j) => lerp(A, R, 0.38 + j * 0.037));
  const curve = (j) => {
    const [x0, y0] = exits[j];
    const y1 = 214 + j * 17;
    return { s: [x0, y0], c1: [x0 + 70, y0 - 46 + j * 2], c2: [404, y1 + 58 + j * 3], e: [500, y1] };
  };
  const f = (n) => Math.round(n * 10) / 10;
  const bands = spec.map((col, i) => {
    const u = curve(i), v = curve(i + 1);
    return `<path d="M${f(u.s[0])} ${f(u.s[1])} C${f(u.c1[0])} ${f(u.c1[1])} ${f(u.c2[0])} ${f(u.c2[1])} ${f(u.e[0])} ${f(u.e[1])} L${f(v.e[0])} ${f(v.e[1])} C${f(v.c2[0])} ${f(v.c2[1])} ${f(v.c1[0])} ${f(v.c1[1])} ${f(v.s[0])} ${f(v.s[1])} Z" fill="${col}"/>`;
  }).join('');
  const e0 = exits[0], e7 = exits[7];
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="512" height="512">
<defs>
<linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${bg2}"/><stop offset="1" stop-color="${bg}"/></linearGradient>
<linearGradient id="p" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${fg}" stop-opacity=".16"/><stop offset="1" stop-color="${fg}" stop-opacity=".03"/></linearGradient>
<linearGradient id="l" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="${fg}" stop-opacity=".75"/><stop offset="1" stop-color="${fg}" stop-opacity=".22"/></linearGradient>
<clipPath id="q"><rect x="24" y="24" width="464" height="464" rx="104"/></clipPath>
</defs>
<rect x="24" y="24" width="464" height="464" rx="104" fill="url(#g)"/>
<g clip-path="url(#q)">
<path d="M${A[0]} ${A[1]} L${R[0]} ${R[1]} L${L[0]} ${L[1]} Z" fill="url(#p)"/>
<path d="M${A[0]} ${A[1]} L272 ${R[1]}" stroke="${fg}" stroke-opacity=".13" stroke-width="5" stroke-linecap="round"/>
<g opacity=".95">${bands}</g>
<path d="M${f(inP[0])} ${f(inP[1])} L${f(e0[0])} ${f(e0[1])} L${f(e7[0])} ${f(e7[1])} Z" fill="url(#l)"/>
<path d="M14 352 L${f(inP[0])} ${f(inP[1])}" stroke="${fg}" stroke-width="11" stroke-linecap="round"/>
</g>
<path d="M${A[0]} ${A[1]} L${R[0]} ${R[1]} L${L[0]} ${L[1]} Z" fill="none" stroke="${fg}" stroke-width="16" stroke-linejoin="round"/>
<rect x="25.5" y="25.5" width="461" height="461" rx="102.5" fill="none" stroke="${acc}" stroke-opacity=".3" stroke-width="3"/>
<path d="M392 62 C396 96 406 106 440 110 C406 114 396 124 392 158 C388 124 378 114 344 110 C378 106 388 96 392 62Z" fill="${fg}" stroke="${bg2}" stroke-width="10" paint-order="stroke"/>
<circle cx="446" cy="176" r="9" fill="${acc}"/>
</svg>`;
}

function writeAppIcon(t) {
  if (process.platform !== 'linux' || SCREENSHOT) return;
  const dir = path.join(XDG_DATA, 'icons', 'hicolor', 'scalable', 'apps');
  const file = path.join(dir, `${APP_ID}.svg`);
  // Só reescreve o ícone instalado por este app, nunca outro arquivo.
  if (!fs.existsSync(file)) return;
  try {
    const svg = iconSVG(t);
    if (fs.readFileSync(file, 'utf8') !== svg) fs.writeFileSync(file, svg);
  } catch { /* ícone é cosmético */ }
}

// ---------- arquivos ----------
async function listImages(dir, recursive, depth = 0, out = [], seenDirs = new Set()) {
  let real = dir;
  try { real = await fsp.realpath(dir); } catch { /* segue */ }
  if (seenDirs.has(real)) return out;
  seenDirs.add(real);

  let entries;
  try { entries = await fsp.readdir(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of entries) {
    if (e.name.startsWith('.')) continue;
    if (out.length >= 100000) break;
    const p = path.join(dir, e.name);
    let isDir = e.isDirectory();
    let st = null;
    if (e.isSymbolicLink()) {
      try {
        st = await fsp.stat(p);
        isDir = st.isDirectory();
      } catch { continue; }
    }
    if (isDir) {
      if (recursive && depth < 16) await listImages(p, recursive, depth + 1, out, seenDirs);
    } else if (MEDIA_EXT.has(path.extname(e.name).toLowerCase())) {
      try {
        if (!st) st = await fsp.stat(p);
        out.push({ path: p, name: e.name, size: st.size, mtime: st.mtimeMs, dir });
      } catch { /* arquivo sumiu */ }
    }
  }
  return out;
}

// ---------- bandeja do sistema e segundo plano ----------
// trayMinimize: minimizar esconde na bandeja; trayClose: fechar mantém o app rodando (música tocando).
let tray = null, quitting = false;
const trayPrefs = { minimize: false, close: false, labels: {} };
app.on('before-quit', () => { quitting = true; });
function showMain() {
  if (!win || win.isDestroyed()) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}
function buildTrayMenu() {
  const L = trayPrefs.labels || {};
  const cmd = (c) => () => { if (win && !win.isDestroyed()) win.webContents.send('mini-cmd', { cmd: c }); };
  return Menu.buildFromTemplate([
    { label: L.show || 'GCP-Fluid Mídia', click: showMain },
    { type: 'separator' },
    { label: L.toggle || 'Play / Pause', click: cmd('toggle') },
    { label: L.next || 'Next', click: cmd('next') },
    { label: L.prev || 'Previous', click: cmd('prev') },
    { type: 'separator' },
    { label: L.quit || 'Quit', click: () => { quitting = true; app.quit(); } },
  ]);
}
function applyTray() {
  const want = trayPrefs.minimize || trayPrefs.close;
  if (!want) { if (tray) { tray.destroy(); tray = null; } return; }
  if (!tray) {
    let img = nativeImage.createFromPath(path.join(__dirname, 'src', 'assets', 'icon.png'));
    if (!img.isEmpty()) img = img.resize({ width: process.platform === 'darwin' ? 18 : 22, height: process.platform === 'darwin' ? 18 : 22 });
    tray = new Tray(img);
    tray.setToolTip('GCP-Fluid Mídia');
    tray.on('click', () => { if (win && win.isVisible() && !win.isMinimized() && win.isFocused()) win.hide(); else showMain(); });
  }
  tray.setContextMenu(buildTrayMenu());
}
handle('app:tray', (prefs = {}) => {
  trayPrefs.minimize = !!prefs.minimize;
  trayPrefs.close = !!prefs.close;
  if (prefs.labels && typeof prefs.labels === 'object') trayPrefs.labels = prefs.labels;
  if (!SCREENSHOT) applyTray();
  return { ok: true, active: !!tray };
});

// ---------- mini player destacado (janela própria, sempre visível) ----------
let miniWin = null;
const miniBoundsFile = () => path.join(app.getPath('userData'), 'mini-player.json');
function openMiniWindow() {
  if (miniWin && !miniWin.isDestroyed()) { miniWin.show(); miniWin.focus(); return true; }
  let b = null;
  try { b = JSON.parse(fs.readFileSync(miniBoundsFile(), 'utf8')); } catch { b = null; }
  const W = 380, H = 128;
  if (b) {
    // Garante que a janela continue visível se o monitor salvo não existir mais.
    const d = screen.getDisplayMatching({ x: b.x, y: b.y, width: W, height: H });
    const wa = d.workArea;
    if (b.x < wa.x || b.y < wa.y || b.x + W > wa.x + wa.width || b.y + H > wa.y + wa.height) b = null;
  }
  if (!b) { const wa = screen.getPrimaryDisplay().workArea; b = { x: wa.x + wa.width - W - 24, y: wa.y + wa.height - H - 24 }; }
  miniWin = new BrowserWindow({
    x: b.x, y: b.y, width: W, height: H, minWidth: 300, minHeight: 110, maxHeight: 220,
    frame: false, resizable: true, alwaysOnTop: true, skipTaskbar: false, show: false, fullscreenable: false, maximizable: false,
    title: 'GCP-Fluid Mídia', backgroundColor: '#11141c', icon: path.join(__dirname, 'src', 'assets', 'icon.png'),
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: false, offscreen: !!SCREENSHOT },
  });
  miniWin.setAlwaysOnTop(true, 'floating');
  miniWin.setVisibleOnAllWorkspaces?.(true, { visibleOnFullScreen: true });
  miniWin.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  miniWin.webContents.on('will-navigate', (e) => e.preventDefault());
  miniWin.loadURL('prisma://app/mini.html');
  miniWin.once('ready-to-show', () => { if (!SCREENSHOT) miniWin.showInactive(); });
  const save = () => { if (!miniWin || miniWin.isDestroyed()) return; const r = miniWin.getBounds(); try { fs.writeFileSync(miniBoundsFile(), JSON.stringify({ x: r.x, y: r.y })); } catch { /* ok */ } };
  miniWin.on('moved', save);
  miniWin.on('closed', () => { miniWin = null; if (win && !win.isDestroyed()) win.webContents.send('mini-closed'); });
  return true;
}
ipcMain.handle('mini:open', () => openMiniWindow());
ipcMain.on('mini:close', () => { if (miniWin && !miniWin.isDestroyed()) miniWin.close(); });
ipcMain.on('mini:state', (e, st) => { if (miniWin && !miniWin.isDestroyed() && e.sender === win?.webContents) miniWin.webContents.send('mini-state', st); });
ipcMain.on('mini:cmd', (e, c) => {
  if (!miniWin || e.sender !== miniWin.webContents || !win || win.isDestroyed()) return;
  if (c?.cmd === 'expand' || c?.cmd === 'back') { if (win.isMinimized()) win.restore(); win.show(); win.focus(); }
  if (c?.cmd === 'back') { win.webContents.send('mini-cmd', { cmd: 'dock' }); miniWin.close(); return; }
  win.webContents.send('mini-cmd', c);
});

// ---------- janela ----------
function createWindow() {
  const area = screen.getPrimaryDisplay().workAreaSize;
  // No modo de verificação, GCP_FLUID_TEST_SIZE=1280x800 testa telas menores.
  const testSize = SCREENSHOT && /^(\d+)x(\d+)$/.exec(process.env.GCP_FLUID_TEST_SIZE || '');
  win = new BrowserWindow({
    width: testSize ? +testSize[1] : Math.min(1560, Math.round(area.width * 0.9)),
    height: testSize ? +testSize[2] : Math.min(980, Math.round(area.height * 0.9)),
    minWidth: 360,
    minHeight: 360,
    show: false,
    backgroundColor: readOmarchyTheme()?.colors.background || '#0f1117',
    title: 'GCP-Fluid Mídia',
    icon: path.join(__dirname, 'src', 'assets', 'icon.png'),
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
      offscreen: !!SCREENSHOT,
    },
  });
  if (process.platform === 'darwin') {
    Menu.setApplicationMenu(Menu.buildFromTemplate([
      { role: 'appMenu' },
      { role: 'editMenu' },
      { role: 'windowMenu' },
    ]));
  } else {
    Menu.setApplicationMenu(null);
  }
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => {
    if (!url.startsWith('prisma://')) { e.preventDefault(); if (/^https?:/.test(url)) shell.openExternal(url); }
  });
  if (SCREENSHOT) win.setSize(testSize ? +testSize[1] : 1500, testSize ? +testSize[2] : 940);
  win.loadURL('prisma://app/index.html');
  win.once('ready-to-show', () => { if (!SCREENSHOT) win.show(); });
  win.on('closed', () => { win = null; abortAI(); if (miniWin && !miniWin.isDestroyed()) miniWin.close(); });
  // Fechar sempre funciona: a página decide (pergunta se há algo não salvo), mas se
  // ela não responder em 2,5 s a janela é encerrada e a IA local para junto.
  win.on('minimize', (e) => {
    if (tray && trayPrefs.minimize) { e.preventDefault(); win.hide(); }
  });
  win.on('close', (e) => {
    if (SCREENSHOT || !win) return;
    // Segundo plano: fechar só esconde a janela; a música continua e o app fica na bandeja.
    if (!quitting && tray && trayPrefs.close) { e.preventDefault(); win.hide(); return; }
    closeAsked = true;
    setTimeout(() => { closeAsked = false; }, 8000);
    const id = Date.now();
    let answered = false;
    const pong = (_e, v) => { if (v === id) answered = true; };
    ipcMain.on('app:pong', pong);
    abortAI();
    win.webContents.send('app:ping', id);
    setTimeout(() => {
      ipcMain.removeListener('app:pong', pong);
      if (!answered && win && !win.isDestroyed()) win.destroy();
    }, 2500);
  });
  win.on('unresponsive', () => { if (win && !win.isDestroyed() && closeAsked) win.destroy(); });

  if (SCREENSHOT) {
    // Modo de verificação: desenha a janela fora da tela, roda um roteiro e salva a imagem.
    // Capturas no meio do roteiro (só existe neste modo de verificação).
    ipcMain.handle('test:shot', async (_e, file) => {
      if (typeof file !== 'string' || !file.endsWith('.png')) return false;
      const img = await win.webContents.capturePage();
      fs.writeFileSync(file, img.toPNG());
      return true;
    });
    win.webContents.once('did-finish-load', async () => {
      try {
        await new Promise((r) => setTimeout(r, 1200));
        if (SCRIPT) await win.webContents.executeJavaScript(fs.readFileSync(SCRIPT, 'utf8'));
        await new Promise((r) => setTimeout(r, 900));
        const img = await win.webContents.capturePage();
        fs.writeFileSync(SCREENSHOT, img.toPNG());
        console.log(`screenshot: ${SCREENSHOT}`);
      } catch (err) {
        console.error('screenshot failed', err);
        process.exitCode = 1;
      }
      // Sem perguntar sobre trabalho não salvo: o perfil de teste é descartável.
      if (win && !win.isDestroyed()) win.destroy();
      app.quit();
    });
    win.webContents.on('console-message', (e) => {
      const level = e.level ?? 'info';
      if (level === 'error' || level === 'warning' || level === 3 || level === 2) console.log(`[renderer ${level}] ${e.message}`);
    });
  }
}

// ---------- IPC ----------
function handle(name, fn) {
  ipcMain.handle(name, async (_e, ...args) => fn(...args));
}

// ---------- limpeza da antiga IA local ----------
// A IA agora roda só na nuvem. Os modelos que versões anteriores baixaram para o
// perfil (centenas de MB) são apagados uma vez; nada mais é baixado.
function removeOldModels() {
  const dir = path.join(app.getPath('userData'), 'models');
  if (!fs.existsSync(dir)) return;
  fs.rm(dir, { recursive: true, force: true }, (err) => { if (err) console.error('limpeza dos modelos:', err.message); });
}
app.whenReady().then(removeOldModels);
app.on('will-quit', () => abortAI());
handle('ai:abort', () => { abortAI(); return true; });

handle('app:info', () => {
  const safePath = (k) => { try { return app.getPath(k); } catch { return ''; } };
  return {
    version: VERSION, platform: process.platform, locale: app.getLocale(),
    systemLocales: app.getPreferredSystemLanguages?.() || [], omarchyLanguage: omarchyLanguage(),
    home: HOME, pictures: safePath('pictures'), videos: safePath('videos'), music: safePath('music'),
    downloads: safePath('downloads'), desktop: safePath('desktop'), screenshot: !!SCREENSHOT,
  };
});
// ---------- Tornar o GCP-Fluid o programa padrão para fotos, vídeos e músicas ----------
const DEFAULT_MIMES = [
  'image/jpeg', 'image/jpg', 'image/pjpeg', 'image/png', 'image/apng', 'image/webp', 'image/gif', 'image/bmp', 'image/avif', 'image/tiff', 'image/heic', 'image/heif', 'image/svg+xml', 'image/x-icon',
  'image/x-adobe-dng', 'image/x-canon-cr2', 'image/x-canon-cr3', 'image/x-canon-crw', 'image/x-nikon-nef', 'image/x-nikon-nrw', 'image/x-sony-arw', 'image/x-sony-srf', 'image/x-sony-sr2', 'image/x-fuji-raf', 'image/x-olympus-orf', 'image/x-panasonic-rw2', 'image/x-panasonic-raw', 'image/x-pentax-pef', 'image/x-samsung-srw', 'image/x-sigma-x3f',
  'video/mp4', 'video/x-m4v', 'video/quicktime', 'video/webm', 'video/x-matroska', 'video/x-msvideo', 'video/ogg', 'video/3gpp', 'video/3gpp2', 'video/x-ms-wmv', 'video/x-flv', 'video/mpeg', 'video/x-ms-asf',
  'audio/mpeg', 'audio/mp3', 'audio/x-mp3', 'audio/flac', 'audio/x-flac', 'audio/wav', 'audio/x-wav', 'audio/vnd.wave', 'audio/ogg', 'audio/x-vorbis+ogg', 'audio/opus', 'audio/x-opus+ogg', 'audio/mp4', 'audio/x-m4a', 'audio/x-m4b', 'audio/aac', 'audio/x-aac',
  'audio/x-ms-wma', 'audio/aiff', 'audio/x-aiff', 'audio/amr', 'audio/x-ape', 'audio/x-wavpack', 'audio/x-musepack', 'audio/x-caf', 'audio/ac3', 'audio/x-matroska', 'audio/x-speex',
];
// Extensões associadas (sem .ts/.mts, que também são arquivos de programação).
const DEFAULT_EXTS = [...MEDIA_EXT].filter((e) => !['.ts', '.mts'].includes(e));
const MAC_UTIS = [
  'public.jpeg', 'public.png', 'org.webmproject.webp', 'com.compuserve.gif', 'com.microsoft.bmp', 'public.avif', 'public.tiff', 'public.heic', 'public.heif', 'public.svg-image', 'public.camera-raw-image', 'com.adobe.raw-image',
  'com.canon.cr2-raw-image', 'com.canon.cr3-raw-image', 'com.nikon.raw-image', 'com.sony.arw-raw-image', 'com.fuji.raw-image', 'com.olympus.raw-image', 'com.panasonic.rw2-raw-image',
  'public.mpeg-4', 'com.apple.m4v-video', 'com.apple.quicktime-movie', 'org.webmproject.webm', 'org.matroska.mkv', 'public.avi', 'public.3gpp', 'com.microsoft.windows-media-wmv', 'public.mpeg',
  'public.mp3', 'org.xiph.flac', 'com.microsoft.waveform-audio', 'org.xiph.ogg', 'org.xiph.opus', 'com.apple.m4a-audio', 'public.aac-audio', 'com.microsoft.windows-media-wma', 'public.aiff-audio', 'public.aifc-audio', 'org.3gpp.adaptive-multi-rate-audio', 'com.apple.coreaudio-format',
];
function runCmd(cmd, args, opts = {}) {
  return new Promise((resolve) => execFile(cmd, args, { timeout: 30000, windowsHide: true, ...opts }, (err, stdout, stderr) => resolve({ ok: !err, out: String(stdout || ''), err: String(stderr || err?.message || '') })));
}
async function linuxDesktopFile() {
  const name = `${APP_ID}.desktop`;
  const dirs = [path.join(HOME, '.local/share/applications'), '/usr/share/applications', '/usr/local/share/applications', '/var/lib/flatpak/exports/share/applications'];
  for (const d of dirs) if (fs.existsSync(path.join(d, name))) return name;
  // AppImage ou pacote .tar.gz: cria o atalho do usuário apontando para este executável.
  const exec = process.env.APPIMAGE || process.execPath;
  const dir = dirs[0];
  await fs.promises.mkdir(dir, { recursive: true });
  const icon = [path.join(process.resourcesPath || '', 'icon.png'), path.join(__dirname, 'build/icon.png')].find((f) => f && fs.existsSync(f)) || APP_ID;
  const entry = ['[Desktop Entry]', 'Type=Application', 'Name=GCP-Fluid Mídia', 'GenericName=Central e editor de mídias', `Exec="${exec}" %U`, `Icon=${icon}`, 'Terminal=false',
    'Categories=AudioVideo;Graphics;', `MimeType=${DEFAULT_MIMES.join(';')};`, `StartupWMClass=${APP_ID}`, ''].join('\n');
  await fs.promises.writeFile(path.join(dir, name), entry);
  await runCmd('update-desktop-database', [dir]);
  return name;
}
handle('app:set-default', async () => {
  try {
    if (process.platform === 'linux') {
      const desktop = await linuxDesktopFile();
      const r = await runCmd('xdg-mime', ['default', desktop, ...DEFAULT_MIMES]);
      if (r.ok) return { ok: true, method: 'xdg-mime', count: DEFAULT_MIMES.length };
      // Sem xdg-mime: grava direto no mimeapps.list do usuário (padrão freedesktop).
      const file = path.join(process.env.XDG_CONFIG_HOME || path.join(HOME, '.config'), 'mimeapps.list');
      let text = '';
      try { text = await fs.promises.readFile(file, 'utf8'); } catch { /* novo */ }
      const lines = text ? text.split(/\r?\n/) : [];
      let start = lines.findIndex((l) => l.trim() === '[Default Applications]');
      if (start < 0) { if (lines.length && lines[lines.length - 1] !== '') lines.push(''); lines.push('[Default Applications]'); start = lines.length - 1; }
      let end = lines.findIndex((l, i) => i > start && /^\[.+\]$/.test(l.trim()));
      if (end < 0) end = lines.length;
      const keep = lines.slice(start + 1, end).filter((l) => !DEFAULT_MIMES.includes(l.split('=')[0].trim()));
      const sect = [...keep.filter((l) => l.trim()), ...DEFAULT_MIMES.map((m) => `${m}=${desktop}`), ''];
      lines.splice(start + 1, end - start - 1, ...sect);
      await fs.promises.mkdir(path.dirname(file), { recursive: true });
      await fs.promises.writeFile(file, lines.join('\n'));
      return { ok: true, method: 'mimeapps', count: DEFAULT_MIMES.length };
    }
    if (process.platform === 'win32') {
      // Registra o programa nas "Aplicações padrão" do Windows (por usuário) e abre a página dele.
      const exe = process.execPath.replace(/\\/g, '\\\\');
      const prog = 'GCPFluid.Media';
      const capKey = 'HKEY_CURRENT_USER\\Software\\GestaoCulturalPro\\GCP-Fluid Midia\\Capabilities';
      const lines = ['Windows Registry Editor Version 5.00', '',
        `[HKEY_CURRENT_USER\\Software\\Classes\\${prog}]`, '@="GCP-Fluid Mídia"', '',
        `[HKEY_CURRENT_USER\\Software\\Classes\\${prog}\\DefaultIcon]`, `@="\\"${exe}\\",0"`, '',
        `[HKEY_CURRENT_USER\\Software\\Classes\\${prog}\\shell\\open\\command]`, `@="\\"${exe}\\" \\"%1\\""`, '',
        `[${capKey}]`, '"ApplicationName"="GCP-Fluid Mídia"', '"ApplicationDescription"="Central e editor de fotos, vídeos e músicas"', '',
        `[${capKey}\\FileAssociations]`, ...DEFAULT_EXTS.map((e) => `"${e}"="${prog}"`), '',
        '[HKEY_CURRENT_USER\\Software\\RegisteredApplications]', '"GCP-Fluid Mídia"="Software\\\\GestaoCulturalPro\\\\GCP-Fluid Midia\\\\Capabilities"', '',
        ...DEFAULT_EXTS.flatMap((e) => [`[HKEY_CURRENT_USER\\Software\\Classes\\${e}\\OpenWithProgids]`, `"${prog}"=""`, '']),
      ];
      const regFile = path.join(os.tmpdir(), `gcp-fluid-default-${Date.now()}.reg`);
      await fs.promises.writeFile(regFile, Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(lines.join('\r\n'), 'utf16le')]));
      const r = await runCmd('reg', ['import', regFile]);
      fs.promises.rm(regFile, { force: true }).catch(() => {});
      // O Windows 10/11 exige que a própria pessoa confirme o padrão: abre direto a página do app.
      await shell.openExternal(`ms-settings:defaultapps?registeredAppUser=${encodeURIComponent('GCP-Fluid Mídia')}`).catch(() => shell.openExternal('ms-settings:defaultapps'));
      return { ok: r.ok, method: 'windows-settings', count: DEFAULT_EXTS.length, error: r.ok ? '' : r.err };
    }
    if (process.platform === 'darwin') {
      const bundle = 'br.com.gestaoculturalpro.gcpfluidphoto';
      const js = `ObjC.import('CoreServices'); var ids = ${JSON.stringify(MAC_UTIS)}; var ok = 0;
        for (var i = 0; i < ids.length; i++) { try { if ($.LSSetDefaultRoleHandlerForContentType($(ids[i]), 0xFFFFFFFF, $('${bundle}')) === 0) ok++; } catch (e) {} }
        ok;`;
      const r = await runCmd('osascript', ['-l', 'JavaScript', '-e', js]);
      const n = Number(r.out.trim()) || 0;
      return { ok: n > 0, method: 'launch-services', count: n, error: n ? '' : (r.err || 'sem permissão') };
    }
    return { ok: false, method: 'none' };
  } catch (e) { return { ok: false, error: String(e.message || e) }; }
});
handle('app:open-default-settings', async () => {
  if (process.platform === 'win32') await shell.openExternal('ms-settings:defaultapps');
  else if (process.platform === 'darwin') await shell.openExternal('x-apple.systempreferences:com.apple.preference.general');
  return true;
});
handle('app:pending-files', () => { const f = pendingFiles; pendingFiles = []; return f; });
handle('settings:get', () => readJSON(settingsFile(), {}));
handle('settings:set', async (s) => { await writeAtomic(settingsFile(), JSON.stringify(s, null, 2)); return true; });

handle('keys:status', () => {
  const k = loadKeys();
  const out = {};
  for (const [name, v] of Object.entries(k)) out[name] = typeof v === 'string' && v ? (name === 'ollamaUrl' ? v : `••••${v.slice(-4)}`) : '';
  return out;
});
handle('keys:set', async (name, value) => {
  const k = loadKeys();
  if (value) k[name] = String(value).trim(); else delete k[name];
  await saveKeys(k);
  return true;
});
handle('ai:request', (req) => aiRequest(req));
// Atualizações direto das Releases do GitHub (baixa, confere e aplica).
const { Updater } = require('./updater.js');
const updater = new Updater({ send: (ch, data) => { try { win?.webContents.send(ch, data); } catch { /* janela fechada */ } } });
handle('update:check', () => updater.check());
handle('update:install', () => updater.install());
handle('net:fetch-json', async (url) => {
  try { const r = await fetch(url, { headers: { 'User-Agent': 'GCP-Fluid-Midia/2.1 (https://github.com/cliqueprojeto/GCP-Fluid-Midia)' } }); return { ok: r.ok, status: r.status, json: r.ok ? await r.json() : null }; }
  catch (e) { return { ok: false, error: String(e) }; }
});

// ---------- Legendas: arquivos ao lado do vídeo e busca na maior base de legendas ----------
const SUB_EXT = new Set(['.srt', '.vtt', '.ass', '.ssa', '.sub']);
const LANG_GUESS = { pt: 'pt', por: 'pt', ptbr: 'pt-BR', 'pt-br': 'pt-BR', br: 'pt-BR', portuguese: 'pt', portugues: 'pt', en: 'en', eng: 'en', english: 'en', es: 'es', spa: 'es', spanish: 'es', espanol: 'es', fr: 'fr', fre: 'fr', it: 'it', ita: 'it', de: 'de', ger: 'de', ja: 'ja', jpn: 'ja' };
function guessLang(name) {
  const parts = String(name).toLowerCase().replace(/\.[^.]+$/, '').split(/[.\-_\s[\]()]+/).reverse();
  for (const p of parts) if (LANG_GUESS[p]) return LANG_GUESS[p];
  return '';
}
handle('subs:siblings', async (videoPath) => {
  if (typeof videoPath !== 'string' || !path.isAbsolute(videoPath)) return [];
  const dir = path.dirname(videoPath);
  const stem = path.basename(videoPath, path.extname(videoPath)).toLowerCase();
  let names = [];
  try { names = await fsp.readdir(dir); } catch { return []; }
  const out = [];
  for (const n of names) {
    const ext = path.extname(n).toLowerCase();
    if (!SUB_EXT.has(ext)) continue;
    const base = n.slice(0, -ext.length).toLowerCase();
    // mesmo nome do vídeo (com ou sem idioma no fim) ou pasta com um único vídeo
    if (base === stem || base.startsWith(`${stem}.`) || base.startsWith(`${stem}_`) || base.startsWith(`${stem} `)) out.push({ path: path.join(dir, n), name: n, lang: guessLang(n) });
  }
  if (!out.length) for (const n of names) { const ext = path.extname(n).toLowerCase(); if (SUB_EXT.has(ext)) out.push({ path: path.join(dir, n), name: n, lang: guessLang(n), loose: true }); }
  return out.slice(0, 40);
});
handle('subs:read', async (p) => {
  if (typeof p !== 'string' || !SUB_EXT.has(path.extname(p).toLowerCase())) return null;
  try {
    const buf = await fsp.readFile(p);
    if (buf.length > 8 * 1024 * 1024) return null;
    let txt = buf.toString('utf8');
    // legendas antigas em Latin-1/Windows-1252
    if (txt.includes('�')) txt = buf.toString('latin1');
    return txt.replace(/^﻿/, '');
  } catch { return null; }
});
// Hash do arquivo (64 KB do início + 64 KB do fim + tamanho): acha a legenda exata deste vídeo.
async function movieHash(p) {
  const fh = await fsp.open(p, 'r');
  try {
    const { size } = await fh.stat();
    if (size < 131072) return null;
    const head = Buffer.alloc(65536), tail = Buffer.alloc(65536);
    await fh.read(head, 0, 65536, 0);
    await fh.read(tail, 0, 65536, size - 65536);
    let h = BigInt(size);
    const MASK = (1n << 64n) - 1n;
    for (const b of [head, tail]) for (let i = 0; i < 65536; i += 8) h = (h + b.readBigUInt64LE(i)) & MASK;
    return { hash: h.toString(16).padStart(16, '0'), size };
  } finally { await fh.close(); }
}
const SUBS_UA = `GCPFluidMidia v${VERSION}`;
handle('subs:search', async ({ videoPath = '', query = '', langs = 'pt-br,pt-pt,en', season, episode } = {}) => {
  const key = loadKeys().opensubtitles;
  if (!key) return { ok: false, error: 'no-key' };
  const q = new URLSearchParams();
  const L = String(langs).toLowerCase().split(',').map((x) => x.trim()).filter((x) => /^[a-z]{2}(-[a-z]{2})?$/.test(x)).sort();
  if (L.length) q.set('languages', L.join(','));
  if (videoPath && path.isAbsolute(videoPath)) { try { const mh = await movieHash(videoPath); if (mh) q.set('moviehash', mh.hash); } catch { /* sem hash */ } }
  if (query) q.set('query', String(query).slice(0, 200).toLowerCase());
  if (season) q.set('season_number', String(+season));
  if (episode) q.set('episode_number', String(+episode));
  if (!q.has('query') && !q.has('moviehash')) return { ok: false, error: 'no-query' };
  try {
    const r = await fetch(`https://api.opensubtitles.com/api/v1/subtitles?${q}`, { headers: { 'Api-Key': key, 'User-Agent': SUBS_UA, Accept: 'application/json' } });
    if (r.status === 401 || r.status === 403) return { ok: false, error: 'bad-key' };
    if (!r.ok) return { ok: false, error: `HTTP ${r.status}` };
    const j = await r.json();
    const items = (j.data || []).map((d) => {
      const a = d.attributes || {};
      const f = (a.files || [])[0] || {};
      return {
        id: f.file_id, name: f.file_name || a.release || '', release: a.release || '', lang: a.language || '',
        downloads: a.download_count || 0, rating: a.ratings || 0, hearing: !!a.hearing_impaired, machine: !!a.machine_translated || !!a.ai_translated,
        exact: !!a.moviehash_match, fps: a.fps || 0, title: a.feature_details?.title || '', year: a.feature_details?.year || '',
        season: a.feature_details?.season_number || 0, episode: a.feature_details?.episode_number || 0,
      };
    }).filter((x) => x.id);
    return { ok: true, items };
  } catch (e) { return { ok: false, error: String(e.message || e) }; }
});
// Baixa a legenda escolhida e salva ao lado do vídeo (nome do vídeo + idioma).
handle('subs:download', async ({ id, videoPath, lang = '' } = {}) => {
  const key = loadKeys().opensubtitles;
  if (!key) return { ok: false, error: 'no-key' };
  if (!id || typeof videoPath !== 'string' || !path.isAbsolute(videoPath)) return { ok: false, error: 'args' };
  try {
    const r = await fetch('https://api.opensubtitles.com/api/v1/download', { method: 'POST', headers: { 'Api-Key': key, 'User-Agent': SUBS_UA, 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify({ file_id: Number(id), sub_format: 'srt' }) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j.link) return { ok: false, error: j.message || `HTTP ${r.status}`, remaining: j.remaining };
    const f = await fetch(j.link, { headers: { 'User-Agent': SUBS_UA } });
    if (!f.ok) return { ok: false, error: `HTTP ${f.status}` };
    const buf = Buffer.from(await f.arrayBuffer());
    const stem = videoPath.slice(0, -path.extname(videoPath).length || undefined);
    const tag = String(lang || '').replace(/[^a-z-]/gi, '').toLowerCase();
    let dest = `${stem}${tag ? `.${tag}` : ''}.srt`;
    if (fs.existsSync(dest)) { let n = 2; while (fs.existsSync(`${stem}${tag ? `.${tag}` : ''}.${n}.srt`)) n++; dest = `${stem}${tag ? `.${tag}` : ''}.${n}.srt`; }
    await fsp.writeFile(dest, buf);
    return { ok: true, path: dest, remaining: j.remaining };
  } catch (e) { return { ok: false, error: String(e.message || e) }; }
});

// Acervo colaborativo de discos (API oficial; usa a chave pessoal opcional do usuário).
handle('net:catalog', async (pathQ) => {
  const token = loadKeys().catalog;
  if (!token) return { ok: false, error: 'no-key' };
  const p = String(pathQ || '');
  if (!/^\/(database\/search|releases\/\d+|masters\/\d+)(\?|$)/.test(p)) return { ok: false, error: 'path' };
  try {
    const r = await fetch(`https://api.discogs.com${p}`, { headers: { 'User-Agent': 'GCP-Fluid-Midia/2.4', Authorization: `Discogs token=${token}` } });
    return { ok: r.ok, status: r.status, json: r.ok ? await r.json() : null };
  } catch (e) { return { ok: false, error: String(e) }; }
});

// Texto de fontes públicas conhecidas (perfis de lente do lensfun no GitHub).
const TEXT_HOSTS = new Set(['raw.githubusercontent.com', 'api.github.com']);
handle('net:fetch-text', async (url) => {
  try {
    const u = new URL(url);
    if (u.protocol !== 'https:' || !TEXT_HOSTS.has(u.hostname)) return { ok: false, error: 'host' };
    const r = await fetch(url, { headers: { 'User-Agent': 'GCP-Fluid-Midia/2.1' } });
    const text = r.ok ? await r.text() : null;
    return { ok: r.ok, status: r.status, text: text && text.length < 16e6 ? text : null };
  } catch (e) { return { ok: false, error: String(e) }; }
});

// ---------- Rede P2P de músicas (busca e download entre usuários) ----------
let p2p = null;
function getP2P() {
  if (p2p) return p2p;
  const { P2P } = require('./p2p.js');
  let music = HOME;
  try { music = app.getPath('music'); } catch { /* sem pasta Músicas */ }
  const custom = readJSON(settingsFile(), {})?.p2pDir;
  p2p = new P2P({ downloadsDir: custom && path.isAbsolute(custom) ? custom : path.join(music, 'GCP-Fluid P2P') });
  const fwd = (type) => (data) => { try { win?.webContents.send('p2p-event', { type, data }); } catch { /* janela fechada */ } };
  p2p.on('status', fwd('status'));
  p2p.on('results', fwd('results'));
  p2p.on('transfer', fwd('transfer'));
  p2p.on('error', fwd('error'));
  return p2p;
}
handle('p2p:status', () => ({ ...getP2P().status(), hasAccount: !!loadKeys().p2pUser, savedUser: loadKeys().p2pUser || '', dir: getP2P().downloadsDir }));
handle('p2p:login', async (user, pass, opts = {}) => {
  const k = loadKeys();
  if (opts.auto && !k.p2pUser) {
    // Conta própria gerada na primeira entrada (a rede cria a conta no primeiro login).
    k.p2pUser = `gcpfluid_${crypto.randomBytes(4).toString('hex')}`;
    k.p2pPass = crypto.randomBytes(12).toString('base64url');
    await saveKeys(k);
  }
  const u = String(user || k.p2pUser || '').trim();
  const p = String(pass || k.p2pPass || '');
  if (!u || !p) return { ok: false, error: 'no-account' };
  const r = await getP2P().login(u, p);
  if (r.ok && (user || pass)) { k.p2pUser = u; k.p2pPass = p; await saveKeys(k); }
  return r;
});
handle('p2p:logout', () => { getP2P().logout(); return true; });
handle('p2p:forget', async () => { const k = loadKeys(); delete k.p2pUser; delete k.p2pPass; await saveKeys(k); getP2P().logout(); return true; });
handle('p2p:search', (q, kind) => getP2P().search(String(q || '').slice(0, 200), kind === 'video' ? 'video' : 'audio'));
handle('p2p:browse', (user, fresh) => getP2P().browse(String(user || '').trim(), !!fresh));
// sub: subpasta (ex.: "Artista - Álbum/CD1") dentro da pasta de downloads P2P.
// Vídeos (filmes, séries) vão para a pasta de vídeos escolhida (padrão: Vídeos/GCP-Fluid P2P).
function p2pVideoDir() {
  const custom = readJSON(settingsFile(), {})?.p2pVideoDir;
  if (custom && path.isAbsolute(custom)) return custom;
  let v = HOME;
  try { v = app.getPath('videos'); } catch { /* sem pasta Vídeos */ }
  return path.join(v, 'GCP-Fluid P2P');
}
handle('p2p:download', (item, sub, kind) => {
  const parts = String(sub || '').split(/[\\/]/).map((x) => x.replace(/[<>:"|?*\0]/g, '_').replace(/^\.+$/, '').trim()).filter(Boolean);
  const root = kind === 'video' ? p2pVideoDir() : getP2P().downloadsDir;
  return getP2P().download(item, parts.length || kind === 'video' ? path.join(root, ...parts) : null);
});
handle('p2p:video-dir', () => p2pVideoDir());
handle('p2p:cancel', (id) => getP2P().cancel(id));
handle('p2p:set-dir', async (dir) => {
  let music = HOME;
  try { music = app.getPath('music'); } catch { /* sem pasta Músicas */ }
  const d = dir && path.isAbsolute(String(dir)) ? String(dir) : path.join(music, 'GCP-Fluid P2P');
  try { await fsp.mkdir(d, { recursive: true }); } catch { return { ok: false }; }
  getP2P().downloadsDir = d;
  return { ok: true, dir: d };
});
handle('p2p:retry', (id) => getP2P().retry(id));
handle('p2p:clear', () => getP2P().clearDone());
app.on('will-quit', () => { try { p2p?.logout(); } catch { /* ok */ } });

// Motor de download embutido, tags, volumes externos e páginas de cifras: media-tools.js
require('./media-tools.js')({ handle, getWin: () => win, profileDir: PROFILE_DIR, listMedia: (dir, rec) => listImages(dir, rec) });

handle('theme:omarchy', () => readOmarchyTheme());
handle('theme:rounding', () => getRounding());
handle('theme:icon-svg', (t) => iconSVG(t || readOmarchyTheme()));

handle('fs:open-dialog', async (opts = {}) => {
  const r = await dialog.showOpenDialog(win, {
    title: opts.title,
    defaultPath: opts.defaultPath || app.getPath('pictures'),
    properties: opts.folder ? ['openDirectory', 'multiSelections'] : ['openFile', 'multiSelections'],
    filters: opts.folder ? undefined : [{ name: opts.filterName || 'Imagens e Vídeos', extensions: Array.isArray(opts.extensions) && opts.extensions.length ? opts.extensions.map((e) => String(e).replace(/[^a-z0-9]/gi, '')).filter(Boolean) : [...MEDIA_EXT].map((e) => e.slice(1)) }],
  });
  return r.canceled ? [] : r.filePaths;
});
handle('fs:save-dialog', async (opts = {}) => {
  const r = await dialog.showSaveDialog(win, {
    title: opts.title,
    defaultPath: opts.defaultPath,
    filters: opts.filters,
  });
  return r.canceled ? null : r.filePath;
});
handle('fs:read', async (p) => new Uint8Array(await fsp.readFile(p)));
handle('fs:read-head', async (p, maxBytes = 131072) => {
  const fh = await fsp.open(p, 'r');
  try {
    const n = Math.max(1024, Math.min(2 * 1024 * 1024, Number(maxBytes) || 131072));
    const buf = Buffer.allocUnsafe(n);
    const { bytesRead } = await fh.read(buf, 0, n, 0);
    return new Uint8Array(buf.buffer, buf.byteOffset, bytesRead);
  } finally {
    await fh.close();
  }
});
handle('fs:stat', async (p) => { const s = await fsp.stat(p); return { size: s.size, mtime: s.mtimeMs, ctime: s.ctimeMs }; });
handle('fs:list-images', (dir, recursive) => listImages(dir, !!recursive));
handle('fs:write', async (p, bytes) => {
  // Nunca sobrescreve pela metade: grava num temporário ao lado e renomeia.
  await writeAtomic(p, Buffer.from(bytes));
  return true;
});
handle('fs:trash', async (p) => { await shell.trashItem(p); return true; });
handle('fs:reveal', (p) => shell.showItemInFolder(p));
handle('fs:exists', (p) => fs.existsSync(p));
handle('fs:move', async (from, to) => {
  await fsp.mkdir(path.dirname(to), { recursive: true });
  try { await fsp.rename(from, to); }
  catch (err) {
    if (err?.code === 'EXDEV') { await fsp.copyFile(from, to); await fsp.unlink(from); }
    else throw err;
  }
  return true;
});
handle('fs:copy', async (from, to) => {
  await fsp.mkdir(path.dirname(to), { recursive: true });
  await fsp.copyFile(from, to);
  return true;
});

// Observação automática das pastas da biblioteca (atualiza no app quando arquivos entram/saem).
const sourceWatchers = new Map();
let watchDebounce = null;
function setWatchedSources(dirs) {
  const wanted = new Set((Array.isArray(dirs) ? dirs : []).filter((d) => typeof d === 'string' && path.isAbsolute(d) && fs.existsSync(d)));
  for (const [dir, w] of sourceWatchers.entries()) {
    if (!wanted.has(dir)) { try { w.close(); } catch { /* fechado */ } sourceWatchers.delete(dir); }
  }
  for (const dir of wanted) {
    if (sourceWatchers.has(dir)) continue;
    try {
      const w = fs.watch(dir, { persistent: false }, () => {
        clearTimeout(watchDebounce);
        watchDebounce = setTimeout(() => { try { win?.webContents.send('sources-changed', dir); } catch { /* janela fechada */ } }, 900);
      });
      w.on('error', () => { try { w.close(); } catch { /* ok */ } sourceWatchers.delete(dir); });
      sourceWatchers.set(dir, w);
    } catch { /* pasta sem suporte a watch */ }
  }
  return sourceWatchers.size;
}
handle('fs:watch-sources', (dirs) => setWatchedSources(dirs));

// ---------- permissões rápidas no macOS ----------
async function checkMacPermissions() {
  if (process.platform !== 'darwin') return null;
  const testDir = async (id, dir) => {
    try {
      await fsp.readdir(dir);
      return { id, path: dir, ok: true };
    } catch (err) {
      return { id, path: dir, ok: false, code: err?.code || 'EPERM' };
    }
  };
  // O macOS exibe as solicitações de acesso uma de cada vez.
  const folders = [];
  for (const id of ['pictures', 'desktop', 'documents', 'downloads', 'music', 'videos']) {
    folders.push(await testDir(id, app.getPath(id)));
  }
  return {
    platform: 'darwin', arch: process.arch, folders,
    microphone: systemPreferences.getMediaAccessStatus('microphone'),
    allOk: folders.every((f) => f.ok),
  };
}
handle('system:request-microphone', async () => {
  if (process.platform !== 'darwin' || SCREENSHOT) return false;
  return systemPreferences.askForMediaAccess('microphone');
});
handle('system:mac-permissions', () => checkMacPermissions());
handle('system:open-mac-privacy', async (pane = 'files') => {
  if (process.platform !== 'darwin') return false;
  const urls = {
    files: 'x-apple.systempreferences:com.apple.preference.security?Privacy_FilesAndFolders',
    fullDisk: 'x-apple.systempreferences:com.apple.preference.security?Privacy_AllFiles',
    photos: 'x-apple.systempreferences:com.apple.preference.security?Privacy_Photos',
    microphone: 'x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone',
    camera: 'x-apple.systempreferences:com.apple.preference.security?Privacy_Camera',
    security: 'x-apple.systempreferences:com.apple.preference.security?General',
  };
  await shell.openExternal(urls[pane] || urls.files);
  return true;
});

// ---------- área de transferência ----------
// O Electron 44 trocou writeImage/readImage pela API assíncrona com ClipboardItem,
// e a leitura de imagens no Wayland volta vazia. Gravar usa o ClipboardItem (ou o
// wl-copy do sistema); ler usa o wl-paste, com o Electron como reserva.
function runBuf(cmd, args, input) {
  return new Promise((resolve, reject) => {
    const { execFile } = require('node:child_process');
    const child = execFile(cmd, args, { encoding: 'buffer', maxBuffer: 512 * 1024 * 1024, timeout: 5000 }, (err, out) => (err ? reject(err) : resolve(out)));
    if (input) child.stdin.end(input); else child.stdin.end();
  });
}
const wayland = () => !!process.env.WAYLAND_DISPLAY;
const IMG_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/bmp', 'image/gif', 'image/avif', 'image/tiff'];

async function clipWriteImage(bytes) {
  const buf = Buffer.from(bytes);
  if (typeof clipboard.writeImage === 'function') { clipboard.writeImage(nativeImage.createFromBuffer(buf)); return true; }
  try {
    const { ClipboardItem } = require('electron');
    await clipboard.write([new ClipboardItem({ 'image/png': new Blob([buf], { type: 'image/png' }) })]);
    return true;
  } catch (err) {
    if (!wayland()) throw err;
    await runBuf('wl-copy', ['--type', 'image/png'], buf);
    return true;
  }
}

function pathFromList(list) {
  const first = String(list || '').split(/\r?\n/).map((l) => l.trim()).find((l) => l.startsWith('file://') || l.startsWith('/'));
  if (!first) return null;
  const p = first.startsWith('file://') ? decodeURIComponent(new URL(first).pathname) : first;
  return IMAGE_EXT.has(path.extname(p).toLowerCase()) && fs.existsSync(p) ? p : null;
}

async function clipReadImage() {
  if (typeof clipboard.readImage === 'function') { const img = clipboard.readImage(); if (!img.isEmpty()) return new Uint8Array(img.toPNG()); }
  if (wayland()) {
    const types = (await runBuf('wl-paste', ['--list-types']).catch(() => Buffer.alloc(0))).toString().split('\n').map((x) => x.trim());
    const ty = IMG_TYPES.find((x) => types.includes(x));
    if (ty) { const b = await runBuf('wl-paste', ['--no-newline', '--type', ty]).catch(() => null); if (b?.length) return new Uint8Array(b); }
    // Gerenciadores de arquivos copiam caminhos, não pixels.
    if (types.includes('text/uri-list')) { const p = pathFromList((await runBuf('wl-paste', ['--no-newline', '--type', 'text/uri-list']).catch(() => '')).toString()); if (p) return { path: p }; }
  }
  try {
    for (const it of await clipboard.read()) for (const ty of it.types || []) {
      if (IMG_TYPES.includes(ty)) return new Uint8Array(await (await it.getType(ty)).arrayBuffer());
      if (ty === 'text/uri-list') { const p = pathFromList(await (await it.getType(ty)).text()); if (p) return { path: p }; }
    }
  } catch { /* sem a API nova: segue para o texto */ }
  const p = pathFromList(String((await clipboard.readText()) || '').trim());
  return p ? { path: p } : null;
}
handle('clip:read-image', () => clipReadImage());
handle('clip:write-image', (bytes) => clipWriteImage(bytes));
handle('clip:write-text', async (t) => { await clipboard.writeText(String(t)); return true; });
// Registro de erros (sem chaves: o app já limpa a mensagem). Fica no perfil e
// troca de arquivo ao passar de 512 KB.
handle('log:error', async (e) => {
  const file = path.join(app.getPath('userData'), 'errors.log');
  try {
    const st = await fsp.stat(file).catch(() => null);
    if (st && st.size > 512 * 1024) await fsp.rename(file, path.join(app.getPath('userData'), 'errors.old.log')).catch(() => {});
    const line = JSON.stringify({ at: new Date().toISOString(), version: app.getVersion(), code: String(e?.code || '').slice(0, 40), context: String(e?.context || '').slice(0, 120), message: String(e?.message || '').slice(0, 2000), stack: String(e?.stack || '').slice(0, 4000) });
    await fsp.appendFile(file, `${line}\n`, { mode: 0o600 });
  } catch { /* sem registro, segue */ }
  return true;
});

// Arquivos na área de transferência (como o gerenciador de arquivos copia):
// colar numa conversa anexa o arquivo, e a figurinha .webp vai como figurinha.
async function clipWriteFiles(files) {
  const list = files.filter((f) => typeof f === 'string' && path.isAbsolute(f) && fs.existsSync(f));
  if (!list.length) return false;
  const uris = list.map((f) => require('node:url').pathToFileURL(f).href);
  if (wayland()) {
    try { await runBuf('wl-copy', ['--type', 'text/uri-list'], Buffer.from(uris.join('\r\n') + '\r\n')); return true; } catch { /* segue */ }
  }
  await clipboard.writeText(uris.join('\n'));
  return true;
}
handle('clip:write-files', (files) => clipWriteFiles(Array.isArray(files) ? files : [files]));

// ---------- WhatsApp ----------
// Abre o WhatsApp que existir: o app instalado (inclusive o web app do
// Omarchy, que é um .desktop) ou o WhatsApp Web no navegador padrão.
function desktopDirs() {
  const dataHome = process.env.XDG_DATA_HOME || path.join(HOME, '.local/share');
  const dirs = (process.env.XDG_DATA_DIRS || '/usr/local/share:/usr/share').split(':');
  return [dataHome, ...dirs, '/var/lib/flatpak/exports/share', path.join(HOME, '.local/share/flatpak/exports/share')].map((d) => path.join(d, 'applications'));
}
function findWhatsAppEntry() {
  for (const dir of desktopDirs()) {
    let names = [];
    try { names = fs.readdirSync(dir); } catch { continue; }
    for (const n of names) {
      if (!n.endsWith('.desktop')) continue;
      let txt = '';
      try { txt = fs.readFileSync(path.join(dir, n), 'utf8'); } catch { continue; }
      const name = /^Name=(.*)$/m.exec(txt)?.[1] || '';
      if (!/whats\s*app|zapzap|whatsie|whatsdesk/i.test(`${n} ${name}`)) continue;
      if (/^NoDisplay=true/m.test(txt) || /^Hidden=true/m.test(txt)) continue;
      const exec = /^Exec=(.*)$/m.exec(txt)?.[1];
      if (exec) return { file: path.join(dir, n), exec };
    }
  }
  return null;
}
function splitExec(exec) {
  const out = [];
  const re = /"((?:[^"\\]|\\.)*)"|(\S+)/g;
  let m;
  while ((m = re.exec(exec))) out.push(m[1] !== undefined ? m[1].replace(/\\(.)/g, '$1') : m[2]);
  return out.filter((a) => !/^%[a-zA-Z]$/.test(a));
}
handle('share:whatsapp', async ({ text } = {}) => {
  if (text) { await shell.openExternal(`https://wa.me/?text=${encodeURIComponent(String(text))}`); return { via: 'web' }; }
  const entry = findWhatsAppEntry();
  if (entry) {
    const [cmd, ...args] = splitExec(entry.exec);
    try {
      const { spawn } = require('node:child_process');
      const child = spawn(cmd, args, { detached: true, stdio: 'ignore' });
      child.on('error', () => shell.openExternal('https://web.whatsapp.com/'));
      child.unref();
      return { via: 'app', name: path.basename(entry.file, '.desktop') };
    } catch { /* cai no navegador */ }
  }
  await shell.openExternal('https://web.whatsapp.com/');
  return { via: 'web' };
});

// Arrastar da janela para outro app (a conversa do WhatsApp, o navegador, uma pasta).
ipcMain.on('drag:start', (e, { files, icon }) => {
  const list = (Array.isArray(files) ? files : [files]).filter((f) => typeof f === 'string' && path.isAbsolute(f) && fs.existsSync(f));
  if (!list.length) return;
  let img = icon ? nativeImage.createFromBuffer(Buffer.from(icon)) : nativeImage.createEmpty();
  if (img.isEmpty()) img = nativeImage.createFromBuffer(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64'));
  e.sender.startDrag(list.length > 1 ? { file: list[0], files: list, icon: img } : { file: list[0], icon: img });
});

handle('shell:open', (url) => { if (/^(https?:|mailto:)/.test(url)) shell.openExternal(url); });

// Ida e volta com o programa de áudio do usuário (onde ficam os plugins VST/AU/LV2 dele):
// o trecho vai num WAV temporário, o programa abre, e a página recarrega quando ele é salvo.
const EXT_DIR = path.join(os.tmpdir(), 'gcp-fluid-externo');
handle('ext:temp', (name) => {
  fs.mkdirSync(EXT_DIR, { recursive: true });
  const safe = String(name || 'audio').replace(/[^\w\-. ]+/g, '_').slice(0, 80) || 'audio';
  return path.join(EXT_DIR, `${safe}-${Date.now().toString(36)}.wav`);
});
handle('ext:pick-app', async () => {
  const mac = process.platform === 'darwin', winOS = process.platform === 'win32';
  const r = await dialog.showOpenDialog(win, {
    defaultPath: mac ? '/Applications' : winOS ? (process.env.ProgramFiles || 'C:\\Program Files') : '/usr/bin',
    properties: ['openFile'],
    filters: winOS ? [{ name: 'Programas', extensions: ['exe', 'lnk', 'bat', 'cmd'] }] : [],
  });
  return r.canceled ? null : r.filePaths[0];
});
handle('ext:open-with', async (file, appPath) => {
  const f = path.resolve(String(file || ''));
  if (!f.startsWith(EXT_DIR + path.sep) || !fs.existsSync(f)) return { ok: false, error: 'file' };
  if (!appPath) { const err = await shell.openPath(f); return { ok: !err, error: err || undefined }; }
  const { spawn } = require('node:child_process');
  try {
    const child = process.platform === 'darwin' && /\.app\/?$/.test(appPath)
      ? spawn('open', ['-a', appPath, f], { detached: true, stdio: 'ignore' })
      : process.platform === 'win32' && /\.(bat|cmd|lnk)$/i.test(appPath)
        ? spawn(`"${appPath}"`, [`"${f}"`], { detached: true, stdio: 'ignore', shell: true, windowsVerbatimArguments: true })
        : spawn(appPath, [f], { detached: true, stdio: 'ignore' });
    child.on('error', () => {});
    child.unref();
    return { ok: true };
  } catch (e) { return { ok: false, error: String(e?.message || e) }; }
});

// Impressão e PDF: uma janela oculta recebe a página pronta e imprime ou gera o PDF.
async function withPrintWindow(html, fn) {
  const pw = new BrowserWindow({ show: false, webPreferences: { sandbox: true, contextIsolation: true } });
  const tmp = path.join(os.tmpdir(), `gcp-fluid-print-${process.pid}-${Date.now()}.html`);
  await fsp.writeFile(tmp, html);
  try {
    await pw.loadFile(tmp);
    await pw.webContents.executeJavaScript('Promise.all([...document.images].map(i => i.decode().catch(()=>0)))');
    return await fn(pw);
  } finally {
    fsp.unlink(tmp).catch(() => {});
    if (!pw.isDestroyed()) pw.destroy();
  }
}
handle('print:print', (html, opts = {}) => withPrintWindow(html, (pw) => new Promise((resolve) => {
  pw.webContents.print({
    silent: false,
    printBackground: true,
    color: opts.color !== false,
    copies: opts.copies || 1,
    landscape: !!opts.landscape,
    margins: { marginType: 'none' },
    pageSize: opts.pageSize ? { width: Math.round(opts.pageSize.width * 1000), height: Math.round(opts.pageSize.height * 1000) } : 'A4',
  }, (ok, reason) => resolve({ ok, reason }));
})));
handle('print:pdf', async (html, file, opts = {}) => withPrintWindow(html, async (pw) => {
  const data = await pw.webContents.printToPDF({
    printBackground: true,
    landscape: !!opts.landscape,
    margins: { top: 0, bottom: 0, left: 0, right: 0 },
    pageSize: opts.pageSize ? { width: opts.pageSize.width / 25.4, height: opts.pageSize.height / 25.4 } : 'A4',
  });
  await writeAtomic(file, data);
  return true;
}));

handle('system:set-default-viewer', () => new Promise((resolve) => {
  const types = ['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/bmp', 'image/avif', 'image/tiff', 'image/svg+xml', 'image/x-icon'];
  execFile('xdg-mime', ['default', `${APP_ID}.desktop`, ...types], (err) => resolve(!err));
}));

// ---------- ciclo de vida ----------
const MIME = {
  '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.wasm': 'application/wasm',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.svg': 'image/svg+xml',
  '.json': 'application/json', '.woff2': 'font/woff2', '.ttf': 'font/ttf',
  '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.mov': 'video/quicktime', '.webm': 'video/webm', '.mkv': 'video/x-matroska',
  '.avi': 'video/x-msvideo', '.ogv': 'video/ogg', '.3gp': 'video/3gpp', '.wmv': 'video/x-ms-wmv', '.flv': 'video/x-flv',
  '.mts': 'video/mp2t', '.m2ts': 'video/mp2t', '.ts': 'video/mp2t',
  '.mp3': 'audio/mpeg', '.flac': 'audio/flac', '.wav': 'audio/wav', '.ogg': 'audio/ogg', '.opus': 'audio/opus',
  '.m4a': 'audio/mp4', '.aac': 'audio/aac', '.wma': 'audio/x-ms-wma', '.aiff': 'audio/aiff', '.aif': 'audio/aiff', '.alac': 'audio/mp4', '.amr': 'audio/amr',
};
const { Readable } = require('node:stream');
function serveApp() {
  const root = path.join(__dirname, 'src');
  protocol.handle('prisma', async (req) => {
    const u = new URL(req.url);
    // Streaming local de vídeos e mídias grandes com suporte a HTTP Range (seek suave).
    if (u.hostname === 'media') {
      const p = u.searchParams.get('p');
      if (!p || !path.isAbsolute(p)) return new Response('forbidden', { status: 403 });
      try {
        const st = await fsp.stat(p);
        if (!st.isFile()) return new Response('not found', { status: 404 });
        const total = st.size;
        const type = MIME[path.extname(p).toLowerCase()] || 'application/octet-stream';
        const range = req.headers.get('range');
        if (range) {
          const m = /^bytes=(\d*)-(\d*)$/.exec(range.trim());
          if (m) {
            const start = m[1] ? Math.min(total - 1, parseInt(m[1], 10)) : Math.max(0, total - parseInt(m[2] || '0', 10));
            const end = m[2] ? Math.min(total - 1, parseInt(m[2], 10)) : total - 1;
            if (start > end || start < 0) return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${total}` } });
            const stream = fs.createReadStream(p, { start, end });
            return new Response(Readable.toWeb(stream), {
              status: 206,
              headers: {
                'Content-Type': type,
                'Content-Length': String(end - start + 1),
                'Content-Range': `bytes ${start}-${end}/${total}`,
                'Accept-Ranges': 'bytes',
                'Cross-Origin-Resource-Policy': 'same-origin',
              },
            });
          }
        }
        const stream = fs.createReadStream(p);
        return new Response(Readable.toWeb(stream), {
          status: 200,
          headers: {
            'Content-Type': type,
            'Content-Length': String(total),
            'Accept-Ranges': 'bytes',
            'Cross-Origin-Resource-Policy': 'same-origin',
          },
        });
      } catch {
        return new Response('not found', { status: 404 });
      }
    }
    const file = path.normalize(path.join(root, decodeURIComponent(u.pathname)));
    if (!file.startsWith(root)) return new Response('forbidden', { status: 403 });
    try {
      const data = await fsp.readFile(file);
      return new Response(data, { headers: {
        'Content-Type': MIME[path.extname(file)] || 'application/octet-stream',
        'Cross-Origin-Opener-Policy': 'same-origin',
        'Cross-Origin-Embedder-Policy': 'credentialless',
        'Cross-Origin-Resource-Policy': 'same-origin',
      } });
    } catch { return new Response('not found', { status: 404 }); }
  });
}

app.whenReady().then(() => {
  serveApp();
  createWindow();
  if (!SCREENSHOT) {
    watchOmarchyTheme();
    watchHyprland();
    writeAppIcon(readOmarchyTheme());
  }
});
app.on('activate', () => { if (!win) createWindow(); else showMain(); });
app.on('window-all-closed', () => app.quit());
