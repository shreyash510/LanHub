/**
 * Multiplayer Snake rules (2–4 players, everyone moves at the same time).
 * No VS Code, no network. The room owner's computer calls snakeStep() a few
 * times a second.
 *
 * The board is SNAKE_W × SNAKE_H cells; a cell is a number: y * SNAKE_W + x.
 * Seats: 0 Red (top left), 1 Green (top right), 2 Yellow (bottom right), 3 Blue (bottom left).
 */

export const SNAKE_W = 24;
export const SNAKE_H = 24;
export type Dir = 'u' | 'd' | 'l' | 'r';
export const isDir = (d: unknown): d is Dir => d === 'u' || d === 'd' || d === 'l' || d === 'r';
const OPPOSITE: Record<Dir, Dir> = { u: 'd', d: 'u', l: 'r', r: 'l' };

export interface Snake {
  /** Cells, head first. */
  body: number[];
  dir: Dir;
  /** Turns pressed but not made yet (at most 2, so quick double turns work). */
  next: Dir[];
  alive: boolean;
  /** Food eaten. */
  score: number;
}

export interface SnakeBoard {
  snakes: (Snake | null)[];
  food: number[];
  ticks: number;
}

export const cell = (x: number, y: number) => y * SNAKE_W + x;

/** Where each seat starts: 3 cells long, heading into the board. */
const STARTS: { cells: [number, number][]; dir: Dir }[] = [
  { cells: [[5, 2], [4, 2], [3, 2]], dir: 'r' },
  { cells: [[21, 5], [21, 4], [21, 3]], dir: 'd' },
  { cells: [[18, 21], [19, 21], [20, 21]], dir: 'l' },
  { cells: [[2, 18], [2, 19], [2, 20]], dir: 'u' },
];

/** A new board for the seats that play (true = playing). */
export function snakeStart(playing: boolean[], rand: () => number = Math.random): SnakeBoard {
  const snakes = playing.map((on, s) =>
    on ? { body: STARTS[s].cells.map(([x, y]) => cell(x, y)), dir: STARTS[s].dir, next: [], alive: true, score: 0 } : null
  );
  const b: SnakeBoard = { snakes, food: [], ticks: 0 };
  fillFood(b, rand);
  return b;
}

/** How much food is on the board: one more than the players (at least 2). */
function foodCount(b: SnakeBoard): number {
  return Math.max(2, b.snakes.filter(Boolean).length + 1);
}

function fillFood(b: SnakeBoard, rand: () => number) {
  const taken = new Set<number>(b.food);
  for (const s of b.snakes) if (s?.alive) for (const c of s.body) taken.add(c);
  let tries = 0;
  while (b.food.length < foodCount(b) && tries++ < 200) {
    const c = Math.floor(rand() * SNAKE_W * SNAKE_H);
    if (!taken.has(c)) {
      b.food.push(c);
      taken.add(c);
    }
  }
  // Crowded board: take the first free cells.
  for (let c = 0; c < SNAKE_W * SNAKE_H && b.food.length < foodCount(b); c++) {
    if (!taken.has(c)) {
      b.food.push(c);
      taken.add(c);
    }
  }
}

/** A player pressed a direction. Turning straight back is ignored. */
export function snakeTurn(s: Snake, d: Dir) {
  if (!s.alive || !isDir(d)) return;
  const last = s.next.length ? s.next[s.next.length - 1] : s.dir;
  if (d === last || d === OPPOSITE[last] || s.next.length >= 2) return;
  s.next.push(d);
}

/** The next cell in this direction. No walls: off one side, back on the other. */
export function ahead(c: number, d: Dir): number {
  const x = c % SNAKE_W;
  const y = Math.floor(c / SNAKE_W);
  const nx = d === 'l' ? x - 1 : d === 'r' ? x + 1 : x;
  const ny = d === 'u' ? y - 1 : d === 'd' ? y + 1 : y;
  return cell((nx + SNAKE_W) % SNAKE_W, (ny + SNAKE_H) % SNAKE_H);
}

/**
 * Everyone moves one cell. Returns who crashed and who ate this step.
 * No walls (the board wraps around). Crashing: biting yourself, running into
 * another snake, or two heads on the same cell.
 * A tail that moves away in the same step is not in the way.
 */
export function snakeStep(b: SnakeBoard, rand: () => number = Math.random): { crashed: number[]; ate: number[] } {
  b.ticks++;
  const heads = new Map<number, number>();
  const ate: number[] = [];
  b.snakes.forEach((s, i) => {
    if (!s?.alive) return;
    s.dir = s.next.shift() ?? s.dir;
    const h = ahead(s.body[0], s.dir);
    heads.set(i, h);
    if (b.food.includes(h)) ate.push(i);
  });
  // Move: new head on, tail off (unless it ate).
  for (const [i, h] of heads) {
    const s = b.snakes[i]!;
    s.body.unshift(h);
    if (!ate.includes(i)) s.body.pop();
  }
  // Who crashed?
  const crashed: number[] = [];
  for (const [i, h] of heads) {
    let hit = false;
    b.snakes.forEach((o, j) => {
      if (!o?.alive || hit) return;
      // Another head on the same cell, or any body cell (own body without its head).
      const cells = j === i ? o.body.slice(1) : o.body;
      if (cells.includes(h)) hit = true;
    });
    if (hit) crashed.push(i);
  }
  for (const i of crashed) {
    // A crashed snake leaves the board.
    const s = b.snakes[i]!;
    s.alive = false;
    s.next = [];
    s.body = [];
  }
  // Eaten food goes; new food appears.
  for (const i of ate) {
    if (crashed.includes(i)) continue;
    const h = heads.get(i)!;
    b.food = b.food.filter((f) => f !== h);
    b.snakes[i]!.score++;
  }
  fillFood(b, rand);
  return { crashed, ate: ate.filter((i) => !crashed.includes(i)) };
}

/** Seats with a snake still moving. */
export function snakesAlive(b: SnakeBoard): number[] {
  return b.snakes.map((s, i) => (s?.alive ? i : -1)).filter((i) => i >= 0);
}
