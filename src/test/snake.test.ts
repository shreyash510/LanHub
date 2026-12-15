import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import { cell, SNAKE_H, SNAKE_W, SnakeBoard, snakesAlive, snakeStart, snakeStep, snakeTurn } from '../snake';
import { cleanView, Zone } from '../zone';

const fixed = () => 0.999; // food lands in the bottom-right corner area, out of the way

test('snake: moves, turns, no turning straight back, eats and grows', () => {
  const b = snakeStart([true, true, false, false], fixed);
  const red = b.snakes[0]!;
  assert.deepEqual(red.body, [cell(5, 2), cell(4, 2), cell(3, 2)]);
  snakeStep(b, fixed);
  assert.equal(red.body[0], cell(6, 2));
  snakeTurn(red, 'l'); // straight back: ignored
  snakeTurn(red, 'd');
  snakeStep(b, fixed);
  assert.equal(red.body[0], cell(6, 3));
  assert.equal(red.body.length, 3);
  // Put food in front of Red.
  b.food = [cell(6, 4)];
  const r = snakeStep(b, fixed);
  assert.deepEqual(r.ate, [0]);
  assert.equal(red.body.length, 4);
  assert.equal(red.score, 1);
  assert.ok(b.food.length >= 2, 'new food appears');
});

test('snake: no walls — off one side, back on the other', () => {
  const b = snakeStart([true, true, false, false], fixed);
  const red = b.snakes[0]!;
  red.body = [cell(SNAKE_W - 1, 2), cell(SNAKE_W - 2, 2), cell(SNAKE_W - 3, 2)];
  red.dir = 'r';
  snakeStep(b, fixed);
  assert.equal(red.alive, true);
  assert.equal(red.body[0], cell(0, 2));
  red.body = [cell(4, 0), cell(4, 1), cell(4, 2)];
  red.dir = 'u';
  snakeStep(b, fixed);
  assert.equal(red.body[0], cell(4, SNAKE_H - 1));
  assert.equal(red.alive, true);
});

test('snake: biting yourself, hitting another snake, head to head', () => {
  // Biting yourself: a long snake turning back into its body.
  let b: SnakeBoard = snakeStart([true, true, false, false], fixed);
  const red = b.snakes[0]!;
  red.body = [cell(5, 5), cell(4, 5), cell(4, 6), cell(5, 6), cell(6, 6), cell(6, 5)];
  red.dir = 'r';
  snakeTurn(red, 'd'); // into its own body at (5,6)
  let r = snakeStep(b, fixed);
  assert.deepEqual(r.crashed, [0]);
  assert.equal(red.alive, false);
  assert.deepEqual(red.body, [], 'a crashed snake leaves the board');

  // Chasing your own tail is fine (the tail moves away).
  b = snakeStart([true, false, false, false], fixed);
  const s = b.snakes[0]!;
  s.body = [cell(5, 5), cell(5, 6), cell(6, 6), cell(6, 5)];
  s.dir = 'u';
  snakeTurn(s, 'r'); // into (6,5), where the tail is leaving
  r = snakeStep(b, fixed);
  assert.deepEqual(r.crashed, []);

  // Running into another snake's body.
  b = snakeStart([true, true, false, false], fixed);
  b.snakes[0]!.body = [cell(10, 9), cell(9, 9), cell(8, 9)];
  b.snakes[0]!.dir = 'r';
  b.snakes[1]!.body = [cell(11, 12), cell(11, 11), cell(11, 10), cell(11, 9), cell(11, 8)];
  b.snakes[1]!.dir = 'd';
  r = snakeStep(b, fixed);
  assert.deepEqual(r.crashed, [0]);
  assert.deepEqual(snakesAlive(b), [1]);

  // Head to head on the same cell: both crash.
  b = snakeStart([true, true, false, false], fixed);
  b.snakes[0]!.body = [cell(10, 10), cell(9, 10), cell(8, 10)];
  b.snakes[0]!.dir = 'r';
  b.snakes[1]!.body = [cell(12, 10), cell(13, 10), cell(14, 10)];
  b.snakes[1]!.dir = 'l';
  r = snakeStep(b, fixed);
  assert.deepEqual(r.crashed.sort(), [0, 1]);
});

test('snake in the Zone: 3 players, countdown, last snake wins, play again, network check', () => {
  const zone = new Zone('owner1');
  zone.snakeRand = fixed;
  zone.create('Asha', '0', 'snake', 3);
  const id = zone.info()!.id;
  assert.equal(zone.info()!.game, 'snake');
  assert.equal(zone.info()!.size, 3);
  zone.act('bob', 'Bob', { a: 'join', id });
  assert.equal(zone.view()!.state, 'waiting');
  zone.act('cy', 'Cy', { a: 'join', id });
  let v = zone.view()!;
  assert.equal(v.state, 'playing');
  assert.ok(v.snake!.countdown > 2000, 'countdown before the start');
  const t0 = Date.now();
  assert.equal(zone.snakeTick(t0), false, 'nothing moves during the countdown');
  assert.equal(zone.snakeTick(t0 + 4000), 'moved');

  // Bob and Cy steer into trouble: Cy gives up, Bob bites himself.
  zone.act('cy', 'Cy', { a: 'resign' });
  const bob = zone.save()!.sn!.board!.snakes[1]!;
  bob.body = [cell(10, 10), cell(9, 10), cell(9, 11), cell(10, 11), cell(11, 11), cell(11, 10)];
  bob.dir = 'r';
  bob.next = [];
  zone.act('bob', 'Bob', { a: 'turn', d: 'd' });
  assert.equal(zone.snakeTick(t0 + 5000), 'ended');
  v = zone.view()!;
  assert.equal(v.state, 'over');
  assert.match(v.result!.text, /Asha \(Red\) won: last snake left/);
  assert.ok(v.chat.some((l) => /Bob crashed/.test(l.text)));

  // Network check keeps a snake room.
  const clean = cleanView(JSON.parse(JSON.stringify(v)))!;
  assert.equal(clean.game, 'snake');
  assert.equal(clean.snake!.w, SNAKE_W);

  // Play again: everyone ready → new game.
  for (const [who, name] of [['owner1', 'Asha'], ['bob', 'Bob'], ['cy', 'Cy']]) zone.act(who, name, { a: 'again' });
  assert.equal(zone.view()!.state, 'playing');
  assert.equal(snakesAlive(zone.save()!.sn!.board!).length, 3);

  // A 4th person can only watch.
  zone.act('dev', 'Dev', { a: 'join', id });
  assert.ok(zone.view()!.watchers.includes('Dev'));
});

test('snake: random games always end, and nobody ever stands on another snake', () => {
  for (let g = 0; g < 200; g++) {
    const players = [true, true, g % 2 === 0, g % 3 === 0];
    const b = snakeStart(players);
    const dirs = ['u', 'd', 'l', 'r'] as const;
    let steps = 0;
    while (snakesAlive(b).length > 1 && steps++ < 5000) {
      for (const i of snakesAlive(b)) if (Math.random() < 0.3) snakeTurn(b.snakes[i]!, dirs[Math.floor(Math.random() * 4)]);
      snakeStep(b);
      // After every step, the snakes still moving never overlap.
      const seen = new Set<number>();
      for (const i of snakesAlive(b)) {
        for (const c of b.snakes[i]!.body) {
          assert.ok(!seen.has(c), 'no two snake parts on one cell');
          assert.ok(c >= 0 && c < SNAKE_W * SNAKE_H);
          seen.add(c);
        }
      }
    }
    assert.ok(snakesAlive(b).length <= 1, 'the game ends');
  }
});
