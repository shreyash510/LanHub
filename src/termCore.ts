import * as os from 'os';
import * as path from 'path';
import type { MediaText } from './media/core';
import { ChatNode, FileRef, Msg } from './node';
import type { GameId, RoomView, ZoneAction } from './zone';
import type { StreamControl, StreamState } from './stream';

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

/** All commands: name, what goes after it, what it does. Typing "/" lists them; Tab fills them in. */
const COMMANDS = [
  ['/youtube', '[words]', 'media mode (chat cut off), and search YouTube'],
  ['/play', '<number|link>', 'play, sound only (/play alone = resume)'],
  ['/pause', '', 'pause'],
  ['/resume', '', 'go on playing'],
  ['/stop', '', 'stop and close the player'],
  ['/now', '', 'what is playing'],
  ['/next', '', 'play the next video in the list (/nextplay too)'],
  ['/skip', '', 'skip the ad (when YouTube offers Skip)'],
  ['/fwd', '[sec]', 'jump forward (10 s)'],
  ['/back', '[sec]', 'jump back (10 s)'],
  ['/chat', '[number|name]', 'pick a chat (person or group) and go there'],
  ['/name', '[name]', 'show or change your name'],
  ['/profile', '', 'show profile and settings'],
  ['/notify', 'on|off', 'turn notifications on or off'],
  ['/pin', 'set|off', 'set or remove your four digit PIN'],
  ['/group', 'new|add|kick|leave', 'make and manage groups'],
  ['/reply', '<number> <text>', 'reply to a recent message'],
  ['/edit', '<number> <text>', 'edit one of your recent messages'],
  ['/del', '<number>', 'delete one of your recent messages'],
  ['/react', '<number> <emoji>', 'react to a recent message'],
  ['/send', '<path>', 'send a file or image in this chat'],
  ['/files', '', 'list files in this chat'],
  ['/get', '<number>', 'download a file (opens images)'],
  ['/zone', '', 'list Zone rooms and show your board'],
  ['/play', 'chess|ttt|ludo|snake [@name]', 'join a room or open a game room'],
  ['/roll', '', 'roll the Ludo dice'],
  ['/move', '<square|1-9|piece>', 'make a game move'],
  ['/share', 'start|stop|allow', 'share a screen with selected people'],
  ['/watch', '<name>', 'open a screen shared with you'],
  ['/update', '', 'get a signed standalone update from a colleague'],
  ['/up', '/down', 'turn your Snake'],
  ['/left', '/right', 'turn your Snake'],
  ['/chats', '', 'list chats, then type a number'],
  ['/open', '<number|name>', 'switch chat'],
  ['/card', '', 'show the video'],
  ['/audio', '', 'sound only again'],
  ['/media', '', 'media mode, with recent and saved videos'],
  ['/save', '', 'save what is playing'],
  ['/stream', '[start <name>|stop]', 'sound rooms: list them, open yours, close it'],
  ['/listen', '[number|name]', 'listen to a sound room'],
  ['/leave', '', 'stop listening'],
  ['/volume', '[0-100]', 'how loud a sound room plays'],
  ['/notes', '', 'move the chat to a notes.txt tab (/cmd comes back)'],
  ['/show', '', 'back to the normal chat panel'],
  ['/exit', '', 'close LAN Chess here (in a terminal outside VS Code)'],
  ['/cls', '', 'clear the screen'],
  ['/help', '', 'all commands'],
] as const;

/** Every action starts with a /. Plain text is a message (chat mode) or search words (YouTube mode). */
const HELP = [
  '  /chat     pick a chat: a numbered list shows, type the number (or a name) and Enter',
  '            /chat 2  /chat bhushan (go straight there)  /show (back to the normal chat)  /cls',
  '            in a chat, plain text is sent as a message',
  '  /youtube  media mode (chat is cut off): plain text searches YouTube',
  '            /play 2  /play <link>  /pause  /resume  /stop  /fwd [sec]  /back [sec]',
  '            /now  /next  /skip (the ad)  /save  /card (show the video)  /audio (sound only)  /media',
  '  /stream   sound rooms: /stream (the rooms)  /stream start lofi  /stream stop',
  '            /listen 1  /leave  /volume 60',
  '  /name <name>  /profile  /notify on|off  /pin set|off',
  '  /group new|add|kick|leave  /reply n  /edit n  /del n  /react n <emoji>',
  '  /send <path>  /files  /get n',
  '  /zone lists rooms  /play chess|ttt|ludo|snake [@name]',
  '  in a game: e2e4, 1-9, /roll, /move 1, /up /down /left /right',
  '  Esc       clear the screen and hide the video',
];

export interface TermHooks {
  /** Show text on the screen. */
  write: (s: string) => void;
  /** The folder shown in the prompt. */
  cwdPath: () => string;
  /** Back to the normal chat (VS Code only). */
  show?: (key?: string) => void;
  /** /notes: move the chat to the notes.txt tab (VS Code only). */
  toNotes?: (key?: string) => void;
  /** /exit (or Ctrl+C on an empty line): a terminal outside VS Code closes LAN Chess. */
  exit?: () => void;
  /** Clear the screen before the "Microsoft Windows" lines (a real terminal, so it looks like a new cmd). */
  clearFirst?: boolean;
  /** Streaming (sound rooms), if it runs here. */
  stream?: () => StreamControl | undefined;
  pin?: (action: 'set' | 'off', pin?: string) => Promise<string>;
  notify?: (on: boolean) => Promise<void>;
  getFile?: (file: FileRef, open: boolean) => Promise<string>;
  sharing?: { start(ids: string[]): Promise<void>; stop(): void; allow(): void; watch(name: string): Promise<void>; list(): { id: string; name: string; title: string }[] };
  update?: () => Promise<string>;
}

/**
 * The chat as a Windows-like command prompt: messages are lines, typing + Enter
 * sends; YouTube can be searched and played, sound only. No VS Code in here:
 * the same screen runs in VS Code's "cmd" terminal (hiddenTerm.ts) and in any
 * terminal outside VS Code (the lanchess command, cli.ts).
 */
export class TermCore {
  private ready = false;
  key?: string;
  private buf = '';
  private past: string[] = [];
  private pastAt = -1;
  /** Messages already printed (by id). */
  private printed = new Set<string>();
  private picks: Pick[] = [];
  private replyTo?: string;
  private pinPrompt = false;
  private pinBuffer = '';
  private typingSent = 0;
  /** chat: messages show and typing sends · yt: YouTube only, the chat is cut off. */
  mode: 'chat' | 'yt' = 'chat';
  private readonly out: { fire: (s: string) => void };

  constructor(
    private readonly chat: ChatNode,
    private readonly media: () => MediaText,
    private readonly hooks: TermHooks
  ) {
    this.out = { fire: (s: string) => hooks.write(s) };
  }

  /** The screen is ready: print the first lines. mode 'yt' starts in media mode. */
  begin(key: string | undefined, mode: 'chat' | 'yt' = 'chat') {
    this.key = key;
    this.mode = mode;
    this.ready = true;
    this.start();
  }

  /** The terminal is gone. */
  end() {
    this.mode = 'chat';
    this.picking = false;
    if (this.key) this.chat.sendTyping(this.key, false);
    this.ready = false;
    this.buf = '';
    this.pinPrompt = false;
    this.pinBuffer = '';
  }

  /** While open: switch chat, or into media mode. */
  switchTo(key: string | undefined, mode: 'chat' | 'yt') {
    if (mode === 'yt') this.enterMedia();
    else if (key && key !== this.key) {
      this.key = key;
      this.print([`  now in: ${clean(this.chat.summary(key)?.title ?? '')}`]);
    }
  }

  /** The terminal's width. */
  setColumns(n: number) {
    this.cols = Math.max(20, n);
  }

  /** A short note from outside (like an error from the player). */
  notice(text: string) {
    this.print([`  ${clean(text)}`]);
  }

  // ── Screen ──

  /** The prompt, with the mode in front like a Python "(venv)": "(chat) C:\projects>" or "(media) C:\projects>". */
  private cwd() {
    return `(${this.picking ? 'pick' : this.mode === 'yt' ? 'media' : 'chat'}) ` + this.hooks.cwdPath() + '>';
  }

  /** After /chat: the next line picks a chat (a number or a name). Nothing is sent meanwhile. */
  private picking = false;

  /** A chat by its number in the /chat list, or by (the start of) its name. */
  private findChat(arg: string) {
    const list = this.chat.chats();
    const n = Number(arg);
    if (Number.isInteger(n) && String(n) === arg.trim()) return list[n - 1];
    const a = arg.trim().toLowerCase();
    if (!a) return undefined;
    return list.find((c) => c.title.toLowerCase() === a) ?? list.find((c) => c.title.toLowerCase().startsWith(a)) ?? list.find((c) => c.title.toLowerCase().includes(a));
  }

  /** The numbered list of chats: people and groups, newest first. */
  private chatList(): string[] {
    const list = this.chat.chats();
    if (!list.length) return ['  no chats yet. People show up here when they open LAN Chess on the same network.'];
    return list.map((c, i) => {
      const what = c.kind === 'group' ? `group, ${c.members?.length ?? 0} people` : c.online ? 'online' : 'offline';
      return `  ${String(i + 1).padStart(2)}. ${fit(clean(c.title), 24)} ${fit(what, 18)}${c.unread ? `${c.unread} new` : ''}${c.key === this.key ? '  <- here' : ''}`;
    });
  }

  /** Show the list and wait for a number. */
  private askChat() {
    const list = this.chat.chats();
    this.picking = list.length > 0;
    if (this.key) this.chat.sendTyping(this.key, false);
    this.print([
      ...this.chatList(),
      ...(list.length ? ['  type the number (or a name) and press Enter. Enter alone stays here.'] : []),
    ]);
  }

  /** Go into a chat: back to chat mode, its last lines, marked as read. */
  private goTo(c: { key: string; title: string }) {
    this.picking = false;
    if (this.key && this.key !== c.key) this.chat.sendTyping(this.key, false);
    this.key = c.key;
    this.mode = 'chat';
    this.chat.markRead(c.key);
    for (const m of this.chat.messages(c.key)) this.printed.add(m.mid);
    const last = this.chat.messages(c.key).slice(-10).flatMap((m) => this.lineOf(m));
    this.print([`  now in: ${clean(c.title)}${last.length ? '' : '  (no messages yet: type one and press Enter)'}`, ...last]);
  }

  /** The line typed while picking a chat. */
  private pick(t: string) {
    if (!t) {
      this.picking = false;
      return this.print([this.key ? `  staying in: ${clean(this.chat.summary(this.key)?.title ?? '')}` : '  no chat picked. /chat shows the list']);
    }
    const c = this.findChat(t);
    if (c) return this.goTo(c);
    this.print([`  no chat "${clean(t)}". Type a number from the list, or Enter to stay.`]);
  }

  /** Switch to media mode (chat cut off). */
  private enterMedia() {
    if (this.mode === 'yt') return;
    this.mode = 'yt';
    if (this.key) this.chat.sendTyping(this.key, false);
    this.print(['  media: type words to search YouTube, then /play 2. /pause /stop /now. /chat goes back to chat.']);
  }

  /** Print lines above the line being typed, then put the typing back. */
  private print(lines: string[]) {
    if (!this.ready) return;
    // Clear the suggestion box (if any), print, then the typing line again.
    this.out.fire('\r\x1b[J' + lines.map((l) => l + '\r\n').join(''));
    this.redraw();
  }

  private start() {
    const ver = os.platform() === 'win32' ? os.release() : '10.0.19045';
    if (this.hooks.clearFirst) this.out.fire('\x1b[2J\x1b[3J\x1b[H');
    this.out.fire(`Microsoft Windows [Version ${ver}]\r\n(c) Microsoft Corporation. All rights reserved.\r\n\r\n`);
    // Everything that exists now counts as printed; only the open chat's last lines are shown.
    for (const c of this.chat.chats()) for (const m of this.chat.messages(c.key)) this.printed.add(m.mid);
    const lines =
      this.mode === 'yt'
        ? ['  media: type words to search YouTube, then /play 2. /pause /stop /now. /chat goes back to chat.']
        : this.key
          ? [
              ...this.chat.messages(this.key).slice(-20).flatMap((m) => this.lineOf(m)),
              `  chat: ${clean(this.chat.summary(this.key)?.title ?? '')}   (/chat to pick another chat, /help for all)`,
            ]
          : this.chat.chats().length
            ? ['  no chat selected. Type /chat to choose one, or /youtube or /media.']
            : ['  no chats yet. People show up when they open LAN Chess on the same network. /chat lists them.'];
    this.out.fire(lines.map((l) => l + '\r\n').join('') + this.cwd());
  }

  private lineOf(m: Msg, tag = ''): string[] {
    const me = m.from === this.chat.me.id;
    if (m.system) return [`  ${tag}${clean(m.text)}`];
    const ticks = me && !m.system ? (m.pending?.length ? ' ✓' : m.seenBy?.length ? ' ✓✓ seen' : ' ✓✓ delivered') : '';
    const who = (me ? 'you' : clean(m.fromName)) + ' : ';
    let text = m.deleted ? '(deleted)' : m.file ? `[file] ${m.file.name}${m.text ? ' ' + m.text : ''}` : m.text;
    text = text.split('\n').map(clean).join('\n');
    const first = this.cwd() + tag + who;
    const pad = ' '.repeat(width(first));
    return text.split('\n').map((t, i) => (i === 0 ? first + t + ticks + (m.edited ? ' (edited)' : '') : pad + t));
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

  input(data: string) {
    if (this.pinPrompt) return this.pinInput(data);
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
        // Outside VS Code, Ctrl+C on an empty line closes LAN Chess (like leaving a program).
        if (!this.buf && this.hooks.exit) return this.hooks.exit();
        this.buf = '';
        this.menuOn = false;
        this.out.fire('\x1b[J^C\r\n' + this.cwd());
      } else if (ch === '\t') {
        this.complete();
      } else if (ch >= ' ') {
        this.buf += ch;
        // Typing a command: redraw (dimmed hint + suggestion box). Otherwise just show the letter.
        if (this.buf.startsWith('/') || this.menuOn) this.redraw();
        else this.out.fire(ch);
        if (this.key && this.mode === 'chat' && !this.picking && !this.buf.startsWith('/') && Date.now() - this.typingSent > 3000) {
          this.typingSent = Date.now();
          this.chat.sendTyping(this.key, true);
        }
      }
    }
  }

  /** Are suggestions showing after the cursor? */
  private menuOn = false;
  /** Terminal width (VS Code tells us). */
  private cols = 80;

  /**
   * The line being typed. While typing a command, suggestions show dimmed AFTER the cursor, on the same
   * line (never extra lines, so the history never moves): the rest of the best match (Tab fills it in),
   * then the other matches, or what the command does. They go away once the line is a whole command,
   * after Tab, on Enter, and when the "/" is deleted.
   */
  private redraw() {
    const typed = this.buf.toLowerCase();
    const found = this.matches();
    let tail = '';
    if (found.length && !found.some((c) => c[0] === typed)) {
      const hint = this.hint();
      const rest = found.length === 1 ? found[0][2] : found.slice(hint ? 1 : 0).map((c) => c[0].slice(1)).join(' ');
      tail = hint + '  ' + rest;
    }
    // Keep it on one line.
    const room = Math.max(0, this.cols - 1 - width(this.cwd() + this.buf));
    if (width(tail) > room) tail = room > 1 ? [...tail].slice(0, room - 1).join('') + '…' : '';
    let s = '\r\x1b[K' + this.cwd() + this.buf;
    if (tail) s += `\x1b[2m${tail}\x1b[0m\x1b[${width(tail)}D`;
    this.menuOn = !!tail;
    this.out.fire(s);
  }

  /** The commands that work here: /show and /notes only in VS Code, /exit only outside it. */
  private commands(): (typeof COMMANDS)[number][] {
    return COMMANDS.filter(
      ([name]) =>
        !(name === '/show' && !this.hooks.show) &&
        !(name === '/notes' && !this.hooks.toNotes) &&
        !(name === '/exit' && !this.hooks.exit) &&
        !(['/stream', '/listen', '/leave', '/volume'].includes(name) && !this.hooks.stream)
    );
  }

  private matches(): (typeof COMMANDS)[number][] {
    if (!this.buf.startsWith('/') || this.buf.includes(' ')) return [];
    const w = this.buf.toLowerCase();
    return this.commands().filter((c) => c[0].startsWith(w));
  }

  private hint(): string {
    const m = this.matches();
    return m.length && m[0][0] !== this.buf.toLowerCase() && this.buf.length > 1 ? m[0][0].slice(this.buf.length) : '';
  }

  /** Tab: fill in the command (or the part all matches share); if it can't go further, list the matches. */
  private complete() {
    const m = this.matches();
    if (!m.length) return;
    if (m.length === 1) {
      this.buf = m[0][0] + (m[0][1] ? ' ' : '');
      return this.redraw();
    }
    let common = m[0][0] as string;
    for (const [name] of m) while (!name.startsWith(common)) common = common.slice(0, -1);
    if (common.length > this.buf.length) {
      this.buf = common;
      return this.redraw();
    }
    this.redraw(); // the box under the line already shows the matches
  }

  private commandList(list: readonly (typeof COMMANDS)[number][]): string[] {
    return list.map(([name, args, what]) => `  ${fit(name + (args ? ' ' + args : ''), 22)} ${what}`);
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
    this.menuOn = false;
    this.media().control('hide');
    this.out.fire('\x1b[2J\x1b[3J\x1b[H' + this.cwd());
  }

  private enter() {
    if (this.menuOn) {
      this.out.fire('\x1b[J'); // erase the suggestion box
      this.menuOn = false;
    }
    const text = this.buf;
    this.buf = '';
    this.pastAt = -1;
    if (!text.trim()) {
      if (this.picking) {
        this.out.fire('\r\n');
        return this.pick('');
      }
      this.out.fire('\r\n' + this.cwd());
      return;
    }
    if (this.past[this.past.length - 1] !== text) this.past.push(text);
    if (this.past.length > 100) this.past.shift();
    const t = text.trim();
    if (t === '/cls' || t === '/clear') {
      this.out.fire('\x1b[2J\x1b[3J\x1b[H' + this.cwd());
      return;
    }
    if (t.startsWith('/')) {
      this.picking = false;
      this.out.fire('\r\n');
      void this.command(t).catch((e) => this.print([`  ${(e as Error).message}`]));
      return;
    }
    if (this.picking) {
      // Picking a chat: this line is a number or a name, never a message.
      this.out.fire('\r\n');
      return this.pick(t);
    }
    if (this.mode === 'yt') {
      // YouTube mode: plain text searches. Every action needs a /. Nothing goes to the chat.
      this.out.fire('\r\n');
      if (/^\d+$/.test(t)) return this.print([`  to play it, type /play ${t}`]);
      if (/^https?:\/\//i.test(t)) return this.print(['  to play a link, type /play <link>']);
      void this.command('/youtube ' + t).catch((e) => this.print([`  ${(e as Error).message}`]));
      return;
    }
    if (this.zoneText(t)) return;
    if (!this.key) return this.print(['  choose a chat with /chat, or open /youtube or /media']);
    this.typingSent = 0;
    this.chat.sendTyping(this.key, false);
    const m = this.chat.sendText(this.key, text, this.replyTo);
    this.replyTo = undefined;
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
        return this.print([...(this.hooks.show ? HELP : HELP.map((l) => l.replace('  /show (back to the normal chat)', '  /exit (close)'))), '', ...this.commandList(this.commands())]);
      case 'chats':
        return this.askChat();
      case 'name': {
        if (!arg) return this.print([`  your name: ${clean(this.chat.me.name)}. Use /name <new name>`]);
        this.chat.setName(arg);
        return this.print([`  your name is now ${clean(this.chat.me.name)}`]);
      }
      case 'profile':
      case 'settings':
        return this.print([`  name: ${clean(this.chat.me.name)}`, `  seen receipts: ${this.chat.readReceipts ? 'on' : 'off'}`, '  /name <name>  /notify on|off  /pin set|off']);
      case 'notify': {
        const on = arg.toLowerCase();
        if (on !== 'on' && on !== 'off') return this.print(['  /notify on|off']);
        await this.hooks.notify?.(on === 'on');
        return this.print([`  notifications ${on}`]);
      }
      case 'pin': {
        const [action, value] = arg.split(/\s+/);
        if ((action !== 'set' && action !== 'off') || (value && !/^\d{4}$/.test(value))) return this.print(['  /pin set [4 digits]  or  /pin off']);
        if (!this.hooks.pin) return this.print(['  PIN setup is unavailable here.']);
        if (action === 'set' && !value) {
          this.pinPrompt = true;
          this.pinBuffer = '';
          this.out.fire('\r\nPIN: ');
          return;
        }
        return this.print([`  ${await this.hooks.pin(action, value)}`]);
      }
      case 'group':
        return this.groupCommand(arg);
      case 'zone':
        return this.zoneCommand();
      case 'share':
        return this.shareCommand(arg);
      case 'watch':
        if (!arg) return this.print(['  /watch <name>']);
        try { await this.hooks.sharing?.watch(arg); return this.print([`  opening ${clean(arg)}'s screen`]); }
        catch (e) { return this.print([`  ${(e as Error).message}`]); }
      case 'update':
        if (!this.hooks.update) return this.print(['  standalone updates are unavailable here.']);
        try { return this.print([`  ${await this.hooks.update()}`]); }
        catch (e) { return this.print([`  update failed: ${(e as Error).message}`]); }
      case 'roll':
        return this.zoneAction({ a: 'roll' });
      case 'move':
        return this.zoneMove(arg);
      case 'up': case 'down': case 'left': case 'right':
        return this.zoneAction({ a: 'turn', d: ({ up: 'u', down: 'd', left: 'l', right: 'r' } as const)[word.toLowerCase() as 'up' | 'down' | 'left' | 'right'] });
      case 'reply': {
        const [n, ...words] = arg.split(/\s+/);
        const m = this.numberedMessages()[Number(n) - 1];
        const body = words.join(' ').trim();
        if (!m || !body || !this.key) return this.print(['  /reply <message number> <text>']);
        const sent = this.chat.sendText(this.key, body, m.mid);
        if (sent) this.printed.add(sent.mid);
        return this.print([`  you : ${clean(body)}  (reply to ${clean(m.fromName)})`]);
      }
      case 'edit': {
        const [n, ...words] = arg.split(/\s+/);
        const m = this.numberedMessages()[Number(n) - 1];
        const body = words.join(' ').trim();
        if (!m || !body || !this.key || !this.chat.editMsg(this.key, m.mid, body)) return this.print(['  /edit <your message number> <new text>']);
        return this.print(['  message edited']);
      }
      case 'del': {
        const m = this.numberedMessages()[Number(arg) - 1];
        if (!m || !this.key || !this.chat.deleteForEveryone(this.key, m.mid)) return this.print(['  /del <your message number>']);
        return this.print(['  message deleted for everyone']);
      }
      case 'react': {
        const [n, emoji] = arg.split(/\s+/);
        const m = this.numberedMessages()[Number(n) - 1];
        if (!m || !emoji || !this.key) return this.print(['  /react <message number> <emoji>']);
        this.chat.react(this.key, m.mid, emoji);
        return this.print([`  reacted ${clean(emoji)}`]);
      }
      case 'send': {
        if (!arg || !this.key) return this.print(['  /send <path> (in an open chat)']);
        try {
          const sent = await this.chat.sendFile(this.key, arg.replace(/^['"]|['"]$/g, ''));
          this.printed.add(sent.mid);
          return this.print([`  sent ${clean(sent.file?.name ?? path.basename(arg))}`]);
        } catch (e) { return this.print([`  ${(e as Error).message}`]); }
      }
      case 'files': {
        const list = this.numberedMessages().filter((m) => !!m.file);
        return this.print(list.length ? list.map((m) => `  ${this.numberedMessages().indexOf(m) + 1}. ${clean(m.file!.name)}  ${m.file!.size} bytes`) : ['  no files in this chat']);
      }
      case 'get': {
        const m = this.numberedMessages()[Number(arg) - 1];
        if (!m?.file) return this.print(['  /get <file number> (see /files)']);
        if (!this.hooks.getFile) return this.print(['  file downloads are unavailable here']);
        try { return this.print([await this.hooks.getFile(m.file, /\.(png|jpe?g|gif|webp|bmp)$/i.test(m.file.name))]); }
        catch (e) { return this.print([`  ${(e as Error).message}`]); }
      }
      case 'open': {
        if (!arg) return this.askChat();
        const c = this.findChat(arg);
        if (!c) return this.print([`  no chat "${clean(arg)}". Type /chat for the list`]);
        return this.goTo(c);
      }
      case 'show':
        if (!this.hooks.show) return this.print(['  only in VS Code. /exit closes LAN Chess here']);
        this.mode = 'chat';
        return this.hooks.show(this.key);
      case 'notes':
        if (!this.hooks.toNotes) return this.print(['  only in VS Code. /exit closes LAN Chess here']);
        this.mode = 'chat';
        return this.hooks.toNotes(this.key);
      case 'exit':
      case 'quit':
        if (!this.hooks.exit) return this.print(['  /show goes back to the normal chat']);
        return this.hooks.exit();
      case 'chat': {
        if (arg) {
          const c = this.findChat(arg);
          if (!c) return this.print([`  no chat "${clean(arg)}". Type /chat for the list`]);
          return this.goTo(c);
        }
        if (this.mode !== 'chat') {
          // Back from media mode: first what came in meanwhile.
          this.mode = 'chat';
          if (this.key) this.chat.markRead(this.key);
          this.refresh();
        }
        return this.askChat();
      }
      case 'youtube':
      case 'yt': {
        this.enterMedia();
        if (!arg) return;
        this.print([`  searching "${clean(arg)}"...`]);
        const found = await media.search(arg);
        if (!found.length) return this.print(['  nothing found (or YouTube changed its page). A link works too: /play <link>']);
        this.picks = found.map((v) => ({ title: v.title, url: `https://www.youtube.com/watch?v=${v.id}` }));
        media.setList(this.picks);
        return this.print([
          ...found.map((v, i) => `  ${String(i + 1).padStart(2)}. ${fit(clean(v.title), 60)} ${v.live ? 'LIVE' : v.length}  ${clean(v.channel)}`),
          '  /play <number>',
        ]);
      }
      case 'media':
        this.enterMedia();
        return this.showMedia();
      case 'play': {
        const [gameWord] = arg.toLowerCase().split(/\s+/);
        if (['chess', 'ttt', 'ludo', 'snake', 'tic-tac-toe'].includes(gameWord)) return this.playZone(arg);
        if (!arg) {
          media.control('resume');
          return this.print(['  playing']);
        }
        const n = Number(arg);
        const pick = Number.isInteger(n) && n >= 1 && n <= this.picks.length ? this.picks[n - 1] : undefined;
        if (Number.isInteger(n) && !pick) return this.print(['  no such number. Type /youtube <words> or /media first']);
        const url = pick?.url ?? arg;
        const err = await media.play(url, true, pick ? n - 1 : undefined);
        if (err) return this.print([`  ${err}`]);
        return this.print([`  now playing (sound only): ${clean(pick?.title ?? url)}`, this.mode === 'yt' ? '  /pause  /next  /stop  /card (shows the video)  /chat (back to chat)' : '  /pause  /next  /stop  /card shows the video']);
      }
      case 'next':
      case 'nextplay': {
        // The next one in the last list (/youtube results or /media); the Next button does the same.
        const res = await media.next(true);
        return this.print(['error' in res ? `  ${res.error}` : `  now playing (sound only): ${res.at + 1}. ${clean(res.title)}`]);
      }
      case 'skip': {
        const r = await media.skipAd();
        return this.print([
          r === 'skipped'
            ? '  ad skipped'
            : r === 'ad'
              ? '  an ad is playing, but it has no Skip button yet. Try again in a few seconds.'
              : r === undefined
                ? '  nothing is playing'
                : '  no ad right now',
        ]);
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
      case 'stream':
      case 'streaming':
      case 'listen':
      case 'leave':
      case 'volume':
        return this.streamCommand(word.toLowerCase(), arg);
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

  // ── Streaming (sound rooms) ──

  private numberedMessages() {
    return this.key ? this.chat.messages(this.key).filter((m) => !m.system).slice(-20) : [];
  }

  private pinInput(data: string) {
    for (const ch of data) {
      if (ch === '\x03' || ch === '\x1b') {
        this.pinPrompt = false;
        this.pinBuffer = '';
        this.out.fire('\r\nPIN setup cancelled.\r\n' + this.cwd());
        return;
      }
      if (ch === '\r') {
        const pin = this.pinBuffer;
        this.pinBuffer = '';
        this.pinPrompt = false;
        this.out.fire('\r\n');
        if (!/^\d{4}$/.test(pin)) return this.print(['  PIN must be exactly 4 digits. Run /pin set to try again.']);
        void this.hooks.pin?.('set', pin).then((message) => this.print([`  ${message}`])).catch((e) => this.print([`  ${(e as Error).message}`]));
        return;
      }
      if ((ch === '\x7f' || ch === '\b') && this.pinBuffer) {
        this.pinBuffer = this.pinBuffer.slice(0, -1);
        this.out.fire('\b \b');
      } else if (/^\d$/.test(ch) && this.pinBuffer.length < 4) {
        this.pinBuffer += ch;
        this.out.fire('*');
      }
    }
  }

  private groupCommand(arg: string) {
    const [sub, ...words] = arg.split(/\s+/);
    const rest = words.join(' ').trim();
    const resolve = (name: string) => {
      const q = name.replace(/^@/, '').toLowerCase();
      const people = this.chat.contacts();
      return people.find((p) => p.name.toLowerCase() === q) ?? people.find((p) => p.name.toLowerCase().startsWith(q));
    };
    if (sub === 'new') {
      const at = rest.indexOf('@');
      const name = (at < 0 ? rest : rest.slice(0, at)).trim();
      const names = at < 0 ? [] : [...rest.slice(at).matchAll(/@([^\s,]+)/g)].map((m) => m[1]);
      if (!name) return this.print([`  /group new <name> [@person ...]`, `  people: ${this.chat.contacts().map((p) => p.name).join(', ')}`]);
      const ids = names.map(resolve).filter((p): p is NonNullable<typeof p> => !!p).map((p) => p.id);
      const key = this.chat.createGroup(name, ids);
      this.goTo({ key, title: this.chat.summary(key)?.title ?? name });
      return;
    }
    if (!this.key?.startsWith('g:')) return this.print(['  open a group first. /group new <name> [@person ...]']);
    const gid = this.key.slice(2);
    if (sub === 'leave') { this.chat.leaveGroup(gid); this.key = undefined; return this.print(['  left the group']); }
    if (sub === 'add' || sub === 'kick') {
      const person = resolve(rest);
      if (!person) return this.print([`  /group ${sub} @name`, `  people: ${this.chat.contacts().map((p) => p.name).join(', ')}`]);
      if (sub === 'add') this.chat.addMembers(gid, [person.id]);
      else this.chat.removeMembers(gid, [person.id]);
      return this.print([`${sub === 'add' ? 'added' : 'removed'} ${clean(person.name)}`]);
    }
    return this.print(['  /group new <name> [@person ...]  /group add|kick @name  /group leave']);
  }

  private zoneCommand() {
    const state = this.chat.zoneState();
    const lines = state.rooms.length
      ? state.rooms.map((r, i) => `  ${i + 1}. ${clean(r.game)} ${clean(r.name)} — ${clean(this.chat.nameOf(r.owner))}: ${r.state}, ${r.players.join(', ') || 'waiting'}${r.open ? '  open' : ''}`)
      : ['  no rooms yet. /play chess|ttt|ludo|snake opens one'];
    if (state.note) lines.push(`  ${clean(state.note)}`);
    if (state.room) lines.push('', ...this.zoneBoard(state.room));
    return this.print(lines);
  }

  private async shareCommand(arg: string) {
    const [action, ...words] = arg.split(/\s+/);
    const who = words.join(' ').trim();
    const sharing = this.hooks.sharing;
    if (!sharing) return this.print(['  screen sharing is unavailable here.']);
    if (action === 'stop') { sharing.stop(); return this.print(['  stopping screen sharing']); }
    if (action === 'allow') { sharing.allow(); return this.print(['  checking screen requests']); }
    if (action === 'start') {
      const contacts = this.chat.contacts().filter((p) => p.online);
      const ids = who.toLowerCase() === 'all'
        ? contacts.map((p) => p.id)
        : who.split(/[\s,]+/).map((n) => n.replace(/^@/, '').toLowerCase()).filter(Boolean).map((n) => contacts.find((p) => p.name.toLowerCase() === n || p.name.toLowerCase().startsWith(n))?.id).filter((id): id is string => !!id);
      try { await sharing.start(ids); return this.print([`  screen sharing started for ${ids.map((id) => this.chat.nameOf(id)).join(', ')}`]); }
      catch (e) { return this.print([`  ${(e as Error).message}`, `  online: ${contacts.map((p) => p.name).join(', ') || 'nobody'}`]); }
    }
    const list = sharing.list();
    return this.print([...(list.length ? ['  screens shared with you:', ...list.map((s, i) => `  ${i + 1}. ${clean(s.name)} — ${clean(s.title)}`)] : ['  no screens are being shared with you']), '  /share start @name|all  /watch name  /share allow  /share stop']);
  }

  private async playZone(arg: string) {
    const [rawGame, target] = arg.split(/\s+/);
    const game = (rawGame === 'tic-tac-toe' ? 'ttt' : rawGame) as GameId;
    const name = (target ?? '').replace(/^@/, '').toLowerCase();
    if (name) {
      const person = this.chat.contacts().find((p) => p.name.toLowerCase() === name || p.name.toLowerCase().startsWith(name));
      const room = this.chat.zoneState().rooms.find((r) => r.game === game && person && r.owner === person.id && r.open);
      if (room) {
        await this.chat.zoneAct({ a: 'join', id: room.id });
        return this.zoneCommand();
      }
    }
    this.chat.createRoom('random', game, game === 'ludo' || game === 'snake' ? 2 : 4);
    const state = this.chat.zoneState();
    return this.print([
      `  opened a ${game} room${name ? ` for @${clean(target!.replace(/^@/, ''))}` : ''}. It is visible in /zone; they can join there.`,
      ...this.zoneBoard(state.room).slice(1),
    ]);
  }

  private async zoneAction(action: ZoneAction) {
    const state = this.chat.zoneState();
    if (!state.room) return this.print(['  no game open. /zone lists rooms; /play <game> opens one.']);
    await this.chat.zoneAct(action);
    return this.zoneCommand();
  }

  private async zoneMove(arg: string) {
    const room = this.chat.zoneState().room;
    if (!room || !arg) return this.print(['  /move e2e4  /move 1-9  /move <Ludo piece 1-4>']);
    if (room.game === 'chess') return this.zoneText(arg);
    if (room.game === 'ttt' && /^[1-9]$/.test(arg)) {
      const n = Number(arg) - 1;
      await this.chat.zoneAct({ a: 'move', from: n, to: n, n: room.moves.length });
      return this.zoneCommand();
    }
    if (room.game === 'ludo' && /^[1-4]$/.test(arg)) {
      await this.chat.zoneAct({ a: 'move', from: Number(arg) - 1, to: 0, n: room.moves.length });
      return this.zoneCommand();
    }
    return this.print(['  chess: /move e2e4  ·  tic-tac-toe: /move 1-9  ·  Ludo: /roll then /move 1-4']);
  }

  private zoneText(text: string): boolean {
    const room = this.chat.zoneState().room;
    if (!room || room.state !== 'playing') return false;
    if (room.game === 'chess') {
      const m = /^([a-h][1-8])([a-h][1-8])([qrbn])?$/i.exec(text.trim());
      if (!m) return false;
      const square = (s: string) => (8 - Number(s[1])) * 8 + s[0].toLowerCase().charCodeAt(0) - 97;
      void this.chat.zoneAct({ a: 'move', from: square(m[1]), to: square(m[2]), promo: m[3], n: room.moves.length });
      this.print([`  move ${text.toLowerCase()} sent`, ...this.zoneBoard(room)]);
      return true;
    }
    if (room.game === 'ttt' && /^[1-9]$/.test(text.trim())) {
      const n = Number(text) - 1;
      void this.chat.zoneAct({ a: 'move', from: n, to: n, n: room.moves.length });
      this.print([`  square ${text} sent`, ...this.zoneBoard(room)]);
      return true;
    }
    if (room.game === 'ludo') {
      if (/^roll$/i.test(text)) { void this.chat.zoneAct({ a: 'roll' }); this.print(['  rolled', ...this.zoneBoard(room)]); return true; }
      const m = /^move\s+([1-4])$/i.exec(text.trim());
      if (m) { void this.zoneActLudo(room, Number(m[1]) - 1); return true; }
    }
    if (room.game === 'snake' && /^(up|down|left|right)$/i.test(text.trim())) {
      const d = ({ up: 'u', down: 'd', left: 'l', right: 'r' } as const)[text.trim().toLowerCase() as 'up' | 'down' | 'left' | 'right'];
      void this.chat.zoneAct({ a: 'turn', d });
      this.print([`  turn ${text.toLowerCase()} sent`, ...this.zoneBoard(room)]);
      return true;
    }
    return false;
  }

  private async zoneActLudo(room: RoomView, piece: number) {
    await this.chat.zoneAct({ a: 'move', from: piece, to: 0, n: room.moves.length });
    this.zoneCommand();
  }

  private zoneBoard(room?: RoomView): string[] {
    if (!room) return ['  no active board.'];
    const border = (left: string, mid: string, right: string) => left + Array.from({ length: 8 }, () => '───').join(mid) + right;
    if (room.game === 'chess') {
      const rows = Array.from({ length: 8 }, (_, r) => `  ${8-r} │ ${[...room.board.slice(r*8, r*8+8)].join(' │ ')} │`);
      return [`  ${room.name} · Chess · ${room.state}`, '  ┌───┬───┬───┬───┬───┬───┬───┬───┐', ...rows.flatMap((line, i) => i < 7 ? [line, '  ├───┼───┼───┼───┼───┼───┼───┼───┤'] : [line]), '  └───┴───┴───┴───┴───┴───┴───┴───┘', '     a   b   c   d   e   f   g   h', `  turn: ${room.turn === 'w' ? 'White' : 'Black'} · enter e2e4`];
    }
    if (room.game === 'ttt') {
      return [`  ${room.name} · Tic-tac-toe`, '  ┌───┬───┬───┐', ...[0,1,2].flatMap((r) => [`  │ ${room.board[r*3] === '.' ? r*3+1 : room.board[r*3]} │ ${room.board[r*3+1] === '.' ? r*3+2 : room.board[r*3+1]} │ ${room.board[r*3+2] === '.' ? r*3+3 : room.board[r*3+2]} │`, ...(r < 2 ? ['  ├───┼───┼───┤'] : [])]), '  └───┴───┴───┘', '  choose 1-9'];
    }
    if (room.game === 'ludo') {
      const l = room.ludo;
      return [`  ${room.name} · Ludo · ${room.state}`, '  ┌───────────────────────────────────┐', ...(l?.seats.map((seat, i) => `  │ ${seat?.name ?? '—'}: ${l.pieces[i].map((p, n) => `${n+1}:${p}`).join('  ') || 'watching'}${l.turn === i ? `  ${l.dice ? `dice ${l.dice}` : 'your turn'}` : ''}`) ?? []), '  └───────────────────────────────────┘', l ? `  turn: ${l.seats[l.turn]?.name ?? '—'} · /roll, then /move 1-4 (${l.movable.map((x) => x+1).join(', ') || 'no piece yet'})` : '  waiting for players'];
    }
    const sn = room.snake;
    if (!sn) return [`  ${room.name} · Snake · ${room.state}`];
    const cells = Array.from({ length: sn.w * sn.h }, () => ' ');
    for (const n of sn.food) cells[n] = '○';
    sn.snakes.forEach((s) => s?.body.forEach((n, i) => { cells[n] = i ? 'o' : '●'; }));
    const grid = Array.from({ length: sn.h }, (_, y) => `  │${cells.slice(y*sn.w, (y+1)*sn.w).join('')}│`);
    return [`  ${room.name} · Snake · ${room.state}${sn.countdown ? ` · starts in ${Math.ceil(sn.countdown/1000)}` : ''}`, `  ┌${'─'.repeat(sn.w)}┐`, ...grid, `  └${'─'.repeat(sn.w)}┘`, '  /up /down /left /right'];
  }

  /** My room, the rooms of others (numbered, for /listen), and what I listen to. */
  private streamLines(st: StreamState): string[] {
    const lines: string[] = [];
    if (st.hosting) {
      const n = st.hosting.listeners.length;
      lines.push(
        st.hosting.starting
          ? `  your room "${clean(st.hosting.title)}": opening...`
          : `  your room "${clean(st.hosting.title)}" is open: ${n ? `${n} listening (${st.hosting.listeners.map(clean).join(', ')})` : 'nobody listening yet'}. /stream stop closes it`
      );
    }
    if (st.rooms.length) {
      lines.push('  sound rooms on the network:');
      st.rooms.forEach((r, i) =>
        lines.push(`  ${String(i + 1).padStart(2)}. ${fit(clean(r.title), 28)} ${fit(clean(r.name), 16)} ${r.n} listening${r.listening ? '  <- you listen' : ''}`)
      );
    } else lines.push('  no sound rooms open right now.');
    if (st.listen) {
      const how = { connecting: 'connecting...', on: 'playing', quiet: 'connected, no sound right now', lost: 'connection lost', full: 'room is full' }[st.listen.state];
      lines.push(`  listening to "${clean(st.listen.title)}" (${clean(st.listen.name)}): ${how}, volume ${st.volume}. /leave stops`);
    }
    return lines;
  }

  /** Wait (a little) until Streaming reaches a state, so the answer can say how it went. */
  private async waitStream(s: StreamControl, done: (st: StreamState) => boolean, ms: number): Promise<StreamState> {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      const st = s.state();
      if (done(st)) return st;
      await new Promise((r) => setTimeout(r, 250));
    }
    return s.state();
  }

  private async streamCommand(word: string, arg: string) {
    const s = this.hooks.stream?.();
    if (!s) return this.print(['  Streaming is not available here.']);
    if (word === 'stream' || word === 'streaming') {
      const [sub, ...rest] = arg.split(/\s+/);
      const what = (sub ?? '').toLowerCase();
      if (what === 'start' || what === 'open') {
        if (s.state().hosting) return this.print(this.streamLines(s.state()));
        if (os.platform() !== 'win32') return this.print(['  only on Windows: it takes the sound of this computer.']);
        const title = rest.join(' ');
        this.print([`  opening your sound room${title ? ` "${clean(title)}"` : ''}... everything this computer plays goes to the listeners (never the screen).`]);
        void s.start(title);
        const st = await this.waitStream(s, (x) => !!x.hosting && !x.hosting.starting, 20_000);
        if (!st.hosting) return this.print(['  the room could not open.']);
        if (st.hosting.starting) return this.print(['  still opening... /stream shows it']);
        return this.print([`  your room "${clean(st.hosting.title)}" is open. People on the network can listen now. Play anything: /youtube, Spotify, a file.`, '  /stream stop closes it']);
      }
      if (what === 'stop' || what === 'close') {
        if (!s.state().hosting) return this.print(['  you have no room open. /stream start <name> opens one']);
        s.stop();
        return this.print(['  your room is closed.']);
      }
      if (what) return this.print(['  /stream  ·  /stream start <name>  ·  /stream stop  ·  /listen <number>  ·  /leave']);
      return this.print([...this.streamLines(s.state()), '  /stream start <name> opens your room  ·  /listen <number> listens']);
    }
    if (word === 'listen') {
      const st = s.state();
      if (!arg) return this.print([...this.streamLines(st), ...(st.rooms.length ? ['  /listen <number>'] : [])]);
      const n = Number(arg);
      const a = arg.toLowerCase();
      const room =
        Number.isInteger(n) && String(n) === arg
          ? st.rooms[n - 1]
          : st.rooms.find((r) => r.title.toLowerCase().startsWith(a) || r.name.toLowerCase().startsWith(a)) ??
            st.rooms.find((r) => r.title.toLowerCase().includes(a) || r.name.toLowerCase().includes(a));
      if (!room) return this.print([`  no sound room "${clean(arg)}". /stream shows the rooms`]);
      this.print([`  joining "${clean(room.title)}" (${clean(room.name)})...`]);
      await s.join(room.id);
      const after = await this.waitStream(s, (x) => !x.listen || x.listen.state !== 'connecting', 10_000);
      if (!after.listen) return this.print(['  could not join (the room closed, or it is full).']);
      return this.print([
        after.listen.state === 'connecting' ? '  still connecting... /stream shows it' : `  listening to "${clean(after.listen.title)}". /volume 60 · /leave stops`,
      ]);
    }
    if (word === 'leave') {
      if (!s.state().listen) return this.print(['  you are not listening to a room.']);
      s.leave();
      return this.print(['  stopped listening.']);
    }
    // volume
    if (!arg) return this.print([`  volume ${s.state().volume}. /volume 0-100`]);
    const v = Number(arg);
    if (!Number.isFinite(v)) return this.print(['  /volume 0-100']);
    await s.setVolume(v);
    return this.print([`  volume ${s.state().volume}`]);
  }

  private showMedia() {
    const { recent, saved } = this.media().lists();
    this.picks = [...recent, ...saved].map((e) => ({ title: e.title, url: e.url }));
    this.media().setList(this.picks);
    if (!this.picks.length) return this.print(['  nothing yet. Try /youtube lofi music']);
    let n = 0;
    return this.print([
      ...(recent.length ? ['  recent:'] : []),
      ...recent.map((e) => `  ${String(++n).padStart(2)}. ${fit(clean(e.title), 70)}`),
      ...(saved.length ? ['  saved:'] : []),
      ...saved.map((e) => `  ${String(++n).padStart(2)}. ${fit(clean(e.title), 70)}`),
      '  /play <number>',
    ]);
  }
}
