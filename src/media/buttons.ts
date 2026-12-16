import * as vscode from 'vscode';
import type { CardStatus } from './floatingCard';

/**
 * "Next" in the status bar at the bottom. It shows only while something
 * plays, and never says what is playing (others may see the screen).
 * Ads are skipped by themselves (and with /skip), so there is no Skip button.
 */
export class MediaButtons {
  private readonly nextItem = vscode.window.createStatusBarItem('lanChess.mediaNext', vscode.StatusBarAlignment.Left, 49.9);
  private readonly timer: NodeJS.Timeout;
  private asking = false;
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
    this.timer = setInterval(() => void this.check(), 1000);
  }

  private async check() {
    if (!this.hooks.isRunning()) return this.show(false);
    if (this.asking) return;
    this.asking = true;
    try {
      const st = await this.hooks.status();
      // Between two videos the player cannot answer for a moment: keep the button, so it does not blink.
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
  }

  dispose() {
    clearInterval(this.timer);
    this.nextItem.dispose();
  }
}
