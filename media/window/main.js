// LAN Chess: the separate chat window (Electron main process).
//
// Started by the extension (src/chatWindow.ts). Talks to it over Node's IPC channel:
//   from the extension: { type: 'open', htmlFile, bounds, opacity, onTop, bg } · { type: 'post', msg }
//                       { type: 'settings', opacity, onTop } · { type: 'show' } · { type: 'close' }
//   to the extension:   { type: 'ready' } · { type: 'msg', msg } · { type: 'focus', focused }
//                       { type: 'bounds', bounds } · { type: 'closed' }
// The page is the same chat page as in the VS Code panel; preload.js gives it
// acquireVsCodeApi(), so it works the same way.
'use strict';
const { app, BrowserWindow, ipcMain, screen } = require('electron');
const path = require('path');

app.setName('lan-chess');

/** @type {import('electron').BrowserWindow | undefined} */
let win;
const send = (m) => {
  try {
    if (process.send) process.send(m);
  } catch {
    // the extension is gone
  }
};

/** Keep the window on a screen that still exists. */
function fit(bounds) {
  if (!bounds) return {};
  const area = screen.getDisplayMatching(bounds).workArea;
  const width = Math.min(Math.max(bounds.width || 380, 300), area.width);
  const height = Math.min(Math.max(bounds.height || 640, 360), area.height);
  const x = Math.min(Math.max(bounds.x, area.x), area.x + area.width - width);
  const y = Math.min(Math.max(bounds.y, area.y), area.y + area.height - height);
  return { x, y, width, height };
}

function open(o) {
  if (win) {
    win.show();
    win.focus();
    return;
  }
  const b = fit(o.bounds);
  win = new BrowserWindow({
    width: b.width || 380,
    height: b.height || 640,
    x: b.x,
    y: b.y,
    minWidth: 300,
    minHeight: 360,
    title: 'LAN Chess',
    autoHideMenuBar: true,
    backgroundColor: o.bg || '#181818',
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
    },
  });
  win.setMenuBarVisibility(false);
  win.setOpacity(typeof o.opacity === 'number' ? o.opacity : 1);
  win.setAlwaysOnTop(!!o.onTop, 'floating');
  // Only our own page; no other pages, no pop-ups.
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.once('ready-to-show', () => win && win.show());
  let t;
  const saveBounds = () => {
    clearTimeout(t);
    t = setTimeout(() => win && send({ type: 'bounds', bounds: win.getBounds() }), 400);
  };
  win.on('move', saveBounds);
  win.on('resize', saveBounds);
  win.on('focus', () => send({ type: 'focus', focused: true }));
  win.on('blur', () => send({ type: 'focus', focused: false }));
  win.on('close', () => win && send({ type: 'bounds', bounds: win.getBounds() }));
  win.on('closed', () => {
    win = undefined;
    send({ type: 'closed' });
    app.quit();
  });
  void win.loadFile(o.htmlFile);
}

ipcMain.on('toExt', (_e, m) => send({ type: 'msg', msg: m }));

process.on('message', (m) => {
  if (!m || typeof m !== 'object') return;
  if (m.type === 'open') open(m);
  else if (m.type === 'post' && win) win.webContents.send('fromExt', m.msg);
  else if (m.type === 'settings' && win) {
    win.setOpacity(typeof m.opacity === 'number' ? m.opacity : 1);
    win.setAlwaysOnTop(!!m.onTop, 'floating');
  } else if (m.type === 'show' && win) {
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
  } else if (m.type === 'close') app.quit();
});

// VS Code closed or reloaded: close the window too.
process.on('disconnect', () => app.quit());
app.on('window-all-closed', () => app.quit());
app.whenReady().then(() => send({ type: 'ready' }));
