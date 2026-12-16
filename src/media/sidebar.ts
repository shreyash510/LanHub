import * as vscode from 'vscode';
import { History, HistoryEntry } from './history';
import { CardSettings, DEFAULT_SETTINGS, normalizeSettings } from './settings';
import type { StreamState } from '../stream';

type FromView =
  | { type: 'ready' }
  | { type: 'play'; url: string }
  | { type: 'remove'; url: string }
  | { type: 'clear' }
  | { type: 'toggleSave'; url: string }
  | { type: 'save'; url: string }
  | { type: 'removeSaved'; url: string }
  | { type: 'previewSettings'; settings: Partial<CardSettings> }
  | { type: 'saveSettings'; settings: Partial<CardSettings> }
  | { type: 'resetSettings' }
  | { type: 'openHome' }
  | { type: 'openBrowser' }
  | { type: 'openLock' }
  | { type: 'streamStart'; title: string }
  | { type: 'streamStop' }
  | { type: 'streamJoin'; id: string }
  | { type: 'streamLeave' }
  | { type: 'streamVolume'; v: number };

/** Streaming (sound rooms), from src/stream.ts. */
export interface StreamDeps {
  state(): StreamState;
  start(title: string): Promise<void>;
  stop(): void;
  join(id: string): Promise<void>;
  leave(): void;
  setVolume(v: number): Promise<void>;
  onDidChange: (cb: () => void) => unknown;
}

/** Messages allowed while the extension is locked. Everything else is ignored. */
const ALLOWED_WHILE_LOCKED = new Set(['ready', 'openLock']);

export interface SidebarDeps {
  /** Is LAN Chess locked (its PIN lock)? Then Media shows nothing. */
  isLocked: () => boolean;
  /** Show the LAN Chess lock screen (to type the PIN). */
  openLock: () => void;
  history: History;
  saved: History;
  /** Canonical URL used as the Saved key (undefined if not a supported link). */
  canonical: (url: string) => string | undefined;
  /** Plays a URL; returns an error message or undefined on success. */
  play: (url: string) => Promise<string | undefined>;
  /** Saves a URL; returns an error message or undefined on success. */
  save: (url: string) => Promise<string | undefined>;
  /** Saves if not saved, otherwise removes. */
  toggleSave: (url: string) => Promise<void>;
  getSettings: () => CardSettings;
  /** Apply to the open card without saving (live slider drag). */
  previewSettings: (s: CardSettings) => void;
  /** Persist (and apply). */
  saveSettings: (s: CardSettings) => Promise<void>;
  /** Opens the YouTube window (no sign-in needed). */
  openHome: () => Promise<void>;
  /** Opens the general browser window. */
  openBrowser: () => Promise<void>;
  stream?: StreamDeps;
}

/** The Media section: URL box, Open YouTube, Open Browser, Recent, Saved, appearance. (From vscode-media.) */
export class SidebarProvider implements vscode.WebviewViewProvider {
  static readonly viewId = 'lanChess.media';
  private view?: vscode.WebviewView;

  constructor(private readonly deps: SidebarDeps) {
    // Recent shows a "saved" marker, so both lists refresh on either change.
    deps.history.onDidChange(() => this.postLists());
    deps.saved.onDidChange(() => this.postLists());
    deps.stream?.onDidChange(() => this.postStream());
  }

  /** Call when LAN Chess locks or unlocks. */
  lockChanged() {
    void this.postLockState();
  }

  /** Tells the view whether to show the PIN screen; sends data only when unlocked. */
  private async postLockState(extra: Record<string, unknown> = {}) {
    const state = this.deps.isLocked() ? 'locked' : 'unlocked';
    this.post({ type: 'lockState', state, ...extra });
    if (state !== 'locked') {
      this.postLists();
      this.refreshSettings();
      this.postStream();
    }
  }

  private postStream() {
    if (this.deps.isLocked() || !this.deps.stream) return;
    this.post({ type: 'stream', state: this.deps.stream.state() });
  }

  /** Opens/closes the Appearance section (title-bar gear). */
  async toggleSettings() {
    if (!this.view) {
      // Reveal the sidebar first; the view resolves and then gets the message.
      await vscode.commands.executeCommand(`${SidebarProvider.viewId}.focus`);
    }
    this.view?.show?.(true);
    this.post({ type: 'toggleSettings' });
  }

  /** Call when settings changed elsewhere (e.g. VS Code Settings UI). */
  refreshSettings() {
    if (!this.deps.isLocked()) {
      this.post({ type: 'settings', settings: this.deps.getSettings() });
    }
  }

  /** Reveals the sidebar (e.g. to unlock). */
  async reveal() {
    await vscode.commands.executeCommand(`${SidebarProvider.viewId}.focus`);
  }

  resolveWebviewView(view: vscode.WebviewView) {
    this.view = view;
    view.webview.options = { enableScripts: true };
    view.webview.html = this.html(view.webview);
    view.webview.onDidReceiveMessage(async (msg: FromView) => {
      const url = String((msg as { url?: unknown }).url ?? '');
      if (this.deps.isLocked() && !ALLOWED_WHILE_LOCKED.has(msg.type)) {
        await this.postLockState();
        return;
      }
      switch (msg.type) {
        case 'ready':
          await this.postLockState();
          break;
        case 'openLock':
          this.deps.openLock();
          break;
        case 'play':
          this.post({ type: 'result', error: await this.deps.play(url) });
          break;
        case 'save': {
          const error = await this.deps.save(url);
          this.post({ type: 'result', error, saved: !error });
          break;
        }
        case 'toggleSave':
          await this.deps.toggleSave(url);
          break;
        case 'removeSaved':
          await this.deps.saved.remove(url);
          break;
        case 'remove':
          await this.deps.history.remove(url);
          break;
        case 'clear':
          await this.deps.history.clear();
          break;
        case 'previewSettings':
          this.deps.previewSettings(normalizeSettings(msg.settings));
          break;
        case 'saveSettings':
          await this.deps.saveSettings(normalizeSettings(msg.settings));
          break;
        case 'resetSettings':
          await this.deps.saveSettings(DEFAULT_SETTINGS);
          break;
        case 'openHome':
          await this.deps.openHome();
          break;
        case 'openBrowser':
          await this.deps.openBrowser();
          break;
        case 'streamStart':
          await this.deps.stream?.start(String(msg.title ?? '').slice(0, 60));
          break;
        case 'streamStop':
          this.deps.stream?.stop();
          break;
        case 'streamJoin':
          await this.deps.stream?.join(String(msg.id ?? ''));
          break;
        case 'streamLeave':
          this.deps.stream?.leave();
          break;
        case 'streamVolume':
          await this.deps.stream?.setVolume(Number(msg.v));
          break;
      }
    });
  }

  private post(msg: unknown) {
    void this.view?.webview.postMessage(msg);
  }

  private postLists() {
    if (this.deps.isLocked()) {
      return;
    }
    const saved = this.deps.saved.items();
    const savedKeys = new Set(saved.map((e) => e.url));
    const recent = this.deps.history.items().map((e: HistoryEntry) => {
      const key = this.deps.canonical(e.url);
      return { ...e, saved: !!key && savedKeys.has(key) };
    });
    this.post({ type: 'lists', recent, saved });
  }

  private html(webview: vscode.Webview): string {
    const nonce = Math.random().toString(36).slice(2) + Date.now().toString(36);
    return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy"
  content="default-src 'none'; style-src ${webview.cspSource} 'unsafe-inline'; script-src 'nonce-${nonce}'; img-src https://i.ytimg.com;">
<style>
  body { padding: 8px 12px; color: var(--vscode-foreground); font-family: var(--vscode-font-family); font-size: var(--vscode-font-size); }
  form { display: flex; flex-direction: column; gap: 6px; }
  .buttons { display: flex; gap: 6px; }
  input {
    width: 100%; box-sizing: border-box; padding: 5px 7px;
    color: var(--vscode-input-foreground); background: var(--vscode-input-background);
    border: 1px solid var(--vscode-input-border, transparent); border-radius: 2px; outline: none;
  }
  input:focus { border-color: var(--vscode-focusBorder); }
  button.primary, button.secondary {
    padding: 5px 8px; border: 0; border-radius: 2px; cursor: pointer;
    color: var(--vscode-button-foreground); background: var(--vscode-button-background);
  }
  button.primary { flex: 1; }
  button.primary:hover { background: var(--vscode-button-hoverBackground); }
  button.secondary { color: var(--vscode-button-secondaryForeground); background: var(--vscode-button-secondaryBackground); }
  button.secondary:hover { background: var(--vscode-button-secondaryHoverBackground); }
  #sites { margin-top: 2px; }
  #sites button { flex: 1; }
  #error { min-height: 1em; font-size: 12px; }
  #error.bad { color: var(--vscode-errorForeground); }
  h3 { display: flex; justify-content: space-between; align-items: center; margin: 14px 0 6px;
       font-size: 11px; text-transform: uppercase; letter-spacing: .04em; opacity: .8; }
  .link { background: none; border: 0; padding: 0; cursor: pointer; color: var(--vscode-textLink-foreground); font-size: 11px; }
  ul { list-style: none; margin: 0; padding: 0; }
  li { display: flex; align-items: center; gap: 8px; padding: 4px; border-radius: 3px; cursor: pointer; }
  li:hover { background: var(--vscode-list-hoverBackground); }
  li img { width: 64px; height: 36px; object-fit: cover; border-radius: 2px; flex: none; background: #000; }
  li .text { flex: 1; min-width: 0; }
  li .title { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  li .sub { font-size: 11px; opacity: .7; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  li .btn { visibility: hidden; background: none; border: 0; color: inherit; cursor: pointer; opacity: .75;
            padding: 2px; display: grid; place-items: center; border-radius: 3px; font-size: 14px; line-height: 1; }
  li .btn:hover { opacity: 1; background: var(--vscode-toolbar-hoverBackground); }
  li:hover .btn, li .btn.on { visibility: visible; }
  li .btn.on { color: var(--vscode-textLink-foreground); opacity: 1; }
  li .btn svg { width: 14px; height: 14px; }
  .empty { opacity: .6; font-size: 12px; }
  .actions { display: flex; align-items: center; gap: 8px; }
  .icon { background: none; border: 0; padding: 2px; cursor: pointer; color: var(--vscode-foreground);
          opacity: .75; border-radius: 3px; display: grid; place-items: center; }
  .icon:hover, .icon.on { opacity: 1; background: var(--vscode-toolbar-hoverBackground); }
  .icon svg { width: 14px; height: 14px; fill: currentColor; }
  #settings { margin: 6px 0 4px; padding: 8px 10px; border-radius: 4px;
              background: var(--vscode-sideBarSectionHeader-background, rgba(128,128,128,.1));
              border: 1px solid var(--vscode-widget-border, transparent); }
  .row { margin: 6px 0 10px; }
  .row label { display: flex; justify-content: space-between; font-size: 12px; margin-bottom: 4px; }
  .row label span:last-child { opacity: .7; font-variant-numeric: tabular-nums; }
  input[type=range] { width: 100%; accent-color: var(--vscode-button-background); padding: 0; border: 0; }
  .check { display: flex; align-items: center; gap: 6px; font-size: 12px; cursor: pointer; }
  .check input { width: auto; margin: 0; }
  select { width: 100%; padding: 4px; color: var(--vscode-dropdown-foreground); background: var(--vscode-dropdown-background);
           border: 1px solid var(--vscode-dropdown-border, transparent); border-radius: 2px; }
  .settings-foot { display: flex; justify-content: flex-end; margin-top: 6px; }
  h3.toggle { cursor: pointer; border-radius: 3px; padding: 3px 2px; margin-left: -2px; margin-right: -2px; }
  h3.toggle:hover, h3.toggle.on { opacity: 1; background: var(--vscode-toolbar-hoverBackground); }
  h3.toggle:focus-visible { outline: 1px solid var(--vscode-focusBorder); }
  .g { display: inline-flex; align-items: center; gap: 6px; }
  .g svg { width: 13px; height: 13px; fill: currentColor; }
  /* The "hidden" attribute must win over any display rule (e.g. the lock screen's flex). */
  [hidden] { display: none !important; }
  #lock { display: flex; flex-direction: column; align-items: center; text-align: center; gap: 10px; padding: 28px 4px; }
  #lock .icon-lock { width: 34px; height: 34px; fill: currentColor; opacity: .8; }
  #lock h2 { font-size: 14px; margin: 0; font-weight: 600; }
  #lock p { margin: 0; font-size: 12px; opacity: .75; }
  #pin { width: 120px; text-align: center; font-size: 22px; letter-spacing: 10px; padding: 6px 4px 6px 14px; }
  #pin-msg { min-height: 1.2em; font-size: 12px; }
  #pin-msg.bad { color: var(--vscode-errorForeground); }
  #lock .primary { width: 140px; flex: none; }
  .sform { flex-direction: row; gap: 6px; }
  .sform input { flex: 1; min-width: 0; }
  .sform .primary { flex: none; }
  .shint { margin: 4px 0 6px; }
  .live { margin: 4px 0 8px; padding: 6px 8px; border-radius: 4px; display: flex; flex-direction: column; gap: 4px;
          background: var(--vscode-sideBarSectionHeader-background, rgba(128,128,128,.1));
          border: 1px solid var(--vscode-widget-border, transparent); }
  .live .top { display: flex; align-items: center; gap: 6px; }
  .live .top b { flex: 1; min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .live .sub { font-size: 11px; opacity: .75; }
  .dot { width: 8px; height: 8px; border-radius: 50%; flex: none; background: var(--vscode-errorForeground); animation: blink 1.2s infinite; }
  @keyframes blink { 50% { opacity: .3; } }
  li.room { cursor: default; }
  li.room .ico { width: 22px; text-align: center; flex: none; font-size: 15px; }
  li.room button { flex: none; }
  li.room.on { background: var(--vscode-list-inactiveSelectionBackground); }
</style>
</head>
<body>
  <div id="lock" hidden>
    <svg class="icon-lock" viewBox="0 0 24 24"><path d="M12 2a5 5 0 0 0-5 5v3H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8a2 2 0 0 0-2-2h-1V7a5 5 0 0 0-5-5zm-3 5a3 3 0 1 1 6 0v3H9zm3 7a2 2 0 0 1 1 3.7V20h-2v-2.3A2 2 0 0 1 12 14z"/></svg>
    <h2 id="lock-title">LAN Chess is locked</h2>
    <p id="lock-hint">Unlock it with your PIN to use Media.</p>
    <button class="primary" id="pin-go">Unlock</button>
  </div>

  <div id="app" hidden>
  <form id="form">
    <input id="url" type="text" placeholder="Paste a YouTube link…" autocomplete="off" spellcheck="false">
    <div class="buttons">
      <button class="primary" type="submit">▶ Play in floating card</button>
      <button class="secondary" type="button" id="save-url" title="Save this link for later">Save</button>
    </div>
    <div id="error"></div>
  </form>
  <div class="buttons" id="sites">
    <button class="secondary" id="home" title="Browse youtube.com — no sign-in needed.">Open YouTube</button>
    <button class="secondary" id="browser" title="A small browser: search Google or open any website.">Open Browser</button>
  </div>

  <h3 id="streamHead" class="toggle" role="button" tabindex="0" title="Sound rooms: listen together on the network" aria-expanded="true">
    <span class="g">Streaming <span id="stream-count" class="empty"></span></span>
    <span class="chev" id="streamChev">▾</span>
  </h3>
  <div id="streamBox">
    <div id="hostForm">
      <form id="sform" class="sform">
        <input id="sname" type="text" maxlength="60" placeholder="Room name, like Lo-fi music" autocomplete="off" spellcheck="false">
        <button class="primary" type="submit" title="Everyone on the network can join and hear the sound of this computer">Start a room</button>
      </form>
      <div class="empty shint">Everyone on your network can join and hear <b>all</b> the sound of this computer (never the screen).</div>
    </div>
    <div id="hosting" class="live" hidden>
      <div class="top"><span class="dot"></span><b id="htitle"></b><button class="secondary" id="sstop" title="Close the room: nobody hears it any more">Stop</button></div>
      <div class="sub" id="hwho"></div>
    </div>
    <ul id="rooms"></ul>
    <div class="empty" id="rooms-empty">No rooms right now. When someone starts one, it shows here.</div>
    <div id="listenBox" class="live" hidden>
      <div class="sub" id="lstate"></div>
      <div class="row" style="margin:2px 0 0">
        <label for="vol"><span>Volume</span><span id="vol-val"></span></label>
        <input id="vol" type="range" min="0" max="100" step="5" value="80">
      </div>
    </div>
  </div>

  <h3 id="gear" class="toggle" role="button" tabindex="0" title="Appearance settings" aria-expanded="false">
    <span class="g">
      <svg viewBox="0 0 16 16"><path d="M9.1 1l.4 1.8c.4.1.8.3 1.1.5l1.6-1 1.3 1.3-1 1.6c.2.3.4.7.5 1.1L15 6.9v1.8l-1.8.4c-.1.4-.3.8-.5 1.1l1 1.6-1.3 1.3-1.6-1c-.3.2-.7.4-1.1.5L9.1 15H7.3l-.4-1.8c-.4-.1-.8-.3-1.1-.5l-1.6 1-1.3-1.3 1-1.6c-.2-.3-.4-.7-.5-1.1L1.6 9.1V7.3l1.8-.4c.1-.4.3-.8.5-1.1l-1-1.6 1.3-1.3 1.6 1c.3-.2.7-.4 1.1-.5L7.3 1h1.8zM8.2 5.5a2.6 2.6 0 1 0 0 5.2 2.6 2.6 0 0 0 0-5.2z"/></svg>
      Appearance
    </span>
    <span class="chev" id="chev">▸</span>
  </h3>

  <div id="settings" hidden>
    <div class="empty">Applies to all windows.</div>
    <div class="row">
      <label for="transparency"><span>Transparency</span><span id="transparency-val">0%</span></label>
      <input id="transparency" type="range" min="0" max="95" step="5" value="0">
    </div>
    <div class="row">
      <label for="darkness"><span>Darkness</span><span id="darkness-val">0%</span></label>
      <input id="darkness" type="range" min="0" max="80" step="5" value="0">
    </div>
    <label class="check"><input id="alwaysOnTop" type="checkbox" checked> Always on top</label>
    <label class="check" style="margin-top:6px"><input id="youtubeCompact" type="checkbox" checked> Compact YouTube when small</label>
    <div class="row" style="margin-top:10px">
      <label for="youtubeVideosIn"><span>YouTube videos play in</span></label>
      <select id="youtubeVideosIn">
        <option value="window">YouTube window</option>
        <option value="card">Floating card</option>
      </select>
    </div>
    <div class="settings-foot"><button class="link" id="reset">Reset to default</button></div>
  </div>

  <h3 id="recentHead" class="toggle" role="button" tabindex="0" title="Show or hide your recent videos" aria-expanded="false">
    <span class="g">Recent <span id="recent-count" class="empty"></span></span>
    <span class="actions"><button class="link" id="clear" hidden>Clear</button><span class="chev" id="recentChev">▸</span></span>
  </h3>
  <!-- Hidden until opened (so nobody sees what you watched); the choice is remembered. -->
  <div id="recentBox" hidden>
    <ul id="recent"></ul>
    <div class="empty" id="recent-empty">Videos you play will show up here.</div>
  </div>

  <h3><span>Saved</span><span class="actions"><span id="saved-count" class="empty"></span></span></h3>
  <ul id="saved"></ul>
  <div class="empty" id="saved-empty">Save videos with the bookmark icon (in Recent or on the floating card) or the Save button.</div>
  </div>

<script nonce="${nonce}">
  const vscode = acquireVsCodeApi();
  const $ = (id) => document.getElementById(id);
  const BOOKMARK = '<svg viewBox="0 0 16 16"><path fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round" d="M4 2h8v12l-4-3-4 3z"/></svg>';
  const BOOKMARK_FILLED = '<svg viewBox="0 0 16 16"><path fill="currentColor" d="M4 2h8v12l-4-3-4 3z"/></svg>';

  const setMsg = (text, bad) => { $('error').textContent = text || ''; $('error').classList.toggle('bad', !!bad); };

  $('form').addEventListener('submit', (e) => {
    e.preventDefault();
    const url = $('url').value.trim();
    if (!url) { setMsg('Paste a link first.', true); return; }
    setMsg('');
    vscode.postMessage({ type: 'play', url });
  });
  $('save-url').onclick = () => {
    const url = $('url').value.trim();
    if (!url) { setMsg('Paste a link first.', true); return; }
    setMsg('');
    vscode.postMessage({ type: 'save', url });
  };
  $('clear').onclick = () => vscode.postMessage({ type: 'clear' });
  $('home').onclick = () => vscode.postMessage({ type: 'openHome' });
  $('browser').onclick = () => vscode.postMessage({ type: 'openBrowser' });

  // ---- Card settings ----
  const state = vscode.getState() || {};
  const showSettings = (open) => {
    $('settings').hidden = !open;
    $('gear').classList.toggle('on', open);
    $('gear').setAttribute('aria-expanded', String(open));
    $('chev').textContent = open ? '▾' : '▸';
    vscode.setState({ ...(vscode.getState() || {}), settingsOpen: open });
  };
  showSettings(!!state.settingsOpen);
  $('gear').onclick = () => showSettings($('settings').hidden);
  $('gear').onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); showSettings($('settings').hidden); } };

  // ---- Recent: closed unless opened (remembered) ----
  let recentCount = 0;
  const showRecent = (open) => {
    $('recentBox').hidden = !open;
    $('recentHead').classList.toggle('on', open);
    $('recentHead').setAttribute('aria-expanded', String(open));
    $('recentChev').textContent = open ? '▾' : '▸';
    $('clear').hidden = !open || recentCount === 0;
    vscode.setState({ ...(vscode.getState() || {}), recentOpen: open });
  };
  showRecent(!!state.recentOpen);
  $('recentHead').onclick = (e) => { if (e.target.id !== 'clear') showRecent($('recentBox').hidden); };
  $('recentHead').onkeydown = (e) => { if (e.target === $('recentHead') && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); showRecent($('recentBox').hidden); } };
  $('clear').addEventListener('click', (e) => e.stopPropagation());

  // ---- Streaming: sound rooms (open by default; folding is remembered) ----
  const showStream = (open) => {
    $('streamBox').hidden = !open;
    $('streamHead').classList.toggle('on', !open);
    $('streamHead').setAttribute('aria-expanded', String(open));
    $('streamChev').textContent = open ? '▾' : '▸';
    vscode.setState({ ...(vscode.getState() || {}), streamClosed: !open });
  };
  showStream(!state.streamClosed);
  $('streamHead').onclick = () => showStream($('streamBox').hidden);
  $('streamHead').onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); showStream($('streamBox').hidden); } };
  $('sform').addEventListener('submit', (e) => {
    e.preventDefault();
    vscode.postMessage({ type: 'streamStart', title: $('sname').value.trim() });
  });
  $('sstop').onclick = () => vscode.postMessage({ type: 'streamStop' });
  let volTimer = 0;
  $('vol').addEventListener('input', () => {
    $('vol-val').textContent = $('vol').value + '%';
    clearTimeout(volTimer);
    volTimer = setTimeout(() => vscode.postMessage({ type: 'streamVolume', v: Number($('vol').value) }), 80);
  });
  const LISTEN_TEXT = {
    connecting: 'Connecting…',
    on: '🎧 Listening',
    quiet: '🎧 Listening (no sound right now)',
    lost: 'The connection was lost. Click Listen again.',
    full: 'The room is full.',
  };
  function renderStream(s) {
    const h = s.hosting;
    $('hostForm').hidden = !!h;
    $('hosting').hidden = !h;
    if (h) {
      $('htitle').textContent = h.starting ? 'Opening your room…' : h.title;
      $('hwho').textContent = h.starting ? '' : h.listeners.length
        ? h.listeners.length + ' listening: ' + h.listeners.join(', ')
        : 'Room open. Nobody listening yet. Everything this computer plays goes to the listeners.';
    }
    $('rooms').textContent = '';
    for (const r of s.rooms) {
      const li = document.createElement('li');
      li.className = 'room' + (r.listening ? ' on' : '');
      li.title = r.name + "'s room: " + r.title;
      const ico = document.createElement('span'); ico.className = 'ico'; ico.textContent = r.listening ? '🎧' : '🔊';
      const text = document.createElement('div'); text.className = 'text';
      const t = document.createElement('div'); t.className = 'title'; t.textContent = r.title;
      const sub = document.createElement('div'); sub.className = 'sub';
      sub.textContent = r.name + ' · ' + (r.n ? r.n + ' listening' : 'nobody listening yet');
      text.append(t, sub);
      const b = document.createElement('button');
      b.className = r.listening ? 'secondary' : 'primary';
      b.textContent = r.listening ? 'Leave' : 'Listen';
      b.onclick = () => vscode.postMessage(r.listening ? { type: 'streamLeave' } : { type: 'streamJoin', id: r.id });
      li.append(ico, text, b);
      $('rooms').append(li);
    }
    $('rooms-empty').hidden = s.rooms.length > 0;
    $('stream-count').textContent = s.rooms.length ? String(s.rooms.length) : '';
    $('listenBox').hidden = !s.listen;
    if (s.listen) $('lstate').textContent = LISTEN_TEXT[s.listen.state] || '';
    if (document.activeElement !== $('vol')) {
      $('vol').value = s.volume;
      $('vol-val').textContent = s.volume + '%';
    }
  }

  const readSettings = () => ({
    transparency: Number($('transparency').value),
    darkness: Number($('darkness').value),
    alwaysOnTop: $('alwaysOnTop').checked,
    youtubeCompact: $('youtubeCompact').checked,
    youtubeVideosIn: $('youtubeVideosIn').value,
  });
  const showValues = () => {
    $('transparency-val').textContent = $('transparency').value + '%';
    $('darkness-val').textContent = $('darkness').value + '%';
  };
  for (const id of ['transparency', 'darkness']) {
    // Live preview while dragging, save when released.
    $(id).addEventListener('input', () => { showValues(); vscode.postMessage({ type: 'previewSettings', settings: readSettings() }); });
    $(id).addEventListener('change', () => vscode.postMessage({ type: 'saveSettings', settings: readSettings() }));
  }
  $('alwaysOnTop').addEventListener('change', () => vscode.postMessage({ type: 'saveSettings', settings: readSettings() }));
  $('youtubeCompact').addEventListener('change', () => vscode.postMessage({ type: 'saveSettings', settings: readSettings() }));
  $('youtubeVideosIn').addEventListener('change', () => vscode.postMessage({ type: 'saveSettings', settings: readSettings() }));
  $('reset').onclick = () => vscode.postMessage({ type: 'resetSettings' });

  function applySettingsToUi(s) {
    $('transparency').value = s.transparency;
    $('darkness').value = s.darkness;
    $('alwaysOnTop').checked = s.alwaysOnTop;
    $('youtubeCompact').checked = s.youtubeCompact;
    $('youtubeVideosIn').value = s.youtubeVideosIn;
    showValues();
  }

  // ---- Lists ----
  function iconButton(html, title, cls, onClick) {
    const b = document.createElement('button');
    b.className = 'btn ' + (cls || '');
    b.title = title;
    b.innerHTML = html;
    b.onclick = (e) => { e.stopPropagation(); onClick(); };
    return b;
  }

  function row(it, buttons) {
    const li = document.createElement('li');
    li.title = it.title;
    const img = document.createElement('img');
    if (it.thumbnail) img.src = it.thumbnail;
    img.alt = '';
    const text = document.createElement('div');
    text.className = 'text';
    const t = document.createElement('div'); t.className = 'title'; t.textContent = it.title;
    const s = document.createElement('div'); s.className = 'sub'; s.textContent = it.provider;
    text.append(t, s);
    li.append(img, text, ...buttons);
    li.onclick = () => vscode.postMessage({ type: 'play', url: it.url });
    return li;
  }

  function renderLists({ recent, saved }) {
    $('recent').textContent = '';
    $('recent-empty').hidden = recent.length > 0;
    recentCount = recent.length;
    $('recent-count').textContent = recent.length ? String(recent.length) : '';
    $('clear').hidden = $('recentBox').hidden || recent.length === 0;
    for (const it of recent) {
      $('recent').append(row(it, [
        iconButton(it.saved ? BOOKMARK_FILLED : BOOKMARK, it.saved ? 'Remove from Saved' : 'Save', it.saved ? 'on' : '',
          () => vscode.postMessage({ type: 'toggleSave', url: it.url })),
        iconButton('×', 'Remove from Recent', '', () => vscode.postMessage({ type: 'remove', url: it.url })),
      ]));
    }

    $('saved').textContent = '';
    $('saved-empty').hidden = saved.length > 0;
    $('saved-count').textContent = saved.length ? String(saved.length) : '';
    for (const it of saved) {
      $('saved').append(row(it, [
        iconButton('×', 'Remove from Saved', '', () => vscode.postMessage({ type: 'removeSaved', url: it.url })),
      ]));
    }
  }

  window.addEventListener('message', ({ data }) => {
    if (data.type === 'result') {
      setMsg(data.error || (data.saved ? 'Saved.' : ''), !!data.error);
      if (!data.error) $('url').value = '';
    } else if (data.type === 'lists') {
      renderLists(data);
    } else if (data.type === 'settings') {
      applySettingsToUi(data.settings);
    } else if (data.type === 'toggleSettings') {
      showSettings($('settings').hidden);
      if (!$('settings').hidden) $('gear').scrollIntoView({ block: 'nearest' });
    } else if (data.type === 'stream') {
      renderStream(data.state);
    } else if (data.type === 'lockState') {
      renderLock(data);
    }
  });

  // ---- Lock: LAN Chess's own PIN lock covers Media too ----
  function wipeData() {
    // Remove anything private from the page while locked.
    $('recent').textContent = '';
    $('saved').textContent = '';
    $('rooms').textContent = '';
    $('hwho').textContent = '';
    $('htitle').textContent = '';
    $('url').value = '';
    setMsg('');
  }
  function renderLock(d) {
    const locked = d.state === 'locked';
    $('lock').hidden = !locked;
    $('app').hidden = locked;
    if (locked) wipeData();
  }
  $('pin-go').onclick = () => vscode.postMessage({ type: 'openLock' });

  vscode.postMessage({ type: 'ready' });
</script>
</body>
</html>`;
  }
}
