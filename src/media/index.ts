import * as path from 'path';
import * as vscode from 'vscode';
import { findElectron } from '../chatWindow';
import { FileState } from '../fileState';
import { MediaButtons } from './buttons';
import { createMediaCore, MediaText, NextResult } from './core';
import { providers, resolve } from './providers/registry';
import { CardSettings, DEFAULT_SETTINGS, normalizeSettings, SECTION } from './settings';
import { SidebarProvider, StreamDeps } from './sidebar';

export type { MediaText, NextResult };

/** Recent and Saved: kept in this file in LAN Chess's folder, so the vschat command sees the same lists. */
export const MEDIA_FILE = 'media.json';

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

export function setupMedia(
  context: vscode.ExtensionContext,
  storageDir: string,
  hooks: { isLocked: () => boolean; openLock: () => void; stream?: StreamDeps }
): Media {
  const log = vscode.window.createOutputChannel('LAN Chess Media');

  // Recent and Saved used to be in VS Code's own storage: move them over once.
  const store = new FileState(path.join(storageDir, MEDIA_FILE));
  if (!store.exists) {
    for (const key of ['lanChess.media.recent', 'lanChess.media.saved']) {
      const old = context.globalState.get<unknown[]>(key);
      if (old?.length) void store.update(key, old);
    }
  }

  const core = createMediaCore({
    extensionPath: context.extensionPath,
    store,
    findElectron: () => findElectron(context.extensionPath, storageDir),
    log,
    isLocked: hooks.isLocked,
    onError: (message) => void vscode.window.showErrorMessage(message),
  });
  const { card, server, history, saved } = core;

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
      validateInput: (v) => (!v.trim() || resolve(v) ? undefined : core.unsupported()),
    });
    if (!url) return;
    const error = await core.playPicked(url);
    if (error) void vscode.window.showErrorMessage(`LAN Chess Media: ${error}`);
  };

  card.applySettings(readSettings());
  // Auto-skip ads: press YouTube's own "Skip Ad" as soon as it shows (on unless turned off).
  const autoSkipOn = () => vscode.workspace.getConfiguration(SECTION).get<boolean>('autoSkipAds', true);
  card.setAutoSkip(autoSkipOn());

  const sidebar = new SidebarProvider({
    isLocked: hooks.isLocked,
    openLock: hooks.openLock,
    history,
    saved,
    canonical: core.canonical,
    play: core.playPicked,
    save: core.saveUrl,
    toggleSave: core.toggleSave,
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
      const res = await core.playNext(now?.hidden ?? true);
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

  return {
    text: core.text,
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
      core.dispose();
    },
  };
}
