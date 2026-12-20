import { test } from 'vitest';
import assert from 'node:assert';
import { winPercent, scoreToWhiteCp, moveAccuracy, gameAccuracy, classify, validateReviewCache } from '../src/chess-math';
import { Chess } from '../public/vendor/chess.js';

test('winPercent monotonic and bounded', () => {
  assert.equal(Math.round(winPercent(0)), 50);
  assert.ok(winPercent(300) > 70 && winPercent(300) < 80);
  assert.ok(winPercent(-300) < 30);
  assert.ok(winPercent(10000) <= 100 && winPercent(-10000) >= 0);
});

test('scoreToWhiteCp flips for black, mate handling', () => {
  assert.equal(scoreToWhiteCp({ cp: 120 }, 'w'), 120);
  assert.equal(scoreToWhiteCp({ cp: 120 }, 'b'), -120);
  assert.ok(scoreToWhiteCp({ mate: 3 }, 'w') > 1000);
  assert.ok(scoreToWhiteCp({ mate: 3 }, 'b') < -1000);
  assert.ok(scoreToWhiteCp({ mate: 0 }, 'w') < -1000);
});

test('moveAccuracy: no loss ~100, big loss low', () => {
  assert.ok(moveAccuracy(50, 50) > 99);
  assert.ok(moveAccuracy(80, 30) < 20);
  assert.ok(moveAccuracy(50, 60) > 99); // improvement capped
});

test('gameAccuracy per color', () => {
  const moves = [
    { color: 'w', winBefore: 50, winAfter: 50 },
    { color: 'b', winBefore: 50, winAfter: 20 },
    { color: 'w', winBefore: 60, winAfter: 58 },
    { color: 'b', winBefore: 40, winAfter: 40 },
  ];
  const acc = gameAccuracy([], moves);
  assert.ok(acc.w > 90);
  assert.ok(acc.b < acc.w && acc.b > 40);
});

test('classify labels', () => {
  assert.equal(classify({ loss: 0, isBest: true }), 'best');
  assert.equal(classify({ loss: 0.5, isBest: false, sacrifice: 3, winAfter: 60 }), 'brilliant');
  assert.equal(classify({ loss: 1, isBest: true, gapToSecond: 20, winBefore: 60 }), 'great');
  assert.equal(classify({ loss: 1, isBest: false }), 'excellent');
  assert.equal(classify({ loss: 2, isBest: false }), 'good'); // phase2 tighter bands
  assert.equal(classify({ loss: 5, isBest: false }), 'inaccuracy');
  assert.equal(classify({ loss: 8, isBest: false }), 'inaccuracy');
  assert.equal(classify({ loss: 15, isBest: false }), 'mistake');
  assert.equal(classify({ loss: 35, isBest: false }), 'blunder');
  assert.equal(classify({ loss: 1, isBest: false, isBook: true }), 'book');
  assert.equal(classify({ loss: 25, isBest: false, mateBefore: true, mateAfter: false }), 'miss');
  assert.equal(classify({ loss: 16, isBest: false, winBefore: 95, winAfter: 79 }), 'miss');
});

test('PGN parsing via chess.js (Opera game fragment)', () => {
  const chess = new Chess();
  chess.loadPgn('1. e4 e5 2. Nf3 d6 3. d4 Bg4 4. dxe5 Bxf3 5. Qxf3 dxe5 6. Bc4 Nf6 7. Qb3 Qe7 8. Nc3 c6 9. Bg5 b5 10. Nxb5 cxb5 11. Bxb5+ Nbd7 12. O-O-O Rd8 13. Rxd7 Rxd7 14. Rd1 Qe6 15. Bxd7+ Nxd7 16. Qb8+ Nxb8 17. Rd8# 1-0');
  const hist = chess.history({ verbose: true });
  assert.equal(hist.length, 33);
  assert.equal(hist[32].san, 'Rd8#');
  assert.ok(chess.isCheckmate());
});

test('validateReviewCache rejects identity/shape mismatch', () => {
  const review = { positions: [{ whiteCp: 0 }, { whiteCp: 10 }], labels: ['best'], accuracy: { w: 90, b: 80 } };
  const good = { v: 4, pgnHash: 'abc', depth: 15, review };
  assert.equal(validateReviewCache(good, { pgnHash: 'abc', depth: 15, moves: 1 }), review);
  assert.equal(validateReviewCache(good, { pgnHash: 'xyz', depth: 15, moves: 1 }), null);
  assert.equal(validateReviewCache(good, { pgnHash: 'abc', depth: 14, moves: 1 }), null);
  assert.equal(validateReviewCache(good, { pgnHash: 'abc', depth: 15, moves: 2 }), null);
  assert.equal(validateReviewCache({ v: 2, pgnHash: 'abc', depth: 15, review }, { pgnHash: 'abc', depth: 15, moves: 1 }), null);
  assert.equal(validateReviewCache(null, { pgnHash: 'abc', depth: 15, moves: 1 }), null);
});
