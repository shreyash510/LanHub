import { test } from 'node:test';
import assert from 'node:assert/strict';
import { History, Store } from '../media/history';

function memoryStore(): Store {
  const data = new Map<string, unknown>();
  return {
    get: <T>(key: string, def: T) => (data.has(key) ? (data.get(key) as T) : def),
    update: async (key, value) => {
      data.set(key, value);
    },
  };
}

test('history: newest first, de-duplicated, capped, updatable', async () => {
  const h = new History(memoryStore());
  let changes = 0;
  h.onDidChange(() => changes++);

  await h.add({ url: 'a', provider: 'YouTube', title: 'A' });
  await h.add({ url: 'b', provider: 'YouTube', title: 'B' });
  await h.add({ url: 'a', provider: 'YouTube', title: 'A' });
  assert.deepEqual(h.items().map((e) => e.url), ['a', 'b']);

  await h.update('b', { title: 'Real B' });
  assert.equal(h.items()[1].title, 'Real B');
  assert.deepEqual(h.items().map((e) => e.url), ['a', 'b'], 'update keeps order');

  await h.remove('a');
  assert.deepEqual(h.items().map((e) => e.url), ['b']);

  for (let i = 0; i < 30; i++) {
    await h.add({ url: `u${i}`, provider: 'YouTube', title: '' });
  }
  assert.equal(h.items().length, 20);

  await h.clear();
  assert.equal(h.items().length, 0);
  assert.ok(changes > 0);
});
