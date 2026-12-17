/**
 * Tank Battle rules (2–4 players, one after the other). No VS Code, no network: the room owner's computer runs it.
 *
 * Side view: hills across TANK_W columns, TANK_H rows high (y = 0 is the bottom). On your turn you may drive a few
 * columns (fuel), then fire with an angle (0–180: 90 = straight up, under 90 = to the right, over 90 = to the left)
 * and a power (1–100). The shell flies in an arc (gravity and wind), and the explosion digs a hole in the ground
 * and damages tanks close by. The last tank standing wins.
 */

export const TANK_W = 60;
export const TANK_H = 20;
export const TANK_HP = 100;
/** Columns a tank may drive on one turn. */
export const TANK_FUEL = 4;
/** Explosion radius, in cells. */
export const BLAST = 3;

export interface Tank {
  x: number;
  hp: number;
  alive: boolean;
  /** The last angle and power used (shown as the starting values next time). */
  angle: number;
  power: number;
}

export interface TankShot {
  by: number;
  /** The shell's way: x, y, x, y, ... (one decimal). */
  path: number[];
  /** Where it exploded (none: it flew off the side). */
  boom?: [number, number];
  hits: { seat: number; damage: number }[];
}

export interface TankBoard {
  /** Ground height of each column. */
  ground: number[];
  tanks: (Tank | null)[];
  /** Wind for this turn: -5 (strong, to the left) … 5 (strong, to the right). */
  wind: number;
  turn: number;
  /** Columns the player whose turn it is may still drive. */
  fuel: number;
  last?: TankShot;
}

const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n));

/** A new battlefield for the seats that play (true = playing): rolling hills, tanks spread out. */
export function tankStart(playing: boolean[], rand: () => number = Math.random): TankBoard {
  const p1 = rand() * 6;
  const p2 = rand() * 6;
  const f1 = 0.08 + rand() * 0.06;
  const f2 = 0.17 + rand() * 0.1;
  const ground = Array.from({ length: TANK_W }, (_, x) => clamp(Math.round(6 + 3 * Math.sin(x * f1 + p1) + 1.5 * Math.sin(x * f2 + p2)), 2, TANK_H - 8));
  const seats = playing.map((on, i) => (on ? i : -1)).filter((i) => i >= 0);
  const tanks: (Tank | null)[] = playing.map(() => null);
  seats.forEach((s, k) => {
    const x = clamp(Math.round(((k + 0.5) * TANK_W) / seats.length + (rand() - 0.5) * 4), 2, TANK_W - 3);
    // A flat spot to stand on.
    for (const dx of [-1, 0, 1]) ground[x + dx] = ground[x];
    tanks[s] = { x, hp: TANK_HP, alive: true, angle: x < TANK_W / 2 ? 45 : 135, power: 60 };
  });
  return { ground, tanks, wind: newWind(rand), turn: seats[0] ?? 0, fuel: TANK_FUEL };
}

const newWind = (rand: () => number) => Math.round(rand() * 10) - 5;

/** Tanks still in the game. */
export function tanksAlive(b: TankBoard): number[] {
  return b.tanks.map((t, i) => (t?.alive ? i : -1)).filter((i) => i >= 0);
}

/** Drive one column left (-1) or right (1). Not up a steep step, not onto another tank, not without fuel. */
export function tankDrive(b: TankBoard, seat: number, dir: -1 | 1): boolean {
  const t = b.tanks[seat];
  if (!t?.alive || b.turn !== seat || b.fuel <= 0) return false;
  const nx = t.x + dir;
  if (nx < 1 || nx > TANK_W - 2) return false;
  if (Math.abs(b.ground[nx] - b.ground[t.x]) > 2) return false;
  if (b.tanks.some((o, i) => i !== seat && o?.alive && Math.abs(o.x - nx) < 2)) return false;
  t.x = nx;
  b.fuel--;
  return true;
}

/** Where a shell goes, without changing anything (the bot uses this to aim). */
export function tankFly(b: TankBoard, seat: number, angle: number, power: number): { path: number[]; boom?: [number, number]; hit?: number } {
  const t = b.tanks[seat]!;
  const rad = (clamp(angle, 0, 180) * Math.PI) / 180;
  const v = clamp(power, 1, 100) * 0.32;
  let x = t.x;
  let y = b.ground[t.x] + 1.2;
  let vx = Math.cos(rad) * v;
  let vy = Math.sin(rad) * v;
  const dt = 0.03;
  const path: number[] = [];
  for (let step = 0; step < 2500; step++) {
    vx += b.wind * 0.6 * dt;
    vy -= 10 * dt;
    x += vx * dt;
    y += vy * dt;
    if (x < 0 || x > TANK_W - 1) return { path };
    if (step % 2 === 0) path.push(Math.round(x * 10) / 10, Math.round(y * 10) / 10);
    // A tank in the way (not the one that fired, just after firing).
    for (let i = 0; i < b.tanks.length; i++) {
      const o = b.tanks[i];
      if (!o?.alive || (i === seat && step < 15)) continue;
      if (Math.abs(x - o.x) <= 1 && y >= b.ground[o.x] && y <= b.ground[o.x] + 1.5) return { path, boom: [x, y], hit: i };
    }
    const c = clamp(Math.round(x), 0, TANK_W - 1);
    if (y <= b.ground[c]) return { path, boom: [x, b.ground[c]] };
  }
  return { path };
}

/**
 * Fire: the shell flies, explodes, digs a hole and damages tanks close by; then the next tank's turn (with new
 * wind). Returns undefined when it is not this tank's turn.
 */
export function tankFire(b: TankBoard, seat: number, angle: number, power: number, rand: () => number = Math.random): TankShot | undefined {
  const t = b.tanks[seat];
  if (!t?.alive || b.turn !== seat) return undefined;
  t.angle = clamp(Math.round(angle), 0, 180);
  t.power = clamp(Math.round(power), 1, 100);
  const fly = tankFly(b, seat, t.angle, t.power);
  const shot: TankShot = { by: seat, path: fly.path.slice(0, 800), boom: fly.boom, hits: [] };
  if (fly.boom) {
    const [bx, by] = fly.boom;
    // Damage first (from the ground as it was), then the hole.
    b.tanks.forEach((o, i) => {
      if (!o?.alive) return;
      const d = Math.hypot(o.x - bx, b.ground[o.x] + 0.5 - by);
      if (d > BLAST + 0.5 && fly.hit !== i) return;
      const damage = fly.hit === i ? 50 : Math.max(10, Math.round(45 * (1 - d / (BLAST + 1))));
      o.hp = Math.max(0, o.hp - damage);
      if (!o.hp) o.alive = false;
      shot.hits.push({ seat: i, damage });
    });
    for (let x = Math.ceil(bx - BLAST); x <= Math.floor(bx + BLAST); x++) {
      if (x < 0 || x >= TANK_W) continue;
      const depth = Math.sqrt(BLAST * BLAST - (x - bx) * (x - bx));
      if (b.ground[x] > by - depth) b.ground[x] = Math.max(0, Math.round(Math.min(b.ground[x], by - depth * 0.8)));
    }
  }
  b.last = shot;
  // The next tank still in the game.
  const alive = tanksAlive(b);
  if (alive.length > 1) {
    const after = alive.find((i) => i > seat) ?? alive[0];
    b.turn = after;
    b.fuel = TANK_FUEL;
    b.wind = newWind(rand);
  }
  return shot;
}

/** A turn passes without firing (the player was away too long). */
export function tankSkip(b: TankBoard, rand: () => number = Math.random) {
  const alive = tanksAlive(b);
  if (alive.length < 2) return;
  b.turn = alive.find((i) => i > b.turn) ?? alive[0];
  b.fuel = TANK_FUEL;
  b.wind = newWind(rand);
}
