import { randomBytes, randomInt } from 'crypto';
import { Color, End, findEnd, inCheck, legalMoves, Move, moveText, other, play, Position, positionKey, START } from './chess';
import { DONE, LUDO_NAMES, ludoMove, movable, nextSeat, YARD } from './ludo';
import { Dir, isDir, SNAKE_H, SNAKE_W, SnakeBoard, snakesAlive, snakeStart, snakeStep, snakeTurn } from './snake';
import { TTT_EMPTY, tttFree, tttFull, tttPlay, tttSquareName, tttTurn, tttWinner } from './ttt';
import { BOT_PREFIX, chessBotMove, isBot, ludoBotPiece, snakeBotDir, tankBotAim, tttBotMove } from './bot';
import { Tank, TANK_FUEL, TANK_H, TANK_HP, TANK_W, TankBoard, tankDrive, tankFire, TankShot, tankSkip, tanksAlive, tankStart } from './tanks';

/**
 * The Zone: a room where two people play and others can watch.
 *
 * The person who creates a room is its owner, and the room runs on the owner's
 * computer. That computer checks every move, so nobody can make a wrong one.
 * After each change everyone in the room gets the full picture (RoomView), so
 * coming back after a lost connection just works.
 *
 * No VS Code and no network code inside.
 */

export const MAX_ROOM_TEXT = 500;

/** The games of the Zone. Rooms from before games existed are chess. */
export type GameId = 'chess' | 'ttt' | 'ludo' | 'snake' | 'tanks';
export const isGame = (g: unknown): g is GameId => g === 'chess' || g === 'ttt' || g === 'ludo' || g === 'snake' || g === 'tanks';
export const GAME_NAME: Record<GameId, string> = { chess: 'Chess', ttt: 'Tic-tac-toe', ludo: 'Ludo', snake: 'Snake', tanks: 'Tank Battle' };

/** Tank Battle in a room (2–4 players, one after the other). Seats like Ludo: 0 … 3. */
export interface TankRoom {
  seats: (Person | null)[];
  size: number;
  allowed: number[];
  board?: TankBoard;
  /** When the current turn started (a turn has a time limit). */
  turnAt?: number;
  again: number[];
}

/** What the people in a Tank Battle room see. */
export interface TankView {
  seats: (Seat | null)[];
  size: number;
  allowed: number[];
  w: number;
  h: number;
  ground: number[];
  tanks: (Tank | null)[];
  wind: number;
  turn: number;
  fuel: number;
  last?: TankShot;
  again: number[];
  /** Milliseconds left in this turn. */
  turnLeft: number;
}

/** Snake in a room (2–4 players, all at the same time). Seats like Ludo: 0 Red … 3 Blue. */
export interface SnakeRoom {
  seats: (Person | null)[];
  size: number;
  allowed: number[];
  board?: SnakeBoard;
  /** The game starts moving at this time (after the countdown). */
  startAt?: number;
  again: number[];
}

/** What the people in a Snake room see. */
export interface SnakeView {
  seats: (Seat | null)[];
  size: number;
  allowed: number[];
  w: number;
  h: number;
  snakes: ({ body: number[]; alive: boolean; score: number; dir: Dir } | null)[];
  food: number[];
  /** Milliseconds until the snakes start moving (0 = moving). */
  countdown: number;
  again: number[];
}

/** Ludo in a room (2–4 players). Seats: 0 Red, 1 Green, 2 Yellow, 3 Blue. */
export interface LudoState {
  seats: (Person | null)[];
  /** How many players this room is for (2–4); the game starts when they are all in. */
  size?: number;
  /** The colours used in this room (2 players sit opposite each other). */
  allowed?: number[];
  /** Pieces of each seat (empty for a free seat); see ludo.ts for the numbers. */
  pieces: number[][];
  turn: number;
  /** The roll waiting for a move (0 = roll first). */
  dice: number;
  sixes: number;
  /** Last roll and who rolled it, for the screen. */
  last: number;
  lastBy: number;
  again: number[];
  /** Seats in the order they got all four pieces home (1st, 2nd, …). */
  places?: number[];
  /** When the current turn started (for the turn timer). */
  turnAt?: number;
  /** Turns skipped in a row because time ran out, per seat. */
  missed?: number[];
}

/** What the people in a Ludo room see. */
export interface LudoView {
  seats: (Seat | null)[];
  size: number;
  allowed: number[];
  pieces: number[][];
  turn: number;
  dice: number;
  last: number;
  lastBy: number;
  /** Pieces the player whose turn it is can move with this roll. */
  movable: number[];
  again: number[];
  /** Seats in finishing order. */
  places: number[];
  /** Milliseconds left in this turn (0 when no game is going on). */
  turnLeft: number;
}
const MAX_ROOM_CHAT = 100;

/** What a person can ask for. */
export type ZoneAction =
  /** `side`: chess White/Black, or in tic-tac-toe X (w, starts) / O (b). */
  /** `players`: Ludo only, 2, 3 or 4. */
  | { a: 'create'; side: 'w' | 'b' | 'random' | '0' | '1' | '2' | '3'; game?: GameId; players?: number }
  /** Ludo: start once 2 or more players are in. */
  | { a: 'start' }
  /** Ludo: roll the dice. */
  | { a: 'roll' }
  /** Snake: change direction. */
  | { a: 'turn'; d: Dir }
  /** Take the free seat, or watch when both seats are taken. */
  | { a: 'join'; id: string }
  | { a: 'leave' }
  /** Back after a lost connection: am I still in this room? */
  | { a: 'here'; id: string }
  /** `n`: how many moves were made before this one, so a late click does nothing. */
  | { a: 'move'; from: number; to: number; promo?: string; n: number }
  | { a: 'say'; text: string }
  | { a: 'resign' }
  /** Offer a draw, or say yes to the other player's offer. */
  | { a: 'draw' }
  | { a: 'nodraw' }
  | { a: 'again' }
  /** Nobody to play with: the bot takes a free seat (all free seats with `fill`). */
  | { a: 'bot'; fill?: boolean }
  /** Tank Battle: drive one column left (-1) or right (1), or fire. */
  | { a: 'drive'; d: -1 | 1 }
  | { a: 'fire'; angle: number; power: number };

/** One line in the list of rooms. Everyone on the network sees these. */
export interface RoomInfo {
  id: string;
  name: string;
  game: GameId;
  state: RoomStage;
  players: string[];
  watching: number;
  /** True when a player can still join. */
  open: boolean;
  /** Ludo: how many players the room is for. */
  size?: number;
}

export type RoomStage = 'waiting' | 'playing' | 'over';

export interface Seat {
  id: string;
  name: string;
  online: boolean;
}

export interface RoomLine {
  /** Number of the line in this room. */
  n: number;
  /** Who wrote it; empty for lines like "Bob joined." */
  from: string;
  name: string;
  text: string;
  time: number;
}

/** Everything the people inside a room see. */
export interface RoomView {
  id: string;
  name: string;
  game: GameId;
  /** Tic-tac-toe: the three squares in a row that won. */
  line?: number[];
  ludo?: LudoView;
  snake?: SnakeView;
  tank?: TankView;
  state: RoomStage;
  w?: Seat;
  b?: Seat;
  watchers: string[];
  board: string;
  turn: Color;
  check: boolean;
  last?: [number, number];
  moves: string[];
  legal: Move[];
  drawBy?: Color;
  again: Color[];
  result?: { winner?: Color; text: string };
  chat: RoomLine[];
}

/** What the panel shows in the Zone. */
export interface ZoneState {
  /** Rooms on the network (with the id of the owner), mine included. */
  rooms: (RoomInfo & { owner: string })[];
  /** The room I am in. */
  room?: RoomView;
  /** False while the room's owner cannot be reached. */
  online: boolean;
  /** Something to tell me, like "The room was closed." */
  note?: string;
}

interface Person {
  id: string;
  name: string;
  /** When the connection was lost; not set while online. */
  offAt?: number;
}

/** A room as it is kept (and saved) on the owner's computer. */
export interface Room {
  id: string;
  name: string;
  /** Not set in rooms saved before games existed: chess. */
  game?: GameId;
  /** Tic-tac-toe board. */
  ttt?: string;
  lu?: LudoState;
  sn?: SnakeRoom;
  tk?: TankRoom;
  state: RoomStage;
  w?: Person;
  b?: Person;
  watch: Person[];
  pos: Position;
  keys: string[];
  moves: string[];
  last?: [number, number];
  drawBy?: Color;
  again: Color[];
  result?: { winner?: Color; text: string };
  chat: RoomLine[];
  lines: number;
}

export class Zone {
  /** Ludo dice (tests can set fixed rolls). */
  rollDice: () => number = () => randomInt(1, 7);
  /** Ludo: time for one turn; then it is skipped. After this many skips in a row, the player is out. */
  ludoTurnMs = 30_000;
  ludoMaxMissed = 3;

  /** Ludo: skip the turn of someone who did nothing in time. Returns true if anything changed. */
  ludoTimeouts(now = Date.now()): boolean {
    // Tank Battle: a turn not played in time passes to the next tank.
    const tk = this.room?.tk;
    if (tk?.board && this.room!.state === 'playing' && now - (tk.turnAt ?? now) >= this.tankTurnMs) {
      const who = tk.seats[tk.board.turn]?.name ?? 'Someone';
      tankSkip(tk.board, this.tankRand);
      tk.turnAt = now;
      this.addLine(this.room!, `${who}'s turn passed (no shot in ${Math.round(this.tankTurnMs / 1000)} seconds).`);
      return true;
    }
    const room = this.room;
    const lu = room?.lu;
    if (!room || !lu || room.state !== 'playing') return false;
    if (now - (lu.turnAt ?? now) < this.ludoTurnMs) return false;
    const seat = lu.turn;
    const p = lu.seats[seat];
    if (!p) return false;
    lu.missed ??= [0, 0, 0, 0];
    lu.missed[seat]++;
    if (lu.missed[seat] >= this.ludoMaxMissed) {
      // Away too long: out of this game, but still in the room to watch.
      this.ludoOut(room, lu, seat, `${p.name} was away`);
      room.watch.push(p);
      this.addLine(room, `${p.name} missed ${this.ludoMaxMissed} turns in a row and is out of this game.`);
    } else {
      this.addLine(room, `${p.name}'s turn was skipped (no move in ${Math.round(this.ludoTurnMs / 1000)} seconds).`);
      this.ludoPass(lu);
    }
    return true;
  }

  /** The room I own, if any. */
  private room?: Room;

  /** With `saved`, the room comes back; the others are "offline" until they reconnect. */
  constructor(private readonly owner: string, saved?: Room) {
    this.room = saved;
    for (const p of this.people()) p.offAt = p.id === owner || isBot(p.id) ? undefined : Date.now();
  }

  save(): Room | undefined {
    return this.room;
  }

  /** The people in the room (bots are not on the network, so they are left out). */
  members(): string[] {
    return this.people().map((p) => p.id).filter((id) => !isBot(id));
  }

  // ───────────────────────────── The bot ─────────────────────────────

  /** A bot takes a free seat (or all free seats with `fill`). Only before a game starts. */
  private addBot(room: Room, fill = false) {
    const bots = this.people().filter((p) => isBot(p.id)).length;
    const bot = (n: number): Person => ({ id: `${BOT_PREFIX}${randomBytes(4).toString('hex')}`, name: n ? `Bot ${n + 1}` : 'Bot' });
    if (room.lu || room.sn || room.tk) {
      if (room.state === 'playing') return;
      const seats = room.lu ? room.lu.seats : room.sn ? room.sn.seats : room.tk!.seats;
      const allowed = room.lu ? ludoAllowed(room.lu) : room.sn ? room.sn.allowed : room.tk!.allowed;
      let n = bots;
      for (const i of allowed) {
        // (Adding a bot can fill the room and start the game.)
        if (seats[i] || (room.state as RoomStage) === 'playing') continue;
        const p = bot(n++);
        if (room.lu) this.ludoEnter(room, room.lu, p);
        else if (room.sn) this.snakeEnter(room, room.sn, p);
        else this.tankEnter(room, room.tk!, p);
        if (!fill) break;
      }
      return;
    }
    if (room.w && room.b) return;
    this.enter(room, bot(bots));
  }

  /**
   * The bot's turn, if it is one: one step at a time (a move, a roll), so people can follow it. Also says yes
   * to "again" when a person asked. The room owner's computer calls this every second. True if anything changed.
   */
  botTick(rand: () => number = Math.random): boolean {
    const room = this.room;
    if (!room) return false;
    if (room.state === 'over') return this.botAgain(room);
    if (room.state !== 'playing') return false;
    if (room.lu) {
      const lu = room.lu;
      const seat = lu.turn;
      if (!isBot(lu.seats[seat]?.id)) return false;
      if (lu.dice === 0) this.ludoRoll(room, lu, seat);
      else this.ludoMovePiece(room, lu, seat, ludoBotPiece(lu.pieces, seat, lu.dice, movable(lu.pieces[seat], lu.dice)));
      return true;
    }
    if (room.sn) return false; // Snake bots steer in snakeTick
    if (room.tk) {
      const tk = room.tk;
      const b = tk.board;
      const p = b && tk.seats[b.turn];
      if (!b || !p || !isBot(p.id)) return false;
      const aim = tankBotAim(b, b.turn, rand);
      this.tankAct(room, tk, p.id, p.name, { a: 'fire', angle: aim.angle, power: aim.power });
      return true;
    }
    if (room.game === 'ttt') {
      const board = room.ttt ?? TTT_EMPTY;
      const mark = tttTurn(board);
      const color: Color = mark === 'X' ? 'w' : 'b';
      if (!isBot(room[color]?.id)) return false;
      const sq = tttBotMove(board, mark, rand);
      if (sq === undefined) return false;
      this.tttMove(room, color, { a: 'move', from: sq, to: sq, n: room.moves.length });
      return true;
    }
    const color = room.pos.turn;
    if (!isBot(room[color]?.id)) return false;
    const m = chessBotMove(room.pos, rand);
    if (!m) return false;
    this.move(room, color, { a: 'move', from: m.from, to: m.to, promo: m.promo, n: room.moves.length });
    return true;
  }

  /** After a game: when a person asked for another one, the bots say yes too. */
  private botAgain(room: Room): boolean {
    if (room.lu || room.sn || room.tk) {
      const st = room.lu ?? room.sn ?? room.tk!;
      const seats = st.seats;
      const asked = st.again.some((i) => !isBot(seats[i]?.id));
      const missing = seats.map((p, i) => (p && isBot(p.id) && !st.again.includes(i) ? i : -1)).filter((i) => i >= 0);
      if (!asked || !missing.length) return false;
      st.again.push(...missing);
      if (seats.every((x, i) => !x || st.again.includes(i))) {
        if (room.lu) this.ludoStart(room, room.lu);
        else if (room.sn) this.snakeStartGame(room, room.sn);
        else this.tankStartGame(room, room.tk!);
      }
      return true;
    }
    const bot: Color | undefined = isBot(room.w?.id) ? 'w' : isBot(room.b?.id) ? 'b' : undefined;
    if (!bot || !room.w || !room.b || room.again.includes(bot) || !room.again.length) return false;
    room.again.push(bot);
    if (room.again.length === 2) {
      [room.w, room.b] = [room.b, room.w];
      this.start(room);
    }
    return true;
  }

  create(name: string, side: unknown, game: unknown = 'chess', players: unknown = 4) {
    if (this.room) return;
    if (game === 'tanks') {
      const seat = ['0', '1', '2', '3'].includes(String(side)) ? Number(side) : randomInt(4);
      const size = players === 3 || players === 4 ? players : 2;
      const seats: (Person | null)[] = [null, null, null, null];
      seats[seat] = { id: this.owner, name };
      this.room = {
        id: randomBytes(8).toString('hex'),
        name: `${name}'s room`,
        game: 'tanks',
        state: 'waiting',
        watch: [],
        pos: START,
        keys: [],
        moves: [],
        again: [],
        chat: [],
        lines: 0,
        tk: { seats, size, allowed: ludoColors(seat, size), again: [] },
      };
      return;
    }
    if (game === 'snake') {
      const seat = ['0', '1', '2', '3'].includes(String(side)) ? Number(side) : randomInt(4);
      const size = players === 2 || players === 3 ? players : 4;
      const seats: (Person | null)[] = [null, null, null, null];
      seats[seat] = { id: this.owner, name };
      this.room = {
        id: randomBytes(8).toString('hex'),
        name: `${name}'s room`,
        game: 'snake',
        state: 'waiting',
        watch: [],
        pos: START,
        keys: [],
        moves: [],
        again: [],
        chat: [],
        lines: 0,
        sn: { seats, size, allowed: ludoColors(seat, size), again: [] },
      };
      return;
    }
    if (game === 'ludo') {
      const seat = ['0', '1', '2', '3'].includes(String(side)) ? Number(side) : randomInt(4);
      const size = players === 2 || players === 3 ? players : 4;
      const allowed = ludoColors(seat, size);
      const seats: (Person | null)[] = [null, null, null, null];
      seats[seat] = { id: this.owner, name };
      this.room = {
        id: randomBytes(8).toString('hex'),
        name: `${name}'s room`,
        game: 'ludo',
        state: 'waiting',
        watch: [],
        pos: START,
        keys: [],
        moves: [],
        again: [],
        chat: [],
        lines: 0,
        lu: { seats, size, allowed, pieces: [[], [], [], []], turn: seat, dice: 0, sixes: 0, last: 0, lastBy: seat, again: [] },
      };
      return;
    }
    const color: Color = side === 'w' || side === 'b' ? side : randomInt(2) ? 'w' : 'b';
    this.room = {
      id: randomBytes(8).toString('hex'),
      name: `${name}'s room`,
      game: isGame(game) ? game : 'chess',
      state: 'waiting',
      [color]: { id: this.owner, name },
      watch: [],
      pos: START,
      keys: [],
      moves: [],
      again: [],
      chat: [],
      lines: 0,
    };
  }

  /** Do what this person asked for, if it is allowed. */
  act(id: string, name: string, action: ZoneAction) {
    const room = this.room;
    if (!room || !action || typeof action !== 'object') return;
    if (action.a === 'join') {
      if (action.id === room.id) this.enter(room, { id, name });
      return;
    }
    if (!this.person(id)) return;
    if (action.a === 'leave') return this.remove(room, id, 'left');
    if (action.a === 'bot') return this.addBot(room, !!action.fill);
    if (action.a === 'say') {
      const text = typeof action.text === 'string' ? action.text.trim().slice(0, MAX_ROOM_TEXT) : '';
      if (text) this.addLine(room, text, { id, name });
      return;
    }

    if (room.game === 'ludo') return this.ludoAct(room, id, name, action);
    if (room.game === 'snake') return this.snakeAct(room, id, name, action);
    if (room.tk) return this.tankAct(room, room.tk, id, name, action);

    // Only players from here on.
    const me: Color | undefined = room.w?.id === id ? 'w' : room.b?.id === id ? 'b' : undefined;
    if (!me) return;
    if (action.a === 'again') {
      if (room.state !== 'over' || !room.w || !room.b || room.again.includes(me)) return;
      room.again.push(me);
      if (room.again.length === 2) {
        [room.w, room.b] = [room.b, room.w];
        this.start(room);
      }
      return;
    }
    if (room.state !== 'playing') return;
    switch (action.a) {
      case 'move':
        this.move(room, me, action);
        break;
      case 'resign':
        this.finish(room, { winner: other(me), why: `${name} gave up` });
        break;
      case 'draw':
        if (room.game === 'ttt') break; // a full board is already a draw
        if (room.drawBy === other(me)) this.finish(room, { why: 'both players agreed' });
        else room.drawBy = me;
        break;
      case 'nodraw':
        if (room.drawBy === other(me)) room.drawBy = undefined;
        break;
    }
  }

  /** Someone's connection was lost; they keep their place for a while. */
  lost(id: string) {
    const p = this.person(id);
    if (p) p.offAt = Date.now();
  }

  /** Someone is back. */
  back(id: string, name: string) {
    const p = this.person(id);
    if (!p) return;
    p.offAt = undefined;
    p.name = name;
  }

  /** Remove people who have been away too long. Returns true if anything changed. */
  sweep(awayMs: number): boolean {
    const gone = this.people().filter((p) => p.offAt !== undefined && Date.now() - p.offAt > awayMs);
    for (const p of gone) if (this.room) this.remove(this.room, p.id, 'did not come back');
    return gone.length > 0;
  }

  /** The room in short, for everyone on the network. */
  info(): RoomInfo | undefined {
    const r = this.room;
    return (
      r && {
        id: r.id,
        name: r.name,
        game: r.game ?? 'chess',
        state: r.state,
        players: (r.lu ? r.lu.seats : r.sn ? r.sn.seats : r.tk ? r.tk.seats : [r.w, r.b]).filter((p): p is Person => !!p).map((p) => p.name),
        watching: r.watch.length,
        open: r.lu
          ? r.state !== 'playing' && r.lu.seats.filter(Boolean).length < ludoSize(r.lu)
          : r.sn
            ? r.state !== 'playing' && r.sn.seats.filter(Boolean).length < r.sn.size
            : r.tk
              ? r.state !== 'playing' && r.tk.seats.filter(Boolean).length < r.tk.size
              : !r.w || !r.b,
        size: r.lu ? ludoSize(r.lu) : r.sn ? r.sn.size : r.tk ? r.tk.size : undefined,
      }
    );
  }

  // ───────────────────────────── Inside ─────────────────────────────

  private people(): Person[] {
    const r = this.room;
    return r ? [r.w, r.b, ...(r.lu?.seats ?? []), ...(r.sn?.seats ?? []), ...(r.tk?.seats ?? []), ...r.watch].filter((p): p is Person => !!p) : [];
  }

  private person(id: string): Person | undefined {
    return this.people().find((p) => p.id === id);
  }

  private enter(room: Room, p: Person) {
    if (room.lu) return this.ludoEnter(room, room.lu, p);
    if (room.sn) return this.snakeEnter(room, room.sn, p);
    if (room.tk) return this.tankEnter(room, room.tk, p);
    if (room.w?.id === p.id || room.b?.id === p.id) return;
    const free: Color | undefined = !room.w ? 'w' : !room.b ? 'b' : undefined;
    const wasWatching = room.watch.some((x) => x.id === p.id);
    if (!free) {
      if (wasWatching) return;
      room.watch.push(p);
      this.addLine(room, `${p.name} is watching.`);
      return;
    }
    room.watch = room.watch.filter((x) => x.id !== p.id);
    room[free] = p;
    this.addLine(room, `${p.name} joined.`);
    if (room.w && room.b) this.start(room);
  }

  private start(room: Room) {
    room.state = 'playing';
    room.pos = START;
    room.keys = [positionKey(START)];
    room.moves = [];
    room.last = undefined;
    room.drawBy = undefined;
    room.result = undefined;
    room.again = [];
    if (room.game === 'ttt') {
      room.ttt = TTT_EMPTY;
      this.addLine(room, `New game. ${room.w!.name} is X and starts.`);
      return;
    }
    this.addLine(room, `New game. ${room.w!.name} is White and starts.`);
  }

  private move(room: Room, me: Color, a: Extract<ZoneAction, { a: 'move' }>) {
    if (room.game === 'ttt') return this.tttMove(room, me, a);
    if (room.pos.turn !== me || a.n !== room.moves.length) return;
    const m = legalMoves(room.pos).find((x) => x.from === a.from && x.to === a.to && x.promo === (a.promo ?? undefined));
    if (!m) return;
    room.moves.push(moveText(room.pos, m));
    room.pos = play(room.pos, m);
    room.last = [m.from, m.to];
    // After a capture or pawn move, earlier positions can never come back.
    if (room.pos.half === 0) room.keys = [];
    room.keys.push(positionKey(room.pos));
    // Making a move means "no" to the other player's draw offer.
    if (room.drawBy === other(me)) room.drawBy = undefined;
    const end = findEnd(room.pos, room.keys);
    if (end) this.finish(room, end);
  }

  /** Tic-tac-toe: put my mark on the square `a.to`. */
  private tttMove(room: Room, me: Color, a: Extract<ZoneAction, { a: 'move' }>) {
    const board = room.ttt ?? TTT_EMPTY;
    const mark = me === 'w' ? 'X' : 'O';
    if (a.n !== room.moves.length) return;
    const next = tttPlay(board, a.to, mark);
    if (!next) return;
    room.ttt = next;
    room.moves.push(`${mark} ${tttSquareName(a.to)}`);
    room.last = [a.to, a.to];
    if (tttWinner(next)) this.finish(room, { winner: me, why: 'three in a row' });
    else if (tttFull(next)) this.finish(room, { why: 'the board is full' });
  }

  private finish(room: Room, end: End) {
    const winner = end.winner && room[end.winner];
    const text = winner ? `${winner.name} won: ${end.why}.` : `Draw: ${end.why}.`;
    room.state = 'over';
    room.drawBy = undefined;
    room.again = [];
    room.result = { winner: end.winner, text };
    this.addLine(room, text);
  }

  private remove(room: Room, id: string, how: string) {
    if (room.tk && id !== this.owner) {
      const name = this.person(id)?.name ?? '';
      const s = room.tk.seats.findIndex((x) => x?.id === id);
      if (s >= 0) this.tankOut(room, room.tk, s);
      room.watch = room.watch.filter((x) => x.id !== id);
      this.addLine(room, `${name} ${how}.`);
      return;
    }
    if (room.sn && id !== this.owner) {
      const name = this.person(id)?.name ?? '';
      const s = room.sn.seats.findIndex((x) => x?.id === id);
      if (s >= 0) this.snakeOut(room, room.sn, s);
      room.watch = room.watch.filter((x) => x.id !== id);
      this.addLine(room, `${name} ${how}.`);
      return;
    }
    if (room.lu && id !== this.owner) {
      const name = this.person(id)?.name ?? '';
      const s = room.lu.seats.findIndex((x) => x?.id === id);
      if (s >= 0) this.ludoOut(room, room.lu, s, `${name} ${how}`);
      room.watch = room.watch.filter((x) => x.id !== id);
      this.addLine(room, `${name} ${how}.`);
      return;
    }
    const seat: Color | undefined = room.w?.id === id ? 'w' : room.b?.id === id ? 'b' : undefined;
    const name = this.person(id)?.name ?? '';
    if (id === this.owner) {
      // The room runs on the owner's computer, so it closes with them.
      this.room = undefined;
      return;
    }
    if (seat) {
      if (room.state === 'playing') {
        // Nobody loses for leaving when the other player is already gone.
        if (room[other(seat)]?.offAt === undefined) this.finish(room, { winner: other(seat), why: `${name} ${how}` });
        else {
          room.state = 'over';
          room.drawBy = undefined;
          room.result = { text: 'The game was stopped.' };
        }
      }
      room[seat] = undefined;
      room.again = [];
    }
    room.watch = room.watch.filter((p) => p.id !== id);
    this.addLine(room, `${name} ${how}.`);
  }

  // ───────────────────────────── Tank Battle ─────────────────────────────

  /** Tank Battle: time for one turn; then it passes to the next tank. */
  tankTurnMs = 60_000;
  tankRand: () => number = Math.random;

  private tankEnter(room: Room, tk: TankRoom, p: Person) {
    if (tk.seats.some((x) => x?.id === p.id)) return;
    const free = tk.allowed.find((i) => !tk.seats[i]) ?? -1;
    if (room.state === 'playing' || free < 0) {
      if (room.watch.some((x) => x.id === p.id)) return;
      room.watch.push(p);
      this.addLine(room, `${p.name} is watching.`);
      return;
    }
    room.watch = room.watch.filter((x) => x.id !== p.id);
    tk.seats[free] = p;
    tk.again = [];
    this.addLine(room, `${p.name} joined.`);
    if (room.state === 'waiting' && tk.seats.filter(Boolean).length >= tk.size) this.tankStartGame(room, tk);
  }

  private tankStartGame(room: Room, tk: TankRoom) {
    room.state = 'playing';
    room.result = undefined;
    room.moves = [];
    tk.board = tankStart(tk.seats.map(Boolean), this.tankRand);
    tk.turnAt = Date.now();
    tk.again = [];
    this.addLine(room, `New battle. ${tk.seats[tk.board.turn]?.name ?? 'Someone'} goes first. Drive, aim, fire!`);
  }

  private tankAct(room: Room, tk: TankRoom, id: string, name: string, action: ZoneAction) {
    const seat = tk.seats.findIndex((x) => x?.id === id);
    if (seat < 0) return;
    const b = tk.board;
    switch (action.a) {
      case 'drive':
        if (room.state === 'playing' && b && (action.d === -1 || action.d === 1)) tankDrive(b, seat, action.d);
        break;
      case 'fire': {
        if (room.state !== 'playing' || !b || b.turn !== seat) return;
        const angle = Number(action.angle);
        const power = Number(action.power);
        if (!Number.isFinite(angle) || !Number.isFinite(power)) return;
        const shot = tankFire(b, seat, angle, power, this.tankRand);
        if (!shot) return;
        room.moves.push(`${name} ${Math.round(angle)}° ${Math.round(power)}`);
        tk.turnAt = Date.now();
        const hits = shot.hits.map((h) => `${h.seat === seat ? 'itself' : tk.seats[h.seat]?.name ?? 'a tank'} (-${h.damage})`);
        this.addLine(room, `${name} fired${hits.length ? `: hit ${hits.join(', ')}` : shot.boom ? ' and missed' : ': the shell flew off the field'}.`);
        for (const h of shot.hits) if (!b.tanks[h.seat]?.alive) this.addLine(room, `${tk.seats[h.seat]?.name ?? 'A tank'} is out!`);
        this.tankCheckEnd(room, tk);
        break;
      }
      case 'again':
        if (room.state !== 'over' || tk.seats.filter(Boolean).length < 2 || tk.again.includes(seat)) return;
        tk.again.push(seat);
        if (tk.seats.every((x, i) => !x || tk.again.includes(i))) this.tankStartGame(room, tk);
        break;
      case 'resign': {
        const t = b?.tanks[seat];
        if (room.state === 'playing' && t?.alive) {
          t.alive = false;
          t.hp = 0;
          this.addLine(room, `${name} gave up.`);
          if (b!.turn === seat) tankSkip(b!, this.tankRand);
          this.tankCheckEnd(room, tk);
        }
        break;
      }
    }
  }

  /** Over when at most one tank is left. */
  private tankCheckEnd(room: Room, tk: TankRoom) {
    const b = tk.board;
    if (!b || room.state !== 'playing') return;
    const alive = tanksAlive(b);
    if (alive.length > 1) return;
    room.state = 'over';
    tk.again = [];
    const text = alive.length === 1 ? `${tk.seats[alive[0]]?.name ?? 'Someone'} won: the last tank standing.` : 'Draw: no tank is left.';
    room.result = { text };
    this.addLine(room, text);
  }

  /** A player left the room. */
  private tankOut(room: Room, tk: TankRoom, seat: number) {
    tk.seats[seat] = null;
    tk.again = tk.again.filter((x) => x !== seat);
    const b = tk.board;
    if (room.state !== 'playing' || !b) return;
    const t = b.tanks[seat];
    if (t) t.alive = false;
    if (b.turn === seat) tankSkip(b, this.tankRand);
    this.tankCheckEnd(room, tk);
  }

  // ───────────────────────────── Snake ─────────────────────────────

  /** Snake: how often everyone moves, and the countdown before the start. */
  snakeTickMs = 140;
  snakeCountdownMs = 3000;
  snakeRand: () => number = Math.random;

  /**
   * Move the snakes one step if a Snake game is going on and it is time.
   * Returns 'moved', 'ended' (the game is over now), or false (nothing to do).
   */
  snakeTick(now = Date.now()): 'moved' | 'ended' | false {
    const room = this.room;
    const sn = room?.sn;
    if (!room || !sn || room.state !== 'playing' || !sn.board) return false;
    if (now < (sn.startAt ?? 0)) return false;
    // Bot snakes choose their way before everyone moves.
    sn.seats.forEach((p, i) => {
      const s = sn.board!.snakes[i];
      if (!p || !isBot(p.id) || !s?.alive) return;
      const d = snakeBotDir(sn.board!, i);
      s.next = d && d !== s.dir ? [d] : [];
    });
    const { crashed } = snakeStep(sn.board, this.snakeRand);
    for (const i of crashed) this.addLine(room, `${sn.seats[i]?.name ?? LUDO_NAMES[i]} crashed.`);
    if (this.snakeCheckEnd(room, sn)) return 'ended';
    return 'moved';
  }

  /** Over when at most one snake is still moving. */
  private snakeCheckEnd(room: Room, sn: SnakeRoom): boolean {
    const b = sn.board!;
    const alive = snakesAlive(b);
    if (alive.length > 1) return false;
    const name = (i: number) => `${sn.seats[i]?.name ?? 'Someone'} (${LUDO_NAMES[i]})`;
    let text: string;
    if (alive.length === 1) text = `${name(alive[0])} won: last snake left.`;
    else {
      // Everyone crashed at the same moment: the one who ate most wins.
      const scores = b.snakes.map((x, i) => (x && sn.seats[i] ? x.score : -1));
      const best = Math.max(...scores);
      const top = scores.map((x, i) => (x === best ? i : -1)).filter((i) => i >= 0);
      text = top.length === 1 && best > 0
        ? `${name(top[0])} won: everyone crashed at once, and they ate the most (${best}).`
        : 'Draw: everyone crashed at once.';
    }
    room.state = 'over';
    room.result = { text };
    sn.again = [];
    this.addLine(room, text);
    return true;
  }

  private snakeEnter(room: Room, sn: SnakeRoom, p: Person) {
    if (sn.seats.some((x) => x?.id === p.id)) return;
    const free = sn.allowed.find((i) => !sn.seats[i]) ?? -1;
    if (room.state === 'playing' || free < 0) {
      if (room.watch.some((x) => x.id === p.id)) return;
      room.watch.push(p);
      this.addLine(room, `${p.name} is watching.`);
      return;
    }
    room.watch = room.watch.filter((x) => x.id !== p.id);
    sn.seats[free] = p;
    sn.again = [];
    this.addLine(room, `${p.name} joined as ${LUDO_NAMES[free]}.`);
    if (room.state === 'waiting' && sn.seats.filter(Boolean).length >= sn.size) this.snakeStartGame(room, sn);
  }

  private snakeStartGame(room: Room, sn: SnakeRoom) {
    room.state = 'playing';
    room.result = undefined;
    room.moves = [];
    sn.board = snakeStart(sn.seats.map(Boolean), this.snakeRand);
    sn.startAt = Date.now() + this.snakeCountdownMs;
    sn.again = [];
    this.addLine(room, 'New game. Get ready… Use the arrow keys (or W A S D). No walls: go off one side, come back on the other.');
  }

  private snakeAct(room: Room, id: string, name: string, action: ZoneAction) {
    const sn = room.sn!;
    const seat = sn.seats.findIndex((x) => x?.id === id);
    if (seat < 0) return;
    const players = sn.seats.filter(Boolean).length;
    switch (action.a) {
      case 'turn': {
        const me = sn.board?.snakes[seat];
        if (room.state === 'playing' && me && isDir(action.d)) snakeTurn(me, action.d);
        break;
      }
      case 'again':
        if (room.state !== 'over' || players < 2 || sn.again.includes(seat)) return;
        sn.again.push(seat);
        if (sn.seats.every((x, i) => !x || sn.again.includes(i))) this.snakeStartGame(room, sn);
        break;
      case 'resign': {
        const me = sn.board?.snakes[seat];
        if (room.state === 'playing' && me?.alive) {
          me.alive = false;
          me.body = [];
          this.addLine(room, `${name} gave up.`);
          this.snakeCheckEnd(room, sn);
        }
        break;
      }
    }
  }

  /** A player left the room during or before a game. */
  private snakeOut(room: Room, sn: SnakeRoom, seat: number) {
    sn.seats[seat] = null;
    sn.again = sn.again.filter((x) => x !== seat);
    if (room.state !== 'playing' || !sn.board) return;
    sn.board.snakes[seat] = null;
    if (snakesAlive(sn.board).length <= 1) {
      this.snakeCheckEnd(room, sn);
    }
  }

  // ───────────────────────────── Ludo ─────────────────────────────

  private ludoEnter(room: Room, lu: LudoState, p: Person) {
    if (lu.seats.some((x) => x?.id === p.id)) return;
    const free = ludoAllowed(lu).find((i) => !lu.seats[i]) ?? -1;
    if (room.state === 'playing' || free < 0) {
      if (room.watch.some((x) => x.id === p.id)) return;
      room.watch.push(p);
      this.addLine(room, `${p.name} is watching.`);
      return;
    }
    room.watch = room.watch.filter((x) => x.id !== p.id);
    lu.seats[free] = p;
    lu.again = [];
    this.addLine(room, `${p.name} joined as ${LUDO_NAMES[free]}.`);
    // Everyone the room is for is in: start right away.
    if (room.state === 'waiting' && lu.seats.filter(Boolean).length >= ludoSize(lu)) this.ludoStart(room, lu);
  }

  private ludoAct(room: Room, id: string, name: string, action: ZoneAction) {
    const lu = room.lu!;
    const seat = lu.seats.findIndex((x) => x?.id === id);
    if (seat < 0) return;
    const players = lu.seats.filter(Boolean).length;
    switch (action.a) {
      case 'start':
        if (room.state === 'waiting' && players >= 2) this.ludoStart(room, lu);
        break;
      case 'again':
        if (room.state !== 'over' || players < 2 || lu.again.includes(seat)) return;
        lu.again.push(seat);
        if (lu.seats.every((x, i) => !x || lu.again.includes(i))) this.ludoStart(room, lu);
        break;
      case 'resign':
        if (room.state === 'playing') {
          // Gives up: out of this game, but stays in the room to watch.
          const p = lu.seats[seat]!;
          this.ludoOut(room, lu, seat, `${name} gave up`);
          room.watch.push(p);
          this.addLine(room, `${name} gave up.`);
        }
        break;
      case 'roll':
        if (room.state === 'playing' && lu.turn === seat && lu.dice === 0) {
          if (lu.missed) lu.missed[seat] = 0;
          this.ludoRoll(room, lu, seat);
        }
        break;
      case 'move':
        if (room.state === 'playing' && lu.turn === seat && lu.dice > 0 && action.n === room.moves.length) {
          if (lu.missed) lu.missed[seat] = 0;
          this.ludoMovePiece(room, lu, seat, action.from);
        }
        break;
    }
  }

  private ludoStart(room: Room, lu: LudoState) {
    room.state = 'playing';
    room.result = undefined;
    room.moves = [];
    lu.pieces = lu.seats.map((x) => (x ? [YARD, YARD, YARD, YARD] : []));
    lu.turn = lu.seats.findIndex(Boolean);
    lu.dice = 0;
    lu.sixes = 0;
    lu.last = 0;
    lu.lastBy = lu.turn;
    lu.again = [];
    lu.places = [];
    lu.missed = [0, 0, 0, 0];
    lu.turnAt = Date.now();
    this.addLine(room, `New game. ${lu.seats[lu.turn]!.name} (${LUDO_NAMES[lu.turn]}) starts. Roll a 6 to bring a piece out.`);
  }

  private ludoRoll(room: Room, lu: LudoState, seat: number) {
    const d = this.rollDice();
    lu.last = d;
    lu.lastBy = seat;
    lu.sixes = d === 6 ? lu.sixes + 1 : 0;
    room.moves.push(`${LUDO_NAMES[seat]} ${d}`);
    if (lu.sixes === 3) {
      this.addLine(room, `${lu.seats[seat]!.name} rolled three 6s in a row, so the turn passes.`);
      return this.ludoPass(lu);
    }
    const can = movable(lu.pieces[seat], d);
    if (!can.length) return this.ludoPass(lu); // no move possible
    lu.dice = d;
    lu.turnAt = Date.now();
    // Only one possible move (or several pieces on the same place): make it by itself.
    if (new Set(can.map((i) => lu.pieces[seat][i])).size === 1) this.ludoMovePiece(room, lu, seat, can[0]);
  }

  private ludoMovePiece(room: Room, lu: LudoState, seat: number, piece: number) {
    const dice = lu.dice;
    const r = ludoMove(lu.pieces, seat, piece, dice);
    if (!r) return;
    lu.pieces = r.pieces;
    lu.dice = 0;
    room.moves.push(`${LUDO_NAMES[seat]} moved`);
    const me = lu.seats[seat]!.name;
    for (const s of r.caught) this.addLine(room, `${me} sent a ${LUDO_NAMES[s]} piece back home.`);
    if (r.won) {
      // All four home: this player gets a place; the others play on for the next places.
      lu.places ??= [];
      lu.places.push(seat);
      if (ludoActive(lu).length < 2) return this.ludoEnd(room, lu, 'all four pieces home');
      this.addLine(room, `${me} finished ${ORDINAL[lu.places.length - 1]}!`);
      return this.ludoPass(lu);
    }
    // A 6, catching someone, or reaching the middle: roll again.
    lu.turnAt = Date.now();
    if (dice === 6 || r.caught.length || r.home) return;
    this.ludoPass(lu);
  }

  private ludoPass(lu: LudoState) {
    lu.dice = 0;
    lu.sixes = 0;
    lu.turnAt = Date.now();
    const playing = [0, 1, 2, 3].map((i) => ludoActive(lu).includes(i));
    lu.turn = nextSeat(playing, lu.turn);
  }

  /** Game over: the last one still playing takes the last place; the first place wins. */
  private ludoEnd(room: Room, lu: LudoState, why: string) {
    lu.places ??= [];
    const rest = ludoActive(lu);
    if (rest.length === 1) lu.places.push(rest[0]);
    room.state = 'over';
    lu.dice = 0;
    lu.again = [];
    const name = (s: number) => `${lu.seats[s]?.name ?? 'Someone'} (${LUDO_NAMES[s]})`;
    const first = lu.places[0];
    let text = first === undefined ? 'The game was stopped.' : `${name(first)} won: ${why}.`;
    if (lu.places.length > 2) text += ' Places: ' + lu.places.map((s, i) => `${i + 1}. ${name(s)}`).join(', ') + '.';
    room.result = { text };
    this.addLine(room, text);
  }

  /** A player leaves the game (left the room, or gave up). */
  private ludoOut(room: Room, lu: LudoState, seat: number, why: string) {
    lu.seats[seat] = null;
    lu.again = lu.again.filter((x) => x !== seat);
    if (room.state !== 'playing') return;
    lu.pieces[seat] = [];
    if (ludoActive(lu).length < 2) {
      // Someone who already finished keeps the win; otherwise the one left wins.
      return this.ludoEnd(room, lu, lu.places?.length ? 'all four pieces home' : why);
    }
    if (lu.turn === seat) this.ludoPass(lu);
  }

  private addLine(room: Room, text: string, by?: Person) {
    room.chat.push({ n: ++room.lines, from: by?.id ?? '', name: by?.name ?? '', text, time: Date.now() });
    if (room.chat.length > MAX_ROOM_CHAT) room.chat.shift();
  }

  /** The room in full, for the people inside. */
  view(): RoomView | undefined {
    const r = this.room;
    if (!r) return undefined;
    const seat = (p?: Person): Seat | undefined => p && { id: p.id, name: p.name, online: p.offAt === undefined };
    if (r.tk) {
      const tk = r.tk;
      const b = tk.board;
      return {
        id: r.id,
        name: r.name,
        game: 'tanks',
        state: r.state,
        watchers: r.watch.map((p) => p.name),
        board: '',
        turn: 'w',
        check: false,
        moves: r.moves,
        legal: [],
        again: [],
        result: r.result,
        chat: r.chat,
        tank: {
          seats: tk.seats.map((p) => (p ? seat(p)! : null)),
          size: tk.size,
          allowed: tk.allowed,
          w: TANK_W,
          h: TANK_H,
          ground: b ? b.ground : [],
          tanks: b ? b.tanks : [null, null, null, null],
          wind: b ? b.wind : 0,
          turn: b ? b.turn : 0,
          fuel: b ? b.fuel : 0,
          last: b?.last,
          again: tk.again,
          turnLeft: r.state === 'playing' ? Math.max(0, (tk.turnAt ?? Date.now()) + this.tankTurnMs - Date.now()) : 0,
        },
      };
    }
    if (r.sn) {
      const sn = r.sn;
      const b = sn.board;
      return {
        id: r.id,
        name: r.name,
        game: 'snake',
        state: r.state,
        watchers: r.watch.map((p) => p.name),
        board: '',
        turn: 'w',
        check: false,
        moves: [],
        legal: [],
        again: [],
        result: r.result,
        chat: r.chat,
        snake: {
          seats: sn.seats.map((p) => (p ? seat(p)! : null)),
          size: sn.size,
          allowed: sn.allowed,
          w: SNAKE_W,
          h: SNAKE_H,
          snakes: b ? b.snakes.map((x) => (x ? { body: x.body, alive: x.alive, score: x.score, dir: x.dir } : null)) : [null, null, null, null],
          food: b ? b.food : [],
          countdown: r.state === 'playing' ? Math.max(0, (sn.startAt ?? 0) - Date.now()) : 0,
          again: sn.again,
        },
      };
    }
    if (r.lu) {
      const lu = r.lu;
      return {
        id: r.id,
        name: r.name,
        game: 'ludo',
        state: r.state,
        watchers: r.watch.map((p) => p.name),
        board: '',
        turn: 'w',
        check: false,
        moves: r.moves,
        legal: [],
        again: [],
        result: r.result,
        chat: r.chat,
        ludo: {
          seats: lu.seats.map((p) => (p ? seat(p)! : null)),
          size: ludoSize(lu),
          allowed: ludoAllowed(lu),
          pieces: lu.pieces,
          turn: lu.turn,
          dice: lu.dice,
          last: lu.last,
          lastBy: lu.lastBy,
          movable: r.state === 'playing' && lu.dice > 0 ? movable(lu.pieces[lu.turn], lu.dice) : [],
          again: lu.again,
          places: lu.places ?? [],
          turnLeft: r.state === 'playing' ? Math.max(0, (lu.turnAt ?? Date.now()) + this.ludoTurnMs - Date.now()) : 0,
        },
      };
    }
    if (r.game === 'ttt') {
      const board = r.ttt ?? TTT_EMPTY;
      return {
        id: r.id,
        name: r.name,
        game: 'ttt',
        line: tttWinner(board)?.line,
        state: r.state,
        w: seat(r.w),
        b: seat(r.b),
        watchers: r.watch.map((p) => p.name),
        board,
        turn: tttTurn(board) === 'X' ? 'w' : 'b',
        check: false,
        last: r.last,
        moves: r.moves,
        legal: r.state === 'playing' ? tttFree(board).map((i) => ({ from: i, to: i })) : [],
        again: r.again,
        result: r.result,
        chat: r.chat,
      };
    }
    return {
      id: r.id,
      name: r.name,
      game: 'chess',
      state: r.state,
      w: seat(r.w),
      b: seat(r.b),
      watchers: r.watch.map((p) => p.name),
      board: r.pos.board,
      turn: r.pos.turn,
      check: inCheck(r.pos),
      last: r.last,
      moves: r.moves,
      legal: r.state === 'playing' ? legalMoves(r.pos) : [],
      drawBy: r.drawBy,
      again: r.again,
      result: r.result,
      chat: r.chat,
    };
  }
}

/** Checks a room line that came over the network. */
export function cleanInfo(x: unknown): RoomInfo | undefined {
  const r = x as RoomInfo;
  if (!r || !isRoomId(r.id) || !isStage(r.state) || !Array.isArray(r.players)) return undefined;
  return {
    id: r.id,
    name: short(r.name),
    game: isGame(r.game) ? r.game : 'chess',
    state: r.state,
    players: r.players.slice(0, 2).map(short),
    watching: Number(r.watching) || 0,
    open: r.open === true,
    size: r.size === 2 || r.size === 3 || r.size === 4 ? r.size : undefined,
  };
}

/** Checks a full room that came over the network. */
export function cleanView(x: unknown): RoomView | undefined {
  const r = x as RoomView;
  if (!r || !isRoomId(r.id) || !isStage(r.state)) return undefined;
  const game: GameId = isGame(r.game) ? r.game : 'chess';
  const boardOk = game === 'ludo' || game === 'snake' || game === 'tanks' ? /^$/ : game === 'ttt' ? /^[XO.]{9}$/ : /^[KQRBNPkqrbnp.]{64}$/;
  if (typeof r.board !== 'string' || !boardOk.test(r.board)) return undefined;
  if (![r.watchers, r.moves, r.legal, r.again, r.chat].every(Array.isArray)) return undefined;
  const size = game === 'ttt' ? 9 : 64;
  const isSquare = (n: unknown) => Number.isInteger(n) && (n as number) >= 0 && (n as number) < size;
  const isColor = (c: unknown): c is Color => c === 'w' || c === 'b';
  const seat = (s?: Seat): Seat | undefined =>
    s && typeof s.id === 'string' ? { id: s.id, name: short(s.name), online: s.online === true } : undefined;
  return {
    id: r.id,
    name: short(r.name),
    game,
    line: Array.isArray(r.line) && r.line.length === 3 && r.line.every(isSquare) ? r.line : undefined,
    ludo: game === 'ludo' ? cleanLudo(r.ludo) : undefined,
    snake: game === 'snake' ? cleanSnake(r.snake) : undefined,
    tank: game === 'tanks' ? cleanTank(r.tank) : undefined,
    state: r.state,
    w: seat(r.w),
    b: seat(r.b),
    watchers: r.watchers.slice(0, 100).map(short),
    board: r.board,
    turn: r.turn === 'b' ? 'b' : 'w',
    check: r.check === true,
    last: Array.isArray(r.last) && r.last.every(isSquare) ? r.last : undefined,
    moves: r.moves.map(short),
    legal: r.legal.filter((m) => m && isSquare(m.from) && isSquare(m.to)),
    drawBy: isColor(r.drawBy) ? r.drawBy : undefined,
    again: r.again.filter(isColor),
    result: r.result && {
      winner: isColor(r.result.winner) ? r.result.winner : undefined,
      text: String(r.result.text).slice(0, 200),
    },
    chat: r.chat
      .filter((l) => l && typeof l === 'object')
      .slice(-MAX_ROOM_CHAT)
      .map((l) => ({
        n: Number(l.n) || 0,
        from: String(l.from ?? ''),
        name: short(l.name),
        text: String(l.text ?? '').slice(0, MAX_ROOM_TEXT),
        time: Number(l.time) || 0,
      })),
  };
}

/** The colours of a Ludo room: 2 players sit opposite each other; 3 go on clockwise from the first. */
export function ludoColors(first: number, size: number): number[] {
  if (size === 2) return [first, (first + 2) % 4];
  return Array.from({ length: size === 3 ? 3 : 4 }, (_, k) => (first + k) % 4);
}
/** Seats still playing: they have pieces and not all of them are home. */
function ludoActive(lu: LudoState): number[] {
  return lu.pieces.map((list, i) => (list.length && !list.every((q) => q === DONE) ? i : -1)).filter((i) => i >= 0);
}
const ORDINAL = ['1st', '2nd', '3rd', '4th'];

/** Rooms saved before the player count existed are for 4. */
const ludoSize = (lu: LudoState) => lu.size ?? 4;
const ludoAllowed = (lu: LudoState) => lu.allowed ?? [0, 1, 2, 3];

/** Checks a Tank Battle room that came over the network. */
function cleanTank(x: unknown): TankView | undefined {
  const v = x as TankView;
  if (!v || !Array.isArray(v.seats) || v.seats.length !== 4 || !Array.isArray(v.tanks) || v.tanks.length !== 4 || !Array.isArray(v.ground)) return undefined;
  const int = (n: unknown, lo: number, hi: number) => Number.isInteger(n) && (n as number) >= lo && (n as number) <= hi;
  const num = (n: unknown, lo: number, hi: number) => typeof n === 'number' && Number.isFinite(n) && n >= lo && n <= hi;
  const last = v.last;
  return {
    seats: v.seats.map((s) => (s && typeof s.id === 'string' ? { id: s.id, name: short(s.name), online: s.online === true } : null)),
    size: v.size === 3 || v.size === 4 ? v.size : 2,
    allowed: Array.isArray(v.allowed) ? v.allowed.filter((i) => int(i, 0, 3)) : [0, 1, 2, 3],
    w: TANK_W,
    h: TANK_H,
    ground: v.ground.length === TANK_W && v.ground.every((g) => int(g, 0, TANK_H)) ? [...v.ground] : [],
    tanks: v.tanks.map((t) =>
      t && int(t.x, 0, TANK_W - 1)
        ? { x: t.x, hp: int(t.hp, 0, TANK_HP) ? t.hp : 0, alive: t.alive === true, angle: int(t.angle, 0, 180) ? t.angle : 45, power: int(t.power, 1, 100) ? t.power : 50 }
        : null
    ),
    wind: int(v.wind, -5, 5) ? v.wind : 0,
    turn: int(v.turn, 0, 3) ? v.turn : 0,
    fuel: int(v.fuel, 0, TANK_FUEL) ? v.fuel : 0,
    last:
      last && int(last.by, 0, 3) && Array.isArray(last.path)
        ? {
            by: last.by,
            path: last.path.filter((n) => num(n, -50, 500)).slice(0, 800),
            boom: Array.isArray(last.boom) && last.boom.length === 2 && last.boom.every((n) => num(n, -50, 500)) ? [last.boom[0], last.boom[1]] : undefined,
            hits: Array.isArray(last.hits) ? last.hits.filter((h) => h && int(h.seat, 0, 3) && int(h.damage, 0, TANK_HP)).slice(0, 4) : [],
          }
        : undefined,
    again: Array.isArray(v.again) ? v.again.filter((i) => int(i, 0, 3)) : [],
    turnLeft: int(v.turnLeft, 0, 600_000) ? v.turnLeft : 0,
  };
}

function cleanSnake(x: unknown): SnakeView | undefined {
  const v = x as SnakeView;
  if (!v || !Array.isArray(v.seats) || v.seats.length !== 4 || !Array.isArray(v.snakes) || v.snakes.length !== 4) return undefined;
  const max = SNAKE_W * SNAKE_H;
  const cellOk = (c: unknown) => Number.isInteger(c) && (c as number) >= 0 && (c as number) < max;
  const int = (n: unknown, lo: number, hi: number) => Number.isInteger(n) && (n as number) >= lo && (n as number) <= hi;
  return {
    seats: v.seats.map((s) => (s && typeof s.id === 'string' ? { id: s.id, name: short(s.name), online: s.online === true } : null)),
    size: v.size === 2 || v.size === 3 ? v.size : 4,
    allowed: Array.isArray(v.allowed) ? v.allowed.filter((i) => int(i, 0, 3)) : [0, 1, 2, 3],
    w: SNAKE_W,
    h: SNAKE_H,
    snakes: v.snakes.map((s) =>
      s && Array.isArray(s.body)
        ? { body: s.body.filter(cellOk).slice(0, max), alive: s.alive === true, score: int(s.score, 0, max) ? s.score : 0, dir: isDir(s.dir) ? s.dir : 'r' }
        : null
    ),
    food: Array.isArray(v.food) ? v.food.filter(cellOk).slice(0, 20) : [],
    countdown: int(v.countdown, 0, 60_000) ? v.countdown : 0,
    again: Array.isArray(v.again) ? v.again.filter((i) => int(i, 0, 3)) : [],
  };
}

function cleanLudo(x: unknown): LudoView | undefined {
  const l = x as LudoView;
  if (!l || !Array.isArray(l.seats) || l.seats.length !== 4 || !Array.isArray(l.pieces) || l.pieces.length !== 4) return undefined;
  const int = (n: unknown, lo: number, hi: number) => Number.isInteger(n) && (n as number) >= lo && (n as number) <= hi;
  if (!l.pieces.every((list) => Array.isArray(list) && (list.length === 0 || list.length === 4) && list.every((q) => int(q, YARD, DONE)))) return undefined;
  if (!int(l.turn, 0, 3) || !int(l.dice, 0, 6) || !int(l.last, 0, 6) || !int(l.lastBy, 0, 3)) return undefined;
  return {
    seats: l.seats.map((s) => (s && typeof s.id === 'string' ? { id: s.id, name: short(s.name), online: s.online === true } : null)),
    size: l.size === 2 || l.size === 3 ? l.size : 4,
    allowed: Array.isArray(l.allowed) && l.allowed.length ? l.allowed.filter((i) => int(i, 0, 3)) : [0, 1, 2, 3],
    pieces: l.pieces.map((list) => [...list]),
    turn: l.turn,
    dice: l.dice,
    last: l.last,
    lastBy: l.lastBy,
    movable: Array.isArray(l.movable) ? l.movable.filter((i) => int(i, 0, 3)) : [],
    again: Array.isArray(l.again) ? l.again.filter((i) => int(i, 0, 3)) : [],
    places: Array.isArray(l.places) ? l.places.filter((i) => int(i, 0, 3)).slice(0, 4) : [],
    turnLeft: int(l.turnLeft, 0, 600_000) ? l.turnLeft : 0,
  };
}

const short = (x: unknown): string => (typeof x === 'string' ? x.slice(0, 60) : '');
const isRoomId = (x: unknown): x is string => typeof x === 'string' && /^[a-f0-9]{16}$/.test(x);
const isStage = (x: unknown): x is RoomStage => x === 'waiting' || x === 'playing' || x === 'over';
