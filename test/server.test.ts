import { test, beforeAll as before, afterAll as after } from 'vitest';
import assert from 'node:assert';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';

const PORT = 18145;
let proc;
before(async () => {
  if (!fs.existsSync('dist/index.html')) {
    throw new Error('dist build missing: run `npm run build` before `npm test`');
  }
  proc = spawn('node', ['server/server.cjs'], { env: { ...process.env, CHESS_PORT: String(PORT) } });
  for (let i = 0; i < 50; i++) {
    try { const r = await fetch(`http://127.0.0.1:${PORT}/healthz`); if (r.ok) return; } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('server did not start');
});
after(() => proc.kill());

test('badly encoded path returns 400 and server stays healthy', async () => {
  const bad = await fetch(`http://127.0.0.1:${PORT}/%E0%A4%A`);
  assert.equal(bad.status, 400);
  const health = await fetch(`http://127.0.0.1:${PORT}/healthz`);
  assert.equal(health.status, 200);
  assert.equal(await health.text(), 'ok');
});

test('path traversal outside public/ is not served', async () => {
  const r = await fetch(`http://127.0.0.1:${PORT}/..%2fserver%2fserver.cjs`);
  assert.ok([403, 404].includes(r.status));
  const body = await r.text();
  assert.ok(!body.includes('createServer'));
});

test('import proxy rejects invalid source/username', async () => {
  const r = await fetch(`http://127.0.0.1:${PORT}/api/games?source=evil&user=x`);
  assert.equal(r.status, 400);
  const r2 = await fetch(`http://127.0.0.1:${PORT}/api/games?source=chesscom&user=${encodeURIComponent('../etc')}`);
  assert.equal(r2.status, 400);
});

test('index served with COOP/COEP headers', async () => {
  const r = await fetch(`http://127.0.0.1:${PORT}/`);
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('cross-origin-embedder-policy'), 'require-corp');
  assert.equal(r.headers.get('cross-origin-opener-policy'), 'same-origin');
});

import { createRequire } from 'node:module';
const { fetchJson, validateBuild, gzipCache, gzipCacheGet, gzipCachePut, GZIP_CACHE_MAX } =
  createRequire(import.meta.url)('../server/server.cjs');

test('redirect to disallowed origin is rejected before following', async () => {
  const calls = [];
  const fakeFetch = async (url) => {
    calls.push(String(url));
    return { status: 302, ok: false, headers: { get: () => 'https://evil.example/steal' } };
  };
  await assert.rejects(
    fetchJson('https://api.chess.com/pub/player/x/games/archives', {}, fakeFetch),
    /origin not allowed/);
  assert.equal(calls.length, 1); // evil URL was never requested
});

test('redirect within allowed origin is followed', async () => {
  const calls = [];
  const fakeFetch = async (url) => {
    calls.push(String(url));
    if (calls.length === 1) {
      return { status: 301, ok: false, headers: { get: () => 'https://api.chess.com/pub/player/x/games/2026/12' } };
    }
    return { status: 200, ok: true, headers: { get: () => null }, json: async () => ({ games: [] }) };
  };
  const res = await fetchJson('https://api.chess.com/pub/player/x/games/archives', {}, fakeFetch);
  assert.equal(res.status, 200);
  assert.equal(calls.length, 2);
});

// ---- Startup build gate (Dot R1 P2: missing build served as ready) ----
// Fresh checkout has no dist/; the old public/ fallback made /healthz pass
// while / 404'd. Startup must fail clearly instead, and a complete build
// must start and serve /.
function spawnServer(root, port) {
  const child = spawn('node', ['server/server.cjs'], {
    env: { ...process.env, CHESS_PORT: String(port), CHESS_ROOT: root },
  });
  let out = '';
  child.stdout.on('data', (d) => { out += d; });
  child.stderr.on('data', (d) => { out += d; });
  return { child, output: () => out };
}
const waitExit = (child, ms = 5000) => Promise.race([
  new Promise((resolve) => child.once('exit', (code) => resolve(code))),
  new Promise((resolve) => setTimeout(() => resolve('timeout'), ms)),
]);

test('startup fails clearly when build is missing (no healthz, no listen)', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'chess-nodist-'));
  try {
    const { child, output } = spawnServer(root, 18146);
    const code = await waitExit(child);
    assert.notEqual(code, 'timeout', 'server must exit, not listen');
    assert.notEqual(code, 0, 'exit code must be non-zero');
    assert.match(output(), /refusing to start: incomplete build/);
    assert.match(output(), /index\.html/);
    assert.match(output(), /npm run build/);
    await assert.rejects(fetch('http://127.0.0.1:18146/healthz'));
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('startup fails on partial build (index present, referenced asset missing)', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'chess-partial-'));
  try {
    fs.writeFileSync(path.join(root, 'index.html'),
      '<script type="module" src="/assets/index-deadbeef.js"></script>');
    const { child, output } = spawnServer(root, 18147);
    const code = await waitExit(child);
    assert.notEqual(code, 'timeout');
    assert.notEqual(code, 0);
    assert.match(output(), /assets\/index-deadbeef\.js/);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

// Dot R2 P2: the size-only guard let a directory (nonzero size) stand in
// for an asset, so startup looked healthy while / 404'd. Assets must be
// regular readable files; anything else fails closed at startup.
function writeCompleteBuild(root) {
  const write = (rel, body) => {
    fs.mkdirSync(path.join(root, path.dirname(rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), body);
  };
  write('index.html', '<script type="module" src="/assets/index-test.js"></script><h1>chess</h1>');
  write('assets/index-test.js', 'console.log(1)');
  write('vendor/chess.js', '// chess.js fixture');
  for (const f of ['stockfish-19-lite.js', 'stockfish-19-lite.wasm',
                   'stockfish-19-lite-single.js', 'stockfish-19-lite-single.wasm']) {
    write(`engine/${f}`, 'fixture');
  }
}
function replaceWithDirectory(root, rel) {
  const abs = path.join(root, rel);
  fs.rmSync(abs, { force: true });
  fs.mkdirSync(abs, { recursive: true });
  fs.writeFileSync(path.join(abs, 'placeholder'), 'x'); // nonzero directory size
  assert.ok(fs.statSync(abs).isDirectory());
}

test('startup fails closed when index.html is a directory, not a file', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'chess-dirindex-'));
  try {
    writeCompleteBuild(root);
    replaceWithDirectory(root, 'index.html');
    const { child, output } = spawnServer(root, 18149);
    const code = await waitExit(child);
    if (code === 'timeout') child.kill();
    assert.notEqual(code, 'timeout', 'server must exit, not listen healthy');
    assert.notEqual(code, 0, 'exit code must be non-zero');
    assert.match(output(), /refusing to start: incomplete build/);
    assert.match(output(), /index\.html \(not a regular file\)/);
    await assert.rejects(fetch('http://127.0.0.1:18149/healthz'));
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
}, 15000);

test('startup fails closed when a referenced asset is a directory', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'chess-dirasset-'));
  try {
    writeCompleteBuild(root);
    replaceWithDirectory(root, 'assets/index-test.js');
    const { child, output } = spawnServer(root, 18150);
    const code = await waitExit(child);
    if (code === 'timeout') child.kill();
    assert.notEqual(code, 'timeout', 'server must exit, not listen healthy');
    assert.notEqual(code, 0, 'exit code must be non-zero');
    assert.match(output(), /assets\/index-test\.js \(not a regular file\)/);
    await assert.rejects(fetch('http://127.0.0.1:18150/healthz'));
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
}, 15000);

test('startup succeeds and serves / with a complete build', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'chess-built-'));
  const write = (rel, body) => {
    fs.mkdirSync(path.join(root, path.dirname(rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), body);
  };
  write('index.html', '<script type="module" src="/assets/index-test.js"></script><h1>chess</h1>');
  write('assets/index-test.js', 'console.log(1)');
  write('vendor/chess.js', '// chess.js fixture');
  for (const f of ['stockfish-19-lite.js', 'stockfish-19-lite.wasm',
                   'stockfish-19-lite-single.js', 'stockfish-19-lite-single.wasm']) {
    write(`engine/${f}`, 'fixture');
  }
  const { child } = spawnServer(root, 18148);
  try {
    let home;
    for (let i = 0; i < 50; i++) {
      try { home = await fetch('http://127.0.0.1:18148/'); if (home.ok) break; } catch {}
      await new Promise((r) => setTimeout(r, 100));
    }
    assert.equal(home.status, 200);
    assert.match(await home.text(), /<h1>chess<\/h1>/);
    const health = await fetch('http://127.0.0.1:18148/healthz');
    assert.equal(health.status, 200);
  } finally {
    child.kill();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('validateBuild actually reads files (P3: not accessSync-only)', () => {
  const src = fs.readFileSync('server/server.cjs', 'utf8');
  assert.ok(!src.includes('fs.accessSync'), 'accessSync must be replaced by actual read');
  assert.match(src, /readSync/);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chess-build-'));
  try {
    for (const rel of ['index.html', 'vendor/chess.js', 'engine/stockfish-19-lite.js',
      'engine/stockfish-19-lite.wasm', 'engine/stockfish-19-lite-single.js',
      'engine/stockfish-19-lite-single.wasm']) {
      fs.mkdirSync(path.join(dir, path.dirname(rel)), { recursive: true });
      fs.writeFileSync(path.join(dir, rel), 'x');
    }
    assert.deepEqual(validateBuild(dir), []);
    fs.writeFileSync(path.join(dir, 'index.html'), '');
    assert.ok(validateBuild(dir).some((m) => m.includes('index.html')));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('validateBuild reports full index.html read failure (injected error)', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chess-build-'));
  const orig = fs.readFileSync;
  try {
    for (const rel of ['index.html', 'vendor/chess.js', 'engine/stockfish-19-lite.js',
      'engine/stockfish-19-lite.wasm', 'engine/stockfish-19-lite-single.js',
      'engine/stockfish-19-lite-single.wasm']) {
      fs.mkdirSync(path.join(dir, path.dirname(rel)), { recursive: true });
      fs.writeFileSync(path.join(dir, rel), 'x');
    }
    // First-byte check passes (openSync/readSync), full read fails: partial-read
    // failure must be reported, not swallowed.
    fs.readFileSync = (...args) => {
      if (String(args[0]).endsWith('index.html')) throw new Error('injected EIO');
      return orig(...args);
    };
    assert.ok(validateBuild(dir).some((m) => m.includes('index.html')),
      'full index read failure must be reported');
  } finally { fs.readFileSync = orig; fs.rmSync(dir, { recursive: true, force: true }); }
});

// Gzip cache was keyed by path alone: after a redeploy replaced a file at
// the same path, gzip clients kept receiving the old body until restart
// (index.html is not content-hashed), while plain clients saw the new one.
function getGzipBody(port) {
  return new Promise((resolve, reject) => {
    http.get({ host: '127.0.0.1', port, path: '/', headers: { 'Accept-Encoding': 'gzip' } }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const body = Buffer.concat(chunks);
        assert.equal(res.headers['content-encoding'], 'gzip');
        resolve(zlib.gunzipSync(body).toString());
      });
    }).on('error', reject);
  });
}

async function waitForHealth(port) {
  for (let i = 0; i < 50; i++) {
    try { if ((await fetch(`http://127.0.0.1:${port}/healthz`)).ok) return; } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`server on port ${port} did not start`);
}

test('gzip body follows file replacement at the same path (no stale cache)', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'chess-gzip-'));
  writeCompleteBuild(root);
  const index = path.join(root, 'index.html');
  const page = (marker, pad) =>
    `<script type="module" src="/assets/index-test.js"></script>${marker.repeat(pad)}`;
  fs.writeFileSync(index, page('A', 2000)); // > 1024: gzip path
  const timestamp = 1_700_000_000;
  fs.utimesSync(index, timestamp, timestamp);
  const original = fs.statSync(index);
  const { child } = spawnServer(root, 18151);
  try {
    await waitForHealth(18151);
    assert.match(await getGzipBody(18151), /AAAA/);
    // Timestamp-preserving redeploy in place: only ctime changes in the cache identity.
    fs.writeFileSync(index, page('B', 2000));
    fs.utimesSync(index, timestamp, timestamp);
    const preserved = fs.statSync(index);
    assert.equal(preserved.ino, original.ino);
    assert.equal(preserved.mtimeMs, original.mtimeMs);
    assert.equal(preserved.size, original.size);
    assert.notEqual(preserved.ctimeMs, original.ctimeMs);
    const afterPreserved = await getGzipBody(18151);
    assert.match(afterPreserved, /BBBB/, 'stale gzip body served with preserved mtime');
    // Redeploy in place (same ino, new size/mtime).
    fs.writeFileSync(index, page('C', 3000));
    const afterRewrite = await getGzipBody(18151);
    assert.match(afterRewrite, /CCCC/);
    assert.ok(!afterRewrite.includes('BBBB'), 'stale gzip body served after rewrite');
    // Atomic redeploy via rename: same size, new ino.
    const tmp = path.join(root, 'index.html.next');
    fs.writeFileSync(tmp, page('D', 3000));
    fs.renameSync(tmp, index);
    const afterRename = await getGzipBody(18151);
    assert.match(afterRename, /DDDD/);
    assert.ok(!afterRename.includes('CCCC'), 'stale gzip body served after rename');
  } finally {
    child.kill();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test.skipIf(process.platform === 'win32')('static FIFO returns 404 without a writer', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'chess-fifo-'));
  let child;
  try {
    writeCompleteBuild(root);
    execFileSync('mkfifo', [path.join(root, 'pipe.txt')]);
    ({ child } = spawnServer(root, 18152));
    await waitForHealth(18152);
    const res = await fetch('http://127.0.0.1:18152/pipe.txt', { signal: AbortSignal.timeout(3000) });
    assert.equal(res.status, 404);
  } finally {
    child?.kill();
    fs.rmSync(root, { recursive: true, force: true });
  }
}, 10000);

test('gzip cache is identity-checked and LRU-bounded', () => {
  gzipCache.clear();
  try {
    const stat = { ino: 1, mtimeMs: 1000, ctimeMs: 1000, size: 2048 };
    const gz = Buffer.from('gz');
    gzipCachePut('/x', stat, gz);
    assert.equal(gzipCacheGet('/x', stat), gz);
    // Same path, changed file identity: must miss, never serve stale.
    assert.equal(gzipCacheGet('/x', { ...stat, mtimeMs: 2000 }), null);
    assert.equal(gzipCacheGet('/x', { ...stat, ctimeMs: 2000 }), null);
    assert.equal(gzipCacheGet('/x', { ...stat, ino: 2 }), null);
    assert.equal(gzipCacheGet('/x', { ...stat, size: 4096 }), null);
    gzipCache.clear();
    for (let i = 0; i < GZIP_CACHE_MAX; i++) {
      gzipCachePut(`/f${i}`, stat, gz);
    }
    assert.equal(gzipCacheGet('/f0', stat), gz, 'oldest entry is a cache hit');
    gzipCachePut('/new', stat, gz);
    assert.equal(gzipCache.size, GZIP_CACHE_MAX);
    assert.equal(gzipCacheGet('/f1', stat), null, 'least recently used entry evicted');
    assert.equal(gzipCacheGet('/f0', stat), gz, 'refreshed entry retained');
    assert.equal(gzipCacheGet('/new', stat), gz, 'newest entry retained');
  } finally { gzipCache.clear(); }
});
