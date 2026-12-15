import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import { TTT_EMPTY, tttFree, tttFull, tttPlay, tttTurn, tttWinner } from '../ttt';
import { cleanInfo, cleanView, Zone } from '../zone';

test('tic-tac-toe rules: turns, wins, full board', () => {
  assert.equal(tttTurn(TTT_EMPTY), 'X');
  let b = tttPlay(TTT_EMPTY, 4, 'X')!;
  assert.equal(b, '....X....');
  assert.equal(tttPlay(b, 4, 'O'), undefined); // taken
  assert.equal(tttPlay(b, 0, 'X'), undefined); // not X's turn
  assert.equal(tttPlay(b, 9, 'O'), undefined); // no such square
  b = tttPlay(b, 0, 'O')!;
  b = tttPlay(b, 3, 'X')!;
  b = tttPlay(b, 1, 'O')!;
  b = tttPlay(b, 5, 'X')!; // middle row
  assert.deepEqual(tttWinner(b), { mark: 'X', line: [3, 4, 5] });
  assert.equal(tttPlay(b, 8, 'O'), undefined); // game over
  assert.equal(tttFull('XOXXOOOXX'), true);
  assert.equal(tttWinner('XOXXOOOXX'), undefined);
  assert.deepEqual(tttFree('XO.......').length, 7);
});

test('tic-tac-toe in the Zone: create, join, win, draw, play again', () => {
  const zone = new Zone('owner1');
  zone.create('Asha', 'w', 'ttt');
  const id = zone.info()!.id;
  assert.equal(zone.info()!.game, 'ttt');
  assert.equal(zone.view()!.board, TTT_EMPTY);
  zone.act('bob', 'Bob', { a: 'join', id });
  let v = zone.view()!;
  assert.equal(v.state, 'playing');
  assert.equal(v.w!.name, 'Asha'); // X
  assert.equal(v.turn, 'w');
  assert.equal(v.legal.length, 9);

  const move = (who: string, name: string, sq: number) =>
    zone.act(who, name, { a: 'move', from: sq, to: sq, n: zone.view()!.moves.length });

  move('bob', 'Bob', 0); // not Bob's turn: nothing happens
  assert.equal(zone.view()!.board, TTT_EMPTY);
  move('owner1', 'Asha', 4);
  move('owner1', 'Asha', 0); // not Asha's turn now
  assert.equal(zone.view()!.board, '....X....');
  move('bob', 'Bob', 4); // taken
  move('bob', 'Bob', 0);
  move('owner1', 'Asha', 3);
  move('bob', 'Bob', 1);
  zone.act('bob', 'Bob', { a: 'draw' }); // no draw offers in tic-tac-toe
  assert.equal(zone.view()!.drawBy, undefined);
  move('owner1', 'Asha', 5);
  v = zone.view()!;
  assert.equal(v.state, 'over');
  assert.equal(v.result!.winner, 'w');
  assert.match(v.result!.text, /Asha won: three in a row/);
  assert.deepEqual(v.line, [3, 4, 5]);
  assert.deepEqual(v.moves, ['X center', 'O top left', 'X middle left', 'O top center', 'X middle right']);

  // Play again: seats swap, so Bob is X and starts.
  zone.act('owner1', 'Asha', { a: 'again' });
  zone.act('bob', 'Bob', { a: 'again' });
  v = zone.view()!;
  assert.equal(v.state, 'playing');
  assert.equal(v.w!.name, 'Bob');
  assert.equal(v.board, TTT_EMPTY);

  // A full board with no line is a draw.
  for (const [who, name, sq] of [
    ['bob', 'Bob', 0], ['owner1', 'Asha', 1], ['bob', 'Bob', 2],
    ['owner1', 'Asha', 4], ['bob', 'Bob', 3], ['owner1', 'Asha', 5],
    ['bob', 'Bob', 7], ['owner1', 'Asha', 6], ['bob', 'Bob', 8],
  ] as const) move(who, name, sq);
  v = zone.view()!;
  assert.equal(v.state, 'over');
  assert.equal(v.result!.winner, undefined);
  assert.match(v.result!.text, /Draw: the board is full/);
});

test('tic-tac-toe rooms pass the network checks; chess rooms still work; old rooms are chess', () => {
  const zone = new Zone('owner1');
  zone.create('Asha', 'w', 'ttt');
  zone.act('bob', 'Bob', { a: 'join', id: zone.info()!.id });
  const view = cleanView(JSON.parse(JSON.stringify(zone.view())));
  assert.equal(view!.game, 'ttt');
  assert.equal(view!.legal.length, 9);
  assert.equal(cleanView({ ...zone.view(), board: 'X'.repeat(64) }), undefined); // wrong size for tic-tac-toe

  const chess = new Zone('o2');
  chess.create('Cy', 'w');
  assert.equal(chess.info()!.game, 'chess');
  assert.equal(cleanView(JSON.parse(JSON.stringify(chess.view())))!.game, 'chess');

  // A room line from an older version has no game: chess.
  const old = { ...chess.info()! } as Record<string, unknown>;
  delete old.game;
  assert.equal(cleanInfo(old)!.game, 'chess');
});
