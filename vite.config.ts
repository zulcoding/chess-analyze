import { defineConfig } from 'vitest/config';

export default defineConfig({
  build: {
    outDir: 'dist',
    rollupOptions: {
      // chess.js stays a static vendored asset (see THIRD_PARTY_LICENSES.md);
      // Stockfish WASM/worker files are copied from public/ untouched.
      external: ['/vendor/chess.js'],
    },
  },
  test: { include: ['test/*.test.ts'] },
});
