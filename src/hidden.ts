import * as vscode from 'vscode';
import { ChatNode, Msg } from './node';

/**
 * "Hide": the chat as an editor tab that looks like a plain code file, so people
 * walking past see only text lines:
 *
 *    1  bhushan : hi kud ahe sgle
 *    2  vinayak : ith ahe
 *    3  you : challo
 *    4  you : |            ← type here, Enter sends
 *
 * Commands typed on the last line: /chats, /open <number or name>, /show, /help.
 */
export class HiddenChat {
  private panel?: vscode.WebviewPanel;
  private key?: string;
  private typingSent = 0;

  constructor(
    private readonly chat: ChatNode,
    private readonly extensionUri: vscode.Uri,
    private readonly hooks: {
      /** The tab name, e.g. "notes.txt". */
      title: () => string;
      /** Back to the normal chat (closes this tab). */
      show: (key?: string) => void;
      /** /cmd: move to the cmd terminal (closes this tab). */
      toCmd: (key?: string) => void;
    }
  ) {}

  get isOpen() {
    return !!this.panel;
  }
  get chatKey() {
    return this.key;
  }
  /** Is this tab in front of the user right now? */
  get looking() {
    return !!this.panel?.visible && !!this.panel.active && vscode.window.state.focused;
  }

  open(key: string) {
    this.key = key;
    if (this.panel) {
      this.panel.title = this.hooks.title();
      this.panel.reveal(undefined, false);
      this.refresh();
      return;
    }
    const panel = vscode.window.createWebviewPanel(
      'lanChess.hidden',
      this.hooks.title(),
      { viewColumn: vscode.ViewColumn.Active, preserveFocus: false },
      { enableScripts: true, retainContextWhenHidden: true, localResourceRoots: [] }
    );
    panel.iconPath = vscode.Uri.joinPath(this.extensionUri, 'media', 'file.svg');
    panel.webview.html = this.html();
    panel.webview.onDidReceiveMessage((m: { type?: string; text?: unknown }) => this.onMessage(m));
    panel.onDidDispose(() => {
      if (this.panel === panel) this.panel = undefined;
      if (this.key) this.chat.sendTyping(this.key, false);
    });
    this.panel = panel;
  }

  close() {
    this.panel?.dispose();
    this.panel = undefined;
  }

  setTitle(t: string) {
    if (this.panel) this.panel.title = t;
  }

  /** Send the lines again (after any change in the chats). */
  refresh(extra: string[] = []) {
    if (!this.panel || !this.key) return;
    const summary = this.chat.summary(this.key);
    if (!summary) {
      this.post({ lines: [{ k: 'c', t: '// this chat is gone. Type /chats' }] });
      return;
    }
    const me = this.chat.me.id;
    const lines: { k: string; who?: string; t: string }[] = [];
    for (const m of this.chat.messages(this.key).slice(-300)) lines.push(...this.lineOf(m, me));
    if (summary.typing?.length) lines.push({ k: 'c', t: `// ${summary.typing.join(', ')} typing…` });
    const elsewhere = this.chat.chats().filter((c) => c.key !== this.key).reduce((n, c) => n + c.unread, 0);
    if (elsewhere) lines.push({ k: 'c', t: `// +${elsewhere} new in other chats (/chats)` });
    for (const e of extra) lines.push({ k: 'c', t: e });
    this.post({ lines });
  }

  private lineOf(m: Msg, me: string): { k: string; who?: string; t: string }[] {
    if (m.system) return [{ k: 'c', t: `// ${m.text}` }];
    const who = m.from === me ? 'you' : m.fromName;
    let text = m.deleted ? '(deleted)' : m.file ? `[file] ${m.file.name}` + (m.text ? ` ${m.text}` : '') : m.text;
    if (m.edited && !m.deleted) text += '  // edited';
    const parts = text.split('\n');
    // Long messages: following lines line up after "name : ".
    return parts.map((t, i) => (i === 0 ? { k: 'm', who, t } : { k: 'm', who: ' '.repeat(who.length), t }));
  }

  private post(m: unknown) {
    void this.panel?.webview.postMessage(m);
  }

  private onMessage(m: { type?: string; text?: unknown }) {
    if (!this.key) return;
    if (m.type === 'typing') {
      if (Date.now() - this.typingSent > 3000) {
        this.typingSent = Date.now();
        this.chat.sendTyping(this.key, true);
      }
      return;
    }
    if (m.type !== 'send' || typeof m.text !== 'string') return;
    const text = m.text.trim();
    if (!text) return;
    if (text.startsWith('/') && this.command(text)) return;
    this.typingSent = 0;
    this.chat.sendTyping(this.key, false);
    this.chat.sendText(this.key, text);
  }

  /** Commands on the "you :" line. True if it was one. */
  private command(text: string): boolean {
    const [cmd, ...rest] = text.slice(1).split(/\s+/);
    const arg = rest.join(' ').toLowerCase();
    const list = this.chat.chats();
    switch (cmd.toLowerCase()) {
      case 'help':
        this.refresh(['// /chats  list chats', '// /open 2  or  /open bhushan  switch chat', '// /cmd  move to the cmd terminal (YouTube is there)', '// /show  back to the normal chat']);
        return true;
      case 'chats':
        this.refresh(
          list.map((c, i) => `// ${i + 1}. ${c.title}${c.unread ? `  (${c.unread} new)` : ''}${c.key === this.key ? '  <- here' : ''}`)
        );
        return true;
      case 'open': {
        const n = Number(arg);
        const c = Number.isInteger(n) && n >= 1 ? list[n - 1] : list.find((x) => x.title.toLowerCase().startsWith(arg));
        if (!c || !arg) {
          this.refresh(['// not found. Type /chats']);
          return true;
        }
        this.key = c.key;
        this.chat.markRead(c.key);
        this.refresh();
        return true;
      }
      case 'show':
        this.hooks.show(this.key);
        return true;
      case 'cmd':
        this.hooks.toCmd(this.key);
        return true;
    }
    return false;
  }

  private html(): string {
    const nonce = Math.random().toString(36).slice(2) + Date.now().toString(36);
    return `<!DOCTYPE html>
<html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}';">
<style>
  html, body { margin: 0; height: 100%; }
  body { background: var(--vscode-editor-background); color: var(--vscode-editor-foreground);
         font-family: var(--vscode-editor-font-family); font-size: var(--vscode-editor-font-size);
         font-weight: var(--vscode-editor-font-weight); overflow-y: auto; cursor: text; }
  #code { padding: 0 0 40vh; }
  .l { display: flex; line-height: 1.45; white-space: pre-wrap; word-break: break-word; min-height: 1.45em; }
  .n { flex: none; width: 4.2em; padding-right: 1.6em; text-align: right; box-sizing: content-box;
       color: var(--vscode-editorLineNumber-foreground); user-select: none; }
  .t { flex: 1; min-width: 0; padding-right: 1em; }
  .who { color: var(--vscode-debugTokenExpression-name, var(--vscode-editor-foreground)); }
  .c { color: var(--vscode-descriptionForeground); opacity: .8; }
  .l.cur { background: var(--vscode-editor-lineHighlightBackground);
           outline: 1px solid var(--vscode-editor-lineHighlightBorder, transparent); outline-offset: -1px; }
  .l.cur .n { color: var(--vscode-editorLineNumber-activeForeground); }
  #in { font: inherit; color: inherit; background: transparent; border: 0; outline: 0; padding: 0; margin: 0;
        width: 100%; resize: none; line-height: 1.45; caret-color: var(--vscode-editorCursor-foreground); overflow: hidden; }
  .row { display: flex; flex: 1; min-width: 0; }
  .row .who, .row .sep { flex: none; white-space: pre; }
  .row #in { flex: 1; min-width: 2em; }
</style></head>
<body>
<div id="code"></div>
<script nonce="${nonce}">
  const vscode = acquireVsCodeApi();
  const code = document.getElementById('code');
  let input, last = '';
  function line(n, cls) {
    const d = document.createElement('div'); d.className = 'l' + (cls ? ' ' + cls : '');
    const g = document.createElement('span'); g.className = 'n'; g.textContent = n;
    d.appendChild(g); return d;
  }
  function render(lines) {
    const j = JSON.stringify(lines);
    if (input && j === last) return; // nothing new: keep the cursor where it is
    const hadFocus = !input || document.activeElement === input;
    const keep = input ? input.value : '';
    const atEnd = window.innerHeight + window.scrollY >= document.body.scrollHeight - 40;
    code.textContent = '';
    let n = 0;
    for (const x of lines) {
      const d = line(++n);
      const t = document.createElement('span'); t.className = 't';
      if (x.k === 'c') { t.className += ' c'; t.textContent = x.t; }
      else {
        const w = document.createElement('span'); w.className = 'who'; w.textContent = x.who;
        t.append(w, document.createTextNode(' : ' + x.t));
      }
      d.appendChild(t); code.appendChild(d);
    }
    const d = line(++n, 'cur');
    const row = document.createElement('span'); row.className = 't row';
    const w = document.createElement('span'); w.className = 'who'; w.textContent = 'you';
    const sep = document.createElement('span'); sep.className = 'sep'; sep.textContent = ' : ';
    input = document.createElement('textarea'); input.id = 'in'; input.rows = 1; input.spellcheck = false;
    input.value = keep;
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        const text = input.value;
        if (text.trim()) { vscode.postMessage({ type: 'send', text }); input.value = ''; grow(); }
      }
    });
    input.addEventListener('input', () => { grow(); if (input.value) vscode.postMessage({ type: 'typing' }); });
    row.append(w, sep, input); d.appendChild(row); code.appendChild(d);
    grow();
    last = j;
    if (atEnd || lines.length) window.scrollTo(0, document.body.scrollHeight);
    if (hadFocus) input.focus();
  }
  function grow() { input.style.height = 'auto'; input.style.height = input.scrollHeight + 'px'; }
  document.body.addEventListener('mouseup', () => { if (!getSelection().toString()) input && input.focus(); });
  window.addEventListener('message', (e) => { if (e.data && Array.isArray(e.data.lines)) render(e.data.lines); });
  render([]);
</script>
</body></html>`;
  }
}
