import * as vscode from 'vscode';
import * as os from 'os';
import * as path from 'path';
import { ChatLink, ChatMessage, cleanName, LinkState, MAX_FILE, Session, SharedFile } from './chatLink';
import { ChatLine, ChatViewProvider } from './chatView';
import { PeopleView } from './peopleView';

const MAX_LINES = 300;
const NAME_KEY = 'lanChess.name';
const LAST_IP_KEY = 'lanChess.lastIp';
/** Saved chats, so they come back after VS Code restarts. One per role. */
const SAVED_KEY = { host: 'lanChess.hostSession', guest: 'lanChess.guestSession' } as const;

interface Saved {
  session: Session;
  lines: ChatLine[];
}

let link: ChatLink | undefined;
let flushSave: (() => Thenable<void>) | undefined;

export function fileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

export function activate(context: vscode.ExtensionContext) {
  // Files shared while hosting are kept here until the chat ends.
  link = new ChatLink(path.join(context.globalStorageUri.fsPath, 'files'));
  const chat = link;
  const state = context.globalState;
  let lines: ChatLine[] = [];
  /** Role of the chat we are in (kept after it closes, to know which saved chat to delete). */
  let role: 'host' | 'guest' | undefined;
  let unread = 0;

  const config = () => vscode.workspace.getConfiguration('lanChess');
  const port = () => config().get<number>('port', 47800);
  const getName = () => state.get<string>(NAME_KEY) || cleanName(os.userInfo().username);
  const saveName = async (name: string) => {
    if (name.trim()) await state.update(NAME_KEY, cleanName(name));
  };

  // ── Saving the chat ──
  let saveTimer: NodeJS.Timeout | undefined;
  const saveNow = (): Thenable<void> => {
    clearTimeout(saveTimer);
    saveTimer = undefined;
    const session = chat.session();
    if (!session) return Promise.resolve();
    const saved: Saved = { session, lines: lines.slice(-MAX_LINES) };
    return state.update(SAVED_KEY[session.role], saved);
  };
  const saveSoon = () => {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => void saveNow(), 500);
  };
  flushSave = saveNow;

  // ── Status bar ──
  const status = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 50);
  status.command = 'lanChess.open';
  context.subscriptions.push(status);
  const people = new PeopleView();
  context.subscriptions.push(people);

  const updateStatus = () => {
    people.setUnread(unread);
    const s = chat.state;
    if (s.kind !== 'room') {
      status.hide();
      return;
    }
    const count = s.members.length;
    const icon = s.online ? '$(comment-discussion)' : '$(sync~spin)';
    status.text = `${icon} ${count}` + (unread ? ` · ${unread} new` : '');
    status.tooltip = s.online
      ? `LAN Chess chat: ${count} ${count === 1 ? 'person' : 'people'}. Click to open.`
      : 'LAN Chess chat: reconnecting…';
    status.show();
  };

  const addLine = (line: ChatLine) => {
    lines.push(line);
    if (lines.length > MAX_LINES) lines = lines.slice(-MAX_LINES);
    view.addLine(line);
    saveSoon();
  };

  /** A new chat starts with an empty screen. */
  const resetLines = () => {
    lines = [];
    view.clearLines();
  };

  const changeName = async () => {
    const name = await vscode.window.showInputBox({
      title: 'Change my name',
      prompt: 'Others in the chat see this name.',
      value: getName(),
      validateInput: (v) => (v.trim() ? undefined : 'Type a name'),
    });
    if (!name?.trim()) return;
    await saveName(name);
    chat.rename(getName());
    view.setName(getName());
  };

  const host = async (name: string) => {
    await saveName(name);
    resetLines();
    await chat.host(port(), getName());
  };

  const join = async (name: string, ip: string, code: string) => {
    await saveName(name);
    await state.update(LAST_IP_KEY, ip.trim());
    resetLines();
    await chat.join(ip, port(), code, getName());
  };

  const leave = async () => {
    const s = chat.state;
    if (s.kind === 'room' && s.role === 'host' && s.members.length > 1) {
      const ok = await vscode.window.showWarningMessage(
        'End the chat for everyone?',
        { modal: true, detail: 'You are the host. When you leave, the chat closes for all people in it.' },
        'End chat'
      );
      if (ok !== 'End chat') return;
    }
    chat.leave();
  };

  // ── Notifications ──
  const notify = async (m: ChatMessage) => {
    const mode = config().get<string>('notifications', 'whenHidden');
    if (mode === 'off') return;
    if (mode === 'whenHidden' && view.isVisible() && vscode.window.state.focused) return;
    if (m.file) {
      const pick = await vscode.window.showInformationMessage(
        `📄 ${m.name} shared a file: ${m.file.name} (${fileSize(m.file.size)})`,
        'Save',
        'Open chat'
      );
      if (pick === 'Save') void saveFile(m.file);
      else if (pick === 'Open chat') view.reveal();
      return;
    }
    const text = m.text.length > 200 ? m.text.slice(0, 200) + '…' : m.text;
    const pick = await vscode.window.showInformationMessage(`💬 ${m.name}: ${text}`, 'Reply', 'Open chat');
    if (pick === 'Open chat') view.reveal();
    else if (pick === 'Reply') {
      const reply = await vscode.window.showInputBox({
        title: `Reply in LAN Chess chat`,
        prompt: `${m.name}: ${text}`,
        placeHolder: 'Type a message and press Enter',
      });
      if (reply?.trim() && !chat.send(reply)) {
        void vscode.window.showWarningMessage('Not connected right now, so the message was not sent.');
      }
    }
  };

  // ── Files ──
  /** Runs a file transfer with a progress bar in a VS Code notification. */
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
    const s = chat.state;
    if (s.kind !== 'room' || !s.online) {
      view.notice('Not connected right now, so you cannot share a file.');
      return;
    }
    const picked = await vscode.window.showOpenDialog({
      title: 'Share files with the chat (up to 25 MB each)',
      openLabel: 'Share',
      canSelectMany: true,
    });
    for (const uri of picked ?? []) {
      const name = path.basename(uri.fsPath);
      try {
        const size = (await vscode.workspace.fs.stat(uri)).size;
        if (size > MAX_FILE) throw new Error(`It is ${fileSize(size)}; the limit is 25 MB.`);
        await withFileProgress(`Sharing ${name}`, (report) => chat.sendFile(uri.fsPath, report));
      } catch (e) {
        void vscode.window.showErrorMessage(`${name} was not shared. ${(e as Error).message}`);
      }
    }
  };

  const saveFile = async (file: SharedFile) => {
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

  const view = new ChatViewProvider({
    shareFiles: () => void shareFiles(),
    saveFile: (file) => void saveFile(file),
    getState: () => chat.state,
    getLines: () => lines,
    getName,
    getLastIp: () => state.get<string>(LAST_IP_KEY) ?? '',
    host: (name) => void host(name),
    join: (name, ip, code) => void join(name, ip, code),
    leave: () => void leave(),
    send: (text) => {
      if (!chat.send(text)) view.notice('Not connected right now, so the message was not sent.');
    },
    copyInvite: (text) => {
      void vscode.env.clipboard.writeText(text);
      void vscode.window.setStatusBarMessage('$(check) Copied. Paste it to the people you want to invite.', 3000);
    },
    onSeen: () => {
      unread = 0;
      updateStatus();
    },
  });

  chat.on('state', (s: LinkState) => {
    void vscode.commands.executeCommand('setContext', 'lanChess.active', s.kind !== 'idle');
    if (s.kind === 'room') {
      role = s.role;
      saveSoon();
    }
    view.showState(s);
    people.setState(s);
    updateStatus();
  });
  chat.on('message', (m, mine) => {
    addLine({ from: mine ? 'me' : 'them', name: m.name, text: m.text, time: m.time, file: m.file });
    if (mine) return;
    if (!view.isVisible() || !vscode.window.state.focused) {
      unread++;
      updateStatus();
    }
    void notify(m);
  });
  chat.on('notice', (text) => {
    if (chat.state.kind === 'room') addLine({ from: 'system', name: '', text, time: Date.now() });
    else view.notice(text);
  });
  chat.on('closed', (forget) => {
    clearTimeout(saveTimer);
    if (forget && role) void state.update(SAVED_KEY[role], undefined);
    if (!forget) resetLines(); // another window has this chat
    role = undefined;
    unread = 0;
    updateStatus();
  });

  context.subscriptions.push(
    vscode.window.registerWebviewViewProvider(ChatViewProvider.viewId, view),
    vscode.commands.registerCommand('lanChess.open', () => view.reveal()),
    vscode.commands.registerCommand('lanChess.host', async () => {
      view.reveal();
      await host(getName());
    }),
    vscode.commands.registerCommand('lanChess.join', async () => {
      const ip = await vscode.window.showInputBox({
        title: 'Join a chat (1/2)',
        prompt: 'IP address of the computer that is hosting',
        placeHolder: '192.168.1.20',
        value: state.get<string>(LAST_IP_KEY) ?? '',
        ignoreFocusOut: true,
        validateInput: (v) => (v.trim() ? undefined : 'Type an IP address'),
      });
      if (!ip) return;
      const code = await vscode.window.showInputBox({
        title: 'Join a chat (2/2)',
        prompt: 'The 4-digit code',
        placeHolder: '1234',
        ignoreFocusOut: true,
        validateInput: (v) => (/^\d{4}$/.test(v.trim()) ? undefined : 'Type the 4-digit code'),
      });
      if (!code) return;
      view.reveal();
      await join(getName(), ip, code);
    }),
    vscode.commands.registerCommand('lanChess.leave', () => leave()),
    vscode.commands.registerCommand('lanChess.rename', () => changeName()),
    vscode.commands.registerCommand('lanChess.settings', async () => {
      const mode = config().get<string>('notifications', 'whenHidden');
      const modeLabel: Record<string, string> = {
        whenHidden: 'When the chat is closed',
        always: 'For every message',
        off: 'Off',
      };
      const pick = await vscode.window.showQuickPick(
        [
          { id: 'name', label: '$(account) Change my name', description: getName() },
          { id: 'notify', label: '$(bell) Notifications', description: modeLabel[mode] ?? mode },
          { id: 'all', label: '$(gear) All LAN Chess settings', description: 'port and more' },
        ],
        { title: 'LAN Chess: Profile & Settings', placeHolder: 'Choose what to change' }
      );
      if (pick?.id === 'name') await changeName();
      else if (pick?.id === 'notify') {
        const choice = await vscode.window.showQuickPick(
          Object.entries(modeLabel).map(([id, label]) => ({ id, label, picked: id === mode, description: id === mode ? 'now' : '' })),
          { title: 'Show a VS Code notification for new messages' }
        );
        if (choice) await config().update('notifications', choice.id, vscode.ConfigurationTarget.Global);
      } else if (pick?.id === 'all') {
        void vscode.commands.executeCommand('workbench.action.openSettings', '@ext:turbosoft.vscode-chess');
      }
    })
  );

  // ── Come back to the chat we were in before VS Code closed ──
  void (async () => {
    const savedHost = state.get<Saved>(SAVED_KEY.host);
    if (savedHost?.session.role === 'host') {
      lines = savedHost.lines ?? [];
      role = 'host';
      if (await chat.host(port(), getName(), savedHost.session)) {
        view.showLines(lines);
        return;
      }
      lines = [];
    }
    const savedGuest = state.get<Saved>(SAVED_KEY.guest);
    if (savedGuest?.session.role === 'guest' && chat.state.kind === 'idle') {
      const s = savedGuest.session;
      lines = savedGuest.lines ?? [];
      role = 'guest';
      view.showLines(lines);
      void chat.join(s.host, s.port, s.code, getName(), s);
    }
  })();
}

export async function deactivate() {
  // Save, then drop the connection without saying goodbye,
  // so the others wait and we come back after the restart.
  await flushSave?.();
  link?.shutdown();
}
