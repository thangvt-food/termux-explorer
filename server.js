#!/usr/bin/env node
// Termux file explorer - zero dependency Node.js server.
'use strict';

const http = require('http');
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { spawn, spawnSync } = require('child_process');

const VERSION = '0.3.1';
const PORT = Number(process.env.PORT || 8787);
const HOST = process.env.HOST || (process.env.LAN ? '0.0.0.0' : '127.0.0.1');
const TOKEN = process.env.TOKEN || (HOST === '0.0.0.0' || HOST === '::' ? readToken() : '');
const PUBLIC_DIR = path.join(__dirname, 'public');
const MAX_TEXT = Number(process.env.MAX_TEXT || 2 * 1024 * 1024);
const MAX_JSON = 4 * 1024 * 1024;
const MAX_ENTRIES = 20000;

function readToken() {
  try { return fs.readFileSync(path.join(__dirname, '.token'), 'utf8').trim(); } catch { return null; }
}
if (TOKEN === null) {
  const t = crypto.randomBytes(12).toString('hex');
  fs.writeFileSync(path.join(__dirname, '.token'), t, { mode: 0o600 });
  process.env.__NEW_TOKEN = t;
}
const AUTH_TOKEN = TOKEN || process.env.__NEW_TOKEN;

function discoverRoots() {
  if (process.env.ROOTS) return process.env.ROOTS.split(':').map((p) => path.resolve(p));
  const home = process.env.HOME || os.homedir();
  const candidates = [
    home,
    '/data/data/com.termux/files/home',
    '/data/data/com.termux/files/usr',
    '/data/data/com.termux/files/usr/var',
    '/sdcard',
    '/storage/emulated/0',
    '/mnt/sdcard',
    '/tmp',
    '/root',
  ];
  const out = [];
  for (const c of candidates) {
    if (!fs.existsSync(c)) continue;
    if (!out.some((r) => sameDir(r, c))) out.push(c);
  }
  if (!out.length) out.push(home);
  return out;
}

function sameDir(a, b) {
  const ra = real(a), rb = real(b);
  return !!ra && !!rb && ra === rb;
}

function real(p) {
  try { return fs.realpathSync(p); } catch { return null; }
}

function aliasFor(p) {
  const map = [
    ['/data/data/com.termux/files/home', 'Termux home'],
    ['/data/data/com.termux/files/usr', 'Termux usr'],
    ['/data/data/com.termux/files/usr/var', 'usr/var'],
    ['/sdcard', 'Bộ nhớ máy (sdcard)'],
    ['/storage/emulated/0', 'Bộ nhớ máy'],
    ['/mnt/sdcard', 'sdcard'],
    ['/tmp', '/tmp'],
    [process.env.HOME || os.homedir(), 'HOME'],
    ['/root', '/root'],
  ];
  for (const [dir, label] of map) if (sameDir(dir, p)) return label;
  return path.basename(p) || p;
}

const ROOTS = discoverRoots().map((p) => ({ given: p, real: real(p) || p, label: aliasFor(p) }));
const START_DIR = process.env.START_DIR ? path.resolve(process.env.START_DIR) : ROOTS[0].given;

function resolveSafe(raw) {
  if (typeof raw !== 'string') return null;
  const clean = raw.replace(/\0/g, '').trim();
  if (!clean) return null;
  const abs = path.resolve(clean);
  for (const r of ROOTS) {
    if (abs === r.given || abs === r.real || abs.startsWith(r.given + path.sep) || abs.startsWith(r.real + path.sep)) {
      const target = real(abs);
      if (target === null) return abs; // does not exist yet: allowed, checked again on write
      if (ROOTS.some((r) => target === r.real || target.startsWith(r.real + path.sep))) return abs;
      return null;
    }
  }
  return null;
}

const MIME = {
  '.html': 'text/html; charset=utf-8', '.htm': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/plain; charset=utf-8', '.mjs': 'text/plain; charset=utf-8', '.json': 'text/plain; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8', '.md': 'text/plain; charset=utf-8', '.markdown': 'text/plain; charset=utf-8',
  '.log': 'text/plain; charset=utf-8', '.csv': 'text/plain; charset=utf-8', '.tsv': 'text/plain; charset=utf-8',
  '.xml': 'text/plain; charset=utf-8', '.yml': 'text/plain; charset=utf-8', '.yaml': 'text/plain; charset=utf-8',
  '.toml': 'text/plain; charset=utf-8', '.ini': 'text/plain; charset=utf-8', '.sh': 'text/plain; charset=utf-8',
  '.bash': 'text/plain; charset=utf-8', '.zsh': 'text/plain; charset=utf-8', '.py': 'text/plain; charset=utf-8',
  '.c': 'text/plain; charset=utf-8', '.h': 'text/plain; charset=utf-8', '.cpp': 'text/plain; charset=utf-8',
  '.java': 'text/plain; charset=utf-8', '.go': 'text/plain; charset=utf-8', '.rs': 'text/plain; charset=utf-8',
  '.ts': 'text/plain; charset=utf-8', '.tsx': 'text/plain; charset=utf-8', '.jsx': 'text/plain; charset=utf-8',
  '.sql': 'text/plain; charset=utf-8', '.env': 'text/plain; charset=utf-8', '.conf': 'text/plain; charset=utf-8',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp',
  '.bmp': 'image/bmp', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.avif': 'image/avif',
  '.heic': 'image/heic', '.heif': 'image/heif',
  '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.webm': 'video/webm', '.mkv': 'video/x-matroska',
  '.mov': 'video/quicktime', '.avi': 'video/x-msvideo', '.3gp': 'video/3gpp', '.flv': 'video/x-flv',
  '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4', '.aac': 'audio/aac', '.ogg': 'audio/ogg', '.oga': 'audio/ogg',
  '.opus': 'audio/opus', '.wav': 'audio/wav', '.flac': 'audio/flac', '.mid': 'audio/midi', '.amr': 'audio/amr',
  '.pdf': 'application/pdf', '.epub': 'application/epub+zip', '.zip': 'application/zip',
  '.gz': 'application/gzip', '.tgz': 'application/gzip', '.bz2': 'application/x-bzip2', '.xz': 'application/x-xz',
  '.tar': 'application/x-tar', '.7z': 'application/x-7z-compressed', '.rar': 'application/vnd.rar',
  '.apk': 'application/vnd.android.package-archive', '.jar': 'application/java-archive',
  '.ttf': 'font/ttf', '.otf': 'font/otf', '.woff': 'font/woff', '.woff2': 'font/woff2',
  '.doc': 'application/msword', '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xls': 'application/vnd.ms-excel', '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.ppt': 'application/vnd.ms-powerpoint', '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  '.ipynb': 'application/x-ipynb+json', '.so': 'application/octet-stream', '.bin': 'application/octet-stream',
};

function mimeFor(p) { return MIME[path.extname(p).toLowerCase()] || 'application/octet-stream'; }

function send(res, code, body, headers) {
  const h = Object.assign({ 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }, headers);
  const data = typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body);
  res.writeHead(code, h);
  res.end(data);
}
const bad = (res, code, msg) => send(res, code, { error: msg });

function readJson(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_JSON) { reject(new Error('payload quá lớn')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}); }
      catch (e) { reject(e); }
    });
    req.on('error', reject);
  });
}

function toMode(st) {
  const t = st.isDirectory() ? 'd' : st.isSymbolicLink() ? 'l' : '-';
  const triplet = (n, special) => ((n & 4 ? 'r' : '-') + (n & 2 ? 'w' : '-') + (n & 1 ? 'x' : special));
  const m = st.mode;
  return t + triplet((m >> 6) & 7, (m & 0o4000) ? 's' : '-') + triplet((m >> 3) & 7, (m & 0o2000) ? 's' : '-') + triplet(m & 7, (m & 0o1000) ? 't' : '-');
}

async function entryInfo(full, name) {
  let st;
  try { st = await fsp.lstat(full); } catch { return null; }
  const isLink = st.isSymbolicLink();
  let target = null, follow = st;
  if (isLink) {
    try { target = fs.readlinkSync(full); follow = await fsp.stat(full); } catch { target = '?'; }
  }
  return {
    name,
    path: full,
    dir: follow.isDirectory(),
    link: isLink,
    target,
    size: isLink ? st.size : follow.size,
    mtime: follow.mtimeMs,
    mode: toMode(st),
    uid: st.uid,
    mime: mimeFor(full),
    outside: isLink && target && resolveSafe(path.resolve(path.dirname(full), target)) === null,
  };
}

async function listDir(dir, hidden) {
  const names = await fsp.readdir(dir);
  const out = [];
  for (const name of names) {
    if (!hidden && name.startsWith('.')) continue;
    const info = await entryInfo(path.join(dir, name), name);
    if (info) out.push(info);
    if (out.length >= MAX_ENTRIES) break;
  }
  return out;
}

function natural(a, b) {
  return a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });
}

function sortEntries(entries, sort) {
  const cmp = {
    name: (a, b) => natural(a.name, b.name),
    size: (a, b) => b.size - a.size,
    time: (a, b) => b.mtime - a.mtime,
    ext: (a, b) => natural(path.extname(a.name), path.extname(b.name)) || natural(a.name, b.name),
  }[sort] || ((a, b) => natural(a.name, b.name));
  return entries.sort((a, b) => (a.dir === b.dir ? cmp(a, b) : a.dir ? -1 : 1));
}

async function findFiles(root, query, limit) {
  const q = query.toLowerCase();
  const out = [];
  const queue = [[root, 0]];
  let visited = 0;
  while (queue.length && out.length < limit && visited < 200000) {
    const [dir, depth] = queue.shift();
    visited++;
    let names;
    try { names = await fsp.readdir(dir); } catch { continue; }
    for (const name of names) {
      const full = path.join(dir, name);
      let info;
      try { info = await fsp.lstat(full); } catch { continue; }
      if (name.toLowerCase().includes(q)) {
        const e = await entryInfo(full, name);
        if (e) out.push(e);
        if (out.length >= limit) break;
      }
      if (info.isDirectory() && !info.isSymbolicLink() && depth < 6) queue.push([full, depth + 1]);
    }
  }
  return out;
}

function isBinaryHead(buf) {
  const n = Math.min(buf.length, 8000);
  for (let i = 0; i < n; i++) if (buf[i] === 0) return true;
  return false;
}

async function readText(full) {
  const st = await fsp.stat(full);
  if (st.size > MAX_TEXT) return { tooBig: true, size: st.size };
  const buf = await fsp.readFile(full);
  if (isBinaryHead(buf)) return { binary: true, size: st.size };
  return { text: buf.toString('utf8'), size: st.size };
}

function streamFile(req, res, full) {
  let st;
  try { st = fs.statSync(full); } catch (e) { return bad(res, 404, 'không tìm thấy file'); }
  const type = mimeFor(full);
  const total = st.size;
  const range = /bytes=(\d*)-(\d*)/.exec(req.headers.range || '');
  let start = 0, end = total - 1, code = 200;
  if (range && (range[1] || range[2])) {
    start = range[1] ? Number(range[1]) : Math.max(0, total - Number(range[2]));
    end = range[1] && range[2] ? Number(range[2]) : total - 1;
    if (end >= total) end = total - 1;
    if (start > end || Number.isNaN(start)) {
      res.writeHead(416, { 'content-range': `bytes */${total}` });
      return res.end();
    }
    code = 206;
  }
  const inline = /^(text|image|audio|video)\//.test(type) || type === 'application/pdf';
  const headers = {
    'content-type': type,
    'accept-ranges': 'bytes',
    'content-length': end - start + 1,
    'content-disposition': `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(path.basename(full))}`,
    'last-modified': st.mtime.toUTCString(),
    'cache-control': 'no-cache',
  };
  if (code === 206) headers['content-range'] = `bytes ${start}-${end}/${total}`;
  res.writeHead(code, headers);
  if (req.method === 'HEAD') return res.end();
  fs.createReadStream(full, { start, end }).on('error', () => res.destroy()).pipe(res);
}

const STATIC_TYPES = {
  'index.html': 'text/html; charset=utf-8', 'style.css': 'text/css; charset=utf-8',
  'app.js': 'text/javascript; charset=utf-8', 'manifest.webmanifest': 'application/manifest+json; charset=utf-8',
  'icon.svg': 'image/svg+xml',
};
const STATIC_ROUTES = { '/': 'index.html', '/index.html': 'index.html', '/style.css': 'style.css', '/app.js': 'app.js', '/manifest.webmanifest': 'manifest.webmanifest', '/icon.svg': 'icon.svg' };

function serveStatic(req, res, file) {
  const full = path.join(PUBLIC_DIR, file);
  if (!full.startsWith(PUBLIC_DIR)) return bad(res, 403, 'cấm');
  res.writeHead(200, { 'content-type': STATIC_TYPES[file] || 'text/plain; charset=utf-8', 'cache-control': 'no-store, must-revalidate, max-age=0', pragma: 'no-cache', expires: '0' });
  fs.createReadStream(full).on('error', () => res.end()).pipe(res);
}

function runTermuxOpen(res, full) {
  const bin = ['termux-open', process.env.PREFIX ? path.join(process.env.PREFIX, 'bin/termux-open') : null]
    .filter(Boolean).find((c) => spawnSync('sh', ['-c', `command -v ${JSON.stringify(c)}`]).status === 0);
  if (!bin) return bad(res, 501, 'termux-open không khả dụng (cài termux-api trong Termux)');
  const child = spawn(bin, [full], { detached: true, stdio: 'ignore' });
  child.on('error', () => {});
  child.unref();
  return send(res, 200, { ok: true, via: bin, path: full });
}

function authed(url) {
  if (!AUTH_TOKEN) return true;
  return url.searchParams.get('token') === AUTH_TOKEN;
}

async function handle(req, res) {
  const url = new URL(req.url, 'http://localhost');
  const route = url.pathname;

  if (!authed(url)) return bad(res, 401, 'cần token — thêm ?token=… vào URL (token in ra ở terminal khi server khởi động)');

  if (STATIC_ROUTES[route]) return serveStatic(req, res, STATIC_ROUTES[route]);

  if (route === '/api/config') {
    let build = null;
    try { build = fs.statSync(path.join(PUBLIC_DIR, 'app.js')).mtimeMs; } catch {}
    return send(res, 200, {
      version: VERSION, build,
      roots: ROOTS.map((r) => ({ path: r.given, label: r.label })),
      home: process.env.HOME || os.homedir(),
      host: HOST, port: PORT, start: START_DIR,
      platform: `${os.type()} ${os.release()} ${os.arch()}`,
      termux: fs.existsSync('/data/data/com.termux'),
      maxText: MAX_TEXT,
    });
  }

  if (route === '/api/ls') {
    const dir = resolveSafe(url.searchParams.get('path') || START_DIR);
    if (!dir) return bad(res, 403, 'đường dẫn nằm ngoài phạm vi được phép');
    let st;
    try { st = await fsp.stat(dir); } catch { return bad(res, 404, 'không tồn tại: ' + dir); }
    if (!st.isDirectory()) return bad(res, 400, 'không phải thư mục');
    const hidden = url.searchParams.get('hidden') === '1';
    const entries = sortEntries(await listDir(dir, hidden), url.searchParams.get('sort'));
    const q = (url.searchParams.get('q') || '').trim();
    const shown = q ? entries.filter((e) => e.name.toLowerCase().includes(q.toLowerCase())) : entries;
    return send(res, 200, {
      path: dir,
      parent: path.dirname(dir) === dir ? null : path.dirname(dir),
      roots: ROOTS.map((r) => r.given),
      entries: shown,
      total: entries.length,
      truncated: entries.length >= MAX_ENTRIES,
    });
  }

  if (route === '/api/read') {
    const p = resolveSafe(url.searchParams.get('path'));
    if (!p) return bad(res, 403, 'đường dẫn nằm ngoài phạm vi được phép');
    let st;
    try { st = await fsp.stat(p); } catch { return bad(res, 404, 'không tìm thấy'); }
    if (st.isDirectory()) return bad(res, 400, 'là thư mục');
    return send(res, 200, Object.assign({ path: p, name: path.basename(p), mime: mimeFor(p) }, await readText(p)));
  }

  if (route === '/api/info') {
    const p = resolveSafe(url.searchParams.get('path'));
    if (!p) return bad(res, 403, 'đường dẫn nằm ngoài phạm vi được phép');
    const e = await entryInfo(p, path.basename(p));
    if (!e) return bad(res, 404, 'không tìm thấy');
    if (e.dir) {
      let count = 0, bytes = 0, overflow = false;
      const queue = [p];
      while (queue.length && count < 50000) {
        const d = queue.pop();
        let names;
        try { names = await fsp.readdir(d); } catch { continue; }
        for (const n of names) {
          const full = path.join(d, n);
          let s;
          try { s = await fsp.lstat(full); } catch { continue; }
          if (s.isDirectory() && !s.isSymbolicLink()) queue.push(full);
          else if (s.isFile()) { count++; bytes += s.size; }
          if (count >= 50000) { overflow = true; break; }
        }
      }
      e.fileCount = count;
      e.totalBytes = bytes;
      e.countOverflow = overflow;
    }
    return send(res, 200, e);
  }

  if (route === '/api/find') {
    const root = resolveSafe(url.searchParams.get('path') || START_DIR);
    if (!root) return bad(res, 403, 'đường dẫn nằm ngoài phạm vi được phép');
    const q = (url.searchParams.get('q') || '').trim();
    if (!q) return bad(res, 400, 'nhập từ khoá');
    const limit = Math.min(Number(url.searchParams.get('limit') || 300), 2000);
    return send(res, 200, { root, query: q, matches: await findFiles(root, q, limit) });
  }

  if (route === '/raw') {
    const p = resolveSafe(url.searchParams.get('path'));
    if (!p) return bad(res, 403, 'đường dẫn nằm ngoài phạm vi được phép');
    return streamFile(req, res, p);
  }

  if (req.method === 'POST' && route.startsWith('/api/')) {
    if (route === '/api/upload') {
      const target = resolveSafe(url.searchParams.get('path'));
      if (!target) return bad(res, 403, 'đường dẫn nằm ngoài phạm vi được phép');
      let dirOk = false;
      try { dirOk = (await fsp.stat(path.dirname(target))).isDirectory(); } catch { dirOk = false; }
      if (!dirOk) return bad(res, 400, 'thư mục đích không tồn tại');
      if (fs.existsSync(target)) {
        if (url.searchParams.get('overwrite') !== '1') return bad(res, 409, 'đã tồn tại file cùng tên');
        await fsp.unlink(target);
      }
      const out = fs.createWriteStream(target, { flags: 'w' });
      req.pipe(out);
      await new Promise((resolve, reject) => {
        out.on('finish', resolve);
        out.on('error', reject);
        req.on('error', reject);
      });
      return send(res, 200, { ok: true, path: target, size: out.bytesWritten });
    }

    const body = await readJson(req);

    if (route === '/api/mkdir') {
      const p = resolveSafe(body.path);
      if (!p) return bad(res, 403, 'đường dẫn nằm ngoài phạm vi được phép');
      await fsp.mkdir(p, { recursive: false });
      return send(res, 200, { ok: true, path: p });
    }

    if (route === '/api/write') {
      const p = resolveSafe(body.path);
      if (!p) return bad(res, 403, 'đường dẫn nằm ngoài phạm vi được phép');
      if (typeof body.content !== 'string') return bad(res, 400, 'thiếu nội dung');
      if (Buffer.byteLength(body.content) > MAX_TEXT) return bad(res, 400, 'nội dung quá lớn');
      await fsp.writeFile(p, body.content, 'utf8');
      const st = await fsp.stat(p);
      return send(res, 200, { ok: true, path: p, size: st.size, mtime: st.mtimeMs });
    }

    if (route === '/api/rename') {
      const from = resolveSafe(body.from);
      const to = resolveSafe(body.to);
      if (!from || !to) return bad(res, 403, 'đường dẫn nằm ngoài phạm vi được phép');
      await fsp.rename(from, to);
      return send(res, 200, { ok: true, to });
    }

    if (route === '/api/delete') {
      const p = resolveSafe(body.path);
      if (!p) return bad(res, 403, 'đường dẫn nằm ngoài phạm vi được phép');
      if (ROOTS.some((r) => p === r.given || p === r.real)) return bad(res, 400, 'không xoá được thư mục gốc');
      const st = await fsp.lstat(p);
      if (st.isDirectory()) await fsp.rm(p, { recursive: true, force: false });
      else await fsp.unlink(p);
      return send(res, 200, { ok: true, removed: p });
    }

    if (route === '/api/open') {
      const p = resolveSafe(body.path);
      if (!p) return bad(res, 403, 'đường dẫn nằm ngoài phạm vi được phép');
      return runTermuxOpen(res, p);
    }
  }

  return bad(res, 404, 'không có route ' + route);
}

const server = http.createServer((req, res) => {
  handle(req, res).catch((e) => {
    if (!res.headersSent) bad(res, e.code === 'EACCES' ? 403 : 500, String(e.message || e));
    else res.destroy();
  });
});

server.on('error', (e) => {
  console.error('Không mở được server:', e.code === 'EADDRINUSE' ? `cổng ${PORT} đang bận` : e.message);
  process.exit(1);
});

function lanAddresses() {
  return Object.values(os.networkInterfaces()).flat()
    .filter((i) => i && !i.internal && String(i.family).includes('4'))
    .map((i) => i.address);
}

server.listen(PORT, HOST, () => {
  const exposed = HOST === '0.0.0.0' || HOST === '::';
  const shownHost = exposed ? (lanAddresses().join(' , http://') || 'IP-cua-may') : HOST;
  console.log(`\n  Termux Explorer  →  http://${shownHost}:${PORT}${AUTH_TOKEN ? `/?token=${AUTH_TOKEN}` : ''}`);
  console.log(`  Phạm vi truy cập:\n   - ${ROOTS.map((r) => `${r.given}  (${r.label})`).join('\n   - ')}`);
  console.log(`  Bind: ${HOST}:${PORT}  |  text tối đa: ${(MAX_TEXT / 1024 / 1024).toFixed(1)} MB${AUTH_TOKEN ? '  |  token: ' + AUTH_TOKEN : ''}`);
  if (!exposed) console.log('  Chỉ chính máy này truy cập được. Dùng LAN=1 để mở cho thiết bị khác (tự bật token).\n');
});
