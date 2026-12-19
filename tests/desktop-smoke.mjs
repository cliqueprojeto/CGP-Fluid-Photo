// Uso: node tests/desktop-smoke.mjs <executável> [opções do Electron]
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const [exe, ...args] = process.argv.slice(2);
const dir = mkdtempSync(join(tmpdir(), 'fluid-smoke-'));
const script = join(dir, 'smoke.js');
const image = join(dir, 'editors.png');
const video = resolve('tests/fixtures/red.mp4');
writeFileSync(script, readFileSync('tests/gallery-smoke.js', 'utf8').replace("'__VIDEO__'", () => JSON.stringify(video)));
const run = spawnSync(exe, [...args, '--screenshot', image, '--script', script], { timeout: 90000, encoding: 'utf8' });
if (run.error || run.status !== 0 || !statSync(image, { throwIfNoEntry: false })?.size) {
  const details = [run.error, run.signal, run.stderr, run.stdout].filter(Boolean).join(' ');
  console.error('::error::' + details.slice(-1300).replace(/[\r\n]+/g, ' '));
  process.exit(1);
}
console.log('Galeria, caneta, figurinha, MP4 e elementos verificados', image);
