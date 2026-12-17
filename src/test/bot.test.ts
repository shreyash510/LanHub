import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import { chessBotMove, isBot, tttBotMove } from '../bot';
import { legalMoves, Position } from '../chess';
import { movable } from '../ludo';
import { Zone } from '../zone';

const ME = 'me-1234567890';

/** A fixed "random" so tests always play the same way. */
function seeded(seed = 7) {
  let s = seed;
  return () => {
    s = (s * 1103515245 + 12345) % 2147483648;
    return s / 2147483648;
  };
}

test('chess bot: mates in one when it can, and takes a free queen', () => {
  // Back-rank mate: White rook a1 to a8.
  const mate: Position = { board: '......k.' + '.....ppp' + '.'.repeat(40) + 'R.....K.', turn: 'w', castling: '', ep: -1, half: 0 };
  const m1 = chessBotMove(mate, seeded())!;
  assert.deepEqual([m1.from, m1.to], [56, 0], 'Ra8 mate');
  // A black queen on d5 that the white knight on c3 can take for free.
  const free: Position = { board: '....k...' + '.'.repeat(16) + '...q....' + '.'.repeat(8) + '..N.....' + '.'.repeat(8) + '....K...', turn: 'w', castling: '', ep: -1, half: 0 };
  assert.ok(legalMoves(free).some((x) => x.from === 42 && x.to === 27), 'the knight on c3 can take on d5');
  const m = chessBotMove(free, seeded())!;
  assert.equal(m.to, 27, 'takes the queen on d5');
});

test('tic-tac-toe bot: wins when it can, blocks, takes the middle', () => {
  assert.equal(tttBotMove('XX.OO....', 'X', () => 0.99), 2, 'wins');
  assert.equal(tttBotMove('OO.X.....', 'X', () => 0.1), 2, 'blocks');
  assert.equal(tttBotMove('X........', 'O', () => 0.1), 4, 'middle');
});

test('chess against the bot: it joins, only makes legal moves, and the game moves on', () => {
  const z = new Zone(ME);
  z.create('Asha', 'w', 'chess');
  z.act(ME, 'Asha', { a: 'bot' });
  let v = z.view()!;
  assert.equal(v.state, 'playing');
  assert.ok(isBot(v.b?.id), 'the bot plays Black');
  assert.equal(v.b?.name, 'Bot');
  assert.deepEqual(z.members(), [ME], 'the bot is not on the network');
  const rand = seeded(3);
  for (let i = 0; i < 60 && z.view()!.state === 'playing'; i++) {
    v = z.view()!;
    if (v.turn === 'w') {
      const moves = v.legal;
      const m = moves[Math.floor(rand() * moves.length)];
      z.act(ME, 'Asha', { a: 'move', from: m.from, to: m.to, promo: m.promo, n: v.moves.length });
    } else {
      const before = v.moves.length;
      assert.equal(z.botTick(rand), true, 'the bot moves on its turn');
      assert.equal(z.view()!.moves.length, before + 1);
    }
  }
  assert.ok(z.view()!.moves.length >= 20);
});

test('tic-tac-toe against the bot: a full game, and "again" works', () => {
  const z = new Zone(ME);
  z.create('Asha', 'w', 'ttt');
  z.act(ME, 'Asha', { a: 'bot' });
  for (let i = 0; i < 9 && z.view()!.state === 'playing'; i++) {
    const v = z.view()!;
    const free = [...v.board].map((c, k) => (c === '.' ? k : -1)).filter((k) => k >= 0);
    if ((v.board.match(/[XO]/g) ?? []).length % 2 === 0) z.act(ME, 'Asha', { a: 'move', from: free[0], to: free[0], n: v.moves.length });
    else assert.equal(z.botTick(seeded(i)), true);
  }
  assert.equal(z.view()!.state, 'over');
  z.act(ME, 'Asha', { a: 'again' });
  assert.equal(z.botTick(), true, 'the bot says yes to again');
  assert.equal(z.view()!.state, 'playing');
});

test('Ludo with bots: one human and two bots play a game to the end', () => {
  const z = new Zone(ME);
  z.create('Asha', '0', 'ludo', 3);
  const rand = seeded(11);
  z.rollDice = () => 1 + Math.floor(rand() * 6);
  z.act(ME, 'Asha', { a: 'bot', fill: true });
  let v = z.view()!;
  assert.equal(v.state, 'playing', 'starts when the bots filled the seats');
  assert.equal(v.ludo!.seats.filter((s) => s && isBot(s.id)).length, 2);
  for (let i = 0; i < 5000 && z.view()!.state === 'playing'; i++) {
    v = z.view()!;
    const l = v.ludo!;
    if (l.seats[l.turn]?.id === ME) {
      if (!l.dice) z.act(ME, 'Asha', { a: 'roll' });
      else z.act(ME, 'Asha', { a: 'move', from: movable(z.save()!.lu!.pieces[l.turn], l.dice)[0], to: 0, n: v.moves.length });
    } else z.botTick();
  }
  assert.equal(z.view()!.state, 'over', 'someone won');
});

test('Snake with a bot: it steers to food and stays alive a while', () => {
  const z = new Zone(ME);
  z.snakeRand = seeded(5);
  z.create('Asha', '0', 'snake', 2);
  z.act(ME, 'Asha', { a: 'bot' });
  assert.equal(z.view()!.state, 'playing');
  const botSeat = z.view()!.snake!.seats.findIndex((s) => s && isBot(s.id));
  let t = Date.now() + 10_000;
  // The human steers in a small square, so it does not run into the bot by itself.
  for (let i = 0; i < 300 && z.view()!.state === 'playing'; i++) {
    if (i % 4 === 0) z.act(ME, 'Asha', { a: 'turn', d: (['u', 'r', 'd', 'l'] as const)[(i / 4) % 4] });
    z.snakeTick((t += 200));
  }
  const bot = z.view()!.snake!.snakes[botSeat]!;
  assert.ok(bot.score >= 1, `the bot ate (score ${bot.score})`);
});
