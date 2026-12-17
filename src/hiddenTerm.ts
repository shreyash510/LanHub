import * as os from 'os';
import * as vscode from 'vscode';
import type { MediaText } from './media/core';
import { ChatNode } from './node';
import type { StreamControl } from './stream';
import { TermCore, TermHooks } from './termCore';

/**
 * Hide (default): the chat as a terminal named "cmd". It looks like a Windows
 * command prompt; messages are lines, typing + Enter sends. Media can be
 * searched and played from here, sound only (the video card stays hidden).
 * The screen itself is TermCore (termCore.ts), the same one the lanhub command uses.
 */
export class HiddenTerminal {
  private term?: vscode.Terminal;
  private readonly out = new vscode.EventEmitter<string>();
  private readonly core: TermCore;

  constructor(
    chat: ChatNode,
    media: () => MediaText,
    private readonly hooks: {
      /** The terminal's name, e.g. "cmd". */
      name: () => string;
      /** Back to the normal chat (closes this terminal). */
      show: (key?: string) => void;
      /** /notes: move the chat to the notes.txt tab (closes this terminal; music goes on). */
      toNotes: (key?: string) => void;
      /** Streaming (sound rooms). */
      stream: () => StreamControl | undefined;
    },
    /** PIN, notifications, files and screen sharing: the same as in the lanhub command. */
    features: Pick<TermHooks, 'pin' | 'notify' | 'notifyOn' | 'getFile' | 'sharing' | 'autoLock'> = {}
  ) {
    this.core = new TermCore(chat, media, {
      write: (s) => this.out.fire(s),
      cwdPath: () => vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? os.homedir(),
      show: (key) => hooks.show(key),
      toNotes: (key) => hooks.toNotes(key),
      stream: hooks.stream,
      ...features,
    });
  }

  /** A short line from outside (like "X opened a sound room"). */
  notice(text: string) {
    if (this.term) this.core.notice(text);
  }

  get isOpen() {
    return !!this.term;
  }
  get chatKey() {
    return this.core.key;
  }
  /** Is this terminal in front of the user right now? */
  get looking() {
    return !!this.term && this.core.mode === 'chat' && vscode.window.activeTerminal === this.term && vscode.window.state.focused;
  }

  /** mode 'yt': open (or switch) straight into media mode (from the Media section's eye button). */
  open(key: string | undefined, mode: 'chat' | 'yt' = 'chat') {
    if (this.term) {
      this.core.switchTo(key, mode);
      this.term.show(false);
      return;
    }
    this.core.key = key;
    const pty: vscode.Pseudoterminal = {
      onDidWrite: this.out.event,
      open: () => this.core.begin(this.core.key, mode),
      close: () => this.closed(),
      handleInput: (d) => this.core.input(d),
      setDimensions: (d) => this.core.setColumns(d.columns),
    };
    this.term = vscode.window.createTerminal({ name: this.hooks.name(), pty, iconPath: new vscode.ThemeIcon('terminal-cmd'), isTransient: true });
    this.term.show(false);
  }

  close() {
    const t = this.term;
    this.closed();
    t?.dispose();
  }

  private closed() {
    this.core.end();
    this.term = undefined;
  }

  /** New messages since last time (call after any change). */
  refresh() {
    this.core.refresh();
  }
}
