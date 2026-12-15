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

  // Asha rolls 6 with all pieces at home: one comes out by itself (all four choices are the same), and she rolls again.
  act('owner1', 'Asha', { a: 'roll' });
  v = zone.view()!;
  assert.equal(v.ludo!.pieces[0][0], 0);
  assert.equal(v.ludo!.dice, 0);
  assert.equal(v.ludo!.turn, 0); // extra roll after a 6
  // A 6 again: now there are two different choices (move the piece out there, or bring another out): she picks.
  rolls.push(6);
  act('owner1', 'Asha', { a: 'roll' });
  v = zone.view()!;
  assert.equal(v.ludo!.dice, 6);
  assert.deepEqual(v.ludo!.movable, [0, 1, 2, 3]);
  move('owner1', 'Asha', 0);
  assert.equal(zone.view()!.ludo!.pieces[0][0], 6);
  // 4: only the piece on the board can move, so it moves by itself and the turn passes.
  rolls.push(4);
  act('owner1', 'Asha', { a: 'roll' });
  v = zone.view()!;
  assert.equal(v.ludo!.pieces[0][0], 10);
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

test('ludo player count: 2 sit opposite and start by themselves; 3; extra people watch', async () => {
  const { ludoColors } = await import('../zone');
  assert.deepEqual(ludoColors(0, 2), [0, 2]); // Red and Yellow
  assert.deepEqual(ludoColors(1, 2), [1, 3]); // Green and Blue
  assert.deepEqual(ludoColors(3, 3), [3, 0, 1]);
  assert.deepEqual(ludoColors(2, 4), [2, 3, 0, 1]);

  // 2 players: Asha (Red) and Bob, who gets Yellow; it starts when Bob joins.
  const two = new Zone('owner1');
  two.create('Asha', '0', 'ludo', 2);
  assert.equal(two.info()!.size, 2);
  const id2 = two.info()!.id;
  two.act('bob', 'Bob', { a: 'join', id: id2 });
  let v = two.view()!;
  assert.equal(v.state, 'playing');
  assert.deepEqual(v.ludo!.seats.map((s) => s?.name ?? null), ['Asha', null, 'Bob', null]);
  assert.equal(v.ludo!.size, 2);
  assert.equal(two.info()!.open, false);
  // A third person can only watch.
  two.act('cy', 'Cy', { a: 'join', id: id2 });
  assert.ok(two.view()!.watchers.includes('Cy'));

  // 3 players: waits until the third joins.
  const three = new Zone('owner1');
  three.create('Asha', '1', 'ludo', 3);
  const id3 = three.info()!.id;
  three.act('bob', 'Bob', { a: 'join', id: id3 });
  assert.equal(three.view()!.state, 'waiting');
  assert.equal(three.info()!.open, true);
  three.act('cy', 'Cy', { a: 'join', id: id3 });
  v = three.view()!;
  assert.equal(v.state, 'playing');
  assert.deepEqual(v.ludo!.seats.map((s) => s?.name ?? null), [null, 'Asha', 'Bob', 'Cy']);
  assert.equal(cleanView(JSON.parse(JSON.stringify(v)))!.ludo!.size, 3);

  // Rooms saved before the player count existed are for 4.
  const old = new Zone('owner1');
  old.create('Asha', '0', 'ludo');
  delete old.save()!.lu!.size;
  delete old.save()!.lu!.allowed;
  assert.equal(old.info()!.size, 4);
});

test('ludo rules hold in 300 random games (every roll and move checked)', async () => {
  const { LUDO_SAFE, trackSquare: sq } = await import('../ludo');
  const stats = { captures: 0, extraRolls: 0, stuckPasses: 0, sixesPassed: 0, autoMoves: 0, placesGames: 0 };
  const allHome = (list: number[]) => list.length === 4 && list.every((p) => p === DONE);
  const active = (pieces: number[][]) => pieces.map((l, i) => (l.length && !allHome(l) ? i : -1)).filter((i) => i >= 0);

  /** Checks one move of `turn` by `d` from `before` to `after`. Returns { piece, to, caught }. */
  function checkMove(before: number[][], after: number[][], turn: number, d: number) {
    const changed = before[turn].map((p, i) => (after[turn][i] !== p ? i : -1)).filter((i) => i >= 0);
    assert.equal(changed.length, 1, 'exactly one of my pieces moved');
    const piece = changed[0];
    const from = before[turn][piece];
    assert.ok(from === -1 ? d === 6 : from + d <= DONE, 'the move is allowed');
    const to = from === -1 ? 0 : from + d;
    assert.equal(after[turn][piece], to, 'moved by the dice (or out with a 6)');
    const land = sq(turn, to);
    let caught = false;
    before.forEach((list, s) => {
      if (s === turn) return;
      list.forEach((p, i) => {
        if (after[s][i] === p) {
          if (land !== undefined && !LUDO_SAFE.has(land)) assert.notEqual(sq(s, p), land, 'a piece on the landing square is caught');
          return;
        }
        assert.equal(after[s][i], -1, 'others only change by being sent home');
        assert.equal(sq(s, p), land);
        assert.ok(!LUDO_SAFE.has(land!), 'never caught on a safe square');
        caught = true;
      });
    });
    return { piece, from, to, caught };
  }

  for (let g = 0; g < 300; g++) {
    const size = 2 + (g % 3);
    const zone = new Zone('p0');
    zone.create('P0', String(g % 4), 'ludo', size);
    const id = zone.info()!.id;
    for (let k = 1; k < size; k++) zone.act('p' + k, 'P' + k, { a: 'join', id });
    let v = zone.view()!;
    assert.equal(v.state, 'playing', 'starts when full');
    const idOf = (seat: number) => v.ludo!.seats[seat]!.id;
    let steps = 0;
    while (v.state === 'playing') {
      assert.ok(++steps < 20000, 'game must end');
      const L = v.ludo!;
      const turn = L.turn;
      assert.ok(active(L.pieces).includes(turn), 'only players still playing get a turn');
      const before = L.pieces.map((x) => [...x]);
      const threeSixes = v.chat.filter((l) => /three 6s/.test(l.text)).length;
      zone.act(idOf(turn), 'x', { a: 'roll' });
      v = zone.view()!;
      const d = v.ludo!.last;
      assert.ok(d >= 1 && d <= 6, 'dice 1–6');
      let moved: ReturnType<typeof checkMove> | undefined;
      const same = JSON.stringify(before) === JSON.stringify(v.ludo!.pieces);
      if (!same) {
        // Moved by itself: only one different choice was possible.
        stats.autoMoves++;
        moved = checkMove(before, v.ludo!.pieces, turn, d);
        const choices = before[turn].filter((p) => (p === -1 ? d === 6 : p >= 0 && p < DONE && p + d <= DONE));
        assert.equal(new Set(choices).size, 1, 'auto-move only with one choice');
      } else if (v.ludo!.dice === 0) {
        if (v.chat.filter((l) => /three 6s/.test(l.text)).length > threeSixes) { stats.sixesPassed++; assert.equal(d, 6); }
        else {
          stats.stuckPasses++;
          for (const p of before[turn]) assert.ok(!(p === -1 ? d === 6 : p >= 0 && p < DONE && p + d <= DONE), 'passed only when stuck');
        }
        assert.notEqual(v.ludo!.turn, turn, 'turn passes');
        continue;
      } else {
        // A real choice: pick one at random.
        const opts = v.ludo!.movable;
        assert.ok(new Set(opts.map((i) => before[turn][i])).size > 1, 'asked only when there is a real choice');
        const piece = opts[Math.floor(Math.random() * opts.length)];
        zone.act(idOf(turn), 'x', { a: 'move', from: piece, to: piece, n: v.moves.length });
        v = zone.view()!;
        moved = checkMove(before, v.ludo!.pieces, turn, d);
      }
      if (moved.caught) stats.captures++;
      const finished = allHome(v.ludo!.pieces[turn]);
      if (finished) assert.ok(v.ludo!.places.includes(turn), 'a finished player gets a place');
      if (v.state !== 'playing') {
        // Over when fewer than two are still playing; places in order, first place won.
        const places = v.ludo!.places;
        assert.equal(places.length, size, 'everyone has a place');
        assert.ok(allHome(v.ludo!.pieces[places[0]]), 'the winner has all four home');
        assert.match(v.result!.text, /won: all four pieces home/);
        if (size > 2) { stats.placesGames++; assert.match(v.result!.text, /Places: 1\./); }
        break;
      }
      const again = !finished && (d === 6 || moved.caught || moved.to === DONE);
      if (again) { stats.extraRolls++; assert.equal(v.ludo!.turn, turn, 'extra roll'); }
      else assert.notEqual(v.ludo!.turn, turn, 'turn passes');
    }
  }
  // The interesting cases really happened.
  assert.ok(stats.captures > 50 && stats.extraRolls > 100 && stats.stuckPasses > 100 && stats.sixesPassed > 0 &&
    stats.autoMoves > 100 && stats.placesGames > 100, JSON.stringify(stats));
});

test('ludo places: with 3 players the game goes on for 2nd place', () => {
  const zone = new Zone('owner1');
  const rolls: number[] = [];
  zone.rollDice = () => rolls.shift() ?? 1;
  zone.create('Asha', '0', 'ludo', 3);
  const id = zone.info()!.id;
  zone.act('bob', 'Bob', { a: 'join', id });
  zone.act('cy', 'Cy', { a: 'join', id });
  const lu = zone.save()!.lu!;
  lu.pieces[0] = [DONE, DONE, DONE, 53]; // Asha (Red) one roll away
  lu.pieces[1] = [DONE, DONE, DONE, 55]; // Bob (Green)
  rolls.push(3);
  zone.act('owner1', 'Asha', { a: 'roll' }); // only one choice: moves by itself
  let v = zone.view()!;
  assert.equal(v.state, 'playing', 'the others play on');
  assert.deepEqual(v.ludo!.places, [0]);
  assert.equal(v.ludo!.turn, 1); // finished players do not roll again
  assert.ok(v.chat.some((l) => /Asha finished 1st/.test(l.text)));
  rolls.push(1);
  zone.act('bob', 'Bob', { a: 'roll' });
  v = zone.view()!;
  assert.equal(v.state, 'over');
  assert.deepEqual(v.ludo!.places, [0, 1, 2]);
  assert.match(v.result!.text, /Asha \(Red\) won: all four pieces home\. Places: 1\. Asha \(Red\), 2\. Bob \(Green\), 3\. Cy \(Yellow\)\./);
});

test('ludo turn timer: a slow turn is skipped; three in a row and you are out', () => {
  const zone = new Zone('owner1');
  zone.rollDice = () => 1;
  zone.ludoTurnMs = 30_000;
  zone.create('Asha', '0', 'ludo', 3);
  const id = zone.info()!.id;
  zone.act('bob', 'Bob', { a: 'join', id });
  zone.act('cy', 'Cy', { a: 'join', id });
  let v = zone.view()!;
  assert.ok(v.ludo!.turnLeft > 29_000 && v.ludo!.turnLeft <= 30_000);
  const t0 = Date.now();
  assert.equal(zone.ludoTimeouts(t0 + 10_000), false); // still time
  assert.equal(zone.ludoTimeouts(t0 + 31_000), true); // Asha too slow
  v = zone.view()!;
  assert.equal(v.ludo!.turn, 1);
  assert.ok(v.chat.some((l) => /Asha's turn was skipped/.test(l.text)));
  // Asha misses two more of her turns (Bob and Cy play).
  for (let k = 0; k < 2; k++) {
    zone.act('bob', 'Bob', { a: 'roll' }); // 1 with all at home: passes
    zone.act('cy', 'Cy', { a: 'roll' });
    assert.equal(zone.view()!.ludo!.turn, 0);
    zone.ludoTimeouts(Date.now() + 31_000);
  }
  v = zone.view()!;
  assert.deepEqual(v.ludo!.pieces[0], [], 'Asha is out of this game');
  assert.ok(v.watchers.includes('Asha'), 'but still in the room');
  assert.equal(v.state, 'playing', 'Bob and Cy play on');
  // Doing something in time resets the count.
  const z2 = new Zone('o');
  z2.rollDice = () => 1;
  z2.create('A', '0', 'ludo', 2);
  z2.act('b', 'B', { a: 'join', id: z2.info()!.id });
  z2.ludoTimeouts(Date.now() + 31_000); // A skipped once
  z2.act('b', 'B', { a: 'roll' });
  z2.act('o', 'A', { a: 'roll' }); // A acts: count back to 0
  assert.equal(z2.save()!.lu!.missed![0], 0);
});
