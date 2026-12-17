import { Color, inCheck, legalMoves, Move, play, Position } from './chess';
import { ludoMove, YARD } from './ludo';
import { ahead, Dir, SNAKE_H, SNAKE_W, SnakeBoard } from './snake';
import { tttFree, tttWinner } from './ttt';
import { BLAST, TANK_W, TankBoard, tankFly } from './tanks';

/**
 * The bot: plays when nobody else is around. Not too strong, not silly.
 * No network and no VS Code: the room owner's computer asks it for a move (zone.ts).
 */

/** Bots sit in rooms like people; their ids start with this, so the network never tries to reach them. */
export const BOT_PREFIX = 'bot:';
export const isBot = (id: string | undefined) => !!id && id.startsWith(BOT_PREFIX);

// ── Chess: looks two moves ahead, counts the pieces, and never misses a mate in one ──

const VALUE: Record<string, number> = { p: 1, n: 3, b: 3.2, r: 5, q: 9, k: 0 };

/** Pieces of White minus pieces of Black, with a little bonus for the middle of the board. */
function material(pos: Position): number {
  let score = 0;
  for (let sq = 0; sq < 64; sq++) {
    const c = pos.board[sq];
    if (!c || c === '.') continue;
    const v = VALUE[c.toLowerCase()] ?? 0;
    const x = sq % 8;
    const y = Math.floor(sq / 8);
    const centre = (3.5 - Math.abs(3.5 - x)) * (3.5 - Math.abs(3.5 - y)) * 0.01;
    score += (c === c.toUpperCase() ? 1 : -1) * (v + (c.toLowerCase() === 'k' ? 0 : centre));
  }
  return score;
}

/** Score of a position for `me` after the other side's best answer (two moves deep). */
function after(pos: Position, me: Color): number {
  const sign = me === 'w' ? 1 : -1;
  const replies = legalMoves(pos);
  if (!replies.length) return inCheck(pos) ? 1000 : 0; // they are mated, or stalemate
  let worst = Infinity;
  for (const r of replies) {
    const p2 = play(pos, r);
    const mateMe = !legalMoves(p2).length && inCheck(p2);
    const s = mateMe ? -1000 : sign * material(p2);
    if (s < worst) worst = s;
  }
  return worst;
}

export function chessBotMove(pos: Position, rand: () => number = Math.random): Move | undefined {
  const moves = legalMoves(pos);
  let best: Move | undefined;
  let bestScore = -Infinity;
  for (const m of moves) {
    // A little chance, so it does not play the same game every time.
    const s = after(play(pos, m), pos.turn) + rand() * 0.3;
    if (s > bestScore) {
      bestScore = s;
      best = m;
    }
  }
  return best;
}

// ── Tic-tac-toe: wins when it can, blocks, otherwise takes the middle, a corner, or any square ──

export function tttBotMove(board: string, mark: 'X' | 'O', rand: () => number = Math.random): number | undefined {
  const free = tttFree(board);
  if (!free.length) return undefined;
  const them = mark === 'X' ? 'O' : 'X';
  const wins = (m: string) => free.find((i) => tttWinner(board.slice(0, i) + m + board.slice(i + 1))?.mark === m);
  const win = wins(mark);
  if (win !== undefined) return win;
  const block = wins(them);
  // Sometimes it does not see the block, so it can be beaten.
  if (block !== undefined && rand() < 0.85) return block;
  if (free.includes(4)) return 4;
  const corners = free.filter((i) => [0, 2, 6, 8].includes(i));
  const pick = corners.length ? corners : free;
  return pick[Math.floor(rand() * pick.length)];
}

// ── Ludo: finishes, catches, brings pieces out, otherwise moves the piece that is furthest ──

export function ludoBotPiece(pieces: number[][], seat: number, dice: number, can: number[]): number {
  let best = can[0];
  let bestScore = -Infinity;
  for (const piece of can) {
    const r = ludoMove(pieces, seat, piece, dice);
    if (!r) continue;
    const from = pieces[seat][piece];
    const score = (r.won ? 1000 : 0) + (r.home ? 200 : 0) + r.caught.length * 150 + (from === YARD ? 100 : 0) + Math.max(0, from);
    if (score > bestScore) {
      bestScore = score;
      best = piece;
    }
  }
  return best;
}

// ── Tank Battle: tries many shots in its head, takes the one that lands nearest a tank, then misses a little ──

export function tankBotAim(b: TankBoard, seat: number, rand: () => number = Math.random): { angle: number; power: number } {
  const me = b.tanks[seat]!;
  // The weakest enemy tank first (it is closest to losing).
  const targets = b.tanks
    .map((t, i) => ({ t, i }))
    .filter((x) => x.i !== seat && x.t?.alive)
    .sort((p, q) => p.t!.hp - q.t!.hp);
  let best = { angle: me.x < TANK_W / 2 ? 45 : 135, power: 60, err: Infinity };
  for (const { t, i } of targets) {
    const right = t!.x > me.x;
    for (let angle = right ? 15 : 95; angle <= (right ? 85 : 165); angle += 3) {
      for (let power = 15; power <= 100; power += 3) {
        const fly = tankFly(b, seat, angle, power);
        let err = fly.hit === i ? 0 : fly.boom ? Math.abs(fly.boom[0] - t!.x) : 99;
        if (fly.boom && Math.abs(fly.boom[0] - me.x) <= BLAST + 1) err += 50; // not too close to itself
        if (err < best.err) best = { angle, power, err };
      }
    }
  }
  return {
    angle: Math.max(0, Math.min(180, best.angle + Math.round((rand() - 0.5) * 6))),
    power: Math.max(1, Math.min(100, best.power + Math.round((rand() - 0.5) * 8))),
  };
}

// ── Snake: stays alive first (no bodies ahead, room to move), then goes for the nearest food ──

const OPPOSITE: Record<Dir, Dir> = { u: 'd', d: 'u', l: 'r', r: 'l' };

/** Shortest way between two cells on a board that wraps around. */
function distance(a: number, b: number): number {
  const dx = Math.abs((a % SNAKE_W) - (b % SNAKE_W));
  const dy = Math.abs(Math.floor(a / SNAKE_W) - Math.floor(b / SNAKE_W));
  return Math.min(dx, SNAKE_W - dx) + Math.min(dy, SNAKE_H - dy);
}

/** How many free cells can be reached from here (up to a limit): avoids running into a dead end. */
function room(start: number, blocked: Set<number>, limit = 60): number {
  const seen = new Set<number>([start]);
  const todo = [start];
  while (todo.length && seen.size < limit) {
    const c = todo.pop()!;
    for (const d of ['u', 'd', 'l', 'r'] as Dir[]) {
      const n = ahead(c, d);
      if (!seen.has(n) && !blocked.has(n)) {
        seen.add(n);
        todo.push(n);
      }
    }
  }
  return seen.size;
}

export function snakeBotDir(b: SnakeBoard, seat: number): Dir | undefined {
  const me = b.snakes[seat];
  if (!me?.alive || !me.body.length) return undefined;
  const head = me.body[0];
  const blocked = new Set<number>();
  for (const s of b.snakes) if (s?.alive) for (const c of s.body.slice(0, -1)) blocked.add(c); // tails move away
  // Cells other heads could move into next: risky.
  const risky = new Set<number>();
  b.snakes.forEach((s, i) => {
    if (i !== seat && s?.alive) for (const d of ['u', 'd', 'l', 'r'] as Dir[]) risky.add(ahead(s.body[0], d));
  });
  const food = b.food.length ? b.food : [head];
  let best: Dir | undefined;
  let bestScore = -Infinity;
  for (const d of ['u', 'd', 'l', 'r'] as Dir[]) {
    if (d === OPPOSITE[me.dir]) continue;
    const n = ahead(head, d);
    if (blocked.has(n)) continue;
    const space = room(n, blocked);
    const near = Math.min(...food.map((f) => distance(n, f)));
    const score = (space >= Math.min(60, me.body.length + 5) ? 1000 : space * 10) - (risky.has(n) ? 500 : 0) - near + (d === me.dir ? 0.5 : 0);
    if (score > bestScore) {
      bestScore = score;
      best = d;
    }
  }
  return best;
}
