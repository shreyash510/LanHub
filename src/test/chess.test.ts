import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import { Color, findEnd, legalMoves, moveText, play, Position, positionKey, squareName, START } from '../chess';

/** Reads a position written the usual way (FEN). */
function fen(text: string): Position {
  const [rows, turn, castling, ep, half] = text.split(' ');
  return {
    board: rows.replace(/\//g, '').replace(/\d/g, (n) => '.'.repeat(Number(n))),
    turn: turn as Color,
    castling: castling === '-' ? '' : castling,
    ep: ep === '-' ? -1 : 'abcdefgh'.indexOf(ep[0]) + (8 - Number(ep[1])) * 8,
    half: Number(half),
  };
}

/** Plays moves written like "e2e4" and returns the position, keys and move texts. */
function run(moves: string, pos = START) {
  const keys = [positionKey(pos)];
  const texts: string[] = [];
  for (const t of moves.split(' ')) {
    const m = legalMoves(pos).find((x) => squareName(x.from) + squareName(x.to) + (x.promo ?? '') === t);
    assert.ok(m, `${t} should be allowed`);
    texts.push(moveText(pos, m));
    pos = play(pos, m);
    keys.push(positionKey(pos));
  }
  return { pos, keys, texts };
}

function count(pos: Position, depth: number): number {
  const ms = legalMoves(pos);
  return depth === 1 ? ms.length : ms.reduce((n, m) => n + count(play(pos, m), depth - 1), 0);
}

// Well-known positions with the exact number of move sequences.
const KNOWN: [string, number, number][] = [
  ['rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0', 4, 197281],
  ['r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0', 3, 97862],
  ['8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - - 0', 4, 43238],
  ['r3k2r/Pppp1ppp/1b3nbN/nP6/BBP1P3/q4N2/Pp1P2PP/R2Q1RK1 w kq - 0', 3, 9467],
  ['rnbq1k1r/pp1Pbppp/2p5/8/2B5/8/PPP1NnPP/RNBQK2R w KQ - 1', 3, 62379],
];
for (const [text, depth, want] of KNOWN) {
  test(`move count: ${text}`, () => assert.equal(count(fen(text), depth), want));
}

test('checkmate and how moves are written', () => {
  const a = run('f2f3 e7e5 g2g4 d8h4');
  assert.deepEqual(a.texts, ['f3', 'e5', 'g4', 'Qh4#']);
  assert.deepEqual(findEnd(a.pos, a.keys), { winner: 'b', why: 'checkmate' });
  const b = run('e2e4 d7d5 e4d5 g8f6 f1b5 c7c6 d5c6 a7a6 g1f3 a6b5 e1g1');
  assert.deepEqual(b.texts.slice(2), ['exd5', 'Nf6', 'Bb5+', 'c6', 'dxc6', 'a6', 'Nf3', 'axb5', 'O-O']);
  assert.deepEqual(run('b1d2', fen('4k3/8/8/8/8/5N2/8/1N2K3 w - - 0')).texts, ['Nbd2']);
  assert.deepEqual(run('a7a8q', fen('4k3/P7/8/8/8/8/8/4K3 w - - 0')).texts, ['a8=Q+']);
});

test('draws', () => {
  const end = (t: string) => findEnd(fen(t), [positionKey(fen(t))]);
  assert.match(end('7k/5Q2/6K1/8/8/8/8/8 b - - 0')!.why, /stalemate/);
  assert.match(end('7k/8/6K1/8/8/8/8/6N1 w - - 0')!.why, /not enough/);
  assert.equal(end('7k/8/6K1/8/8/8/P7/8 w - - 0'), undefined);
  assert.match(end('7k/8/6K1/8/8/8/R7/8 w - - 100')!.why, /50 moves/);
  const r = run('g1f3 g8f6 f3g1 f6g8 g1f3 g8f6 f3g1');
  assert.equal(findEnd(r.pos, r.keys), undefined);
  const again = run('g1f3 g8f6 f3g1 f6g8 g1f3 g8f6 f3g1 f6g8');
  assert.match(findEnd(again.pos, again.keys)!.why, /3 times/);
});
