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

**The first time** it asks two things and then gets out of the way: the name colleagues will see,
and — only if the network does not show anyone — one colleague's IP address, so a network that blocks
finding people is not a dead end. Adding from **one** side is enough; both computers remember each
other from then on. It never asks again.

- **Lists are numbered: just type the number.** `/game` → `1` starts chess, `/media lofi` → `2` plays song 2.
- The prompt shows where you are: `(Alex)` a chat, `(media)` music, `(chess)` a game, `(pick)` a list.
- A dimmed hint on the empty line says what to type next.
- Type **`/help`** to see everything. **`/exit`** closes it.

---

## What you can do

| | |
|---|---|
| 💬 **Chat** | One-to-one and groups. Ticks (sent, delivered, seen), reply, edit, delete, reactions. Messages to someone offline are delivered when they come back. |
| 📎 **Files** | Send files and images in a chat (paste with Ctrl+V), or **send a file or whole folder straight to a device** with `/send`: pick who from the list of people online and it lands in their `Documents\LanHub` folder. With `/folder` you can **see a colleague's LanHub folder from your own computer**; in the list, `o 1` **opens that item on their screen** (handy right after you `/send` a new file) and `d 1` **deletes it on their computer** — that one folder only, nowhere else. |
| 🎮 **Zone** | Games with colleagues: chess, tic-tac-toe, Ludo and Snake. Make a room, others join or watch. **Nobody around? Play the bot** 🤖. |
| 🎵 **Media** | YouTube in a small floating window, or **sound only** from the cmd window. Recent and saved videos. |
| 🎧 **Streaming** | Open a sound room: everyone on the network can listen to what your computer plays. |
| 🖥 **Sharing** | Show your screen to the people you pick, **with your computer's sound** (they can mute it with 🔊). They can ask for control; you allow or say no. |
| 🙈 **Hide** | The chat looks like a plain cmd window (`Ctrl+Alt+H` in VS Code, or just use `lanhub`). |
| 🔒 **PIN** | Lock LanHub with a 4-digit PIN. It also locks by itself after 5 minutes you do not use it (typing in a `lanhub` window counts as using it). Change the time or turn it off in `/settings`. |

---

## Commands (in the cmd window)

Every command starts with **`/`**. Type `/` and the commands show up; **Tab** fills them in.
In a chat, other text is a message. A mistyped command is **never** sent to anyone.

| Command | What it does |
|---|---|
| `/chat` | Your chats, numbered: type the number. (`/chat 2` or `/chat alex` goes straight there.) |
| `/reply` · `/edit` · `/del` · `/react` | Shows the last messages, numbered: pick one, then type your answer (or pick an emoji). |
| `/send` · `/files` | Send a file, picture or **whole folder** (type or drag its path), or pick a file of this chat to save. |
| `/group` | New group, add or remove people, leave. |
| `/media` | **Music.** Your recent and saved songs, numbered. Type a number to play, or words to search YouTube. |
| `/pause` · `/resume` · `/stop` · `/next` · `/skip` · `/now` · `/save` | Control the music. `/video` shows it, `/sound` hides it, `/forward` `/rewind` jump 10 s. |
| `/stream` | **Sound rooms**, numbered: pick one to listen, or open your own. `/leave` stops, `/volume 60`. |
| `/game` | **Games**, numbered: join a colleague's game, or start chess, tic-tac-toe, Ludo or Snake. |
| `/bot` | **Nobody to play with?** Play against the bot: `/bot` picks a game, or in a waiting room the bot takes the free seats. |
| `/rooms` · `/leave` | All game rooms on the network, numbered (join, watch, or open yours) · leave the game room you are in. |
| `/share` · `/watch` | **Screen sharing**: share yours (pick people by number), or watch someone's. |
| `/settings` | Your name, PIN (typed twice, hidden), auto-lock time, notifications. |
| `/cls` · `/help` · `/exit` | Clear the screen, what you can type, close. |

### Sending a file or folder

`/send` takes one of two routes, and says which it took:

- **Into the open chat** — when a chat is open and it is a single file of 25 MB or less. It waits there
  until someone saves it with `/files`, so people who were offline still get it.
- **Straight to a device** — when there is no chat open, or it is a **folder**, or a file over 25 MB
  (up to 2 GB, 500 files). It lists the people online, numbered; pick them like `1 3`, and it goes
  straight to each computer — no chat, nothing kept here.

```
(media) C:\work>/send C:\work\report
  send report (3 files)  ·  41.2 MB to whom?
   1. Alex
   2. Sam
   3. Everyone online
type numbers, like 1 3
(pick) C:\work>1
  sending report (41.2 MB) to Alex...
  Alex: saved in their LanHub folder
```

What arrives is **saved without asking**, in `Documents\LanHub` (the real Documents folder, also when it is in OneDrive): the file under its own name, a folder
in a folder of its own. A name already there is never overwritten — the new one becomes `report (2)`.
Only names are used, never paths: a sender cannot write anywhere but inside that one folder.
In VS Code it is the same thing from **right-click a file or folder → Send a File or Folder to a Device**,
or the 📤 button next to someone in **People**.

**In a game** the board updates by itself. Chess: type a move like `e2e4`. Tic-tac-toe: `1`–`9`.
Ludo: `roll`, then the piece number. Snake: the arrow keys. `/chat` goes back to chatting (the game goes on).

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
| `src/zone.ts`, `src/chess.ts`, `src/ludo.ts`, `src/snake.ts`, `src/ttt.ts` | The games. |
| `src/media/`, `src/stream.ts`, `src/share.ts` | Media, sound rooms, screen sharing. |
| `scripts/` | The build, the one-file setup and signing. |
