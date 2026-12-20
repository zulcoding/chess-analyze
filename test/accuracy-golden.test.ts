import { test } from 'vitest';
import assert from 'node:assert';
import { gameAccuracy, moveAccuracy, classify } from '../src/chess-math';

// Golden fixture: synthetic win% series shaped like the k1r4 reference game
// (quiet opening, sharp middlegame with two blunders per side, conversion).
// Phase 1 (unweighted mean+harmonic) read +5.2/+2.3 generous vs the
// depth-15 reference; volatility weighting must read lower on the same
// moves, and Best must require the engine top move.
const whiteWin = [50,54,50,55,51,56,52,57,53,58,54,59,55,38,55,40,58,42,60,45,62,47,64,50,66,52,68,55,70,58,72,60,74,63,76,66,78,69,80,72,82,75,84,78,86,81,88,84,90,87,92,95];
const moves = whiteWin.slice(0, -1).map((w, i) => {
  const color = i % 2 === 0 ? 'w' : 'b';
  const before = color === 'w' ? w : 100 - w;
  const after = color === 'w' ? whiteWin[i + 1] : 100 - whiteWin[i + 1];
  return { color, winBefore: before, winAfter: after };
});

test('golden: volatility-weighted accuracy below unweighted blend', () => {
  const acc = gameAccuracy(whiteWin, moves);
  for (const color of ['w', 'b']) {
    const accs = moves.filter((m) => m.color === color).map((m) => moveAccuracy(m.winBefore, m.winAfter));
    const mean = accs.reduce((a, b) => a + b, 0) / accs.length;
    const harmonic = accs.length / accs.reduce((s, a) => s + 1 / Math.max(1, a), 0);
    const phase1 = (mean + harmonic) / 2;
    assert.ok(acc[color] < phase1, `${color}: ${acc[color]} !< phase1 ${phase1.toFixed(1)}`);
    assert.ok(acc[color] > 50 && acc[color] < 97, `${color} in sane range: ${acc[color]}`);
  }
});

test('golden: quiet perfect game stays ~100, null series still works', () => {
  const quiet = Array.from({ length: 21 }, (_, i) => 50 + (i % 2));
  const qm = quiet.slice(0, -1).map((w, i) => ({ color: i % 2 ? 'b' : 'w', winBefore: 50, winAfter: 50 }));
  assert.ok(gameAccuracy(quiet, qm).w > 99);
  assert.ok(gameAccuracy(null, qm).b > 99);
});

test('golden: Best only for engine top move, tighter bands', () => {
  assert.equal(classify({ loss: 0.2, isBest: false }), 'excellent');
  assert.equal(classify({ loss: 0.2, isBest: true }), 'best');
  assert.equal(classify({ loss: 3, isBest: false }), 'good');
  assert.equal(classify({ loss: 6, isBest: false }), 'inaccuracy');
});
