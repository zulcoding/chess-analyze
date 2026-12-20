import { test, before, after } from 'node:test';
import assert from 'node:assert';
import { spawn } from 'node:child_process';

const PORT = 18145;
let proc;
before(async () => {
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
