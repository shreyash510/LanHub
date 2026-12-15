/**
 * Tic-tac-toe rules. The board is 9 characters, row by row from the top left:
 * "X", "O" or "." (empty). X always starts.
 */

export const TTT_EMPTY = '.........';

const LINES = [
  [0, 1, 2], [3, 4, 5], [6, 7, 8], // rows
  [0, 3, 6], [1, 4, 7], [2, 5, 8], // columns
  [0, 4, 8], [2, 4, 6], // diagonals
];

/** "X" or "O" if they have three in a row, with the squares of that row. */
export function tttWinner(board: string): { mark: 'X' | 'O'; line: number[] } | undefined {
  for (const line of LINES) {
    const [a, b, c] = line;
    const m = board[a];
    if ((m === 'X' || m === 'O') && board[b] === m && board[c] === m) return { mark: m, line };
  }
  return undefined;
}

export const tttFull = (board: string) => !board.includes('.');

/** Whose turn it is: X when an even number of marks are down. */
export function tttTurn(board: string): 'X' | 'O' {
  const marks = board.replace(/\./g, '').length;
  return marks % 2 === 0 ? 'X' : 'O';
}

/** Squares you can still play. */
export function tttFree(board: string): number[] {
  const out: number[] = [];
  for (let i = 0; i < 9; i++) if (board[i] === '.') out.push(i);
  return out;
}

/** Put a mark down. Returns the new board, or undefined if not allowed. */
export function tttPlay(board: string, square: number, mark: 'X' | 'O'): string | undefined {
  if (!Number.isInteger(square) || square < 0 || square > 8 || board[square] !== '.') return undefined;
  if (tttWinner(board) || tttTurn(board) !== mark) return undefined;
  return board.slice(0, square) + mark + board.slice(square + 1);
}

/** "top left", "center", ... for the moves list. */
export function tttSquareName(i: number): string {
  const row = ['top', 'middle', 'bottom'][Math.floor(i / 3)];
  const col = ['left', 'center', 'right'][i % 3];
  return i === 4 ? 'center' : `${row} ${col}`;
}
