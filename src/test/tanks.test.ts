import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import { tankBotAim, isBot } from '../bot';
import { TANK_FUEL, TANK_H, TANK_HP, TANK_W, TankBoard, tankDrive, tankFire, tankFly, tanksAlive, tankStart } from '../tanks';
import { cleanView, Zone } from '../zone';

const ME = 'me-1234567890';
function seeded(seed = 7) {
  let s = seed;
  return () => {
    s = (s * 1103515245 + 12345) % 2147483648;
    return s / 2147483648;
  };
}

/** A flat field, two tanks, no wind: easy to reason about. */
function flat(): TankBoard {
  return {
    ground: Array.from({ length: TANK_W }, () => 5),
    tanks: [
      { x: 10, hp: TANK_HP, alive: true, angle: 45, power: 60 },
      { x: 40, hp: TANK_HP, alive: true, angle: 135, power: 60 },
      null,
      null,
    ],
    wind: 0,
    turn: 0,
    fuel: TANK_FUEL,
  };
}

test('tanks: a new field has hills, tanks spread out, and the first tank to play', () => {
  const b = tankStart([true, false, true, false], seeded());
  assert.equal(b.ground.length, TANK_W);
  assert.ok(b.ground.every((g) => g >= 2 && g <= TANK_H - 8));
  assert.deepEqual(tanksAlive(b), [0, 2]);
  assert.ok(Math.abs(b.tanks[0]!.x - b.tanks[2]!.x) > 15, 'far apart');
  assert.equal(b.turn, 0);
});

test('tanks: driving uses fuel, and only on your turn', () => {
  const b = flat();
  assert.equal(tankDrive(b, 1, 1), false, 'not my turn');
  for (let i = 0; i < TANK_FUEL; i++) assert.equal(tankDrive(b, 0, 1), true);
  assert.equal(tankDrive(b, 0, 1), false, 'no fuel left');
  assert.equal(b.tanks[0]!.x, 10 + TANK_FUEL);
});

test('tanks: a shell flies in an arc, explodes, digs a hole, hurts, and the turn passes', () => {
  const b = flat();
  // Find a shot that lands on the other tank (the bot's way of aiming, but checked here directly).
  let shot: { angle: number; power: number } | undefined;
  for (let p = 20; p <= 100 && !shot; p++) {
    const f = tankFly(b, 0, 45, p);
    if (f.hit === 1 || (f.boom && Math.abs(f.boom[0] - 40) < 1)) shot = { angle: 45, power: p };
  }
  assert.ok(shot, 'some power reaches the other tank');
  const before = b.ground.slice(35, 46).reduce((a, c) => a + c, 0);
  const s = tankFire(b, 0, shot!.angle, shot!.power, seeded())!;
  assert.ok(s.boom);
  assert.ok(s.hits.some((h) => h.seat === 1 && h.damage >= 10), 'tank 2 is hurt');
  assert.ok(b.tanks[1]!.hp < TANK_HP);
  assert.ok(b.ground.slice(35, 46).reduce((a, c) => a + c, 0) < before, 'a hole in the ground');
  assert.equal(b.turn, 1, 'next turn');
  assert.equal(b.fuel, TANK_FUEL);
  assert.equal(tankFire(b, 0, 45, 50), undefined, 'not my turn any more');
});

test('tanks: the bot aims well enough to hit a tank on a flat field', () => {
  const b = flat();
  b.turn = 1;
  let hits = 0;
  for (let i = 0; i < 10; i++) {
    const aim = tankBotAim(b, 1, seeded(i + 1));
    const f = tankFly(b, 1, aim.angle, aim.power);
    if (f.boom && Math.abs(f.boom[0] - 10) <= 3.5) hits++;
  }
  assert.ok(hits >= 5, `the bot lands close most of the time (${hits} of 10)`);
});

test('Tank Battle room: against the bot to the end; the view survives the network check', () => {
  const z = new Zone(ME);
  z.tankRand = seeded(3);
  z.create('Asha', '0', 'tanks', 2);
  assert.equal(z.view()!.state, 'waiting');
  z.act(ME, 'Asha', { a: 'bot' });
  let v = z.view()!;
  assert.equal(v.state, 'playing');
  assert.equal(v.game, 'tanks');
  assert.ok(v.tank!.seats.some((s) => s && isBot(s.id)));
  assert.deepEqual(z.members(), [ME]);
  // The view goes over the network: it must come out the same.
  const back = cleanView(JSON.parse(JSON.stringify(v)))!;
  assert.deepEqual(back.tank!.ground, v.tank!.ground);
  assert.equal(back.tank!.tanks.filter(Boolean).length, 2);
  const rand = seeded(9);
  for (let i = 0; i < 200 && z.view()!.state === 'playing'; i++) {
    v = z.view()!;
    const K = v.tank!;
    if (K.seats[K.turn]?.id === ME) {
      // The person drives once and fires somewhere.
      z.act(ME, 'Asha', { a: 'drive', d: 1 });
      z.act(ME, 'Asha', { a: 'fire', angle: 20 + Math.floor(rand() * 140), power: 30 + Math.floor(rand() * 70) });
    } else assert.equal(z.botTick(rand), true, 'the bot fires on its turn');
  }
  v = z.view()!;
  assert.equal(v.state, 'over', 'someone won');
  assert.match(v.result!.text, /won: the last tank standing|Draw/);
  // Play again: the bot says yes.
  z.act(ME, 'Asha', { a: 'again' });
  assert.equal(z.botTick(), true);
  assert.equal(z.view()!.state, 'playing');
});

test('Tank Battle room: a turn not played in time passes to the next tank', () => {
  const z = new Zone(ME);
  z.create('Asha', '0', 'tanks', 2);
  z.act(ME, 'Asha', { a: 'bot' });
  const first = z.view()!.tank!.turn;
  assert.equal(z.ludoTimeouts(Date.now() + z.tankTurnMs + 1), true);
  assert.notEqual(z.view()!.tank!.turn, first);
});
