// LAN Chess screen sharing: one small Electron app, started by the extension (src/share.ts).
//   main.js send            → the sharer: pick a screen or window, then a small "Sharing — Stop" bar
//   main.js view <title>    → a viewer: shows someone's screen
// It talks to the extension over Node's IPC channel. The video itself goes straight
// between the sharer's and the viewer's windows (WebRTC, on the local network).
'use strict';
const { app, BrowserWindow, ipcMain, desktopCapturer, screen } = require('electron');
const path = require('path');

// Use the computers' real network addresses for the video link (it stays on the local network).
app.commandLine.appendSwitch('disable-features', 'WebRtcHideLocalIpsWithMdns');
app.setName('lan-chess-share');

const role = process.argv[2] === 'view' ? 'view' : 'send';
const title = String(process.argv[3] || '');
const auto = process.env.LANCHESS_SHARE_AUTOPICK === '1'; // tests only: pick the first screen

/** @type {import('electron').BrowserWindow | undefined} */
let win;
const send = (m) => {
  try {
    if (process.send) process.send(m);
  } catch {
    // the extension is gone
  }
};

function create() {
  const opts =
    role === 'send'
      ? { width: 600, height: 470, title: 'LAN Chess · Share your screen', alwaysOnTop: true }
      : { width: 1000, height: 620, title: (title ? title + ' · ' : '') + 'LAN Chess', backgroundColor: '#000000' };
  win = new BrowserWindow({
    ...opts,
    minWidth: 320,
    minHeight: 110,
    autoHideMenuBar: true,
    show: false,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true, nodeIntegration: false },
  });
  win.setMenuBarVisibility(false);
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.once('ready-to-show', () => win && win.show());
  win.on('closed', () => {
    win = undefined;
    send({ type: 'closed' });
    app.quit();
  });
  void win.loadFile(path.join(__dirname, role === 'send' ? 'send.html' : 'view.html'), { query: { title, auto: auto ? '1' : '' } });
}

// The screens and windows that can be shared (with small pictures).
ipcMain.handle('sources', async () => {
  const list = await desktopCapturer.getSources({ types: ['screen', 'window'], thumbnailSize: { width: 320, height: 180 } });
  return list
    .filter((s) => !s.name.startsWith('LAN Chess ·'))
    .map((s) => ({ id: s.id, name: s.name, screen: s.id.startsWith('screen:'), thumb: s.thumbnail.isEmpty() ? '' : s.thumbnail.toDataURL() }));
});

// After choosing: the sharer window becomes a small bar in the bottom-right corner.
ipcMain.on('compact', () => {
  if (!win) return;
  const { workArea } = screen.getPrimaryDisplay();
  win.setMinimumSize(300, 96);
  win.setBounds({ width: 360, height: 112, x: workArea.x + workArea.width - 376, y: workArea.y + workArea.height - 128 });
  win.setAlwaysOnTop(true, 'floating');
});

ipcMain.on('toExt', (_e, m) => send(m));

process.on('message', (m) => {
  if (!m || typeof m !== 'object') return;
  if (m.type === 'close') app.quit();
  else if (m.type === 'show' && win) {
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
  } else if (win) win.webContents.send('fromExt', m);
});
process.on('disconnect', () => app.quit());
app.whenReady().then(create);
app.on('window-all-closed', () => app.quit());
