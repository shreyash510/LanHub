import * as fs from 'fs';
import * as net from 'net';
import * as os from 'os';
import * as path from 'path';
import * as tty from 'tty';
import { execFile, spawn } from 'child_process';
import { ensureElectron } from './electronRuntime';
import { FileState } from './fileState';
import { createMediaCore } from './media/core';
import { ChatNode, cleanName, DEFAULT_PORT, humanSize } from './node';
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

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** How joining went: none (nothing answers) · closing (the LanHub it joined closed) · moved (that LanHub moves to VS Code). */
type Joined = 'none' | 'closing' | 'moved';

/**
 * Join the LanHub that runs (in VS Code or another lanhub window); it draws this window's screen.
 * Resolves 'none' at once if nothing answers. Otherwise it resolves when that LanHub goes away, so this window
 * can take over or join the next one (it quits when the person typed /exit or LanHub was locked).
 */
function attach(info: CliInfo, opts: { quiet?: boolean; note?: string } = {}): Promise<Joined> {
  return new Promise((resolve) => {
    const socket = net.connect(info.pipe);
    let up = false;
    socket.once('error', () => {
      if (!up) resolve('none');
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
      send(socket, { t: 'hello', key: info.key, cols: stdout.columns, cwd: process.cwd(), quiet: opts.quiet, note: opts.note });
      rawOn();
      const onData = (d: string) => send(socket, { t: 'in', d });
      const onResize = () => send(socket, { t: 'cols', n: stdout.columns });
      stdin.on('data', onData);
      stdout.on('resize', onResize);
      let bye: { text?: string; reason?: string } | undefined;
      readLines(socket, (m) => {
        const msg = m as ToCli;
        if (msg?.t === 'out' && typeof msg.d === 'string') stdout.write(msg.d);
        else if (msg?.t === 'bye') bye = { text: typeof msg.text === 'string' ? msg.text : undefined, reason: msg.reason };
      });
      socket.on('close', () => {
        stdin.removeListener('data', onData);
        stdout.removeListener('resize', onResize);
        // The person typed /exit, or LanHub was locked: this window closes.
        // (An older LanHub sends no reason: no text meant /exit.)
        const reason = bye?.reason ?? (bye && !/was closed/.test(bye.text ?? '') ? 'exit' : undefined);
        if (reason === 'exit' || reason === 'locked') return quit(bye?.text);
        // VS Code was closed (or went away): take over. Moved: join VS Code once it runs.
        resolve(reason === 'moved' ? 'moved' : 'closing');
      });
    });
  });
}

/** Closing the cmd window: whatever runs now cleans up (set by standalone). */
let onWindowClose: (() => void) | undefined;

const MOVED_NOTE = 'LanHub moved to VS Code: this window is connected to it now.';
const CLOSED_NOTE = 'LanHub in VS Code was closed: this window keeps working.';

/**
 * Join the running LanHub, or run it here. It goes on when things change: VS Code closes (this window takes
 * over, or joins the window that did), or VS Code starts while this window runs LanHub (it moves to VS Code,
 * and this window joins it). So whichever is opened, LanHub works there.
 */
async function run(dataDir: string, port: number) {
  let quiet = false;
  let note: string | undefined;
  /** Until this time, only VS Code is joined (it is taking LanHub over). */
  let waitForVsCode = 0;
  for (let tries = 0; tries < 80; tries++) {
    const info = readInfo(dataDir);
    const waiting = Date.now() < waitForVsCode;
    if (info && (!waiting || info.kind === 'vscode')) {
      const r = await attach(info, { quiet, note });
      if (r !== 'none') {
        quiet = true;
        tries = 0;
        note = r === 'moved' ? MOVED_NOTE : CLOSED_NOTE;
        waitForVsCode = r === 'moved' ? Date.now() + 15_000 : 0;
        continue;
      }
    }
    if (waiting) {
      await sleep(250);
      continue;
    }
    const s = await standalone(dataDir, port, { quiet, note });
    if (s === 'busy') {
      // Another window (or VS Code) just took the port: join it in a moment.
      await sleep(400);
      continue;
    }
    // VS Code took LanHub over: join it.
    quiet = true;
    tries = 0;
    note = MOVED_NOTE;
    waitForVsCode = Date.now() + 15_000;
  }
  quit('LanHub is already running on this computer, but this window cannot reach it.\r\nClose the other one, then type lanhub again.', 1);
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

/**
 * Run LanHub in this window. Resolves 'busy' at once when LanHub runs elsewhere already (the port is taken), and
 * 'moved' when VS Code took it over (this window then joins VS Code). /exit and closing the window quit.
 */
async function standalone(dataDir: string, port: number, opts: { quiet?: boolean; note?: string } = {}): Promise<'busy' | 'moved'> {
  const version = myVersion();
  const chat = new ChatNode({ dataDir, name: myName(dataDir), port, discoveryPort: port + 1, version });
  const error = await chat.start();
  if (error) {
    if (/already open|EADDRINUSE/.test(error)) return 'busy';
    quit(error, 1);
    return 'busy';
  }
  let moved: (r: 'moved') => void = () => undefined;
  const done = new Promise<'moved'>((r) => (moved = r));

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
    handover: () => handOver(),
  });
  await host.start('lanhub');

  let closing = false;
  /** Stop everything here: LanHub saves, says goodbye on the network and frees the port. */
  const shutDown = (reason: 'closing' | 'moved') => {
    closing = true;
    clearTimeout(timer);
    core?.end();
    host.stop(reason);
    streaming.dispose();
    screenSharing.dispose();
    media.dispose();
    chat.stop();
    stdin.removeListener('data', onData);
    stdout.removeListener('resize', onResize);
  };
  const close = (text?: string) => {
    if (closing) return;
    shutDown('closing');
    // Let "gone" reach the network before leaving.
    setTimeout(() => quit(text), 200);
  };
  /** VS Code is starting: hand LanHub over (the music and sound rooms stop), then join VS Code. */
  const handOver = async () => {
    if (closing) return;
    core?.notice('VS Code is opening LanHub: it moves there, and this window stays connected...');
    shutDown('moved');
    await sleep(150);
    moved('moved');
  };
  onWindowClose = () => close(); // the cmd window was closed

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
  // Someone sent a file or folder straight here: say what it was and where it landed.
  chat.on('drop', (from, name, dir, files, bytes) => {
    const what = files > 1 ? `${name} (${files} files, ${humanSize(bytes)})` : `${name} (${humanSize(bytes)})`;
    const line = `${chat.nameOf(from)} sent ${what}  ·  saved in ${dir}`;
    core?.notice(line);
    host?.notice(line);
  });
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
      clearFirst: !opts.quiet,
      quietStart: !!opts.quiet,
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
    core.begin(undefined);
    if (opts.note) core.notice(opts.note);
  };
  const onResize = () => core?.setColumns(stdout.columns || 80);
  stdout.on('resize', onResize);

  rawOn();
  let ask: PinAsk | undefined;
  const onData = (d: string) => (core ? core.input(d) : ask?.input(d));
  stdin.on('data', onData);
  if (lock.isUnlocked()) begin();
  else {
    if (!opts.quiet) stdout.write('\x1b[2J\x1b[3J\x1b[H');
    ask = new PinAsk((s) => stdout.write(s), (pin) => lock.unlock(pin), begin, () => close());
    ask.start();
  }
  return done;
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
  // Closing the cmd window: LanHub (if it runs here) saves and says goodbye first.
  const windowClosed = () => (onWindowClose ? onWindowClose() : quit());
  process.on('SIGHUP', windowClosed);
  process.on('SIGBREAK', windowClosed);
  await run(a.data, a.port);
}

void main().catch((e) => quit(`lanhub: ${(e as Error).message}`, 1));
