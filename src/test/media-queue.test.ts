import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import { PlayQueue } from '../media/queue';

/** "a?x" and "a" are the same video. */
const make = () => new PlayQueue((u) => u.split('?')[0]);
const list = (...urls: string[]) => urls.map((url) => ({ url, title: url.toUpperCase() }));

test('next walks through the list and stops at the end', () => {
  const q = make();
  assert.equal(q.isEmpty, true);
  assert.equal(q.next(), undefined);
  q.set(list('a', 'b'));
  assert.deepEqual(q.next(), { url: 'a', title: 'A', at: 0 });
  q.played('a', 0);
  assert.equal(q.next()!.url, 'b');
  q.played('b', 1);
  assert.equal(q.next(), undefined);
});

test('playing something by link finds its place; something else starts the list again', () => {
  const q = make();
  q.set(list('a', 'b', 'c'));
  q.played('b?t=10');
  assert.equal(q.next()!.url, 'c');
  q.played('other');
  assert.equal(q.next()!.url, 'a');
});

test('the same video twice in a list: next goes on from the one that was picked', () => {
  const q = make();
  q.set(list('a', 'b', 'a', 'c'));
  q.played('a', 2);
  assert.equal(q.next()!.url, 'c');
  assert.deepEqual(q.unique(list('a', 'b', 'a?x', 'c')).map((t) => t.url), ['a', 'b', 'c']);
});
