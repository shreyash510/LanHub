import * as path from 'path';
import { CardHandlers, CardLog, FloatingCard } from './floatingCard';
import { History, HistoryEntry, Store } from './history';
import { PlayQueue, Track } from './queue';
import { searchYouTube, YtVideo } from './ytSearch';
import { providers, resolve } from './providers/registry';
import { cardUrl, PlayerServer } from './server';
import type { CardStatus } from './floatingCard';

export type NextResult = { title: string; at: number } | { error: string };

/** For the cmd terminal (in VS Code, and the vschat command): search, play (sound only), control, what is playing. */
export interface MediaText {
  search(query: string): Promise<YtVideo[]>;
  /** A link or video id. hidden = sound only. at = its place in the list (setList). Returns an error message, or undefined. */
  play(urlOrId: string, hidden: boolean, at?: number): Promise<string | undefined>;
  /** The list that next() goes through. */
  setList(list: Track[]): void;
  /** Play the next one: in the list, or else in Recent and Saved. */
  next(hidden: boolean): Promise<NextResult>;
  control(cmd: 'pause' | 'resume' | 'seek' | 'stop' | 'show' | 'hide', n?: number): void;
  /** Press YouTube's own "Skip Ad" if it shows. */
  skipAd(): Promise<'skipped' | 'ad' | 'none' | undefined>;
  status(): Promise<CardStatus | undefined>;
  lists(): { recent: HistoryEntry[]; saved: HistoryEntry[] };
  /** Save or unsave the video that is playing. Returns true if it is saved now. */
  toggleSaveCurrent(): Promise<boolean | undefined>;
}

export interface MediaCoreOptions {
  extensionPath: string;
  /** Where Recent and Saved are kept. */
  store: Store;
  findElectron: () => Promise<string | undefined>;
  log: CardLog;
  isLocked: () => boolean;
  onError?: CardHandlers['onError'];
}

/**
 * The part of Media with no VS Code in it: the player (floating card), Recent and Saved, the play list
 * and Next. The Media section (index.ts) and the vschat command (cli.ts) both use it.
 */
export function createMediaCore(o: MediaCoreOptions) {
  const server = new PlayerServer(path.join(o.extensionPath, 'media', 'player'));
  const history = new History(o.store, 'lanChess.media.recent', 20);
  const saved = new History(o.store, 'lanChess.media.saved', 500);
  const card = new FloatingCard(o.extensionPath, o.findElectron, o.log, {
    onPlayedFromHome: (watchUrl) => void recordPlayed(watchUrl),
    onToggleSave: (watchUrl) => void toggleSave(watchUrl),
    onError: o.onError,
  });

  const unsupported = () => `Not a supported link. Supported: ${providers.map((p) => p.label).join(', ')}`;
  /** Canonical page URL (key for Saved), e.g. https://www.youtube.com/watch?v=ID */
  const canonical = (url: string): string | undefined => {
    const m = resolve(url);
    return m && m.provider.getWatchUrl(m.item);
  };
  const queue = new PlayQueue(canonical);
  const savedIds = (): string[] =>
    saved.items().flatMap((e) => {
      const m = resolve(e.url);
      return m ? [m.item.id] : [];
    });

  /** Adds a link to `list` and fills in its title in the background. */
  const addToList = async (list: History, url: string, key: string) => {
    const match = resolve(url);
    if (!match) return;
    const { provider, item } = match;
    const known = [...history.items(), ...saved.items()].find((e) => canonical(e.url) === canonical(url) && e.title !== item.id)?.title;
    await list.add({ url: key, provider: provider.label, title: known ?? item.id, thumbnail: provider.getThumbnail?.(item) });
    if (!known) {
      void provider.fetchTitle?.(item).then((title) => {
        if (title && list.has(key)) void list.update(key, { title });
      });
    }
  };
  const recordPlayed = (url: string) => addToList(history, url, url.trim());
  const saveUrl = async (url: string): Promise<string | undefined> => {
    const key = canonical(url);
    if (!key) return unsupported();
    await addToList(saved, url, key);
    return undefined;
  };
  const toggleSave = async (url: string) => {
    const key = canonical(url);
    if (!key) return;
    if (saved.has(key)) await saved.remove(key);
    else await addToList(saved, url, key);
  };

  /** Plays a link in the floating card. Returns an error message, or undefined. */
  const playUrl = async (url: string, hidden = false, at?: number): Promise<string | undefined> => {
    if (o.isLocked()) return 'LAN Chess is locked.';
    const match = resolve(url);
    if (!match) return unsupported();
    try {
      const port = await server.start();
      await card.play(cardUrl(port, match.provider.id, match.item.id, match.item.startSeconds), hidden);
    } catch (err) {
      return `Could not start the player (${String(err)})`;
    }
    queue.played(url, at);
    await recordPlayed(url);
    return undefined;
  };
  /** Picked by hand in the panel: Next then goes through Recent and Saved, not an old search. */
  const playPicked = (url: string) => {
    queue.set([]);
    return playUrl(url);
  };
  const playNext = async (hidden: boolean): Promise<NextResult> => {
    if (queue.isEmpty) {
      // Kept as it is now, because playing changes the order of Recent.
      queue.set(queue.unique([...history.items(), ...saved.items()]));
      const now = await card.status();
      if (now?.id) queue.played(`https://www.youtube.com/watch?v=${now.id}`);
    }
    if (queue.isEmpty) return { error: 'no list yet. Search in the cmd terminal: /youtube <words>' };
    const t = queue.next();
    if (!t) return { error: 'that was the last one in the list. Type /youtube <words> in the cmd terminal for more' };
    const error = await playUrl(t.url, hidden, t.at);
    return error ? { error } : { title: t.title, at: t.at };
  };

  const syncSaved = () => card.setSavedIds(savedIds());
  syncSaved();
  saved.onDidChange(syncSaved);

  const text: MediaText = {
    search: (q) => searchYouTube(q),
    play: (urlOrId, hidden, at) => playUrl(/^[A-Za-z0-9_-]{11}$/.test(urlOrId) ? `https://www.youtube.com/watch?v=${urlOrId}` : urlOrId, hidden, at),
    setList: (list) => queue.set(list),
    next: playNext,
    control: (cmd, n) => card.control(cmd, n),
    skipAd: () => card.skip(),
    status: () => card.status(),
    lists: () => ({ recent: history.items(), saved: saved.items() }),
    toggleSaveCurrent: async () => {
      const st = await card.status();
      if (!st?.id) return undefined;
      const url = `https://www.youtube.com/watch?v=${st.id}`;
      await toggleSave(url);
      return saved.has(url);
    },
  };

  return {
    server,
    card,
    history,
    saved,
    canonical,
    unsupported,
    saveUrl,
    toggleSave,
    playUrl,
    playPicked,
    playNext,
    text,
    dispose() {
      card.dispose();
      server.dispose();
    },
  };
}
