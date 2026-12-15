import { randomBytes, randomInt } from 'crypto';
import { Color, End, findEnd, inCheck, legalMoves, Move, moveText, other, play, Position, positionKey, START } from './chess';
import { TTT_EMPTY, tttFree, tttFull, tttPlay, tttSquareName, tttTurn, tttWinner } from './ttt';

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
export type GameId = 'chess' | 'ttt';
export const isGame = (g: unknown): g is GameId => g === 'chess' || g === 'ttt';
export const GAME_NAME: Record<GameId, string> = { chess: 'Chess', ttt: 'Tic-tac-toe' };
const MAX_ROOM_CHAT = 100;

/** What a person can ask for. */
export type ZoneAction =
  /** `side`: chess White/Black, or in tic-tac-toe X (w, starts) / O (b). */
  | { a: 'create'; side: 'w' | 'b' | 'random'; game?: GameId }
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
  | { a: 'again' };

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
  /** The room I own, if any. */
  private room?: Room;

  /** With `saved`, the room comes back; the others are "offline" until they reconnect. */
  constructor(private readonly owner: string, saved?: Room) {
    this.room = saved;
    for (const p of this.people()) p.offAt = p.id === owner ? undefined : Date.now();
  }

  save(): Room | undefined {
    return this.room;
  }

  members(): string[] {
    return this.people().map((p) => p.id);
  }

  create(name: string, side: unknown, game: unknown = 'chess') {
    if (this.room) return;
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
    if (action.a === 'say') {
      const text = typeof action.text === 'string' ? action.text.trim().slice(0, MAX_ROOM_TEXT) : '';
      if (text) this.addLine(room, text, { id, name });
      return;
    }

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
        players: [r.w, r.b].filter((p): p is Person => !!p).map((p) => p.name),
        watching: r.watch.length,
        open: !r.w || !r.b,
      }
    );
  }

  // ───────────────────────────── Inside ─────────────────────────────

  private people(): Person[] {
    const r = this.room;
    return r ? [r.w, r.b, ...r.watch].filter((p): p is Person => !!p) : [];
  }

  private person(id: string): Person | undefined {
    return this.people().find((p) => p.id === id);
  }

  private enter(room: Room, p: Person) {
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

  private addLine(room: Room, text: string, by?: Person) {
    room.chat.push({ n: ++room.lines, from: by?.id ?? '', name: by?.name ?? '', text, time: Date.now() });
    if (room.chat.length > MAX_ROOM_CHAT) room.chat.shift();
  }

  /** The room in full, for the people inside. */
  view(): RoomView | undefined {
    const r = this.room;
    if (!r) return undefined;
    const seat = (p?: Person): Seat | undefined => p && { id: p.id, name: p.name, online: p.offAt === undefined };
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
  };
}

/** Checks a full room that came over the network. */
export function cleanView(x: unknown): RoomView | undefined {
  const r = x as RoomView;
  if (!r || !isRoomId(r.id) || !isStage(r.state)) return undefined;
  const game: GameId = isGame(r.game) ? r.game : 'chess';
  const boardOk = game === 'ttt' ? /^[XO.]{9}$/ : /^[KQRBNPkqrbnp.]{64}$/;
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

const short = (x: unknown): string => (typeof x === 'string' ? x.slice(0, 60) : '');
const isRoomId = (x: unknown): x is string => typeof x === 'string' && /^[a-f0-9]{16}$/.test(x);
const isStage = (x: unknown): x is RoomStage => x === 'waiting' || x === 'playing' || x === 'over';
