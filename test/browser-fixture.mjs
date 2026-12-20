// Browser fixture (P3 residual): real tab/chip click wiring against the
// built app served by server/server.cjs. Needs a Chrome/Chromium binary:
// CHROME_PATH env, else common locations. Exits 2 with a clear message when
// no browser is available (CI provides one via setup-chrome).
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import puppeteer from 'puppeteer-core';

const candidates = [process.env.CHROME_PATH, '/usr/bin/chromium', '/usr/bin/chromium-browser',
  '/usr/bin/google-chrome', process.env.HOME + '/.cache/ms-playwright/chromium_headless_shell-1259/chrome-headless-shell-linux64/chrome-headless-shell'].filter(Boolean);
const exe = candidates.find((c) => existsSync(c));
if (!exe) { console.error('browser-fixture: no Chrome/Chromium found (set CHROME_PATH)'); process.exit(2); }

const PORT = 18146;
const server = spawn('node', ['server/server.cjs'], { env: { ...process.env, CHESS_PORT: String(PORT) } });
const fail = (msg) => { console.error('browser-fixture FAIL:', msg); server.kill(); process.exit(1); };
try {
  for (let i = 0; ; i++) {
    try { if ((await fetch(`http://127.0.0.1:${PORT}/healthz`)).ok) break; } catch {}
    if (i > 50) fail('server did not start');
    await new Promise((r) => setTimeout(r, 200));
  }
  const browser = await puppeteer.launch({ executablePath: exe, args: ['--no-sandbox'] });
  const page = await browser.newPage();
  await page.setViewport({ width: 390, height: 844 });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`http://127.0.0.1:${PORT}/`, { waitUntil: 'networkidle0', timeout: 30000 });

  // Import trigger is in the first viewport without scrolling, above the
  // board and clear of the fixed thumb controls / bottom nav — even on a
  // short 700px phone viewport where it used to hide behind those bars.
  for (const h of [844, 700]) {
    await page.setViewport({ width: 390, height: h });
    await new Promise((r) => setTimeout(r, 250));
    const vis = await page.evaluate(() => {
      const b = document.getElementById('btn-import-open').getBoundingClientRect();
      const board = document.getElementById('board').getBoundingClientRect();
      const ctl = document.querySelector('.board-controls').getBoundingClientRect();
      const nav = document.querySelector('nav').getBoundingClientRect();
      return { top: b.top, bottom: b.bottom, boardTop: board.top, ctlTop: ctl.top, navTop: nav.top, scrollY, innerH: innerHeight };
    });
    if (!(vis.scrollY === 0 && vis.top >= 0 && vis.bottom <= vis.boardTop && vis.bottom < vis.ctlTop && vis.bottom < vis.navTop && vis.bottom <= vis.innerH))
      fail(`import trigger not first-viewport visible at height ${h}: ${JSON.stringify(vis)}`);
  }
  await page.setViewport({ width: 390, height: 844 });
  await new Promise((r) => setTimeout(r, 250));

  // Mobile import popup: closed by default, opens as bottom sheet, Escape closes.
  const closedTransform = await page.$eval('#import-card', (el) => getComputedStyle(el).visibility);
  if (closedTransform !== 'hidden') fail(`import popup not closed by default (${closedTransform})`);
  await page.click('#btn-import-open');
  await new Promise((r) => setTimeout(r, 350));
  const openState = await page.evaluate(() => ({
    open: document.body.classList.contains('import-open'),
    modal: document.getElementById('import-card').getAttribute('aria-modal'),
    focused: document.activeElement.id,
  }));
  if (!openState.open || openState.modal !== 'true' || openState.focused !== 'import-user')
    fail(`import popup open state ${JSON.stringify(openState)}`);
  // Keyboard clipping regression: with an overlay keyboard the visual
  // viewport shrinks (844 -> 500) while the layout viewport does not.
  // Simulate exactly the custom properties syncImportViewport() sets and
  // require username + Fetch + Review fully inside the visible 500px and
  // actually hit-testable (not covered), then the same under a real
  // layout-viewport resize to 390x500 (resizes-content keyboards).
  const kbVisible = (limit) => page.evaluate((lim) => {
    const out = {};
    for (const id of ['import-user', 'btn-fetch-games', 'btn-review']) {
      const el = document.getElementById(id), b = el.getBoundingClientRect();
      const hit = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2);
      out[id] = { top: b.top, bottom: b.bottom, hit: hit === el || el.contains(hit) };
      out[id].ok = b.top >= 0 && b.bottom <= lim && b.left >= 0 && b.right <= innerWidth && out[id].hit;
    }
    return out;
  }, limit);
  await page.evaluate(() => {
    const root = document.documentElement.style;
    root.setProperty('--import-vv-height', '500px');
    root.setProperty('--import-kb-inset', '344px');
    document.body.classList.add('import-keyboard');
    document.getElementById('import-user').focus();
  });
  await new Promise((r) => setTimeout(r, 350));
  const overlayKb = await kbVisible(500);
  if (!Object.values(overlayKb).every((v) => v.ok))
    fail(`overlay-keyboard sheet clipping ${JSON.stringify(overlayKb)}`);
  await page.evaluate(() => {
    const root = document.documentElement.style;
    root.removeProperty('--import-vv-height');
    root.removeProperty('--import-kb-inset');
    document.body.classList.remove('import-keyboard');
  });
  await page.setViewport({ width: 390, height: 500 });
  await new Promise((r) => setTimeout(r, 350));
  await page.focus('#import-user');
  await new Promise((r) => setTimeout(r, 350));
  const resizedKb = await kbVisible(500);
  if (!Object.values(resizedKb).every((v) => v.ok))
    fail(`resized-keyboard sheet clipping ${JSON.stringify(resizedKb)}`);
  await page.setViewport({ width: 390, height: 844 });
  await new Promise((r) => setTimeout(r, 350));
  await page.keyboard.press('Escape');
  await new Promise((r) => setTimeout(r, 350));
  if (await page.evaluate(() => document.body.classList.contains('import-open')))
    fail('Escape did not close import popup');
  await page.click('#btn-import-open');
  await new Promise((r) => setTimeout(r, 350));

  // Source chip click mirrors into the hidden select fetchGames() reads.
  await page.click('.source-chip[data-source="lichess"]');
  const source = await page.$eval('#import-source', (el) => el.value);
  if (source !== 'lichess') fail(`source chip did not mirror select (got ${source})`);
  await page.click('.source-chip[data-source="chesscom"]');

  // Import tab click shows the PGN panel.
  await page.click('#import-tab-pgn');
  const pgnVisible = await page.$eval('#import-pgn-panel', (el) => !el.hidden);
  if (!pgnVisible) fail('PGN tab did not show panel');

  // Sample game loads PGN; depth select default is 15.
  await page.click('#btn-sample');
  const pgn = await page.$eval('#pgn-input', (el) => el.value);
  if (!pgn.includes('Opera')) fail('sample PGN not loaded');
  const depth = await page.$eval('#review-depth', (el) => el.value);
  if (depth !== '15') fail(`default depth ${depth} !== 15`);

  // Modal sheet: background inert, dialog role only while open, and replay
  // arrow shortcuts with a sheet button focused must not move the board.
  await page.$eval('#btn-import-open', (el) => { el.scrollIntoView(); el.click(); });
  await new Promise((r) => setTimeout(r, 600));
  await page.$eval('#import-tab-pgn', (el) => el.focus());
  const fenSheetBefore = await page.$eval('#board', (el) => el.dataset.fen);
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowLeft');
  await new Promise((r) => setTimeout(r, 300));
  const sheetState = await page.evaluate(() => ({
    fen: document.getElementById('board').dataset.fen,
    role: document.getElementById('import-card').getAttribute('role'),
    boardInert: document.querySelector('.board-col').inert,
    headerInert: document.querySelector('header').inert,
  }));
  if (sheetState.fen !== fenSheetBefore) fail(`arrow keys moved board behind modal sheet: ${fenSheetBefore} -> ${sheetState.fen}`);
  if (sheetState.role !== 'dialog' || !sheetState.boardInert || !sheetState.headerInert)
    fail(`modal sheet state ${JSON.stringify(sheetState)}`);
  // Focus trap recovery: focus forced outside the card, Tab pulls it back in.
  await page.evaluate(() => { document.querySelector('.board-col').inert = false; document.getElementById('btn-next').focus(); });
  await page.keyboard.press('Tab');
  await new Promise((r) => setTimeout(r, 200));
  const recovered = await page.evaluate(() => document.getElementById('import-card').contains(document.activeElement));
  if (!recovered) fail('focus trap did not recover focus into sheet');
  // Resize to desktop while open: sheet closes, dialog semantics removed,
  // inert cleared, card visible inline, focus not lost to body.
  await page.setViewport({ width: 1280, height: 900 });
  await new Promise((r) => setTimeout(r, 400));
  const deskState = await page.evaluate(() => ({
    open: document.body.classList.contains('import-open'),
    role: document.getElementById('import-card').getAttribute('role'),
    modal: document.getElementById('import-card').getAttribute('aria-modal'),
    boardInert: document.querySelector('.board-col').inert,
    cardVisible: getComputedStyle(document.getElementById('import-card')).visibility,
    focused: document.activeElement.id,
  }));
  if (deskState.open || deskState.role !== null || deskState.modal !== null || deskState.boardInert
      || deskState.cardVisible !== 'visible' || deskState.focused !== 'import-card')
    fail(`desktop resize state ${JSON.stringify(deskState)}`);
  await page.setViewport({ width: 390, height: 844 });
  await new Promise((r) => setTimeout(r, 300));

  // Main tabs switch panels (Review/Analysis/Play wiring).
  for (const tab of ['analysis', 'play', 'review']) {
    await page.$eval(`.tab[data-tab="${tab}"]`, (el) => el.click());
    const active = await page.$eval(`#tab-${tab}`, (el) => el.classList.contains('active')); // pane activates
    if (!active) fail(`tab ${tab} did not activate`);
    // Import trigger is Review-only on mobile.
    const trig = await page.$eval('#btn-import-open', (el) => getComputedStyle(el).display);
    if (trig !== (tab === 'review' ? 'block' : 'none'))
      fail(`import trigger display on ${tab} tab: ${trig}`);
  }
  // Strength chip mirrors bot-level select.
  await page.$eval('.tab[data-tab="play"]', (el) => el.click());
  await page.click('.strength-chip[data-level="elo:2000"]');
  const level = await page.$eval('#bot-level', (el) => el.value);
  if (level !== 'elo:2000') fail(`strength chip did not mirror select (got ${level})`);

  // Chessground board: 32 SVG pieces, analysis click e2->e4 moves pawn.
  await page.$eval('.tab[data-tab="analysis"]', (el) => el.click());
  await new Promise((r) => setTimeout(r, 300));
  const pieces = await page.$$eval('#board cg-board piece', (els) => els.length);
  if (pieces !== 32) fail(`expected 32 chessground pieces, got ${pieces}`);
  await page.$eval('#board', (el) => el.scrollIntoView({ block: 'center' }));
  await new Promise((r) => setTimeout(r, 200));
  const box = await page.$eval('#board cg-board', (el) => { const r = el.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width }; });
  const sq = (f, rank) => [box.x + box.w * (f + 0.5) / 8, box.y + box.w * (8 - rank + 0.5) / 8];
  await page.mouse.click(...sq(4, 2)); // e2 select
  await new Promise((r) => setTimeout(r, 200));
  await page.mouse.click(...sq(4, 4)); // e4 dest
  await new Promise((r) => setTimeout(r, 400));
  const fen = await page.$eval('#board', (el) => el.dataset.fen);
  const EXPECTED_E4 = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1';
  if (fen !== EXPECTED_E4) fail(`exact FEN after real e2-e4 input: got ${fen}, want ${EXPECTED_E4} (e4 filled, e2 empty)`);
  // Negative readonly: review tab (no retry) real click e7->e5 must not move.
  await page.$eval('.tab[data-tab="review"]', (el) => el.click());
  await new Promise((r) => setTimeout(r, 300));
  await page.$eval('#board', (el) => el.scrollIntoView({ block: 'center' }));
  await new Promise((r) => setTimeout(r, 200));
  const box2 = await page.$eval('#board cg-board', (el) => { const r = el.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width }; });
  const sq2 = (f, rank) => [box2.x + box2.w * (f + 0.5) / 8, box2.y + box2.w * (8 - rank + 0.5) / 8];
  const fenBefore = await page.$eval('#board', (el) => el.dataset.fen);
  await page.mouse.click(...sq2(4, 7));
  await new Promise((r) => setTimeout(r, 200));
  await page.mouse.click(...sq2(4, 5));
  await new Promise((r) => setTimeout(r, 400));
  const fenAfter = await page.$eval('#board', (el) => el.dataset.fen);
  if (fenAfter !== fenBefore) fail(`readonly review board moved: ${fenBefore} -> ${fenAfter}`);

  if (errors.length) fail('page errors: ' + errors.join('; '));
  await browser.close();
  console.log('browser-fixture: tab/chip wiring + chessground board OK (32 SVG pieces, e2-e4 click)');
} finally { server.kill(); }
