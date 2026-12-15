/**
 * Ludo rules (2–4 players). No VS Code, no network.
 *
 * Each player has 4 pieces. A piece's place is counted from its own start:
 *   -1        at home (the yard), needs a 6 to come out
 *   0 … 50    on the shared track (51 squares)
 *   51 … 55   on its own coloured path to the middle
 *   56        in the middle (finished)
 * Seats: 0 Red, 1 Green, 2 Yellow, 3 Blue (clockwise).
 */

export const LUDO_NAMES = ['Red', 'Green', 'Yellow', 'Blue'] as const;
export const YARD = -1;
export const DONE = 56;
/** Where each colour starts on the shared track (52 squares, 0 = Red's start). */
export const LUDO_START = [0, 13, 26, 39];
/** Squares where nobody can be caught: the four starts and the four stars. */
export const LUDO_SAFE = new Set([0, 8, 13, 21, 26, 34, 39, 47]);

/** Square on the shared track (0–51) for a piece at place `p`, or undefined if it is not on it. */
export function trackSquare(seat: number, p: number): number | undefined {
  return p >= 0 && p <= 50 ? (LUDO_START[seat] + p) % 52 : undefined;
}

export function canMove(p: number, dice: number): boolean {
  if (p === YARD) return dice === 6;
  if (p >= DONE) return false;
  return p + dice <= DONE;
}

/** Which of these pieces can move with this roll. */
export function movable(pieces: number[], dice: number): number[] {
  const out: number[] = [];
  pieces.forEach((p, i) => {
    if (canMove(p, dice)) out.push(i);
  });
  return out;
}

export interface LudoMoveResult {
  /** All pieces after the move. */
  pieces: number[][];
  /** Seats whose piece was sent back home. */
  caught: number[];
  /** The piece reached the middle. */
  home: boolean;
  /** The player now has all 4 pieces in the middle. */
  won: boolean;
}

/** Move piece `piece` of `seat` by `dice`. Returns undefined if that move is not allowed. */
export function ludoMove(pieces: number[][], seat: number, piece: number, dice: number): LudoMoveResult | undefined {
  const mine = pieces[seat];
  if (!mine || !Number.isInteger(piece) || piece < 0 || piece >= mine.length) return undefined;
  const p = mine[piece];
  if (!canMove(p, dice)) return undefined;
  const to = p === YARD ? 0 : p + dice;
  const next = pieces.map((list) => [...list]);
  next[seat][piece] = to;
  const caught: number[] = [];
  const sq = trackSquare(seat, to);
  if (sq !== undefined && !LUDO_SAFE.has(sq)) {
    next.forEach((list, s) => {
      if (s === seat) return;
      list.forEach((q, i) => {
        if (trackSquare(s, q) === sq) {
          list[i] = YARD;
          if (!caught.includes(s)) caught.push(s);
        }
      });
    });
  }
  return { pieces: next, caught, home: to === DONE, won: next[seat].every((q) => q === DONE) };
}

/** The next seat that is playing, after `seat` (clockwise). */
export function nextSeat(seats: boolean[], seat: number): number {
  for (let k = 1; k <= 4; k++) {
    const s = (seat + k) % 4;
    if (seats[s]) return s;
  }
  return seat;
}
