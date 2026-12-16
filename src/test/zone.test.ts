import { test, before, after } from 'node:test';
import * as assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { ChatNode, timing } from '../node';
import { squareName } from '../chess';
import { cleanInfo, Zone } from '../zone';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'lanchess-zone-'));
const nodes: ChatNode[] = [];

before(() => {
  timing.retryEveryMs = 60;
  timing.onlineForMs = 1000;
  timing.connectTimeoutMs = 1500;
});

after(() => {
  for (const n of nodes) n.stop();
  setTimeout(() => fs.rmSync(tmp, { recursive: true, force: true }), 200).unref();
});

const pause = (ms = 150) => new Promise((r) => setTimeout(r, ms));

async function until(check: () => unknown, what: string, ms = 4000) {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error('timeout: ' + what);
    await pause(10);
  }
}

let dirN = 0;
async function makeNode(name: string, dir = path.join(tmp, `n${dirN++}`), port = 0) {
  const n = new ChatNode({ dataDir: dir, name, port, discoveryPort: false });
  assert.equal(await n.start(), undefined);
  nodes.push(n);
  return n;
}

const room = (n: ChatNode) => n.zoneState().room;

async function move(n: ChatNode, text: string) {
  const r = room(n)!;
  const m = r.legal.find((x) => squareName(x.from) + squareName(x.to) === text)!;
  assert.ok(m, text);
  await n.zoneAct({ a: 'move', ...m, n: r.moves.length });
}

/** Asha owns the room and is White, Bob plays Black, the others watch. */
async function game(...watchers: string[]) {
  const aDir = path.join(tmp, `owner${dirN++}`);
  const bDir = path.join(tmp, `guest${dirN++}`);
  const a = await makeNode('Asha', aDir);
  const b = await makeNode('Bob', bDir);
  const rest: ChatNode[] = [];
  for (const w of watchers) rest.push(await makeNode(w));
  for (const n of [b, ...rest]) await a.addByAddress('127.0.0.1', n.port);
  a.createRoom('w');
  for (const n of [b, ...rest]) await until(() => n.zoneState().rooms.length === 1, 'everyone sees the room');
  const id = room(a)!.id;
  for (const n of [b, ...rest]) {
    await n.zoneAct({ a: 'join', id });
    await until(() => room(n), 'joined');
  }
  return { a, b, rest, id, aDir, bDir };
}

test('create, everyone sees it, join, play to checkmate, room chat, play again', async () => {
  const { a, b, rest } = await game('Carol');
  const c = rest[0];
  assert.equal(room(a)!.state, 'playing');
  assert.equal(room(b)!.b!.name, 'Bob');
  assert.deepEqual(room(c)!.watchers, ['Carol']);

  // Only the player whose turn it is can move, and only real moves count.
  const e4 = { a: 'move', from: 52, to: 36, n: 0 } as const;
  await b.zoneAct(e4);
  await c.zoneAct(e4);
  await a.zoneAct({ ...e4, to: 20 });
  await pause();
  assert.equal(room(a)!.moves.length, 0);

  const plays: [ChatNode, string][] = [[a, 'f2f3'], [b, 'e7e5'], [a, 'g2g4'], [b, 'd8h4']];
  for (const [i, [n, t]] of plays.entries()) {
    await move(n, t);
    await until(() => [a, b, c].every((x) => room(x)!.moves.length === i + 1), t);
  }
  assert.deepEqual(room(c)!.result, { winner: 'b', text: 'Bob won: checkmate.' });

  // The room chat reaches the room only, not the normal chats.
  await c.zoneAct({ a: 'say', text: ' well played ' });
  await until(() => room(b)!.chat.some((l) => l.name === 'Carol' && l.text === 'well played'), 'chat');
  assert.equal(b.unreadTotal(), 0);

  await a.zoneAct({ a: 'again' });
  await b.zoneAct({ a: 'again' });
  await until(() => room(c)!.state === 'playing', 'new game');
  assert.equal(room(c)!.w!.name, 'Bob'); // colors swapped

  // Bob leaves: Asha wins, and Carol can take the free place.
  await b.zoneAct({ a: 'leave' });
  assert.equal(room(b), undefined);
  await until(() => room(c)!.state === 'over', 'over');
  assert.equal(room(c)!.result!.text, 'Asha won: Bob left.');
  await c.zoneAct({ a: 'join', id: room(c)!.id });
  await until(() => room(c)!.state === 'playing' && room(c)!.w!.name === 'Carol', 'carol plays');

  // The owner leaves: the room closes for everyone.
  await a.zoneAct({ a: 'leave' });
  await until(() => !room(c) && !c.zoneState().rooms.length && !b.zoneState().rooms.length, 'closed');
  assert.equal(c.zoneState().note, 'The room was closed.');
});

test('draw offer, and giving up', async () => {
  const { a, b } = await game();
  await a.zoneAct({ a: 'draw' });
  await until(() => room(b)!.drawBy === 'w', 'offer');
  await b.zoneAct({ a: 'nodraw' });
  await until(() => !room(a)!.drawBy, 'no');
  await b.zoneAct({ a: 'draw' });
  await until(() => room(a)!.drawBy === 'b', 'offer 2');
  await a.zoneAct({ a: 'draw' });
  await until(() => room(b)!.result?.text === 'Draw: both players agreed.', 'draw');
  await a.zoneAct({ a: 'again' });
  await b.zoneAct({ a: 'again' });
  await until(() => room(b)!.state === 'playing', 'again');
  await b.zoneAct({ a: 'resign' });
  await until(() => room(a)!.result?.text === 'Asha won: Bob gave up.', 'gave up');
});

test('the game goes on after either player restarts VS Code', async () => {
  const { a, b, aDir, bDir } = await game();
  await move(a, 'e2e4');
  await until(() => room(b)!.moves.length === 1, 'e4');

  const bPort = b.port;
  b.stop();
  await until(() => !room(a)!.b!.online, 'bob away');
  const b2 = await makeNode('Bob', bDir, bPort);
  await until(() => room(b2) && room(a)!.b!.online, 'bob back');
  await move(b2, 'e7e5');
  await until(() => room(a)!.moves.length === 2, 'e5');

  const aPort = a.port;
  a.stop();
  await until(() => !b2.zoneState().online, 'asha away');
  assert.equal(room(b2)!.moves.length, 2); // the board stays on screen
  const a2 = await makeNode('Asha', aDir, aPort);
  await until(() => b2.zoneState().online && room(a2)!.b!.online, 'asha back');
  await move(a2, 'g1f3');
  await until(() => room(b2)!.moves.at(-1) === 'Nf3', 'goes on');
});

test('leaving while the owner is away is remembered', async () => {
  const { a, b, aDir } = await game();
  const aPort = a.port;
  a.stop();
  await until(() => !b.zoneState().online, 'asha away');
  await b.zoneAct({ a: 'leave' });
  assert.equal(room(b), undefined);
  const a2 = await makeNode('Asha', aDir, aPort);
  await until(() => room(a2)!.state === 'over' && !room(a2)!.b, 'bob is out');
  await pause();
  assert.equal(room(b), undefined);
});

test('someone who does not come back is taken out', async () => {
  const old = timing.roomAwayMs;
  timing.roomAwayMs = 200;
  try {
    const { a, b } = await game();
    b.stop();
    await until(() => room(a)!.state === 'over', 'removed');
    assert.equal(room(a)!.result!.text, 'Asha won: Bob did not come back.');
  } finally {
    timing.roomAwayMs = old;
  }
});

test('a finished or waiting room never blocks creating or joining; a live game does', async () => {
  const a = await makeNode('Asha');
  const b = await makeNode('Bob');
  await a.addByAddress('127.0.0.1', b.port);

  // Asha has an old chess room that is over (like after a game).
  a.createRoom('w', 'chess');
  const old = room(a)!.id;
  // She can still create a Ludo room: the old one is closed by itself.
  a.createRoom('0', 'ludo');
  assert.equal(room(a)!.game, 'ludo');
  assert.notEqual(room(a)!.id, old);
  // And then a tic-tac-toe room.
  a.createRoom('w', 'ttt');
  assert.equal(room(a)!.game, 'ttt');
  await until(() => b.zoneState().rooms.some((r) => r.game === 'ttt'), 'bob sees the new room');
  assert.equal(b.zoneState().rooms.length, 1); // the old rooms are gone

  // Bob waits in his own room, then joins Asha's instead.
  b.createRoom('random', 'chess');
  await b.zoneAct({ a: 'join', id: room(a)!.id });
  await until(() => room(b)?.game === 'ttt' && room(b)!.state === 'playing', 'bob joined asha');

  // Now both are playing: creating another room is refused with a note.
  a.createRoom('w', 'chess');
  assert.equal(room(a)!.game, 'ttt');
  assert.match(a.zoneState().note ?? '', /Finish or leave your game first/);
});

test('a live Snake game also blocks jumping to another room', async () => {
  const a = await makeNode('Asha');
  const b = await makeNode('Bob');
  const c = await makeNode('Cy');
  await a.addByAddress('127.0.0.1', b.port);
  await c.addByAddress('127.0.0.1', b.port);
  a.createRoom('0', 'snake', 2);
  c.createRoom('w');
  await until(() => b.zoneState().rooms.length === 2, 'Bob sees both rooms');
  const id = room(a)!.id;
  await b.zoneAct({ a: 'join', id });
  await until(() => room(b)?.state === 'playing', 'snake started');
  await b.zoneAct({ a: 'join', id: room(c)!.id });
  assert.equal(room(b)!.id, id, 'still in the Snake room');
  assert.match(b.zoneState().note!, /Finish or leave/);
});

test('the rooms list shows every player, not only two', () => {
  const zone = new Zone('o');
  zone.create('A', '0', 'ludo', 4);
  const id = zone.info()!.id;
  zone.act('b', 'B', { a: 'join', id });
  zone.act('c', 'C', { a: 'join', id });
  assert.deepEqual(cleanInfo(JSON.parse(JSON.stringify(zone.info())))!.players, ['A', 'B', 'C']);
});
