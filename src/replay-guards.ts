// Replay (Review tab) guards, kept DOM-free so node --test can exercise the
// exact runtime logic app.js wires to the thumb row and the moves sheet.
//
// The board controls live outside the tab panes, so without these guards
// autoplay could be (re)started from Analysis/Play and its timer would keep
// advancing the review game, clearing the active board's selection. Likewise
// the moves sheet could be collapsed while a retry puzzle owns the board,
// hiding its instructions and Skip/Quit buttons.

export function canUseReplayControls(tab) {
  return tab === 'review';
}

export function canCollapseMovesSheet(retryActive) {
  return !retryActive;
}

// Autoplay controller with injectable timers. `canRun()` is re-checked on
// every tick, so a timer that outlives a tab switch (or a retry starting)
// stops itself instead of disturbing the now-active board.
export function createReplayAutoplay({
  canRun,
  advance,
  onStateChange = () => {},
  intervalMs = 900,
  setIntervalFn = (fn, ms) => setInterval(fn, ms),
  clearIntervalFn = (id) => clearInterval(id),
}: any) {
  let timer = null;

  function stop() {
    if (timer === null) return false;
    clearIntervalFn(timer);
    timer = null;
    onStateChange(false);
    return true;
  }

  function tick() {
    if (!canRun()) { stop(); return false; }
    advance();
    if (!canRun()) stop(); // reached the last ply (or state changed)
    return true;
  }

  function toggle() {
    if (timer !== null) { stop(); return false; }
    if (!canRun()) return false;
    timer = setIntervalFn(tick, intervalMs);
    onStateChange(true);
    return true;
  }

  return { toggle, stop, tick, isRunning: () => timer !== null };
}
