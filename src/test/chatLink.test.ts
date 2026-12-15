import { test, before } from 'node:test';
import * as assert from 'node:assert/strict';
import { ChatLink, ChatMessage, LinkState, MAX_TEXT, Session, timing } from '../chatLink';

before(() => {
  // Short timings so tests run fast.
  timing.pingEveryMs = 100;
  timing.deadAfterMs = 400;
  timing.dupWindowMs = 250;
  timing.retryDelaysMs = [50, 100];
  timing.giveUpAfterMs = 3000;
});

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function until(check: () => boolean, what: string, ms = 3000): Promise<void> {
  return new Promise((resolve, reject) => {
    const start = Date.now();
    const tick = () => {
      if (check()) return resolve();
      if (Date.now() - start > ms) return reject(new Error('timeout: ' + what));
      setTimeout(tick, 10);
    };
    tick();
  });
}

/** Records everything a ChatLink says. */
function watch(link: ChatLink) {
  const rec = { messages: [] as { m: ChatMessage; mine: boolean }[], notices: [] as string[], closed: [] as boolean[] };
  link.on('message', (m, mine) => rec.messages.push({ m, mine }));
  link.on('notice', (t) => rec.notices.push(t));
  link.on('closed', (f) => rec.closed.push(f));
  return rec;
}

const room = (l: ChatLink) => l.state as Extract<LinkState, { kind: 'room' }>;
const isOnline = (l: ChatLink) => l.state.kind === 'room' && l.state.online;
const names = (l: ChatLink) => room(l).members.map((m) => m.name).sort();

async function startHost(name = 'Alice', restore?: Extract<Session, { role: 'host' }>) {
  const host = new ChatLink();
  const rec = watch(host);
  assert.equal(await host.host(0, name, restore), true);
  const inv = room(host).invite!;
  assert.match(inv.code, /^\d{4}$/);
  return { host, rec, port: inv.port, code: inv.code };
}

async function joinAs(name: string, port: number, code: string) {
  const g = new ChatLink();
  const rec = watch(g);
  assert.equal(await g.join('127.0.0.1', port, code, name), true);
  return { g, rec };
}

test('three people: everyone sees every message, names and invite', async () => {
  const { host, rec: hr, port, code } = await startHost('Alice');
  const { g: bob, rec: br } = await joinAs('Bob', port, code);
  const { g: carol, rec: cr } = await joinAs('Carol', port, code);
  await until(() => room(bob).members.length === 3 && room(host).members.length === 3, 'members');

  assert.deepEqual(names(host), ['Alice', 'Bob', 'Carol']);
  assert.deepEqual(names(bob), ['Alice', 'Bob', 'Carol']);
  // Guests see the host IP and code too, so they can invite others.
  assert.deepEqual(room(carol).invite, { code, port, addresses: ['127.0.0.1'] });

  assert.equal(bob.send('  hi all  '), true);
  await until(() => hr.messages.length === 1 && br.messages.length === 1 && cr.messages.length === 1, 'msg 1');
  assert.equal(hr.messages[0].m.text, 'hi all');
  assert.equal(hr.messages[0].m.name, 'Bob');
  assert.equal(br.messages[0].mine, true);
  assert.equal(cr.messages[0].mine, false);

  host.send('hello from host');
  carol.send('x'.repeat(MAX_TEXT + 50));
  await until(() => br.messages.length === 3 && cr.messages.length === 3, 'msgs 2,3');
  assert.deepEqual(
    br.messages.map((x) => x.m.seq),
    [1, 2, 3]
  );
  assert.equal(br.messages[2].m.text.length, MAX_TEXT);
  assert.equal(bob.send('   '), false);

  assert.ok(br.notices.includes('Carol joined.'));

  // Carol leaves; Bob and the host stay.
  carol.leave();
  await until(() => room(bob).members.length === 2, 'carol gone');
  assert.ok(br.notices.includes('Carol left.'));
  assert.deepEqual(cr.closed, [true]);

  // Host ends the chat for everyone.
  host.leave();
  await until(() => bob.state.kind === 'idle', 'bob idle');
  assert.ok(br.notices.includes('The host ended the chat.'));
  assert.deepEqual(br.closed, [true]);
});

test('same name gets a number', async () => {
  const { host, port, code } = await startHost('Sam');
  const { g } = await joinAs('sam', port, code);
  await until(() => room(host).members.length === 2, 'joined');
  assert.deepEqual(names(g), ['Sam', 'sam 2']);
  g.leave();
  host.leave();
});

test('changing my name during a chat: everyone sees it', async () => {
  const { host, rec: hr, port, code } = await startHost('Alice');
  const { g: bob, rec: br } = await joinAs('Bob', port, code);
  await until(() => room(host).members.length === 2, 'joined');

  bob.rename('Robert');
  await until(() => names(host).includes('Robert') && names(bob).includes('Robert'), 'guest renamed');
  assert.ok(hr.notices.includes('Bob is now called Robert.'));
  bob.send('hi');
  await until(() => hr.messages.some((x) => x.m.name === 'Robert'), 'new name on messages');

  host.rename('Alicia');
  await until(() => names(bob).includes('Alicia'), 'host renamed');
  assert.ok(br.notices.includes('Alice is now called Alicia.'));

  // Taking someone else's name gets a number.
  bob.rename('alicia');
  await until(() => names(host).includes('alicia 2'), 'unique');

  bob.leave();
  host.leave();
});

test('wrong code is refused', async () => {
  const { host, port, code } = await startHost();
  const g = new ChatLink();
  const rec = watch(g);
  assert.equal(await g.join('127.0.0.1', port, code === '0000' ? '1111' : '0000', 'Eve'), false);
  assert.deepEqual(rec.notices, ['Could not join: Wrong code.']);
  assert.equal(g.state.kind, 'idle');
  host.leave();
});

test('joining a computer that is not hosting gives a clear message', async () => {
  const { host, port } = await startHost();
  host.leave();
  const g = new ChatLink();
  const rec = watch(g);
  assert.equal(await g.join('127.0.0.1', port, '1234', 'Bob'), false);
  assert.match(rec.notices[0], /not hosting|closed the connection/);
  assert.equal(g.state.kind, 'idle');
});

test('guest restarts VS Code: comes back and gets the messages it missed', async () => {
  const { host, rec: hr, port, code } = await startHost('Alice');
  const { g: bob } = await joinAs('Bob', port, code);
  host.send('one');
  await until(() => (bob.session() as { lastSeq: number }).lastSeq === 1, 'bob got one');

  const saved = bob.session() as Extract<Session, { role: 'guest' }>;
  bob.shutdown(); // like closing VS Code: no goodbye
  await until(() => hr.notices.includes('Bob lost the connection.'), 'host saw drop');
  host.send('two');
  host.send('three');

  const bob2 = new ChatLink();
  const rec2 = watch(bob2);
  assert.equal(await bob2.join(saved.host, saved.port, saved.code, 'Bob', saved), true);
  await until(() => rec2.messages.length === 2, 'missed messages');
  assert.deepEqual(
    rec2.messages.map((x) => x.m.text),
    ['two', 'three']
  );
  assert.ok(rec2.notices.includes('Reconnected.'));
  await until(() => hr.notices.includes('Bob is back.'), 'is back');
  assert.deepEqual(names(host), ['Alice', 'Bob']);

  bob2.leave();
  host.leave();
});

test('host restarts VS Code: guests wait, reconnect, and keep chatting', async () => {
  const first = await startHost('Alice');
  const { g: bob, rec: br } = await joinAs('Bob', first.port, first.code);
  first.host.send('before');
  await until(() => br.messages.length === 1, 'before');

  const saved = first.host.session() as Extract<Session, { role: 'host' }>;
  first.host.shutdown();
  await until(() => bob.state.kind === 'room' && !bob.state.online, 'bob offline');
  assert.ok(br.notices.includes('Connection lost. Reconnecting…'));
  await sleep(150);

  // Same port, same code, same messages.
  const host2 = new ChatLink();
  assert.equal(await host2.host(first.port, 'Alice', saved), true);
  await until(() => isOnline(bob), 'bob back online', 4000);
  assert.ok(br.notices.includes('Reconnected.'));

  host2.send('after');
  await until(() => br.messages.length === 2, 'after');
  assert.deepEqual(
    br.messages.map((x) => [x.m.seq, x.m.text]),
    [
      [1, 'before'],
      [2, 'after'],
    ]
  );

  bob.leave();
  host2.leave();
});

test('a dead connection is noticed by the ping, and the guest comes back', async () => {
  const { host, rec: hr, port, code } = await startHost('Alice');
  const { g: bob, rec: br } = await joinAs('Bob', port, code);
  // Cut the guest's line from the host side without closing it nicely.
  const guests = (host as unknown as { guests: Map<string, { socket: import('net').Socket }> }).guests;
  for (const x of guests.values()) x.socket.destroy();
  await until(() => br.notices.includes('Reconnected.'), 'reconnected');
  assert.ok(hr.notices.includes('Bob lost the connection.'));
  assert.ok(isOnline(bob));
  bob.leave();
  host.leave();
});

test('host stops for good while guest is reconnecting: guest gives up with a message', async () => {
  const old = timing.giveUpAfterMs;
  timing.giveUpAfterMs = 400;
  try {
    const { host, port, code } = await startHost('Alice');
    const { g: bob, rec: br } = await joinAs('Bob', port, code);
    host.shutdown();
    await until(() => bob.state.kind === 'idle', 'gave up', 4000);
    assert.match(br.notices[br.notices.length - 1], /Could not reconnect/);
    assert.deepEqual(br.closed, [true]);
  } finally {
    timing.giveUpAfterMs = old;
  }
});

test('second VS Code window with the same saved chat stays out quietly', async () => {
  const { host, port, code } = await startHost('Alice');
  const { g: bob } = await joinAs('Bob', port, code);
  const saved = bob.session() as Extract<Session, { role: 'guest' }>;

  const other = new ChatLink();
  const rec = watch(other);
  assert.equal(await other.join(saved.host, saved.port, saved.code, 'Bob', saved), false);
  await until(() => other.state.kind === 'idle', 'other idle', 4000);
  assert.deepEqual(rec.closed, [false]);
  assert.ok(isOnline(bob));

  // Host side: a second host window with the same saved room is refused quietly.
  const hostSaved = host.session() as Extract<Session, { role: 'host' }>;
  const host2 = new ChatLink();
  const hrec = watch(host2);
  assert.equal(await host2.host(port, 'Alice', hostSaved), false);
  assert.deepEqual(hrec.closed, [false]);
  assert.deepEqual(hrec.notices, []);

  bob.leave();
  host.leave();
});

test('files: guest shares, everyone sees it, others save the same bytes', async () => {
  const fs = await import('fs');
  const os = await import('os');
  const path = await import('path');
  const { randomBytes } = await import('crypto');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'lanchess-test-'));
  try {
    const host = new ChatLink(path.join(tmp, 'hostfiles'));
    const hr = watch(host);
    assert.equal(await host.host(0, 'Alice'), true);
    const { port, code } = room(host).invite!;
    const { g: bob, rec: br } = await joinAs('Bob', port, code);
    const { g: carol, rec: cr } = await joinAs('Carol', port, code);

    // Bob shares a 3 MB file with an awkward name.
    const src = path.join(tmp, 'report.pdf');
    const bytes = randomBytes(3 * 1024 * 1024 + 123);
    fs.writeFileSync(src, bytes);
    const steps: number[] = [];
    await bob.sendFile(src, (done) => steps.push(done));
    assert.equal(steps[steps.length - 1], bytes.length);

    await until(() => cr.messages.some((x) => x.m.file) && hr.messages.some((x) => x.m.file), 'file msg');
    const shared = cr.messages.find((x) => x.m.file)!.m;
    assert.equal(shared.name, 'Bob');
    assert.deepEqual({ name: shared.file!.name, size: shared.file!.size }, { name: 'report.pdf', size: bytes.length });
    await until(() => br.messages.some((x) => x.m.file && x.mine), 'bob sees own file');

    // Carol saves it.
    const dest = path.join(tmp, 'carol-report.pdf');
    let last = 0;
    await carol.downloadFile(shared.file!, dest, (done) => (last = done));
    assert.ok(fs.readFileSync(dest).equals(bytes));
    assert.equal(last, bytes.length);
    assert.equal(fs.existsSync(dest + '.part'), false);

    // The host saves it too.
    const hostDest = path.join(tmp, 'host-report.pdf');
    await host.downloadFile(shared.file!, hostDest);
    assert.ok(fs.readFileSync(hostDest).equals(bytes));

    // The host shares a small file; Bob saves it.
    const notes = path.join(tmp, 'notes.txt');
    fs.writeFileSync(notes, 'hello file');
    await host.sendFile(notes);
    await until(() => br.messages.filter((x) => x.m.file).length === 2, 'host file');
    const hf = br.messages.filter((x) => x.m.file)[1].m.file!;
    await bob.downloadFile(hf, path.join(tmp, 'bob-notes.txt'));
    assert.equal(fs.readFileSync(path.join(tmp, 'bob-notes.txt'), 'utf8'), 'hello file');

    // Chat still works after big files.
    bob.send('got it?');
    await until(() => cr.messages.some((x) => x.m.text === 'got it?'), 'chat after files');

    // An unknown file cannot be saved.
    await assert.rejects(
      carol.downloadFile({ id: 'abcdefabcdefabcd', name: 'x', size: 1 }, path.join(tmp, 'x')),
      /no longer available/
    );

    // Too big is refused before sending.
    const big = path.join(tmp, 'big.bin');
    fs.writeFileSync(big, Buffer.alloc(0));
    fs.truncateSync(big, 25 * 1024 * 1024 + 1);
    await assert.rejects(bob.sendFile(big), /bigger than 25 MB/);

    // When the host ends the chat, its files are deleted.
    bob.leave();
    carol.leave();
    host.leave();
    await until(() => fs.readdirSync(path.join(tmp, 'hostfiles')).length === 0, 'host files deleted');
  } finally {
    await sleep(100);
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('file names cannot point to other folders', async () => {
  const { cleanFileName } = await import('../chatLink');
  assert.equal(cleanFileName('..\\..\\Windows\\evil.exe'), 'evil.exe');
  assert.equal(cleanFileName('../../etc/passwd'), 'passwd');
  assert.equal(cleanFileName('a<b>:c?.txt'), 'a_b__c_.txt');
  assert.equal(cleanFileName('..'), 'file');
  assert.equal(cleanFileName(''), 'file');
});

test('leave while connecting cancels quietly', async () => {
  const { host, port, code } = await startHost();
  const g = new ChatLink();
  const rec = watch(g);
  const p = g.join('127.0.0.1', port, code, 'Bob');
  g.leave();
  await p;
  await sleep(200);
  assert.equal(g.state.kind, 'idle');
  assert.deepEqual(rec.notices, []);
  host.leave();
});
