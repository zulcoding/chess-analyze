// Chessground (lichess, GPL-3.0-or-later) board integration helpers.
// Pure mapping functions so dests/arrows/badge shapes are unit-testable
// without a DOM; app.ts owns the Chessground instance.
export type Key = string;

export function legalDests(moves: { from: string; to: string }[]): Map<Key, Key[]> {
  const dests = new Map<Key, Key[]>();
  for (const m of moves) {
    const list = dests.get(m.from) || [];
    if (!list.includes(m.to)) list.push(m.to);
    dests.set(m.from, list);
  }
  return dests;
}

export interface ArrowSpec { from: string; to: string; brush: string }
export function arrowShapes(arrows: ArrowSpec[]) {
  return arrows
    .filter((a) => a.from && a.to && a.from !== a.to)
    .map((a) => ({ orig: a.from, dest: a.to, brush: a.brush }));
}

// Classification badge as a chessground customSvg shape pinned to the
// played move's destination square (top-right corner of the square).
export function badgeShape(square: string, icon: string, color: string) {
  const text = icon.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  return {
    orig: square,
    brush: 'badge',
    customSvg: {
      html: `<g transform="translate(70,8)"><circle r="16" fill="${color}" stroke="rgba(0,0,0,.45)" stroke-width="2"/><text text-anchor="middle" dy="6" font-size="${icon.length > 1 ? 17 : 20}" font-weight="800" fill="#fff">${text}</text></g>`,
    },
  };
}

export const BOARD_BRUSHES = {
  green: { key: 'green', color: '#7da05c', opacity: 0.85, lineWidth: 10 },
  red: { key: 'red', color: '#c0564f', opacity: 0.55, lineWidth: 8 },
  grey: { key: 'grey', color: '#a3a099', opacity: 0.5, lineWidth: 7 },
  badge: { key: 'badge', color: '#000000', opacity: 1, lineWidth: 10 },
};
