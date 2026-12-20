import { test } from 'vitest';
import assert from 'node:assert';
import { legalDests, arrowShapes, badgeShape, BOARD_BRUSHES } from '../src/board';

test('legalDests groups by origin, dedupes destinations', () => {
  const dests = legalDests([
    { from: 'e2', to: 'e3' }, { from: 'e2', to: 'e4' },
    { from: 'e2', to: 'e4' }, { from: 'g1', to: 'f3' },
  ]);
  assert.deepEqual(dests.get('e2'), ['e3', 'e4']);
  assert.deepEqual(dests.get('g1'), ['f3']);
  assert.equal(dests.size, 2);
});

test('arrowShapes drops degenerate arrows, keeps brushes', () => {
  assert.deepEqual(
    arrowShapes([{ from: 'e2', to: 'e4', brush: 'green' }, { from: 'a1', to: 'a1', brush: 'red' }]),
    [{ orig: 'e2', dest: 'e4', brush: 'green' }]);
  for (const b of ['green', 'red', 'grey']) assert.ok(BOARD_BRUSHES[b].color);
});

test('badgeShape pins icon+color to square, escapes text', () => {
  const s = badgeShape('d8', '!!', '#26c2a3');
  assert.equal(s.orig, 'd8');
  assert.match(s.customSvg.html, /#26c2a3/);
  assert.match(s.customSvg.html, />!!</);
  assert.ok(!badgeShape('a1', '<x>', '#000').customSvg.html.includes('<x>'));
});
