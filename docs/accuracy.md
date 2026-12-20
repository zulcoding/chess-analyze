# Accuracy calibration (phase 2)

Formulas follow Lichess's open accuracy model:

- **Win%** from centipawns: `50 + 50 * (2 / (1 + exp(-0.00368208 * cp)) - 1)`,
  cp clamped to ±1500 (mate mapped near the clamp).
- **Move accuracy**: `103.1668 * exp(-0.04354 * win%Loss) - 3.1669`,
  clamped 0–100.
- **Game accuracy** per color: mean of (a) volatility-weighted mean of move
  accuracies — weight = std-dev of White win% in a sliding window
  (`clamp(ceil(plies/10), 2, 8)`, weight clamped 0.5–12) — and (b) harmonic
  mean. Phase 1 used an unweighted mean instead of (a).

Why: on the k1r4 golden game (Francisco1962 vs k1r4, rapid 2026-12-19)
phase 1 read 89.6/85.1 vs a depth-15 reference's 84.4/82.8 (+5.2/+2.3,
generous; Best count inflated, Book undercounted). Phase 2 changes, all
pinned by `test/accuracy-golden.test.ts`:

1. Volatility weighting (above) — mistakes in sharp positions count more.
2. `Best` only when the played move is the engine top move (already true in
   late phase 1; now golden-pinned).
3. Tighter label bands: Excellent ≤1 win% loss (was 2), Good ≤4 (was 5),
   Inaccuracy ≤8 (was 9); Mistake ≤18, else Blunder.
4. Larger opening-book prefix list; default review depth 15.
5. Review cache bumped to v4 so stale phase-1 accuracies never render.

Exact parity with Chess.com Game Review is not claimed (different engine
depth/time and proprietary classification); target is closer to the
reference, documented and regression-pinned.
