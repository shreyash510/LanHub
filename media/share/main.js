// LanHub screen sharing: one small Electron app, started by the extension (src/share.ts).
//   main.js send            → the sharer: pick a screen or window, then a small "Sharing — Stop" bar
//   main.js view <title>    → a viewer: shows someone's screen
//   main.js stream          → Streaming: a hidden window that sends this computer's sound to listeners
//   main.js listen <volume> → Streaming: a hidden window that plays someone's sound room
// Remote control: a viewer may ask; only after the sharer clicks Allow does this app start
// input.ps1, which does the viewer's mouse and keys on the sharer's screen.
// It talks to the extension over Node's IPC channel. The video itself goes straight
// between the sharer's and the viewer's windows (WebRTC, on the local network).
'use strict';
const { app, BrowserWindow, ipcMain, desktopCapturer, screen, globalShortcut } = require('electron');
const path = require('path');
const { spawn } = require('child_process');

// Use the computers' real network addresses for the video link (it stays on the local network).
app.commandLine.appendSwitch('disable-features', 'WebRtcHideLocalIpsWithMdns');

const ROLES = ['send', 'view', 'stream', 'listen'];
const role = ROLES.includes(process.argv[2]) ? process.argv[2] : 'send';
/** Streaming windows are never shown: everything about them is in the Media section. */
const hiddenRole = role === 'stream' || role === 'listen';
// Each kind gets its own profile folder, so they never get in each other's way.
app.setName(hiddenRole ? 'lan-chess-' + role : 'lan-chess-share');
// A listener plays sound without anyone clicking in its (hidden) window; a viewer hears the sharer's sound at once.
if (role === 'listen' || role === 'view') app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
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
  if (hiddenRole) {
    win = new BrowserWindow({
      width: 320,
      height: 200,
      show: false,
      skipTaskbar: true,
      title: 'LanHub · Streaming',
      webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true, nodeIntegration: false, backgroundThrottling: false },
    });
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    win.webContents.on('will-navigate', (e) => e.preventDefault());
    win.on('closed', () => {
      win = undefined;
      app.quit();
    });
    void win.loadFile(path.join(__dirname, role + '.html'), { query: { title } });
    return;
  }
  const opts =
    role === 'send'
      ? { width: 600, height: 470, title: 'LanHub · Share your screen', alwaysOnTop: true }
      : { width: 1000, height: 620, title: (title ? title + ' · ' : '') + 'LanHub', backgroundColor: '#000000' };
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
    .filter((s) => !s.name.startsWith('LanHub ·'))
    .map((s) => ({ id: s.id, name: s.name, screen: s.id.startsWith('screen:'), thumb: s.thumbnail.isEmpty() ? '' : s.thumbnail.toDataURL(), displayId: s.display_id || '' }));
});

// Streaming: the screen whose sound is taken (Windows gives the sound of the whole computer).
ipcMain.handle('screenId', async () => {
  const list = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 0, height: 0 } });
  return list[0] ? list[0].id : '';
});

// After choosing: the sharer window becomes a small bar in the bottom-right corner.
ipcMain.on('compact', () => barHeight(112));
/** The bar grows when it asks "Allow control?" or shows who is in control. */
ipcMain.on('barHeight', (_e, h) => {
  barHeight(Math.max(96, Math.min(220, Number(h) || 112)));
  if (win && h > 112) {
    win.showInactive();
    win.flashFrame(true);
  }
});
function barHeight(h) {
  if (!win) return;
  const { workArea } = screen.getPrimaryDisplay();
  win.setMinimumSize(300, 96);
  win.setBounds({ width: 380, height: h, x: workArea.x + workArea.width - 396, y: workArea.y + workArea.height - h - 16 });
  win.setAlwaysOnTop(true, 'screen-saver');
}

// ── Remote control (sharer side) ──
/** What is being shared: only a whole screen can be controlled. */
let chosen = null;
let helper = null;
let display = null;
ipcMain.on('chosen', (_e, c) => {
  chosen = c && typeof c === 'object' ? { screen: !!c.screen, displayId: String(c.displayId || '') } : null;
});
ipcMain.on('control', (_e, on) => (on ? startControl() : stopControl()));
function startControl() {
  if (helper || role !== 'send' || !chosen || !chosen.screen) return;
  const all = screen.getAllDisplays();
  display = all.find((d) => String(d.id) === chosen.displayId) || (all.length === 1 ? all[0] : screen.getPrimaryDisplay());
  const p = spawn(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', path.join(__dirname, 'input.ps1')],
    { stdio: ['pipe', 'ignore', 'ignore'], windowsHide: true }
  );
  p.on('error', () => undefined);
  p.stdin.on('error', () => undefined);
  p.on('exit', () => {
    if (helper === p) helper = null;
  });
  helper = p;
  // The sharer can always take control back from the keyboard.
  globalShortcut.register('Control+Alt+Escape', () => win && win.webContents.send('fromExt', { type: 'takeBack' }));
}
function stopControl() {
  globalShortcut.unregisterAll();
  const p = helper;
  helper = null;
  if (!p) return;
  try {
    p.stdin.write('x\n'); // let go of any key or button still held
    p.stdin.end();
  } catch {
    // already gone
  }
  setTimeout(() => p.kill(), 1500).unref();
}
const num = (v, lo, hi) => typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi;
/** A viewer's mouse or key event → one line for input.ps1 (anything odd is dropped). */
function toLine(ev) {
  if (!ev || typeof ev !== 'object') return '';
  if (ev.t === 'm' && num(ev.x, 0, 1) && num(ev.y, 0, 1)) {
    const b = display.bounds;
    const dip = { x: Math.round(b.x + ev.x * (b.width - 1)), y: Math.round(b.y + ev.y * (b.height - 1)) };
    const p = screen.dipToScreenPoint ? screen.dipToScreenPoint(dip) : dip;
    return 'm ' + Math.round(p.x) + ' ' + Math.round(p.y);
  }
  if ((ev.t === 'd' || ev.t === 'u') && Number.isInteger(ev.b) && num(ev.b, 0, 2)) return ev.t + ' ' + ev.b;
  if (ev.t === 'w' && num(ev.dy, -2400, 2400)) {
    const d = Math.round(-ev.dy * 1.2); // browser: down is +; Windows: up is +
    return d ? 'w ' + d : '';
  }
  if (ev.t === 'k' && Number.isInteger(ev.c) && num(ev.c, 1, 254)) return 'k ' + ev.c + ' ' + (ev.down ? 1 : 0);
  return '';
}
ipcMain.on('input', (_e, ev) => {
  if (!helper || !display) return;
  const line = toLine(ev);
  if (line) {
    try {
      helper.stdin.write(line + '\n');
    } catch {
      // helper gone
    }
  }
});
app.on('will-quit', stopControl);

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
