# LAN Chess (VS Code extension)

Chat with people and groups on the same Wi-Fi or office network, right inside VS Code, like WhatsApp.
No server, no sign-up, no IP or code needed. (Chess comes later.)

## How it works

- Install the extension. Click the **LAN Chess** icon on the left bar.
- Everyone on the same network who has LAN Chess open shows up in your list **by themselves**.
- Click a person to chat. Click **＋ Group** (or the group icon at the top) to make a group: type a name, tick people, **Create group**.
- In a group, **⋯** lets you add people, see members, or leave.
- **📎** shares a file (up to 25 MB). Others click **Save** on the file card.

## Like WhatsApp

- **Chats list:** people and groups with the last message, time, and a green count of new messages.
- **✓ / ✓✓:** ✓ = sent, ✓✓ = delivered.
- **Offline people:** your message waits on your computer and is delivered when they come back online.
- **History is kept** on your computer, also after VS Code restarts.
- **Notifications:** a VS Code notification with **Reply** / **Open chat** when you are not looking at that chat.
- **Counts:** new messages show on the LAN Chess icon and in the status bar.
- **⚙ (top of the panel):** change your name, notifications, add someone by IP.

## Good to know

- People who can't be found by themselves (some office networks block it): use **Add a person by IP address**
  (⚙ menu, or the person icon above the People list). They must have LAN Chess open.
- Windows may ask about the firewall the first time: allow **Private networks**.
- Ports: `47800` for chatting and `47801` for finding people (setting `lanChess.port`). Everyone must use the same.
- LAN Chess runs in one VS Code window at a time. Other windows show a note.
- Files stay on the sender's computer until someone saves them, so the sender must be online to save a file.
- Everyone must have the same version of the extension.

## Install

`npm run package` makes `dist/vscode-chess-<version>.vsix`. In VS Code: Extensions → **…** → **Install from VSIX**.

## For developers

- `src/node.ts`: the network part. Finds people (UDP broadcast), talks to them (TCP, one JSON message per line),
  keeps an outbox with delivery confirmations, groups, files, and saves everything in `store.json`.
  No VS Code code inside, so it is tested with plain Node.
- `src/chatView.ts`: the panel (chats list, chat, new group).
- `src/peopleView.ts`: the People list (also carries the new-message count on the icon).
- `src/extension.ts`: connects them, notifications, menus, file dialogs.
- `npm test`: builds and runs the tests in `src/test/`.
