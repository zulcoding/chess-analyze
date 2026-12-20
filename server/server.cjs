// Static server for Chess Analyze. Sends COOP/COEP so multi-threaded
// Stockfish WASM (SharedArrayBuffer) works; single-thread fallback otherwise.
const http = require('http');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const PORT = process.env.CHESS_PORT || 8145;
const DIST = path.join(__dirname, '..', 'dist');
const ROOT = process.env.CHESS_ROOT || (fs.existsSync(path.join(DIST, 'index.html')) ? DIST : path.join(__dirname, '..', 'public'));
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
const gzipCache = new Map();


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
  fs.readFile(filePath, (err, data) => {
    if (err) { res.writeHead(404, { 'Content-Type': 'text/plain' }); return res.end('not found'); }
    const ext = path.extname(filePath);
    const headers = {
      'Content-Type': TYPES[ext] || 'application/octet-stream',
      'Cross-Origin-Opener-Policy': 'same-origin',
      'Cross-Origin-Embedder-Policy': 'require-corp',
      'Cross-Origin-Resource-Policy': 'same-origin',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'Cache-Control': pathname.startsWith('/engine/')
        ? 'public, max-age=31536000, immutable'
        : 'public, max-age=3600',
    };
    const acceptGzip = /\bgzip\b/.test(req.headers['accept-encoding'] || '');
    if (acceptGzip && data.length > 1024) {
      let gz = gzipCache.get(filePath);
      if (!gz) { gz = zlib.gzipSync(data, { level: 9 }); gzipCache.set(filePath, gz); }
      headers['Content-Encoding'] = 'gzip';
      headers['Content-Length'] = gz.length;
      res.writeHead(200, headers);
      return res.end(req.method === 'HEAD' ? undefined : gz);
    }
    headers['Content-Length'] = data.length;
    res.writeHead(200, headers);
    res.end(req.method === 'HEAD' ? undefined : data);
  });
});
if (require.main === module) {
  server.listen(PORT, '127.0.0.1', () => console.log(`chess-analyze listening on 127.0.0.1:${PORT}`));
}
module.exports = { fetchJson, importGames, server };
