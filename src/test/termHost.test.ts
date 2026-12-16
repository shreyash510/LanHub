import { test, before, after } from 'node:test';
import * as assert from 'node:assert/strict';
import * as fs from 'fs';
import * as net from 'net';
import * as os from 'os';
import * as path from 'path';
import { ChatNode, Msg, timing } from '../node';
import type { MediaText } from '../media/core';
import { CLI_FILE, CliInfo, readLines, runningIn, send, TermHost, ToCli } from '../termHost';
import { FileState } from '../fileState';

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

async function makeHost(n: ChatNode, dir: string, locked?: { pin: string }) {
  let isLocked = !!locked;
  const host = new TermHost(n, dir, {
    media: () => media,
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

/** A vschat window, as cli.ts connects. */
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

test('vschat connects to the running LAN Chess, chats and uses the / commands', async () => {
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

test('a wrong key is refused, and a locked LAN Chess asks for the PIN', async () => {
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
  host.closeAll('LAN Chess is locked.');
  await until(() => cli.screen.closed, 'closed on lock');
  assert.equal(cli.screen.bye, 'LAN Chess is locked.');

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
