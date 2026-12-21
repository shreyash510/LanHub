import * as os from 'os';
import * as path from 'path';
import type { MediaText } from './media/core';
import { ChatNode, DropItem, FileRef, humanSize, MAX_FILE, Msg } from './node';
import type { GameId, RoomView, ZoneAction } from './zone';
import type { StreamControl, StreamState } from './stream';

/** Something a number can play in media mode: from a search or from /media. */
interface Pick {
  title: string;
  url: string;
}

/** A numbered list on the screen: typing its number (or a name) picks an item. */
interface Menu {
  items: { label: string; run: () => unknown }[];
  /** Dimmed text on the empty line while the list is showing. */
  placeholder: string;
  /** What the prompt says in front while this list shows (default "pick"), e.g. "files". */
  label?: string;
  /** Pick by text (a name) instead of a number. */
  byText?: (text: string) => (() => unknown) | undefined;
  /** Several numbers at once ("1 3 4"), for picking people. */
  multi?: (picked: number[]) => unknown;
  /** The line when what was typed matches nothing. */
  notFound?: (text: string) => string;
  /** Enter on an empty line: close the list (and say so). */
  onEmpty?: () => unknown;
}

/** The next line typed answers a question (a reply, a group name, a PIN...). */
interface Ask {
  label: string;
  placeholder: string;
  secret?: boolean;
  handle: (text: string) => unknown;
  /** Enter on an empty line: keep what is suggested, or skip the step (instead of cancelling). */
  onEmpty?: () => unknown;
}

/** A character class from code point ranges. */
const chars = (ranges: [number, number][], flags = '') =>
  new RegExp('[' + ranges.map(([a, b]) => (a === b ? esc(a) : esc(a) + '-' + esc(b))).join('') + ']', flags);
const esc = (n: number) => '\\u{' + n.toString(16) + '}';
/** Control characters, and the two line separators: text from the network may not use them. */
const CONTROL = chars([[0x00, 0x09], [0x0b, 0x1f], [0x7f, 0x9f], [0x2028, 0x2029]], 'gu');
const ZERO_WIDTH = chars([[0x200d, 0x200d], [0xfe00, 0xfe0f], [0x0300, 0x036f]], 'u');
const WIDE = chars([[0x1100, 0x115f], [0x2e80, 0xa4cf], [0xac00, 0xd7a3], [0xf900, 0xfaff], [0xff00, 0xff60]], 'u');
/** Text from the network may never move the cursor, clear the screen or change colors. */
const clean = (s: string) => s.replace(/\t/g, ' ').replace(CONTROL, '');
/** "after 5 minutes" or "off". */
const lockText = (min: number) => (min > 0 ? `after ${min} minutes` : 'off');
/** How many screen columns text takes: emoji and East Asian letters take two, joiners none. */
const charWidth = (c: string) =>
  ZERO_WIDTH.test(c) ? 0 : /\p{Extended_Pictographic}/u.test(c) || WIDE.test(c) ? 2 : 1;
const width = (s: string) => [...s].reduce((n, c) => n + charWidth(c), 0);
/** Exactly n columns: cut with "…" when too long, filled with spaces when short. */
const fit = (s: string, n: number) => {
  const w = width(s);
  if (w <= n) return s + ' '.repeat(n - w);
  let out = '';
  let used = 0;
  for (const c of s) {
    if (used + charWidth(c) > n - 1) break;
    out += c;
    used += charWidth(c);
  }
  return out + '…' + ' '.repeat(Math.max(0, n - 1 - used));
};
const short = (s: string, n: number) => (width(s) > n ? fit(s, n).trimEnd() : s);
/** "just now", "5 min ago", "3 hours ago", "2 days ago" from a time in ms. */
const ago = (ms: number) => {
  const s = Math.max(0, Math.round((Date.now() - ms) / 1000));
  if (s < 60) return 'just now';
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} ${h === 1 ? 'hour' : 'hours'} ago`;
  const d = Math.round(h / 24);
  return `${d} ${d === 1 ? 'day' : 'days'} ago`;
};
const clock = (sec?: number) => {
  const s = Math.max(0, Math.floor(sec ?? 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor(s / 60) % 60;
  const ss = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
};
/** 812 B, 44 KB, 1.3 MB, 2.1 GB (shared with the rest of LanHub). */
const size = humanSize;
/** A color code like ESC[2m (made from char 27, so this file has no hidden characters). */
const COLOR_CODE = new RegExp(String.fromCharCode(27) + '[[][0-9;]*m', 'g');
const dim = (s: string) => `\x1b[2m${s}\x1b[0m`;
const GAME_NAME: Record<GameId, string> = { chess: 'Chess', ttt: 'Tic-tac-toe', ludo: 'Ludo', snake: 'Snake' };
const REACTIONS = ['👍', '❤️', '😂', '😮', '😢', '🙏'];

type Section = 'chat' | 'files' | 'media' | 'rooms' | 'games' | 'share' | 'you';
/** The commands that show in suggestions and /help: name, what goes after it, what it does, section. */
const COMMANDS: readonly [string, string, string, Section][] = [
  ['/chat', '[number|name]', 'your chats: pick one and talk', 'chat'],
  ['/reply', '[number]', 'answer a message', 'chat'],
  ['/edit', '[number]', 'change one of your messages', 'chat'],
  ['/del', '[number]', 'delete one of your messages', 'chat'],
  ['/react', '[number]', 'react to a message', 'chat'],
  ['/send', '[path]', 'send a file, picture or whole folder', 'files'],
  ['/files', '', 'files waiting in this chat (pick one to save it)', 'files'],
  ['/folder', '[name]', "see a person's LanHub folder and delete things in it", 'files'],
  ['/open', '[name]', "open a file in a person's LanHub folder on their computer", 'files'],
  ['/group', '', 'new group, add or remove people, leave', 'chat'],
  ['/media', '[words]', 'music: your list, or search YouTube', 'media'],
  ['/pause', '', 'pause the music', 'media'],
  ['/resume', '', 'go on playing', 'media'],
  ['/stop', '', 'stop the music', 'media'],
  ['/next', '', 'next song in the list', 'media'],
  ['/skip', '', 'skip the ad', 'media'],
  ['/now', '', 'what is playing', 'media'],
  ['/save', '', 'save (or unsave) what is playing', 'media'],
  ['/forward', '[seconds]', 'jump forward (10 s)', 'media'],
  ['/rewind', '[seconds]', 'jump back (10 s)', 'media'],
  ['/video', '', 'show the video', 'media'],
  ['/sound', '', 'sound only (hide the video)', 'media'],
  ['/stream', '[start <name>|stop]', 'sound rooms: listen together', 'rooms'],
  ['/listen', '[number]', 'listen to a sound room', 'rooms'],
  ['/leave', '', 'stop listening', 'rooms'],
  ['/volume', '[0-100]', 'how loud a sound room plays', 'rooms'],
  ['/game', '[number]', 'games: chess, tic-tac-toe, Ludo, Snake', 'games'],
  ['/rooms', '[number]', 'all game rooms on the network: join or watch one', 'games'],
  ['/bot', '[game]', 'nobody to play with? play against the bot', 'games'],
  ['/again', '', 'play another round with the same players', 'games'],
  ['/replay', '', 'play another round with the same players', 'games'],
  ['/leave', '', 'leave the game room (outside a game: stop listening)', 'games'],
  ['/share', '', 'share your screen, or see who shares', 'share'],
  ['/watch', '[number|name]', 'watch a shared screen', 'share'],
  ['/settings', '', 'your name, PIN, auto-lock, notifications', 'you'],
  ['/update', '', 'install a newer LanHub from a colleague', 'you'],
  ['/notes', '', 'move the chat to a notes.txt tab', 'you'],
  ['/show', '', 'back to the normal chat panel', 'you'],
  ['/cls', '', 'clear the screen', 'you'],
  ['/help', '[chat|files|media|rooms|games|share|you]', 'what you can type', 'you'],
  ['/exit', '', 'close LanHub', 'you'],
];
/** Extra lines under `/help <section>`, for what one line per command cannot say. */
const NOTES: Partial<Record<Section, string[]>> = {
  files: [
    '',
    '  /send takes one of two ways, and says which it took:',
    '    into this chat      one file up to 25 MB, with a chat open. It waits here until',
    '                        someone saves it with /files, so people offline still get it.',
    '    straight to them    a folder, anything bigger, or no chat open. It lists who is',
    '                        online, numbered: pick them like 1 3 and it goes to each',
    '                        computer, into their Documents\\LanHub folder, right away.',
    '  Up to 2 GB and 500 files. Both sides need LanHub 0.25.0 or newer, and to be online.',
    '',
    '  /folder [name]      see a person\'s LanHub folder from your computer: the list of',
    '                      files and folders in it. Type a number to delete that item on',
    '                      their computer (it asks you to type yes first). Only that one',
    '                      folder is ever touched. Both sides need LanHub 0.26.0 or newer.',
    '  /open [name]        the same list, but a number opens that item on THEIR screen,',
    '                      with its normal app — handy after you /send them a new file.',
  ],
};

/** Old or other names that still work. They do not show in suggestions. */
const ALIASES: Record<string, string> = {
  chats: 'chat', open: 'chat', youtube: 'media', yt: 'media', fwd: 'forward', back: 'rewind', card: 'video',
  audio: 'sound', profile: 'settings', zone: 'game', games: 'game', nextplay: 'next', quit: 'exit', clear: 'cls',
  '?': 'help', streaming: 'stream', get: 'files', replay: 'again',
};

export interface TermHooks {
  /** Show text on the screen. */
  write: (s: string) => void;
  /** The folder shown in the prompt. */
  cwdPath: () => string;
  /** Back to the normal chat (VS Code only). */
  show?: (key?: string) => void;
  /** /notes: move the chat to the notes.txt tab (VS Code only). */
  toNotes?: (key?: string) => void;
  /** /exit (or Ctrl+C twice on an empty line): a terminal outside VS Code closes LanHub. */
  exit?: () => void;
  /** Clear the screen before the "Microsoft Windows" lines (a real terminal, so it looks like a new cmd). */
  clearFirst?: boolean;
  /** The window moved over from another LanHub: keep its screen (no clearing, no "Microsoft Windows" lines). */
  quietStart?: boolean;
  /** Streaming (sound rooms), if it runs here. */
  stream?: () => StreamControl | undefined;
  pin?: (action: 'set' | 'off', pin?: string) => Promise<string>;
  notify?: (on: boolean) => Promise<void>;
  /** Are notifications on? (Off: messages in other chats only show as a count.) */
  notifyOn?: () => boolean;
  getFile?: (file: FileRef, open: boolean) => Promise<string>;
  sharing?: { start(ids: string[]): Promise<void>; stop(): void; allow(): void; watch(name: string): Promise<void>; list(): { id: string; name: string; title: string }[] };
  update?: () => Promise<string>;
  /** With a PIN: lock after this many minutes of not using LanHub (0 = never by itself). */
  autoLock?: { get(): number; set(minutes: number): Promise<void> };
}

/**
 * The chat as a Windows-like command prompt: messages are lines, typing + Enter sends; music, sound rooms,
 * games and screen sharing work with / commands. Lists are numbered: typing the number picks. No VS Code in
 * here: the same screen runs in VS Code's "cmd" terminal (hiddenTerm.ts) and in any terminal outside VS Code
 * (the lanhub command, cli.ts).
 */
export class TermCore {
  private ready = false;
  key?: string;
  /** chat: messages show and typing sends · yt: music (typing searches) · game: typing makes moves. */
  mode: 'chat' | 'yt' | 'game' = 'chat';
  /** The line being typed, letter by letter, and where the cursor is in it. */
  private line: string[] = [];
  private pos = 0;
  /** Screen rows above the cursor that belong to the line being typed (long lines wrap). */
  private cursorRow = 0;
  /** Rows of the board that is drawn again in place (0: the last thing printed was not a board). */
  private liveRows = 0;
  private past: string[] = [];
  private pastAt = -1;
  /** Messages already printed (by id). */
  private printed = new Set<string>();
  private picks: Pick[] = [];
  private menu?: Menu;
  private ask?: Ask;
  /** The wait in step 2 of the first-time setup. */
  private setupTimer?: NodeJS.Timeout;
  private typingSent = 0;
  private lastCtrlC = 0;
  private newCount = 0;
  private zoneSig = '';
  private zoneDrawn = 0;
  private turnTold = '';
  private cols = 80;
  private readonly out: { fire: (s: string) => void };

  constructor(
    private readonly chat: ChatNode,
    private readonly media: () => MediaText,
    private readonly hooks: TermHooks
  ) {
    this.out = { fire: (s: string) => hooks.write(s) };
  }

  private get buf() {
    return this.line.join('');
  }

  private setLine(text: string) {
    this.line = [...text];
    this.pos = this.line.length;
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
    this.menu = undefined;
    this.ask = undefined;
    clearTimeout(this.setupTimer);
    if (this.key) this.chat.sendTyping(this.key, false);
    this.ready = false;
    this.setLine('');
    this.cursorRow = 0;
    this.liveRows = 0;
  }

  /** While open: switch chat, or into media mode. */
  switchTo(key: string | undefined, mode: 'chat' | 'yt') {
    if (mode === 'yt') this.enterMedia();
    else if (key && key !== this.key) {
      const c = this.chat.summary(key);
      if (c) this.goTo(c);
    }
  }

  /** The terminal's width. */
  setColumns(n: number) {
    this.cols = Math.max(20, n);
  }

  /** A short note from outside (like "X opened a sound room"). */
  notice(text: string) {
    this.print([`  ${clean(text)}`]);
  }

  // ── Screen ──

  /** What the prompt says in front, like a Python "(venv)": the chat's name, (media), (pick), (chess)... */
  private label(): string {
    if (this.ask) return this.ask.label;
    if (this.menu) return this.menu.label ?? 'pick';
    if (this.mode === 'yt') return 'media';
    if (this.mode === 'game') return GAME_NAME[this.chat.zoneState().room?.game ?? 'chess'].toLowerCase();
    const title = this.key ? this.chat.summary(this.key)?.title : undefined;
    return title ? short(clean(title), 20) : 'chat';
  }

  private cwd() {
    return `(${this.label()}) ` + this.hooks.cwdPath() + '>';
  }

  /** The dimmed text on an empty line: what to do now. */
  private placeholder(): string {
    if (this.ask) return this.ask.placeholder;
    if (this.menu) return this.menu.placeholder;
    if (this.mode === 'yt') return this.picks.length ? 'type a number to play, or words to search' : 'type words to search YouTube';
    if (this.mode === 'game') return this.gameHint();
    const title = this.key ? this.chat.summary(this.key)?.title : undefined;
    if (title) return `message to ${clean(title)}  ·  / for commands`;
    return '/chat to start  ·  /media for music  ·  /game  ·  /help';
  }

  /** Rows a printed text takes on the screen (color codes take no room). */
  private rows(text: string) {
    return Math.max(1, Math.ceil(width(text.replace(COLOR_CODE, '')) / this.cols));
  }

  /**
   * Print lines above the line being typed, then put the typing back. live: a board that is drawn again in
   * place next time (when nothing else was printed in between), so games update without filling the screen.
   */
  private print(lines: string[], live = false) {
    if (!this.ready) return;
    const up = this.cursorRow + (live && this.liveRows ? this.liveRows : 0);
    this.out.fire((up ? `\x1b[${up}A` : '') + '\r\x1b[J' + lines.map((l) => l + '\r\n').join(''));
    this.cursorRow = 0;
    this.liveRows = live ? lines.reduce((n, l) => n + this.rows(l), 0) : 0;
    this.redraw();
  }

  /** The line being typed, with the cursor in place. Long lines wrap; the hint shows dimmed after the text. */
  private redraw() {
    if (!this.ready) return;
    const prompt = this.cwd();
    // A PIN never shows on the screen, not even while typing.
    const shown = this.ask?.secret ? this.line.map(() => '*') : this.line;
    const text = shown.join('');
    let s = (this.cursorRow ? `\x1b[${this.cursorRow}A` : '') + '\r\x1b[J' + prompt + text;
    const endW = width(prompt + text);
    // Exactly at the edge, the terminal waits to wrap: make it wrap now, so the cursor is where we count it.
    if (endW > 0 && endW % this.cols === 0) s += ' \b';
    const endRow = Math.floor(endW / this.cols);
    let tail = this.pos === this.line.length ? this.tail() : '';
    const room = this.cols - 1 - (endW % this.cols);
    // A hint that does not fit is left out (half a hint only confuses); a command suggestion may be cut.
    if (width(tail) > room) tail = this.line.length && room > 12 ? short(tail, room) : '';
    if (tail) s += dim(tail) + `\x1b[${width(tail)}D`;
    const at = width(prompt + shown.slice(0, this.pos).join(''));
    const row = Math.floor(at / this.cols);
    if (endRow > row) s += `\x1b[${endRow - row}A`;
    if (at !== endW) s += '\r' + (at % this.cols ? `\x1b[${at % this.cols}C` : '');
    this.cursorRow = row;
    this.out.fire(s);
  }

  /** Dimmed after the cursor: the rest of a command, what goes after it, or what to do on an empty line. */
  private tail(): string {
    const typed = this.buf;
    if (!typed) return this.placeholder();
    if (!typed.startsWith('/')) return '';
    const arg = /^\/(\S+) $/.exec(typed);
    if (arg) {
      const c = COMMANDS.find(([n]) => n === '/' + (ALIASES[arg[1].toLowerCase()] ?? arg[1].toLowerCase()));
      return c?.[1] ?? '';
    }
    if (typed.includes(' ')) return '';
    const found = this.matches();
    if (!found.length || found.some((c) => c[0] === typed.toLowerCase())) return '';
    const rest = found[0][0].slice(typed.length);
    return found.length === 1 ? `${rest}  ${found[0][2]}` : `${rest}  ${found.slice(1).map((c) => c[0].slice(1)).join(' ')}`;
  }

  private start() {
    const ver = os.platform() === 'win32' ? os.release() : '10.0.19045';
    if (this.hooks.quietStart) this.out.fire('\r\x1b[J');
    else {
      if (this.hooks.clearFirst) this.out.fire('\x1b[2J\x1b[3J\x1b[H');
      this.out.fire(`Microsoft Windows [Version ${ver}]\r\n(c) Microsoft Corporation. All rights reserved.\r\n\r\n`);
    }
    // Everything that exists now counts as printed; new messages show as they come.
    for (const c of this.chat.chats()) for (const m of this.chat.messages(c.key)) this.printed.add(m.mid);
    this.cursorRow = 0;
    if (this.mode === 'yt') {
      this.mode = 'chat';
      this.enterMedia();
    } else if (this.chat.needsSetup) {
      // First time on this computer: ask the few things LanHub cannot guess.
      this.setup();
    } else if (width(this.cwd() + this.placeholder()) >= this.cols) {
      // The folder in the prompt is long: the hint does not fit after it, so it shows once as a line.
      this.print([`  ${this.placeholder()}`]);
    } else this.redraw();
  }

  // ── The first time on this computer ──

  /**
   * Nobody has to sign up, but two things LanHub cannot guess are worth asking once: the name
   * colleagues will see, and — on a network that blocks finding people — one colleague's IP address.
   */
  private setup() {
    const suggested = clean(this.chat.me.name);
    this.print([
      '',
      '  Welcome to LanHub.',
      '  No account and no server: people on this network find each other by themselves.',
      '',
      '  [1/2]  Your name, as colleagues will see it.',
      `         Press Enter to keep "${suggested}".`,
    ]);
    this.ask = {
      label: 'name',
      placeholder: `your name, or Enter for "${suggested}"`,
      handle: (n) => {
        this.chat.setName(n);
        this.print([`         you are "${clean(this.chat.me.name)}"  ·  /settings changes it later`]);
        this.setupPeople();
      },
      onEmpty: () => this.setupPeople(),
    };
    this.redraw();
  }

  /** Step 2: wait for the network to answer, and offer an IP address if it does not. */
  private setupPeople() {
    this.print(['', '  [2/2]  Looking for people on this network...']);
    clearTimeout(this.setupTimer);
    this.setupTimer = setTimeout(() => {
      const people = this.chat.contacts();
      if (people.length) {
        this.print([`         found ${people.map((p) => clean(p.name)).join(', ')}`]);
        return this.setupDone();
      }
      this.print([
        '         nobody else yet. That is normal if you are the first one here:',
        '         anyone who opens LanHub on this network shows up by itself.',
        '',
        '         If your network blocks that, type a colleague\'s IP address now',
        '         (on their computer, ipconfig shows it). Enter skips this.',
      ]);
      this.askForIp(() => this.setupDone());
    }, 6000);
  }

  /** Ask for an IP address and add that person; on a mistake, ask again. */
  private askForIp(done: () => unknown) {
    this.ask = {
      label: 'ip',
      placeholder: "a colleague's IP, like 192.168.1.20, or Enter to skip",
      handle: async (ip) => {
        this.print([`         looking for ${clean(ip)}...`]);
        try {
          const c = await this.chat.addByAddress(ip);
          this.print([`         ${clean(c.name)} is here. You can chat and send files to them now.`]);
          return done();
        } catch (e) {
          this.print([`         ${clean((e as Error).message)}`, '         try another address, or press Enter to skip.']);
          this.askForIp(done);
          this.redraw();
        }
      },
      onEmpty: done,
    };
    this.redraw();
  }

  private setupDone() {
    this.chat.finishSetup();
    this.print([
      '',
      '  Ready. Type /help to see everything.',
      '  /chat talk  ·  /send a file or folder  ·  /game play  ·  /media music  ·  /settings your name and PIN',
      '',
    ]);
    this.redraw();
  }

  private lineOf(m: Msg, tag = ''): string[] {
    const me = m.from === this.chat.me.id;
    if (m.system) return [`  ${tag}${clean(m.text)}`];
    const ticks = me ? (m.pending?.length ? ' ✓' : ' ✓✓') : '';
    const who = (me ? 'you' : clean(m.fromName)) + ' : ';
    let text = m.deleted ? '(deleted)' : m.file ? `[file] ${m.file.name}${m.text ? ' ' + m.text : ''}` : m.text;
    text = text.split('\n').map(clean).join('\n');
    const first = this.cwd() + tag + who;
    const pad = ' '.repeat(width(first));
    return text.split('\n').map((t, i) => (i === 0 ? first + t + ticks + (m.edited ? ' (edited)' : '') : pad + t));
  }

  private notifyOn() {
    return this.hooks.notifyOn?.() ?? true;
  }

  /** Something changed: new messages show, and a game on the screen is drawn again. */
  refresh() {
    if (!this.ready) return;
    const lines: string[] = [];
    let hidden = 0;
    for (const c of this.chat.chats()) {
      for (const m of this.chat.messages(c.key).slice(-50)) {
        if (this.printed.has(m.mid)) continue;
        this.printed.add(m.mid);
        const mine = m.from === this.chat.me.id;
        if (this.mode === 'chat' && c.key === this.key) lines.push(...this.lineOf(m));
        else if (mine || m.system) continue;
        else if (this.mode === 'chat' && this.notifyOn()) lines.push(...this.lineOf(m, `[${clean(c.title)}] `));
        else hidden++;
      }
    }
    if (hidden) {
      this.newCount += hidden;
      lines.push(`  ${this.newCount} new message${this.newCount === 1 ? '' : 's'}  ·  /chat to read`);
    }
    if (lines.length) this.print(lines);
    this.refreshZone();
  }

  // ── Keys ──

  input(data: string) {
    let i = 0;
    while (i < data.length) {
      const ch = data[i];
      if (ch === '\x1b') {
        const seq = /^\x1b(\[[0-9;]*[A-Za-z~]|O[A-Za-z])/.exec(data.slice(i));
        if (seq) {
          this.key_(seq[0]);
          i += seq[0].length;
        } else {
          this.escape();
          i++;
        }
        continue;
      }
      i++;
      if (ch === '\r') this.enter();
      else if (ch === '\n') continue;
      else if (ch === '\x7f' || ch === '\b') {
        if (this.pos > 0) {
          this.line.splice(this.pos - 1, 1);
          this.pos--;
          this.redraw();
        }
      } else if (ch === '\x03') this.ctrlC();
      else if (ch === '\t') this.complete();
      else if (ch >= ' ') {
        this.line.splice(this.pos, 0, ch);
        this.pos++;
        this.redraw();
        if (this.key && this.mode === 'chat' && !this.menu && !this.ask && !this.buf.startsWith('/') && Date.now() - this.typingSent > 3000) {
          this.typingSent = Date.now();
          this.chat.sendTyping(this.key, true);
        }
      }
    }
  }

  /** Arrow keys, Home, End, Delete. In Snake, the arrows steer when nothing is typed. */
  private key_(seq: string) {
    const k = seq[seq.length - 1];
    const room = this.chat.zoneState().room;
    if (this.mode === 'game' && room?.game === 'snake' && !this.line.length && 'ABCD'.includes(k) && !seq.includes(';')) {
      const d = ({ A: 'u', B: 'd', C: 'r', D: 'l' } as const)[k as 'A' | 'B' | 'C' | 'D'];
      void this.chat.zoneAct({ a: 'turn', d });
      return;
    }
    if (k === 'A' && this.past.length) {
      this.pastAt = this.pastAt < 0 ? this.past.length - 1 : Math.max(0, this.pastAt - 1);
      this.setLine(this.past[this.pastAt]);
    } else if (k === 'B' && this.pastAt >= 0) {
      this.pastAt++;
      this.setLine(this.pastAt < this.past.length ? this.past[this.pastAt] : '');
      if (this.pastAt >= this.past.length) this.pastAt = -1;
    } else if (k === 'C') this.pos = Math.min(this.line.length, this.pos + 1);
    else if (k === 'D') this.pos = Math.max(0, this.pos - 1);
    else if (k === 'H' || seq === '\x1b[1~' || seq === '\x1b[7~') this.pos = 0;
    else if (k === 'F' || seq === '\x1b[4~' || seq === '\x1b[8~') this.pos = this.line.length;
    else if (seq === '\x1b[3~') {
      if (this.pos < this.line.length) this.line.splice(this.pos, 1);
    } else return;
    this.redraw();
  }

  /** Esc: close the list or question that is showing; otherwise someone is coming: empty screen, no video. */
  private escape() {
    if (this.menu || this.ask) {
      this.menu = undefined;
      this.ask = undefined;
      this.setLine('');
      return this.print(['  cancelled']);
    }
    this.setLine('');
    this.media().control('hide');
    this.cursorRow = 0;
    this.liveRows = 0;
    this.out.fire('\x1b[2J\x1b[3J\x1b[H');
    this.redraw();
  }

  /** Ctrl+C: clear the line. On an empty line, twice in a row closes LanHub (outside VS Code). */
  private ctrlC() {
    if (this.menu || this.ask) return this.escape();
    if (this.line.length) {
      const was = this.buf;
      this.setLine('');
      return this.print([this.cwd() + was + '^C']);
    }
    if (!this.hooks.exit) return this.redraw();
    if (Date.now() - this.lastCtrlC < 2000) return this.hooks.exit();
    this.lastCtrlC = Date.now();
    this.print(['  press Ctrl+C again to close LanHub (or type /exit)']);
  }

  /** The commands that work here. */
  private commands() {
    return COMMANDS.filter(
      ([name]) =>
        !(name === '/show' && !this.hooks.show) &&
        !(name === '/notes' && !this.hooks.toNotes) &&
        !(name === '/exit' && !this.hooks.exit) &&
        !(name === '/update' && !this.hooks.update) &&
        !(['/share', '/watch'].includes(name) && !this.hooks.sharing) &&
        !(['/stream', '/listen', '/leave', '/volume'].includes(name) && !this.hooks.stream)
    );
  }

  private matches() {
    if (!this.buf.startsWith('/') || this.buf.includes(' ')) return [];
    const w = this.buf.toLowerCase();
    return this.commands().filter((c) => c[0].startsWith(w));
  }

  /** Tab: fill in the command (or the part all matches share). */
  private complete() {
    const m = this.matches();
    if (!m.length) return;
    let common = m[0][0];
    for (const [name] of m) while (!name.startsWith(common)) common = common.slice(0, -1);
    if (m.length === 1) common = m[0][0] + (m[0][1] ? ' ' : '');
    if (common.length > this.buf.length) {
      this.setLine(common);
      this.redraw();
    }
  }

  private commandList(list: readonly (typeof COMMANDS)[number][]): string[] {
    return list.map(([name, args, what]) => `  ${fit(name + (args ? ' ' + args : ''), 28)} ${what}`);
  }

  private enter() {
    const text = this.buf;
    const t = text.trim();
    this.setLine('');
    this.pastAt = -1;
    if (t && !this.ask?.secret && this.past[this.past.length - 1] !== text) this.past.push(text);
    if (this.past.length > 100) this.past.shift();

    if (this.ask && !(t.startsWith('/') && !this.ask.secret)) {
      const a = this.ask;
      this.ask = undefined;
      this.print([`(${a.label}) ${this.hooks.cwdPath()}>${a.secret ? '*'.repeat([...text].length) : text}`]);
      if (!t && !a.secret) {
        if (a.onEmpty) return void this.run(a.onEmpty);
        return this.print(['  cancelled']);
      }
      return void this.run(() => a.handle(a.secret ? text : t));
    }
    if (!t) {
      if (this.menu) {
        const m = this.menu;
        const echo = this.cwd();
        this.menu = undefined;
        this.print([echo]);
        if (m.onEmpty) return void this.run(m.onEmpty);
        return this.print(['  closed']);
      }
      return this.print([this.cwd()]);
    }
    if (t === '/cls' || t === '/clear') {
      this.menu = undefined;
      this.cursorRow = 0;
      this.liveRows = 0;
      this.out.fire('\x1b[2J\x1b[3J\x1b[H');
      return this.redraw();
    }
    if (t.startsWith('/')) {
      this.print([this.cwd() + text]);
      this.menu = undefined;
      this.ask = undefined;
      return void this.run(() => this.command(t));
    }
    if (this.menu) return this.pickFromMenu(t);
    if (this.mode === 'yt') {
      // Music: a number plays from the list, a link plays it, words search. Nothing goes to the chat.
      this.print([this.cwd() + text]);
      if (/^\d+$/.test(t)) return void this.run(() => this.playPick(Number(t)));
      if (/^https?:\/\//i.test(t)) return void this.run(() => this.playUrl(t));
      return void this.run(() => this.search(t));
    }
    if (this.mode === 'game') {
      this.print([this.cwd() + text]);
      return void this.run(() => this.gameInput(t));
    }
    if (!this.key) {
      // No chat open: keep what was typed, so nothing is lost.
      this.print(['  no chat is open: type /chat and pick one (your text is kept)']);
      this.setLine(text);
      return this.redraw();
    }
    this.typingSent = 0;
    this.chat.sendTyping(this.key, false);
    const m = this.chat.sendText(this.key, text);
    if (m) {
      this.printed.add(m.mid);
      this.print(this.lineOf(m));
    } else this.print([this.cwd() + text]);
  }

  /** Run a step; any error becomes a line on the screen. */
  private run(step: () => unknown): void {
    try {
      const r = step();
      if (r instanceof Promise) r.catch((e) => this.print([`  ${(e as Error).message}`]));
    } catch (e) {
      this.print([`  ${(e as Error).message}`]);
    }
  }

  // ── Numbered lists ──

  /** Show a numbered list; the next number typed picks from it. */
  private showMenu(head: string[], menu: Menu, hint?: string) {
    this.menu = menu;
    this.print([
      ...head,
      ...menu.items.map((it, i) => `  ${String(i + 1).padStart(2)}. ${it.label}`),
      ...(hint ? [`  ${hint}`] : []),
    ]);
  }

  private pickFromMenu(t: string) {
    const m = this.menu!;
    this.print([this.cwd() + t]);
    if (m.multi && /^\d+([\s,]+\d+)+$/.test(t)) {
      const nums = t.split(/[\s,]+/).map(Number);
      if (nums.every((n) => n >= 1 && n <= m.items.length)) {
        this.menu = undefined;
        return void this.run(() => m.multi!(nums));
      }
    }
    if (/^\d+$/.test(t)) {
      const item = m.items[Number(t) - 1];
      if (!item) return this.print([`  no number ${t}. Type 1 to ${m.items.length}, or Enter to close.`]);
      this.menu = undefined;
      if (m.multi) return void this.run(() => m.multi!([Number(t)]));
      return void this.run(item.run);
    }
    const byText = m.byText?.(t);
    if (byText) {
      this.menu = undefined;
      return void this.run(byText);
    }
    this.print([m.notFound ? m.notFound(t) : `  type a number from 1 to ${m.items.length}, or Enter to close`]);
  }

  // ── Commands ──

  private async command(text: string): Promise<unknown> {
    const [first, ...rest] = text.slice(1).split(/\s+/);
    const raw = first.toLowerCase();
    const word = ALIASES[raw] ?? raw;
    const arg = rest.join(' ').trim();
    const media = this.media();
    switch (word) {
      case 'help':
        return this.help(arg);
      case 'chat': {
        if (this.mode !== 'chat') this.leaveMode();
        if (!arg) return this.askChat();
        const c = this.findChat(arg);
        if (!c) return this.print([`  no chat "${clean(arg)}". Type /chat for the list`]);
        return this.goTo(c);
      }
      case 'settings':
        return this.settings();
      case 'name': {
        if (!arg) return this.askName();
        this.chat.setName(arg);
        return this.print([`  your name is now ${clean(this.chat.me.name)}`]);
      }
      case 'notify': {
        const on = arg.toLowerCase();
        if (on !== 'on' && on !== 'off') return this.print([`  notifications are ${this.notifyOn() ? 'on' : 'off'}. /notify on  or  /notify off`]);
        return this.setNotify(on === 'on');
      }
      case 'pin': {
        const [action, value] = arg.split(/\s+/);
        if (action !== 'set' && action !== 'off') return this.print(['  /pin set  or  /pin off']);
        if (!this.hooks.pin) return this.print(['  the PIN can be set in VS Code: ⚙ → PIN lock']);
        if (action === 'off') return this.print([`  ${await this.hooks.pin('off')}`]);
        if (value && /^\d{4}$/.test(value)) return this.print([`  ${await this.hooks.pin('set', value)}`]);
        return this.askPin();
      }
      case 'group':
        return this.groupCommand(arg);
      case 'reply':
      case 'edit':
      case 'del':
      case 'react':
        return this.messageCommand(word, arg);
      case 'send':
        if (!arg) {
          this.ask = { label: 'files', placeholder: 'type or drag a file or folder here, then Enter', handle: (p) => this.sendFile(p) };
          return this.print(['  which file or folder? (Esc cancels)']);
        }
        return this.sendFile(arg);
      case 'files':
        return this.filesCommand(arg);
      case 'folder':
        return this.folderCommand(arg);
      case 'open':
        return this.openCommand(arg);
      case 'again':
        return this.gameCommand('again');
      case 'game':
        return this.gameCommand(arg);
      case 'roll':
      case 'move':
      case 'up':
      case 'down':
      case 'left':
      case 'right':
        return this.gameInput(word === 'move' ? arg : `${word} ${arg}`.trim());
      case 'share':
        return this.shareCommand(arg);
      case 'watch':
        return this.watchCommand(arg);
      case 'update':
        if (!this.hooks.update) return this.print(['  in VS Code, updates come by themselves (⚙ → Check for updates)']);
        try {
          return this.print([`  ${await this.hooks.update()}`]);
        } catch (e) {
          return this.print([`  update failed: ${(e as Error).message}`]);
        }
      case 'show':
        if (!this.hooks.show) return this.print(['  only in VS Code. /exit closes LanHub here']);
        this.mode = 'chat';
        return this.hooks.show(this.key);
      case 'notes':
        if (!this.hooks.toNotes) return this.print(['  only in VS Code. /exit closes LanHub here']);
        this.mode = 'chat';
        return this.hooks.toNotes(this.key);
      case 'exit':
        if (!this.hooks.exit) return this.print(['  /show goes back to the normal chat']);
        return this.hooks.exit();
      case 'media':
        this.enterMedia(!arg);
        if (arg) return this.search(arg);
        return;
      case 'play': {
        const [gameWord] = arg.toLowerCase().split(/\s+/);
        if (['chess', 'ttt', 'ludo', 'snake', 'tic-tac-toe'].includes(gameWord)) return this.gameCommand(arg);
        if (!arg) {
          media.control('resume');
          return this.print(['  playing']);
        }
        if (/^\d+$/.test(arg)) return this.playPick(Number(arg));
        return this.playUrl(arg);
      }
      case 'next': {
        // The next one in the last list (search results or /media); the Next button does the same.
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
        return this.print(['  paused  ·  /resume goes on']);
      case 'resume':
        media.control('resume');
        return this.print(['  playing']);
      case 'stop':
        media.control('stop');
        return this.print(['  music stopped']);
      case 'forward':
      case 'rewind': {
        const secs = Math.min(3600, Math.max(1, Number(arg) || 10));
        media.control('seek', word === 'forward' ? secs : -secs);
        return this.print([`  ${word === 'forward' ? '+' : '-'}${secs} s`]);
      }
      case 'video':
        media.control('show');
        return this.print(['  video shown  ·  /sound hides it again']);
      case 'sound':
        media.control('hide');
        return this.print(['  sound only  ·  /video shows it']);
      case 'now': {
        const st = await media.status();
        if (!st) return this.print(['  nothing is playing  ·  /media to pick music']);
        return this.print([
          `  ${st.playing ? 'playing' : 'paused'}: ${clean(st.title || st.id || '')} · ${clock(st.cur)} / ${st.dur ? clock(st.dur) : 'live'}${st.hidden ? ' · sound only' : ''}`,
        ]);
      }
      case 'save': {
        const saved = await media.toggleSaveCurrent();
        return this.print([saved === undefined ? '  nothing is playing' : saved ? '  saved  ·  it shows in /media' : '  removed from saved']);
      }
      case 'rooms':
        return this.roomsCommand(arg);
      case 'bot':
      case 'bots':
        return this.botCommand(arg);
      case 'leave':
        // In a game (or with a game open), /leave leaves the game room; otherwise it stops sound-room listening.
        if (this.mode === 'game' || (this.chat.zoneState().room && !this.hooks.stream?.()?.state().listen)) return this.gameCommand('leave');
        return this.streamCommand(word, arg);
      case 'stream':
      case 'listen':
      case 'volume':
        return this.streamCommand(word, arg);
    }
    // Never send a typo to a colleague.
    return this.print([`  unknown command /${clean(first)}  ·  /help shows what you can type`]);
  }

  private help(arg: string) {
    const list = this.commands();
    const section = (['chat', 'files', 'media', 'rooms', 'games', 'share', 'you'] as Section[]).find((s) => s.startsWith(arg.toLowerCase()) && arg);
    if (arg.toLowerCase() === 'all') return this.print([...this.commandList(list), ...(NOTES.files ?? [])]);
    if (section) return this.print([...this.commandList(list.filter((c) => c[3] === section)), ...(NOTES[section] ?? [])]);
    const names = (s: Section) => list.filter((c) => c[3] === s).map((c) => c[0]).join('  ');
    return this.print([
      '  LanHub: type a command, or just a number when a list is showing.',
      `  chat     ${names('chat')}`,
      `  files    ${names('files')}`,
      `  music    ${names('media')}`,
      ...(this.hooks.stream ? [`  rooms    ${names('rooms')}`] : []),
      `  games    ${names('games')}`,
      ...(this.hooks.sharing ? [`  screen   ${names('share')}`] : []),
      `  you      ${names('you')}`,
      `  more:    ${['chat', 'files', 'media', ...(this.hooks.stream ? ['rooms'] : []), 'games', ...(this.hooks.sharing ? ['share'] : []), 'you'].map((s) => '/help ' + s).join('  ·  ')}  ·  /help all`,
      `  keys:    Tab completes  ·  ↑ ↓ earlier lines  ·  Esc cancels or hides everything${this.hooks.exit ? '  ·  Ctrl+C twice closes' : ''}`,
    ]);
  }

  /** Back to the chat from music or a game (the music and the game go on). */
  private leaveMode() {
    this.mode = 'chat';
    this.liveRows = 0;
    this.newCount = 0;
    if (this.key) {
      this.chat.markRead(this.key);
      this.refresh();
    }
  }

  // ── Chats ──

  /** A chat by its number in the /chat list, or by (the start of) its name. */
  private findChat(arg: string) {
    const list = this.chat.chats();
    const n = Number(arg);
    if (Number.isInteger(n) && String(n) === arg.trim()) return list[n - 1];
    const a = arg.trim().toLowerCase();
    if (!a) return undefined;
    return list.find((c) => c.title.toLowerCase() === a) ?? list.find((c) => c.title.toLowerCase().startsWith(a)) ?? list.find((c) => c.title.toLowerCase().includes(a));
  }

  /** The numbered list of chats: people and groups, newest first. Typing a number goes there. */
  private askChat() {
    const list = this.chat.chats();
    if (!list.length) return this.print(['  no chats yet. People show up here when they open LanHub on the same network.']);
    if (this.key) this.chat.sendTyping(this.key, false);
    this.newCount = 0;
    this.showMenu(
      [],
      {
        items: list.map((c) => {
          const what = c.kind === 'group' ? `group, ${c.members?.length ?? 0} people` : c.online ? 'online' : 'offline';
          return { label: `${fit(clean(c.title), 24)} ${fit(what, 18)}${c.unread ? `${c.unread} new` : ''}${c.key === this.key ? '  <- here' : ''}`, run: () => this.goTo(c) };
        }),
        placeholder: 'type a number (or a name)  ·  Enter stays here',
        byText: (t) => {
          const c = this.findChat(t);
          return c ? () => this.goTo(c) : undefined;
        },
        notFound: (t) => `  no chat "${clean(t)}". Type a number from the list, or Enter to stay.`,
        onEmpty: () => this.print([this.key ? `  staying in: ${clean(this.chat.summary(this.key)?.title ?? '')}` : '  no chat picked. /chat shows the list']),
      },
      'type the number (or a name) and press Enter. Enter alone stays here.'
    );
  }

  /** Go into a chat: chat mode, its last lines, marked as read. */
  private goTo(c: { key: string; title: string }) {
    if (this.key && this.key !== c.key) this.chat.sendTyping(this.key, false);
    this.key = c.key;
    this.mode = 'chat';
    this.newCount = 0;
    this.liveRows = 0;
    this.chat.markRead(c.key);
    for (const m of this.chat.messages(c.key)) this.printed.add(m.mid);
    const last = this.chat.messages(c.key).slice(-10).flatMap((m) => this.lineOf(m));
    this.print([`  now in: ${clean(c.title)}${last.length ? '' : '  (no messages yet: type one and press Enter)'}`, ...last]);
  }

  /** The last messages of this chat, numbered from 1 (oldest) — the same numbers in every list. */
  private recent() {
    return this.key ? this.chat.messages(this.key).filter((m) => !m.system).slice(-9) : [];
  }

  private recentLabel(m: Msg) {
    const who = m.from === this.chat.me.id ? 'you' : clean(m.fromName);
    const text = m.deleted ? '(deleted)' : m.file ? `[file] ${m.file.name}` : m.text;
    return `${who}: ${short(clean(text.replace(/\n/g, ' ')), 60)}`;
  }

  /** /reply, /edit, /del, /react: with a number it acts on that message; without one, a numbered list first. */
  private messageCommand(word: 'reply' | 'edit' | 'del' | 'react', arg: string) {
    if (!this.key) return this.print(['  open a chat first: /chat']);
    const list = this.recent();
    if (!list.length) return this.print(['  no messages in this chat yet']);
    const [n, ...words] = arg.split(/\s+/);
    const after = words.join(' ').trim();
    if (n && /^\d+$/.test(n)) {
      const m = list[Number(n) - 1];
      if (!m) return this.print([`  no message ${n}. /${word} shows the list`]);
      return this.onMessage(word, m, after);
    }
    const verb = { reply: 'answer', edit: 'change', del: 'delete', react: 'react to' }[word];
    this.showMenu([], { items: list.map((m) => ({ label: this.recentLabel(m), run: () => this.onMessage(word, m, '') })), placeholder: `which message to ${verb}? type its number` });
  }

  private onMessage(word: 'reply' | 'edit' | 'del' | 'react', m: Msg, text: string) {
    const key = this.key!;
    const mine = m.from === this.chat.me.id;
    if ((word === 'edit' || word === 'del') && (!mine || m.deleted)) return this.print(['  you can only change or delete your own messages']);
    if (word === 'reply') {
      const send = (body: string) => {
        const sent = this.chat.sendText(key, body, m.mid);
        if (sent) this.printed.add(sent.mid);
        this.print([`  you : ${clean(body)}  (reply to ${clean(m.fromName)})`]);
      };
      if (text) return send(text);
      this.ask = { label: 'reply', placeholder: `your answer to "${short(clean(m.text), 30)}"`, handle: send };
      return this.redraw();
    }
    if (word === 'edit') {
      const edit = (body: string) => this.print([this.chat.editMsg(key, m.mid, body) ? '  message edited' : '  could not edit that message']);
      if (text) return edit(text);
      this.ask = { label: 'edit', placeholder: `new text for "${short(clean(m.text), 30)}"`, handle: edit };
      return this.redraw();
    }
    if (word === 'del') return this.print([this.chat.deleteForEveryone(key, m.mid) ? '  message deleted for everyone' : '  could not delete that message']);
    const react = (emoji: string) => {
      this.chat.react(key, m.mid, emoji);
      this.print([`  reacted ${clean(emoji)}`]);
    };
    if (text) return react(text);
    this.showMenu([], { items: REACTIONS.map((e) => ({ label: e, run: () => react(e) })), placeholder: 'which reaction? type its number' });
  }

  /**
   * /send: into the open chat when there is one and this is a single file within 25 MB (where it
   * waits until someone saves it). Otherwise — no chat open, a folder, or something bigger — it
   * asks which devices to send to and goes straight to them.
   */
  private async sendFile(p: string) {
    const file = p.trim().replace(/^['"]|['"]$/g, '');
    if (!file) return this.print(['  which file or folder? /send <path>']);
    let look: Awaited<ReturnType<typeof ChatNode.look>>;
    try {
      look = await ChatNode.look(file);
    } catch (e) {
      const why = (e as NodeJS.ErrnoException).code === 'ENOENT' ? 'there is nothing at that path' : (e as Error).message;
      return this.print([`  ${clean(why)}`]);
    }
    if (this.key && !look.folder && look.bytes <= MAX_FILE) {
      const sent = await this.chat.sendFile(this.key, file);
      this.printed.add(sent.mid);
      return this.print([`  sent ${clean(sent.file?.name ?? path.basename(file))} to this chat  ·  /send with no chat open goes straight to a device`]);
    }
    return this.dropPick(file, look);
  }

  /** /send straight to devices: pick who, then push it to each of them. */
  private dropPick(file: string, look: Awaited<ReturnType<typeof ChatNode.look>>) {
    const online = this.chat.contacts().filter((c) => c.online);
    const what = `${clean(look.name)}${look.folder ? ` (${look.files.length} ${look.files.length === 1 ? 'file' : 'files'})` : ''}  ·  ${size(look.bytes)}`;
    if (!online.length) {
      this.print([
        `  ${what}`,
        '  nobody is online to send it to. They need LanHub open on the same network.',
        "  If your network blocks finding people, type their IP address (ipconfig on their",
        '  computer shows it). Enter skips.',
      ]);
      // Adding them here is enough: both computers remember each other from then on.
      return this.askForIp(() => this.print([`  /send ${clean(file)} again when they are online`]));
    }
    return this.showMenu([`  send ${what} to whom?`], {
      label: 'files',
      items: [...online.map((c) => ({ label: clean(c.name), run: () => undefined })), { label: 'Everyone online', run: () => undefined }],
      placeholder: 'type numbers, like 1 3',
      multi: (nums) => this.dropTo(file, look, nums.includes(online.length + 1) ? online.map((c) => c.id) : nums.map((n) => online[n - 1].id)),
    });
  }

  /** Send it to each device in turn, saying how it went for each. */
  private async dropTo(file: string, look: Awaited<ReturnType<typeof ChatNode.look>>, ids: string[]) {
    const who = [...new Set(ids)].filter(Boolean);
    if (!who.length) return this.print(['  pick at least one device']);
    this.print([`  sending ${clean(look.name)} (${size(look.bytes)}) to ${who.map((id) => clean(this.chat.nameOf(id))).join(', ')}...`]);
    for (const id of who) {
      const name = clean(this.chat.nameOf(id));
      try {
        await this.chat.dropTo(id, file);
        this.print([`  ${name}: saved in their LanHub folder`]);
      } catch (e) {
        this.print([`  ${name}: ${clean((e as Error).message)}`]);
      }
    }
  }

  private filesCommand(arg: string) {
    const list = this.recent().filter((m) => !!m.file && !m.deleted);
    if (!list.length) return this.print(['  no files in this chat  ·  /send to send one']);
    const get = async (m: Msg) => {
      if (!this.hooks.getFile) return this.print(['  saving files works in the chat panel here']);
      this.print([`  saving ${clean(m.file!.name)}...`]);
      this.print([`  ${await this.hooks.getFile(m.file!, /\.(png|jpe?g|gif|webp|bmp)$/i.test(m.file!.name))}`]);
    };
    if (/^\d+$/.test(arg)) {
      const m = list[Number(arg) - 1];
      return m ? get(m) : this.print([`  no file ${arg}. /files shows the list`]);
    }
    this.showMenu([], { label: 'files', items: list.map((m) => ({ label: `${fit(clean(m.file!.name), 40)} ${size(m.file!.size)}  from ${m.from === this.chat.me.id ? 'you' : clean(m.fromName)}`, run: () => get(m) })), placeholder: 'type a number to save that file' });
  }

  /**
   * /folder: see another person's LanHub folder (the files you sent them with /send) and delete
   * things in it, from your own computer. Only that one folder, and only people who are online.
   */
  private folderCommand(arg: string): unknown {
    return this.pickPersonThen(arg, '/folder', (id, name) => this.openFolder(id, name, 'manage'));
  }

  /** /open: show the person's LanHub folder, then a number opens that item on THEIR computer. */
  private openCommand(arg: string): unknown {
    return this.pickPersonThen(arg, '/open', (id, name) => this.openFolder(id, name, 'open'));
  }

  /** Work out whose folder to use (a typed name, the open one-to-one chat, or a pick), then go on. */
  private pickPersonThen(arg: string, cmd: string, then: (id: string, name: string) => unknown): unknown {
    const online = this.chat.contacts().filter((c) => c.online);
    const match = (q: string) =>
      online.find((c) => c.name.toLowerCase() === q.toLowerCase()) ?? online.find((c) => c.name.toLowerCase().startsWith(q.toLowerCase()));
    const byName = arg ? match(arg) : undefined;
    const current = !arg && this.key && !this.key.startsWith('g:') ? online.find((c) => c.id === this.key) : undefined;
    const who = byName ?? current;
    if (arg && !byName) return this.print([`  nobody online called "${clean(arg)}"  ·  ${cmd} shows who is online`]);
    if (who) return then(who.id, clean(who.name));
    if (!online.length) return this.print(['  nobody is online. People show up when they open LanHub.']);
    return this.showMenu(['  whose LanHub folder?'], {
      label: 'files',
      items: online.map((c) => ({ label: clean(c.name), run: () => then(c.id, clean(c.name)) })),
      placeholder: 'type a number',
    });
  }

  private async openFolder(id: string, name: string, mode: 'manage' | 'open'): Promise<unknown> {
    this.print([`  reading ${name}'s LanHub folder...`]);
    let items: DropItem[];
    try {
      items = await this.chat.listDrop(id);
    } catch (e) {
      return this.print([`  ${clean((e as Error).message)}`]);
    }
    if (!items.length) return this.print([`  ${name}'s LanHub folder is empty`]);
    const line = (it: DropItem) => `${fit(clean(it.name) + (it.dir ? '\\' : ''), 42)} ${fit(it.dir ? 'folder' : size(it.size), 9)} ${ago(it.mtime)}`;
    const hint = mode === 'open' ? 'type a number to open it on their computer  ·  Enter closes' : 'type a number to delete that item  ·  Enter closes';
    return this.showMenu([`  ${name}'s LanHub folder — ${items.length} ${items.length === 1 ? 'item' : 'items'}:`], {
      label: 'files',
      items: items.map((it) => ({
        label: line(it),
        run: () => (mode === 'open' ? this.openDropItem(id, name, it) : this.askDeleteDrop(id, name, it)),
      })),
      placeholder: hint,
    });
  }

  private async openDropItem(id: string, name: string, it: DropItem): Promise<unknown> {
    try {
      await this.chat.openDrop(id, it.name);
      return this.print([`  opened ${clean(it.name)} on ${name}'s computer`]);
    } catch (e) {
      return this.print([`  ${clean((e as Error).message)}`]);
    }
  }

  private askDeleteDrop(id: string, name: string, it: DropItem): void {
    this.ask = {
      label: 'files',
      placeholder: `delete "${short(clean(it.name), 24)}" from ${name}'s computer? type yes`,
      handle: async (answer) => {
        if (answer.trim().toLowerCase() !== 'yes') return this.print(['  left it there']);
        try {
          await this.chat.deleteDrop(id, it.name);
          this.print([`  deleted ${clean(it.name)} from ${name}'s LanHub folder`]);
        } catch (e) {
          this.print([`  ${clean((e as Error).message)}`]);
        }
      },
    };
    this.redraw();
  }

  private groupCommand(arg: string): unknown {
    const [sub, ...words] = arg.split(/\s+/);
    const rest = words.join(' ').trim();
    const people = this.chat.contacts();
    const resolve = (name: string) => {
      const q = name.replace(/^@/, '').toLowerCase();
      return people.find((p) => p.name.toLowerCase() === q) ?? people.find((p) => p.name.toLowerCase().startsWith(q));
    };
    const inGroup = !!this.key?.startsWith('g:');
    const gid = this.key?.slice(2) ?? '';
    const create = (name: string, ids: string[]) => {
      const key = this.chat.createGroup(name, ids);
      this.goTo({ key, title: this.chat.summary(key)?.title ?? name });
    };
    const pickPeople = (head: string, done: (ids: string[]) => unknown) => {
      if (!people.length) return this.print(['  nobody to pick yet: people show up when they open LanHub']);
      this.showMenu([`  ${head}`], {
        items: people.map((p) => ({ label: `${clean(p.name)}${p.online ? '' : '  (offline)'}`, run: () => undefined })),
        placeholder: 'type numbers, like 1 3',
        multi: (nums) => done(nums.map((n) => people[n - 1].id)),
      });
    };
    const newGroup = (name?: string) => {
      const withName = (n: string) => pickPeople(`who is in "${clean(n)}"? type their numbers, like 1 3`, (ids) => create(n, ids));
      if (name) return withName(name);
      this.ask = { label: 'group', placeholder: 'name of the new group', handle: withName };
      this.redraw();
    };
    if (sub === 'new') {
      const at = rest.indexOf('@');
      const name = (at < 0 ? rest : rest.slice(0, at)).trim();
      if (at >= 0 && name) {
        const ids = [...rest.slice(at).matchAll(/@([^\s,]+)/g)].map((m) => resolve(m[1])).filter((p): p is NonNullable<typeof p> => !!p).map((p) => p.id);
        return create(name, ids);
      }
      return newGroup(name || undefined);
    }
    if ((sub === 'add' || sub === 'kick' || sub === 'remove' || sub === 'leave') && !inGroup) return this.print(['  open a group first (/chat), or /group new']);
    if (sub === 'leave') {
      this.chat.leaveGroup(gid);
      this.key = undefined;
      return this.print(['  you left the group']);
    }
    if (sub === 'add' || sub === 'kick' || sub === 'remove') {
      const adding = sub === 'add';
      const act = (ids: string[]) => {
        if (adding) this.chat.addMembers(gid, ids);
        else this.chat.removeMembers(gid, ids);
        this.print([`  ${adding ? 'added' : 'removed'} ${ids.map((id) => clean(this.chat.nameOf(id))).join(', ')}`]);
      };
      if (rest) {
        const person = resolve(rest);
        return person ? act([person.id]) : this.print([`  nobody called "${clean(rest)}"`]);
      }
      return pickPeople(adding ? 'who should be added? type their numbers' : 'who should be removed? type their numbers', act);
    }
    const items = inGroup
      ? [
          { label: 'Add people to this group', run: () => this.groupCommand('add') },
          { label: 'Remove people from this group', run: () => this.groupCommand('remove') },
          { label: 'Leave this group', run: () => this.groupCommand('leave') },
          { label: 'New group', run: () => newGroup() },
        ]
      : [{ label: 'New group', run: () => newGroup() }];
    this.showMenu([], { items, placeholder: 'type a number' });
  }

  // ── You ──

  private settings() {
    const pinOn = this.hooks.pin;
    this.showMenu(
      [`  name: ${clean(this.chat.me.name)}  ·  notifications: ${this.notifyOn() ? 'on' : 'off'}  ·  seen receipts: ${this.chat.readReceipts ? 'on' : 'off'}`],
      {
        items: [
          { label: 'Change my name', run: () => this.askName() },
          { label: `Notifications: turn ${this.notifyOn() ? 'off' : 'on'}`, run: () => this.setNotify(!this.notifyOn()) },
          ...(pinOn
            ? [
                { label: 'Set a PIN (4 digits)', run: () => this.askPin() },
                { label: 'Remove the PIN', run: async () => this.print([`  ${await pinOn('off')}`]) },
              ]
            : []),
          ...(this.hooks.autoLock
            ? [{ label: `Auto-lock: ${lockText(this.hooks.autoLock.get())} (change)`, run: () => this.autoLockMenu() }]
            : []),
        ],
        placeholder: 'type a number',
      }
    );
  }

  /** How long LanHub waits before it locks by itself (with a PIN set). */
  private autoLockMenu() {
    const auto = this.hooks.autoLock;
    if (!auto) return;
    const now = auto.get();
    const choice = (min: number) => ({
      label: `${min === 0 ? 'Never (only when VS Code starts or you lock it)' : `After ${min} minutes not using LanHub`}${min === now ? '  ← now' : ''}`,
      run: async () => {
        await auto.set(min);
        this.print([`  auto-lock: ${lockText(min)}`]);
      },
    });
    this.showMenu([`  With a PIN set, LanHub locks by itself when you do not use it. Now: ${lockText(now)}`], {
      items: [0, 5, 15, 30, 60].map(choice),
      placeholder: 'type a number',
    });
  }

  private askName() {
    this.ask = {
      label: 'name',
      placeholder: `your new name (now ${clean(this.chat.me.name)})`,
      handle: (name) => {
        this.chat.setName(name);
        this.print([`  your name is now ${clean(this.chat.me.name)}`]);
      },
    };
    this.redraw();
  }

  private async setNotify(on: boolean) {
    await this.hooks.notify?.(on);
    this.print([on ? '  notifications on: messages from other chats show as lines' : '  notifications off: other chats only show a count']);
  }

  /** The PIN, typed twice and hidden, so a typo cannot lock you out. */
  private askPin() {
    if (!this.hooks.pin) return this.print(['  the PIN can be set in VS Code: ⚙ → PIN lock']);
    this.ask = {
      label: 'PIN',
      placeholder: '4 digits',
      secret: true,
      handle: (pin) => {
        if (!/^\d{4}$/.test(pin)) return this.print(['  the PIN must be exactly 4 digits. /pin set to try again']);
        this.ask = {
          label: 'PIN again',
          placeholder: 'the same 4 digits',
          secret: true,
          handle: async (again) => {
            if (again !== pin) return this.print(['  the two PINs are not the same. /pin set to try again']);
            this.print([`  ${await this.hooks.pin!('set', pin)}`]);
          },
        };
        this.redraw();
      },
    };
    this.print(['  PIN: type 4 digits (they are hidden), then Enter. Esc cancels.']);
  }

  // ── Music ──

  /** Music mode: typing searches, a number plays. The chat is cut off (new messages only show as a count). */
  private enterMedia(list = true) {
    if (this.key) this.chat.sendTyping(this.key, false);
    this.mode = 'yt';
    this.newCount = 0;
    if (list) this.showMedia();
    else this.redraw();
  }

  private async search(words: string) {
    this.print([`  searching "${clean(words)}"...`]);
    const media = this.media();
    const found = await media.search(words);
    if (!found.length) return this.print(['  nothing found (or YouTube changed its page). A YouTube link works too.']);
    this.picks = found.map((v) => ({ title: v.title, url: `https://www.youtube.com/watch?v=${v.id}` }));
    media.setList(this.picks);
    return this.print([
      ...found.map((v, i) => `  ${String(i + 1).padStart(2)}. ${fit(clean(v.title), 60)} ${v.live ? 'LIVE' : v.length}  ${clean(v.channel)}`),
      '  type a number to play it',
    ]);
  }

  private async playPick(n: number) {
    const pick = this.picks[n - 1];
    if (!pick) return this.print([this.picks.length ? `  no number ${n}. Type 1 to ${this.picks.length}` : '  no list yet: /media shows yours, or type words to search']);
    return this.playUrl(pick.url, pick.title, n - 1);
  }

  private async playUrl(url: string, title?: string, at?: number) {
    const err = await this.media().play(url, true, at);
    if (err) return this.print([`  ${err}`]);
    return this.print([`  now playing (sound only): ${clean(title ?? url)}`, '  /pause  /next  /stop  /video shows it  ·  /chat goes back to chat (the music goes on)']);
  }

  private showMedia() {
    const { recent, saved } = this.media().lists();
    this.picks = [...recent, ...saved].map((e) => ({ title: e.title, url: e.url }));
    this.media().setList(this.picks);
    if (!this.picks.length) return this.print(['  music: type words to search YouTube (like lofi music) and press Enter.', '  /chat goes back to chat.']);
    let n = 0;
    return this.print([
      '  music: type a number to play, or words to search YouTube. /chat goes back to chat.',
      ...(recent.length ? ['  recent:'] : []),
      ...recent.map((e) => `  ${String(++n).padStart(2)}. ${fit(clean(e.title), 70)}`),
      ...(saved.length ? ['  saved:'] : []),
      ...saved.map((e) => `  ${String(++n).padStart(2)}. ${fit(clean(e.title), 70)}`),
    ]);
  }

  // ── Games ──

  /** /game: with a game open, its board; otherwise a numbered list: rooms to join, then new games. */
  private gameCommand(arg: string): unknown {
    const z = this.chat.zoneState();
    const me = this.chat.me.id;
    const [w1, w2] = arg.toLowerCase().split(/\s+/);
    if (['leave', 'quit', 'exit'].includes(w1)) {
      if (!z.room) return this.print(['  you are not in a game room  ·  /rooms shows them']);
      const name = GAME_NAME[z.room.game];
      void this.chat.zoneAct({ a: 'leave' });
      this.mode = 'chat';
      this.liveRows = 0;
      return this.print([`  you left the ${name} room  ·  /rooms shows the others  ·  /game starts a new one`]);
    }
    if (w1 === 'rooms') return this.roomsCommand(w2 ?? '');
    if (z.room && ['again', 'resign', 'draw'].includes(w1)) return this.gameInput(w1);
    const game = (w1 === 'tic-tac-toe' ? 'ttt' : w1) as GameId;
    if (['chess', 'ttt', 'ludo', 'snake'].includes(game)) {
      const name = (w2 ?? '').replace(/^@/, '');
      if (name) {
        const person = this.chat.contacts().find((p) => p.name.toLowerCase() === name || p.name.toLowerCase().startsWith(name));
        const room = z.rooms.find((r) => r.game === game && person && r.owner === person.id && r.open);
        if (room) return this.joinRoom(room.id);
      }
      return this.newGame(game);
    }
    if (z.room && !arg) return this.openBoard();
    const joinable = z.rooms.filter((r) => r.open && r.owner !== me);
    const items = [
      ...joinable.map((r) => ({
        label: `Join ${clean(this.chat.nameOf(r.owner))}'s ${GAME_NAME[r.game]} (${r.players.length ? r.players.map(clean).join(', ') : 'waiting'})`,
        run: () => this.joinRoom(r.id),
      })),
      ...(['chess', 'ttt', 'ludo', 'snake'] as GameId[]).flatMap((g) => [
        { label: `New ${GAME_NAME[g]} game`, run: () => this.newGame(g) },
        { label: `Play ${GAME_NAME[g]} with the bot`, run: () => this.newGame(g, true) },
      ]),
    ];
    if (/^\d+$/.test(arg)) {
      const item = items[Number(arg) - 1];
      return item ? item.run() : this.print([`  no number ${arg}. /game shows the list`]);
    }
    const watching = z.rooms.filter((r) => !r.open && r.state === 'playing' && r.owner !== me);
    this.showMenu(
      watching.length ? [`  playing now: ${watching.map((r) => `${GAME_NAME[r.game]} (${r.players.map(clean).join(' vs ')})`).join(', ')}`] : [],
      { items, placeholder: 'type a number to join or start a game' }
    );
  }

  /** A new game room. withBot: nobody else needed: the bot (or bots) take the other seats right away. */
  private newGame(game: GameId, withBot = false) {
    const start = async (players: number) => {
      this.chat.createRoom('random', game, players);
      const note = this.chat.zoneState().note;
      if (note && !this.chat.zoneState().room) return this.print([`  ${clean(note)}`]);
      if (withBot) {
        await this.chat.zoneAct({ a: 'bot', fill: true });
        this.print([`  ${GAME_NAME[game]} against the bot${players > 2 ? 's' : ''}: have fun!`]);
      } else this.print([`  new ${GAME_NAME[game]} game: colleagues see it in /game and can join.  ·  /bot plays the bot instead`]);
      this.openBoard();
    };
    if (game === 'ludo' || game === 'snake') {
      return this.showMenu([withBot ? `  ${GAME_NAME[game]}: how many bots?` : `  ${GAME_NAME[game]}: how many players?`], {
        items: [2, 3, 4].map((n) => ({ label: withBot ? `${n - 1} bot${n > 2 ? 's' : ''}` : `${n} players`, run: () => start(n) })),
        placeholder: 'type a number',
      });
    }
    void start(2);
  }

  /** /bot: nobody is coming: the bot takes the free seats of the room I am waiting in (or starts a game with it). */
  private async botCommand(arg: string) {
    const room = this.chat.zoneState().room;
    if (!room) {
      const game = (arg.toLowerCase() === 'tic-tac-toe' ? 'ttt' : arg.toLowerCase()) as GameId;
      if (['chess', 'ttt', 'ludo', 'snake'].includes(game)) return this.newGame(game, true);
      const games = ['chess', 'ttt', 'ludo', 'snake'] as GameId[];
      return this.showMenu(['  play which game against the bot?'], {
        items: games.map((g) => ({ label: GAME_NAME[g], run: () => this.newGame(g, true) })),
        placeholder: 'type a number',
      });
    }
    if (room.state !== 'waiting') return this.print(['  the game has started already: the bot can only join before it starts']);
    await this.chat.zoneAct({ a: 'bot', fill: true });
    this.openBoard();
  }

  private async joinRoom(id: string) {
    this.print(['  joining...']);
    await this.chat.zoneAct({ a: 'join', id });
    // Someone else's room comes over the network: wait a little for it.
    const end = Date.now() + 5000;
    while (!this.chat.zoneState().room && !this.chat.zoneState().note && Date.now() < end) await new Promise((r) => setTimeout(r, 100));
    const z = this.chat.zoneState();
    if (!z.room) return this.print([`  ${clean(z.note ?? 'could not join that room (it may be full or closed)')}`]);
    this.openBoard();
  }

  /** Game mode: the board shows and updates by itself; typing makes moves. */
  private openBoard() {
    if (this.key) this.chat.sendTyping(this.key, false);
    this.mode = 'game';
    this.newCount = 0;
    this.zoneSig = '';
    this.liveRows = 0;
    this.refreshZone(true);
  }

  private mySeat(room: RoomView): number | undefined {
    const me = this.chat.me.id;
    if (room.game === 'ludo') return room.ludo?.seats.findIndex((s) => s?.id === me);
    if (room.game === 'snake') return room.snake?.seats.findIndex((s) => s?.id === me);
    return room.w?.id === me ? 0 : room.b?.id === me ? 1 : -1;
  }

  private myTurn(room: RoomView): boolean {
    if (room.state !== 'playing') return false;
    const me = this.chat.me.id;
    if (room.game === 'ludo') return room.ludo?.seats[room.ludo.turn]?.id === me;
    if (room.game === 'snake') return false;
    return room[room.turn]?.id === me;
  }

  /** Draw the board again when the game changed (in game mode); otherwise say once when it is my turn. */
  private refreshZone(force = false) {
    const z = this.chat.zoneState();
    const room = z.room;
    if (!room) {
      if (this.mode === 'game') {
        this.mode = 'chat';
        this.liveRows = 0;
        this.print([`  ${clean(z.note ?? 'the game is closed')}`]);
      }
      return;
    }
    if (this.mode !== 'game') {
      const turn = this.myTurn(room) ? `${room.id}:${room.moves.length}:${room.ludo?.turn}:${room.ludo?.dice}` : '';
      if (turn && turn !== this.turnTold) this.print([`  your turn in ${GAME_NAME[room.game]}  ·  /game`]);
      this.turnTold = turn;
      return;
    }
    const sig = JSON.stringify([room.state, room.moves.length, room.turn, room.board, room.ludo, room.snake, room.result, room.w?.id, room.b?.id, z.note]);
    if (!force && sig === this.zoneSig) return;
    // Snake moves many times a second: draw at most 5 times a second.
    if (!force && room.game === 'snake' && Date.now() - this.zoneDrawn < 200) return;
    this.zoneSig = sig;
    this.zoneDrawn = Date.now();
    this.print(
      [...this.board(room), ...(z.note ? [`  ${clean(z.note)}`] : []), dim('  /rooms other rooms  ·  /leave this room  ·  /chat back to chat (the game goes on)')],
      true
    );
  }

  private board(room: RoomView): string[] {
    const seat = this.mySeat(room) ?? -1;
    const who = (s?: { name: string }) => (s ? clean(s.name) : 'waiting…');
    const result = room.result ? [`  ${clean(room.result.text)}  ·  type again for a new game`] : [];
    if (room.game === 'chess') {
      const flip = seat === 1;
      const rows: string[] = [];
      for (let i = 0; i < 8; i++) {
        const r = flip ? 7 - i : i;
        const cells = Array.from({ length: 8 }, (_, j) => {
          const c = flip ? 7 - j : j;
          const p = room.board[r * 8 + c] ?? '.';
          return p === '.' ? '·' : p;
        });
        rows.push(`  ${8 - r} │ ${cells.join(' │ ')} │`);
      }
      const files = flip ? 'h   g   f   e   d   c   b   a' : 'a   b   c   d   e   f   g   h';
      return [
        `  Chess · White: ${who(room.w)}  ·  Black: ${who(room.b)}${seat >= 0 ? `  ·  you are ${seat === 0 ? 'White (capitals)' : 'Black (small letters)'}` : '  ·  watching'}`,
        '  ┌───┬───┬───┬───┬───┬───┬───┬───┐',
        ...rows.flatMap((line, i) => (i < 7 ? [line, '  ├───┼───┼───┼───┼───┼───┼───┼───┤'] : [line])),
        '  └───┴───┴───┴───┴───┴───┴───┴───┘',
        `      ${files}`,
        ...(room.state === 'waiting' ? ['  waiting for a second player…'] : []),
        ...(room.state === 'playing' ? [`  ${this.myTurn(room) ? 'your move' : `${room.turn === 'w' ? 'White' : 'Black'} to move`}${room.check ? ' · check!' : ''}${room.moves.length ? `  ·  last: ${room.moves[room.moves.length - 1]}` : ''}`] : []),
        ...result,
      ];
    }
    if (room.game === 'ttt') {
      const b = room.board || '.........';
      const cell = (i: number) => (b[i] === '.' ? String(i + 1) : b[i]);
      return [
        `  Tic-tac-toe · X: ${who(room.w)}  ·  O: ${who(room.b)}${seat >= 0 ? `  ·  you are ${seat === 0 ? 'X' : 'O'}` : ''}`,
        '  ┌───┬───┬───┐',
        ...[0, 1, 2].flatMap((r) => [`  │ ${cell(r * 3)} │ ${cell(r * 3 + 1)} │ ${cell(r * 3 + 2)} │`, ...(r < 2 ? ['  ├───┼───┼───┤'] : [])]),
        '  └───┴───┴───┘',
        ...(room.state === 'waiting' ? ['  waiting for a second player…'] : []),
        ...(room.state === 'playing' ? [this.myTurn(room) ? '  your turn: type a free number 1-9' : `  ${room.turn === 'w' ? 'X' : 'O'} to play`] : []),
        ...result,
      ];
    }
    if (room.game === 'ludo') {
      const l = room.ludo;
      if (!l) return ['  Ludo'];
      const where = (p: number) => (p < 0 ? 'home' : p >= 56 ? 'done' : `step ${p + 1}`);
      return [
        `  Ludo · ${l.seats.filter(Boolean).length} of ${l.size} players`,
        ...l.seats.flatMap((s, i) =>
          s ? [`  ${l.turn === i && room.state === 'playing' ? '▶' : ' '} ${fit(`${clean(s.name)}${i === seat ? ' (you)' : ''}`, 18)} ${l.pieces[i].map((p, n) => `${n + 1}: ${where(p)}`).join('   ')}`] : []
        ),
        ...(room.state === 'waiting' ? ['  waiting for players…'] : []),
        ...(room.state === 'playing'
          ? [
              this.myTurn(room)
                ? l.dice
                  ? l.movable.length
                    ? `  you rolled ${l.dice}: type the piece to move (${l.movable.map((x) => x + 1).join(', ')})`
                    : `  you rolled ${l.dice}: no piece can move`
                  : '  your turn: type roll'
                : `  ${clean(l.seats[l.turn]?.name ?? '')}'s turn${l.dice ? ` (rolled ${l.dice})` : ''}`,
            ]
          : []),
        ...result,
      ];
    }
    const sn = room.snake;
    if (!sn) return ['  Snake'];
    const marks = ['#', 'o', '+', 'x'];
    const cells = Array.from({ length: sn.w * sn.h }, () => ' ');
    for (const n of sn.food) cells[n] = '*';
    sn.snakes.forEach((s, i) => s?.alive && s.body.forEach((n, j) => (cells[n] = j ? marks[i] : '@')));
    return [
      `  Snake${sn.countdown ? ` · starts in ${Math.ceil(sn.countdown / 1000)}` : ''}  ·  ${sn.seats
        .map((s, i) => (s ? `${marks[i]} ${clean(s.name)}${i === seat ? ' (you)' : ''}: ${sn.snakes[i]?.score ?? 0}${sn.snakes[i] && !sn.snakes[i]!.alive ? ' ✗' : ''}` : ''))
        .filter(Boolean)
        .join('   ')}`,
      `  ┌${'─'.repeat(sn.w)}┐`,
      ...Array.from({ length: sn.h }, (_, y) => `  │${cells.slice(y * sn.w, (y + 1) * sn.w).join('')}│`),
      `  └${'─'.repeat(sn.w)}┘`,
      ...(room.state === 'waiting' ? ['  waiting for players…'] : []),
      ...result,
    ];
  }

  /**
   * /rooms: every game room on the network, numbered: typing the number joins it (a free seat) or watches it
   * (when it is full). My own room and the one I am in are marked; leaving is in the list too.
   */
  private roomsCommand(arg: string): unknown {
    const z = this.chat.zoneState();
    const me = this.chat.me.id;
    const here = z.room?.id;
    const status = (r: (typeof z.rooms)[number]) =>
      r.state === 'playing' ? `playing: ${r.players.map(clean).join(' vs ')}` : r.state === 'over' ? 'game over' : `waiting${r.players.length ? ` (${r.players.map(clean).join(', ')})` : ''}`;
    const items = [
      ...z.rooms.map((r) => {
        const mine = r.owner === me;
        const inIt = r.id === here;
        const what = inIt ? 'open the board' : r.open ? 'join' : 'watch';
        return {
          label: `${fit(`${clean(this.chat.nameOf(r.owner))}'s ${GAME_NAME[r.game]}`, 26)} ${fit(status(r), 30)} ${what}${inIt ? '  <- you are here' : mine ? '  (yours)' : ''}`,
          run: () => (inIt ? this.openBoard() : this.joinRoom(r.id)),
        };
      }),
      ...(here ? [{ label: 'Leave my game room', run: () => this.gameCommand('leave') }] : []),
      { label: 'Start a new game', run: () => this.gameCommand('new') },
    ];
    if (/^\d+$/.test(arg)) {
      const item = items[Number(arg) - 1];
      return item ? item.run() : this.print([`  no number ${arg}. /rooms shows the list`]);
    }
    this.liveRows = 0;
    this.showMenu([z.rooms.length ? '  game rooms on the network:' : '  no game rooms right now.'], { items, placeholder: 'type a number to join, watch or leave' });
  }

  /** What to type in the game that is showing. */
  private gameHint(): string {
    const room = this.chat.zoneState().room;
    if (!room) return '/game';
    if (room.result || room.state === 'over') return 'type again for a new game  ·  /leave  ·  /rooms';
    if (room.state === 'waiting') return 'waiting for players  ·  /bot plays the bot now  ·  /leave';
    if (room.game === 'snake') return 'arrow keys steer  ·  /chat to chat';
    if (!this.myTurn(room)) return 'wait for your turn  ·  /chat to chat meanwhile';
    if (room.game === 'chess') return 'your move, like e2e4  ·  resign  ·  draw';
    if (room.game === 'ttt') return 'type a free number 1-9';
    return room.ludo?.dice ? `type the piece to move (${room.ludo.movable.map((x) => x + 1).join(', ')})` : 'type roll';
  }

  /** A line typed in game mode: a move, roll, again, resign, draw, or leave. */
  private async gameInput(text: string): Promise<unknown> {
    const z = this.chat.zoneState();
    const room = z.room;
    if (!room) return this.print(['  no game open  ·  /game to start or join one']);
    const t = text.trim().toLowerCase();
    if (this.mode !== 'game') this.openBoard();
    if (t === 'leave' || t === 'quit') return this.gameCommand('leave');
    if (t === 'again' || t === 'replay') return this.chat.zoneAct({ a: 'again' });
    if (t === 'resign' || t === 'give up') return this.chat.zoneAct({ a: 'resign' });
    // Offers a draw, or says yes to the other player's offer.
    if (t === 'draw') return this.chat.zoneAct({ a: 'draw' });
    if (room.game === 'snake') {
      const d = ({ up: 'u', down: 'd', left: 'l', right: 'r' } as const)[t as 'up'];
      if (d) return this.chat.zoneAct({ a: 'turn', d });
      return this.print(['  steer with the arrow keys']);
    }
    if (room.state !== 'playing') return this.print([`  ${this.gameHint()}`]);
    if (!this.myTurn(room)) return this.print(['  not your turn yet']);
    if (room.game === 'chess') {
      const m = /^([a-h][1-8])\s*-?\s*([a-h][1-8])\s*([qrbn])?$/.exec(t);
      if (!m) return this.print(['  a move looks like e2e4 (from square, to square)']);
      const square = (s: string) => (8 - Number(s[1])) * 8 + s.charCodeAt(0) - 97;
      const from = square(m[1]);
      const to = square(m[2]);
      if (!room.legal.some((x) => x.from === from && x.to === to)) return this.print([`  ${m[1]}${m[2]} is not a legal move`]);
      return this.chat.zoneAct({ a: 'move', from, to, promo: m[3] ?? 'q', n: room.moves.length });
    }
    if (room.game === 'ttt') {
      if (!/^[1-9]$/.test(t)) return this.print(['  type a free number 1-9']);
      const n = Number(t) - 1;
      if ((room.board || '.........')[n] !== '.') return this.print([`  ${t} is taken`]);
      return this.chat.zoneAct({ a: 'move', from: n, to: n, n: room.moves.length });
    }
    const l = room.ludo!;
    if (t === 'roll' || t === 'r') {
      if (l.dice) return this.print([`  you rolled ${l.dice} already: type the piece to move`]);
      return this.chat.zoneAct({ a: 'roll' });
    }
    const piece = /^(?:move\s*)?([1-4])$/.exec(t);
    if (!piece) return this.print([`  ${this.gameHint()}`]);
    if (!l.dice) return this.print(['  roll first: type roll']);
    const p = Number(piece[1]) - 1;
    if (!l.movable.includes(p)) return this.print([`  piece ${p + 1} cannot move${l.movable.length ? `: try ${l.movable.map((x) => x + 1).join(', ')}` : ''}`]);
    return this.chat.zoneAct({ a: 'move', from: p, to: 0, n: room.moves.length });
  }

  // ── Screen sharing ──

  private async shareCommand(arg: string): Promise<unknown> {
    const sharing = this.hooks.sharing;
    if (!sharing) return this.print(['  screen sharing works in the VS Code panel here']);
    const [action, ...words] = arg.split(/\s+/);
    const who = words.join(' ').trim();
    const online = this.chat.contacts().filter((p) => p.online);
    const startWith = async (ids: string[]) => {
      if (!ids.length) return this.print(['  pick at least one person']);
      await sharing.start(ids);
      this.print([`  sharing your screen with ${ids.map((id) => clean(this.chat.nameOf(id))).join(', ')}  ·  /share stop ends it`]);
    };
    if (action === 'stop') {
      sharing.stop();
      return this.print(['  screen sharing stopped']);
    }
    if (action === 'allow') {
      sharing.allow();
      return this.print(['  checking screen requests']);
    }
    if (action === 'start') {
      if (who.toLowerCase() === 'all') return startWith(online.map((p) => p.id));
      if (who) {
        const ids = who
          .split(/[\s,]+/)
          .map((n) => n.replace(/^@/, '').toLowerCase())
          .filter(Boolean)
          .map((n) => online.find((p) => p.name.toLowerCase() === n || p.name.toLowerCase().startsWith(n))?.id)
          .filter((id): id is string => !!id);
        try {
          return await startWith(ids);
        } catch (e) {
          return this.print([`  ${(e as Error).message}`, `  online: ${online.map((p) => clean(p.name)).join(', ') || 'nobody'}`]);
        }
      }
      if (!online.length) return this.print(['  nobody is online to share with']);
      return this.showMenu(['  share your screen with whom? type their numbers, like 1 3'], {
        items: [...online.map((p) => ({ label: clean(p.name), run: () => undefined })), { label: 'Everyone online', run: () => undefined }],
        placeholder: 'type numbers, like 1 3',
        multi: (nums) => startWith(nums.includes(online.length + 1) ? online.map((p) => p.id) : nums.map((n) => online[n - 1].id)),
      });
    }
    const list = sharing.list();
    this.showMenu(
      [list.length ? '  screens shared with you:' : '  screens shared with you: none right now'],
      {
        items: [
          ...list.map((s) => ({ label: `Watch ${clean(s.name)} — ${clean(s.title)}`, run: () => this.watchCommand(s.name) })),
          { label: 'Share my screen', run: () => this.shareCommand('start') },
          { label: 'Stop sharing my screen', run: () => this.shareCommand('stop') },
        ],
        placeholder: 'type a number',
      }
    );
  }

  private async watchCommand(arg: string): Promise<unknown> {
    const sharing = this.hooks.sharing;
    if (!sharing) return this.print(['  screen sharing works in the VS Code panel here']);
    const list = sharing.list();
    const name = /^\d+$/.test(arg) ? list[Number(arg) - 1]?.name : arg;
    if (!name) {
      if (!list.length) return this.print(['  nobody is sharing a screen with you right now']);
      return this.showMenu([], { items: list.map((s) => ({ label: `${clean(s.name)} — ${clean(s.title)}`, run: () => this.watchCommand(s.name) })), placeholder: 'type a number to watch' });
    }
    await sharing.watch(name);
    this.print([`  opening ${clean(name)}'s screen`]);
  }

  // ── Sound rooms ──

  /** My room, the rooms of others, and what I listen to. */
  private streamLines(st: StreamState): string[] {
    const lines: string[] = [];
    if (st.hosting) {
      const n = st.hosting.listeners.length;
      lines.push(
        st.hosting.starting
          ? `  your room "${clean(st.hosting.title)}": opening...`
          : `  your room "${clean(st.hosting.title)}" is open: ${n ? `${n} listening (${st.hosting.listeners.map(clean).join(', ')})` : 'nobody listening yet'}`
      );
    }
    if (st.listen) {
      const how = { connecting: 'connecting...', on: 'playing', quiet: 'connected, no sound right now', lost: 'connection lost', full: 'room is full' }[st.listen.state];
      lines.push(`  listening to "${clean(st.listen.title)}" (${clean(st.listen.name)}): ${how}, volume ${st.volume}`);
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

  private async openRoom(s: StreamControl, title: string) {
    if (s.state().hosting) return this.print(this.streamLines(s.state()));
    if (os.platform() !== 'win32') return this.print(['  only on Windows: it takes the sound of this computer.']);
    this.print([`  opening your sound room${title ? ` "${clean(title)}"` : ''}... everything this computer plays goes to the listeners (never the screen).`]);
    void s.start(title);
    const st = await this.waitStream(s, (x) => !!x.hosting && !x.hosting.starting, 20_000);
    if (!st.hosting) return this.print(['  the room could not open.']);
    if (st.hosting.starting) return this.print(['  still opening... /stream shows it']);
    return this.print([`  your room "${clean(st.hosting.title)}" is open. People on the network can listen now. Play anything: /media, Spotify, a file.`, '  /stream stop closes it']);
  }

  private async listenTo(s: StreamControl, room: StreamState['rooms'][number]) {
    this.print([`  joining "${clean(room.title)}" (${clean(room.name)})...`]);
    await s.join(room.id);
    const after = await this.waitStream(s, (x) => !x.listen || x.listen.state !== 'connecting', 10_000);
    if (!after.listen) return this.print(['  could not join (the room closed, or it is full).']);
    return this.print([after.listen.state === 'connecting' ? '  still connecting... /stream shows it' : `  listening to "${clean(after.listen.title)}". /volume 60 · /leave stops`]);
  }

  private async streamCommand(word: string, arg: string): Promise<unknown> {
    const s = this.hooks.stream?.();
    if (!s) return this.print(['  sound rooms work in the VS Code Media panel here']);
    const st = s.state();
    if (word === 'stream') {
      const [sub, ...rest] = arg.split(/\s+/);
      const what = (sub ?? '').toLowerCase();
      if (what === 'start' || what === 'open') {
        const title = rest.join(' ');
        if (title) return this.openRoom(s, title);
        this.ask = { label: 'room', placeholder: 'a name for your sound room, like lofi', handle: (name) => this.openRoom(s, name) };
        return this.redraw();
      }
      if (what === 'stop' || what === 'close') {
        if (!st.hosting) return this.print(['  you have no room open. /stream start opens one']);
        s.stop();
        return this.print(['  your room is closed.']);
      }
      if (/^\d+$/.test(what) && st.rooms[Number(what) - 1]) return this.listenTo(s, st.rooms[Number(what) - 1]);
      return this.showMenu(
        [...this.streamLines(st), st.rooms.length ? '  sound rooms on the network:' : '  no sound rooms open right now.'],
        {
          items: [
            ...st.rooms.map((r) => ({ label: `${fit(clean(r.title), 28)} ${fit(clean(r.name), 16)} ${r.n} listening${r.listening ? '  <- you listen' : ''}`, run: () => this.listenTo(s, r) })),
            ...(st.hosting ? [{ label: 'Close my sound room', run: () => this.streamCommand('stream', 'stop') }] : [{ label: 'Open my sound room', run: () => this.streamCommand('stream', 'start') }]),
            ...(st.listen ? [{ label: 'Stop listening', run: () => this.streamCommand('leave', '') }] : []),
          ],
          placeholder: 'type a number',
        }
      );
    }
    if (word === 'listen') {
      if (!arg) return this.streamCommand('stream', '');
      const n = Number(arg);
      const a = arg.toLowerCase();
      const room =
        Number.isInteger(n) && String(n) === arg
          ? st.rooms[n - 1]
          : st.rooms.find((r) => r.title.toLowerCase().startsWith(a) || r.name.toLowerCase().startsWith(a)) ??
            st.rooms.find((r) => r.title.toLowerCase().includes(a) || r.name.toLowerCase().includes(a));
      if (!room) return this.print([`  no sound room "${clean(arg)}". /stream shows the rooms`]);
      return this.listenTo(s, room);
    }
    if (word === 'leave') {
      if (!st.listen) return this.print(['  you are not listening to a room.']);
      s.leave();
      return this.print(['  stopped listening.']);
    }
    // volume
    if (!arg) return this.print([`  volume ${st.volume}  ·  /volume 0-100`]);
    const v = Number(arg);
    if (!Number.isFinite(v)) return this.print(['  /volume 0-100']);
    await s.setVolume(v);
    return this.print([`  volume ${s.state().volume}`]);
  }
}
