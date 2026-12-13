// Baixa os motores embutidos do YT & Rebalance (yt-dlp e ffmpeg) para o sistema/arquitetura
// do instalador que está sendo gerado. Os binários vão para vendor/bin e entram no pacote como
// "resources/bin" (extraResources). Assim o app funciona sem nenhum download externo.
//
//   node packaging/fetch-tools.mjs [plataforma] [arquitetura]
//   (padrão: a plataforma e a arquitetura desta máquina)
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const platform = process.argv[2] || process.platform;
const arch = process.argv[3] || process.arch;
const OUT = path.join(ROOT, 'vendor', 'bin');

const YTDLP_BASE = 'https://github.com/yt-dlp/yt-dlp/releases/latest/download';
// Compilações estáticas do ffmpeg (GPL) mantidas pelo projeto ffmpeg-static (versão fixa).
const FFMPEG_BASE = 'https://github.com/eugeneware/ffmpeg-static/releases/download/b6.0';

const ytAsset = {
  'win32-x64': 'yt-dlp.exe',
  'win32-arm64': 'yt-dlp_arm64.exe',
  'darwin-x64': 'yt-dlp_macos',
  'darwin-arm64': 'yt-dlp_macos',
  'linux-x64': 'yt-dlp_linux',
  'linux-arm64': 'yt-dlp_linux_aarch64',
}[`${platform}-${arch}`];
const ffAsset = {
  'win32-x64': 'ffmpeg-win32-x64.gz',
  'darwin-x64': 'ffmpeg-darwin-x64.gz',
  'darwin-arm64': 'ffmpeg-darwin-arm64.gz',
  'linux-x64': 'ffmpeg-linux-x64.gz',
  'linux-arm64': 'ffmpeg-linux-arm64.gz',
}[`${platform}-${arch}`];

if (!ytAsset) { console.error(`Plataforma sem motor embutido: ${platform}-${arch}`); process.exit(1); }

async function get(url) {
  for (let i = 1; i <= 4; i++) {
    try {
      const r = await fetch(url, { redirect: 'follow', headers: { 'User-Agent': 'GCP-Fluid-Midia-build' } });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return Buffer.from(await r.arrayBuffer());
    } catch (e) {
      if (i === 4) throw new Error(`${url}: ${e.message}`);
      await new Promise((res) => setTimeout(res, 2000 * i));
    }
  }
}

const exe = platform === 'win32' ? '.exe' : '';
fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });

// yt-dlp com conferência do SHA-256 publicado.
const sums = (await get(`${YTDLP_BASE}/SHA2-256SUMS`)).toString('utf8');
const want = sums.split('\n').map((l) => l.trim().split(/\s+/)).find((p) => p[1] === ytAsset)?.[0];
const yt = await get(`${YTDLP_BASE}/${ytAsset}`);
const got = crypto.createHash('sha256').update(yt).digest('hex');
if (!want || want !== got) throw new Error(`SHA-256 do ${ytAsset} não confere (${got} ≠ ${want})`);
fs.writeFileSync(path.join(OUT, `yt-dlp${exe}`), yt, { mode: 0o755 });
console.log(`yt-dlp  ${ytAsset}  ${(yt.length / 1e6).toFixed(1)} MB  sha256 ok`);

if (ffAsset) {
  const ff = zlib.gunzipSync(await get(`${FFMPEG_BASE}/${ffAsset}`));
  if (ff.length < 5e6) throw new Error('ffmpeg incompleto');
  fs.writeFileSync(path.join(OUT, `ffmpeg${exe}`), ff, { mode: 0o755 });
  console.log(`ffmpeg  ${ffAsset}  ${(ff.length / 1e6).toFixed(1)} MB`);
  try {
    const lic = await get(`${FFMPEG_BASE}/ffmpeg-${platform}-${arch}.LICENSE`);
    fs.writeFileSync(path.join(OUT, 'ffmpeg-LICENSE.txt'), lic);
  } catch { /* licença GPL já documentada em THIRD_PARTY_NOTICES.md */ }
}
fs.writeFileSync(path.join(OUT, 'tools.json'), JSON.stringify({ platform, arch, ytdlp: ytAsset, ffmpeg: ffAsset || null, fetched: new Date().toISOString() }, null, 2));
