// Static server for Chess Analyze. Sends COOP/COEP so multi-threaded
// Stockfish WASM (SharedArrayBuffer) works; single-thread fallback otherwise.
const http = require('http');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const PORT = process.env.CHESS_PORT || 8145;
const DIST = path.join(__dirname, '..', 'dist');
// No public/ fallback: public/ holds only engine/vendor assets, so serving
// it looks "ready" (/healthz ok) while / 404s. A complete build is required
// before startup; CHESS_ROOT may point at another complete build directory.
const ROOT = process.env.CHESS_ROOT ? path.resolve(process.env.CHESS_ROOT) : DIST;
const REQUIRED_BUILD_FILES = [
  'index.html',
  'vendor/chess.js',
  'engine/stockfish-19-lite.js',
  'engine/stockfish-19-lite.wasm',
  'engine/stockfish-19-lite-single.js',
  'engine/stockfish-19-lite-single.wasm',
];

// Returns the list of unusable build files under root (empty = ready).
// Beyond the required runtime files, every local asset referenced by
// index.html must exist, so a partial/stale dist also fails startup.
// Size alone is not enough: a directory has nonzero size yet serves 404,
// so every asset must be a regular, readable, non-empty file.
function validateBuild(root = ROOT) {
  const missing = [];
  const checked = new Set();
  const check = (rel) => {
    if (checked.has(rel)) return;
    checked.add(rel);
    const abs = path.join(root, rel);
    let stat;
    try { stat = fs.statSync(abs); } catch { missing.push(rel); return; }
    if (!stat.isFile()) { missing.push(rel + ' (not a regular file)'); return; }
    if (stat.size === 0) { missing.push(rel + ' (empty)'); return; }
    // accessSync alone can pass on files that then fail to read (stale
    // NFS/FUSE handles, ACL quirks): actually read the first byte.
    try {
      const fd = fs.openSync(abs, 'r');
      try { if (fs.readSync(fd, Buffer.alloc(1), 0, 1, 0) !== 1) missing.push(rel + ' (unreadable)'); }
      finally { fs.closeSync(fd); }
    } catch { missing.push(rel + ' (unreadable)'); }
  };
  for (const rel of REQUIRED_BUILD_FILES) check(rel);
  let html = '';
  try { html = fs.readFileSync(path.join(root, 'index.html'), 'utf8'); }
  catch { if (!missing.some((m) => m.startsWith('index.html'))) missing.push('index.html (unreadable)'); }
  for (const m of html.matchAll(/(?:src|href)="([^"]+)"/g)) {
    const ref = m[1].split(/[?#]/)[0];
    if (!ref || /^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i.test(ref)) continue; // data:, http:, anchors
    let rel;
    try { rel = decodeURIComponent(ref.replace(/^\.?\//, '')); } catch { continue; }
    const abs = path.normalize(path.join(root, rel));
    if (abs !== root && !abs.startsWith(root + path.sep)) { missing.push(rel + ' (outside build root)'); continue; }
    check(rel);
  }
  return missing;
}
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.wasm': 'application/wasm',
  '.json': 'application/json',
  '.txt': 'text/plain; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
};
// Gzip bodies cached per path, validated against the file's identity
// (ino + mtime + size from fstat on the opened fd). Keying by path alone
// served the pre-redeploy body forever to gzip clients after a file was
// replaced at the same path (index.html is not content-hashed), while
// non-gzip clients saw the new file. Bounded LRU so a long-lived server
// cannot accumulate one entry per path ever requested.
const gzipCache = new Map();
const GZIP_CACHE_MAX = 64;
function gzipCacheGet(filePath, stat) {
  const entry = gzipCache.get(filePath);
  if (!entry || entry.ino !== stat.ino || entry.mtimeMs !== stat.mtimeMs
      || entry.size !== stat.size) return null;
  gzipCache.delete(filePath);
  gzipCache.set(filePath, entry); // refresh LRU order
  return entry.gz;
}
function gzipCachePut(filePath, stat, gz) {
  gzipCache.delete(filePath);
  gzipCache.set(filePath, { ino: stat.ino, mtimeMs: stat.mtimeMs, size: stat.size, gz });
  while (gzipCache.size > GZIP_CACHE_MAX) {
    gzipCache.delete(gzipCache.keys().next().value);
  }
}


// ---- Import proxy: Chess.com / Lichess public APIs (no passwords) ----
// Same-origin so COEP/CORS/UA quirks never break import in the browser.
const importCache = new Map();
const UPSTREAM_ORIGINS = new Set(['https://api.chess.com', 'https://lichess.org']);
async function fetchJson(url, headers = {}, fetchImpl = fetch) {
  let target = new URL(url);
  for (let hop = 0; ; hop++) {
    if (!UPSTREAM_ORIGINS.has(target.origin)) throw new Error('upstream origin not allowed');
    let res;
    for (let attempt = 0; ; attempt++) {
      try {
        res = await fetchImpl(target, {
          headers: { 'User-Agent': 'ChessAnalyze/1.0 (+https://chess.rizeva.my.id)', ...headers },
          signal: AbortSignal.timeout(20000),
          redirect: 'manual', // validate redirect target BEFORE following it
        });
        break;
      } catch (err) {
        if (attempt >= 1) throw err; // one retry: upstream occasionally drops sockets
      }
    }
    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get('location');
      if (!location || hop >= 3) throw new Error('upstream redirect not allowed');
      target = new URL(location, target);
      continue; // origin re-validated at loop top before any request is issued
    }
    if (!res.ok) throw new Error(`upstream ${res.status}`);
    return res;
  }
}
async function importGames(source, user) {
  const key = source + ':' + user.toLowerCase();
  const hit = importCache.get(key);
  if (hit && Date.now() - hit.at < 5 * 60 * 1000) return hit.games;
  let games = [];
  if (source === 'chesscom') {
    const arch = await (await fetchJson(
      `https://api.chess.com/pub/player/${encodeURIComponent(user.toLowerCase())}/games/archives`)).json();
    if (!arch.archives?.length) throw new Error('No game archives for that user.');
    for (const url of arch.archives.slice(-2).reverse()) {
      try {
        const data = await (await fetchJson(url)).json();
        games = games.concat((data.games || []).reverse());
      } catch { /* fall back to the previous month */ }
      if (games.length >= 15) break;
    }
    if (!games.length) throw new Error('Chess.com archive fetch failed');
    games = games.slice(0, 20).map((g) => ({
      pgn: g.pgn,
      label: `${g.white.username} (${g.white.rating}) vs ${g.black.username} (${g.black.rating}) · ${g.time_class} · ${new Date(g.end_time * 1000).toISOString().slice(0, 10)}`,
    }));
  } else if (source === 'lichess') {
    const res = await fetchJson(
      `https://lichess.org/api/games/user/${encodeURIComponent(user)}?max=20&pgnInJson=true&opening=true`,
      { Accept: 'application/x-ndjson' });
    const text = await res.text();
    games = text.trim().split('\n').filter(Boolean).map((line) => {
      const g = JSON.parse(line);
      const w = g.players.white, b = g.players.black;
      return {
        pgn: g.pgn,
        label: `${w.user?.name || 'Anonymous'} (${w.rating || '?'}) vs ${b.user?.name || 'Anonymous'} (${b.rating || '?'}) · ${g.speed} · ${new Date(g.createdAt).toISOString().slice(0, 10)}`,
      };
    });
  } else {
    throw new Error('unknown source');
  }
  if (importCache.size >= 100) importCache.delete(importCache.keys().next().value);
  importCache.set(key, { at: Date.now(), games });
  return games;
}

const server = http.createServer(async (req, res) => {
  let url, pathname;
  try {
    url = new URL(req.url, 'http://localhost');
    pathname = decodeURIComponent(url.pathname);
  } catch {
    res.writeHead(400, { 'Content-Type': 'text/plain' });
    return res.end('bad request');
  }
  if (pathname === '/healthz') {
    res.writeHead(200, { 'Content-Type': 'text/plain' });
    return res.end('ok');
  }
  if (pathname === '/api/games') {
    const source = url.searchParams.get('source') || '';
    const user = url.searchParams.get('user') || '';
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
    res.setHeader('Cross-Origin-Embedder-Policy', 'require-corp');
    if (!/^[A-Za-z0-9_-]{1,30}$/.test(user) || !['chesscom', 'lichess'].includes(source)) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error: 'invalid source or username' }));
    }
    try {
      const games = await importGames(source, user);
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=300' });
      return res.end(JSON.stringify({ games }));
    } catch (err) {
      res.writeHead(502, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error: 'Could not fetch games: ' + err.message }));
    }
  }
  if (pathname === '/') pathname = '/index.html';
  const filePath = path.normalize(path.join(ROOT, pathname));
  if (filePath !== ROOT && !filePath.startsWith(ROOT + path.sep)) {
    res.writeHead(403); return res.end('forbidden');
  }
  const notFound = () => {
    res.writeHead(404, { 'Content-Type': 'text/plain' });
    res.end('not found');
  };
  const send = (body, gzipped) => {
    const headers = {
      'Content-Type': TYPES[path.extname(filePath)] || 'application/octet-stream',
      'Cross-Origin-Opener-Policy': 'same-origin',
      'Cross-Origin-Embedder-Policy': 'require-corp',
      'Cross-Origin-Resource-Policy': 'same-origin',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'Cache-Control': pathname.startsWith('/engine/')
        ? 'public, max-age=31536000, immutable'
        : 'public, max-age=3600',
      'Content-Length': body.length,
    };
    if (gzipped) headers['Content-Encoding'] = 'gzip';
    res.writeHead(200, headers);
    res.end(req.method === 'HEAD' ? undefined : body);
  };
  // Open + fstat so the cache identity describes the same inode we read;
  // a redeploy replacing the file (new ino/mtime/size) misses the cache
  // instead of serving the stale gzip body. Non-regular files 404 rather
  // than blocking a read on e.g. a FIFO.
  fs.open(filePath, 'r', (openErr, fd) => {
    if (openErr) return notFound();
    fs.fstat(fd, (statErr, stat) => {
      if (statErr || !stat.isFile()) {
        fs.close(fd, () => {});
        return notFound();
      }
      const acceptGzip = /\bgzip\b/.test(req.headers['accept-encoding'] || '');
      if (acceptGzip && stat.size > 1024) {
        const cached = gzipCacheGet(filePath, stat);
        if (cached) {
          fs.close(fd, () => {});
          return send(cached, true);
        }
      }
      fs.readFile(fd, (readErr, data) => {
        fs.close(fd, () => {});
        if (readErr) return notFound();
        if (acceptGzip && data.length > 1024) {
          const gz = zlib.gzipSync(data, { level: 9 });
          // Only cache when the bytes read still match the fstat identity;
          // a file mutated mid-read is served fresh but never cached.
          if (data.length === stat.size) gzipCachePut(filePath, stat, gz);
          return send(gz, true);
        }
        send(data, false);
      });
    });
  });
});
if (require.main === module) {
  const missing = validateBuild();
  if (missing.length) {
    console.error(
      `chess-analyze: refusing to start: incomplete build in ${ROOT}\n` +
      `missing: ${missing.join(', ')}\n` +
      'Run `npm run build` first (or point CHESS_ROOT at a complete build).');
    process.exit(1);
  }
  server.listen(PORT, '127.0.0.1', () => console.log(`chess-analyze listening on 127.0.0.1:${PORT}`));
}
module.exports = {
  fetchJson, importGames, server, validateBuild, ROOT,
  gzipCache, gzipCacheGet, gzipCachePut, GZIP_CACHE_MAX,
};
