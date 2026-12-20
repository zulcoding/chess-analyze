# Contributing

- One task per PR, branched from `main`. No direct pushes to `main`.
- Include evidence in the PR: tests run, screenshots for UI changes
  (desktop + mobile), exact head SHA.
- Review gate: independent review score >= 95/100, max 5 review/fix turns,
  CI green on the exact head before merge.
- Engine files in `public/engine/` are unmodified upstream builds; do not
  edit them. Update via the `stockfish` npm package and note the version.
- GPL-3.0: contributions are licensed under GPL-3.0 (see LICENSE).
