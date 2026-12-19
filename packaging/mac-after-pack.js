// Assinatura ad-hoc limpa para o pacote macOS (Apple Silicon e Intel).
// Sem isso, alterar o Info.plist/ícone/app.asar invalida a assinatura original do
// Electron e o macOS (sobretudo chips M1+) acusa o aplicativo como "danificado".
'use strict';

const path = require('node:path');
const { execFileSync } = require('node:child_process');

exports.default = async function afterPack(context) {
  if (context.electronPlatformName !== 'darwin') return;
  const appName = context.packager.appInfo.productFilename;
  const appPath = path.join(context.appOutDir, `${appName}.app`);

  // Remove atributos estendidos antes de assinar para evitar erro de resource fork / detent.
  try {
    execFileSync('xattr', ['-cr', appPath], { stdio: 'inherit' });
  } catch { /* opcional */ }

  // Assina ad-hoc todos os binários, frameworks e o bundle .app.
  console.log(`[afterPack] Assinando ad-hoc: ${appPath}`);
  execFileSync('codesign', ['--force', '--deep', '--sign', '-', appPath], { stdio: 'inherit' });
  execFileSync('codesign', ['--verify', '--deep', '--strict', '--verbose=2', appPath], { stdio: 'inherit' });
  console.log('[afterPack] Assinatura ad-hoc verificada com sucesso.');
};
