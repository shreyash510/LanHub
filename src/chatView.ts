import * as vscode from 'vscode';
import { randomBytes } from 'crypto';
import { ChatSummary, MAX_NAME, MAX_TEXT, Msg } from './node';
import { ZoneAction, ZoneState } from './zone';
import { ZONE_CSS, ZONE_HTML, ZONE_JS } from './zoneUi';

/** Everything the panel shows. Sent again whenever something changes. */
export interface ViewState {
  me: { id: string; name: string };
  myIps: string[];
  error?: string;
  chats: ChatSummary[];
  /** The chat that is open, if any. */
  open?: {
    summary: ChatSummary;
    /** `image`: an image that can be shown (true = it is on this computer). */
    msgs: (Msg & { image?: boolean })[];
    /** Names of people who reacted. */
    names: Record<string, string>;
  };
  /** `open`: the Zone screen is showing. `dot`: something new there. */
  zone: ZoneState & { open: boolean; dot: boolean };
  /** Set when LAN Chess is locked: only the PIN screen shows. */
  lock?: { waitMs: number };
  /** Sidebar only: the chat is open in its own window. */
  floating?: boolean;
  /** Games without colours (only the theme's shades; shapes and patterns instead). */
  plain?: boolean;
  /** Window only: its settings, for the window bar. */
  win?: { transparency: number; onTop: boolean };
}

/** Commands from the window bar (or the sidebar note). */
export type WindowCmd =
  | { a: 'transparency'; v: number }
  | { a: 'onTop'; v: boolean }
  | { a: 'dock' }
  | { a: 'show' }
  | { a: 'popout' };

/** Where else the chat page is shown (the separate window). */
export interface ChatTarget {
  post(msg: unknown): void;
}

type FromView =
  | { type: 'ready' }
  | { type: 'open'; key: string }
  | { type: 'back' }
  | { type: 'send'; text: string; replyTo?: string }
  | { type: 'shareFiles' }
  | { type: 'saveFile'; mid: string }
  | { type: 'createGroup'; name: string; ids: string[] }
  | { type: 'groupMenu' }
  | { type: 'addByIp' }
  | { type: 'settings' }
  | { type: 'react'; mid: string; emoji: string }
  | { type: 'openImage'; mid: string }
  | { type: 'sendData'; name: string; data: string }
  | { type: 'getImage'; mid: string }
  | { type: 'edit'; mid: string; text: string }
  | { type: 'remove'; mid: string }
  | { type: 'copy'; mid: string }
  | { type: 'typing'; on: boolean }
  | { type: 'info'; mid: string }
  | { type: 'zone'; open: boolean }
  | { type: 'zoneAct'; act: ZoneAction }
  | { type: 'unlock'; pin: string }
  | { type: 'forgotPin' }
  | { type: 'windowCmd'; cmd: WindowCmd };

/** What the panel may still ask for while LAN Chess is locked. */
const ALLOWED_WHILE_LOCKED = new Set(['ready', 'unlock', 'forgotPin', 'windowCmd']);

export interface ChatViewDeps {
  getState: () => ViewState;
  isLocked: () => boolean;
  /** Try a PIN: undefined if it opened, else a message to show. */
  unlock: (pin: string) => Promise<string | undefined>;
  forgotPin: () => void;
  /** The user did something in the panel (for auto-lock). */
  onActivity: () => void;
  /** Window bar: transparency, on top, back to VS Code; sidebar note: show / bring back. */
  windowCmd: (cmd: WindowCmd) => void;
  getWindowSettings: () => { transparency: number; onTop: boolean };
  open: (key: string) => void;
  back: () => void;
  send: (text: string, replyTo?: string) => void;
  shareFiles: () => void;
  saveFile: (mid: string) => void;
  createGroup: (name: string, ids: string[]) => void;
  groupMenu: () => void;
  addByIp: () => void;
  settings: () => void;
  react: (mid: string, emoji: string) => void;
  openImage: (mid: string) => void;
  /** A pasted image or file (base64). */
  sendData: (name: string, data: string) => void;
  getImage: (mid: string) => Promise<{ fid: string; url: string } | undefined>;
  edit: (mid: string, text: string) => void;
  remove: (mid: string) => void;
  copy: (mid: string) => void;
  /** I started (on) or stopped typing in the open chat. */
  typing: (on: boolean) => void;
  info: (mid: string) => void;
  /** Show or close the Zone screen. */
  showZone: (open: boolean) => void;
  zoneAct: (act: ZoneAction) => void;
  /** The panel was hidden. */
  onHidden: () => void;
  /** The panel became visible (or VS Code got focus while it is visible). */
  onSeen: () => void;
}

/** The sidebar panel: chats list → chat, like WhatsApp. */
export class ChatViewProvider implements vscode.WebviewViewProvider {
  static readonly viewId = 'lanChess.chat';
  private view?: vscode.WebviewView;

  constructor(private readonly deps: ChatViewDeps) {
    vscode.window.onDidChangeWindowState((w) => {
      if (w.focused && this.view?.visible) this.deps.onSeen();
    });
  }

  resolveWebviewView(view: vscode.WebviewView) {
    this.view = view;
    view.webview.options = { enableScripts: true };
    view.webview.html = this.html();
    view.webview.onDidReceiveMessage((m: FromView) => this.onMessage(m));
    view.onDidChangeVisibility(() => {
      if (view.visible) this.deps.onSeen();
      else this.deps.onHidden();
    });
    view.onDidDispose(() => (this.view = undefined));
  }

  isVisible(): boolean {
    return !!this.view?.visible;
  }

  /** The separate window, while it is open. */
  private window?: ChatTarget;

  /** Show the chat in the separate window too (undefined = window closed). */
  attachWindow(target: ChatTarget | undefined) {
    this.window = target;
    this.update();
  }

  /** A message from the separate window's page (same as from the panel). */
  receive(m: unknown) {
    if (m && typeof m === 'object' && typeof (m as FromView).type === 'string') this.onMessage(m as FromView);
  }

  /** Send to the panel and the window. */
  private post(msg: unknown) {
    void this.view?.webview.postMessage(msg);
    this.window?.post(msg);
  }

  /** Send the latest state to the panel (and the window). */
  update() {
    const state = this.deps.getState();
    void this.view?.webview.postMessage({ type: 'state', state: { ...state, floating: !!this.window } });
    this.window?.post({ type: 'state', state: { ...state, win: this.deps.getWindowSettings() } });
  }

  /** Zone screen: pick a game, or open my board. */
  zoneNav(nav: { game?: string; board?: boolean }) {
    this.post({ type: 'zoneNav', ...nav });
  }

  /** Show the New group screen. */
  showNewGroup() {
    this.post({ type: 'newGroup' });
  }

  /** The page for the separate window: the same page, with VS Code's colours added. */
  windowHtml(theme: { css: string; bodyClass: string }): string {
    return this.html(theme);
  }

  reveal() {
    void vscode.commands.executeCommand(`${ChatViewProvider.viewId}.focus`);
  }

  private onMessage(m: FromView) {
    // Locked: ignore everything but the PIN screen.
    if (this.deps.isLocked() && !ALLOWED_WHILE_LOCKED.has(m.type)) return;
    if (m.type !== 'ready') this.deps.onActivity();
    switch (m.type) {
      case 'ready':
        this.update();
        break;
      case 'unlock':
        void this.deps.unlock(String(m.pin ?? '')).then((error) => {
          this.post({ type: 'unlockResult', error });
          this.update();
        });
        break;
      case 'windowCmd':
        if (m.cmd && typeof m.cmd === 'object') this.deps.windowCmd(m.cmd);
        break;
      case 'forgotPin':
        this.deps.forgotPin();
        break;
      case 'open':
        this.deps.open(String(m.key));
        break;
      case 'back':
        this.deps.back();
        break;
      case 'send':
        this.deps.send(String(m.text ?? ''), m.replyTo ? String(m.replyTo) : undefined);
        break;
      case 'shareFiles':
        this.deps.shareFiles();
        break;
      case 'saveFile':
        this.deps.saveFile(String(m.mid));
        break;
      case 'createGroup':
        this.deps.createGroup(String(m.name ?? ''), Array.isArray(m.ids) ? m.ids.map(String) : []);
        break;
      case 'groupMenu':
        this.deps.groupMenu();
        break;
      case 'addByIp':
        this.deps.addByIp();
        break;
      case 'settings':
        this.deps.settings();
        break;
      case 'react':
        this.deps.react(String(m.mid), String(m.emoji ?? ''));
        break;
      case 'openImage':
        this.deps.openImage(String(m.mid));
        break;
      case 'sendData':
        this.deps.sendData(String(m.name ?? 'file'), String(m.data ?? ''));
        break;
      case 'edit':
        this.deps.edit(String(m.mid), String(m.text ?? ''));
        break;
      case 'remove':
        this.deps.remove(String(m.mid));
        break;
      case 'typing':
        this.deps.typing(m.on === true);
        break;
      case 'copy':
        this.deps.copy(String(m.mid));
        break;
      case 'info':
        this.deps.info(String(m.mid));
        break;
      case 'zone':
        this.deps.showZone(m.open === true);
        break;
      case 'zoneAct':
        if (m.act && typeof m.act === 'object') this.deps.zoneAct(m.act);
        break;
      case 'getImage':
        void this.deps.getImage(String(m.mid)).then((img) => {
          if (img) this.post({ type: 'image', mid: m.mid, ...img });
        });
        break;
    }
  }

  private html(theme?: { css: string; bodyClass: string }): string {
    const nonce = randomBytes(16).toString('base64');
    const csp = `default-src 'none'; img-src data:; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}';`;
    return /* html */ `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
${theme ? `<style nonce="${nonce}">${theme.css}</style>` : ''}
<style nonce="${nonce}">
  /* Separate window: the bar at the top, and the sidebar note */
  #winBar { display: flex; align-items: center; gap: 8px; padding: 5px 10px; font-size: 12px; flex: none;
            border-bottom: 1px solid var(--vscode-widget-border, transparent); background: var(--vscode-editorWidget-background); }
  #winBar input[type=range] { width: auto; flex: 1; min-width: 60px; padding: 0; accent-color: var(--vscode-button-background); }
  #winBar label { display: inline-flex; align-items: center; gap: 4px; cursor: pointer; white-space: nowrap; }
  #winBar input[type=checkbox] { width: auto; }
  #winBar button { padding: 2px 8px; font-size: 12px; white-space: nowrap; }
  #floatNote { align-items: center; justify-content: center; text-align: center; padding: 24px; gap: 10px; }
  #floatNote .big { font-size: 34px; }
  html, body { height: 100%; }
  body { margin: 0; padding: 0; font-family: var(--vscode-font-family); font-size: var(--vscode-font-size);
         color: var(--vscode-foreground); display: flex; flex-direction: column; box-sizing: border-box; }
  .hidden { display: none !important; }
  section { flex: 1; display: flex; flex-direction: column; min-height: 0; }
  input, textarea { width: 100%; box-sizing: border-box; padding: 5px 7px; font: inherit;
         color: var(--vscode-input-foreground); background: var(--vscode-input-background);
         border: 1px solid var(--vscode-input-border, transparent); border-radius: 3px; }
  input:focus, textarea:focus { outline: 1px solid var(--vscode-focusBorder); outline-offset: -1px; }
  button { font: inherit; cursor: pointer; border: none; border-radius: 3px; padding: 5px 10px;
         color: var(--vscode-button-foreground); background: var(--vscode-button-background); }
  button:hover { background: var(--vscode-button-hoverBackground); }
  button:disabled { opacity: .5; cursor: default; }
  button.secondary { color: var(--vscode-button-secondaryForeground); background: var(--vscode-button-secondaryBackground); }
  button.secondary:hover { background: var(--vscode-button-secondaryHoverBackground); }
  button.icon { background: transparent; color: var(--vscode-foreground); padding: 3px 6px; font-size: 15px; line-height: 1; }
  button.icon:hover { background: var(--vscode-toolbar-hoverBackground); }
  .error { margin: 8px 10px; padding: 7px 9px; border-radius: 3px; background: var(--vscode-inputValidation-errorBackground);
         border: 1px solid var(--vscode-inputValidation-errorBorder); }
  .muted { opacity: .7; }
  .small { font-size: 11px; }

  /* Avatars */
  .av { flex: none; width: 34px; height: 34px; border-radius: 50%; display: flex; align-items: center; justify-content: center;
        font-weight: 600; font-size: 13px; color: #fff; position: relative; }
  .av.sm { width: 28px; height: 28px; font-size: 12px; }
  .av .dot { position: absolute; right: -1px; bottom: -1px; width: 10px; height: 10px; border-radius: 50%;
        background: #2fbf71; border: 2px solid var(--vscode-sideBar-background); }
  .a0 { background: #3b82f6; } .a1 { background: #10b981; } .a2 { background: #f59e0b; } .a3 { background: #8b5cf6; }
  .a4 { background: #ef4444; } .a5 { background: #0ea5e9; } .a6 { background: #d946ef; } .a7 { background: #64748b; }
  .n0 { color: #60a5fa; } .n1 { color: #34d399; } .n2 { color: #fbbf24; } .n3 { color: #a78bfa; }
  .n4 { color: #f87171; } .n5 { color: #38bdf8; } .n6 { color: #e879f9; } .n7 { color: #94a3b8; }

  /* List */
  .top { display: flex; align-items: center; gap: 6px; padding: 8px 10px 6px; }
  .top .grow { flex: 1; }
  #search { margin: 0 10px 6px; width: calc(100% - 20px); }
  #rows { flex: 1; overflow-y: auto; }
  .sect { padding: 8px 12px 4px; font-size: 11px; text-transform: uppercase; letter-spacing: .05em; opacity: .7; font-weight: 600; }
  .row { display: flex; align-items: center; gap: 10px; padding: 7px 12px; cursor: pointer; }
  .row:hover { background: var(--vscode-list-hoverBackground); }
  .row .mid { flex: 1; min-width: 0; }
  .row .l1, .row .l2 { display: flex; align-items: center; gap: 6px; }
  .row .title { flex: 1; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .row .time { font-size: 11px; opacity: .65; flex: none; }
  .row .prev { flex: 1; font-size: 12px; opacity: .75; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .row.unread .time { color: #2fbf71; opacity: 1; font-weight: 600; }
  .row.unread .prev { opacity: 1; }
  .typing { color: #2fbf71 !important; opacity: 1 !important; font-style: italic; }
  .badge { flex: none; min-width: 18px; height: 18px; padding: 0 5px; box-sizing: border-box; border-radius: 9px;
           background: #2fbf71; color: #fff; font-size: 11px; font-weight: 700; display: flex; align-items: center; justify-content: center; }
  .empty { padding: 16px 14px; line-height: 1.5; opacity: .8; }
  .foot { padding: 6px 12px; font-size: 11px; opacity: .65; border-top: 1px solid var(--vscode-widget-border, transparent); user-select: text; }

  /* Chat */
  .chead { display: flex; align-items: center; gap: 8px; padding: 6px 8px; border-bottom: 1px solid var(--vscode-widget-border, transparent); }
  .chead .mid { flex: 1; min-width: 0; }
  .chead .title { font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .chead .sub { font-size: 11px; opacity: .7; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .msgwrap { flex: 1; min-height: 60px; position: relative; display: flex; }
  #msgs { flex: 1; overflow-y: auto; display: flex; flex-direction: column; gap: 5px; padding: 10px 10px 6px; }
  #downBtn { position: absolute; right: 14px; bottom: 10px; width: 34px; height: 34px; border-radius: 50%; padding: 0;
             font-size: 17px; line-height: 1; box-shadow: 0 2px 6px rgba(0,0,0,.35);
             color: var(--vscode-foreground); background: var(--vscode-editorWidget-background);
             border: 1px solid var(--vscode-widget-border, transparent); }
  #downBtn:hover { background: var(--vscode-list-hoverBackground); }
  #downCount { position: absolute; top: -6px; right: -4px; min-width: 18px; height: 18px; padding: 0 4px; box-sizing: border-box;
               border-radius: 9px; background: #2fbf71; color: #fff; font-size: 11px; font-weight: 700;
               display: flex; align-items: center; justify-content: center; }
  .msg { max-width: 85%; padding: 5px 9px 4px; border-radius: 9px; white-space: pre-wrap; word-wrap: break-word; user-select: text; }
  .msg .who { font-size: 11px; font-weight: 600; margin-bottom: 1px; }
  .msg .meta { font-size: 10px; opacity: .7; text-align: right; margin-top: 2px; white-space: nowrap; }
  .msg .tick { font-weight: 700; letter-spacing: -2px; margin-left: 3px; }
  .msg .tick.got { opacity: .75; }
  .msg .tick.seen { color: #53bdeb; opacity: 1; }
  .me .tick.seen { color: #9fe0ff; text-shadow: 0 0 1px rgba(0,0,0,.4); }
  .msg .edited { font-style: italic; margin-right: 3px; }
  .me { align-self: flex-end; color: var(--vscode-button-foreground); background: var(--vscode-button-background); border-bottom-right-radius: 3px; }
  .deleted { font-style: italic; opacity: .75; }
  .quote { border-left: 3px solid currentColor; border-radius: 4px; padding: 3px 7px; margin: 1px 0 4px; font-size: 12px;
           background: rgba(127,127,127,.18); cursor: pointer; max-height: 4.2em; overflow: hidden; }
  .quote .qn { font-weight: 600; font-size: 11px; }
  .quote .qt { opacity: .85; white-space: pre-wrap; }
  .flash { animation: flash 1.4s ease-out; }
  @keyframes flash { 0%, 40% { box-shadow: 0 0 0 3px var(--vscode-focusBorder); } 100% { box-shadow: none; } }
  .menuBtn { position: absolute; top: 50%; transform: translateY(-50%); width: 24px; height: 24px; padding: 0; border-radius: 50%;
             font-size: 14px; line-height: 1; opacity: 0; transition: opacity .1s;
             color: var(--vscode-foreground); background: var(--vscode-editorWidget-background);
             border: 1px solid var(--vscode-widget-border, transparent); }
  .them .menuBtn { right: -58px; } .me .menuBtn { left: -58px; }
  .msg:hover .menuBtn, .menuBtn.open { opacity: 1; }
  .menu { position: absolute; top: calc(100% + 2px); z-index: 6; min-width: 150px; padding: 4px 0; border-radius: 6px;
          background: var(--vscode-menu-background, var(--vscode-editorWidget-background)); color: var(--vscode-menu-foreground, var(--vscode-foreground));
          border: 1px solid var(--vscode-menu-border, var(--vscode-widget-border, transparent)); box-shadow: 0 3px 10px rgba(0,0,0,.35); }
  .them .menu { left: 0; } .me .menu { right: 0; }
  .menu div { padding: 5px 12px; cursor: pointer; white-space: nowrap; font-size: 12.5px; }
  .menu div:hover { background: var(--vscode-menu-selectionBackground, var(--vscode-list-hoverBackground));
                    color: var(--vscode-menu-selectionForeground, inherit); }
  .menu div.danger { color: var(--vscode-errorForeground); }
  #modeBar { display: flex; align-items: center; gap: 8px; margin: 6px 8px 0; padding: 5px 8px; border-radius: 6px;
             border-left: 3px solid var(--vscode-focusBorder); background: var(--vscode-editorWidget-background); }
  #modeBar .mt { flex: 1; min-width: 0; font-size: 12px; }
  #modeBar .mt b { display: block; font-size: 11px; }
  #modeBar .mt span { opacity: .8; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; display: block; }
  #modeBar button { padding: 2px 7px; }
  .them { align-self: flex-start; background: var(--vscode-editorWidget-background);
          border: 1px solid var(--vscode-widget-border, transparent); border-bottom-left-radius: 3px; }
  .typingBubble { display: flex; align-items: center; gap: 6px; padding: 7px 11px; }
  .typingBubble .tname { font-size: 11px; opacity: .8; }
  .typingBubble .dots { display: inline-flex; gap: 3px; }
  .typingBubble .dots i { width: 6px; height: 6px; border-radius: 50%; background: currentColor; opacity: .35;
                          animation: tdot 1.2s infinite ease-in-out; }
  .typingBubble .dots i:nth-child(2) { animation-delay: .15s; }
  .typingBubble .dots i:nth-child(3) { animation-delay: .3s; }
  @keyframes tdot { 0%, 60%, 100% { opacity: .35; transform: translateY(0); } 30% { opacity: .9; transform: translateY(-3px); } }
  .system { align-self: center; font-size: 11px; opacity: .75; text-align: center; padding: 3px 8px; border-radius: 6px;
            background: var(--vscode-badge-background); color: var(--vscode-badge-foreground); max-width: 90%; }
  .day { align-self: center; font-size: 11px; opacity: .6; margin: 6px 0 2px; }
  .file { display: flex; align-items: center; gap: 8px; margin: 2px 0; }
  .file .ic { font-size: 22px; }
  .file .fname { font-weight: 600; word-break: break-all; }
  .file .fsize { font-size: 11px; opacity: .75; }
  .file button { margin-left: auto; padding: 3px 10px; font-size: 12px; }
  .me .file button { color: var(--vscode-button-secondaryForeground); background: var(--vscode-button-secondaryBackground); }
  /* Reactions */
  .msg { position: relative; }
  .reactBtn { position: absolute; top: 50%; transform: translateY(-50%); width: 24px; height: 24px; padding: 0; border-radius: 50%;
              font-size: 13px; line-height: 1; opacity: 0; transition: opacity .1s;
              color: var(--vscode-foreground); background: var(--vscode-editorWidget-background);
              border: 1px solid var(--vscode-widget-border, transparent); }
  .them .reactBtn { right: -30px; } .me .reactBtn { left: -30px; }
  .msg:hover .reactBtn, .reactBtn.open { opacity: 1; }
  .picker { position: absolute; bottom: calc(100% + 4px); z-index: 5; display: flex; gap: 2px; padding: 4px 6px; border-radius: 20px;
            background: var(--vscode-editorWidget-background); border: 1px solid var(--vscode-widget-border, transparent);
            box-shadow: 0 3px 10px rgba(0,0,0,.35); }
  .them .picker { left: 0; } .me .picker { right: 0; }
  .picker button { background: transparent; padding: 2px 4px; font-size: 18px; line-height: 1; border-radius: 6px; }
  .picker button:hover { background: var(--vscode-list-hoverBackground); transform: scale(1.2); }
  .picker button.mine { background: var(--vscode-list-activeSelectionBackground); }
  .reacts { display: flex; flex-wrap: wrap; gap: 3px; margin: -2px 0 2px; }
  .me + .reacts, .reacts.me-r { align-self: flex-end; } .reacts.them-r { align-self: flex-start; }
  .chip { padding: 1px 7px; border-radius: 10px; font-size: 12px; cursor: pointer; user-select: none;
          background: var(--vscode-editorWidget-background); border: 1px solid var(--vscode-widget-border, transparent); }
  .chip.mine { border-color: var(--vscode-focusBorder); }

  /* Images */
  .pic { display: block; max-width: 100%; max-height: 260px; border-radius: 6px; margin: 2px 0; cursor: zoom-in; }
  .picwait { padding: 18px 10px; border-radius: 6px; font-size: 12px; opacity: .8; text-align: center;
             background: rgba(127,127,127,.15); margin: 2px 0; min-width: 160px; }

  /* Pasted, waiting to be sent */
  #pending { display: flex; gap: 8px; align-items: center; padding: 6px 8px 0; flex-wrap: wrap; }
  #pending:empty { display: none; }
  .pend { display: flex; align-items: center; gap: 6px; padding: 4px 6px; border-radius: 6px; max-width: 100%;
          background: var(--vscode-editorWidget-background); border: 1px solid var(--vscode-widget-border, transparent); }
  .pend img { max-height: 56px; max-width: 90px; border-radius: 4px; }
  .pend .pname { font-size: 12px; max-width: 140px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .pend button { padding: 2px 8px; font-size: 12px; }
  #composer { display: flex; gap: 6px; align-items: flex-end; padding: 6px 8px 10px; }
  #text { resize: none; height: 50px; }
  #composer button { padding: 6px 11px; }

  /* New group */
  .form { padding: 10px 12px; display: flex; flex-direction: column; gap: 8px; min-height: 0; flex: 1; }
  .pick { flex: 1; overflow-y: auto; border: 1px solid var(--vscode-widget-border, transparent); border-radius: 3px; }
  .pick label { display: flex; align-items: center; gap: 9px; padding: 6px 8px; cursor: pointer; }
  .pick label:hover { background: var(--vscode-list-hoverBackground); }
  .pick input { width: auto; }
  /* Lock screen */
  #lockScreen { align-items: center; justify-content: center; text-align: center; padding: 20px; gap: 10px; }
  #lockScreen .big { font-size: 40px; line-height: 1; }
  #lockScreen h2 { margin: 4px 0 0; font-size: 15px; }
  #pinInput { width: 120px; text-align: center; font-size: 22px; letter-spacing: 10px; padding: 6px; }
  #pinError { min-height: 1.4em; font-size: 12px; color: var(--vscode-errorForeground); }
  #forgotLink { font-size: 12px; opacity: .75; cursor: pointer; text-decoration: underline; background: none; color: inherit; }
${ZONE_CSS}</style>
</head>
<body${theme ? ` class="${theme.bodyClass}"` : ''}>
  <div id="winBar" class="hidden">
    <span title="How see-through the window is">◐</span>
    <input id="winTrans" type="range" min="0" max="90" step="5" aria-label="Transparency" title="Transparency">
    <span id="winTransVal" style="min-width:30px"></span>
    <label title="Keep this window above other windows"><input id="winTop" type="checkbox"> 📌 On top</label>
    <button id="winDock" class="secondary" title="Close this window and show the chat in VS Code again">⇲ Back to VS Code</button>
  </div>
  <section id="floatNote" class="hidden">
    <div class="big">⧉</div>
    <b>LAN Chess is open in its own window</b>
    <div class="small muted">You can move it anywhere and make it see-through.</div>
    <button id="floatShow">Show window</button>
    <button id="floatDock" class="secondary">Bring back here</button>
  </section>
  <div id="error" class="error hidden"></div>

  <!-- Locked -->
  <section id="lockScreen" class="hidden">
    <div class="big">🔒</div>
    <h2>LAN Chess is locked</h2>
    <div class="muted small">Type your 4-digit PIN</div>
    <input id="pinInput" type="password" inputmode="numeric" maxlength="4" autocomplete="off" aria-label="PIN">
    <button id="unlockBtn">Unlock</button>
    <div id="pinError"></div>
    <button id="forgotLink" title="Deletes your chats on this computer and turns the lock off">Forgot PIN?</button>
  </section>

  <!-- Chats list -->
  <section id="list">
    <div class="top">
      <b class="grow">Chats</b>
      <button id="zoneBtn" class="secondary" title="Open the Zone">Zone<span id="zoneDot" class="hidden"></span></button>
      <button id="newGroupBtn" class="secondary" title="Create a group">＋ Group</button>
      <button id="addIpBtn" class="icon" title="Add a person by IP address">⌁</button>
    </div>
    <input id="search" placeholder="Search">
    <div id="rows"></div>
    <div id="foot" class="foot"></div>
  </section>

  <!-- One chat -->
  <section id="chat" class="hidden">
    <div class="chead">
      <button id="backBtn" class="icon" title="Back to chats">←</button>
      <div id="chatAv"></div>
      <div class="mid"><div id="chatTitle" class="title"></div><div id="chatSub" class="sub"></div></div>
      <button id="groupBtn" class="icon" title="More: clear chat (and for groups: add people, members, leave)">⋮</button>
    </div>
    <div class="msgwrap">
      <div id="msgs"></div>
      <button id="downBtn" class="hidden" title="Go to the newest message">↓<span id="downCount" class="hidden"></span></button>
    </div>
    <div id="modeBar" class="hidden"><div class="mt"></div><button class="icon" id="modeX" title="Cancel (Esc)">✕</button></div>
    <div id="pending"></div>
    <div id="composer">
      <button id="attachBtn" class="secondary" title="Share a file (up to 25 MB)">📎</button>
      <textarea id="text" maxlength="${MAX_TEXT}" placeholder="Type a message (Enter to send, Ctrl+V to paste an image)"></textarea>
      <button id="sendBtn">Send</button>
    </div>
  </section>

  <!-- New group -->
  <section id="newGroup" class="hidden">
    <div class="chead">
      <button id="ngBack" class="icon" title="Back">←</button>
      <div class="mid"><div class="title">New group</div></div>
    </div>
    <div class="form">
      <input id="ngName" maxlength="${MAX_NAME}" placeholder="Group name">
      <div class="small muted">Choose people</div>
      <div id="ngPick" class="pick"></div>
      <button id="ngCreate" disabled>Create group</button>
    </div>
  </section>
${ZONE_HTML}
<script nonce="${nonce}">
  const vscode = acquireVsCodeApi();
  const $ = (id) => document.getElementById(id);
  let state = null;
  let screen = 'list';
  let openKey = null;
  let newGroupSelected = new Set();
  const EMOJIS = ['👍', '❤️', '😂', '😮', '😢', '🙏'];
  let pickerMid = null;        // message whose emoji picker is open
  let menuMid = null;          // message whose ⋮ menu is open
  let replyTo = null;          // { mid, name, text } while replying
  let editing = null;          // { mid, text } while editing my message
  const images = new Map();    // file id → data URL
  const asked = new Set();     // file ids we already asked the extension for
  let pending = [];            // pasted files waiting for Send: { name, size, data, url }

  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  }
  function hash(s) { let h = 0; for (const ch of s) h = (h * 31 + ch.charCodeAt(0)) >>> 0; return h % 8; }
  function initials(name) {
    const parts = name.trim().split(/\\s+/);
    return ((parts[0] || '?')[0] + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase();
  }
  function avatar(title, id, online, small, group) {
    const a = el('div', 'av a' + hash(id) + (small ? ' sm' : ''), group ? '👥' : initials(title));
    if (online && !group) a.appendChild(el('span', 'dot'));
    return a;
  }
  function timeOf(t) {
    const d = new Date(t), now = new Date();
    if (d.toDateString() === now.toDateString()) return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    const y = new Date(now); y.setDate(now.getDate() - 1);
    if (d.toDateString() === y.toDateString()) return 'Yesterday';
    return d.toLocaleDateString();
  }
  function fileSize(b) {
    if (b < 1024) return b + ' B';
    if (b < 1048576) return Math.round(b / 1024) + ' KB';
    return (b / 1048576).toFixed(1) + ' MB';
  }
  /** "typing…", "vinay is typing…", "vinay and Bhushan are typing…" */
  function typingText(c) {
    const t = c.typing || [];
    if (c.kind === 'direct') return 'typing…';
    if (t.length === 1) return t[0] + ' is typing…';
    if (t.length === 2) return t[0] + ' and ' + t[1] + ' are typing…';
    return t.length + ' people are typing…';
  }

  function preview(c) {
    const m = c.last;
    if (!m) return c.kind === 'group' ? c.members.map((x) => x.name).join(', ') : (c.online ? 'Online' : 'Offline');
    const body = m.deleted ? '🚫 This message was deleted' : m.file ? '📄 ' + m.file.name : m.text;
    if (m.system) return body;
    if (m.from === state.me.id) return 'You: ' + body;
    return c.kind === 'group' ? m.fromName + ': ' + body : body;
  }
  function show(s) {
    screen = s;
    for (const id of ['list', 'chat', 'newGroup', 'zone', 'lockScreen', 'floatNote']) $(id).classList.toggle('hidden', id !== s);
  }

  // ── Chats list ──
  function renderList() {
    const rows = $('rows'); rows.textContent = '';
    const q = $('search').value.trim().toLowerCase();
    const all = state.chats.filter((c) => !q || c.title.toLowerCase().includes(q));
    const withMsgs = all.filter((c) => c.last);
    const others = all.filter((c) => !c.last);
    const addRow = (c) => {
      const r = el('div', 'row' + (c.unread ? ' unread' : ''));
      r.appendChild(avatar(c.title, c.key, c.online, false, c.kind === 'group'));
      const mid = el('div', 'mid');
      const l1 = el('div', 'l1'); l1.append(el('span', 'title', c.title));
      if (c.last) l1.append(el('span', 'time', timeOf(c.last.time)));
      const l2 = el('div', 'l2');
      if (c.typing) l2.append(el('span', 'prev typing', typingText(c)));
      else l2.append(el('span', 'prev', preview(c)));
      if (c.unread) l2.append(el('span', 'badge', String(c.unread)));
      mid.append(l1, l2); r.appendChild(mid);
      r.onclick = () => vscode.postMessage({ type: 'open', key: c.key });
      rows.appendChild(r);
    };
    if (withMsgs.length) { rows.appendChild(el('div', 'sect', 'Chats')); withMsgs.forEach(addRow); }
    if (others.length) { rows.appendChild(el('div', 'sect', 'People and groups')); others.forEach(addRow); }
    if (!all.length) {
      rows.appendChild(el('div', 'empty', q ? 'No chats found.' :
        'Looking for people on your network… People show up here by themselves when they open VS Code with LAN Chess. ' +
        'If nobody shows up, click ⌁ to add someone by IP address.'));
    }
    $('foot').textContent = 'You: ' + state.me.name + (state.myIps.length ? '  ·  IP ' + state.myIps.join(', ') : '');
  }

  // ── One chat ──
  function renderChat(force) {
    const o = state.open;
    if (!o) return;
    const c = o.summary;
    const av = $('chatAv'); av.textContent = '';
    av.appendChild(avatar(c.title, c.key, c.online, true, c.kind === 'group'));
    $('chatTitle').textContent = c.title;
    $('chatSub').textContent = c.typing ? typingText(c)
      : c.kind === 'group'
        ? c.members.map((m) => (m.id === state.me.id ? 'You' : m.name)).join(', ')
        : (c.online ? 'online' : 'offline · messages wait until they are back');
    $('chatSub').classList.toggle('typing', !!c.typing);

    const box = $('msgs');
    if (force) { stick = true; unseen = 0; seenCount = o.msgs.length; }
    // New messages from others while scrolled up: count them on the ↓ button.
    if (!stick && o.msgs.length > seenCount) {
      unseen += o.msgs.slice(seenCount).filter((m) => !m.system && m.from !== state.me.id).length;
    }
    seenCount = o.msgs.length;
    const keepTop = box.scrollTop;
    redrawing = true; // scroll events caused by the redraw are not the user scrolling
    box.textContent = '';
    let lastDay = '';
    for (const m of o.msgs) {
      const day = new Date(m.time).toDateString();
      if (day !== lastDay) { box.appendChild(el('div', 'day', timeOf(m.time).includes(':') ? 'Today' : timeOf(m.time))); lastDay = day; }
      if (m.system) { box.appendChild(el('div', 'system', m.text)); continue; }
      const mine = m.from === state.me.id;
      const d = el('div', 'msg ' + (mine ? 'me' : 'them'));
      d.dataset.mid = m.mid;
      if (!mine && c.kind === 'group') d.appendChild(el('div', 'who n' + hash(m.from), m.fromName));
      if (m.deleted) {
        d.appendChild(el('div', 'deleted', mine ? '🚫 You deleted this message' : '🚫 This message was deleted'));
        d.appendChild(el('div', 'meta', new Date(m.time).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })));
        if (mine) addMenu(d, m, mine, true); // only your own messages can be deleted
        box.appendChild(d);
        continue;
      }
      if (m.replyTo) {
        // The message this one answers; click to go to it.
        const q = el('div', 'quote');
        q.append(
          el('div', 'qn', m.replyTo.from === state.me.id ? 'You' : m.replyTo.fromName),
          el('div', 'qt', m.replyTo.text)
        );
        q.title = 'Go to this message';
        q.onclick = () => jumpTo(m.replyTo.mid);
        d.appendChild(q);
      }
      if (m.text) d.appendChild(el('div', '', m.text));
      if (m.file && m.image === true) {
        // An image that is on this computer: show it.
        const url = images.get(m.file.fid);
        if (url) {
          const img = el('img', 'pic'); img.src = url; img.alt = m.file.name; img.title = 'Click to open ' + m.file.name;
          img.onclick = () => vscode.postMessage({ type: 'openImage', mid: m.mid });
          d.appendChild(img);
        } else {
          d.appendChild(el('div', 'picwait', '🖼 Loading image…'));
          if (!asked.has(m.file.fid)) { asked.add(m.file.fid); vscode.postMessage({ type: 'getImage', mid: m.mid }); }
        }
      } else if (m.file && m.image === false) {
        d.appendChild(el('div', 'picwait', '🖼 ' + m.file.name + ' (shows when ' + m.fromName + ' is online)'));
      } else if (m.file) {
        const f = el('div', 'file');
        f.appendChild(el('span', 'ic', '📄'));
        const info = el('div'); info.append(el('div', 'fname', m.file.name), el('div', 'fsize', fileSize(m.file.size)));
        const save = el('button', '', 'Save'); save.title = 'Save this file on your computer';
        save.onclick = () => vscode.postMessage({ type: 'saveFile', mid: m.mid });
        f.append(info, save); d.appendChild(f);
      }
      const meta = el('div', 'meta');
      if (m.edited) meta.appendChild(el('span', 'edited', 'edited'));
      meta.appendChild(document.createTextNode(new Date(m.time).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })));
      if (mine) {
        // ✓ sent · grey ✓✓ delivered · blue ✓✓ seen (by everyone, in a group)
        const others = c.kind === 'group' ? Math.max(1, c.members.length - 1) : 1;
        const waiting = m.pending && m.pending.length > 0;
        const seen = !waiting && (m.seenBy || []).length >= others;
        const t = el('span', 'tick' + (waiting ? '' : seen ? ' seen' : ' got'), waiting ? '✓' : '✓✓');
        t.title = waiting
          ? 'Sent. Waiting for ' + (c.kind === 'group' ? 'some people' : c.title) + ' to come online.'
          : seen ? 'Seen' : 'Delivered' + (c.kind === 'group' && (m.seenBy || []).length ? ' · seen by ' + m.seenBy.length + ' of ' + others : '');
        meta.appendChild(t);
      }
      d.appendChild(meta);
      addMenu(d, m, mine, false);

      // Reaction button (shows on hover) and the emoji picker.
      const rb = el('button', 'reactBtn' + (pickerMid === m.mid ? ' open' : ''), '☺');
      rb.title = 'React';
      rb.onclick = (e) => { e.stopPropagation(); pickerMid = pickerMid === m.mid ? null : m.mid; menuMid = null; renderChat(); };
      d.appendChild(rb);
      const myReact = (m.reactions || {})[state.me.id];
      if (pickerMid === m.mid) {
        const p = el('div', 'picker');
        for (const emo of EMOJIS) {
          const b = el('button', emo === myReact ? 'mine' : '', emo);
          b.onclick = (e) => { e.stopPropagation(); pickerMid = null; vscode.postMessage({ type: 'react', mid: m.mid, emoji: emo }); renderChat(); };
          p.appendChild(b);
        }
        d.appendChild(p);
      }
      box.appendChild(d);

      // Reactions under the message: 👍 2  ❤️ 1
      const r = m.reactions || {};
      const byEmoji = {};
      for (const [who, emo] of Object.entries(r)) (byEmoji[emo] = byEmoji[emo] || []).push(who);
      if (Object.keys(byEmoji).length) {
        const row = el('div', 'reacts ' + (mine ? 'me-r' : 'them-r'));
        for (const [emo, who] of Object.entries(byEmoji)) {
          const chip = el('span', 'chip' + (who.includes(state.me.id) ? ' mine' : ''), emo + (who.length > 1 ? ' ' + who.length : ''));
          chip.title = who.map((id) => (id === state.me.id ? 'You' : o.names[id] || 'Someone')).join(', ') +
            (who.includes(state.me.id) ? ' (click to remove yours)' : ' (click to react the same)');
          chip.onclick = () => vscode.postMessage({ type: 'react', mid: m.mid, emoji: who.includes(state.me.id) ? myReact : emo });
          row.appendChild(chip);
        }
        box.appendChild(row);
      }
    }
    // Someone is typing: a bubble with moving dots at the bottom (like WhatsApp).
    if (c.typing && c.typing.length) {
      const t = el('div', 'msg them typingBubble');
      t.title = typingText(c);
      if (c.kind === 'group') t.appendChild(el('span', 'tname', c.typing.length === 1 ? c.typing[0] : c.typing.length + ' people'));
      const dots = el('span', 'dots'); dots.append(el('i'), el('i'), el('i'));
      t.appendChild(dots);
      box.appendChild(t);
    }
    if (stick) toBottom(); else box.scrollTop = keepTop;
    // Again after the panel has its final size (it may still be opening).
    requestAnimationFrame(() => {
      if (stick) toBottom();
      updateDown();
    });
    clearTimeout(redrawTimer);
    redrawTimer = setTimeout(() => { redrawing = false; if (stick) toBottom(); updateDown(); }, 80);
  }

  // ── ⋮ menu on a message: Reply, Copy, Edit, Info, Delete ──
  function addMenu(d, m, mine, deleted) {
    const b = el('button', 'menuBtn' + (menuMid === m.mid ? ' open' : ''), '⋮');
    b.title = 'More';
    if (deleted) b.style[mine ? 'left' : 'right'] = '-30px';
    b.onclick = (e) => { e.stopPropagation(); menuMid = menuMid === m.mid ? null : m.mid; pickerMid = null; renderChat(); };
    d.appendChild(b);
    if (menuMid !== m.mid) return;
    const menu = el('div', 'menu');
    const item = (label, fn, cls) => {
      const it = el('div', cls || '', label);
      it.onclick = (e) => { e.stopPropagation(); menuMid = null; fn(); renderChat(); };
      menu.appendChild(it);
    };
    if (!deleted) {
      item('↩  Reply', () => startReply(m));
      if (m.text) item('⧉  Copy', () => vscode.postMessage({ type: 'copy', mid: m.mid }));
      if (mine && m.text) item('✏  Edit', () => startEdit(m));
      if (mine) item('ⓘ  Info (seen by)', () => vscode.postMessage({ type: 'info', mid: m.mid }));
    }
    // Only your own messages can be deleted.
    if (mine) item('🗑  Delete', () => vscode.postMessage({ type: 'remove', mid: m.mid }), 'danger');
    d.appendChild(menu);
  }

  /** Go to a message (from a reply quote) and make it glow. */
  function jumpTo(mid) {
    const target = $('msgs').querySelector('[data-mid="' + mid + '"]');
    if (!target) return;
    stick = false;
    target.scrollIntoView({ block: 'center' });
    target.classList.remove('flash'); void target.offsetWidth; target.classList.add('flash');
    updateDown();
  }

  // ── Reply / Edit bar above the message box ──
  function startReply(m) {
    editing = null;
    replyTo = { mid: m.mid, name: m.from === state.me.id ? 'You' : m.fromName, text: m.text || (m.file ? '📄 ' + m.file.name : '') };
    renderMode(); $('text').focus();
  }
  function startEdit(m) {
    replyTo = null;
    editing = { mid: m.mid, text: m.text };
    $('text').value = m.text;
    renderMode(); $('text').focus();
  }
  function clearMode() {
    if (editing) $('text').value = '';
    replyTo = null; editing = null; renderMode();
  }
  function renderMode() {
    const bar = $('modeBar'), mt = bar.querySelector('.mt');
    mt.textContent = '';
    if (editing) mt.append(el('b', '', '✏ Editing message'), el('span', '', editing.text));
    else if (replyTo) mt.append(el('b', '', '↩ Replying to ' + replyTo.name), el('span', '', replyTo.text));
    bar.classList.toggle('hidden', !editing && !replyTo);
    $('sendBtn').textContent = editing ? 'Save' : 'Send';
  }
  $('modeX').onclick = clearMode;

  // ── Stay at the newest message; ↓ button when scrolled up ──
  let stick = true;      // keep the chat scrolled to the bottom
  let unseen = 0;        // new messages below while scrolled up
  let seenCount = 0;
  let redrawing = false;
  let redrawTimer;
  function nearBottom() { const b = $('msgs'); return b.scrollHeight - b.scrollTop - b.clientHeight < 40; }
  function toBottom() {
    const b = $('msgs');
    b.scrollTop = b.scrollHeight;
  }
  function updateDown() {
    const show = !nearBottom();
    $('downBtn').classList.toggle('hidden', !show);
    $('downCount').textContent = unseen > 99 ? '99+' : String(unseen);
    $('downCount').classList.toggle('hidden', !show || unseen === 0);
  }
  $('msgs').addEventListener('scroll', () => {
    if (redrawing) return;
    stick = nearBottom();
    if (stick) unseen = 0;
    updateDown();
  });
  $('downBtn').onclick = () => { stick = true; unseen = 0; toBottom(); updateDown(); };
  // When the panel or the message box changes size, stay at the bottom.
  new ResizeObserver(() => { if (stick) toBottom(); updateDown(); }).observe($('msgs'));

  // ── New group ──
  function renderNewGroup() {
    const pick = $('ngPick'); pick.textContent = '';
    const people = state.chats.filter((c) => c.kind === 'direct');
    if (!people.length) pick.appendChild(el('div', 'empty', 'Nobody to add yet. People show up when they open LAN Chess on your network.'));
    for (const c of people) {
      const id = c.key.slice(2);
      const l = el('label');
      const cb = el('input'); cb.type = 'checkbox'; cb.checked = newGroupSelected.has(id);
      cb.onchange = () => { cb.checked ? newGroupSelected.add(id) : newGroupSelected.delete(id); checkNewGroup(); };
      l.append(cb, avatar(c.title, c.key, c.online, true, false), el('span', '', c.title));
      pick.appendChild(l);
    }
    checkNewGroup();
  }
  function checkNewGroup() { $('ngCreate').disabled = !$('ngName').value.trim() || newGroupSelected.size === 0; }

  function render(scrollDown) {
    if (!state) return;
    // Sidebar while the chat is in its own window: just a note.
    if (state.floating) { show('floatNote'); return; }
    if (screen === 'floatNote') show('list');
    // Window bar (only in the separate window)
    if (window.lanChessWindow && state.win) {
      $('winBar').classList.remove('hidden');
      if (document.activeElement !== $('winTrans')) $('winTrans').value = String(Math.round(state.win.transparency * 100));
      $('winTransVal').textContent = $('winTrans').value + '%';
      $('winTop').checked = !!state.win.onTop;
    }
    if (state.lock) {
      // Locked: forget anything shown before, show only the PIN screen.
      if (screen !== 'lockScreen') {
        $('msgs').textContent = ''; $('rows').textContent = ''; $('text').value = '';
        images.clear(); asked.clear(); pending = []; renderPending(); openKey = null;
        $('pinInput').value = ''; $('pinError').textContent = '';
        show('lockScreen');
      }
      if (state.lock.waitMs > 0) $('pinError').textContent = 'Too many wrong tries. Wait ' + Math.ceil(state.lock.waitMs / 1000) + ' seconds.';
      $('pinInput').focus();
      return;
    }
    if (screen === 'lockScreen') show('list');
    $('error').textContent = state.error || '';
    $('error').classList.toggle('hidden', !state.error);
    $('zoneDot').classList.toggle('hidden', !state.zone.dot);
    if (state.zone.open) {
      // The Zone always opens on games and rooms, never straight on a board.
      if (screen !== 'zone') { show('zone'); zShowRoom = false; }
      renderZone();
      zApplyNav();
      return;
    }
    if (screen === 'newGroup') { renderNewGroup(); return; }
    if (state.open) {
      const changedChat = openKey !== state.open.summary.key;
      openKey = state.open.summary.key;
      if (screen !== 'chat') { show('chat'); scrollDown = true; }
      renderChat(scrollDown || changedChat);
      if (changedChat) $('text').focus();
    } else {
      openKey = null;
      show('list');
      renderList();
    }
  }

  // ── Actions ──
  $('search').oninput = () => renderList();
  $('newGroupBtn').onclick = () => openNewGroup();
  $('addIpBtn').onclick = () => vscode.postMessage({ type: 'addByIp' });
  $('backBtn').onclick = () => vscode.postMessage({ type: 'back' });
  $('groupBtn').onclick = () => vscode.postMessage({ type: 'groupMenu' });
  $('attachBtn').onclick = () => vscode.postMessage({ type: 'shareFiles' });
  function openNewGroup() {
    newGroupSelected = new Set(); $('ngName').value = '';
    show('newGroup'); renderNewGroup(); $('ngName').focus();
  }
  $('ngBack').onclick = () => { show(state && state.open ? 'chat' : 'list'); render(); };
  $('ngName').oninput = checkNewGroup;
  $('ngCreate').onclick = () => {
    vscode.postMessage({ type: 'createGroup', name: $('ngName').value.trim(), ids: [...newGroupSelected] });
    show('list');
  };
  function send() {
    stopTyping();
    const t = $('text').value.trim();
    if (editing) {
      if (t) vscode.postMessage({ type: 'edit', mid: editing.mid, text: t });
      $('text').value = '';
      clearMode();
      return;
    }
    if (pending.length) sendPending();
    if (!t) return;
    vscode.postMessage({ type: 'send', text: t, replyTo: replyTo ? replyTo.mid : undefined });
    $('text').value = '';
    replyTo = null; renderMode();
    stick = true; // my own message: go to the bottom
  }
  $('sendBtn').onclick = send;
  // ── Tell others I am typing (at most every 3 seconds; "stopped" after 4 quiet seconds) ──
  let typingSentAt = 0;
  let typingStopTimer;
  function stopTyping() {
    clearTimeout(typingStopTimer);
    if (typingSentAt) { typingSentAt = 0; vscode.postMessage({ type: 'typing', on: false }); }
  }
  $('text').addEventListener('input', () => {
    if (editing) return; // editing an old message is not "typing"
    if (!$('text').value.trim()) { stopTyping(); return; }
    if (Date.now() - typingSentAt > 3000) { typingSentAt = Date.now(); vscode.postMessage({ type: 'typing', on: true }); }
    clearTimeout(typingStopTimer);
    typingStopTimer = setTimeout(stopTyping, 4000);
  });
  $('text').addEventListener('blur', stopTyping);

  $('text').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); stopTyping(); send(); }
    else if (e.key === 'Escape' && (editing || replyTo)) { e.preventDefault(); clearMode(); }
  });

  // Close the emoji picker / ⋮ menu when clicking anywhere else.
  document.addEventListener('click', (e) => {
    const inside = e.target.closest && (e.target.closest('.picker') || e.target.closest('.menu'));
    if ((pickerMid || menuMid) && !inside) { pickerMid = null; menuMid = null; if (screen === 'chat') renderChat(); }
  });

  // ── Paste (or drop) images and files ──
  function stamp() {
    const d = new Date(), p = (n) => String(n).padStart(2, '0');
    return d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + '-' + p(d.getHours()) + p(d.getMinutes()) + p(d.getSeconds());
  }
  function addFiles(files) {
    for (const f of files) {
      if (f.size > 25 * 1024 * 1024) { showPendingError(f.name + ' is bigger than 25 MB.'); continue; }
      let name = f.name || 'file';
      // Screenshots come as "image.png": give them a clearer name.
      if (/^image\\.(png|jpe?g|gif|webp|bmp)$/i.test(name) || !f.name) {
        const ext = (f.type.split('/')[1] || 'png').replace('jpeg', 'jpg');
        name = 'image-' + stamp() + '.' + ext;
      }
      const reader = new FileReader();
      reader.onload = () => {
        const url = String(reader.result);
        pending.push({ name, size: f.size, data: url.slice(url.indexOf(',') + 1), url: f.type.startsWith('image/') ? url : '' });
        renderPending();
      };
      reader.readAsDataURL(f);
    }
  }
  function showPendingError(text) {
    const p = $('pending'); p.textContent = '';
    const e = el('div', 'pend', '⚠ ' + text); p.appendChild(e);
    setTimeout(() => renderPending(), 3000);
  }
  function renderPending() {
    const p = $('pending'); p.textContent = '';
    pending.forEach((f, i) => {
      const box = el('div', 'pend');
      if (f.url) { const img = el('img'); img.src = f.url; box.appendChild(img); }
      else box.appendChild(el('span', '', '📄'));
      box.appendChild(el('span', 'pname', f.name));
      const x = el('button', 'secondary', '✕'); x.title = 'Do not send';
      x.onclick = () => { pending.splice(i, 1); renderPending(); };
      box.appendChild(x);
      p.appendChild(box);
    });
    if (pending.length) {
      const send = el('button', '', 'Send ' + (pending.length > 1 ? pending.length + ' files' : (pending[0].url ? 'image' : 'file')));
      send.onclick = sendPending;
      p.appendChild(send);
      $('text').focus();
    }
  }
  function sendPending() {
    for (const f of pending) vscode.postMessage({ type: 'sendData', name: f.name, data: f.data });
    pending = [];
    stick = true;
    renderPending();
  }
  $('text').addEventListener('paste', (e) => {
    const files = [...(e.clipboardData ? e.clipboardData.files : [])];
    if (!files.length) return; // normal text paste
    e.preventDefault();
    addFiles(files);
  });
  $('chat').addEventListener('dragover', (e) => { e.preventDefault(); });
  $('chat').addEventListener('drop', (e) => {
    const files = [...(e.dataTransfer ? e.dataTransfer.files : [])];
    if (!files.length) return;
    e.preventDefault();
    addFiles(files);
  });

  // ── Separate window bar ──
  const winCmd = (cmd) => vscode.postMessage({ type: 'windowCmd', cmd });
  let winTransTimer;
  $('winTrans').addEventListener('input', () => {
    $('winTransVal').textContent = $('winTrans').value + '%';
    clearTimeout(winTransTimer);
    winTransTimer = setTimeout(() => winCmd({ a: 'transparency', v: Number($('winTrans').value) / 100 }), 60);
  });
  $('winTop').onchange = () => winCmd({ a: 'onTop', v: $('winTop').checked });
  $('winDock').onclick = () => winCmd({ a: 'dock' });
  $('floatShow').onclick = () => winCmd({ a: 'show' });
  $('floatDock').onclick = () => winCmd({ a: 'dock' });

  // ── Lock screen ──
  function tryUnlock() {
    const pin = $('pinInput').value.trim();
    if (!/^\\d{4}$/.test(pin)) { $('pinError').textContent = 'Type your 4-digit PIN.'; return; }
    $('pinError').textContent = '';
    vscode.postMessage({ type: 'unlock', pin });
  }
  $('unlockBtn').onclick = tryUnlock;
  $('pinInput').addEventListener('input', () => {
    $('pinInput').value = $('pinInput').value.replace(/\\D/g, '').slice(0, 4);
    if ($('pinInput').value.length === 4) tryUnlock();
  });
  $('pinInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') tryUnlock(); });
  $('forgotLink').onclick = () => vscode.postMessage({ type: 'forgotPin' });

  window.addEventListener('message', (e) => {
    const m = e.data;
    if (m.type === 'state') {
      const before = state && state.open ? state.open.summary.key : null;
      state = m.state;
      // Pasted files belong to one chat: forget them when another chat opens.
      if ((state.open ? state.open.summary.key : null) !== before) {
        pending = []; pickerMid = null; menuMid = null; renderPending();
        if (editing || replyTo) clearMode();
      }
      render(false);
    }
    else if (m.type === 'newGroup') { if (!state || !state.lock) openNewGroup(); }
    else if (m.type === 'zoneNav') { zNav = m; if (screen === 'zone') zApplyNav(); }
    else if (m.type === 'unlockResult') {
      $('pinError').textContent = m.error || '';
      if (m.error) { $('pinInput').value = ''; $('pinInput').focus(); }
    }
    else if (m.type === 'image') { images.set(m.fid, m.url); if (screen === 'chat') renderChat(); }
  });
${ZONE_JS}
  vscode.postMessage({ type: 'ready' });
</script>
</body>
</html>`;
  }
}
