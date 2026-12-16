import { EventEmitter } from 'events';

export interface HistoryEntry {
  url: string;
  provider: string;
  title: string;
  thumbnail?: string;
  playedAt: number;
}

/** Minimal key/value store (vscode.Memento-compatible) so this is testable without VS Code. */
export interface Store {
  get<T>(key: string, defaultValue: T): T;
  update(key: string, value: unknown): Thenable<void>;
}

/**
 * A persisted list of videos, newest first, de-duplicated by URL.
 * Used for both "Recent" (capped at 20) and "Saved" (capped at 500).
 */
export class History {
  private readonly emitter = new EventEmitter();

  constructor(
    private readonly store: Store,
    private readonly key = 'lanChess.media.recent',
    private readonly max = 20,
  ) {}

  items(): HistoryEntry[] {
    return this.store.get<HistoryEntry[]>(this.key, []);
  }

  has(url: string): boolean {
    return this.items().some((e) => e.url === url);
  }

  async add(entry: Omit<HistoryEntry, 'playedAt'>) {
    const rest = this.items().filter((e) => e.url !== entry.url);
    await this.save([{ ...entry, playedAt: Date.now() }, ...rest].slice(0, this.max));
  }

  /** Updates fields of an existing entry without changing its position. */
  async update(url: string, changes: Partial<Omit<HistoryEntry, 'url'>>) {
    await this.save(this.items().map((e) => (e.url === url ? { ...e, ...changes } : e)));
  }

  async remove(url: string) {
    await this.save(this.items().filter((e) => e.url !== url));
  }

  async clear() {
    await this.save([]);
  }

  onDidChange(listener: () => void) {
    this.emitter.on('change', listener);
  }

  private async save(items: HistoryEntry[]) {
    await this.store.update(this.key, items);
    this.emitter.emit('change');
  }
}
