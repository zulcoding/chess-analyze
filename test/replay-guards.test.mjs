import { test } from 'node:test';
import assert from 'node:assert';
import {
  canUseReplayControls,
  canCollapseMovesSheet,
  createReplayAutoplay,
} from '../public/js/replay-guards.js';

// Runtime regression for Dot R1 P2/P3 on PR #2: the autoplay controller
// app.js actually uses, driven with fake timers. advance() mirrors
// goToPly(), which clears the board selection — the exact disturbance a
// stray review clock caused on the Analysis/Play board.
function harness() {
  const state = { tab: 'review', ply: 0, moves: 3, retry: false, selected: null };
  let timerFn = null;
  let timersCreated = 0;
  const playingStates = [];
  const autoplay = createReplayAutoplay({
    canRun: () => canUseReplayControls(state.tab) && !state.retry && state.ply < state.moves,
    advance: () => { state.ply++; state.selected = null; },
    onStateChange: (playing) => playingStates.push(playing),
    setIntervalFn: (fn) => { timersCreated++; timerFn = fn; return timersCreated; },
    clearIntervalFn: () => { timerFn = null; },
  });
  return {
    state, autoplay, playingStates,
    tick: () => timerFn?.(),
    rawTick: () => timerFn,
    timersCreated: () => timersCreated,
    hasTimer: () => timerFn !== null,
  };
}

test('replay controls are Review-only', () => {
  assert.equal(canUseReplayControls('review'), true);
  assert.equal(canUseReplayControls('analysis'), false);
  assert.equal(canUseReplayControls('play'), false);
});

test('autoplay advances in Review and stops itself at the last ply', () => {
  const h = harness();
  assert.equal(h.autoplay.toggle(), true);
  assert.equal(h.autoplay.isRunning(), true);
  h.tick(); assert.equal(h.state.ply, 1);
  h.tick(); assert.equal(h.state.ply, 2);
  h.tick(); assert.equal(h.state.ply, 3);
  assert.equal(h.autoplay.isRunning(), false);
  assert.equal(h.hasTimer(), false);
  assert.deepEqual(h.playingStates, [true, false]);
});

test('autoplay cannot be restarted from Analysis or Play', () => {
  for (const tab of ['analysis', 'play']) {
    const h = harness();
    h.state.tab = tab;
    assert.equal(h.autoplay.toggle(), false, tab);
    assert.equal(h.autoplay.isRunning(), false, tab);
    assert.equal(h.timersCreated(), 0, tab);
    assert.equal(h.state.ply, 0, tab);
  }
});

test('stale review clock does not clear an Analysis selection', () => {
  const h = harness();
  h.autoplay.toggle();
  h.tick();
  assert.equal(h.state.ply, 1);
  // User switches to Analysis (tab handler stops autoplay, but even if a
  // tick was already queued it must not fire) and selects a piece.
  h.state.tab = 'analysis';
  h.state.selected = 'e2';
  const staleTick = h.rawTick(); // callback already queued before the switch
  staleTick();
  assert.equal(h.state.ply, 1, 'review ply must not advance from Analysis');
  assert.equal(h.state.selected, 'e2', 'Analysis selection must survive the review clock');
  assert.equal(h.autoplay.isRunning(), false);
  assert.equal(h.hasTimer(), false);
});

test('autoplay cannot start or tick while a retry owns the board', () => {
  const h = harness();
  h.state.retry = true;
  assert.equal(h.autoplay.toggle(), false);
  assert.equal(h.timersCreated(), 0);

  const h2 = harness();
  h2.autoplay.toggle();
  h2.state.retry = true;
  h2.state.selected = 'g1';
  h2.tick();
  assert.equal(h2.state.ply, 0);
  assert.equal(h2.state.selected, 'g1');
  assert.equal(h2.autoplay.isRunning(), false);
});

test('toggle while running pauses', () => {
  const h = harness();
  h.autoplay.toggle();
  assert.equal(h.autoplay.toggle(), false);
  assert.equal(h.autoplay.isRunning(), false);
  assert.equal(h.hasTimer(), false);
  assert.deepEqual(h.playingStates, [true, false]);
});

test('moves sheet cannot collapse while retry is active', () => {
  assert.equal(canCollapseMovesSheet(true), false);
  assert.equal(canCollapseMovesSheet(false), true);
});
