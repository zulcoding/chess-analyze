// Pure chess-review math, shared by the browser app and node tests.
// Win% / accuracy formulas follow Lichess's open accuracy model.

export function winPercent(cp) {
  if (cp === null || cp === undefined || Number.isNaN(cp)) return 50;
  const clamped = Math.max(-1500, Math.min(1500, cp));
  return 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * clamped)) - 1);
}

// score: {cp} or {mate} from the side-to-move perspective -> cp from White perspective
export function scoreToWhiteCp(score, turn) {
  if (!score) return 0;
  let cp;
  if (score.mate !== undefined && score.mate !== null) {
    cp = score.mate > 0 ? 1500 - Math.min(100, score.mate) : -1500 - Math.max(-100, score.mate);
    if (score.mate === 0) cp = -1500; // side to move is checkmated
  } else {
    cp = score.cp ?? 0;
  }
  return turn === 'w' ? cp : -cp;
}

export function moveAccuracy(winBefore, winAfter) {
  const loss = Math.max(0, winBefore - winAfter);
  const acc = 103.1668 * Math.exp(-0.04354 * loss) - 3.1669;
  return Math.max(0, Math.min(100, acc));
}

// Volatility-weighted mean blended with harmonic mean (Lichess-style, simplified windows).
export function gameAccuracy(winPercentsWhite, moves) {
  // moves: [{color:'w'|'b', winBefore, winAfter}] win from mover perspective
  const byColor = { w: [], b: [] };
  for (const m of moves) byColor[m.color].push(moveAccuracy(m.winBefore, m.winAfter));
  const result = {};
  for (const color of ['w', 'b']) {
    const accs = byColor[color];
    if (!accs.length) { result[color] = null; continue; }
    const harmonic = accs.length / accs.reduce((s, a) => s + 1 / Math.max(1, a), 0);
    const mean = accs.reduce((s, a) => s + a, 0) / accs.length;
    result[color] = Math.round(((harmonic + mean) / 2) * 10) / 10;
  }
  return result;
}

export const LABELS = {
  brilliant: { text: 'Brilliant', icon: '!!', color: '#26c2a3' },
  great: { text: 'Great', icon: '!', color: '#5b8bb0' },
  best: { text: 'Best', icon: '★', color: '#81b64c' },
  excellent: { text: 'Excellent', icon: '✓', color: '#96bc4b' },
  good: { text: 'Good', icon: '✓', color: '#a3b18a' },
  book: { text: 'Book', icon: '📖', color: '#a88865' },
  inaccuracy: { text: 'Inaccuracy', icon: '?!', color: '#f0c15c' },
  mistake: { text: 'Mistake', icon: '?', color: '#e6912c' },
  miss: { text: 'Miss', icon: '✕', color: '#e07a5f' },
  blunder: { text: 'Blunder', icon: '??', color: '#ca3431' },
};

// ctx: {loss (win% points lost), isBest, gapToSecond (win% between best and 2nd line),
//       sacrifice (material points given up, net), winBefore, winAfter, isBook,
//       mateBefore (mover had forced mate), mateAfter}
export function classify(ctx) {
  const { loss, isBest, gapToSecond = 0, sacrifice = 0, winBefore = 50, winAfter = 50,
          isBook = false, mateBefore = false, mateAfter = false } = ctx;
  if (isBook && loss <= 3) return 'book';
  if (loss <= 2 && sacrifice >= 2 && winAfter >= 45 && !mateBefore) return 'brilliant';
  if (loss <= 2 && gapToSecond >= 12 && winBefore < 97) return 'great';
  if (isBest) return 'best';
  if (loss <= 2) return 'excellent';
  if (loss <= 5) return 'good';
  // Missed a forced mate or a clearly winning continuation
  if ((mateBefore && !mateAfter) || (winBefore >= 88 && loss >= 14)) return 'miss';
  if (loss <= 9) return 'inaccuracy';
  if (loss <= 18) return 'mistake';
  return 'blunder';
}

export function formatEval(whiteCp, mateWhite) {
  if (mateWhite !== null && mateWhite !== undefined) {
    return (mateWhite > 0 ? 'M' : '-M') + Math.abs(mateWhite);
  }
  const v = whiteCp / 100;
  return (v > 0 ? '+' : '') + v.toFixed(1);
}

// Validate a cached review payload against the exact game it claims to describe.
export function validateReviewCache(payload, { pgnHash, depth, moves }) {
  if (!payload || payload.v !== 3) return null;
  if (payload.pgnHash !== pgnHash || payload.depth !== depth) return null;
  const r = payload.review;
  if (!r || !Array.isArray(r.positions) || !Array.isArray(r.labels)) return null;
  if (r.positions.length !== moves + 1 || r.labels.length !== moves) return null;
  if (!r.accuracy || typeof r.accuracy !== 'object') return null;
  if (!r.positions.every((p) => p && Number.isFinite(p.whiteCp))) return null;
  if (!r.labels.every((l) => Object.prototype.hasOwnProperty.call(LABELS, l))) return null;
  return r;
}
