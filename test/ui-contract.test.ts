import { test } from 'vitest';
import assert from 'node:assert';
import { readFileSync } from 'node:fs';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const css = readFileSync(new URL('../src/app.css', import.meta.url), 'utf8');
const app = readFileSync(new URL('../src/app.ts', import.meta.url), 'utf8');

// Every Phase 1 element id app.js depends on must survive the restyle once.
const PHASE1_IDS = [
  'engine-status', 'player-top', 'player-bottom', 'eval-bar', 'eval-fill',
  'eval-text', 'board', 'btn-start', 'btn-prev', 'btn-next', 'btn-end',
  'btn-flip', 'chk-arrow', 'eval-graph', 'tab-review', 'tab-analysis',
  'tab-play', 'import-user', 'import-source', 'btn-fetch-games', 'game-list',
  'pgn-input', 'pgn-file', 'btn-sample', 'review-depth', 'btn-review',
  'btn-cancel', 'review-progress', 'progress-fill', 'progress-text',
  'import-error', 'summary-card', 'summary', 'btn-retry', 'btn-to-analysis',
  'retry-box', 'move-detail', 'move-list', 'fen-input', 'btn-load-fen',
  'btn-reset-analysis', 'analysis-multipv', 'btn-undo-analysis',
  'btn-copy-fen', 'analysis-lines', 'bot-level', 'bot-color', 'btn-new-bot',
  'btn-takeback', 'btn-resign', 'bot-status', 'btn-review-bot',
  'promo-modal', 'promo-choices',
];

test('all Phase 1 ids present exactly once', () => {
  for (const id of PHASE1_IDS) {
    const hits = html.split(`id="${id}"`).length - 1;
    assert.equal(hits, 1, `id ${id} found ${hits} times`);
  }
});

test('Gambit thumb row: First/Prev/Play/Next/Flip, Next highlighted', () => {
  for (const id of ['btn-start', 'btn-prev', 'btn-play', 'btn-next', 'btn-flip']) {
    assert.ok(html.includes(`id="${id}"`), id);
  }
  assert.match(html, /id="btn-next" class="thumb next"/);
  assert.match(css, /\.board-controls \.thumb\.next\{background:var\(--accent\)/);
  assert.match(app, /function togglePlay\(\)/);
  assert.match(app, /function stopPlay\(\)/);
});

test('replay controls restricted to Review; sheet stays open during retry', () => {
  // Runtime behavior is covered in replay-guards.test.mjs; here we pin the
  // wiring so the guards cannot be silently unwired from the UI.
  assert.match(app, /from '\.\/replay-guards'/);
  assert.match(app, /createReplayAutoplay\(\{/);
  assert.match(app, /canRun: \(\) => canUseReplayControls\(state\.tab\)/);
  assert.match(app, /function syncReplayControls\(\)/);
  assert.match(app, /REPLAY_CONTROL_IDS = \['btn-start', 'btn-prev', 'btn-play', 'btn-next', 'btn-end'\]/);
  assert.match(app, /if \(!expanded && !canCollapseMovesSheet\(!!state\.retry\)\) expanded = true;/);
  assert.match(css, /\.board-controls \.thumb\.next:disabled\{/);
});

test('import sheet: source chips, username/PGN tabs, depth, big Review', () => {
  assert.match(html, /class="source-chip active" data-source="chesscom"/);
  assert.match(html, /class="source-chip" data-source="lichess"/);
  assert.ok(html.includes('id="import-tab-pgn"'));
  assert.ok(html.includes('id="import-pgn-panel" hidden'));
  assert.match(html, /id="btn-review" class="primary big"/);
  // Chips mirror the hidden select fetchGames() reads.
  assert.match(app, /wireChips\('\.source-chip', 'import-source', 'source'\)/);
});

test('moves & summary bottom sheet expands/collapses', () => {
  assert.ok(html.includes('id="moves-sheet"'));
  assert.match(html, /id="sheet-toggle" aria-expanded="true"/);
  assert.match(css, /\.sheet\.collapsed #sheet-body\{display:none\}/);
  assert.match(app, /function setSheetExpanded\(expanded\)/);
  // Summary lives inside the sheet, after the toggle.
  assert.ok(html.indexOf('id="sheet-toggle"') < html.indexOf('id="summary-card"'));
});

test('accuracy chips always rendered for both players', () => {
  assert.match(app, /acc-chip/);
  assert.match(app, /—% acc|value\} acc/);
});

test('eval graph: classification dots for every label plus cursor', () => {
  assert.match(app, /state\.review\.labels\.map/);
  assert.ok(!app.includes("['blunder', 'mistake', 'miss', 'brilliant'].includes(label)"));
  assert.match(app, /curPtX/);
});

test('charcoal + one muted green accent, mobile board full width, controls pinned', () => {
  assert.match(css, /--bg:#17181a/);
  assert.match(css, /--accent:#7da05c/);
  assert.match(css, /\.board-wrap\{gap:0;width:100vw\}/);
  assert.match(css, /\.board-controls\{position:fixed/);
});

test('bot strengths keep every Phase 1 level as chips', () => {
  for (const level of ['skill:0', 'skill:3', 'skill:6', 'elo:1600', 'elo:2000', 'elo:2400', 'full']) {
    assert.ok(html.includes(`data-level="${level}"`), level);
    assert.ok(html.includes(`value="${level}"`), level);
  }
  assert.match(app, /wireChips\('\.strength-chip', 'bot-level', 'level'\)/);
  assert.match(app, /wireChips\('\.color-chip', 'bot-color', 'color'\)/);
});

test('chessground SVG board wired, unicode pieces gone from board', () => {
  assert.match(app, /from '@lichess-org\/chessground'/);
  assert.match(app, /chessground\.cburnett\.css/);
  assert.match(app, /movable: \{/);
  assert.match(app, /autoShapes: boardShapes/);
  assert.ok(!app.includes("k: '♚'"), 'unicode piece map must be gone');
  assert.match(css, /#board cg-board\{/);
  assert.match(css, /\.board-wrap\{gap:0;width:100vw\}/);
});

test('mobile import popup bottom-sheet, desktop inline', () => {
  for (const id of ['btn-import-open','import-backdrop','import-card','btn-import-close']) assert.ok(html.includes(`id="${id}"`), id);
  assert.ok(!/id="import-card"[^>]*role="dialog"/.test(html), 'desktop inline card must not carry dialog role');
  assert.match(app, /setAttribute\('role', 'dialog'\)/);
  assert.match(app, /removeAttribute\('aria-modal'\)/);
  assert.match(app, /if \(isImportOpen\(\)\) return; \/\/ modal sheet/);
  assert.match(app, /el\.inert = true/);
  assert.match(css, /#btn-import-open,#btn-import-close\{display:none\}/);
  assert.match(css, /body\.import-open \.import-card\{transform:none/);
  // First-viewport trigger: above the board, Review tab only, so short
  // phones never hide it below the fold / under the fixed bars.
  assert.ok(html.indexOf('id="btn-import-open"') < html.indexOf('id="player-top"'),
    'import trigger must sit above the board');
  assert.ok(html.includes('<body data-tab="review">'));
  assert.match(css, /body\[data-tab="review"\] #btn-import-open\{display:block/);
  assert.match(app, /document\.body\.dataset\.tab = state\.tab/);
  assert.match(app, /function openImport\(\)/);
  assert.match(app, /e\.key === 'Escape'/);
  assert.match(app, /importMq\.addEventListener/);
});

test('import sheet is keyboard-safe (visual viewport, sticky actions)', () => {
  // Android Chrome: layout viewport resizes with the keyboard.
  assert.ok(html.includes('interactive-widget=resizes-content'));
  // Overlay keyboards: sheet lifts by the visual-viewport inset and caps
  // its height to the visual viewport, scrolling internally.
  assert.match(app, /window\.visualViewport\?\.addEventListener\('resize', syncImportViewport\)/);
  assert.match(app, /--import-kb-inset/);
  assert.match(app, /scrollIntoView\(\{ block: 'nearest' \}\)/);
  assert.match(css, /bottom:var\(--import-kb-inset,0px\)/);
  assert.match(css, /max-height:min\(88dvh,calc\(var\(--import-vv-height,100dvh\) - 8px\)\)/);
  assert.match(css, /\.import-actions\{position:sticky/);
  assert.match(css, /body\.import-keyboard \.import-card \.sheet-grab\{display:none\}/);
  assert.ok(html.includes('class="row import-actions"'));
});
