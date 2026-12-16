import * as os from 'os';
import type { MediaText } from './media/core';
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
  ['/chats', '', 'list chats, then type a number'],
  ['/open', '<number|name>', 'switch chat'],
  ['/card', '', 'show the video'],
  ['/audio', '', 'sound only again'],
  ['/media', '', 'media mode, with recent and saved videos'],
  ['/save', '', 'save what is playing'],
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
          : ['  no chats yet. People show up when they open LAN Chess on the same network. /chat lists them.'];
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

  input(data: string) {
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
        !(name === '/show' && !this.hooks.show) && !(name === '/notes' && !this.hooks.toNotes) && !(name === '/exit' && !this.hooks.exit)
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
        return this.print([...(this.hooks.show ? HELP : HELP.map((l) => l.replace('  /show (back to the normal chat)', '  /exit (close)'))), '', ...this.commandList(this.commands())]);
      case 'chats':
        return this.askChat();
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
