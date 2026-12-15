import * as vscode from 'vscode';
import { randomBytes } from 'crypto';
import { LinkState, MAX_NAME, MAX_TEXT, SharedFile } from './chatLink';

export interface ChatLine {
  from: 'me' | 'them' | 'system';
  name: string;
  text: string;
  time: number;
  file?: SharedFile;
}

type FromView =
  | { type: 'ready' }
  | { type: 'host'; name: string }
  | { type: 'join'; name: string; ip: string; code: string }
  | { type: 'leave' }
  | { type: 'send'; text: string }
  | { type: 'copy'; text: string }
  | { type: 'shareFiles' }
  | { type: 'saveFile'; id: string };

export interface ChatViewDeps {
  getState: () => LinkState;
  getLines: () => ChatLine[];
  getName: () => string;
  getLastIp: () => string;
  host: (name: string) => void;
  join: (name: string, ip: string, code: string) => void;
  leave: () => void;
  send: (text: string) => void;
  copyInvite: (text: string) => void;
  /** Pick files and share them with the chat. */
  shareFiles: () => void;
  /** Save a file someone shared. */
  saveFile: (file: SharedFile) => void;
  /** The chat became visible: unread count can go back to 0. */
  onSeen: () => void;
}

/** Sidebar chat: Host / Join form, and the group chat with an invite bar. */
export class ChatViewProvider implements vscode.WebviewViewProvider {
  static readonly viewId = 'lanChess.chat';
  private view?: vscode.WebviewView;

  constructor(private readonly deps: ChatViewDeps) {
    vscode.window.onDidChangeWindowState((w) => {
      if (w.focused && this.view?.visible) this.clearUnread();
    });
  }

  resolveWebviewView(view: vscode.WebviewView) {
    this.view = view;
    view.webview.options = { enableScripts: true };
    view.webview.html = this.html();
    view.webview.onDidReceiveMessage((m: FromView) => this.onMessage(m));
    view.onDidChangeVisibility(() => {
      if (view.visible) this.clearUnread();
    });
    view.onDidDispose(() => (this.view = undefined));
    this.clearUnread();
  }

  isVisible(): boolean {
    return !!this.view?.visible;
  }

  private onMessage(m: FromView) {
    switch (m.type) {
      case 'ready':
        this.post({
          type: 'init',
          state: this.deps.getState(),
          lines: this.deps.getLines(),
          name: this.deps.getName(),
          lastIp: this.deps.getLastIp(),
        });
        break;
      case 'host':
        this.deps.host(String(m.name ?? ''));
        break;
      case 'join':
        this.deps.join(String(m.name ?? ''), String(m.ip ?? ''), String(m.code ?? ''));
        break;
      case 'leave':
        this.deps.leave();
        break;
      case 'send':
        this.deps.send(String(m.text ?? ''));
        break;
      case 'copy':
        this.deps.copyInvite(String(m.text ?? ''));
        break;
      case 'shareFiles':
        this.deps.shareFiles();
        break;
      case 'saveFile': {
        // Only files that are really in the chat.
        const line = this.deps.getLines().find((l) => l.file?.id === m.id);
        if (line?.file) this.deps.saveFile(line.file);
        break;
      }
    }
  }

  showState(state: LinkState) {
    this.post({ type: 'state', state });
  }

  addLine(line: ChatLine) {
    this.post({ type: 'line', line });
  }

  /** My name changed (from the settings menu). */
  setName(name: string) {
    this.post({ type: 'name', name });
  }

  /** Replace everything on screen with these lines. */
  showLines(lines: ChatLine[]) {
    this.post({ type: 'lines', lines });
  }

  clearLines() {
    this.post({ type: 'lines', lines: [] });
  }

  /** Short message at the top of the panel (errors, "not sent"). */
  notice(text: string) {
    this.post({ type: 'notice', text });
  }

  reveal() {
    void vscode.commands.executeCommand(`${ChatViewProvider.viewId}.focus`);
  }

  private clearUnread() {
    this.deps.onSeen();
  }

  private post(msg: unknown) {
    void this.view?.webview.postMessage(msg);
  }

  private html(): string {
    const nonce = randomBytes(16).toString('base64');
    const csp = `default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}';`;
    return /* html */ `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<style nonce="${nonce}">
  html, body { height: 100%; }
  body { margin: 0; padding: 0 12px; font-family: var(--vscode-font-family); font-size: var(--vscode-font-size);
         color: var(--vscode-foreground); display: flex; flex-direction: column; box-sizing: border-box; }
  .hidden { display: none !important; }
  h3 { font-size: 11px; text-transform: uppercase; letter-spacing: .04em; opacity: .8; margin: 16px 0 6px; font-weight: 600; }
  label { display: block; margin: 8px 0 3px; opacity: .85; }
  input, textarea { width: 100%; box-sizing: border-box; padding: 5px 6px; font: inherit;
         color: var(--vscode-input-foreground); background: var(--vscode-input-background);
         border: 1px solid var(--vscode-input-border, transparent); border-radius: 2px; }
  input:focus, textarea:focus { outline: 1px solid var(--vscode-focusBorder); outline-offset: -1px; }
  textarea:disabled { opacity: .5; }
  button { width: 100%; margin-top: 8px; padding: 6px; font: inherit; cursor: pointer; border: none; border-radius: 2px;
         color: var(--vscode-button-foreground); background: var(--vscode-button-background); }
  button:hover { background: var(--vscode-button-hoverBackground); }
  button:disabled { opacity: .5; cursor: default; }
  button.secondary { color: var(--vscode-button-secondaryForeground); background: var(--vscode-button-secondaryBackground); }
  button.secondary:hover { background: var(--vscode-button-secondaryHoverBackground); }
  button.small { width: auto; margin: 0; padding: 2px 8px; font-size: 12px; }
  .row { display: flex; gap: 6px; }
  .row > :first-child { flex: 3; } .row > :last-child { flex: 2; }
  .notice { margin: 10px 0 0; padding: 6px 8px; border-radius: 3px; background: var(--vscode-inputValidation-infoBackground);
         border: 1px solid var(--vscode-inputValidation-infoBorder); }
  .notice:empty { display: none; }
  .hint { opacity: .7; font-size: 12px; margin-top: 6px; line-height: 1.4; }

  /* Room */
  #room { flex: 1; display: flex; flex-direction: column; min-height: 0; padding-bottom: 10px; }
  #invite { margin-top: 10px; padding: 8px 10px; border-radius: 4px; background: var(--vscode-editorWidget-background);
         border: 1px solid var(--vscode-widget-border, transparent); }
  #invite .top { display: flex; align-items: center; justify-content: space-between; gap: 6px; }
  #invite .title { font-size: 11px; text-transform: uppercase; letter-spacing: .04em; opacity: .75; font-weight: 600; }
  #invite .vals { display: flex; flex-wrap: wrap; gap: 4px 14px; margin-top: 4px; user-select: text; }
  #invite .k { opacity: .65; font-size: 12px; margin-right: 4px; }
  #invite .v { font-family: var(--vscode-editor-font-family); font-size: 14px; font-weight: 600; }
  #people { margin: 8px 0 2px; display: flex; flex-wrap: wrap; gap: 4px; align-items: center; }
  #people .count { font-weight: 600; margin-right: 4px; }
  .chip { padding: 1px 8px; border-radius: 10px; font-size: 12px; background: var(--vscode-badge-background);
         color: var(--vscode-badge-foreground); }
  .chip.me { outline: 1px solid var(--vscode-focusBorder); }
  #offline { margin-top: 8px; padding: 5px 8px; border-radius: 3px; font-size: 12px;
         background: var(--vscode-inputValidation-warningBackground); border: 1px solid var(--vscode-inputValidation-warningBorder); }
  #lines { flex: 1; overflow-y: auto; min-height: 80px; display: flex; flex-direction: column; gap: 6px; padding: 8px 0 4px; }
  .msg { max-width: 85%; padding: 6px 9px; border-radius: 10px; white-space: pre-wrap; word-wrap: break-word; user-select: text; }
  .msg .meta { font-size: 11px; opacity: .75; margin-bottom: 2px; }
  .me { align-self: flex-end; color: var(--vscode-button-foreground); background: var(--vscode-button-background); border-bottom-right-radius: 3px; }
  .them { align-self: flex-start; background: var(--vscode-editorWidget-background);
         border: 1px solid var(--vscode-widget-border, transparent); border-bottom-left-radius: 3px; }
  .them .who { font-weight: 600; }
  .system { align-self: center; font-size: 12px; opacity: .7; text-align: center; }
  .c0 { color: var(--vscode-charts-blue); } .c1 { color: var(--vscode-charts-green); } .c2 { color: var(--vscode-charts-orange); }
  .c3 { color: var(--vscode-charts-purple); } .c4 { color: var(--vscode-charts-red); } .c5 { color: var(--vscode-charts-yellow); }
  #composer { display: flex; gap: 6px; align-items: flex-end; margin-top: 6px; }
  #text { resize: none; height: 54px; }
  #composer button { width: auto; margin: 0; padding: 6px 12px; }
  #composer #attachBtn { padding: 6px 9px; font-size: 15px; line-height: 1; }
  .file { display: flex; align-items: center; gap: 8px; margin-top: 2px; }
  .file .icon { font-size: 20px; }
  .file .fname { font-weight: 600; word-break: break-all; }
  .file .fsize { font-size: 11px; opacity: .75; }
  .file button { width: auto; margin: 0 0 0 auto; padding: 3px 10px; font-size: 12px; }
  .me .file button { color: var(--vscode-button-secondaryForeground); background: var(--vscode-button-secondaryBackground); }
</style>
</head>
<body>
  <div id="notice" class="notice"></div>

  <!-- Not in a chat -->
  <section id="idle" class="hidden">
    <label for="name">Your name</label>
    <input id="name" maxlength="${MAX_NAME}" placeholder="Shown to the others">

    <h3>Start a chat</h3>
    <button id="hostBtn">Host a chat</button>
    <div class="hint">You get an IP address and a code. Share them with anyone you want in the chat.</div>

    <h3>Join a chat</h3>
    <div class="row">
      <div><label for="ip">IP address</label><input id="ip" placeholder="192.168.1.20"></div>
      <div><label for="code">Code</label><input id="code" maxlength="4" inputmode="numeric" placeholder="1234"></div>
    </div>
    <button id="joinBtn">Join</button>
    <div class="hint">All computers must be on the same Wi-Fi or network.</div>
  </section>

  <!-- Connecting -->
  <section id="joining" class="hidden">
    <h3 id="joiningText">Connecting…</h3>
    <button id="cancelBtn" class="secondary">Cancel</button>
  </section>

  <!-- In a chat -->
  <section id="room" class="hidden">
    <div id="invite">
      <div class="top">
        <span class="title">Invite people</span>
        <button id="copyBtn" class="small secondary" title="Copy IP address and code">Copy</button>
      </div>
      <div class="vals">
        <span><span class="k">IP</span><span id="invIp" class="v"></span></span>
        <span><span class="k">Code</span><span id="invCode" class="v"></span></span>
      </div>
    </div>
    <div id="people"></div>
    <div id="offline" class="hidden">Connection lost. Reconnecting… Your chat is kept.</div>
    <div id="lines"></div>
    <div id="composer">
      <button id="attachBtn" class="secondary" title="Share a file (up to 25 MB)">📎</button>
      <textarea id="text" maxlength="${MAX_TEXT}" placeholder="Type a message… (Enter to send)"></textarea>
      <button id="sendBtn">Send</button>
    </div>
  </section>

<script nonce="${nonce}">
  const vscode = acquireVsCodeApi();
  const $ = (id) => document.getElementById(id);
  const sections = ['idle', 'joining', 'room'];
  let inviteText = '';

  function show(id) { for (const s of sections) $(s).classList.toggle('hidden', s !== id); }
  function setNotice(text) { $('notice').textContent = text || ''; }

  /** Same name, same color, on every computer. */
  function colorClass(name) {
    let h = 0;
    for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
    return 'c' + (h % 6);
  }

  function renderState(st) {
    if (st.kind === 'idle') { show('idle'); return; }
    if (st.kind === 'joining') { show('joining'); $('joiningText').textContent = 'Connecting to ' + st.host + '…'; return; }

    const wasHidden = $('room').classList.contains('hidden');
    show('room');
    if (wasHidden) setNotice('');

    // Invite bar
    const inv = st.invite;
    $('invite').classList.toggle('hidden', !inv);
    if (inv) {
      const ips = inv.addresses.length ? inv.addresses : ['(no network found)'];
      $('invIp').textContent = ips.join('  /  ');
      $('invCode').textContent = inv.code;
      inviteText = 'Join my LAN Chess chat in VS Code: IP ' + ips[0] + ', code ' + inv.code;
    }

    // People
    const people = $('people'); people.textContent = '';
    const count = document.createElement('span'); count.className = 'count';
    count.textContent = st.members.length + (st.members.length === 1 ? ' person' : ' people');
    people.appendChild(count);
    for (const m of st.members) {
      const c = document.createElement('span');
      c.className = 'chip' + (m.id === st.myId ? ' me' : '');
      c.textContent = m.name + (m.host ? ' (host)' : '') + (m.id === st.myId ? ' · you' : '');
      people.appendChild(c);
    }
    if (st.role === 'host' && st.members.length === 1 && !$('lines').children.length) {
      setNotice('Waiting for people to join. Share the IP address and code above.');
    } else if (st.members.length > 1 && $('notice').textContent.startsWith('Waiting for people')) {
      setNotice('');
    }

    // Online / reconnecting
    $('offline').classList.toggle('hidden', st.online);
    $('text').disabled = !st.online;
    $('sendBtn').disabled = !st.online;
    $('attachBtn').disabled = !st.online;
    if (wasHidden && st.online) $('text').focus();
  }

  function addLine(l) {
    const lines = $('lines');
    const atBottom = lines.scrollHeight - lines.scrollTop - lines.clientHeight < 40;
    const d = document.createElement('div');
    d.className = 'msg ' + l.from;
    if (l.from === 'system') { d.textContent = l.text; }
    else {
      const meta = document.createElement('div'); meta.className = 'meta';
      const t = new Date(l.time).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      if (l.from === 'me') meta.textContent = 'You · ' + t;
      else {
        const who = document.createElement('span'); who.className = 'who ' + colorClass(l.name); who.textContent = l.name;
        meta.append(who, ' · ' + t);
      }
      d.appendChild(meta);
      if (l.text) { const body = document.createElement('div'); body.textContent = l.text; d.appendChild(body); }
      if (l.file) d.appendChild(fileCard(l.file));
    }
    lines.appendChild(d);
    if (atBottom || l.from === 'me') lines.scrollTop = lines.scrollHeight;
  }

  function fileSize(b) {
    if (b < 1024) return b + ' B';
    if (b < 1024 * 1024) return Math.round(b / 1024) + ' KB';
    return (b / 1024 / 1024).toFixed(1) + ' MB';
  }

  function fileCard(f) {
    const card = document.createElement('div'); card.className = 'file';
    const icon = document.createElement('span'); icon.className = 'icon'; icon.textContent = '📄';
    const info = document.createElement('div');
    const name = document.createElement('div'); name.className = 'fname'; name.textContent = f.name;
    const size = document.createElement('div'); size.className = 'fsize'; size.textContent = fileSize(f.size);
    info.append(name, size);
    const save = document.createElement('button'); save.textContent = 'Save';
    save.title = 'Save this file on your computer';
    save.onclick = () => vscode.postMessage({ type: 'saveFile', id: f.id });
    card.append(icon, info, save);
    return card;
  }

  function setLines(list) {
    $('lines').textContent = '';
    for (const l of list) addLine(l);
    $('lines').scrollTop = $('lines').scrollHeight;
  }

  function myName() { return $('name').value.trim(); }

  $('hostBtn').onclick = () => { setNotice(''); vscode.postMessage({ type: 'host', name: myName() }); };
  $('joinBtn').onclick = () => {
    const ip = $('ip').value.trim(), code = $('code').value.trim();
    if (!ip) { setNotice('Type the IP address of the computer that is hosting.'); $('ip').focus(); return; }
    if (!/^\\d{4}$/.test(code)) { setNotice('Type the 4-digit code.'); $('code').focus(); return; }
    setNotice('');
    vscode.postMessage({ type: 'join', name: myName(), ip, code });
  };
  $('code').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('joinBtn').click(); });
  $('cancelBtn').onclick = () => vscode.postMessage({ type: 'leave' });
  $('copyBtn').onclick = () => { if (inviteText) vscode.postMessage({ type: 'copy', text: inviteText }); };

  function send() {
    const t = $('text').value.trim();
    if (!t || $('text').disabled) return;
    vscode.postMessage({ type: 'send', text: t });
    $('text').value = '';
  }
  $('sendBtn').onclick = send;
  $('attachBtn').onclick = () => vscode.postMessage({ type: 'shareFiles' });
  $('text').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); send(); }
  });

  window.addEventListener('message', (e) => {
    const m = e.data;
    if (m.type === 'init') {
      $('name').value = m.name || '';
      $('ip').value = m.lastIp || '';
      setLines(m.lines);
      renderState(m.state);
    } else if (m.type === 'state') {
      renderState(m.state);
    } else if (m.type === 'line') {
      addLine(m.line);
    } else if (m.type === 'lines') {
      setLines(m.lines);
    } else if (m.type === 'name') {
      $('name').value = m.name || '';
    } else if (m.type === 'notice') {
      setNotice(m.text);
    }
  });

  vscode.postMessage({ type: 'ready' });
</script>
</body>
</html>`;
  }
}
