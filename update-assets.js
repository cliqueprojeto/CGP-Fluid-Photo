'use strict';

function pickAsset(assets, info, arch = process.arch) {
  const arm = arch === 'arm64';
  const archRe = arm ? /(arm64|aarch64)/i : /(x64|amd64|x86_64)/i;
  const by = (re) => assets.filter((a) => re.test(a.name));
  const list = {
    exe: by(/\.exe$/i), dmg: by(/\.dmg$/i), deb: by(/\.deb$/i), rpm: by(/\.rpm$/i),
    pacman: by(/\.pacman$|\.pkg\.tar\.zst$/i), appimage: by(/\.AppImage$/i), user: by(/^gcp-fluid-photo-[\d.]+\.tar\.gz$/i),
  }[info.kind] || [];
  if (info.kind === 'dmg') {
    if (arch !== 'x64' && arch !== 'arm64') return null;
    return list.find((a) => archRe.test(a.name)) || null;
  }
  return list.find((a) => archRe.test(a.name)) || list[0] || null;
}

module.exports = { pickAsset };
