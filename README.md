# Chess Analyze

Live: https://chess.rizeva.my.id

Free Stockfish game review in the browser — import PGN / Chess.com / Lichess,
get accuracy, move labels (brilliant → blunder), eval graph, best-move arrows,
retry-mistakes puzzles, a live analysis board, and play vs a Stockfish bot.

Everything runs on the visitor's device: Stockfish 19 lite WASM
([stockfish.js](https://github.com/nmrugg/stockfish.js), GPL-3.0) in a Web
Worker, multi-threaded when the page is cross-origin isolated
(COOP/COEP headers), single-threaded fallback otherwise. The server is a
tiny static file server — near-zero CPU, games are never uploaded.
Chess.com/Lichess import uses their public APIs (no passwords) through a
small same-origin proxy endpoint (`/api/games`) to avoid CORS/COEP/User-Agent
quirks; only the public username is sent.

## Run

```bash
npm ci && npm run build       # Vite + TypeScript -> dist/
node server/server.cjs        # serves dist/ at http://127.0.0.1:8145 (fails fast if dist/ build is missing/incomplete)
npm test                      # vitest (classification / accuracy / PGN / server)
node test/browser-fixture.mjs # real tab/chip click wiring (needs Chrome)
```

## Layout (phase 2)

TypeScript sources in `src/` (app, engine worker wrapper, chess-math,
replay-guards), bundled by Vite; `public/engine` (Stockfish WASM) and
`public/vendor` (chess.js) ship unmodified. Accuracy calibration:
[docs/accuracy.md](docs/accuracy.md). Licenses: GPL-3.0-or-later for this
project, [THIRD_PARTY_LICENSES.md](THIRD_PARTY_LICENSES.md) for components.

## Notes

- Engine files in `public/engine/` are the unmodified `stockfish` npm
  package 19.0.2 lite builds (~1.7 MB each). GPL-3.0 license text ships in
  `public/engine/STOCKFISH-COPYING.txt`; corresponding source is at
  https://github.com/nmrugg/stockfish.js and https://github.com/official-stockfish/Stockfish.
- `public/vendor/chess.js` is chess.js 1.4.0 (BSD-2-Clause, license alongside).
- Accuracy uses Lichess's open win%/accuracy formulas; labels are heuristics
  on win% loss. Full NNUE (~94 MB) is intentionally not shipped; lite is far
  stronger than any human and loads instantly.
- Reviews are cached in the browser's localStorage.

## Existing open-source alternatives (researched 2026-12-20)

- [jupiutrera/open-chess](https://github.com/jupiutrera/open-chess) (GPL-3.0) —
  full training app: review, bots, 104k puzzles, lessons, Android.
- [rookahead/rookahead](https://github.com/rookahead/rookahead) (GPL-3.0) —
  polished review-focused app, Stockfish 19 multi-thread, lite/full NNUE.
- This project is a lean own implementation reusing only the engine and
  chess.js libraries, for a small self-hosted footprint.
