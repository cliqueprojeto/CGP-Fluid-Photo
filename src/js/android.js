// Ponte do Android: monta window.prisma com a mesma interface do app desktop,
// falando com o Java (GCPAndroid). No desktop não faz nada (o Electron já criou a ponte).
(function () {
  'use strict';
  const A = window.GCPAndroid;
  if (!A || window.prisma) return;
  document.documentElement.classList.add('android');

  let seq = 0;
  const pending = new Map();
  const listeners = new Map();
  const ORIGIN = location.origin;

  const blobCache = new Map(); // caminho -> Promise<url>
  function blobURL(p) {
  const key = String(p || '');
  if (blobCache.has(key)) { const v = blobCache.get(key); blobCache.delete(key); blobCache.set(key, v); return v; }
  const pr = fetch(`${ORIGIN}/__fs/read?p=${encodeURIComponent(key)}`)
    .then((r) => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.blob(); })
    .then((b) => URL.createObjectURL(b))
    .catch((e) => { blobCache.delete(key); throw e; });
  blobCache.set(key, pr);
  while (blobCache.size > 3) {
    const [k, old] = blobCache.entries().next().value;
    blobCache.delete(k);
    old.then((u) => setTimeout(() => URL.revokeObjectURL(u), 60000)).catch(() => {});
  }
  return pr;
}

  // Bytes que vêm do Java ficam num endereço local e são lidos uma vez.
  async function hydrate(v) {
    if (Array.isArray(v)) return Promise.all(v.map(hydrate));
    if (v && typeof v === 'object') {
      if (typeof v.__mem === 'string') {
        const r = await fetch(`${ORIGIN}/__fs/mem?id=${encodeURIComponent(v.__mem)}`);
        return new Uint8Array(await r.arrayBuffer());
      }
      const out = {};
      for (const [k, x] of Object.entries(v)) out[k] = await hydrate(x);
      return out;
    }
    return v;
  }

  // Bytes que vão para o Java seguem em partes de 768 KB (texto base64).
  function b64(u8) {
    let s = '';
    for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
    return btoa(s);
  }
  function upload(u8) {
    const id = A.blobBegin();
    const step = 768 * 1024;
    for (let i = 0; i < u8.length; i += step) A.blobChunk(id, b64(u8.subarray(i, i + step)));
    return { __blob: id };
  }
  async function encode(v) {
    if (v instanceof Uint8Array) return upload(v);
    if (v instanceof ArrayBuffer) return upload(new Uint8Array(v));
    if (ArrayBuffer.isView(v)) return upload(new Uint8Array(v.buffer, v.byteOffset, v.byteLength));
    if (typeof Blob !== 'undefined' && v instanceof Blob) return upload(new Uint8Array(await v.arrayBuffer()));
    if (Array.isArray(v)) return Promise.all(v.map(encode));
    if (v && typeof v === 'object') {
      const out = {};
      for (const [k, x] of Object.entries(v)) out[k] = await encode(x);
      return out;
    }
    return v;
  }

  window.__gcpReply = (id, ok, json) => {
    const p = pending.get(id);
    if (!p) return;
    pending.delete(id);
    let v = null;
    try { v = JSON.parse(json).v; } catch (e) { p.reject(e); return; }
    if (!ok) { p.reject(new Error(typeof v === 'string' ? v : 'Android')); return; }
    hydrate(v).then(p.resolve, p.reject);
  };
  window.__gcpEvent = (name, json) => {
    let v = null;
    try { v = JSON.parse(json).v; } catch { return; }
    for (const cb of listeners.get(name) || []) { try { cb(v); } catch (e) { console.error(e); } }
  };

  const call = (name) => async (...args) => {
    const a = await encode(args);
    return new Promise((resolve, reject) => {
      const id = ++seq;
      pending.set(id, { resolve, reject });
      A.call(id, name, JSON.stringify(a));
    });
  };
  const on = (name) => (cb) => {
    if (!listeners.has(name)) listeners.set(name, new Set());
    listeners.get(name).add(cb);
    return () => listeners.get(name).delete(cb);
  };

  async function read(p) {
    const r = await fetch(`${ORIGIN}/__fs/read?p=${encodeURIComponent(p)}`);
    if (!r.ok) throw new Error(`ENOENT: ${p}`);
    return new Uint8Array(await r.arrayBuffer());
  }
  async function readHead(p, n = 131072) {
    const r = await fetch(`${ORIGIN}/__fs/head?p=${encodeURIComponent(p)}&n=${encodeURIComponent(n)}`);
    if (!r.ok) throw new Error(`ENOENT: ${p}`);
    return new Uint8Array(await r.arrayBuffer());
  }

  window.prisma = {
    info: call('info'),
    // "Abrir com" e "Compartilhar" de outros apps chegam como caminhos.
    pendingFiles: async () => (await call('pendingFiles')()).map((path) => ({ type: 'file', path })),
    onOpenFiles: (cb) => on('open-files')((list) => cb((list || []).map((path) => ({ type: 'file', path })))),
    onMediaPermission: on('media-permission'),
    askMediaPermission: call('perm.media'),
    settings: { get: call('settings.get'), set: call('settings.set') },
    keys: { status: call('keys.status'), set: call('keys.set') },
    ai: { request: call('ai.request'), abort: call('ai.abort') },
    onPing: () => {},
    fetchJSON: call('fetchJSON'),
    fetchText: call('fetchText'),
    fetchBytes: call('fetchBytes'),
    fetchPage: call('fetchPage'),
    webSearch: call('webSearch'),
    // Baixar & Separar: motor nativo (links diretos de mídia, salvos pelo MediaStore).
    yt: {
      status: call('yt.status'),
      inspect: call('yt.inspect'),
      download: call('yt.download'),
      cancel: call('yt.cancel'),
      onProgress: on('yt-progress'),
    },
    theme: {
      omarchy: async () => null,
      rounding: async () => null,
      iconSVG: async () => null,
      onOmarchy: () => () => {},
      onRounding: () => () => {},
    },
    fs: {
      open: call('fs.open'),
      save: call('fs.save'),
      read,
      readHead,
      stat: call('fs.stat'),
      list: call('fs.list'),
      write: call('fs.write'),
      trash: call('fs.trash'),
      trashMany: call('fs.trashMany'),
      reveal: call('fs.reveal'),
      exists: call('fs.exists'),
    },
    mediaURL: (p) => `${ORIGIN}/__fs/read?p=${encodeURIComponent(String(p || ''))}`,
    // Vídeos: o player do Android não toca o endereço interceptado; o arquivo vira um Blob
    // na própria página (como no GCP-Video Editor) e toca daí. Guarda os 3 últimos.
    playURL: (p) => blobURL(p),
    // Miniatura nativa (quadro de vídeo ou imagem reduzida, inclusive HEIC/DNG).
    thumbURL: (p, s = 360) => `${ORIGIN}/__fs/thumb?s=${s}&p=${encodeURIComponent(String(p || ''))}`,
    logError: call('log.error'),
    clip: { readImage: call('clip.readImage'), writeImage: call('clip.writeImage'), writeText: call('clip.writeText'), writeFiles: call('clip.writeFiles') },
    whatsapp: call('whatsapp'),
    waAddPack: call('wa.addPack'),
    share: call('share'),
    startDrag: () => {},
    testShot: async () => false,
    print: { print: call('print.print'), pdf: call('print.pdf') },
    open: call('open'),
    setDefaultViewer: call('setDefaultViewer'),
    pathFor: () => null,
    update: { check: call('update.check'), install: call('update.install'), onProgress: on('update:progress') },
    ui: { setTheme: call('ui.theme') },
    android: true,
  };
})();
