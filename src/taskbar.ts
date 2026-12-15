import { ChildProcess, spawn } from 'child_process';

/**
 * Windows taskbar: flash the VS Code button and show a red count on its icon.
 * Uses a small PowerShell helper (media/taskbar.ps1) that stays running and
 * reads one command per line. Does nothing on other systems.
 */
export class Taskbar {
  private proc?: ChildProcess;
  private starts = 0;
  private lastBadge = 0;

  constructor(
    private readonly scriptPath: string,
    /** Text in this VS Code window's title (the folder name), to pick the right window. */
    private readonly hint: string
  ) {}

  private send(line: string) {
    if (process.platform !== 'win32') return;
    if (!this.proc || this.proc.exitCode !== null || this.proc.killed) {
      if (this.starts >= 3) return; // it keeps failing: give up quietly
      this.starts++;
      this.proc = spawn(
        'powershell.exe',
        [
          '-NoProfile',
          '-NonInteractive',
          '-ExecutionPolicy',
          'Bypass',
          '-File',
          this.scriptPath,
          '-StartPid',
          String(process.pid),
          '-Hint',
          this.hint,
        ],
        { windowsHide: true, stdio: ['pipe', 'ignore', 'ignore'] }
      );
      this.proc.on('error', () => undefined);
      this.proc.stdin?.on('error', () => undefined);
    }
    this.proc.stdin?.write(line + '\n');
  }

  /** Flash the taskbar button until VS Code comes to the front. */
  flash() {
    this.send('flash');
  }

  /** Show the count on the taskbar icon (0 removes it). */
  badge(n: number) {
    if (n === this.lastBadge) return;
    this.lastBadge = n;
    this.send(`badge ${n}`);
  }

  dispose() {
    if (this.proc && this.proc.exitCode === null) {
      try {
        this.proc.stdin?.write('badge 0\n');
        this.proc.stdin?.end();
      } catch {
        /* already gone */
      }
      const p = this.proc;
      setTimeout(() => p.kill(), 1000).unref();
    }
    this.proc = undefined;
  }
}
