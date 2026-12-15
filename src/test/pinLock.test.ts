import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isValidPin, PinLock, SecretStore, StateStore } from '../pinLock';

function stores() {
  const secrets = new Map<string, string>();
  const state = new Map<string, unknown>();
  const s: SecretStore = {
    get: async (k) => secrets.get(k),
    store: async (k, v) => void secrets.set(k, v),
    delete: async (k) => void secrets.delete(k),
  };
  const st: StateStore = {
    get: <T>(k: string, d: T) => (state.has(k) ? (state.get(k) as T) : d),
    update: async (k, v) => void (v === undefined ? state.delete(k) : state.set(k, v)),
  };
  return { s, st, secrets };
}

test('isValidPin', () => {
  assert.ok(isValidPin('0000'));
  assert.ok(isValidPin('1234'));
  for (const bad of ['123', '12345', 'abcd', '12 4', '', 1234, undefined]) {
    assert.ok(!isValidPin(bad), String(bad));
  }
});

test('no PIN by default: lock is off and content is available', async () => {
  const { s, st } = stores();
  const lock = new PinLock(s, st);
  await lock.init();
  assert.equal(await lock.getState(), 'off');
  assert.equal(lock.isEnabled(), false);
  assert.equal(lock.isUnlocked(), true);
  lock.lock();
  assert.equal(lock.isUnlocked(), true, 'locking without a PIN does nothing');
});

test('set PIN → enabled + unlocked; stored only as salted hash', async () => {
  const { s, st, secrets } = stores();
  const lock = new PinLock(s, st);
  assert.equal(await lock.getState(), 'off');
  await lock.setPin('4821');
  assert.equal(lock.isEnabled(), true);
  assert.equal(await lock.getState(), 'unlocked');
  const stored = [...secrets.values()][0];
  assert.ok(!stored.includes('4821'));
  assert.match(stored, /^[0-9a-f]{32}:[0-9a-f]{64}$/);
  await assert.rejects(lock.setPin('12'));
});

test('lock / unlock with right and wrong PIN', async () => {
  const { s, st } = stores();
  const lock = new PinLock(s, st);
  await lock.setPin('4821');
  lock.lock();
  assert.equal(await lock.getState(), 'locked');
  const bad = await lock.unlock('0000');
  assert.equal(bad.ok, false);
  assert.equal(await lock.getState(), 'locked');
  assert.deepEqual(await lock.unlock('4821'), { ok: true });
  assert.equal(await lock.getState(), 'unlocked');
});

test('a fresh PinLock with an existing PIN starts locked (e.g. after VS Code restart)', async () => {
  const { s, st } = stores();
  await new PinLock(s, st).setPin('4821');
  const restarted = new PinLock(s, st);
  await restarted.init();
  assert.equal(await restarted.getState(), 'locked');
  assert.equal(restarted.isUnlocked(), false);
});

test('init() turns the lock on for a PIN stored before the enabled flag existed', async () => {
  const { s, st } = stores();
  await new PinLock(s, st).setPin('4821');
  await st.update('lanChess.pinEnabled', undefined); // simulate older version
  const lock = new PinLock(s, st);
  await lock.init();
  assert.equal(await lock.getState(), 'locked');
});

test('rate limit: 5 free attempts, then 30s wait that doubles; persists across instances', async () => {
  const { s, st } = stores();
  let now = 1_000_000;
  const lock = new PinLock(s, st, () => now);
  await lock.setPin('4821');
  lock.lock();

  for (let i = 1; i <= 4; i++) {
    const r = await lock.unlock('0000');
    assert.equal(r.ok, false);
    assert.equal(r.ok === false && r.retryAfterMs, 0);
  }
  const fifth = await lock.unlock('0000');
  assert.equal(fifth.ok === false && fifth.retryAfterMs, 0, '5th wrong attempt itself has no wait yet');
  const sixth = await lock.unlock('0000');
  assert.equal(sixth.ok === false && sixth.retryAfterMs, 30_000);

  // Even the right PIN is refused during the wait, and a new instance remembers it.
  const again = new PinLock(s, st, () => now);
  assert.equal((await again.unlock('4821')).ok, false);

  now += 30_000;
  const seventh = await lock.unlock('1111');
  assert.equal(seventh.ok === false && seventh.retryAfterMs, 60_000);

  now += 60_000;
  assert.deepEqual(await lock.unlock('4821'), { ok: true });
  assert.equal(lock.waitMs(), 0, 'success clears failures');
});

test('removePin turns the lock off', async () => {
  const { s, st, secrets } = stores();
  const lock = new PinLock(s, st);
  await lock.setPin('4821');
  await lock.removePin();
  assert.equal(await lock.getState(), 'off');
  assert.equal(lock.isUnlocked(), true);
  assert.equal(secrets.size, 0);
});
