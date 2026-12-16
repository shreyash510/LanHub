import { ChildProcess, spawn } from 'child_process';
import * as path from 'path';
import * as vscode from 'vscode';
import { findElectron } from '../chatWindow';
import { CardSettings, DEFAULT_SETTINGS } from './settings';

/** Launches and talks to the Electron process (floating card + YouTube window + browser). From vscode-media. */
export class FloatingCard {
  private proc?: ChildProcess;
  /** Set while Electron is being located/downloaded and started. */
  private starting?: Promise<ChildProcess | undefined>;
  private settings: CardSettings = DEFAULT_SETTINGS;
  private savedIds: string[] = [];

  constructor(
    private readonly extensionPath: string,
    /** Where a downloaded Electron runtime is kept (extension global storage). */
    private readonly storagePath: string,
    private readonly log: vscode.OutputChannel,
    private readonly handlers: {
      /** A video was opened from the YouTube window. */
      onPlayedFromHome?: (watchUrl: string) => void;
      /** The card's bookmark button was clicked. */
      onToggleSave?: (watchUrl: string) => void;
    } = {},
  ) {}

  async play(pageUrl: string) {
    if (this.proc) {
      this.proc.send({ type: 'play', url: pageUrl });
      return;
    }
    const launchedByUs = !this.starting;
    const proc = await this.getProcess(pageUrl);
    // If another call was already starting Electron, send our URL once it is up.
    if (proc && !launchedByUs) {
      proc.send({ type: 'play', url: pageUrl });
    }
  }

  /** Opens the YouTube window. `cardBase` = http://127.0.0.1:PORT/card/youtube */
  async openHome(cardBase: string) {
    const proc = await this.getProcess();
    proc?.send({ type: 'home', cardBase });
  }

  /** Opens the general browser window (search or any website). */
  async openBrowser() {
    const proc = await this.getProcess();
    proc?.send({ type: 'browser' });
  }

  /** Which video ids are saved (the card shows a filled bookmark for those). */
  setSavedIds(ids: string[]) {
    this.savedIds = ids;
    if (this.proc?.connected) {
      this.proc.send({ type: 'savedIds', ids });
    }
  }

  /** Applies appearance settings now (if open) and to future windows. */
  applySettings(settings: CardSettings) {
    this.settings = settings;
    if (this.proc?.connected) {
      this.proc.send({ type: 'settings', settings });
    }
  }

  dispose() {
    if (this.proc) {
      if (this.proc.connected) {
        this.proc.send({ type: 'quit' });
      }
      this.proc.kill();
      this.proc = undefined;
    }
  }

  private getProcess(firstUrl?: string): Promise<ChildProcess | undefined> {
    if (this.proc) {
      return Promise.resolve(this.proc);
    }
    if (!this.starting) {
      this.starting = this.launch(firstUrl).finally(() => {
        this.starting = undefined;
      });
    }
    return this.starting;
  }

  /** Finds Electron: the same copy LAN Chess uses for its other windows (downloaded once if needed). */
  private electronBinary(): Promise<string | undefined> {
    return findElectron(this.extensionPath, this.storagePath);
  }

  private async launch(firstUrl?: string): Promise<ChildProcess | undefined> {
    const exe = await this.electronBinary();
    if (!exe) {
      return undefined;
    }
    const env = { ...process.env };
    // VS Code's extension host sets this; it would make Electron behave like plain Node.
    delete env.ELECTRON_RUN_AS_NODE;

    const mainJs = path.join(this.extensionPath, 'media', 'player', 'main.js');
    const proc = spawn(exe, firstUrl ? [mainJs, firstUrl] : [mainJs], {
      env,
      stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
    });
    proc.on('message', (m: { type?: string; url?: unknown }) => {
      if (typeof m?.url !== 'string') {
        return;
      }
      if (m.type === 'played') {
        this.handlers.onPlayedFromHome?.(m.url);
      } else if (m.type === 'toggleSave') {
        this.handlers.onToggleSave?.(m.url);
      }
    });
    proc.stdout?.on('data', (d) => this.log.append(String(d)));
    proc.stderr?.on('data', (d) => this.log.append(String(d)));
    proc.on('error', (err) => {
      this.log.appendLine(`[ext] failed to start player: ${err.message}`);
      void vscode.window.showErrorMessage(`LAN Chess Media: could not open the player (${err.message})`);
    });
    proc.on('exit', (code) => {
      this.log.appendLine(`[ext] player exited (${code})`);
      if (this.proc === proc) {
        this.proc = undefined;
      }
    });
    this.proc = proc;
    proc.send({ type: 'settings', settings: this.settings });
    proc.send({ type: 'savedIds', ids: this.savedIds });
    return proc;
  }
}
