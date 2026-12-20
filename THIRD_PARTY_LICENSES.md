# Third-party licenses

Chess Analyze itself is licensed under GPL-3.0-or-later (see `LICENSE`).

| Component | Where | License | Source |
|---|---|---|---|
| Stockfish 19 lite (WASM builds, unmodified) | `public/engine/` | GPL-3.0 (text: `public/engine/STOCKFISH-COPYING.txt`) | https://github.com/nmrugg/stockfish.js · https://github.com/official-stockfish/Stockfish |
| chess.js (vendored, unmodified) | `public/vendor/chess.js` | BSD-2-Clause (text: `public/vendor/chess.js-LICENSE.txt`) | https://github.com/jhlywa/chess.js |
| Chessground 10.5.0 incl. cburnett SVG piece set (npm dependency, bundled) | `node_modules/@lichess-org/chessground` → `dist/assets/` | GPL-3.0-or-later (compatible with this project's GPL-3.0-or-later) | https://github.com/lichess-org/chessground |
| Vite, TypeScript, Vitest, puppeteer-core (dev/build only, not shipped) | `devDependencies` | MIT / Apache-2.0 | respective npm packages |

No NNUE network files beyond the lite engine's embedded net are shipped;
deploy footprint stays the lite WASM builds only.
