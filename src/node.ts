import * as net from 'net';
import * as dgram from 'dgram';
import * as os from 'os';
import * as fs from 'fs';
import * as path from 'path';
import { randomBytes } from 'crypto';
import { execFile, execFileSync } from 'child_process';
import { EventEmitter } from 'events';
import { cleanInfo, cleanView, GameId, isGame, Room, RoomInfo, RoomView, Zone, ZoneAction, ZoneState } from './zone';

/**
 * WhatsApp-style chat between computers on the same network, with no server.
 *
 * Every computer runs one "node":
 *  - It tells the network "I am here" every few seconds (UDP broadcast), so
 *    people show up in each other's contact list by themselves. People can
 *    also be added by IP address, for networks that block broadcasts.
 *  - It talks to other nodes directly over TCP (JSON, one message per line).
 *  - Messages to someone who is offline wait in an "outbox" on the sender's
 *    computer and are delivered when they come back. The receiver confirms
 *    every item ("ack"), so nothing is lost and nothing is shown twice.
 *  - Groups: the group's member list is sent to every member. A group message
 *    is sent by the sender to each member.
 *  - Files stay on the sender's computer. Others ask the sender for a file
 *    when they click Save.
 *
 *  - Zone: a room runs on the computer of the person who created it (see
 *    zone.ts). That computer tells everyone about the room, and sends the full
 *    room to the people inside after every change.
 *
 * Everything (contacts, groups, chats, outbox) is kept in store.json in
 * `dataDir`, so it survives restarts. This file has no VS Code code, so it can
 * be tested with plain Node.
 */

export const PROTOCOL = 'lanchess/4';
export const DEFAULT_PORT = 47800;
export const MAX_TEXT = 4000;
export const MAX_NAME = 40;
export const MAX_FILE = 25 * 1024 * 1024;
/** A drop (/send straight to a device) may be this big in total, over all its files. */
export const MAX_DROP = 2 * 1024 * 1024 * 1024;
/** How many files one drop may carry. */
export const MAX_DROP_FILES = 500;
const MAX_MSGS = 500;
const MAX_GROUP = 50;
const CHUNK = 48 * 1024;
const MAX_LINE = 512 * 1024;
const BATCH_BYTES = 200 * 1024;

/** Timings; tests make them shorter. */
export const timing = {
  announceEveryMs: 5_000,
  /** Someone counts as online if we heard from them this recently. */
  onlineForMs: 16_000,
  retryEveryMs: 4_000,
  pingEveryMs: 15_000,
  deadAfterMs: 45_000,
  connectTimeoutMs: 6_000,
  /** Someone who lost the connection keeps their place in a room this long. */
  roomAwayMs: 5 * 60_000,
  /** The bot thinks this long before each step (a move, a roll). */
  botMoveMs: 700,
};

// ───────────────────────────── Types ─────────────────────────────

export interface FileRef {
  fid: string;
  name: string;
  size: number;
  /** Id of the person whose computer has the file. */
  owner: string;
}

export interface Msg {
  mid: string;
  /** Chat key: "d:<person id>" or "g:<group id>". */
  key: string;
  from: string;
  fromName: string;
  text: string;
  time: number;
  file?: FileRef;
  /** My messages: people who have not received it yet. */
  pending?: string[];
  /** A line like "Bob left." */
  system?: boolean;
  /** Reactions: person id → emoji. */
  reactions?: Record<string, string>;
  /** The sender changed the text. */
  edited?: boolean;
  /** The sender deleted it for everyone. */
  deleted?: boolean;
  /** My messages: people who have seen it. */
  seenBy?: string[];
  /** A reply: a short copy of the message it answers. */
  replyTo?: Quote;
}

export interface Quote {
  mid: string;
  from: string;
  fromName: string;
  /** Start of the text (or the file name). */
  text: string;
}

function cleanQuote(q: unknown): Quote | undefined {
  const x = q as Quote;
  if (!x || typeof x.mid !== 'string' || typeof x.from !== 'string') return undefined;
  return { mid: x.mid.slice(0, 40), from: x.from.slice(0, 40), fromName: cleanName(x.fromName), text: cleanText(x.text).slice(0, 200) };
}

/** Images up to this size are fetched by themselves, so they show in the chat. */
export const MAX_AUTO_IMAGE = 8 * 1024 * 1024;
const IMAGE_EXT = /\.(png|jpe?g|gif|webp|bmp)$/i;

export function isImage(file: { name: string }): boolean {
  return IMAGE_EXT.test(file.name);
}

export interface Contact {
  id: string;
  name: string;
  ip: string;
  port: number;
  lastSeen: number;
  /** Their LanHub version. */
  v?: string;
  /** The (signed) update version they can share, if any. */
  u?: string;
  /** Signed standalone setup version, if available. */
  us?: string;
}

const isVer = (v: unknown): v is string => typeof v === 'string' && /^\d{1,4}\.\d{1,4}\.\d{1,4}$/.test(v);
const compareVersion = (a: string, b: string) => {
  const x = a.split('.').map(Number), y = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] - y[i];
  return 0;
};

export interface MemberRef {
  id: string;
  name: string;
  ip?: string;
  port?: number;
}

export interface Group {
  gid: string;
  name: string;
  members: MemberRef[];
  updated: number;
  createdBy: string;
}

export interface ChatSummary {
  key: string;
  kind: 'direct' | 'group';
  title: string;
  online: boolean;
  last?: Msg;
  unread: number;
  members?: MemberRef[];
  /** Names of people typing in this chat right now. */
  typing?: string[];
}

/** How long "typing…" stays without a new signal. */
const TYPING_FOR_MS = 6_000;

/** Called while a file goes up or down: bytes done so far, and the total. */
export type Progress = (done: number, total: number) => void;

interface WireMsg {
  mid: string;
  /** "d" for a direct message, or "g:<group id>". */
  to: string;
  from: string;
  fromName: string;
  text: string;
  time: number;
  file?: FileRef;
  replyTo?: Quote;
}

type Item = { iid: string } & (
  | { k: 'msg'; m: WireMsg }
  | { k: 'group'; g: Group }
  | { k: 'left'; gid: string; id: string; name: string; at: number }
  | { k: 'react'; to: string; mid: string; emoji: string }
  | { k: 'edit'; to: string; mid: string; text: string }
  | { k: 'del'; to: string; mid: string }
  /** "I have seen everything in this chat up to this time." */
  | { k: 'seen'; to: string; upTo: number }
);

/** One thing in another person's LanHub folder, as seen from your computer. */
export interface DropItem {
  name: string;
  /** A folder, not a file. */
  dir: boolean;
  /** Size in bytes (0 for a folder). */
  size: number;
  /** When it last changed, as ms since 1970. */
  mtime: number;
}

type Wire =
  | { t: 'hello'; p: string; id: string; name: string; port: number; v?: string; u?: string; us?: string }
  | { t: 'uget'; req: string }
  | { t: 'uinfo'; req: string; version: string; sig: string; size: number }
  | { t: 'useget'; req: string }
  | { t: 'usinfo'; req: string; version: string; sig: string; size: number }
  | { t: 'items'; items: Item[] }
  | { t: 'ack'; iids: string[] }
  | { t: 'fget'; req: string; fid: string }
  | { t: 'fdata'; req: string; data: string }
  | { t: 'fdone'; req: string }
  | { t: 'ferr'; req: string; reason: string }
  /**
   * /send straight to a device: "here comes a file or folder", then its bytes, file by file.
   * Older versions do not know these and quietly ignore them, so the sender waits for 'dok'
   * before any bytes go out and says the other LanHub is too old if it never comes.
   */
  | { t: 'dput'; req: string; name: string; files: { rel: string; size: number }[] }
  | { t: 'dok'; req: string }
  | { t: 'dchunk'; req: string; i: number; data: string }
  | { t: 'ddone'; req: string }
  | { t: 'derr'; req: string; reason: string }
  /**
   * Managing the other side's LanHub folder (list and delete), only that one folder.
   * Older versions do not know these and never answer, so the asker gives up after a wait.
   */
  | { t: 'dls'; req: string }
  | { t: 'dlsres'; req: string; items: DropItem[] }
  | { t: 'drm'; req: string; name: string }
  | { t: 'drmok'; req: string }
  | { t: 'dopen'; req: string; name: string }
  | { t: 'dopenok'; req: string }
  | { t: 'daerr'; req: string; reason: string }
  // Zone (older versions ignore these)
  | { t: 'zroom'; room: RoomInfo | null }
  | { t: 'zview'; room: RoomView | null }
  | { t: 'zact'; act: ZoneAction }
  /** "I am typing in this chat" (on) or "I stopped" (off). Never saved or queued. */
  | { t: 'typing'; to: string; on: boolean }
  /** Screen sharing: 'I am sharing my screen with you' (repeated while it lasts) or 'I stopped'. */
  | { t: 'share'; on: boolean; title?: string }
  /** Screen sharing: setting up the video link (WebRTC offer / answer / bye). */
  | { t: 'sig'; data: unknown }
  /** Streaming: 'I have a sound room open, anyone may listen' (repeated while it lasts) or 'it closed'. */
  | { t: 'sroom'; on: boolean; title?: string; n?: number }
  | { t: 'ping' };

type Announce = { t: 'here' | 'gone'; p: string; id: string; name: string; port: number; v?: string; u?: string; us?: string };

interface Store {
  v: 1;
  me: { id: string; name: string };
  contacts: Record<string, Contact>;
  groups: Record<string, Group>;
  /** seenUpTo: the newest message from others that I said I have seen. */
  chats: Record<string, { msgs: Msg[]; unread: number; seenUpTo?: number }>;
  outbox: Record<string, Item[]>;
  /** The room I own in the Zone. */
  room?: Room;
  /** The person has been through the first-time setup (their name is their own, not the Windows one). */
  setup?: boolean;
}

interface Conn {
  socket: net.Socket;
  id?: string;
  lastHeard: number;
  inflight: Set<string>;
  onReady?: (id: string) => void;
}

interface Receiving {
  conn: Conn;
  out: fs.WriteStream;
  got: number;
  /** -1 until an update's size is known. */
  size: number;
  /** Updates: version and signature, sent before the file. */
  info?: { version: string; sig: string };
  progress?: Progress;
  resolve: () => void;
  reject: (e: Error) => void;
}

/** A file or folder arriving from one person's /send, while it is being written. */
interface Dropping {
  conn: Conn;
  from: string;
  /** What the sender called it (already made safe). */
  name: string;
  /** Where it is being written, under the drops folder. */
  dir: string;
  /** Safe relative paths and sizes, in the order the bytes come. */
  files: { rel: string; size: number }[];
  /** A single file saved straight into the drops folder, under this free name. */
  rename?: string;
  /** Which file is being written now. */
  i: number;
  out?: fs.WriteStream;
  /** Bytes written into the file now open. */
  got: number;
  bytes: number;
}

export interface NodeEvents {
  /** Something changed: contacts, online, chats list, ticks. */
  changed: [];
  /** A new message in a chat (mine too). */
  message: [key: string, msg: Msg, mine: boolean];
  /** Someone tells me they share their screen with me (on), or stopped. */
  share: [from: string, on: boolean, title: string];
  /** A screen-sharing setup message from someone. */
  sig: [from: string, data: unknown];
  /** Streaming: someone's sound room is open (with how many listen), or it closed. */
  sroom: [from: string, on: boolean, title: string, n: number];
  /** Someone reacted to a message ("" = took the reaction away). */
  reaction: [key: string, msg: Msg, from: string, emoji: string];
  /** A file or folder someone sent straight to this computer arrived; it is saved in `dir`. */
  drop: [from: string, name: string, dir: string, files: number, bytes: number];
}

export interface NodeOptions {
  /** Folder for store.json and shared files. */
  dataDir: string;
  name: string;
  /** TCP port. 0 = any free port (tests). */
  port?: number;
  /** UDP port for "I am here" messages, or false to turn it off (tests). */
  discoveryPort?: number | false;
  /** This LanHub version (told to others, for updates). */
  version?: string;
  /**
   * Where a file or folder someone sends straight here is saved.
   * Default: the Documents folder, in a "LanHub" folder of its own.
   */
  dropDir?: string;
  /** How to open a file in the drop folder on this computer (for /open). Default: its normal app. Tests override it. */
  openLocal?: (absPath: string) => Promise<void>;
}

// ───────────────────────────── Helpers ─────────────────────────────

export function newId(): string {
  return randomBytes(8).toString('hex');
}

const isId = (x: unknown): x is string => typeof x === 'string' && /^[a-f0-9]{16}$/.test(x);

export function cleanName(name: unknown, fallback = 'Someone'): string {
  const s = typeof name === 'string' ? name.replace(/\s+/g, ' ').trim() : '';
  return s.slice(0, MAX_NAME) || fallback;
}

export function cleanText(text: unknown): string {
  return typeof text === 'string' ? text.trim().slice(0, MAX_TEXT) : '';
}

/** A safe file name: no folders, no characters Windows does not allow. */
export function cleanFileName(name: unknown): string {
  const base = typeof name === 'string' ? (name.split(/[\\/]/).pop() ?? '') : '';
  const s = base
    .replace(/[\x00-\x1f<>:"|?*]/g, '_')
    .replace(/^[\s.]+|[\s.]+$/g, '')
    .slice(0, 120);
  return s || 'file';
}

/**
 * A safe relative path inside a dropped folder: every part is cleaned the same way a file name is,
 * and "..", "." and absolute paths (c:\, \\server, /etc) cannot survive it. Returns '' if nothing
 * usable is left, and the drop is then refused — so a drop can only ever write inside its own folder.
 */
export function cleanRelPath(rel: unknown): string {
  const parts = (typeof rel === 'string' ? rel : '')
    .split(/[\\/]+/)
    .filter((p) => p && p !== '.' && p !== '..' && !/^[a-zA-Z]:$/.test(p))
    .map((p) => cleanFileName(p));
  // A long path can still be rejected by the file system; keep it short enough to be safe.
  return parts.length && parts.length <= 20 && parts.join('/').length <= 400 ? parts.join('/') : '';
}

/** The folder a drop is saved in: "<name>", or "<name> (2)" if that is taken. */
function freeFolder(parent: string, name: string): string {
  for (let n = 1; n < 500; n++) {
    const dir = path.join(parent, n === 1 ? name : `${name} (${n})`);
    if (!fs.existsSync(dir)) return dir;
  }
  return path.join(parent, `${name} (${Date.now()})`);
}

/**
 * Open a file or folder with its normal app on this computer, the same as a double-click.
 * rundll32 takes the path as one argument, so a space or an odd character in the name cannot
 * turn into a second command. Windows only (the app runs only on Windows).
 */
function openWithDefaultApp(absPath: string): Promise<void> {
  return new Promise((resolve, reject) => {
    if (process.platform !== 'win32') return reject(new Error('Opening from afar only works on Windows.'));
    execFile('rundll32.exe', ['url.dll,FileProtocolHandler', absPath], { windowsHide: true }, (err) => (err ? reject(err) : resolve()));
  });
}

/** A size people can read: 812 B, 44 KB, 1.3 MB, 2.1 GB. */
export function humanSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  return `${(bytes / 1024 / 1024 / 1024).toFixed(1)} GB`;
}

/**
 * The Documents folder, with a LanHub folder of its own inside it. On Windows the real Documents
 * folder is asked from Windows, since it is often moved (to OneDrive, for one).
 */
function defaultDropDir(): string {
  const home = os.homedir();
  return path.join(documentsDir() ?? home, 'LanHub');
}

function documentsDir(): string | undefined {
  if (process.platform === 'win32') {
    try {
      const out = execFileSync(
        'reg',
        ['query', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\User Shell Folders', '/v', 'Personal'],
        { encoding: 'utf8', windowsHide: true, timeout: 3000 }
      );
      const m = /Personal\s+REG_(?:EXPAND_)?SZ\s+(.+)/i.exec(out);
      // %USERPROFILE%\Documents and the like: fill in the variables.
      const dir = m?.[1].trim().replace(/%([^%]+)%/g, (all, name: string) => process.env[name] ?? all);
      if (dir && !dir.includes('%') && fs.existsSync(dir)) return dir;
    } catch {
      // no answer from Windows: try the usual place
    }
  }
  const usual = path.join(os.homedir(), 'Documents');
  return fs.existsSync(usual) ? usual : undefined;
}

function cleanFile(f: unknown): FileRef | undefined {
  const x = f as FileRef;
  if (!x || !isId(x.fid) || !isId(x.owner)) return undefined;
  const size = Number(x.size);
  if (!Number.isInteger(size) || size < 0 || size > MAX_FILE) return undefined;
  return { fid: x.fid, name: cleanFileName(x.name), size, owner: x.owner };
}

function cleanTime(t: unknown): number {
  const n = Number(t);
  const now = Date.now();
  return Number.isFinite(n) && n > 0 && n < now + 86_400_000 ? n : now;
}

function cleanPort(p: unknown): number | undefined {
  const n = Number(p);
  return Number.isInteger(n) && n > 0 && n < 65536 ? n : undefined;
}

function cleanMember(m: unknown): MemberRef | undefined {
  const x = m as MemberRef;
  if (!x || !isId(x.id)) return undefined;
  const r: MemberRef = { id: x.id, name: cleanName(x.name) };
  if (typeof x.ip === 'string' && net.isIP(x.ip)) r.ip = x.ip;
  const port = cleanPort(x.port);
  if (port) r.port = port;
  return r;
}

function cleanGroup(g: unknown): Group | undefined {
  const x = g as Group;
  if (!x || !isId(x.gid) || !Array.isArray(x.members)) return undefined;
  const members = x.members
    .slice(0, MAX_GROUP)
    .map(cleanMember)
    .filter((m): m is MemberRef => !!m);
  return {
    gid: x.gid,
    name: cleanName(x.name, 'Group'),
    members,
    updated: Number(x.updated) || 0,
    createdBy: isId(x.createdBy) ? x.createdBy : '',
  };
}

/** IPv4 addresses of this computer that others on the network can reach. */
export function localAddresses(): string[] {
  const out: string[] = [];
  for (const list of Object.values(os.networkInterfaces())) {
    for (const a of list ?? []) if (a.family === 'IPv4' && !a.internal) out.push(a.address);
  }
  return out;
}

/** Broadcast addresses of this computer's networks (like 192.168.1.255). */
function broadcastAddresses(): string[] {
  const out = new Set<string>(['255.255.255.255']);
  for (const list of Object.values(os.networkInterfaces())) {
    for (const a of list ?? []) {
      if (a.family !== 'IPv4' || a.internal) continue;
      const ip = a.address.split('.').map(Number);
      const mask = a.netmask.split('.').map(Number);
      out.add(ip.map((b, i) => (b & mask[i]) | (~mask[i] & 255)).join('.'));
    }
  }
  return [...out];
}

function plainIp(addr: string | undefined): string {
  return (addr ?? '').replace(/^::ffff:/, '');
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
      if (msg && typeof msg === 'object' && typeof (msg as { t?: unknown }).t === 'string') handle(msg as Wire);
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

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Is `target` inside `root`? (Used so a dropped folder can never write outside itself.) */
function inside(root: string, target: string): boolean {
  const rel = path.relative(path.resolve(root), path.resolve(target));
  return !!rel && !rel.startsWith('..') && !path.isAbsolute(rel);
}

/** Every file under a folder, with its path relative to it. Symlinks are left alone. */
async function walk(root: string, rel: string, out: { abs: string; rel: string; size: number }[]): Promise<void> {
  if (out.length > MAX_DROP_FILES || rel.split('/').length > 20) return;
  const here = rel ? path.join(root, ...rel.split('/')) : root;
  for (const e of await fs.promises.readdir(here, { withFileTypes: true })) {
    const name = cleanFileName(e.name);
    const next = rel ? `${rel}/${name}` : name;
    if (e.isDirectory()) await walk(root, next, out);
    else if (e.isFile()) {
      // Empty files go too: they are part of the folder, so leaving them out would change it.
      const stat = await fs.promises.stat(path.join(here, e.name));
      out.push({ abs: path.join(here, e.name), rel: next, size: stat.size });
    }
    if (out.length > MAX_DROP_FILES) return;
  }
}

/** A free file name in a folder: "report.pdf", or "report (2).pdf" if that is taken. */
function freeName(dir: string, name: string): string {
  const ext = path.extname(name);
  const base = name.slice(0, name.length - ext.length) || 'file';
  for (let n = 1; n < 500; n++) {
    const candidate = n === 1 ? name : `${base} (${n})${ext}`;
    if (!fs.existsSync(path.join(dir, candidate))) return candidate;
  }
  return `${base} (${Date.now()})${ext}`;
}

// ───────────────────────────── Node ─────────────────────────────

export class ChatNode extends EventEmitter<NodeEvents> {
  private store: Store;
  private readonly storePath: string;
  private readonly filesDir: string;
  /** Where a file or folder someone sends straight here is saved. */
  readonly dropDir: string;
  private readonly wantPort: number;
  private readonly discoveryPort: number | false;

  private server?: net.Server;
  private udp?: dgram.Socket;
  private timers: NodeJS.Timeout[] = [];
  private conns = new Map<string, Conn>();
  /** Every open connection, also those that have not said hello yet. */
  private allConns = new Set<Conn>();
  private connecting = new Set<string>();
  private receiving = new Map<string, Receiving>();
  /** Files and folders arriving from someone's /send, while they are being written. */
  private dropping = new Map<string, Dropping>();
  /** My own /send transfers, waiting for the other side to say it is ready. */
  private sending = new Map<string, { conn: Conn; ok: () => void; fail: (e: Error) => void }>();
  /** My own "list" / "delete" asks about another person's LanHub folder, waiting for their answer. */
  private asking = new Map<string, { conn: Conn; resolve: (v: unknown) => void; reject: (e: Error) => void; timer: NodeJS.Timeout }>();
  /** Open a file in my drop folder with its normal app (tests swap this out). */
  private readonly openLocal: (absPath: string) => Promise<void>;
  private saveTimer?: NodeJS.Timeout;
  private lastOnline = '';
  private running = false;
  /** The TCP port we listen on (after start). */
  port = 0;
  readonly version: string;
  /** A signed update this computer can give to others. */
  private share?: { file: string; version: string; sig: string };
  private setupShare?: { file: string; version: string; sig: string };

  constructor(opts: NodeOptions) {
    super();
    this.version = isVer(opts.version) ? opts.version : '0.0.0';
    this.storePath = path.join(opts.dataDir, 'store.json');
    this.filesDir = path.join(opts.dataDir, 'files');
    this.dropDir = opts.dropDir ?? defaultDropDir();
    this.openLocal = opts.openLocal ?? openWithDefaultApp;
    this.wantPort = opts.port ?? DEFAULT_PORT;
    this.discoveryPort = opts.discoveryPort === undefined ? DEFAULT_PORT + 1 : opts.discoveryPort;
    this.store = this.load();
    this.store.me.name = cleanName(opts.name, 'Me');
    this.zone = new Zone(this.store.me.id, this.store.room);
  }

  /**
   * Read store.json again (before start): another program (a lanhub window) ran LanHub meanwhile and
   * wrote new messages. Does nothing while running. My name stays as it is.
   */
  reload() {
    if (this.running) return;
    const name = this.store.me.name;
    this.store = this.load();
    this.store.me.name = name;
    this.zone = new Zone(this.store.me.id, this.store.room);
  }

  get me() {
    return { ...this.store.me };
  }

  // ── Saving ──

  private load(): Store {
    try {
      const s = JSON.parse(fs.readFileSync(this.storePath, 'utf8')) as Store;
      if (s && s.v === 1 && isId(s.me?.id)) {
        s.contacts ??= {};
        s.groups ??= {};
        s.chats ??= {};
        s.outbox ??= {};
        return s;
      }
    } catch {
      // first run, or a broken file: start fresh
    }
    return { v: 1, me: { id: newId(), name: 'Me' }, contacts: {}, groups: {}, chats: {}, outbox: {} };
  }

  private saveSoon() {
    if (!this.running) return;
    clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => this.saveNow(), 300);
  }

  /** Write store.json now (safely: write a temp file, then rename). */
  saveNow() {
    clearTimeout(this.saveTimer);
    this.saveTimer = undefined;
    if (!this.running) return;
    try {
      fs.mkdirSync(path.dirname(this.storePath), { recursive: true });
      const tmp = this.storePath + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify(this.store));
      fs.renameSync(tmp, this.storePath);
    } catch {
      // disk problem; try again on the next change
    }
  }

  private changed() {
    this.saveSoon();
    this.emit('changed');
  }

  // ── Start / stop ──

  /** Start listening. Returns an error message to show, or undefined if all is fine. */
  start(): Promise<string | undefined> {
    return new Promise((resolve) => {
      const server = net.createServer((socket) => this.attach(socket));
      server.once('error', (err: NodeJS.ErrnoException) => {
        resolve(
          err.code === 'EADDRINUSE'
            ? 'LanHub is already open in another VS Code window (or another program uses the port). Use that window to chat.'
            : `Could not start: ${err.message}`
        );
      });
      server.listen(this.wantPort, '0.0.0.0', () => {
        this.server = server;
        this.port = (server.address() as net.AddressInfo).port;
        this.running = true;
        server.on('error', () => undefined);
        this.startDiscovery();
        // Images we have not fetched yet (for example, VS Code closed while one was coming).
        for (const c of Object.values(this.store.chats)) for (const m of c.msgs) if (m.file) this.wantImage(m.file);
        this.timers.push(setInterval(() => this.tick(), timing.retryEveryMs));
        this.timers.push(setInterval(() => { if (this.zone.ludoTimeouts()) this.zoneChanged(); }, 1000));
        // The bot (in my room): its turn, if nothing else made it move already.
        this.timers.push(setInterval(() => { if (this.zone.botTick()) this.zoneChanged(); }, 1000));
        // Snake: the room owner's computer moves everyone a few times a second.
        this.timers.push(setInterval(() => this.snakeLoop(), this.zone.snakeTickMs));
        this.tick();
        this.saveNow();
        resolve(undefined);
      });
    });
  }

  /** VS Code is closing: say goodbye on the network, save, close everything. */
  stop() {
    if (!this.running) return;
    this.announce('gone');
    this.saveNow();
    this.running = false;
    for (const t of this.timers) clearInterval(t);
    clearTimeout(this.botTimer);
    this.timers = [];
    for (const c of this.allConns) c.socket.destroy();
    this.allConns.clear();
    this.conns.clear();
    for (const r of this.receiving.values()) r.reject(new Error('Closed.'));
    for (const req of [...this.dropping.keys()]) this.dropFailed(req);
    for (const s of this.sending.values()) s.fail(new Error('Closed.'));
    this.sending.clear();
    for (const a of this.asking.values()) {
      clearTimeout(a.timer);
      a.reject(new Error('Closed.'));
    }
    this.asking.clear();
    this.server?.close();
    this.server = undefined;
    const udp = this.udp;
    this.udp = undefined;
    setTimeout(() => {
      try {
        udp?.close();
      } catch {
        /* already closed */
      }
    }, 50).unref();
  }

  get isRunning() {
    return this.running;
  }

  // ── Finding people on the network ──

  private startDiscovery() {
    if (this.discoveryPort === false) return;
    const udp = dgram.createSocket({ type: 'udp4', reuseAddr: true });
    udp.on('error', () => undefined); // people can still be added by IP
    udp.on('message', (buf, rinfo) => this.onAnnounce(buf, rinfo.address));
    udp.bind(this.discoveryPort, () => {
      try {
        udp.setBroadcast(true);
      } catch {
        /* not allowed here */
      }
      this.announce('here');
    });
    this.udp = udp;
    this.timers.push(setInterval(() => this.announce('here'), timing.announceEveryMs));
  }

  private announce(t: 'here' | 'gone') {
    const udp = this.udp;
    if (!udp || this.discoveryPort === false) return;
    const a: Announce = {
      t,
      p: PROTOCOL,
      id: this.store.me.id,
      name: this.store.me.name,
      port: this.port,
      v: this.version,
      u: this.share?.version,
      us: this.setupShare?.version,
    };
    const buf = Buffer.from(JSON.stringify(a));
    for (const addr of broadcastAddresses()) udp.send(buf, this.discoveryPort, addr, () => undefined);
  }

  private onAnnounce(buf: Buffer, ip: string) {
    let a: Announce;
    try {
      a = JSON.parse(buf.toString('utf8')) as Announce;
    } catch {
      return;
    }
    if (!a || a.p !== PROTOCOL || !isId(a.id) || a.id === this.store.me.id) return;
    const port = cleanPort(a.port);
    if (!port) return;
    if (a.t === 'gone') {
      const c = this.store.contacts[a.id];
      if (c) {
        c.lastSeen = 0;
        this.changed();
      }
      return;
    }
    this.seen(a.id, a.name, plainIp(ip), port, a.v, a.u, a.us);
  }

  /** We heard from someone: add or update them. */
  private seen(id: string, name: unknown, ip: string, port: number, v?: unknown, u?: unknown, us?: unknown) {
    const c = this.store.contacts[id];
    const clean = cleanName(name);
    const wasOnline = this.isOnline(id);
    const ver = isVer(v) ? v : undefined;
    const upd = isVer(u) ? u : undefined;
    const setupUpd = isVer(us) ? us : undefined;
    if (!c) {
      this.store.contacts[id] = { id, name: clean, ip, port, lastSeen: Date.now(), v: ver, u: upd, us: setupUpd };
      this.changed();
    } else {
      const moved = c.name !== clean || c.ip !== ip || c.port !== port || c.v !== ver || c.u !== upd || c.us !== setupUpd;
      c.name = clean;
      c.ip = ip;
      c.port = port;
      c.v = ver;
      c.u = upd;
      c.us = setupUpd;
      c.lastSeen = Date.now();
      if (moved || !wasOnline) this.changed();
    }
    if (this.store.outbox[id]?.length) this.connectTo(id);
  }

  isOnline(id: string): boolean {
    if (this.conns.has(id)) return true;
    const c = this.store.contacts[id];
    return !!c && Date.now() - c.lastSeen < timing.onlineForMs;
  }

  /** Every few seconds: retry deliveries, notice who went offline, ping. */
  private tick() {
    const now = Date.now();
    for (const [id, items] of Object.entries(this.store.outbox)) if (items.length) this.connectTo(id);
    if (this.imageQueue.size) this.fetchImages();
    this.zoneTick();
    for (const c of this.conns.values()) {
      if (now - c.lastHeard > timing.deadAfterMs) c.socket.destroy();
      else if (now - c.lastHeard > timing.pingEveryMs / 2) write(c.socket, { t: 'ping' });
    }
    const online = Object.keys(this.store.contacts)
      .filter((id) => this.isOnline(id))
      .sort()
      .join(',');
    if (online !== this.lastOnline) {
      this.lastOnline = online;
      this.emit('changed');
    }
  }

  // ── Connections ──

  private attach(socket: net.Socket, onReady?: (id: string) => void): Conn {
    const conn: Conn = { socket, lastHeard: Date.now(), inflight: new Set(), onReady };
    if (!this.running) {
      socket.destroy();
      return conn;
    }
    this.allConns.add(conn);
    socket.setNoDelay(true);
    socket.setKeepAlive(true, 10_000);
    socket.on('error', () => undefined);
    const helloTimer = setTimeout(() => {
      if (!conn.id) socket.destroy();
    }, timing.connectTimeoutMs);
    socket.on('close', () => {
      clearTimeout(helloTimer);
      this.allConns.delete(conn);
      for (const [req, r] of this.receiving) {
        if (r.conn === conn) {
          this.receiving.delete(req);
          r.reject(new Error('Connection lost.'));
        }
      }
      // A file or folder that was arriving over this connection will never finish: clear it away.
      for (const [req, d] of this.dropping) if (d.conn === conn) this.dropFailed(req);
      for (const [req, s] of this.sending) {
        if (s.conn !== conn) continue;
        this.sending.delete(req);
        s.fail(new Error('Connection lost.'));
      }
      for (const [req, a] of this.asking) {
        if (a.conn !== conn) continue;
        clearTimeout(a.timer);
        this.asking.delete(req);
        a.reject(new Error(`${this.nameOf(conn.id ?? '')} went offline.`));
      }
      if (conn.id && this.conns.get(conn.id) === conn) {
        this.conns.delete(conn.id);
        this.zoneLost(conn.id);
        this.emit('changed');
      }
    });
    write(socket, {
      t: 'hello',
      p: PROTOCOL,
      id: this.store.me.id,
      name: this.store.me.name,
      port: this.port,
      v: this.version,
      u: this.share?.version,
      us: this.setupShare?.version,
    });
    onLines(socket, (msg) => this.onWire(conn, msg));
    return conn;
  }

  /** Make sure we have a connection to this person (if we know where they are). */
  private connectTo(id: string) {
    if (!this.running || this.conns.has(id) || this.connecting.has(id)) return;
    const c = this.store.contacts[id];
    if (!c?.ip || !c.port) return;
    this.connecting.add(id);
    const socket = net.connect({ host: c.ip, port: c.port });
    const timer = setTimeout(() => socket.destroy(), timing.connectTimeoutMs);
    socket.once('connect', () => clearTimeout(timer));
    socket.once('close', () => {
      clearTimeout(timer);
      this.connecting.delete(id);
    });
    this.attach(socket, () => this.connecting.delete(id));
  }

  /** Wait until we are connected to this person, or give up. */
  private async connection(id: string, waitMs = timing.connectTimeoutMs): Promise<Conn> {
    const end = Date.now() + waitMs;
    for (;;) {
      const c = this.conns.get(id);
      if (c) return c;
      if (Date.now() > end) throw new Error(`${this.nameOf(id)} is offline right now.`);
      this.connectTo(id);
      await sleep(50);
    }
  }

  private onWire(conn: Conn, msg: Wire) {
    if (!this.running) return;
    conn.lastHeard = Date.now();
    if (!conn.id) {
      if (msg.t !== 'hello' || msg.p !== PROTOCOL || !isId(msg.id) || msg.id === this.store.me.id) {
        if (msg.t === 'hello') conn.socket.destroy();
        return;
      }
      conn.id = msg.id;
      const old = this.conns.get(msg.id);
      this.conns.set(msg.id, conn);
      if (old && old !== conn) old.socket.destroy();
      const port = cleanPort(msg.port);
      if (port) this.seen(msg.id, msg.name, plainIp(conn.socket.remoteAddress), port, msg.v, msg.u, msg.us);
      conn.onReady?.(msg.id);
      this.flush(msg.id);
      this.sendWaitingTyping(msg.id);
      this.zoneHello(conn, msg.id);
      this.emit('changed');
      return;
    }
    const peer = conn.id;
    switch (msg.t) {
      case 'items': {
        const iids: string[] = [];
        for (const item of Array.isArray(msg.items) ? msg.items : []) {
          if (typeof item?.iid !== 'string') continue;
          iids.push(item.iid.slice(0, 40));
          this.onItem(peer, item);
        }
        write(conn.socket, { t: 'ack', iids });
        this.changed();
        break;
      }
      case 'ack':
        this.onAck(peer, conn, Array.isArray(msg.iids) ? msg.iids : []);
        break;
      case 'share':
        this.emit('share', peer, msg.on === true, cleanText(msg.title).replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 80));
        break;
      case 'sig':
        if (msg.data && typeof msg.data === 'object' && JSON.stringify(msg.data).length < 200_000) this.emit('sig', peer, msg.data);
        break;
      case 'sroom': {
        const n = Number(msg.n);
        this.emit(
          'sroom',
          peer,
          msg.on === true,
          cleanText(msg.title).replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 60),
          Number.isInteger(n) && n >= 0 && n < 1000 ? n : 0
        );
        break;
      }
      case 'typing':
        this.onTyping(peer, String(msg.to), msg.on === true);
        break;
      case 'fget':
        void this.serveFile(conn, String(msg.req).slice(0, 40), String(msg.fid));
        break;
      case 'zroom':
      case 'zview':
      case 'zact':
        this.onZone(conn, peer, msg);
        break;
      case 'uget':
        void this.serveUpdate(conn, String(msg.req).slice(0, 40));
        break;
      case 'useget':
        void this.serveSetupUpdate(conn, String(msg.req).slice(0, 40));
        break;
      case 'uinfo': {
        const r = this.receiving.get(String(msg.req));
        const size = Number(msg.size);
        if (!r || !isVer(msg.version) || typeof msg.sig !== 'string' || !Number.isInteger(size) || size < 0 || size > 100 * 1024 * 1024) {
          r?.reject(new Error('The update did not arrive correctly.'));
          return;
        }
        r.size = size;
        r.info = { version: msg.version, sig: msg.sig.slice(0, 200) };
        break;
      }
      case 'usinfo': {
        const r = this.receiving.get(String(msg.req));
        const size = Number(msg.size);
        if (!r || !isVer(msg.version) || typeof msg.sig !== 'string' || !Number.isInteger(size) || size < 0 || size > 100 * 1024 * 1024) {
          r?.reject(new Error('The setup update did not arrive correctly.'));
          return;
        }
        r.size = size;
        r.info = { version: msg.version, sig: msg.sig.slice(0, 200) };
        break;
      }
      case 'fdata': {
        const r = this.receiving.get(String(msg.req));
        if (!r) return;
        const buf = Buffer.from(String(msg.data), 'base64');
        r.got += buf.length;
        if (r.size < 0 || r.got > r.size) return r.reject(new Error('The file did not arrive correctly.'));
        r.out.write(buf);
        r.progress?.(r.got, r.size);
        break;
      }
      case 'fdone': {
        const r = this.receiving.get(String(msg.req));
        if (!r) return;
        if (r.got !== r.size) return r.reject(new Error('The file did not arrive correctly.'));
        r.out.end(() => r.resolve());
        break;
      }
      case 'ferr':
        this.receiving.get(String(msg.req))?.reject(new Error(cleanText(msg.reason) || 'Could not get the file.'));
        break;
      case 'dput':
        this.onDropStart(conn, peer, msg);
        break;
      case 'dok':
        this.sending.get(String(msg.req))?.ok();
        break;
      case 'dchunk':
        this.onDropChunk(String(msg.req).slice(0, 40), msg.i, msg.data);
        break;
      case 'ddone':
        this.onDropDone(String(msg.req).slice(0, 40));
        break;
      case 'derr': {
        const req = String(msg.req).slice(0, 40);
        const why = cleanText(msg.reason) || 'It could not be sent.';
        // Either my own send was refused, or the sender gave up on one arriving here.
        this.sending.get(req)?.fail(new Error(`${this.nameOf(peer)}: ${why}`));
        this.dropFailed(req);
        break;
      }
      case 'dls':
        this.onListDrop(conn, String(msg.req).slice(0, 40));
        break;
      case 'dlsres':
        this.settleAsk(String(msg.req), Array.isArray(msg.items) ? msg.items.slice(0, MAX_DROP_FILES) : []);
        break;
      case 'drm':
        this.onDeleteDrop(conn, String(msg.req).slice(0, 40), msg.name);
        break;
      case 'drmok':
        this.settleAsk(String(msg.req), undefined);
        break;
      case 'dopen':
        this.onOpenDrop(conn, String(msg.req).slice(0, 40), msg.name);
        break;
      case 'dopenok':
        this.settleAsk(String(msg.req), undefined);
        break;
      case 'daerr':
        this.failAsk(String(msg.req), `${this.nameOf(peer)}: ${cleanText(msg.reason) || 'It did not work.'}`);
        break;
    }
  }

  // ── Sending items (messages, group changes) reliably ──

  private enqueue(peer: string, item: Item) {
    (this.store.outbox[peer] ??= []).push(item);
    this.saveSoon();
    if (this.conns.has(peer)) this.flush(peer);
    else this.connectTo(peer);
  }

  /** Send everything waiting for this person. */
  private flush(peer: string) {
    const conn = this.conns.get(peer);
    const items = this.store.outbox[peer];
    if (!conn || !items?.length) return;
    let batch: Item[] = [];
    let bytes = 0;
    const send = () => {
      if (batch.length) write(conn.socket, { t: 'items', items: batch });
      batch = [];
      bytes = 0;
    };
    for (const item of items) {
      if (conn.inflight.has(item.iid)) continue;
      conn.inflight.add(item.iid);
      const size = JSON.stringify(item).length;
      if (bytes + size > BATCH_BYTES) send();
      batch.push(item);
      bytes += size;
    }
    send();
  }

  private onAck(peer: string, conn: Conn, iids: unknown[]) {
    const items = this.store.outbox[peer];
    if (!items) return;
    const done = new Set(iids.map(String));
    const keep: Item[] = [];
    for (const item of items) {
      if (!done.has(item.iid)) {
        keep.push(item);
        continue;
      }
      conn.inflight.delete(item.iid);
      if (item.k === 'msg') {
        // Delivered: update the ticks on my copy.
        const key = item.m.to === 'd' ? `d:${peer}` : item.m.to;
        const m = this.store.chats[key]?.msgs.find((x) => x.mid === item.m.mid);
        if (m?.pending) m.pending = m.pending.filter((p) => p !== peer);
      }
    }
    if (keep.length) this.store.outbox[peer] = keep;
    else delete this.store.outbox[peer];
    this.changed();
  }

  /** Something arrived from `peer`. Safe to receive twice. */
  private onItem(peer: string, item: Item) {
    if (item.k === 'msg') {
      const w = item.m;
      if (!w || w.from !== peer || typeof w.mid !== 'string') return;
      let key: string;
      if (w.to === 'd') key = `d:${peer}`;
      else if (typeof w.to === 'string' && isId(w.to.slice(2)) && w.to.startsWith('g:')) {
        key = w.to;
        const gid = w.to.slice(2);
        // A message for a group we do not know yet: keep it; the group info follows.
        this.store.groups[gid] ??= {
          gid,
          name: 'Group',
          members: [{ id: peer, name: cleanName(w.fromName) }, { id: this.store.me.id, name: this.store.me.name }],
          updated: 0,
          createdBy: '',
        };
      } else return;
      const m: Msg = {
        mid: w.mid.slice(0, 40),
        key,
        from: peer,
        fromName: cleanName(w.fromName),
        text: cleanText(w.text),
        time: cleanTime(w.time),
      };
      const file = cleanFile(w.file);
      if (file && file.owner === peer) m.file = file;
      const quote = cleanQuote(w.replyTo);
      if (quote) m.replyTo = quote;
      if (!m.text && !m.file) return;
      this.stopTyping(key, peer);
      if (this.addMsg(m, true)) {
        this.emit('message', key, m, false);
        if (m.file) this.wantImage(m.file);
      }
      return;
    }

    if (item.k === 'group') {
      const g = cleanGroup(item.g);
      if (!g) return;
      const ids = new Set(g.members.map((m) => m.id));
      if (!ids.has(peer) || !ids.has(this.store.me.id)) return;
      const old = this.store.groups[g.gid];
      if (old && old.updated >= g.updated) return;
      this.store.groups[g.gid] = g;
      this.learnMembers(g);
      const by = this.nameOf(peer);
      if (!old || old.updated === 0) {
        this.addSystem(`g:${g.gid}`, `${by} added you to "${g.name}".`);
      } else {
        const before = new Set(old.members.map((m) => m.id));
        const added = g.members.filter((m) => !before.has(m.id)).map((m) => m.name);
        if (added.length) this.addSystem(`g:${g.gid}`, `${by} added ${added.join(', ')}.`);
        if (old.name !== g.name) this.addSystem(`g:${g.gid}`, `${by} renamed the group to "${g.name}".`);
      }
      return;
    }

    if (item.k === 'edit' || item.k === 'del' || item.k === 'seen') {
      const key = item.to === 'd' ? `d:${peer}` : String(item.to);
      if (key.startsWith('g:') && !this.store.groups[key.slice(2)]?.members.some((m) => m.id === peer)) return;
      const msgs = this.store.chats[key]?.msgs;
      if (!msgs) return;
      if (item.k === 'seen') {
        const upTo = Number(item.upTo) || 0;
        for (const m of msgs) {
          if (m.from !== this.store.me.id || m.time > upTo || m.system) continue;
          if (m.pending) m.pending = m.pending.filter((p) => p !== peer);
          if (!m.seenBy?.includes(peer)) (m.seenBy ??= []).push(peer);
        }
        return;
      }
      // Only the sender may change or delete a message.
      const m = msgs.find((x) => x.mid === item.mid);
      if (!m || m.from !== peer || m.deleted) return;
      if (item.k === 'edit') {
        const text = cleanText(item.text);
        if (!text) return;
        m.text = text;
        m.edited = true;
      } else {
        m.deleted = true;
        m.text = '';
        delete m.file;
        delete m.reactions;
        delete m.edited;
      }
      this.emit('changed');
      return;
    }

    if (item.k === 'react') {
      const key = item.to === 'd' ? `d:${peer}` : String(item.to);
      if (key.startsWith('g:') && !this.store.groups[key.slice(2)]?.members.some((m) => m.id === peer)) return;
      const m = this.store.chats[key]?.msgs.find((x) => x.mid === item.mid);
      if (!m || m.system) return;
      const emoji = cleanText(item.emoji).slice(0, 16);
      m.reactions ??= {};
      if (emoji) m.reactions[peer] = emoji;
      else delete m.reactions[peer];
      this.emit('reaction', key, m, peer, emoji);
      return;
    }

    if (item.k === 'left') {
      const g = this.store.groups[String(item.gid)];
      if (!g || item.id !== peer) return;
      if (!g.members.some((m) => m.id === peer)) return;
      g.members = g.members.filter((m) => m.id !== peer);
      g.updated = Math.max(g.updated, cleanTime(item.at));
      this.addSystem(`g:${g.gid}`, `${cleanName(item.name)} left.`);
    }
  }

  /** Group members we have never seen become contacts, so we can reach them. */
  private learnMembers(g: Group) {
    for (const m of g.members) {
      if (m.id === this.store.me.id || this.store.contacts[m.id]) continue;
      this.store.contacts[m.id] = { id: m.id, name: m.name, ip: m.ip ?? '', port: m.port ?? DEFAULT_PORT, lastSeen: 0 };
    }
  }

  // ── Chats ──

  private chat(key: string) {
    return (this.store.chats[key] ??= { msgs: [], unread: 0 });
  }

  /** Adds a message in time order. Returns false if we already had it. */
  private addMsg(m: Msg, countUnread: boolean): boolean {
    const c = this.chat(m.key);
    if (c.msgs.some((x) => x.mid === m.mid)) return false;
    let i = c.msgs.length;
    while (i > 0 && c.msgs[i - 1].time > m.time) i--;
    c.msgs.splice(i, 0, m);
    if (c.msgs.length > MAX_MSGS) c.msgs.splice(0, c.msgs.length - MAX_MSGS);
    if (countUnread) c.unread++;
    this.saveSoon();
    return true;
  }

  private addSystem(key: string, text: string) {
    const m: Msg = { mid: newId(), key, from: '', fromName: '', text, time: Date.now(), system: true };
    this.addMsg(m, false);
    this.emit('message', key, m, false);
  }

  nameOf(id: string): string {
    if (id === this.store.me.id) return this.store.me.name;
    return this.store.contacts[id]?.name ?? 'Someone';
  }

  private refOf(id: string): MemberRef {
    if (id === this.store.me.id) return { id, name: this.store.me.name, port: this.port };
    const c = this.store.contacts[id];
    return c ? { id, name: c.name, ip: c.ip || undefined, port: c.port } : { id, name: 'Someone' };
  }

  private recipients(key: string): string[] {
    if (key.startsWith('d:')) return [key.slice(2)];
    const g = this.store.groups[key.slice(2)];
    return g ? g.members.map((m) => m.id).filter((id) => id !== this.store.me.id) : [];
  }

  /** All chats for the list: people and groups, newest first. */
  chats(): ChatSummary[] {
    const out: ChatSummary[] = [];
    for (const c of Object.values(this.store.contacts)) {
      const key = `d:${c.id}`;
      const ch = this.store.chats[key];
      out.push({
        key,
        kind: 'direct',
        title: c.name,
        online: this.isOnline(c.id),
        last: ch?.msgs[ch.msgs.length - 1],
        unread: ch?.unread ?? 0,
        typing: this.typingIn(key),
      });
    }
    for (const g of Object.values(this.store.groups)) {
      const key = `g:${g.gid}`;
      const ch = this.store.chats[key];
      out.push({
        key,
        kind: 'group',
        title: g.name,
        online: g.members.some((m) => m.id !== this.store.me.id && this.isOnline(m.id)),
        last: ch?.msgs[ch.msgs.length - 1],
        unread: ch?.unread ?? 0,
        members: g.members.map((m) => ({ id: m.id, name: this.nameOf(m.id) })),
        typing: this.typingIn(key),
      });
    }
    return out.sort((a, b) => {
      const ta = a.last?.time ?? 0;
      const tb = b.last?.time ?? 0;
      if (ta !== tb) return tb - ta;
      if (a.online !== b.online) return a.online ? -1 : 1;
      return a.title.localeCompare(b.title);
    });
  }

  /** Clear chat: delete all messages of one chat, on this computer only. */
  clearChat(key: string) {
    const c = this.store.chats[key];
    if (!c) return;
    c.msgs = [];
    c.unread = 0;
    this.changed();
  }

  /** Delete all chats: every message of every chat, on this computer only. */
  clearAllChats() {
    for (const c of Object.values(this.store.chats)) {
      c.msgs = [];
      c.unread = 0;
    }
    this.changed();
  }

  /**
   * Forgot PIN: erase my chat history and the files and images on this
   * computer. People, groups and messages still waiting to be delivered stay.
   */
  wipeHistory() {
    this.store.chats = {};
    this.imageQueue.clear();
    for (const dir of [this.filesDir, this.mediaDir]) {
      try {
        fs.rmSync(dir, { recursive: true, force: true });
      } catch {
        // in use; files there can no longer be reached from the chat anyway
      }
    }
    this.saveNow();
    this.emit('changed');
  }

  // ── Typing… ──

  /** Who is typing where: chat key → person id → until when. */
  private typing = new Map<string, Map<string, number>>();
  private typingTimer?: NodeJS.Timeout;

  private typingIn(key: string): string[] | undefined {
    const now = Date.now();
    const who = [...(this.typing.get(key) ?? new Map<string, number>()).entries()]
      .filter(([, until]) => until > now)
      .map(([id]) => this.nameOf(id));
    return who.length ? who : undefined;
  }

  private onTyping(peer: string, to: string, on: boolean) {
    const key = to === 'd' ? `d:${peer}` : to;
    if (key.startsWith('g:') && !this.store.groups[key.slice(2)]?.members.some((m) => m.id === peer)) return;
    if (key.startsWith('d:') && !this.store.contacts[peer]) return;
    let m = this.typing.get(key);
    if (!m) this.typing.set(key, (m = new Map()));
    const was = m.has(peer) && (m.get(peer) ?? 0) > Date.now();
    if (on) m.set(peer, Date.now() + TYPING_FOR_MS);
    else m.delete(peer);
    if (was !== on) this.emit('changed');
    // Take "typing…" away by itself if no new signal comes.
    clearTimeout(this.typingTimer);
    this.typingTimer = setTimeout(() => this.emit('changed'), TYPING_FOR_MS + 100);
    this.typingTimer.unref();
  }

  // ── Screen sharing (the video itself goes straight between the two windows) ──

  /** Tell these people I share my screen with them (or that I stopped). */
  sendShare(ids: string[], on: boolean, title: string) {
    for (const id of ids) {
      const conn = this.conns.get(id);
      if (conn) write(conn.socket, { t: 'share', on, title });
      else if (on) this.connectTo(id);
    }
  }

  /** Streaming: tell everyone online that my sound room is open (with how many listen), or that it closed. */
  sendStreamRoom(on: boolean, title: string, listeners: number) {
    for (const id of Object.keys(this.store.contacts)) {
      const conn = this.conns.get(id);
      if (conn) write(conn.socket, { t: 'sroom', on, title, n: listeners });
      else if (on && this.isOnline(id)) this.connectTo(id);
    }
  }

  /** Send a screen-sharing setup message to one person. */
  async sendSig(peer: string, data: unknown): Promise<void> {
    const conn = await this.connection(peer);
    write(conn.socket, { t: 'sig', data });
  }

  /** Tell the others in this chat that I am typing (or stopped). Only to people connected right now. */
  sendTyping(key: string, on: boolean) {
    const to = key.startsWith('d:') ? 'd' : key;
    for (const peer of this.recipients(key)) {
      const conn = this.conns.get(peer);
      if (conn) {
        write(conn.socket, { t: 'typing', to, on });
        this.typingWaiting.delete(peer);
      } else if (on) {
        // Not connected yet: send it as soon as we are (if still fresh).
        this.typingWaiting.set(peer, { to, at: Date.now() });
        this.connectTo(peer);
      } else {
        this.typingWaiting.delete(peer);
      }
    }
  }

  /** "Typing" signals waiting for a connection: person id → chat and when. */
  private typingWaiting = new Map<string, { to: string; at: number }>();

  private sendWaitingTyping(peer: string) {
    const w = this.typingWaiting.get(peer);
    const conn = this.conns.get(peer);
    if (!w || !conn) return;
    this.typingWaiting.delete(peer);
    if (Date.now() - w.at < 4000) write(conn.socket, { t: 'typing', to: w.to, on: true });
  }

  /** A message from someone ends their "typing…". */
  private stopTyping(key: string, peer: string) {
    if (this.typing.get(key)?.delete(peer)) this.emit('changed');
  }

  summary(key: string): ChatSummary | undefined {
    return this.chats().find((c) => c.key === key);
  }

  messages(key: string): Msg[] {
    return this.store.chats[key]?.msgs ?? [];
  }

  contacts(): (Contact & { online: boolean })[] {
    return Object.values(this.store.contacts)
      .map((c) => ({ ...c, online: this.isOnline(c.id) }))
      .sort((a, b) => (a.online !== b.online ? (a.online ? -1 : 1) : a.name.localeCompare(b.name)));
  }

  /** Send "seen" to others (turn off for privacy, like WhatsApp's read receipts). */
  readReceipts = true;

  /** I am looking at this chat: no more unread, and tell the senders I have seen their messages. */
  markRead(key: string) {
    const c = this.store.chats[key];
    if (!c) return;
    if (c.unread) {
      c.unread = 0;
      this.changed();
    }
    if (!this.readReceipts) return;
    const me = this.store.me.id;
    const theirs = c.msgs.filter((m) => m.from !== me && !m.system);
    const newest = theirs.length ? theirs[theirs.length - 1].time : 0;
    const already = c.seenUpTo ?? 0;
    if (newest <= already) return;
    // Tell only the people who sent the messages that are newly seen.
    const senders = new Set(theirs.filter((m) => m.time > already).map((m) => m.from));
    const to = key.startsWith('d:') ? 'd' : key;
    for (const peer of senders) {
      if (this.recipients(key).includes(peer)) this.enqueue(peer, { iid: newId(), k: 'seen', to, upTo: newest });
    }
    c.seenUpTo = newest;
    this.saveSoon();
  }

  private findMine(key: string, mid: string): Msg | undefined {
    const m = this.store.chats[key]?.msgs.find((x) => x.mid === mid);
    return m && m.from === this.store.me.id && !m.system && !m.deleted ? m : undefined;
  }

  /** Change the text of my message, for everyone. */
  editMsg(key: string, mid: string, text: string): boolean {
    const m = this.findMine(key, mid);
    const clean = cleanText(text);
    if (!m || !clean || (!m.text && m.file)) return false;
    if (clean === m.text) return true;
    m.text = clean;
    m.edited = true;
    const to = key.startsWith('d:') ? 'd' : key;
    for (const peer of this.recipients(key)) this.enqueue(peer, { iid: newId(), k: 'edit', to, mid, text: clean });
    this.changed();
    return true;
  }

  /** Delete my message for everyone in the chat. */
  deleteForEveryone(key: string, mid: string): boolean {
    const m = this.findMine(key, mid);
    if (!m) return false;
    m.deleted = true;
    m.text = '';
    delete m.file;
    delete m.reactions;
    delete m.edited;
    const to = key.startsWith('d:') ? 'd' : key;
    for (const peer of this.recipients(key)) this.enqueue(peer, { iid: newId(), k: 'del', to, mid });
    this.changed();
    return true;
  }

  /** Remove one of MY messages from my own chat only. Others' messages cannot be deleted. */
  deleteForMe(key: string, mid: string): boolean {
    const c = this.store.chats[key];
    if (!c) return false;
    const i = c.msgs.findIndex((x) => x.mid === mid && x.from === this.store.me.id);
    if (i < 0) return false;
    c.msgs.splice(i, 1);
    this.changed();
    return true;
  }

  /** For "Info": who has seen my message, who only got it, who has not got it yet. */
  msgInfo(key: string, mid: string): { id: string; name: string; status: 'seen' | 'delivered' | 'waiting' }[] {
    const m = this.store.chats[key]?.msgs.find((x) => x.mid === mid);
    if (!m || m.from !== this.store.me.id) return [];
    return this.recipients(key).map((id) => ({
      id,
      name: this.nameOf(id),
      status: m.seenBy?.includes(id) ? 'seen' : m.pending?.includes(id) ? 'waiting' : 'delivered',
    }));
  }

  unreadTotal(): number {
    return Object.values(this.store.chats).reduce((n, c) => n + c.unread, 0);
  }

  // ── Doing things ──

  setName(name: string) {
    this.store.me.name = cleanName(name, 'Me');
    this.announce('here');
    this.changed();
  }

  /** First time on this computer: nothing has been set up and nobody is known yet. */
  get needsSetup(): boolean {
    return !this.store.setup && !Object.keys(this.store.contacts).length;
  }

  /** The first-time setup is over; do not ask again. */
  finishSetup() {
    this.store.setup = true;
    this.saveSoon();
    this.changed();
  }

  /** Add someone by IP address (for networks where people do not show up by themselves). */
  async addByAddress(ip: string, port = DEFAULT_PORT): Promise<Contact> {
    if (!this.running) throw new Error('LanHub is not running in this window.');
    ip = ip.trim();
    if (!net.isIP(ip)) throw new Error('That is not an IP address (example: 192.168.1.20).');
    return new Promise((resolve, reject) => {
      const socket = net.connect({ host: ip, port });
      const timer = setTimeout(() => {
        socket.destroy();
        reject(new Error(`No answer from ${ip}. Is LanHub open on that computer?`));
      }, timing.connectTimeoutMs);
      socket.once('error', (e: NodeJS.ErrnoException) => {
        clearTimeout(timer);
        reject(
          new Error(e.code === 'ECONNREFUSED' ? `LanHub is not open on ${ip}.` : `Could not reach ${ip}: ${e.message}`)
        );
      });
      this.attach(socket, (id) => {
        clearTimeout(timer);
        resolve({ ...this.store.contacts[id] });
      });
    });
  }

  /** Send a text message (optionally as a reply to `replyToMid`). Returns undefined if there is nothing to send. */
  sendText(key: string, text: string, replyToMid?: string): Msg | undefined {
    const clean = cleanText(text);
    if (!clean) return undefined;
    return this.sendMsg(key, clean, undefined, replyToMid);
  }

  /** A short copy of a message, for a reply. */
  private quoteOf(key: string, mid?: string): Quote | undefined {
    const o = mid ? this.store.chats[key]?.msgs.find((x) => x.mid === mid) : undefined;
    if (!o || o.system || o.deleted) return undefined;
    const text = o.text || (o.file ? `📄 ${o.file.name}` : '');
    return { mid: o.mid, from: o.from, fromName: o.fromName || this.nameOf(o.from), text: text.slice(0, 200) };
  }

  private sendMsg(key: string, text: string, file?: FileRef, replyToMid?: string): Msg | undefined {
    const to = this.recipients(key);
    if (key.startsWith('g:') && !this.store.groups[key.slice(2)]) return undefined;
    const me = this.store.me;
    const m: Msg = { mid: newId(), key, from: me.id, fromName: me.name, text, time: Date.now(), pending: [...to] };
    if (file) m.file = file;
    const quote = this.quoteOf(key, replyToMid);
    if (quote) m.replyTo = quote;
    this.addMsg(m, false);
    const wire: WireMsg = { mid: m.mid, to: key.startsWith('d:') ? 'd' : key, from: me.id, fromName: me.name, text, time: m.time };
    if (file) wire.file = file;
    if (quote) wire.replyTo = quote;
    for (const peer of to) this.enqueue(peer, { iid: newId(), k: 'msg', m: wire });
    this.emit('message', key, m, true);
    this.changed();
    return m;
  }

  /** Share a file (up to 25 MB) in a chat. It stays on this computer until someone saves it. */
  async sendFile(key: string, filePath: string, progress?: Progress): Promise<Msg> {
    const stat = await fs.promises.stat(filePath);
    if (!stat.isFile()) throw new Error('This is not a file.');
    if (stat.size > MAX_FILE) throw new Error('The file is bigger than 25 MB.');
    const fid = newId();
    await fs.promises.mkdir(this.filesDir, { recursive: true });
    await fs.promises.copyFile(filePath, path.join(this.filesDir, fid));
    progress?.(stat.size, stat.size);
    const file: FileRef = { fid, name: cleanFileName(path.basename(filePath)), size: stat.size, owner: this.store.me.id };
    if (isImage(file) && file.size <= MAX_AUTO_IMAGE) {
      // A copy with the right ending, so it can be shown and opened.
      await fs.promises.mkdir(this.mediaDir, { recursive: true });
      await fs.promises.copyFile(filePath, path.join(this.mediaDir, fid + path.extname(file.name).toLowerCase()));
    }
    const m = this.sendMsg(key, '', file);
    if (!m) throw new Error('This chat is not available.');
    return m;
  }

  /** Save a shared file. The person who shared it must be online. */
  async downloadFile(file: FileRef, destPath: string, progress?: Progress): Promise<void> {
    if (file.owner === this.store.me.id) {
      await fs.promises.copyFile(path.join(this.filesDir, file.fid), destPath);
      progress?.(file.size, file.size);
      return;
    }
    const conn = await this.connection(file.owner);
    const req = newId();
    const part = destPath + '.part';
    const out = fs.createWriteStream(part);
    try {
      await new Promise<void>((resolve, reject) => {
        this.receiving.set(req, { conn, out, got: 0, size: file.size, progress, resolve, reject });
        out.on('error', (e) => reject(new Error(`Could not write the file: ${e.message}`)));
        write(conn.socket, { t: 'fget', req, fid: file.fid });
      });
      this.receiving.delete(req);
      await fs.promises.rename(part, destPath);
    } catch (e) {
      this.receiving.delete(req);
      out.destroy();
      await fs.promises.rm(part, { force: true }).catch(() => undefined);
      if ((e as Error).message === 'Connection lost.') {
        throw new Error(`${this.nameOf(file.owner)} went offline. Try again when they are back.`);
      }
      throw e;
    }
  }

  private async serveFile(conn: Conn, req: string, fid: string) {
    const p = path.join(this.filesDir, fid);
    if (!isId(fid) || !fs.existsSync(p)) {
      write(conn.socket, { t: 'ferr', req, reason: 'This file is no longer available.' });
      return;
    }
    await this.streamFile(conn, req, p);
  }

  // ── /send straight to a device: a file or whole folder, no chat in between ──

  /**
   * What `/send <path>` would send: the files under it (a single file is one), and the total size.
   * Throws if the path does not exist, is empty, or is past the limits.
   */
  static async look(srcPath: string): Promise<{ name: string; folder: boolean; files: { abs: string; rel: string; size: number }[]; bytes: number }> {
    const abs = path.resolve(srcPath);
    const stat = await fs.promises.stat(abs);
    const name = cleanFileName(path.basename(abs)) || 'drop';
    const files: { abs: string; rel: string; size: number }[] = [];
    if (stat.isFile()) files.push({ abs, rel: cleanFileName(path.basename(abs)), size: stat.size });
    else if (stat.isDirectory()) await walk(abs, '', files);
    else throw new Error('This is neither a file nor a folder.');
    if (!files.length) throw new Error('That folder is empty.');
    if (files.length > MAX_DROP_FILES) throw new Error(`That is ${files.length} files; ${MAX_DROP_FILES} is the most one send can carry.`);
    const bytes = files.reduce((n, f) => n + f.size, 0);
    if (bytes > MAX_DROP) throw new Error('That is bigger than 2 GB, which is the most one send can carry.');
    return { name, folder: stat.isDirectory(), files, bytes };
  }

  /**
   * Send a file or folder straight to one person's computer. It is saved in their LanHub
   * folder under Documents; nothing of it is kept here or put in a chat.
   */
  async dropTo(peer: string, srcPath: string, progress?: Progress): Promise<void> {
    const { name, files, bytes } = await ChatNode.look(srcPath);
    const conn = await this.connection(peer);
    const req = newId();
    // Wait for the other side to say it is ready: an older LanHub does not know 'dput' at all.
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.sending.delete(req);
        reject(new Error(`${this.nameOf(peer)} could not take it. Their LanHub may be older than 0.25.0.`));
      }, timing.connectTimeoutMs);
      this.sending.set(req, {
        conn,
        ok: () => {
          clearTimeout(timer);
          this.sending.delete(req);
          resolve();
        },
        fail: (e) => {
          clearTimeout(timer);
          this.sending.delete(req);
          reject(e.message === 'Connection lost.' ? new Error(`${this.nameOf(peer)} went offline. Nothing was saved there.`) : e);
        },
      });
      write(conn.socket, { t: 'dput', req, name, files: files.map((f) => ({ rel: f.rel, size: f.size })) });
    });
    let sent = 0;
    try {
      for (let i = 0; i < files.length; i++) {
        const fh = await fs.promises.open(files[i].abs, 'r');
        try {
          const buf = Buffer.alloc(CHUNK);
          for (;;) {
            const { bytesRead } = await fh.read(buf, 0, CHUNK, null);
            if (bytesRead === 0) break;
            await writeAsync(conn.socket, { t: 'dchunk', req, i, data: buf.subarray(0, bytesRead).toString('base64') });
            sent += bytesRead;
            progress?.(sent, bytes);
          }
        } finally {
          await fh.close();
        }
      }
      await writeAsync(conn.socket, { t: 'ddone', req });
    } catch (e) {
      write(conn.socket, { t: 'derr', req, reason: 'The send stopped.' });
      if ((e as Error).message === 'Connection lost.') throw new Error(`${this.nameOf(peer)} went offline. Nothing was saved there.`);
      throw e;
    }
  }

  /** Someone starts sending a file or folder: make its folder and get ready for the bytes. */
  private onDropStart(conn: Conn, from: string, msg: Wire & { t: 'dput' }) {
    const req = String(msg.req).slice(0, 40);
    const refuse = (reason: string) => write(conn.socket, { t: 'derr', req, reason });
    if (this.dropping.has(req)) return;
    // One at a time from one person, so a flood cannot open many folders at once.
    for (const d of this.dropping.values()) if (d.from === from) return refuse('Still saving the last one; try again in a moment.');
    const raw = Array.isArray(msg.files) ? msg.files : [];
    if (!raw.length || raw.length > MAX_DROP_FILES) return refuse('That is too many files.');
    const files: { rel: string; size: number }[] = [];
    let bytes = 0;
    const seen = new Set<string>();
    for (const f of raw) {
      const rel = cleanRelPath((f as { rel?: unknown })?.rel);
      const size = Number((f as { size?: unknown })?.size);
      if (!rel || seen.has(rel.toLowerCase()) || !Number.isInteger(size) || size < 0) return refuse('That did not look right.');
      seen.add(rel.toLowerCase());
      files.push({ rel, size });
      bytes += size;
      if (bytes > MAX_DROP) return refuse('That is bigger than 2 GB.');
    }
    const name = cleanFileName(msg.name) || 'drop';
    // One file goes straight into the drops folder (under a free name); a folder gets a folder.
    const single = files.length === 1 && !files[0].rel.includes('/');
    let dir: string;
    let rename: string | undefined;
    try {
      fs.mkdirSync(this.dropDir, { recursive: true });
      if (single) {
        dir = this.dropDir;
        rename = freeName(this.dropDir, files[0].rel);
      } else {
        dir = freeFolder(this.dropDir, name);
        fs.mkdirSync(dir, { recursive: true });
      }
    } catch {
      return refuse('It could not be saved there.');
    }
    const d: Dropping = { conn, from, name: single ? rename! : path.basename(dir), dir, files, rename, i: 0, got: 0, bytes };
    this.dropping.set(req, d);
    // Empty files carry no bytes, so make them here and move past them.
    if (!this.makeEmpty(req, d)) return;
    write(conn.socket, { t: 'dok', req });
  }

  /**
   * Make every empty file waiting at the front of the queue, so the bytes that come next belong to
   * the first file that actually has any. False means the drop was given up on.
   */
  private makeEmpty(req: string, d: Dropping): boolean {
    while (d.i < d.files.length && d.files[d.i].size === 0) {
      const target = path.join(d.dir, ...(d.rename ?? d.files[d.i].rel).split('/'));
      if (!inside(d.dir, target)) {
        this.dropFailed(req, 'That path is not allowed.');
        return false;
      }
      try {
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.writeFileSync(target, '');
      } catch {
        this.dropFailed(req, 'It could not be written.');
        return false;
      }
      d.i++;
    }
    return true;
  }

  /** The bytes of a dropped file, in order. */
  private onDropChunk(req: string, i: unknown, data: unknown) {
    const d = this.dropping.get(req);
    if (!d) return;
    const buf = Buffer.from(String(data), 'base64');
    if (Number(i) !== d.i) return this.dropFailed(req, 'The files did not arrive in order.');
    const file = d.files[d.i];
    if (!file) return this.dropFailed(req, 'The files did not arrive correctly.');
    if (!d.out) {
      const target = path.join(d.dir, ...(d.rename ?? file.rel).split('/'));
      // Belt and braces: cleanRelPath already made this safe, so never write outside the folder.
      if (!inside(d.dir, target)) return this.dropFailed(req, 'That path is not allowed.');
      try {
        fs.mkdirSync(path.dirname(target), { recursive: true });
        d.out = fs.createWriteStream(target);
        d.out.on('error', () => this.dropFailed(req, 'It could not be written.'));
      } catch {
        return this.dropFailed(req, 'It could not be written.');
      }
    }
    d.got += buf.length;
    if (d.got > file.size) return this.dropFailed(req, 'More arrived than was promised.');
    d.out.write(buf);
    if (d.got === file.size) {
      const out = d.out;
      d.out = undefined;
      d.got = 0;
      d.i++;
      out.end();
      this.makeEmpty(req, d);
    }
  }

  /** The sender says that was all: tell whoever is watching, so they see where it landed. */
  private onDropDone(req: string) {
    const d = this.dropping.get(req);
    if (!d) return;
    this.dropping.delete(req);
    if (d.i !== d.files.length || d.out) {
      d.out?.destroy();
      return;
    }
    this.emit('drop', d.from, d.name, d.dir, d.files.length, d.bytes);
    this.changed();
  }

  /** Something went wrong (or the sender gave up): stop writing and take the half-written files away. */
  private dropFailed(req: string, reason?: string) {
    const d = this.dropping.get(req);
    if (!d) return;
    this.dropping.delete(req);
    d.out?.destroy();
    if (reason) write(d.conn.socket, { t: 'derr', req, reason });
    // Leave nothing half-written behind: the whole folder, or the one file.
    const half = d.rename ? path.join(d.dir, d.rename) : d.dir;
    if (half !== this.dropDir) fs.promises.rm(half, { recursive: true, force: true }).catch(() => undefined);
  }

  // ── Manage another person's LanHub folder (list and delete), only that one folder ──

  /** See the top-level files and folders in another person's LanHub folder. */
  async listDrop(peer: string): Promise<DropItem[]> {
    const conn = await this.connection(peer);
    return this.request<DropItem[]>(peer, conn, (req) => ({ t: 'dls', req }));
  }

  /** Delete one top-level file or folder in another person's LanHub folder, by its name. */
  async deleteDrop(peer: string, name: string): Promise<void> {
    const safe = cleanFileName(name);
    if (!safe) throw new Error('That name is not valid.');
    const conn = await this.connection(peer);
    await this.request<void>(peer, conn, (req) => ({ t: 'drm', req, name: safe }));
  }

  /** Open one top-level file or folder in another person's LanHub folder, on their own computer. */
  async openDrop(peer: string, name: string): Promise<void> {
    const safe = cleanFileName(name);
    if (!safe) throw new Error('That name is not valid.');
    const conn = await this.connection(peer);
    await this.request<void>(peer, conn, (req) => ({ t: 'dopen', req, name: safe }));
  }

  /** Send one request and wait for its one answer. Times out if the other side never replies. */
  private request<T>(peer: string, conn: Conn, make: (req: string) => Wire): Promise<T> {
    const req = newId();
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.asking.delete(req);
        reject(new Error(`${this.nameOf(peer)} did not answer. Their LanHub may be older than 0.26.0.`));
      }, timing.connectTimeoutMs);
      this.asking.set(req, { conn, resolve: resolve as (v: unknown) => void, reject, timer });
      write(conn.socket, make(req));
    });
  }

  private settleAsk(req: string, value: unknown) {
    const a = this.asking.get(String(req));
    if (!a) return;
    clearTimeout(a.timer);
    this.asking.delete(String(req));
    a.resolve(value);
  }

  private failAsk(req: string, reason: string) {
    const a = this.asking.get(String(req));
    if (!a) return;
    clearTimeout(a.timer);
    this.asking.delete(String(req));
    a.reject(new Error(reason));
  }

  /** Someone asks for the list of my LanHub folder: read it (top level only) and send it back. */
  private onListDrop(conn: Conn, req: string) {
    this.readDropDir().then(
      (items) => write(conn.socket, { t: 'dlsres', req, items }),
      () => write(conn.socket, { t: 'daerr', req, reason: 'Could not read the folder.' })
    );
  }

  private async readDropDir(): Promise<DropItem[]> {
    let entries: fs.Dirent[];
    try {
      entries = await fs.promises.readdir(this.dropDir, { withFileTypes: true });
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return []; // folder not made yet: it is empty
      throw e;
    }
    const items: DropItem[] = [];
    for (const e of entries) {
      try {
        const st = await fs.promises.stat(path.join(this.dropDir, e.name));
        items.push({ name: e.name, dir: st.isDirectory(), size: st.isDirectory() ? 0 : st.size, mtime: Math.round(st.mtimeMs) });
      } catch {
        // gone or unreadable while listing: leave it out
      }
    }
    items.sort((a, b) => b.mtime - a.mtime);
    return items.slice(0, MAX_DROP_FILES);
  }

  /** Someone asks to delete one thing in my LanHub folder: only a top-level name, nowhere else. */
  private onDeleteDrop(conn: Conn, req: string, rawName: unknown) {
    const name = cleanFileName(rawName);
    const target = path.resolve(this.dropDir, name);
    // cleanFileName already drops any folder parts; this makes doubly sure it stays in the folder.
    if (!name || path.dirname(target) !== path.resolve(this.dropDir)) {
      return write(conn.socket, { t: 'daerr', req, reason: 'That is not in the LanHub folder.' });
    }
    fs.promises.rm(target, { recursive: true, force: true }).then(
      () => {
        write(conn.socket, { t: 'drmok', req });
        this.changed();
      },
      () => write(conn.socket, { t: 'daerr', req, reason: 'Could not delete it.' })
    );
  }

  /** Someone asks to open one thing in my LanHub folder on my screen: open it with its normal app. */
  private onOpenDrop(conn: Conn, req: string, rawName: unknown) {
    const name = cleanFileName(rawName);
    const target = path.resolve(this.dropDir, name);
    if (!name || path.dirname(target) !== path.resolve(this.dropDir) || !fs.existsSync(target)) {
      return write(conn.socket, { t: 'daerr', req, reason: 'That is not in the LanHub folder.' });
    }
    this.openLocal(target).then(
      () => write(conn.socket, { t: 'dopenok', req }),
      () => write(conn.socket, { t: 'daerr', req, reason: 'Could not open it.' })
    );
  }

  // ── Updates from a colleague ──

  /** Share this signed update with others (they see it in "u" and can ask for it). */
  setShare(share: { file: string; version: string; sig: string } | undefined) {
    this.share = share && isVer(share.version) ? share : undefined;
    this.announce('here');
  }

  /** Share a signed PowerShell setup for standalone installs alongside the .vsix. */
  setSetupShare(share: { file: string; version: string; sig: string } | undefined) {
    this.setupShare = share && isVer(share.version) ? share : undefined;
    this.announce('here');
  }

  /** People online who can give us a newer version than ours. Newest first. */
  updateOffers(): { id: string; name: string; version: string }[] {
    const newer = (a: string, b: string) => {
      const pa = a.split('.').map(Number);
      const pb = b.split('.').map(Number);
      for (let i = 0; i < 3; i++) if (pa[i] !== pb[i]) return pa[i] - pb[i];
      return 0;
    };
    return Object.values(this.store.contacts)
      .filter((c) => c.u && newer(c.u, this.version) > 0 && this.isOnline(c.id))
      .map((c) => ({ id: c.id, name: c.name, version: c.u! }))
      .sort((a, b) => newer(b.version, a.version));
  }

  setupUpdateOffers(): { id: string; name: string; version: string }[] {
    return Object.values(this.store.contacts)
      .filter((c) => c.us && compareVersion(c.us, this.version) > 0 && this.isOnline(c.id))
      .map((c) => ({ id: c.id, name: c.name, version: c.us! }))
      .sort((a, b) => compareVersion(b.version, a.version));
  }

  private async serveUpdate(conn: Conn, req: string) {
    const s = this.share;
    let size = -1;
    try {
      size = s ? (await fs.promises.stat(s.file)).size : -1;
    } catch {
      size = -1;
    }
    if (!s || size < 0) {
      write(conn.socket, { t: 'ferr', req, reason: 'No update to share.' });
      return;
    }
    write(conn.socket, { t: 'uinfo', req, version: s.version, sig: s.sig, size });
    await this.streamFile(conn, req, s.file);
  }

  private async serveSetupUpdate(conn: Conn, req: string) {
    const s = this.setupShare;
    let size = -1;
    try { size = s ? (await fs.promises.stat(s.file)).size : -1; } catch { size = -1; }
    if (!s || size < 0) { write(conn.socket, { t: 'ferr', req, reason: 'No setup update to share.' }); return; }
    write(conn.socket, { t: 'usinfo', req, version: s.version, sig: s.sig, size });
    await this.streamFile(conn, req, s.file);
  }

  /**
   * Get the update a colleague shares. Saves it to `destPath` and returns its
   * version and signature (check them before installing!).
   */
  async fetchUpdate(peer: string, destPath: string, progress?: Progress): Promise<{ version: string; sig: string }> {
    const conn = await this.connection(peer);
    const req = newId();
    const out = fs.createWriteStream(destPath);
    let info: { version: string; sig: string } | undefined;
    try {
      await new Promise<void>((resolve, reject) => {
        const r: Receiving = { conn, out, got: 0, size: -1, progress, resolve, reject };
        this.receiving.set(req, r);
        out.on('error', (e) => reject(new Error(`Could not write the update: ${e.message}`)));
        write(conn.socket, { t: 'uget', req });
        // Keep the info when it comes (it is sent before the file).
        const done = r.resolve;
        r.resolve = () => {
          info = r.info;
          done();
        };
      });
      this.receiving.delete(req);
      if (!info) throw new Error('The update did not arrive correctly.');
      return info;
    } catch (e) {
      this.receiving.delete(req);
      out.destroy();
      await fs.promises.rm(destPath, { force: true }).catch(() => undefined);
      if ((e as Error).message === 'Connection lost.') {
        throw new Error(`${this.nameOf(peer)} went offline. Try again when they are back.`);
      }
      throw e;
    }
  }

  async fetchSetupUpdate(peer: string, destPath: string, progress?: Progress): Promise<{ version: string; sig: string }> {
    const conn = await this.connection(peer);
    const req = newId();
    const out = fs.createWriteStream(destPath);
    let info: { version: string; sig: string } | undefined;
    try {
      await new Promise<void>((resolve, reject) => {
        const r: Receiving = { conn, out, got: 0, size: -1, progress, resolve, reject };
        this.receiving.set(req, r);
        out.on('error', (e) => reject(new Error(`Could not write the setup update: ${e.message}`)));
        write(conn.socket, { t: 'useget', req });
        const done = r.resolve;
        r.resolve = () => { info = r.info; done(); };
      });
      this.receiving.delete(req);
      if (!info) throw new Error('The setup update did not arrive correctly.');
      return info;
    } catch (e) {
      this.receiving.delete(req);
      out.destroy();
      await fs.promises.rm(destPath, { force: true }).catch(() => undefined);
      if ((e as Error).message === 'Connection lost.') throw new Error(`${this.nameOf(peer)} went offline. Try again when they are back.`);
      throw e;
    }
  }

  private async streamFile(conn: Conn, req: string, p: string) {
    try {
      const fh = await fs.promises.open(p, 'r');
      try {
        const buf = Buffer.alloc(CHUNK);
        for (;;) {
          const { bytesRead } = await fh.read(buf, 0, CHUNK, null);
          if (bytesRead === 0) break;
          await writeAsync(conn.socket, { t: 'fdata', req, data: buf.subarray(0, bytesRead).toString('base64') });
        }
      } finally {
        await fh.close();
      }
      await writeAsync(conn.socket, { t: 'fdone', req });
    } catch {
      // they went away
    }
  }

  /** React to a message with an emoji; "" (or the same emoji again) takes it away. */
  react(key: string, mid: string, emoji: string) {
    const m = this.store.chats[key]?.msgs.find((x) => x.mid === mid);
    if (!m || m.system || m.deleted) return;
    const me = this.store.me.id;
    let e = cleanText(emoji).slice(0, 16);
    if (m.reactions?.[me] === e) e = '';
    m.reactions ??= {};
    if (e) m.reactions[me] = e;
    else delete m.reactions[me];
    const to = key.startsWith('d:') ? 'd' : key;
    for (const peer of this.recipients(key)) this.enqueue(peer, { iid: newId(), k: 'react', to, mid, emoji: e });
    this.changed();
  }

  // ── Images shown in the chat ──

  private get mediaDir() {
    return path.join(path.dirname(this.filesDir), 'media');
  }

  /** Where this image is on this computer, if it is here yet. */
  imagePath(file: FileRef): string | undefined {
    const p = path.join(this.mediaDir, file.fid + (path.extname(file.name).toLowerCase() || '.img'));
    if (fs.existsSync(p)) return p;
    const own = path.join(this.filesDir, file.fid);
    return file.owner === this.store.me.id && fs.existsSync(own) ? own : undefined;
  }

  private imageQueue = new Map<string, FileRef>();
  private imageBusy = new Set<string>();

  /** Fetch an image someone shared, so it shows in the chat (tries again when they are online). */
  private wantImage(file: FileRef) {
    if (file.owner === this.store.me.id || !isImage(file) || file.size > MAX_AUTO_IMAGE) return;
    if (this.imagePath(file)) return;
    this.imageQueue.set(file.fid, file);
    this.fetchImages();
  }

  private fetchImages() {
    for (const file of this.imageQueue.values()) {
      if (this.imageBusy.size >= 2) return;
      if (this.imageBusy.has(file.fid) || !this.isOnline(file.owner)) continue;
      this.imageBusy.add(file.fid);
      const dest = path.join(this.mediaDir, file.fid + (path.extname(file.name).toLowerCase() || '.img'));
      void fs.promises
        .mkdir(this.mediaDir, { recursive: true })
        .then(() => this.downloadFile(file, dest))
        .then(() => {
          this.imageQueue.delete(file.fid);
          this.emit('changed');
        })
        .catch(() => undefined) // try again later
        .finally(() => this.imageBusy.delete(file.fid));
    }
  }

  // ── Zone ──

  /** My own room, if I created one. */
  private zone: Zone;
  /** People who got the full room last time (to tell them when they are out). */
  private roomGuests = new Set<string>();
  /** Rooms of others, by owner. */
  private otherRooms = new Map<string, RoomInfo>();
  /** The room of someone else that I am in. */
  private joined?: { owner: string; room: RoomView; online: boolean };
  /** Rooms I left while the owner could not be reached. */
  private leftRooms = new Set<string>();
  private zoneNote?: string;

  zoneState(): ZoneState {
    const mine = this.zone.info();
    return {
      rooms: [
        ...(mine ? [{ ...mine, owner: this.store.me.id }] : []),
        ...[...this.otherRooms].map(([owner, r]) => ({ ...r, owner })),
      ],
      room: this.zone.view() ?? this.joined?.room,
      online: this.joined ? this.joined.online : true,
      note: this.zoneNote,
    };
  }

  /** Open a room. Everyone on the network sees it. */
  /** Am I a player in a game that is going on right now? Then I should not jump to another room. */
  private inLiveGame(): boolean {
    const r = this.zone.view() ?? this.joined?.room;
    if (!r || r.state !== 'playing') return false;
    const me = this.store.me.id;
    return r.ludo ? r.ludo.seats.some((s) => s?.id === me) : r.w?.id === me || r.b?.id === me;
  }

  /** Leave the room I am in (a waiting or finished one, or one I only watch), to create or join another. */
  private leaveCurrentRoom() {
    if (this.zone.info()) {
      this.zone.act(this.store.me.id, this.store.me.name, { a: 'leave' });
      this.zoneChanged();
    } else if (this.joined) {
      const { owner, room } = this.joined;
      this.joined = undefined;
      this.leftRooms.add(room.id);
      const conn = this.conns.get(owner);
      if (conn) write(conn.socket, { t: 'zact', act: { a: 'leave' } });
    }
  }

  createRoom(side: string, game: GameId = 'chess', players = 4) {
    if (!this.running) return;
    if (this.inLiveGame()) {
      this.zoneNote = 'Finish or leave your game first.';
      this.emit('changed');
      return;
    }
    this.leaveCurrentRoom();
    this.zoneNote = undefined;
    this.zone.create(this.store.me.name, side, isGame(game) ? game : 'chess', players);
    for (const id of Object.keys(this.store.contacts)) this.connectTo(id);
    this.zoneChanged();
  }

  /** Do something in the Zone: join, move, say, leave... */
  async zoneAct(act: ZoneAction): Promise<void> {
    if (!this.running) return;
    this.zoneNote = undefined;
    // Joining another room: leave the one I am in first (unless I am playing in it).
    if (act.a === 'join') {
      const current = this.zone.info()?.id ?? this.joined?.room.id;
      if (current && current !== act.id) {
        if (this.inLiveGame()) {
          this.zoneNote = 'Finish or leave your game first.';
          this.emit('changed');
          return;
        }
        this.leaveCurrentRoom();
      }
    }
    if (this.zone.info()) {
      this.zone.act(this.store.me.id, this.store.me.name, act);
      if (act.a !== 'turn') this.zoneChanged();
      return;
    }
    if (this.joined) {
      const { owner, room } = this.joined;
      const conn = this.conns.get(owner);
      if (act.a === 'leave') {
        this.joined = undefined;
        this.leftRooms.add(room.id);
      }
      if (conn) write(conn.socket, { t: 'zact', act });
      this.emit('changed');
      return;
    }
    if (act.a !== 'join') return;
    const owner = [...this.otherRooms].find(([, r]) => r.id === act.id)?.[0];
    if (!owner) return;
    try {
      const conn = await this.connection(owner);
      this.leftRooms.delete(act.id);
      write(conn.socket, { t: 'zact', act });
    } catch (e) {
      this.zoneNote = (e as Error).message;
      this.emit('changed');
    }
  }

  /** My room changed: tell everyone about it, and the people inside everything. */
  private snakeLoop() {
    const r = this.zone.snakeTick();
    if (r === 'ended') this.zoneChanged();
    else if (r === 'moved') this.zoneFast();
  }

  /** Room info last sent to everyone (to send it again only when it changes). */
  private lastRoomInfo = '';

  /**
   * A quick room update (Snake steps): the full room to the people inside,
   * the short room line to everyone only if it changed, and no saving to disk.
   */
  private zoneFast() {
    const room = this.zone.view() ?? null;
    for (const id of this.zone.members()) {
      const conn = this.conns.get(id);
      if (conn) write(conn.socket, { t: 'zview', room });
    }
    const info = this.zone.info() ?? null;
    const key = JSON.stringify(info);
    if (key !== this.lastRoomInfo) {
      this.lastRoomInfo = key;
      for (const conn of this.conns.values()) write(conn.socket, { t: 'zroom', room: info });
    }
    this.emit('changed');
  }

  private zoneChanged() {
    this.store.room = this.zone.save();
    const room = this.zone.view() ?? null;
    const inside = new Set(this.zone.members());
    for (const id of new Set([...this.roomGuests, ...inside])) {
      const conn = this.conns.get(id);
      if (conn) write(conn.socket, { t: 'zview', room: inside.has(id) ? room : null });
    }
    this.roomGuests = inside;
    const info = this.zone.info() ?? null;
    this.lastRoomInfo = JSON.stringify(info);
    for (const conn of this.conns.values()) write(conn.socket, { t: 'zroom', room: info });
    this.changed();
    this.botSoon();
  }

  private botTimer?: NodeJS.Timeout;
  /** After a change in my room: the bot takes its turn a moment later (so people can follow it). */
  private botSoon() {
    clearTimeout(this.botTimer);
    if (!this.running || !this.zone.info()) return;
    this.botTimer = setTimeout(() => {
      if (this.running && this.zone.botTick()) this.zoneChanged();
    }, timing.botMoveMs);
  }

  /** Connected to someone: tell them about my room. */
  private zoneHello(conn: Conn, id: string) {
    const info = this.zone.info();
    if (this.zone.members().includes(id)) {
      this.zone.back(id, this.nameOf(id));
      this.zoneChanged();
    } else if (info) write(conn.socket, { t: 'zroom', room: info });
    else if (this.joined?.owner === id) {
      // Their room may be gone by now; the owner answers with the room or "closed".
      write(conn.socket, { t: 'zact', act: { a: 'here', id: this.joined.room.id } });
    }
  }

  /** The connection to someone is gone. */
  private zoneLost(id: string) {
    this.otherRooms.delete(id);
    if (this.joined?.owner === id) this.joined.online = false;
    if (this.running && this.zone.members().includes(id)) {
      this.zone.lost(id);
      this.zoneChanged();
    }
  }

  private zoneTick() {
    // While I have a room, stay connected to everyone online so they see it.
    if (this.zone.info()) {
      for (const id of Object.keys(this.store.contacts)) if (this.isOnline(id)) this.connectTo(id);
      for (const id of this.zone.members()) this.connectTo(id);
      if (this.zone.sweep(timing.roomAwayMs)) this.zoneChanged();
      if (this.zone.ludoTimeouts()) this.zoneChanged();
    }
    if (this.joined && !this.joined.online) this.connectTo(this.joined.owner);
  }

  private onZone(conn: Conn, peer: string, msg: Extract<Wire, { t: 'zroom' | 'zview' | 'zact' }>) {
    if (msg.t === 'zact') {
      const act = msg.act;
      if (!act || typeof act !== 'object') return;
      const known = (act.a === 'join' || act.a === 'here') && act.id === this.zone.info()?.id;
      if (act.a === 'here') {
        const inside = known && this.zone.members().includes(peer);
        write(conn.socket, { t: 'zview', room: (inside && this.zone.view()) || null });
        return;
      }
      if (act.a === 'join' && !known) {
        write(conn.socket, { t: 'zview', room: null });
        return;
      }
      this.zone.act(peer, this.nameOf(peer), act);
      if (act.a !== 'turn') this.zoneChanged();
      return;
    }
    if (msg.t === 'zroom') {
      const info = cleanInfo(msg.room);
      if (info) this.otherRooms.set(peer, info);
      else this.otherRooms.delete(peer);
    } else {
      const room = cleanView(msg.room);
      if (!room) {
        if (this.joined?.owner === peer) {
          this.joined = undefined;
          this.zoneNote = 'The room was closed.';
        }
      } else if (this.leftRooms.has(room.id) || this.zone.info() || (this.joined && this.joined.owner !== peer)) {
        // I left this room, or I am in another one.
        write(conn.socket, { t: 'zact', act: { a: 'leave' } });
      } else {
        this.joined = { owner: peer, room, online: true };
      }
    }
    this.emit('changed');
  }

  // ── Groups ──

  createGroup(name: string, memberIds: string[]): string {
    const me = this.store.me.id;
    const ids = [...new Set(memberIds.filter((id) => id !== me && this.store.contacts[id]))].slice(0, MAX_GROUP - 1);
    const g: Group = {
      gid: newId(),
      name: cleanName(name, 'Group'),
      members: [this.refOf(me), ...ids.map((id) => this.refOf(id))],
      updated: Date.now(),
      createdBy: me,
    };
    this.store.groups[g.gid] = g;
    const key = `g:${g.gid}`;
    this.chat(key);
    this.addSystem(key, `You created "${g.name}".`);
    for (const id of ids) this.enqueue(id, { iid: newId(), k: 'group', g });
    this.changed();
    return key;
  }

  addMembers(gid: string, memberIds: string[]) {
    const g = this.store.groups[gid];
    if (!g) return;
    const have = new Set(g.members.map((m) => m.id));
    const add = memberIds.filter((id) => !have.has(id) && this.store.contacts[id]);
    if (!add.length || g.members.length + add.length > MAX_GROUP) return;
    g.members = [...g.members.map((m) => (m.id === this.store.me.id ? this.refOf(m.id) : m)), ...add.map((id) => this.refOf(id))];
    g.updated = Date.now();
    this.addSystem(`g:${gid}`, `You added ${add.map((id) => this.nameOf(id)).join(', ')}.`);
    for (const m of g.members) if (m.id !== this.store.me.id) this.enqueue(m.id, { iid: newId(), k: 'group', g });
    this.changed();
  }

  /** Remove people from a group using the existing group and member-left messages. */
  removeMembers(gid: string, memberIds: string[]) {
    const g = this.store.groups[gid];
    if (!g) return;
    const remove = new Set(memberIds.filter((id) => id !== this.store.me.id && g.members.some((m) => m.id === id)));
    if (!remove.size) return;
    const old = g.members;
    g.members = old.filter((m) => !remove.has(m.id));
    g.updated = Date.now();
    for (const id of remove) this.enqueue(id, { iid: newId(), k: 'left', gid, id, name: this.nameOf(id), at: g.updated });
    this.addSystem(`g:${gid}`, `You removed ${[...remove].map((id) => this.nameOf(id)).join(', ')}.`);
    for (const m of g.members) if (m.id !== this.store.me.id) this.enqueue(m.id, { iid: newId(), k: 'group', g });
    this.changed();
  }

  leaveGroup(gid: string) {
    const g = this.store.groups[gid];
    if (!g) return;
    const me = this.store.me;
    for (const m of g.members) {
      if (m.id !== me.id) this.enqueue(m.id, { iid: newId(), k: 'left', gid, id: me.id, name: me.name, at: Date.now() });
    }
    delete this.store.groups[gid];
    delete this.store.chats[`g:${gid}`];
    this.changed();
  }

  groupMembers(gid: string): MemberRef[] {
    return this.store.groups[gid]?.members.map((m) => ({ id: m.id, name: this.nameOf(m.id) })) ?? [];
  }
}
