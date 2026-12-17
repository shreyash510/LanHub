# LanHub

**Your office on the local network, in one place.**
Chat with people and groups, play games, watch videos, listen to music together and share your screen —
with everyone on the same Wi-Fi or office network.

- No server, no sign-up, no internet needed to chat.
- People on the network show up **by themselves**.
- Works **inside VS Code**, or in **any cmd window** (type `lanhub`).
- Windows only.

---

## Install (one file)

1. Download **`LanHub-Setup-<version>.cmd`** from the
   [**latest release**](https://github.com/shreyash510/vscode-chat-extension/releases/latest).
   (Your browser may say the file could be harmful: choose **Keep**.)
2. **Double-click** it. If Windows asks "Do you want to run this file?", click **Run**.
3. Wait until it says **"LanHub is installed"** (about 1 minute the first time).
4. If Windows asks about the **firewall**, allow **Private networks** — otherwise others cannot find you.

If VS Code is on your computer, the setup also adds LanHub to VS Code (then use **Ctrl+Shift+P → Reload Window**).

**Uninstall:** open cmd in the folder with the file and run `LanHub-Setup-<version>.cmd -Uninstall`
(add `-RemoveData` to also delete your chats).

---

## Start

**In VS Code:** click the **LanHub** icon on the left bar. Click a person to chat.

**In any cmd window:** type **`lanhub`**. Then:

```
(chat) C:\work>/chat
   1. Team        group, 4 people   2 new
   2. Alex        online
   3. Sam         offline
  type the number (or a name) and press Enter.
(pick) C:\work>2
  now in: Alex
(Alex) C:\work>hi Alex
```

- **Lists are numbered: just type the number.** `/game` → `1` starts chess, `/media lofi` → `2` plays song 2.
- The prompt shows where you are: `(Alex)` a chat, `(media)` music, `(chess)` a game, `(pick)` a list.
- A dimmed hint on the empty line says what to type next.
- Type **`/help`** to see everything. **`/exit`** closes it.

---

## What you can do

| | |
|---|---|
| 💬 **Chat** | One-to-one and groups. Ticks (sent, delivered, seen), reply, edit, delete, reactions. Messages to someone offline are delivered when they come back. |
| 📎 **Files** | Send files and images (paste with Ctrl+V). |
| 🎮 **Zone** | Games with colleagues: chess, tic-tac-toe, Ludo, Snake and Tank Battle. Make a room, others join or watch. **Nobody around? Play the bot** 🤖. |
| 🎵 **Media** | YouTube in a small floating window, or **sound only** from the cmd window. Recent and saved videos. |
| 🎧 **Streaming** | Open a sound room: everyone on the network can listen to what your computer plays. |
| 🖥 **Sharing** | Show your screen to the people you pick, **with your computer's sound** (they can mute it with 🔊). They can ask for control; you allow or say no. |
| 🙈 **Hide** | The chat looks like a plain cmd window (`Ctrl+Alt+H` in VS Code, or just use `lanhub`). |
| 🔒 **PIN** | Lock LanHub with a 4-digit PIN. |

---

## Commands (in the cmd window)

Every command starts with **`/`**. Type `/` and the commands show up; **Tab** fills them in.
In a chat, other text is a message. A mistyped command is **never** sent to anyone.

| Command | What it does |
|---|---|
| `/chat` | Your chats, numbered: type the number. (`/chat 2` or `/chat alex` goes straight there.) |
| `/reply` · `/edit` · `/del` · `/react` | Shows the last messages, numbered: pick one, then type your answer (or pick an emoji). |
| `/send` · `/files` | Send a file (type or drag its path), or pick a file of this chat to save. |
| `/group` | New group, add or remove people, leave. |
| `/media` | **Music.** Your recent and saved songs, numbered. Type a number to play, or words to search YouTube. |
| `/pause` · `/resume` · `/stop` · `/next` · `/skip` · `/now` · `/save` | Control the music. `/video` shows it, `/sound` hides it, `/forward` `/rewind` jump 10 s. |
| `/stream` | **Sound rooms**, numbered: pick one to listen, or open your own. `/leave` stops, `/volume 60`. |
| `/game` | **Games**, numbered: join a colleague's game, or start chess, tic-tac-toe, Ludo, Snake or Tank Battle. |
| `/bot` | **Nobody to play with?** Play against the bot: `/bot` picks a game, or in a waiting room the bot takes the free seats. |
| `/rooms` · `/leave` | All game rooms on the network, numbered (join, watch, or open yours) · leave the game room you are in. |
| `/share` · `/watch` | **Screen sharing**: share yours (pick people by number), or watch someone's. |
| `/settings` | Your name, PIN (typed twice, hidden), notifications. |
| `/cls` · `/help` · `/exit` | Clear the screen, what you can type, close. |

**In a game** the board updates by itself. Chess: type a move like `e2e4`. Tic-tac-toe: `1`–`9`.
Ludo: `roll`, then the piece number. Snake: the arrow keys.
Tank Battle: type the angle and the power, like `45 70` (90 = straight up, less = right, more = left), and `left` / `right` (or the arrow keys) to drive. Watch the wind! In VS Code: the sliders, the ◀ ▶ buttons and Space to fire. `/chat` goes back to chatting (the game goes on).

**Keys:** ← → Home End to fix typing · ↑ ↓ earlier lines · **Esc** cancels a list, or clears the screen and
hides the video (the sound goes on) · **Ctrl+C** twice closes.

---

## Good to know

- **cmd and VS Code together:** open LanHub in either one first. If `lanhub` runs and you open VS Code, LanHub moves into VS Code and the cmd window stays connected. Close VS Code and the cmd window keeps working on its own.
- **Same network:** everyone must be on the same network. LanHub uses ports `47800` (chat) and `47801` (finding people).
- **Your messages stay on your computer.** They go straight to the other person's computer, never to a server.
  They are kept in a plain file (not encrypted) in your Windows user folder.
- **Updates spread by themselves:** when a colleague has a newer LanHub, you get "Update now?". Every update is
  signed, so nobody can push a fake one.
- **Can't find someone?** Check the firewall (allow Private networks), or add them by IP address
  (VS Code: ⚙ → Add a person by IP address).
- LanHub was called **LAN Chess** before. The old command `vschat` still works.

---

## For developers

```
npm install
npm test             # build and run the tests
npm run package      # the whole build
```

- Change `version` in `package.json` before `npm run package`.
- `dist/` then has just one file to share: **`LanHub-Setup-<version>.cmd`**. Other build files go to `build/`.
- Builds are **signed** with the key in `%USERPROFILE%\.lanchess\update-signing-key.pem`.
  **Never put that key in the repo.** If it is lost, everyone has to install the next version by hand once.

**Main code:**

| File | What it is |
|---|---|
| `src/node.ts` | The network: finding people, sending messages, groups, files, updates. No VS Code inside. |
| `src/extension.ts` | The VS Code side: panel, menus, notifications, settings. |
| `src/termCore.ts` | The cmd screen and all `/` commands. |
| `src/cli.ts` | The `lanhub` command (joins LanHub in VS Code, or runs by itself). |
| `src/zone.ts`, `src/chess.ts`, `src/ludo.ts`, `src/snake.ts`, `src/ttt.ts`, `src/tanks.ts`, `src/bot.ts` | The games. |
| `src/media/`, `src/stream.ts`, `src/share.ts` | Media, sound rooms, screen sharing. |
| `scripts/` | The build, the one-file setup and signing. |
