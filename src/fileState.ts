import * as fs from 'fs';
import * as path from 'path';

/** When and how big: changes when the file was written again. */
const stampOf = (s: fs.Stats) => `${s.mtimeMs}:${s.size}`;

/**
 * A small key/value store in a JSON file (vscode.Memento-like), so VS Code and the vschat command
 * share it (VS Code's own globalState cannot be read from outside VS Code).
 * The file is read again when it changed on disk, so the other side's writes show up.
 */
export class FileState {
  private data: Record<string, unknown> = {};
  private stamp = '';

  constructor(private readonly file: string) {}

  get exists() {
    return fs.existsSync(this.file);
  }

  get<T>(key: string, defaultValue: T): T {
    this.reload();
    return key in this.data ? (this.data[key] as T) : defaultValue;
  }

  async update(key: string, value: unknown): Promise<void> {
    this.reload();
    if (value === undefined) delete this.data[key];
    else this.data[key] = value;
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      const tmp = `${this.file}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(this.data));
      fs.renameSync(tmp, this.file);
      this.stamp = stampOf(fs.statSync(this.file));
    } catch {
      // disk problem: kept in memory, written on the next change
    }
  }

  private reload() {
    let mtime: string;
    try {
      mtime = stampOf(fs.statSync(this.file));
    } catch {
      return; // no file yet
    }
    if (mtime === this.stamp) return;
    this.stamp = mtime;
    try {
      const d = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      this.data = d && typeof d === 'object' && !Array.isArray(d) ? d : {};
    } catch {
      // half-written or broken: keep what we have
    }
  }
}
