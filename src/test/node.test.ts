import { test, before, after } from 'node:test';
import * as assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { randomBytes } from 'crypto';
import { ChatNode, cleanFileName, cleanRelPath, Msg, timing } from '../node';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'lanchess-node-'));
const nodes: ChatNode[] = [];

before(() => {
  timing.retryEveryMs = 100;
  timing.onlineForMs = 1000;
  timing.connectTimeoutMs = 1500;
});

after(() => {
  for (const n of nodes) n.stop();
  setTimeout(() => fs.rmSync(tmp, { recursive: true, force: true }), 200).unref();
});

function until(check: () => boolean, what: string, ms = 4000): Promise<void> {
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

let dirN = 0;
async function makeNode(name: string, dir = path.join(tmp, `n${dirN++}`), port = 0) {
  const opened: string[] = [];
  const n = new ChatNode({ dataDir: dir, name, port, discoveryPort: false, dropDir: path.join(dir, 'drops'), openLocal: async (p) => void opened.push(p) });
  const err = await n.start();
  assert.equal(err, undefined);
  nodes.push(n);
  const got: { key: string; m: Msg; mine: boolean }[] = [];
  n.on('message', (key, m, mine) => got.push({ key, m, mine }));
  const drops: { from: string; name: string; dir: string; files: number; bytes: number }[] = [];
  n.on('drop', (from, name, at, files, bytes) => drops.push({ from, name, dir: at, files, bytes }));
  return { n, got, drops, opened, dir, dropDir: path.join(dir, 'drops') };
}

const texts = (got: { m: Msg }[], key?: string) =>
  got.filter((x) => !x.m.system && (!key || x.m.key === key)).map((x) => x.m.text);

test('add by IP, chat one-to-one, ticks, unread', async () => {
  const a = await makeNode('Asha');
  const b = await makeNode('Bhushan');
  const c = await a.n.addByAddress('127.0.0.1', b.n.port);
  assert.equal(c.name, 'Bhushan');
  await until(() => b.n.contacts().some((x) => x.name === 'Asha'), 'b knows a');

  const keyAB = `d:${b.n.me.id}`;
  const keyBA = `d:${a.n.me.id}`;
  const sent = a.n.sendText(keyAB, '  hello  ')!;
  assert.equal(sent.text, 'hello');
  await until(() => texts(b.got).includes('hello'), 'b got hello');
  assert.equal(b.got.find((x) => x.m.text === 'hello')!.key, keyBA);
  // ✓✓ delivered
  await until(() => a.n.messages(keyAB)[0].pending!.length === 0, 'delivered');

  assert.equal(b.n.unreadTotal(), 1);
  b.n.markRead(keyBA);
  assert.equal(b.n.unreadTotal(), 0);

  b.n.sendText(keyBA, 'hi Asha');
  await until(() => texts(a.got).includes('hi Asha'), 'a got reply');
  const list = a.n.chats();
  assert.equal(list[0].key, keyAB);
  assert.equal(list[0].last!.text, 'hi Asha');
  assert.equal(list[0].online, true);
});

test('message to someone offline waits, and arrives when they come back', async () => {
  const a = await makeNode('Asha');
  const bDir = path.join(tmp, 'bob-offline');
  const b = await makeNode('Bob', bDir);
  await a.n.addByAddress('127.0.0.1', b.n.port);
  const bPort = b.n.port;
  const bId = b.n.me.id;

  b.n.stop(); // Bob closes VS Code
  await until(() => !a.n.isOnline(bId), 'bob offline', 3000);
  const m = a.n.sendText(`d:${bId}`, 'are you there?')!;
  await new Promise((r) => setTimeout(r, 300));
  assert.deepEqual(m.pending, [bId]); // not delivered yet

  // Bob comes back (same data folder = same identity, same port).
  const b2 = await makeNode('Bob', bDir, bPort);
  assert.equal(b2.n.me.id, bId);
  await until(() => texts(b2.got).includes('are you there?'), 'delivered later');
  await until(() => a.n.messages(`d:${bId}`).at(-1)!.pending!.length === 0, 'ticks');

  // Bob's chat history survived the restart.
  b2.n.sendText(`d:${a.n.me.id}`, 'yes');
  b2.n.saveNow();
  const saved = JSON.parse(fs.readFileSync(path.join(bDir, 'store.json'), 'utf8'));
  assert.ok(saved.chats[`d:${a.n.me.id}`].msgs.some((x: Msg) => x.text === 'yes'));
});

test('groups: create, everyone chats, add a person, leave', async () => {
  const a = await makeNode('Asha');
  const b = await makeNode('Bob');
  const c = await makeNode('Chetan');
  const d = await makeNode('Dev');
  await a.n.addByAddress('127.0.0.1', b.n.port);
  await a.n.addByAddress('127.0.0.1', c.n.port);
  await a.n.addByAddress('127.0.0.1', d.n.port);

  const key = a.n.createGroup('Office', [b.n.me.id, c.n.me.id]);
  await until(() => b.n.chats().some((x) => x.key === key && x.title === 'Office'), 'b has group');
  await until(() => c.n.chats().some((x) => x.key === key), 'c has group');
  assert.ok(b.got.some((x) => x.m.system && x.m.text === 'Asha added you to "Office".'));

  // Bob never added Chetan, but can still reach him through the group.
  b.n.sendText(key, 'hi team');
  await until(() => texts(a.got, key).includes('hi team') && texts(c.got, key).includes('hi team'), 'group msg');
  assert.equal(c.got.find((x) => x.m.text === 'hi team')!.m.fromName, 'Bob');
  await until(() => b.n.messages(key).find((x) => x.text === 'hi team')!.pending!.length === 0, 'group ticks');

  // Dev is added later and gets new messages.
  a.n.addMembers(key.slice(2), [d.n.me.id]);
  await until(() => d.n.chats().some((x) => x.key === key), 'd has group');
  await until(() => c.got.some((x) => x.m.system && x.m.text === 'Asha added Dev.'), 'c sees add');
  await until(() => b.n.groupMembers(key.slice(2)).length === 4, 'b sees 4 members');
  c.n.sendText(key, 'welcome Dev');
  await until(() => texts(d.got, key).includes('welcome Dev'), 'dev gets msg');

  // Bob leaves.
  b.n.leaveGroup(key.slice(2));
  assert.equal(b.n.chats().some((x) => x.key === key), false);
  await until(() => a.n.groupMembers(key.slice(2)).length === 3, 'a sees bob left');
  assert.ok(a.got.some((x) => x.m.system && x.m.text === 'Bob left.'));
  a.n.sendText(key, 'bye Bob');
  await until(() => texts(c.got, key).includes('bye Bob'), 'c gets');
  await new Promise((r) => setTimeout(r, 200));
  assert.equal(texts(b.got, key).includes('bye Bob'), false);
});

test('files: share in a chat, the other person saves the same bytes', async () => {
  const a = await makeNode('Asha');
  const b = await makeNode('Bob');
  await a.n.addByAddress('127.0.0.1', b.n.port);
  const src = path.join(tmp, 'report.pdf');
  const bytes = randomBytes(2 * 1024 * 1024 + 77);
  fs.writeFileSync(src, bytes);

  await a.n.sendFile(`d:${b.n.me.id}`, src);
  await until(() => b.got.some((x) => x.m.file), 'file msg');
  const f = b.got.find((x) => x.m.file)!.m.file!;
  assert.deepEqual({ name: f.name, size: f.size }, { name: 'report.pdf', size: bytes.length });

  const dest = path.join(tmp, 'bob-report.pdf');
  let last = 0;
  await b.n.downloadFile(f, dest, (done) => (last = done));
  assert.ok(fs.readFileSync(dest).equals(bytes));
  assert.equal(last, bytes.length);

  // Sender saves own file too.
  await a.n.downloadFile(f, path.join(tmp, 'asha-copy.pdf'));
  assert.ok(fs.readFileSync(path.join(tmp, 'asha-copy.pdf')).equals(bytes));

  // Too big.
  const big = path.join(tmp, 'big.bin');
  fs.writeFileSync(big, Buffer.alloc(0));
  fs.truncateSync(big, 25 * 1024 * 1024 + 1);
  await assert.rejects(a.n.sendFile(`d:${b.n.me.id}`, big), /bigger than 25 MB/);

  // Sender offline: clear message.
  a.n.stop();
  await assert.rejects(b.n.downloadFile(f, path.join(tmp, 'x.pdf')), /offline/);
});

test('/send straight to a device: one file lands in the other LanHub folder', async () => {
  const a = await makeNode('Asha');
  const b = await makeNode('Bob');
  await a.n.addByAddress('127.0.0.1', b.n.port);
  const src = path.join(tmp, 'notes.txt');
  const bytes = randomBytes(300 * 1024 + 11);
  fs.writeFileSync(src, bytes);

  let last = 0;
  await a.n.dropTo(b.n.me.id, src, (done) => (last = done));
  await until(() => b.drops.length === 1, 'bob got the drop');
  assert.equal(last, bytes.length);
  const got = b.drops[0];
  assert.deepEqual({ name: got.name, files: got.files, bytes: got.bytes }, { name: 'notes.txt', files: 1, bytes: bytes.length });
  assert.ok(fs.readFileSync(path.join(b.dropDir, 'notes.txt')).equals(bytes));
  // Nothing went into a chat: this does not touch messages.
  assert.equal(b.got.length, 0);

  // Sent again: the first copy is kept, the second gets a free name.
  await a.n.dropTo(b.n.me.id, src);
  await until(() => b.drops.length === 2, 'second drop');
  assert.equal(b.drops[1].name, 'notes (2).txt');
  assert.ok(fs.readFileSync(path.join(b.dropDir, 'notes (2).txt')).equals(bytes));
});

test('/send straight to a device: a whole folder, with the folders inside it', async () => {
  const a = await makeNode('Asha');
  const b = await makeNode('Bob');
  await a.n.addByAddress('127.0.0.1', b.n.port);
  const src = path.join(tmp, 'work');
  fs.mkdirSync(path.join(src, 'pics', 'deep'), { recursive: true });
  const one = randomBytes(1024);
  const two = randomBytes(70 * 1024);
  fs.writeFileSync(path.join(src, 'read me.txt'), one);
  fs.writeFileSync(path.join(src, 'pics', 'deep', 'a.bin'), two);

  // An empty file is part of the folder, so it goes too.
  fs.writeFileSync(path.join(src, 'pics', 'empty.log'), '');

  const look = await ChatNode.look(src);
  assert.deepEqual({ name: look.name, folder: look.folder, files: look.files.length, bytes: look.bytes }, { name: 'work', folder: true, files: 3, bytes: one.length + two.length });

  await a.n.dropTo(b.n.me.id, src);
  await until(() => b.drops.length === 1, 'folder arrived');
  assert.deepEqual({ name: b.drops[0].name, files: b.drops[0].files }, { name: 'work', files: 3 });
  assert.ok(fs.readFileSync(path.join(b.dropDir, 'work', 'read me.txt')).equals(one));
  assert.ok(fs.readFileSync(path.join(b.dropDir, 'work', 'pics', 'deep', 'a.bin')).equals(two));
  assert.equal(fs.readFileSync(path.join(b.dropDir, 'work', 'pics', 'empty.log')).length, 0);

  // A second folder of the same name goes next to the first, never over it.
  await a.n.dropTo(b.n.me.id, src);
  await until(() => b.drops.length === 2, 'second folder');
  assert.equal(b.drops[1].name, 'work (2)');
  assert.ok(fs.existsSync(path.join(b.dropDir, 'work (2)', 'read me.txt')));
});

test('/folder: list and delete another device\'s LanHub folder, only that folder', async () => {
  const a = await makeNode('Asha');
  const b = await makeNode('Bob');
  await a.n.addByAddress('127.0.0.1', b.n.port);

  // An empty (not-yet-made) folder lists as nothing.
  assert.deepEqual(await a.n.listDrop(b.n.me.id), []);

  // Send Bob a file and a folder, then look at his LanHub folder from Asha's computer.
  const file = path.join(tmp, 'plan.txt');
  fs.writeFileSync(file, randomBytes(2048));
  const folder = path.join(tmp, 'photos');
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, 'a.jpg'), randomBytes(1000));
  fs.writeFileSync(path.join(folder, 'b.jpg'), randomBytes(1000));
  await a.n.dropTo(b.n.me.id, file);
  await a.n.dropTo(b.n.me.id, folder);
  await until(() => b.drops.length === 2, 'bob got both');

  const list = await a.n.listDrop(b.n.me.id);
  assert.deepEqual(
    list.map((it) => ({ name: it.name, dir: it.dir })).sort((x, y) => x.name.localeCompare(y.name)),
    [{ name: 'photos', dir: true }, { name: 'plan.txt', dir: false }]
  );
  assert.equal(list.find((it) => it.name === 'plan.txt')!.size, 2048);

  // Delete the file from Asha's side: it is gone on Bob's computer.
  await a.n.deleteDrop(b.n.me.id, 'plan.txt');
  assert.equal(fs.existsSync(path.join(b.dropDir, 'plan.txt')), false);
  assert.equal(fs.existsSync(path.join(b.dropDir, 'photos', 'a.jpg')), true);
  assert.deepEqual((await a.n.listDrop(b.n.me.id)).map((it) => it.name), ['photos']);

  // Open a file on Bob's computer from Asha's side: it opens there, with Bob's own app.
  await a.n.openDrop(b.n.me.id, 'photos');
  assert.deepEqual(b.opened, [path.join(b.dropDir, 'photos')]);
  // A name that is not there cannot be opened.
  await assert.rejects(a.n.openDrop(b.n.me.id, 'no-such-file.txt'), /not in the LanHub/);

  // Deleting a folder takes everything in it.
  await a.n.deleteDrop(b.n.me.id, 'photos');
  assert.deepEqual(await a.n.listDrop(b.n.me.id), []);

  // A name can never climb out of the LanHub folder: a file next to it is left untouched,
  // whether the climb-out is refused or just neutralised to a harmless name inside the folder.
  const outside = path.join(b.dir, 'secret.txt');
  fs.writeFileSync(outside, 'keep me');
  await a.n.deleteDrop(b.n.me.id, '..\\secret.txt').catch(() => undefined);
  await a.n.deleteDrop(b.n.me.id, '../secret.txt').catch(() => undefined);
  await a.n.deleteDrop(b.n.me.id, 'secret.txt').catch(() => undefined);
  assert.equal(fs.existsSync(outside), true, 'a file outside the LanHub folder is never touched');
});

test('/send straight to a device: what it refuses, and when the other side is gone', async () => {
  const a = await makeNode('Asha');
  const b = await makeNode('Bob');
  await a.n.addByAddress('127.0.0.1', b.n.port);

  const empty = path.join(tmp, 'nothing-here');
  fs.mkdirSync(empty, { recursive: true });
  await assert.rejects(ChatNode.look(empty), /empty/);
  await assert.rejects(ChatNode.look(path.join(tmp, 'no-such-thing')), /ENOENT/);

  // A drop is not a chat message, so it needs the person, not a chat key.
  b.n.stop();
  await assert.rejects(a.n.dropTo(b.n.me.id, path.join(tmp, 'notes.txt')), /offline|could not take it/);
});

test('first-time setup is asked once, and not at all once somebody is known', async () => {
  const a = await makeNode('Asha');
  // Nothing set up and nobody known: the cmd screen asks.
  assert.equal(a.n.needsSetup, true);
  a.n.setName('Asha Patel');
  assert.equal(a.n.me.name, 'Asha Patel');
  // Still asking until the person is through it (the name alone does not finish it).
  assert.equal(a.n.needsSetup, true);
  a.n.finishSetup();
  assert.equal(a.n.needsSetup, false);

  // A second computer: knowing someone is enough, so it never asks.
  const b = await makeNode('Bob');
  assert.equal(b.n.needsSetup, true);
  await b.n.addByAddress('127.0.0.1', a.n.port);
  assert.equal(b.n.needsSetup, false);
  assert.equal(b.n.contacts()[0].name, 'Asha Patel');
  // Adding from one side is enough: Asha knows Bob too, without doing anything.
  await until(() => a.n.contacts().some((c) => c.name === 'Bob'), 'asha learned bob');
});

test('cleanRelPath: a dropped folder can never write outside itself', () => {
  assert.equal(cleanRelPath('pics/a.png'), 'pics/a.png');
  assert.equal(cleanRelPath('pics\\deep\\a.png'), 'pics/deep/a.png');
  // Climbing out, in every spelling.
  assert.equal(cleanRelPath('../../etc/passwd'), 'etc/passwd');
  assert.equal(cleanRelPath('..\\..\\Windows\\System32\\evil.dll'), 'Windows/System32/evil.dll');
  assert.equal(cleanRelPath('a/../../b'), 'a/b');
  // Absolute paths lose what makes them absolute.
  assert.equal(cleanRelPath('/etc/passwd'), 'etc/passwd');
  assert.equal(cleanRelPath('C:\\Windows\\evil.dll'), 'Windows/evil.dll');
  assert.equal(cleanRelPath('\\\\server\\share\\x'), 'server/share/x');
  // Nothing usable left, or silly, is refused outright.
  assert.equal(cleanRelPath('..'), '');
  assert.equal(cleanRelPath('/'), '');
  assert.equal(cleanRelPath(''), '');
  assert.equal(cleanRelPath(null), '');
  assert.equal(cleanRelPath('a/'.repeat(30) + 'x'), '');
  // Characters Windows does not allow in a name are replaced, not kept.
  assert.equal(cleanRelPath('a/b:c*d?.txt'), 'a/b_c_d_.txt');
});

test('reactions: add, change, remove; works in groups', async () => {
  const a = await makeNode('Asha');
  const b = await makeNode('Bob');
  const c = await makeNode('Chetan');
  await a.n.addByAddress('127.0.0.1', b.n.port);
  await a.n.addByAddress('127.0.0.1', c.n.port);
  const reacted: string[] = [];
  a.n.on('reaction', (_k, _m, from, emoji) => reacted.push(`${from === b.n.me.id ? 'Bob' : 'Chetan'}:${emoji}`));

  // One-to-one
  const m = a.n.sendText(`d:${b.n.me.id}`, 'lunch?')!;
  await until(() => texts(b.got).includes('lunch?'), 'b got');
  b.n.react(`d:${a.n.me.id}`, m.mid, '👍');
  await until(() => a.n.messages(`d:${b.n.me.id}`)[0].reactions?.[b.n.me.id] === '👍', 'a sees 👍');
  b.n.react(`d:${a.n.me.id}`, m.mid, '❤️'); // change
  await until(() => a.n.messages(`d:${b.n.me.id}`)[0].reactions?.[b.n.me.id] === '❤️', 'a sees ❤️');
  b.n.react(`d:${a.n.me.id}`, m.mid, '❤️'); // same again = remove
  await until(() => !a.n.messages(`d:${b.n.me.id}`)[0].reactions?.[b.n.me.id], 'removed');
  assert.deepEqual(reacted, ['Bob:👍', 'Bob:❤️', 'Bob:']);

  // Group: everyone sees everyone's reaction
  const key = a.n.createGroup('Team', [b.n.me.id, c.n.me.id]);
  await until(() => c.n.chats().some((x) => x.key === key), 'c in group');
  const gm = a.n.sendText(key, 'meeting at 3')!;
  await until(() => texts(b.got, key).includes('meeting at 3') && texts(c.got, key).includes('meeting at 3'), 'group msg');
  b.n.react(key, gm.mid, '😂');
  c.n.react(key, gm.mid, '🙏');
  await until(() => {
    const r = c.n.messages(key).find((x) => x.mid === gm.mid)?.reactions ?? {};
    return r[b.n.me.id] === '😂' && r[c.n.me.id] === '🙏';
  }, 'c sees both');
  await until(() => Object.keys(a.n.messages(key).find((x) => x.mid === gm.mid)?.reactions ?? {}).length === 2, 'a sees both');
});

test('edit, delete for everyone, delete for me, reply', async () => {
  const a = await makeNode('Asha');
  const b = await makeNode('Bob');
  await a.n.addByAddress('127.0.0.1', b.n.port);
  const kA = `d:${b.n.me.id}`;
  const kB = `d:${a.n.me.id}`;
  const m = a.n.sendText(kA, 'meet at 4')!;
  await until(() => texts(b.got).includes('meet at 4'), 'b got');

  // Edit
  assert.equal(a.n.editMsg(kA, m.mid, 'meet at 5'), true);
  await until(() => b.n.messages(kB).some((x) => x.mid === m.mid && x.text === 'meet at 5' && x.edited), 'edited');
  // Bob cannot edit Asha's message.
  assert.equal(b.n.editMsg(kB, m.mid, 'hacked'), false);

  // Reply
  const r = b.n.sendText(kB, 'ok, see you', m.mid)!;
  assert.equal(r.replyTo!.text, 'meet at 5');
  await until(() => a.n.messages(kA).some((x) => x.replyTo?.mid === m.mid && x.replyTo.fromName === 'Asha'), 'reply quote');

  // Delete for everyone
  assert.equal(a.n.deleteForEveryone(kA, m.mid), true);
  await until(() => b.n.messages(kB).find((x) => x.mid === m.mid)?.deleted === true, 'deleted for bob');
  assert.equal(b.n.messages(kB).find((x) => x.mid === m.mid)!.text, '');
  // Bob cannot delete Asha's message for everyone.
  const m2 = a.n.sendText(kA, 'second')!;
  await until(() => texts(b.got).includes('second'), 'b got second');
  assert.equal(b.n.deleteForEveryone(kB, m2.mid), false);

  // Bob cannot delete Asha's message even just for himself.
  assert.equal(b.n.deleteForMe(kB, m2.mid), false);
  assert.equal(b.n.messages(kB).some((x) => x.mid === m2.mid), true);

  // Delete for me on my own message: gone only on my side.
  const m3 = b.n.sendText(kB, 'oops')!;
  await until(() => texts(a.got).includes('oops'), 'a got oops');
  assert.equal(b.n.deleteForMe(kB, m3.mid), true);
  assert.equal(b.n.messages(kB).some((x) => x.mid === m3.mid), false);
  assert.equal(a.n.messages(kA).some((x) => x.mid === m3.mid), true);
});

test('nobody can delete or edit someone else\'s message, even with a faked request', async () => {
  const a = await makeNode('Asha');
  const b = await makeNode('Bob');
  const c = await makeNode('Chetan');
  await a.n.addByAddress('127.0.0.1', b.n.port);
  await a.n.addByAddress('127.0.0.1', c.n.port);
  const key = a.n.createGroup('Team', [b.n.me.id, c.n.me.id]);
  await until(() => b.n.chats().some((x) => x.key === key) && c.n.chats().some((x) => x.key === key), 'group');
  const m = a.n.sendText(key, 'Asha wrote this')!;
  await until(() => texts(b.got, key).includes('Asha wrote this') && texts(c.got, key).includes('Asha wrote this'), 'got');

  // Bob sends faked "delete" and "edit" for Asha's message to everyone.
  const enqueue = (b.n as unknown as { enqueue: (peer: string, item: object) => void }).enqueue.bind(b.n);
  for (const peer of [a.n.me.id, c.n.me.id]) {
    enqueue(peer, { iid: 'fake-del-' + peer, k: 'del', to: key, mid: m.mid });
    enqueue(peer, { iid: 'fake-edit-' + peer, k: 'edit', to: key, mid: m.mid, text: 'Bob changed it' });
  }
  // Wait until both have received (and ignored) them.
  await until(() => !(b.n as unknown as { store: { outbox: Record<string, unknown[]> } }).store.outbox[c.n.me.id], 'sent');
  await new Promise((r) => setTimeout(r, 150));
  for (const n of [a.n, c.n]) {
    const x = n.messages(key).find((y) => y.mid === m.mid)!;
    assert.equal(x.deleted, undefined);
    assert.equal(x.text, 'Asha wrote this');
  }
});

test('seen: blue ticks when the other person opens the chat; can be turned off', async () => {
  const a = await makeNode('Asha');
  const b = await makeNode('Bob');
  const c = await makeNode('Chetan');
  await a.n.addByAddress('127.0.0.1', b.n.port);
  await a.n.addByAddress('127.0.0.1', c.n.port);
  const kA = `d:${b.n.me.id}`;
  const m = a.n.sendText(kA, 'did you see this?')!;
  await until(() => a.n.messages(kA).find((x) => x.mid === m.mid)!.pending!.length === 0, 'delivered');
  assert.equal(a.n.messages(kA).find((x) => x.mid === m.mid)!.seenBy, undefined); // not seen yet
  assert.deepEqual(a.n.msgInfo(kA, m.mid).map((x) => x.status), ['delivered']);

  b.n.markRead(`d:${a.n.me.id}`); // Bob opens the chat
  await until(() => !!a.n.messages(kA).find((x) => x.mid === m.mid)!.seenBy?.includes(b.n.me.id), 'seen');
  assert.deepEqual(a.n.msgInfo(kA, m.mid).map((x) => x.status), ['seen']);

  // Group: seen by one of two.
  const g = a.n.createGroup('G', [b.n.me.id, c.n.me.id]);
  await until(() => b.n.chats().some((x) => x.key === g) && c.n.chats().some((x) => x.key === g), 'group');
  const gm = a.n.sendText(g, 'group hello')!;
  await until(() => texts(b.got, g).includes('group hello') && texts(c.got, g).includes('group hello'), 'got');
  c.n.readReceipts = false; // Chetan turned off read receipts
  b.n.markRead(g);
  c.n.markRead(g);
  await until(() => a.n.msgInfo(g, gm.mid).some((x) => x.status === 'seen'), 'bob seen');
  await new Promise((r) => setTimeout(r, 200));
  const info = Object.fromEntries(a.n.msgInfo(g, gm.mid).map((x) => [x.name, x.status]));
  assert.deepEqual(info, { Bob: 'seen', Chetan: 'delivered' });
});

test('typing: shows in one-to-one and groups, ends on stop, on a message, or by itself', async () => {
  const a = await makeNode('Asha');
  const b = await makeNode('Bob');
  const c = await makeNode('Chetan');
  await a.n.addByAddress('127.0.0.1', b.n.port);
  await a.n.addByAddress('127.0.0.1', c.n.port);
  const kA = `d:${b.n.me.id}`;
  const kB = `d:${a.n.me.id}`;
  const typingOf = (n: ChatNode, key: string) => n.summary(key)?.typing;

  b.n.sendTyping(kB, true);
  await until(() => typingOf(a.n, kA)?.[0] === 'Bob', 'a sees bob typing');
  b.n.sendTyping(kB, false);
  await until(() => !typingOf(a.n, kA), 'stopped');

  b.n.sendTyping(kB, true);
  await until(() => !!typingOf(a.n, kA), 'typing again');
  b.n.sendText(kB, 'hi');
  await until(() => texts(a.got).includes('hi'), 'msg');
  assert.equal(typingOf(a.n, kA), undefined); // a message ends "typing…"

  // Group: names of who is typing.
  const g = a.n.createGroup('G', [b.n.me.id, c.n.me.id]);
  await until(() => b.n.chats().some((x) => x.key === g) && c.n.chats().some((x) => x.key === g), 'group');
  b.n.sendTyping(g, true);
  c.n.sendTyping(g, true);
  await until(() => (typingOf(a.n, g) ?? []).length === 2, 'two typing');
  assert.deepEqual([...typingOf(a.n, g)!].sort(), ['Bob', 'Chetan']);
  // Not shown to the person typing.
  assert.deepEqual(typingOf(b.n, g), ['Chetan']);
});

test('screen sharing: "sharing with you" and setup messages reach only the person sent to', async () => {
  const a = await makeNode('Asha');
  const b = await makeNode('Bhushan');
  const c = await makeNode('Chetan');
  await a.n.addByAddress('127.0.0.1', b.n.port);
  await a.n.addByAddress('127.0.0.1', c.n.port);
  await until(() => b.n.contacts().some((x) => x.name === 'Asha') && c.n.contacts().some((x) => x.name === 'Asha'), 'both know a');
  const shares: [string, boolean, string][] = [];
  const cShares: unknown[] = [];
  const sigs: [string, unknown][] = [];
  b.n.on('share', (from, on, title) => shares.push([from, on, title]));
  c.n.on('share', (...x) => cShares.push(x));
  a.n.on('sig', (from, data) => sigs.push([from, data]));

  a.n.sendShare([b.n.me.id], true, '  Screen 1\u0000  ');
  await until(() => shares.length === 1, 'b told');
  assert.deepEqual(shares[0], [a.n.me.id, true, 'Screen 1']);

  await b.n.sendSig(a.n.me.id, { kind: 'offer', sdp: 'v=0' });
  await until(() => sigs.length === 1, 'offer arrives');
  assert.deepEqual(sigs[0], [b.n.me.id, { kind: 'offer', sdp: 'v=0' }]);

  a.n.sendShare([b.n.me.id], false, '');
  await until(() => shares.length === 2 && shares[1][1] === false, 'b told it ended');
  await new Promise((r) => setTimeout(r, 200));
  assert.equal(cShares.length, 0); // Chetan was not picked: hears nothing
});

test('streaming: a sound room is told to everyone online, with how many listen; closing is told too', async () => {
  const a = await makeNode('Asha');
  const b = await makeNode('Bhushan');
  const c = await makeNode('Chetan');
  await a.n.addByAddress('127.0.0.1', b.n.port);
  await a.n.addByAddress('127.0.0.1', c.n.port);
  await until(() => b.n.contacts().some((x) => x.name === 'Asha') && c.n.contacts().some((x) => x.name === 'Asha'), 'both know a');
  const bRooms: [string, boolean, string, number][] = [];
  const cRooms: [string, boolean, string, number][] = [];
  b.n.on('sroom', (...x) => bRooms.push(x));
  c.n.on('sroom', (...x) => cRooms.push(x));

  a.n.sendStreamRoom(true, '  Lo-fi\u0000 music  ', 2);
  await until(() => bRooms.length === 1 && cRooms.length === 1, 'everyone told');
  assert.deepEqual(bRooms[0], [a.n.me.id, true, 'Lo-fi music', 2]);
  assert.deepEqual(cRooms[0], [a.n.me.id, true, 'Lo-fi music', 2]);

  a.n.sendStreamRoom(false, 'Lo-fi music', 0);
  await until(() => bRooms.length === 2 && cRooms.length === 2, 'closing told');
  assert.equal(bRooms[1][1], false);
});

test('clear chat, delete all chats, and forgot-PIN erase (only on this computer)', async () => {
  const a = await makeNode('Asha');
  const b = await makeNode('Bob');
  await a.n.addByAddress('127.0.0.1', b.n.port);
  const kA = `d:${b.n.me.id}`;
  const kB = `d:${a.n.me.id}`;
  a.n.sendText(kA, 'one');
  b.n.sendText(kB, 'two');
  const g = a.n.createGroup('G', [b.n.me.id]);
  a.n.sendText(g, 'group msg');
  await until(() => texts(b.got).includes('group msg') && texts(a.got).includes('two'), 'got all');

  // Clear one chat: only that chat, only on Asha's computer.
  a.n.clearChat(kA);
  assert.equal(a.n.messages(kA).length, 0);
  assert.ok(a.n.messages(g).length > 0);
  assert.equal(b.n.messages(kB).length, 2);

  // Delete all chats: every chat empty, people and groups stay.
  a.n.clearAllChats();
  assert.equal(a.n.messages(g).length, 0);
  assert.equal(a.n.unreadTotal(), 0);
  assert.ok(a.n.chats().some((x) => x.key === g));
  assert.ok(a.n.contacts().some((x) => x.id === b.n.me.id));

  // Chatting still works after.
  b.n.sendText(kB, 'still here');
  await until(() => a.n.messages(kA).some((x) => x.text === 'still here'), 'after clear');

  // Forgot PIN: history and shared files gone; people stay.
  const src = path.join(tmp, 'secret.txt');
  fs.writeFileSync(src, 'secret');
  await b.n.sendFile(kB, src);
  b.n.wipeHistory();
  assert.equal(b.n.messages(kB).length, 0);
  assert.equal(fs.existsSync(path.join(b.dir, 'files')), false);
  assert.ok(b.n.contacts().some((x) => x.id === a.n.me.id));
  const saved = JSON.parse(fs.readFileSync(path.join(b.dir, 'store.json'), 'utf8'));
  assert.deepEqual(saved.chats, {});
});

test('images: fetched by themselves so they show; sender has a viewable copy', async () => {
  const a = await makeNode('Asha');
  const b = await makeNode('Bob');
  await a.n.addByAddress('127.0.0.1', b.n.port);
  const src = path.join(tmp, 'screenshot.png');
  const bytes = randomBytes(300 * 1024);
  fs.writeFileSync(src, bytes);
  const sent = await a.n.sendFile(`d:${b.n.me.id}`, src);
  assert.ok(a.n.imagePath(sent.file!)!.endsWith('.png'));

  await until(() => b.got.some((x) => x.m.file), 'b got image msg');
  const f = b.got.find((x) => x.m.file)!.m.file!;
  await until(() => !!b.n.imagePath(f), 'b fetched the image');
  assert.ok(fs.readFileSync(b.n.imagePath(f)!).equals(bytes));
});

test('update from a colleague: offered, fetched, and only signed builds pass the check', async () => {
  const { generateKeyPairSync, sign, createHash } = await import('crypto');
  const { verifyUpdate, compareVersions } = await import('../update');
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const pub = publicKey.export({ type: 'spki', format: 'pem' }).toString();

  // Asha has 0.9.0 and shares a signed 0.9.0 build; Bob has 0.4.0.
  const aDir = path.join(tmp, 'upd-a');
  const a = new ChatNode({ dataDir: aDir, name: 'Asha', port: 0, discoveryPort: false, version: '0.9.0' });
  const b = new ChatNode({ dataDir: path.join(tmp, 'upd-b'), name: 'Bob', port: 0, discoveryPort: false, version: '0.4.0' });
  assert.equal(await a.start(), undefined);
  assert.equal(await b.start(), undefined);
  nodes.push(a, b);
  const vsix = randomBytes(700 * 1024);
  fs.mkdirSync(aDir, { recursive: true });
  const file = path.join(aDir, 'update.vsix');
  fs.writeFileSync(file, vsix);
  const hash = createHash('sha256').update(vsix).digest('hex');
  const sig = sign(null, Buffer.from(`0.9.0\n${hash}`), privateKey).toString('base64');
  a.setShare({ file, version: '0.9.0', sig });
  const setup = Buffer.from('# signed setup payload\r\n'.repeat(20));
  const setupFile = path.join(aDir, 'setup.ps1');
  fs.writeFileSync(setupFile, setup);
  const setupHash = createHash('sha256').update(setup).digest('hex');
  const setupSig = sign(null, Buffer.from(`0.9.0\n${setupHash}`), privateKey).toString('base64');
  a.setSetupShare({ file: setupFile, version: '0.9.0', sig: setupSig });

  await b.addByAddress('127.0.0.1', a.port);
  await until(() => b.updateOffers().length === 1, 'offer');
  assert.deepEqual(b.updateOffers()[0], { id: a.me.id, name: 'Asha', version: '0.9.0' });
  assert.equal(a.updateOffers().length, 0); // nothing newer for Asha
  await until(() => b.setupUpdateOffers().length === 1, 'setup update offer');
  assert.deepEqual(b.setupUpdateOffers()[0], { id: a.me.id, name: 'Asha', version: '0.9.0' });

  const dest = path.join(tmp, 'got.vsix');
  const info = await b.fetchUpdate(a.me.id, dest);
  const got = fs.readFileSync(dest);
  assert.ok(got.equals(vsix));
  assert.equal(info.version, '0.9.0');
  assert.equal(verifyUpdate(got, info, pub), true);

  const setupDest = path.join(tmp, 'got-setup.ps1');
  const setupInfo = await b.fetchSetupUpdate(a.me.id, setupDest);
  const gotSetup = fs.readFileSync(setupDest);
  assert.ok(gotSetup.equals(setup));
  assert.equal(verifyUpdate(gotSetup, setupInfo, pub), true);

  // Changed file, wrong version, or another key: refused.
  const bad = Buffer.from(got); bad[10] ^= 1;
  assert.equal(verifyUpdate(bad, info, pub), false);
  assert.equal(verifyUpdate(got, { ...info, version: '9.9.9' }, pub), false);
  const other = generateKeyPairSync('ed25519').publicKey.export({ type: 'spki', format: 'pem' }).toString();
  assert.equal(verifyUpdate(got, info, other), false);

  assert.ok(compareVersions('0.10.0', '0.9.9') > 0);
  assert.equal(compareVersions('1.2.3', '1.2.3'), 0);
});

test('add by IP gives clear errors', async () => {
  const a = await makeNode('Asha');
  await assert.rejects(a.n.addByAddress('hello'), /not an IP address/);
  const b = await makeNode('Bob');
  const port = b.n.port;
  b.n.stop();
  await new Promise((r) => setTimeout(r, 100));
  await assert.rejects(a.n.addByAddress('127.0.0.1', port), /not open|No answer|Could not reach/);
});

test('second window cannot start a second node on the same port', async () => {
  const a = await makeNode('Asha');
  const again = new ChatNode({ dataDir: path.join(tmp, 'again'), name: 'x', port: a.n.port, discoveryPort: false });
  assert.match((await again.start())!, /already open in another VS Code window/);
});

test('file names cannot point to other folders', () => {
  assert.equal(cleanFileName('..\\..\\Windows\\evil.exe'), 'evil.exe');
  assert.equal(cleanFileName('../../etc/passwd'), 'passwd');
  assert.equal(cleanFileName('a<b>:c?.txt'), 'a_b__c_.txt');
  assert.equal(cleanFileName('..'), 'file');
});
