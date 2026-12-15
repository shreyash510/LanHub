import { ChildProcess, spawn } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { ensureElectron } from './electronRuntime';

export interface WindowOptions {
  /** 0 = solid … 0.9 = very see-through. */
  transparency: number;
  onTop: boolean;
  bounds?: { x: number; y: number; width: number; height: number };
  /** Background while the page loads. */
  bg: string;
}

export interface WindowHandlers {
  /** A message from the page (same as from the VS Code panel). */
  onMessage: (m: unknown) => void;
  onFocus: (focused: boolean) => void;
  onBounds: (b: WindowOptions['bounds']) => void;
  onClosed: () => void;
}

/**
 * The chat in its own window (an Electron window, like vscode-media's card),
 * so it can be moved anywhere and made see-through.
 */
export class ChatWindow {
  private proc?: ChildProcess;
  private starting?: Promise<void>;
  focused = false;

  constructor(
    private readonly extensionPath: string,
    private readonly storageDir: string,
    private readonly handlers: WindowHandlers
  ) {}

  get isOpen(): boolean {
    return !!this.proc;
  }

  /** Open the window with this page (or bring it to the front). */
  open(html: string, opts: WindowOptions): Promise<void> {
    if (this.proc) {
      this.show();
      return Promise.resolve();
    }
    this.starting ??= this.launch(html, opts).finally(() => (this.starting = undefined));
    return this.starting;
  }

  post(msg: unknown) {
    if (this.proc?.connected) this.proc.send({ type: 'post', msg });
  }

  settings(transparency: number, onTop: boolean) {
    if (this.proc?.connected) this.proc.send({ type: 'settings', opacity: 1 - transparency, onTop });
  }

  show() {
    if (this.proc?.connected) this.proc.send({ type: 'show' });
  }

  close() {
    const p = this.proc;
    if (!p) return;
    if (p.connected) p.send({ type: 'close' });
    setTimeout(() => p.kill(), 1500).unref();
  }

  private async launch(html: string, opts: WindowOptions) {
    const exe = await findElectron(this.extensionPath, this.storageDir);
    if (!exe) return;

    // The page is written to a file, so the window can open it.
    const dir = path.join(this.storageDir, 'window');
    fs.mkdirSync(dir, { recursive: true });
    const htmlFile = path.join(dir, 'chat.html');
    fs.writeFileSync(htmlFile, html);

    const env = { ...process.env };
    delete env.ELECTRON_RUN_AS_NODE; // set in VS Code's extension host; Electron must not act like Node
    const mainJs = path.join(this.extensionPath, 'media', 'window', 'main.js');
    const proc = spawn(exe, [mainJs], { env, stdio: ['ignore', 'ignore', 'ignore', 'ipc'], windowsHide: false });
    this.proc = proc;
    proc.on('message', (m: { type?: string; msg?: unknown; focused?: boolean; bounds?: WindowOptions['bounds'] }) => {
      if (!m || typeof m !== 'object') return;
      if (m.type === 'ready') {
        proc.send({ type: 'open', htmlFile, bounds: opts.bounds, opacity: 1 - opts.transparency, onTop: opts.onTop, bg: opts.bg });
      } else if (m.type === 'msg') this.handlers.onMessage(m.msg);
      else if (m.type === 'focus') {
        this.focused = !!m.focused;
        this.handlers.onFocus(this.focused);
      } else if (m.type === 'bounds' && m.bounds) this.handlers.onBounds(m.bounds);
    });
    const gone = () => {
      if (this.proc !== proc) return;
      this.proc = undefined;
      this.focused = false;
      this.handlers.onClosed();
    };
    proc.on('exit', gone);
    proc.on('error', (e) => {
      void vscode.window.showErrorMessage(`LAN Chess could not open a separate window (${e.message}).`);
      gone();
    });
  }
}

/**
 * Electron for the LAN Chess windows (chat window, screen sharing): vscode-media's copy if it is
 * there, else downloaded once (with a progress bar). Undefined (after telling the user) if it fails.
 */
export async function findElectron(extensionPath: string, storageDir: string): Promise<string | undefined> {
  try {
    return await vscode.window.withProgress(
      { location: vscode.ProgressLocation.Notification, title: 'LAN Chess: setting up windows (one time)' },
      async (p) => {
        let last = 0;
        return ensureElectron(
          extensionPath,
          path.join(storageDir, 'electron'),
          (message, percent) => {
            const increment = percent !== undefined ? Math.max(0, percent - last) : undefined;
            if (percent !== undefined) last = percent;
            p.report({ message, increment });
          },
          [path.join(path.dirname(storageDir), 'turbosoft.vscode-media')]
        );
      }
    );
  } catch (e) {
    void vscode.window.showErrorMessage(
      `LAN Chess could not set up its window (${(e as Error).message}). Check your internet connection and try again.`
    );
    return undefined;
  }
}

/** VS Code's colours for the window (it is not inside VS Code, so it does not get them by itself). */
export function themeCss(kind: vscode.ColorThemeKind): { css: string; bg: string; bodyClass: string } {
  const light = kind === vscode.ColorThemeKind.Light || kind === vscode.ColorThemeKind.HighContrastLight;
  const c: Record<string, string> = light
    ? {
        foreground: '#3b3b3b', 'sideBar-background': '#f8f8f8', 'editorWidget-background': '#f8f8f8',
        'widget-border': '#e5e5e5', 'badge-background': '#cccccc', 'badge-foreground': '#3b3b3b',
        'button-background': '#005fb8', 'button-foreground': '#ffffff', 'button-hoverBackground': '#0258a8',
        'button-secondaryBackground': '#e5e5e5', 'button-secondaryForeground': '#3b3b3b',
        'button-secondaryHoverBackground': '#cccccc', 'dropdown-background': '#ffffff', 'dropdown-border': '#cecece',
        'dropdown-foreground': '#3b3b3b', errorForeground: '#f85149', focusBorder: '#005fb8',
        'input-background': '#ffffff', 'input-border': '#cecece', 'input-foreground': '#3b3b3b',
        'inputValidation-errorBackground': '#f2dede', 'inputValidation-errorBorder': '#be1100',
        'list-activeSelectionBackground': '#e8e8e8', 'list-hoverBackground': '#f2f2f2',
        'list-inactiveSelectionBackground': '#e4e6f1', 'menu-background': '#ffffff', 'menu-border': '#cecece',
        'menu-foreground': '#3b3b3b', 'menu-selectionBackground': '#005fb8', 'menu-selectionForeground': '#ffffff',
        'toolbar-hoverBackground': 'rgba(184, 184, 184, 0.31)',
      }
    : {
        foreground: '#cccccc', 'sideBar-background': '#181818', 'editorWidget-background': '#202020',
        'widget-border': '#313131', 'badge-background': '#616161', 'badge-foreground': '#f8f8f8',
        'button-background': '#0078d4', 'button-foreground': '#ffffff', 'button-hoverBackground': '#026ec1',
        'button-secondaryBackground': '#313131', 'button-secondaryForeground': '#cccccc',
        'button-secondaryHoverBackground': '#3c3c3c', 'dropdown-background': '#313131', 'dropdown-border': '#3c3c3c',
        'dropdown-foreground': '#cccccc', errorForeground: '#f85149', focusBorder: '#0078d4',
        'input-background': '#313131', 'input-border': '#3c3c3c', 'input-foreground': '#cccccc',
        'inputValidation-errorBackground': '#5a1d1d', 'inputValidation-errorBorder': '#be1100',
        'list-activeSelectionBackground': '#04395e', 'list-hoverBackground': '#2a2d2e',
        'list-inactiveSelectionBackground': '#37373d', 'menu-background': '#1f1f1f', 'menu-border': '#454545',
        'menu-foreground': '#cccccc', 'menu-selectionBackground': '#0078d4', 'menu-selectionForeground': '#ffffff',
        'toolbar-hoverBackground': 'rgba(90, 93, 94, 0.31)',
      };
  const vars = Object.entries(c)
    .map(([k, v]) => `--vscode-${k}: ${v};`)
    .join(' ');
  const css =
    `:root { ${vars} --vscode-font-family: "Segoe WPC", "Segoe UI", system-ui, sans-serif; --vscode-font-size: 13px; ` +
    `--vscode-editor-font-family: Consolas, "Courier New", monospace; } ` +
    `html, body { background: var(--vscode-sideBar-background); color: var(--vscode-foreground); }`;
  return { css, bg: c['sideBar-background'], bodyClass: light ? 'vscode-light' : 'vscode-dark' };
}
