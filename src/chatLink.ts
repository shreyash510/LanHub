import * as net from 'net';
import * as os from 'os';
import * as fs from 'fs';
import * as path from 'path';
import { randomBytes, randomInt } from 'crypto';
import { EventEmitter } from 'events';

/**
 * Group chat between computers on the same network.
 *
 * One computer hosts the "room": it opens a TCP port and shows a 4-digit code.
 * Others join with the host's IP address and that code. Every message goes to
 * the host, which numbers it and sends it to everyone (the sender included).
 *
 * The connection is kept alive: both sides send a small "ping" every few
 * seconds. If a guest loses the connection it keeps trying to come back, and
 * the host sends it the messages it missed. The chat only ends when someone
 * clicks Leave (or the host stops the room).
 *
 * Files: the sender sends the file to the host in pieces. The host keeps it in
 * its files folder and sends everyone a chat message with a file card. Anyone
 * can then ask the host for the file and save it.
 *
 * Messages are JSON, one per line. This file has no VS Code imports, so it can
 * be tested with plain Node.
 */

export const PROTOCOL = 'lanchess/3';
export const MAX_TEXT = 2000;
export const MAX_NAME = 40;
export const MAX_MEMBERS = 20;
export const MAX_FILE = 25 * 1024 * 1024;
const MAX_LOG = 300;
const CHUNK = 48 * 1024;
const MAX_LINE = 256 * 1024;
const HELLO_TIMEOUT_MS = 10_000;
const CONNECT_TIMEOUT_MS = 8_000;

/** Timings; tests make them shorter. */
export const timing = {
  pingEveryMs: 3_000,
  deadAfterMs: 10_000,
  /** A reconnecting guest is refused as "already here" if its old connection was heard from this recently. */
  dupWindowMs: 6_000,
  retryDelaysMs: [1_000, 2_000, 3_000, 5_000],
  giveUpAfterMs: 5 * 60_000,
};

export interface Member {
  id: string;
  name: string;
  host: boolean;
}

export interface SharedFile {
  id: string;
  name: string;
  size: number;
}

export interface ChatMessage {
  seq: number;
  from: string;
  name: string;
  text: string;
  time: number;
  file?: SharedFile;
}

/** Called while a file goes up or down: bytes done so far, and the total. */
export type Progress = (done: number, total: number) => void;

export type LinkState =
  | { kind: 'idle' }
  | { kind: 'joining'; host: string }
  | {
      kind: 'room';
      role: 'host' | 'guest';
      myId: string;
      members: Member[];
      /** false while a guest is reconnecting. */
      online: boolean;
      /** What to tell people so they can join (host IP address(es) and code). */
      invite?: { code: string; port: number; addresses: string[] };
      /** Guest only: the host's address. */
      hostAddr?: string;
    };

/** What is saved so the chat can come back after VS Code restarts. */
export type Session =
  | { role: 'host'; code: string; epoch: string; log: ChatMessage[] }
  | { role: 'guest'; host: string; port: number; code: string; id: string; epoch: string; lastSeq: number };

type DenyCode = 'version' | 'code' | 'full' | 'dup';

type Wire =
  // guest -> host
  | { t: 'hello'; p: string; name: string; code: string; id: string; epoch?: string; since?: number }
  | { t: 'say'; text: string }
  | { t: 'rename'; name: string }
  | { t: 'bye' }
  | { t: 'fput'; fid: string; name: string; size: number }
  | { t: 'fpart'; fid: string; data: string }
  | { t: 'fend'; fid: string }
  | { t: 'fget'; id: string }
  // host -> guest (files)
  | { t: 'fok'; fid: string }
  | { t: 'fdata'; id: string; data: string }
  | { t: 'fdone'; id: string }
  | { t: 'ferr'; fid?: string; id?: string; reason: string }
  // host -> guest
  | { t: 'welcome'; you: Member; members: Member[]; epoch: string; seq: number; history: ChatMessage[] }
  | { t: 'deny'; code: DenyCode; reason: string }
  | { t: 'msg'; m: ChatMessage }
  | { t: 'members'; members: Member[] }
  | { t: 'note'; text: string }
  | { t: 'end' }
  // both
  | { t: 'ping' };

export interface ChatLinkEvents {
  state: [LinkState];
  /** A chat message (yours too, once the host has it). */
  message: [m: ChatMessage, mine: boolean];
  /** Something to show the user (joined, left, errors). */
  notice: [text: string];
  /**
   * The chat is over. `forget` is true when the saved session should be
   * deleted; false when another VS Code window is already using it.
   */
  closed: [forget: boolean];
}

/** IPv4 addresses of this computer that others on the network can reach. */
export function localAddresses(): string[] {
  const out: string[] = [];
  for (const list of Object.values(os.networkInterfaces())) {
    for (const a of list ?? []) {
      if (a.family === 'IPv4' && !a.internal) out.push(a.address);
    }
  }
  return out;
}

export function cleanName(name: unknown): string {
  const s = typeof name === 'string' ? name.replace(/\s+/g, ' ').trim() : '';
  return s.slice(0, MAX_NAME) || 'Player';
}

export function cleanText(text: unknown): string {
  return typeof text === 'string' ? text.trim().slice(0, MAX_TEXT) : '';
}

export function newId(): string {
  return randomBytes(8).toString('hex');
}

function cleanId(id: unknown): string {
  return typeof id === 'string' && /^[a-zA-Z0-9-]{4,40}$/.test(id) ? id : newId();
}

/** Reads one JSON object per line from a socket. Bad or huge lines close the socket. */
function onLines(socket: net.Socket, handle: (msg: Wire) => void) {
  let buf = '';
  socket.setEncoding('utf8');
  socket.on('data', (chunk: string) => {
    buf += chunk;
    if (buf.length > MAX_LINE && !buf.includes('\n')) {
      socket.destroy();
      return;
    }
    let i: number;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i);
      buf = buf.slice(i + 1);
      if (!line.trim()) continue;
      let msg: unknown;
      try {
        msg = JSON.parse(line);
      } catch {
        socket.destroy();
        return;
      }
      if (msg && typeof msg === 'object' && typeof (msg as { t?: unknown }).t === 'string') {
        handle(msg as Wire);
      }
    }
  });
}

function write(socket: net.Socket, msg: Wire) {
  if (!socket.destroyed && socket.writable) socket.write(JSON.stringify(msg) + '\n');
}

/** Like write(), but waits when the network is busy, so big files do not fill memory. */
function writeAsync(socket: net.Socket, msg: Wire): Promise<void> {
  if (socket.destroyed || !socket.writable) return Promise.reject(new Error('Connection lost.'));
  if (socket.write(JSON.stringify(msg) + '\n')) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const done = () => {
      socket.off('drain', ok);
      socket.off('close', bad);
    };
    const ok = () => (done(), resolve());
    const bad = () => (done(), reject(new Error('Connection lost.')));
    socket.on('drain', ok);
    socket.on('close', bad);
  });
}

/** A safe file name: no folders, no characters Windows does not allow. */
export function cleanFileName(name: unknown): string {
  const base = typeof name === 'string' ? name.split(/[\\/]/).pop() ?? '' : '';
  const s = base
    .replace(/[\x00-\x1f<>:"|?*]/g, '_')
    .replace(/^[\s.]+|[\s.]+$/g, '')
    .slice(0, 120);
  return s || 'file';
}

function cleanFile(f: unknown): SharedFile | undefined {
  const x = f as SharedFile;
  if (!x || typeof x.id !== 'string' || !/^[a-f0-9]{16}$/.test(x.id)) return undefined;
  const size = Number(x.size);
  if (!Number.isFinite(size) || size < 0) return undefined;
  return { id: x.id, name: cleanFileName(x.name), size };
}

/** Reads a file piece by piece and gives each piece as base64. */
async function readPieces(filePath: string, each: (data: string, bytes: number) => Promise<void>) {
  const fh = await fs.promises.open(filePath, 'r');
  try {
    const buf = Buffer.alloc(CHUNK);
    for (;;) {
      const { bytesRead } = await fh.read(buf, 0, CHUNK, null);
      if (bytesRead === 0) break;
      await each(buf.subarray(0, bytesRead).toString('base64'), bytesRead);
    }
  } finally {
    await fh.close();
  }
}

function isMessage(m: unknown): m is ChatMessage {
  const x = m as ChatMessage;
  return !!x && typeof x.seq === 'number' && typeof x.from === 'string' && typeof x.text === 'string';
}

function cleanMember(m: unknown): Member | undefined {
  const x = m as Member;
  if (!x || typeof x.id !== 'string') return undefined;
  return { id: x.id.slice(0, 40), name: cleanName(x.name), host: x.host === true };
}

interface Guest {
  id: string;
  name: string;
  socket: net.Socket;
  lastHeard: number;
}

interface Incoming {
  id: string;
  name: string;
  size: number;
  got: number;
  out: fs.WriteStream;
  path: string;
}

interface Receiving {
  out: fs.WriteStream;
  got: number;
  size: number;
  progress?: Progress;
  resolve: () => void;
  reject: (e: Error) => void;
}

export class ChatLink extends EventEmitter<ChatLinkEvents> {
  private _state: LinkState = { kind: 'idle' };
  private myName = 'Player';
  private myId = '';
  private epoch = '';
  private code = '';

  // Host side
  private server?: net.Server;
  private guests = new Map<string, Guest>();
  /** Guests who lost their connection recently (so we can say "is back"). */
  private lost = new Set<string>();
  private log: ChatMessage[] = [];
  private seq = 0;

  // Guest side
  private socket?: net.Socket;
  private target?: { host: string; port: number };
  private lastSeq = -1;
  private lastHeard = 0;
  private retryTimer?: NodeJS.Timeout;
  private retryCount = 0;
  private offlineSince = 0;
  /** True once this guest has been in the room (so a refusal later means "retry", not "fail"). */
  private wasIn = false;
  /** Coming back after a VS Code restart: when that started (0 = not restoring). */
  private restoringSince = 0;

  private pingTimer?: NodeJS.Timeout;

  // Files
  /** Host: where shared files are kept (one folder per room). */
  private readonly fileRoot: string;
  /** Host: files being received from guests, by "guestId/fid". */
  private incoming = new Map<string, Incoming>();
  /** Guest: my files waiting for the host's OK, by fid. */
  private sending = new Map<string, { resolve: () => void; reject: (e: Error) => void }>();
  /** Guest: files being downloaded, by file id. */
  private receiving = new Map<string, Receiving>();

  /** `fileDir`: folder where the host keeps shared files. */
  constructor(fileDir?: string) {
    super();
    this.fileRoot = fileDir ?? path.join(os.tmpdir(), 'lan-chess-files');
  }

  get state(): LinkState {
    return this._state;
  }

  private setState(s: LinkState) {
    this._state = s;
    this.emit('state', s);
  }

  /** The room as the host sees it. */
  private hostMembers(): Member[] {
    return [
      { id: this.myId, name: this.myName, host: true },
      ...[...this.guests.values()].map((g) => ({ id: g.id, name: g.name, host: false })),
    ];
  }

  /** What to save so the chat can come back after a restart. */
  session(): Session | undefined {
    const s = this._state;
    if (s.kind !== 'room') return undefined;
    if (s.role === 'host') return { role: 'host', code: this.code, epoch: this.epoch, log: this.log.slice(-MAX_LOG) };
    if (!this.target) return undefined;
    return {
      role: 'guest',
      host: this.target.host,
      port: this.target.port,
      code: this.code,
      id: this.myId,
      epoch: this.epoch,
      lastSeq: this.lastSeq,
    };
  }

  // ───────────────────────────── Host ─────────────────────────────

  /**
   * Open a room. Port 0 picks a free port (used by tests).
   * With `restore`, the same code, room and messages are used again.
   */
  host(port: number, myName: string, restore?: Extract<Session, { role: 'host' }>): Promise<boolean> {
    this.stop(false);
    this.myName = cleanName(myName);
    this.myId = 'host';
    this.code = restore?.code ?? String(randomInt(0, 10000)).padStart(4, '0');
    this.epoch = restore?.epoch ?? newId();
    this.log = restore?.log.filter(isMessage).slice(-MAX_LOG) ?? [];
    this.seq = this.log.length ? this.log[this.log.length - 1].seq : 0;
    this.lost.clear();

    const server = net.createServer((socket) => this.onIncoming(socket));
    this.server = server;
    return new Promise((resolve) => {
      server.once('error', (err: NodeJS.ErrnoException) => {
        if (this.server !== server) return resolve(false);
        this.server = undefined;
        if (err.code === 'EADDRINUSE' && restore) {
          // Another VS Code window on this computer already runs this room.
          this.setState({ kind: 'idle' });
          this.emit('closed', false);
          return resolve(false);
        }
        this.emit(
          'notice',
          err.code === 'EADDRINUSE'
            ? `Port ${port} is already in use. Close the other program or change "lanChess.port" in Settings.`
            : `Could not start hosting: ${err.message}`
        );
        this.setState({ kind: 'idle' });
        this.emit('closed', true);
        resolve(false);
      });
      server.listen(port, '0.0.0.0', () => {
        // A new room starts with no files; files of old rooms are deleted.
        if (!restore) this.deleteOldRooms();
        this.startPing();
        this.setHostState();
        resolve(true);
      });
    });
  }

  private setHostState() {
    if (!this.server) return;
    const port = (this.server.address() as net.AddressInfo).port;
    this.setState({
      kind: 'room',
      role: 'host',
      myId: this.myId,
      members: this.hostMembers(),
      online: true,
      invite: { code: this.code, port, addresses: localAddresses() },
    });
  }

  private onIncoming(socket: net.Socket) {
    socket.setNoDelay(true);
    socket.on('error', () => undefined);
    const timer = setTimeout(() => socket.destroy(), HELLO_TIMEOUT_MS);
    let guest: Guest | undefined;

    const deny = (code: DenyCode, reason: string) => {
      write(socket, { t: 'deny', code, reason });
      socket.end();
      setTimeout(() => socket.destroy(), 1000).unref();
    };

    socket.on('close', () => {
      clearTimeout(timer);
      if (guest && this.guests.get(guest.id) === guest) this.dropGuest(guest, true);
    });

    onLines(socket, (msg) => {
      if (guest) {
        guest.lastHeard = Date.now();
        if (msg.t === 'say') this.publish(guest.id, guest.name, msg.text);
        else if (msg.t === 'bye') this.dropGuest(guest, false);
        else if (msg.t === 'rename') this.renameMember(guest, msg.name);
        else if (msg.t === 'fput' || msg.t === 'fpart' || msg.t === 'fend') this.onUpload(guest, msg);
        else if (msg.t === 'fget') void this.serveFile(guest.socket, String(msg.id));
        return;
      }
      if (msg.t !== 'hello') return;
      clearTimeout(timer);
      if (msg.p !== PROTOCOL) return deny('version', 'The other computer has a different version of LAN Chess.');
      if (String(msg.code) !== this.code) return deny('code', 'Wrong code.');

      const id = cleanId(msg.id);
      const old = this.guests.get(id);
      if (old) {
        if (Date.now() - old.lastHeard < timing.dupWindowMs) {
          return deny('dup', 'You are already in this chat (from another window).');
        }
        // The old connection is dead; this is the same person coming back.
        this.guests.delete(id);
        this.dropUploads(id);
        old.socket.destroy();
        this.lost.add(id);
      } else if (this.guests.size + 1 >= MAX_MEMBERS) {
        return deny('full', `This chat is full (${MAX_MEMBERS} people).`);
      }

      guest = { id, name: this.uniqueName(cleanName(msg.name), id), socket, lastHeard: Date.now() };
      this.guests.set(id, guest);
      socket.setKeepAlive(true, 5000);

      // Send what they missed, if they were here before in this same room.
      const since = typeof msg.since === 'number' && msg.epoch === this.epoch ? msg.since : undefined;
      const history = since === undefined ? [] : this.log.filter((m) => m.seq > since);
      const members = this.hostMembers();
      write(socket, {
        t: 'welcome',
        you: { id, name: guest.name, host: false },
        members,
        epoch: this.epoch,
        seq: this.seq,
        history,
      });

      const back = this.lost.delete(id) || since !== undefined;
      this.broadcast({ t: 'members', members }, id);
      this.note(back ? `${guest.name} is back.` : `${guest.name} joined.`, id);
      this.setHostState();
    });
  }

  /** Adds " 2", " 3"... if someone else already has this name. */
  private uniqueName(name: string, id: string): string {
    const taken = new Set(
      this.hostMembers()
        .filter((m) => m.id !== id)
        .map((m) => m.name.toLowerCase())
    );
    if (!taken.has(name.toLowerCase())) return name;
    for (let n = 2; ; n++) {
      const candidate = `${name.slice(0, MAX_NAME - 3)} ${n}`;
      if (!taken.has(candidate.toLowerCase())) return candidate;
    }
  }

  /** A guest (or the host itself, with no guest) changed their name. */
  private renameMember(guest: Guest | undefined, rawName: unknown) {
    const id = guest ? guest.id : this.myId;
    const old = guest ? guest.name : this.myName;
    const name = this.uniqueName(cleanName(rawName), id);
    if (name === old) return;
    if (guest) guest.name = name;
    else this.myName = name;
    this.broadcast({ t: 'members', members: this.hostMembers() });
    this.note(`${old} is now called ${name}.`);
    this.setHostState();
  }

  private dropGuest(guest: Guest, lostConnection: boolean) {
    if (this.guests.get(guest.id) !== guest) return;
    this.guests.delete(guest.id);
    this.dropUploads(guest.id);
    guest.socket.end();
    setTimeout(() => guest.socket.destroy(), 1000).unref();
    if (lostConnection) this.lost.add(guest.id);
    this.broadcast({ t: 'members', members: this.hostMembers() });
    this.note(lostConnection ? `${guest.name} lost the connection.` : `${guest.name} left.`);
    this.setHostState();
  }

  private broadcast(msg: Wire, exceptId?: string) {
    for (const g of this.guests.values()) if (g.id !== exceptId) write(g.socket, msg);
  }

  /** A line like "Bob joined." for everyone (except `exceptId`, who gets their own welcome). */
  private note(text: string, exceptId?: string) {
    this.broadcast({ t: 'note', text }, exceptId);
    this.emit('notice', text);
  }

  /** Host: number a message, keep it, send it to everyone. */
  private publish(from: string, name: string, rawText: unknown, file?: SharedFile): ChatMessage | undefined {
    const text = cleanText(rawText);
    if (!text && !file) return undefined;
    const m: ChatMessage = { seq: ++this.seq, from, name, text, time: Date.now() };
    if (file) m.file = file;
    this.log.push(m);
    if (this.log.length > MAX_LOG) this.log.splice(0, this.log.length - MAX_LOG);
    this.broadcast({ t: 'msg', m });
    this.emit('message', m, from === this.myId);
    return m;
  }

  // ─────────────────────────── Host: files ───────────────────────────

  private roomDir(): string {
    return path.join(this.fileRoot, this.epoch);
  }

  /** Delete the files folders of earlier rooms (not this one). */
  private deleteOldRooms() {
    const keep = this.epoch;
    fs.readdir(this.fileRoot, (err, names) => {
      if (err) return;
      for (const n of names) {
        if (n !== keep) fs.rm(path.join(this.fileRoot, n), { recursive: true, force: true }, () => undefined);
      }
    });
  }

  private storedPath(id: string): string {
    return path.join(this.roomDir(), id);
  }

  /** A file shared in this room (only files still in the message log can be downloaded). */
  private findFile(id: string): SharedFile | undefined {
    for (let i = this.log.length - 1; i >= 0; i--) if (this.log[i].file?.id === id) return this.log[i].file;
    return undefined;
  }

  /** A guest sends a file to the host, piece by piece. */
  private onUpload(guest: Guest, msg: Extract<Wire, { t: 'fput' | 'fpart' | 'fend' }>) {
    const fid = String(msg.fid).slice(0, 40);
    const key = `${guest.id}/${fid}`;
    const fail = (reason: string) => {
      this.dropUpload(key);
      write(guest.socket, { t: 'ferr', fid, reason });
    };

    if (msg.t === 'fput') {
      this.dropUpload(key);
      const size = Number(msg.size);
      if (!Number.isInteger(size) || size < 0) return fail('Bad file.');
      if (size > MAX_FILE) return fail('The file is bigger than 25 MB.');
      const id = newId();
      const p = this.storedPath(id);
      try {
        fs.mkdirSync(this.roomDir(), { recursive: true });
      } catch {
        return fail('The host could not store the file.');
      }
      const out = fs.createWriteStream(p);
      out.on('error', () => {
        if (this.incoming.get(key)?.out === out) fail('The host could not store the file.');
      });
      this.incoming.set(key, { id, name: cleanFileName(msg.name), size, got: 0, out, path: p });
      return;
    }

    const up = this.incoming.get(key);
    if (!up) return;
    if (msg.t === 'fpart') {
      const buf = Buffer.from(String(msg.data), 'base64');
      up.got += buf.length;
      if (up.got > up.size) return fail('The file did not arrive correctly.');
      up.out.write(buf);
      return;
    }

    // fend
    this.incoming.delete(key);
    if (up.got !== up.size) {
      up.out.destroy();
      fs.rm(up.path, { force: true }, () => undefined);
      write(guest.socket, { t: 'ferr', fid, reason: 'The file did not arrive correctly.' });
      return;
    }
    up.out.end(() => {
      this.publish(guest.id, guest.name, '', { id: up.id, name: up.name, size: up.size });
      write(guest.socket, { t: 'fok', fid });
    });
  }

  private dropUpload(key: string) {
    const up = this.incoming.get(key);
    if (!up) return;
    this.incoming.delete(key);
    up.out.destroy();
    fs.rm(up.path, { force: true }, () => undefined);
  }

  private dropUploads(guestId: string) {
    for (const key of [...this.incoming.keys()]) if (key.startsWith(guestId + '/')) this.dropUpload(key);
  }

  /** Send a stored file to a guest who asked for it. */
  private async serveFile(socket: net.Socket, id: string) {
    const file = this.findFile(id);
    const p = file && this.storedPath(file.id);
    if (!file || !p || !fs.existsSync(p)) {
      write(socket, { t: 'ferr', id, reason: 'This file is no longer available.' });
      return;
    }
    try {
      await readPieces(p, (data) => writeAsync(socket, { t: 'fdata', id, data }));
      await writeAsync(socket, { t: 'fdone', id });
    } catch {
      // The guest went away; it will see "connection lost" on its side.
    }
  }

  // ───────────────────────────── Guest ─────────────────────────────

  /**
   * Join a room. With `restore`, this is the same person coming back
   * (after a restart), so missed messages are sent again.
   */
  join(
    host: string,
    port: number,
    code: string,
    myName: string,
    restore?: Extract<Session, { role: 'guest' }>
  ): Promise<boolean> {
    this.stop(false);
    this.myName = cleanName(myName);
    this.target = { host: host.trim(), port };
    this.code = code.trim();
    this.myId = restore?.id ?? newId();
    this.epoch = restore?.epoch ?? '';
    this.lastSeq = restore ? restore.lastSeq : -1;
    this.wasIn = false;
    this.retryCount = 0;
    this.offlineSince = 0;
    this.restoringSince = restore ? Date.now() : 0;
    this.setState({ kind: 'joining', host: this.target.host });
    return this.connect();
  }

  /** One connection attempt. */
  private connect(): Promise<boolean> {
    const restoring = this.restoringSince > 0;
    const target = this.target;
    if (!target) return Promise.resolve(false);
    const { host, port } = target;

    return new Promise((resolve) => {
      const socket = net.connect({ host, port });
      this.socket = socket;
      socket.setNoDelay(true);
      let settled = false;
      const current = () => this.socket === socket;

      const fail = (notice: string, retryable: boolean) => {
        clearTimeout(timer);
        socket.destroy();
        if (settled) return;
        settled = true;
        if (current()) {
          this.socket = undefined;
          if (retryable && (this.wasIn || restoring)) this.scheduleRetry();
          else this.endAsGuest(notice, true);
        }
        resolve(false);
      };
      const timer = setTimeout(
        () => fail(`No answer from ${host}. Check the IP address, and that the other computer is hosting.`, true),
        CONNECT_TIMEOUT_MS
      );

      socket.on('connect', () => {
        const hello: Wire = { t: 'hello', p: PROTOCOL, name: this.myName, code: this.code, id: this.myId };
        if (this.lastSeq >= 0 && this.epoch) {
          hello.epoch = this.epoch;
          hello.since = this.lastSeq;
        }
        write(socket, hello);
      });
      socket.on('error', (err: NodeJS.ErrnoException) => {
        if (settled) return;
        fail(
          err.code === 'ECONNREFUSED'
            ? `${host} is not hosting a chat right now.`
            : `Could not connect to ${host}: ${err.message}`,
          true
        );
      });
      socket.on('close', () => {
        if (!settled) return fail(`${host} closed the connection.`, true);
        // Was in the room and the line went down without a goodbye.
        if (current()) {
          this.socket = undefined;
          this.goOffline();
        }
      });

      onLines(socket, (msg) => {
        if (!current()) return void socket.destroy();
        this.lastHeard = Date.now();
        if (!settled) {
          if (msg.t === 'deny') {
            if (
              msg.code === 'dup' &&
              restoring &&
              !this.wasIn &&
              Date.now() - this.restoringSince > timing.dupWindowMs + timing.deadAfterMs
            ) {
              // Still "already here" after waiting: another VS Code window on this computer has this chat.
              clearTimeout(timer);
              settled = true;
              socket.destroy();
              this.socket = undefined;
              this.target = undefined;
              this.setState({ kind: 'idle' });
              this.emit('closed', false);
              return resolve(false);
            }
            if (msg.code === 'code' && this.wasIn) {
              return fail('The host started a new chat with a new code. Join again with the new code.', false);
            }
            return fail(`Could not join: ${cleanText(msg.reason) || 'refused'}`, msg.code === 'dup');
          }
          if (msg.t === 'welcome') {
            clearTimeout(timer);
            settled = true;
            this.onWelcome(msg);
            resolve(true);
          }
          return;
        }
        this.onGuestMessage(msg);
      });
    });
  }

  private onWelcome(msg: Extract<Wire, { t: 'welcome' }>) {
    const cameBack = this.offlineSince > 0 || this.restoringSince > 0;
    this.wasIn = true;
    this.retryCount = 0;
    this.offlineSince = 0;
    this.restoringSince = 0;
    if (msg.you?.id) this.myId = msg.you.id;
    if (this.epoch !== msg.epoch) this.lastSeq = -1;
    this.epoch = String(msg.epoch ?? '');
    this.setGuestState(msg.members, true);
    this.startPing();
    this.emit('notice', cameBack ? 'Reconnected.' : 'You joined the chat.');
    for (const m of Array.isArray(msg.history) ? msg.history : []) this.onGuestMessage({ t: 'msg', m });
    // From now on, anything after this number is "missed" if we drop out.
    if (typeof msg.seq === 'number') this.lastSeq = Math.max(this.lastSeq, msg.seq);
  }

  private setGuestState(members: unknown, online: boolean) {
    const list = Array.isArray(members) ? members.map(cleanMember).filter((m): m is Member => !!m) : [];
    this.setState({
      kind: 'room',
      role: 'guest',
      myId: this.myId,
      members: list,
      online,
      hostAddr: this.target?.host,
      // Guests can invite others too: same host IP and code.
      invite: this.target ? { code: this.code, port: this.target.port, addresses: [this.target.host] } : undefined,
    });
  }

  private onGuestMessage(msg: Wire) {
    const s = this._state;
    if (s.kind !== 'room' || s.role !== 'guest') return;
    switch (msg.t) {
      case 'msg': {
        if (!isMessage(msg.m) || msg.m.seq <= this.lastSeq) return;
        this.lastSeq = msg.m.seq;
        const m: ChatMessage = {
          seq: msg.m.seq,
          from: msg.m.from,
          name: cleanName(msg.m.name),
          text: cleanText(msg.m.text),
          time: Number(msg.m.time) || Date.now(),
        };
        const file = cleanFile(msg.m.file);
        if (file) m.file = file;
        if (!m.text && !m.file) return;
        this.emit('message', m, msg.m.from === this.myId);
        break;
      }
      case 'fok': {
        const w = this.sending.get(String(msg.fid));
        this.sending.delete(String(msg.fid));
        w?.resolve();
        break;
      }
      case 'ferr': {
        const err = new Error(cleanText(msg.reason) || 'The file could not be sent.');
        if (msg.fid !== undefined) {
          const w = this.sending.get(String(msg.fid));
          this.sending.delete(String(msg.fid));
          w?.reject(err);
        }
        if (msg.id !== undefined) this.receiving.get(String(msg.id))?.reject(err);
        break;
      }
      case 'fdata': {
        const r = this.receiving.get(String(msg.id));
        if (!r) return;
        const buf = Buffer.from(String(msg.data), 'base64');
        r.got += buf.length;
        if (r.got > r.size) return r.reject(new Error('The file did not arrive correctly.'));
        r.out.write(buf);
        r.progress?.(r.got, r.size);
        break;
      }
      case 'fdone': {
        const r = this.receiving.get(String(msg.id));
        if (!r) return;
        if (r.got !== r.size) return r.reject(new Error('The file did not arrive correctly.'));
        r.out.end(() => r.resolve());
        break;
      }
      case 'members':
        this.setGuestState(msg.members, s.online);
        break;
      case 'note': {
        const text = cleanText(msg.text);
        if (text) this.emit('notice', text);
        break;
      }
      case 'end':
        this.endAsGuest('The host ended the chat.', true);
        break;
    }
  }

  /** The line went down: keep the chat on screen and keep trying to come back. */
  private goOffline() {
    const s = this._state;
    if (s.kind !== 'room' || s.role !== 'guest') return;
    this.stopPing();
    this.failTransfers();
    if (!this.offlineSince) {
      this.offlineSince = Date.now();
      this.emit('notice', 'Connection lost. Reconnecting…');
    }
    this.setState({ ...s, online: false });
    this.scheduleRetry();
  }

  private scheduleRetry() {
    if (!this.target) return;
    if (!this.offlineSince) this.offlineSince = Date.now();
    if (Date.now() - this.offlineSince > timing.giveUpAfterMs) {
      this.endAsGuest(`Could not reconnect to ${this.target.host}. Join again when the host is back.`, true);
      return;
    }
    const d = timing.retryDelaysMs;
    const delay = d[Math.min(this.retryCount++, d.length - 1)];
    clearTimeout(this.retryTimer);
    this.retryTimer = setTimeout(() => void this.connect(), delay);
  }

  private endAsGuest(notice: string, forget: boolean) {
    this.stop(false);
    this.target = undefined;
    this.emit('notice', notice);
    this.emit('closed', forget);
  }

  // ───────────────────────────── Both ─────────────────────────────

  /** Send a chat message. Returns false if not connected right now. */
  send(text: string): boolean {
    const s = this._state;
    if (s.kind !== 'room' || !s.online || !cleanText(text)) return false;
    if (s.role === 'host') return !!this.publish(this.myId, this.myName, text);
    if (!this.socket) return false;
    write(this.socket, { t: 'say', text: cleanText(text) });
    return true;
  }

  /** Change my name. In a chat, everyone sees the new name. */
  rename(name: string) {
    const clean = cleanName(name);
    const s = this._state;
    if (s.kind === 'room' && s.role === 'host') return this.renameMember(undefined, clean);
    this.myName = clean;
    if (s.kind === 'room' && this.socket) write(this.socket, { t: 'rename', name: clean });
  }

  /**
   * Share a file with everyone in the chat (up to 25 MB).
   * Resolves when the host has it and everyone can see it; throws with a
   * message to show the user if it could not be sent.
   */
  async sendFile(filePath: string, progress?: Progress): Promise<void> {
    const s = this._state;
    if (s.kind !== 'room' || !s.online) throw new Error('Not connected right now.');
    const stat = await fs.promises.stat(filePath);
    if (!stat.isFile()) throw new Error('This is not a file.');
    if (stat.size > MAX_FILE) throw new Error('The file is bigger than 25 MB.');
    const name = cleanFileName(path.basename(filePath));
    const size = stat.size;

    if (s.role === 'host') {
      const id = newId();
      await fs.promises.mkdir(this.roomDir(), { recursive: true });
      await fs.promises.copyFile(filePath, this.storedPath(id));
      progress?.(size, size);
      this.publish(this.myId, this.myName, '', { id, name, size });
      return;
    }

    const socket = this.socket;
    if (!socket) throw new Error('Not connected right now.');
    const fid = newId();
    const accepted = new Promise<void>((resolve, reject) => this.sending.set(fid, { resolve, reject }));
    accepted.catch(() => undefined); // handled when awaited below
    try {
      await writeAsync(socket, { t: 'fput', fid, name, size });
      let sent = 0;
      await readPieces(filePath, async (data, bytes) => {
        if (this.socket !== socket) throw new Error('Connection lost.');
        await writeAsync(socket, { t: 'fpart', fid, data });
        sent += bytes;
        progress?.(sent, size);
      });
      await writeAsync(socket, { t: 'fend', fid });
    } catch (e) {
      this.sending.delete(fid);
      throw e;
    }
    await accepted;
  }

  /** Save a shared file to `destPath`. Throws with a message to show the user if it fails. */
  async downloadFile(file: SharedFile, destPath: string, progress?: Progress): Promise<void> {
    const s = this._state;
    if (s.kind !== 'room') throw new Error('Not in a chat.');

    if (s.role === 'host') {
      const f = this.findFile(file.id);
      const p = f && this.storedPath(f.id);
      if (!p || !fs.existsSync(p)) throw new Error('This file is no longer available.');
      await fs.promises.copyFile(p, destPath);
      progress?.(file.size, file.size);
      return;
    }

    if (!s.online || !this.socket) throw new Error('Not connected right now.');
    if (this.receiving.has(file.id)) throw new Error('This file is already being saved.');
    const part = destPath + '.part';
    const out = fs.createWriteStream(part);
    try {
      await new Promise<void>((resolve, reject) => {
        const r: Receiving = { out, got: 0, size: file.size, progress, resolve, reject };
        this.receiving.set(file.id, r);
        out.on('error', (e) => reject(new Error(`Could not write the file: ${e.message}`)));
        write(this.socket!, { t: 'fget', id: file.id });
      });
      this.receiving.delete(file.id);
      await fs.promises.rename(part, destPath);
    } catch (e) {
      this.receiving.delete(file.id);
      out.destroy();
      await fs.promises.rm(part, { force: true }).catch(() => undefined);
      throw e;
    }
  }

  /** The connection went away: every file on the way fails. */
  private failTransfers() {
    const err = () => new Error('Connection lost.');
    for (const w of this.sending.values()) w.reject(err());
    this.sending.clear();
    for (const r of this.receiving.values()) r.reject(err());
    for (const key of [...this.incoming.keys()]) this.dropUpload(key);
  }

  private startPing() {
    this.stopPing();
    this.pingTimer = setInterval(() => {
      const now = Date.now();
      if (this.server) {
        for (const g of [...this.guests.values()]) {
          if (now - g.lastHeard > timing.deadAfterMs) g.socket.destroy();
          else write(g.socket, { t: 'ping' });
        }
      } else if (this.socket) {
        if (now - this.lastHeard > timing.deadAfterMs) this.socket.destroy();
        else write(this.socket, { t: 'ping' });
      }
    }, timing.pingEveryMs);
    this.pingTimer.unref();
  }

  private stopPing() {
    clearInterval(this.pingTimer);
    this.pingTimer = undefined;
  }

  /** Close everything. `polite`: tell the others the chat is over for us. */
  private stop(polite: boolean) {
    this.stopPing();
    clearTimeout(this.retryTimer);
    this.retryTimer = undefined;
    this.failTransfers();

    if (this.server) {
      // The host ends the chat: its shared files are not needed any more.
      if (polite && this.epoch) fs.rm(this.roomDir(), { recursive: true, force: true }, () => undefined);
      const guests = [...this.guests.values()];
      this.guests.clear();
      for (const g of guests) {
        if (polite) {
          write(g.socket, { t: 'end' });
          g.socket.end();
          setTimeout(() => g.socket.destroy(), 500).unref();
        } else {
          g.socket.destroy();
        }
      }
      this.server.close();
      this.server = undefined;
    }

    const socket = this.socket;
    this.socket = undefined;
    if (socket) {
      if (polite) {
        write(socket, { t: 'bye' });
        socket.end();
        setTimeout(() => socket.destroy(), 500).unref();
      } else {
        socket.destroy();
      }
    }
    this.target = undefined;

    if (this._state.kind !== 'idle') this.setState({ kind: 'idle' });
  }

  /** Leave the chat (or, for the host, end it for everyone). */
  leave() {
    const wasActive = this._state.kind !== 'idle';
    this.stop(true);
    if (wasActive) this.emit('closed', true);
  }

  /**
   * VS Code is closing or reloading: drop the connection without saying
   * goodbye, so the others wait for us and we can come back.
   */
  shutdown() {
    this.stopPing();
    this.failTransfers();
    clearTimeout(this.retryTimer);
    this.retryTimer = undefined;
    for (const g of this.guests.values()) g.socket.destroy();
    this.guests.clear();
    this.server?.close();
    this.server = undefined;
    this.socket?.destroy();
    this.socket = undefined;
    this.target = undefined;
    this._state = { kind: 'idle' };
  }
}
