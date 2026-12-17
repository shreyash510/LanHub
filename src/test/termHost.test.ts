import { test, before, after } from 'node:test';
import * as assert from 'node:assert/strict';
import * as fs from 'fs';
import * as net from 'net';
import * as os from 'os';
import * as path from 'path';
import { ChatNode, Msg, timing } from '../node';
import type { MediaText } from '../media/core';
import { CLI_FILE, CliInfo, readLines, requestHandover, runningIn, send, TermHost, ToCli } from '../termHost';
import { FileState } from '../fileState';
import { Streaming, StreamControl, StreamState } from '../stream';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'lanchess-host-'));
const nodes: ChatNode[] = [];
const hosts: TermHost[] = [];

before(() => {
  timing.retryEveryMs = 100;
  timing.onlineForMs = 1000;
});

after(() => {
  for (const h of hosts) h.stop();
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
async function makeNode(name: string) {
  const dir = path.join(tmp, `n${dirN++}`);
  const n = new ChatNode({ dataDir: dir, name, port: 0, discoveryPort: false });
  assert.equal(await n.start(), undefined);
  nodes.push(n);
  const got: Msg[] = [];
  n.on('message', (_k, m) => got.push(m));
  return { n, dir, got };
}

const played: string[] = [];
const media: MediaText = {
  search: async () => [],
  play: async (url) => {
    played.push(url);
    return undefined;
  },
  setList: () => undefined,
  next: async () => ({ error: 'none' }),
  control: () => undefined,
  skipAd: async () => undefined,
  status: async () => undefined,
  lists: () => ({ recent: [], saved: [] }),
  toggleSaveCurrent: async () => undefined,
};

async function makeHost(n: ChatNode, dir: string, locked?: { pin: string }, sharing?: NonNullable<ConstructorParameters<typeof TermHost>[2]['sharing']>, pin?: NonNullable<ConstructorParameters<typeof TermHost>[2]['pin']>) {
  let isLocked = !!locked;
  const host = new TermHost(n, dir, {
    media: () => media,
    sharing,
    pin,
    isLocked: () => isLocked,
    unlock: async (pin) => {
      if (pin === locked?.pin) {
        isLocked = false;
        return { ok: true };
      }
      return { ok: false, retryAfterMs: 0, attemptsLeft: 3 };
    },
    changed: () => undefined,
  });
  await host.start('vscode');
  hosts.push(host);
  return host;
}

/** A lanhub window, as cli.ts connects. */
function connect(info: CliInfo, key = info.key) {
  const socket = net.connect(info.pipe);
  const screen = { text: '', bye: undefined as string | undefined, closed: false };
  socket.on('connect', () => send(socket, { t: 'hello', key, cols: 100, cwd: 'C:\\work' }));
  readLines(socket, (m) => {
    const msg = m as ToCli;
    if (msg.t === 'out') screen.text += msg.d;
    if (msg.t === 'bye') screen.bye = msg.text ?? '';
  });
  socket.on('close', () => (screen.closed = true));
  socket.on('error', () => undefined);
  return { socket, screen, type: (d: string) => send(socket, { t: 'in', d }) };
}

const info = (dir: string) => JSON.parse(fs.readFileSync(path.join(dir, CLI_FILE), 'utf8')) as CliInfo;

test('lanhub connects to the running LanHub, chats and uses the / commands', async () => {
  const a = await makeNode('Asha');
  const b = await makeNode('Bhushan');
  await a.n.addByAddress('127.0.0.1', b.n.port);
  const keyAB = `d:${b.n.me.id}`;
  a.n.sendText(keyAB, 'hello from vs code');
  await until(() => b.got.some((m) => m.text === 'hello from vs code'), 'b got it');

  const host = await makeHost(a.n, a.dir);
  assert.equal(runningIn(a.dir), 'vscode');
  const cli = connect(info(a.dir));
  await until(() => cli.screen.text.includes('(chat) C:\\work>'), 'prompt');
  assert.match(cli.screen.text, /Microsoft Windows/);
  // Starts like a real cmd: only the prompt, no chat and no history.
  assert.doesNotMatch(cli.screen.text, /no chat selected|chat: Bhushan/);
  assert.equal(info(a.dir).v, a.n.version, 'cli.json says which version draws the screen');
  assert.doesNotMatch(cli.screen.text, /you : hello from vs code/);
  cli.type('/chat\r');
  await until(() => cli.screen.text.includes('type the number'), 'chat picker');
  cli.type('1\r');
  await until(() => cli.screen.text.includes('now in: Bhushan'), 'chat selected explicitly');
  assert.match(cli.screen.text, /you : hello from vs code/);
  await until(() => host.count === 1, 'counted');

  // Typing sends a message.
  cli.type('hi from cmd\r');
  await until(() => b.got.some((m) => m.text === 'hi from cmd'), 'b got the cmd message');

  // A new message shows up as a line.
  b.n.sendText(`d:${a.n.me.id}`, 'ok seen');
  await until(() => a.n.messages(keyAB).some((m) => m.text === 'ok seen'), 'a got reply');
  host.refresh();
  await until(() => cli.screen.text.includes('Bhushan : ok seen'), 'reply shown');
  assert.equal(a.n.unreadTotal(), 0, 'shown in chat mode = read');

  // /help lists /exit, not the VS Code-only commands.
  cli.type('/help\r');
  await until(() => cli.screen.text.includes('/exit'), 'help');
  assert.doesNotMatch(cli.screen.text, /\/notes {2,}/);

  // Media commands work through VS Code's player.
  cli.type('/play dQw4w9WgXcQ\r');
  await until(() => played.includes('dQw4w9WgXcQ'), 'played');

  // /exit closes the window.
  cli.type('/exit\r');
  await until(() => cli.screen.closed, 'closed');
  await until(() => host.count === 0, 'uncounted');
});

test('/chat shows a numbered list; a number or a name goes into that chat', async () => {
  const a = await makeNode('Asha');
  const b = await makeNode('Bhushan');
  const v = await makeNode('Vinay');
  await a.n.addByAddress('127.0.0.1', b.n.port);
  await a.n.addByAddress('127.0.0.1', v.n.port);
  await makeHost(a.n, a.dir);
  const cli = connect(info(a.dir));
  await until(() => cli.screen.text.includes('(chat) C:\\work>'), 'prompt');

  cli.type('/chat\r');
  await until(() => cli.screen.text.includes('type the number'), 'list');
  assert.match(cli.screen.text, / 1\. \w+/);
  assert.match(cli.screen.text, / 2\. \w+/);
  assert.match(cli.screen.text, /\(pick\) C:\\work>/);

  // A line that is not a chat is not sent as a message.
  cli.type('nobody\r');
  await until(() => cli.screen.text.includes('no chat "nobody"'), 'not found');

  const list = a.n.chats();
  const second = list[1];
  cli.type('2\r');
  await until(() => cli.screen.text.includes(`now in: ${second.title}`), 'went to 2');
  cli.type('hello number two\r');
  const other = second.title === 'Vinay' ? v : b;
  await until(() => other.got.some((m) => m.text === 'hello number two'), 'sent to the picked chat');

  cli.type('/chat bhu\r');
  await until(() => cli.screen.text.includes('now in: Bhushan'), 'by name');
  cli.type('hi bhushan\r');
  await until(() => b.got.some((m) => m.text === 'hi bhushan'), 'sent to Bhushan');

  // Enter alone stays.
  cli.type('/chat\r');
  await until(() => cli.screen.text.split('type the number').length > 2, 'list again');
  cli.type('\r');
  await until(() => cli.screen.text.includes('staying in: Bhushan'), 'stayed');
  assert.ok(!b.got.some((m) => m.text === 'nobody'));
  cli.type('/exit\r');
  await until(() => cli.screen.closed, 'closed');
});

test('cmd profile, groups, message actions, and file commands', async () => {
  const a = await makeNode('Asha');
  const b = await makeNode('Bhushan');
  await a.n.addByAddress('127.0.0.1', b.n.port);
  const key = `d:${b.n.me.id}`;
  a.n.sendText(key, 'first');
  await until(() => b.n.messages(`d:${a.n.me.id}`).some((m) => m.text === 'first'), 'initial message');
  const host = await makeHost(a.n, a.dir);
  const cli = connect(info(a.dir));
  await until(() => cli.screen.text.includes('(chat) C:\\work>'), 'prompt');
  cli.type('/profile\r');
  await until(() => cli.screen.text.includes('seen receipts:'), 'profile');
  cli.type('/chat\r');
  await until(() => cli.screen.text.includes('type the number'), 'chat picker');
  cli.type('1\r');
  await until(() => cli.screen.text.includes('now in: Bhushan'), 'chat selected');
  cli.type('/name TerminalAsha\r');
  await until(() => a.n.me.name === 'TerminalAsha', 'rename');
  cli.type('/reply 1 hello back\r');
  await until(() => b.n.messages(`d:${a.n.me.id}`).some((m) => m.text === 'hello back' && m.replyTo?.text === 'first'), 'reply sent');
  const own = a.n.messages(key).find((m) => m.text === 'hello back')!;
  cli.type('/edit 2 changed\r');
  await until(() => a.n.messages(key).some((m) => m.text === 'changed' && m.edited), 'edit sent');
  cli.type('/react 1 👍\r');
  await until(() => a.n.messages(key)[0].reactions?.[a.n.me.id] === '👍' ? true : false, 'reaction sent');
  cli.type('/del 2\r');
  await until(() => a.n.messages(key).find((m) => m.mid === own.mid)?.deleted === true, 'delete sent');

  cli.type('/group new Weekend @Bhushan\r');
  await until(() => a.n.chats().some((c) => c.kind === 'group' && c.title === 'Weekend'), 'group created');
  const group = a.n.chats().find((c) => c.kind === 'group')!;
  cli.type('/group kick @Bhushan\r');
  await until(() => a.n.groupMembers(group.key.slice(2)).length === 1, 'member kicked');
  cli.type('/help\r');
  await until(() => cli.screen.text.includes('/send'), 'commands in help');
  assert.match(cli.screen.text, /\/reply/);
  cli.type('/exit\r');
  await until(() => cli.screen.closed && host.count === 0, 'closed');
});

test('cmd Zone lists rooms, joins by name, draws a board, and plays tic-tac-toe', async () => {
  const a = await makeNode('Asha');
  const b = await makeNode('Bhushan');
  await a.n.addByAddress('127.0.0.1', b.n.port);
  b.n.createRoom('b', 'ttt');
  await until(() => a.n.zoneState().rooms.some((r) => r.owner === b.n.me.id), 'room discovery');
  const host = await makeHost(a.n, a.dir);
  const cli = connect(info(a.dir));
  await until(() => cli.screen.text.includes('(chat) C:\\work>'), 'prompt');
  // /game shows a numbered list: rooms to join first, then new games. Typing 1 joins.
  cli.type('/game\r');
  await until(() => cli.screen.text.includes("Join Bhushan's Tic-tac-toe"), 'room list');
  assert.match(cli.screen.text, /New Chess game/);
  assert.match(cli.screen.text, /\(pick\) C:\\work>/);
  cli.type('1\r');
  await until(() => a.n.zoneState().room?.state === 'playing', 'joined game');
  // The board shows by itself, and the prompt says which game.
  await until(() => cli.screen.text.includes('your turn: type a free number 1-9'), 'board shown');
  assert.match(cli.screen.text, /┌───┬───┬───┐/);
  assert.match(cli.screen.text, /\(tic-tac-toe\) C:\\work>/);
  // In the game, typing a number is a move.
  cli.type('5\r');
  await until(() => a.n.zoneState().room?.board[4] === 'X', 'move sent');
  cli.type('5\r');
  await until(() => cli.screen.text.includes('not your turn yet') || cli.screen.text.includes('5 is taken'), 'no second move');
  // Under the board: how to see the rooms and how to leave.
  assert.match(cli.screen.text, /\/rooms other rooms  ·  \/leave this room/);
  // /rooms: the rooms, numbered; the one I am in is marked, and leaving is in the list.
  cli.type('/rooms\r');
  await until(() => cli.screen.text.includes('game rooms on the network:'), 'rooms list');
  assert.match(cli.screen.text, /Bhushan's Tic-tac-toe +playing: .*open the board  <- you are here/);
  assert.match(cli.screen.text, /2\. Leave my game room/);
  // /leave in a game leaves the room.
  cli.type('/leave\r');
  await until(() => cli.screen.text.includes('you left the Tic-tac-toe room'), 'left');
  await until(() => !a.n.zoneState().room, 'out of the room');
  assert.match(cli.screen.text, /\(chat\) C:\\work>/);
  cli.type('/exit\r');
  await until(() => cli.screen.closed && host.count === 0, 'closed');
});

test('cmd: play against the bot when nobody else is there', async () => {
  timing.botMoveMs = 50;
  const a = await makeNode('Asha');
  const host = await makeHost(a.n, a.dir);
  const cli = connect(info(a.dir));
  await until(() => cli.screen.text.includes('(chat) C:\\work>'), 'prompt');
  cli.type('/game\r');
  await until(() => cli.screen.text.includes('Play Chess with the bot'), 'bot in the game list');
  cli.type('\r');
  cli.type('/bot ttt\r');
  await until(() => a.n.zoneState().room?.state === 'playing', 'game with the bot started');
  const room = () => a.n.zoneState().room!;
  const botMark = room().w?.name === 'Bot' ? 'X' : 'O';
  await until(() => /Tic-tac-toe · X: .*O: /.test(cli.screen.text), 'board shown');
  assert.match(cli.screen.text, /Bot/);
  // When it is my turn, I play; the bot answers by itself.
  for (let i = 0; i < 5 && room().state === 'playing'; i++) {
    const free = [...room().board].findIndex((c) => c === '.');
    if (room()[room().turn]?.name !== 'Bot') cli.type(`${free + 1}\r`);
    await until(() => room().board.includes(botMark) || room().state !== 'playing', 'the bot moved');
    await new Promise((r) => setTimeout(r, 120));
  }
  assert.ok(room().board.includes(botMark), 'the bot put its mark');
  cli.type('/leave\r');
  await until(() => !a.n.zoneState().room, 'left');
  cli.type('/exit\r');
  await until(() => cli.screen.closed && host.count === 0, 'closed');
  timing.botMoveMs = 700;
});

test('cmd basics: hints, typos stay private, messages show, numbers pick songs and messages', async () => {
  const a = await makeNode('Asha');
  const b = await makeNode('Bhushan');
  await a.n.addByAddress('127.0.0.1', b.n.port);
  await until(() => b.n.contacts().some((x) => x.name === 'Asha'), 'b knows a');
  const plays: string[] = [];
  const music: MediaText = {
    ...media,
    search: async () => [
      { id: 'aaaaaaaaaaa', title: 'Lofi one', channel: 'Ch', length: '3:00', live: false },
      { id: 'bbbbbbbbbbb', title: 'Lofi two', channel: 'Ch', length: '4:00', live: false },
    ] as never,
    play: async (url) => {
      plays.push(url);
      return undefined;
    },
  };
  const host = new TermHost(a.n, a.dir, { media: () => music, isLocked: () => false, unlock: async () => ({ ok: true }), changed: () => undefined });
  await host.start();
  hosts.push(host);
  const cli = connect(info(a.dir));
  await until(() => cli.screen.text.includes('(chat) C:\\work>'), 'prompt');
  // An empty screen still says what to do.
  assert.match(cli.screen.text, /\/chat to start/);

  // A message arrives before any chat is picked: it shows, with the chat's name.
  b.n.sendText(`d:${a.n.me.id}`, 'are you there');
  await until(() => a.n.messages(`d:${b.n.me.id}`).some((m) => m.text === 'are you there'), 'a got it');
  host.refresh();
  await until(() => cli.screen.text.includes('[Bhushan] Bhushan : are you there'), 'shown before picking');

  // A typo is never sent to anyone.
  cli.type('/chat 1\r');
  await until(() => cli.screen.text.includes('now in: Bhushan'), 'in chat');
  assert.match(cli.screen.text, /\(Bhushan\) C:\\work>/, 'the prompt says who you write to');
  cli.type('/hepl\r');
  await until(() => cli.screen.text.includes('unknown command /hepl'), 'typo caught');
  await new Promise((r) => setTimeout(r, 300));
  assert.ok(!b.got.some((m) => m.text.includes('hepl')), 'the typo was not sent');

  // /reply without a number: a numbered list, then the answer.
  cli.type('/reply\r');
  await until(() => cli.screen.text.includes('Bhushan: are you there'), 'message list');
  cli.type('1\r');
  await until(() => cli.screen.text.includes('(reply) C:\\work>'), 'asks for the answer');
  cli.type('yes here\r');
  await until(() => b.got.some((m) => m.text === 'yes here' && !!m.replyTo), 'reply sent');

  // /media: words search, a number plays. Messages meanwhile only show as a count.
  cli.type('/media lofi\r');
  await until(() => cli.screen.text.includes(' 2. Lofi two'), 'results');
  assert.match(cli.screen.text, /\(media\) C:\\work>/);
  cli.type('2\r');
  await until(() => plays.includes('https://www.youtube.com/watch?v=bbbbbbbbbbb'), 'number plays');
  b.n.sendText(`d:${a.n.me.id}`, 'secret while music');
  await until(() => a.n.messages(`d:${b.n.me.id}`).some((m) => m.text === 'secret while music'), 'a got 2');
  host.refresh();
  await until(() => cli.screen.text.includes('1 new message  ·  /chat to read'), 'count only');
  assert.doesNotMatch(cli.screen.text, /secret while music/);
  cli.type('/exit\r');
  await until(() => cli.screen.closed, 'closed');
});

test('handover: VS Code asks a lanhub window to let go; closing says why', async () => {
  const a = await makeNode('Asha');
  let handedOver = false;
  const host = new TermHost(a.n, a.dir, {
    media: () => media,
    isLocked: () => false,
    unlock: async () => ({ ok: true }),
    changed: () => undefined,
    handover: async () => {
      handedOver = true;
      host.stop('moved');
      a.n.stop();
    },
  });
  await host.start('lanhub');
  hosts.push(host);
  // A second window joined to it is told "moved", so it waits for VS Code instead of closing.
  const cli = connect(info(a.dir));
  await until(() => host.count === 1, 'joined');
  assert.equal(runningIn(a.dir), 'lanhub');
  assert.equal(await requestHandover(a.dir), true);
  assert.ok(handedOver, 'the window let go');
  await until(() => cli.screen.closed, 'joined window told');
  assert.equal(cli.screen.bye, '');
  assert.equal(a.n.isRunning, false);
  assert.equal(fs.existsSync(path.join(a.dir, CLI_FILE)), false, 'cli.json removed, so VS Code can take over');
  // Nobody to ask: false.
  assert.equal(await requestHandover(a.dir), false);
});

test('reload: a stopped node reads store.json again (messages written by the lanhub window)', async () => {
  const a = await makeNode('Asha');
  const b = await makeNode('Bhushan');
  await a.n.addByAddress('127.0.0.1', b.n.port);
  const dir = a.dir;
  a.n.stop();
  const later = new ChatNode({ dataDir: dir, name: 'Asha in VS Code', port: 0, discoveryPort: false });
  const before = later.chats().length;
  // Meanwhile another program (a lanhub window) adds a chat to store.json.
  const other = new ChatNode({ dataDir: dir, name: 'Asha', port: 0, discoveryPort: false });
  assert.equal(await other.start(), undefined);
  other.sendText(`d:${b.n.me.id}`, 'written by lanhub');
  other.stop();
  later.reload();
  assert.ok(later.messages(`d:${b.n.me.id}`).some((m) => m.text === 'written by lanhub'));
  assert.equal(later.me.name, 'Asha in VS Code', 'the name stays');
  assert.ok(later.chats().length >= before);
});

test('cmd screen sharing commands call the existing share controls', async () => {
  const a = await makeNode('Asha');
  const b = await makeNode('Bhushan');
  await a.n.addByAddress('127.0.0.1', b.n.port);
  const calls: string[] = [];
  const sharing = {
    start: async (ids: string[]) => { calls.push(`start ${ids.join(',')}`); },
    stop: () => calls.push('stop'),
    allow: () => calls.push('allow'),
    watch: async (name: string) => { calls.push(`watch ${name}`); },
    list: () => [{ id: b.n.me.id, name: 'Bhushan', title: 'Screen' }],
  };
  const host = await makeHost(a.n, a.dir, undefined, sharing);
  const cli = connect(info(a.dir));
  await until(() => cli.screen.text.includes('(chat) C:\\work>'), 'prompt');
  cli.type('/share\r');
  await until(() => cli.screen.text.includes('screens shared with you'), 'share list');
  cli.type('/share start @Bhushan\r');
  await until(() => calls.some((x) => x.startsWith('start ')), 'start called');
  assert.equal(calls[0], `start ${b.n.me.id}`);
  cli.type('/watch Bhushan\r');
  await until(() => calls.includes('watch Bhushan'), 'watch called');
  cli.type('/share allow\r');
  await until(() => calls.includes('allow'), 'allow called');
  cli.type('/share stop\r');
  await until(() => calls.includes('stop'), 'stop called');
  cli.type('/exit\r');
  await until(() => cli.screen.closed && host.count === 0, 'closed');
});

test('/pin set masks entry and sends only the four digit PIN to the lock hook', async () => {
  const a = await makeNode('Asha');
  let saved = '';
  const host = await makeHost(a.n, a.dir, undefined, undefined, async (action, pin) => {
    assert.equal(action, 'set');
    saved = pin ?? '';
    return 'PIN set.';
  });
  const cli = connect(info(a.dir));
  await until(() => cli.screen.text.includes('(chat) C:\\work>'), 'prompt');
  cli.type('/pin set\r');
  await until(() => cli.screen.text.includes('PIN: '), 'pin prompt');
  // Two different PINs: nothing is saved.
  cli.type('1234\r');
  await until(() => cli.screen.text.includes('(PIN again)'), 'asks again');
  cli.type('9999\r');
  await until(() => cli.screen.text.includes('not the same'), 'mismatch');
  assert.equal(saved, '');
  // The same PIN twice: saved.
  cli.type('/pin set\r');
  cli.type('1234\r');
  cli.type('1234\r');
  await until(() => saved === '1234' && cli.screen.text.includes('PIN set.'), 'pin saved');
  assert.match(cli.screen.text, /\(PIN\) C:\\work>\*\*\*\*/);
  assert.doesNotMatch(cli.screen.text, /1234|9999/, 'the PIN never shows, not even while typing');
  cli.type('/exit\r');
  await until(() => cli.screen.closed && host.count === 0, 'closed');
});

test('/stream, /listen, /leave and /volume control the sound rooms', async () => {
  const a = await makeNode('Asha');
  const st: StreamState = { rooms: [{ id: 'r1', name: 'Bhushan', title: 'Lo-fi music', n: 2, listening: false }], volume: 80 };
  const calls: string[] = [];
  const stream: StreamControl = {
    state: () => st,
    start: async (title) => {
      calls.push(`start ${title}`);
      st.hosting = { title, starting: false, listeners: [] };
    },
    stop: () => {
      calls.push('stop');
      st.hosting = undefined;
    },
    join: async (id) => {
      calls.push(`join ${id}`);
      st.rooms[0].listening = true;
      st.listen = { id, name: 'Bhushan', title: 'Lo-fi music', state: 'on' };
    },
    leave: () => {
      calls.push('leave');
      st.listen = undefined;
    },
    setVolume: async (v) => {
      st.volume = v;
    },
  };
  const host = new TermHost(a.n, a.dir, { media: () => media, stream: () => stream, isLocked: () => false, unlock: async () => ({ ok: true }), changed: () => undefined });
  await host.start();
  hosts.push(host);
  const cli = connect(info(a.dir));
  await until(() => cli.screen.text.includes('(chat) C:\\work>'), 'prompt');

  cli.type('/stream\r');
  await until(() => cli.screen.text.includes('1. Lo-fi music'), 'rooms listed');
  cli.type('/listen 1\r');
  await until(() => cli.screen.text.includes('listening to "Lo-fi music"'), 'listening');
  assert.ok(calls.includes('join r1'));
  cli.type('/volume 40\r');
  await until(() => cli.screen.text.includes('volume 40'), 'volume');
  cli.type('/leave\r');
  await until(() => cli.screen.text.includes('stopped listening'), 'left');
  if (os.platform() === 'win32') {
    cli.type('/stream start my music\r');
    await until(() => cli.screen.text.includes('your room "my music" is open'), 'room open');
    assert.ok(calls.includes('start my music'));
    cli.type('/stream stop\r');
    await until(() => cli.screen.text.includes('your room is closed'), 'room closed');
  }
  host.notice('🎧 Vinay opened a sound room: "Gaana".');
  await until(() => cli.screen.text.includes('Vinay opened a sound room'), 'notice shown');
  cli.type('/exit\r');
  await until(() => cli.screen.closed, 'closed');
});

test('auto-lock: typing in a lanhub window counts as using LanHub; /settings changes the time', async () => {
  const a = await makeNode('Asha');
  let active = 0;
  let minutes = 5;
  const host = new TermHost(a.n, a.dir, {
    media: () => media,
    isLocked: () => false,
    unlock: async () => ({ ok: true }),
    changed: () => undefined,
    onActivity: () => active++,
    autoLock: { get: () => minutes, set: async (m) => void (minutes = m) },
  });
  await host.start();
  hosts.push(host);
  const cli = connect(info(a.dir));
  await until(() => cli.screen.text.includes('(chat) C:\\work>'), 'prompt');
  cli.type('/settings\r');
  await until(() => cli.screen.text.includes('Auto-lock: after 5 minutes'), 'auto-lock shown');
  assert.ok(active > 0, 'typing counted as activity');
  const n = /(\d+)\. Auto-lock/.exec(cli.screen.text)?.[1];
  cli.type(`${n}\r`);
  await until(() => cli.screen.text.includes('Never (only when'), 'choices shown');
  cli.type('1\r');
  await until(() => cli.screen.text.includes('auto-lock: off'), 'turned off');
  assert.equal(minutes, 0);
  cli.type('/exit\r');
  await until(() => cli.screen.closed, 'closed');
});

test('Streaming without VS Code: a room opened on one computer shows on the other', async () => {
  const a = await makeNode('Asha');
  const b = await makeNode('Bhushan');
  await a.n.addByAddress('127.0.0.1', b.n.port);
  await until(() => b.n.contacts().some((x) => x.name === 'Asha'), 'b knows a');
  const said: string[] = [];
  const s = new Streaming(b.n, tmp, {
    findElectron: async () => undefined,
    store: new FileState(path.join(b.dir, 'cli-state.json')),
    canShowNames: () => true,
    say: (text, kind) => said.push(`${kind}: ${text}`),
  });
  a.n.sendStreamRoom(true, 'Lo-fi music', 0);
  await until(() => s.state().rooms.length === 1, 'room seen');
  assert.equal(s.state().rooms[0].name, 'Asha');
  assert.ok(said.some((x) => x.startsWith('room: ') && x.includes('Lo-fi music')));
  await s.setVolume(30);
  assert.equal(s.state().volume, 30);
  a.n.sendStreamRoom(false, 'Lo-fi music', 0);
  await until(() => s.state().rooms.length === 0, 'room gone');
  s.dispose();
});

test('a wrong key is refused, and a locked LanHub asks for the PIN', async () => {
  const a = await makeNode('Asha');
  const host = await makeHost(a.n, a.dir, { pin: '1234' });

  const bad = connect(info(a.dir), 'x'.repeat(48));
  await until(() => bad.screen.closed, 'refused');
  assert.equal(bad.screen.text, '');

  const cli = connect(info(a.dir));
  await until(() => cli.screen.text.includes('PIN: '), 'asks PIN');
  assert.doesNotMatch(cli.screen.text, /Microsoft/);
  cli.type('1111\r');
  await until(() => cli.screen.text.includes('Wrong PIN'), 'wrong');
  assert.doesNotMatch(cli.screen.text, /1111/, 'digits are hidden');
  cli.type('1234\r');
  await until(() => cli.screen.text.includes('Microsoft Windows'), 'unlocked');

  // Locking closes it.
  host.closeAll('LanHub is locked.');
  await until(() => cli.screen.closed, 'closed on lock');
  assert.equal(cli.screen.bye, 'LanHub is locked.');

  host.stop();
  assert.equal(fs.existsSync(path.join(a.dir, CLI_FILE)), false, 'cli.json removed');
  assert.equal(runningIn(a.dir), undefined);
});

test('FileState: shared between two readers, and survives a restart', async () => {
  const file = path.join(tmp, 'media.json');
  const one = new FileState(file);
  const two = new FileState(file);
  assert.equal(one.exists, false);
  await one.update('lanChess.media.saved', [{ url: 'u1' }]);
  assert.deepEqual(two.get('lanChess.media.saved', []), [{ url: 'u1' }]);
  await new Promise((r) => setTimeout(r, 20));
  await two.update('k', 5);
  assert.equal(one.get('k', 0), 5);
  await one.update('k', undefined);
  assert.equal(new FileState(file).get('k', 7), 7);
});
