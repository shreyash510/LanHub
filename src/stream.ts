import { ChildProcess, spawn } from 'child_process';
import { EventEmitter } from 'events';
import * as path from 'path';
import { ChatNode } from './node';

/** A sound room someone else has open. */
interface Room {
  title: string;
  /** How many listen (as the owner says). */
  n: number;
  at: number;
}

export type ListenState = 'connecting' | 'on' | 'quiet' | 'lost' | 'full';

/** What the Media section (and /stream in the cmd screen) shows under Streaming. */
export interface StreamState {
  /** My own room (undefined: I have none). */
  hosting?: { title: string; starting: boolean; listeners: string[] };
  /** Rooms others have open, sorted by name. */
  rooms: { id: string; name: string; title: string; n: number; listening: boolean }[];
  /** The room I listen to. */
  listen?: { id: string; name: string; title: string; state: ListenState };
  /** 0–100 */
  volume: number;
}

/** What the Media section and the cmd screen can do with Streaming. */
export interface StreamControl {
  state(): StreamState;
  start(title: string): Promise<void>;
  stop(): void;
  join(id: string): Promise<void>;
  leave(): void;
  setVolume(v: number): Promise<void>;
}

/** What Streaming needs from where it runs (VS Code, or the vschat command). */
export interface StreamHooks {
  /** Electron (the hidden windows that take and play the sound). */
  findElectron: () => Promise<string | undefined>;
  /** Keeps the volume. */
  store: { get<T>(key: string, defaultValue: T): T; update(key: string, value: unknown): Thenable<void> };
  /** May messages show names? (false while locked) */
  canShowNames: () => boolean;
  /**
   * A short message. kind 'room': someone opened a room (from = their id; offer "Listen").
   * 'status': small, passing (VS Code shows it in the bottom bar).
   */
  say: (text: string, kind: 'info' | 'error' | 'status' | 'room', from?: string) => void;
}

const VOLUME_KEY = 'lanChess.stream.volume';
/** A room not heard from for this long is gone (the owner says it every 5 seconds). */
const ROOM_GONE_MS = 15_000;

/**
 * Streaming: open a "sound room" like a game room. Everyone on the network sees it
 * and can listen to the sound of the owner's computer. Only sound, never the screen.
 * The sound goes straight from the owner's hidden window to each listener's hidden
 * window (WebRTC on the local network); LAN Chess carries only the short setup messages.
 * No VS Code in here, so the vschat command can stream too.
 */
export class Streaming implements StreamControl {
  private host?: ChildProcess;
  private hostTitle = '';
  private hostStarted = false;
  private listeners: string[] = [];
  private announceTimer?: NodeJS.Timeout;
  private rooms = new Map<string, Room>();
  private told = new Set<string>();
  private listenProc?: ChildProcess;
  private listenTo?: string;
  private listenState: ListenState = 'connecting';
  private readonly changed = new EventEmitter();
  private readonly expireTimer: NodeJS.Timeout;

  constructor(
    private readonly node: ChatNode,
    private readonly extensionPath: string,
    private readonly hooks: StreamHooks
  ) {
    node.on('sroom', (from, on, title, n) => this.onRoom(from, on, title, n));
    node.on('sig', (from, data) => this.onSig(from, data as SigData));
    this.expireTimer = setInterval(() => {
      let gone = false;
      for (const [id, r] of this.rooms) {
        if (Date.now() - r.at > ROOM_GONE_MS) {
          this.rooms.delete(id);
          this.told.delete(id);
          if (this.listenTo === id) this.leave();
          gone = true;
        }
      }
      if (gone) this.fire();
    }, 3000);
    this.expireTimer.unref?.();
  }

  /** Something changed (my room, the rooms, listening). */
  onDidChange(cb: () => void) {
    this.changed.on('change', cb);
    return { dispose: () => this.changed.off('change', cb) };
  }

  get volume(): number {
    const v = this.hooks.store.get<number>(VOLUME_KEY, 80);
    return Number.isFinite(v) ? Math.max(0, Math.min(100, v)) : 80;
  }

  state(): StreamState {
    const listenRoom = this.listenTo ? this.rooms.get(this.listenTo) : undefined;
    return {
      hosting: this.host
        ? { title: this.hostTitle, starting: !this.hostStarted, listeners: this.listeners.map((id) => this.node.nameOf(id)) }
        : undefined,
      rooms: [...this.rooms.entries()]
        .sort((a, b) => a[1].title.localeCompare(b[1].title))
        .map(([id, r]) => ({ id, name: this.node.nameOf(id), title: r.title, n: r.n, listening: this.listenTo === id })),
      listen:
        this.listenTo && listenRoom
          ? { id: this.listenTo, name: this.node.nameOf(this.listenTo), title: listenRoom.title, state: this.listenState }
          : undefined,
      volume: this.volume,
    };
  }

  private fire() {
    this.changed.emit('change');
  }

  // ── My room ──

  /** Open my sound room with this name. */
  async start(title: string) {
    const name = title.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 60) || `${this.node.me.name}'s room`;
    if (this.host) return;
    const exe = await this.hooks.findElectron();
    if (!exe) return;
    if (this.host) return;
    this.hostTitle = name;
    this.hostStarted = false;
    this.listeners = [];
    const proc = this.spawn(exe, ['stream']);
    this.host = proc;
    this.fire();
    proc.on('message', (m: ProcMsg) => {
      if (!m || typeof m !== 'object' || this.host !== proc) return;
      if (m.type === 'started') {
        this.hostStarted = true;
        this.announce(true);
        clearInterval(this.announceTimer);
        // Said again every few seconds, so people who come online later see it too.
        this.announceTimer = setInterval(() => this.announce(true), 5000);
        this.fire();
      } else if (m.type === 'answer' && typeof m.to === 'string') {
        void this.node.sendSig(m.to, { kind: 'sAnswer', sdp: String(m.sdp) }).catch(() => undefined);
      } else if (m.type === 'refuse' && typeof m.to === 'string') {
        void this.node.sendSig(m.to, { kind: m.why === 'full' ? 'sFull' : 'sBye' }).catch(() => undefined);
      } else if (m.type === 'listeners' && Array.isArray(m.ids)) {
        this.listeners = m.ids.filter((x): x is string => typeof x === 'string');
        if (this.hostStarted) this.announce(true);
        this.fire();
      } else if (m.type === 'failed') {
        this.hooks.say(`Streaming: ${String(m.text || 'could not start')}.`, 'error');
        proc.kill();
      } else if (m.type === 'stopped') this.hostEnded(proc);
    });
    proc.on('exit', () => this.hostEnded(proc));
  }

  /** Close my room: everyone listening stops hearing it. */
  stop() {
    const p = this.host;
    if (!p) return;
    if (p.connected) p.send({ type: 'stop' });
    setTimeout(() => p.kill(), 2000).unref();
    this.hostEnded(p);
  }

  private announce(on: boolean) {
    this.node.sendStreamRoom(on, this.hostTitle, this.listeners.length);
  }

  private hostEnded(proc: ChildProcess) {
    if (this.host !== proc) return;
    clearInterval(this.announceTimer);
    if (this.hostStarted) this.announce(false);
    this.host = undefined;
    this.hostTitle = '';
    this.hostStarted = false;
    this.listeners = [];
    this.fire();
  }

  // ── Listening ──

  /** Listen to someone's room (leaves the one I am in). */
  async join(id: string) {
    if (this.listenTo === id && this.listenProc) return;
    if (!this.rooms.has(id)) {
      this.hooks.say('That room has closed.', 'info');
      return;
    }
    this.leave();
    const exe = await this.hooks.findElectron();
    if (!exe || !this.rooms.has(id)) return;
    this.leave();
    const proc = this.spawn(exe, ['listen', String(this.volume)]);
    this.listenProc = proc;
    this.listenTo = id;
    this.listenState = 'connecting';
    this.fire();
    const set = (s: ListenState) => {
      if (this.listenProc !== proc || this.listenState === s) return;
      this.listenState = s;
      this.fire();
    };
    proc.on('message', (m: ProcMsg) => {
      if (!m || typeof m !== 'object' || this.listenProc !== proc) return;
      if (m.type === 'offer') void this.node.sendSig(id, { kind: 'sOffer', sdp: String(m.sdp) }).catch(() => set('lost'));
      else if (m.type === 'playing') set('on');
      else if (m.type === 'level') set(m.on ? 'on' : 'quiet');
      else if (m.type === 'lost') set('lost');
    });
    proc.on('exit', () => {
      if (this.listenProc !== proc) return;
      this.listenProc = undefined;
      this.listenTo = undefined;
      void this.node.sendSig(id, { kind: 'sBye' }).catch(() => undefined);
      this.fire();
    });
  }

  /** Stop listening. */
  leave() {
    const p = this.listenProc;
    const id = this.listenTo;
    if (!p || !id) return;
    this.listenProc = undefined;
    this.listenTo = undefined;
    if (p.connected) p.send({ type: 'ended' });
    setTimeout(() => p.kill(), 1500).unref();
    void this.node.sendSig(id, { kind: 'sBye' }).catch(() => undefined);
    this.fire();
  }

  async setVolume(v: number) {
    const n = Math.max(0, Math.min(100, Math.round(Number(v) || 0)));
    this.listenProc?.send({ type: 'volume', v: n });
    await this.hooks.store.update(VOLUME_KEY, n);
  }

  /** Locked with 🔒: stop listening (my own room stays open; auto-lock changes nothing). */
  lockChanged(locked: boolean, by: 'user' | 'auto') {
    if (locked && by === 'user') this.leave();
    this.fire();
  }

  private onRoom(from: string, on: boolean, title: string, n: number) {
    if (!on) {
      const had = this.rooms.delete(from);
      this.told.delete(from);
      if (this.listenTo === from) {
        this.leave();
        this.hooks.say(`🎧 ${this.node.nameOf(from)}'s room closed.`, 'status');
      }
      if (had) this.fire();
      return;
    }
    const old = this.rooms.get(from);
    this.rooms.set(from, { title: title || 'Sound room', n, at: Date.now() });
    if (!old || old.title !== title || old.n !== n) this.fire();
    if (!old && !this.told.has(from) && this.hooks.canShowNames()) {
      this.told.add(from);
      this.hooks.say(`🎧 ${this.node.nameOf(from)} opened a sound room: "${title || 'Sound room'}".`, 'room', from);
    }
  }

  private onSig(from: string, data: SigData) {
    if (!data || typeof data !== 'object') return;
    switch (data.kind) {
      case 'sOffer':
        // Anyone on the network may listen while my room is open.
        if (!this.host || !this.hostStarted) {
          void this.node.sendSig(from, { kind: 'sBye' }).catch(() => undefined);
          return;
        }
        this.host.send({ type: 'offer', from, sdp: String(data.sdp ?? '') });
        break;
      case 'sAnswer':
        if (from === this.listenTo) this.listenProc?.send({ type: 'answer', sdp: String(data.sdp ?? '') });
        break;
      case 'sFull':
        if (from === this.listenTo) {
          this.listenState = 'full';
          this.listenProc?.kill();
          this.fire();
          this.hooks.say(`${this.node.nameOf(from)}'s room is full (20 people). Try again later.`, 'info');
        }
        break;
      case 'sBye':
        if (this.host?.connected) this.host.send({ type: 'bye', from });
        if (from === this.listenTo) this.leave();
        break;
    }
  }

  private spawn(exe: string, args: string[]): ChildProcess {
    const env = { ...process.env };
    delete env.ELECTRON_RUN_AS_NODE;
    const main = path.join(this.extensionPath, 'media', 'share', 'main.js');
    const proc = spawn(exe, [main, ...args], { env, stdio: ['ignore', 'ignore', 'ignore', 'ipc'] });
    proc.on('error', (e) => this.hooks.say(`LAN Chess Streaming could not start (${e.message}).`, 'error'));
    return proc;
  }

  dispose() {
    clearInterval(this.expireTimer);
    clearInterval(this.announceTimer);
    if (this.host && this.hostStarted) this.announce(false);
    this.host?.kill();
    this.listenProc?.kill();
    this.changed.removeAllListeners();
  }
}

type SigData = { kind?: string; sdp?: string };
type ProcMsg = { type?: string; to?: string; sdp?: string; ids?: unknown[]; text?: string; why?: string; on?: boolean };
