// GCP-Fluid Photo — processo principal.
// Mantém tudo o que toca o sistema aqui (arquivos, chaves, rede, impressão, tema da
// área de trabalho) e expõe ao renderizador só o necessário, pelo preload.
'use strict';

const { app, BrowserWindow, ipcMain, dialog, clipboard, nativeImage, shell, safeStorage, Menu, screen, protocol } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const net = require('node:net');
const { execFile } = require('node:child_process');

const APP_ID = 'gcp-fluid-photo';
const VERSION = require('./package.json').version;
const IMAGE_EXT = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp', '.avif', '.svg', '.ico', '.tif', '.tiff', '.jfif', '.pjpeg', '.apng', '.heic', '.heif',
  // Arquivos crus de câmera (negativo digital): revelados pelo LibRaw no app.
  '.dng', '.cr2', '.cr3', '.crw', '.nef', '.nrw', '.arw', '.srf', '.sr2', '.raf', '.orf', '.rw2', '.pef', '.srw', '.x3f', '.3fr', '.iiq', '.erf', '.kdc', '.mef', '.mos', '.mrw', '.rwl']);
const VIDEO_EXT = new Set(['.mp4', '.m4v', '.mov', '.webm', '.mkv', '.avi', '.ogv', '.3gp', '.wmv', '.flv', '.mts', '.m2ts', '.ts']);
const AUDIO_EXT = new Set(['.mp3', '.flac', '.wav', '.ogg', '.oga', '.opus', '.m4a', '.m4b', '.aac', '.wma', '.aiff', '.aif', '.alac', '.amr', '.mp2', '.ape', '.wv', '.mpc', '.caf', '.ac3', '.mka', '.spx']);
const MEDIA_EXT = new Set([...IMAGE_EXT, ...VIDEO_EXT, ...AUDIO_EXT]);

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
  win.on('closed', () => { win = null; abortAI(); });
  // Fechar sempre funciona: a página decide (pergunta se há algo não salvo), mas se
  // ela não responder em 2,5 s a janela é encerrada e a IA local para junto.
  win.on('close', () => {
    if (SCREENSHOT || !win) return;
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

// Busca aberta na web (para cifras, tablaturas e letras in-app sem abrir sites externos).
handle('net:search-web', async (query) => {
  try {
    const q = String(query || '').trim();
    if (!q) return { ok: false, results: [] };
    const url = `https://html.duckduckgo.com/html/?q=${encodeURIComponent(q)}`;
    const r = await fetch(url, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
        'Accept-Language': 'pt-BR,pt;q=0.9,en;q=0.8',
      },
    });
    if (!r.ok) return { ok: false, results: [] };
    const html = await r.text();
    const results = [];
    const re = /<a[^>]+class="result__a"[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
    let m;
    while ((m = re.exec(html)) && results.length < 12) {
      let href = m[1].replace(/&amp;/g, '&');
      const uddg = /[?&]uddg=([^&]+)/.exec(href);
      if (uddg) href = decodeURIComponent(uddg[1]);
      if (!/^https?:\/\//i.test(href)) continue;
      const title = m[2].replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&#x27;/g, "'").replace(/&quot;/g, '"').trim();
      let host = '';
      try { host = new URL(href).hostname.replace(/^www\./, ''); } catch { /* segue */ }
      results.push({ title, url: href, host });
    }
    return { ok: true, results };
  } catch (e) { return { ok: false, error: String(e), results: [] }; }
});

// Baixa o HTML/texto de uma URL pública para extrair cifra ou letra diretamente no player.
handle('net:fetch-page', async (url) => {
  try {
    const u = new URL(String(url || ''));
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return { ok: false, error: 'proto' };
    const r = await fetch(u.toString(), {
      headers: {
        'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
        'Accept-Language': 'pt-BR,pt;q=0.9,en;q=0.8',
      },
    });
    if (!r.ok) return { ok: false, status: r.status };
    const text = await r.text();
    return { ok: true, text: text.slice(0, 2_000_000) };
  } catch (e) { return { ok: false, error: String(e) }; }
});

// Separação vocal IA local (compatível com Demucs / GCP-Yt-Rebalance se instalado no sistema).
function findLocalDemucs() {
  const candidates = process.platform === 'win32'
    ? ['demucs.exe', 'demucs']
    : ['demucs', path.join(os.homedir(), '.local/bin/demucs'), '/usr/local/bin/demucs', '/opt/homebrew/bin/demucs'];
  for (const cmd of candidates) {
    try {
      const r = cp.spawnSync(cmd, ['--help'], { timeout: 3000, stdio: 'ignore' });
      if (r.status === 0) return { cmd, args: [] };
    } catch { /* tenta próximo */ }
  }
  const pys = process.platform === 'win32' ? ['python', 'py'] : ['python3', 'python'];
  for (const py of pys) {
    try {
      const r = cp.spawnSync(py, ['-m', 'demucs', '--help'], { timeout: 4000, stdio: 'ignore' });
      if (r.status === 0) return { cmd: py, args: ['-m', 'demucs'] };
    } catch { /* tenta próximo */ }
  }
  return null;
}

handle('audio:has-ai', () => !!findLocalDemucs());

handle('audio:separate-ai', async (filePath, opts = {}) => {
  const bin = findLocalDemucs();
  if (!bin) return { ok: false, reason: 'not-installed' };
  try {
    const fourStems = opts?.mode === 'stems';
    const outRoot = opts?.dest || path.join(os.tmpdir(), 'gcp-fluid-midia-stems');
    await fsp.mkdir(outRoot, { recursive: true });
    const stem = path.basename(filePath, path.extname(filePath));
    const baseDir = path.join(outRoot, 'htdemucs', stem);
    const expectedNoVocals = path.join(baseDir, 'no_vocals.wav');
    const expectedVocals = path.join(baseDir, 'vocals.wav');
    if (!fourStems && fs.existsSync(expectedNoVocals)) {
      return { ok: true, instrumental: expectedNoVocals, vocals: fs.existsSync(expectedVocals) ? expectedVocals : null };
    }
    const extra = fourStems ? [] : ['--two-stems=vocals'];
    await new Promise((resolve, reject) => {
      const proc = cp.spawn(bin.cmd, [...bin.args, ...extra, '-n', 'htdemucs', '-o', outRoot, filePath], { stdio: 'ignore' });
      proc.on('error', reject);
      proc.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`demucs exit ${code}`))));
    });
    if (fourStems) {
      const stems = {};
      for (const s of ['vocals', 'drums', 'bass', 'other']) {
        const p = path.join(baseDir, `${s}.wav`);
        if (fs.existsSync(p)) stems[s] = p;
      }
      return { ok: Object.keys(stems).length > 0, stems, dir: baseDir };
    }
    if (!fs.existsSync(expectedNoVocals)) return { ok: false, reason: 'output-missing' };
    return { ok: true, instrumental: expectedNoVocals, vocals: fs.existsSync(expectedVocals) ? expectedVocals : null };
  } catch (e) {
    return { ok: false, error: String(e) };
  }
});

// ---------- YT & Rebalance Studio (Download de Vídeos/Áudios + Legendas integrado) ----------
const TOOLS_DIR = path.join(PROFILE_DIR, 'tools');
let activeYtProc = null;

function findYtDlp() {
  const localBin = path.join(TOOLS_DIR, process.platform === 'win32' ? 'yt-dlp.exe' : 'yt-dlp');
  const candidates = process.platform === 'win32'
    ? [localBin, 'yt-dlp.exe', 'yt-dlp']
    : [localBin, 'yt-dlp', path.join(os.homedir(), '.local/bin/yt-dlp'), '/usr/local/bin/yt-dlp', '/opt/homebrew/bin/yt-dlp', '/usr/bin/yt-dlp'];
  for (const cmd of candidates) {
    try {
      if (path.isAbsolute(cmd) && !fs.existsSync(cmd)) continue;
      const r = cp.spawnSync(cmd, ['--version'], { timeout: 3000, stdio: 'ignore' });
      if (r.status === 0) return cmd;
    } catch { /* tenta próximo */ }
  }
  return null;
}

function findFfmpeg() {
  const candidates = process.platform === 'win32'
    ? ['ffmpeg.exe', 'ffmpeg']
    : ['ffmpeg', '/usr/bin/ffmpeg', '/usr/local/bin/ffmpeg', '/opt/homebrew/bin/ffmpeg'];
  for (const cmd of candidates) {
    try {
      const r = cp.spawnSync(cmd, ['-version'], { timeout: 3000, stdio: 'ignore' });
      if (r.status === 0) return cmd;
    } catch { /* tenta próximo */ }
  }
  return null;
}

function validateYtUrl(raw) {
  const value = String(raw || '').trim();
  if (!value || value.length > 2048) throw new Error('Cole um link HTTPS válido.');
  let u;
  try { u = new URL(value); } catch { throw new Error('Link inválido.'); }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') throw new Error('Use um link HTTPS válido.');
  return u.toString();
}

function extractSubOptions(data) {
  const out = [];
  const seen = new Set();
  const pushMap = (obj, automatic) => {
    if (!obj || typeof obj !== 'object') return;
    for (const [langCode, arr] of Object.entries(obj)) {
      if (!langCode || langCode === 'live_chat') continue;
      const key = `${automatic ? 'a' : 'm'}:${langCode}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const name = Array.isArray(arr) && arr[0]?.name ? arr[0].name : langCode;
      out.push({ language: langCode, name, automatic });
    }
  };
  pushMap(data.subtitles, false);
  pushMap(data.automatic_captions, true);
  // Ordena Português e Inglês no topo para acesso imediato
  const prio = (s) => {
    const l = s.language.toLowerCase();
    const base = l.startsWith('pt') ? 0 : l.startsWith('en') ? 1 : l.startsWith('es') ? 2 : 3;
    return base * 2 + (s.automatic ? 1 : 0);
  };
  return out.sort((a, b) => prio(a) - prio(b) || a.language.localeCompare(b.language)).slice(0, 48);
}

handle('yt:status', () => ({
  ytdlp: !!findYtDlp(),
  ffmpeg: !!findFfmpeg(),
  demucs: !!findLocalDemucs(),
  videosDir: (() => { try { return app.getPath('videos'); } catch { return os.homedir(); } })(),
  musicDir: (() => { try { return app.getPath('music'); } catch { return os.homedir(); } })(),
}));

handle('yt:install-ytdlp', async () => {
  try {
    await fsp.mkdir(TOOLS_DIR, { recursive: true });
    const asset = process.platform === 'win32' ? 'yt-dlp.exe' : process.platform === 'darwin' ? 'yt-dlp_macos' : 'yt-dlp';
    const dest = path.join(TOOLS_DIR, process.platform === 'win32' ? 'yt-dlp.exe' : 'yt-dlp');
    const url = `https://github.com/yt-dlp/yt-dlp/releases/latest/download/${asset}`;
    const r = await fetch(url, { headers: { 'User-Agent': 'GCP-Fluid-Midia/2.2' }, redirect: 'follow' });
    if (!r.ok) return { ok: false, error: `HTTP ${r.status}` };
    const buf = Buffer.from(await r.arrayBuffer());
    await fsp.writeFile(dest, buf);
    if (process.platform !== 'win32') await fsp.chmod(dest, 0o755);
    return { ok: !!findYtDlp(), path: dest };
  } catch (e) {
    return { ok: false, error: String(e) };
  }
});

handle('yt:inspect', async (rawUrl) => {
  const bin = findYtDlp();
  if (!bin) return { ok: false, reason: 'no-ytdlp', error: 'yt-dlp não instalado.' };
  let url;
  try { url = validateYtUrl(rawUrl); } catch (e) { return { ok: false, error: e.message }; }
  const isPlaylist = /\/playlist\b/i.test(url) || (/[?&]list=/.test(url) && !/[?&]v=/.test(url));
  const args = [
    '--ignore-config', '--no-warnings', '--skip-download', '--dump-single-json', '--encoding', 'utf-8',
    ...(isPlaylist ? ['--flat-playlist', '--playlist-end', '25'] : ['--no-playlist']),
    '--', url,
  ];
  return new Promise((resolve) => {
    let stdout = '', stderr = '';
    const proc = cp.spawn(bin, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    const timer = setTimeout(() => { try { proc.kill(); } catch {} resolve({ ok: false, error: 'Tempo esgotado ao analisar o link.' }); }, 60000);
    proc.stdout.on('data', (d) => { stdout += d.toString('utf8'); });
    proc.stderr.on('data', (d) => { stderr += d.toString('utf8'); });
    proc.on('error', (err) => { clearTimeout(timer); resolve({ ok: false, error: String(err) }); });
    proc.on('exit', (code) => {
      clearTimeout(timer);
      if (code !== 0 || !stdout.trim()) {
        return resolve({ ok: false, error: stderr.trim().split('\n').slice(-1)[0] || 'Não foi possível analisar o link.' });
      }
      try {
        const data = JSON.parse(stdout);
        if (Array.isArray(data.entries)) {
          const entries = data.entries.filter(Boolean).slice(0, 25).map((e) => ({
            title: e.title || 'Vídeo',
            url: e.webpage_url || (e.id ? `https://www.youtube.com/watch?v=${e.id}` : e.url),
            duration: Number(e.duration) || 0,
          }));
          return resolve({ ok: true, isPlaylist: true, title: data.title || 'Playlist', url, playlist: entries });
        }
        const fmts = Array.isArray(data.formats) ? data.formats : [];
        const heights = [...new Set(fmts.filter((f) => f.height && f.vcodec && f.vcodec !== 'none').map((f) => Number(f.height)))].sort((a, b) => b - a);
        resolve({
          ok: true,
          isPlaylist: false,
          title: data.title || 'Mídia',
          uploader: data.uploader || data.channel || '',
          duration: Number(data.duration) || 0,
          thumbnail: data.thumbnail || '',
          url: data.webpage_url || url,
          resolutions: heights,
          subtitles: extractSubOptions(data),
        });
      } catch (err) {
        resolve({ ok: false, error: String(err) });
      }
    });
  });
});

handle('yt:cancel', () => {
  if (activeYtProc) {
    try { activeYtProc.kill(); } catch { /* segue */ }
    activeYtProc = null;
    return true;
  }
  return false;
});

handle('yt:download', async (req) => {
  const bin = findYtDlp();
  if (!bin) return { ok: false, reason: 'no-ytdlp', error: 'yt-dlp não instalado.' };
  let url;
  try { url = validateYtUrl(req?.url); } catch (e) { return { ok: false, error: e.message }; }

  const mode = req.mode === 'audio' ? 'audio' : 'video';
  const defaultDir = mode === 'audio'
    ? (() => { try { return app.getPath('music'); } catch { return os.homedir(); } })()
    : (() => { try { return app.getPath('videos'); } catch { return os.homedir(); } })();
  const destDir = req.dest && fs.existsSync(req.dest) ? req.dest : defaultDir;
  await fsp.mkdir(destDir, { recursive: true });

  const hasFfmpeg = !!findFfmpeg();
  const args = [
    '--ignore-config', '--no-warnings', '--no-playlist', '--newline', '--encoding', 'utf-8',
    '-o', path.join(destDir, '%(title).140B.%(ext)s'),
    '--print', 'after_move:FINAL_FILE:%(filepath)s',
  ];

  if (mode === 'audio') {
    const aFmt = ['mp3', 'm4a', 'wav', 'flac', 'opus'].includes(req.audioFormat) ? req.audioFormat : 'mp3';
    if (hasFfmpeg) {
      args.push('-x', '--audio-format', aFmt, '--audio-quality', req.audioQuality || '0', '--embed-metadata');
      if (aFmt === 'mp3' || aFmt === 'm4a' || aFmt === 'flac') args.push('--embed-thumbnail');
    } else {
      args.push('-f', 'bestaudio/best');
    }
  } else {
    const vFmt = ['mp4', 'mkv', 'webm'].includes(req.videoFormat) ? req.videoFormat : 'mp4';
    const maxH = Number(req.resolution) || 0;
    if (hasFfmpeg) {
      const sel = maxH > 0
        ? `bestvideo[height<=${maxH}]+bestaudio/best[height<=${maxH}]/best`
        : 'bestvideo+bestaudio/best';
      args.push('-f', sel, '--merge-output-format', vFmt);
    } else {
      const sel = maxH > 0 ? `best[height<=${maxH}]/best` : 'best';
      args.push('-f', sel);
    }
  }

  // Legendas selecionadas (manuais e/ou automáticas)
  const subs = Array.isArray(req.subtitles) ? req.subtitles : [];
  if (subs.length) {
    const man = subs.filter((s) => !s.automatic).map((s) => s.language);
    const auto = subs.filter((s) => s.automatic).map((s) => s.language);
    const allLangs = [...new Set([...man, ...auto])];
    if (man.length) args.push('--write-subs');
    if (auto.length) args.push('--write-auto-subs');
    args.push('--sub-langs', allLangs.join(','), '--sub-format', 'srt/vtt/best');
    if (hasFfmpeg) {
      args.push('--convert-subs', 'srt');
      if (mode === 'video' && req.embedSubs) args.push('--embed-subs');
    }
  }

  args.push('--', url);

  return new Promise((resolve) => {
    let finalFile = '';
    let stderr = '';
    const proc = cp.spawn(bin, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    activeYtProc = proc;
    const sendProg = (payload) => { try { win?.webContents.send('yt-progress', payload); } catch { /* fechada */ } };

    proc.stdout.on('data', (chunk) => {
      const text = chunk.toString('utf8');
      for (const line of text.split(/\r?\n/)) {
        if (line.startsWith('FINAL_FILE:')) {
          finalFile = line.slice('FINAL_FILE:'.length).trim();
        }
        const m = /\[download\]\s+(\d+(?:\.\d+)?)%(?:\s+of\s+([^\s]+))?(?:\s+at\s+([^\s]+))?(?:\s+ETA\s+([^\s]+))?/i.exec(line);
        if (m) {
          sendProg({ pct: Number(m[1]) / 100, size: m[2] || '', speed: m[3] || '', eta: m[4] || '' });
        } else if (/\[Merger\]|\[ExtractAudio\]|\[EmbedSubtitle\]/i.test(line)) {
          sendProg({ pct: 0.96, phase: line.replace(/^\[|\]/g, '').trim() });
        }
      }
    });
    proc.stderr.on('data', (d) => { stderr += d.toString('utf8'); });
    proc.on('error', (err) => { activeYtProc = null; resolve({ ok: false, error: String(err) }); });
    proc.on('exit', (code, signal) => {
      activeYtProc = null;
      if (signal) return resolve({ ok: false, cancelled: true });
      if (code !== 0) return resolve({ ok: false, error: stderr.trim().split('\n').slice(-1)[0] || `yt-dlp exit ${code}` });
      sendProg({ pct: 1 });
      resolve({ ok: true, file: finalFile, dir: destDir });
    });
  });
});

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
  const folders = await Promise.all([
    testDir('pictures', app.getPath('pictures')),
    testDir('desktop', app.getPath('desktop')),
    testDir('documents', app.getPath('documents')),
    testDir('downloads', app.getPath('downloads')),
  ]);
  const photosLib = path.join(app.getPath('pictures'), 'Photos Library.photoslibrary');
  let fullDisk = false;
  try {
    await fsp.readdir(path.join(HOME, 'Library', 'Application Support', 'com.apple.TCC'));
    fullDisk = true;
  } catch {
    try {
      if (fs.existsSync(photosLib)) { await fsp.readdir(path.join(photosLib, 'originals')); fullDisk = true; }
    } catch { fullDisk = false; }
  }
  return {
    platform: 'darwin',
    arch: process.arch,
    folders,
    fullDisk,
    allOk: folders.every((f) => f.ok),
  };
}
handle('system:mac-permissions', () => checkMacPermissions());
handle('system:open-mac-privacy', async (pane = 'files') => {
  if (process.platform !== 'darwin') return false;
  const urls = {
    files: 'x-apple.systempreferences:com.apple.preference.security?Privacy_FilesAndFolders',
    fullDisk: 'x-apple.systempreferences:com.apple.preference.security?Privacy_AllFiles',
    photos: 'x-apple.systempreferences:com.apple.preference.security?Privacy_Photos',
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
app.on('activate', () => { if (!win) createWindow(); });
app.on('window-all-closed', () => app.quit());
