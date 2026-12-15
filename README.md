# LAN Chess (VS Code extension)

Group chat with other computers on the same Wi-Fi or network, right inside VS Code.
Chess comes later; chat is the first feature.

## How to chat

**Start (host)**
1. Click the **LAN Chess** icon on the left bar, type your name, and click **Host a chat**.
2. The top of the chat shows **IP** and **Code**. Click **Copy** and send it to anyone you want in the chat.
3. If Windows asks about the firewall, allow **Private networks**.

**Join**
1. Type the IP address and code, and click **Join**.
2. Everyone in the chat sees the same IP and code at the top, so anyone can invite more people.

**Enter** sends, **Shift+Enter** adds a new line. Up to 20 people.

## Share files

- Click **📎** next to the message box and pick one or more files (up to 25 MB each).
- Everyone in the chat sees a file card. Click **Save**, choose where to save it, then **Open** or **Show in folder**.
- Files are never opened by themselves. The host keeps shared files until the host ends the chat; then they are deleted.

## Stays connected

- If the network drops for a moment, the chat reconnects by itself and shows the messages you missed.
- If someone reloads or restarts VS Code, they come back to the same chat automatically.
- If the host restarts VS Code, everyone waits and reconnects when the host is back.
- The chat only ends when you click **Leave** (the icon at the top of the chat).
  When the host leaves, the chat ends for everyone.

## Notifications

New messages show a VS Code notification (with **Reply** and **Open chat**) when the chat panel is closed or
VS Code is in the background. The status bar shows how many people are in the chat and how many new messages
you have. Change this with the setting `lanChess.notifications` (`whenHidden`, `always`, `off`).

## Good to know

- All computers must be on the same network and use the same port (setting `lanChess.port`, default `47800`).
- Everyone must have the same version of the extension.
- Messages go only between the computers in the chat (through the host). No internet server is used.

## Install

`npm run package` makes `dist/vscode-chess-<version>.vsix`. In VS Code: Extensions → **…** → **Install from VSIX**.

**Testing on one computer:** install the `.vsix` in your normal VS Code, then open this folder and press F5 for a
second window. Host in one window and join from the other using IP `127.0.0.1`.

## For developers

- `src/chatLink.ts`: the network part (plain TCP, one JSON message per line, ping to keep the line alive). No VS Code code inside, so it can be tested with Node.
- `src/chatView.ts`: the sidebar panel (Host / Join form, invite bar, people, chat).
- `src/extension.ts`: connects the two, saves the chat for restarts, notifications, status bar, commands.
- `npm test`: builds and runs the tests in `src/test/`.
