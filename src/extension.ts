import * as vscode from 'vscode';
import * as os from 'os';
import * as path from 'path';
import * as fs from 'fs';
import { ChatNode, cleanFileName, cleanName, DEFAULT_PORT, humanSize, isImage, localAddresses, MAX_AUTO_IMAGE, MAX_FILE, Msg, FileRef } from './node';
import { ChatViewProvider, ViewState } from './chatView';
import { PeopleView } from './peopleView';
import { Taskbar } from './taskbar';
import { ChatWindow, findElectron, themeCss } from './chatWindow';
import { ZoneTree } from './zoneTree';
import { Sharing, SharingTree } from './share';
import { Streaming } from './stream';
import { setupMedia } from './media';
import { HiddenChat } from './hidden';
import { HiddenTerminal } from './hiddenTerm';
import { isValidPin, PIN_KEY, PinLock, SecretStore } from './pinLock';
import { PIN_FILE, requestHandover, runningIn, TermHost } from './termHost';
import { installLanhub } from './lanhub';
import { compareVersions, loadSharedSetupUpdate, loadSharedUpdate, saveSharedUpdate, verifyUpdate } from './update';

const NAME_KEY = 'lanChess.name';

let node: ChatNode | undefined;

export function fileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

export async function activate(context: vscode.ExtensionContext) {
  const state = context.globalState;
  const config = () => vscode.workspace.getConfiguration('lanChess');
  const getName = () => state.get<string>(NAME_KEY) || cleanName(os.userInfo().username);
  const port = config().get<number>('port', DEFAULT_PORT);

  const dataDir = context.globalStorageUri.fsPath;
  const myVersion = String(context.extension.packageJSON.version ?? '0.0.0');
  const chat = new ChatNode({
    dataDir,
    name: getName(),
    port,
    discoveryPort: port + 1,
    version: myVersion,
  });
  node = chat;

  // Optional PIN lock: off until the user sets a PIN (⚙ → PIN lock).
  // The PIN (a salted hash) is also copied to pin.json, so the lanhub command asks for the same PIN
  // when VS Code is not running (it cannot read VS Code's secret storage).
  const pinFile = path.join(dataDir, PIN_FILE);
  const mirrorPin = (v: string | undefined) => {
    try {
      if (v) {
        fs.mkdirSync(dataDir, { recursive: true });
        fs.writeFileSync(pinFile, JSON.stringify({ pin: v }));
      } else fs.rmSync(pinFile, { force: true });
    } catch {
      /* lanhub then runs without asking; VS Code itself is still locked */
    }
  };
  const secrets: SecretStore = {
    get: (k) => context.secrets.get(k),
    store: async (k, v) => {
      await context.secrets.store(k, v);
      if (k === PIN_KEY) mirrorPin(v);
    },
    delete: async (k) => {
      await context.secrets.delete(k);
      if (k === PIN_KEY) mirrorPin(undefined);
    },
  };
  const lock = new PinLock(secrets, state);
  await lock.init();
  mirrorPin(await context.secrets.get(PIN_KEY));
  const unlocked = () => lock.isUnlocked();
  /** Last time the user used the chat (for auto-lock). */
  let lastActive = Date.now();
  /** True while LanHub locks itself (auto-lock), not by the 🔒 button. */
  let autoLocking = false;

  /** The chat open in the panel (undefined = the chats list). */
  let openKey: string | undefined;
  let startError: string | undefined;
  /** The Zone screen is showing (the chats always show first). */
  let zoneOpen = false;
  /** Something new in the Zone: my turn, a new room, a message. Only ever shown as a dot or a count. */
  let zoneDot = false;

  // ── Panel, People list, status bar ──
  const viewState = (): ViewState => {
    if (!unlocked()) {
      // Locked: the panel gets nothing but the lock screen.
      return {
        me: { id: '', name: '' },
        myIps: [],
        chats: [],
        zone: { open: false, dot: false } as ViewState['zone'],
        lock: { waitMs: lock.waitMs() },
      };
    }
    const open = openKey ? chat.summary(openKey) : undefined;
    let openState: ViewState['open'];
    if (open && openKey) {
      const msgs = chat.messages(openKey).map((m) =>
        m.file && isImage(m.file) && m.file.size <= MAX_AUTO_IMAGE ? { ...m, image: !!chat.imagePath(m.file) } : m
      );
      // Names of everyone who reacted, for the tooltip on reactions.
      const names: Record<string, string> = {};
      for (const m of msgs) for (const id of Object.keys(m.reactions ?? {})) names[id] = chat.nameOf(id);
      openState = { summary: open, msgs, names };
    }
    return {
      me: chat.me,
      myIps: localAddresses(),
      error: startError,
      chats: chat.chats(),
      open: openState,
      zone: { ...chat.zoneState(), open: zoneOpen, dot: zoneDot },
      plain: config().get<boolean>('zone.plain', true),
    };
  };

  /** An image for the panel, as a data URL (the panel cannot read files itself). */
  const MIME: Record<string, string> = {
    '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif',
    '.webp': 'image/webp', '.bmp': 'image/bmp',
  };
  const imageData = async (mid: string): Promise<{ fid: string; url: string } | undefined> => {
    const m = openKey ? chat.messages(openKey).find((x) => x.mid === mid) : undefined;
    const p = m?.file && chat.imagePath(m.file);
    if (!m?.file || !p) return undefined;
    const mime = MIME[path.extname(m.file.name).toLowerCase()] ?? 'image/png';
    const data = await fs.promises.readFile(p);
    return { fid: m.file.fid, url: `data:${mime};base64,${data.toString('base64')}` };
  };

  /** Delete: for everyone (my messages) or only for me. */
  const removeMsg = async (mid: string) => {
    const key = openKey;
    const m = key ? chat.messages(key).find((x) => x.mid === mid) : undefined;
    // Only your own messages can be deleted.
    if (!key || !m || m.from !== chat.me.id) return;
    const canAll = !m.deleted;
    const buttons = canAll ? ['Delete for everyone', 'Delete for me'] : ['Delete for me'];
    const pick = await vscode.window.showWarningMessage(
      'Delete this message?',
      {
        modal: true,
        detail: canAll
          ? '"Delete for everyone" removes it from everyone\'s chat. They will see "This message was deleted".'
          : 'It is removed only from your chat.',
      },
      ...buttons
    );
    if (pick === 'Delete for everyone') chat.deleteForEveryone(key, mid);
    else if (pick === 'Delete for me') chat.deleteForMe(key, mid);
  };

  /** Info: who has seen my message. */
  const showInfo = async (mid: string) => {
    const key = openKey;
    if (!key) return;
    const label = { seen: '$(eye) Seen', delivered: '$(check-all) Delivered, not seen yet', waiting: '$(clock) Not delivered yet (offline)' };
    const rows = chat.msgInfo(key, mid);
    if (!rows.length) return;
    const order = { seen: 0, delivered: 1, waiting: 2 };
    await vscode.window.showQuickPick(
      rows.sort((a, b) => order[a.status] - order[b.status]).map((r) => ({ label: r.name, description: label[r.status] })),
      { title: 'Message info', placeHolder: 'Who has seen your message' }
    );
  };

  const openImage = (mid: string) => {
    const m = openKey ? chat.messages(openKey).find((x) => x.mid === mid) : undefined;
    const p = m?.file && chat.imagePath(m.file);
    if (p) void vscode.commands.executeCommand('vscode.open', vscode.Uri.file(p));
  };

  /** Pasted image or file: save it to a temp file, then share it like 📎. */
  const sendData = async (name: string, base64: string) => {
    const key = openKey;
    if (!key) return;
    const clean = cleanFileName(name);
    // A temp folder of its own, so the file keeps its own name.
    const dir = path.join(os.tmpdir(), 'lan-chess-paste', `${Date.now()}-${Math.random().toString(36).slice(2)}`);
    try {
      const data = Buffer.from(base64, 'base64');
      if (data.length > MAX_FILE) throw new Error(`It is ${fileSize(data.length)}; the limit is 25 MB.`);
      await fs.promises.mkdir(dir, { recursive: true });
      const tmp = path.join(dir, clean);
      await fs.promises.writeFile(tmp, data);
      await chat.sendFile(key, tmp);
    } catch (e) {
      void vscode.window.showErrorMessage(`${clean} was not sent. ${(e as Error).message}`);
    } finally {
      await fs.promises.rm(dir, { recursive: true, force: true }).catch(() => undefined);
    }
  };

  const people = new PeopleView();
  const zoneTree = new ZoneTree();
  context.subscriptions.push(zoneTree);
  // ── Sharing: show my screen live to people on the network ──
  const sharing = new Sharing(chat, context.extensionPath, dataDir, {
    canShowNames: () => unlocked(),
    notificationsOn: () => config().get<string>('notifications', 'whenHidden') !== 'off',
  });
  // ── Streaming: sound rooms anyone on the network can listen to (shown in Media) ──
  const streaming = new Streaming(chat, context.extensionPath, {
    findElectron: () => findElectron(context.extensionPath, dataDir),
    store: state,
    canShowNames: () => unlocked(),
    say: (text, kind, from) => {
      // A cmd screen is open (Hide or lanhub): say it there, no pop-ups.
      if (hiddenOpen()) {
        const line = kind === 'room' ? `${text}  Type /listen to hear it.` : text;
        hiddenTerm.notice(line);
        termHost.notice(line);
        return;
      }
      if (kind === 'status') return void vscode.window.setStatusBarMessage(text, 5000);
      if (kind === 'error') return void vscode.window.showErrorMessage(text);
      if (kind === 'room') {
        if (config().get<string>('notifications', 'whenHidden') === 'off') return;
        void vscode.window.showInformationMessage(text, 'Listen').then((pick) => {
          if (pick === 'Listen' && from) void streaming.join(from);
        });
        return;
      }
      void vscode.window.showInformationMessage(text);
    },
  });
  context.subscriptions.push(streaming);
  // While my room is open, the bar at the bottom says so: everything this computer plays goes out.
  const streamBar = vscode.window.createStatusBarItem('lanChess.streaming', vscode.StatusBarAlignment.Left, 49.7);
  streamBar.name = 'LanHub: Streaming';
  streamBar.command = 'lanChess.media.focus';
  streamBar.backgroundColor = new vscode.ThemeColor('statusBarItem.warningBackground');
  context.subscriptions.push(
    streamBar,
    streaming.onDidChange(() => {
      const h = streaming.state().hosting;
      if (!h) return streamBar.hide();
      const n = h.listeners.length;
      streamBar.text = `$(broadcast) Streaming${n ? ` · ${n}` : ''}`;
      streamBar.tooltip = h.starting
        ? 'Opening your sound room…'
        : `Your sound room "${h.title}" is open: ${n ? `${n} listening` : 'nobody listening yet'}. Everything this computer plays goes to them. Click to see it in Media.`;
      streamBar.show();
    })
  );
  const sharingTree = new SharingTree(sharing, (id) => chat.nameOf(id));
  context.subscriptions.push(sharing, sharingTree);
  const shareStart = async () => {
    if (!unlocked()) return view.reveal();
    if (sharing.isSharing) return sharing.showSender();
    const items = chat
      .chats()
      .filter((c) => c.kind === 'direct' || (c.members?.length ?? 0) > 1)
      .sort((a, b) => Number(b.online) - Number(a.online))
      .map((c) => ({
        label: (c.kind === 'group' ? '$(organization) ' : '$(person) ') + c.title,
        description: c.online ? 'online' : 'offline',
        key: c.key,
      }));
    if (!items.length) {
      void vscode.window.showInformationMessage('Nobody to share with yet. People on your network show up in People.');
      return;
    }
    const picked = await vscode.window.showQuickPick(items, {
      canPickMany: true,
      title: 'Share my screen',
      placeHolder: 'Who can watch? (only the people you pick can see it)',
    });
    if (!picked?.length) return;
    const ids = new Set<string>();
    for (const p of picked) {
      if (p.key.startsWith('d:')) ids.add(p.key.slice(2));
      else for (const m of chat.groupMembers(p.key.slice(2))) if (m.id !== chat.me.id) ids.add(m.id);
    }
    await sharing.start([...ids]);
  };
  const status = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 50);
  status.command = 'lanChess.open';
  context.subscriptions.push(people, status);

  // ── Hide: the chat as a plain-text editor tab (no sidebar, no pop-ups) ──
  const hidden = new HiddenChat(chat, context.extensionUri, {
    title: () => config().get<string>('hide.title', 'notes.txt').trim() || 'notes.txt',
    show: (key) => {
      hidden.close();
      if (key) openChat(key);
      else view.reveal();
    },
    toCmd: (key) => {
      hidden.close();
      hiddenTerm.open(key ?? chat.chats()[0]?.key);
    },
  });
  context.subscriptions.push({ dispose: () => hidden.close() });
  // What both cmd screens can do (the Hide terminal and lanhub windows): the same everywhere.
  const termFeatures = {
    sharing: {
      start: (ids: string[]) => sharing.start(ids),
      stop: () => sharing.stop(),
      allow: () => sharing.showSender(),
      watch: async (name: string) => {
        const q = name.replace(/^@/, '').toLowerCase();
        const item = sharing.shares().find((s) => s.name.toLowerCase() === q || s.name.toLowerCase().startsWith(q));
        if (!item) throw new Error(`Nobody called ${name} is sharing a screen with you. /share shows who is.`);
        await sharing.watch(item.id);
      },
      list: () => sharing.shares(),
    },
    pin: async (action: 'set' | 'off', pin?: string) => {
      if (action === 'set') {
        const value = pin ?? (await askNewPin('Set PIN', 1, 2));
        if (!value) return 'cancelled';
        await lock.setPin(value);
        mirrorPin(await context.secrets.get(PIN_KEY));
        return 'PIN set. It will be asked when LanHub starts.';
      }
      await removePin();
      return lock.isEnabled() ? 'the PIN was not removed' : 'PIN removed.';
    },
    notify: async (on: boolean) => config().update('notifications', on ? 'whenHidden' : 'off', vscode.ConfigurationTarget.Global),
    notifyOn: () => config().get<string>('notifications', 'whenHidden') !== 'off',
    autoLock: {
      get: () => config().get<number>('autoLockMinutes', 5),
      set: async (minutes: number) => {
        lastActive = Date.now();
        await config().update('autoLockMinutes', minutes, vscode.ConfigurationTarget.Global);
      },
    },
    getFile: async (file: FileRef, open: boolean) => {
      const dir = path.join(dataDir, 'received');
      await fs.promises.mkdir(dir, { recursive: true });
      const safe = file.name.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_');
      const target = path.join(dir, `${Date.now()}-${safe}`);
      await chat.downloadFile(file, target);
      if (open) await vscode.env.openExternal(vscode.Uri.file(target));
      return `saved ${target}${open ? ' (opened)' : ''}`;
    },
  };
  // The default Hide: a terminal named "cmd" (chat + YouTube, sound only).
  const hiddenTerm = new HiddenTerminal(chat, () => media.text, {
    name: () => config().get<string>('hide.terminalName', 'cmd').trim() || 'cmd',
    show: (key) => {
      hiddenTerm.close();
      if (key) openChat(key);
      else view.reveal();
    },
    toNotes: (key) => {
      hiddenTerm.close();
      const k = key ?? chat.chats()[0]?.key;
      if (k) hidden.open(k);
    },
    stream: () => streaming,
  }, termFeatures);
  context.subscriptions.push({ dispose: () => hiddenTerm.close() });
  // lanhub: the same cmd screen in any cmd window outside VS Code (it connects here).
  const termHost = new TermHost(chat, dataDir, {
    media: () => media.text,
    stream: () => streaming,
    ...termFeatures,
    isLocked: () => !unlocked(),
    unlock: async (pin) => {
      const r = await lock.unlock(pin);
      if (r.ok) lastActive = Date.now();
      return r;
    },
    changed: () => update(),
    onActivity: () => {
      lastActive = Date.now();
    },
  });
  context.subscriptions.push({ dispose: () => termHost.stop() });
  const hiddenOpen = () => hidden.isOpen || hiddenTerm.isOpen || termHost.count > 0;

  // Windows taskbar: flash + red count on the VS Code icon.
  const taskbar = new Taskbar(
    context.asAbsolutePath(path.join('media', 'taskbar.ps1')),
    vscode.workspace.name ?? ''
  );
  context.subscriptions.push(taskbar);
  const taskbarOn = () => config().get<boolean>('taskbar', true);

  /** Is the open chat in front of the user right now? */
  const looking = () =>
    !!openKey && !zoneOpen && ((view.isVisible() && vscode.window.state.focused) || (chatWindow.isOpen && chatWindow.focused));

  // ── The chat in its own window (move it anywhere, make it see-through) ──
  const WIN_BOUNDS_KEY = 'lanChess.windowBounds';
  const winSettings = () => ({
    transparency: Math.min(0.9, Math.max(0, config().get<number>('window.transparency', 0) / 100)),
    onTop: config().get<boolean>('window.alwaysOnTop', true),
  });
  const chatWindow = new ChatWindow(context.extensionPath, dataDir, {
    onMessage: (m) => view.receive(m),
    onFocus: (focused) => {
      if (focused) lastActive = Date.now();
      update();
    },
    onBounds: (b) => void state.update(WIN_BOUNDS_KEY, b),
    onClosed: () => view.attachWindow(undefined),
  });
  context.subscriptions.push({ dispose: () => chatWindow.close() });
  const popOut = async () => {
    if (chatWindow.isOpen) return chatWindow.show();
    const theme = themeCss(vscode.window.activeColorTheme.kind);
    const ws = winSettings();
    await chatWindow.open(view.windowHtml(theme), {
      ...ws,
      bounds: state.get(WIN_BOUNDS_KEY),
      bg: theme.bg,
    });
    if (chatWindow.isOpen) view.attachWindow({ post: (m) => chatWindow.post(m) });
  };
  const windowCmd = async (cmd: import('./chatView').WindowCmd) => {
    switch (cmd.a) {
      case 'transparency': {
        const pct = Math.round(Math.min(0.9, Math.max(0, Number(cmd.v) || 0)) * 100);
        await config().update('window.transparency', pct, vscode.ConfigurationTarget.Global);
        break;
      }
      case 'onTop':
        await config().update('window.alwaysOnTop', !!cmd.v, vscode.ConfigurationTarget.Global);
        break;
      case 'dock':
        chatWindow.close();
        view.reveal();
        break;
      case 'show':
        chatWindow.show();
        break;
      case 'popout':
        await popOut();
        break;
    }
  };
  context.subscriptions.push(
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration('lanChess.zone.plain')) {
        void vscode.commands.executeCommand('setContext', 'lanChess.plain', config().get<boolean>('zone.plain', true));
        update();
      }
      if (e.affectsConfiguration('lanChess.hide.title')) hidden.setTitle(config().get<string>('hide.title', 'notes.txt').trim() || 'notes.txt');
      if (e.affectsConfiguration('lanChess.window')) {
        const ws = winSettings();
        chatWindow.settings(ws.transparency, ws.onTop);
        update();
      }
    })
  );

  // ── Zone: quiet on purpose, no notifications ──
  let zoneWas: string | undefined;
  const checkZone = () => {
    const z = chat.zoneState();
    const me = chat.me.id;
    const r = z.room;
    const line = r?.chat[r.chat.length - 1];
    const now = JSON.stringify(
      r
        ? [r.id, r.state, r.moves.length, r.drawBy, line?.n, r.ludo?.turn, r.ludo?.dice]
        : z.rooms.filter((x) => x.open).map((x) => x.id).sort()
    );
    if (now !== zoneWas) {
      zoneWas = now;
      if (r) {
        const myTurn =
          r.state === 'playing' && (r.ludo ? r.ludo.seats[r.ludo.turn]?.id === me : r[r.turn]?.id === me);
        const drawOffer = !!r.drawBy && r[r.drawBy]?.id !== me && (r.w?.id === me || r.b?.id === me);
        if (myTurn || drawOffer || (!!line && line.from !== me)) zoneDot = true;
      } else {
        zoneDot = now !== '[]';
      }
    }
    if (zoneOpen && view.isVisible() && vscode.window.state.focused) zoneDot = false;
  };
  const showZone = (open: boolean) => {
    zoneOpen = open;
    update();
  };

  let updateTimer: NodeJS.Timeout | undefined;
  const update = () => {
    clearTimeout(updateTimer);
    updateTimer = setTimeout(() => {
      if (looking() && openKey) chat.markRead(openKey);
      if (hidden.looking && hidden.chatKey) chat.markRead(hidden.chatKey);
      if (hiddenTerm.looking && hiddenTerm.chatKey) chat.markRead(hiddenTerm.chatKey);
      hidden.refresh();
      hiddenTerm.refresh();
      termHost.refresh();
      checkZone();
      view.update();
      const list = chat.contacts();
      people.setPeople(unlocked() ? list : []);
      zoneTree.set(chat.zoneState(), chat.me.id, !unlocked());
      sharingTree.setLocked(!unlocked());
      const messages = chat.unreadTotal();
      taskbar.badge(taskbarOn() ? messages : 0);
      const unread = messages + (zoneDot ? 1 : 0);
      people.setUnread(unread);
      const online = list.filter((p) => p.online).length;
      status.text = `$(comment-discussion) ${online}` + (unread ? ` · ${unread} new` : '');
      status.tooltip = `LanHub: ${online} online${unread ? `, ${unread} new message${unread === 1 ? '' : 's'}` : ''}. Click to open.`;
      status.show();
    }, 60);
  };

  const openChat = (key: string) => {
    if (!unlocked()) return view.reveal(); // shows the lock screen
    if (!chat.summary(key)) return;
    openKey = key;
    zoneOpen = false;
    chat.markRead(key);
    view.reveal();
    update();
  };

  // ── Notifications ──
  const notify = async (key: string, m: Msg) => {
    const mode = config().get<string>('notifications', 'whenHidden');
    if (mode === 'off') return;
    if (mode === 'whenHidden' && looking() && openKey === key) return;
    if (hiddenOpen()) return; // hidden: no pop-ups at all (the tab or terminal shows new lines)
    if (!unlocked()) {
      // Locked: never show who wrote or what.
      const pick = await vscode.window.showInformationMessage('💬 New message in LanHub', 'Open');
      if (pick === 'Open') view.reveal();
      return;
    }
    const c = chat.summary(key);
    const where = c?.kind === 'group' ? `${m.fromName} in ${c.title}` : m.fromName;
    if (m.file) {
      const pick = await vscode.window.showInformationMessage(
        `📄 ${where} shared a file: ${m.file.name} (${fileSize(m.file.size)})`,
        'Save',
        'Open chat'
      );
      if (pick === 'Save') void saveFile(m.mid, key);
      else if (pick === 'Open chat') openChat(key);
      return;
    }
    const text = m.text.length > 200 ? m.text.slice(0, 200) + '…' : m.text;
    const pick = await vscode.window.showInformationMessage(`💬 ${where}: ${text}`, 'Reply', 'Open chat');
    if (pick === 'Open chat') openChat(key);
    else if (pick === 'Reply') {
      const reply = await vscode.window.showInputBox({
        title: `Reply to ${c?.title ?? m.fromName}`,
        prompt: `${m.fromName}: ${text}`,
        placeHolder: 'Type a message and press Enter',
      });
      if (reply?.trim()) chat.sendText(key, reply);
    }
  };

  // ── Files ──
  const withFileProgress = (title: string, run: (report: (done: number, total: number) => void) => Promise<void>) =>
    vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title }, async (p) => {
      let shown = 0;
      await run((done, total) => {
        const pct = total ? Math.floor((done / total) * 100) : 100;
        if (pct > shown) {
          p.report({ increment: pct - shown, message: `${pct}%` });
          shown = pct;
        }
      });
    });

  const shareFiles = async () => {
    const key = openKey;
    if (!key) return;
    const picked = await vscode.window.showOpenDialog({
      title: 'Share files (up to 25 MB each)',
      openLabel: 'Share',
      canSelectMany: true,
    });
    for (const uri of picked ?? []) {
      const name = path.basename(uri.fsPath);
      try {
        const size = (await vscode.workspace.fs.stat(uri)).size;
        if (size > MAX_FILE) throw new Error(`It is ${fileSize(size)}; the limit is 25 MB.`);
        await withFileProgress(`Sharing ${name}`, async (report) => {
          await chat.sendFile(key, uri.fsPath, report);
        });
      } catch (e) {
        void vscode.window.showErrorMessage(`${name} was not shared. ${(e as Error).message}`);
      }
    }
  };

  const saveFile = async (mid: string, key = openKey) => {
    const m = key ? chat.messages(key).find((x) => x.mid === mid) : undefined;
    const file = m?.file;
    if (!file) return;
    const dest = await vscode.window.showSaveDialog({
      title: `Save ${file.name}`,
      defaultUri: vscode.Uri.file(path.join(os.homedir(), 'Downloads', file.name)),
      saveLabel: 'Save',
    });
    if (!dest) return;
    try {
      await withFileProgress(`Saving ${file.name}`, (report) => chat.downloadFile(file, dest.fsPath, report));
    } catch (e) {
      void vscode.window.showErrorMessage(`${file.name} was not saved. ${(e as Error).message}`);
      return;
    }
    const pick = await vscode.window.showInformationMessage(`Saved ${file.name}`, 'Open', 'Show in folder');
    if (pick === 'Open') void vscode.env.openExternal(dest);
    else if (pick === 'Show in folder') void vscode.commands.executeCommand('revealFileInOS', dest);
  };

  // ── People and groups ──
  const pickPeople = async (title: string, exclude: Set<string>) => {
    const items = chat
      .contacts()
      .filter((c) => !exclude.has(c.id))
      .map((c) => ({ label: c.name, description: c.online ? 'online' : 'offline', id: c.id }));
    if (!items.length) {
      void vscode.window.showInformationMessage('Nobody else to add yet.');
      return [];
    }
    const picked = await vscode.window.showQuickPick(items, { title, canPickMany: true });
    return (picked ?? []).map((p) => p.id);
  };

  /** ⋮ at the top of a chat: Clear chat (every chat); Add people / Members / Leave (groups). */
  const chatMenu = async () => {
    const key = openKey;
    if (!key) return;
    const title = chat.summary(key)?.title ?? 'this chat';
    const isGroup = key.startsWith('g:');
    const gid = key.slice(2);
    const members = isGroup ? chat.groupMembers(gid) : [];
    const items = [
      ...(isGroup
        ? [
            { id: 'add', label: '$(person-add) Add people' },
            { id: 'members', label: '$(organization) Members', description: `${members.length}` },
          ]
        : []),
      { id: 'clear', label: '$(trash) Clear chat', description: 'delete all messages in this chat' },
      ...(isGroup ? [{ id: 'leave', label: '$(sign-out) Leave group' }] : []),
    ];
    const pick = await vscode.window.showQuickPick(items, { title });
    if (pick?.id === 'clear') {
      const ok = await vscode.window.showWarningMessage(
        `Delete all messages in "${title}"?`,
        { modal: true, detail: 'They are removed only from your computer. Others still have their messages.' },
        'Delete all messages'
      );
      if (ok === 'Delete all messages') chat.clearChat(key);
    } else if (pick?.id === 'add') {
      const ids = await pickPeople('Add people to the group', new Set(members.map((m) => m.id)));
      if (ids.length) chat.addMembers(gid, ids);
    } else if (pick?.id === 'members') {
      await vscode.window.showQuickPick(
        members.map((m) => ({
          label: m.id === chat.me.id ? `${m.name} (you)` : m.name,
          description: m.id === chat.me.id ? '' : chat.isOnline(m.id) ? 'online' : 'offline',
        })),
        { title: 'Members' }
      );
    } else if (pick?.id === 'leave') {
      const ok = await vscode.window.showWarningMessage(
        `Leave "${chat.summary(key)?.title}"?`,
        { modal: true, detail: 'You will stop getting its messages, and the chat is removed from your list.' },
        'Leave'
      );
      if (ok === 'Leave') {
        chat.leaveGroup(gid);
        openKey = undefined;
        update();
      }
    }
  };

  const addByIp = async () => {
    const ip = await vscode.window.showInputBox({
      title: 'Add a person by IP address',
      prompt: 'Use this when people do not show up by themselves. They must have LanHub open.',
      placeHolder: '192.168.1.20',
      ignoreFocusOut: true,
      validateInput: (v) => (v.trim() ? undefined : 'Type an IP address'),
    });
    if (!ip) return;
    try {
      const c = await vscode.window.withProgress(
        { location: vscode.ProgressLocation.Notification, title: `Looking for LanHub on ${ip.trim()}…` },
        () => chat.addByAddress(ip, port)
      );
      openChat(`d:${c.id}`);
    } catch (e) {
      void vscode.window.showErrorMessage((e as Error).message);
    }
  };

  const changeName = async () => {
    const name = await vscode.window.showInputBox({
      title: 'Change my name',
      prompt: 'Others see this name.',
      value: getName(),
      validateInput: (v) => (v.trim() ? undefined : 'Type a name'),
    });
    if (!name?.trim()) return;
    await state.update(NAME_KEY, cleanName(name));
    chat.setName(getName());
    update();
  };

  // ── PIN lock ──
  const validatePin = (v: string) => (isValidPin(v) ? undefined : 'Type exactly 4 digits');
  const askNewPin = async (title: string, step: number, total: number): Promise<string | undefined> => {
    const pin = await vscode.window.showInputBox({
      title: `${title} (${step}/${total})`,
      prompt: 'Choose a 4-digit PIN',
      password: true,
      ignoreFocusOut: true,
      validateInput: validatePin,
    });
    if (!pin) return undefined;
    const again = await vscode.window.showInputBox({
      title: `${title} (${step + 1}/${total})`,
      prompt: 'Type the same PIN again',
      password: true,
      ignoreFocusOut: true,
      validateInput: (v) => validatePin(v) ?? (v === pin ? undefined : 'The PINs are not the same'),
    });
    return again === pin ? pin : undefined;
  };
  const confirmCurrentPin = async (title: string, total: number): Promise<boolean> => {
    const current = await vscode.window.showInputBox({
      title: `${title} (1/${total})`,
      prompt: 'Your current PIN',
      password: true,
      ignoreFocusOut: true,
      validateInput: validatePin,
    });
    if (!current) return false;
    if (!(await lock.check(current))) {
      const wait = lock.waitMs();
      void vscode.window.showErrorMessage(
        wait > 0 ? `Too many wrong tries. Wait ${Math.ceil(wait / 1000)} seconds.` : 'Wrong PIN.'
      );
      return false;
    }
    return true;
  };
  const syncLockContext = () => {
    void vscode.commands.executeCommand('setContext', 'lanChess.pinEnabled', lock.isEnabled());
    void vscode.commands.executeCommand('setContext', 'lanChess.unlocked', unlocked());
  };
  const setPin = async () => {
    const pin = await askNewPin('Set PIN', 1, 2);
    if (!pin) return;
    await lock.setPin(pin);
    lastActive = Date.now();
    void vscode.window.showInformationMessage(
      'PIN lock is on. LanHub locks when VS Code starts, when you click 🔒, and after a few minutes away.'
    );
  };
  const changePin = async () => {
    if (!(await confirmCurrentPin('Change PIN', 3))) return;
    const pin = await askNewPin('Change PIN', 2, 3);
    if (pin) {
      await lock.setPin(pin);
      void vscode.window.showInformationMessage('PIN changed.');
    }
  };
  const removePin = async () => {
    if (!(await confirmCurrentPin('Remove PIN', 1))) return;
    await lock.removePin();
    void vscode.window.showInformationMessage('PIN lock is off.');
  };
  const lockNow = () => {
    if (!lock.isEnabled()) {
      void vscode.window.showInformationMessage('Set a PIN first: ⚙ → PIN lock → Set PIN.');
      return;
    }
    lock.lock();
  };
  const forgotPin = async () => {
    const ok = await vscode.window.showWarningMessage(
      'Forgot your PIN?',
      {
        modal: true,
        detail:
          'To keep your chats private, this deletes all your chat messages and shared files on this computer, and turns the PIN lock off. Your people and groups stay. You can set a new PIN afterwards.',
      },
      'Delete my chats and remove PIN'
    );
    if (ok !== 'Delete my chats and remove PIN') return;
    chat.wipeHistory();
    await media.wipe();
    await lock.removePin();
    openKey = undefined;
    zoneOpen = false;
    update();
  };
  // ── Media: videos in a floating card, YouTube and a small browser (from vscode-media) ──
  const media = setupMedia(context, dataDir, {
    isLocked: () => !unlocked(),
    openLock: () => view.reveal(),
    stream: {
      state: () => streaming.state(),
      start: (title) => streaming.start(title),
      stop: () => streaming.stop(),
      join: (id) => streaming.join(id),
      leave: () => streaming.leave(),
      setVolume: (v) => streaming.setVolume(v),
      onDidChange: (cb) => streaming.onDidChange(cb),
    },
  });
  context.subscriptions.push({ dispose: () => media.dispose() });

  lock.onDidChange(() => {
    syncLockContext();
    media.lockChanged(!unlocked(), autoLocking ? 'auto' : 'user');
    streaming.lockChanged(!unlocked(), autoLocking ? 'auto' : 'user');
    autoLocking = false;
    if (!unlocked()) {
      // Locked: close the open chat, so nothing shows behind the lock.
      hidden.close();
      hiddenTerm.close();
      termHost.closeAll('LanHub is locked. Type lanhub to unlock it with your PIN.');
      openKey = undefined;
      zoneOpen = false;
    }
    update();
  });
  syncLockContext();
  void vscode.commands.executeCommand('setContext', 'lanChess.plain', config().get<boolean>('zone.plain', true));

  // Auto-lock after some minutes away from VS Code (and the chat window).
  const autoLockTimer = setInterval(() => {
    if (vscode.window.state.focused || chatWindow.focused) lastActive = Date.now();
    const minutes = config().get<number>('autoLockMinutes', 5);
    if (lock.isEnabled() && unlocked() && minutes > 0 && Date.now() - lastActive > minutes * 60_000) {
      autoLocking = true; // Media then only hides its windows; the music goes on
      lock.lock();
    }
  }, 15_000);
  context.subscriptions.push({ dispose: () => clearInterval(autoLockTimer) });

  const settings = async () => {
    if (!unlocked()) return view.reveal(); // unlock first
    const mode = config().get<string>('notifications', 'whenHidden');
    const modeLabel: Record<string, string> = {
      whenHidden: 'When I am not looking at that chat',
      always: 'For every message',
      off: 'Off',
    };
    const pick = await vscode.window.showQuickPick(
      [
        { id: 'name', label: '$(account) Change my name', description: getName() },
        { id: 'notify', label: '$(bell) Notifications', description: modeLabel[mode] ?? mode },
        { id: 'pin', label: '$(lock) PIN lock', description: lock.isEnabled() ? 'on' : 'off' },
        { id: 'window', label: '$(multiple-windows) Separate window', description: chatWindow.isOpen ? 'open' : 'move it anywhere, see-through' },
        { id: 'ip', label: '$(plug) Add a person by IP address' },
        { id: 'clearAll', label: '$(trash) Delete all chats', description: 'all messages, on this computer' },
        { id: 'update', label: '$(sync) Check for updates', description: `you have ${myVersion}` },
        { id: 'all', label: '$(gear) All LanHub settings', description: 'port, auto-lock and more' },
      ],
      { title: 'LanHub: Profile & Settings' }
    );
    if (pick?.id === 'window') {
      const ws = winSettings();
      const wPick = await vscode.window.showQuickPick(
        [
          { id: 'open', label: chatWindow.isOpen ? '$(window) Show the window' : '$(link-external) Open in separate window' },
          { id: 'trans', label: '$(eye) Transparency', description: `${Math.round(ws.transparency * 100)}%` },
          { id: 'top', label: ws.onTop ? '$(pinned) Stay on top: on' : '$(pin) Stay on top: off', description: 'click to change' },
          ...(chatWindow.isOpen ? [{ id: 'dock', label: '$(close) Close the window (back to VS Code)' }] : []),
        ],
        { title: 'Separate window' }
      );
      if (wPick?.id === 'open') await popOut();
      else if (wPick?.id === 'dock') await windowCmd({ a: 'dock' });
      else if (wPick?.id === 'top') await windowCmd({ a: 'onTop', v: !ws.onTop });
      else if (wPick?.id === 'trans') {
        const levels = [0, 10, 20, 30, 40, 50, 60, 70, 80, 90];
        const t = await vscode.window.showQuickPick(
          levels.map((l) => ({ label: `${l}%`, description: l === 0 ? 'solid' : l >= 70 ? 'very see-through' : '', v: l })),
          { title: 'How see-through the window is' }
        );
        if (t) await windowCmd({ a: 'transparency', v: t.v / 100 });
      }
      return;
    }
    if (pick?.id === 'pin') {
      const pinPick = await vscode.window.showQuickPick(
        lock.isEnabled()
          ? [
              { id: 'lock', label: '$(lock) Lock now' },
              { id: 'change', label: '$(key) Change PIN' },
              { id: 'remove', label: '$(unlock) Remove PIN (turn the lock off)' },
            ]
          : [{ id: 'set', label: '$(lock) Set PIN', description: 'ask for a 4-digit PIN to open LanHub' }],
        { title: 'PIN lock' }
      );
      if (pinPick?.id === 'set') await setPin();
      else if (pinPick?.id === 'lock') lockNow();
      else if (pinPick?.id === 'change') await changePin();
      else if (pinPick?.id === 'remove') await removePin();
      return;
    }
    if (pick?.id === 'clearAll') {
      const ok = await vscode.window.showWarningMessage(
        'Delete all chats?',
        {
          modal: true,
          detail: 'All messages in all your chats are removed from your computer. Your people and groups stay. Others still have their messages.',
        },
        'Delete all chats'
      );
      if (ok === 'Delete all chats') {
        chat.clearAllChats();
        openKey = undefined;
        update();
      }
      return;
    }
    if (pick?.id === 'name') await changeName();
    else if (pick?.id === 'ip') await addByIp();
    else if (pick?.id === 'update') await checkUpdates(true);
    else if (pick?.id === 'notify') {
      const choice = await vscode.window.showQuickPick(
        Object.entries(modeLabel).map(([id, label]) => ({ id, label, description: id === mode ? 'now' : '' })),
        { title: 'Show a VS Code notification for new messages' }
      );
      if (choice) await config().update('notifications', choice.id, vscode.ConfigurationTarget.Global);
    } else if (pick?.id === 'all') {
      void vscode.commands.executeCommand('workbench.action.openSettings', '@ext:turbosoft.vscode-chess');
    }
  };

  const view = new ChatViewProvider({
    getState: viewState,
    isLocked: () => !unlocked(),
    unlock: async (pin) => {
      const r = await lock.unlock(pin);
      if (r.ok) {
        lastActive = Date.now();
        return undefined;
      }
      if (r.retryAfterMs > 0) return `Too many wrong tries. Wait ${Math.ceil(r.retryAfterMs / 1000)} seconds.`;
      return r.attemptsLeft !== undefined && r.attemptsLeft <= 2
        ? `Wrong PIN. ${r.attemptsLeft} ${r.attemptsLeft === 1 ? 'try' : 'tries'} left before a wait.`
        : 'Wrong PIN.';
    },
    forgotPin: () => void forgotPin(),
    windowCmd: (cmd) => void windowCmd(cmd),
    getWindowSettings: winSettings,
    onActivity: () => {
      lastActive = Date.now();
    },
    open: openChat,
    back: () => {
      openKey = undefined;
      update();
    },
    send: (text, replyTo) => {
      if (openKey) chat.sendText(openKey, text, replyTo);
    },
    shareFiles: () => void shareFiles(),
    saveFile: (mid) => void saveFile(mid),
    createGroup: (name, ids) => {
      if (!name.trim() || !ids.length) return;
      openChat(chat.createGroup(name, ids));
    },
    groupMenu: () => void chatMenu(),
    react: (mid, emoji) => {
      if (openKey) chat.react(openKey, mid, emoji);
    },
    edit: (mid, text) => {
      if (openKey && !chat.editMsg(openKey, mid, text)) {
        void vscode.window.showWarningMessage('This message cannot be edited.');
      }
    },
    remove: (mid) => void removeMsg(mid),
    typing: (on) => {
      if (openKey) chat.sendTyping(openKey, on);
    },
    copy: (mid) => {
      const m = openKey ? chat.messages(openKey).find((x) => x.mid === mid) : undefined;
      if (m?.text) {
        void vscode.env.clipboard.writeText(m.text);
        void vscode.window.setStatusBarMessage('$(check) Message copied', 2000);
      }
    },
    info: (mid) => void showInfo(mid),
    showZone,
    zoneAct: (act) => {
      if (act.a === 'create') chat.createRoom(act.side, act.game, Number(act.players) || 4);
      else void chat.zoneAct(act);
    },
    // Next time the panel opens, it shows the chats, never the board.
    onHidden: () => {
      zoneOpen = false;
    },
    openImage,
    sendData: (name, data) => void sendData(name, data),
    getImage: async (mid) => imageData(mid).catch(() => undefined),
    addByIp: () => void addByIp(),
    settings: () => void settings(),
    onSeen: update,
  });

  // ── Update from a colleague ──
  /** Versions we already asked about (or are installing) in this VS Code session. */
  const askedUpdate = new Set<string>();
  let updating = false;

  const installFrom = async (peer: { id: string; name: string; version: string }) => {
    if (updating) return;
    updating = true;
    const tmp = path.join(dataDir, `update-download-${Date.now()}.vsix`);
    try {
      await fs.promises.mkdir(dataDir, { recursive: true });
      let meta: { version: string; sig: string } | undefined;
      await withFileProgress(`Getting LanHub ${peer.version} from ${peer.name}`, async (report) => {
        meta = await chat.fetchUpdate(peer.id, tmp, report);
      });
      const data = await fs.promises.readFile(tmp);
      // Only a build signed by the LanHub developer, and newer than ours.
      if (!meta || !verifyUpdate(data, meta) || compareVersions(meta.version, myVersion) <= 0) {
        void vscode.window.showErrorMessage(
          `The update from ${peer.name} is not signed by the LanHub developer, so it was not installed.`
        );
        return;
      }
      // Keep it, so this computer can give it to others too.
      saveSharedUpdate(dataDir, data, meta);
      await vscode.commands.executeCommand('workbench.extensions.installExtension', vscode.Uri.file(tmp));
      const pick = await vscode.window.showInformationMessage(
        `LanHub ${meta.version} is installed. Reload VS Code to use it.`,
        'Reload now'
      );
      if (pick === 'Reload now') void vscode.commands.executeCommand('workbench.action.reloadWindow');
    } catch (e) {
      void vscode.window.showErrorMessage(`LanHub was not updated. ${(e as Error).message}`);
    } finally {
      updating = false;
      await fs.promises.rm(tmp, { force: true }).catch(() => undefined);
    }
  };

  const checkUpdates = async (askAlways: boolean) => {
    const offer = chat.updateOffers()[0];
    if (!offer) {
      if (askAlways) void vscode.window.showInformationMessage(`You have the newest LanHub (${myVersion}).`);
      return;
    }
    if (!askAlways && askedUpdate.has(offer.version)) return;
    askedUpdate.add(offer.version);
    const pick = await vscode.window.showInformationMessage(
      `${offer.name} has a newer LanHub (${offer.version}, you have ${myVersion}). Update now?`,
      'Update',
      'Later'
    );
    if (pick === 'Update') await installFrom(offer);
  };
  let updateCheckTimer: NodeJS.Timeout | undefined;
  const checkUpdatesSoon = () => {
    clearTimeout(updateCheckTimer);
    updateCheckTimer = setTimeout(() => void checkUpdates(false), 1500);
  };

  // Share the update this computer has (a signed copy), if it is not older than ours.
  const shared = loadSharedUpdate(dataDir);
  if (shared && compareVersions(shared.version, myVersion) >= 0) chat.setShare(shared);
  const sharedSetup = loadSharedSetupUpdate(dataDir);
  if (sharedSetup && compareVersions(sharedSetup.version, myVersion) >= 0) chat.setSetupShare(sharedSetup);

  chat.on('changed', update);
  chat.on('changed', checkUpdatesSoon);
  chat.on('reaction', (key, m, from, emoji) => {
    update();
    // Tell me when someone reacts to my message (like WhatsApp).
    if (!emoji || m.from !== chat.me.id || config().get<string>('notifications', 'whenHidden') === 'off') return;
    if (!unlocked()) return;
    if (looking() && openKey === key) return;
    const what = m.file ? m.file.name : m.text.length > 60 ? m.text.slice(0, 60) + '…' : m.text;
    void vscode.window
      .showInformationMessage(`${chat.nameOf(from)} reacted ${emoji} to: "${what}"`, 'Open chat')
      .then((pick) => pick && openChat(key));
  });
  // Someone sent a file or folder straight here (/send): say so, and offer to open the folder.
  chat.on('drop', (from, name, dir, files, bytes) => {
    const what = files > 1 ? `${name} (${files} files, ${humanSize(bytes)})` : `${name} (${humanSize(bytes)})`;
    const line = `${chat.nameOf(from)} sent ${what}  ·  saved in ${dir}`;
    hiddenTerm.notice(line);
    termHost.notice(line);
    if (!unlocked()) return;
    void vscode.window
      .showInformationMessage(`${chat.nameOf(from)} sent ${what}`, 'Show in folder')
      .then((pick) => pick && vscode.commands.executeCommand('revealFileInOS', vscode.Uri.file(dir)));
  });
  chat.on('message', (key, m, mine) => {
    update();
    if (!mine && !m.system) {
      void notify(key, m);
      if (taskbarOn() && !hiddenOpen() && !vscode.window.state.focused && !chatWindow.focused) taskbar.flash();
    }
  });

  context.subscriptions.push(
    vscode.window.registerWebviewViewProvider(ChatViewProvider.viewId, view),
    vscode.commands.registerCommand('lanChess.open', () => view.reveal()),
    vscode.commands.registerCommand('lanChess.openChat', (key: string) => openChat(key)),
    vscode.commands.registerCommand('lanChess.lock', () => lockNow()),
    // From the Zone list: open the Zone on a game, on my board, or join a room.
    vscode.commands.registerCommand('lanChess.zoneOpen', async (o?: { game?: string; board?: boolean; join?: string }) => {
      if (!unlocked()) return view.reveal();
      showZone(true);
      view.reveal();
      if (o?.join) {
        await chat.zoneAct({ a: 'join', id: o.join });
        setTimeout(() => view.zoneNav({ game: o.game, board: true }), 300);
      } else {
        setTimeout(() => view.zoneNav({ game: o?.game, board: !!o?.board }), 250);
      }
    }),
    vscode.commands.registerCommand('lanChess.popOut', () => popOut()),
    // Games without colours: one button to switch (before the eye).
    ...['lanChess.plainOn', 'lanChess.plainOff'].map((id) =>
      vscode.commands.registerCommand(id, async () => {
        await config().update('zone.plain', id === 'lanChess.plainOn', vscode.ConfigurationTarget.Global);
      })
    ),
    // Media's eye: listen from the cmd terminal (media mode), video card hidden, sidebar out of sight.
    vscode.commands.registerCommand('lanChess.mediaHide', async () => {
      if (!unlocked()) return view.reveal();
      media.text.control('hide');
      hiddenTerm.open(hiddenTerm.chatKey ?? openKey ?? chat.chats()[0]?.key, 'yt');
      await vscode.commands.executeCommand('workbench.view.explorer');
    }),
    vscode.commands.registerCommand('lanChess.hide', async () => {
      if (!unlocked()) return view.reveal();
      const asTab = config().get<string>('hide.style', 'terminal') === 'tab';
      const page = asTab ? hidden : hiddenTerm;
      if (page.isOpen && !openKey) return page.open(page.chatKey!);
      const key = openKey ?? page.chatKey ?? chat.chats()[0]?.key;
      if (!key) return void vscode.window.showInformationMessage('No chats yet.');
      chatWindow.close();
      openKey = undefined;
      zoneOpen = false;
      page.open(key);
      chat.markRead(key);
      // Put the Explorer back in the sidebar, so the chat list is out of sight.
      await vscode.commands.executeCommand('workbench.view.explorer');
      update();
    }),
    vscode.commands.registerCommand('lanChess.shareStart', () => shareStart()),
    vscode.commands.registerCommand('lanChess.shareStop', () => sharing.stop()),
    vscode.commands.registerCommand('lanChess.shareAsk', async (arg?: string | { id?: string }) => {
      if (!unlocked()) return view.reveal();
      let id = typeof arg === 'string' ? arg : arg?.id;
      if (!id) {
        const online = chat.contacts().filter((c) => c.online);
        if (!online.length) return void vscode.window.showInformationMessage('Nobody is online right now.');
        const pick = await vscode.window.showQuickPick(
          online.map((c) => ({ label: '$(person) ' + c.name, id: c.id })),
          { title: "Ask to see someone's screen", placeHolder: 'Who? They get a question and can say no.' }
        );
        id = pick?.id;
      }
      if (id) await sharing.askToSee(id);
    }),
    /** Send a file or whole folder straight to the people you pick; it lands in their LanHub folder. */
    vscode.commands.registerCommand('lanChess.sendTo', async (arg?: vscode.Uri | { id?: string }) => {
      if (!unlocked()) return view.reveal();
      // From the Explorer: a file or folder. From the People view: the person to send to.
      let src = arg instanceof vscode.Uri ? arg.fsPath : undefined;
      const toId = arg instanceof vscode.Uri ? undefined : arg?.id;
      if (!src) {
        const picked = await vscode.window.showOpenDialog({
          title: 'Send to a device',
          openLabel: 'Send',
          canSelectFiles: true,
          canSelectFolders: true,
          canSelectMany: false,
        });
        src = picked?.[0]?.fsPath;
      }
      if (!src) return;
      let look: Awaited<ReturnType<typeof ChatNode.look>>;
      try {
        look = await ChatNode.look(src);
      } catch (e) {
        return void vscode.window.showWarningMessage((e as Error).message);
      }
      const online = chat.contacts().filter((c) => c.online);
      if (!online.length) return void vscode.window.showInformationMessage('Nobody is online to send it to right now.');
      const what = look.folder ? `${look.name} — ${look.files.length} files, ${humanSize(look.bytes)}` : `${look.name} — ${humanSize(look.bytes)}`;
      const already = toId && online.find((c) => c.id === toId);
      const who = already
        ? [{ label: already.name, id: already.id }]
        : await vscode.window.showQuickPick(
            online.map((c) => ({ label: '$(person) ' + c.name, id: c.id })),
            { title: `Send ${what}`, placeHolder: 'Who gets it? It is saved in their LanHub folder.', canPickMany: true }
          );
      if (!who?.length) return;
      await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: `Sending ${look.name}`, cancellable: false }, async (progress) => {
        const failed: string[] = [];
        for (const target of who) {
          let last = 0;
          progress.report({ message: chat.nameOf(target.id) });
          try {
            await chat.dropTo(target.id, src!, (done, all) => {
              progress.report({ increment: ((done - last) / all) * (100 / who.length), message: `${chat.nameOf(target.id)} — ${humanSize(done)} of ${humanSize(all)}` });
              last = done;
            });
          } catch (e) {
            failed.push(`${chat.nameOf(target.id)}: ${(e as Error).message}`);
          }
        }
        const sent = who.length - failed.length;
        if (sent) void vscode.window.showInformationMessage(`Sent ${look.name} to ${sent} of ${who.length}.`);
        if (failed.length) void vscode.window.showWarningMessage(`Could not send to — ${failed.join('  ·  ')}`);
      });
    }),
    vscode.commands.registerCommand('lanChess.shareShow', () => sharing.showSender()),
    vscode.commands.registerCommand('lanChess.shareWatch', (id?: string) => {
      if (!unlocked()) return view.reveal();
      if (id) return sharing.watch(id);
      const list = sharing.shares();
      if (!list.length) return void vscode.window.showInformationMessage('Nobody is sharing their screen with you right now.');
      void vscode.window
        .showQuickPick(list.map((x) => ({ label: x.name, description: x.title, id: x.id })), { title: 'Watch a screen' })
        .then((p) => p && sharing.watch(p.id));
    }),
    vscode.commands.registerCommand('lanChess.zone', () => {
      if (!unlocked()) return view.reveal();
      if (zoneOpen && view.isVisible()) return showZone(false);
      showZone(true);
      view.reveal();
    }),
    vscode.commands.registerCommand('lanChess.newGroup', () => {
      if (!unlocked()) return view.reveal();
      showZone(false);
      view.reveal();
      setTimeout(() => view.showNewGroup(), 200);
    }),
    vscode.commands.registerCommand('lanChess.addByIp', () => (unlocked() ? addByIp() : view.reveal())),
    vscode.commands.registerCommand('lanChess.rename', () => (unlocked() ? changeName() : view.reveal())),
    vscode.commands.registerCommand('lanChess.settings', () => settings()),
    vscode.commands.registerCommand('lanChess.checkUpdates', () => checkUpdates(true)),
    { dispose: () => chat.stop() }
  );

  // "Seen" (read receipts), like WhatsApp; can be turned off.
  chat.readReceipts = config().get<boolean>('readReceipts', true);
  context.subscriptions.push(
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration('lanChess.readReceipts')) chat.readReceipts = config().get<boolean>('readReceipts', true);
    })
  );

  startError = await chat.start();
  if (startError && runningIn(dataDir) === 'lanhub') {
    // A lanhub window runs LanHub: ask it to hand over. It saves and lets go, then joins VS Code (it keeps working).
    if (await requestHandover(dataDir)) {
      for (let i = 0; i < 40 && startError; i++) {
        await new Promise((r) => setTimeout(r, 250));
        chat.reload(); // the chats it wrote meanwhile
        startError = await chat.start();
      }
    }
    if (startError) startError = 'LanHub is running in a lanhub window. Type /exit there, then Reload Window to chat here.';
  }
  if (!startError) await termHost.start('vscode');
  if (config().get<boolean>('lanhub', true)) installLanhub(context, dataDir, port, (s) => console.log(`LanHub: ${s}`));
  update();
}

export function deactivate() {
  node?.stop();
}
