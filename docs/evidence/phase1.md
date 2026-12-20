# Phase 1 evidence

Live: https://chess.rizeva.my.id (Oracle static + NPM, COOP/COEP verified)

## Verification (2026-12-20)
- Unit + server tests: `node --test test/*.test.mjs` (win%/accuracy/classify/
  cache validation, server 400-on-bad-encoding + health, traversal, proxy
  validation, COOP/COEP headers).
- Headless e2e (local identical build): Stockfish multi-thread
  crossOriginIsolated, Opera Game review, analysis MultiPV lines, bot reply,
  desktop + mobile screenshots, no console errors.
- Import e2e: Chess.com hikaru 20 games, Lichess DrNykterstein 20 games.
- k1r4 latest rapid game vs chessaccuracy.pages.dev (D15): reference
  White 84.4 / k1r4 82.8; ours higher by ~2-5 points (known calibration gap).

## Review history
- Dot round 1 @ 9ee8790d7ce5dc0fdce2683c72f0a420dd05186f: 64/100, six P2
  (stale review publish, worker failure/timeout, takeback race, retry
  navigation coherence, cache identity/storage, server bad-encoding 400).
  Fixes in the following commit on feat/phase1-app; exact head + CI in PR.
- Dot round 2 @45a912e: 72/100 (4 P2 + 2 P3). Fixes next commit: cancel
  rechecked after await + before publish/cache, progress writes guarded;
  retry attempt ownership + engine-error controls; bot retryable error;
  redirect validated before following (manual, injected-fetch tests);
  no-WebCrypto disables persisted cache; Engine extracted to
  public/js/engine.js with fake-worker tests (timeout/cancel/error/restart).
  Tests 17/17, e2e rerun OK.
- Dot round 3 @8504374: 86/100 (2 P2 + 1 P3). Fixes next commit: request-local
  cancel tokens (queued cancel never starts, active other owner untouched,
  fake-worker A/B test), retry credit idempotent per puzzle + board locked
  after verdict, bounded worker restart with backoff (max 5), ready
  rejection handled. Tests 19/19.
- Dot round 4 @b537a54: 89/100 (1 P2 + 1 P3). Fixes next commit: analysis
  stores and cancels obsolete token on every new position/MultiPV change
  (A/B/C regression test), readyok required before usable/restart-budget
  reset (partial-startup fake-worker test). Tests 21/21.
