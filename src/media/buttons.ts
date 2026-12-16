import * as vscode from 'vscode';
import type { CardStatus } from './floatingCard';

/**
 * "Next" and "Skip" in the status bar at the bottom. They show only while
 * something plays, and never say what is playing (others may see the screen).
 */
export class MediaButtons {
  private readonly nextItem = vscode.window.createStatusBarItem('lanChess.mediaNext', vscode.StatusBarAlignment.Left, 49.9);
  private readonly skipItem = vscode.window.createStatusBarItem('lanChess.mediaSkip', vscode.StatusBarAlignment.Left, 49.8);
  private readonly timer: NodeJS.Timeout;
  private asking = false;
  private shown = false;
  /** When we last knew that something plays. */
  private lastPlaying = 0;

  constructor(
    private readonly hooks: {
      isRunning: () => boolean;
      status: () => Promise<CardStatus | undefined>;
      isLocked: () => boolean;
    }
  ) {
    this.nextItem.name = 'LAN Chess: Next';
    this.nextItem.text = '$(chevron-right) Next';
    this.nextItem.tooltip = 'Next in the list';
    this.nextItem.command = 'lanChess.mediaNext';
    this.skipItem.name = 'LAN Chess: Skip';
    this.skipItem.text = '$(debug-step-over) Skip';
    this.skipItem.tooltip = 'Skip the ad';
    this.skipItem.command = 'lanChess.mediaSkip';
    this.timer = setInterval(() => void this.check(), 1000);
  }

  private async check() {
    if (!this.hooks.isRunning()) return this.show(false);
    if (this.asking) return;
    this.asking = true;
    try {
      const st = await this.hooks.status();
      // Between two videos the player cannot answer for a moment: keep the buttons, so they do not blink.
      const loading = !!st && st.playing === undefined && Date.now() - this.lastPlaying < 8000;
      const on = !!st && (st.playing === true || st.ad === true);
      if (on) this.lastPlaying = Date.now();
      this.show(on || loading);
    } finally {
      this.asking = false;
    }
  }

  private show(on: boolean) {
    // While locked (the music may go on), nothing new can be started.
    if (on && !this.hooks.isLocked()) this.nextItem.show();
    else this.nextItem.hide();
    if (on === this.shown) return;
    this.shown = on;
    if (on) this.skipItem.show();
    else this.skipItem.hide();
  }

  dispose() {
    clearInterval(this.timer);
    this.nextItem.dispose();
    this.skipItem.dispose();
  }
}
