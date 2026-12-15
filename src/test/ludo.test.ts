import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import { canMove, DONE, ludoMove, movable, nextSeat, trackSquare, YARD } from '../ludo';
import { cleanView, Zone } from '../zone';

test('ludo rules: coming out, moving, catching, safe squares, exact finish', () => {
  assert.equal(canMove(YARD, 5), false);
  assert.equal(canMove(YARD, 6), true);
  assert.equal(canMove(54, 2), true);
  assert.equal(canMove(54, 3), false); // must land exactly in the middle
  assert.deepEqual(movable([YARD, 3, DONE, 53], 3), [1, 3]);

  // Green's start is 13 squares after Red's.
  assert.equal(trackSquare(0, 13), 13);
  assert.equal(trackSquare(1, 0), 13);
  assert.equal(trackSquare(0, 51), undefined); // on its own path to the middle

  // Red catches Green on square 5 (not safe).
  const pieces = [[0, YARD, YARD, YARD], [44, YARD, YARD, YARD], [], []]; // Green 44 → square (13+44)%52 = 5
  const r = ludoMove(pieces, 0, 0, 5)!;
  assert.equal(r.pieces[0][0], 5);
  assert.equal(r.pieces[1][0], YARD);
  assert.deepEqual(r.caught, [1]);

  // Nobody is caught on a star (square 8).
  const safe = ludoMove([[3, YARD, YARD, YARD], [47, YARD, YARD, YARD], [], []], 0, 0, 5)!; // Green 47 → (13+47)%52 = 8
  assert.deepEqual(safe.caught, []);
  assert.equal(safe.pieces[1][0], 47);

  // Last piece into the middle wins.
  const win = ludoMove([[DONE, DONE, DONE, 53], [], [], []], 0, 3, 3)!;
  assert.equal(win.home, true);
  assert.equal(win.won, true);
  assert.equal(ludoMove([[DONE, DONE, DONE, 53], [], [], []], 0, 3, 4), undefined);

  assert.equal(nextSeat([true, false, true, true], 0), 2);
  assert.equal(nextSeat([true, false, true, false], 2), 0);
});

test('ludo in the Zone: seats, start, rolls, extra roll on 6, pass when stuck, someone leaves', () => {
  const zone = new Zone('owner1');
  const rolls: number[] = [];
  zone.rollDice = () => rolls.shift() ?? 1;
  zone.create('Asha', '0', 'ludo');
  const id = zone.info()!.id;
  assert.equal(zone.info()!.game, 'ludo');
  assert.equal(zone.info()!.open, true);

  // Asha alone cannot start.
  zone.act('owner1', 'Asha', { a: 'start' });
  assert.equal(zone.view()!.state, 'waiting');

  zone.act('bob', 'Bob', { a: 'join', id }); // Green
  zone.act('cy', 'Cy', { a: 'join', id }); // Yellow
  let v = zone.view()!;
  assert.deepEqual(v.ludo!.seats.map((s) => s?.name ?? null), ['Asha', 'Bob', 'Cy', null]);
  zone.act('cy', 'Cy', { a: 'start' });
  v = zone.view()!;
  assert.equal(v.state, 'playing');
  assert.equal(v.ludo!.turn, 0);
  assert.equal(zone.info()!.open, false); // no joining during a game

  const act = (who: string, name: string, a: Parameters<Zone['act']>[2]) => zone.act(who, name, a);
  const move = (who: string, name: string, piece: number) =>
    act(who, name, { a: 'move', from: piece, to: piece, n: zone.view()!.moves.length });

  // Bob cannot roll on Asha's turn.
  rolls.push(6);
  act('bob', 'Bob', { a: 'roll' });
  assert.equal(zone.view()!.ludo!.dice, 0);

  // Asha rolls 6: a piece comes out, and she rolls again.
  act('owner1', 'Asha', { a: 'roll' });
  v = zone.view()!;
  assert.equal(v.ludo!.dice, 6);
  assert.deepEqual(v.ludo!.movable, [0, 1, 2, 3]);
  move('owner1', 'Asha', 0);
  v = zone.view()!;
  assert.equal(v.ludo!.pieces[0][0], 0);
  assert.equal(v.ludo!.turn, 0); // extra roll after a 6
  rolls.push(4);
  act('owner1', 'Asha', { a: 'roll' });
  move('owner1', 'Asha', 2); // still at home: not allowed with 4
  assert.equal(zone.view()!.ludo!.dice, 4);
  move('owner1', 'Asha', 0);
  v = zone.view()!;
  assert.equal(v.ludo!.pieces[0][0], 4);
  assert.equal(v.ludo!.turn, 1); // Bob's turn

  // Bob rolls 3 with all pieces at home: the turn passes by itself.
  rolls.push(3);
  act('bob', 'Bob', { a: 'roll' });
  v = zone.view()!;
  assert.equal(v.ludo!.turn, 2);
  assert.equal(v.ludo!.last, 3);
  assert.equal(v.ludo!.lastBy, 1);

  // Three 6s in a row: the turn passes.
  rolls.push(6, 6, 6);
  act('cy', 'Cy', { a: 'roll' });
  move('cy', 'Cy', 0);
  act('cy', 'Cy', { a: 'roll' });
  move('cy', 'Cy', 0);
  act('cy', 'Cy', { a: 'roll' });
  v = zone.view()!;
  assert.equal(v.ludo!.turn, 0);
  assert.ok(v.chat.some((l) => /three 6s/.test(l.text)));

  // Network checks keep a ludo room.
  const clean = cleanView(JSON.parse(JSON.stringify(v)));
  assert.equal(clean!.game, 'ludo');
  assert.deepEqual(clean!.ludo!.pieces, v.ludo!.pieces);

  // Bob gives up: he watches; the game goes on with Asha and Cy.
  act('bob', 'Bob', { a: 'resign' });
  v = zone.view()!;
  assert.equal(v.state, 'playing');
  assert.deepEqual(v.ludo!.pieces[1], []);
  assert.ok(v.watchers.includes('Bob'));

  // Cy leaves: only Asha is left, so she wins.
  act('cy', 'Cy', { a: 'leave' });
  v = zone.view()!;
  assert.equal(v.state, 'over');
  assert.match(v.result!.text, /Asha \(Red\) won/);
});

test('ludo: winning, and play again', () => {
  const zone = new Zone('owner1');
  const rolls: number[] = [];
  zone.rollDice = () => rolls.shift() ?? 1;
  zone.create('Asha', '0', 'ludo');
  const id = zone.info()!.id;
  zone.act('bob', 'Bob', { a: 'join', id });
  zone.act('owner1', 'Asha', { a: 'start' });
  // Put Asha one roll from winning (test shortcut into the saved room).
  const room = zone.save()!;
  room.lu!.pieces[0] = [DONE, DONE, DONE, 53];
  rolls.push(3);
  zone.act('owner1', 'Asha', { a: 'roll' });
  zone.act('owner1', 'Asha', { a: 'move', from: 3, to: 3, n: zone.view()!.moves.length });
  let v = zone.view()!;
  assert.equal(v.state, 'over');
  assert.match(v.result!.text, /Asha \(Red\) won: all four pieces home/);

  zone.act('owner1', 'Asha', { a: 'again' });
  assert.equal(zone.view()!.state, 'over');
  zone.act('bob', 'Bob', { a: 'again' });
  v = zone.view()!;
  assert.equal(v.state, 'playing');
  assert.deepEqual(v.ludo!.pieces[0], [YARD, YARD, YARD, YARD]);
});
