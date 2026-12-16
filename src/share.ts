import { ChildProcess, spawn } from 'child_process';
import * as path from 'path';
import * as vscode from 'vscode';
import { findElectron } from './chatWindow';
import { ChatNode } from './node';

/** Someone sharing their screen with me. */
interface IncomingShare {
  title: string;
  at: number;
}

/**
 * Screen sharing. The picture goes straight from the sharer's window to each
 * viewer's window (WebRTC on the local network); LAN Chess only carries the
 * short setup messages and "I am sharing with you".
 *  - Only the people the sharer picked are told, and only they get an answer.
 *  - The sharer always sees a "Sharing — Stop" bar.
 */
export class Sharing {
  private sender?: ChildProcess;
  private audience: string[] = [];
  private title = '';
  private watching: string[] = [];
  private announceTimer?: NodeJS.Timeout;
  private viewers = new Map<string, ChildProcess>();
  /** Who is sharing with me (sharer id → …). Forgotten if not heard from for a while. */
  private incoming = new Map<string, IncomingShare>();
  private told = new Set<string>();
  /** People I asked to share their screen (id → when). Their screen opens by itself when they say yes. */
  private asked = new Map<string, number>();
  /** People whose "can I see your screen?" is on my screen now, and when each last asked. */
  private asking = new Set<string>();
  private askedAt = new Map<string, number>();
  private readonly changed = new vscode.EventEmitter<void>();
  readonly onDidChange = this.changed.event;
  private expireTimer: NodeJS.Timeout;

  constructor(
    private readonly node: ChatNode,
    private readonly extensionPath: string,
    private readonly storageDir: string,
    private readonly hooks: {
      /** May notifications show names? (false while locked) */
      canShowNames: () => boolean;
      notificationsOn: () => boolean;
    }
  ) {
    node.on('share', (from, on, title) => this.onShare(from, on, title));
    node.on('sig', (from, data) => this.onSig(from, data as SigData));
    this.expireTimer = setInterval(() => {
      let gone = false;
      for (const [id, s] of this.incoming) {
        if (Date.now() - s.at > 15_000) {
          this.incoming.delete(id);
          this.viewers.get(id)?.send({ type: 'ended' });
          gone = true;
        }
      }
      if (gone) this.changed.fire();
    }, 3000);
  }

  get isSharing() {
    return !!this.sender && !!this.title;
  }
  get sharingTitle() {
    return this.title;
  }
  get watchers(): string[] {
    return this.watching;
  }
  get audienceIds(): string[] {
    return this.audience;
  }
  /** People sharing with me, newest first. */
  shares(): { id: string; name: string; title: string; watching: boolean }[] {
    return [...this.incoming.entries()]
      .sort((a, b) => b[1].at - a[1].at)
      .map(([id, s]) => ({ id, name: this.node.nameOf(id), title: s.title, watching: this.viewers.has(id) }));
  }

  // ── Sharing my screen ──

  /** Start sharing with these people: opens the picker window. */
  async start(audience: string[]) {
    if (this.sender) {
      this.sender.send({ type: 'show' });
      return;
    }
    const exe = await findElectron(this.extensionPath, this.storageDir);
    if (!exe) return;
    this.audience = [...new Set(audience)];
    const proc = this.spawn(exe, ['send']);
    this.sender = proc;
    proc.on('message', (m: SenderMsg) => {
      if (!m || typeof m !== 'object') return;
      if (m.type === 'started') {
        this.title = String(m.title || 'Screen').slice(0, 80);
        this.announce(true);
        clearInterval(this.announceTimer);
        // Said again every few seconds, so people who come online later see it too.
        this.announceTimer = setInterval(() => this.announce(true), 5000);
        this.changed.fire();
      } else if (m.type === 'answer' && typeof m.to === 'string' && this.audience.includes(m.to)) {
        void this.node.sendSig(m.to, { kind: 'answer', sdp: String(m.sdp) }).catch(() => undefined);
      } else if (m.type === 'watchers' && Array.isArray(m.ids)) {
        this.watching = m.ids.filter((x): x is string => typeof x === 'string');
        this.changed.fire();
      } else if (m.type === 'stopped') this.ended();
    });
    proc.on('exit', () => this.ended());
  }

  stop() {
    if (!this.sender) return;
    if (this.sender.connected) this.sender.send({ type: 'stop' });
    const p = this.sender;
    setTimeout(() => p.kill(), 2000).unref();
  }

  showSender() {
    this.sender?.send({ type: 'show' });
  }

  private announce(on: boolean) {
    this.node.sendShare(this.audience, on, this.title);
  }

  private ended() {
    if (!this.sender) return;
    clearInterval(this.announceTimer);
    if (this.title) this.announce(false);
    this.sender = undefined;
    this.title = '';
    this.watching = [];
    this.audience = [];
    this.changed.fire();
  }

  // ── Asking to see someone's screen ──

  /** Ask someone to share their screen with me. */
  async askToSee(id: string) {
    this.asked.set(id, Date.now());
    try {
      await this.node.sendSig(id, { kind: 'ask' });
    } catch (e) {
      this.asked.delete(id);
      void vscode.window.showErrorMessage(`Could not ask: ${(e as Error).message}`);
      return;
    }
    void vscode.window.showInformationMessage(
      `Asked ${this.node.nameOf(id)} to share their screen. It opens here when they say yes.`
    );
  }

  private onAsk(from: string) {
    const no = (why: string) => void this.node.sendSig(from, { kind: 'askNo', why }).catch(() => undefined);
    // Locked: nobody may know who is asking, and the PIN must come first. Say no quietly.
    if (!this.hooks.canShowNames()) return no('busy');
    if (this.asking.has(from) || Date.now() - (this.askedAt.get(from) ?? 0) < 15_000) return;
    this.asking.add(from);
    this.askedAt.set(from, Date.now());
    const name = this.node.nameOf(from);
    void vscode.window
      .showInformationMessage(`🖥 ${name} wants to see your screen.`, 'Share my screen', 'No')
      .then(async (pick) => {
        this.asking.delete(from);
        if (pick !== 'Share my screen') return no('no');
        if (this.sender && this.title) {
          // Already sharing: just let them watch too.
          if (!this.audience.includes(from)) this.audience.push(from);
          this.announce(true);
          this.changed.fire();
        } else {
          await this.start([from]);
        }
      });
  }

  // ── Watching someone ──

  async watch(sharer: string) {
    const v = this.viewers.get(sharer);
    if (v) {
      v.send({ type: 'show' });
      return;
    }
    const share = this.incoming.get(sharer);
    if (!share) {
      void vscode.window.showInformationMessage('That screen sharing has ended.');
      return;
    }
    const exe = await findElectron(this.extensionPath, this.storageDir);
    if (!exe) return;
    const proc = this.spawn(exe, ['view', `${this.node.nameOf(sharer)}'s ${share.title === 'Screen' ? 'screen' : share.title}`]);
    this.viewers.set(sharer, proc);
    this.changed.fire();
    proc.on('message', (m: { type?: string; sdp?: string }) => {
      if (m?.type === 'offer') void this.node.sendSig(sharer, { kind: 'offer', sdp: String(m.sdp) }).catch(() => proc.send({ type: 'ended' }));
    });
    proc.on('exit', () => {
      if (this.viewers.get(sharer) !== proc) return;
      this.viewers.delete(sharer);
      void this.node.sendSig(sharer, { kind: 'bye' }).catch(() => undefined);
      this.changed.fire();
    });
  }

  private onShare(from: string, on: boolean, title: string) {
    if (!on) {
      this.incoming.delete(from);
      this.told.delete(from);
      this.viewers.get(from)?.send({ type: 'ended' });
      this.changed.fire();
      return;
    }
    const isNew = !this.incoming.has(from);
    this.incoming.set(from, { title: title || 'Screen', at: Date.now() });
    if (isNew) this.changed.fire();
    // I asked for this: open it by itself.
    if (isNew && this.asked.has(from) && Date.now() - this.asked.get(from)! < 5 * 60_000) {
      this.asked.delete(from);
      this.told.add(from);
      void this.watch(from);
      return;
    }
    if (!this.told.has(from) && this.hooks.notificationsOn()) {
      this.told.add(from);
      const text = this.hooks.canShowNames()
        ? `🖥 ${this.node.nameOf(from)} is sharing their screen with you.`
        : '🖥 Someone is sharing their screen with you (unlock LAN Chess to watch).';
      void vscode.window.showInformationMessage(text, 'Watch').then((pick) => {
        if (pick === 'Watch') void vscode.commands.executeCommand('lanChess.shareWatch', from);
      });
    }
  }

  private onSig(from: string, data: SigData) {
    if (!data || typeof data !== 'object') return;
    if (data.kind === 'offer') {
      // Only the people I picked get my screen.
      if (!this.sender || !this.title || !this.audience.includes(from)) {
        void this.node.sendSig(from, { kind: 'bye' }).catch(() => undefined);
        return;
      }
      this.sender.send({ type: 'offer', from, name: this.node.nameOf(from), sdp: String(data.sdp ?? '') });
    } else if (data.kind === 'answer') {
      this.viewers.get(from)?.send({ type: 'answer', sdp: String(data.sdp ?? '') });
    } else if (data.kind === 'ask') {
      this.onAsk(from);
    } else if (data.kind === 'askNo') {
      if (!this.asked.delete(from)) return;
      void vscode.window.showInformationMessage(
        data.why === 'busy' ? `${this.node.nameOf(from)} can't share right now.` : `${this.node.nameOf(from)} said no.`
      );
    } else if (data.kind === 'bye') {
      if (this.sender) this.sender.send({ type: 'bye', from });
      this.viewers.get(from)?.send({ type: 'ended' });
    }
  }

  private spawn(exe: string, args: string[]): ChildProcess {
    const env = { ...process.env };
    delete env.ELECTRON_RUN_AS_NODE;
    const main = path.join(this.extensionPath, 'media', 'share', 'main.js');
    const proc = spawn(exe, [main, ...args], { env, stdio: ['ignore', 'ignore', 'ignore', 'ipc'] });
    proc.on('error', (e) => void vscode.window.showErrorMessage(`LAN Chess screen sharing could not start (${e.message}).`));
    return proc;
  }

  dispose() {
    clearInterval(this.expireTimer);
    clearInterval(this.announceTimer);
    if (this.title) this.announce(false);
    this.sender?.kill();
    for (const v of this.viewers.values()) v.kill();
    this.viewers.clear();
    this.changed.dispose();
  }
}

type SigData = { kind?: 'offer' | 'answer' | 'bye' | 'ask' | 'askNo'; sdp?: string; why?: string };
type SenderMsg = { type?: string; title?: string; to?: string; sdp?: string; ids?: unknown[] };

// ───────────────────────────── The Sharing list in the sidebar ─────────────────────────────

type Node =
  | { kind: 'start' }
  | { kind: 'ask' }
  | { kind: 'mine' }
  | { kind: 'stop' }
  | { kind: 'section' }
  | { kind: 'share'; id: string; name: string; title: string; watching: boolean }
  | { kind: 'none' };

export class SharingTree implements vscode.TreeDataProvider<Node> {
  static readonly viewId = 'lanChess.sharing';
  private readonly changed = new vscode.EventEmitter<void>();
  readonly onDidChangeTreeData = this.changed.event;
  readonly tree: vscode.TreeView<Node>;
  private locked = false;

  constructor(private readonly sharing: Sharing, private readonly nameOf: (id: string) => string) {
    this.tree = vscode.window.createTreeView(SharingTree.viewId, { treeDataProvider: this });
    sharing.onDidChange(() => this.refresh());
  }

  setLocked(locked: boolean) {
    if (locked !== this.locked) {
      this.locked = locked;
      this.refresh();
    }
  }

  refresh() {
    const n = this.locked ? 0 : this.sharing.shares().length;
    this.tree.badge = n ? { value: n, tooltip: `${n} screen${n > 1 ? 's' : ''} shared with you` } : undefined;
    this.changed.fire();
  }

  getChildren(n?: Node): Node[] {
    if (this.locked) return [];
    if (!n) {
      const top: Node[] = this.sharing.isSharing ? [{ kind: 'mine' }, { kind: 'stop' }] : [{ kind: 'start' }];
      return [...top, { kind: 'ask' }, { kind: 'section' }];
    }
    if (n.kind === 'section') {
      const list = this.sharing.shares();
      return list.length ? list.map((s) => ({ kind: 'share', ...s })) : [{ kind: 'none' }];
    }
    return [];
  }

  getTreeItem(n: Node): vscode.TreeItem {
    switch (n.kind) {
      case 'start': {
        const it = new vscode.TreeItem('Share my screen…');
        it.iconPath = new vscode.ThemeIcon('device-desktop');
        it.tooltip = 'Pick who can watch, then your whole screen or one window.';
        it.command = { command: 'lanChess.shareStart', title: 'Share' };
        return it;
      }
      case 'ask': {
        const it = new vscode.TreeItem("Ask to see someone's screen…");
        it.iconPath = new vscode.ThemeIcon('eye');
        it.tooltip = 'They get a question; when they say yes, their screen opens here. Then you can ask for control too.';
        it.command = { command: 'lanChess.shareAsk', title: 'Ask' };
        return it;
      }
      case 'mine': {
        const w = this.sharing.watchers;
        const it = new vscode.TreeItem(`Sharing: ${this.sharing.sharingTitle === 'Screen' ? 'your screen' : this.sharing.sharingTitle}`);
        it.iconPath = new vscode.ThemeIcon('record', new vscode.ThemeColor('errorForeground'));
        it.description = w.length ? `${w.length} watching` : 'nobody watching yet';
        it.tooltip =
          (w.length ? `Watching: ${w.map(this.nameOf).join(', ')}\n` : '') +
          `Can watch: ${this.sharing.audienceIds.map(this.nameOf).join(', ')}`;
        it.command = { command: 'lanChess.shareShow', title: 'Show' };
        return it;
      }
      case 'stop': {
        const it = new vscode.TreeItem('Stop sharing');
        it.iconPath = new vscode.ThemeIcon('debug-stop');
        it.command = { command: 'lanChess.shareStop', title: 'Stop' };
        return it;
      }
      case 'section': {
        const it = new vscode.TreeItem('Shared with you', vscode.TreeItemCollapsibleState.Expanded);
        it.iconPath = new vscode.ThemeIcon('broadcast');
        return it;
      }
      case 'share': {
        const it = new vscode.TreeItem(`${n.name}`);
        it.iconPath = new vscode.ThemeIcon('screen-full');
        it.description = (n.title === 'Screen' ? 'screen' : n.title) + (n.watching ? ' · watching' : '');
        it.tooltip = `${n.name} is sharing ${n.title === 'Screen' ? 'their screen' : '"' + n.title + '"'}. Click to watch.`;
        it.command = { command: 'lanChess.shareWatch', title: 'Watch', arguments: [n.id] };
        return it;
      }
      case 'none':
        return new vscode.TreeItem('Nobody is sharing with you right now.');
    }
  }

  dispose() {
    this.tree.dispose();
    this.changed.dispose();
  }
}
