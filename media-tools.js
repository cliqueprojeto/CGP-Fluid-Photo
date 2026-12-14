// Ferramentas de mídia do processo principal (GCP-Fluid Mídia 2.3):
//  • Motor YT & Rebalance embutido: yt-dlp e ffmpeg vêm dentro do instalador (resources/bin).
//    Uma cópia do yt-dlp vai para o perfil do usuário para poder se atualizar sozinha.
//    O próprio Electron serve de runtime JavaScript para o yt-dlp (ELECTRON_RUN_AS_NODE).
//  • Gravação de tags nos arquivos (ffmpeg, cópia sem recompressão) e leitura técnica.
//  • Volumes externos (USB, HD externo, cartão SD) e importação com estrutura preservada.
//  • Leitura de páginas de cifras com o motor de rede do Chromium (e janela oculta quando
//    o site exige JavaScript ou bloqueia clientes que não são navegadores).
'use strict';

const { app, BrowserWindow, net: enet, session } = require('electron');
const cp = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const crypto = require('node:crypto');

const EXE = process.platform === 'win32' ? '.exe' : '';
const HIDDEN = { windowsHide: true };
const BROWSER_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.0.0 Safari/537.36';

function bundledDir() {
  const packaged = app.isPackaged ? path.join(process.resourcesPath, 'bin') : null;
  const dev = path.join(__dirname, 'vendor', 'bin');
  for (const d of [packaged, dev]) if (d && fs.existsSync(d)) return d;
  return null;
}

function execOut(cmd, args, timeout = 30000, env) {
  return new Promise((resolve) => {
    cp.execFile(cmd, args, { timeout, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, env: env || process.env, ...HIDDEN }, (err, stdout, stderr) => {
      resolve({ ok: !err, code: err?.code ?? 0, stdout: String(stdout || ''), stderr: String(stderr || '') });
    });
  });
}

function isExec(p) {
  try {
    if (!fs.statSync(p).isFile()) return false;
    if (process.platform !== 'win32') fs.accessSync(p, fs.constants.X_OK);
    return true;
  } catch { return false; }
}

module.exports = function setupMediaTools({ handle, getWin, profileDir, listMedia }) {
  const TOOLS_DIR = path.join(profileDir, 'tools');
  const STATE_FILE = path.join(TOOLS_DIR, 'state.json');
  const send = (ch, data) => { try { getWin()?.webContents.send(ch, data); } catch { /* janela fechada */ } };
  const readState = () => { try { return JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')); } catch { return {}; } };
  const writeState = (s) => { try { fs.mkdirSync(TOOLS_DIR, { recursive: true }); fs.writeFileSync(STATE_FILE, JSON.stringify(s, null, 2)); } catch { /* segue */ } };

  // ---------- localização dos binários ----------
  let ytCache = null; // { bin, version, source }
  let ffCache;        // caminho ou null

  function systemCandidates(name) {
    if (process.platform === 'win32') return [`${name}.exe`, name];
    return [path.join(os.homedir(), '.local/bin', name), `/opt/homebrew/bin/${name}`, `/usr/local/bin/${name}`, `/usr/bin/${name}`];
  }

  // Copia o yt-dlp embutido para o perfil (onde ele pode se atualizar com -U).
  async function ensureUserYtDlp() {
    const src = bundledDir() && path.join(bundledDir(), `yt-dlp${EXE}`);
    const dest = path.join(TOOLS_DIR, `yt-dlp${EXE}`);
    if (!src || !fs.existsSync(src)) return isExec(dest) ? dest : null;
    try {
      const st = readState();
      const srcStat = fs.statSync(src);
      const stamp = `${srcStat.size}:${Math.round(srcStat.mtimeMs)}`;
      // Recopia quando o app trouxe uma versão nova do motor (e o usuário não tem uma mais nova).
      if (!isExec(dest) || (st.bundledStamp !== stamp && !st.selfUpdated)) {
        await fsp.mkdir(TOOLS_DIR, { recursive: true });
        await fsp.copyFile(src, `${dest}.tmp`);
        if (process.platform !== 'win32') await fsp.chmod(`${dest}.tmp`, 0o755);
        await fsp.rename(`${dest}.tmp`, dest);
        writeState({ ...st, bundledStamp: stamp, selfUpdated: false });
      }
      return dest;
    } catch {
      return src; // perfil sem escrita: usa direto do pacote
    }
  }

  async function findYtDlp(force = false) {
    if (ytCache && !force && fs.existsSync(ytCache.bin)) return ytCache;
    const user = await ensureUserYtDlp();
    const bundled = bundledDir() && path.join(bundledDir(), `yt-dlp${EXE}`);
    const list = [user, bundled, path.join(TOOLS_DIR, `yt-dlp${EXE}`), ...systemCandidates('yt-dlp')].filter(Boolean);
    for (const bin of [...new Set(list)]) {
      if (path.isAbsolute(bin) && !isExec(bin)) continue;
      // O executável empacotado descompacta na primeira execução: dá tempo de sobra.
      const r = await execOut(bin, ['--version'], 45000);
      if (r.ok && /\d{4}\.\d{2}\.\d{2}/.test(r.stdout)) {
        ytCache = { bin, version: r.stdout.trim().split('\n')[0], source: bin === bundled ? 'bundled' : bin === user ? 'app' : 'system' };
        return ytCache;
      }
    }
    ytCache = null;
    return null;
  }

  function findFfmpeg() {
    if (ffCache !== undefined && (ffCache === null || fs.existsSync(ffCache))) return ffCache;
    const b = bundledDir();
    const list = [b && path.join(b, `ffmpeg${EXE}`), ...systemCandidates('ffmpeg'), 'ffmpeg'];
    for (const bin of list.filter(Boolean)) {
      if (path.isAbsolute(bin) && !isExec(bin)) continue;
      try {
        const r = cp.spawnSync(bin, ['-version'], { timeout: 15000, stdio: 'ignore', ...HIDDEN });
        if (r.status === 0) { ffCache = bin; return bin; }
      } catch { /* próximo */ }
    }
    ffCache = null;
    return null;
  }

  // Runtime JS para os desafios do YouTube: o próprio Electron em modo Node.
  const jsRuntimeArgs = () => ['--js-runtimes', `node:${process.execPath}`];
  const ytEnv = () => ({ ...process.env, ELECTRON_RUN_AS_NODE: '1', PYTHONIOENCODING: 'utf-8' });

  function baseArgs() {
    const ff = findFfmpeg();
    return [
      '--ignore-config', '--no-warnings', '--no-plugin-dirs', '--encoding', 'utf-8',
      '--socket-timeout', '25', '--retries', '4', '--fragment-retries', '6', '--extractor-retries', '3',
      ...jsRuntimeArgs(),
      ...(ff ? ['--ffmpeg-location', ff] : []),
    ];
  }

  // Atualiza o motor sozinho (no máximo a cada 3 dias), sem atrapalhar.
  let updating = null;
  async function maybeSelfUpdate(force = false) {
    if (updating) return updating;
    const st = readState();
    if (!force && st.lastUpdate && Date.now() - st.lastUpdate < 3 * 864e5) return null;
    const yt = await findYtDlp();
    if (!yt || yt.source === 'system' || !yt.bin.startsWith(TOOLS_DIR)) return null;
    updating = (async () => {
      const before = yt.version;
      const r = await execOut(yt.bin, ['-U', '--update-to', 'stable'], 180000, ytEnv());
      const after = await findYtDlp(true);
      writeState({ ...readState(), lastUpdate: Date.now(), selfUpdated: !!after && after.version !== before ? true : readState().selfUpdated });
      return { ok: r.ok, before, after: after?.version || before };
    })().finally(() => { updating = null; });
    return updating;
  }

  function sourceError(text) {
    const s = String(text || '').toLowerCase();
    if (/private|sign in|login|members only|confirm your age|age-restricted/.test(s)) return 'O conteúdo exige login, idade confirmada ou é privado.';
    if (/drm/.test(s)) return 'O conteúdo é protegido por DRM e não pode ser baixado.';
    if (/429|too many requests/.test(s)) return 'O site limitou as requisições. Aguarde alguns minutos e tente de novo.';
    if (/403|forbidden/.test(s)) return 'O site recusou o download (403). O motor será atualizado automaticamente; tente novamente em instantes.';
    if (/unsupported url/.test(s)) return 'Este link não é compatível com o motor de download.';
    if (/not available|unavailable|removed/.test(s)) return 'O conteúdo está indisponível nesta fonte ou região.';
    if (/getaddrinfo|network|timed out|connection/.test(s)) return 'Falha de conexão. Verifique a internet e tente de novo.';
    const last = String(text || '').trim().split('\n').filter(Boolean).pop() || '';
    return last.replace(/^ERROR:\s*/, '').slice(0, 300) || 'Não foi possível obter a mídia.';
  }

  function validateUrl(raw) {
    const value = String(raw || '').trim();
    if (!value || value.length > 2048) throw new Error('Cole um link HTTPS válido.');
    let u;
    try { u = new URL(value); } catch { throw new Error('Link inválido.'); }
    if (u.protocol !== 'https:' && u.protocol !== 'http:') throw new Error('Use um link HTTPS válido.');
    if (u.username || u.password) throw new Error('Links com usuário e senha não são aceitos.');
    const host = u.hostname.toLowerCase();
    if (/(^|\.)spotify\.com$/.test(host)) throw new Error('O Spotify não permite download. Importe uma cópia local autorizada.');
    if (/^(localhost|127\.|10\.|192\.168\.|169\.254\.|0\.)/.test(host) || /^172\.(1[6-9]|2\d|3[01])\./.test(host)) throw new Error('Endereços de rede local não são aceitos.');
    return u.toString();
  }

  function extractSubOptions(data) {
    const out = [];
    const seen = new Set();
    const pushMap = (obj, automatic) => {
      if (!obj || typeof obj !== 'object') return;
      for (const [langCode, arr] of Object.entries(obj)) {
        if (!langCode || langCode === 'live_chat' || !/^[A-Za-z0-9_-]{1,64}$/.test(langCode)) continue;
        const key = `${automatic ? 'a' : 'm'}:${langCode}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const name = Array.isArray(arr) && arr[0]?.name ? arr[0].name : langCode;
        out.push({ language: langCode, name, automatic });
      }
    };
    pushMap(data.subtitles, false);
    pushMap(data.automatic_captions, true);
    const prio = (s) => {
      const l = s.language.toLowerCase();
      const base = l.startsWith('pt') ? 0 : l.startsWith('en') ? 1 : l.startsWith('es') ? 2 : 3;
      return base * 2 + (s.automatic ? 1 : 0);
    };
    return out.sort((a, b) => prio(a) - prio(b) || a.language.localeCompare(b.language)).slice(0, 60);
  }

  const safePath = (k) => { try { return app.getPath(k); } catch { return os.homedir(); } };

  handle('yt:status', async () => {
    const yt = await findYtDlp();
    maybeSelfUpdate().catch(() => {});
    return {
      ytdlp: !!yt, ytdlpVersion: yt?.version || '', ytdlpSource: yt?.source || '',
      ffmpeg: !!findFfmpeg(), embedded: !!bundledDir(),
      demucs: !!findLocalDemucs(),
      videosDir: safePath('videos'), musicDir: safePath('music'),
    };
  });

  // Reserva: se o pacote veio sem o motor (compilação local), baixa o executável oficial certo.
  handle('yt:install-ytdlp', async () => {
    try {
      const asset = {
        'win32-x64': 'yt-dlp.exe', 'win32-arm64': 'yt-dlp_arm64.exe',
        'darwin-x64': 'yt-dlp_macos', 'darwin-arm64': 'yt-dlp_macos',
        'linux-x64': 'yt-dlp_linux', 'linux-arm64': 'yt-dlp_linux_aarch64',
      }[`${process.platform}-${process.arch}`] || 'yt-dlp';
      const base = 'https://github.com/yt-dlp/yt-dlp/releases/latest/download';
      const get = async (u) => { const r = await enet.fetch(u, { redirect: 'follow' }); if (!r.ok) throw new Error(`HTTP ${r.status}`); return Buffer.from(await r.arrayBuffer()); };
      const [sums, bin] = await Promise.all([get(`${base}/SHA2-256SUMS`), get(`${base}/${asset}`)]);
      const want = sums.toString('utf8').split('\n').map((l) => l.trim().split(/\s+/)).find((p) => p[1] === asset)?.[0];
      const got = crypto.createHash('sha256').update(bin).digest('hex');
      if (want && want !== got) return { ok: false, error: 'Soma de verificação do motor não confere.' };
      await fsp.mkdir(TOOLS_DIR, { recursive: true });
      const dest = path.join(TOOLS_DIR, `yt-dlp${EXE}`);
      await fsp.writeFile(`${dest}.tmp`, bin);
      if (process.platform !== 'win32') await fsp.chmod(`${dest}.tmp`, 0o755);
      await fsp.rename(`${dest}.tmp`, dest);
      writeState({ ...readState(), selfUpdated: true, lastUpdate: Date.now() });
      const yt = await findYtDlp(true);
      return { ok: !!yt, path: dest, version: yt?.version };
    } catch (e) {
      return { ok: false, error: String(e.message || e) };
    }
  });

  handle('yt:update', async () => maybeSelfUpdate(true) || { ok: false });

  handle('yt:inspect', async (rawUrl) => {
    const yt = await findYtDlp();
    if (!yt) return { ok: false, reason: 'no-ytdlp', error: 'Motor de download indisponível.' };
    let url;
    try { url = validateUrl(rawUrl); } catch (e) { return { ok: false, error: e.message }; }
    const isPlaylist = /\/playlist\b/i.test(url) || (/[?&]list=/.test(url) && !/[?&]v=/.test(url));
    const args = [...baseArgs(), '--skip-download', '--dump-single-json',
      ...(isPlaylist ? ['--flat-playlist', '--playlist-end', '50'] : ['--no-playlist']), '--', url];
    const r = await execOut(yt.bin, args, 120000, ytEnv());
    if (!r.ok || !r.stdout.trim()) {
      if (/403|forbidden|sign in to confirm|nsig|signature/i.test(r.stderr)) maybeSelfUpdate(true).catch(() => {});
      return { ok: false, error: sourceError(r.stderr) };
    }
    try {
      const data = JSON.parse(r.stdout);
      if (Array.isArray(data.entries)) {
        const entries = data.entries.filter(Boolean).slice(0, 50).map((e) => ({
          title: e.title || 'Vídeo',
          url: e.webpage_url || (e.id && /youtu/.test(url) ? `https://www.youtube.com/watch?v=${e.id}` : e.url),
          duration: Number(e.duration) || 0,
        }));
        return { ok: true, isPlaylist: true, title: data.title || 'Playlist', url, playlist: entries };
      }
      const fmts = Array.isArray(data.formats) ? data.formats.filter((f) => !f.has_drm) : [];
      const heights = [...new Set(fmts.filter((f) => f.height && f.vcodec && f.vcodec !== 'none').map((f) => Number(f.height)))].sort((a, b) => b - a);
      const bestAudio = fmts.filter((f) => f.acodec && f.acodec !== 'none' && (!f.vcodec || f.vcodec === 'none')).sort((a, b) => (b.abr || 0) - (a.abr || 0))[0];
      return {
        ok: true, isPlaylist: false,
        title: data.title || 'Mídia', uploader: data.uploader || data.channel || '',
        artist: data.artist || data.creator || '', track: data.track || '', album: data.album || '',
        duration: Number(data.duration) || 0, thumbnail: data.thumbnail || '',
        url: data.webpage_url || url, resolutions: heights,
        audioInfo: bestAudio ? { codec: bestAudio.acodec, abr: Math.round(bestAudio.abr || 0), asr: bestAudio.asr || 0 } : null,
        subtitles: extractSubOptions(data),
        live: data.is_live || data.live_status === 'is_live',
      };
    } catch (err) {
      return { ok: false, error: String(err) };
    }
  });

  let activeProc = null;
  handle('yt:cancel', () => {
    if (!activeProc) return false;
    try {
      if (process.platform === 'win32') cp.spawn('taskkill', ['/pid', String(activeProc.pid), '/t', '/f'], HIDDEN);
      else activeProc.kill('SIGTERM');
    } catch { /* segue */ }
    activeProc = null;
    return true;
  });

  handle('yt:download', async (req = {}) => {
    const yt = await findYtDlp();
    if (!yt) return { ok: false, reason: 'no-ytdlp', error: 'Motor de download indisponível.' };
    let url;
    try { url = validateUrl(req.url); } catch (e) { return { ok: false, error: e.message }; }
    const mode = req.mode === 'audio' ? 'audio' : 'video';
    const defaultDir = mode === 'audio' ? safePath('music') : safePath('videos');
    const destDir = req.dest && path.isAbsolute(req.dest) ? req.dest : defaultDir;
    await fsp.mkdir(destDir, { recursive: true });
    const hasFfmpeg = !!findFfmpeg();
    const args = [...baseArgs(), '--no-playlist', '--newline', '--no-overwrites', '--no-part',
      '-o', path.join(destDir, '%(title).150B [%(id)s].%(ext)s'),
      '--print', 'after_move:FINAL_FILE:%(filepath)s',
      '--progress-template', 'download:GCPPROG %(progress._percent_str)s|%(progress._total_bytes_str)s|%(progress._speed_str)s|%(progress._eta_str)s'];

    if (mode === 'audio') {
      const fmt = ['mp3', 'm4a', 'wav', 'flac', 'opus', 'best'].includes(req.audioFormat) ? req.audioFormat : 'mp3';
      if (fmt === 'best') {
        // Áudio original da fonte, sem recompressão (máxima fidelidade).
        args.push('-f', 'bestaudio[acodec^=opus]/bestaudio/best');
        if (hasFfmpeg) args.push('-x', '--audio-format', 'best', '--embed-metadata', '--embed-thumbnail', '--convert-thumbnails', 'jpg');
      } else if (hasFfmpeg) {
        args.push('-f', 'bestaudio/best', '-x', '--audio-format', fmt, '--audio-quality', fmt === 'mp3' ? '0' : String(req.audioQuality || '0'), '--embed-metadata');
        if (['mp3', 'm4a', 'flac', 'opus'].includes(fmt)) args.push('--embed-thumbnail', '--convert-thumbnails', 'jpg');
      } else {
        args.push('-f', 'bestaudio[ext=m4a]/bestaudio/best');
      }
    } else {
      const vFmt = ['mp4', 'mkv', 'webm'].includes(req.videoFormat) ? req.videoFormat : 'mp4';
      const maxH = Number(req.resolution) || 0;
      const lim = maxH > 0 ? `[height<=${maxH}]` : '';
      if (hasFfmpeg) {
        // MP4 compatível: prefere H.264/AAC; senão o melhor disponível remuxado.
        const sel = vFmt === 'mp4'
          ? `bv*${lim}[vcodec^=avc1]+ba[ext=m4a]/bv*${lim}+ba/b${lim}/b`
          : `bv*${lim}+ba/b${lim}/b`;
        args.push('-f', sel, '--merge-output-format', vFmt, '--embed-metadata');
        if (vFmt !== 'webm') args.push('--embed-thumbnail', '--convert-thumbnails', 'jpg');
      } else {
        args.push('-f', `b${lim}[acodec!=none][vcodec!=none]/b`);
      }
    }

    const subs = Array.isArray(req.subtitles) ? req.subtitles.slice(0, 20) : [];
    if (subs.length) {
      const langs = [...new Set(subs.map((s) => String(s.language || '')).filter((l) => /^[A-Za-z0-9_-]{1,64}$/.test(l)))];
      if (subs.some((s) => !s.automatic)) args.push('--write-subs');
      if (subs.some((s) => s.automatic)) args.push('--write-auto-subs');
      args.push('--sub-langs', langs.join(','), '--sub-format', 'srt/vtt/best');
      if (hasFfmpeg) {
        args.push('--convert-subs', 'srt');
        if (mode === 'video' && req.embedSubs) args.push('--embed-subs');
      }
    }
    args.push('--', url);

    const run = () => new Promise((resolve) => {
      let finalFile = '';
      let stderr = '';
      const proc = cp.spawn(yt.bin, args, { stdio: ['ignore', 'pipe', 'pipe'], env: ytEnv(), ...HIDDEN });
      activeProc = proc;
      let buf = '';
      proc.stdout.on('data', (chunk) => {
        buf += chunk.toString('utf8');
        const lines = buf.split(/\r?\n/);
        buf = lines.pop();
        for (const line of lines) {
          if (line.startsWith('FINAL_FILE:')) { finalFile = line.slice(11).trim(); continue; }
          const m = /GCPPROG\s*([\d.]+)%\|([^|]*)\|([^|]*)\|(.*)$/.exec(line);
          if (m) send('yt-progress', { pct: Math.min(0.95, Number(m[1]) / 100), size: m[2].trim(), speed: m[3].trim(), eta: m[4].trim() });
          else if (/\[(Merger|ExtractAudio|EmbedSubtitle|EmbedThumbnail|Metadata|VideoConvertor|FixupM4a)\]/.test(line)) {
            send('yt-progress', { pct: 0.97, phase: line.replace(/^\[([^\]]+)\].*/, '$1') });
          }
        }
      });
      proc.stderr.on('data', (d) => { stderr += d.toString('utf8'); if (stderr.length > 200000) stderr = stderr.slice(-100000); });
      proc.on('error', (err) => { activeProc = null; resolve({ ok: false, error: String(err) }); });
      proc.on('exit', (code, signal) => {
        const wasActive = activeProc === proc;
        activeProc = null;
        if (signal || !wasActive) return resolve({ ok: false, cancelled: true });
        if (code !== 0) return resolve({ ok: false, error: sourceError(stderr), raw: stderr.slice(-2000) });
        send('yt-progress', { pct: 1 });
        resolve({ ok: true, file: finalFile, dir: destDir });
      });
    });

    let res = await run();
    // Falha típica de motor desatualizado: atualiza e tenta mais uma vez.
    if (!res.ok && !res.cancelled && /403|forbidden|nsig|signature|precondition|unable to extract/i.test(res.raw || '')) {
      send('yt-progress', { pct: 0, phase: 'Atualizando o motor de download…' });
      const up = await maybeSelfUpdate(true);
      if (up?.after && up.after !== up.before) { await findYtDlp(true); res = await run(); }
    }
    return res;
  });

  // ---------- Separação vocal IA (Demucs instalado no sistema, opcional) ----------
  let demucsCache;
  function findLocalDemucs() {
    if (demucsCache !== undefined) return demucsCache;
    const candidates = process.platform === 'win32'
      ? [['demucs.exe', []], ['demucs', []], ['python', ['-m', 'demucs']], ['py', ['-m', 'demucs']]]
      : [[path.join(os.homedir(), '.local/bin/demucs'), []], ['/usr/local/bin/demucs', []], ['/opt/homebrew/bin/demucs', []], ['demucs', []], ['python3', ['-m', 'demucs']]];
    for (const [cmd, pre] of candidates) {
      if (path.isAbsolute(cmd) && !fs.existsSync(cmd)) continue;
      try {
        const r = cp.spawnSync(cmd, [...pre, '--help'], { timeout: 15000, stdio: 'ignore', ...HIDDEN });
        if (r.status === 0) { demucsCache = { cmd, args: pre }; return demucsCache; }
      } catch { /* próximo */ }
    }
    demucsCache = null;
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
      const noVoc = path.join(baseDir, 'no_vocals.wav');
      const voc = path.join(baseDir, 'vocals.wav');
      if (!fourStems && fs.existsSync(noVoc)) return { ok: true, instrumental: noVoc, vocals: fs.existsSync(voc) ? voc : null };
      await new Promise((resolve, reject) => {
        const proc = cp.spawn(bin.cmd, [...bin.args, ...(fourStems ? [] : ['--two-stems=vocals']), '-n', 'htdemucs', '-o', outRoot, filePath], { stdio: 'ignore', ...HIDDEN });
        proc.on('error', reject);
        proc.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`demucs exit ${code}`))));
      });
      if (fourStems) {
        const stems = {};
        for (const s of ['vocals', 'drums', 'bass', 'other']) { const p = path.join(baseDir, `${s}.wav`); if (fs.existsSync(p)) stems[s] = p; }
        return { ok: Object.keys(stems).length > 0, stems, dir: baseDir };
      }
      if (!fs.existsSync(noVoc)) return { ok: false, reason: 'output-missing' };
      return { ok: true, instrumental: noVoc, vocals: fs.existsSync(voc) ? voc : null };
    } catch (e) {
      return { ok: false, error: String(e) };
    }
  });

  // ---------- Tags nos arquivos (ffmpeg -c copy: sem perda de qualidade) ----------
  const TAG_KEYS = {
    title: 'title', artist: 'artist', album: 'album', albumArtist: 'album_artist', year: 'date',
    genre: 'genre', track: 'track', disc: 'disc', composer: 'composer', comment: 'comment',
    lyricist: 'lyricist', publisher: 'publisher', bpm: 'TBPM', isrc: 'isrc',
  };
  const NO_COVER = new Set(['.ogg', '.oga', '.opus', '.wav', '.aiff', '.aif', '.wma', '.ape', '.wv', '.spx']);

  handle('tags:can-write', () => !!findFfmpeg());
  handle('tags:write', async (filePath, tags = {}, opts = {}) => {
    const ff = findFfmpeg();
    if (!ff) return { ok: false, reason: 'no-ffmpeg' };
    if (typeof filePath !== 'string' || !path.isAbsolute(filePath) || !fs.existsSync(filePath)) return { ok: false, error: 'Arquivo não encontrado.' };
    const ext = path.extname(filePath).toLowerCase();
    const tmp = path.join(path.dirname(filePath), `.${path.basename(filePath, ext)}.gcp-tags${ext}`);
    let coverFile = null;
    try {
      const args = ['-hide_banner', '-loglevel', 'error', '-y', '-i', filePath];
      const cover = opts.coverBytes && !NO_COVER.has(ext) ? Buffer.from(opts.coverBytes) : null;
      if (cover && cover.length > 100) {
        const isPng = cover[0] === 0x89 && cover[1] === 0x50;
        coverFile = path.join(os.tmpdir(), `gcp-cover-${process.pid}-${Date.now()}.${isPng ? 'png' : 'jpg'}`);
        await fsp.writeFile(coverFile, cover);
        args.push('-i', coverFile, '-map', '0:a', '-map', '1:0', '-c', 'copy', '-disposition:v:0', 'attached_pic',
          '-metadata:s:v', 'title=Album cover', '-metadata:s:v', 'comment=Cover (front)');
      } else if (opts.removeCover) {
        args.push('-map', '0:a', '-c', 'copy');
      } else {
        args.push('-map', '0', '-c', 'copy');
      }
      args.push('-map_metadata', '0');
      for (const [k, key] of Object.entries(TAG_KEYS)) {
        if (!(k in tags)) continue;
        const v = tags[k] == null ? '' : String(tags[k]).replace(/[\r\n]+/g, ' ').slice(0, 1000);
        args.push('-metadata', `${key}=${v}`);
      }
      if (ext === '.mp3') args.push('-id3v2_version', '3', '-write_id3v1', '1');
      if (ext === '.m4a' || ext === '.m4b' || ext === '.mp4' || ext === '.alac') args.push('-movflags', '+faststart');
      args.push(tmp);
      const r = await execOut(ff, args, 300000);
      if (!r.ok || !fs.existsSync(tmp) || fs.statSync(tmp).size < 1024) {
        await fsp.rm(tmp, { force: true });
        return { ok: false, error: r.stderr.trim().split('\n').pop() || 'ffmpeg falhou' };
      }
      const st = await fsp.stat(filePath);
      await fsp.rename(tmp, filePath);
      // Mantém a data original do arquivo (a biblioteca não "pula" para recentes).
      if (opts.keepMtime !== false) await fsp.utimes(filePath, st.atime, st.mtime).catch(() => {});
      return { ok: true };
    } catch (e) {
      await fsp.rm(tmp, { force: true }).catch(() => {});
      return { ok: false, error: String(e.message || e) };
    } finally {
      if (coverFile) fsp.rm(coverFile, { force: true }).catch(() => {});
    }
  });

  // ---------- Conversor de áudio de alta qualidade ----------
  // Formatos: mp3 (VBR ~245 kbps ou CBR 320), m4a (AAC), alac, flac, wav (16/24 bits), opus, ogg (Vorbis).
  // Mantém tags e capa quando o formato aceita; opção de normalizar volume (EBU R128) e de mono.
  const CONV = {
    mp3: (o) => ['-c:a', 'libmp3lame', ...(o.bitrate ? ['-b:a', `${o.bitrate}k`] : ['-q:a', String(o.vbr ?? 0)]), '-id3v2_version', '3'],
    m4a: (o) => ['-c:a', 'aac', '-b:a', `${o.bitrate || 256}k`, '-movflags', '+faststart'],
    alac: () => ['-c:a', 'alac'],
    flac: () => ['-c:a', 'flac', '-compression_level', '8'],
    wav: (o) => ['-c:a', o.bits === 24 ? 'pcm_s24le' : o.bits === 32 ? 'pcm_f32le' : 'pcm_s16le'],
    opus: (o) => ['-c:a', 'libopus', '-b:a', `${o.bitrate || 128}k`, '-vbr', 'on', ...(o.voice ? ['-application', 'voip'] : [])],
    ogg: (o) => ['-c:a', 'libvorbis', '-q:a', String(o.quality ?? 7)],
    aac: (o) => ['-c:a', 'aac', '-b:a', `${o.bitrate || 256}k`],
    aiff: (o) => ['-c:a', o.bits === 24 ? 'pcm_s24be' : 'pcm_s16be'],
    ac3: (o) => ['-c:a', 'ac3', '-b:a', `${o.bitrate || 448}k`],
    wma: (o) => ['-c:a', 'wmav2', '-b:a', `${o.bitrate || 192}k`],
    amr: () => ['-c:a', 'libopencore_amrnb', '-ar', '8000', '-ac', '1', '-b:a', '12.2k'],
  };
  const CONV_MUX = { aac: 'adts', aiff: 'aiff', ac3: 'ac3', wma: 'asf', amr: 'amr', mp3: 'mp3', flac: 'flac', wav: 'wav' };
  const COVER_OK = new Set(['mp3', 'm4a', 'alac', 'flac']);
  let convChild = null;
  handle('audio:can-convert', () => !!findFfmpeg());
  handle('audio:convert-cancel', () => { try { convChild?.kill('SIGKILL'); } catch { /* ok */ } return true; });
  handle('audio:convert', async (input, opts = {}) => {
    const ff = findFfmpeg();
    if (!ff) return { ok: false, reason: 'no-ffmpeg' };
    const fmt = String(opts.format || 'mp3').toLowerCase();
    if (!CONV[fmt]) return { ok: false, error: 'formato' };
    let src = input, tmpIn = null;
    if (input && typeof input === 'object' && input.bytes) {
      tmpIn = path.join(os.tmpdir(), `gcp-conv-${process.pid}-${Date.now()}.${String(input.ext || 'wav').replace(/[^a-z0-9]/gi, '')}`);
      await fsp.writeFile(tmpIn, Buffer.from(input.bytes));
      src = tmpIn;
    }
    if (typeof src !== 'string' || !fs.existsSync(src)) return { ok: false, error: 'Arquivo não encontrado.' };
    const ext = fmt === 'alac' ? 'm4a' : fmt;
    let out = opts.returnBytes ? path.join(os.tmpdir(), `gcp-conv-out-${process.pid}-${Date.now()}.${ext}`)
      : opts.output || src.replace(/\.[^.\\/]+$/, '') + (opts.suffix ?? '') + `.${ext}`;
    if (path.resolve(out) === path.resolve(src)) out = src.replace(/\.[^.\\/]+$/, '') + `-conv.${ext}`;
    const part = `${out}.gcp-part.${ext}`;
    const args = ['-hide_banner', '-nostdin', '-y', '-i', src];
    // Capa só vem de arquivos de áudio (em vídeos, a faixa de imagem é o próprio vídeo).
    const VIDEO_SRC = /\.(mp4|m4v|mov|mkv|webm|avi|wmv|flv|3gp|mts|m2ts|ts|ogv|mpg|mpeg)$/i;
    const withCover = COVER_OK.has(fmt) && opts.keepCover !== false && !VIDEO_SRC.test(src);
    args.push('-map', '0:a:0');
    if (withCover) args.push('-map', '0:v?', '-c:v', 'copy', '-disposition:v', 'attached_pic');
    args.push('-map_metadata', '0');
    const af = [];
    if (opts.trimStart || opts.trimEnd) af.push(`atrim=${Number(opts.trimStart) || 0}${opts.trimEnd ? `:${Number(opts.trimEnd)}` : ''}`, 'asetpts=PTS-STARTPTS');
    if (opts.highpass) af.push('highpass=f=80');
    if (opts.denoise) af.push('afftdn=nf=-25');
    if (opts.normalize) af.push('loudnorm=I=-16:TP=-1.5:LRA=11');
    if (af.length) args.push('-af', af.join(','));
    if (opts.mono) args.push('-ac', '1');
    if (opts.sampleRate && fmt !== 'amr') args.push('-ar', String(Number(opts.sampleRate)));
    args.push(...CONV[fmt](opts));
    if (fmt === 'opus' || fmt === 'ogg') args.push('-f', 'ogg');
    if (fmt === 'm4a' || fmt === 'alac') args.push('-f', 'ipod');
    else if (CONV_MUX[fmt] && fmt !== 'mp3' && fmt !== 'flac' && fmt !== 'wav') args.push('-f', CONV_MUX[fmt]);
    args.push('-progress', 'pipe:1', '-nostats', part);
    const dur = Number(opts.duration) || 0;
    const res = await new Promise((resolve) => {
      const child = cp.spawn(ff, args, { ...HIDDEN });
      convChild = child;
      let err = '';
      child.stdout.on('data', (d) => {
        const m = /out_time_ms=(\d+)/.exec(String(d));
        if (m && dur) send('convert-progress', { input: typeof input === 'string' ? input : '', p: Math.min(0.99, Number(m[1]) / 1e6 / dur) });
      });
      child.stderr.on('data', (d) => { err = (err + d).slice(-4000); });
      child.on('error', (e) => resolve({ ok: false, error: String(e.message || e) }));
      child.on('close', (code) => resolve(code === 0 ? { ok: true } : { ok: false, error: err.trim().split('\n').pop() || `ffmpeg ${code}` }));
    });
    convChild = null;
    if (tmpIn) fsp.rm(tmpIn, { force: true }).catch(() => {});
    if (!res.ok) { await fsp.rm(part, { force: true }).catch(() => {}); return res; }
    await fsp.rename(part, out);
    if (opts.returnBytes) {
      const bytes = new Uint8Array(await fsp.readFile(out));
      fsp.rm(out, { force: true }).catch(() => {});
      return { ok: true, bytes };
    }
    return { ok: true, output: out };
  });

  // ---------- Conversor universal de vídeo / imagem ----------
  // Vídeo → vídeo (MP4 H.264/H.265, WebM VP9/AV1, MKV, MOV, ProRes, AVI, WMV, OGV, troca rápida de recipiente),
  // vídeo → GIF / WebP animado / APNG / quadro em JPG, e imagem → TIFF/PNG/JPG/WebP/BMP pelo ffmpeg.
  const evenScale = (h) => `scale=-2:'min(${h},ih)':flags=lanczos`;
  const VQ = { high: { crf264: 18, crf265: 22, crfvp9: 28, crfav1: 30, q: 2 }, balanced: { crf264: 22, crf265: 26, crfvp9: 33, crfav1: 36, q: 4 }, small: { crf264: 27, crf265: 30, crfvp9: 38, crfav1: 42, q: 7 } };
  const VFMT = {
    mp4: { ext: 'mp4', v: (q) => ['-c:v', 'libx264', '-preset', 'medium', '-crf', String(q.crf264), '-pix_fmt', 'yuv420p', '-profile:v', 'high'], a: (o) => ['-c:a', 'aac', '-b:a', `${o.audioBitrate || 192}k`], mux: ['-movflags', '+faststart'] },
    hevc: { ext: 'mp4', v: (q) => ['-c:v', 'libx265', '-preset', 'medium', '-crf', String(q.crf265), '-pix_fmt', 'yuv420p', '-tag:v', 'hvc1'], a: (o) => ['-c:a', 'aac', '-b:a', `${o.audioBitrate || 160}k`], mux: ['-movflags', '+faststart'] },
    webm: { ext: 'webm', v: (q) => ['-c:v', 'libvpx-vp9', '-crf', String(q.crfvp9), '-b:v', '0', '-row-mt', '1', '-deadline', 'good', '-cpu-used', '3', '-pix_fmt', 'yuv420p'], a: (o) => ['-c:a', 'libopus', '-b:a', `${o.audioBitrate || 128}k`] },
    av1: { ext: 'webm', v: (q) => ['-c:v', 'libaom-av1', '-crf', String(q.crfav1), '-b:v', '0', '-cpu-used', '8', '-row-mt', '1', '-pix_fmt', 'yuv420p'], a: (o) => ['-c:a', 'libopus', '-b:a', `${o.audioBitrate || 128}k`] },
    mkv: { ext: 'mkv', v: (q) => ['-c:v', 'libx264', '-preset', 'medium', '-crf', String(q.crf264), '-pix_fmt', 'yuv420p'], a: (o) => ['-c:a', 'aac', '-b:a', `${o.audioBitrate || 192}k`] },
    mov: { ext: 'mov', v: (q) => ['-c:v', 'libx264', '-preset', 'medium', '-crf', String(q.crf264), '-pix_fmt', 'yuv420p'], a: (o) => ['-c:a', 'aac', '-b:a', `${o.audioBitrate || 192}k`], mux: ['-movflags', '+faststart'] },
    prores: { ext: 'mov', v: () => ['-c:v', 'prores_ks', '-profile:v', '2', '-pix_fmt', 'yuv422p10le', '-vendor', 'apl0'], a: () => ['-c:a', 'pcm_s16le'] },
    avi: { ext: 'avi', v: (q) => ['-c:v', 'libxvid', '-q:v', String(q.q), '-pix_fmt', 'yuv420p'], a: (o) => ['-c:a', 'libmp3lame', '-b:a', `${o.audioBitrate || 192}k`] },
    wmv: { ext: 'wmv', v: (q) => ['-c:v', 'wmv2', '-q:v', String(q.q)], a: (o) => ['-c:a', 'wmav2', '-b:a', `${o.audioBitrate || 192}k`] },
    ogv: { ext: 'ogv', v: (q) => ['-c:v', 'libtheora', '-q:v', String(10 - q.q)], a: () => ['-c:a', 'libvorbis', '-q:a', '5'] },
    '3gp': { ext: '3gp', v: () => ['-c:v', 'libx264', '-preset', 'fast', '-crf', '28', '-profile:v', 'baseline', '-pix_fmt', 'yuv420p'], a: () => ['-c:a', 'aac', '-b:a', '64k', '-ac', '1'] },
    'remux-mp4': { ext: 'mp4', copy: true, mux: ['-movflags', '+faststart'] },
    'remux-mkv': { ext: 'mkv', copy: true },
  };
  handle('media:can-convert', () => !!findFfmpeg());
  handle('media:convert', async (src, opts = {}) => {
    const ff = findFfmpeg();
    if (!ff) return { ok: false, reason: 'no-ffmpeg' };
    if (typeof src !== 'string' || !path.isAbsolute(src) || !fs.existsSync(src)) return { ok: false, error: 'Arquivo não encontrado.' };
    const fmt = String(opts.format || 'mp4');
    const q = VQ[opts.quality] || VQ.balanced;
    const args = ['-hide_banner', '-nostdin', '-y'];
    if (opts.trimStart) args.push('-ss', String(Number(opts.trimStart)));
    args.push('-i', src);
    if (opts.trimEnd) args.push('-t', String(Math.max(0.1, Number(opts.trimEnd) - (Number(opts.trimStart) || 0))));
    const vf = [];
    if (opts.height && opts.kind !== 'image') vf.push(evenScale(Number(opts.height)));
    if (opts.fps && opts.kind === 'video') vf.push(`fps=${Number(opts.fps)}`);
    let ext;
    if (opts.kind === 'gif' || opts.kind === 'animated') {
      // Animação: GIF com paleta otimizada, WebP animado ou APNG.
      const fps = Math.min(30, Number(opts.fps) || 12);
      const hgt = Math.min(1080, Number(opts.height) || 480);
      const base = `fps=${fps},scale=-2:'min(${hgt},ih)':flags=lanczos`;
      ext = fmt === 'webp' ? 'webp' : fmt === 'apng' ? 'png' : 'gif';
      if (ext === 'gif') args.push('-filter_complex', `[0:v]${base},split[a][b];[a]palettegen=stats_mode=diff[p];[b][p]paletteuse=dither=sierra2_4a`, '-loop', '0');
      else if (ext === 'webp') args.push('-vf', base, '-c:v', 'libwebp_anim', '-lossless', '0', '-q:v', '75', '-loop', '0', '-an');
      else args.push('-vf', base, '-c:v', 'apng', '-plays', '0', '-f', 'apng', '-an');
      if (!opts.trimEnd && opts.duration > 15) args.push('-t', '15');
    } else if (opts.kind === 'frame') {
      ext = fmt === 'png' ? 'png' : 'jpg';
      const at = Number(opts.at ?? (Number(opts.duration) || 0) * 0.1) || 0;
      args.splice(args.indexOf('-i'), 0, '-ss', String(at));
      args.push('-frames:v', '1', ...(ext === 'jpg' ? ['-q:v', '2'] : []), '-update', '1');
    } else if (opts.kind === 'image') {
      const IM = { tiff: ['-c:v', 'tiff', '-compression_algo', 'lzw'], png: ['-c:v', 'png'], jpg: ['-q:v', String(Math.max(1, Math.round((100 - (opts.imgQuality || 90)) / 6)))], webp: ['-c:v', 'libwebp', '-q:v', String(opts.imgQuality || 90)], bmp: ['-c:v', 'bmp'] };
      if (!IM[fmt]) return { ok: false, error: 'formato' };
      ext = fmt;
      if (opts.maxSide) vf.push(`scale='if(gt(iw,ih),min(${Number(opts.maxSide)},iw),-2)':'if(gt(iw,ih),-2,min(${Number(opts.maxSide)},ih))':flags=lanczos`);
      if (vf.length) args.push('-vf', vf.join(','));
      args.push('-frames:v', '1', ...IM[fmt], '-update', '1');
    } else {
      const F = VFMT[fmt];
      if (!F) return { ok: false, error: 'formato' };
      ext = F.ext;
      args.push('-map', '0:v:0', ...(opts.mute ? [] : ['-map', '0:a?']), '-map_metadata', '0');
      if (F.copy) args.push('-c', 'copy', ...(fmt === 'remux-mp4' ? ['-c:a', 'aac', '-b:a', '256k'] : []));
      else {
        const af = [];
        if (opts.speed && Number(opts.speed) !== 1) {
          const sp = Math.max(0.25, Math.min(4, Number(opts.speed)));
          vf.push(`setpts=PTS/${sp}`);
          af.push(sp > 2 ? `atempo=2,atempo=${sp / 2}` : sp < 0.5 ? `atempo=0.5,atempo=${sp * 2}` : `atempo=${sp}`);
        }
        if (opts.normalize) af.push('loudnorm=I=-16:TP=-1.5:LRA=11');
        if (vf.length) args.push('-vf', vf.join(','));
        args.push(...F.v(q));
        if (opts.maxRate) args.push('-maxrate', `${Number(opts.maxRate)}k`, '-bufsize', `${Number(opts.maxRate) * 2}k`);
        if (!opts.mute) args.push(...F.a(opts), ...(opts.mono ? ['-ac', '1'] : []), ...(af.length ? ['-af', af.join(',')] : []));
      }
      if (opts.mute) args.push('-an');
      if (F.mux) args.push(...F.mux);
    }
    const dir = opts.outDir && fs.existsSync(opts.outDir) ? opts.outDir : path.dirname(src);
    const baseName = path.basename(src).replace(/\.[^.]+$/, '');
    let out = path.join(dir, `${baseName}${opts.suffix || ''}.${ext}`);
    if (path.resolve(out) === path.resolve(src) || (fs.existsSync(out) && !opts.overwrite)) {
      let n = 1;
      do { out = path.join(dir, `${baseName}${opts.suffix || ''}-conv${n > 1 ? `-${n}` : ''}.${ext}`); n++; } while (fs.existsSync(out) && n < 200);
    }
    const part = path.join(dir, `.${path.basename(out)}.gcp-part.${ext}`);
    const muxOf = { mp4: 'mp4', mkv: 'matroska', mov: 'mov', webm: 'webm', avi: 'avi', wmv: 'asf', ogv: 'ogg', '3gp': '3gp', gif: 'gif', webp: 'webp', png: opts.kind === 'gif' || opts.kind === 'animated' ? 'apng' : 'image2', jpg: 'image2', tiff: 'image2', bmp: 'image2' };
    if (!args.includes('-f')) args.push('-f', muxOf[ext] || ext);
    args.push('-progress', 'pipe:1', '-nostats', part);
    const dur = Math.max(0.1, (Number(opts.trimEnd) || Number(opts.duration) || 0) - (Number(opts.trimStart) || 0));
    const res = await new Promise((resolve) => {
      const child = cp.spawn(ff, args, { ...HIDDEN });
      convChild = child;
      let err = '';
      child.stdout.on('data', (d) => {
        const m = /out_time_ms=(\d+)/.exec(String(d));
        if (m && dur) send('convert-progress', { input: src, p: Math.min(0.99, Number(m[1]) / 1e6 / dur / (Number(opts.speed) > 0 && opts.kind === 'video' ? 1 / Number(opts.speed) : 1)) });
      });
      child.stderr.on('data', (d) => { err = (err + d).slice(-4000); });
      child.on('error', (e) => resolve({ ok: false, error: String(e.message || e) }));
      child.on('close', (code) => resolve(code === 0 ? { ok: true } : { ok: false, error: err.trim().split('\n').pop() || `ffmpeg ${code}` }));
    });
    convChild = null;
    if (!res.ok || !fs.existsSync(part)) { await fsp.rm(part, { force: true }).catch(() => {}); return res.ok ? { ok: false, error: 'sem saída' } : res; }
    await fsp.rename(part, out);
    const size = (await fsp.stat(out).catch(() => ({ size: 0 }))).size;
    return { ok: true, output: out, size };
  });

  // Finaliza um filme do Editor de Filmes em MP4 universal (H.264 + AAC), que
  // abre em qualquer celular, TV, WhatsApp e redes sociais.
  handle('video:finish-mp4', async (input, opts = {}) => {
    const ff = findFfmpeg();
    if (!ff) return { ok: false, reason: 'no-ffmpeg' };
    let src = input, tmpIn = null;
    if (input && typeof input === 'object' && input.bytes) {
      tmpIn = path.join(os.tmpdir(), `gcp-movie-${process.pid}-${Date.now()}.${String(input.ext || 'webm').replace(/[^a-z0-9]/gi, '')}`);
      await fsp.writeFile(tmpIn, Buffer.from(input.bytes));
      src = tmpIn;
    }
    if (typeof src !== 'string' || !fs.existsSync(src)) return { ok: false, error: 'Arquivo não encontrado.' };
    const out = String(opts.output || src.replace(/\.[^.\\/]+$/, '') + '.mp4');
    const part = `${out}.gcp-part.mp4`;
    const fps = Math.min(60, Math.max(12, Number(opts.fps) || 30));
    const crf = opts.quality === 'max' ? 16 : opts.quality === 'normal' ? 23 : 19;
    const args = ['-hide_banner', '-nostdin', '-y', '-i', src, '-map', '0:v:0', '-map', '0:a:0?',
      '-c:v', 'libx264', '-preset', 'veryfast', '-crf', String(crf), '-pix_fmt', 'yuv420p', '-r', String(fps),
      '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart', '-progress', 'pipe:1', '-nostats', part];
    const dur = Number(opts.duration) || 0;
    const res = await new Promise((resolve) => {
      const child = cp.spawn(ff, args, { ...HIDDEN });
      convChild = child;
      let err = '';
      child.stdout.on('data', (d) => {
        const m = /out_time_ms=(\d+)/.exec(String(d));
        if (m && dur) send('convert-progress', { input: out, p: Math.min(0.99, Number(m[1]) / 1e6 / dur) });
      });
      child.stderr.on('data', (d) => { err = (err + d).slice(-4000); });
      child.on('error', (e) => resolve({ ok: false, error: String(e.message || e) }));
      child.on('close', (code) => resolve(code === 0 ? { ok: true } : { ok: false, error: err.trim().split('\n').pop() || `ffmpeg ${code}` }));
    });
    convChild = null;
    if (tmpIn) fsp.rm(tmpIn, { force: true }).catch(() => {});
    if (!res.ok) { await fsp.rm(part, { force: true }).catch(() => {}); return res; }
    await fsp.rename(part, out);
    return { ok: true, output: out };
  });

  // Som mono em baixa taxa (PCM 16 bits) para análises do Editor de Filmes: fala, silêncio, ritmo e sincronia.
  handle('audio:pcm', async (filePath, rate = 8000) => {
    const ff = findFfmpeg();
    if (!ff || typeof filePath !== 'string') return null;
    const sr = Math.max(2000, Math.min(16000, Number(rate) || 8000));
    return new Promise((resolve) => {
      const chunks = [];
      let size = 0;
      const child = cp.spawn(ff, ['-v', 'error', '-i', filePath, '-vn', '-ac', '1', '-ar', String(sr), '-t', '10800', '-f', 's16le', 'pipe:1'], HIDDEN);
      child.stdout.on('data', (d) => { size += d.length; if (size < 400 * 1024 * 1024) chunks.push(d); });
      child.on('error', () => resolve(null));
      child.on('close', () => {
        const buf = Buffer.concat(chunks);
        resolve(buf.length ? { rate: sr, data: new Uint8Array(buf.buffer, buf.byteOffset, buf.length) } : null);
      });
    });
  });

  // Informações técnicas pelo ffmpeg (formatos que o leitor em JS não cobre).
  handle('audio:probe', async (filePath) => {
    const ff = findFfmpeg();
    if (!ff || typeof filePath !== 'string') return null;
    const r = await execOut(ff, ['-hide_banner', '-i', filePath], 20000);
    const s = r.stderr;
    const dur = /Duration:\s*(\d+):(\d+):([\d.]+)/.exec(s);
    const br = /bitrate:\s*(\d+)\s*kb\/s/.exec(s);
    const a = /Audio:\s*([^,\n]+)(?:\s*\([^)]*\))?,\s*(\d+)\s*Hz,\s*([^,\n]+)(?:,\s*([^,\n]+))?/.exec(s);
    const bits = /\b(s16|s24|s32|flt|fltp|dbl|s16p|s32p)\b/.exec(a?.[4] || '') || null;
    const bitDepth = /(\d+)\s*bit/.exec(s)?.[1] || (bits ? { s16: 16, s16p: 16, s24: 24, s32: 24, s32p: 24 }[bits[1]] || '' : '');
    return {
      codec: a ? a[1].trim().split(' ')[0] : '',
      sampleRate: a ? Number(a[2]) : 0,
      channels: a ? a[3].trim() : '',
      bitDepth: Number(bitDepth) || 0,
      bitrate: br ? Number(br[1]) : 0,
      duration: dur ? Number(dur[1]) * 3600 + Number(dur[2]) * 60 + Number(dur[3]) : 0,
      ...(() => {
        // Primeira faixa de vídeo real (capas de álbum aparecem como "attached pic").
        const lines = s.split('\n').filter((l) => /Stream #.*Video:/.test(l) && !/attached pic/.test(l));
        const v = lines[0] ? /Video:\s*([a-z0-9_]+)[^\n]*?(\d{2,5})x(\d{2,5})/.exec(lines[0]) : null;
        const fps = lines[0] ? /([\d.]+)\s*fps/.exec(lines[0]) : null;
        const rot = /rotate\s*:\s*(-?\d+)|rotation of (-?[\d.]+)/.exec(s);
        const container = /Input #0,\s*([^,\n]+)/.exec(s)?.[1] || '';
        return v ? { vcodec: v[1], w: Number(v[2]), h: Number(v[3]), fps: fps ? Number(fps[1]) : 0, rotate: rot ? Math.abs(Number(rot[1] || rot[2])) : 0, container } : { container };
      })(),
    };
  });

  // ---------- Volumes externos (USB, HD externo, cartão SD) ----------
  async function volumeInfo(p, name, kind) {
    try {
      const st = await fsp.statfs(p);
      return { path: p, name, kind, size: st.blocks * st.bsize, free: st.bavail * st.bsize };
    } catch { return { path: p, name, kind, size: 0, free: 0 }; }
  }

  handle('fs:volumes', async () => {
    const out = [];
    const seen = new Set();
    const add = async (p, name, kind) => {
      if (!p || seen.has(p)) return;
      seen.add(p);
      out.push(await volumeInfo(p, name, kind));
    };
    if (process.platform === 'win32') {
      const ps = 'Get-CimInstance Win32_LogicalDisk | Select-Object DeviceID,DriveType,VolumeName | ConvertTo-Json -Compress';
      const r = await execOut('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], 20000);
      let list = [];
      try { list = JSON.parse(r.stdout || '[]'); if (!Array.isArray(list)) list = [list]; } catch { list = []; }
      const sys = (process.env.SystemDrive || 'C:').toUpperCase();
      for (const d of list) {
        const id = String(d.DeviceID || '').toUpperCase();
        if (!id || id === sys) continue;
        const kind = d.DriveType === 2 ? 'usb' : d.DriveType === 5 ? 'optical' : d.DriveType === 4 ? 'network' : 'disk';
        await add(`${id}\\`, d.VolumeName ? `${d.VolumeName} (${id})` : id, kind);
      }
    } else if (process.platform === 'darwin') {
      let names = [];
      try { names = await fsp.readdir('/Volumes'); } catch { names = []; }
      for (const n of names) {
        const p = path.join('/Volumes', n);
        try { if ((await fsp.lstat(p)).isSymbolicLink()) continue; } catch { continue; }
        await add(p, n, /^(Untitled|NO NAME|SD|EOS_DIGITAL|NIKON)/i.test(n) ? 'usb' : 'disk');
      }
    } else {
      const user = os.userInfo().username;
      for (const base of [`/media/${user}`, `/run/media/${user}`, '/media', '/mnt']) {
        let names = [];
        try { names = await fsp.readdir(base, { withFileTypes: true }); } catch { continue; }
        for (const d of names) {
          if (!d.isDirectory()) continue;
          const p = path.join(base, d.name);
          if (base === '/media' && d.name === user) continue;
          try { if ((await fsp.readdir(p)).length === 0) continue; } catch { continue; }
          await add(p, d.name, 'usb');
        }
      }
      // Partições montadas de discos removíveis em outros lugares.
      try {
        const mounts = (await fsp.readFile('/proc/mounts', 'utf8')).split('\n');
        for (const line of mounts) {
          const [dev, mnt] = line.split(' ');
          if (!/^\/dev\/(sd[b-z]|mmcblk|nvme[1-9])/.test(dev || '')) continue;
          const m = (mnt || '').replace(/\\040/g, ' ');
          if (!m || m === '/' || m.startsWith('/boot') || m.startsWith('/snap')) continue;
          await add(m, path.basename(m), dev.includes('mmcblk') ? 'sd' : 'usb');
        }
      } catch { /* sem /proc */ }
    }
    return out;
  });

  // Copia (ou move) mídias para a biblioteca preservando a estrutura de pastas da origem.
  let importCancel = false;
  handle('fs:import-cancel', () => { importCancel = true; return true; });
  handle('fs:import-media', async ({ files, srcRoot, destRoot, move = false } = {}) => {
    importCancel = false;
    if (!Array.isArray(files) || !destRoot || !path.isAbsolute(destRoot)) return { ok: false, error: 'Destino inválido.' };
    const total = files.length;
    let done = 0, copied = 0, skipped = 0, failed = 0, bytes = 0;
    const out = [];
    for (const f of files) {
      if (importCancel) break;
      const src = typeof f === 'string' ? f : f.path;
      try {
        // rel explícito (envio para o dispositivo: Artista/Álbum/arquivo), sempre saneado.
        const given = f && typeof f === 'object' && f.rel ? String(f.rel).split(/[\\/]+/).map((x) => x.replace(/[<>:"|?*\0]/g, '_').replace(/^\.+$/, '').trim()).filter(Boolean) : null;
        const rel = given?.length ? path.join(...given) : srcRoot && src.startsWith(srcRoot) ? path.relative(srcRoot, src) : path.basename(src);
        if (rel.startsWith('..')) throw new Error('fora da origem');
        const dest = path.join(destRoot, rel);
        const st = await fsp.stat(src);
        let same = false;
        try { const ds = await fsp.stat(dest); same = ds.size === st.size; } catch { same = false; }
        if (same) skipped++;
        else {
          await fsp.mkdir(path.dirname(dest), { recursive: true });
          await fsp.copyFile(src, `${dest}.gcp-part`);
          await fsp.rename(`${dest}.gcp-part`, dest);
          await fsp.utimes(dest, st.atime, st.mtime).catch(() => {});
          if (move) await fsp.unlink(src).catch(() => {});
          copied++;
          bytes += st.size;
        }
        out.push(dest);
      } catch { failed++; }
      done++;
      if (done % 3 === 0 || done === total) send('import-progress', { done, total, copied, skipped, failed, bytes });
    }
    return { ok: true, done, total, copied, skipped, failed, bytes, files: out, cancelled: importCancel };
  });

  // ---------- Vídeo: faixas de áudio (dublado/original) e legendas embutidas ----------
  const LANG_NAMES = { por: 'pt', pob: 'pt-BR', eng: 'en', spa: 'es', fre: 'fr', fra: 'fr', ita: 'it', ger: 'de', deu: 'de', jpn: 'ja', kor: 'ko', chi: 'zh', zho: 'zh', rus: 'ru' };
  handle('video:streams', async (filePath) => {
    const ff = findFfmpeg();
    if (!ff || typeof filePath !== 'string' || !path.isAbsolute(filePath)) return { ok: false, audio: [], subs: [] };
    const r = await execOut(ff, ['-hide_banner', '-i', filePath], 20000);
    const audio = [], subs = [];
    let ai = 0, si = 0;
    for (const line of r.stderr.split('\n')) {
      const m = /Stream #0:(\d+)(?:\[[^\]]*\])?(?:\(([a-z]{2,3})\))?:\s*(Audio|Subtitle):\s*([^,\n]+)(.*)$/.exec(line.trim());
      if (!m) continue;
      const lang3 = (m[2] || '').toLowerCase();
      const st = { index: +m[1], lang: LANG_NAMES[lang3] || lang3, codec: m[4].trim().split(' ')[0], isDefault: /\(default\)/.test(m[5]), forced: /\(forced\)/.test(m[5]) };
      if (m[3] === 'Audio') { st.n = ai++; st.channels = /(\d\.\d|stereo|mono)/.exec(m[5])?.[1] || ''; audio.push(st); }
      else { st.n = si++; st.text = !/pgs|dvd_sub|dvb_sub|hdmv/i.test(st.codec); subs.push(st); }
    }
    // títulos das faixas (metadata: title) quando existem
    const lines = r.stderr.split('\n');
    for (let i = 0; i < lines.length; i++) {
      const m = /Stream #0:(\d+)/.exec(lines[i]);
      if (!m) continue;
      for (let k = i + 1; k < Math.min(lines.length, i + 6) && !/Stream #/.test(lines[k]); k++) {
        const tm = /^\s*title\s*:\s*(.+)$/.exec(lines[k]);
        if (tm) { const x = [...audio, ...subs].find((y) => y.index === +m[1]); if (x) x.title = tm[1].trim(); }
      }
    }
    return { ok: true, audio, subs };
  });
  // Legenda embutida (texto) convertida para WebVTT, pronta para o player.
  handle('video:extract-sub', async (filePath, streamIndex) => {
    const ff = findFfmpeg();
    if (!ff || typeof filePath !== 'string' || !path.isAbsolute(filePath)) return null;
    const r = await execOut(ff, ['-hide_banner', '-loglevel', 'error', '-i', filePath, '-map', `0:${Number(streamIndex) | 0}`, '-f', 'webvtt', '-'], 120000);
    return r.ok && r.stdout.startsWith('WEBVTT') ? r.stdout : null;
  });
  // Áudio escolhido (ex.: dublado ou original): cópia temporária só com essa faixa, sem recomprimir o vídeo.
  const variants = new Map();
  handle('video:audio-variant', async (filePath, audioN) => {
    const ff = findFfmpeg();
    if (!ff || typeof filePath !== 'string' || !path.isAbsolute(filePath)) return { ok: false, reason: 'no-ffmpeg' };
    const key = `${filePath}::${audioN | 0}`;
    if (variants.has(key) && fs.existsSync(variants.get(key))) return { ok: true, path: variants.get(key) };
    const dir = path.join(os.tmpdir(), 'gcp-fluid-audio-tracks');
    await fsp.mkdir(dir, { recursive: true });
    const out = path.join(dir, `${crypto.createHash('sha1').update(key).digest('hex').slice(0, 16)}.mp4`);
    let r = await execOut(ff, ['-hide_banner', '-loglevel', 'error', '-y', '-i', filePath, '-map', '0:v:0', '-map', `0:a:${audioN | 0}`, '-c', 'copy', '-movflags', '+faststart', out], 600000);
    // áudio que o player não toca direto (AC3/DTS): converte só o áudio
    if (!r.ok) r = await execOut(ff, ['-hide_banner', '-loglevel', 'error', '-y', '-i', filePath, '-map', '0:v:0', '-map', `0:a:${audioN | 0}`, '-c:v', 'copy', '-c:a', 'aac', '-b:a', '256k', '-movflags', '+faststart', out], 900000);
    if (!r.ok) return { ok: false, error: r.stderr.trim().split('\n').pop() };
    variants.set(key, out);
    return { ok: true, path: out };
  });

  handle('fs:list-volume', async (dir) => (typeof listMedia === 'function' ? listMedia(dir, true) : []));

  // ---------- Páginas de cifras com o motor de rede do Chromium ----------
  let webSession = null;
  function webSess() {
    if (webSession) return webSession;
    webSession = session.fromPartition('persist:gcp-web');
    webSession.setUserAgent(BROWSER_UA, 'pt-BR,pt;q=0.9,en;q=0.8,es;q=0.7');
    webSession.setPermissionRequestHandler((_wc, _perm, cb) => cb(false));
    return webSession;
  }

  async function chromiumFetch(url, accept = 'text/html') {
    const r = await webSess().fetch(url, {
      headers: { Accept: `${accept},application/xhtml+xml;q=0.9,*/*;q=0.8`, 'Accept-Language': 'pt-BR,pt;q=0.9,en;q=0.8' },
      redirect: 'follow',
    });
    const text = await r.text();
    return { ok: r.ok, status: r.status, text: text.slice(0, 3_000_000), url: r.url };
  }

  // Imagens públicas (capas de álbum) para gravar nas tags. Só https e até 20 MB.
  handle('net:fetch-bytes', async (url) => {
    try {
      const u = new URL(String(url));
      if (u.protocol !== 'https:') return { ok: false, error: 'https' };
      const r = await webSess().fetch(u.href, { headers: { Accept: 'image/*,*/*;q=0.5' }, redirect: 'follow' });
      if (!r.ok) return { ok: false, status: r.status };
      const ab = await r.arrayBuffer();
      if (ab.byteLength > 20 * 1024 * 1024) return { ok: false, error: 'size' };
      return { ok: true, bytes: new Uint8Array(ab), type: r.headers.get('content-type') || '' };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  // Extração dentro da própria página (funciona com sites que montam a cifra em JavaScript).
  const EXTRACT_JS = `(() => {
    const txt = (el) => (el ? (el.innerText || el.textContent || '') : '').replace(/\\u00a0/g, ' ').trim();
    const sel = ['.cifra_cnt pre', '#cifra_cnt pre', '.cifra pre', 'pre.cifra', '#core pre', 'pre#core', '.chord-sheet pre',
      '[data-name="tab-content"] pre', 'code pre', 'section pre', 'article pre', '.js-tab-content', '.tab-content pre', 'pre'];
    let best = '';
    for (const s of sel) {
      for (const el of document.querySelectorAll(s)) {
        const t = txt(el);
        if (t.length > best.length && t.length > 40) best = t;
      }
      if (best) break;
    }
    let ug = '';
    try {
      const st = document.querySelector('.js-store');
      const data = st && JSON.parse(st.getAttribute('data-content'));
      ug = data?.store?.page?.data?.tab_view?.wiki_tab?.content || '';
    } catch {}
    const h1 = txt(document.querySelector('h1'));
    const h2 = txt(document.querySelector('h2'));
    return { chords: ug || best, title: document.title, h1, h2 };
  })()`;

  function hiddenWindowExtract(url) {
    return new Promise((resolve) => {
      const w = new BrowserWindow({
        show: false, width: 1200, height: 900,
        webPreferences: { session: webSess(), sandbox: true, contextIsolation: true, javascript: true, images: false, backgroundThrottling: false },
      });
      let done = false;
      const finish = async (wait) => {
        if (done) return;
        await new Promise((r) => setTimeout(r, wait));
        if (done || w.isDestroyed()) return;
        done = true;
        let res = null;
        try { res = await w.webContents.executeJavaScript(EXTRACT_JS, true); } catch { res = null; }
        if (!w.isDestroyed()) w.destroy();
        resolve(res);
      };
      w.webContents.setAudioMuted(true);
      w.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
      w.webContents.on('did-finish-load', () => finish(1800));
      w.webContents.on('did-fail-load', (_e, code) => { if (code !== -3) finish(0); });
      setTimeout(() => finish(0), 25000);
      w.loadURL(url).catch(() => finish(0));
    });
  }

  handle('net:fetch-page', async (url, opts = {}) => {
    let u;
    try { u = new URL(String(url || '')); } catch { return { ok: false, error: 'url' }; }
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return { ok: false, error: 'proto' };
    let first = null;
    try { first = await chromiumFetch(u.toString()); } catch (e) { first = { ok: false, error: String(e) }; }
    if (!opts.render && first?.ok && first.text && !/Access Denied|captcha|cf-chl|Just a moment/i.test(first.text.slice(0, 4000))) {
      return { ok: true, text: first.text, url: first.url };
    }
    // Bloqueado ou dependente de JavaScript: abre numa janela oculta do Chromium.
    const res = await hiddenWindowExtract(u.toString());
    if (res?.chords) return { ok: true, text: first?.text || '', chords: res.chords, title: res.title, rendered: true };
    return first?.ok ? { ok: true, text: first.text } : { ok: false, status: first?.status || 0 };
  });

  handle('net:search-web', async (query) => {
    const q = String(query || '').trim();
    if (!q) return { ok: false, results: [] };
    const parse = (html) => {
      const results = [];
      const re = /<a[^>]+class="result__a"[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
      let m;
      while ((m = re.exec(html)) && results.length < 15) {
        let href = m[1].replace(/&amp;/g, '&');
        const uddg = /[?&]uddg=([^&]+)/.exec(href);
        if (uddg) href = decodeURIComponent(uddg[1]);
        if (!/^https?:\/\//i.test(href) || /duckduckgo\.com\/y\.js/.test(href)) continue;
        const title = m[2].replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&#x27;|&#39;/g, "'").replace(/&quot;/g, '"').trim();
        let host = '';
        try { host = new URL(href).hostname.replace(/^www\./, ''); } catch { /* segue */ }
        results.push({ title, url: href, host });
      }
      return results;
    };
    try {
      const r = await chromiumFetch(`https://html.duckduckgo.com/html/?q=${encodeURIComponent(q)}&kl=br-pt`);
      let results = r.ok ? parse(r.text) : [];
      if (!results.length) {
        const r2 = await chromiumFetch(`https://lite.duckduckgo.com/lite/?q=${encodeURIComponent(q)}`);
        const re = /<a[^>]+href="([^"]+)"[^>]*class=['"]result-link['"][^>]*>([\s\S]*?)<\/a>/gi;
        let m;
        while (r2.ok && (m = re.exec(r2.text)) && results.length < 15) {
          let href = m[1].replace(/&amp;/g, '&');
          const uddg = /[?&]uddg=([^&]+)/.exec(href);
          if (uddg) href = decodeURIComponent(uddg[1]);
          if (!/^https?:/.test(href)) continue;
          let host = '';
          try { host = new URL(href).hostname.replace(/^www\./, ''); } catch { /* segue */ }
          results.push({ title: m[2].replace(/<[^>]+>/g, '').trim(), url: href, host });
        }
      }
      return { ok: true, results };
    } catch (e) { return { ok: false, error: String(e), results: [] }; }
  });

  // Atualização silenciosa do motor logo após abrir o app.
  app.whenReady().then(() => setTimeout(() => { findYtDlp().then(() => maybeSelfUpdate()).catch(() => {}); }, 15000));

  return { findYtDlp, findFfmpeg };
};
