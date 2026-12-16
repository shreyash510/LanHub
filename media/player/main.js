// LAN Chess · Media: main.js
// Brought over from vscode-media (built from its TypeScript source). Runs inside Electron.
"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
/**
 * Electron main process for the floating card window.
 *
 * Started by the extension (see src/floatingCard.ts). It receives commands over
 * Node's IPC channel (process.send from the extension):
 *   { type: 'play', url: 'http://127.0.0.1:PORT/card/youtube?id=...' }
 *   { type: 'home', cardBase: 'http://127.0.0.1:PORT/card/youtube' }  → open YouTube Home window
 *   { type: 'settings', settings: {...} }
 *   { type: 'quit' }
 * It sends back { type: 'played', url } when a video is opened from YouTube Home.
 * The first URL is also passed as argv[2].
 */
const electron_1 = require("electron");
const path = __importStar(require("path"));
const settings_1 = require("./settings");
const browserWindow_1 = require("./browserWindow");
const home_1 = require("./home");
const videoUrl_1 = require("./videoUrl");
const watchFallback_1 = require("./watchFallback");
// Own data folder (%APPDATA%/lan-chess-media) for cookies and the YouTube window size.
electron_1.app.setName('lan-chess-media');
const WIDTH = 480;
const HEIGHT = 270;
const MARGIN = 16;
let win;
let settings = settings_1.DEFAULT_SETTINGS;
/** Video ids the user has saved (for the card's bookmark button). */
let savedIds = new Set();
/** Video id currently loaded in the card. */
let currentVideoId;
let currentStart;
/** True while the card shows the youtube.com watch page (embedding-blocked fallback). */
let watchMode = false;
/** LAN Chess: sound only (the card window stays hidden), e.g. when played from the cmd terminal. */
let cardHidden = false;
let watchDimKey;
function applySettings() {
    // Transparency + darkness apply to the YouTube window as well.
    home.applySettings(settings);
    browser.applySettings(settings);
    if (!win) {
        return;
    }
    win.setOpacity(1 - settings.transparency / 100);
    win.setAlwaysOnTop(settings.alwaysOnTop, 'floating');
    win.webContents.send('card:settings', settings);
    void applyWatchDarkness();
}
function pushSavedState() {
    win?.webContents.send('card:saved', !!currentVideoId && savedIds.has(currentVideoId));
}
/** Only pages from our own local server may be loaded into the card. */
function isAllowedPage(url) {
    try {
        const u = new URL(url);
        return u.protocol === 'http:' && u.hostname === '127.0.0.1' && u.pathname.startsWith('/card/');
    }
    catch {
        return false;
    }
}
function createWindow() {
    const { workArea } = electron_1.screen.getPrimaryDisplay();
    const w = new electron_1.BrowserWindow({
        width: WIDTH,
        height: HEIGHT,
        x: workArea.x + workArea.width - WIDTH - MARGIN,
        y: workArea.y + workArea.height - HEIGHT - MARGIN,
        minWidth: 256,
        minHeight: 144,
        frame: false,
        alwaysOnTop: true,
        // HTML fullscreen (used by the watch-page fallback) then fills the card, not the screen.
        fullscreenable: false,
        backgroundColor: '#000000',
        title: 'Media — LAN Chess',
        show: false,
        webPreferences: {
            preload: path.join(__dirname, 'preload.js'),
            contextIsolation: true,
            sandbox: true,
            nodeIntegration: false,
            autoplayPolicy: 'no-user-gesture-required',
            // Keep playing (and keep timers running) while the card is hidden.
            backgroundThrottling: false,
        },
    });
    w.setAspectRatio(16 / 9);
    w.setAlwaysOnTop(true, 'floating');
    w.once('ready-to-show', () => { if (!cardHidden) w.show(); });
    w.on('closed', () => {
        win = undefined;
    });
    // Never open popups inside the card; send https links to the real browser.
    w.webContents.setWindowOpenHandler(({ url }) => {
        if (url.startsWith('https://')) {
            void electron_1.shell.openExternal(url);
        }
        return { action: 'deny' };
    });
    // Block navigation away from our page (e.g. clicking the YouTube logo).
    // In watch-page fallback mode, YouTube's own navigations (consent, next video) are allowed.
    w.webContents.on('will-navigate', (e, url) => {
        if (!isAllowedPage(url) && !(watchMode && (0, watchFallback_1.isWatchModeHost)(url))) {
            e.preventDefault();
        }
    });
    // Watch-page fallback: keep the player filling the card.
    w.webContents.on('leave-html-full-screen', () => {
        if (watchMode) {
            setTimeout(() => void enterWatchLayout(), 300);
        }
    });
    w.webContents.on('did-navigate-in-page', (_e, url) => {
        const v = watchMode ? (0, videoUrl_1.videoFromUrl)(url) : undefined;
        if (v && v.id !== currentVideoId) {
            currentVideoId = v.id;
            pushSavedState();
            process.send?.({ type: 'played', url });
        }
    });
    w.webContents.on('console-message', (e) => {
        console.log(`[card] ${e.message}`);
    });
    w.webContents.on('did-finish-load', () => {
        console.log(`[main] page loaded${watchMode ? ' (watch page fallback)' : ''}`);
        watchDimKey = undefined;
        if (watchMode) {
            void w.webContents.insertCSS(watchFallback_1.WATCH_PAGE_CSS);
            void enterWatchLayout();
        }
        applySettings();
        pushSavedState();
    });
    w.webContents.on('did-fail-load', (_e, code, desc, url) => console.error(`[main] load failed ${code} ${desc} ${url}`));
    w.webContents.on('render-process-gone', (_e, d) => console.error(`[main] renderer gone: ${d.reason}`));
    w.on('show', () => console.log('[main] window shown'));
    maybeSnapshot(w);
    return w;
}
function play(url, hidden = false) {
    cardHidden = hidden;
    if (!isAllowedPage(url)) {
        console.error(`[main] refused url: ${url}`);
        return;
    }
    if (!win) {
        win = createWindow();
        applySettings();
    }
    const params = new URL(url).searchParams;
    currentVideoId = params.get('id') ?? undefined;
    currentStart = Number(params.get('start')) || undefined;
    watchMode = false;
    console.log(`[main] loading ${url}`);
    void win.loadURL(url);
    if (cardHidden) {
        if (win.isVisible()) win.hide();
    }
    else {
        win.show();
    }
}
// ── LAN Chess: control the card from the extension (cmd terminal) ──
/** Runs a small script in the card page: the YouTube player (embed) or the <video> (watch-page fallback). */
function inCard(code) {
    if (!win) return Promise.resolve(undefined);
    const js = watchMode
        ? `(() => { const v = document.querySelector('video'); const t = (document.title || '').replace(/ - YouTube$/, '');
             const status = () => v ? { title: t, cur: v.currentTime, dur: v.duration || 0, playing: !v.paused } : undefined;
             const cmd = (c, n) => { if (!v) return; if (c === 'pause') v.pause(); else if (c === 'resume') v.play();
               else if (c === 'seek') v.currentTime = Math.max(0, v.currentTime + n); };
             ${code} })()`
        : `(() => { const status = () => window.__lcStatus && window.__lcStatus(); const cmd = (c, n) => window.__lcCmd && window.__lcCmd(c, n); ${code} })()`;
    return win.webContents.executeJavaScript(js).catch(() => undefined);
}
async function control(c, n) {
    if (!win) return;
    if (c === 'stop') { win.close(); return; }
    if (c === 'show') { cardHidden = false; win.show(); return; }
    if (c === 'hide') { cardHidden = true; win.hide(); return; }
    const secs = Math.max(-3600, Math.min(3600, Number(n) || 0));
    await inCard(`cmd(${JSON.stringify(c)}, ${secs}); return true;`);
}
/** LAN Chess auto-lock: hide every video window (the sound goes on), and bring back the same ones on unlock. */
const hiddenForLock = new Set();
function privacy(hide) {
    for (const w of [win, home.win, browser.win]) {
        if (!w || w.isDestroyed()) continue;
        if (hide) {
            if (w.isVisible()) { hiddenForLock.add(w); w.hide(); }
        }
        else if (hiddenForLock.has(w)) w.showInactive();
    }
    if (!hide) hiddenForLock.clear();
}
async function status() {
    if (!win) return { open: false };
    const s = await inCard('return status();');
    const ad = await adShowing();
    if (!win) return { open: false };
    return { open: true, hidden: !win.isVisible(), id: currentVideoId, ...(s || {}), ad };
}
// ── LAN Chess: ads. Only YouTube's own "Skip Ad" button is pressed (the same as clicking it). ──
/** Runs inside each YouTube frame: presses "Skip" if it shows; says whether an ad is playing. */
const SKIP_JS = "(() => {" +
    " const sel = ['.ytp-skip-ad-button', '.ytp-ad-skip-button-modern', '.ytp-ad-skip-button', '.ytp-ad-skip-button-container button', '.videoAdUiSkipButton', 'button[id^=\"skip-button\"]'];" +
    " for (const s of sel) { const b = document.querySelector(s); if (b && b.offsetParent !== null && !b.disabled) { b.click(); return 'skipped'; } }" +
    " const p = document.querySelector('.html5-video-player');" +
    " return p && p.classList.contains('ad-showing') ? 'ad' : 'none'; })()";
/** 'skipped' · 'ad' (an ad without a Skip button yet) · 'none' */
async function skipAd() {
    if (!win || win.isDestroyed()) return 'none';
    let result = 'none';
    for (const f of win.webContents.mainFrame.framesInSubtree) {
        if (!/youtube(-nocookie)?\.com/.test(f.url || '')) continue;
        const r = await f.executeJavaScript(SKIP_JS).catch(() => 'none');
        if (r === 'skipped') return 'skipped';
        if (r === 'ad') result = 'ad';
    }
    return result;
}
/** Is an ad showing? (Only looks; presses nothing.) */
async function adShowing() {
    if (!win || win.isDestroyed()) return false;
    for (const f of win.webContents.mainFrame.framesInSubtree) {
        if (!/youtube(-nocookie)?\.com/.test(f.url || '')) continue;
        if (await f.executeJavaScript("!!document.querySelector('.html5-video-player.ad-showing')").catch(() => false)) return true;
    }
    return false;
}
/** Auto-skip: look for the Skip button twice a second while something plays (on by default). */
let autoSkip = true;
setInterval(() => {
    if (autoSkip && win && !win.isDestroyed()) void skipAd().then((r) => { if (r === 'skipped') console.log('[main] ad skipped'); });
}, 500);
/** Embedding blocked → load the normal youtube.com watch page in the card instead. */
function playWatchPage(start) {
    if (!win || !currentVideoId) {
        return;
    }
    watchMode = true;
    const url = (0, watchFallback_1.watchPageUrl)(currentVideoId, start ?? currentStart);
    console.log(`[main] embedding blocked; falling back to ${url}`);
    void win.loadURL(url);
}
async function enterWatchLayout() {
    if (!win || !watchMode) {
        return;
    }
    // userGesture=true lets the page call requestFullscreen().
    const result = await win.webContents.executeJavaScript(watchFallback_1.WATCH_PAGE_SCRIPT, true).catch((e) => String(e));
    console.log(`[main] watch layout: ${result}`);
}
async function applyWatchDarkness() {
    const wc = win?.webContents;
    if (!wc || !watchMode) {
        return;
    }
    if (watchDimKey) {
        await wc.removeInsertedCSS(watchDimKey).catch(() => undefined);
        watchDimKey = undefined;
    }
    if (settings.darkness > 0) {
        watchDimKey = await wc.insertCSS((0, watchFallback_1.watchDimCss)(settings.darkness)).catch(() => undefined);
    }
}
/** Dev aid: VSCODE_MEDIA_SNAPSHOT=<file.png> saves a screenshot after a delay. */
function maybeSnapshot(w) {
    const file = process.env.VSCODE_MEDIA_SNAPSHOT;
    if (!file) {
        return;
    }
    const delay = Number(process.env.VSCODE_MEDIA_SNAPSHOT_DELAY ?? 8000);
    setTimeout(async () => {
        const img = await w.webContents.capturePage();
        require('fs').writeFileSync(file, img.toPNG());
        console.log(`[main] snapshot saved ${file} (opacity ${w.getOpacity().toFixed(2)}, onTop ${w.isAlwaysOnTop()}, window ${w.getSize().join('x')}, image ${img.getSize().width}x${img.getSize().height})`);
    }, delay);
}
/** Base URL of the card page for YouTube, e.g. http://127.0.0.1:PORT/card/youtube (sent by the extension). */
let youtubeCardBase;
const browser = new browserWindow_1.BrowserWin();
const home = new home_1.HomeWindow((id, start, watchUrl) => {
    if (!youtubeCardBase) {
        console.error('[main] no card base url; cannot play from home');
        return;
    }
    const params = new URLSearchParams({ id });
    if (start) {
        params.set('start', String(start));
    }
    play(`${youtubeCardBase}?${params}`);
    // Tell the extension so it lands in "Recent".
    process.send?.({ type: 'played', url: watchUrl });
}, (watchUrl) => {
    // Played inside the YouTube window: just add it to Recent.
    process.send?.({ type: 'played', url: watchUrl });
});
electron_1.ipcMain.on('card:close', () => win?.close());
electron_1.ipcMain.on('card:embedBlocked', (e, at) => {
    if (win && e.sender === win.webContents && !watchMode) {
        playWatchPage(typeof at === 'number' && at > 0 ? at : undefined);
    }
});
electron_1.ipcMain.on('card:toggleSave', () => {
    if (currentVideoId) {
        process.send?.({ type: 'toggleSave', url: `https://www.youtube.com/watch?v=${currentVideoId}` });
    }
});
electron_1.ipcMain.handle('card:togglePin', () => {
    if (!win) {
        return false;
    }
    const pinned = !win.isAlwaysOnTop();
    win.setAlwaysOnTop(pinned, 'floating');
    return pinned;
});
electron_1.ipcMain.on('card:openExternal', (_e, url) => {
    if (typeof url === 'string' && /^https:\/\/(www\.)?youtube\.com\//.test(url)) {
        void electron_1.shell.openExternal(url);
    }
});
electron_1.app.on('window-all-closed', () => electron_1.app.quit());
void electron_1.app.whenReady().then(() => {
    console.log('[main] ready');
    // Commands from the extension arrive over Node's IPC channel.
    // (stdin pipes are not delivered to Electron's main process on Windows.)
    process.on('message', (msg) => {
        if (msg?.type === 'play' && typeof msg.url === 'string') {
            play(msg.url, msg.hidden === true);
        }
        else if (msg?.type === 'control' && ['pause', 'resume', 'seek', 'stop', 'show', 'hide'].includes(msg.cmd)) {
            void control(msg.cmd, msg.n);
        }
        else if (msg?.type === 'privacy') {
            privacy(msg.hide === true);
        }
        else if (msg?.type === 'status') {
            void status().then((s) => process.send?.({ type: 'status', req: msg.req, status: s }));
        }
        else if (msg?.type === 'skip') {
            void skipAd().then((r) => process.send?.({ type: 'status', req: msg.req, status: { open: !!win, skip: r } }));
        }
        else if (msg?.type === 'autoSkip') {
            autoSkip = msg.on !== false;
        }
        else if (msg?.type === 'savedIds' && Array.isArray(msg.ids)) {
            savedIds = new Set(msg.ids.filter((x) => typeof x === 'string'));
            pushSavedState();
        }
        else if (msg?.type === 'browser') {
            browser.show();
        }
        else if (msg?.type === 'home' && typeof msg.cardBase === 'string' && isAllowedPage(msg.cardBase)) {
            youtubeCardBase = msg.cardBase;
            home.show();
        }
        else if (msg?.type === 'settings') {
            settings = (0, settings_1.normalizeSettings)(msg.settings);
            applySettings();
        }
        else if (msg?.type === 'quit') {
            electron_1.app.quit();
        }
    });
    // If VS Code goes away, close the card too.
    process.on('disconnect', () => electron_1.app.quit());
    const initial = process.argv[2];
    if (initial) {
        play(initial, process.argv.includes('--lc-sound-only'));
    }
});
