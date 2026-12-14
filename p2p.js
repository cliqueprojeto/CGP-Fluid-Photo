// Busca e download de músicas pela rede P2P (protocolo aberto de compartilhamento entre usuários).
// Processo principal: conexão com o servidor central, conexões diretas e indiretas entre usuários,
// resultados de busca e transferências com retomada.
'use strict';
const net = require('node:net');
const zlib = require('node:zlib');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const { EventEmitter } = require('node:events');

const SERVER_HOST = process.env.GCP_P2P_SERVER || 'server.slsknet.org';
const SERVER_PORT = Number(process.env.GCP_P2P_PORT) || 2242;
const VERSION = 160;
const MINOR = 1;

// ---------- codificação ----------
class Writer {
  constructor() { this.parts = []; }
  u8(v) { const b = Buffer.alloc(1); b.writeUInt8(v & 255); this.parts.push(b); return this; }
  u32(v) { const b = Buffer.alloc(4); b.writeUInt32LE(v >>> 0); this.parts.push(b); return this; }
  u64(v) { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(Math.max(0, Math.floor(v)))); this.parts.push(b); return this; }
  str(s) { const b = Buffer.from(String(s ?? ''), 'utf8'); this.u32(b.length); this.parts.push(b); return this; }
  buf() { return Buffer.concat(this.parts); }
}
class Reader {
  constructor(buf) { this.b = buf; this.o = 0; }
  left() { return this.b.length - this.o; }
  u8() { const v = this.b.readUInt8(this.o); this.o += 1; return v; }
  u32() { const v = this.b.readUInt32LE(this.o); this.o += 4; return v; }
  u64() { const v = this.b.readBigUInt64LE(this.o); this.o += 8; return Number(v); }
  str() {
    const n = this.u32();
    if (n > this.left()) throw new Error('str');
    const raw = this.b.subarray(this.o, this.o + n);
    this.o += n;
    const s = raw.toString('utf8');
    return s.includes('�') ? raw.toString('latin1') : s;
  }
  ip() { const a = this.b.subarray(this.o, this.o + 4); this.o += 4; return `${a[3]}.${a[2]}.${a[1]}.${a[0]}`; }
}
// Mensagens do servidor e entre usuários: tamanho (4) + código (4) + dados.
const frame32 = (code, payload = Buffer.alloc(0)) => { const h = Buffer.alloc(8); h.writeUInt32LE(payload.length + 4, 0); h.writeUInt32LE(code, 4); return Buffer.concat([h, payload]); };
// Mensagens de abertura de conexão: tamanho (4) + código (1) + dados.
const frame8 = (code, payload = Buffer.alloc(0)) => { const h = Buffer.alloc(5); h.writeUInt32LE(payload.length + 1, 0); h.writeUInt8(code, 4); return Buffer.concat([h, payload]); };

// Divide o fluxo TCP em mensagens.
function framer(sock, codeSize, onMsg) {
  let acc = Buffer.alloc(0);
  const feed = (chunk) => {
    acc = acc.length ? Buffer.concat([acc, chunk]) : chunk;
    while (acc.length >= 4 + codeSize) {
      const len = acc.readUInt32LE(0);
      if (len > 64 * 1024 * 1024) { sock.destroy(); return; }
      if (acc.length < 4 + len) break;
      const code = codeSize === 4 ? acc.readUInt32LE(4) : acc.readUInt8(4);
      const body = acc.subarray(4 + codeSize, 4 + len);
      acc = acc.subarray(4 + len);
      try { onMsg(code, body); } catch (e) { /* mensagem malformada: ignora */ }
    }
  };
  sock.on('data', feed);
  return { rest: () => acc, stop: () => sock.off('data', feed) };
}

const AUDIO = new Set(['mp3', 'flac', 'wav', 'ogg', 'oga', 'opus', 'm4a', 'aac', 'wma', 'aiff', 'aif', 'alac', 'ape', 'wv', 'mpc', 'dsf', 'dff']);
const extOf = (f) => (/\.([^.\\/]+)$/.exec(f)?.[1] || '').toLowerCase();
const baseName = (f) => String(f).split(/[\\/]/).pop();

const IMG = new Set(['jpg', 'jpeg', 'png', 'webp', 'gif', 'bmp']);
const VIDEO = new Set(['mkv', 'mp4', 'm4v', 'avi', 'mov', 'webm', 'wmv', 'ts', 'm2ts', 'mpg', 'mpeg']);
const SUBS = new Set(['srt', 'ass', 'ssa', 'vtt', 'sub', 'idx']);
// Lista de compartilhamento: pastas com arquivos de áudio (e capas).
function parseShares(raw) {
  const z = new Reader(raw);
  const dirs = [];
  try {
    const nd = z.u32();
    for (let d = 0; d < nd && z.left() > 0; d++) {
      const dir = z.str(); const nf = z.u32();
      const files = [];
      for (let i = 0; i < nf; i++) {
        z.u8(); const name = z.str(); const size = z.u64(); z.str(); const na = z.u32();
        const at = {};
        for (let k = 0; k < na; k++) { const ty = z.u32(); at[ty] = z.u32(); }
        const ext = extOf(name);
        if (AUDIO.has(ext) || IMG.has(ext) || VIDEO.has(ext) || SUBS.has(ext)) files.push({ name: baseName(name), size, ext, bitrate: at[0] || 0, duration: at[1] || 0, vbr: !!at[2], sampleRate: at[4] || 0, bitDepth: at[5] || 0 });
      }
      if (files.some((f) => AUDIO.has(f.ext) || VIDEO.has(f.ext))) dirs.push({ dir, files });
    }
  } catch { /* lista truncada: usa o que foi lido */ }
  return dirs;
}

class P2P extends EventEmitter {
  constructor({ downloadsDir }) {
    super();
    this.downloadsDir = downloadsDir;
    this.user = '';
    this.server = null;
    this.state = 'offline';
    this.listenPort = 0;
    this.tokenSeq = crypto.randomInt(1, 2 ** 30);
    this.searches = new Map();     // token -> { query, results: [] }
    this.peers = new Map();        // usuário -> socket P
    this.pendingIndirect = new Map(); // token -> { user, type, resolve }
    this.transfers = new Map();    // id -> transferência
    this.addrWaiters = new Map();  // usuário -> [resolve]
    this.shares = new Map();       // usuário -> { at, dirs } (pastas compartilhadas)
    this.browseWaiters = new Map(); // usuário -> [resolve]
  }
  token() { this.tokenSeq = (this.tokenSeq + 1) % 2 ** 31; return this.tokenSeq; }
  status() {
    return { state: this.state, user: this.user, port: this.listenPort, transfers: [...this.transfers.values()].map((t) => this.pub(t)) };
  }
  pub(t) { return { id: t.id, user: t.user, file: t.file, name: baseName(t.file), size: t.size, done: t.done, state: t.state, speed: t.speed || 0, place: t.place, error: t.error || '', path: t.dest || '' }; }

  // ---------- servidor ----------
  async login(user, pass) {
    if (this.server) this.logout();
    this.user = user;
    await this.listen();
    return new Promise((resolve) => {
      const sock = net.createConnection({ host: SERVER_HOST, port: SERVER_PORT });
      this.server = sock;
      this.state = 'connecting';
      this.emit('status', this.status());
      sock.setKeepAlive(true, 30000);
      const timer = setTimeout(() => { resolve({ ok: false, error: 'timeout' }); sock.destroy(); }, 20000);
      sock.on('connect', () => {
        const hash = crypto.createHash('md5').update(user + pass).digest('hex');
        sock.write(frame32(1, new Writer().str(user).str(pass).u32(VERSION).str(hash).u32(MINOR).buf()));
      });
      framer(sock, 4, (code, body) => {
        const r = new Reader(body);
        if (code === 1) {
          clearTimeout(timer);
          const ok = r.u8();
          if (!ok) { const reason = r.left() >= 4 ? r.str() : 'login'; this.state = 'offline'; this.emit('status', this.status()); resolve({ ok: false, error: reason }); sock.destroy(); return; }
          this.state = 'online';
          sock.write(frame32(2, new Writer().u32(this.listenPort).buf()));          // porta de escuta
          sock.write(frame32(28, new Writer().u32(2).buf()));                       // online
          sock.write(frame32(35, new Writer().u32(0).u32(0).buf()));                // pastas/arquivos
          sock.write(frame32(71, new Writer().u8(1).buf()));                        // sem pai distribuído
          this.ping = setInterval(() => { try { sock.write(frame32(32)); } catch { /* fechado */ } }, 5 * 60 * 1000);
          this.emit('status', this.status());
          resolve({ ok: true });
          return;
        }
        this.onServer(code, r);
      });
      sock.on('error', (e) => { clearTimeout(timer); resolve({ ok: false, error: e.code || e.message }); });
      sock.on('close', () => {
        clearInterval(this.ping);
        if (this.server === sock) { this.server = null; this.state = 'offline'; this.emit('status', this.status()); }
      });
    });
  }
  logout() {
    try { this.server?.destroy(); } catch { /* ok */ }
    this.server = null;
    this.state = 'offline';
    for (const s of this.peers.values()) s.destroy();
    this.peers.clear();
    this.emit('status', this.status());
  }
  send(code, payload) { if (this.server && !this.server.destroyed) this.server.write(frame32(code, payload)); }

  onServer(code, r) {
    if (code === 3) { // endereço de um usuário
      const user = r.str(); const ip = r.ip(); const port = r.u32();
      const ws = this.addrWaiters.get(user) || [];
      this.addrWaiters.delete(user);
      ws.forEach((fn) => fn({ ip, port }));
    } else if (code === 18) { // outro usuário pede para nos conectarmos a ele
      const user = r.str(); const type = r.str(); const ip = r.ip(); const port = r.u32(); const token = r.u32();
      this.connectOut(ip, port, (sock) => {
        sock.write(frame8(0, new Writer().u32(token).buf()));
        this.adopt(sock, user, type);
      }, () => this.send(1001, new Writer().u32(token).str(user).buf()));
    } else if (code === 41) { // conectado em outro lugar
      this.logout();
      this.emit('error', 'relogged');
    }
  }

  // ---------- escuta de conexões ----------
  listen() {
    if (this.listener) return Promise.resolve();
    return new Promise((resolve) => {
      const srv = net.createServer((sock) => this.incoming(sock));
      let port = 2234;
      const tryPort = () => {
        srv.once('error', () => { port++; if (port > 2260) { this.listenPort = 0; resolve(); } else tryPort(); });
        srv.listen(port, () => { this.listener = srv; this.listenPort = port; resolve(); });
      };
      tryPort();
    });
  }
  incoming(sock) {
    sock.setNoDelay(true);
    const f = framer(sock, 1, (code, body) => {
      f.stop();
      const rest = f.rest();
      const r = new Reader(body);
      if (code === 1) { // PeerInit
        const user = r.str(); const type = r.str();
        this.adopt(sock, user, type, rest);
      } else if (code === 0) { // resposta a um pedido indireto nosso
        const token = r.u32();
        const p = this.pendingIndirect.get(token);
        if (!p) { sock.destroy(); return; }
        this.pendingIndirect.delete(token);
        this.adopt(sock, p.user, p.type, rest);
        p.resolve(sock);
      } else sock.destroy();
    });
    sock.on('error', () => {});
    sock.setTimeout(120000, () => sock.destroy());
  }
  connectOut(ip, port, onOk, onFail) {
    const sock = net.createConnection({ host: ip, port });
    sock.setTimeout(12000, () => { sock.destroy(); onFail?.(); onFail = null; });
    sock.once('connect', () => { sock.setTimeout(120000); sock.setNoDelay(true); onOk(sock); onFail = null; });
    sock.on('error', () => { onFail?.(); onFail = null; });
    return sock;
  }
  // Conexão aberta com um usuário: P (mensagens) ou F (arquivo).
  adopt(sock, user, type, rest) {
    if (type === 'F') return this.fileConn(sock, rest);
    if (type !== 'P') { sock.destroy(); return; }
    this.peers.set(user, sock);
    sock.on('close', () => { if (this.peers.get(user) === sock) this.peers.delete(user); });
    const f = framer(sock, 4, (code, body) => this.onPeer(user, sock, code, body));
    if (rest?.length) sock.emit('data', rest);
    return f;
  }
  // Abre (ou reaproveita) a conexão P com um usuário: direta e indireta ao mesmo tempo.
  peerConn(user) {
    const cur = this.peers.get(user);
    if (cur && !cur.destroyed) return Promise.resolve(cur);
    return new Promise((resolve, reject) => {
      let done = false;
      const ok = (s) => { if (!done) { done = true; clearTimeout(timer); resolve(s); } };
      const timer = setTimeout(() => { if (!done) { done = true; reject(new Error('peer-offline')); } }, 25000);
      const token = this.token();
      this.pendingIndirect.set(token, { user, type: 'P', resolve: ok });
      this.send(18, new Writer().u32(token).str(user).str('P').buf());
      const ws = this.addrWaiters.get(user) || [];
      ws.push(({ ip, port }) => {
        if (!port || ip === '0.0.0.0') return;
        this.connectOut(ip, port, (sock) => {
          if (done) { sock.destroy(); return; }
          sock.write(frame8(1, new Writer().str(this.user).str('P').u32(0).buf()));
          this.adopt(sock, user, 'P');
          ok(sock);
        });
      });
      this.addrWaiters.set(user, ws);
      this.send(3, new Writer().str(user).buf());
    });
  }

  // ---------- mensagens entre usuários ----------
  onPeer(user, sock, code, body) {
    const r = new Reader(body);
    if (code === 9) { // resultados de busca (compactados)
      const z = new Reader(zlib.inflateSync(body));
      const from = z.str(); const token = z.u32(); const n = z.u32();
      const s = this.searches.get(token);
      if (!s || s.results.length > 4000) return;
      const files = [];
      for (let i = 0; i < n && z.left() > 0; i++) {
        z.u8(); const file = z.str(); const size = z.u64(); z.str(); const na = z.u32();
        const at = {};
        for (let k = 0; k < na; k++) { const ty = z.u32(); at[ty] = z.u32(); }
        files.push({ file, size, ext: extOf(file), bitrate: at[0] || 0, duration: at[1] || 0, vbr: !!at[2], sampleRate: at[4] || 0, bitDepth: at[5] || 0 });
      }
      let free = 1, speed = 0, queue = 0;
      try { free = z.u8(); speed = z.u32(); queue = z.u32(); } catch { /* campos antigos */ }
      const want = s.kind === 'video' ? (x) => VIDEO.has(x.ext) || SUBS.has(x.ext) : (x) => AUDIO.has(x.ext);
      const hits = files.filter(want).map((x) => ({ ...x, user: from || user, free: !!free, speed, queue }));
      if (!hits.length) return;
      s.results.push(...hits);
      this.emit('results', { token, hits });
    } else if (code === 40) { // pedido de transferência
      const dir = r.u32(); const token = r.u32(); const file = r.str();
      const size = dir === 1 && r.left() >= 8 ? r.u64() : 0;
      if (dir === 1) {
        const t = [...this.transfers.values()].find((x) => x.user === user && x.file === file && !x.finished);
        if (!t) { sock.write(frame32(41, new Writer().u32(token).u8(0).str('Cancelled').buf())); return; }
        t.token = token; t.size = size || t.size; t.state = 'starting';
        this.emit('transfer', this.pub(t));
        sock.write(frame32(41, new Writer().u32(token).u8(1).buf()));
      } else {
        // Não compartilhamos arquivos: recusa pedidos de envio.
        sock.write(frame32(41, new Writer().u32(token).u8(0).str('Not shared.').buf()));
      }
    } else if (code === 41) { // resposta a uma transferência nossa
      // (usado só em clientes que aceitam download direto)
    } else if (code === 44) { // posição na fila
      const file = r.str(); const place = r.u32();
      const t = [...this.transfers.values()].find((x) => x.user === user && x.file === file);
      if (t) { t.place = place; t.state = 'queued'; this.emit('transfer', this.pub(t)); }
    } else if (code === 46 || code === 50) { // falhou ou recusado
      const file = r.str(); const reason = code === 50 && r.left() >= 4 ? r.str() : 'failed';
      const t = [...this.transfers.values()].find((x) => x.user === user && x.file === file && !x.finished);
      if (t) { t.state = 'error'; t.error = reason; t.finished = true; this.emit('transfer', this.pub(t)); }
    } else if (code === 5) { // lista de pastas e arquivos de um usuário (compactada)
      zlib.inflate(body, (err, raw) => {
        const ws = this.browseWaiters.get(user) || [];
        this.browseWaiters.delete(user);
        if (err) { ws.forEach((fn) => fn({ ok: false, error: 'browse' })); return; }
        const dirs = parseShares(raw);
        this.shares.set(user, { at: Date.now(), dirs });
        ws.forEach((fn) => fn({ ok: true, user, dirs }));
      });
    } else if (code === 4) { // pedem nossa lista de arquivos: vazia
      sock.write(frame32(5, zlib.deflateSync(new Writer().u32(0).u32(0).u32(0).buf())));
    } else if (code === 15) { // informações do usuário
      sock.write(frame32(16, new Writer().str('GCP-Fluid Mídia').u8(0).u32(1).u32(0).u8(1).buf()));
    }
  }

  // ---------- conexão de arquivo ----------
  fileConn(sock, rest) {
    let got = rest?.length ? Buffer.from(rest) : Buffer.alloc(0);
    let t = null;
    let out = null;
    let lastT = Date.now(), lastB = 0;
    const onData = (chunk) => {
      if (!t) {
        got = Buffer.concat([got, chunk]);
        if (got.length < 4) return;
        const token = got.readUInt32LE(0);
        t = [...this.transfers.values()].find((x) => x.token === token && !x.finished);
        if (!t) { sock.destroy(); return; }
        const offset = t.resume || 0;
        t.done = offset;
        out = fs.createWriteStream(t.part, { flags: offset ? 'r+' : 'w', start: offset });
        t.sock = sock;
        t.state = 'downloading';
        sock.write(new Writer().u64(offset).buf());
        chunk = got.subarray(4);
        if (!chunk.length) return;
      }
      out.write(chunk);
      t.done += chunk.length;
      const now = Date.now();
      if (now - lastT > 500) { t.speed = Math.round((t.done - lastB) / ((now - lastT) / 1000)); lastT = now; lastB = t.done; this.emit('transfer', this.pub(t)); }
      if (t.size && t.done >= t.size) { sock.end(); }
    };
    sock.on('data', onData);
    if (got.length) { const g = got; got = Buffer.alloc(0); onData(g); }
    sock.on('close', async () => {
      if (!t) return;
      await new Promise((r) => (out ? out.end(r) : r()));
      if (t.size && t.done >= t.size) {
        await fsp.rename(t.part, t.dest).catch(() => {});
        t.state = 'done'; t.finished = true; t.speed = 0;
      } else if (!t.cancelled) {
        t.state = 'error'; t.error = 'interrupted'; t.resume = t.done;
      }
      this.emit('transfer', this.pub(t));
    });
    sock.on('error', () => {});
  }

  // ---------- ações ----------
  // kind: 'audio' (músicas) ou 'video' (filmes, séries e documentários, com as legendas da mesma pasta)
  search(query, kind = 'audio') {
    if (this.state !== 'online') return { ok: false, error: 'offline' };
    const token = this.token();
    this.searches.set(token, { query, kind: kind === 'video' ? 'video' : 'audio', results: [] });
    this.send(26, new Writer().u32(token).str(query).buf());
    return { ok: true, token };
  }
  // Explorar as pastas compartilhadas de um usuário.
  async browse(user, fresh = false) {
    if (this.state !== 'online') return { ok: false, error: 'offline' };
    const cached = this.shares.get(user);
    if (cached && !fresh && Date.now() - cached.at < 15 * 60 * 1000) return { ok: true, user, dirs: cached.dirs };
    let sock;
    try { sock = await this.peerConn(user); } catch (e) { return { ok: false, error: String(e.message || e) }; }
    return new Promise((resolve) => {
      let done = false;
      const fin = (r) => { if (!done) { done = true; clearTimeout(timer); resolve(r); } };
      const timer = setTimeout(() => fin({ ok: false, error: 'timeout' }), 120000);
      const ws = this.browseWaiters.get(user) || [];
      ws.push(fin);
      this.browseWaiters.set(user, ws);
      sock.write(frame32(4));
    });
  }
  async download({ user, file, size }, destDir, prev = null) {
    const dir = destDir || this.downloadsDir;
    await fsp.mkdir(dir, { recursive: true });
    let dest = prev?.dest || path.join(dir, baseName(file).replace(/[<>:"|?*\0]/g, '_'));
    if (!prev && fs.existsSync(dest)) { const e = path.extname(dest); dest = `${dest.slice(0, -e.length || undefined)} (2)${e}`; }
    const id = crypto.randomUUID();
    // Retomada: continua do tamanho já baixado no arquivo parcial.
    const resume = prev ? (await fsp.stat(`${dest}.gcp-part`).catch(() => ({ size: 0 }))).size : 0;
    const t = { id, user, file, size: size || 0, done: resume, resume, state: 'connecting', dest, part: `${dest}.gcp-part`, finished: false };
    this.transfers.set(id, t);
    this.emit('transfer', this.pub(t));
    try {
      const sock = await this.peerConn(user);
      sock.write(frame32(43, new Writer().str(file).buf()));
      t.state = 'queued';
      sock.write(frame32(51, new Writer().str(file).buf())); // posição na fila
      this.emit('transfer', this.pub(t));
    } catch (e) {
      t.state = 'error'; t.error = String(e.message || e); t.finished = true;
      this.emit('transfer', this.pub(t));
    }
    return this.pub(t);
  }
  cancel(id) {
    const t = this.transfers.get(id);
    if (!t) return false;
    t.cancelled = true; t.finished = true; t.state = 'cancelled';
    try { t.sock?.destroy(); } catch { /* ok */ }
    fsp.rm(t.part, { force: true }).catch(() => {});
    this.emit('transfer', this.pub(t));
    return true;
  }
  async retry(id) {
    const t = this.transfers.get(id);
    if (!t) return null;
    this.transfers.delete(id);
    return this.download({ user: t.user, file: t.file, size: t.size }, path.dirname(t.dest), t.cancelled ? null : t);
  }
  clearDone() { for (const [id, t] of this.transfers) if (t.finished) this.transfers.delete(id); return true; }
}

module.exports = { parseShares, P2P, Writer, Reader, frame32, frame8, framer, VIDEO, SUBS };
