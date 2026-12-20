import './app.css';
import { Chessground } from '@lichess-org/chessground';
import '@lichess-org/chessground/assets/chessground.base.css';
import '@lichess-org/chessground/assets/chessground.cburnett.css';
import { legalDests, arrowShapes, badgeShape, BOARD_BRUSHES } from './board';
// @ts-ignore vendored static asset, external in vite.config.ts
import { Chess } from '/vendor/chess.js';
import { Engine } from './engine';
import { winPercent, scoreToWhiteCp, gameAccuracy, classify, LABELS, formatEval, validateReviewCache } from './chess-math';
import { canUseReplayControls, canCollapseMovesSheet, createReplayAutoplay } from './replay-guards';

const $ = (id: string): any => document.getElementById(id);
const PROMO_ROLES = { q: 'queen', r: 'rook', b: 'bishop', n: 'knight' };
const VALUES = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
const SAMPLE_PGN = `[Event "Opera Game"]
[Site "Paris"]
[Date "1858.11.02"]
[White "Morphy, Paul"]
[Black "Duke Karl / Count Isouard"]
[Result "1-0"]

1. e4 e5 2. Nf3 d6 3. d4 Bg4 4. dxe5 Bxf3 5. Qxf3 dxe5 6. Bc4 Nf6 7. Qb3 Qe7
8. Nc3 c6 9. Bg5 b5 10. Nxb5 cxb5 11. Bxb5+ Nbd7 12. O-O-O Rd8 13. Rxd7 Rxd7
14. Rd1 Qe6 15. Bxd7+ Nxd7 16. Qb8+ Nxb8 17. Rd8# 1-0`;
// Common opening lines (UCI prefixes) for the "Book" label.
const BOOK_LINES = [
  'e2e4 e7e5 g1f3 b8c6 f1b5', 'e2e4 e7e5 g1f3 b8c6 f1c4', 'e2e4 e7e5 g1f3 g8f6',
  'e2e4 c7c5 g1f3 d7d6 d2d4', 'e2e4 c7c5 g1f3 b8c6 d2d4', 'e2e4 c7c5 c2c3',
  'e2e4 e7e6 d2d4 d7d5', 'e2e4 c7c6 d2d4 d7d5', 'e2e4 d7d6 d2d4 g8f6',
  'd2d4 d7d5 c2c4', 'd2d4 g8f6 c2c4 e7e6', 'd2d4 g8f6 c2c4 g7g6', 'd2d4 f7f5',
  'c2c4 e7e5', 'c2c4 c7c5', 'g1f3 d7d5', 'g1f3 g8f6', 'e2e4 e7e5 f2f4',
  'e2e4 e7e5 b1c3', 'd2d4 d7d5 c1f4', 'e2e4 g7g6 d2d4 f8g7', 'e2e4 e7e5 g1f3 b8c6 c2c3', 'e2e4 e7e5 g1f3 b8c6 d2d4',
  'e2e4 e7e5 f1c4 g8f6 d2d3', 'e2e4 c7c5 g1f3 e7e6 d2d4', 'd2d4 d7d5 c2c4 e7e6',
  'd2d4 g8f6 g1f3 d7d5', 'c2c4 g8f6 g1f3 e7e6', 'g1f3 d7d5 d2d4 g8f6',
  'e2e4 e7e5 b1c3 g8f6 f2f4', 'e2e4 d7d5 e4d5', 'd2d4 d7d5 g1f3 g8f6 c1f4',
];
const bookPrefixes = new Set();
for (const line of BOOK_LINES) {
  const parts = line.split(' ');
  for (let i = 1; i <= parts.length; i++) bookPrefixes.add(parts.slice(0, i).join(' '));
}

const engine = new Engine({ onStatus: (t) => { $('engine-status').textContent = t; } });

// ---------- State ----------
const state: any = {
  tab: 'review',
  orientation: 'w',
  game: null,          // {headers, moves:[verbose], fens:[], pgn}
  review: null,        // {positions:[{whiteCp,mateWhite,best,pv,lines}], labels:[], accuracy}
  ply: 0,              // current position index in review game (0 = start)
  analysis: new Chess(),
  analysisHistory: [],
  bot: null,           // {chess, color, level, over}
  selected: null,
  legalTargets: [],
  retry: null,         // {queue:[ply...], idx}
  reviewing: false,
  cancelReview: false,
  gameGen: 0,   // increments on every game load; stale reviews must not publish
  reviewGen: 0,
};

function currentChess() {
  if (state.tab === 'analysis') return state.analysis;
  if (state.tab === 'play' && state.bot) return state.bot.chess;
  const c = new Chess();
  if (state.game) c.load(state.game.fens[state.ply]);
  return c;
}
function interactive() {
  if (state.tab === 'analysis') return true;
  if (state.tab === 'play') return state.bot && !state.bot.over && state.bot.chess.turn() === state.bot.color;
  return !!state.retry && !state.retry.locked; // review tab: only during retry, locked after verdict
}

// ---------- Board rendering (chessground + SVG pieces/arrows) ----------
const boardEl = $('board');
let ground = null;
function boardShapes(chess, lastMove) {
  const shapes = [];
  if ($('chk-arrow').checked) {
    const arrows = [];
    if (state.tab === 'review' && state.review && state.game) {
      const pos = state.review.positions[state.ply];
      const played = state.game.moves[state.ply];
      const playedUci = played ? played.from + played.to + (played.promotion || '') : null;
      if (pos?.best && playedUci && pos.best !== playedUci) {
        arrows.push({ from: played.from, to: played.to, brush: 'red' });
        arrows.push({ from: pos.best.slice(0, 2), to: pos.best.slice(2, 4), brush: 'green' });
      } else if (pos?.best) {
        arrows.push({ from: pos.best.slice(0, 2), to: pos.best.slice(2, 4), brush: 'green' });
      }
    }
    if (state.tab === 'analysis' && state.analysisLines?.length) {
      const second = state.analysisLines[1]?.pv?.[0];
      const first = state.analysisLines[0]?.pv?.[0];
      if (second && second !== first) arrows.push({ from: second.slice(0, 2), to: second.slice(2, 4), brush: 'grey' });
      if (first) arrows.push({ from: first.slice(0, 2), to: first.slice(2, 4), brush: 'green' });
    }
    shapes.push(...arrowShapes(arrows));
  }
  if (state.tab === 'review' && state.review && state.ply > 0 && lastMove) {
    const label = state.review.labels[state.ply - 1];
    if (label && ['brilliant', 'great', 'best', 'inaccuracy', 'mistake', 'miss', 'blunder'].includes(label)) {
      shapes.push(badgeShape(lastMove.to, LABELS[label].icon, LABELS[label].color));
    }
  }
  return shapes;
}
function renderBoard() {
  const chess = currentChess();
  let lastMove = null;
  if (state.tab === 'review' && state.game && state.ply > 0) lastMove = state.game.moves[state.ply - 1];
  if (state.tab === 'analysis' && state.analysisHistory.length) lastMove = state.analysisHistory[state.analysisHistory.length - 1];
  if (state.tab === 'play' && state.bot) {
    const h = state.bot.chess.history({ verbose: true });
    if (h.length) lastMove = h[h.length - 1];
  }
  const canMove = interactive();
  const turn = chess.turn() === 'w' ? 'white' : 'black';
  const config: any = {
    fen: chess.fen(),
    orientation: state.orientation === 'w' ? 'white' : 'black',
    turnColor: turn,
    check: chess.inCheck() ? turn : false,
    lastMove: lastMove ? [lastMove.from, lastMove.to] : undefined,
    coordinates: true,
    // Bind input once: chessground only binds handlers when created
    // non-viewOnly, and ground.set() never rebinds. Readonly is gated
    // by movable.color/dests below + tryUserMove's interactive() guard.
    viewOnly: false,
    highlight: { lastMove: true, check: true },
    animation: { enabled: true, duration: 180 },
    movable: {
      free: false,
      color: canMove ? turn : undefined,
      dests: canMove ? legalDests(chess.moves({ verbose: true })) : new Map(),
      showDests: true,
      events: { after: (orig, dest) => { tryUserMove(orig, dest); } },
    },
    draggable: { enabled: canMove, showGhost: true },
    selectable: { enabled: canMove },
    premovable: { enabled: false },
    drawable: { enabled: false, visible: true, brushes: BOARD_BRUSHES, autoShapes: boardShapes(chess, lastMove) },
  };
  boardEl.dataset.fen = chess.fen();
  if (!ground) ground = Chessground(boardEl, config);
  else ground.set(config);
  renderEval();
  renderPlayers();
}
function setEval(whiteCp, mateWhite) {
  const win = mateWhite != null ? (mateWhite > 0 ? 100 : 0) : winPercent(whiteCp);
  $('eval-fill').style.height = win + '%';
  // White's share grows from White's side of the board, flipped or not.
  $('eval-bar').classList.toggle('flipped', state.orientation === 'b');
  $('eval-text').textContent = formatEval(whiteCp, mateWhite);
}
function renderEval() {
  if (state.tab === 'review' && state.review) {
    const pos = state.review.positions[state.ply];
    if (pos) { setEval(pos.whiteCp, pos.mateWhite); return; }
  }
  if (state.tab === 'analysis' && state.analysisEval) {
    setEval(state.analysisEval.whiteCp, state.analysisEval.mateWhite); return;
  }
  if (state.tab === 'play' && state.botEval) {
    setEval(state.botEval.whiteCp, state.botEval.mateWhite); return;
  }
  setEval(0, null);
}
function renderPlayers() {
  const top = $('player-top'), bottom = $('player-bottom');
  let white = 'White', black = 'Black';
  if (state.game?.headers) {
    white = state.game.headers.White || white;
    black = state.game.headers.Black || black;
    if (state.game.headers.WhiteElo) white += ` (${state.game.headers.WhiteElo})`;
    if (state.game.headers.BlackElo) black += ` (${state.game.headers.BlackElo})`;
  }
  if (state.tab === 'play' && state.bot) {
    const botName = 'Stockfish bot';
    white = state.bot.color === 'w' ? 'You' : botName;
    black = state.bot.color === 'b' ? 'You' : botName;
  }
  const acc = state.review?.accuracy;
  // Accuracy chips for both players are always visible; "—" before a review.
  const fmt = (name, color) => {
    const value = acc && state.tab === 'review' && acc[color] != null ? acc[color] + '%' : '—%';
    return `<span class="player-name">${color === 'w' ? '♔' : '♚'} ${escapeHtml(name)}</span>` +
      `<span class="acc-chip${value === '—%' ? ' pending' : ''}" title="Accuracy">${value} acc</span>`;
  };
  const topColor = state.orientation === 'w' ? 'b' : 'w';
  top.innerHTML = fmt(topColor === 'w' ? white : black, topColor);
  bottom.innerHTML = fmt(topColor === 'w' ? black : white, topColor === 'w' ? 'b' : 'w');
}
function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// Board interaction is chessground movable/draggable; moves land in tryUserMove.
function askPromotion(color) {
  return new Promise((resolve) => {
    const modal = $('promo-modal');
    $('promo-choices').className = 'cg-wrap';
    $('promo-choices').innerHTML = ['q', 'r', 'b', 'n']
      .map((p) => `<button data-p="${p}" aria-label="Promote to ${PROMO_ROLES[p]}"><piece class="${PROMO_ROLES[p]} ${color === 'w' ? 'white' : 'black'} promo-piece"></piece></button>`).join('');
    modal.hidden = false;
    $('promo-choices').querySelectorAll('button').forEach((b) => {
      b.onclick = () => { modal.hidden = true; resolve(b.dataset.p); };
    });
  });
}
async function tryUserMove(from, to) {
  if (!interactive()) { renderBoard(); return; }
  const chess = currentChess();
  const cand = chess.moves({ square: from, verbose: true }).filter((m) => m.to === to);
  if (!cand.length) { renderBoard(); return; }
  let promotion;
  if (cand.some((m) => m.promotion)) promotion = await askPromotion(chess.turn());
  state.selected = null; state.legalTargets = [];
  if (state.tab === 'analysis') {
    const mv = state.analysis.move({ from, to, promotion });
    if (mv) { state.analysisHistory.push(mv); renderBoard(); analyzePosition(); }
  } else if (state.tab === 'play' && state.bot) {
    let mv;
    try { mv = state.bot.chess.move({ from, to, promotion }); } catch { mv = null; }
    if (mv) { state.bot.gen++; renderBoard(); afterBotGameMove(); }
  } else if (state.retry) {
    checkRetryMove(from, to, promotion);
  }
}

// ---------- Game loading / review ----------
function loadPgn(pgn, sourceLabel = '') {
  const chess = new Chess();
  chess.loadPgn(pgn);
  const moves = chess.history({ verbose: true });
  if (!moves.length) throw new Error('No moves found in that PGN.');
  const replay = new Chess(moves[0].before);
  const fens = [replay.fen()];
  for (const m of moves) { replay.move(m); fens.push(replay.fen()); }
  const headers = {};
  for (const line of pgn.split('\n')) {
    const m = line.match(/^\[(\w+)\s+"(.*)"\]/);
    if (m) headers[m[1]] = m[2];
  }
  // New game invalidates any in-flight review/retry from the previous game.
  stopPlay();
  state.gameGen++;
  state.reviewGen++;
  if (state.reviewing) { state.cancelReview = true; engine.stop(state.reviewToken); }
  state.reviewing = false;
  $('btn-review').disabled = false;
  $('btn-cancel').hidden = true;
  $('review-progress').hidden = true;
  state.game = { headers, moves, fens, pgn, sourceLabel };
  state.review = null;
  state.ply = 0;
  state.retry = null;
  $('summary-card').hidden = true;
  $('retry-box').hidden = true;
  renderMoveList();
  renderBoard();
  updateMoveDetail();
  drawGraph();
  return state.game;
}
function uciToSan(fen, uci) {
  try {
    const c = new Chess(fen);
    const mv = c.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
    return mv ? mv.san : uci;
  } catch { return uci; }
}
function pvToSan(fen, pv, max = 8) {
  const c = new Chess(fen);
  const sans = [];
  for (const u of pv.slice(0, max)) {
    try {
      const mv = c.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] });
      if (!mv) break;
      sans.push(mv.san);
    } catch { break; }
  }
  return sans.join(' ');
}
function materialBalance(chess) {
  let bal = 0;
  for (const row of chess.board()) for (const cell of row) {
    if (cell) bal += (cell.color === 'w' ? 1 : -1) * VALUES[cell.type];
  }
  return bal;
}

async function pgnIdentity(pgn) {
  try {
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(pgn));
    return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
  } catch {
    return null; // no exact identity available: persisted cache disabled
  }
}

async function runReview() {
  if (!state.game) { $('import-error').textContent = 'Import a game first (or load the sample).'; return; }
  if (state.reviewing) return;
  const game = state.game;
  const gen = ++state.reviewGen;
  const gameGen = state.gameGen;
  const stale = () => gen !== state.reviewGen || gameGen !== state.gameGen || state.game !== game;
  const depth = +$('review-depth').value;
  const pgnHash = await pgnIdentity(game.pgn);
  if (stale()) return;
  const cacheKey = pgnHash ? 'review:v4:' + pgnHash + ':' + depth : null;
  let cached = null;
  try { cached = cacheKey ? localStorage.getItem(cacheKey) : null; } catch { cached = null; /* storage blocked = cache miss */ }
  if (cached) {
    try {
      const hit = validateReviewCache(JSON.parse(cached), { pgnHash, depth, moves: game.moves.length });
      if (hit) { state.review = hit; finishReview(); return; }
    } catch { /* corrupt cache: re-run */ }
  }
  state.reviewing = true;
  state.cancelReview = false;
  const reviewToken = engine.createToken();
  state.reviewToken = reviewToken;
  $('btn-review').disabled = true;
  $('btn-cancel').hidden = false;
  $('review-progress').hidden = false;
  const { fens, moves } = game;
  const positions = [];
  const started = performance.now();
  try {
    for (let i = 0; i < fens.length; i++) {
      if (stale()) throw new Error('cancelled');
      if (state.cancelReview) { engine.stop(reviewToken); throw new Error('cancelled'); }
      const chess = new Chess(fens[i]);
      const turn = chess.turn();
      let result;
      if (chess.isCheckmate()) {
        result = { bestmove: null, lines: [{ score: { mate: 0 }, pv: [] }] };
      } else if (chess.isDraw() || chess.isStalemate()) {
        result = { bestmove: null, lines: [{ score: { cp: 0 }, pv: [] }] };
      } else {
        const caps = { 12: 400, 14: 700, 15: 1000, 16: 1500, 18: 3000 };
        result = await engine.search(fens[i], { depth, multipv: 2, movetime: caps[depth] || 700, token: reviewToken });
      }
      const line0 = result.lines[0] || { score: { cp: 0 }, pv: [] };
      const whiteCp = scoreToWhiteCp(line0.score, turn);
      const mateWhite = line0.score.mate != null
        ? (line0.score.mate === 0 ? (turn === 'w' ? -1 : 1) : (turn === 'w' ? line0.score.mate : -line0.score.mate))
        : null;
      if (stale() || state.cancelReview) throw new Error('cancelled');
      positions.push({
        whiteCp, mateWhite, best: result.bestmove, pv: line0.pv || [],
        secondWhiteCp: result.lines[1] ? scoreToWhiteCp(result.lines[1].score, turn) : null,
        mateForMover: line0.score.mate != null && line0.score.mate > 0,
      });
      if (!stale()) {
        const pct = Math.round((i + 1) / fens.length * 100);
        $('progress-fill').style.width = pct + '%';
        $('progress-text').textContent = `Analyzing position ${i + 1}/${fens.length} · depth ${depth}`;
      }
    }
  } catch (err) {
    if (!stale()) {
      if (err.message !== 'cancelled') $('import-error').textContent = 'Review failed: ' + err.message;
      state.reviewing = false;
      $('btn-review').disabled = false;
      $('btn-cancel').hidden = true;
      $('review-progress').hidden = true;
    }
    return;
  }
  if (stale() || state.cancelReview) {
    if (!stale()) {
      state.reviewing = false;
      $('btn-review').disabled = false;
      $('btn-cancel').hidden = true;
      $('review-progress').hidden = true;
    }
    return; // cancelled or a newer game owns the UI; do not publish/cache
  }
  // Classify each move
  const labels = [];
  const accMoves = [];
  const uciSoFar = [];
  for (let i = 0; i < moves.length; i++) {
    const m = moves[i];
    const before = positions[i], after = positions[i + 1];
    const moverWin = (pos) => m.color === 'w' ? winPercent(pos.whiteCp) : 100 - winPercent(pos.whiteCp);
    const winBefore = moverWin(before), winAfter = moverWin(after);
    const loss = Math.max(0, winBefore - winAfter);
    const playedUci = m.from + m.to + (m.promotion || '');
    uciSoFar.push(playedUci);
    const isBook = i < 16 && bookPrefixes.has(uciSoFar.join(' '));
    const gap = before.secondWhiteCp != null
      ? Math.abs(winPercent(before.whiteCp) - winPercent(before.secondWhiteCp)) : 0;
    // sacrifice: material balance swing against mover beyond what was captured
    const balBefore = materialBalance(new Chess(fens[i]));
    const balAfter = materialBalance(new Chess(fens[i + 1]));
    const swing = m.color === 'w' ? balBefore - balAfter : balAfter - balBefore;
    const sacrifice = Math.max(0, swing);
    labels.push(classify({
      loss, isBest: before.best === playedUci, gapToSecond: gap, sacrifice,
      winBefore, winAfter, isBook,
      mateBefore: before.mateForMover, mateAfter: after.mateWhite != null && ((m.color === 'w') === (after.mateWhite > 0)),
    }));
    accMoves.push({ color: m.color, winBefore, winAfter });
  }
  state.review = {
    positions, labels, accuracy: gameAccuracy(positions.map((p) => winPercent(p.whiteCp)), accMoves), depth,
    seconds: Math.round((performance.now() - started) / 100) / 10,
  };
  try {
    if (cacheKey) localStorage.setItem(cacheKey, JSON.stringify({ v: 4, pgnHash, depth, review: state.review }));
  } catch { /* storage full/blocked */ }
  state.reviewing = false;
  $('btn-review').disabled = false;
  $('btn-cancel').hidden = true;
  $('review-progress').hidden = true;
  finishReview();
}
function hashCode(s) {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (Math.imul(31, h) + s.charCodeAt(i)) | 0;
  return h.toString(36);
}
function finishReview() {
  renderSummary();
  renderMoveList();
  drawGraph();
  setSheetExpanded(true); // summary lands in the sheet: make sure it is open
  goToPly(state.game.moves.length);
}
function renderSummary() {
  const { labels, accuracy, depth, seconds } = state.review;
  const counts = { w: {}, b: {} };
  labels.forEach((label, i) => {
    const c = state.game.moves[i].color;
    counts[c][label] = (counts[c][label] || 0) + 1;
  });
  const chips = (c) => Object.keys(LABELS)
    .filter((l) => counts[c][l])
    .map((l) => `<span class="label-count" style="color:${LABELS[l].color}">${LABELS[l].icon} ${LABELS[l].text} ×${counts[c][l]}</span>`)
    .join('');
  $('summary').innerHTML = `
    <div class="acc-row">
      <div class="acc-box"><div>♔ ${escapeHtml(state.game.headers.White || 'White')}</div><div class="num">${accuracy.w ?? '–'}%</div><div class="label-counts">${chips('w')}</div></div>
      <div class="acc-box"><div>♚ ${escapeHtml(state.game.headers.Black || 'Black')}</div><div class="num">${accuracy.b ?? '–'}%</div><div class="label-counts">${chips('b')}</div></div>
    </div>
    <p class="hint">Depth ${depth} · Stockfish 19 lite WASM${seconds ? ` · reviewed in ${seconds}s on this device` : ' · from cache'}</p>`;
  $('summary-card').hidden = false;
}
function renderMoveList() {
  const el = $('move-list');
  if (!state.game) { el.innerHTML = ''; return; }
  let html = '';
  state.game.moves.forEach((m, i) => {
    if (i % 2 === 0) html += `<div class="num">${i / 2 + 1}.</div>`;
    const label = state.review?.labels[i];
    const icon = label ? `<span class="ic" style="color:${LABELS[label].color}" title="${LABELS[label].text}">${LABELS[label].icon}</span>` : '';
    html += `<button class="move-btn ${state.ply === i + 1 ? 'current' : ''}" data-ply="${i + 1}">${m.san}${icon}</button>`;
  });
  if (state.game.moves.length % 2 === 1) html += '<div></div>';
  el.innerHTML = html;
  el.querySelectorAll('.move-btn').forEach((b) => { b.onclick = () => replayStep(() => goToPly(+b.dataset.ply)); });
  const cur = el.querySelector('.current');
  if (cur) el.scrollTop = Math.max(0, cur.offsetTop - el.clientHeight / 2);
}
function updateMoveDetail() {
  const el = $('move-detail');
  if (!state.game) { el.textContent = 'Import a game and run a review, or step through the sample.'; return; }
  if (state.ply === 0) {
    const h = state.game.headers;
    el.innerHTML = `<b>${escapeHtml(h.White || 'White')}</b> vs <b>${escapeHtml(h.Black || 'Black')}</b>` +
      (h.Event ? ` · ${escapeHtml(h.Event)}` : '') + (h.Result ? ` · ${escapeHtml(h.Result)}` : '') +
      `<br><span class="hint">${state.game.moves.length} moves. Press ▶ Review game for Stockfish analysis, use ←/→ to step.</span>`;
    return;
  }
  const m = state.game.moves[state.ply - 1];
  const moveNo = Math.ceil(state.ply / 2) + (m.color === 'w' ? '.' : '…');
  let html = `<b>${moveNo} ${m.san}</b>`;
  if (state.review) {
    const label = state.review.labels[state.ply - 1];
    const before = state.review.positions[state.ply - 1];
    const after = state.review.positions[state.ply];
    html += ` <span class="lbl" style="color:${LABELS[label].color}">${LABELS[label].icon} ${LABELS[label].text}</span>`;
    html += `<br>Eval: ${formatEval(before.whiteCp, before.mateWhite)} → ${formatEval(after.whiteCp, after.mateWhite)}`;
    if (before.best && before.best !== m.from + m.to + (m.promotion || '')) {
      html += `<br>Best was <b>${uciToSan(state.game.fens[state.ply - 1], before.best)}</b>` +
        (before.pv.length ? ` <span class="hint">(${pvToSan(state.game.fens[state.ply - 1], before.pv)})</span>` : '');
    } else if (before.pv.length > 1) {
      html += `<br><span class="hint">Line: ${pvToSan(state.game.fens[state.ply - 1], before.pv)}</span>`;
    }
  }
  el.innerHTML = html;
}
function drawGraph() {
  const svg = $('eval-graph');
  if (!state.review) { svg.innerHTML = '<text x="300" y="50" fill="#a3a099" font-size="14" text-anchor="middle">Eval graph appears after a review</text>'; return; }
  const pts = state.review.positions.map((p, i) => {
    const x = i / (state.review.positions.length - 1) * 600;
    const y = 45 - (winPercent(p.whiteCp) - 50) / 50 * 42;
    return [x, y];
  });
  const line = pts.map((p) => p.join(',')).join(' ');
  const area = `0,45 ${line} 600,45`;
  const curX = state.ply / (state.review.positions.length - 1) * 600;
  const [curPtX, curPtY] = pts[state.ply];
  // A classification dot for every reviewed move, colored by its label.
  const dots = state.review.labels.map((label, i) => {
    if (!LABELS[label]) return '';
    const [x, y] = pts[i + 1];
    return `<circle cx="${x}" cy="${y}" r="3.5" fill="${LABELS[label].color}"><title>${LABELS[label].text}</title></circle>`;
  }).join('');
  svg.innerHTML = `<polygon points="${area}" fill="rgba(242,239,232,.22)"/><line x1="0" y1="45" x2="600" y2="45" stroke="#34363b"/><polyline points="${line}" fill="none" stroke="#7da05c" stroke-width="2"/>${dots}<line x1="${curX}" y1="0" x2="${curX}" y2="90" stroke="#eceae6" stroke-width="1.5" opacity="0.65"/><circle cx="${curPtX}" cy="${curPtY}" r="5" fill="#17181a" stroke="#eceae6" stroke-width="2"/>`;
}
$('eval-graph').addEventListener('click', (e) => {
  if (!state.review) return;
  const rect = e.currentTarget.getBoundingClientRect();
  const frac = (e.clientX - rect.left) / rect.width;
  replayStep(() => goToPly(Math.round(frac * state.game.moves.length)));
});
// Replay navigation belongs to the Review tab only: the thumb row and eval
// graph stay visible in Analysis/Play, where stepping the review game would
// clear the active board's selection and disturb the position.
function replayStep(step) {
  stopPlay();
  if (!canUseReplayControls(state.tab)) return;
  step();
}
function goToPly(ply, internal = false) {
  if (!state.game) return;
  if (state.retry && !internal) return; // puzzle position is locked during retry
  state.ply = Math.max(0, Math.min(state.game.moves.length, ply));
  state.selected = null; state.legalTargets = [];
  renderBoard();
  renderMoveList();
  updateMoveDetail();
  drawGraph();
}

// ---------- Retry mistakes ----------
function startRetry() {
  if (!state.review) return;
  stopPlay(); // the retry puzzle owns the board from here on
  setSheetExpanded(true); // retry instructions/Skip/Quit must be visible
  const queue = state.review.labels
    .map((l, i) => (['inaccuracy', 'mistake', 'miss', 'blunder'].includes(l) ? i : -1))
    .filter((i) => i >= 0);
  if (!queue.length) { $('retry-box').hidden = false; $('retry-box').textContent = 'No mistakes to retry — clean game! 🎉'; return; }
  state.retry = { queue, idx: 0, solved: 0, credited: new Set(), locked: false, gen: (state.retry?.gen || 0) + 1, gameGen: state.gameGen };
  showRetry();
}
function showRetry() {
  setSheetExpanded(true); // keep retry UI visible/accessible while it owns the board
  const { queue, idx } = state.retry;
  const ply = queue[idx];
  goToPly(ply, true); // position before the mistake
  const m = state.game.moves[ply];
  $('retry-box').hidden = false;
  $('retry-box').innerHTML = `<b>🎯 Mistake ${idx + 1}/${queue.length}</b> — ${m.color === 'w' ? 'White' : 'Black'} played <b>${m.san}</b> (${LABELS[state.review.labels[ply]].text}).<br>Find a better move on the board. <button id="retry-skip">Skip</button> <button id="retry-quit">Quit</button>`;
  $('retry-skip').onclick = nextRetry;
  $('retry-quit').onclick = () => { if (state.retry) state.retry.gen++; state.retry = null; $('retry-box').hidden = true; renderBoard(); };
}
function nextRetry() {
  state.retry.locked = false;
  state.retry.idx++;
  if (state.retry.idx >= state.retry.queue.length) {
    $('retry-box').innerHTML = `<b>Done!</b> Solved ${state.retry.solved}/${state.retry.queue.length}.`;
    state.retry = null;
    renderBoard();
  } else showRetry();
}
async function checkRetryMove(from, to, promotion) {
  const retry = state.retry;
  if (!retry || retry.locked || retry.gameGen !== state.gameGen) return;
  if (retry.credited.has(retry.idx)) return; // credit is idempotent per puzzle
  const gen = retry.gen;
  const attempt = (retry.attempt = (retry.attempt || 0) + 1);
  const owns = () => state.retry === retry && retry.gen === gen && retry.attempt === attempt
    && retry.gameGen === state.gameGen;
  const ply = retry.queue[retry.idx];
  if (state.ply !== ply) return; // board must show the puzzle position
  const fen = state.game.fens[ply];
  const chess = new Chess(fen);
  let mv;
  try { mv = chess.move({ from, to, promotion }); } catch { return; }
  if (!mv) return;
  const best = state.review.positions[ply].best;
  const playedUci = from + to + (promotion || '');
  $('retry-box').innerHTML = 'Checking with Stockfish…';
  let verdict;
  if (playedUci === best) {
    verdict = `✅ <b>${mv.san}</b> — that's the engine's best move!`;
    retry.credited.add(retry.idx); retry.solved = retry.credited.size;
  } else {
    let res;
    try {
      res = await engine.search(chess.fen(), { depth: 14 });
    } catch (err) {
      if (!owns()) return;
      $('retry-box').innerHTML = `Engine error: ${escapeHtml(err.message)}. ` +
        '<button id="retry-next">Next</button> <button id="retry-skip2">Skip</button> <button id="retry-quit2">Quit</button>';
      $('retry-next').onclick = nextRetry;
      $('retry-skip2').onclick = nextRetry;
      $('retry-quit2').onclick = () => { retry.gen++; state.retry = null; $('retry-box').hidden = true; renderBoard(); };
      return;
    }
    if (!owns()) return;
    const line = res.lines[0] || { score: { cp: 0 } };
    const whiteCp = scoreToWhiteCp(line.score, chess.turn());
    const mover = state.game.moves[ply].color;
    const winAfter = mover === 'w' ? winPercent(whiteCp) : 100 - winPercent(whiteCp);
    const winBest = mover === 'w'
      ? winPercent(state.review.positions[ply].whiteCp)
      : 100 - winPercent(state.review.positions[ply].whiteCp);
    const loss = Math.max(0, winBest - winAfter);
    if (loss <= 3) { verdict = `✅ <b>${mv.san}</b> — good move (best: ${uciToSan(fen, best)}).`; retry.credited.add(retry.idx); retry.solved = retry.credited.size; }
    else if (loss <= 10) verdict = `🟡 <b>${mv.san}</b> — playable, but ${uciToSan(fen, best)} was better.`;
    else verdict = `❌ <b>${mv.san}</b> still loses ground. Best was <b>${uciToSan(fen, best)}</b>.`;
  }
  retry.locked = true;
  $('retry-box').innerHTML = verdict + ' <button id="retry-next">Next</button>';
  $('retry-next').onclick = nextRetry;
  renderBoard();
}

// ---------- Import: Chess.com / Lichess ----------
async function fetchGames() {
  const user = $('import-user').value.trim();
  const source = $('import-source').value;
  const list = $('game-list');
  $('import-error').textContent = '';
  if (!user) { $('import-error').textContent = 'Enter a username first.'; return; }
  list.innerHTML = '<p class="hint">Fetching…</p>';
  try {
    let games = [];
    // Same-origin import proxy first (avoids CORS/COEP/UA quirks), direct API as fallback.
    try {
      const prox = await fetch(`/api/games?source=${source}&user=${encodeURIComponent(user)}`);
      if (prox.ok) games = (await prox.json()).games || [];
    } catch { /* fall through to direct */ }
    if (games.length) {
      // use proxied games below
    } else if (source === 'chesscom') {
      const archRes = await fetch(`https://api.chess.com/pub/player/${encodeURIComponent(user.toLowerCase())}/games/archives`);
      if (!archRes.ok) throw new Error(`Chess.com user not found (${archRes.status})`);
      const { archives } = await archRes.json();
      if (!archives?.length) throw new Error('No game archives for that user.');
      // latest month, and previous month if very few games
      for (const url of archives.slice(-2).reverse()) {
        const res = await fetch(url);
        const data = await res.json();
        games = games.concat((data.games || []).reverse());
        if (games.length >= 15) break;
      }
      games = games.slice(0, 20).map((g) => ({
        pgn: g.pgn,
        label: `${g.white.username} (${g.white.rating}) vs ${g.black.username} (${g.black.rating}) · ${g.time_class} · ${new Date(g.end_time * 1000).toLocaleDateString()}`,
      }));
    } else {
      const res = await fetch(
        `https://lichess.org/api/games/user/${encodeURIComponent(user)}?max=20&pgnInJson=true&opening=true`,
        { headers: { Accept: 'application/x-ndjson' } });
      if (!res.ok) throw new Error(`Lichess user not found (${res.status})`);
      const text = await res.text();
      games = text.trim().split('\n').filter(Boolean).map((line) => {
        const g = JSON.parse(line);
        const w = g.players.white, b = g.players.black;
        return {
          pgn: g.pgn,
          label: `${w.user?.name || 'Anonymous'} (${w.rating || '?'}) vs ${b.user?.name || 'Anonymous'} (${b.rating || '?'}) · ${g.speed} · ${new Date(g.createdAt).toLocaleDateString()}`,
        };
      });
    }
    if (!games.length) throw new Error('No games found.');
    list.innerHTML = '';
    games.forEach((g) => {
      const btn = document.createElement('button');
      btn.className = 'game-item';
      btn.textContent = g.label;
      btn.onclick = () => {
        try {
          $('pgn-input').value = g.pgn;
          loadPgn(g.pgn);
          $('import-error').textContent = '';
          closeImport();
          runReview();
        } catch (err) { $('import-error').textContent = err.message; }
      };
      list.appendChild(btn);
    });
  } catch (err) {
    list.innerHTML = '';
    $('import-error').textContent = err.message;
  }
}

// ---------- Analysis ----------
let analysisToken = 0;
let analysisCancelToken = null;
async function analyzePosition() {
  const token = ++analysisToken;
  if (analysisCancelToken) engine.stop(analysisCancelToken); // supersede obsolete analysis
  analysisCancelToken = engine.createToken();
  const fen = state.analysis.fen();
  if (state.analysis.isGameOver()) {
    $('analysis-lines').innerHTML = '<p class="hint">Game over: ' +
      (state.analysis.isCheckmate() ? 'checkmate' : 'draw') + '</p>';
    return;
  }
  $('analysis-lines').innerHTML = '<p class="hint">Engine thinking…</p>';
  const multipv = +$('analysis-multipv').value;
  let res;
  try {
    res = await engine.search(fen, {
      depth: 16, multipv, token: analysisCancelToken,
      onInfo: (lines) => { if (token === analysisToken) renderAnalysisLines(fen, lines); },
    });
  } catch (err) {
    if (token === analysisToken && err.message !== 'cancelled') {
      $('analysis-lines').innerHTML = `<p class="error">Engine error: ${escapeHtml(err.message)}</p>`;
    }
    return;
  }
  if (token !== analysisToken) return;
  renderAnalysisLines(fen, res.lines);
}
function renderAnalysisLines(fen, lines) {
  const turn = new Chess(fen).turn();
  state.analysisLines = lines;
  if (lines[0]) {
    state.analysisEval = {
      whiteCp: scoreToWhiteCp(lines[0].score, turn),
      mateWhite: lines[0].score.mate != null ? (turn === 'w' ? lines[0].score.mate : -lines[0].score.mate) : null,
    };
  }
  $('analysis-lines').innerHTML = lines.map((l) => {
    const whiteCp = scoreToWhiteCp(l.score, turn);
    const mateWhite = l.score.mate != null ? (turn === 'w' ? l.score.mate : -l.score.mate) : null;
    return `<div class="line-row"><span class="ev">${formatEval(whiteCp, mateWhite)}</span><span>${pvToSan(fen, l.pv, 10)}</span><span class="hint">d${l.depth || ''}</span></div>`;
  }).join('');
  renderBoard();
}

// ---------- Play bot ----------
function newBotGame() {
  const color = $('bot-color').value;
  state.bot = { chess: new Chess(), color, level: $('bot-level').value, over: false, gen: 0 };
  state.orientation = color;
  state.botEval = null;
  $('btn-review-bot').hidden = true;
  $('bot-status').textContent = color === 'w' ? 'Your move.' : 'Bot is thinking…';
  renderBoard();
  if (color === 'b') botMove();
}
async function botMove() {
  const bot = state.bot;
  if (!bot || bot.over) return;
  const gen = bot.gen;
  const fen = bot.chess.fen();
  bot.searchToken = engine.createToken();
  $('bot-status').textContent = 'Bot is thinking…';
  const [kind, val] = bot.level.split(':');
  const opts = kind === 'skill' ? { skill: +val, movetime: 600 }
    : kind === 'elo' ? { elo: +val, movetime: 800 }
    : { depth: 18 };
  let res;
  try { res = await engine.search(fen, { ...opts, token: bot.searchToken }); } catch (err) {
    if (state.bot === bot && !bot.over && bot.gen === gen && bot.chess.fen() === fen) {
      $('bot-status').innerHTML = `Engine error: ${escapeHtml(err.message)}. ` +
        '<button id="bot-retry">Retry bot move</button>';
      $('bot-retry').onclick = () => botMove();
    }
    return;
  }
  if (state.bot !== bot || bot.over || bot.gen !== gen || bot.chess.fen() !== fen) return;
  if (res.bestmove) {
    try {
      bot.chess.move({ from: res.bestmove.slice(0, 2), to: res.bestmove.slice(2, 4), promotion: res.bestmove[4] });
    } catch { return; }
  }
  const line = res.lines[0];
  if (line) {
    const turnBefore = bot.color === 'w' ? 'b' : 'w';
    state.botEval = {
      whiteCp: scoreToWhiteCp(line.score, turnBefore),
      mateWhite: line.score.mate != null ? (turnBefore === 'w' ? line.score.mate : -line.score.mate) : null,
    };
  }
  renderBoard();
  afterBotGameMove(true);
}
function afterBotGameMove(fromBot = false) {
  const bot = state.bot;
  if (!bot) return;
  if (bot.chess.isCheckmate()) {
    bot.over = true;
    const winner = bot.chess.turn() === bot.color ? 'Bot wins by checkmate.' : 'You win by checkmate! 🎉';
    $('bot-status').textContent = winner;
    $('btn-review-bot').hidden = false;
    return;
  }
  if (bot.chess.isDraw() || bot.chess.isStalemate()) {
    bot.over = true;
    $('bot-status').textContent = 'Draw.';
    $('btn-review-bot').hidden = false;
    return;
  }
  if (!fromBot && bot.chess.turn() !== bot.color) botMove();
  else $('bot-status').textContent = 'Your move.' + (bot.chess.inCheck() ? ' You are in check!' : '');
}

// ---------- Wiring ----------
document.querySelectorAll('.tab').forEach((t: any) => {
  t.onclick = () => {
    document.querySelectorAll('.tab').forEach((x) => x.classList.toggle('active', x === t));
    document.querySelectorAll('.tabpane').forEach((p: any) => p.classList.toggle('active', p.id === 'tab-' + t.dataset.tab));
    state.tab = t.dataset.tab;
    document.body.dataset.tab = state.tab;
    stopPlay();
    syncReplayControls();
    state.selected = null; state.legalTargets = [];
    if (state.tab === 'analysis' && state.game && !state.analysisHistory.length) {
      state.analysis.load(state.game.fens[state.ply]);
    }
    renderBoard();
    if (state.tab === 'analysis') analyzePosition();
  };
});
// ---------- Gambit UI: autoplay, sheet, chips, import tabs ----------
// Autoplay is Review-only. The controller re-checks canRun() on every tick,
// so even a timer that somehow outlives a tab switch stops itself instead
// of advancing the review game over the Analysis/Play board.
const autoplay = createReplayAutoplay({
  canRun: () => canUseReplayControls(state.tab) && !!state.game && !state.retry
    && state.ply < state.game.moves.length,
  advance: () => goToPly(state.ply + 1),
  onStateChange: (playing) => {
    $('btn-play').classList.toggle('playing', playing);
    $('btn-play').setAttribute('aria-pressed', String(playing));
    $('play-ic').textContent = playing ? '❚❚' : '▶';
    $('play-lbl').textContent = playing ? 'Pause' : 'Play';
  },
});
function stopPlay() {
  autoplay.stop();
  const btn = $('btn-play');
  if (btn) {
    btn.classList.remove('playing');
    btn.setAttribute('aria-pressed', 'false');
    $('play-ic').textContent = '▶';
    $('play-lbl').textContent = 'Play';
  }
}
function togglePlay() {
  if (!canUseReplayControls(state.tab)) { stopPlay(); return; }
  if (autoplay.isRunning()) { stopPlay(); return; }
  if (!state.game || state.retry) return;
  if (state.ply >= state.game.moves.length) goToPly(0);
  autoplay.toggle();
}
// First/Prev/Play/Next/End step the review game, so they are disabled
// outside the Review tab (Flip stays available: it only reorients the board).
const REPLAY_CONTROL_IDS = ['btn-start', 'btn-prev', 'btn-play', 'btn-next', 'btn-end'];
function syncReplayControls() {
  const enabled = canUseReplayControls(state.tab);
  for (const id of REPLAY_CONTROL_IDS) {
    $(id).disabled = !enabled;
    $(id).setAttribute('aria-disabled', String(!enabled));
  }
}
function setSheetExpanded(expanded) {
  // While a retry puzzle owns the board, collapsing would hide its
  // instructions and Skip/Quit buttons — keep the sheet open.
  if (!expanded && !canCollapseMovesSheet(!!state.retry)) expanded = true;
  $('moves-sheet').classList.toggle('collapsed', !expanded);
  $('sheet-toggle').setAttribute('aria-expanded', String(expanded));
  return expanded;
}
$('sheet-toggle').onclick = () =>
  setSheetExpanded($('moves-sheet').classList.contains('collapsed'));
// Chip groups mirror their hidden <select>, which stays the single source
// of truth read by fetchGames()/newBotGame().
function wireChips(selector, selectId, datasetKey) {
  document.querySelectorAll(selector).forEach((chip) => {
    chip.onclick = () => {
      $(selectId).value = chip.dataset[datasetKey];
      document.querySelectorAll(selector).forEach((c) => {
        const on = c === chip;
        c.classList.toggle('active', on);
        c.setAttribute('aria-pressed', String(on));
      });
    };
  });
}
wireChips('.source-chip', 'import-source', 'source');
wireChips('.strength-chip', 'bot-level', 'level');
wireChips('.color-chip', 'bot-color', 'color');
function setImportTab(pgn) {
  $('import-user-panel').hidden = pgn;
  $('import-pgn-panel').hidden = !pgn;
  $('import-tab-user').classList.toggle('active', !pgn);
  $('import-tab-pgn').classList.toggle('active', pgn);
  $('import-tab-user').setAttribute('aria-selected', String(!pgn));
  $('import-tab-pgn').setAttribute('aria-selected', String(pgn));
}
// Mobile import popup (bottom sheet). Desktop: card stays inline, these are no-ops.
const importMq = window.matchMedia('(max-width: 980px)');
let importLastFocus = null;
function isImportOpen() { return document.body.classList.contains('import-open'); }
// Keyboard-safe sheet geometry: track the visual viewport so an overlay
// on-screen keyboard (layout viewport unchanged, visual viewport shrunk)
// lifts the sheet above the keyboard instead of covering the username
// input and Fetch/Review actions. CSS consumes the two custom properties.
function syncImportViewport() {
  if (!isImportOpen()) return;
  const vv = window.visualViewport;
  const vvHeight = vv ? vv.height : window.innerHeight;
  const kbInset = vv ? Math.max(0, window.innerHeight - (vv.offsetTop + vv.height)) : 0;
  const root = document.documentElement.style;
  root.setProperty('--import-vv-height', `${Math.round(vvHeight)}px`);
  root.setProperty('--import-kb-inset', `${Math.round(kbInset)}px`);
  document.body.classList.toggle('import-keyboard', kbInset > 80);
}
function clearImportViewport() {
  const root = document.documentElement.style;
  root.removeProperty('--import-vv-height');
  root.removeProperty('--import-kb-inset');
  document.body.classList.remove('import-keyboard');
}
window.visualViewport?.addEventListener('resize', syncImportViewport);
window.visualViewport?.addEventListener('scroll', syncImportViewport);
// Keep the focused field (and its row's action) inside the visible sheet
// area once the keyboard has finished animating.
$('import-card').addEventListener('focusin', (e) => {
  if (!isImportOpen()) return;
  const el = e.target as HTMLElement;
  if (el.matches('input,textarea,select'))
    setTimeout(() => { syncImportViewport(); el.scrollIntoView({ block: 'nearest' }); }, 60);
});
// Background regions made inert while the mobile sheet is modal. The card
// lives inside .side-col > #tab-review, so inert its siblings, not ancestors.
function importBackground() {
  return [...document.querySelectorAll('header, .board-col, #btn-import-open, .side-col > .tabpane:not(#tab-review), #tab-review > *:not(#import-card):not(#import-backdrop)')];
}
function openImport() {
  if (!importMq.matches) return;
  importLastFocus = document.activeElement;
  document.body.classList.add('import-open');
  $('import-backdrop').hidden = false;
  // Dialog semantics only while it actually is a mobile modal popup;
  // the desktop inline card is a plain card (no role/aria-modal).
  $('import-card').setAttribute('role', 'dialog');
  $('import-card').setAttribute('aria-modal', 'true');
  $('btn-import-open').setAttribute('aria-expanded', 'true');
  importBackground().forEach((el: any) => { el.inert = true; });
  syncImportViewport();
  const target = $('import-pgn-panel').hidden ? $('import-user') : $('pgn-input');
  requestAnimationFrame(() => target.focus({ preventScroll: true }));
}
function closeImport() {
  if (!isImportOpen()) return;
  document.body.classList.remove('import-open');
  clearImportViewport();
  $('import-backdrop').hidden = true;
  $('import-card').removeAttribute('role');
  $('import-card').removeAttribute('aria-modal');
  $('btn-import-open').setAttribute('aria-expanded', 'false');
  importBackground().forEach((el: any) => { el.inert = false; });
  // Restore focus; after a resize to desktop the opener is display:none,
  // so fall back to the (now inline) card itself instead of losing focus.
  if (importLastFocus?.focus && importLastFocus.offsetParent !== null) importLastFocus.focus({ preventScroll: true });
  else { $('import-card').setAttribute('tabindex', '-1'); $('import-card').focus({ preventScroll: true }); }
}
$('btn-import-open').onclick = openImport;
$('btn-import-close').onclick = closeImport;
$('import-backdrop').onclick = closeImport;
document.addEventListener('keydown', (e) => {
  if (!isImportOpen()) return;
  if (e.key === 'Escape') { e.preventDefault(); closeImport(); return; }
  if (e.key !== 'Tab') return;
  const items = [...$('import-card').querySelectorAll('button,input,select,textarea,[tabindex]')]
    .filter((el) => !el.hidden && !el.disabled && el.offsetParent !== null);
  if (!items.length) return;
  const first = items[0], last = items[items.length - 1];
  if (!$('import-card').contains(document.activeElement)) {
    e.preventDefault(); (e.shiftKey ? last : first).focus(); return;
  }
  if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
  else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
});
importMq.addEventListener?.('change', (e) => { if (!e.matches) closeImport(); });
$('import-tab-user').onclick = () => setImportTab(false);
$('import-tab-pgn').onclick = () => setImportTab(true);

$('btn-start').onclick = () => replayStep(() => goToPly(0));
$('btn-prev').onclick = () => replayStep(() => goToPly(state.ply - 1));
$('btn-play').onclick = togglePlay;
$('btn-next').onclick = () => replayStep(() => goToPly(state.ply + 1));
$('btn-end').onclick = () => replayStep(() => { if (state.game) goToPly(state.game.moves.length); });
$('btn-flip').onclick = () => { state.orientation = state.orientation === 'w' ? 'b' : 'w'; renderBoard(); };
$('chk-arrow').onchange = renderBoard;
document.addEventListener('keydown', (e) => {
  if (isImportOpen()) return; // modal sheet: background shortcuts must not move the board
  if ((e.target as any).matches('input,textarea,select')) return;
  if (!canUseReplayControls(state.tab)) return;
  if (e.key === 'ArrowLeft') replayStep(() => goToPly(state.ply - 1));
  if (e.key === 'ArrowRight') replayStep(() => goToPly(state.ply + 1));
});
$('btn-sample').onclick = () => { $('pgn-input').value = SAMPLE_PGN; loadPgn(SAMPLE_PGN); closeImport(); };
$('pgn-file').onchange = async (e) => {
  const file = e.target.files[0];
  if (!file) return;
  const text = await file.text();
  $('pgn-input').value = text;
  try { loadPgn(text); } catch (err) { $('import-error').textContent = err.message; }
};
$('btn-fetch-games').onclick = fetchGames;
$('import-user').addEventListener('keydown', (e) => { if (e.key === 'Enter') fetchGames(); });
$('btn-review').onclick = () => {
  const pgn = $('pgn-input').value.trim();
  try {
    if (pgn && (!state.game || state.game.pgn !== pgn)) loadPgn(pgn);
    $('import-error').textContent = '';
    runReview();
  } catch (err) { $('import-error').textContent = 'PGN error: ' + err.message; }
};
$('btn-cancel').onclick = () => { state.cancelReview = true; engine.stop(state.reviewToken); };
$('btn-retry').onclick = startRetry;
$('btn-to-analysis').onclick = () => {
  state.analysis.load(state.game.fens[state.ply]);
  state.analysisHistory = [];
  (document.querySelector('[data-tab="analysis"]') as any).click();
};
$('btn-load-fen').onclick = () => {
  try {
    state.analysis.load($('fen-input').value.trim());
    state.analysisHistory = [];
    renderBoard(); analyzePosition();
  } catch (err) { $('analysis-lines').innerHTML = `<p class="error">Invalid FEN: ${escapeHtml(err.message)}</p>`; }
};
$('btn-reset-analysis').onclick = () => {
  state.analysis = new Chess(); state.analysisHistory = [];
  renderBoard(); analyzePosition();
};
$('btn-undo-analysis').onclick = () => {
  state.analysis.undo(); state.analysisHistory.pop();
  renderBoard(); analyzePosition();
};
$('btn-copy-fen').onclick = () => navigator.clipboard?.writeText(state.analysis.fen());
$('analysis-multipv').onchange = analyzePosition;
$('btn-new-bot').onclick = newBotGame;
$('btn-takeback').onclick = () => {
  if (!state.bot) return;
  const bot = state.bot;
  bot.gen++; // invalidate any in-flight bot search
  engine.stop(bot.searchToken);
  // Undo back to the user's turn: 1 ply while bot is thinking, else 2.
  let undone = 0;
  while (bot.chess.history().length && undone < 2) {
    bot.chess.undo(); undone++;
    if (bot.chess.turn() === bot.color && undone >= 1 && bot.chess.history().length % 2 === (bot.color === 'w' ? 0 : 1)) break;
  }
  bot.over = false;
  $('btn-review-bot').hidden = true;
  $('bot-status').textContent = bot.chess.turn() === bot.color ? 'Your move.' : 'Bot is thinking…';
  renderBoard();
  if (bot.chess.turn() !== bot.color) botMove();
};
$('btn-resign').onclick = () => {
  if (!state.bot) return;
  state.bot.gen++;
  engine.stop(state.bot.searchToken);
  state.bot.over = true;
  $('bot-status').textContent = 'You resigned. Bot wins.';
  $('btn-review-bot').hidden = false;
};
$('btn-review-bot').onclick = () => {
  const pgn = state.bot.chess.pgn();
  $('pgn-input').value = pgn;
  (document.querySelector('[data-tab="review"]') as any).click();
  loadPgn(pgn);
  runReview();
};

// Init with sample game loaded (not reviewed yet)
syncReplayControls();
loadPgn(SAMPLE_PGN);
goToPly(0);
engine.ready.then(() => renderBoard(), () => renderBoard());
