import { test } from 'vitest';
import assert from 'node:assert';
import { gameAccuracy, moveAccuracy, classify, winPercent } from '../src/chess-math';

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

// Frozen reference vector (Dot R1 P2): exact expected before/after values for
// the fixture above, so any formula/weight/band change that moves calibration
// fails here instead of drifting silently. "Before" = phase-1 unweighted
// mean+harmonic blend on the same moves; "after" = phase-2 volatility
// weighting. Bounds: game accuracy is rounded to 0.1, so ±0.1; win%/move
// accuracy ±0.01. This pins regression on a synthetic fixture — it does not
// by itself prove parity with any external reference (see docs/accuracy.md).
const FROZEN = {
  phase1: { w: 69.9, b: 64.4 },
  phase2: { w: 66.0, b: 60.2 },
  delta: { w: 3.9, b: 4.2 }, // phase1 - phase2, volatility pulls down
  winPercent: { cp: [-1500, -300, 0, 300, 1500], expected: [0.40, 24.89, 50, 75.11, 99.60] },
  moveAccuracy: { loss: [0, 1, 4, 8, 18, 50], expected: [100, 95.60, 83.51, 69.66, 43.95, 8.53] },
};

test('golden frozen vector: before/after game accuracy within bounds', () => {
  const after = gameAccuracy(whiteWin, moves);
  for (const color of ['w', 'b']) {
    const accs = moves.filter((m) => m.color === color).map((m) => moveAccuracy(m.winBefore, m.winAfter));
    const mean = accs.reduce((a, b) => a + b, 0) / accs.length;
    const harmonic = accs.length / accs.reduce((s, a) => s + 1 / Math.max(1, a), 0);
    const before = (mean + harmonic) / 2;
    assert.ok(Math.abs(before - FROZEN.phase1[color]) <= 0.1,
      `${color} phase1 ${before.toFixed(3)} vs frozen ${FROZEN.phase1[color]} ±0.1`);
    assert.ok(Math.abs(after[color] - FROZEN.phase2[color]) <= 0.1,
      `${color} phase2 ${after[color]} vs frozen ${FROZEN.phase2[color]} ±0.1`);
    assert.ok(Math.abs((before - after[color]) - FROZEN.delta[color]) <= 0.1,
      `${color} delta ${(before - after[color]).toFixed(3)} vs frozen ${FROZEN.delta[color]} ±0.1`);
  }
});

test('golden frozen vector: win% and move-accuracy curves within bounds', () => {
  FROZEN.winPercent.cp.forEach((cp, i) => {
    assert.ok(Math.abs(winPercent(cp) - FROZEN.winPercent.expected[i]) <= 0.01,
      `winPercent(${cp})=${winPercent(cp)} vs ${FROZEN.winPercent.expected[i]} ±0.01`);
  });
  FROZEN.moveAccuracy.loss.forEach((loss, i) => {
    const acc = moveAccuracy(50, 50 - loss);
    assert.ok(Math.abs(acc - FROZEN.moveAccuracy.expected[i]) <= 0.01,
      `moveAccuracy(loss=${loss})=${acc} vs ${FROZEN.moveAccuracy.expected[i]} ±0.01`);
  });
});
