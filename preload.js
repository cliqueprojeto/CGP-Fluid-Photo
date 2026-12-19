// Ponte mínima entre a página e o processo principal.
'use strict';
const { contextBridge, ipcRenderer, webUtils } = require('electron');

const call = (name) => (...args) => ipcRenderer.invoke(name, ...args);
const on = (name) => (cb) => {
  const fn = (_e, data) => cb(data);
  ipcRenderer.on(name, fn);
  return () => ipcRenderer.removeListener(name, fn);
};

contextBridge.exposeInMainWorld('prisma', {
  p2p: { status: call('p2p:status'), login: call('p2p:login'), logout: call('p2p:logout'), forget: call('p2p:forget'), search: call('p2p:search'), browse: call('p2p:browse'), setDir: call('p2p:set-dir'), videoDir: call('p2p:video-dir'), download: call('p2p:download'), cancel: call('p2p:cancel'), retry: call('p2p:retry'), clear: call('p2p:clear'), onEvent: on('p2p-event') },
  mini: { open: call('mini:open'), close: () => ipcRenderer.send('mini:close'), state: (st) => ipcRenderer.send('mini:state', st), cmd: (c) => ipcRenderer.send('mini:cmd', c), onState: on('mini-state'), onCmd: on('mini-cmd'), onClosed: on('mini-closed') },
  info: call('app:info'),
  video: { streams: call('video:streams'), extractSub: call('video:extract-sub'), audioVariant: call('video:audio-variant') },
  subs: { siblings: call('subs:siblings'), read: call('subs:read'), search: call('subs:search'), download: call('subs:download') },
  tray: call('app:tray'),
  pendingFiles: call('app:pending-files'),
  setDefault: call('app:set-default'),
  openDefaultSettings: call('app:open-default-settings'),
  onOpenFiles: on('open-files'),
  settings: { get: call('settings:get'), set: call('settings:set') },
  keys: { status: call('keys:status'), set: call('keys:set') },
  ai: { request: call('ai:request'), abort: call('ai:abort') },
  // Responde ao processo principal que a página está viva (fechar a janela).
  onPing: (cb) => ipcRenderer.on('app:ping', (_e, id) => { ipcRenderer.send('app:pong', id); cb?.(id); }),
  fetchJSON: call('net:fetch-json'),
  catalog: call('net:catalog'),
  fetchText: call('net:fetch-text'),
  webSearch: call('net:search-web'),
  fetchPage: call('net:fetch-page'),
  fetchBytes: call('net:fetch-bytes'),
  audio: { hasAI: call('audio:has-ai'), separateAI: call('audio:separate-ai'), probe: call('audio:probe'), pcm: call('audio:pcm') },
  convert: { can: call('audio:can-convert'), run: call('audio:convert'), cancel: call('audio:convert-cancel'), onProgress: on('convert-progress'), movieMp4: call('video:finish-mp4'), canMedia: call('media:can-convert'), media: call('media:convert') },
  tags: { canWrite: call('tags:can-write'), write: call('tags:write') },
  volumes: { list: call('fs:volumes'), listMedia: call('fs:list-volume'), importMedia: call('fs:import-media'), cancel: call('fs:import-cancel'), onProgress: on('import-progress') },
  yt: {
    status: call('yt:status'),
    installYtDlp: call('yt:install-ytdlp'),
    inspect: call('yt:inspect'),
    download: call('yt:download'),
    cancel: call('yt:cancel'),
    update: call('yt:update'),
    onProgress: on('yt-progress'),
  },
  theme: {
    omarchy: call('theme:omarchy'),
    rounding: call('theme:rounding'),
    iconSVG: call('theme:icon-svg'),
    onOmarchy: on('omarchy-theme'),
    onRounding: on('hypr-rounding'),
  },
  fs: {
    open: call('fs:open-dialog'),
    save: call('fs:save-dialog'),
    read: call('fs:read'),
    readHead: call('fs:read-head'),
    stat: call('fs:stat'),
    list: call('fs:list-images'),
    write: call('fs:write'),
    move: call('fs:move'),
    copy: call('fs:copy'),
    watchSources: call('fs:watch-sources'),
    trash: call('fs:trash'),
    reveal: call('fs:reveal'),
    exists: call('fs:exists'),
  },
  onSourcesChanged: on('sources-changed'),
  mediaURL: (p) => `prisma://media?p=${encodeURIComponent(String(p || ''))}`,
  mac: {
    permissions: call('system:mac-permissions'),
    requestMicrophone: call('system:request-microphone'),
    openPrivacy: call('system:open-mac-privacy'),
  },
  logError: call('log:error'),
  update: { check: call('update:check'), install: call('update:install'), onProgress: on('update:progress') },
  clip: { readImage: call('clip:read-image'), writeImage: call('clip:write-image'), writeText: call('clip:write-text'), writeFiles: call('clip:write-files') },
  whatsapp: call('share:whatsapp'),
  startDrag: (files, icon) => ipcRenderer.send('drag:start', { files, icon }),
  testShot: call('test:shot'),
  print: { print: call('print:print'), pdf: call('print:pdf') },
  open: call('shell:open'),
  ext: { temp: call('ext:temp'), pickApp: call('ext:pick-app'), openWith: call('ext:open-with') },
  setDefaultViewer: call('system:set-default-viewer'),
  pathFor: (file) => { try { return webUtils.getPathForFile(file) || null; } catch { return null; } },
});
