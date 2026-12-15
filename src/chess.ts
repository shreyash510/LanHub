/**
 * The rules of chess. No VS Code and no network code inside.
 *
 * Squares are numbers 0 to 63: 0 is a8 (top left for White), 63 is h1.
 * White pieces are capital letters (KQRBNP), Black pieces are small letters,
 * and "." is an empty square.
 */

export type Color = 'w' | 'b';

export interface Position {
  /** 64 letters, one per square. */
  board: string;
  turn: Color;
  /** Castling still allowed: some of "KQkq". */
  castling: string;
  /** The square a pawn just jumped over, or -1. */
  ep: number;
  /** Half moves since the last capture or pawn move (100 = draw). */
  half: number;
}

export interface Move {
  from: number;
  to: number;
  promo?: 'q' | 'r' | 'b' | 'n';
}

export const START: Position = {
  board: 'rnbqkbnrpppppppp' + '.'.repeat(32) + 'PPPPPPPPRNBQKBNR',
  turn: 'w',
  castling: 'KQkq',
  ep: -1,
  half: 0,
};

const DIAGONAL = [[-1, -1], [-1, 1], [1, -1], [1, 1]];
const STRAIGHT = [[-1, 0], [1, 0], [0, -1], [0, 1]];
const ALL = [...DIAGONAL, ...STRAIGHT];
const KNIGHT = [[-2, -1], [-2, 1], [-1, -2], [-1, 2], [1, -2], [1, 2], [2, -1], [2, 1]];
const PROMOS = ['q', 'r', 'b', 'n'] as const;

/** Moving from or to one of these squares ends that castling right. */
const CASTLE_SQUARES: Record<number, string> = { 0: 'q', 4: 'kq', 7: 'k', 56: 'Q', 60: 'KQ', 63: 'K' };

export const other = (c: Color): Color => (c === 'w' ? 'b' : 'w');

function colorOf(p: string): Color | undefined {
  return p === '.' ? undefined : p < 'a' ? 'w' : 'b';
}

/** The square `dr` rows and `df` columns away, or -1 when off the board. */
function step(sq: number, dr: number, df: number): number {
  const r = (sq >> 3) + dr;
  const f = (sq & 7) + df;
  return r < 0 || r > 7 || f < 0 || f > 7 ? -1 : r * 8 + f;
}

export function squareName(sq: number): string {
  return 'abcdefgh'[sq & 7] + (8 - (sq >> 3));
}

/** Can `by` capture on this square? */
function attacked(board: string, sq: number, by: Color): boolean {
  const own = (p: string) => (by === 'w' ? p.toUpperCase() : p);
  const at = (dr: number, df: number) => {
    const t = step(sq, dr, df);
    return t < 0 ? '.' : board[t];
  };
  // A white pawn attacks upwards, so it stands one row below the square.
  const pawnRow = by === 'w' ? 1 : -1;
  if (at(pawnRow, -1) === own('p') || at(pawnRow, 1) === own('p')) return true;
  if (KNIGHT.some(([r, f]) => at(r, f) === own('n'))) return true;
  if (ALL.some(([r, f]) => at(r, f) === own('k'))) return true;
  const slides = (dirs: number[][], piece: string) =>
    dirs.some(([r, f]) => {
      for (let t = step(sq, r, f); t >= 0; t = step(t, r, f)) {
        if (board[t] !== '.') return board[t] === own(piece) || board[t] === own('q');
      }
      return false;
    });
  return slides(DIAGONAL, 'b') || slides(STRAIGHT, 'r');
}

export function inCheck(pos: Position, color: Color = pos.turn): boolean {
  return attacked(pos.board, pos.board.indexOf(color === 'w' ? 'K' : 'k'), other(color));
}

/** Moves the pieces could make, without looking at the safety of the king. */
function roughMoves(pos: Position): Move[] {
  const { board, turn } = pos;
  const moves: Move[] = [];
  for (let from = 0; from < 64; from++) {
    const piece = board[from];
    if (colorOf(piece) !== turn) continue;
    const kind = piece.toLowerCase();

    if (kind === 'p') {
      const dir = turn === 'w' ? -1 : 1;
      const row = from >> 3;
      const add = (to: number) => {
        if (to >> 3 === 0 || to >> 3 === 7) for (const promo of PROMOS) moves.push({ from, to, promo });
        else moves.push({ from, to });
      };
      const one = step(from, dir, 0);
      if (board[one] === '.') {
        add(one);
        const two = step(from, 2 * dir, 0);
        if (row === (turn === 'w' ? 6 : 1) && board[two] === '.') add(two);
      }
      for (const df of [-1, 1]) {
        const to = step(from, dir, df);
        if (to >= 0 && (colorOf(board[to]) === other(turn) || to === pos.ep)) add(to);
      }
      continue;
    }

    const far = kind === 'b' || kind === 'r' || kind === 'q';
    const dirs = kind === 'n' ? KNIGHT : kind === 'b' ? DIAGONAL : kind === 'r' ? STRAIGHT : ALL;
    for (const [r, f] of dirs) {
      for (let to = step(from, r, f); to >= 0; to = step(to, r, f)) {
        if (colorOf(board[to]) !== turn) moves.push({ from, to });
        if (!far || board[to] !== '.') break;
      }
    }

    if (kind === 'k') {
      const foe = other(turn);
      const safe = (...sqs: number[]) => sqs.every((s) => !attacked(board, s, foe));
      const empty = (...sqs: number[]) => sqs.every((s) => board[s] === '.');
      const can = (right: string) => pos.castling.includes(turn === 'w' ? right.toUpperCase() : right);
      if (can('k') && empty(from + 1, from + 2) && safe(from, from + 1, from + 2)) moves.push({ from, to: from + 2 });
      if (can('q') && empty(from - 1, from - 2, from - 3) && safe(from, from - 1, from - 2)) {
        moves.push({ from, to: from - 2 });
      }
    }
  }
  return moves;
}

/** The position after a move. The move must be a legal one. */
export function play(pos: Position, m: Move): Position {
  const b = pos.board.split('');
  const piece = b[m.from];
  const kind = piece.toLowerCase();
  const capture = b[m.to] !== '.';
  b[m.to] = m.promo ? (pos.turn === 'w' ? m.promo.toUpperCase() : m.promo) : piece;
  b[m.from] = '.';
  if (kind === 'p' && m.to === pos.ep) b[m.to + (pos.turn === 'w' ? 8 : -8)] = '.';
  if (kind === 'k' && Math.abs(m.to - m.from) === 2) {
    const [rookFrom, rookTo] = m.to > m.from ? [m.to + 1, m.to - 1] : [m.to - 2, m.to + 1];
    b[rookTo] = b[rookFrom];
    b[rookFrom] = '.';
  }
  const gone = (CASTLE_SQUARES[m.from] ?? '') + (CASTLE_SQUARES[m.to] ?? '');
  return {
    board: b.join(''),
    turn: other(pos.turn),
    castling: [...pos.castling].filter((c) => !gone.includes(c)).join(''),
    ep: kind === 'p' && Math.abs(m.to - m.from) === 16 ? (m.from + m.to) / 2 : -1,
    half: kind === 'p' || capture ? 0 : pos.half + 1,
  };
}

/** Every move the player may make now. */
export function legalMoves(pos: Position): Move[] {
  return roughMoves(pos).filter((m) => !inCheck(play(pos, m), pos.turn));
}

/** A move in chess writing, like "Nf3" or "exd5+". */
export function moveText(pos: Position, m: Move): string {
  const piece = pos.board[m.from].toUpperCase();
  const capture = pos.board[m.to] !== '.' || (piece === 'P' && m.to === pos.ep);
  let text: string;
  if (piece === 'K' && Math.abs(m.to - m.from) === 2) {
    text = m.to > m.from ? 'O-O' : 'O-O-O';
  } else if (piece === 'P') {
    text = (capture ? squareName(m.from)[0] + 'x' : '') + squareName(m.to) + (m.promo ? '=' + m.promo.toUpperCase() : '');
  } else {
    // Two of the same piece can go there: say which one.
    const twins = legalMoves(pos).filter(
      (x) => x.to === m.to && x.from !== m.from && pos.board[x.from] === pos.board[m.from]
    );
    const [file, row] = squareName(m.from);
    let which = '';
    if (twins.length) {
      if (!twins.some((x) => (x.from & 7) === (m.from & 7))) which = file;
      else if (!twins.some((x) => x.from >> 3 === m.from >> 3)) which = row;
      else which = file + row;
    }
    text = piece + which + (capture ? 'x' : '') + squareName(m.to);
  }
  const next = play(pos, m);
  if (inCheck(next)) text += legalMoves(next).length ? '+' : '#';
  return text;
}

/** Two positions with the same key count as "the same position" for a draw. */
export function positionKey(pos: Position): string {
  const epCounts =
    pos.ep >= 0 && legalMoves(pos).some((m) => m.to === pos.ep && pos.board[m.from].toLowerCase() === 'p');
  return [pos.board, pos.turn, pos.castling, epCounts ? pos.ep : '-'].join(' ');
}

/** True when neither side has enough pieces left to win. */
function tooFewPieces(board: string): boolean {
  const left = [...board].map((p, sq) => ({ p: p.toLowerCase(), sq })).filter((x) => x.p !== '.' && x.p !== 'k');
  if (left.length === 0) return true;
  if (left.length === 1) return left[0].p === 'n' || left[0].p === 'b';
  // Only bishops, all on the same square color.
  const shade = (sq: number) => ((sq >> 3) + (sq & 7)) % 2;
  return left.every((x) => x.p === 'b' && shade(x.sq) === shade(left[0].sq));
}

export type End = { winner?: Color; why: string };

/** Is the game over? `keys` are the keys of all positions so far, this one included. */
export function findEnd(pos: Position, keys: string[]): End | undefined {
  if (!legalMoves(pos).length) {
    return inCheck(pos) ? { winner: other(pos.turn), why: 'checkmate' } : { why: 'no moves left (stalemate)' };
  }
  if (tooFewPieces(pos.board)) return { why: 'not enough pieces to win' };
  if (pos.half >= 100) return { why: '50 moves with no capture or pawn move' };
  const now = keys[keys.length - 1];
  if (keys.filter((k) => k === now).length >= 3) return { why: 'the same position came 3 times' };
  return undefined;
}
