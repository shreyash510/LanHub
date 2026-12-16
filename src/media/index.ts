import * as path from 'path';
import * as vscode from 'vscode';
import { CardStatus, FloatingCard } from './floatingCard';
import { MediaButtons } from './buttons';
import { History, HistoryEntry } from './history';
import { PlayQueue, Track } from './queue';
import { searchYouTube, YtVideo } from './ytSearch';
import { providers, resolve } from './providers/registry';
import { cardUrl, PlayerServer } from './server';
import { CardSettings, DEFAULT_SETTINGS, normalizeSettings, SECTION } from './settings';
import { SidebarProvider, StreamDeps } from './sidebar';

/**
 * The Media section (brought over from vscode-media): play YouTube in a small
 * floating card, open youtube.com or a small browser in their own windows,
 * Recent and Saved videos, and appearance (transparency, darkness, on top).
 * The windows run in Electron (media/player/main.js). LAN Chess's PIN lock covers Media too.
 */
export interface Media {
  /**
   * Call when LAN Chess locks or unlocks. Locked by the user (🔒): the video windows close.
   * Locked by itself (auto-lock): they are only hidden and the sound goes on; unlocking brings them back.
   */
  lockChanged(locked: boolean, by?: 'user' | 'auto'): void;
  /** Forgot PIN: forget Recent and Saved too. */
  wipe(): Promise<void>;
  /** For the cmd terminal: search, play (sound only), control, what is playing. */
  text: MediaText;
  dispose(): void;
}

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

export type NextResult = { title: string; at: number } | { error: string };

export function setupMedia(
  context: vscode.ExtensionContext,
  storageDir: string,
  hooks: { isLocked: () => boolean; openLock: () => void; stream?: StreamDeps }
): Media {
  const log = vscode.window.createOutputChannel('LAN Chess Media');
  const server = new PlayerServer(path.join(context.extensionPath, 'media', 'player'));
  const history = new History(context.globalState, 'lanChess.media.recent', 20);
  const saved = new History(context.globalState, 'lanChess.media.saved', 500);
  const card = new FloatingCard(context.extensionPath, storageDir, log, {
    onPlayedFromHome: (watchUrl) => void recordPlayed(watchUrl),
    onToggleSave: (watchUrl) => void toggleSave(watchUrl),
  });

  const readSettings = (): CardSettings => {
    const c = vscode.workspace.getConfiguration(SECTION);
    return normalizeSettings({
      transparency: c.get('transparency'),
      darkness: c.get('darkness'),
      alwaysOnTop: c.get('alwaysOnTop'),
      youtubeCompact: c.get('youtubeCompact'),
      youtubeVideosIn: c.get('youtubeVideosIn'),
    });
  };
  const writeSettings = async (s: CardSettings) => {
    const c = vscode.workspace.getConfiguration(SECTION);
    const g = vscode.ConfigurationTarget.Global;
    // Defaults are stored as "unset", so settings.json stays clean.
    for (const k of Object.keys(DEFAULT_SETTINGS) as (keyof CardSettings)[]) {
      await c.update(k, s[k] === DEFAULT_SETTINGS[k] ? undefined : s[k], g);
    }
  };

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
    if (hooks.isLocked()) return 'LAN Chess is locked.';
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
  const openHome = async () => {
    if (hooks.isLocked()) return hooks.openLock();
    try {
      const port = await server.start();
      await card.openHome(`http://127.0.0.1:${port}/card/youtube`);
    } catch (err) {
      void vscode.window.showErrorMessage(`LAN Chess Media: could not open YouTube (${String(err)})`);
    }
  };
  const openBrowser = async () => {
    if (hooks.isLocked()) return hooks.openLock();
    await card.openBrowser();
  };
  const openUrl = async () => {
    if (hooks.isLocked()) return hooks.openLock();
    const url = await vscode.window.showInputBox({
      title: 'Media: Play a video',
      prompt: `Paste a video link (supported: ${providers.map((p) => p.label).join(', ')})`,
      placeHolder: 'https://www.youtube.com/watch?v=...',
      ignoreFocusOut: true,
      validateInput: (v) => (!v.trim() || resolve(v) ? undefined : unsupported()),
    });
    if (!url) return;
    const error = await playPicked(url);
    if (error) void vscode.window.showErrorMessage(`LAN Chess Media: ${error}`);
  };

  card.applySettings(readSettings());
  // Auto-skip ads: press YouTube's own "Skip Ad" as soon as it shows (on unless turned off).
  const autoSkipOn = () => vscode.workspace.getConfiguration(SECTION).get<boolean>('autoSkipAds', true);
  card.setAutoSkip(autoSkipOn());
  const syncSaved = () => card.setSavedIds(savedIds());
  syncSaved();
  saved.onDidChange(syncSaved);

  const sidebar = new SidebarProvider({
    isLocked: hooks.isLocked,
    openLock: hooks.openLock,
    history,
    saved,
    canonical,
    play: playPicked,
    save: saveUrl,
    toggleSave,
    getSettings: readSettings,
    previewSettings: (s) => card.applySettings(s),
    saveSettings: async (s) => {
      card.applySettings(s); // apply right away; don't wait for the settings write
      try {
        await writeSettings(s);
      } catch (err) {
        log.appendLine(`[ext] could not save settings: ${String(err)}`);
      }
    },
    openHome,
    openBrowser,
    stream: hooks.stream,
  });

  // Next and Skip at the bottom, only while something plays.
  const say = (text: string) => void vscode.window.setStatusBarMessage(text, 4000);
  let nexting = false;
  const pressNext = async () => {
    if (nexting) return;
    if (hooks.isLocked()) return hooks.openLock();
    nexting = true;
    try {
      const now = await card.status();
      // Stay as it is now: sound only, or with the video.
      const res = await playNext(now?.hidden ?? true);
      if ('error' in res) say(res.error[0].toUpperCase() + res.error.slice(1));
    } finally {
      nexting = false;
    }
  };
  const pressSkip = async () => {
    const res = await card.skip();
    if (res === 'ad') say('This ad has no Skip button yet. Try again in a few seconds.');
    else if (res !== 'skipped') say('No ad right now');
  };

  context.subscriptions.push(
    new MediaButtons({ isRunning: () => card.isRunning, status: () => card.status(), isLocked: hooks.isLocked }),
    vscode.commands.registerCommand('lanChess.mediaNext', pressNext),
    vscode.commands.registerCommand('lanChess.mediaSkip', pressSkip),
    log,
    vscode.window.registerWebviewViewProvider(SidebarProvider.viewId, sidebar),
    vscode.commands.registerCommand('lanChess.mediaOpenUrl', openUrl),
    vscode.commands.registerCommand('lanChess.mediaYouTube', openHome),
    vscode.commands.registerCommand('lanChess.mediaBrowser', openBrowser),
    vscode.commands.registerCommand('lanChess.mediaAppearance', () => (hooks.isLocked() ? hooks.openLock() : sidebar.toggleSettings())),
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration(SECTION)) {
        card.applySettings(readSettings());
        card.setAutoSkip(autoSkipOn());
        sidebar.refreshSettings();
      }
    })
  );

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
    text,
    lockChanged(locked, by = 'user') {
      if (locked && by === 'auto') card.privacy(true);
      else if (locked) card.dispose(); // hide what is playing too
      else card.privacy(false);
      sidebar.lockChanged();
    },
    async wipe() {
      card.dispose();
      await history.clear();
      await saved.clear();
    },
    dispose() {
      card.dispose();
      server.dispose();
    },
  };
}
