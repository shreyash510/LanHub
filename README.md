# LanHub

Your office on the local network, in one place: **chat and groups**, games in the **Zone**, **Media**, **screen sharing**,
and more to come. Inside VS Code, or in any cmd window: type `lanhub` (the old name `vschat` works too).

Chat with people and groups on the same Wi-Fi or office network, like WhatsApp.
No server, no sign-up, no IP or code needed. Play games in the **Zone**, show your screen live with **Sharing**,
and watch videos in a small floating window with **Media**.

## Getting started

1. Install the extension (see [Install](#install)) and reload VS Code.
2. Click the **LanHub** icon on the left bar.
3. Everyone on the same network who has LanHub open shows up in your list **by themselves**.
4. Click a person to chat. Click **←** to go back to the list.

The sidebar has five sections: **Chat** (your chats and groups), **People** (who is on the network),
**Zone** (games), **Sharing** (show your screen, or watch someone else's) and **Media** (videos and a small browser).

Don't want others to see the chat list? Click **👁 Hide** (or **Ctrl+Alt+H**): the chat moves into a terminal named
**cmd**, where you can also search YouTube and listen. See [Hide](#hide-the-chat-as-a-cmd-terminal).
Or type **`lanhub`** in any cmd window, also with VS Code closed. See [lanhub](#lanhub-the-chat-in-any-cmd-window).

The first time, Windows may ask about the firewall: allow **Private networks**, or others cannot find you.

## Chats and groups

- **Chats list:** people and groups with the last message, the time, a green count of new messages,
  and a green dot when someone is online. Use **Search** at the top to find a chat.
- **New group:** **＋ Group** (or the group icon at the top of the panel) → type a name → tick people → **Create group**.
- **In a group:** **⋯** at the top → **Add people**, **Members**, **Leave group**.
- **People list** (under the chat): who is on the network, online first. Click a name to chat.

## Messages

- **Enter** sends, **Shift+Enter** makes a new line.
- **Offline people:** your message waits on your computer and is delivered when they come back.
- **History is kept** on your computer, also after VS Code restarts (last 500 messages per chat).
- The chat opens at the newest message. When you scroll up, a round **↓** button takes you back down
  (with a count of new messages below).

### Ticks (seen or not)

| Tick | Meaning |
|---|---|
| ✓ | Sent, waiting for the other person to come online |
| grey ✓✓ | Delivered |
| blue ✓✓ | Seen (in a group: seen by everyone) |

Hover the ticks to see "seen by 2 of 3" in groups. To stop telling others when you have seen their messages,
turn off the setting `lanChess.readReceipts`.

### Message menu (⋮)

Hover a message and click **⋮**:

- **↩ Reply:** answer a message. Your message shows a small quote of it; click the quote to jump to the original.
  **Esc** cancels.
- **⧉ Copy:** copy the text.
- **✏ Edit** (your own messages): change the text. Others see the new text marked "edited".
- **ⓘ Info** (your own messages): who has **seen** it, who only **got** it, and who has **not got it yet**.
- **🗑 Delete** (your own messages only): **Delete for everyone** (others see "🚫 This message was deleted")
  or **Delete for me**. Nobody can delete or change someone else's message.

### Reactions

Hover a message and click **☺**, then pick 👍 ❤️ 😂 😮 😢 🙏. Reactions show under the message for everyone
(hover to see who). One reaction per person: pick another to change it, the same one again to take it away.
You get a notification when someone reacts to your message.

## Zone (chess, tic-tac-toe, Ludo and Snake)

Click **Zone** (before **＋ Group**). The Zone always opens on **games and rooms**, never straight on a board:

- **Games:** ♞ **Chess**, # **Tic-tac-toe**, ⚄ **Ludo** and 🐍 **Snake**. Click a game to see its rooms.
- **Snake (2 to 4 players, all at once):** pick your color and how many players; it starts by itself when they
  have all joined, after a 3-2-1 countdown. Steer with the **arrow keys** (or W A S D, or the ▲◀▼▶ buttons). Eat 🍎 to
  grow. **No walls:** go off one side and come back on the other. You crash by biting yourself or running into
  another snake (head to head: both crash). The last snake left wins. The room owner's computer runs the game.
- **Tic-tac-toe:** X goes first; three in a row wins; a full board is a draw. Click an empty square to play.
  **Play again** swaps who is X. (No draw offers: a full board is already a draw.)
- **Ludo (2 to 4 players):** pick your color and how many **players** (2, 3 or 4). The game starts by itself
  when that many have joined. With 2 players you sit opposite each other (like Red and Yellow). Click **🎲 Roll**; you need a **6** to bring a
  piece out. A 6, catching someone or reaching the middle gives another roll; three 6s in a row end your turn.
  Landing on someone sends their piece home (not on ★ or start squares). You need the exact number to reach the
  middle. First with all 4 pieces home wins; with 3 or 4 players the others play on for **2nd and 3rd place**.
  Your pieces that can move are ringed: click one. When only **one move** is possible, it is made by itself.
  No possible move: the turn passes by itself. Each turn has **30 seconds** (countdown shown); then it is skipped,
  and after 3 skipped turns in a row that player is out of the game (they can still watch). The dice are rolled on the room owner's computer.
- **Your game:** if you are in a room, a card shows it (for example "Your turn") with **Open**.
- **←** on the board goes back to games and rooms; **←** there goes back to your chats.
- **Create a room:** pick the **game** and your **color** in the dropdowns, then **Create room**. Everyone on the
  network sees it in their Zone.
- **Join:** the first person to click **Join** plays against you. After that, others can **Watch**.
- **Play:** click a piece, then one of the marked squares (or drag it). Only correct moves are possible.
- **Games without colors (the default):** the button before the 👁 in the Chat panel title bar switches colors on
  and off (setting `lanChess.zone.plain`). Without colors, games use only your theme's own shades, so nobody notices a colorful board. Ludo players are told apart by
  **shapes** (● Circle, ▲ Triangle, ■ Square, ◆ Diamond) on their pieces, home corners and the player list; snakes by
  **pattern** (█ solid, ▢ hollow, • dotted, ▒ light); food is a plain ring. Click it again for colors.
- **Look:** uses your VS Code theme in quiet greys, with no colors of its own. Dots mark where a piece can go, a ring marks a piece you can take.
- **Room chat:** the messages under the board are only for the people in that room, and are not kept in your chats.
- **Offer draw**, **Give up** and **Play again** are under the board. Playing again swaps the colors.
- **Ctrl+Alt+Z** opens the Zone, and hides it again at once. The panel always opens on your chats, never on the board.
- **Quiet:** no pop-ups. A small dot on **Zone** (and the count on the icon) tells you about a new room, a message or your turn.
- **Lost connection:** the game waits. Someone who is away for 5 minutes is taken out of the room.
- The room runs on the computer of the person who created it. When that person leaves, the room closes for everyone.
- Everyone who wants to play needs a version with the Zone. Older versions can still chat.

## Sharing (show your screen live)

The **Sharing** section in the LanHub sidebar (below Chat, People and Zone) lets you show your screen to people on
the same network, live.

- **Start:** click **Share my screen…**, tick who can watch (people or whole groups), then pick your **whole screen** or
  **one window**. A small **Sharing — Stop** bar stays in the corner of your screen while you share.
- **Who can watch:** only the people you picked. Nobody else is told, and their requests are refused.
- **Ask to see someone's screen:** click **Ask to see someone's screen…** in **Sharing** (or the 🖥 button next to an
  online person in **People**). They get "**X wants to see your screen** — Share my screen / No". If they say yes, they
  pick a screen and it opens on your side by itself; if they say no, you are told. Then you can **Ask for control** too.
  (While their LanHub is locked, the answer is no.)
- **Watching:** when someone shares with you, a note pops up with **Watch**, and they show under **Shared with you**.
  Click to open their screen in its own window. **Double-click** it for full screen.
- **While sharing:** the sidebar shows how many people are watching (hover to see who). Click **Stop sharing**
  (or **Stop** on the bar) to end it; the viewers see "Screen sharing ended".
- The picture goes straight from your computer to theirs over the local network (it does not pass through any
  server). Up to 15 frames a second, full HD. There is no sound.

### Remote control (only when the sharer allows it)

- **Ask:** while watching, click **🖱 Ask for control** at the top right of the picture.
- **Allow or No:** the sharer's **Sharing** bar shows "**X wants to control your screen.**" with **Allow** and **No**.
  Nothing happens until they click **Allow**. No answer in 30 seconds counts as **No**.
- **In control:** the picture gets a red edge. Click it, then use your mouse (click, right-click, drag, scroll)
  and keyboard as if you were there. Double-click now goes to their screen; use **⛶** for full screen.
- **The sharer always sees it:** the bar says "**🖱 X is controlling your screen.**"
- **Ending it:** the sharer clicks **Take back** or presses **Ctrl+Alt+Esc**; the watcher clicks **■ Stop control**;
  or sharing stops. Any key or button still held is let go.
- One person at a time. Works only when the **whole screen** is shared (not one window).
- Windows does not let it click on "run as administrator" windows, the "Do you want to allow…" (dimmed screen)
  questions, or the lock screen. The sharer has to do those.
- Keys that Windows keeps for itself on the watcher's computer (like **Ctrl+Alt+Del**, **Alt+Tab** and the
  **Windows key**) are not sent.
- Uses the same Electron as the separate window. Everyone needs a version with Sharing (0.12.0 or newer);
  remote control needs 0.13.0 or newer on both computers.

## Media (videos in a floating card, YouTube, a small browser)

The **Media** section (the same features as the vscode-media extension, now inside LanHub):

- **Play a video:** paste a YouTube link and click **▶ Play in floating card** (or the ▶ at the top of the section).
  The video plays in a small window in the bottom-right corner that stays on top; drag it anywhere.
  Hover it for controls: back/forward 10 s, play/pause, seek, mute, 🔖 save, 📌 keep on top, close.
  Keys (click the card first): **Space**/**K** play/pause, **←**/**J** and **→**/**L** 10 s, **M** mute.
- **Next** in the bar at the bottom of VS Code, only while the card plays (also when it is sound only).
  It plays the next one in your last list from the cmd terminal, or else in Recent and Saved.
- **Open YouTube:** the real youtube.com in its own window, no sign-in needed. Clicked videos play there
  (or in the card: ⚙ Appearance → *YouTube videos play in*). When the window is small, the page zooms out
  and the video fills it.
- **Open Browser:** a small browser with an address bar: type words to search Google, or a site like
  `github.com` or `localhost:3000`. Back, Forward, Reload, Home; Ctrl+L, Alt+←/→, F5. Camera, microphone,
  location and notification requests are refused. It keeps its own cookies, separate from your normal browser.
- **Recent** (last 20) and **Saved** (up to 500) videos with titles and pictures. Save with 🔖 or **Save**.
  **Recent** is folded by default, so nobody sees what you watched: click **▸ Recent** to open it (it remembers).
- **⚙ Appearance:** transparency (0–95%), darkness (0–80%), always on top, compact YouTube, where YouTube videos
  play. Applies to the card, the YouTube window and the browser, live while you drag. Settings: `lanChess.media.*`.
- Videos whose owner blocks embedding play from the normal YouTube page inside the card instead.
- **Ads:** when YouTube shows a **Skip Ad** button, it is pressed by itself (setting `lanChess.media.autoSkipAds`, on by
  default), also when playing sound only. `/skip` in the cmd terminal does it by hand. Ads without a Skip button still play: blocking them would break YouTube's
  rules. For no ads at all, sign in with YouTube Premium in the YouTube window.
- **PIN lock:** LanHub's PIN covers Media too. 🔒 closes the video windows; auto-lock only hides them and the
  sound goes on. Recent and Saved are hidden while locked.
  **Forgot PIN?** also forgets Recent and Saved.
- Uses the same Electron as the separate window. Only on your computer: nothing is shared with others
  (except Streaming, below).

### Streaming (sound rooms: listen together)

Open a room like a game room, and everyone on the network can listen to the sound of your computer.

- **Start a room:** in **Media → Streaming**, type a room name (like *Lo-fi music*) and click **Start a room**.
  Then play anything: YouTube, Spotify, a file. **All** the sound of your computer goes to the listeners
  (notification sounds too), never the screen. You see who is listening; **Stop** closes the room.
  While it is open, **Streaming** shows in the bar at the bottom of VS Code.
- **Listen:** rooms show under Streaming with who opened them and how many listen. Click **Listen**;
  the sound plays with no window. A **Volume** slider shows while you listen; **Leave** stops it.
  When someone opens a room you also get a message with a **Listen** button.
- One room at a time: Listen to another room and you leave the first. Up to 20 listeners in a room.
- The sound goes straight from the room owner's computer to each listener (local network only),
  about 0.2 Mbit/s per listener. The 🔒 lock stops your listening; your own room stays open.
- Needs Windows on the room owner's computer (to take the computer's sound). Everyone needs 0.19.0 or newer.
- **From the cmd screen** (Hide or lanhub): `/stream` shows the rooms, `/stream start lofi` opens yours, `/listen 1`
  listens, `/leave`, `/volume 60`, `/stream stop`. When someone opens a room, a line says so there (no pop-up).
  This works in lanhub also with VS Code closed (0.20.3 or newer).

## Hide (the chat as a cmd terminal)

Don't want the chat list showing in the sidebar? Click **👁 Hide** at the top of the Chat panel (or press
**Ctrl+Alt+H**). The sidebar switches back to the Explorer, and the chat opens in the terminal panel as a terminal
named **cmd** that looks like a Windows command prompt:

```
Microsoft Windows [Version 10.0.26100]
(c) Microsoft Corporation. All rights reserved.

C:projects>bhushan : hi kud ahe sgle
C:projects>vinayak : ith ahe
C:projects>you : challo
C:projects>_            ← type here and press Enter to send
```

- It shows the chat that was open (or the newest one), last 20 messages. New messages appear as new lines;
  messages in other chats show with the chat's name: `[Team] vinayak : meeting 4 la`.
- **Type `/`**: the commands show dimmed after the cursor, on the same line (no extra lines). They narrow as you
  type (`/p` → play pause); **Tab** fills in the best match. They disappear once you have a whole command, on
  Enter, and when you delete the `/`.
- **↑ / ↓** bring back what you typed before, **Ctrl+C** clears the line, `/cls` clears the screen.
- **Esc** = panic key: clears the screen and hides the video card (the sound goes on).
- No pop-ups and no taskbar flashing while it is open.

**Two modes**, shown at the start of the prompt like a Python `(venv)`: `(chat) C:projects>` or `(media) C:projects>`.

- **Chat mode** (when it opens from the Chat panel): messages show, and what you type is sent.
  It opens in the newest chat and says which one. **`/chat`** lists all chats with numbers, like this:

  ```
     1. Team                     group, 4 people   2 new
     2. bhushan                  online              <- here
     3. vinayak                  offline
    type the number (or a name) and press Enter. Enter alone stays here.
  (pick) C:projects>3
    now in: vinayak
  ```

  While the prompt says `(pick)`, nothing you type is sent as a message.
- **Media mode**: type `/youtube` (or `/youtube lofi music`, or `/media`). The chat is cut off: no messages show and nothing you
  type is sent. Plain text searches YouTube; then `/play 2`. Type `/chat` to go back; messages that came in meanwhile
  show then.
- **👁 on the Media section** opens the terminal straight in media mode: the video card is hidden (the sound goes on)
  and the sidebar goes back to the Explorer.
- **Every action starts with `/`** (`/play`, `/pause`, `/cls` …). Plain text is only a message (chat mode) or
  search words (YouTube mode).

**Commands** (type them and press Enter):

| Command | What it does |
|---|---|
| `/chat` | Pick a chat: all your chats (people and groups) show with numbers; type the number (or a name) and press Enter. Enter alone stays. Also goes back from media mode |
| `/chat 2`, `/chat bhushan` | Go straight into that chat (`/open 2` works too) |
| `/notes` | Move the chat to a `notes.txt` editor tab (there, `/cmd` comes back). Music goes on |
| `/show` | Back to the normal chat |
| `/youtube lofi music` | YouTube mode, and search; the results show as numbered lines |
| `/play 2` | Play result 2, **sound only** (no video window) |
| `/play <youtube link>` | Play a link, sound only |
| `/media` | Your Recent and Saved videos as numbered lines (then `/play 3`) |
| `/pause`, `/resume` (or `/play`), `/stop` | Control what is playing |
| `/fwd`, `/back` (`/fwd 60`) | Jump 10 (or 60) seconds |
| `/now` | What is playing: title, time, sound only or not |
| `/next` (or `/nextplay`) | Play the next video in your last list (`/youtube` results or `/media`) |
| `/skip` | Skip the ad: presses YouTube's own **Skip Ad** button when it shows |
| `/save` | Save (or unsave) what is playing |
| `/stream` | [Streaming](#streaming-sound-rooms-listen-together): your room and the sound rooms on the network, numbered |
| `/stream start lofi`, `/stream stop` | Open your sound room (named "lofi"), or close it |
| `/listen 2`, `/leave` | Listen to room 2 (or `/listen bhushan`), stop listening |
| `/volume 60` | How loud a sound room plays (0–100) |
| `/card`, `/audio` | Show the video card, or back to sound only |
| `/help` | This list |

- Played from the terminal, videos are **sound only**. Played from the **Media** section, the card shows as usual.
- YouTube search reads YouTube's normal search page (no account or key). If YouTube changes that page, search may
  find nothing until LanHub is updated; `/play <link>` keeps working.
- It is not a real command prompt: `dir` and other commands do nothing (anything without `/` is sent as a message).
- Settings: `lanChess.hide.terminalName` (default `cmd`, e.g. `powershell`).
- In VS Code `/exit` is not shown; in [lanhub](#lanhub-the-chat-in-any-cmd-window) `/show` and `/notes` are not shown.
- **Prefer a text file look?** Set `lanChess.hide.style` to `tab`: the chat then opens as an editor tab that looks
  like `notes.txt` (name: `lanChess.hide.title`), with `/chats`, `/open`, `/show` and `/help`.
- Locking LanHub closes it.

## lanhub (the chat in any cmd window)

Open any **cmd** (or PowerShell) window and type **`lanhub`**. The same screen as [Hide](#hide-the-chat-as-a-cmd-terminal)
opens right there: your chats, and all the `/` commands (`/youtube`, `/play 2`, `/pause`, `/next`, `/skip`, `/chat`,
`/open`, `/media` …). Music plays sound only. **`/exit`** (or **Ctrl+C** on an empty line) closes it and gives you
your normal cmd back.

- **VS Code open:** lanhub joins the LanHub that runs in VS Code. Same chats, same player, nothing runs twice.
  No pop-ups in VS Code while a lanhub window is open.
- **VS Code closed:** lanhub runs LanHub by itself, with your same chats, name and PIN. People see you online.
  Open more lanhub windows and they join the first one. When the first one closes, the others close too.
  (Start VS Code after that one is closed, or VS Code says "LanHub is running in a lanhub window".)
- **PIN lock:** if you set a PIN, lanhub asks for it (`PIN: ****`). Locking LanHub in VS Code closes lanhub windows.
- **Recent and Saved** videos are the same in VS Code and in lanhub.
- **Setup:** with VS Code, the first start makes `lanhub` and adds it to your PATH. Without VS Code, install the
  one-file setup below. **Open a new cmd window** after setup.
- A lanhub window starts like a normal cmd window: only the prompt, no chat and no history. Type `/chat` to choose a
  chat, `/media` or `/youtube` for media, `/help` for everything.
- If VS Code (or another lanhub window) runs an **older** LanHub, lanhub does not join it (the old one would draw its
  old screen). It says so and stops: install the new `.vsix` and Reload Window (or close VS Code), then type lanhub again.
- Turn it off with the setting `lanChess.lanhub`. It is only for Windows.
- Streaming works here too: `/stream`, `/stream start <name>`, `/listen 1`, `/leave`.
- The Zone works with `/zone` and `/play chess|ttt|ludo|snake`; screen sharing works with `/share` and `/watch`.
- `/name`, `/profile`, `/notify`, `/pin`, `/group`, `/reply`, `/edit`, `/del`, `/react`, `/send`, `/files` and `/get`
  manage your profile, groups, messages and files from the same screen.

## Separate window (move it anywhere, see-through)

Click **⧉** at the top of the chat panel (or **⚙ → Separate window**). The chat opens in its own window that you can
move and resize anywhere; it stays on top of other windows and remembers where it was.

- The bar at the top of the window: **◐ transparency** slider (0–90%), **📌 On top**, and **⇲ Back to VS Code**.
- Everything works there: chats, groups, files, the Zone and the PIN lock. The sidebar shows **Show window** and
  **Bring back here** while it is open.
- Settings: `lanChess.window.transparency` and `lanChess.window.alwaysOnTop`.
- The window needs Electron. If vscode-media is installed, its copy is used; otherwise it is downloaded once.

## Files and images

- **📎** shares files (up to 25 MB each). Others see a file card with **Save** → then **Open** or **Show in folder**.
- **Paste images:** press **Ctrl+V** in the message box (for example after a screenshot with **Win+Shift+S**).
  A preview shows with **Send image** and **✕**. Files copied in File Explorer can be pasted the same way,
  or dragged into the chat (VS Code may need **Shift** held while dropping).
- **Images show in the chat** (up to 8 MB; they come over by themselves). Click an image to open it full size.
- Files stay on the sender's computer until someone saves them, so the sender must be online for **Save**
  (and for an image to show the first time). Files are never opened by themselves.

## Notifications and counts

- **VS Code notification** for new messages when you are not looking at that chat, with **Reply** and **Open chat**.
- **Counts** of new messages on the LanHub icon, in the status bar at the bottom, and (Windows) on the VS Code
  icon in the **taskbar**, which also **flashes** when a message comes in while VS Code is in the background.
- **Screen sharing:** a notification "X is sharing their screen with you" with **Watch**, and a count on the
  **Sharing** section of how many screens are shared with you.
- Settings: `lanChess.notifications` (`whenHidden`, `always`, `off`) and `lanChess.taskbar` (on/off).
  `off` also turns off the screen sharing notification.
- **While Hide is open:** no pop-ups and no taskbar flashing. New messages just appear as new lines in the
  tab; the counts still show.

## ⚙ Profile & Settings

The **⚙** at the top of the panel:

- **Change my name** (others see it right away).
- **Notifications**: when to show them.
- **PIN lock** (see below).
- **Add a person by IP address**: for networks where people do not show up by themselves.
  They must have LanHub open.
- **Delete all chats**: removes all messages of all chats from your computer (people and groups stay).
- **Check for updates** (see below).
- **All LanHub settings**.

**In a chat**, the **⋮** at the top: **Clear chat** (delete all its messages, on your computer only), and in
groups also **Add people**, **Members**, **Leave group**.

## 🔒 PIN lock

Off until you turn it on: **⚙ → PIN lock → Set PIN** (4 digits, typed twice).

- LanHub then locks **when VS Code starts**, when you click **🔒** at the top of the panel, and after
  **5 minutes away** from VS Code (setting `lanChess.autoLockMinutes`, 0 = never by itself). When it locks by
  itself, Media's video windows are only hidden and the sound goes on; they come back when you unlock. The 🔒 button
  closes them.
- When locked, the panel shows only the PIN screen and the People, Zone and Sharing lists are hidden. Notifications say only
  "New message in LanHub", without name or text (and "Someone is sharing their screen" without the name).
  Messages still arrive and the counts still show. You must unlock before you can watch or share a screen.
- Locking also closes the **Hide** terminal (or tab). The 🔒 button closes Media's video windows; auto-lock only hides
  them (the sound goes on).
- After 5 wrong PINs you must wait 30 seconds, then longer each time.
- **⚙ → PIN lock** also has **Lock now**, **Change PIN** and **Remove PIN**.
- **Forgot PIN?** on the lock screen deletes your chat messages and shared files on this computer (so nobody can
  get past the lock that way) and turns the lock off. People and groups stay.
- The PIN is kept only as a salted hash in VS Code's secret storage, never as plain text.

## Updates from a colleague

Every computer tells the others which version it has. When someone on the network has a newer version, you get
"**vinay has a newer LanHub (x.y.z). Update now?**" → **Update** → **Reload now**. After updating, your
computer shares the new version too, so it spreads through the office by itself.

Each version is **signed** by the developer. LanHub checks the signature before installing, so nobody else on
the network can push a fake update. You can also check by hand: **⚙ → Check for updates**.

## Good to know

- **Same network:** all computers must be on the same network and use the same ports: `47800` for chatting and
  `47801` for finding people (setting `lanChess.port`).
- **One window:** LanHub runs in one VS Code window at a time; other windows show a note.
- **WSL / Remote-SSH windows:** LanHub still runs on your own computer, so people still find you.
- **Where messages are kept:** only on each person's own computer, in
  `%APPDATA%\Code\User\globalStorage\turbosoft.vscode-chess\` (`store.json` for chats, `files` / `media`
  for shared files and images, `media.json` for Recent and Saved). It is a plain file, not encrypted.
- **Screen sharing on the network:** the picture uses other ports picked by Windows each time. If watching does not
  start, allow LanHub's window (Electron) on **Private networks** in the Windows firewall on the sharer's computer.
- **Hide it:** **👁 Hide** (Ctrl+Alt+H) shows the chat as a cmd terminal instead of the sidebar. `Ctrl+B` hides the
  sidebar; right-click the LanHub icon → **Hide** removes the icon. Messages, notifications and counts keep working.

## Install

LanHub was called **LAN Chess** before 0.21.0. Your chats, settings and updates carry on as they were.

**First time on a computer:** send `dist/LanHub-Setup-<version>.cmd` (see below). Or, only the extension: copy `build/vscode-chess-<version>.vsix` to it. In VS Code: Extensions → **…** →
**Install from VSIX**, then **Reload Window**. Or from a terminal:

```
code --install-extension vscode-chess-<version>.vsix --force
```

After that, new versions come through **Updates from a colleague**.

## Install with one file (lanhub, and the VS Code extension too)

**Easiest:** send `dist/LanHub-Setup-<version>.cmd`. Your friend **double-clicks** it (Windows may ask
"Do you want to run this file?" → **Run**). It shows each step with progress and waits at the end so you can read it.
To remove: run it from a cmd window with `-Uninstall` (add `-RemoveData` to also delete chats).

The same setup as a PowerShell file is `build/lanhub-setup-<version>.ps1` (made by the build, not needed to send). In PowerShell, run:

```
powershell -ExecutionPolicy Bypass -File .\lanhub-setup-<version>.ps1
```

It installs for your Windows user, checks the embedded app and Electron download, and adds `lanhub` to your user
PATH. No administrator account is needed. Open a new cmd window and type `lanhub`.

**VS Code:** if VS Code is installed, the same file also installs the LanHub **extension** in it (the `.vsix` is
inside the setup). If VS Code is open, Reload Window after. No VS Code: only lanhub is installed; run the setup again
after installing VS Code to add the extension. `-NoVSCode` skips the extension. `-Uninstall` removes it from VS Code too.

With VS Code, LanHub always uses the VS Code global storage folder, so lanhub and the extension share the same
chats, name and PIN. Without VS Code it keeps them in `%APPDATA%\LanChess`. If Windows asks about the firewall, allow Private networks so people on your
LAN can find you. The setup can print an administrator command to add the optional Private network firewall rule.

Run the same file again to repair or upgrade. To remove the app and keep chats, run:

```
powershell -ExecutionPolicy Bypass -File .\lanhub-setup-<version>.ps1 -Uninstall
```

Add `-RemoveData` only if you also want to remove chats and settings.

## For the developer

- `npm test`: builds and runs the tests in `src/test/`.
- `npm run package`: the whole build. Change `version` in `package.json` first. `dist/` then holds only the one file to send,
  `LanHub-Setup-<version>.cmd`. The in-between files go to `build/` (the `.vsix` and the `.ps1`); both are **signed** and shared
  from this computer as updates for colleagues (needs the signing key).
- The signing key is `%USERPROFILE%\.lanchess\update-signing-key.pem`. **Keep it safe and never put it in the
  repo.** If it is lost, make a new key pair (and update `src/updateKey.ts`); everyone then installs one build by hand.

### Code

- `src/node.ts`: the network part. Finds people (UDP broadcast), talks to them (TCP, one JSON message per line),
  keeps an outbox with delivery confirmations, groups, reactions, edit/delete, seen, files, images and updates,
  and saves everything in `store.json`. No VS Code code inside, so it is tested with plain Node.
- `src/chess.ts`: the rules of chess.
- `src/zone.ts`: a Zone room (seats, moves, draw, room chat). `src/zoneUi.ts`: its screen in the panel.
- `src/chatView.ts`: the panel (chats list, chat, new group, menus, paste).
- `src/share.ts` + `media/share/`: screen sharing (the sidebar list, and the Electron windows that send and show
  the picture with WebRTC; LanHub only carries the short setup messages). Remote control goes over a WebRTC
  data channel; `media/share/input.ps1` does the mouse and keys with Windows' SendInput, and is started only
  after the sharer clicks Allow.
- `src/media/` + `media/player/`: the Media section (from vscode-media): the sidebar page, Recent/Saved, a small
  local web server for the YouTube player page, and the Electron windows (card, YouTube, browser).
- `src/termCore.ts`: the cmd screen (chat lines, `/` commands, YouTube search and sound-only play from
  `src/media/ytSearch.ts`), with no VS Code inside. `src/hiddenTerm.ts` shows it as VS Code's Hide terminal.
  `src/hidden.ts`: the other Hide style, a plain text editor tab.
- `src/cli.ts`: the `lanhub` command. `src/termHost.ts`: the local pipe that lets lanhub join a running LanHub
  (key in `cli.json`; the PIN hash is copied to `pin.json`). `src/lanhub.ts`: writes `~\.lanchess\bin\lanhub.cmd`
  (runs VS Code's Code.exe as Node) and adds it to the user PATH. `src/media/core.ts`: the player, Recent/Saved
  (`media.json`) and Next, shared by Media and lanhub.
- `src/peopleView.ts`: the People list (it also carries the new-message count on the icon).
- `src/taskbar.ts` + `media/taskbar.ps1`: Windows taskbar count and flashing.
- `src/update.ts` + `src/updateKey.ts`: checking and keeping signed updates.
- `src/extension.ts`: connects everything: notifications, menus, file dialogs, settings, updates, sharing.
- `scripts/sign.js`: signs a build and puts it in this computer's update folder.
