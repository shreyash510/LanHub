import * as fs from 'fs';
import { execFile } from 'child_process';
import * as net from 'net';
import * as os from 'os';
import * as path from 'path';
import { randomBytes, timingSafeEqual } from 'crypto';
import type { MediaText } from './media/core';
import type { ChatNode } from './node';
import type { FileRef } from './node';
import type { UnlockResult } from './pinLock';
import type { StreamControl } from './stream';
import { TermCore } from './termCore';

/**
 * The lanhub command (cli.ts) in any cmd window. When LanHub is already running in VS Code, lanhub
 * does not start a second LanHub: it connects to this one through a local pipe and VS Code runs
 * its cmd screen (TermCore). When VS Code is not running, lanhub runs LanHub by itself.
 *
 * The pipe and a secret key are written to cli.json in LanHub's folder (only this Windows user can
 * read it), so other programs or users cannot connect. Messages on the pipe are JSON, one per line:
 *   lanhub → VS Code: {t:'hello', key, cols, cwd} · {t:'in', d} (keys typed) · {t:'cols', n}
 *   VS Code → lanhub: {t:'out', d} (text for the screen) · {t:'bye', text?}
 */

export const CLI_FILE = 'cli.json';
/** The PIN, as a salted hash, for lanhub when VS Code is not running (pinLock.ts). */
export const PIN_FILE = 'pin.json';

export interface CliInfo {
  pipe: string;
  key: string;
  pid: number;
  /** Where LanHub runs: in VS Code, or in a lanhub window. */
  kind?: 'vscode' | 'lanhub';
  /** The LanHub version that runs the screen (missing before 0.20.16). lanhub warns when it is older than itself. */
  v?: string;
}

/** Who runs LanHub on this computer now (from cli.json), if it is still running. */
export function runningIn(dataDir: string): CliInfo['kind'] | undefined {
  try {
    const info = JSON.parse(fs.readFileSync(path.join(dataDir, CLI_FILE), 'utf8')) as CliInfo;
    process.kill(info.pid, 0); // throws if that program is gone
    return info.kind ?? 'vscode';
  } catch {
    return undefined;
  }
}

export type ToHost = { t: 'hello'; key: string; cols?: number; cwd?: string } | { t: 'in'; d: string } | { t: 'cols'; n: number };
export type ToCli = { t: 'out'; d: string } | { t: 'bye'; text?: string };

const MAX_LINE = 256 * 1024;

/** Reads lines of JSON from a socket. */
export function readLines(socket: net.Socket, onMessage: (m: unknown) => void) {
  let buf = '';
  socket.setEncoding('utf8');
  socket.on('data', (d: string) => {
    buf += d;
    if (buf.length > MAX_LINE && !buf.includes('\n')) {
      socket.destroy();
      return;
    }
    let i: number;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i);
      buf = buf.slice(i + 1);
      if (!line.trim()) continue;
      try {
        onMessage(JSON.parse(line));
      } catch {
        socket.destroy();
        return;
      }
    }
  });
}

export const send = (socket: net.Socket, m: ToHost | ToCli) => {
  if (!socket.destroyed) socket.write(JSON.stringify(m) + '\n');
};

/** "LanHub is locked. PIN: ****": four digits, hidden. */
export class PinAsk {
  private buf = '';
  private busy = false;

  constructor(
    private readonly write: (s: string) => void,
    private readonly unlock: (pin: string) => Promise<UnlockResult>,
    private readonly done: () => void,
    private readonly cancel: () => void
  ) {}

  start() {
    this.write('LanHub is locked.\r\nPIN: ');
  }

  input(data: string) {
    if (this.busy) return;
    for (const ch of data) {
      if (ch === '\x03' || ch === '\x1b') return this.cancel();
      if (ch === '\r') return void this.check();
      if ((ch === '\x7f' || ch === '\b') && this.buf) {
        this.buf = this.buf.slice(0, -1);
        this.write('\b \b');
      } else if (/^\d$/.test(ch) && this.buf.length < 4) {
        this.buf += ch;
        this.write('*');
      }
    }
  }

  private async check() {
    const pin = this.buf;
    this.buf = '';
    this.busy = true;
    const r = await this.unlock(pin);
    this.busy = false;
    if (r.ok) {
      this.write('\r\n');
      return this.done();
    }
    const why =
      r.retryAfterMs > 0
        ? `Too many wrong tries. Wait ${Math.ceil(r.retryAfterMs / 1000)} seconds.`
        : `Wrong PIN.${r.attemptsLeft !== undefined ? ` ${r.attemptsLeft} tries left.` : ''}`;
    this.write(`\r\n${why}\r\nPIN: `);
  }
}

export interface TermHostHooks {
  media: () => MediaText;
  /** Streaming (sound rooms). */
  stream?: () => StreamControl | undefined;
  pin?: (action: 'set' | 'off', pin?: string) => Promise<string>;
  notify?: (on: boolean) => Promise<void>;
  notifyOn?: () => boolean;
  getFile?: (file: FileRef, open: boolean) => Promise<string>;
  sharing?: { start(ids: string[]): Promise<void>; stop(): void; allow(): void; watch(name: string): Promise<void>; list(): { id: string; name: string; title: string }[] };
  update?: () => Promise<string>;
  isLocked: () => boolean;
  unlock: (pin: string) => Promise<UnlockResult>;
  /** A lanhub window came or went. */
  changed: () => void;
}

interface Client {
  socket: net.Socket;
  core?: TermCore;
  pin?: PinAsk;
}

/** VS Code's side: runs a cmd screen for every lanhub window that connects. */
export class TermHost {
  private server?: net.Server;
  private readonly clients = new Set<Client>();
  private readonly key = randomBytes(24).toString('hex');
  private pipe = '';

  constructor(
    private readonly chat: ChatNode,
    private readonly dataDir: string,
    private readonly hooks: TermHostHooks
  ) {}

  /** How many lanhub windows are open. */
  get count() {
    let n = 0;
    for (const c of this.clients) if (c.core) n++;
    return n;
  }

  /** Start listening and write cli.json. */
  start(kind: CliInfo['kind'] = 'vscode'): Promise<void> {
    const id = randomBytes(8).toString('hex');
    this.pipe = os.platform() === 'win32' ? `\\\\.\\pipe\\lanchess-${id}` : path.join(os.tmpdir(), `lanchess-${id}.sock`);
    return new Promise((resolve) => {
      const server = net.createServer((s) => this.attach(s));
      server.once('error', () => resolve()); // no lanhub then; the rest works
      server.listen(this.pipe, () => {
        this.server = server;
        try {
          fs.mkdirSync(this.dataDir, { recursive: true });
          const info: CliInfo = { pipe: this.pipe, key: this.key, pid: process.pid, kind, v: this.chat.version };
          fs.writeFileSync(path.join(this.dataDir, CLI_FILE), JSON.stringify(info), { mode: 0o600 });
        } catch {
          // lanhub will then start LanHub by itself, find the port taken, and say so
        }
        resolve();
      });
    });
  }

  stop() {
    this.closeAll('LanHub in VS Code was closed.');
    this.server?.close();
    this.server = undefined;
    try {
      const file = path.join(this.dataDir, CLI_FILE);
      const info = JSON.parse(fs.readFileSync(file, 'utf8')) as CliInfo;
      if (info.pipe === this.pipe) fs.unlinkSync(file);
    } catch {
      /* gone already */
    }
  }

  /** Close every lanhub window (for example: LanHub locked). */
  closeAll(text?: string) {
    for (const c of [...this.clients]) this.bye(c, text);
  }

  /** A short line for every lanhub window (like "X opened a sound room"). */
  notice(text: string) {
    for (const c of this.clients) c.core?.notice(text);
  }

  /** New messages: show them, and mark the chat as read where it is open in chat mode. */
  refresh() {
    for (const c of this.clients) {
      if (!c.core) continue;
      if (c.core.mode === 'chat' && c.core.key) this.chat.markRead(c.core.key);
      c.core.refresh();
    }
  }

  private attach(socket: net.Socket) {
    const client: Client = { socket };
    let hello = false;
    const timer = setTimeout(() => socket.destroy(), 5000);
    const out = (d: string) => send(socket, { t: 'out', d });
    readLines(socket, (m) => {
      const msg = m as ToHost;
      if (!hello) {
        clearTimeout(timer);
        if (msg?.t !== 'hello' || typeof msg.key !== 'string' || !sameKey(msg.key, this.key)) return socket.destroy();
        hello = true;
        this.clients.add(client);
        const begin = () => {
          client.pin = undefined;
          client.core = new TermCore(this.chat, this.hooks.media, {
            write: out,
            cwdPath: () => (typeof msg.cwd === 'string' && msg.cwd.length < 500 ? msg.cwd : os.homedir()),
            exit: () => this.bye(client),
            clearFirst: true,
            stream: this.hooks.stream,
            pin: this.hooks.pin,
            notify: this.hooks.notify,
            notifyOn: this.hooks.notifyOn,
            getFile: this.hooks.getFile,
            sharing: this.hooks.sharing,
            update: this.hooks.update,
          });
          if (typeof msg.cols === 'number') client.core.setColumns(msg.cols);
          client.core.begin(undefined);
          this.hooks.changed();
        };
        if (this.hooks.isLocked()) {
          out('\x1b[2J\x1b[3J\x1b[H');
          client.pin = new PinAsk(out, this.hooks.unlock, begin, () => this.bye(client));
          client.pin.start();
        } else begin();
        return;
      }
      if (msg?.t === 'in' && typeof msg.d === 'string') {
        if (client.pin) client.pin.input(msg.d);
        else client.core?.input(msg.d);
      } else if (msg?.t === 'cols' && typeof msg.n === 'number') client.core?.setColumns(msg.n);
    });
    const gone = () => {
      clearTimeout(timer);
      if (!this.clients.delete(client)) return;
      client.core?.end();
      if (client.core) this.hooks.changed();
    };
    socket.on('close', gone);
    socket.on('error', () => socket.destroy());
  }

  private bye(c: Client, text?: string) {
    send(c.socket, { t: 'bye', text });
    c.socket.end();
    // 'close' does the rest; make sure it comes.
    setTimeout(() => c.socket.destroy(), 1000).unref();
  }
}

function sameKey(a: string, b: string) {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}
