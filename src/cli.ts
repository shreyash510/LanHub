import * as fs from 'fs';
import * as net from 'net';
import * as os from 'os';
import * as path from 'path';
import * as tty from 'tty';
import { execFile, spawn } from 'child_process';
import { ensureElectron } from './electronRuntime';
import { FileState } from './fileState';
import { createMediaCore } from './media/core';
import { ChatNode, cleanName, DEFAULT_PORT } from './node';
import { PIN_KEY, PinLock, SecretStore } from './pinLock';
import { Streaming } from './stream';
import { CliSharing } from './cliSharing';
import { compareVersions, loadSharedSetupUpdate, loadSharedUpdate, saveSharedSetupUpdate, verifyUpdate } from './update';
import { TermCore } from './termCore';
import { CLI_FILE, CliInfo, PIN_FILE, PinAsk, readLines, send, TermHost, ToCli } from './termHost';

/**
 * lanhub: LanHub's cmd screen in any cmd window (type "lanhub").
 *
 * - LanHub already running (in VS Code, or in another lanhub window): connect to it, and it
 *   runs the screen (termHost.ts). Nothing runs twice.
 * - Not running: run LanHub right here, with the same chats (store.json), the same name and
 *   the same PIN. Other lanhub windows then connect to this one.
 *
 * Started by lanhub.cmd, which the extension writes (lanhub.ts). It runs VS Code's own Code.exe as
 * Node (ELECTRON_RUN_AS_NODE), so nothing else needs to be installed.
 */

const extDir = path.join(__dirname, '..');

function args() {
  const a = process.argv.slice(2);
  const get = (name: string) => {
    const i = a.indexOf(name);
    return i >= 0 ? a[i + 1] : undefined;
  };
  return {
    data: get('--data') ?? path.join(process.env.APPDATA ?? path.join(os.homedir(), 'AppData', 'Roaming'), 'Code', 'User', 'globalStorage', 'turbosoft.vscode-chess'),
    port: Number(get('--port')) || DEFAULT_PORT,
    help: a.includes('--help') || a.includes('/?'),
  };
}

/**
 * The keyboard. VS Code's Code.exe is a window program: in a cmd window its output is the screen, but its
 * normal input is not the keyboard. So open the window's keyboard (CONIN$) directly.
 */
function keyboard(): NodeJS.ReadStream & { setRawMode?: (on: boolean) => unknown } {
  if (process.stdin.isTTY || os.platform() !== 'win32') return process.stdin;
  try {
    const fd = fs.openSync('\\\\.\\CONIN$', 'r+');
    if (tty.isatty(fd)) return new tty.ReadStream(fd);
  } catch {
    /* no cmd window */
  }
  return process.stdin;
}

const stdin = keyboard();
const stdout = process.stdout;

function rawOn() {
  stdin.setRawMode?.(true);
  stdin.setEncoding('utf8');
  stdin.resume();
}

function quit(text?: string, code = 0) {
  try {
    stdin.setRawMode?.(false);
  } catch {
    /* already gone */
  }
  stdout.write('\x1b[0m' + (text ? `\r\n${text}\r\n` : '\r\n'));
  process.exit(code);
}

// ── Connect to LanHub that is already running ──

function readInfo(dataDir: string): CliInfo | undefined {
  try {
    const i = JSON.parse(fs.readFileSync(path.join(dataDir, CLI_FILE), 'utf8')) as CliInfo;
    return typeof i.pipe === 'string' && typeof i.key === 'string' ? i : undefined;
  } catch {
    return undefined;
  }
}

/** Resolves false if nothing answers (LanHub is not running). Otherwise it never resolves: lanhub runs until it quits. */
function attach(info: CliInfo): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = net.connect(info.pipe);
    let up = false;
    socket.once('error', () => {
      if (!up) resolve(false);
    });
    socket.setTimeout(3000, () => {
      if (!up) socket.destroy();
    });
    socket.once('connect', () => {
      up = true;
      socket.setTimeout(0);
      // An older LanHub runs (VS Code not reloaded yet): it would draw its old screen (it opened the first
      // chat, so a typed "cls" went to a group). Don't join it; say what to do.
      const older = olderHostNote(info, myVersion());
      if (older) {
        socket.destroy();
        quit(older, 1);
        return;
      }
      send(socket, { t: 'hello', key: info.key, cols: stdout.columns, cwd: process.cwd() });
      rawOn();
      stdin.on('data', (d: string) => send(socket, { t: 'in', d }));
      stdout.on('resize', () => send(socket, { t: 'cols', n: stdout.columns }));
      let byeText: string | undefined;
      readLines(socket, (m) => {
        const msg = m as ToCli;
        if (msg?.t === 'out' && typeof msg.d === 'string') stdout.write(msg.d);
        else if (msg?.t === 'bye') byeText = typeof msg.text === 'string' ? msg.text : undefined;
      });
      socket.on('close', () => quit(byeText));
    });
  });
}

// ── Run LanHub here ──

/** The PIN that VS Code keeps a copy of (pin.json); lanhub only reads it. */
function pinSecrets(dataDir: string): SecretStore {
  const file = path.join(dataDir, PIN_FILE);
  return {
    get: async (key) => {
      if (key !== PIN_KEY) return undefined;
      try {
        const v = (JSON.parse(fs.readFileSync(file, 'utf8')) as { pin?: unknown }).pin;
        return typeof v === 'string' ? v : undefined;
      } catch {
        return undefined;
      }
    },
    store: async (_key, pin) => fs.writeFileSync(file, JSON.stringify({ pin })),
    delete: async () => { fs.rmSync(file, { force: true }); },
  };
}

async function getFile(chat: ChatNode, dataDir: string, file: import('./node').FileRef, open: boolean) {
  const dir = path.join(dataDir, 'received');
  await fs.promises.mkdir(dir, { recursive: true });
  const safe = path.basename(file.name).replace(/[<>:"/\\|?*\x00-\x1f]/g, '_');
  const target = path.join(dir, `${Date.now()}-${safe}`);
  await chat.downloadFile(file, target);
  if (open) execFile('explorer.exe', [target], { windowsHide: true });
  return `saved ${target}${open ? ' (opened)' : ''}`;
}

function myName(dataDir: string): string {
  try {
    const s = JSON.parse(fs.readFileSync(path.join(dataDir, 'store.json'), 'utf8')) as { me?: { name?: unknown } };
    if (typeof s.me?.name === 'string' && s.me.name.trim()) return cleanName(s.me.name);
  } catch {
    /* first time */
  }
  return cleanName(os.userInfo().username);
}

/** This lanhub's own version (from its package.json). */
function myVersion(): string {
  try {
    return String(JSON.parse(fs.readFileSync(path.join(extDir, 'package.json'), 'utf8')).version);
  } catch {
    return '0.0.0';
  }
}

/**
 * lanhub joins the LanHub that already runs, and that one draws the screen. When it is an older VS Code
 * extension, the window shows the old behaviour and misses new commands: say so, instead of looking broken.
 */
function olderHostNote(info: CliInfo, mine: string): string | undefined {
  if (info.v && compareVersions(info.v, mine) >= 0) return undefined;
  const theirs = info.v ?? 'an older version';
  return info.kind === 'lanhub'
    ? `Another lanhub window runs LanHub ${theirs}, older than this lanhub (${mine}).\r\nType /exit in that window, then type lanhub again.`
    : `VS Code runs LanHub ${theirs}, older than this lanhub (${mine}).\r\nIn VS Code: install the new LanHub (.vsix) and Reload Window (or close VS Code), then type lanhub again.`;
}

async function standalone(dataDir: string, port: number) {
  const version = myVersion();
  const chat = new ChatNode({ dataDir, name: myName(dataDir), port, discoveryPort: port + 1, version });
  const error = await chat.start();
  if (error) {
    return quit(
      /already open|EADDRINUSE/.test(error)
        ? 'LanHub is already running on this computer (in VS Code or another lanhub), but lanhub cannot reach it.\r\n' +
            'Update LanHub in VS Code and Reload Window, or close the other one, then type lanhub again.'
        : error,
      1
    );
  }

  // Colleagues get updates from this computer also while only lanhub runs (the same signed copy VS Code shares).
  const shared = loadSharedUpdate(dataDir);
  if (shared && compareVersions(shared.version, version) >= 0) chat.setShare(shared);
  const vscodeStore = path.join(process.env.APPDATA ?? path.join(os.homedir(), 'AppData', 'Roaming'), 'Code', 'User', 'globalStorage', 'turbosoft.vscode-chess');
  const setupShared = loadSharedSetupUpdate(dataDir) ?? loadSharedSetupUpdate(vscodeStore);
  if (setupShared && compareVersions(setupShared.version, version) >= 0) chat.setSetupShare(setupShared);

  const cliState = new FileState(path.join(dataDir, 'cli-state.json'));
  const lock = new PinLock(pinSecrets(dataDir), cliState);
  await lock.init();

  let core: TermCore | undefined;
  let host: TermHost;
  const updateFromColleague = async () => {
    const offer = chat.setupUpdateOffers()[0];
    if (!offer) return `no newer signed setup is available (you have ${version}).`;
    const tmp = path.join(dataDir, `setup-update-${Date.now()}.ps1`);
    try {
      const meta = await chat.fetchSetupUpdate(offer.id, tmp, (done, total) => core?.notice(`downloading setup: ${Math.floor(done * 100 / Math.max(1, total))}%`));
      const bytes = await fs.promises.readFile(tmp);
      if (!verifyUpdate(bytes, meta) || compareVersions(meta.version, version) <= 0 || meta.version !== offer.version) throw new Error('signature or version check failed');
      saveSharedSetupUpdate(dataDir, bytes, meta);
      const saved = loadSharedSetupUpdate(dataDir);
      if (saved) chat.setSetupShare(saved);
      stdin.setRawMode?.(false);
      const child = spawn('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', tmp], { stdio: 'inherit', windowsHide: false });
      const code = await new Promise<number>((resolve, reject) => { child.once('error', reject); child.once('exit', (n) => resolve(n ?? 1)); });
      rawOn();
      if (code !== 0) throw new Error(`setup exited with code ${code}`);
      return `LanHub ${meta.version} installed. Open a new cmd window and type lanhub.`;
    } finally {
      stdin.setRawMode?.(true);
      await fs.promises.rm(tmp, { force: true }).catch(() => undefined);
    }
  };
  let electronNote = 0;
  /** Electron for the player and for Streaming: the same copy as in VS Code (downloaded once if needed). */
  const findElectron = async () => {
    try {
      return await ensureElectron(
        extDir,
        path.join(dataDir, 'electron'),
        (message, percent) => {
          // The first time only: the player is downloaded once.
          if (Date.now() - electronNote > 3000) {
            electronNote = Date.now();
            core?.notice(`setting up the player (one time): ${message}${percent !== undefined ? ` ${Math.round(percent)}%` : ''}`);
          }
        },
        [path.join(path.dirname(dataDir), 'turbosoft.vscode-media')]
      );
    } catch (e) {
      core?.notice(`could not set up the player (${(e as Error).message}). Check the internet connection.`);
      return undefined;
    }
  };
  const media = createMediaCore({
    extensionPath: extDir,
    store: new FileState(path.join(dataDir, 'media.json')),
    findElectron,
    log: { append: () => undefined, appendLine: () => undefined },
    isLocked: () => !lock.isUnlocked(),
    onError: (message) => core?.notice(message),
  });

  // Streaming: sound rooms, the same as in VS Code's Media section.
  const streaming = new Streaming(chat, extDir, {
    findElectron,
    store: cliState,
    canShowNames: () => lock.isUnlocked(),
    say: (text, kind) => {
      const line = kind === 'room' ? `${text}  Type /listen to hear it.` : text;
      core?.notice(line);
      host.notice(line);
    },
  });

  const screenSharing = new CliSharing(chat, extDir, dataDir, (line) => {
    core?.notice(line);
    host?.notice(line);
  });

  // Other lanhub windows connect to this one.
  host = new TermHost(chat, dataDir, {
    media: () => media.text,
    stream: () => streaming,
    sharing: screenSharing,
    pin: async (action, value) => {
      if (action === 'off') { await lock.removePin(); return 'PIN removed.'; }
      if (!value) return 'use /pin set <4 digits> here; the PIN is stored as a salted hash.';
      await lock.setPin(value);
      return 'PIN set.';
    },
    notify: async (on) => { await cliState.update('cli.notify', on); },
    notifyOn: () => cliState.get<boolean>('cli.notify', true),
    getFile: (file, open) => getFile(chat, dataDir, file, open),
    isLocked: () => !lock.isUnlocked(),
    unlock: (pin) => lock.unlock(pin),
    changed: () => undefined,
  });
  await host.start('lanhub');

  let closing = false;
  const close = (text?: string) => {
    if (closing) return;
    closing = true;
    core?.end();
    host.stop();
    streaming.dispose();
    screenSharing.dispose();
    media.dispose();
    chat.stop();
    // Let "gone" reach the network before leaving.
    setTimeout(() => quit(text), 200);
  };
  process.on('SIGHUP', () => close()); // the window was closed
  process.on('SIGBREAK', () => close());

  let timer: NodeJS.Timeout | undefined;
  const update = () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (core && core.mode === 'chat' && core.key) chat.markRead(core.key);
      core?.refresh();
      host.refresh();
    }, 60);
  };
  chat.on('changed', update);
  const mentionedUpdates = new Set<string>();
  chat.on('changed', () => {
    const offer = chat.setupUpdateOffers()[0];
    if (offer && !mentionedUpdates.has(offer.version)) {
      mentionedUpdates.add(offer.version);
      core?.notice(`LanHub ${offer.version} is available from ${offer.name}. Type /update to verify and install.`);
    }
  });

  const begin = () => {
    core = new TermCore(chat, () => media.text, {
      write: (s) => stdout.write(s),
      cwdPath: () => process.cwd(),
      exit: () => close(),
      clearFirst: true,
      stream: () => streaming,
      sharing: screenSharing,
      pin: async (action, value) => {
        if (action === 'off') { await lock.removePin(); return 'PIN removed.'; }
        if (!value) return 'use /pin set <4 digits> here; the PIN is stored as a salted hash.';
        await lock.setPin(value);
        return 'PIN set.';
      },
      notify: async (on) => { await cliState.update('cli.notify', on); },
    notifyOn: () => cliState.get<boolean>('cli.notify', true),
      getFile: (file, open) => getFile(chat, dataDir, file, open),
      update: updateFromColleague,
    });
    core.setColumns(stdout.columns || 80);
    stdout.on('resize', () => core?.setColumns(stdout.columns || 80));
    core.begin(undefined);
  };

  rawOn();
  if (lock.isUnlocked()) {
    begin();
    stdin.on('data', (d: string) => core?.input(d));
  } else {
    stdout.write('\x1b[2J\x1b[3J\x1b[H');
    const ask = new PinAsk((s) => stdout.write(s), (pin) => lock.unlock(pin), begin, () => close());
    ask.start();
    stdin.on('data', (d: string) => (core ? core.input(d) : ask.input(d)));
  }
}

async function main() {
  const a = args();
  if (a.help) {
    stdout.write('lanhub: LanHub chat in this window. Type /help inside for the commands, /exit to close.\n');
    return;
  }
  if (!stdin.isTTY || !stdout.isTTY) {
    process.stderr.write('lanhub needs a cmd or terminal window.\n');
    process.exitCode = 1;
    return;
  }
  const info = readInfo(a.data);
  if (info && (await attach(info))) return;
  await standalone(a.data, a.port);
}

void main().catch((e) => quit(`lanhub: ${(e as Error).message}`, 1));
