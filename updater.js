// Atualizações direto das Releases do GitHub (cliqueprojeto/CGP-Fluid-Photo).
// Descobre como o app foi instalado e aplica o pacote certo, sem desinstalar:
// .exe (Windows, silencioso), .dmg (macOS), .deb, .rpm, .pacman, AppImage ou a
// instalação por usuário (.tar.gz). Confere o SHA-256 publicado.
'use strict';
const fs = require('fs');
const fsp = fs.promises;
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawn, execFileSync } = require('child_process');
const { app, shell, net } = require('electron');

const REPO = 'cliqueprojeto/CGP-Fluid-Photo';
const API = `https://api.github.com/repos/${REPO}`;
const RELEASES_PAGE = `https://github.com/${REPO}/releases`;

function cmpVersion(a, b) {
  const pa = String(a).replace(/^v/, '').split(/[.-]/).map((x) => parseInt(x, 10) || 0);
  const pb = String(b).replace(/^v/, '').split(/[.-]/).map((x) => parseInt(x, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d) return d > 0 ? 1 : -1;
  }
  return 0;
}

function osRelease() {
  try {
    const txt = fs.readFileSync('/etc/os-release', 'utf8');
    const get = (k) => ((txt.match(new RegExp(`^${k}="?([^"\\n]*)"?`, 'm')) || [])[1] || '').toLowerCase();
    return `${get('ID')} ${get('ID_LIKE')}`;
  } catch { return ''; }
}
const which = (b) => { try { execFileSync('which', [b], { stdio: 'ignore' }); return true; } catch { return false; } };

// Como o app foi instalado.
function installInfo() {
  if (process.platform === 'win32') return { kind: 'exe' };
  if (process.platform === 'darwin') return { kind: 'dmg' };
  if (process.env.APPIMAGE) return { kind: 'appimage' };
  const data = process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local', 'share');
  if (path.resolve(__dirname).startsWith(path.join(data, 'gcp-fluid-photo'))) return { kind: 'user' };
  if (!app.isPackaged) return { kind: 'dev' };
  const ids = osRelease();
  if (/arch|manjaro|biglinux|endeavour|garuda|omarchy/.test(ids)) return { kind: 'pacman' };
  if (/debian|ubuntu|mint|pop|elementary|zorin|kali/.test(ids)) return { kind: 'deb' };
  if (/fedora|rhel|centos|suse|rocky|alma|mageia/.test(ids)) return { kind: 'rpm' };
  return { kind: 'appimage' };
}

function request(url, { json = false, onData } = {}) {
  return new Promise((resolve, reject) => {
    const req = net.request({ url, redirect: 'follow', headers: { 'User-Agent': 'GCP-Fluid-Photo-Updater', Accept: json ? 'application/vnd.github+json' : '*/*' } });
    const chunks = [];
    req.on('response', (res) => {
      const total = Number(res.headers['content-length'] || 0);
      let got = 0;
      res.on('data', (c) => { chunks.push(c); got += c.length; onData?.(got, total); });
      res.on('end', () => {
        if (res.statusCode >= 400) return reject(new Error(`GitHub HTTP ${res.statusCode}`));
        const buf = Buffer.concat(chunks);
        if (!json) return resolve(buf);
        try { resolve(JSON.parse(buf.toString('utf8'))); } catch (e) { reject(e); }
      });
      res.on('error', reject);
    });
    req.on('error', reject);
    req.end();
  });
}

function pickAsset(assets, info) {
  const arm = process.arch === 'arm64';
  const archRe = arm ? /(arm64|aarch64)/i : /(x64|amd64|x86_64)/i;
  const by = (re) => assets.filter((a) => re.test(a.name));
  const list = {
    exe: by(/\.exe$/i), dmg: by(/\.dmg$/i), deb: by(/\.deb$/i), rpm: by(/\.rpm$/i),
    pacman: by(/\.pacman$|\.pkg\.tar\.zst$/i), appimage: by(/\.AppImage$/i), user: by(/^gcp-fluid-photo-[\d.]+\.tar\.gz$/i),
  }[info.kind] || [];
  return list.find((a) => archRe.test(a.name)) || list[0] || null;
}

class Updater {
  constructor({ send }) {
    this.send = send;
    this.info = installInfo();
    this.latest = null;
    this.busy = false;
  }

  async check() {
    try {
      const rel = await request(`${API}/releases/latest`, { json: true });
      const version = String(rel.tag_name || '').replace(/^v/, '');
      const asset = pickAsset(rel.assets || [], this.info);
      const sums = (rel.assets || []).find((a) => /^SHA256SUMS/i.test(a.name));
      this.latest = {
        version, name: rel.name || rel.tag_name, notes: rel.body || '', url: rel.html_url, date: rel.published_at,
        asset: asset ? { name: asset.name, url: asset.browser_download_url, size: asset.size } : null,
        sums: sums ? sums.browser_download_url : null,
        available: cmpVersion(version, app.getVersion()) > 0,
        canInstall: !!asset && this.info.kind !== 'dev',
      };
      return { ok: true, current: app.getVersion(), install: this.info.kind, ...this.latest };
    } catch (e) {
      return { ok: false, error: String(e.message || e), current: app.getVersion(), install: this.info.kind };
    }
  }

  // Baixa, confere e aplica. Devolve { ok, action } ou { ok:false, error }.
  async install() {
    if (this.busy) return { ok: false, error: 'busy' };
    if (!this.latest?.asset) { const c = await this.check(); if (!c.ok || !this.latest?.asset) return { ok: false, error: c.error || 'no-asset', page: RELEASES_PAGE }; }
    this.busy = true;
    try {
      const a = this.latest.asset;
      const dir = path.join(app.getPath('temp'), `gcp-fluid-photo-update-${this.latest.version}`);
      await fsp.mkdir(dir, { recursive: true });
      const dest = path.join(dir, a.name);
      const buf = await request(a.url, { onData: (got, total) => this.send('update:progress', { got, total: total || a.size }) });
      if (this.latest.sums) {
        const sums = (await request(this.latest.sums)).toString('utf8');
        const line = sums.split('\n').find((l) => l.trim().endsWith(a.name));
        const hash = crypto.createHash('sha256').update(buf).digest('hex');
        if (line && !line.startsWith(hash)) throw new Error('checksum');
      }
      await fsp.writeFile(dest, buf);
      return await this.apply(dest);
    } catch (e) {
      return { ok: false, error: String(e.message || e), page: RELEASES_PAGE };
    } finally {
      this.busy = false;
    }
  }

  async apply(file) {
    const k = this.info.kind;
    const restart = () => setTimeout(() => { app.relaunch(); app.exit(0); }, 400);
    if (k === 'exe') {
      // Instalador silencioso; ele abre o app de novo ao terminar.
      spawn(file, ['/S', '--updated', '--force-run'], { detached: true, stdio: 'ignore' }).unref();
      setTimeout(() => app.quit(), 600);
      return { ok: true, action: 'installer' };
    }
    if (k === 'dmg') {
      try {
        await this.applyMacDmg(file);
        restart();
        return { ok: true, action: 'restart' };
      } catch (err) {
        console.warn('macOS auto-update fallback:', err?.message || err);
        await shell.openPath(file);
        return { ok: true, action: 'dmg' };
      }
    }
    if (k === 'appimage') {
      const target = process.env.APPIMAGE;
      if (!target) return { ok: false, error: 'appimage' };
      const tmp = `${target}.new`;
      await fsp.copyFile(file, tmp);
      await fsp.chmod(tmp, 0o755);
      await fsp.rename(tmp, target);
      restart();
      return { ok: true, action: 'restart' };
    }
    if (k === 'user') {
      // Instalação por usuário: descompacta e roda o instalador (troca atômica dos arquivos).
      const dir = path.dirname(file);
      await new Promise((res, rej) => { const p = spawn('tar', ['-xzf', file, '-C', dir], { stdio: 'ignore' }); p.on('exit', (c) => (c ? rej(new Error(`tar ${c}`)) : res())); p.on('error', rej); });
      await new Promise((res, rej) => { const p = spawn('bash', [path.join(dir, 'gcp-fluid-photo', 'install.sh'), '--no-launch'], { stdio: 'ignore' }); p.on('exit', (c) => (c ? rej(new Error(`install ${c}`)) : res())); p.on('error', rej); });
      restart();
      return { ok: true, action: 'restart' };
    }
    // Pacotes: instala com pkexec (pede a senha de administrador).
    const cmds = {
      deb: [['apt-get', 'install', '-y', '--allow-downgrades', file], ['dpkg', '-i', file]],
      rpm: [['dnf', 'install', '-y', file], ['zypper', '--non-interactive', 'install', '--allow-unsigned-rpm', file], ['rpm', '-Uvh', '--replacepkgs', file]],
      pacman: [['pacman', '-U', '--noconfirm', file]],
    }[k];
    if (!cmds || !which('pkexec')) { await shell.openPath(path.dirname(file)); return { ok: false, error: 'manual', file }; }
    const cmd = cmds.find((c) => which(c[0]));
    if (!cmd) return { ok: false, error: 'manual', file };
    const code = await new Promise((res) => { const p = spawn('pkexec', cmd, { stdio: 'ignore' }); p.on('exit', res); p.on('error', () => res(1)); });
    if (code !== 0) return { ok: false, error: code === 126 || code === 127 ? 'cancelled' : `exit ${code}` };
    restart();
    return { ok: true, action: 'restart' };
  }

  async applyMacDmg(dmgFile) {
    const run = (cmd, args) => new Promise((res, rej) => {
      let out = '', err = '';
      const p = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'] });
      p.stdout.on('data', (d) => { out += d; });
      p.stderr.on('data', (d) => { err += d; });
      p.on('error', rej);
      p.on('exit', (c) => (c ? rej(new Error(err.trim() || `${cmd} ${c}`)) : res(out)));
    });
    // Descobre o .app atualmente em execução (ex.: /Applications/GCP-Fluid Photo.app).
    const execPath = process.execPath || '';
    const appIdx = execPath.indexOf('.app/');
    const targetApp = appIdx > 0 ? execPath.slice(0, appIdx + 4) : '/Applications/GCP-Fluid Photo.app';
    const targetParent = path.dirname(targetApp);
    // Verifica permissão de escrita na pasta pai antes de montar.
    await fsp.access(targetParent, fs.constants.W_OK);

    const mountPoint = path.join(app.getPath('temp'), `gcp-fluid-dmg-${Date.now()}`);
    await fsp.mkdir(mountPoint, { recursive: true });
    await run('hdiutil', ['attach', dmgFile, '-nobrowse', '-quiet', '-mountpoint', mountPoint]);
    try {
      const entries = await fsp.readdir(mountPoint);
      const appName = entries.find((n) => n.endsWith('.app'));
      if (!appName) throw new Error('no-app-in-dmg');
      const srcApp = path.join(mountPoint, appName);
      const stageApp = `${targetApp}.new`;
      const backupApp = `${targetApp}.old`;
      await fsp.rm(stageApp, { recursive: true, force: true });
      await fsp.rm(backupApp, { recursive: true, force: true });
      await run('ditto', [srcApp, stageApp]);
      try { await run('xattr', ['-cr', stageApp]); } catch { /* opcional */ }
      if (fs.existsSync(targetApp)) await fsp.rename(targetApp, backupApp);
      await fsp.rename(stageApp, targetApp);
      await fsp.rm(backupApp, { recursive: true, force: true }).catch(() => {});
    } finally {
      await run('hdiutil', ['detach', mountPoint, '-quiet', '-force']).catch(() => {});
      await fsp.rm(mountPoint, { recursive: true, force: true }).catch(() => {});
    }
  }
}

module.exports = { Updater, cmpVersion, installInfo, RELEASES_PAGE };
