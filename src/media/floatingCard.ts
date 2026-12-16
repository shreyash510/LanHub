import { ChildProcess, spawn } from 'child_process';
import * as path from 'path';
import { CardSettings, DEFAULT_SETTINGS } from './settings';

/** Where the player writes its log lines (VS Code's output channel, or nothing in the vschat command). */
export interface CardLog {
  append(s: string): void;
  appendLine(s: string): void;
}

export interface CardHandlers {
  /** A video was opened from the YouTube window. */
  onPlayedFromHome?: (watchUrl: string) => void;
  /** The card's bookmark button was clicked. */
  onToggleSave?: (watchUrl: string) => void;
  /** The player could not start. */
  onError?: (message: string) => void;
}

/**
 * Launches and talks to the Electron process (floating card + YouTube window + browser). From vscode-media.
 * No VS Code in here, so the vschat command (cli.ts) can play music too.
 */
export class FloatingCard {
  private proc?: ChildProcess;
  /** Set while Electron is being located/downloaded and started. */
  private starting?: Promise<ChildProcess | undefined>;
  private settings: CardSettings = DEFAULT_SETTINGS;
  private savedIds: string[] = [];

  constructor(
    private readonly extensionPath: string,
    /** Finds Electron: the same copy LAN Chess uses for its other windows (downloaded once if needed). */
    private readonly findElectron: () => Promise<string | undefined>,
    private readonly log: CardLog,
    private readonly handlers: CardHandlers = {},
  ) {}

  /** `hidden`: sound only, the card window stays out of sight (LAN Chess cmd terminal). */
  async play(pageUrl: string, hidden = false) {
    if (this.proc) {
      this.proc.send({ type: 'play', url: pageUrl, hidden });
      return;
    }
    const launchedByUs = !this.starting;
    const proc = await this.getProcess(pageUrl, hidden);
    // If another call was already starting Electron, send our URL once it is up.
    if (proc && !launchedByUs) {
      proc.send({ type: 'play', url: pageUrl, hidden });
    }
  }

  get isRunning() {
    return !!this.proc;
  }

  /** pause · resume · seek (n seconds) · stop · show (the card) · hide (sound only). */
  control(cmd: 'pause' | 'resume' | 'seek' | 'stop' | 'show' | 'hide', n = 0) {
    if (this.proc?.connected) this.proc.send({ type: 'control', cmd, n });
  }

  /** Auto-lock: hide the video windows but keep playing (false = show the same ones again). */
  privacy(hide: boolean) {
    if (this.proc?.connected) this.proc.send({ type: 'privacy', hide });
  }

  /** What is playing (title, seconds, playing?), or undefined if nothing. */
  status(): Promise<CardStatus | undefined> {
    return this.ask('status');
  }

  /** Press YouTube's own "Skip Ad" if it shows. 'skipped' · 'ad' (no Skip button yet) · 'none'. */
  async skip(): Promise<'skipped' | 'ad' | 'none' | undefined> {
    return (await this.ask('skip'))?.skip;
  }

  /** Auto-skip: press "Skip Ad" by itself as soon as it shows. */
  setAutoSkip(on: boolean) {
    this.autoSkip = on;
    if (this.proc?.connected) this.proc.send({ type: 'autoSkip', on });
  }
  private autoSkip = true;

  private ask(type: 'status' | 'skip'): Promise<CardStatus | undefined> {
    const proc = this.proc;
    if (!proc?.connected) return Promise.resolve(undefined);
    const req = ++this.reqs;
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.waiting.delete(req);
        resolve(undefined);
      }, 2000);
      this.waiting.set(req, (st) => {
        clearTimeout(timer);
        resolve(st);
      });
      proc.send({ type, req });
    });
  }
  private reqs = 0;
  private waiting = new Map<number, (s: CardStatus | undefined) => void>();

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

  private getProcess(firstUrl?: string, hidden = false): Promise<ChildProcess | undefined> {
    if (this.proc) {
      return Promise.resolve(this.proc);
    }
    if (!this.starting) {
      this.starting = this.launch(firstUrl, hidden).finally(() => {
        this.starting = undefined;
      });
    }
    return this.starting;
  }

  private async launch(firstUrl?: string, hidden = false): Promise<ChildProcess | undefined> {
    const exe = await this.findElectron();
    if (!exe) {
      return undefined;
    }
    const env = { ...process.env };
    // VS Code's extension host sets this; it would make Electron behave like plain Node.
    delete env.ELECTRON_RUN_AS_NODE;

    const mainJs = path.join(this.extensionPath, 'media', 'player', 'main.js');
    // (A plain word after a web address makes Electron refuse to start on Windows, so this is a --switch.)
    const proc = spawn(exe, firstUrl ? [mainJs, firstUrl, ...(hidden ? ['--lc-sound-only'] : [])] : [mainJs], {
      env,
      stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
    });
    proc.on('message', (m: { type?: string; url?: unknown; req?: number; status?: CardStatus }) => {
      if (m?.type === 'status' && typeof m.req === 'number') {
        const done = this.waiting.get(m.req);
        this.waiting.delete(m.req);
        done?.(m.status && m.status.open ? m.status : undefined);
        return;
      }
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
      this.handlers.onError?.(`LAN Chess Media: could not open the player (${err.message})`);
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
    proc.send({ type: 'autoSkip', on: this.autoSkip });
    return proc;
  }
}

/** What the card is playing. */
export interface CardStatus {
  open: boolean;
  /** true = sound only (card out of sight). */
  hidden?: boolean;
  id?: string;
  title?: string;
  cur?: number;
  dur?: number;
  playing?: boolean;
  /** An ad is showing. */
  ad?: boolean;
  /** Answer to a skip: 'skipped' · 'ad' · 'none'. */
  skip?: 'skipped' | 'ad' | 'none';
}
