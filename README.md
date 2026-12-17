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
(chat) C:\work>hi Alex
```

Type **`/help`** to see everything. **`/exit`** closes it.

---

## What you can do

| | |
|---|---|
| 💬 **Chat** | One-to-one and groups. Ticks (sent, delivered, seen), reply, edit, delete, reactions. Messages to someone offline are delivered when they come back. |
| 📎 **Files** | Send files and images (paste with Ctrl+V). |
| 🎮 **Zone** | Games with colleagues: chess, tic-tac-toe, Ludo and Snake. Make a room, others join or watch. |
| 🎵 **Media** | YouTube in a small floating window, or **sound only** from the cmd window. Recent and saved videos. |
| 🎧 **Streaming** | Open a sound room: everyone on the network can listen to what your computer plays. |
| 🖥 **Sharing** | Show your screen to the people you pick. They can ask for control; you allow or say no. |
| 🙈 **Hide** | The chat looks like a plain cmd window (`Ctrl+Alt+H` in VS Code, or just use `lanhub`). |
| 🔒 **PIN** | Lock LanHub with a 4-digit PIN. |

---

## Commands (in the cmd window)

Every command starts with **`/`**. Anything else you type is sent as a message.
Type `/` and the commands show up; **Tab** fills them in.

| Command | What it does |
|---|---|
| `/chat` | Pick a chat (list with numbers). `/chat 2` or `/chat alex` goes straight there. |
| `/reply 3 ok` · `/edit 3 new text` · `/del 3` · `/react 3 👍` | Work with a recent message |
| `/send <path>` · `/files` · `/get 2` | Send a file, list files, save one |
| `/group new` · `/group add` · `/group leave` | Make and manage groups |
| `/youtube lofi` | Search YouTube, then `/play 2` (sound only) |
| `/pause` · `/resume` · `/stop` · `/next` · `/skip` · `/now` | Control the music |
| `/media` | Your recent and saved videos |
| `/stream start lofi` · `/stream` · `/listen 1` · `/leave` | Sound rooms |
| `/zone` · `/play chess` · `/move e2e4` · `/roll` | Games (tic-tac-toe: `/move 1`–`9`, Ludo: `/roll` then `/move 1`–`4`) |
| `/share start` · `/watch alex` | Screen sharing |
| `/name` · `/profile` · `/notify on` · `/pin set` | Your name and settings |
| `/cls` · `/help` · `/exit` | Clear screen, all commands, close |

**Esc** clears the screen and hides the video (the sound goes on).

---

## Good to know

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
