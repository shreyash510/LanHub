import { ChildProcess, spawn } from 'child_process';
import * as path from 'path';
import type { ChatNode } from './node';
import { ensureElectron } from './electronRuntime';

/** CLI adapter for the existing Electron screen share windows and signaling. */
export class CliSharing {
  private sender?: ChildProcess;
  private audience: string[] = [];
  private title = '';
  private readonly viewers = new Map<string, ChildProcess>();
  private readonly incoming = new Map<string, { title: string; at: number }>();
  private readonly asking = new Set<string>();
  private timer: NodeJS.Timeout;

  constructor(private readonly chat: ChatNode, private readonly appDir: string, private readonly dataDir: string, private readonly say: (s: string) => void) {
    chat.on('share', (from, on, title) => {
      if (on) this.incoming.set(from, { title: title || 'Screen', at: Date.now() });
      else { this.incoming.delete(from); this.viewers.get(from)?.send({ type: 'ended' }); }
      this.say(on ? `${chat.nameOf(from)} is sharing: ${title}. Use /watch ${chat.nameOf(from)}` : `${chat.nameOf(from)} stopped sharing.`);
    });
    chat.on('sig', (from, raw) => this.onSignal(from, raw as Signal));
    this.timer = setInterval(() => {
      for (const [id, share] of this.incoming) if (Date.now() - share.at > 15_000) this.incoming.delete(id);
    }, 3000);
  }

  list() { return [...this.incoming].map(([id, s]) => ({ id, name: this.chat.nameOf(id), title: s.title })); }

  async start(ids: string[]) {
    if (!ids.length) throw new Error('Use /share start @name (or /share start all) to choose who can watch.');
    if (this.sender) { this.sender.send({ type: 'show' }); return; }
    const exe = await ensureElectron(this.appDir, path.join(this.dataDir, 'electron'), (s) => this.say(s));
    if (!exe) throw new Error('Electron could not be installed.');
    this.audience = [...new Set(ids)];
    const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE;
    const p = spawn(exe, [path.join(this.appDir, 'media', 'share', 'main.js'), 'send'], { env, stdio: ['ignore', 'ignore', 'ignore', 'ipc'], windowsHide: true });
    this.sender = p;
    p.on('message', (m: ShareMessage) => {
      if (m?.type === 'started') {
        this.title = String(m.title || 'Screen').slice(0, 80);
        for (const id of this.asking) if (!this.audience.includes(id)) this.audience.push(id);
        this.asking.clear();
        this.chat.sendShare(this.audience, true, this.title);
      } else if (m?.type === 'answer' && typeof m.to === 'string' && this.audience.includes(m.to)) {
        void this.chat.sendSig(m.to, { kind: 'answer', sdp: String(m.sdp) }).catch(() => undefined);
      } else if (m?.type === 'watchers' && Array.isArray(m.ids)) this.say(`watching: ${m.ids.map((id) => this.chat.nameOf(String(id))).join(', ') || 'nobody'}`);
      else if (m?.type === 'stopped') this.ended();
    });
    p.on('exit', () => this.ended());
    p.on('error', (e) => this.say(`screen share could not start: ${e.message}`));
  }

  stop() {
    if (!this.sender) return this.say('you are not sharing.');
    this.sender.send({ type: 'stop' });
  }

  show() { this.sender?.send({ type: 'show' }); }

  async watch(name: string) {
    const q = name.replace(/^@/, '').toLowerCase();
    const share = this.list().find((x) => x.name.toLowerCase() === q || x.name.toLowerCase().startsWith(q));
    if (!share) throw new Error(`No active share from "${name}". /share lists active screens.`);
    if (this.viewers.has(share.id)) { this.viewers.get(share.id)!.send({ type: 'show' }); return; }
    const exe = await ensureElectron(this.appDir, path.join(this.dataDir, 'electron'), (s) => this.say(s));
    if (!exe) throw new Error('Electron could not be installed.');
    const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE;
    const p = spawn(exe, [path.join(this.appDir, 'media', 'share', 'main.js'), 'view', `${share.name}'s ${share.title}`], { env, stdio: ['ignore', 'ignore', 'ignore', 'ipc'], windowsHide: true });
    this.viewers.set(share.id, p);
    p.on('message', (m: ShareMessage) => {
      if (m?.type === 'offer') void this.chat.sendSig(share.id, { kind: 'offer', sdp: String(m.sdp) }).catch(() => p.send({ type: 'ended' }));
    });
    p.on('exit', () => {
      if (this.viewers.get(share.id) !== p) return;
      this.viewers.delete(share.id);
      void this.chat.sendSig(share.id, { kind: 'bye' }).catch(() => undefined);
    });
  }

  /** Bring the existing consent bar forward after a remote asks to see this screen. */
  allow() {
    if (this.sender) {
      for (const id of this.asking) if (!this.audience.includes(id)) this.audience.push(id);
      this.asking.clear();
      this.chat.sendShare(this.audience, true, this.title);
      this.sender.send({ type: 'show' });
      this.say('sharing window opened; review the request there and click Allow.');
      return;
    }
    if (!this.asking.size) return this.say('no pending screen requests.');
    void this.start([...this.asking]).catch((e) => this.say((e as Error).message));
  }

  dispose() {
    clearInterval(this.timer);
    if (this.title) this.chat.sendShare(this.audience, false, this.title);
    this.sender?.kill();
    for (const p of this.viewers.values()) p.kill();
    this.viewers.clear();
  }

  private onSignal(from: string, data: Signal) {
    if (!data || typeof data !== 'object') return;
    if (data.kind === 'offer') {
      if (!this.sender || !this.title || !this.audience.includes(from)) return void this.chat.sendSig(from, { kind: 'bye' }).catch(() => undefined);
      this.sender.send({ type: 'offer', from, name: this.chat.nameOf(from), sdp: String(data.sdp ?? '') });
    } else if (data.kind === 'answer') this.viewers.get(from)?.send({ type: 'answer', sdp: String(data.sdp ?? '') });
    else if (data.kind === 'bye') { this.sender?.send({ type: 'bye', from }); this.viewers.get(from)?.send({ type: 'ended' }); }
    else if (data.kind === 'ask') {
      this.asking.add(from);
      this.say(`${this.chat.nameOf(from)} asked to see your screen. Type /share allow to open sharing.`);
    } else if (data.kind === 'askNo') this.say(`${this.chat.nameOf(from)} cannot share right now.`);
  }

  private ended() {
    if (!this.sender) return;
    if (this.title) this.chat.sendShare(this.audience, false, this.title);
    this.sender = undefined; this.title = ''; this.audience = [];
  }
}

type Signal = { kind?: string; sdp?: string; why?: string };
type ShareMessage = { type?: string; title?: string; to?: string; sdp?: string; ids?: unknown[] };
