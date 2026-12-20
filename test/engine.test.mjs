import { test } from 'node:test';
import assert from 'node:assert';
import { Engine } from '../public/js/engine.js';

// Deterministic fake Stockfish worker.
class FakeWorker {
  constructor(behavior) {
    this.behavior = behavior; // 'ok' | 'silent-search' | 'never-init'
    this.sent = [];
    this.terminated = false;
  }
  postMessage(cmd) {
    this.sent.push(cmd);
    const reply = (line) => setTimeout(() => this.onmessage?.({ data: line }), 0);
    if (cmd === 'uci' && this.behavior !== 'never-init') reply('uciok');
    if (cmd === 'isready' && this.behavior !== 'never-ready') reply('readyok');
    if (cmd.startsWith('go ') && this.behavior === 'ok') {
      reply('info depth 10 multipv 1 score cp 25 pv e2e4 e7e5');
      reply('bestmove e2e4');
    }
    if (cmd === 'stop' && (this.behavior === 'ok' || this.behavior === 'stop-replies')) reply('bestmove e2e4');
  }
  terminate() { this.terminated = true; }
}

function makeEngine(behaviors) {
  const workers = [];
  const engine = new Engine({
    createWorker: () => {
      const w = new FakeWorker(behaviors[Math.min(workers.length, behaviors.length - 1)]);
      workers.push(w);
      return w;
    },
  });
  return { engine, workers };
}

test('search resolves with bestmove and lines', async () => {
  const { engine } = makeEngine(['ok']);
  const res = await engine.search('fen', { depth: 10 });
  assert.equal(res.bestmove, 'e2e4');
  assert.equal(res.lines[0].score.cp, 25);
});

test('silent worker: search times out, worker restarts, next search works', async () => {
  const { engine, workers } = makeEngine(['silent-search', 'ok']);
  await assert.rejects(engine.search('fen', { depth: 10, timeoutMs: 50 }), /timed out/);
  assert.equal(workers[0].terminated, true);
  const res = await engine.search('fen', { depth: 10 });
  assert.equal(res.bestmove, 'e2e4');
  assert.equal(workers.length, 2);
});

test('cancel with no bestmove reply rejects as cancelled and restarts', async () => {
  const { engine, workers } = makeEngine(['silent-search', 'ok']);
  const pending = engine.search('fen', { depth: 10, timeoutMs: 5000 });
  const assertion = assert.rejects(pending, /cancelled/);
  await new Promise((r) => setTimeout(r, 20)); // let search start
  engine.stop();
  await assertion;
  assert.equal(workers[0].terminated, true);
  const res = await engine.search('fen', { depth: 10 });
  assert.equal(res.bestmove, 'e2e4');
});

test('worker error rejects pending search', async () => {
  const { engine, workers } = makeEngine(['silent-search', 'ok']);
  const pending = engine.search('fen', { depth: 10, timeoutMs: 5000 });
  const assertion = assert.rejects(pending, /failed to load/);
  await new Promise((r) => setTimeout(r, 20));
  workers[0].onerror(new Error('boom'));
  await assertion;
});

test('cancel queued request B does not stop active A and B never starts', async () => {
  const { engine, workers } = makeEngine(['silent-search']);
  const tokenA = engine.createToken();
  const tokenB = engine.createToken();
  const a = engine.search('fenA', { depth: 10, timeoutMs: 5000, token: tokenA });
  const b = engine.search('fenB', { depth: 10, timeoutMs: 5000, token: tokenB });
  const bAssert = assert.rejects(b, /cancelled/);
  await new Promise((r) => setTimeout(r, 30)); // A active, B queued
  engine.stop(tokenB);
  assert.ok(!workers[0].sent.includes('stop'), 'active search A must not receive stop');
  // Let A finish manually
  workers[0].onmessage({ data: 'bestmove e2e4' });
  const resA = await a;
  assert.equal(resA.bestmove, 'e2e4');
  await bAssert;
  assert.ok(!workers[0].sent.some((c) => c.includes('fenB')), 'cancelled queued B must never start');
});

test('cancel active request sends stop only to its owner', async () => {
  const { engine, workers } = makeEngine(['stop-replies']);
  const token = engine.createToken();
  const pending = engine.search('fen', { depth: 10, token });
  await new Promise((r) => setTimeout(r, 20));
  engine.stop(token);
  const res = await pending; // fake replies bestmove on stop
  assert.equal(res.bestmove, 'e2e4');
  assert.ok(workers[0].sent.includes('stop'));
});

test('superseded analysis B never starts; latest C runs after active A', async () => {
  const { engine, workers } = makeEngine(['silent-search']);
  const tokA = engine.createToken(), tokB = engine.createToken(), tokC = engine.createToken();
  const a = engine.search('fenA', { depth: 10, timeoutMs: 5000, token: tokA });
  const b = engine.search('fenB', { depth: 10, timeoutMs: 5000, token: tokB });
  const bAssert = assert.rejects(b, /cancelled/);
  await new Promise((r) => setTimeout(r, 30)); // A active, B queued
  engine.stop(tokB); // B superseded before starting (analysis path)
  const c = engine.search('fenC', { depth: 10, timeoutMs: 5000, token: tokC });
  workers[0].onmessage({ data: 'bestmove e2e4' }); // finish A
  assert.equal((await a).bestmove, 'e2e4');
  await bAssert;
  await new Promise((r) => setTimeout(r, 30)); // C starts
  assert.ok(!workers[0].sent.some((cmd) => cmd.includes('fenB')));
  assert.ok(workers[0].sent.some((cmd) => cmd.includes('fenC')));
  workers[0].onmessage({ data: 'bestmove d2d4' }); // finish C
  assert.equal((await c).bestmove, 'd2d4');
});

test('uciok without readyok does not reset restart budget', async () => {
  const { engine, workers } = makeEngine(['never-ready']);
  engine.restartCount = 3;
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(engine.restartCount, 3); // partial startup is not usable
  assert.ok(workers[0].sent.includes('isready'));
});
