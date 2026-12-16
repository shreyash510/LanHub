import * as os from 'os';
import * as vscode from 'vscode';
import type { MediaText } from './media';
import { ChatNode, Msg } from './node';

/** Something /play <number> can play: from /youtube or /media. */
interface Pick {
  title: string;
  url: string;
}

/** Text from the network may never move the cursor, clear the screen or change colors. */
const clean = (s: string) => s.replace(/\t/g, ' ').replace(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u2028\u2029]/g, '');
const width = (s: string) => [...s].length;
const fit = (s: string, n: number) => {
  const chars = [...s];
  return chars.length > n ? chars.slice(0, n - 1).join('') + '…' : s + ' '.repeat(n - chars.length);
};
const clock = (sec?: number) => {
  const s = Math.max(0, Math.floor(sec ?? 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor(s / 60) % 60;
  const ss = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
};

const HELP = [
  '  /chat     chat mode: type and press Enter to send',
  '            /chats  /open 2  /open bhushan  /show (back to the normal chat)  cls',
  '  /youtube  youtube mode (chat is cut off): type words to search, a number to play',
  '            pause  resume  stop  fwd [sec]  back [sec]  now  save  card  audio  media',
  '            (in chat mode the same with a /: /youtube lofi, /play 2, /pause ...)',
  '  Esc       clear the screen and hide the video',
];

/** Words that are commands in YouTube mode (without a /). */
const YT_WORDS = new Set(['pause', 'resume', 'play', 'stop', 'fwd', 'back', 'now', 'save', 'card', 'audio', 'media', 'help']);

/**
 * Hide (default): the chat as a terminal named "cmd". It looks like a Windows
 * command prompt; messages are lines, typing + Enter sends. Media can be
 * searched and played from here, sound only (the video card stays hidden).
 */
export class HiddenTerminal {
  private term?: vscode.Terminal;
  private readonly out = new vscode.EventEmitter<string>();
  private ready = false;
  private key?: string;
  private buf = '';
  private past: string[] = [];
  private pastAt = -1;
  /** Messages already printed (by id). */
  private printed = new Set<string>();
  private picks: Pick[] = [];
  private typingSent = 0;
  /** chat: messages show and typing sends · yt: YouTube only, the chat is cut off. */
  private mode: 'chat' | 'yt' = 'chat';

  constructor(
    private readonly chat: ChatNode,
    private readonly media: () => MediaText,
    private readonly hooks: {
      /** The terminal's name, e.g. "cmd". */
      name: () => string;
      /** Back to the normal chat (closes this terminal). */
      show: (key?: string) => void;
    }
  ) {}

  get isOpen() {
    return !!this.term;
  }
  get chatKey() {
    return this.key;
  }
  /** Is this terminal in front of the user right now? */
  get looking() {
    return !!this.term && this.mode === 'chat' && vscode.window.activeTerminal === this.term && vscode.window.state.focused;
  }

  open(key: string) {
    if (this.term) {
      if (key !== this.key) {
        this.key = key;
        this.print([`  now in: ${clean(this.chat.summary(key)?.title ?? '')}`]);
      }
      this.term.show(false);
      return;
    }
    this.key = key;
    const pty: vscode.Pseudoterminal = {
      onDidWrite: this.out.event,
      open: () => {
        this.ready = true;
        this.start();
      },
      close: () => this.closed(),
      handleInput: (d) => this.input(d),
    };
    this.term = vscode.window.createTerminal({ name: this.hooks.name(), pty, iconPath: new vscode.ThemeIcon('terminal-cmd'), isTransient: true });
    this.term.show(false);
  }

  close() {
    const t = this.term;
    this.closed();
    t?.dispose();
  }

  private closed() {
    this.mode = 'chat';
    if (this.key) this.chat.sendTyping(this.key, false);
    this.term = undefined;
    this.ready = false;
    this.buf = '';
  }

  // ── Screen ──

  private cwd() {
    return (vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? os.homedir()) + '>';
  }

  /** Print lines above the line being typed, then put the typing back. */
  private print(lines: string[]) {
    if (!this.ready) return;
    this.out.fire('\r\x1b[K' + lines.map((l) => l + '\r\n').join('') + this.cwd() + this.buf);
  }

  private start() {
    const ver = os.platform() === 'win32' ? os.release() : '10.0.19045';
    this.out.fire(`Microsoft Windows [Version ${ver}]\r\n(c) Microsoft Corporation. All rights reserved.\r\n\r\n`);
    // Everything that exists now counts as printed; only the open chat's last lines are shown.
    for (const c of this.chat.chats()) for (const m of this.chat.messages(c.key)) this.printed.add(m.mid);
    const lines = this.key ? this.chat.messages(this.key).slice(-20).flatMap((m) => this.lineOf(m)) : [];
    this.out.fire(lines.map((l) => l + '\r\n').join('') + this.cwd());
  }

  private lineOf(m: Msg, tag = ''): string[] {
    const me = m.from === this.chat.me.id;
    if (m.system) return [`  ${tag}${clean(m.text)}`];
    const who = (me ? 'you' : clean(m.fromName)) + ' : ';
    let text = m.deleted ? '(deleted)' : m.file ? `[file] ${m.file.name}${m.text ? ' ' + m.text : ''}` : m.text;
    text = text.split('\n').map(clean).join('\n');
    const first = this.cwd() + tag + who;
    const pad = ' '.repeat(width(first));
    return text.split('\n').map((t, i) => (i === 0 ? first + t : pad + t));
  }

  /** New messages since last time (call after any change). */
  refresh() {
    if (!this.ready || !this.key || this.mode !== 'chat') return;
    const lines: string[] = [];
    for (const c of this.chat.chats()) {
      for (const m of this.chat.messages(c.key).slice(-50)) {
        if (this.printed.has(m.mid)) continue;
        this.printed.add(m.mid);
        if (c.key === this.key) lines.push(...this.lineOf(m));
        else if (m.from !== this.chat.me.id && !m.system) lines.push(...this.lineOf(m, `[${clean(c.title)}] `));
      }
    }
    if (lines.length) this.print(lines);
  }

  // ── Keys ──

  private input(data: string) {
    let i = 0;
    while (i < data.length) {
      const ch = data[i];
      if (ch === '\x1b') {
        const seq = /^\x1b\[[0-9;]*[A-Za-z~]/.exec(data.slice(i));
        if (seq) {
          this.arrow(seq[0]);
          i += seq[0].length;
        } else {
          this.panic();
          i++;
        }
        continue;
      }
      i++;
      if (ch === '\r') this.enter();
      else if (ch === '\x7f' || ch === '\b') {
        if (this.buf) {
          this.buf = [...this.buf].slice(0, -1).join('');
          this.redraw();
        }
      } else if (ch === '\x03') {
        this.buf = '';
        this.out.fire('^C\r\n' + this.cwd());
      } else if (ch >= ' ') {
        this.buf += ch;
        this.out.fire(ch);
        if (this.key && this.mode === 'chat' && !this.buf.startsWith('/') && Date.now() - this.typingSent > 3000) {
          this.typingSent = Date.now();
          this.chat.sendTyping(this.key, true);
        }
      }
    }
  }

  private redraw() {
    this.out.fire('\r\x1b[K' + this.cwd() + this.buf);
  }

  private arrow(seq: string) {
    const k = seq[seq.length - 1];
    if (k === 'A' && this.past.length) {
      this.pastAt = this.pastAt < 0 ? this.past.length - 1 : Math.max(0, this.pastAt - 1);
      this.buf = this.past[this.pastAt];
      this.redraw();
    } else if (k === 'B' && this.pastAt >= 0) {
      this.pastAt++;
      this.buf = this.pastAt < this.past.length ? this.past[this.pastAt] : '';
      if (this.pastAt >= this.past.length) this.pastAt = -1;
      this.redraw();
    }
  }

  /** Esc: someone is coming. Empty screen, no video window (sound goes on). */
  private panic() {
    this.buf = '';
    this.media().control('hide');
    this.out.fire('\x1b[2J\x1b[3J\x1b[H' + this.cwd());
  }

  private enter() {
    const text = this.buf;
    this.buf = '';
    this.pastAt = -1;
    if (!text.trim()) {
      this.out.fire('\r\n' + this.cwd());
      return;
    }
    if (this.past[this.past.length - 1] !== text) this.past.push(text);
    if (this.past.length > 100) this.past.shift();
    const t = text.trim();
    if (t.toLowerCase() === 'cls' || t === '/cls' || t === '/clear') {
      this.out.fire('\x1b[2J\x1b[3J\x1b[H' + this.cwd());
      return;
    }
    if (t.startsWith('/')) {
      this.out.fire('\r\n');
      void this.command(t).catch((e) => this.print([`  ${(e as Error).message}`]));
      return;
    }
    if (this.mode === 'yt') {
      // YouTube mode: words search, a number plays, pause/stop/... work without a /. Nothing goes to the chat.
      this.out.fire('\r\n');
      const first = t.split(/\s+/)[0].toLowerCase();
      const line = /^\d+$/.test(t) || /^https?:\/\//i.test(t) ? '/play ' + t : YT_WORDS.has(first) ? '/' + t : '/youtube ' + t;
      void this.command(line).catch((e) => this.print([`  ${(e as Error).message}`]));
      return;
    }
    if (!this.key) return;
    this.typingSent = 0;
    this.chat.sendTyping(this.key, false);
    const m = this.chat.sendText(this.key, text);
    if (m) this.printed.add(m.mid);
    this.out.fire('\r\x1b[K' + this.cwd() + 'you : ' + clean(text) + '\r\n' + this.cwd());
  }

  // ── Commands ──

  private async command(text: string) {
    const [word, ...rest] = text.slice(1).split(/\s+/);
    const arg = rest.join(' ').trim();
    const media = this.media();
    switch (word.toLowerCase()) {
      case 'help':
      case '?':
        return this.print(HELP);
      case 'chats': {
        const list = this.chat.chats();
        return this.print(
          list.length
            ? list.map((c, i) => `  ${i + 1}. ${clean(c.title)}${c.unread ? `  (${c.unread} new)` : ''}${c.key === this.key ? '  <- here' : ''}`)
            : ['  no chats yet']
        );
      }
      case 'open': {
        const list = this.chat.chats();
        const n = Number(arg);
        const c = Number.isInteger(n) && n >= 1 ? list[n - 1] : list.find((x) => x.title.toLowerCase().startsWith(arg.toLowerCase()));
        if (!c || !arg) return this.print(['  not found. Type /chats']);
        this.key = c.key;
        this.mode = 'chat';
        this.chat.markRead(c.key);
        for (const m of this.chat.messages(c.key)) this.printed.add(m.mid);
        return this.print([`  now in: ${clean(c.title)}`, ...this.chat.messages(c.key).slice(-10).flatMap((m) => this.lineOf(m))]);
      }
      case 'show':
        this.mode = 'chat';
        return this.hooks.show(this.key);
      case 'chat': {
        if (this.mode === 'chat') return this.print([`  chat: ${clean(this.chat.summary(this.key ?? '')?.title ?? '')}`]);
        this.mode = 'chat';
        this.print([`  chat: ${clean(this.chat.summary(this.key ?? '')?.title ?? '')}`]);
        if (this.key) this.chat.markRead(this.key);
        this.refresh(); // what came in while in YouTube mode
        return;
      }
      case 'youtube':
      case 'yt': {
        if (this.mode !== 'yt') {
          this.mode = 'yt';
          if (this.key) this.chat.sendTyping(this.key, false);
          this.print(['  youtube: type words to search, a number to play, pause / stop / now. /chat goes back to chat.']);
        }
        if (!arg) return;
        this.print([`  searching "${clean(arg)}"...`]);
        const found = await media.search(arg);
        if (!found.length) return this.print(['  nothing found (or YouTube changed its page). A link works too: /play <link>']);
        this.picks = found.map((v) => ({ title: v.title, url: `https://www.youtube.com/watch?v=${v.id}` }));
        return this.print([
          ...found.map((v, i) => `  ${String(i + 1).padStart(2)}. ${fit(clean(v.title), 60)} ${v.live ? 'LIVE' : v.length}  ${clean(v.channel)}`),
          (this.mode === 'yt' ? '  type a number to play' : '  /play <number>'),
        ]);
      }
      case 'media':
        return this.showMedia();
      case 'play': {
        if (!arg) {
          media.control('resume');
          return this.print(['  playing']);
        }
        const n = Number(arg);
        const pick = Number.isInteger(n) && n >= 1 && n <= this.picks.length ? this.picks[n - 1] : undefined;
        if (Number.isInteger(n) && !pick) return this.print(['  no such number. Type /youtube <words> or /media first']);
        const url = pick?.url ?? arg;
        const err = await media.play(url, true);
        if (err) return this.print([`  ${err}`]);
        return this.print([`  now playing (sound only): ${clean(pick?.title ?? url)}`, this.mode === 'yt' ? '  pause  stop  card (shows the video)  /chat (back to chat)' : '  /pause  /stop  /card shows the video']);
      }
      case 'pause':
        media.control('pause');
        return this.print(['  paused']);
      case 'resume':
        media.control('resume');
        return this.print(['  playing']);
      case 'stop':
        media.control('stop');
        return this.print(['  stopped']);
      case 'fwd':
      case 'back': {
        const secs = Math.min(3600, Math.max(1, Number(arg) || 10));
        media.control('seek', word.toLowerCase() === 'fwd' ? secs : -secs);
        return this.print([`  ${word.toLowerCase() === 'fwd' ? '+' : '-'}${secs}s`]);
      }
      case 'card':
        media.control('show');
        return this.print(['  video shown. /audio hides it again']);
      case 'audio':
        media.control('hide');
        return this.print(['  sound only']);
      case 'now': {
        const st = await media.status();
        if (!st) return this.print(['  nothing is playing']);
        return this.print([
          `  ${st.playing ? 'playing' : 'paused'}: ${clean(st.title || st.id || '')} · ${clock(st.cur)} / ${st.dur ? clock(st.dur) : 'live'}${st.hidden ? ' · sound only' : ''}`,
        ]);
      }
      case 'save': {
        const saved = await media.toggleSaveCurrent();
        return this.print([saved === undefined ? '  nothing is playing' : saved ? '  saved' : '  removed from saved']);
      }
    }
    if (this.mode === 'yt') return this.print(['  unknown command. Type /help']);
    // Not a command: send it as a message after all (e.g. "/shrug").
    if (!this.key) return;
    const m = this.chat.sendText(this.key, text);
    if (m) this.printed.add(m.mid);
    this.print([this.cwd() + 'you : ' + clean(text)]);
  }

  private showMedia() {
    const { recent, saved } = this.media().lists();
    this.picks = [...recent, ...saved].map((e) => ({ title: e.title, url: e.url }));
    if (!this.picks.length) return this.print(['  nothing yet. Try /youtube lofi music']);
    let n = 0;
    return this.print([
      ...(recent.length ? ['  recent:'] : []),
      ...recent.map((e) => `  ${String(++n).padStart(2)}. ${fit(clean(e.title), 70)}`),
      ...(saved.length ? ['  saved:'] : []),
      ...saved.map((e) => `  ${String(++n).padStart(2)}. ${fit(clean(e.title), 70)}`),
      (this.mode === 'yt' ? '  type a number to play' : '  /play <number>'),
    ]);
  }
}
